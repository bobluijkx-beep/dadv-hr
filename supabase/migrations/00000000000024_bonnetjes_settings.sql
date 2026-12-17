-- Bonnetjesscanner (/bonnetjes): de scannerinstellingen (standaardomschrijvingen,
-- Basecone-uploadadres, naam administratie) staan als één rij in org_settings:
--   category = 'bonnetjes', key = 'instellingen', value = jsonb.
--
-- Lezen kan iedereen in de organisatie al via "select org_settings in own org"
-- (de scanner heeft de omschrijvingen nodig voor elke medewerker).
-- Wijzigen kon alleen admin ("admin manages org_settings"). Deze policy laat ook
-- HR wijzigen, maar uitsluitend in de categorie 'bonnetjes' — pauzeregels en
-- andere organisatie-instellingen blijven alleen voor admin.
--
-- De medewerkerslijst van de scanner komt rechtstreeks uit `employees`
-- (zichtbaarheid volgens de bestaande RLS), niet uit deze instellingen.

create policy "admin/hr manage bonnetjes settings" on public.org_settings
  for all to authenticated
  using (
    public.auth_role() in ('admin', 'hr')
    and organization_id = public.auth_organization_id()
    and category = 'bonnetjes'
  )
  with check (
    public.auth_role() in ('admin', 'hr')
    and organization_id = public.auth_organization_id()
    and category = 'bonnetjes'
  );
