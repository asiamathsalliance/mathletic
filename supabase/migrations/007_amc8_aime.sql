-- Add AMC 8 and AIME competitions; allow AIME I/II variants.

alter table public.questions
  drop constraint if exists questions_competition_check;

alter table public.questions
  add constraint questions_competition_check
  check (
    competition in (
      'AMC8',
      'AMC10',
      'AMC12',
      'AIME',
      'HSC',
      'IB',
      'AP',
      'A_LEVEL'
    )
  );

alter table public.questions
  drop constraint if exists questions_amc_variant_check;

alter table public.questions
  add constraint questions_amc_variant_check
  check (amc_variant is null or amc_variant in ('A', 'B', 'I', 'II'));
