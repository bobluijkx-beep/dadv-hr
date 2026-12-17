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
 * Namen voor de keuzelijst "Medewerker" in de scanner.
 * admin/hr: alle actieve medewerkers. Anderen: zichzelf, plus (leidinggevende)
 * de eigen directe medewerkers. Wat iemand mag zien bepaalt RLS; hier wordt
 * alleen de eigen leidinggevende weggefilterd, die RLS ook toont.
 */
export async function getBonnetjesMedewerkers(supabase: Client, profile: Profile) {
  const { data, error } = await supabase
    .from("employees")
    .select("id, first_name, insertion, last_name, manager_id")
    .eq("is_active", true)
    .is("deleted_at", null)
    .order("first_name", { ascending: true })
    .order("last_name", { ascending: true });
  if (error) throw error;

  const rows = (data ?? []).filter(
    (e) =>
      canManageBonnetjes(profile) ||
      e.id === profile.employee_id ||
      (profile.role === "manager" && e.manager_id === profile.employee_id),
  );
  const self = rows.find((e) => e.id === profile.employee_id);
  return {
    medewerker: self ? fullName(self) : "",
    medewerkers: [...new Set(rows.map(fullName))],
  };
}
