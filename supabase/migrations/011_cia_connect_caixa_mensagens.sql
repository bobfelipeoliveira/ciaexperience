-- =====================================================================
-- 011 — CIA CONNECT · ETAPA 2: caixa de mensagens + resposta MANUAL
--
-- Execute DEPOIS de 001…010. Idempotente. Não altera nem apaga dados existentes.
--
-- • Ativa o módulo CIA CONNECT (communication) com perfis PRÓPRIOS:
--     coord_atendimento  vê conversas, responde e consulta a auditoria
--     atendente          vê conversas e responde
--     leitor             somente leitura
--   Ninguém recebe acesso automaticamente (nem o administrador técnico): a coordenação
--   concede o perfil na tela Usuários.
-- • Resposta somente MANUAL, escrita por uma pessoa, e só dentro da janela de 24 horas aberta
--   pela última mensagem do contato (mensagem de atendimento, sem modelos pagos).
--   Sem respostas automáticas. Limite mensal configurável para não sair da faixa gratuita.
-- • O envio é feito pela Edge Function "whatsapp-send":
--     1) connect_prepare_send (com o login do usuário: confere permissão, janela e limites);
--     2) chamada à API da Meta com o token guardado nos Secrets;
--     3) connect_finish_send (somente service_role) grava o resultado.
-- • Auditoria registra QUEM enviou e QUANDO, sem copiar o texto da mensagem.
-- =====================================================================

-- 1. Módulo e perfis --------------------------------------------------
update public.modules set active = true where key = 'communication' and not active;

insert into public.module_roles (module_key, role, label, description, sort_order) values
  ('communication', 'coord_atendimento', 'Coordenação do atendimento', 'Vê as conversas, responde e consulta a auditoria.', 10),
  ('communication', 'atendente',         'Atendente',                  'Vê as conversas e responde manualmente.',            20),
  ('communication', 'leitor',            'Leitura',                    'Somente leitura das conversas.',                       30)
on conflict do nothing;

insert into public.role_capabilities (module_key, role, capability)
select 'communication', r, c from (values
  ('coord_atendimento', array['connect.view','connect.send','connect.audit']),
  ('atendente',         array['connect.view','connect.send']),
  ('leitor',            array['connect.view'])
) as v(r, caps), unnest(caps) as c
on conflict do nothing;

insert into public.system_settings (key, value, description) values
  ('connect.monthly_send_limit', '900'::jsonb,
   'CIA CONNECT: máximo de respostas por mês (a Meta oferece 1.000 mensagens de atendimento grátis por número/mês).')
on conflict (key) do nothing;

-- 2. Identificador do contato (telefone; se a Meta omitir, o BSUID) ----
alter table public.connect_wa_messages
  add column if not exists contact_key text generated always as (coalesce(from_wa_id, from_user_id)) stored;
create index if not exists cwm_contact_idx on public.connect_wa_messages (contact_key, received_at desc);

-- 3. Respostas enviadas ------------------------------------------------
create table if not exists public.connect_wa_outbound (
  id              uuid primary key default gen_random_uuid(),
  client_ref      uuid not null unique,                 -- evita envio duplicado por clique repetido
  contact_key     text not null check (char_length(contact_key) <= 128),
  to_wa_id        text check (char_length(to_wa_id) <= 32),
  to_user_id      text check (char_length(to_user_id) <= 128),
  phone_number_id text not null check (char_length(phone_number_id) <= 64),
  body            text not null check (char_length(body) between 1 and 4096),
  status          text not null default 'PENDENTE' check (status in ('PENDENTE','ACEITA','FALHOU')),
  wamid           text unique check (char_length(wamid) <= 200),
  error_code      int,
  error_detail    text check (char_length(error_detail) <= 300),
  sent_by         uuid references auth.users(id) on delete set null,
  created_at      timestamptz not null default now(),
  finished_at     timestamptz,
  constraint cwo_to_chk check (to_wa_id is not null or to_user_id is not null)
);
create index if not exists cwo_contact_idx on public.connect_wa_outbound (contact_key, created_at desc);
create index if not exists cwo_user_time_idx on public.connect_wa_outbound (sent_by, created_at desc);

-- 4. Marcação de leitura por usuário ----------------------------------
create table if not exists public.connect_wa_reads (
  user_id     uuid not null references auth.users(id) on delete cascade,
  contact_key text not null check (char_length(contact_key) <= 128),
  read_at     timestamptz not null default now(),
  primary key (user_id, contact_key)
);

-- 5. Permissões e RLS ---------------------------------------------------
alter table public.connect_wa_outbound enable row level security;
alter table public.connect_wa_reads    enable row level security;
revoke all on public.connect_wa_outbound, public.connect_wa_reads from public, anon, authenticated;
grant select, insert, update on public.connect_wa_outbound, public.connect_wa_reads to service_role;

-- Leitura direta pelo site: somente com connect.view (as telas usam as funções abaixo).
grant select on public.connect_wa_messages, public.connect_wa_statuses, public.connect_wa_outbound to authenticated;
drop policy if exists cwm_select on public.connect_wa_messages;
create policy cwm_select on public.connect_wa_messages for select to authenticated
  using (public.has_cap('communication', 'connect.view'));
drop policy if exists cws_select on public.connect_wa_statuses;
create policy cws_select on public.connect_wa_statuses for select to authenticated
  using (public.has_cap('communication', 'connect.view'));
drop policy if exists cwo_select on public.connect_wa_outbound;
create policy cwo_select on public.connect_wa_outbound for select to authenticated
  using (public.has_cap('communication', 'connect.view'));
-- connect_wa_webhook_log e connect_wa_reads: sem acesso direto pelo site.

-- 6. Status consolidado de uma resposta (não regride: lida > entregue > enviada) ----
create or replace function public.connect_out_status(p_wamid text, p_local text)
returns text language sql stable security definer
set search_path = ''
as $$
  select case
    when p_local = 'FALHOU' then 'FALHOU'
    when exists (select 1 from public.connect_wa_statuses s where s.wamid = p_wamid and s.status = 'failed') then 'FALHOU'
    when exists (select 1 from public.connect_wa_statuses s where s.wamid = p_wamid and s.status in ('read','played')) then 'LIDA'
    when exists (select 1 from public.connect_wa_statuses s where s.wamid = p_wamid and s.status = 'delivered') then 'ENTREGUE'
    when exists (select 1 from public.connect_wa_statuses s where s.wamid = p_wamid and s.status = 'sent') then 'ENVIADA'
    when p_local = 'ACEITA' then 'ACEITA'
    else 'PENDENTE' end
$$;
revoke execute on function public.connect_out_status(text, text) from public, anon, authenticated;

-- 7. Caixa de entrada (lista de conversas) -----------------------------
create or replace function public.connect_inbox()
returns table (contact_key text, contact_name text, wa_id text, user_id text, username text,
               last_at timestamptz, last_preview text, last_direction text, unread int,
               last_inbound_at timestamptz, window_open boolean)
language plpgsql stable security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not public.has_cap('communication', 'connect.view') then
    raise exception 'Sem permissão para ver as conversas do CIA CONNECT.' using errcode = '42501';
  end if;
  return query
  with ins as (
    select m.contact_key k, coalesce(m.sent_at, m.received_at) at, m.body, m.msg_type, m.contact_name, m.from_wa_id, m.from_user_id, m.username
      from public.connect_wa_messages m where m.contact_key is not null
  ), outs as (
    select o.contact_key k, o.created_at at, o.body from public.connect_wa_outbound o
  ), lastin as (
    select distinct on (k) k, at, contact_name, from_wa_id, from_user_id, username from ins
     order by k, at desc
  ), named as (
    select distinct on (k) k, contact_name from ins where contact_name is not null order by k, at desc
  ), allmsg as (
    select k, at, coalesce(body, '[' || msg_type || ']') txt, 'IN' dir from ins
    union all select k, at, body, 'OUT' from outs
  ), lastmsg as (
    select distinct on (k) k, at, txt, dir from allmsg order by k, at desc
  )
  select li.k, nm.contact_name, li.from_wa_id, li.from_user_id, li.username,
         lm.at, left(lm.txt, 120), lm.dir,
         (select count(*)::int from ins i where i.k = li.k
            and i.at > coalesce((select r.read_at from public.connect_wa_reads r
                                  where r.user_id = auth.uid() and r.contact_key = li.k), '-infinity'::timestamptz)),
         li.at, li.at > now() - interval '24 hours'
    from lastin li
    join lastmsg lm on lm.k = li.k
    left join named nm on nm.k = li.k
   order by lm.at desc
   limit 500;
end $$;

-- 8. Conversa (mensagens recebidas + respostas) -------------------------
create or replace function public.connect_thread(p_contact_key text, p_limit int default 300)
returns table (direction text, id text, at timestamptz, body text, msg_type text, media_mime text,
               status text, error_detail text, sent_by_name text)
language plpgsql stable security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not public.has_cap('communication', 'connect.view') then
    raise exception 'Sem permissão para ver as conversas do CIA CONNECT.' using errcode = '42501';
  end if;
  return query
  select * from (
    select 'IN'::text, m.wamid, coalesce(m.sent_at, m.received_at), m.body, m.msg_type, m.media_mime,
           null::text, null::text, null::text
      from public.connect_wa_messages m where m.contact_key = p_contact_key
    union all
    select 'OUT', o.id::text, o.created_at, o.body, 'text', null,
           public.connect_out_status(o.wamid, o.status),
           case when o.status = 'FALHOU' then o.error_detail
                else (select left(s.error_title, 300) from public.connect_wa_statuses s
                       where s.wamid = o.wamid and s.status = 'failed' limit 1) end,
           (select p.full_name from public.profiles p where p.id = o.sent_by)
      from public.connect_wa_outbound o where o.contact_key = p_contact_key
  ) t(direction, id, at, body, msg_type, media_mime, status, error_detail, sent_by_name)
  order by t.at desc
  limit least(greatest(coalesce(p_limit, 300), 1), 1000);
end $$;

-- 9. Marcar conversa como lida (por usuário) ----------------------------
create or replace function public.connect_mark_read(p_contact_key text)
returns void language plpgsql security definer
set search_path = ''
as $$
begin
  if not public.has_cap('communication', 'connect.view') then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  insert into public.connect_wa_reads (user_id, contact_key, read_at)
  values (auth.uid(), left(p_contact_key, 128), now())
  on conflict (user_id, contact_key) do update set read_at = excluded.read_at;
end $$;

-- 10. Preparar resposta (chamada pela Edge Function COM o login do usuário) ----
create or replace function public.connect_prepare_send(p_contact_key text, p_body text, p_client_ref uuid)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare
  v_body text := btrim(coalesce(p_body, ''));
  v_last record; v_out public.connect_wa_outbound; v_limit int; v_month int;
begin
  if not public.has_cap('communication', 'connect.send') then
    raise exception 'Sem permissão para responder pelo CIA CONNECT.' using errcode = '42501';
  end if;
  if p_client_ref is null then raise exception 'Identificador do envio ausente.'; end if;

  -- clique repetido: devolve o envio já registrado (não envia de novo)
  select * into v_out from public.connect_wa_outbound where client_ref = p_client_ref;
  if found then
    if v_out.sent_by is distinct from auth.uid() then raise exception 'Identificador do envio inválido.'; end if;
    return jsonb_build_object('id', v_out.id, 'existing', true, 'status', v_out.status);
  end if;

  if char_length(v_body) < 1 then raise exception 'Escreva a mensagem antes de enviar.'; end if;
  if char_length(v_body) > 4096 then raise exception 'Mensagem longa demais (máximo de 4.096 caracteres).'; end if;

  select m.from_wa_id, m.from_user_id, m.phone_number_id, coalesce(m.sent_at, m.received_at) at
    into v_last
    from public.connect_wa_messages m
   where m.contact_key = p_contact_key and m.phone_number_id is not null
   order by coalesce(m.sent_at, m.received_at) desc limit 1;
  if not found then raise exception 'Conversa não encontrada.'; end if;
  -- janela de atendimento de 24 h (margem de 5 minutos); fora dela só modelos pagos, que não estão ativados
  if v_last.at <= now() - interval '23 hours 55 minutes' then
    raise exception 'A janela de 24 horas desta conversa está fechada. Só é possível responder depois que o contato enviar uma nova mensagem.';
  end if;

  if (select count(*) from public.connect_wa_outbound
       where sent_by = auth.uid() and created_at > now() - interval '1 minute') >= 20 then
    raise exception 'Muitas mensagens em pouco tempo. Aguarde um minuto.';
  end if;
  v_limit := coalesce((select (value #>> '{}')::int from public.system_settings where key = 'connect.monthly_send_limit'), 900);
  select count(*) into v_month from public.connect_wa_outbound
   where status <> 'FALHOU' and created_at >= date_trunc('month', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo';
  if v_month >= v_limit then
    raise exception 'Limite mensal de respostas atingido (%). Fale com a coordenação.', v_limit;
  end if;

  insert into public.connect_wa_outbound (client_ref, contact_key, to_wa_id, to_user_id, phone_number_id, body, sent_by)
  values (p_client_ref, p_contact_key, v_last.from_wa_id, case when v_last.from_wa_id is null then v_last.from_user_id end,
          v_last.phone_number_id, v_body, auth.uid())
  returning * into v_out;

  insert into public.audit_logs (user_id, action, table_name, record_id, module_key, new_data)
  values (auth.uid(), 'CONNECT_RESPOSTA', 'connect_wa_outbound', v_out.id::text, 'communication',
          jsonb_build_object('caracteres', char_length(v_body)));   -- sem o texto e sem o telefone

  return jsonb_build_object('id', v_out.id, 'existing', false, 'status', v_out.status,
                            'phone_number_id', v_out.phone_number_id, 'to_wa_id', v_out.to_wa_id,
                            'to_user_id', v_out.to_user_id, 'body', v_out.body);
end $$;

-- 11. Resultado do envio (somente a Edge Function, com a chave de servidor) ----
create or replace function public.connect_finish_send(p_id uuid, p_wamid text, p_error_code int, p_error_detail text)
returns void language plpgsql security definer
set search_path = ''
as $$
begin
  update public.connect_wa_outbound
     set status = case when coalesce(p_wamid, '') <> '' then 'ACEITA' else 'FALHOU' end,
         wamid = nullif(left(p_wamid, 200), ''),
         error_code = p_error_code,
         error_detail = left(p_error_detail, 300),
         finished_at = now()
   where id = p_id and status = 'PENDENTE';
end $$;

-- 12. Auditoria de respostas (quem/quando, sem conteúdo) -----------------
create or replace function public.connect_audit(p_days int default 30)
returns table (at timestamptz, user_name text, status text, contact_end text)
language plpgsql stable security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not public.has_cap('communication', 'connect.audit') then
    raise exception 'Sem permissão para consultar a auditoria do CIA CONNECT.' using errcode = '42501';
  end if;
  return query
  select o.created_at, p.full_name, public.connect_out_status(o.wamid, o.status), '…' || right(o.contact_key, 4)
    from public.connect_wa_outbound o left join public.profiles p on p.id = o.sent_by
   where o.created_at > now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 365))
   order by o.created_at desc limit 1000;
end $$;

-- 13. Quem executa o quê ------------------------------------------------
revoke execute on function public.connect_inbox(), public.connect_thread(text, int), public.connect_mark_read(text),
  public.connect_prepare_send(text, text, uuid), public.connect_finish_send(uuid, text, int, text),
  public.connect_audit(int) from public, anon;
grant execute on function public.connect_inbox(), public.connect_thread(text, int), public.connect_mark_read(text),
  public.connect_prepare_send(text, text, uuid), public.connect_audit(int) to authenticated;
revoke execute on function public.connect_finish_send(uuid, text, int, text) from authenticated;
grant execute on function public.connect_finish_send(uuid, text, int, text) to service_role;
