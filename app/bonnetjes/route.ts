import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse, type NextRequest } from "next/server";
import { getCurrentProfile } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import {
  canManageBonnetjes,
  getBonnetjesMedewerkers,
  getBonnetjesSettings,
} from "@/lib/services/bonnetjes";

// De scanner is één zelfstandige, schermvullende HTML-pagina (camera, OpenCV,
// PDF) en draait dus buiten de portal-layout. Deze route laat hem alleen zien
// aan ingelogde gebruikers en geeft hem bij het openen de medewerkers en
// instellingen uit Supabase mee via window.SCAN_CONFIG.
// Het bestand wordt meegenomen in de serverbundel via outputFileTracingIncludes
// in next.config.ts.
const SCANNER_FILE = path.join(process.cwd(), "lib", "bonnetjes", "scanner.html");

/** JSON veilig in een <script>-blok (geen </script> of HTML-commentaar uit namen). */
function scriptJson(value: unknown) {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");
}

export async function GET(request: NextRequest) {
  const profile = await getCurrentProfile();
  if (!profile || !profile.is_active) {
    const login = new URL("/login", request.url);
    login.searchParams.set("next", "/bonnetjes");
    return NextResponse.redirect(login);
  }

  const supabase = await createClient();
  const [settings, { medewerker, medewerkers }, html] = await Promise.all([
    getBonnetjesSettings(supabase, profile.organization_id),
    getBonnetjesMedewerkers(supabase, profile),
    readFile(SCANNER_FILE, "utf8"),
  ]);

  const config = {
    portalUrl: "/",
    ocrUrl: "/api/bonnetjes/lees-bon",
    settingsUrl: "/api/bonnetjes/instellingen",
    sendUrl: "/api/bonnetjes/versturen",
    nummerUrl: "/api/bonnetjes/nummer",
    logoutUrl: "/uitloggen",
    settings,
    medewerker,
    medewerkers,
    kanBeheren: canManageBonnetjes(profile),
    rol: profile.role,
  };
  const inject = `<script>window.SCAN_CONFIG = ${scriptJson(config)};</script>\n`;
  const page = html.replace("</head>", `${inject}</head>`);

  return new NextResponse(page, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      // persoonlijke gegevens (namen): nooit in een gedeelde cache
      "cache-control": "private, no-store",
    },
  });
}
