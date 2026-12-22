-- Testes da migração 015 (Cuidados Paliativos · Etapa A). DADOS 100% FICTÍCIOS. NÃO executar em produção.
\set QUIET on
\pset pager off
create or replace function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin execute sql; raise notice 'FALHOU (deveria bloquear): %', label;
exception when others then raise notice 'OK bloqueado: % -> %', label, left(sqlerrm, 90); end $$;
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if coalesce(ok, false) then raise notice 'OK: %', label; else raise notice 'FALHOU: %', label; end if; end $$;
create or replace function pg_temp.as_user(u uuid) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', coalesce(u::text,''), false); end $$;

\ir ../migrations/015_cuidados_paliativos_etapa_a.sql
\ir ../migrations/015_cuidados_paliativos_etapa_a.sql
\set QUIET on
select pg_temp.check((select name from public.modules where key = 'palliative_care') = 'Cuidados Paliativos', 'módulo renomeado');
select pg_temp.check((select count(*) from public.care_sync_sources where name = 'Planilha da equipe médica (CCP)') = 1, 'fonte da planilha criada uma única vez (idempotente)');
select id as src from public.care_sync_sources where name = 'Planilha da equipe médica (CCP)' \gset
select pg_temp.check((select key_columns = array['Nome','Região'] and mapping->>'ID' = 'external_id' and mapping->>'Data de nascimento' = 'birth_date'
                      from public.care_sync_sources where id = :'src'), 'identificador Nome + Região; colunas ID e Data de nascimento previstas');

set role authenticated;
-- Dicionário: só quem importa mantém; grafias diferentes viram um nome padrão
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f1');
select public.care_alias_save('MEDICO', 'Dra. Rota  Ficticia', 'Dra Rota Ficticia');
select public.care_alias_save('MEDICO', 'rota ficticia', 'Dra Rota Ficticia');
select public.care_alias_save('OPERADORA', 'Op Ficticia Saude', 'Operadora Ficticia');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c3');
select pg_temp.expect_fail($$select public.care_alias_save('MEDICO','x y','Z Z')$$, 'perfil sem importação altera dicionário');

-- Importação no formato da planilha da equipe médica (colunas ID e Data de nascimento ausentes)
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f1');
select public.care_sync_ingest(:'src', 'ARQUIVO', '[
  {"row":2,"values":{"Nome":"Ana Ficticia CP","OPS":"op ficticia saude","Frequencia":"Mensal","Região":"Bairro Ficticio","Agendada":"10/01/2027","Médico Rota":"DRA. ROTA FICTICIA","Medico Paliaivista":"Dr Paliativista Ficticio"}},
  {"row":3,"values":{"Nome":"Bruno Ficticio CP","Frequencia":"Avaliar","Região":"Outro Bairro","Médico Rota":"rota ficticia"}},
  {"row":4,"values":{"Nome":"Carla Ficticia CP","Frequencia":"Hospitalização","Região":"Bairro Ficticio","Agendada":"Rota - texto livre"}},
  {"row":5,"values":{"Nome":"Ana Ficticia CP","Frequencia":"Mensal","Região":"Bairro Ficticio"}},
  {"row":6,"values":{"Nome":"Ana Ficticia CP","Frequencia":"Quinzenal","Região":"Bairro Distante"}}
]') as r1 \gset
select pg_temp.check((:'r1'::jsonb->'contagens'->>'novas')::int = 4, '4 cadastros (mesmo nome em outra região é outro registro)');
select pg_temp.check((:'r1'::jsonb->'contagens'->>'duplicidades')::int = 1, 'mesmo nome + mesma região: duplicidade para revisão (não mescla)');
select id as a from patients where full_name = 'Ana Ficticia CP' and neighborhood = 'Bairro Ficticio' \gset
select id as b from patients where full_name = 'Bruno Ficticio CP' \gset
select id as c from patients where full_name = 'Carla Ficticia CP' \gset
select pg_temp.check((select health_plan from patients where id = :'a') = 'Operadora Ficticia', 'operadora padronizada pelo dicionário');
select pg_temp.check((select count(*) from care_team_members where patient_id in (:'a', :'b') and name = 'Dra Rota Ficticia') = 2, 'médico com grafias diferentes padronizado');
select pg_temp.check((select eligibility = 'EM_AVALIACAO' and care_situation = 'AGUARDANDO_AVALIACAO_MEDICA' and assistance_status is null from care_episodes where patient_id = :'b'), 'Avaliar → elegibilidade em avaliação');
select pg_temp.check((select assistance_status = 'HOSPITALIZADO' and eligibility is null from care_episodes where patient_id = :'c'), 'Hospitalização → situação assistencial hospitalizado; elegibilidade não presumida');
select pg_temp.check((select eligibility is null and assistance_status is null and visit_frequency = 'MENSAL' from care_episodes where patient_id = :'a'), 'Mensal: só frequência; demais campos não presumidos');
select pg_temp.check((select count(*) = 1 and min(source) = 'PLANILHA' and min(doctor_name) = 'Dra Rota Ficticia' from care_visits where patient_id = :'a' and status = 'PREVISTA' and scheduled_for = '2027-01-10'), 'data "Agendada" vira visita prevista na agenda, com o médico de rota');
select pg_temp.check(not exists (select 1 from care_visits where patient_id = :'c'), 'texto livre em "Agendada" não vira data');

-- Reimportar a mesma planilha não duplica
select public.care_sync_ingest(:'src', 'ARQUIVO', '[
  {"row":2,"values":{"Nome":"Ana Ficticia CP","OPS":"op ficticia saude","Frequencia":"Mensal","Região":"Bairro Ficticio","Agendada":"10/01/2027","Médico Rota":"DRA. ROTA FICTICIA","Medico Paliaivista":"Dr Paliativista Ficticio"}},
  {"row":3,"values":{"Nome":"Bruno Ficticio CP","Frequencia":"Avaliar","Região":"Outro Bairro","Médico Rota":"rota ficticia"}}]') as r2 \gset
select pg_temp.check((:'r2'::jsonb->'contagens'->>'novas')::int = 0 and (select count(*) from patients where full_name = 'Ana Ficticia CP') = 2, 'reimportação não cria pacientes repetidos');
select pg_temp.check((select count(*) from care_visits where patient_id = :'a') = 1, 'reimportação não duplica a visita');

-- Elegibilidade: decisão só da coordenação clínica
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f6');
select pg_temp.expect_fail(format($$update care_episodes set eligibility = 'ELEGIVEL' where patient_id = %L$$, :'b'), 'perfil administrativo decide elegibilidade');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f1');
update care_episodes set eligibility = 'ELEGIVEL', eligibility_notes = 'Decisão fictícia da CCP' where patient_id = :'b';
select pg_temp.check((select eligibility = 'ELEGIVEL' and eligibility_by_name is not null and eligibility_at is not null from care_episodes where patient_id = :'b'), 'elegibilidade registrada com autor e data');
select pg_temp.expect_fail(format($$update care_episodes set assistance_status = 'OBITO' where patient_id = %L$$, :'b'), 'óbito marcado fora do encerramento');

-- Agenda: agendar, reagendar, realizar, cancelar
select public.care_visit_create(jsonb_build_object('patient_id', :'b', 'kind', 'AVALIACAO', 'scheduled_for', (public.today_sp() + 5)::text)) as v1 \gset
select pg_temp.check((select doctor_name = 'Dra Rota Ficticia' from care_visits where id = :'v1') and (select next_visit_at = public.today_sp() + 5 from care_episodes where patient_id = :'b'), 'agendamento usa o médico de rota e atualiza a próxima visita');
select public.care_visit_update(:'v1', 'REAGENDAR', public.today_sp() + 9) as v2 \gset
select pg_temp.check((select status = 'REAGENDADA' and rescheduled_to = :'v2' from care_visits where id = :'v1') and (select next_visit_at = public.today_sp() + 9 from care_episodes where patient_id = :'b'), 'reagendamento guarda o histórico');
select pg_temp.expect_fail(format($$select public.care_visit_update(%L, 'REALIZADA', public.today_sp() + 1)$$, :'v2'), 'visita realizada com data futura');
select public.care_visit_update(:'v2', 'REALIZADA', public.today_sp());
select pg_temp.check((select last_visit_at = public.today_sp() and next_visit_at is null from care_episodes where patient_id = :'b'), 'visita realizada atualiza a última visita');
select pg_temp.check(exists (select 1 from care_events where patient_id = :'b' and category = 'VISITA' and not clinical), 'visita realizada entra na linha do tempo (registro não clínico)');
select pg_temp.expect_fail(format($$select public.care_visit_update(%L, 'CANCELAR', null, 'x')$$, :'v2'), 'alterar visita já realizada');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c4');
select pg_temp.check((select count(*) from care_visits) = 0, 'sem perfil não vê a agenda');
select pg_temp.expect_fail(format($$select public.care_visit_create(jsonb_build_object('patient_id', %L, 'scheduled_for', '2027-02-01'))$$, :'b'), 'sem perfil agenda visita');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f1');
select pg_temp.expect_fail(format($$insert into care_visits (patient_id, scheduled_for) values (%L, '2027-02-01')$$, :'b'), 'escrita direta na tabela da agenda');

-- Óbito: encerra, cancela visitas previstas e cria pendência de acolhimento
select id as ep_a from care_episodes where patient_id = :'a' and status <> 'ENCERRADO' \gset
select public.care_close_episode(:'ep_a', 'OBITO', 'registro fictício');
select pg_temp.check((select assistance_status = 'OBITO' from care_episodes where id = :'ep_a'), 'situação assistencial = óbito');
select pg_temp.check(not exists (select 1 from care_visits where patient_id = :'a' and status = 'PREVISTA'), 'visitas previstas canceladas');
select pg_temp.check((select count(*) from care_tasks where patient_id = :'a' and category = 'ACOLHIMENTO' and status = 'PENDENTE') = 1, 'pendência de acolhimento à família criada');
select pg_temp.check(exists (select 1 from care_events where patient_id = :'a'), 'histórico preservado');

-- Grafias para o dicionário
select pg_temp.check((select count(*) from public.care_name_variants('MEDICO') where name = 'Dra Rota Ficticia') = 1, 'lista de grafias de médicos');
reset role;
