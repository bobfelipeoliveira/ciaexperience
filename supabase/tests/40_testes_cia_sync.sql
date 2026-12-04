-- Testes do CIA SYNC e da validação clínica. DADOS 100% FICTÍCIOS.
-- Rodar após 00_stub + migrations 001..007 + testes 10 e 30. NÃO executar no Supabase de produção.
\set QUIET on
\pset pager off
create or replace function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin execute sql; raise notice 'FALHOU (deveria bloquear): %', label;
exception when others then raise notice 'OK bloqueado: % -> %', label, left(sqlerrm, 90); end $$;
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if coalesce(ok, false) then raise notice 'OK: %', label; else raise notice 'FALHOU: %', label; end if; end $$;
create or replace function pg_temp.as_user(u uuid) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', coalesce(u::text,''), false); end $$;

-- Usuária fictícia "Referência do Programa"
insert into auth.users (id,email,raw_user_meta_data,email_confirmed_at) values
 ('00000000-0000-0000-0000-0000000000f5','referencia@x.com','{"full_name":"Referencia Ficticia"}', now());
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select public.admin_set_user_status('00000000-0000-0000-0000-0000000000f5','approved');
select public.admin_set_user_role('00000000-0000-0000-0000-0000000000f5','referencia_programa','palliative_care',true);

-- Referência: cadastra, registra evolução clínica, mas não valida nem administra o SYNC
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f5');
select pg_temp.check(public.has_cap('palliative_care','care.create') and public.has_cap('palliative_care','care.import') and not public.has_cap('palliative_care','care.validate_clinical') and not public.has_cap('palliative_care','care.sync'), 'perfil Referência do Programa com as capacidades previstas');
select public.care_create_patient('{"full_name":"Paciente Sync Ficticio Zeta","is_demo":true}') as pz \gset
insert into care_events (patient_id, category, title, clinical, source, original_text) values (:'pz', 'EVOLUCAO', 'Evolução fictícia', true, 'BLOCO_INTELIGENTE', 'texto original colado (fictício)') returning id as ev \gset
select pg_temp.expect_fail(format($$select public.care_validate_event('%s')$$, :'ev'), 'referência valida registro clínico');
select pg_temp.expect_fail($$insert into care_sync_sources (name, key_columns) values ('X', '{ID}')$$, 'referência cria fonte de sincronização');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f1');
select public.care_validate_event(:'ev');
select pg_temp.check((select validated_name = 'Dra Coordenadora Ficticia' from care_event_validations where event_id = :'ev'), 'coordenação valida registro clínico');

-- Fonte com identificador estável "Nº Atendimento"
insert into care_sync_sources (name, kind, key_columns, mapping, review_updates)
values ('Planilha fictícia da comissão', 'ARQUIVO', '{"Nº Atendimento"}',
  '{"Nome":"full_name","Nº Atendimento":"external_id","Nascimento":"birth_date","Convênio":"health_plan","Bairro":"neighborhood","Observação":"ignorar"}', false)
returning id as src \gset

-- Prévia: não grava nada
select (public.care_sync_ingest(:'src', 'ARQUIVO', '[{"row":2,"values":{"Nome":"Ana Ficticia Sync","Nº Atendimento":"A1","Nascimento":"01/02/1950","Convênio":"Op Demo"}}]', true))->'contagens'->>'novas' as prev \gset
select pg_temp.check(:'prev' = '1' and (select count(*) from patients where full_name = 'Ana Ficticia Sync') = 0, 'prévia calcula e não grava');

-- 1ª execução
select public.care_sync_ingest(:'src', 'ARQUIVO', '[
  {"row":2,"values":{"Nome":"Ana Ficticia Sync","Nº Atendimento":"A1","Nascimento":"01/02/1950","Convênio":"Op Demo","Bairro":"Tijuca"}},
  {"row":3,"values":{"Nome":"Bruno Ficticio Sync","Nº Atendimento":"B2","Nascimento":"31/12/1948","Convênio":"Op Demo"}},
  {"row":4,"values":{"Nome":"Sem Id Ficticio","Nº Atendimento":"","Convênio":"Op Demo"}},
  {"row":5,"values":{"Nome":"Ana Ficticia Sync (repetida)","Nº Atendimento":"a1"}},
  {"row":6,"values":{"Nome":"Paciente Sync Ficticio Zeta","Nº Atendimento":"Z9"}},
  {"row":7,"values":{"Nome":"Carla Ficticia Sync","Nº Atendimento":"C3","Nascimento":"99/99/1999"}}
]') as r1 \gset
select pg_temp.check((:'r1'::jsonb->'contagens'->>'novas')::int = 3, 'novos cadastros: 3 (Ana, Bruno, Carla)');
select pg_temp.check((:'r1'::jsonb->'contagens'->>'ignoradas')::int = 1, 'linha sem identificador ignorada');
select pg_temp.check((:'r1'::jsonb->'contagens'->>'duplicidades')::int = 2, 'duplicidades: id repetido + paciente já existente (Zeta)');
select pg_temp.check((:'r1'::jsonb->'contagens'->>'erros')::int = 1, 'data inválida vira erro (campo não importado)');
select pg_temp.check((select birth_date = '1950-02-01' and source = 'SINCRONIZACAO' and source_key = 'A1' from patients where full_name = 'Ana Ficticia Sync'), 'data dd/mm/aaaa e origem registradas');
select pg_temp.check((select count(*) from patients where full_name like 'Paciente Sync Ficticio Zeta%') = 1, 'paciente existente não foi duplicado');

-- 2ª execução idêntica: idempotente
select public.care_sync_ingest(:'src', 'ARQUIVO', '[
  {"row":2,"values":{"Nome":"Ana Ficticia Sync","Nº Atendimento":"A1","Nascimento":"01/02/1950","Convênio":"Op Demo","Bairro":"Tijuca"}},
  {"row":3,"values":{"Nome":"Bruno Ficticio Sync","Nº Atendimento":"B2","Nascimento":"31/12/1948","Convênio":"Op Demo"}},
  {"row":6,"values":{"Nome":"Paciente Sync Ficticio Zeta","Nº Atendimento":"Z9"}},
  {"row":7,"values":{"Nome":"Carla Ficticia Sync","Nº Atendimento":"C3","Nascimento":"99/99/1999"}}
]') as r2 \gset
select pg_temp.check((:'r2'::jsonb->'contagens'->>'novas')::int = 0 and (:'r2'::jsonb->'contagens'->>'atualizadas')::int = 0, 'reexecução idêntica não altera nada');
select pg_temp.check((select count(*) from care_sync_changes where kind = 'DUPLICIDADE' and source_key = 'Z9') = 1, 'duplicidade pendente não é recriada');

-- Alteração no sistema + alteração diferente na planilha = CONFLITO; célula vazia não apaga; linha removida não exclui
update patients set health_plan = 'Op Editada No Sistema' where full_name = 'Ana Ficticia Sync';
select public.care_sync_ingest(:'src', 'ARQUIVO', '[
  {"row":2,"values":{"Nome":"Ana Ficticia Sync","Nº Atendimento":"A1","Nascimento":"01/02/1950","Convênio":"Op Nova Planilha","Bairro":""}},
  {"row":3,"values":{"Nome":"Bruno Ficticio Sync","Nº Atendimento":"B2","Nascimento":"31/12/1948","Convênio":"Op Mudou"}}
]') as r3 \gset
select pg_temp.check((select health_plan from patients where full_name = 'Ana Ficticia Sync') = 'Op Editada No Sistema', 'edição feita no sistema preservada');
select pg_temp.check((:'r3'::jsonb->'contagens'->>'conflitos')::int = 1, 'conflito encaminhado para revisão');
select pg_temp.check((select neighborhood from patients where full_name = 'Ana Ficticia Sync') = 'Tijuca', 'célula vazia não apagou o bairro');
select pg_temp.check((select health_plan from patients where full_name = 'Bruno Ficticio Sync') = 'Op Mudou', 'atualização sem conflito aplicada (revisão desligada)');
select pg_temp.check((:'r3'::jsonb->'contagens'->>'ausentes')::int = 2 and (select count(*) from patients where full_name = 'Carla Ficticia Sync') = 1, 'linhas removidas sinalizadas, pacientes mantidos');

-- Revisão: aprovar o conflito aplica a planilha; vincular duplicidade
select public.care_sync_decide((select id from care_sync_changes where kind = 'CONFLITO' limit 1), true);
select pg_temp.check((select health_plan from patients where full_name = 'Ana Ficticia Sync') = 'Op Nova Planilha', 'conflito aprovado aplicou o valor da planilha');
select public.care_sync_decide((select id from care_sync_changes where kind = 'DUPLICIDADE' and source_key = 'Z9'), true, :'pz');
select pg_temp.check((select external_id from patients where id = :'pz') = 'Z9', 'duplicidade vinculada: campo vazio completado');

-- Reversão do lote 3 (atualização do Bruno)
select pg_temp.check((public.care_sync_revert((:'r3'::jsonb->>'run_id')::uuid)->>'revertidos')::int >= 1, 'lote revertido');
select pg_temp.check((select health_plan from patients where full_name = 'Bruno Ficticio Sync') = 'Op Demo', 'reversão restaurou o valor anterior');

-- Permissões e robô
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f2');
select pg_temp.expect_fail(format($$select public.care_sync_ingest('%s','MANUAL','[]')$$, :'src'), 'assistencial sincroniza');
select pg_temp.check((select count(*) from care_sync_changes) = 0, 'assistencial não vê alterações do SYNC');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select pg_temp.expect_fail(format($$select public.care_sync_revert('%s')$$, (:'r1'::jsonb->>'run_id')), 'admin técnico reverte lote');
select pg_temp.expect_fail($$select * from care_sync_rows$$, 'leitura direta da base importada');
reset role; set role anon;
select pg_temp.expect_fail(format($$select public.care_sync_ingest('%s','MANUAL','[]')$$, :'src'), 'anônimo chama o motor');
reset role; grant usage on schema public to service_role; set role service_role;
select pg_temp.as_user(null);
select pg_temp.check((public.care_sync_ingest(:'src', 'AGENDADO', '[{"row":2,"values":{"Nome":"Ana Ficticia Sync","Nº Atendimento":"A1"}}]')->'contagens'->>'identificadas')::int = 1, 'robô (service_role) executa sem usuário conectado');
reset role;

-- Próxima execução nos horários de Brasília
select pg_temp.check(public.care_sync_next_run(6, '2026-12-04 13:00-03') = '2026-12-04 18:00-03'::timestamptz, 'próxima execução 18h de Brasília');
select pg_temp.check(public.care_sync_next_run(6, '2026-12-04 19:00-03') = '2026-12-05 00:00-03'::timestamptz, 'virada do dia: 00h');
select pg_temp.check(public.care_sync_next_run(12, '2026-12-04 07:00-03') = '2026-12-04 12:00-03'::timestamptz, 'frequência de 12h: 00h e 12h');
