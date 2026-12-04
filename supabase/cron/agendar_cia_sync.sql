-- =====================================================================
-- CIA SYNC — AGENDAMENTO (Supabase Cron = extensões pg_cron + pg_net)
-- Executar no SQL Editor SOMENTE depois de:
--   1) migrations 006 e 007;  2) Edge Function "cia-sync" publicada;
--   3) segredos da função configurados (GOOGLE_SERVICE_ACCOUNT_JSON e CIA_SYNC_CRON_SECRET).
--
-- O pg_cron trabalha em UTC. Brasília (America/Sao_Paulo) = UTC-3, sem horário de verão
-- desde 2019. Portanto 00h, 06h, 12h e 18h de Brasília = 03h, 09h, 15h e 21h UTC.
-- Se o horário de verão voltar a existir, troque a expressão por '0 2,8,14,20 * * *' no período.
--
-- ANTES DE EXECUTAR, troque os 3 textos entre <...>. Não salve esta consulta com os valores
-- preenchidos (depois de executar, apague o texto do editor). Nunca coloque os valores no GitHub.
-- =====================================================================
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Guarda a URL do projeto, a chave pública (anon/publishable) e o segredo do robô no Vault (criptografado)
select vault.create_secret('<URL DO PROJETO, ex.: https://abcdefgh.supabase.co>', 'cia_sync_project_url');
select vault.create_secret('<CHAVE PUBLICA anon/publishable>', 'cia_sync_anon_key');
select vault.create_secret('<MESMO TEXTO DO SEGREDO CIA_SYNC_CRON_SECRET>', 'cia_sync_cron_secret');

-- Agenda (se já existir com o mesmo nome, é substituída)
select cron.schedule(
  'cia-sync-6h',
  '0 3,9,15,21 * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'cia_sync_project_url') || '/functions/v1/cia-sync',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cia_sync_anon_key'),
      'x-cia-sync-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cia_sync_cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
  $$
);

-- Conferência: deve listar "cia-sync-6h" com o horário 0 3,9,15,21 * * *
select jobid, jobname, schedule, active from cron.job where jobname = 'cia-sync-6h';
