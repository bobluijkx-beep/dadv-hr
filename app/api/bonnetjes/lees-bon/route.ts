// Leest een kassabon met Claude (vision) en geeft de gegevens als JSON terug.
// Alleen voor ingelogde portalgebruikers. Geheim (alleen als omgevingsvariabele
// op Vercel, nooit in de pagina): ANTHROPIC_API_KEY.
import Anthropic from "@anthropic-ai/sdk";
import { getCurrentProfile } from "@/lib/auth/session";

export const maxDuration = 60;

const MODEL = "claude-sonnet-5-5";
const MAX_BEELDEN = 8;
const BETAALWIJZEN = ["pin", "contant", "creditcard", "anders", ""];
const BEELDTYPEN = ["image/jpeg", "image/png", "image/webp"] as const;

let client: Anthropic | null = null;

function json(status: number, body: unknown) {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

function prompt(categorieen: string[]) {
  return `Je krijgt een of meer afbeeldingen van ÉÉN kassabon of factuur (lange bonnen in stukken, van boven naar beneden; stukken kunnen overlappen). Lees de bon en vul de velden in.
Regels:
- totaal = het betaalde eindbedrag inclusief btw (bij wisselgeld het te betalen bedrag), als getal met een punt, bijv. "12.50".
- betaalwijze: "pin" bij PIN, Maestro, V PAY, debit, betaalpas, contactloos met bankpas, SoftPos; "creditcard" bij Visa/Mastercard/Amex credit; "contant" bij contant, cash, wisselgeld; anders "anders".
- bonnummer = het bon-, transactie- of ticketnummer van de winkel; niet het filiaal-, kassa- of terminalnummer, tenzij er niets anders is.
- categorie: kies precies één uit deze lijst als die duidelijk past, anders "": ${JSON.stringify(categorieen)}
- datum als JJJJ-MM-DD; Nederlandse bonnen gebruiken dag-maand-jaar. tijd als UU:MM.
- Verzin niets: onleesbaar of ontbrekend is een lege tekst "".
- zekerheid: "hoog" als alles goed leesbaar was, "middel" bij twijfel, "laag" als de bon slecht leesbaar is.`;
}

const SCHEMA = {
  type: "object",
  properties: {
    winkel: { type: "string" },
    datum: { type: "string" },
    tijd: { type: "string" },
    totaal: { type: "string" },
    betaalwijze: { type: "string", enum: BETAALWIJZEN },
    bonnummer: { type: "string" },
    categorie: { type: "string" },
    zekerheid: { type: "string", enum: ["hoog", "middel", "laag"] },
  },
  required: ["winkel", "datum", "tijd", "totaal", "betaalwijze", "bonnummer", "categorie", "zekerheid"],
  additionalProperties: false,
};

type Gelezen = Record<keyof typeof SCHEMA.properties, string>;

export async function POST(request: Request) {
  const profile = await getCurrentProfile();
  if (!profile || !profile.is_active) return json(401, { fout: "niet_ingelogd" });
  if (!process.env.ANTHROPIC_API_KEY) return json(503, { fout: "niet_ingesteld" });

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json(400, { fout: "formulier" });
  }

  const beelden = form
    .getAll("beeld")
    .filter((f): f is File => typeof f === "object" && f !== null && typeof f.arrayBuffer === "function")
    .slice(0, MAX_BEELDEN);
  if (!beelden.length) return json(400, { fout: "geen_beeld" });

  let categorieen: string[] = [];
  try {
    const c: unknown = JSON.parse(String(form.get("categorieen") || "[]"));
    if (Array.isArray(c)) categorieen = c.filter((x): x is string => typeof x === "string").slice(0, 50);
  } catch {}

  const content: Anthropic.Beta.BetaContentBlockParam[] = [];
  for (const f of beelden) {
    const type = (BEELDTYPEN as readonly string[]).includes(f.type) ? (f.type as (typeof BEELDTYPEN)[number]) : "image/jpeg";
    content.push({
      type: "image",
      source: { type: "base64", media_type: type, data: Buffer.from(await f.arrayBuffer()).toString("base64") },
    });
  }
  content.push({ type: "text", text: prompt(categorieen) });

  client ??= new Anthropic(); // leest ANTHROPIC_API_KEY
  let antwoord;
  try {
    antwoord = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default", // bij een (onterechte) weigering het verzoek op een ander model laten afmaken
      output_config: { effort: "medium", format: { type: "json_schema", schema: SCHEMA } },
      messages: [{ role: "user", content }],
    });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return json(503, { fout: "sleutel" });
    if (e instanceof Anthropic.RateLimitError) return json(429, { fout: "druk" });
    if (e instanceof Anthropic.APIError) {
      console.error("lees-bon API:", e.status, e.message);
      return json(502, { fout: "api" });
    }
    console.error("lees-bon:", e);
    return json(502, { fout: "verbinding" });
  }

  if (antwoord.stop_reason === "refusal") return json(422, { fout: "geweigerd" });
  const tekst = antwoord.content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
  let r: Partial<Gelezen>;
  try {
    r = JSON.parse(tekst);
  } catch {
    return json(502, { fout: "antwoord" });
  }

  // terug in de vorm die de scanner verwacht (null = onbekend)
  const leeg = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const totaal = leeg(r.totaal) ? parseFloat(r.totaal!.replace(",", ".")) : NaN;
  return json(200, {
    winkel: leeg(r.winkel),
    datum: /^\d{4}-\d{2}-\d{2}$/.test(r.datum || "") ? r.datum : null,
    tijd: leeg(r.tijd),
    totaal: Number.isFinite(totaal) ? totaal : null,
    betaalwijze: leeg(r.betaalwijze),
    bonnummer: leeg(r.bonnummer),
    categorie: r.categorie && categorieen.includes(r.categorie) ? r.categorie : null,
    zekerheid: r.zekerheid || "middel",
  });
}
