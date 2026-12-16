-- Testes da migração 012 (CIA CONNECT · tabulação, tickets, pendências, classificações e relatórios).
-- DADOS 100% FICTÍCIOS. Rodar após 00_stub + migrations 001..012 + testes 10..80. NÃO executar em produção.
\set QUIET on
\pset pager off
create or replace function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin execute sql; raise notice 'FALHOU (deveria bloquear): %', label;
exception when others then raise notice 'OK bloqueado: % -> %', label, left(sqlerrm, 90); end $$;
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if coalesce(ok, false) then raise notice 'OK: %', label; else raise notice 'FALHOU: %', label; end if; end $$;
create or replace function pg_temp.as_user(u uuid) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', coalesce(u::text,''), false); end $$;
create or replace function pg_temp.cid(p_kind text, p_code text, p_parent_code text default null) returns uuid language sql as $$
  select c.id from public.cx_classifications c left join public.cx_classifications p on p.id = c.parent_id
   where c.kind = p_kind and c.code = p_code and (p_parent_code is null or p.code = p_parent_code) limit 1 $$;

-- Usuários (do teste 80): c1 coordenação, c2 atendente, c3 leitura, c4 sem perfil
update public.system_settings set value = to_jsonb(now() - interval '1 day') where key = 'cx.tabulation_start';

select floor(extract(epoch from now()))::bigint::text as agora \gset
set role service_role;
select public.connect_wa_ingest(format('{"object":"whatsapp_business_account","entry":[{"id":"0","changes":[{"field":"messages","value":{
  "metadata":{"display_phone_number":"15550783881","phone_number_id":"106540352242922"},
  "contacts":[{"profile":{"name":"Familiar Ficticia"},"wa_id":"5521900000090"}],
  "messages":[{"from":"5521900000090","id":"wamid.T90-1","timestamp":"%s","type":"text",
    "text":{"body":"Preciso de recarga de oxigenio, a cama quebrou e ele esta com febre (ficticio)"}}]}}]}]}', :'agora')::jsonb);
reset role;

-- paciente fictício com telefone do familiar (sugestão, sem vínculo automático)
insert into public.patients (id, full_name, birth_date, is_demo) values
  ('00000000-0000-0000-0000-0000000a9000'::uuid, 'Paciente Ficticio Noventa', '1940-05-01', true) on conflict do nothing;
insert into public.care_contacts (patient_id, name, relationship, phone, is_demo) values
  ('00000000-0000-0000-0000-0000000a9000'::uuid, 'Familiar Ficticia', 'Filha', '(21) 90000-0090', true);

set role authenticated;

-- Permissões básicas
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c4');
select pg_temp.expect_fail('select * from public.cx_inbox()', 'sem perfil abre a caixa com atendimentos');
select pg_temp.check((select count(*) from public.cx_tickets) = 0, 'sem perfil não lê tickets (RLS)');
select pg_temp.check((select count(*) from public.cx_classifications) = 0, 'sem perfil não lê classificações (RLS)');
select pg_temp.expect_fail($$insert into public.cx_tickets (code, conversation_id, channel, category_id, reason_id, category_label, reason_label, shift)
  values ('X', gen_random_uuid(), 'WHATSAPP', gen_random_uuid(), gen_random_uuid(), 'a', 'b', 'DIURNO')$$, 'gravar ticket direto na tabela');

select pg_temp.as_user('00000000-0000-0000-0000-0000000000c3');   -- leitura
select pg_temp.check((select conversation_id is not null from public.cx_inbox() where contact_key = '5521900000090'), 'mensagem nova abre um atendimento automaticamente');
select conversation_id as conv from public.cx_inbox() where contact_key = '5521900000090' \gset
select pg_temp.check((select waiting_since is not null from public.cx_inbox() where contact_key = '5521900000090'), 'atendimento aguardando resposta');
select pg_temp.expect_fail(format($$select public.cx_ticket_save('{"conversation_id":"%s"}')$$, :'conv'), 'leitura registra ticket');
select pg_temp.expect_fail(format($$select public.cx_conversation_close('%s')$$, :'conv'), 'leitura encerra atendimento');
select pg_temp.expect_fail($$select public.cx_admin_node_save('{"kind":"CATEGORIA","label":"Teste"}')$$, 'leitura cria classificação');
select pg_temp.expect_fail($$select * from public.cx_report_tickets(current_date - 1, current_date)$$, 'leitura abre relatórios');

-- Atendente: sugestão de paciente pelo telefone, sem vínculo automático
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
select pg_temp.check((select jsonb_array_length(public.cx_conversation_for('5521900000090')->'suggestions')) = 1, 'sugere o paciente pelo telefone do familiar');
select pg_temp.check((select patient_id is null from public.cx_conversations where id = :'conv'), 'NÃO vincula o paciente automaticamente');
select pg_temp.check((select count(*) from public.cx_patient_search('noventa')) = 1, 'busca de paciente por nome');
select pg_temp.check((select age_group from public.cx_patient_search('noventa')) = 'IDOSOS', 'faixa etária IDOSOS');
select public.cx_conversation_set_patient(:'conv', '00000000-0000-0000-0000-0000000a9000', null, 'Familiar Ficticia', 'Filha');

-- Encerrar sem ticket e sem motivo: bloqueia
select pg_temp.expect_fail(format($$select public.cx_conversation_close('%s')$$, :'conv'), 'encerrar sem ticket e sem motivo');

-- Ticket urgente DURANTE o atendimento (atendimento clínico)
select public.cx_ticket_save(jsonb_build_object('conversation_id', :'conv', 'patient_id', '00000000-0000-0000-0000-0000000a9000',
  'category_id', pg_temp.cid('CATEGORIA','CLINICA'), 'reason_id', pg_temp.cid('MOTIVO','ALTERACOES_INFECCIOSAS'),
  'detail_id', pg_temp.cid('DETALHAMENTO','FEBRE_RELATADA'), 'outcome_id', pg_temp.cid('DESFECHO','ENCAMINHAMENTO'),
  'status', 'EM_ACOMPANHAMENTO', 'registered_during', true, 'client_ref', '00000000-0000-0000-0000-0000000009a1')) ->> 'id' as t_clin \gset
select pg_temp.check((select count(*) from public.cx_tickets where client_ref = '00000000-0000-0000-0000-0000000009a1') = 1, 'ticket registrado durante o atendimento');
select public.cx_ticket_save(jsonb_build_object('conversation_id', :'conv', 'patient_id', '00000000-0000-0000-0000-0000000a9000',
  'category_id', pg_temp.cid('CATEGORIA','CLINICA'), 'reason_id', pg_temp.cid('MOTIVO','ALTERACOES_INFECCIOSAS'),
  'outcome_id', pg_temp.cid('DESFECHO','RESOLVIDO_POR_ORIENTACAO'), 'client_ref', '00000000-0000-0000-0000-0000000009a1'));
select pg_temp.check((select count(*) from public.cx_tickets where conversation_id = :'conv') = 1, 'clique repetido não duplica o ticket');
select pg_temp.check((select age_group = 'IDOSOS' and patient_registered and shift in ('DIURNO','NOTURNO') and priority = 'ALTA'
                        from public.cx_tickets where id = :'t_clin'), 'preenche faixa etária, turno e prioridade automaticamente');

-- Validações de hierarquia e campos obrigatórios
select pg_temp.expect_fail(format($$select public.cx_ticket_save('{"conversation_id":"%s","category_id":"%s","reason_id":"%s"}')$$,
  :'conv', pg_temp.cid('CATEGORIA','EQUIPAMENTOS'), pg_temp.cid('MOTIVO','PREVISAO','OXIGENOTERAPIA')), 'motivo de outra categoria');
select pg_temp.expect_fail(format($$select public.cx_ticket_save('{"conversation_id":"%s","category_id":"%s","reason_id":"%s","detail_id":"%s"}')$$,
  :'conv', pg_temp.cid('CATEGORIA','EQUIPAMENTOS'), pg_temp.cid('MOTIVO','TROCA','EQUIPAMENTOS'), pg_temp.cid('DETALHAMENTO','FEBRE_RELATADA')), 'detalhamento de outra categoria');
select pg_temp.expect_fail(format($$select public.cx_ticket_save('{"conversation_id":"%s","category_id":"%s","reason_id":"%s","patient_id":"00000000-0000-0000-0000-0000000a9000"}')$$,
  :'conv', pg_temp.cid('CATEGORIA','EQUIPAMENTOS'), pg_temp.cid('MOTIVO','TROCA','EQUIPAMENTOS')), 'equipamento sem detalhamento e desfecho (obrigatórios)');

-- Mais 2 tickets na mesma conversa: RECARGA e EQUIPAMENTOS (cama) marcado como fora da responsabilidade
select public.cx_ticket_save(jsonb_build_object('conversation_id', :'conv', 'patient_id', '00000000-0000-0000-0000-0000000a9000',
  'category_id', pg_temp.cid('CATEGORIA','OXIGENOTERAPIA'), 'reason_id', pg_temp.cid('MOTIVO','OXIGENIO_PROXIMO_DO_FIM'),
  'outcome_id', pg_temp.cid('DESFECHO','ENCAMINHAMENTO'), 'status', 'AGUARDANDO_PRESTADOR')) ->> 'id' as t_rec \gset
select pg_temp.expect_fail(format($$select public.cx_ticket_save(jsonb_build_object('conversation_id','%s','patient_id','00000000-0000-0000-0000-0000000a9000',
  'category_id','%s','reason_id','%s','detail_id','%s','outcome_id','%s','out_of_scope',true))$$, :'conv',
  pg_temp.cid('CATEGORIA','EQUIPAMENTOS'), pg_temp.cid('MOTIVO','MANUTENCAO','EQUIPAMENTOS'), pg_temp.cid('DETALHAMENTO','CAMA_HOSPITALAR'),
  pg_temp.cid('DESFECHO','ENCAMINHAMENTO')), 'fora da responsabilidade sem setor');
select public.cx_ticket_save(jsonb_build_object('conversation_id', :'conv', 'patient_id', '00000000-0000-0000-0000-0000000a9000',
  'category_id', pg_temp.cid('CATEGORIA','EQUIPAMENTOS'), 'reason_id', pg_temp.cid('MOTIVO','MANUTENCAO','EQUIPAMENTOS'),
  'detail_id', pg_temp.cid('DETALHAMENTO','CAMA_HOSPITALAR'), 'outcome_id', pg_temp.cid('DESFECHO','ENCAMINHAMENTO'),
  'out_of_scope', true, 'out_of_scope_sector_id', (select id from public.sectors where name = 'Administrativo'))) ->> 'id' as t_eq \gset
select pg_temp.check((select count(*) from public.cx_tickets where conversation_id = :'conv' and deleted_at is null) = 3, '3 tickets na mesma conversa');
select pg_temp.check((select out_of_scope and out_of_scope_sector = 'Administrativo' from public.cx_tickets where id = :'t_eq'),
  'equipamento marcado como fora da responsabilidade, sem segundo ticket');
select pg_temp.check((select open_tickets from public.cx_inbox() where contact_key = '5521900000090') = 3, 'caixa mostra 3 tickets em aberto');

-- Editar e excluir antes de finalizar
select public.cx_ticket_save(jsonb_build_object('id', :'t_rec', 'patient_id', '00000000-0000-0000-0000-0000000a9000',
  'category_id', pg_temp.cid('CATEGORIA','OXIGENOTERAPIA'), 'reason_id', pg_temp.cid('MOTIVO','SOLICITACAO_DE_RECARGA','OXIGENOTERAPIA'),
  'outcome_id', pg_temp.cid('DESFECHO','ENCAMINHAMENTO'), 'observation', 'Edição fictícia'));
select pg_temp.check((select reason_label = 'Solicitação de recarga' and observation = 'Edição fictícia' from public.cx_tickets where id = :'t_rec'), 'edita o ticket');
select pg_temp.check((select count(*) from public.cx_ticket_events where ticket_id = :'t_rec' and action = 'EDITADO') = 1, 'edição registrada na auditoria');
select public.cx_ticket_save(jsonb_build_object('conversation_id', :'conv', 'patient_name', 'Nome livre ficticio',
  'category_id', pg_temp.cid('CATEGORIA','ORIENTACOES'), 'reason_id', pg_temp.cid('MOTIVO','INFORMACOES_GERAIS'),
  'outcome_id', pg_temp.cid('DESFECHO','RESOLVIDO_POR_ORIENTACAO'))) ->> 'id' as t_del \gset
select pg_temp.expect_fail(format($$select public.cx_ticket_delete('%s', '')$$, :'t_del'), 'excluir sem motivo');
select public.cx_ticket_delete(:'t_del', 'Registrado por engano (teste)');
select pg_temp.check((select deleted_at is not null from public.cx_tickets where id = :'t_del'), 'exclusão lógica do ticket');

-- Encerrar: atendimento encerrado, pendências continuam
select pg_temp.check((select (public.cx_conversation_close(:'conv', null, null)->>'pendentes')::int) = 3, 'encerrou com 3 demandas pendentes');
select pg_temp.check((select status = 'ENCERRADA' from public.cx_conversations where id = :'conv'), 'atendimento encerrado');
select pg_temp.check((select count(*) from public.cx_tickets where conversation_id = :'conv' and deleted_at is null and status not in ('RESOLVIDO','ENCERRADO')) = 3,
  'encerrar não resolve as demandas');
select pg_temp.check((select (public.cx_alerts()->>'open_tickets')::int) >= 3, 'pendências continuam na central após o encerramento');
select pg_temp.expect_fail(format($$select public.cx_ticket_delete('%s', 'teste')$$, :'t_eq'), 'atendente exclui ticket de atendimento encerrado');
select pg_temp.expect_fail(format($$select public.cx_conversation_reopen('%s', 'teste')$$, :'conv'), 'atendente reabre atendimento');

-- Status da demanda e Órbita (separados)
select public.cx_ticket_set_status(:'t_rec', 'RESOLVIDO', 'Recarga confirmada (fictício)');
select pg_temp.check((select resolved_at is not null from public.cx_tickets where id = :'t_rec'), 'demanda resolvida registra a data');
select pg_temp.check((select orbita_protocol is null from public.cx_tickets where id = :'t_rec'), 'resolvida ≠ registrada no Órbita');
select pg_temp.expect_fail(format($$select public.cx_ticket_set_orbita('%s', '1')$$, :'t_clin'), 'protocolo do Órbita curto demais');
select public.cx_ticket_set_orbita(:'t_clin', 'ORB-123456');
select pg_temp.check((select orbita_protocol = 'ORB-123456' and orbita_registered_at is not null from public.cx_tickets where id = :'t_clin'), 'protocolo do Órbita informado');

-- Nova mensagem após o encerramento abre NOVO atendimento
reset role;
select (floor(extract(epoch from now()))::bigint + 2)::text as depois \gset
set role service_role;
select public.connect_wa_ingest(format('{"object":"whatsapp_business_account","entry":[{"id":"0","changes":[{"field":"messages","value":{
  "metadata":{"display_phone_number":"15550783881","phone_number_id":"106540352242922"},
  "contacts":[{"profile":{"name":"Familiar Ficticia"},"wa_id":"5521900000090"}],
  "messages":[{"from":"5521900000090","id":"wamid.T90-2","timestamp":"%s","type":"text","text":{"body":"Obrigada!"}}]}}]}]}', :'depois')::jsonb);
reset role;
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
select (public.cx_conversation_for('5521900000090')->'conversation'->>'id') as conv2 \gset
select pg_temp.check(:'conv2' <> :'conv', 'mensagem depois do encerramento abre novo atendimento');
select pg_temp.expect_fail(format($$select public.cx_conversation_close('%s', '%s', null)$$, :'conv2', pg_temp.cid('SEM_TICKET','OUTRO')), 'sem ticket "Outro" sem descrição');
select public.cx_conversation_close(:'conv2', pg_temp.cid('SEM_TICKET','AGRADECIMENTO_OU_ENCERRAMENTO_CORDIAL'), null);
select pg_temp.check((select no_ticket_reason = 'Agradecimento ou encerramento cordial' from public.cx_conversations where id = :'conv2'), 'encerramento sem ticket com motivo registrado');

-- Telefonia: retorno programado exige prazo e responsável; vira pendência
select (public.cx_conversation_new('TELEFONE', '(21) 90000-0091', 'Familiar telefone ficticio')->>'id') as conv3 \gset
select pg_temp.expect_fail(format($$select public.cx_ticket_save(jsonb_build_object('conversation_id','%s','category_id','%s','reason_id','%s','call_kind','PLANEJADA'))$$,
  :'conv3', pg_temp.cid('CATEGORIA','TELEFONIA'), pg_temp.cid('MOTIVO','RETORNO_PROGRAMADO')), 'retorno programado sem prazo/responsável');
select public.cx_ticket_save(jsonb_build_object('conversation_id', :'conv3', 'category_id', pg_temp.cid('CATEGORIA','TELEFONIA'),
  'reason_id', pg_temp.cid('MOTIVO','RETORNO_PROGRAMADO'), 'call_kind', 'PLANEJADA',
  'followup_due_at', now() - interval '1 minute', 'followup_assignee_id', '00000000-0000-0000-0000-0000000000c2')) ->> 'id' as t_tel \gset
select pg_temp.check((select status = 'AGUARDANDO_RETORNO' and followup_assignee is not null from public.cx_tickets where id = :'t_tel'), 'retorno programado vira pendência com responsável');
select pg_temp.check((public.cx_alerts()->>'my_followups_overdue')::int >= 1, 'retorno vencido aparece nos alertas');
select public.cx_ticket_followup_done(:'t_tel', 'Retorno feito (fictício)');
select pg_temp.check((public.cx_alerts()->>'my_followups_overdue')::int = 0, 'retorno concluído sai do alerta');

-- Coordenação: classificações, histórico preservado, relatórios
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select public.cx_admin_node_save(jsonb_build_object('id', pg_temp.cid('MOTIVO','MANUTENCAO','EQUIPAMENTOS'), 'label', 'Manutenção corretiva'));
select pg_temp.check((select reason_label = 'Manutenção' from public.cx_tickets where id = :'t_eq'), 'renomear não altera o histórico do ticket');
select public.cx_admin_node_active(pg_temp.cid('DETALHAMENTO','CAMA_HOSPITALAR'), false);
select pg_temp.check((select detail_label = 'Cama hospitalar' from public.cx_tickets where id = :'t_eq'), 'desativar não altera o histórico');
select pg_temp.expect_fail(format($$select public.cx_admin_node_delete('%s')$$, pg_temp.cid('DETALHAMENTO','CAMA_HOSPITALAR')), 'apagar classificação já usada');
select pg_temp.expect_fail(format($$select public.cx_ticket_save(jsonb_build_object('conversation_id','%s','patient_id','00000000-0000-0000-0000-0000000a9000',
  'category_id','%s','reason_id','%s','detail_id','%s','outcome_id','%s'))$$, :'conv3',
  pg_temp.cid('CATEGORIA','EQUIPAMENTOS'), pg_temp.cid('MOTIVO','TROCA','EQUIPAMENTOS'), pg_temp.cid('DETALHAMENTO','CAMA_HOSPITALAR'),
  pg_temp.cid('DESFECHO','RESOLVIDO_POR_ORIENTACAO')), 'novo ticket com classificação desativada');
select (public.cx_admin_node_save(jsonb_build_object('kind','MOTIVO','parent_id', pg_temp.cid('CATEGORIA','EQUIPAMENTOS'), 'label','Higienização'))->>'id') as novo \gset
select pg_temp.check((select code = 'HIGIENIZACAO' and active from public.cx_classifications where id = :'novo'), 'cria motivo pela tela sem programar');
select public.cx_admin_node_delete(:'novo');
select pg_temp.check(not exists (select 1 from public.cx_classifications where id = :'novo'), 'apaga classificação nunca usada');
select pg_temp.expect_fail($$select public.cx_admin_node_save(jsonb_build_object('kind','MOTIVO','label','Solto'))$$, 'motivo sem categoria');
select public.cx_admin_node_move(pg_temp.cid('CATEGORIA','OXIGENOTERAPIA'), -1);
select pg_temp.check((select sort_order from public.cx_classifications where id = pg_temp.cid('CATEGORIA','OXIGENOTERAPIA'))
                   < (select sort_order from public.cx_classifications where id = pg_temp.cid('CATEGORIA','EQUIPAMENTOS')), 'reorganiza a ordem');
select public.cx_admin_node_move(pg_temp.cid('CATEGORIA','OXIGENOTERAPIA'), 1);

-- Consistência dos indicadores: linhas do relatório = tickets válidos (sem excluídos)
select pg_temp.check((select count(*) from public.cx_report_tickets(current_date - 1, current_date + 1) where conversation_id = :'conv') = 3,
  'relatório traz os 3 tickets (o excluído fica fora)');
select pg_temp.check((select tickets from public.cx_report_conversations(current_date - 1, current_date + 1) where id = :'conv') = 3,
  'tickets por atendimento consistentes');
select pg_temp.check((select msgs_in from public.cx_report_conversations(current_date - 1, current_date + 1) where id = :'conv') = 1,
  'mensagens do atendimento contadas no período certo');
select pg_temp.check((select count(*) from public.cx_report_tickets(current_date - 1, current_date + 1) where out_of_scope) =
                     (select count(*) from public.cx_tickets where out_of_scope and deleted_at is null), 'indicador de demanda fora da responsabilidade consistente');
select pg_temp.expect_fail($$select * from public.cx_report_tickets(current_date, current_date - 5)$$, 'período invertido');
select pg_temp.check((select count(*) from public.cx_patient_tickets('00000000-0000-0000-0000-0000000a9000')) = 3, 'jornada do paciente com os tickets');

-- Alertas: aguardando resposta deixa de alertar só com resposta enviada (visualizar não basta)
reset role;
select (floor(extract(epoch from now()))::bigint - 2400)::text as antes \gset
set role service_role;
select public.connect_wa_ingest(format('{"object":"whatsapp_business_account","entry":[{"id":"0","changes":[{"field":"messages","value":{
  "metadata":{"display_phone_number":"15550783881","phone_number_id":"106540352242922"},
  "contacts":[{"profile":{"name":"Outro Ficticio"},"wa_id":"5521900000092"}],
  "messages":[{"from":"5521900000092","id":"wamid.T90-3","timestamp":"%s","type":"text","text":{"body":"Alguem pode me ajudar? (ficticio)"}}]}}]}]}', :'antes')::jsonb);
reset role;
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
select public.connect_mark_read('5521900000092');
select pg_temp.check(exists (select 1 from jsonb_array_elements(public.cx_alerts()->'waiting') w where w->>'contact_key' = '5521900000092' and (w->>'escalated')::boolean and (w->>'sla_breached')::boolean),
  'sem resposta há 40 min: alerta, supervisão e SLA de resposta (30 min) vencido, mesmo após visualizar');
select pg_temp.check((public.cx_alerts()->>'msg_sla_overdue')::int >= 1, 'contador de mensagens com SLA de resposta vencido');
select pg_temp.check(public.cx_shift_of('2026-12-16 10:59:00-03') = 'DIURNO' and public.cx_shift_of('2026-12-16 07:59:00-03') = 'NOTURNO'
  and public.cx_shift_of('2026-12-16 20:00:00-03') = 'NOTURNO' and public.cx_shift_of('2026-12-16 08:00:00-03') = 'DIURNO', 'turnos 08h–20h / 20h–08h');
select pg_temp.check(public.cx_age_group('2009-12-17', '2026-12-16 12:00-03') = 'PEDIATRIA' and public.cx_age_group('2008-12-16', '2026-12-16 12:00-03') = 'ADULTOS'
  and public.cx_age_group('1966-12-17', '2026-12-16 12:00-03') = 'ADULTOS' and public.cx_age_group('1966-12-16', '2026-12-16 12:00-03') = 'IDOSOS', 'faixas 0–17 / 18–59 / 60+');
reset role;
insert into public.connect_wa_outbound (client_ref, contact_key, to_wa_id, phone_number_id, body, status, sent_by)
values (gen_random_uuid(), '5521900000092', '5521900000092', '106540352242922', 'Resposta ficticia', 'ACEITA', '00000000-0000-0000-0000-0000000000c2');
set role authenticated;
select pg_temp.check(not exists (select 1 from jsonb_array_elements(public.cx_alerts()->'waiting') w where w->>'contact_key' = '5521900000092'),
  'alerta para quando a resposta é enviada');
reset role;
