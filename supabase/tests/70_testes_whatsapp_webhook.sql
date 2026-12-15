-- Testes da migração 010 (CIA CONNECT · webhook do WhatsApp, somente recebimento).
-- DADOS 100% FICTÍCIOS (números de exemplo da documentação da Meta). NÃO executar em produção.
-- Pode rodar no banco de testes local após 00_stub + 010 (não depende de 001–009).
\set QUIET on
\pset pager off
create or replace function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin execute sql; raise notice 'FALHOU (deveria bloquear): %', label;
exception when others then raise notice 'OK bloqueado: % -> %', label, left(sqlerrm, 90); end $$;
-- sem permissão: aceita erro de privilégio OU zero linhas visíveis (RLS da 011)
create or replace function pg_temp.expect_none(sql text, label text) returns void language plpgsql as $$
declare n bigint;
begin execute sql into n;
  if n = 0 then raise notice 'OK nada visível: %', label; else raise notice 'FALHOU (vê % linhas): %', n, label; end if;
exception when insufficient_privilege then raise notice 'OK bloqueado: % -> %', label, left(sqlerrm, 90); end $$;
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if coalesce(ok, false) then raise notice 'OK: %', label; else raise notice 'FALHOU: %', label; end if; end $$;

-- limpa execuções anteriores deste teste (somente ids fictícios "wamid.T70")
delete from public.connect_wa_statuses where wamid like 'wamid.T70%';
delete from public.connect_wa_messages where wamid like 'wamid.T70%';
select count(*) as log0 from public.connect_wa_webhook_log \gset

-- 1) A Edge Function grava com a chave de servidor (papel service_role)
set role service_role;
select public.connect_wa_ingest('{
  "object": "whatsapp_business_account",
  "entry": [{"id": "000000000000000", "changes": [{"field": "messages", "value": {
    "messaging_product": "whatsapp",
    "metadata": {"display_phone_number": "15550783881", "phone_number_id": "106540352242922"},
    "contacts": [
      {"profile": {"name": "Pessoa Ficticia A"}, "wa_id": "16505551234", "user_id": "US.T70AAAA"},
      {"profile": {"name": "Pessoa Ficticia B", "username": "@ficticia_b"}, "user_id": "US.T70BBBB"}],
    "messages": [
      {"from": "16505551234", "from_user_id": "US.T70AAAA", "id": "wamid.T70-1", "timestamp": "1700000000", "type": "text", "text": {"body": "Olá, teste fictício"}},
      {"from_user_id": "US.T70BBBB", "id": "wamid.T70-2", "timestamp": "1700000060", "type": "image", "image": {"id": "MEDIA.T70", "mime_type": "image/jpeg", "caption": "legenda"}},
      {"id": "wamid.T70-sem-remetente", "timestamp": "1700000061", "type": "text", "text": {"body": "x"}},
      {"from": "16505551234", "id": "wamid.T70-1", "timestamp": "1700000000", "type": "text", "text": {"body": "repetida no mesmo lote"}}]
  }}]}]}'::jsonb) as r1 \gset
select pg_temp.check((:'r1'::jsonb->>'novas_mensagens')::int = 2, 'mensagens novas gravadas (2)');
select pg_temp.check((:'r1'::jsonb->>'duplicados')::int = 1, 'mensagem repetida no mesmo lote descartada');
select pg_temp.check((:'r1'::jsonb->>'invalidos')::int = 1, 'mensagem sem remetente descartada');
reset role;
select pg_temp.check(exists (select 1 from public.connect_wa_messages where wamid = 'wamid.T70-1' and from_wa_id = '16505551234'
  and from_user_id = 'US.T70AAAA' and contact_name = 'Pessoa Ficticia A' and body = 'Olá, teste fictício'
  and sent_at = to_timestamp(1700000000)), 'mensagem de texto com telefone, BSUID, nome e horário');
select pg_temp.check(exists (select 1 from public.connect_wa_messages where wamid = 'wamid.T70-2' and from_wa_id is null
  and from_user_id = 'US.T70BBBB' and username = '@ficticia_b' and contact_name = 'Pessoa Ficticia B'
  and msg_type = 'image' and media_id = 'MEDIA.T70' and body = 'legenda'), 'mensagem só com BSUID (sem telefone) aceita');

-- 2) Reenvio da Meta (mesmo lote): nada duplica
set role service_role;
select public.connect_wa_ingest('{"object":"whatsapp_business_account","entry":[{"id":"000000000000000","changes":[{"field":"messages","value":{
  "messages":[{"from":"16505551234","id":"wamid.T70-1","timestamp":"1700000000","type":"text","text":{"body":"Olá, teste fictício"}}]}}]}]}'::jsonb) as r2 \gset
reset role;
select pg_temp.check((:'r2'::jsonb->>'novas_mensagens')::int = 0 and (:'r2'::jsonb->>'duplicados')::int = 1, 'reenvio não duplica');
select pg_temp.check((select count(*) from public.connect_wa_messages where wamid = 'wamid.T70-1') = 1, 'uma única linha por wamid');

-- 3) Status: sem duplicar; grupos com um status por participante
set role service_role;
select public.connect_wa_ingest('{"object":"whatsapp_business_account","entry":[{"id":"000000000000000","changes":[{"field":"messages","value":{
  "statuses":[
    {"id":"wamid.T70-out","status":"sent","timestamp":"1700000100","recipient_id":"16505551234","pricing":{"billable":true,"category":"service"}},
    {"id":"wamid.T70-out","status":"delivered","timestamp":"1700000110","recipient_id":"16505551234"},
    {"id":"wamid.T70-out","status":"delivered","timestamp":"1700000110","recipient_id":"16505551234"},
    {"id":"wamid.T70-grp","status":"read","timestamp":"1700000200","recipient_type":"group","recipient_participant_id":"16505550001"},
    {"id":"wamid.T70-grp","status":"read","timestamp":"1700000201","recipient_type":"group","recipient_participant_id":"16505550002"},
    {"id":"wamid.T70-fail","status":"failed","timestamp":"1700000300","recipient_user_id":"US.T70AAAA",
     "errors":[{"code":131047,"title":"Re-engagement message"}]}]}}]}]}'::jsonb) as r3 \gset
reset role;
select pg_temp.check((:'r3'::jsonb->>'novos_status')::int = 5 and (:'r3'::jsonb->>'duplicados')::int = 1, 'status: 5 novos, 1 duplicado');
select pg_temp.check((select count(*) from public.connect_wa_statuses where wamid = 'wamid.T70-grp') = 2, 'grupo: um status por participante');
select pg_temp.check(exists (select 1 from public.connect_wa_statuses where wamid = 'wamid.T70-fail' and error_code = 131047
  and recipient_user_id = 'US.T70AAAA' and recipient_key = 'US.T70AAAA'), 'falha com código de erro e BSUID');
select pg_temp.check(exists (select 1 from public.connect_wa_statuses where wamid = 'wamid.T70-out' and status = 'sent'
  and pricing_category = 'service'), 'categoria de cobrança registrada');

-- 4) Objeto diferente e campos que não são "messages": registrados no log, nada gravado
set role service_role;
select public.connect_wa_ingest('{"object":"page","entry":[]}'::jsonb) as r4 \gset
select public.connect_wa_ingest('{"object":"whatsapp_business_account","entry":[{"id":"0","changes":[{"field":"account_update","value":{"messages":[{"from":"1","id":"wamid.T70-x","type":"text"}]}},{"value":{"messages":[{"from":"1","id":"wamid.T70-y","type":"text"}]}}]}]}'::jsonb) as r5 \gset
reset role;
select pg_temp.check((:'r4'::jsonb->>'ignorado')::boolean, 'objeto diferente de whatsapp_business_account ignorado');
select pg_temp.check(not exists (select 1 from public.connect_wa_messages where wamid in ('wamid.T70-x','wamid.T70-y')), 'outros campos (ou sem campo) não gravam mensagens');
select pg_temp.check((select count(*) from public.connect_wa_webhook_log) = :log0 + 5, 'cada entrega registrada no log técnico');
select pg_temp.expect_fail($$select public.connect_wa_ingest('[]'::jsonb)$$, 'payload que não é objeto');

-- 5) Usuários do site NÃO leem, NÃO gravam e NÃO executam as funções
set role authenticated;
select pg_temp.expect_none('select count(*) from public.connect_wa_messages', 'authenticated sem permissão lê mensagens');
select pg_temp.expect_none('select count(*) from public.connect_wa_statuses', 'authenticated sem permissão lê status');
select pg_temp.expect_fail('select count(*) from public.connect_wa_webhook_log', 'authenticated lê log');
select pg_temp.expect_fail($$insert into public.connect_wa_messages (wamid, from_wa_id, msg_type) values ('wamid.T70-z','1','text')$$, 'authenticated grava mensagem');
select pg_temp.expect_fail($$select public.connect_wa_ingest('{"object":"whatsapp_business_account"}'::jsonb)$$, 'authenticated executa ingest');
select pg_temp.expect_fail('select * from public.connect_wa_status_check()', 'authenticated executa conferência');
reset role;
set role anon;
select pg_temp.expect_none('select count(*) from public.connect_wa_messages', 'anon lê mensagens');
select pg_temp.expect_fail($$select public.connect_wa_ingest('{"object":"whatsapp_business_account"}'::jsonb)$$, 'anon executa ingest');
select pg_temp.expect_fail('select * from public.connect_wa_status_check()', 'anon executa conferência');
reset role;

-- 6) RLS ligada e conferência (somente contagens) para o SQL Editor
select pg_temp.check((select bool_and(relrowsecurity) from pg_class where oid in
  ('public.connect_wa_messages'::regclass, 'public.connect_wa_statuses'::regclass, 'public.connect_wa_webhook_log'::regclass)), 'RLS ligada nas 3 tabelas');
select pg_temp.check(not exists (select 1 from pg_policies where tablename like 'connect_wa_%'
  and (cmd <> 'SELECT' or coalesce(qual, '') not like '%has_cap%')), 'nenhuma política aberta (só leitura com permissão do CIA CONNECT)');
select pg_temp.check((select valor::int from public.connect_wa_status_check() where item = 'mensagens registradas') >= 2, 'conferência por contagens');

-- limpeza dos dados fictícios
delete from public.connect_wa_statuses where wamid like 'wamid.T70%';
delete from public.connect_wa_messages where wamid like 'wamid.T70%';
