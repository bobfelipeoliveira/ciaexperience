-- Testes da migração 011 (CIA CONNECT · caixa de mensagens + resposta manual).
-- DADOS 100% FICTÍCIOS. Rodar após 00_stub + migrations 001..011 + testes 10..70. NÃO executar em produção.
\set QUIET on
\pset pager off
create or replace function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin execute sql; raise notice 'FALHOU (deveria bloquear): %', label;
exception when others then raise notice 'OK bloqueado: % -> %', label, left(sqlerrm, 90); end $$;
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if coalesce(ok, false) then raise notice 'OK: %', label; else raise notice 'FALHOU: %', label; end if; end $$;
create or replace function pg_temp.as_user(u uuid) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', coalesce(u::text,''), false); end $$;

-- Usuários fictícios: coordenação (c1), atendente (c2), leitura (c3), sem perfil (c4)
insert into auth.users (id,email,raw_user_meta_data,email_confirmed_at) values
 ('00000000-0000-0000-0000-0000000000c1','coord.connect@x.com','{"full_name":"Coord Connect Ficticia"}', now()),
 ('00000000-0000-0000-0000-0000000000c2','atend.connect@x.com','{"full_name":"Atendente Ficticio"}', now()),
 ('00000000-0000-0000-0000-0000000000c3','leitor.connect@x.com','{"full_name":"Leitor Ficticio"}', now()),
 ('00000000-0000-0000-0000-0000000000c4','semperfil.connect@x.com','{"full_name":"Sem Perfil Ficticio"}', now())
on conflict do nothing;
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');  -- administrador técnico (do teste 10)
select public.admin_set_user_status(u, 'approved') from unnest(array['00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000c2','00000000-0000-0000-0000-0000000000c3','00000000-0000-0000-0000-0000000000c4']::uuid[]) u;
select public.admin_set_user_role('00000000-0000-0000-0000-0000000000c1','coord_atendimento','communication',true);
select public.admin_set_user_role('00000000-0000-0000-0000-0000000000c2','atendente','communication',true);
select public.admin_set_user_role('00000000-0000-0000-0000-0000000000c3','leitor','communication',true);
select pg_temp.check((select active from public.modules where key = 'communication'), 'módulo CIA CONNECT ativo');
select pg_temp.check(not public.has_cap('communication','connect.view'), 'admin técnico NÃO vê conversas automaticamente');
select pg_temp.expect_fail('select * from public.connect_inbox()', 'admin técnico abre a caixa');
reset role;

-- Mensagens fictícias chegando pelo webhook (recente = janela aberta; antiga = janela fechada)
delete from public.connect_wa_outbound where contact_key in ('5511900000001','5511900000002','US.T80CCCC');
delete from public.connect_wa_messages where wamid like 'wamid.T80%';
select floor(extract(epoch from now()))::bigint::text as agora, (floor(extract(epoch from now()))::bigint - 90000)::text as antigo \gset
set role service_role;
select public.connect_wa_ingest(format('{"object":"whatsapp_business_account","entry":[{"id":"0","changes":[{"field":"messages","value":{
  "metadata":{"display_phone_number":"15550783881","phone_number_id":"106540352242922"},
  "contacts":[{"profile":{"name":"Contato Ficticio Um"},"wa_id":"5511900000001"},{"profile":{"name":"Contato Ficticio Dois"},"wa_id":"5511900000002"},
              {"profile":{"name":"Contato So BSUID"},"user_id":"US.T80CCCC"}],
  "messages":[
    {"from":"5511900000001","id":"wamid.T80-a","timestamp":"%s","type":"text","text":{"body":"Bom dia, mensagem ficticia"}},
    {"from":"5511900000002","id":"wamid.T80-b","timestamp":"%s","type":"text","text":{"body":"Mensagem antiga ficticia"}},
    {"from_user_id":"US.T80CCCC","id":"wamid.T80-c","timestamp":"%s","type":"audio","audio":{"id":"MEDIA.T80","mime_type":"audio/ogg"}}]}}]}]}',
  :'agora', :'antigo', :'agora')::jsonb);
reset role;

-- Sem perfil: nada
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c4');
select pg_temp.expect_fail('select * from public.connect_inbox()', 'sem perfil abre a caixa');
select pg_temp.check((select count(*) from public.connect_wa_messages) = 0, 'sem perfil não lê mensagens (RLS)');
select pg_temp.check((select count(*) from public.connect_wa_outbound) = 0, 'sem perfil não lê respostas (RLS)');

-- Leitura: vê, não responde
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c3');
select pg_temp.check((select count(*) from public.connect_inbox() where contact_key in ('5511900000001','5511900000002','US.T80CCCC')) = 3, 'leitura vê as 3 conversas');
select pg_temp.check((select window_open from public.connect_inbox() where contact_key = '5511900000001')
                 and not (select window_open from public.connect_inbox() where contact_key = '5511900000002'), 'janela de 24 h: aberta x fechada');
select pg_temp.check((select contact_name from public.connect_inbox() where contact_key = '5511900000001') = 'Contato Ficticio Um', 'nome do contato na lista');
select pg_temp.check((select last_preview from public.connect_inbox() where contact_key = 'US.T80CCCC') = '[audio]', 'mídia aparece como [audio]');
select pg_temp.check((select unread from public.connect_inbox() where contact_key = '5511900000001') = 1, '1 não lida');
select public.connect_mark_read('5511900000001');
select pg_temp.check((select unread from public.connect_inbox() where contact_key = '5511900000001') = 0, 'marcar como lida zera o contador (por usuário)');
select pg_temp.expect_fail($$select public.connect_prepare_send('5511900000001', 'oi', gen_random_uuid())$$, 'leitura responde');
select pg_temp.expect_fail('select * from public.connect_audit()', 'leitura consulta auditoria');

-- Atendente responde
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
select pg_temp.check((select unread from public.connect_inbox() where contact_key = '5511900000001') = 1, 'leitura de outro usuário não afeta o atendente');
select gen_random_uuid() as ref1 \gset
select public.connect_prepare_send('5511900000001', '  Olá! Resposta ficticia.  ', :'ref1') as p1 \gset
select pg_temp.check((:'p1'::jsonb->>'existing')::boolean = false and :'p1'::jsonb->>'to_wa_id' = '5511900000001'
                     and :'p1'::jsonb->>'phone_number_id' = '106540352242922' and :'p1'::jsonb->>'body' = 'Olá! Resposta ficticia.', 'resposta preparada (texto aparado, destino e número da empresa)');
select public.connect_prepare_send('5511900000001', 'Olá! Resposta ficticia.', :'ref1') as p1b \gset
select pg_temp.check((:'p1b'::jsonb->>'existing')::boolean and (:'p1b'::jsonb->>'id') = (:'p1'::jsonb->>'id'), 'clique repetido não cria outro envio');
reset role;  -- auditoria é lida pela administração (consulta direta)
select pg_temp.check((select count(*) from public.audit_logs where action = 'CONNECT_RESPOSTA' and record_id = :'p1'::jsonb->>'id'
                      and new_data::text not like '%Resposta%' and new_data::text not like '%5511900000001%') = 1, 'auditoria sem texto e sem telefone');
set role authenticated;
select pg_temp.expect_fail(format($$select public.connect_finish_send('%s', 'wamid.FALSO', null, null)$$, :'p1'::jsonb->>'id'), 'usuário grava o resultado do envio');
select pg_temp.expect_fail($$insert into public.connect_wa_outbound (client_ref, contact_key, to_wa_id, phone_number_id, body) values (gen_random_uuid(),'x','1','1','x')$$, 'usuário grava resposta direto na tabela');
select pg_temp.expect_fail($$update public.connect_wa_outbound set body = 'alterado'$$, 'usuário altera resposta');
select pg_temp.expect_fail($$select public.connect_prepare_send('5511900000002', 'oi', gen_random_uuid())$$, 'janela fechada bloqueia a resposta');
select pg_temp.expect_fail($$select public.connect_prepare_send('5511900000001', '   ', gen_random_uuid())$$, 'mensagem vazia');
select pg_temp.expect_fail(format($$select public.connect_prepare_send('5511900000001', '%s', gen_random_uuid())$$, repeat('x', 4097)), 'mensagem longa demais');
select pg_temp.expect_fail($$select public.connect_prepare_send('5599999999999', 'oi', gen_random_uuid())$$, 'conversa inexistente');
select public.connect_prepare_send('US.T80CCCC', 'Resposta ao contato só com BSUID', gen_random_uuid()) as p3 \gset
select pg_temp.check(:'p3'::jsonb->>'to_wa_id' is null and :'p3'::jsonb->>'to_user_id' = 'US.T80CCCC', 'contato só com BSUID: envio pelo BSUID');
select pg_temp.expect_fail('select * from public.connect_audit()', 'atendente consulta auditoria');

-- Outro usuário não reaproveita o identificador de envio do atendente
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select pg_temp.expect_fail(format($$select public.connect_prepare_send('5511900000001', 'x', '%s')$$, :'ref1'), 'reaproveitar envio de outro usuário');
reset role;

-- Edge Function grava o resultado (service_role) e os status chegam pelo webhook
set role service_role;
select public.connect_finish_send((:'p1'::jsonb->>'id')::uuid, 'wamid.T80-out1', null, null);
select public.connect_finish_send((:'p3'::jsonb->>'id')::uuid, null, 131047, 'Re-engagement message');
select public.connect_finish_send((:'p1'::jsonb->>'id')::uuid, 'wamid.OUTRO', null, null);  -- não sobrescreve
select public.connect_wa_ingest('{"object":"whatsapp_business_account","entry":[{"id":"0","changes":[{"field":"messages","value":{"statuses":[
  {"id":"wamid.T80-out1","status":"sent","timestamp":"1700000100","recipient_id":"5511900000001"},
  {"id":"wamid.T80-out1","status":"read","timestamp":"1700000300","recipient_id":"5511900000001"},
  {"id":"wamid.T80-out1","status":"delivered","timestamp":"1700000200","recipient_id":"5511900000001"}]}}]}]}'::jsonb);
reset role;
select pg_temp.check((select status = 'ACEITA' and wamid = 'wamid.T80-out1' from public.connect_wa_outbound where id = (:'p1'::jsonb->>'id')::uuid), 'resultado gravado uma única vez');

set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
select pg_temp.check((select status from public.connect_thread('5511900000001') where direction = 'OUT') = 'LIDA', 'status LIDA não regride com "entregue" atrasado');
select pg_temp.check((select sent_by_name from public.connect_thread('5511900000001') where direction = 'OUT') = 'Atendente Ficticio', 'conversa mostra quem respondeu');
select pg_temp.check((select count(*) from public.connect_thread('5511900000001')) = 2, 'conversa: 1 recebida + 1 resposta');
select pg_temp.check((select status = 'FALHOU' and error_detail = 'Re-engagement message' from public.connect_thread('US.T80CCCC') where direction = 'OUT'), 'falha aparece com o motivo');
select pg_temp.check((select last_direction from public.connect_inbox() where contact_key = '5511900000001') = 'OUT', 'lista mostra a última mensagem (resposta)');

-- Coordenação: auditoria (sem conteúdo, telefone mascarado)
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select pg_temp.check((select count(*) from public.connect_audit() where user_name = 'Atendente Ficticio' and contact_end = '…0001') = 1, 'auditoria com final do telefone mascarado');

-- Limites: rajada por minuto e limite mensal
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
do $$ begin
  for i in 1..18 loop perform public.connect_prepare_send('5511900000001', 'rajada ficticia ' || i, gen_random_uuid()); end loop;
end $$;
select pg_temp.expect_fail($$select public.connect_prepare_send('5511900000001', 'excesso', gen_random_uuid())$$, 'mais de 20 por minuto');
reset role;
update public.connect_wa_outbound set created_at = created_at - interval '2 minutes' where contact_key in ('5511900000001','US.T80CCCC');
update public.system_settings set value = '5'::jsonb where key = 'connect.monthly_send_limit';
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
select pg_temp.expect_fail($$select public.connect_prepare_send('5511900000001', 'acima do limite', gen_random_uuid())$$, 'limite mensal de respostas');
reset role;
update public.system_settings set value = '900'::jsonb where key = 'connect.monthly_send_limit';

-- Anônimo não executa nada
set role anon;
select pg_temp.expect_fail('select * from public.connect_inbox()', 'anon abre a caixa');
select pg_temp.expect_fail($$select public.connect_prepare_send('5511900000001', 'x', gen_random_uuid())$$, 'anon responde');
reset role;

-- limpeza dos dados fictícios
delete from public.connect_wa_outbound where contact_key in ('5511900000001','5511900000002','US.T80CCCC');
delete from public.connect_wa_statuses where wamid like 'wamid.T80%';
delete from public.connect_wa_messages where wamid like 'wamid.T80%';
