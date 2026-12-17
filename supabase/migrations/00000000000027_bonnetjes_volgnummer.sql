-- Bonnummers uit de scanner: B-<jaar>-<volgnummer>, per kalenderjaar
-- doorlopend vanaf 0001 (B-2027-0001 is de eerste bon van 2027).
--
-- De scanner werkt met een eigen (lokaal) id per concept. Pas bij versturen
-- vraagt hij via reserveer_bonnummer(lokaal_id) een nummer aan; dezelfde
-- gebruiker + hetzelfde lokale id krijgt altijd hetzelfde nummer terug, zodat
-- een mislukte en herhaalde verzending geen nieuw nummer verbruikt.
-- Het jaar is het jaar van aanvragen (tijdzone Europe/Amsterdam).

create table public.bonnetjes_nummers (
  claim_number text primary key,
  organization_id uuid not null references public.organizations (id),
  jaar int not null,
  volgnummer int not null check (volgnummer > 0),
  lokaal_id text not null,
  reserved_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  unique (jaar, volgnummer),
  unique (reserved_by, lokaal_id)
);

alter table public.bonnetjes_nummers enable row level security;

-- Lezen: eigen nummers; admin/hr alles binnen de eigen organisatie.
-- Schrijven gaat alleen via de functie hieronder.
create policy "read own or org bonnummers" on public.bonnetjes_nummers
  for select to authenticated
  using (
    reserved_by = auth.uid()
    or (organization_id = public.auth_organization_id() and public.auth_role() in ('admin', 'hr'))
  );

create or replace function public.reserveer_bonnummer(p_lokaal_id text)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_profiel public.profiles%rowtype;
  v_nummer text;
  v_jaar int;
  v_volgnummer int;
begin
  select * into v_profiel from public.profiles where id = auth.uid();
  if not found or not v_profiel.is_active then
    raise exception 'Niet ingelogd' using errcode = '42501';
  end if;
  if p_lokaal_id is null or p_lokaal_id !~ '^[A-Za-z0-9-]{4,40}$' then
    raise exception 'Ongeldig id' using errcode = '22023';
  end if;

  select claim_number into v_nummer
  from public.bonnetjes_nummers
  where reserved_by = auth.uid() and lokaal_id = p_lokaal_id;
  if found then
    return v_nummer;
  end if;

  v_jaar := extract(year from (now() at time zone 'Europe/Amsterdam'))::int;
  -- één uitgifte tegelijk per jaar, zodat er geen dubbele volgnummers ontstaan
  perform pg_advisory_xact_lock(hashtext('bonnetjes_nummers'), v_jaar);

  select coalesce(max(volgnummer), 0) + 1 into v_volgnummer
  from public.bonnetjes_nummers
  where jaar = v_jaar;

  v_nummer := 'B-' || v_jaar || '-' || lpad(v_volgnummer::text, 4, '0');

  insert into public.bonnetjes_nummers (claim_number, organization_id, jaar, volgnummer, lokaal_id, reserved_by)
  values (v_nummer, v_profiel.organization_id, v_jaar, v_volgnummer, p_lokaal_id, auth.uid());

  return v_nummer;
end;
$$;

revoke all on function public.reserveer_bonnummer(text) from public, anon;
grant execute on function public.reserveer_bonnummer(text) to authenticated;
