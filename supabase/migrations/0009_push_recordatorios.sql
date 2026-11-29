-- Deduplicación de avisos push enviados para recordatorios (con app cerrada).
create table if not exists public.avisos_recordatorios_enviados (
  user_id uuid not null references auth.users (id) on delete cascade,
  recordatorio_id text not null,
  clave text not null,
  enviado_en timestamptz not null default now(),
  primary key (user_id, recordatorio_id, clave)
);

alter table public.avisos_recordatorios_enviados enable row level security;
