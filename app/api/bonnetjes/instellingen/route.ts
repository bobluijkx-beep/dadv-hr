import { getCurrentProfile } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import {
  bonnetjesSettingsSchema,
  canManageBonnetjes,
  getBonnetjesSettings,
  saveBonnetjesSettings,
} from "@/lib/services/bonnetjes";

function json(status: number, body: unknown) {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

export async function GET() {
  const profile = await getCurrentProfile();
  if (!profile || !profile.is_active) return json(401, { fout: "niet_ingelogd" });
  const supabase = await createClient();
  return json(200, { instellingen: await getBonnetjesSettings(supabase, profile.organization_id) });
}

export async function PUT(request: Request) {
  const profile = await getCurrentProfile();
  if (!profile || !profile.is_active) return json(401, { fout: "niet_ingelogd" });
  // UX-check; RLS weigert het opslaan voor andere rollen ook zelf.
  if (!canManageBonnetjes(profile)) return json(403, { fout: "geen_rechten" });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json(400, { fout: "ongeldig" });
  }
  const parsed = bonnetjesSettingsSchema.safeParse(body);
  if (!parsed.success) return json(400, { fout: "ongeldig" });
  const settings = { ...parsed.data, omschrijvingen: [...new Set(parsed.data.omschrijvingen)] };

  const supabase = await createClient();
  try {
    await saveBonnetjesSettings(supabase, profile.organization_id, settings);
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === "42501") return json(403, { fout: "geen_rechten" });
    console.error("bonnetjes instellingen:", e);
    return json(500, { fout: "opslaan" });
  }
  return json(200, { instellingen: settings });
}
