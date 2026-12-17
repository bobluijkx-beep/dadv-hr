-- RLS-tests voor de scannerinstellingen (00000000000024_bonnetjes_settings.sql).
--   supabase test db

begin;
select plan(5);

insert into public.organizations (id, name) values
  ('20000000-0000-0000-0000-000000000001', 'Test Org Bonnetjes');

insert into public.employees (id, organization_id, employee_number, first_name, last_name, is_active) values
  ('20000000-0000-0000-0000-000000000101', '20000000-0000-0000-0000-000000000001', 'B-001', 'Hanna', 'HR', true),
  ('20000000-0000-0000-0000-000000000102', '20000000-0000-0000-0000-000000000001', 'B-002', 'Erik', 'Employee', true);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, recovery_token, email_change_token_new, email_change)
values
  ('00000000-0000-0000-0000-000000000000', '20000000-0000-0000-0000-000000000401', 'authenticated', 'authenticated', 'hanna@test.local', 'x', now(), now(), now(), '{}', '{"organization_id":"20000000-0000-0000-0000-000000000001","role":"hr","employee_id":"20000000-0000-0000-0000-000000000101"}', '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', '20000000-0000-0000-0000-000000000402', 'authenticated', 'authenticated', 'erik@test.local', 'x', now(), now(), now(), '{}', '{"organization_id":"20000000-0000-0000-0000-000000000001","role":"employee","employee_id":"20000000-0000-0000-0000-000000000102"}', '', '', '', '');

-- Als HR (Hanna)
set local role authenticated;
set local "request.jwt.claims" = '{"sub": "20000000-0000-0000-0000-000000000401", "role": "authenticated"}';

select lives_ok(
  $$insert into public.org_settings (organization_id, category, key, value)
    values ('20000000-0000-0000-0000-000000000001', 'bonnetjes', 'instellingen', '{"basecone":"x@upload.basecone.com"}')$$,
  'hr can save the bonnetjes settings'
);

select throws_ok(
  $$insert into public.org_settings (organization_id, category, key, value)
    values ('20000000-0000-0000-0000-000000000001', 'pauzeregels', 'x', '{}')$$,
  '42501',
  null,
  'hr cannot write other org_settings categories'
);

-- Als medewerker (Erik)
set local "request.jwt.claims" = '{"sub": "20000000-0000-0000-0000-000000000402", "role": "authenticated"}';

select results_eq(
  $$select value ->> 'basecone' from public.org_settings where category = 'bonnetjes' and key = 'instellingen'$$,
  $$values ('x@upload.basecone.com')$$,
  'employee can read the bonnetjes settings'
);

update public.org_settings set value = '{"basecone":"hack@example.com"}'
  where category = 'bonnetjes' and key = 'instellingen';

select results_eq(
  $$select value ->> 'basecone' from public.org_settings where category = 'bonnetjes' and key = 'instellingen'$$,
  $$values ('x@upload.basecone.com')$$,
  'employee cannot change the bonnetjes settings'
);

select throws_ok(
  $$insert into public.org_settings (organization_id, category, key, value)
    values ('20000000-0000-0000-0000-000000000001', 'bonnetjes', 'ander', '{}')$$,
  '42501',
  null,
  'employee cannot add bonnetjes settings'
);

select * from finish();
rollback;
