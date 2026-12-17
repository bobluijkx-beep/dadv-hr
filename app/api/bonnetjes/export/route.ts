import type { NextRequest } from "next/server";
import { getCurrentProfile } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { listDeclaraties, PAID_FROM_LABEL, PAYMENT_METHOD_LABEL } from "@/lib/services/bonnetjes";

// CSV van de declaraties met dezelfde filters als de overzichtspagina.
// Puntkomma en komma-decimalen, zodat Excel (NL) het direct goed opent.
export async function GET(request: NextRequest) {
  const profile = await getCurrentProfile();
  if (!profile || !profile.is_active) return new Response("Niet ingelogd", { status: 401 });

  const sp = request.nextUrl.searchParams;
  const supabase = await createClient();
  const rows = await listDeclaraties(supabase, {
    maand: sp.get("maand") ?? undefined,
    status: sp.get("status") ?? undefined,
    bron: sp.get("bron") ?? undefined,
    zoek: sp.get("zoek") ?? undefined,
  });

  const cel = (v: unknown) => {
    let s = v == null ? "" : String(v);
    if (/^[=+\-@]/.test(s)) s = "'" + s; // geen formules in Excel
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const kop = ["Bonnummer", "Datum bon", "Medewerker", "Omschrijving", "Bedrag", "Betaalwijze", "Betaald uit", "Boekingsnr. kas", "Winkel", "Nr. op bon", "Aangeleverd als", "Status", "Naar Basecone"];
  const lijnen = rows.map((r) =>
    [
      r.claim_number,
      r.receipt_date,
      r.medewerker,
      r.description,
      r.amount == null ? "" : Number(r.amount).toFixed(2).replace(".", ","),
      r.payment_method ? PAYMENT_METHOD_LABEL[r.payment_method] : "",
      PAID_FROM_LABEL[r.paid_from],
      r.animana_invoice_number,
      r.shop_name,
      r.receipt_reference,
      r.source_format === "pdf" ? "PDF" : "Scan",
      r.status,
      r.basecone_sent_at ? r.basecone_sent_at.slice(0, 16).replace("T", " ") : r.send_error ? "mislukt" : "",
    ]
      .map(cel)
      .join(";"),
  );
  const csv = "\uFEFF" + [kop.join(";"), ...lijnen].join("\r\n");
  const naam = `declaraties${sp.get("maand") ? "-" + sp.get("maand") : ""}.csv`.replace(/[^a-z0-9.-]/gi, "");
  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${naam}"`,
      "cache-control": "private, no-store",
    },
  });
}
