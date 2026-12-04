-- Testes do CIA CARE (permissões, RLS, imutabilidade, consentimento, reversão de importação).
-- DADOS 100% FICTÍCIOS. Rodar em banco local após 00_stub + migrations 001..006 + 10_testes.
-- NÃO executar no Supabase de produção.
\set QUIET on
\pset pager off
create or replace function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin execute sql; raise notice 'FALHOU (deveria bloquear): %', label;
exception when others then raise notice 'OK bloqueado: % -> %', label, left(sqlerrm, 90); end $$;
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'OK: %', label; else raise notice 'FALHOU: %', label; end if; end $$;
create or replace function pg_temp.as_user(u uuid) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', coalesce(u::text,''), false); end $$;

-- Usuários fictícios: médico coordenador (m1), assistencial (p1, p2), administrativo (d1)
insert into auth.users (id,email,raw_user_meta_data,email_confirmed_at) values
 ('00000000-0000-0000-0000-0000000000f1','medico@x.com','{"full_name":"Dra Coordenadora Ficticia"}', now()),
 ('00000000-0000-0000-0000-0000000000f2','enf1@x.com','{"full_name":"Enf Ficticio Um"}', now()),
 ('00000000-0000-0000-0000-0000000000f3','enf2@x.com','{"full_name":"Enf Ficticio Dois"}', now()),
 ('00000000-0000-0000-0000-0000000000f4','adm@x.com','{"full_name":"Administrativo Ficticio"}', now());

set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');  -- administrador técnico (do teste 10)
select public.admin_set_user_status(u, 'approved') from unnest(array['00000000-0000-0000-0000-0000000000f1','00000000-0000-0000-0000-0000000000f2','00000000-0000-0000-0000-0000000000f3','00000000-0000-0000-0000-0000000000f4']::uuid[]) u;
select public.admin_set_user_role('00000000-0000-0000-0000-0000000000f1','coord_medica','palliative_care',true);
select public.admin_set_user_role('00000000-0000-0000-0000-0000000000f2','prof_assistencial','palliative_care',true);
select public.admin_set_user_role('00000000-0000-0000-0000-0000000000f3','prof_assistencial','palliative_care',true);
select public.admin_set_user_role('00000000-0000-0000-0000-0000000000f4','prof_administrativo','palliative_care',true);
select pg_temp.expect_fail($$select public.admin_set_user_role('00000000-0000-0000-0000-0000000000f4','coord_medica','urine_collection',true)$$, 'papel de outro módulo');
select pg_temp.expect_fail($$select public.admin_set_user_role('00000000-0000-0000-0000-0000000000f4','dono_do_mundo','palliative_care',true)$$, 'papel inexistente');

-- Admin técnico NÃO tem acesso clínico automático
select pg_temp.check(not public.has_cap('palliative_care','care.view'), 'admin técnico não tem care.view');
select pg_temp.expect_fail($$select public.care_create_patient('{"full_name":"Paciente Teste"}')$$, 'admin técnico cadastra paciente');

-- Coordenação médica cadastra pacientes fictícios
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f1');
select public.care_create_patient('{"full_name":"Paciente Ficticio Alfa","birth_date":"1940-05-01","health_plan":"Operadora Demo","is_demo":true,"next_visit_at":"2000-01-01"}') as pa \gset
select public.care_create_patient('{"full_name":"Paciente Ficticio Beta","is_demo":true}') as pb \gset
select pg_temp.check((select count(*) from care_events where patient_id = :'pa' and category='INCLUSAO') = 1, 'inclusão registrada na linha do tempo');
select pg_temp.check((select count(*) from care_find_duplicates('paciente  ficticio ALFA')) = 1, 'duplicidade por nome normalizado');
update care_episodes set care_goals = 'Objetivo fictício validado' where patient_id = :'pa';
select pg_temp.check((select goals_validated_name from care_episodes where patient_id = :'pa') = 'Dra Coordenadora Ficticia', 'objetivos carimbados com quem validou');
insert into care_team_members (patient_id, user_id, name, role_label) values (:'pa', '00000000-0000-0000-0000-0000000000f2', 'Enf Ficticio Um', 'ENFERMEIRO');
insert into care_events (patient_id, category, title, clinical) values (:'pa', 'AVALIACAO', 'Avaliação fictícia', true);

-- Profissional assistencial vê só o paciente vinculado
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f2');
select pg_temp.check((select count(*) from patients) = 1, 'enf1 vê apenas 1 paciente (vinculado)');
select pg_temp.check((select count(*) from care_events where patient_id = :'pa' and clinical) = 1, 'enf1 vê registro clínico do vinculado');
select pg_temp.expect_fail(format($$update care_episodes set care_goals='mudou' where patient_id='%s'$$, :'pa'), 'assistencial altera objetivos do cuidado');
select pg_temp.expect_fail(format($$insert into care_team_members(patient_id,user_id,name,role_label) values ('%s','00000000-0000-0000-0000-0000000000f3','x','OUTRO')$$, :'pa'), 'assistencial vincula equipe');
select public.care_create_patient('{"full_name":"Paciente Ficticio Gama","is_demo":true,"my_role_label":"ENFERMEIRO"}') as pc \gset
select pg_temp.check((select count(*) from patients) = 2, 'quem cadastra fica vinculado ao próprio cadastro');

select pg_temp.as_user('00000000-0000-0000-0000-0000000000f3');
select pg_temp.check((select count(*) from patients) = 0, 'enf2 sem vínculo não vê ninguém');
select pg_temp.check((select count(*) from care_events) = 0, 'enf2 não vê linha do tempo de terceiros');
select pg_temp.expect_fail(format($$insert into care_events(patient_id,category,title) values ('%s','ANOTACAO','x')$$, :'pa'), 'enf2 escreve em paciente não vinculado');

-- Administrativo: vê todos, sem registros clínicos
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f4');
select pg_temp.check((select count(*) from patients) = 3, 'administrativo vê todos os pacientes');
select pg_temp.check((select count(*) from care_events where clinical) = 0, 'administrativo não vê registros clínicos');
select pg_temp.expect_fail(format($$insert into care_events(patient_id,category,title,clinical) values ('%s','AVALIACAO','x',true)$$, :'pa'), 'administrativo cria registro clínico');
select pg_temp.expect_fail(format($$update patients set archived_at=now() where id='%s'$$, :'pb'), 'administrativo arquiva paciente');

-- Linha do tempo é imutável
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f1');
update care_events set title = 'adulterado' where patient_id = :'pa';
delete from care_events where patient_id = :'pa';
select pg_temp.check((select count(*) from care_events where patient_id = :'pa' and title <> 'adulterado') = 2, 'linha do tempo não pode ser editada nem apagada');

-- Consentimento: autorizar exige origem; revogar carimba data
select pg_temp.expect_fail(format($$insert into care_contacts(patient_id,name,consent_status) values ('%s','Familiar Ficticio','AUTORIZADO')$$, :'pa'), 'autorização sem origem do consentimento');
insert into care_contacts(patient_id,name,whatsapp,consent_status,consent_source) values (:'pa','Familiar Ficticio','(21) 90000-0000','AUTORIZADO','Termo assinado na visita (fictício)');
update care_contacts set consent_status='REVOGADO' where patient_id = :'pa';
select pg_temp.check((select revoked_at is not null and phone_digits = '21900000000' from care_contacts where patient_id = :'pa'), 'revogação registrada e telefone normalizado');

-- Pendências: notificação ao responsável e menção
insert into care_tasks (title, patient_id, category, assignee_id, due_date) values ('Ligar para família (fictício)', :'pa', 'CONTATO_FAMILIAR', '00000000-0000-0000-0000-0000000000f2', public.today_sp() - 1) returning id as t1 \gset
insert into care_task_comments (task_id, body, mentions) values (:'t1', 'Favor verificar', array['00000000-0000-0000-0000-0000000000f4']::uuid[]);
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f2');
select pg_temp.check((select count(*) from notifications where kind='care_task_assigned') = 1, 'responsável notificado');
update care_tasks set status = 'CONCLUIDA' where id = :'t1';
select pg_temp.check((select completed_by_name = 'Enf Ficticio Um' from care_tasks where id = :'t1'), 'conclusão carimbada');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f4');
select pg_temp.check((select count(*) from notifications where kind='care_mention') = 1, 'mencionado notificado');

-- Painel (respeita RLS)
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f1');
select pg_temp.check((public.care_dashboard()->>'visitas_atrasadas')::int = 1, 'painel: 1 visita atrasada');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f3');
select pg_temp.check((public.care_dashboard()->>'acompanhados')::int = 0, 'painel do enf2 não mostra pacientes alheios');

-- Auditoria clínica fechada ao admin técnico, aberta à coordenação
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select pg_temp.check((select count(*) from audit_logs where module_key='palliative_care') = 0, 'admin técnico não lê auditoria clínica');
select pg_temp.check((select count(*) from audit_logs where module_key='urine_collection') > 0, 'admin técnico segue lendo auditoria de coletas');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f1');
select pg_temp.check((select count(*) from audit_logs where module_key='palliative_care') > 0, 'coordenação lê auditoria do CIA CARE');

-- Importação e reversão segura
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f4');
insert into care_import_batches (file_name, total_rows, inserted) values ('ficticio.xlsx', 2, 2) returning id as b1 \gset
reset role;
insert into patients (full_name, import_batch_id, is_demo) values ('Importado Ficticio Um', :'b1', true), ('Importado Ficticio Dois', :'b1', true);
insert into care_tasks (title, patient_id) select 'Pendência criada depois', id from patients where full_name = 'Importado Ficticio Dois';
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f4');
select pg_temp.check((public.care_revert_import(:'b1')->>'removidos')::int = 1, 'reversão remove só o que não recebeu registros novos');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f2');
select pg_temp.expect_fail(format($$select public.care_revert_import('%s')$$, :'b1'), 'assistencial reverte importação');

-- Exceção individual: tirar care.view de alguém
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select public.admin_set_capability('00000000-0000-0000-0000-0000000000f4', 'palliative_care', 'care.view', false, 'Teste fictício');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f4');
select pg_temp.check((select count(*) from patients) = 0, 'exceção individual remove acesso');
select pg_temp.expect_fail($$select public.admin_set_capability(auth.uid(), 'palliative_care', 'care.view', true)$$, 'não-admin concede capacidade a si');

-- Anônimo não lê nada
reset role; set role anon;
select pg_temp.expect_fail($$select count(*) from patients$$, 'anônimo lê pacientes');
reset role;
