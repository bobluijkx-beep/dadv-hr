-- Bonnetjesscanner: drie soorten aanlevering met elk eigen verplichte velden.
--   eigen      voorgeschoten, terug via Tikkie: bedrag en omschrijving verplicht (app)
--   kas        betaald uit de kas: boekingsnummer verplicht (constraint uit migratie 25)
--   onbetaald  factuur die nog betaald moet worden (later via Twinfield): geen extra gegevens
-- Basecone leest de bon/factuur zelf, dus bedrag, datum en omschrijving zijn
-- niet meer altijd bekend.

alter type public.expense_paid_from add value if not exists 'onbetaald';

alter table public.expense_claims
  alter column amount drop not null,
  alter column description drop not null,
  -- scan (foto/scan van een bon, door de app tot PDF gemaakt) of pdf (origineel bestand)
  add column source_format text not null default 'scan' check (source_format in ('scan', 'pdf'));
