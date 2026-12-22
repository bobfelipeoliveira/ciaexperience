-- Backup ANTES da migração 015 (Cuidados Paliativos · Etapa A).
-- Copia as tabelas que a 015 altera para um esquema separado, fechado para o site (anon/authenticated).
-- Não altera nada no esquema public. Pode ser executado mais de uma vez (recria as cópias).
create schema if not exists backup_antes_015;
revoke all on schema backup_antes_015 from public, anon, authenticated;
do $$
declare t text;
begin
  foreach t in array array['modules','patients','care_episodes','care_tasks','care_team_members','care_events',
                           'care_sync_sources','care_sync_runs','care_sync_rows','care_sync_changes'] loop
    execute format('drop table if exists backup_antes_015.%I', t);
    execute format('create table backup_antes_015.%I as table public.%I', t, t);
  end loop;
end $$;
-- Conferência: quantas linhas foram copiadas
select 'patients' as tabela, count(*) from backup_antes_015.patients
union all select 'care_episodes', count(*) from backup_antes_015.care_episodes
union all select 'care_tasks', count(*) from backup_antes_015.care_tasks;
