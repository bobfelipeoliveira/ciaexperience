-- =====================================================================
-- 010 — CIA CONNECT · ETAPA 1: webhook do WhatsApp Business Cloud API (somente RECEBER)
--
-- • Registra mensagens recebidas e atualizações de status enviadas pela Meta.
-- • NÃO envia mensagens e NÃO responde automaticamente (nenhuma chamada à API da Meta).
-- • Autocontida: não depende das migrações 001–009, para rodar primeiro no projeto de TESTES.
-- • Proteção:
--     - RLS ligada e nenhuma política: usuários do site (anon/authenticated) não leem nem gravam;
--     - somente a Edge Function "whatsapp-webhook" grava, com a chave service_role, que existe
--       apenas dentro do Supabase, depois de validar a assinatura X-Hub-Signature-256;
--     - duplicidade impedida por chaves únicas (id da mensagem "wamid"; par wamid + status).
-- • Remetente: telefone ("from") OU BSUID ("from_user_id") — a Meta pode omitir o telefone de quem
--   adotou nome de usuário. Status de grupo: um registro por participante.
-- • Dados pessoais (LGPD): telefone, nome de perfil e texto da mensagem. Sem acesso pela tela
--   nesta etapa. Tela, vínculo com pacientes e prazo de retenção ficam para as próximas etapas.
-- Idempotente: pode ser executada mais de uma vez.
-- =====================================================================

-- 1. Mensagens recebidas -----------------------------------------------
create table if not exists public.connect_wa_messages (
  id                   uuid primary key default gen_random_uuid(),
  wamid                text not null unique check (char_length(wamid) between 1 and 200),   -- id da mensagem na Meta
  waba_id              text check (char_length(waba_id) <= 64),                  -- conta WhatsApp Business (entry.id)
  phone_number_id      text check (char_length(phone_number_id) <= 64),          -- número da empresa que recebeu
  display_phone_number text check (char_length(display_phone_number) <= 32),
  from_wa_id           text check (char_length(from_wa_id) <= 32),               -- telefone de quem enviou (a Meta pode omitir)
  from_user_id         text check (char_length(from_user_id) <= 128),            -- BSUID: id do usuário na conta da empresa
  username             text check (char_length(username) <= 100),                -- nome de usuário do WhatsApp (quando houver)
  contact_name         text check (char_length(contact_name) <= 200),            -- nome do perfil no WhatsApp
  msg_type             text not null check (char_length(msg_type) <= 40),
  body                 text check (char_length(body) <= 4096),                    -- texto (quando houver)
  media_id             text check (char_length(media_id) <= 200),                -- mídia: só o id (não é baixada)
  media_mime           text check (char_length(media_mime) <= 120),
  context_wamid        text check (char_length(context_wamid) <= 200),           -- resposta a qual mensagem
  sent_at              timestamptz,                                              -- horário informado pela Meta
  received_at          timestamptz not null default now(),
  constraint cwm_sender_chk check (from_wa_id is not null or from_user_id is not null)
);
create index if not exists cwm_from_idx on public.connect_wa_messages (from_wa_id, sent_at desc);
create index if not exists cwm_user_idx on public.connect_wa_messages (from_user_id, sent_at desc);

-- 2. Atualizações de status (enviada, entregue, lida, falhou) ----------
create table if not exists public.connect_wa_statuses (
  id               uuid primary key default gen_random_uuid(),
  wamid            text not null check (char_length(wamid) between 1 and 200),
  status           text not null check (char_length(status) between 1 and 30),
  status_at        timestamptz,
  recipient_wa_id  text check (char_length(recipient_wa_id) <= 32),
  recipient_user_id text check (char_length(recipient_user_id) <= 128),        -- BSUID do destinatário
  recipient_key    text not null default '' check (char_length(recipient_key) <= 128), -- destinatário (grupos têm 1 status por participante)
  error_code       int,
  error_title      text check (char_length(error_title) <= 300),
  pricing_category text check (char_length(pricing_category) <= 60),
  received_at      timestamptz not null default now(),
  unique (wamid, status, recipient_key)
);

-- 3. Registro técnico de cada entrega válida (sem conteúdo de mensagens) ----
create table if not exists public.connect_wa_webhook_log (
  id                bigint generated always as identity primary key,
  received_at       timestamptz not null default now(),
  object            text check (char_length(object) <= 80),
  fields            text[] not null default '{}',
  messages          int not null default 0,
  statuses          int not null default 0,
  inserted_messages int not null default 0,
  inserted_statuses int not null default 0,
  duplicates        int not null default 0,
  invalid           int not null default 0,                     -- itens sem id/remetente (descartados)
  outcome           text not null check (outcome in ('OK','IGNORADO')),
  detail            text check (char_length(detail) <= 300)
);

-- 4. Proteção: RLS ligada, sem políticas para usuários do site --------
alter table public.connect_wa_messages    enable row level security;
alter table public.connect_wa_statuses    enable row level security;
alter table public.connect_wa_webhook_log enable row level security;
revoke all on public.connect_wa_messages, public.connect_wa_statuses, public.connect_wa_webhook_log from public, anon, authenticated;
grant select, insert on public.connect_wa_messages, public.connect_wa_statuses, public.connect_wa_webhook_log to service_role;

-- 5. Gravação do que a Meta enviou (chamada só pela Edge Function) ----
create or replace function public.connect_wa_ingest(p_payload jsonb)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare
  e jsonb; c jsonb; v jsonb; m jsonb; s jsonb; v_name text; v_user text; v_type text; v_media jsonb; n int;
  c_inv int := 0; c_msg int := 0; c_st int := 0; c_ins_m int := 0; c_ins_s int := 0; c_dup int := 0; v_fields text[] := '{}';
begin
  if jsonb_typeof(p_payload) <> 'object' then raise exception 'Payload inválido.'; end if;
  if coalesce(p_payload->>'object', '') <> 'whatsapp_business_account' then
    insert into public.connect_wa_webhook_log (object, outcome, detail)
    values (left(p_payload->>'object', 80), 'IGNORADO', 'Objeto diferente de whatsapp_business_account.');
    return jsonb_build_object('ignorado', true);
  end if;

  for e in select * from jsonb_array_elements(coalesce(p_payload->'entry', '[]'::jsonb)) loop
    for c in select * from jsonb_array_elements(coalesce(e->'changes', '[]'::jsonb)) loop
      v_fields := v_fields || left(coalesce(c->>'field', '?'), 60);
      if coalesce(c->>'field', '') <> 'messages' then continue; end if;   -- outros campos: só registrados no log
      v := coalesce(c->'value', '{}'::jsonb);

      for m in select * from jsonb_array_elements(coalesce(v->'messages', '[]'::jsonb)) loop
        c_msg := c_msg + 1;
        -- a Meta pode omitir "from" (telefone) quando o usuário adota nome de usuário; aí vale o BSUID
        if coalesce(m->>'id', '') = '' or (coalesce(m->>'from', '') = '' and coalesce(m->>'from_user_id', '') = '') then
          c_inv := c_inv + 1; continue;
        end if;
        v_type := left(coalesce(m->>'type', 'unknown'), 40);
        v_name := null; v_user := null;
        select left(x->'profile'->>'name', 200), left(x->'profile'->>'username', 100) into v_name, v_user
          from jsonb_array_elements(coalesce(v->'contacts', '[]'::jsonb)) x
         where (x->>'wa_id' is not null and x->>'wa_id' = m->>'from')
            or (x->>'user_id' is not null and x->>'user_id' = m->>'from_user_id')
         limit 1;
        v_media := case when v_type in ('image','audio','video','document','sticker') then m->v_type end;
        insert into public.connect_wa_messages (wamid, waba_id, phone_number_id, display_phone_number, from_wa_id, from_user_id,
                                                username, contact_name, msg_type, body, media_id, media_mime, context_wamid, sent_at)
        values (left(m->>'id', 200), left(e->>'id', 64), left(v->'metadata'->>'phone_number_id', 64),
                left(v->'metadata'->>'display_phone_number', 32), left(nullif(m->>'from', ''), 32),
                left(nullif(m->>'from_user_id', ''), 128), v_user, v_name, v_type,
                left(coalesce(m->'text'->>'body', m->'button'->>'text', m->'interactive'->'button_reply'->>'title',
                              m->'interactive'->'list_reply'->>'title', m->'reaction'->>'emoji', v_media->>'caption'), 4096),
                left(v_media->>'id', 200), left(v_media->>'mime_type', 120), left(m->'context'->>'id', 200),
                case when m->>'timestamp' ~ '^\d{1,12}$' then to_timestamp((m->>'timestamp')::bigint) end)
        on conflict (wamid) do nothing;
        get diagnostics n = row_count;
        c_ins_m := c_ins_m + n; c_dup := c_dup + (1 - n);
      end loop;

      for s in select * from jsonb_array_elements(coalesce(v->'statuses', '[]'::jsonb)) loop
        c_st := c_st + 1;
        if coalesce(s->>'id', '') = '' or coalesce(s->>'status', '') = '' then c_inv := c_inv + 1; continue; end if;
        insert into public.connect_wa_statuses (wamid, status, status_at, recipient_wa_id, recipient_user_id, recipient_key,
                                                error_code, error_title, pricing_category)
        values (left(s->>'id', 200), left(lower(s->>'status'), 30),
                case when s->>'timestamp' ~ '^\d{1,12}$' then to_timestamp((s->>'timestamp')::bigint) end,
                left(nullif(s->>'recipient_id', ''), 32), left(nullif(s->>'recipient_user_id', ''), 128),
                left(coalesce(nullif(s->>'recipient_participant_id', ''), nullif(s->>'recipient_user_id', ''),
                              nullif(s->>'recipient_id', ''), ''), 128),
                case when s->'errors'->0->>'code' ~ '^\d{1,9}$' then (s->'errors'->0->>'code')::int end,
                left(s->'errors'->0->>'title', 300), left(s->'pricing'->>'category', 60))
        on conflict (wamid, status, recipient_key) do nothing;
        get diagnostics n = row_count;
        c_ins_s := c_ins_s + n; c_dup := c_dup + (1 - n);
      end loop;
    end loop;
  end loop;

  insert into public.connect_wa_webhook_log (object, fields, messages, statuses, inserted_messages, inserted_statuses, duplicates, invalid, outcome)
  values ('whatsapp_business_account', v_fields[1:50], c_msg, c_st, c_ins_m, c_ins_s, c_dup, c_inv, 'OK');
  return jsonb_build_object('mensagens', c_msg, 'status', c_st, 'novas_mensagens', c_ins_m, 'novos_status', c_ins_s,
                            'duplicados', c_dup, 'invalidos', c_inv);
end $$;

revoke execute on function public.connect_wa_ingest(jsonb) from public, anon, authenticated;
grant execute on function public.connect_wa_ingest(jsonb) to service_role;

-- 6. Conferência para o SQL Editor (somente contagens, sem conteúdo) ----
create or replace function public.connect_wa_status_check()
returns table (item text, valor text) language sql stable security definer
set search_path = ''
as $$
  select 'entregas válidas recebidas', count(*)::text from public.connect_wa_webhook_log
  union all select 'última entrega', coalesce(max(received_at)::text, 'nenhuma') from public.connect_wa_webhook_log
  union all select 'mensagens registradas', count(*)::text from public.connect_wa_messages
  union all select 'status registrados', count(*)::text from public.connect_wa_statuses
  union all select 'duplicados descartados', coalesce(sum(duplicates), 0)::text from public.connect_wa_webhook_log
  union all select 'itens inválidos descartados', coalesce(sum(invalid), 0)::text from public.connect_wa_webhook_log
  union all select 'entregas ignoradas (outro objeto)', count(*) filter (where outcome = 'IGNORADO')::text from public.connect_wa_webhook_log
$$;
revoke execute on function public.connect_wa_status_check() from public, anon, authenticated;
