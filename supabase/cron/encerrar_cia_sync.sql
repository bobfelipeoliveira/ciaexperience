-- =====================================================================
-- CIA SYNC — ENCERRAMENTO DEFINITIVO (quando a planilha deixar de ser usada)
-- 1) No sistema: CIA SYNC → "Encerrar definitivamente" (marca a fonte como encerrada).
-- 2) Aqui: remove o agendamento e os segredos do robô.
-- Os pacientes, históricos e registros de sincronização são MANTIDOS.
-- Depois, em Supabase → Edge Functions, apague a função "cia-sync" e o segredo GOOGLE_SERVICE_ACCOUNT_JSON,
-- e no Google Cloud desative/exclua a chave da conta de serviço.
-- =====================================================================
select cron.unschedule('cia-sync-6h');
delete from vault.secrets where name in ('cia_sync_project_url', 'cia_sync_anon_key', 'cia_sync_cron_secret');
select count(*) as agendamentos_restantes from cron.job where jobname = 'cia-sync-6h';
