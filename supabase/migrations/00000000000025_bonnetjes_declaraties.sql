-- Bonnetjesscanner: verstuurde bonnen worden declaraties (expense_claims).
--
-- Flow (app/api/bonnetjes/versturen/route.ts):
--   1. PDF naar private bucket `receipts`: {employee_id}/{jaar}/{claim_number}.pdf
--   2. rij in expense_claims (RLS: medewerker alleen voor zichzelf, admin/hr voor iedereen)
--   3. PDF via Resend als bijlage naar het Basecone-uploadadres
--   4. verzendgegevens (basecone_sent_at e.d.) worden met de service-role client
--      bijgewerkt: een medewerker heeft bewust geen UPDATE-recht op expense_claims.
--
-- claim_number is het bonnummer dat de scanner op de PDF zet en dat in de
-- Tikkie-omschrijving komt (bijv. B261217-K7QZ); uniek, zodat een herhaalde
-- verzending geen dubbele declaratie maakt.

create type public.expense_paid_from as enum ('eigen', 'kas', 'zakelijk');
create type public.expense_payment_method as enum ('pin', 'contant', 'creditcard', 'anders');

alter table public.expense_claims
  add column claim_number text,
  add column receipt_date date,
  add column payment_method public.expense_payment_method,
  add column paid_from public.expense_paid_from not null default 'eigen',
  add column animana_invoice_number text,
  add column shop_name text,
  add column receipt_reference text,
  add column submitted_by uuid references public.profiles (id) default auth.uid(),
  add column basecone_email text,
  add column basecone_sent_at timestamptz,
  add column resend_message_id text,
  add column send_error text;

create unique index expense_claims_claim_number_idx on public.expense_claims (claim_number)
  where claim_number is not null;
create index expense_claims_receipt_date_idx on public.expense_claims (receipt_date);

alter table public.expense_claims
  add constraint expense_claims_kas_needs_animana
  check (paid_from <> 'kas' or coalesce(animana_invoice_number, '') <> '');

-- Wijzigingen aan declaraties in het audit_log, net als bij overuren en verlof.
create trigger audit_log
  after insert or update or delete on public.expense_claims
  for each row execute function public.audit_log_trigger();

-- Private bucket voor de PDF's (config.toml regelt alleen de lokale bucket).
insert into storage.buckets (id, name, public, file_size_limit)
values ('receipts', 'receipts', false, 10485760) -- 10 MiB, zoals config.toml
on conflict (id) do nothing;

-- Alleen uploaden via RLS; downloaden gaat altijd via een kortlevende signed URL
-- die de server maakt nadat de expense_claims-rij via RLS zichtbaar bleek
-- (zelfde opzet als de documents-bucket, migratie 00000000000022).
create policy "admin/hr upload any receipt" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'receipts' and public.auth_role() in ('admin', 'hr'));

create policy "employee uploads own receipts" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'receipts'
    and (storage.foldername(name))[1] = public.auth_employee_id()::text
  );
