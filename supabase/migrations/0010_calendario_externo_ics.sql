-- Soporte para eventos importados y sincronizados desde calendarios externos (.ics / Sallenet / Moodle).
alter table public.tareas
  add column if not exists external_uid text,
  add column if not exists external_data jsonb;

create unique index if not exists tareas_user_external_uid_idx
  on public.tareas (user_id, external_uid)
  where external_uid is not null;

alter table public.agenda_preferencias
  add column if not exists calendario_externo jsonb not null default '{}'::jsonb;
