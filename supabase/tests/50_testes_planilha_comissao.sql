-- Testes da migração 008 (estrutura da planilha da Comissão). DADOS 100% FICTÍCIOS.
-- Rodar após 00_stub + migrations 001..008 + testes 10, 30 e 40. NÃO executar no Supabase de produção.
\set QUIET on
\pset pager off
create or replace function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin execute sql; raise notice 'FALHOU (deveria bloquear): %', label;
exception when others then raise notice 'OK bloqueado: % -> %', label, left(sqlerrm, 90); end $$;
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if coalesce(ok, false) then raise notice 'OK: %', label; else raise notice 'FALHOU: %', label; end if; end $$;
create or replace function pg_temp.as_user(u uuid) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', coalesce(u::text,''), false); end $$;

-- Profissional administrativo fictício: importa, mas não tem acesso clínico
insert into auth.users (id,email,raw_user_meta_data,email_confirmed_at) values
 ('00000000-0000-0000-0000-0000000000f6','adm@x.com','{"full_name":"Administrativo Ficticio"}', now());
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select public.admin_set_user_status('00000000-0000-0000-0000-0000000000f6','approved');
select public.admin_set_user_role('00000000-0000-0000-0000-0000000000f6','prof_administrativo','palliative_care',true);

-- Regras da coluna "Frequencia"
select pg_temp.check(public.care_sync_frequency('Stand by') = '{"care_situation":"AGUARDANDO_AGENDAMENTO"}', 'Stand by = aguardando agendamento');
select pg_temp.check(public.care_sync_frequency('Avaliar')->>'care_situation' = 'AGUARDANDO_AVALIACAO_MEDICA' and public.care_sync_frequency('Avaliação')->>'care_situation' = 'AGUARDANDO_AVALIACAO_MEDICA', 'Avaliar/Avaliação = aguardando avaliação médica');
select pg_temp.check(public.care_sync_frequency('Hospitalizado')->>'care_situation' = 'INTERNADO' and public.care_sync_frequency('Hospitalização')->>'care_situation' = 'INTERNADO', 'Hospitalizado/Hospitalização = internado');
select pg_temp.check(public.care_sync_frequency('Não Teve Visita')->>'care_situation' = 'VERIFICAR_AUSENCIA_VISITA', 'Não teve visita = verificar o motivo');
select pg_temp.check(public.care_sync_frequency(' mensal ') = '{"visit_frequency":"MENSAL","care_situation":"EM_ACOMPANHAMENTO"}' and public.care_sync_frequency('Demanda')->>'visit_frequency' = 'SOB_DEMANDA', 'frequências reconhecidas');
select pg_temp.check(public.care_sync_frequency('qualquer coisa') = '{}', 'valor desconhecido não vira nada');
select pg_temp.check(public.care_canonical_health_plan('ASSIM') = 'Assim' and public.care_canonical_health_plan('Sul America') = public.care_canonical_health_plan('Sul América'), 'grafias de operadora padronizadas');

-- Fonte com o formato da planilha da Comissão + coluna de identificador (opção recomendada)
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f1');
insert into care_sync_sources (name, kind, key_columns, mapping, review_updates)
values ('Planilha fictícia no formato da Comissão', 'ARQUIVO', '{"Nº Atendimento"}',
  '{"Nº Atendimento":"external_id","Nome":"full_name","OPS":"health_plan","Diagnóstico":"diagnostico","Frequencia":"frequencia_situacao","Região":"neighborhood","Agendada":"next_visit_at","Quem indicou":"referral_source","Médico Rota":"medico_rota","Medico Paliaivista":"medico_paliativista"}', false)
returning id as src \gset

-- Prévia: não grava e não expõe diagnóstico
select public.care_sync_ingest(:'src', 'ARQUIVO', '[{"row":2,"values":{"Nº Atendimento":"K1","Nome":"Kelly Ficticia Comissao","Diagnóstico":"diagnostico ficticio","Frequencia":"Mensal"}}]', true) as pv \gset
select pg_temp.check(position('diagnostico ficticio' in :'pv') = 0 and (select count(*) from patients where full_name = 'Kelly Ficticia Comissao') = 0, 'prévia não grava e não mostra o diagnóstico');

-- Importação por perfil SEM acesso clínico: tudo entra, exceto o diagnóstico
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f6');
select public.care_sync_ingest(:'src', 'ARQUIVO', '[
  {"row":2,"values":{"Nº Atendimento":"K1","Nome":"Kelly Ficticia Comissao","OPS":"AMIL","Diagnóstico":"diagnostico ficticio K","Frequencia":"Mensal","Região":"Tijuca","Agendada":"15/12/2026","Quem indicou":"Coordenação Médica","Médico Rota":"Dr Rota Ficticio","Medico Paliaivista":"Dra Paliativista Ficticia"}},
  {"row":3,"values":{"Nº Atendimento":"L2","Nome":"Lucas Ficticio Comissao","OPS":"Bradesco","Frequencia":"Stand by","Agendada":"semana que vem"}},
  {"row":4,"values":{"Nº Atendimento":"M3","Nome":"Marta Ficticia Comissao","Frequencia":"Avaliar"}},
  {"row":5,"values":{"Nº Atendimento":"N4","Nome":"Nuno Ficticio Comissao","Frequencia":"Hospitalizado"}},
  {"row":6,"values":{"Nº Atendimento":"O5","Nome":"Olga Ficticia Comissao","Frequencia":"Não Teve Visita"}},
  {"row":7,"values":{"Nº Atendimento":"P6","Nome":"Paulo Ficticio Comissao","Frequencia":"Frequência estranha"}}
]') as r1 \gset
select pg_temp.check((:'r1'::jsonb->'contagens'->>'novas')::int = 6, '6 cadastros novos');
select pg_temp.check((:'r1'::jsonb->'contagens'->>'erros')::int = 2, 'erros: agendada em texto livre + frequência desconhecida');
select id as k from patients where full_name = 'Kelly Ficticia Comissao' \gset
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f1');
select pg_temp.check((select health_plan = 'Amil' and neighborhood = 'Tijuca' from patients where id = :'k'), 'operadora padronizada e bairro');
select pg_temp.check((select visit_frequency = 'MENSAL' and care_situation = 'EM_ACOMPANHAMENTO' and next_visit_at = '2026-12-15' and referral_source = 'Coordenação Médica'
                      from care_episodes where patient_id = :'k'), 'frequência, situação, próxima visita e quem indicou');
select pg_temp.check((select count(*) from care_team_members where patient_id = :'k' and source = 'SINCRONIZACAO') = 2
                     and (select is_reference from care_team_members where patient_id = :'k' and name = 'Dra Paliativista Ficticia'), 'médicos na equipe; paliativista como referência');
select pg_temp.check(not exists (select 1 from care_events where patient_id = :'k' and title like 'Diagnóstico%'), 'perfil sem acesso clínico NÃO grava diagnóstico');
select pg_temp.check(exists (select 1 from care_sync_changes where source_id = :'src' and field = 'diagnostico' and kind = 'ERRO' and sheet_value is null), 'diagnóstico pendente registrado sem expor o valor');
select pg_temp.check(not exists (select 1 from care_sync_changes where source_id = :'src' and (row_data::text like '%diagnostico ficticio%' or coalesce(sheet_value,'') like '%diagnostico ficticio%')), 'nenhuma tela de revisão contém o diagnóstico');
select pg_temp.check((select next_visit_at is null from care_episodes e join patients p on p.id = e.patient_id where p.full_name = 'Lucas Ficticio Comissao'), 'texto livre em Agendada não vira data presumida');
select pg_temp.check((select care_situation = 'AGUARDANDO_AGENDAMENTO' from care_episodes e join patients p on p.id = e.patient_id where p.full_name = 'Lucas Ficticio Comissao')
                     and exists (select 1 from care_tasks t join patients p on p.id = t.patient_id where p.full_name = 'Lucas Ficticio Comissao' and t.title = 'Agendar visita' and t.source = 'AUTOMATICO'), 'Stand by → pendência "Agendar visita"');
select pg_temp.check(exists (select 1 from care_tasks t join patients p on p.id = t.patient_id where p.full_name = 'Marta Ficticia Comissao' and t.title = 'Agendar avaliação médica'), 'Avaliar → pendência "Agendar avaliação médica"');
select pg_temp.check(exists (select 1 from care_events e join patients p on p.id = e.patient_id where p.full_name = 'Nuno Ficticio Comissao' and e.category = 'HOSPITALIZACAO' and e.description like '%não foi informada%'), 'Hospitalizado → registro de internação sem data inventada');
select pg_temp.check(exists (select 1 from care_tasks t join patients p on p.id = t.patient_id where p.full_name = 'Olga Ficticia Comissao' and t.title = 'Verificar por que não houve visita'), 'Não teve visita → pendência "Verificar por que não houve visita"');
select pg_temp.check((select care_situation is null from care_episodes e join patients p on p.id = e.patient_id where p.full_name = 'Paulo Ficticio Comissao'), 'frequência desconhecida não altera a situação');

-- Coordenação (com acesso clínico) roda de novo: só o diagnóstico pendente é aplicado, como registro a validar
select public.care_sync_ingest(:'src', 'ARQUIVO', '[
  {"row":2,"values":{"Nº Atendimento":"K1","Nome":"Kelly Ficticia Comissao","OPS":"AMIL","Diagnóstico":"diagnostico ficticio K","Frequencia":"Mensal","Região":"Tijuca","Agendada":"15/12/2026","Quem indicou":"Coordenação Médica","Médico Rota":"Dr Rota Ficticio","Medico Paliaivista":"Dra Paliativista Ficticia"}},
  {"row":3,"values":{"Nº Atendimento":"L2","Nome":"Lucas Ficticio Comissao","OPS":"Bradesco","Frequencia":"Stand by","Agendada":"semana que vem"}},
  {"row":4,"values":{"Nº Atendimento":"M3","Nome":"Marta Ficticia Comissao","Frequencia":"Avaliar"}},
  {"row":5,"values":{"Nº Atendimento":"N4","Nome":"Nuno Ficticio Comissao","Frequencia":"Hospitalizado"}},
  {"row":6,"values":{"Nº Atendimento":"O5","Nome":"Olga Ficticia Comissao","Frequencia":"Não Teve Visita"}},
  {"row":7,"values":{"Nº Atendimento":"P6","Nome":"Paulo Ficticio Comissao","Frequencia":"Frequência estranha"}}
]') as r2 \gset
select pg_temp.check((select count(*) from care_events where patient_id = :'k' and title like 'Diagnóstico%' and clinical) = 1
                     and not exists (select 1 from care_event_validations v join care_events e on e.id = v.event_id where e.patient_id = :'k'), 'diagnóstico vira registro clínico AGUARDANDO validação');
select pg_temp.check((:'r2'::jsonb->'contagens'->>'novas')::int = 0 and (select count(*) from care_team_members where patient_id = :'k') = 2
                     and (select count(*) from care_tasks t join patients p on p.id = t.patient_id where p.full_name = 'Lucas Ficticio Comissao') = 1, 'reexecução não duplica pacientes, equipe nem pendências');

-- Mudança na planilha: Stand by → Mensal (situação e frequência atualizadas, nada apagado)
select public.care_sync_ingest(:'src', 'ARQUIVO', '[{"row":3,"values":{"Nº Atendimento":"L2","Nome":"Lucas Ficticio Comissao","OPS":"Bradesco","Frequencia":"Mensal"}}]') as r3 \gset
select pg_temp.check((select care_situation = 'EM_ACOMPANHAMENTO' and visit_frequency = 'MENSAL' from care_episodes e join patients p on p.id = e.patient_id where p.full_name = 'Lucas Ficticio Comissao'), 'mudança de situação aplicada');
select pg_temp.check((select count(*) from patients where full_name like '%Ficticia Comissao' or full_name like '%Ficticio Comissao') = 6, 'linhas ausentes não excluem pacientes');

-- Situação editada no sistema e mudada na planilha = conflito (sistema preservado)
update care_episodes set care_situation = 'INTERNADO' where patient_id = (select id from patients where full_name = 'Marta Ficticia Comissao');
select public.care_sync_ingest(:'src', 'ARQUIVO', '[{"row":4,"values":{"Nº Atendimento":"M3","Nome":"Marta Ficticia Comissao","Frequencia":"Mensal"}}]') as r4 \gset
select pg_temp.check((:'r4'::jsonb->'contagens'->>'conflitos')::int = 1
                     and (select care_situation = 'INTERNADO' from care_episodes e join patients p on p.id = e.patient_id where p.full_name = 'Marta Ficticia Comissao'), 'conflito de situação preserva o sistema');

-- Reversão do 1º lote: pendências automáticas e equipe da planilha não impedem; validação clínica impede
select id as run1 from care_sync_runs where source_id = :'src' and trigger_kind = 'ARQUIVO' order by started_at limit 1 \gset
select public.care_validate_event((select id from care_events where patient_id = :'k' and title like 'Diagnóstico%'));
select public.care_sync_revert(:'run1') as rv \gset
select pg_temp.check(exists (select 1 from patients where id = :'k') and not exists (select 1 from patients where full_name = 'Olga Ficticia Comissao'), 'reversão: mantém paciente com registro validado; desfaz os intocados');

-- Funções internas não são chamáveis por usuários
select pg_temp.expect_fail(format($$select public.care_sync_apply_extras('%s', '{}', '{}', null, null, null, null)$$, :'k'), 'usuário chama função interna de complementares');
reset role;
