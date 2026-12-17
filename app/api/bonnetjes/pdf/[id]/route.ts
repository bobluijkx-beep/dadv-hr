import { NextResponse } from "next/server";
import { getCurrentProfile } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { RECEIPTS_BUCKET } from "@/lib/services/bonnetjes";

// PDF van een declaratie openen. Eerst via RLS controleren dat de gebruiker de
// declaratie mag zien; pas dan een kortlevende signed URL maken (zelfde opzet
// als de documents-bucket).
export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const profile = await getCurrentProfile();
  if (!profile || !profile.is_active) return new NextResponse("Niet ingelogd", { status: 401 });

  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new NextResponse("Niet gevonden", { status: 404 });

  const supabase = await createClient();
  const { data } = await supabase
    .from("expense_claims")
    .select("receipt_storage_path, claim_number")
    .eq("id", id)
    .maybeSingle();
  if (!data?.receipt_storage_path) return new NextResponse("Niet gevonden", { status: 404 });

  const { data: signed, error } = await createAdminClient()
    .storage.from(RECEIPTS_BUCKET)
    .createSignedUrl(data.receipt_storage_path, 60, { download: `${data.claim_number ?? "bon"}.pdf` });
  if (error || !signed) return new NextResponse("PDF niet gevonden", { status: 404 });
  return NextResponse.redirect(signed.signedUrl);
}
