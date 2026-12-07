-- Testes da migração 009 (transição: pacientes atuais por importação única; novos pelo Nº Atendimento).
-- DADOS 100% FICTÍCIOS. Rodar após 00_stub + migrations 001..009 + testes 10..50. NÃO executar em produção.
\set QUIET on
\pset pager off
create or replace function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin execute sql; raise notice 'FALHOU (deveria bloquear): %', label;
exception when others then raise notice 'OK bloqueado: % -> %', label, left(sqlerrm, 90); end $$;
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if coalesce(ok, false) then raise notice 'OK: %', label; else raise notice 'FALHOU: %', label; end if; end $$;
create or replace function pg_temp.as_user(u uuid) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', coalesce(u::text,''), false); end $$;
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f1');

-- Fonte comum com chave só no nome: recusada pelo banco
insert into care_sync_sources (name, kind, key_columns, mapping) values ('Fonte so nome', 'ARQUIVO', '{"Nome"}', '{"Nome":"full_name"}') returning id as bad \gset
select pg_temp.expect_fail(format($$select public.care_sync_ingest('%s', 'ARQUIVO', '[{"row":2,"values":{"Nome":"Qualquer Ficticio"}}]')$$, :'bad'), 'identificador só com o nome fora da importação única');

-- 1) Importação única dos pacientes atuais (sem número), chave = Nome
insert into care_sync_sources (name, kind, key_columns, mapping, review_updates, one_shot)
values ('Pacientes atuais (importação única)', 'ARQUIVO', '{"Nome"}',
        '{"Nome":"full_name","OPS":"health_plan","Frequencia":"frequencia_situacao"}', true, true)
returning id as leg \gset
select public.care_sync_ingest(:'leg', 'ARQUIVO', '[
  {"row":2,"values":{"Nome":"Rita Legado Ficticia","OPS":"Amil","Frequencia":"Mensal"}},
  {"row":3,"values":{"Nome":"Sergio Legado Ficticio","OPS":"Bradesco","Frequencia":"Stand by"}},
  {"row":4,"values":{"Nome":"RITA LEGADO FICTÍCIA","OPS":"Amil"}},
  {"row":5,"values":{"Nome":"Tania Legado Ficticia"}}
]') as r1 \gset
select pg_temp.check((:'r1'::jsonb->'contagens'->>'novas')::int = 3, 'importação única: 3 pacientes atuais');
select pg_temp.check((:'r1'::jsonb->'contagens'->>'duplicidades')::int = 1, 'homônimo (mesmo nome com acento/caixa diferentes) vai para revisão');
select pg_temp.check((select stopped_at is not null and not active and next_run_at is null from care_sync_sources where id = :'leg'), 'importação única se encerra sozinha');
select pg_temp.expect_fail(format($$select public.care_sync_ingest('%s', 'ARQUIVO', '[{"row":2,"values":{"Nome":"Rita Legado Ficticia"}}]')$$, :'leg'), 'importação única não roda de novo');
select pg_temp.check(exists (select 1 from care_sync_changes where source_id = :'leg' and kind = 'DUPLICIDADE' and status = 'PENDENTE_REVISAO'), 'revisão de homônimo continua decidível após o encerramento');

-- 2) Robô dos pacientes novos: chave Nº Atendimento; atuais sem número são ignorados em silêncio
insert into care_sync_sources (name, kind, key_columns, mapping, review_updates, legacy_source_id)
values ('Planilha da Comissão (novos com Nº Atendimento)', 'ARQUIVO', '{"Nº Atendimento"}',
        '{"Nº Atendimento":"external_id","Nome":"full_name","OPS":"health_plan","Frequencia":"frequencia_situacao"}', true, :'leg')
returning id as rob \gset
select public.care_sync_ingest(:'rob', 'ARQUIVO', '[
  {"row":2,"values":{"Nº Atendimento":"","Nome":"Rita Legado Ficticia","OPS":"Amil","Frequencia":"Trimestral"}},
  {"row":3,"values":{"Nº Atendimento":"","Nome":"sergio legado ficticio","OPS":"Bradesco"}},
  {"row":4,"values":{"Nº Atendimento":"NV-100","Nome":"Ulisses Novo Ficticio","OPS":"Cassi","Frequencia":"Avaliar"}},
  {"row":5,"values":{"Nº Atendimento":"","Nome":"Vera Nova Sem Numero Ficticia"}}
]') as r2 \gset
select pg_temp.check((:'r2'::jsonb->'contagens'->>'novas')::int = 1 and (:'r2'::jsonb->'contagens'->>'atuais_sem_numero')::int = 2, 'novo com número entra; 2 atuais sem número ignorados em silêncio');
select pg_temp.check((select visit_frequency = 'MENSAL' from care_episodes e join patients p on p.id = e.patient_id where p.full_name = 'Rita Legado Ficticia'), 'paciente atual NÃO é sobrescrito pela planilha (continua Mensal)');
select pg_temp.check((select count(*) from care_sync_changes where source_id = :'rob' and kind = 'IGNORADO') = 1
                     and exists (select 1 from care_sync_changes where source_id = :'rob' and kind = 'IGNORADO' and row_data->>'full_name' = 'Vera Nova Sem Numero Ficticia' and message like '%Preencha o Nº Atendimento%'),
                     'paciente novo sem número não some: aparece pedindo o Nº Atendimento');
select pg_temp.check(not exists (select 1 from patients where full_name = 'Vera Nova Sem Numero Ficticia'), 'sem número não cria cadastro');

-- 3) Comissão passa a preencher o número de um paciente atual: vira duplicidade para vincular (nunca duplica)
select public.care_sync_ingest(:'rob', 'ARQUIVO', '[
  {"row":2,"values":{"Nº Atendimento":"AT-555","Nome":"Rita Legado Ficticia","OPS":"Amil"}},
  {"row":4,"values":{"Nº Atendimento":"NV-100","Nome":"Ulisses Novo Ficticio","OPS":"Cassi","Frequencia":"Avaliar"}}
]') as r3 \gset
select pg_temp.check((:'r3'::jsonb->'contagens'->>'duplicidades')::int = 1 and (select count(*) from patients where full_name = 'Rita Legado Ficticia') = 1, 'número novo em paciente atual pede vínculo e não duplica');
select pg_temp.check((:'r3'::jsonb->'contagens'->>'novas')::int = 0 and (:'r3'::jsonb->'contagens'->>'sem_alteracao')::int = 1, 'reexecução idempotente para o paciente novo');
select pg_temp.check((select count(*) from care_sync_changes where source_id = :'rob' and kind = 'AUSENTE') = 0, 'linhas sem número não contam como ausentes');
reset role;
