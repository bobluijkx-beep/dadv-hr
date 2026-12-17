// Verstuurt een gescande bon: PDF in de private bucket `receipts`, een
// declaratie in expense_claims, en de PDF via Resend naar het Basecone-
// uploadadres uit de scannerinstellingen. Herhaald versturen van hetzelfde
// bonnummer maakt geen tweede declaratie; een eerder mislukte mail wordt
// opnieuw geprobeerd.
import { getCurrentProfile } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  RECEIPTS_BUCKET,
  getBonnetjesMedewerkerRows,
  getBonnetjesSettings,
  verstuurSchema,
  PAYMENT_METHOD_LABEL,
  type Verstuur,
} from "@/lib/services/bonnetjes";

export const maxDuration = 60;

const MAX_PDF = 4_400_000; // Vercel-functies nemen maximaal 4,5 MB aan

function json(status: number, body: unknown) {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const euro = (n: number) => n.toFixed(2).replace(".", ",");
const nlDatum = (iso: string) => iso.split("-").reverse().join("-");
const SOORT = {
  eigen: "Voorgeschoten (Tikkie)",
  kas: "Betaald uit kas",
  onbetaald: "Factuur, nog te betalen",
  zakelijk: "Betaald met praktijkpas",
} as const;

async function mailNaarBasecone(to: string, fileName: string, pdf: Buffer, g: Verstuur, admin: string) {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM_EMAIL;
  if (!apiKey || !from) return { ok: false as const, id: null, error: "Resend is niet geconfigureerd." };

  const rijen = (
    [
      ["Bonnummer", g.bonnummer],
      ["Betaling", SOORT[g.bron]],
      ["Medewerker", g.mw],
      ["Boekingsnr. kas", g.bron === "kas" ? g.animana : ""],
      ["Bedrag", g.bedrag !== null ? `EUR ${euro(g.bedrag)}` : ""],
      ["Datum bon", g.datum ? nlDatum(g.datum) : ""],
      ["Omschrijving", g.omschrijving],
      ["Betaalwijze", g.bw ? PAYMENT_METHOD_LABEL[g.bw] : ""],
      ["Winkel", g.winkel],
      ["Nr. op bon", g.bonnr],
    ] as [string, string][]
  ).filter(([, v]) => v);
  const html = `<p>${esc(SOORT[g.bron])} van ${esc(admin)}, PDF in de bijlage.</p><table>${rijen
    .map(([k, v]) => `<tr><td style="padding:2px 12px 2px 0;color:#555">${esc(k)}</td><td><strong>${esc(v)}</strong></td></tr>`)
    .join("")}</table>`;

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        // Resend: dezelfde sleutel binnen 24 uur wordt niet nog eens verstuurd.
        // Afzender en ontvanger horen erbij, zodat na het aanpassen daarvan een
        // eerder geweigerde poging niet in Resends cache blijft hangen.
        "Idempotency-Key": `bon-${g.bonnummer}-${from}-${to}`.slice(0, 256),
      },
      body: JSON.stringify({
        from,
        to,
        subject: [
          g.bonnummer,
          SOORT[g.bron],
          g.mw,
          g.bedrag !== null ? `EUR ${euro(g.bedrag)}` : "",
          g.bron === "kas" ? `boeking ${g.animana}` : "",
          g.omschrijving,
        ]
          .filter(Boolean)
          .join(" · "),
        html,
        attachments: [{ filename: fileName, content: pdf.toString("base64") }],
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      return { ok: false as const, id: null, error: `Resend ${res.status}: ${body.slice(0, 300)}` };
    }
    const data = (await res.json()) as { id?: string };
    return { ok: true as const, id: data.id ?? null, error: null };
  } catch (err) {
    return { ok: false as const, id: null, error: err instanceof Error ? err.message : "Onbekende fout" };
  }
}

export async function POST(request: Request) {
  const profile = await getCurrentProfile();
  if (!profile || !profile.is_active) return json(401, { fout: "niet_ingelogd" });

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json(400, { fout: "formulier" });
  }
  const pdfFile = form.get("pdf");
  if (!(pdfFile instanceof File) || pdfFile.size === 0) return json(400, { fout: "geen_pdf" });
  if (pdfFile.size > MAX_PDF) return json(413, { fout: "te_groot" });
  const pdf = Buffer.from(await pdfFile.arrayBuffer());
  if (pdf.subarray(0, 5).toString("latin1") !== "%PDF-") return json(400, { fout: "geen_pdf" });

  let raw: unknown;
  try {
    raw = JSON.parse(String(form.get("gegevens") || ""));
  } catch {
    return json(400, { fout: "gegevens" });
  }
  const parsed = verstuurSchema.safeParse(raw);
  if (!parsed.success) return json(400, { fout: "gegevens" });
  const g = parsed.data;
  // praktijkpas: alleen de admin heeft er een
  if (g.bron === "zakelijk" && profile.role !== "admin") return json(403, { fout: "praktijkpas" });

  const supabase = await createClient();
  const [settings, medewerkers] = await Promise.all([
    getBonnetjesSettings(supabase, profile.organization_id),
    getBonnetjesMedewerkerRows(supabase, profile),
  ]);
  if (!settings.basecone) return json(409, { fout: "geen_basecone" });

  // Naam uit de scanner -> medewerker waarvoor deze gebruiker mag indienen.
  // Geen naam meegestuurd: de ingelogde medewerker zelf.
  const matches = g.mw
    ? medewerkers.filter((m) => m.naam === g.mw)
    : medewerkers.filter((m) => m.id === profile.employee_id);
  if (matches.length !== 1) return json(403, { fout: "medewerker" });
  const employeeId = matches[0].id;
  g.mw = matches[0].naam;

  // Het bonnummer moet door deze gebruiker zijn aangevraagd (route /nummer)
  const { data: reservering, error: nummerFout } = await supabase
    .from("bonnetjes_nummers")
    .select("claim_number")
    .eq("claim_number", g.bonnummer)
    .eq("reserved_by", profile.id)
    .maybeSingle();
  if (nummerFout) {
    console.error("versturen nummer:", nummerFout);
    return json(500, { fout: "opslaan" });
  }
  if (!reservering) return json(409, { fout: "nummer" });

  const jaar = g.bonnummer.slice(2, 6);
  const fileName = `${g.bonnummer}${g.datum ? "_" + g.datum : ""}.pdf`;
  const path = `${employeeId}/${jaar}/${g.bonnummer}.pdf`;

  // Bestaat dit bonnummer al (herhaalde verzending)?
  const { data: bestaand, error: zoekFout } = await supabase
    .from("expense_claims")
    .select("id, employee_id, basecone_sent_at")
    .eq("claim_number", g.bonnummer)
    .maybeSingle();
  if (zoekFout) {
    console.error("versturen zoeken:", zoekFout);
    return json(500, { fout: "opslaan" });
  }
  if (bestaand && bestaand.employee_id !== employeeId) return json(409, { fout: "bonnummer_bestaat" });
  if (bestaand?.basecone_sent_at) return json(200, { id: bestaand.id, verstuurd: true, eerder: true });

  let claimId = bestaand?.id;
  if (!claimId) {
    const { error: uploadFout } = await supabase.storage
      .from(RECEIPTS_BUCKET)
      .upload(path, pdf, { contentType: "application/pdf", upsert: false });
    // "Duplicate": de PDF staat er al van een eerdere, half gelukte poging
    if (uploadFout && !/exists|duplicate/i.test(uploadFout.message)) {
      console.error("versturen upload:", uploadFout);
      return json(500, { fout: "opslaan" });
    }

    const { data: nieuw, error: insertFout } = await supabase
      .from("expense_claims")
      .insert({
        employee_id: employeeId,
        claim_number: g.bonnummer,
        amount: g.bedrag,
        description: g.omschrijving || null,
        receipt_date: g.datum || null,
        payment_method: g.bw || null,
        paid_from: g.bron,
        source_format: g.bron_formaat,
        animana_invoice_number: g.bron === "kas" ? g.animana : null,
        shop_name: g.winkel || null,
        receipt_reference: g.bonnr || null,
        receipt_storage_path: path,
        basecone_email: settings.basecone,
      })
      .select("id")
      .single();
    if (insertFout || !nieuw) {
      console.error("versturen insert:", insertFout);
      if (insertFout?.code === "23505") return json(409, { fout: "bonnummer_bestaat" });
      return json(insertFout?.code === "42501" ? 403 : 500, { fout: "opslaan" });
    }
    claimId = nieuw.id;
  }

  const mail = await mailNaarBasecone(settings.basecone, fileName, pdf, g, settings.admin);

  // Verzendstatus bijwerken: medewerkers hebben geen UPDATE-recht op
  // expense_claims, dus via de service-role client en alleen deze velden.
  const admin = createAdminClient();
  const { error: statusFout } = await admin
    .from("expense_claims")
    .update(
      mail.ok
        ? { basecone_sent_at: new Date().toISOString(), resend_message_id: mail.id, send_error: null, basecone_email: settings.basecone }
        : { send_error: mail.error },
    )
    .eq("id", claimId);
  if (statusFout) console.error("versturen status:", statusFout);

  if (!mail.ok) {
    console.error("versturen mail:", mail.error);
    return json(502, { fout: "mail", id: claimId });
  }
  return json(200, { id: claimId, verstuurd: true });
}
