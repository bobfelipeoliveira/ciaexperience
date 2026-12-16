-- Testes da migração 013 (acionamentos, gestão de remoções, gestão do atendimento, produtividade, jornada).
-- DADOS 100% FICTÍCIOS. Rodar após 00_stub + migrations + testes 10..90. NÃO executar em produção.
\set QUIET on
\pset pager off
create or replace function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin execute sql; raise notice 'FALHOU (deveria bloquear): %', label;
exception when others then raise notice 'OK bloqueado: % -> %', label, left(sqlerrm, 90); end $$;
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if coalesce(ok, false) then raise notice 'OK: %', label; else raise notice 'FALHOU: %', label; end if; end $$;
create or replace function pg_temp.as_user(u uuid) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', coalesce(u::text,''), false); end $$;

-- Reexecutar a 013 (idempotência) também concede os perfis de Remoções equivalentes aos da Central (c1, c2, c3)
\ir ../migrations/013_central_integrada_jornada.sql
\set QUIET on
select pg_temp.check((select count(*) from public.user_roles where module_key = 'hospital_removals') = 3, 'perfis de Remoções concedidos a quem já atende (3 pessoas)');
select pg_temp.check((select name from public.modules where key = 'communication') = 'Central de Atendimento'
  and (select name from public.modules where key = 'palliative_care') = 'Acompanhamento Assistencial'
  and (select name from public.modules where key = 'urine_collection') = 'Exames e Coletas'
  and (select name || active::text from public.modules where key = 'hospital_removals') = 'Gestão de Remoçõestrue', 'módulos com nomes em português');

set role authenticated;
-- ================= Gestão do atendimento =================
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
select (public.cx_conversation_new('TELEFONE', '(21) 90000-0095', 'Familiar Ficticio 95'))->>'id' as conv \gset
select public.cx_conversation_set_patient(:'conv', '00000000-0000-0000-0000-0000000a9000', null, 'Familiar Ficticio 95', 'Filho');
select public.cx_conversation_assign(:'conv');
select pg_temp.check((select assigned_to = '00000000-0000-0000-0000-0000000000c2' from public.cx_conversations where id = :'conv'), 'atendente assume o atendimento');
select pg_temp.expect_fail(format($$select public.cx_conversation_assign('%s', '00000000-0000-0000-0000-0000000000c1')$$, :'conv'), 'atendente distribui para outra pessoa');
select pg_temp.expect_fail(format($$select public.cx_conversation_transfer('%s', (select id from public.sectors where name = 'Administrativo'), '')$$, :'conv'), 'transferência sem motivo');
select public.cx_conversation_transfer(:'conv', (select id from public.sectors where name = 'Administrativo'), 'Demanda de faturamento (fictício)');
select pg_temp.check((select assigned_to is null and queue_sector_id = (select id from public.sectors where name = 'Administrativo') from public.cx_conversations where id = :'conv'),
  'transferência muda a fila e libera o responsável');
select public.cx_conversation_set_priority(:'conv', 'URGENTE');
select pg_temp.expect_fail(format($$select public.cx_conversation_set_priority('%s', 'MAXIMA')$$, :'conv'), 'prioridade inválida');
select public.cx_conversation_note_add(:'conv', 'Nota interna fictícia: família pediu retorno à tarde.');
select pg_temp.check((select count(*) from public.cx_conversation_notes where conversation_id = :'conv') = 1, 'nota interna registrada');
select pg_temp.check((select count(*) from public.cx_ticket_events where conversation_id = :'conv' and action in ('ATRIBUIDO','TRANSFERIDO','PRIORIDADE','NOTA')) = 4,
  'histórico: atribuição, transferência, prioridade e nota');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select public.cx_conversation_assign(:'conv', '00000000-0000-0000-0000-0000000000c2');
select pg_temp.check((select assigned_name = 'Atendente Ficticio' from public.cx_conversations where id = :'conv'), 'coordenação distribui para a atendente');
select pg_temp.expect_fail(format($$select public.cx_conversation_assign('%s', '00000000-0000-0000-0000-0000000000c3')$$, :'conv'), 'distribuir para quem não atende');
select pg_temp.check((select recent_contacts >= 1 and priority = 'MEDIA' from public.cx_inbox() where contact_key = '5521900000090'), 'caixa mostra reincidência e prioridade');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c3');
select pg_temp.expect_fail(format($$select public.cx_conversation_note_add('%s', 'nota de leitura')$$, :'conv'), 'perfil de leitura escreve nota');
select pg_temp.check((select count(*) from public.cx_conversation_notes) >= 1, 'perfil de leitura vê as notas');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c4');
select pg_temp.check((select count(*) from public.cx_conversation_notes) = 0, 'sem perfil não vê notas internas (RLS)');

-- ================= Acionamentos =================
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
select (public.cx_dispatch_save(jsonb_build_object('conversation_id', :'conv', 'kind', 'ENFERMEIRO_EXTERNO', 'responsible', 'Enf. Ficticio Externo',
  'reason', 'Avaliação de curativo (fictício)', 'forecast_at', now() + interval '2 hours', 'client_ref', '00000000-0000-0000-0000-0000000095a1')))->>'id' as d1 \gset
select public.cx_dispatch_save(jsonb_build_object('conversation_id', :'conv', 'kind', 'ENFERMEIRO_EXTERNO', 'client_ref', '00000000-0000-0000-0000-0000000095a1'));
select pg_temp.check((select count(*) from public.cx_dispatches where conversation_id = :'conv') = 1, 'clique repetido não duplica o acionamento');
select pg_temp.check((select patient_id = '00000000-0000-0000-0000-0000000a9000' and status = 'ACIONADO' and shift in ('DIURNO','NOTURNO') from public.cx_dispatches where id = :'d1'),
  'acionamento herda o paciente do atendimento');
select public.cx_dispatch_save(jsonb_build_object('conversation_id', :'conv', 'kind', 'TELEMEDICINA', 'responsible', 'TytoCare (fictício)'));
select pg_temp.check((select count(*) from public.cx_dispatches where conversation_id = :'conv') = 2, 'vários acionamentos no mesmo atendimento');
select pg_temp.expect_fail(format($$select public.cx_dispatch_save(jsonb_build_object('id','%s','kind','ENFERMEIRO_EXTERNO','status','REALIZADO'))$$, :'d1'), 'realizado sem horário');
select pg_temp.expect_fail($$select public.cx_dispatch_save('{"kind":""}')$$, 'acionamento sem tipo');
select public.cx_dispatch_save(jsonb_build_object('id', :'d1', 'kind', 'ENFERMEIRO_EXTERNO', 'responsible', 'Enf. Ficticio Externo',
  'status', 'REALIZADO', 'returned_at', now() - interval '20 minutes', 'done_at', now() - interval '5 minutes'));
select pg_temp.check((select status = 'REALIZADO' and done_at is not null and patient_id = '00000000-0000-0000-0000-0000000a9000' from public.cx_dispatches where id = :'d1'), 'acionamento realizado com horário, sem perder o paciente na edição');
select pg_temp.check((select count(*) from public.cx_dispatch_events where dispatch_id = :'d1' and action = 'EDITADO') = 1, 'histórico do acionamento');
select pg_temp.check((select count(*) from public.cx_ticket_events where conversation_id = :'conv' and action = 'ACIONAMENTO') = 2, 'acionamentos no histórico do atendimento');
select pg_temp.expect_fail($$select * from public.cx_report_dispatches(current_date - 1, current_date)$$, 'atendente vê indicadores de acionamento');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c3');
select pg_temp.expect_fail($$select public.cx_dispatch_save('{"kind":"MEDICO"}')$$, 'perfil de leitura registra acionamento');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select pg_temp.check((select count(*) from public.cx_report_dispatches(current_date - 1, current_date + 1)) = 2, 'indicadores de acionamento (coordenação)');

-- ================= Gestão de Remoções =================
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c4');
select pg_temp.expect_fail($$select public.rm_save('{"payment_responsibility":"SOLAR","removal_type":"APH","patient_name":"Paciente Teste"}')$$, 'sem perfil registra remoção');
select pg_temp.check((select count(*) from public.rm_removals) = 0, 'sem perfil não vê remoções (RLS)');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c3');
select pg_temp.expect_fail($$select public.rm_save('{"payment_responsibility":"SOLAR","removal_type":"APH","patient_name":"Paciente Teste"}')$$, 'consulta registra remoção');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
select pg_temp.expect_fail($$select public.rm_save('{"removal_type":"APH","patient_name":"Paciente Teste Ficticio"}')$$, 'remoção sem responsabilidade pelo pagamento');
select pg_temp.expect_fail($$select public.rm_save('{"payment_responsibility":"SOLAR","removal_type":"UTI","patient_name":"Paciente Teste Ficticio"}')$$, 'tipo de remoção inválido');
select (public.rm_save(jsonb_build_object('patient_id', '00000000-0000-0000-0000-0000000a9000', 'payment_responsibility', 'OPS', 'health_plan', 'Operadora Ficticia',
  'provider', 'Prestador Ficticio A', 'ambulance_type', 'Ambulancia Pre Hospitalar Adulto UTI (APH)', 'removal_type', 'APH', 'direction', 'IDA',
  'origin', 'Rua Ficticia, 10 - Bairro Ficticio', 'origin_city', 'Rio de Janeiro', 'destination', 'A Definir', 'requester_name', 'Solicitante Ficticia',
  'requested_at', now() - interval '90 minutes', 'forecast_at', now() - interval '60 minutes', 'entry_mode', 'IMPORTACAO', 'source_text', 'Solicito Atendimento de Remoção (fictício)',
  'conversation_id', :'conv', 'client_ref', '00000000-0000-0000-0000-0000000095b1')))->>'id' as r1 \gset
select pg_temp.check((select forecast_count = 1 and first_forecast_at = current_forecast_at and entry_mode = 'IMPORTACAO' and patient_name = 'Paciente Ficticio Noventa'
  from public.rm_removals where id = :'r1'), 'remoção criada com a primeira previsão e o texto original');
select pg_temp.expect_fail($$select public.rm_save(jsonb_build_object('patient_id','00000000-0000-0000-0000-0000000a9000','payment_responsibility','SOLAR','removal_type','APH'))$$,
  'possível duplicidade (mesmo paciente, mesmo dia) sem confirmação');
select public.rm_save(jsonb_build_object('patient_name', 'Paciente Avulso Ficticio', 'payment_responsibility', 'SOLAR', 'removal_type', 'ELETIVO', 'direction', 'IDA_E_VOLTA',
  'provider', 'Prestador Ficticio B', 'origin_city', 'Niterói', 'requested_at', now() - interval '3 hours'))->>'id' as r2 \gset
select public.rm_save(jsonb_build_object('patient_name', 'Paciente Avulso Ficticio', 'payment_responsibility', 'SOLAR', 'removal_type', 'ELETIVO', 'confirm_duplicate', true))->>'id' as r3 \gset
select pg_temp.check((select count(*) from public.rm_removals) = 3, 'duplicidade confirmada pela colaboradora é registrada');
select pg_temp.expect_fail(format($$select public.rm_add_forecast('%s', 20, null, null)$$, :'r1'), 'nova previsão sem justificativa');
select pg_temp.expect_fail(format($$select public.rm_add_forecast('%s', 20, now() + interval '1 hour', 'x')$$, :'r1'), 'minutos E horário ao mesmo tempo');
select public.rm_add_forecast(:'r1', null, now() - interval '10 minutes', 'Prestador informou trânsito (fictício)');
select pg_temp.check((select forecast_count = 2 and first_forecast_at < current_forecast_at from public.rm_removals where id = :'r1'), 'nova previsão não sobrescreve a primeira');
select pg_temp.check((select count(*) from public.rm_forecasts where removal_id = :'r1') = 2, 'histórico com as 2 previsões');
reset role;
select pg_temp.expect_fail($$update public.rm_forecasts set forecast_at = now()$$, 'alterar previsão diretamente no banco (nem o administrador)');
select pg_temp.expect_fail($$delete from public.rm_forecasts$$, 'apagar previsão diretamente no banco');
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
select pg_temp.expect_fail($$update public.rm_removals set status = 'CONCLUIDA'$$, 'alterar remoção sem passar pelas regras');
select public.rm_set_status(:'r1', 'ACEITA', now() - interval '80 minutes');
select public.rm_set_status(:'r1', 'NO_LOCAL', now() - interval '15 minutes');
select pg_temp.expect_fail(format($$select public.rm_set_status('%s', 'CONCLUIDA')$$, :'r1'), 'concluir sem desfecho');
select public.rm_set_status(:'r1', 'CONCLUIDA', now(), 'HOSPITALIZACAO', 'Internado no hospital de destino (fictício)');
select pg_temp.expect_fail(format($$select public.rm_set_status('%s', 'SOLICITADA')$$, :'r1'), 'operador altera remoção concluída');
select pg_temp.expect_fail(format($$select public.rm_set_status('%s', 'CANCELADA')$$, :'r2'), 'cancelar sem informar quem cancelou');
select public.rm_set_status(:'r2', 'CANCELADA', null, 'CANCELADA_PELA_FAMILIA', 'Família desistiu (fictício)');
select public.rm_link(:'r3', :'conv');
select pg_temp.check((select count(*) from public.cx_ticket_events where conversation_id = :'conv' and action = 'REMOCAO_VINCULADA') = 2, 'remoções vinculadas ao atendimento');
select pg_temp.expect_fail($$select * from public.rm_report(current_date - 1, current_date)$$, 'operador vê o painel SOLAR x OPS');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select pg_temp.check((select accept_min between 9.9 and 10.1 and arrival_min between 74.9 and 75.1 and met_first = false and met_last = true and forecast_count = 2
  from public.rm_report(current_date - 1, current_date + 1) where id = :'r1'), 'painel: aceite 10 min, chegada 75 min, 1ª previsão descumprida, última cumprida');
select pg_temp.check((select count(*) filter (where payment_responsibility = 'SOLAR') = 2 and count(*) filter (where payment_responsibility = 'OPS') = 1
  from public.rm_report(current_date - 1, current_date + 1)), 'comparativo SOLAR x OPS com as mesmas linhas');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
select pg_temp.expect_fail(format($$select public.rm_set_time('%s', 'arrived_at', now() - interval '16 minutes', 'tentativa do operador')$$, :'r1'), 'operador corrige horário de remoção concluída');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select pg_temp.expect_fail(format($$select public.rm_set_time('%s', 'arrived_at', now() + interval '1 day', 'futuro')$$, :'r1'), 'horário corrigido no futuro');
select public.rm_set_time(:'r1', 'arrived_at', now() - interval '16 minutes', 'Horário informado pelo prestador (fictício)');
select pg_temp.check((select count(*) from public.rm_events where removal_id = :'r1' and action = 'EDITADA') = 1, 'correção de horário com motivo no histórico');

-- ================= Produtividade (manual × importação) =================
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
select public.app_log_entry('REMOCAO', :'r1', 'IMPORTACAO', 45, 9, 1);
select public.app_log_entry('REMOCAO', :'r2', 'MANUAL', 180, null, null);
select pg_temp.expect_fail($$select count(*) from public.app_entry_logs$$, 'ler registros de produtividade diretamente');
select pg_temp.expect_fail($$select * from public.app_entry_report(current_date, current_date)$$, 'atendente vê produtividade de todos');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select pg_temp.check((select count(*) filter (where entry_mode = 'IMPORTACAO') = 1 and count(*) filter (where entry_mode = 'MANUAL') = 1
  from public.app_entry_report(current_date - 1, current_date + 1)), 'indicador manual × importação');

-- ================= Ticket criado por texto colado =================
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
select id as tk from public.cx_tickets where created_by = '00000000-0000-0000-0000-0000000000c2' and deleted_at is null order by created_at desc limit 1 \gset
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select pg_temp.expect_fail(format($$select public.cx_ticket_set_source('%s', 'texto')$$, :'tk'), 'outra pessoa anexa texto original ao ticket');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
select public.cx_ticket_set_source(:'tk', 'Solicitação: materiais (texto fictício)');
select pg_temp.check((select entry_mode = 'IMPORTACAO' and source_text like 'Solicitação%' from public.cx_tickets where id = :'tk'), 'ticket marcado como importado, com o texto original');
select pg_temp.expect_fail(format($$select public.cx_ticket_set_source('%s', 'outro texto')$$, :'tk'), 'substituir o texto original depois');

-- ================= Jornada do paciente =================
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
select pg_temp.check((select jsonb_array_length(j->'tickets') >= 1 and jsonb_array_length(j->'dispatches') = 2 and jsonb_array_length(j->'removals') = 1
  and jsonb_array_length(j->'conversations') >= 2 and not (j ? 'care_events')
  from (select public.patient_journey('00000000-0000-0000-0000-0000000a9000') j) x),
  'jornada consolida atendimentos, tickets, acionamentos e remoções (sem blocos de módulos sem permissão)');
select pg_temp.check((select count(*) from public.patient_lookup('noventa')) = 1, 'busca de paciente para jornada/importação');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c4');
select pg_temp.expect_fail($$select public.patient_journey('00000000-0000-0000-0000-0000000a9000')$$, 'sem perfil abre a jornada');
reset role;
