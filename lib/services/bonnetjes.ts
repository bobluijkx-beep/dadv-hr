import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "@/lib/supabase/database.types";
import type { Profile } from "@/lib/auth/session";

type Client = SupabaseClient<Database>;

/** Plek van de scannerinstellingen in org_settings (zie migratie 00000000000024). */
export const BONNETJES_CATEGORY = "bonnetjes";
export const BONNETJES_KEY = "instellingen";

export const bonnetjesSettingsSchema = z.object({
  admin: z.string().trim().min(1).max(120),
  omschrijvingen: z.array(z.string().trim().min(1).max(80)).max(50),
  basecone: z.union([z.literal(""), z.string().trim().email().max(200)]),
});

export type BonnetjesSettings = z.infer<typeof bonnetjesSettingsSchema>;

/** Dezelfde standaardwaarden als in de scanner zelf. */
export const DEFAULT_BONNETJES_SETTINGS: BonnetjesSettings = {
  admin: "Dierenarts aan de Vliet",
  omschrijvingen: ["Lunch", "Thee en koffie", "Schoonmaakmiddelen", "Kantoorartikelen", "Parkeren", "Reiskosten"],
  basecone: "",
};

export function canManageBonnetjes(profile: Profile) {
  return profile.role === "admin" || profile.role === "hr";
}

function fullName(e: { first_name: string; insertion: string | null; last_name: string }) {
  return [e.first_name, e.insertion, e.last_name].filter((p) => p && p.trim()).join(" ");
}

export async function getBonnetjesSettings(supabase: Client, organizationId: string): Promise<BonnetjesSettings> {
  const { data, error } = await supabase
    .from("org_settings")
    .select("value")
    .eq("organization_id", organizationId)
    .eq("category", BONNETJES_CATEGORY)
    .eq("key", BONNETJES_KEY)
    .maybeSingle();
  if (error) throw error;
  // Ongeldige of ontbrekende velden vallen terug op de standaard, per veld.
  const stored = (data?.value ?? {}) as Record<string, unknown>;
  const out = { ...DEFAULT_BONNETJES_SETTINGS };
  for (const k of Object.keys(out) as (keyof BonnetjesSettings)[]) {
    const parsed = bonnetjesSettingsSchema.shape[k].safeParse(stored[k]);
    if (parsed.success) (out as Record<string, unknown>)[k] = parsed.data;
  }
  return out;
}

export async function saveBonnetjesSettings(supabase: Client, organizationId: string, settings: BonnetjesSettings) {
  // RLS (admin/hr, alleen categorie 'bonnetjes') is de echte grens.
  const { error } = await supabase.from("org_settings").upsert(
    {
      organization_id: organizationId,
      category: BONNETJES_CATEGORY,
      key: BONNETJES_KEY,
      value: settings,
    },
    { onConflict: "organization_id,category,key" },
  );
  if (error) throw error;
}

/**
 * Medewerkers voor wie deze gebruiker een bon mag indienen (keuzelijst in de
 * scanner). admin/hr: alle actieve medewerkers; anderen alleen zichzelf — dat
 * volgt de insert-policies op expense_claims (een leidinggevende mag niet
 * namens het team declareren).
 */
export async function getBonnetjesMedewerkerRows(supabase: Client, profile: Profile) {
  if (!canManageBonnetjes(profile) && !profile.employee_id) return [];
  let query = supabase
    .from("employees")
    .select("id, first_name, insertion, last_name")
    .eq("is_active", true)
    .is("deleted_at", null)
    .order("first_name", { ascending: true })
    .order("last_name", { ascending: true });
  if (!canManageBonnetjes(profile)) query = query.eq("id", profile.employee_id!);
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []).map((e) => ({ id: e.id, naam: fullName(e) }));
}

export async function getBonnetjesMedewerkers(supabase: Client, profile: Profile) {
  const rows = await getBonnetjesMedewerkerRows(supabase, profile);
  const self = rows.find((e) => e.id === profile.employee_id);
  return {
    medewerker: self ? self.naam : "",
    medewerkers: [...new Set(rows.map((e) => e.naam))],
  };
}

// ---------------------------------------------------------------------
// Declaraties (verstuurde bonnen)
// ---------------------------------------------------------------------

export const RECEIPTS_BUCKET = "receipts";

/**
 * Wat de scanner bij "Versturen" meestuurt (veldnamen van de scanner).
 * Per betaalwijze verplicht:
 *   eigen (voorgeschoten, Tikkie): bedrag en omschrijving
 *   kas: boekingsnummer (animana)
 *   onbetaald (factuur, later via Twinfield): niets
 * Overige velden zijn optioneel: Basecone leest de bon/factuur zelf.
 */
const optioneleTekst = (max: number) => z.string().trim().max(max).catch("");
export const verstuurSchema = z
  .object({
    bonnummer: z.string().regex(/^B-\d{4}-\d{4,6}$/),
    mw: optioneleTekst(200),
    bron: z.enum(["eigen", "kas", "onbetaald", "zakelijk"]),
    bron_formaat: z.enum(["scan", "pdf"]).catch("scan"),
    datum: z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]).catch(""),
    bedrag: z.number().positive().max(999999.99).nullable().catch(null),
    bw: z.enum(["pin", "contant", "creditcard", "anders", ""]).catch(""),
    omschrijving: optioneleTekst(200),
    animana: optioneleTekst(60),
    winkel: optioneleTekst(120),
    bonnr: optioneleTekst(60),
  })
  .refine((v) => v.bron !== "eigen" || (v.bedrag !== null && v.omschrijving !== ""), { path: ["bedrag"] })
  .refine((v) => v.bron !== "kas" || (v.animana !== "" && !/^P-\d{4}-$/i.test(v.animana)), { path: ["animana"] });

export type Verstuur = z.infer<typeof verstuurSchema>;

export const PAID_FROM_LABEL = {
  eigen: "Voorgeschoten (Tikkie)",
  kas: "Kas praktijk",
  onbetaald: "Nog niet betaald",
  zakelijk: "Praktijkpas",
} as const;
export const PAYMENT_METHOD_LABEL = { pin: "Pin", contant: "Contant", creditcard: "Creditcard", anders: "Anders" } as const;

export type DeclaratieFilters = {
  maand?: string; // JJJJ-MM
  status?: string;
  bron?: string;
  zoek?: string;
};

/** Zichtbaarheid bepaalt RLS (admin/hr alles, leidinggevende team, medewerker eigen). */
export async function listDeclaraties(supabase: Client, filters: DeclaratieFilters = {}) {
  let query = supabase
    .from("expense_claims")
    .select(
      "id, claim_number, receipt_date, amount, description, paid_from, source_format, payment_method, animana_invoice_number, shop_name, receipt_reference, status, basecone_sent_at, send_error, receipt_storage_path, created_at, employee:employees!expense_claims_employee_id_fkey(id, first_name, insertion, last_name)",
    )
    .order("receipt_date", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false })
    .limit(500);

  if (filters.maand && /^\d{4}-\d{2}$/.test(filters.maand)) {
    const [y, m] = filters.maand.split("-").map(Number);
    const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
    query = query.gte("receipt_date", `${filters.maand}-01`).lt("receipt_date", next);
  }
  if (filters.status && ["ingediend", "goedgekeurd", "afgewezen", "betaald"].includes(filters.status)) {
    query = query.eq("status", filters.status as "ingediend");
  }
  if (filters.bron && ["eigen", "kas", "onbetaald", "zakelijk"].includes(filters.bron)) {
    query = query.eq("paid_from", filters.bron as "eigen");
  }
  const zoek = filters.zoek?.trim().toUpperCase().replace(/[^A-Z0-9-]/g, "");
  if (zoek) query = query.ilike("claim_number", `%${zoek}%`);

  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []).map((r) => ({ ...r, medewerker: r.employee ? fullName(r.employee) : "" }));
}

export type Declaratie = Awaited<ReturnType<typeof listDeclaraties>>[number];
