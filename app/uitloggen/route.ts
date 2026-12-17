// Uitloggen vanuit pagina's buiten de React-app (zoals de bonnetjesscanner).
// Alleen POST, zodat een link of afbeelding elders niemand kan uitloggen.
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function POST(request: Request) {
  const supabase = await createClient();
  await supabase.auth.signOut();
  return NextResponse.redirect(new URL("/login", request.url), 303);
}
