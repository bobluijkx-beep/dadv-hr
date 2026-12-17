import { requireProfile } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { listDeclaraties, PAID_FROM_LABEL } from "@/lib/services/bonnetjes";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

type SearchParams = Promise<{ maand?: string; status?: string; bron?: string; zoek?: string }>;

const selectClass =
  "h-8 w-44 rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

const STATUS_LABEL: Record<string, string> = {
  ingediend: "Ingediend",
  goedgekeurd: "Goedgekeurd",
  afgewezen: "Afgewezen",
  betaald: "Betaald",
};

const euro = (n: number | null) => (n == null ? "—" : `€ ${Number(n).toFixed(2).replace(".", ",")}`);
const nlDatum = (iso: string | null) => (iso ? iso.split("-").reverse().join("-") : "—");

export default async function DeclaratiesPage({ searchParams }: { searchParams: SearchParams }) {
  const profile = await requireProfile();
  const params = await searchParams;
  const filters = {
    maand: params.maand || undefined,
    status: params.status && params.status !== "alle" ? params.status : undefined,
    bron: params.bron && params.bron !== "alle" ? params.bron : undefined,
    zoek: params.zoek || undefined,
  };

  const supabase = await createClient();
  const rows = await listDeclaraties(supabase, filters);
  const totaal = rows.reduce((a, r) => a + Number(r.amount ?? 0), 0);

  const exportQs = new URLSearchParams(
    Object.entries(filters).filter((e): e is [string, string] => typeof e[1] === "string"),
  ).toString();

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {profile.role === "admin" || profile.role === "hr"
            ? "Alle bonnen die met de scanner zijn verstuurd."
            : profile.role === "manager"
              ? "Verstuurde bonnen van jou en je team."
              : "Jouw verstuurde bonnen."}
        </p>
        <div className="flex gap-2">
          <Button variant="secondary" nativeButton={false} render={<a href={`/api/bonnetjes/export${exportQs ? "?" + exportQs : ""}`}>CSV downloaden</a>} />
          <Button nativeButton={false} render={<a href="/bonnetjes">Bon scannen</a>} />
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Zoeken en filteren</CardTitle>
        </CardHeader>
        <CardContent>
          <form className="flex flex-wrap items-end gap-3" method="get">
            <div className="flex flex-col gap-1">
              <label htmlFor="zoek" className="text-xs text-muted-foreground">
                Bonnummer (Tikkie)
              </label>
              <Input id="zoek" name="zoek" defaultValue={params.zoek ?? ""} placeholder="B261217-…" className="w-44" />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="maand" className="text-xs text-muted-foreground">
                Maand (datum bon)
              </label>
              <Input id="maand" name="maand" type="month" defaultValue={params.maand ?? ""} className="w-44" />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="bron" className="text-xs text-muted-foreground">
                Betaald uit
              </label>
              <select id="bron" name="bron" defaultValue={params.bron ?? "alle"} className={selectClass}>
                <option value="alle">Alles</option>
                {Object.entries(PAID_FROM_LABEL).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="status" className="text-xs text-muted-foreground">
                Status
              </label>
              <select id="status" name="status" defaultValue={params.status ?? "alle"} className={selectClass}>
                <option value="alle">Alle</option>
                {Object.entries(STATUS_LABEL).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <Button type="submit" variant="secondary">
              Filteren
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="pt-6">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Bonnummer</TableHead>
                <TableHead>Datum</TableHead>
                <TableHead>Medewerker</TableHead>
                <TableHead>Omschrijving</TableHead>
                <TableHead>Betaald uit</TableHead>
                <TableHead className="text-right">Bedrag</TableHead>
                <TableHead>Basecone</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">PDF</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={9} className="text-center text-muted-foreground">
                    Geen bonnen gevonden.
                  </TableCell>
                </TableRow>
              )}
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="font-mono text-xs">{r.claim_number ?? "—"}</TableCell>
                  <TableCell>{nlDatum(r.receipt_date)}</TableCell>
                  <TableCell>{r.medewerker || "—"}</TableCell>
                  <TableCell>
                    {r.description || (r.source_format === "pdf" ? "Factuur (PDF)" : "—")}
                    {r.paid_from === "kas" && r.animana_invoice_number && (
                      <span className="block text-xs text-muted-foreground">Boekingsnr. {r.animana_invoice_number}</span>
                    )}
                  </TableCell>
                  <TableCell>{PAID_FROM_LABEL[r.paid_from]}</TableCell>
                  <TableCell className="text-right tabular-nums">{euro(r.amount)}</TableCell>
                  <TableCell>
                    {r.basecone_sent_at ? (
                      <Badge variant="default">Verstuurd</Badge>
                    ) : r.send_error ? (
                      <Badge variant="destructive" title={r.send_error}>
                        Mislukt
                      </Badge>
                    ) : (
                      <Badge variant="secondary">Nog niet</Badge>
                    )}
                  </TableCell>
                  <TableCell>{STATUS_LABEL[r.status] ?? r.status}</TableCell>
                  <TableCell className="text-right">
                    {r.receipt_storage_path ? (
                      <a href={`/api/bonnetjes/pdf/${r.id}`} className="text-sm font-medium hover:underline">
                        Openen
                      </a>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
            {rows.length > 0 && (
              <tfoot>
                <TableRow>
                  <TableCell colSpan={5} className="font-medium">
                    {rows.length} {rows.length === 1 ? "bon" : "bonnen"}
                    {rows.length === 500 ? " (eerste 500; verfijn de filters)" : ""}
                  </TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{euro(totaal)}</TableCell>
                  <TableCell colSpan={3} />
                </TableRow>
              </tfoot>
            )}
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
