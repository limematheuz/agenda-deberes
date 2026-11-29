-- Ejecutar una vez en el SQL Editor de Supabase, sustituyendo TU_CRON_SECRET por el mismo valor
-- configurado en `supabase secrets set CRON_SECRET=...`.
-- Se ejecuta cada 5 minutos para disparar avisos de tareas con hora exacta, recordatorios y resúmenes
-- diarios incluso cuando la app está completamente cerrada.
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Limpiar trabajos antiguos si existían
do $$
begin
  perform cron.unschedule('avisos-manana');
exception when others then null;
end $$;

do $$
begin
  perform cron.unschedule('avisos-tarde');
exception when others then null;
end $$;

do $$
begin
  perform cron.unschedule('avisos-push-5min');
exception when others then null;
end $$;

select cron.schedule('avisos-push-5min', '*/5 * * * *', $$
  select net.http_post(
    url := 'https://henwpuqmmlqwwrucuqcm.supabase.co/functions/v1/enviar-avisos',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', 'TU_CRON_SECRET'
    ),
    body := '{"modo":"cron"}'::jsonb
  )
$$);
