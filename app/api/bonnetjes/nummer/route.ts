// Geeft het bonnummer (B-<jaar>-<volgnummer>) voor een concept uit de scanner.
// Hetzelfde lokale id van dezelfde gebruiker krijgt altijd hetzelfde nummer
// terug (zie migratie 00000000000027), dus opnieuw proberen is veilig.
import { z } from "zod";
import { getCurrentProfile } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

function json(status: number, body: unknown) {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

const bodySchema = z.object({ id: z.string().regex(/^[A-Za-z0-9-]{4,40}$/) });

export async function POST(request: Request) {
  const profile = await getCurrentProfile();
  if (!profile || !profile.is_active) return json(401, { fout: "niet_ingelogd" });

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json(400, { fout: "gegevens" });

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("reserveer_bonnummer", { p_lokaal_id: parsed.data.id });
  if (error || !data) {
    console.error("bonnummer:", error);
    return json(error?.code === "42501" ? 403 : 500, { fout: "nummer" });
  }
  return json(200, { bonnummer: data });
}
