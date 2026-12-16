-- =====================================================================
-- 012 — CIA CONNECT · TABULAÇÃO DE ATENDIMENTOS E TICKETS (sem IA)
--
-- Execute DEPOIS de 001…011. Idempotente. NÃO altera nem apaga dados existentes
-- e NÃO mexe no recebimento/envio do WhatsApp (webhook e whatsapp-send continuam iguais).
--
-- • Classificações configuráveis pela tela (sem programar):
--     CATEGORIA → MOTIVO → (SUBCATEGORIA) → DETALHAMENTO, + DESFECHOS e MOTIVOS DE ENCERRAMENTO SEM TICKET.
--   Setor, prioridade, SLA, campos obrigatórios/condicionais e modelo de texto por classificação.
--   Classificações usadas nunca são apagadas: só desativadas. Os tickets guardam o NOME da
--   classificação no momento do registro (o histórico não muda se o nome mudar depois).
-- • Atendimentos (conversas): um atendimento aberto por contato. Abre sozinho quando chega
--   mensagem nova depois do último encerramento. Encerrar ≠ resolver as demandas.
-- • Tickets: vários por atendimento, registráveis durante a conversa (urgência) ou no encerramento.
--   Status da demanda separado do registro no Órbita (protocolo informado por pessoa).
-- • Pendências, alertas (sem resposta, SLA, retornos vencidos, escalonamento) e relatórios.
-- • Respostas rápidas (scripts) e frases a evitar: regras simples, sem inteligência artificial.
-- • Nenhuma decisão clínica automática: tudo é selecionado por uma pessoa.
-- =====================================================================

-- 1. Permissões novas do CIA CONNECT -------------------------------------
insert into public.role_capabilities (module_key, role, capability)
select 'communication', r, c from (values
  ('coord_atendimento', array['connect.tabulate','connect.reports','connect.manage']),
  ('atendente',         array['connect.tabulate'])
) as v(r, caps), unnest(caps) as c
on conflict do nothing;
--   connect.tabulate  registrar/editar tickets e encerrar atendimentos
--   connect.reports   indicadores e relatórios (inclui produtividade individual)
--   connect.manage    classificações, scripts, exclusão de qualquer ticket e alertas de supervisão

-- 2. Configurações (ajustáveis; valores marcados [VALIDAR] dependem da coordenação) --------
insert into public.system_settings (key, value, description) values
  ('cx.recurrence_days', '7'::jsonb, 'Reincidência: outro contato do mesmo telefone/paciente dentro deste número de dias.'),
  ('cx.tabulation_start', to_jsonb(now()),
   'CIA CONNECT: mensagens recebidas a partir deste momento entram nos atendimentos tabulados (as anteriores ficam só no histórico).'),
  ('cx.age_groups', '{"pediatria_ate": 17, "idosos_a_partir": 60}'::jsonb,
   'Faixas etárias (definidas pela coordenação): PEDIATRIA 0 a 17 anos; ADULTOS 18 a 59; IDOSOS 60 ou mais.'),
  ('cx.shifts', '{"diurno_inicio": 8, "noturno_inicio": 20}'::jsonb,
   'Turnos (definidos pela coordenação): DIURNO das 08h às 20h; NOTURNO das 20h às 08h (horário de Brasília).'),
  ('cx.alerts', '{"sem_resposta_min": 10, "escalar_min": 30, "repetir_som_seg": 30, "sla_resposta_min": 30}'::jsonb,
   'Alertas (definidos pela coordenação): alerta após 10 min sem resposta, supervisão após 30 min, som a cada 30 s; SLA de resposta 30 min.')
on conflict (key) do nothing;
-- Valores definidos pela coordenação (atualiza também quem já tinha rodado a versão anterior desta migração)
update public.system_settings set value = '{"diurno_inicio": 8, "noturno_inicio": 20}'::jsonb,
       description = 'Turnos (definidos pela coordenação): DIURNO das 08h às 20h; NOTURNO das 20h às 08h (horário de Brasília).'
 where key = 'cx.shifts' and value = '{"diurno_inicio": 7, "noturno_inicio": 19}'::jsonb;
update public.system_settings set value = '{"sem_resposta_min": 10, "escalar_min": 30, "repetir_som_seg": 30, "sla_resposta_min": 30}'::jsonb,
       description = 'Alertas (definidos pela coordenação): alerta após 10 min sem resposta, supervisão após 30 min, som a cada 30 s; SLA de resposta 30 min.'
 where key = 'cx.alerts' and value = '{"sem_resposta_min": 5, "escalar_min": 15, "repetir_som_seg": 30}'::jsonb;

create or replace function public.cx_setting(p_key text)
returns jsonb language sql stable security definer
set search_path = ''
as $$ select value from public.system_settings where key = p_key $$;
revoke execute on function public.cx_setting(text) from public, anon;
grant execute on function public.cx_setting(text) to authenticated;

create or replace function public.cx_shift_of(p_at timestamptz)
returns text language sql stable security definer
set search_path = ''
as $$
  with h as (select extract(hour from (p_at at time zone 'America/Sao_Paulo'))::int hr,
                    coalesce((public.cx_setting('cx.shifts')->>'diurno_inicio')::int, 8) d,
                    coalesce((public.cx_setting('cx.shifts')->>'noturno_inicio')::int, 20) n)
  select case when p_at is null then null when hr >= d and hr < n then 'DIURNO' else 'NOTURNO' end from h
$$;

create or replace function public.cx_age_group(p_birth date, p_ref timestamptz default now())
returns text language sql stable security definer
set search_path = ''
as $$
  with a as (select extract(year from age((p_ref at time zone 'America/Sao_Paulo')::date, p_birth))::int anos)
  select case when p_birth is null then 'NAO_INFORMADO'
              when anos <= coalesce((public.cx_setting('cx.age_groups')->>'pediatria_ate')::int, 17) then 'PEDIATRIA'
              when anos >= coalesce((public.cx_setting('cx.age_groups')->>'idosos_a_partir')::int, 60) then 'IDOSOS'
              else 'ADULTOS' end from a
$$;

-- 3. Classificações (árvore configurável) -------------------------------
create table if not exists public.cx_classifications (
  id               uuid primary key default gen_random_uuid(),
  parent_id        uuid references public.cx_classifications(id) on delete restrict,
  kind             text not null check (kind in ('CATEGORIA','MOTIVO','SUBCATEGORIA','DETALHAMENTO','DESFECHO','SEM_TICKET')),
  code             text not null check (code ~ '^[A-Z0-9_]{2,60}$'),
  label            text not null check (char_length(btrim(label)) between 2 and 120),
  description      text check (char_length(description) <= 500),
  sort_order       int not null default 100,
  active           boolean not null default true,
  sector_id        uuid references public.sectors(id) on delete set null,
  priority         text check (priority in ('BAIXA','MEDIA','ALTA','URGENTE')),
  sla_minutes      int check (sla_minutes between 1 and 43200),
  required_fields  text[] not null default '{}',
  extra_fields     text[] not null default '{}',
  template         text check (char_length(template) <= 2000),
  linked_module    text check (linked_module in ('palliative_care','urine_collection','hospital_removals','materials','equipment')),
  is_clinical      boolean not null default false,
  needs_validation boolean not null default false,     -- "a validar pela coordenação"
  legacy_ref       text check (char_length(legacy_ref) <= 120),   -- origem reaproveitada (ex.: care_events.INTERCORRENCIA)
  created_at       timestamptz not null default now(),
  created_by       uuid default auth.uid() references auth.users(id) on delete set null,
  updated_at       timestamptz not null default now(),
  updated_by       uuid references auth.users(id) on delete set null,
  constraint cxc_fields_ok check (
    required_fields <@ array['paciente','detalhamento','desfecho','observacao','item','quantidade','especialidade',
                             'setor_responsavel','retorno','tipo_ligacao','demanda_relacionada','referencia_externa']::text[]
    and extra_fields <@ array['item','quantidade','especialidade','setor_responsavel','retorno','tipo_ligacao',
                              'demanda_relacionada','referencia_externa']::text[])
);
create unique index if not exists cxc_code_uq
  on public.cx_classifications (coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), kind, code);
create index if not exists cxc_parent_idx on public.cx_classifications (parent_id, sort_order);

create or replace function public.cx_classifications_before_write()
returns trigger language plpgsql security definer
set search_path = ''
as $$
declare v_parent_kind text;
begin
  if new.parent_id is not null then
    select kind into v_parent_kind from public.cx_classifications where id = new.parent_id;
  end if;
  if (new.kind in ('CATEGORIA','SEM_TICKET') and new.parent_id is not null)
     or (new.kind = 'MOTIVO' and coalesce(v_parent_kind, '') <> 'CATEGORIA')
     or (new.kind = 'SUBCATEGORIA' and coalesce(v_parent_kind, '') <> 'MOTIVO')
     or (new.kind = 'DETALHAMENTO' and coalesce(v_parent_kind, '') not in ('CATEGORIA','MOTIVO','SUBCATEGORIA'))
     or (new.kind = 'DESFECHO' and new.parent_id is not null and v_parent_kind <> 'CATEGORIA') then
    raise exception 'Posição inválida na árvore de classificações (% abaixo de %).', new.kind, coalesce(v_parent_kind, 'raiz');
  end if;
  if tg_op = 'UPDATE' then
    if new.kind <> old.kind then raise exception 'O tipo de uma classificação não pode ser alterado.'; end if;
    new.updated_at := now(); new.updated_by := auth.uid();
  end if;
  return new;
end $$;
drop trigger if exists cxc_bw on public.cx_classifications;
create trigger cxc_bw before insert or update on public.cx_classifications
  for each row execute function public.cx_classifications_before_write();

-- 4. Respostas rápidas (scripts) e frases a evitar ----------------------
create table if not exists public.cx_quick_replies (
  id               uuid primary key default gen_random_uuid(),
  script_group     text not null check (script_group in ('ACOLHIMENTO','IDENTIFICACAO','CONFIRMACAO_SEGURANCA','DIRECIONAMENTO','OFERTA_PROTOCOLO','CONTINUIDADE','CATEGORIA')),
  category_id      uuid references public.cx_classifications(id) on delete set null,
  title            text not null check (char_length(btrim(title)) between 2 and 80),
  body             text not null check (char_length(btrim(body)) between 2 and 1500),
  sort_order       int not null default 100,
  active           boolean not null default true,
  needs_validation boolean not null default false,
  updated_at       timestamptz not null default now(),
  updated_by       uuid default auth.uid() references auth.users(id) on delete set null
);
create table if not exists public.cx_forbidden_phrases (
  id          uuid primary key default gen_random_uuid(),
  phrase      text not null check (char_length(btrim(phrase)) between 2 and 120),
  suggestion  text check (char_length(suggestion) <= 300),
  active      boolean not null default true,
  updated_at  timestamptz not null default now(),
  updated_by  uuid default auth.uid() references auth.users(id) on delete set null
);
create unique index if not exists cxfp_phrase_uq on public.cx_forbidden_phrases (lower(phrase));

-- 5. Atendimentos (conversas) -------------------------------------------
create sequence if not exists public.cx_conversation_seq;
create table if not exists public.cx_conversations (
  id                  uuid primary key default gen_random_uuid(),
  code                text not null unique default ('AT-' || lpad(nextval('public.cx_conversation_seq')::text, 6, '0')),
  channel             text not null default 'WHATSAPP' check (channel in ('WHATSAPP','TELEFONE','PRESENCIAL','OUTRO')),
  contact_key         text check (char_length(contact_key) <= 128),
  phone               text check (char_length(phone) <= 32),
  requester_name      text check (char_length(requester_name) <= 150),
  requester_relation  text check (char_length(requester_relation) <= 60),
  patient_id          uuid references public.patients(id) on delete set null,
  patient_name_free   text check (char_length(patient_name_free) <= 200),
  status              text not null default 'ABERTA' check (status in ('ABERTA','ENCERRADA')),
  opened_at           timestamptz not null default now(),
  closed_at           timestamptz,
  closed_by           uuid references auth.users(id) on delete set null,
  closed_by_name      text,
  no_ticket_reason_id uuid references public.cx_classifications(id) on delete set null,
  no_ticket_reason    text check (char_length(no_ticket_reason) <= 120),
  close_note          text check (char_length(close_note) <= 1000),
  is_demo             boolean not null default false,
  created_at          timestamptz not null default now(),
  created_by          uuid default auth.uid() references auth.users(id) on delete set null,
  constraint cxconv_closed_ok check ((status = 'ENCERRADA') = (closed_at is not null)),
  constraint cxconv_wa_key check (channel <> 'WHATSAPP' or contact_key is not null)
);
create unique index if not exists cxconv_one_open on public.cx_conversations (contact_key) where status = 'ABERTA' and contact_key is not null;
create index if not exists cxconv_contact_idx on public.cx_conversations (contact_key, opened_at desc);
create index if not exists cxconv_opened_idx on public.cx_conversations (opened_at);
-- Gestão do atendimento: fila (setor), profissional responsável e prioridade
alter table public.cx_conversations add column if not exists queue_sector_id uuid references public.sectors(id) on delete set null;
alter table public.cx_conversations add column if not exists assigned_to uuid references auth.users(id) on delete set null;
alter table public.cx_conversations add column if not exists assigned_name text;
alter table public.cx_conversations add column if not exists assigned_at timestamptz;
alter table public.cx_conversations add column if not exists priority text not null default 'MEDIA';
do $$ begin
  alter table public.cx_conversations add constraint cxconv_priority_ok check (priority in ('BAIXA','MEDIA','ALTA','URGENTE'));
exception when duplicate_object then null; end $$;
create index if not exists cxconv_assigned_idx on public.cx_conversations (assigned_to) where status = 'ABERTA';

-- 6. Tickets -------------------------------------------------------------
create sequence if not exists public.cx_ticket_seq;
create table if not exists public.cx_tickets (
  id                    uuid primary key default gen_random_uuid(),
  code                  text not null unique,
  client_ref            uuid unique,                 -- evita ticket duplicado por clique repetido
  conversation_id       uuid not null references public.cx_conversations(id) on delete restrict,
  channel               text not null,
  patient_id            uuid references public.patients(id) on delete set null,
  patient_name          text check (char_length(patient_name) <= 200),     -- nome no momento do registro
  patient_registered    boolean not null default false,                      -- false = paciente não localizado no cadastro
  age_group             text not null default 'NAO_INFORMADO',
  requester_name        text check (char_length(requester_name) <= 150),
  requester_relation    text check (char_length(requester_relation) <= 60),
  phone                 text check (char_length(phone) <= 32),
  category_id           uuid not null references public.cx_classifications(id),
  reason_id             uuid not null references public.cx_classifications(id),
  subcategory_id        uuid references public.cx_classifications(id),
  detail_id             uuid references public.cx_classifications(id),
  outcome_id            uuid references public.cx_classifications(id),
  category_label        text not null,
  reason_label          text not null,
  subcategory_label     text,
  detail_label          text,
  outcome_label         text,
  description           text check (char_length(description) <= 4000),
  observation           text check (char_length(observation) <= 2000),
  sector_id             uuid references public.sectors(id) on delete set null,
  sector_name           text,
  priority              text not null default 'MEDIA' check (priority in ('BAIXA','MEDIA','ALTA','URGENTE')),
  status                text not null default 'NOVO' check (status in ('NOVO','EM_ATENDIMENTO','AGUARDANDO_RETORNO','AGUARDANDO_PRESTADOR','EM_ACOMPANHAMENTO','RESOLVIDO','ENCERRADO')),
  sla_due_at            timestamptz,
  out_of_scope          boolean not null default false,       -- DEMANDA FORA DA RESPONSABILIDADE DA INTERCORRÊNCIA
  out_of_scope_sector_id uuid references public.sectors(id) on delete set null,
  out_of_scope_sector   text,
  item                  text check (char_length(item) <= 200),
  quantity              numeric(12,2) check (quantity is null or quantity > 0),
  specialty             text check (specialty in ('MEDICO','ENFERMEIRO','TECNICO_ENFERMAGEM','FISIOTERAPEUTA','PSICOLOGO','NUTRICIONISTA','ASSISTENTE_SOCIAL','FONOAUDIOLOGO','OUTRO')),
  call_kind             text check (call_kind in ('REALIZADA','PLANEJADA','TENTATIVA_SEM_SUCESSO')),
  followup_due_at       timestamptz,
  followup_assignee_id  uuid references public.profiles(id) on delete set null,
  followup_assignee     text,
  followup_done_at      timestamptz,
  related_ticket_id     uuid references public.cx_tickets(id) on delete set null,
  external_ref          text check (char_length(external_ref) <= 80),
  orbita_protocol       text check (char_length(btrim(orbita_protocol)) between 3 and 40),
  orbita_registered_at  timestamptz,
  orbita_registered_by  uuid references auth.users(id) on delete set null,
  orbita_registered_name text,
  shift                 text not null,
  registered_during     boolean not null default false,       -- registrado durante o atendimento (antes do encerramento)
  resolved_at           timestamptz,
  deleted_at            timestamptz,
  deleted_by            uuid references auth.users(id) on delete set null,
  delete_reason         text check (char_length(delete_reason) <= 300),
  is_demo               boolean not null default false,
  created_at            timestamptz not null default now(),
  created_by            uuid default auth.uid() references auth.users(id) on delete set null,
  created_by_name       text,
  updated_at            timestamptz not null default now(),
  updated_by            uuid references auth.users(id) on delete set null,
  constraint cxt_orbita_ok check ((orbita_protocol is null) = (orbita_registered_at is null)),
  constraint cxt_patient_ok check (not patient_registered or patient_id is not null)
);
create index if not exists cxt_conv_idx on public.cx_tickets (conversation_id);
-- Atualização segura de quem já tinha rodado a versão anterior desta migração (status antigos → novos)
do $$ begin
  if exists (select 1 from pg_constraint where conname = 'cx_tickets_status_check'
              and pg_get_constraintdef(oid) like '%ENCAMINHADA%') then
    alter table public.cx_tickets drop constraint cx_tickets_status_check;
    update public.cx_tickets set status = case status when 'ENCAMINHADA' then 'EM_ACOMPANHAMENTO' when 'PENDENTE' then 'NOVO'
      when 'AGUARDANDO_SETOR' then 'AGUARDANDO_PRESTADOR' when 'RESOLVIDA' then 'RESOLVIDO' when 'CANCELADA' then 'ENCERRADO' else status end;
    alter table public.cx_tickets alter column status set default 'NOVO';
    alter table public.cx_tickets add constraint cx_tickets_status_check
      check (status in ('NOVO','EM_ATENDIMENTO','AGUARDANDO_RETORNO','AGUARDANDO_PRESTADOR','EM_ACOMPANHAMENTO','RESOLVIDO','ENCERRADO'));
  end if;
  if exists (select 1 from pg_constraint where conname = 'cx_classifications_linked_module_check'
              and pg_get_constraintdef(oid) not like '%equipment%') then
    alter table public.cx_classifications drop constraint cx_classifications_linked_module_check;
    alter table public.cx_classifications add constraint cx_classifications_linked_module_check
      check (linked_module in ('palliative_care','urine_collection','hospital_removals','materials','equipment'));
  end if;
end $$;
create index if not exists cxt_created_idx on public.cx_tickets (created_at);
create index if not exists cxt_open_idx on public.cx_tickets (status) where deleted_at is null and status not in ('RESOLVIDO','ENCERRADO');
create index if not exists cxt_patient_idx on public.cx_tickets (patient_id, created_at desc);
create index if not exists cxt_followup_idx on public.cx_tickets (followup_due_at) where followup_done_at is null and deleted_at is null;

create table if not exists public.cx_ticket_events (
  id          bigint generated always as identity primary key,
  ticket_id   uuid references public.cx_tickets(id) on delete cascade,
  conversation_id uuid references public.cx_conversations(id) on delete cascade,
  action      text not null check (action in ('CRIADO','EDITADO','STATUS','ORBITA','EXCLUIDO','RETORNO_CONCLUIDO','ATENDIMENTO_ENCERRADO','ATENDIMENTO_REABERTO','ATENDIMENTO_CRIADO','PACIENTE_VINCULADO')),
  detail      jsonb not null default '{}',
  actor_id    uuid default auth.uid() references auth.users(id) on delete set null,
  actor_name  text,
  at          timestamptz not null default now()
);
create index if not exists cxte_ticket_idx on public.cx_ticket_events (ticket_id, at);
create index if not exists cxte_conv_idx on public.cx_ticket_events (conversation_id, at);

-- 7. RLS: leitura com connect.view; escrita SOMENTE pelas funções abaixo ------
alter table public.cx_classifications   enable row level security;
alter table public.cx_quick_replies     enable row level security;
alter table public.cx_forbidden_phrases enable row level security;
alter table public.cx_conversations     enable row level security;
alter table public.cx_tickets           enable row level security;
alter table public.cx_ticket_events     enable row level security;
revoke all on public.cx_classifications, public.cx_quick_replies, public.cx_forbidden_phrases,
  public.cx_conversations, public.cx_tickets, public.cx_ticket_events from public, anon, authenticated;
grant select on public.cx_classifications, public.cx_quick_replies, public.cx_forbidden_phrases,
  public.cx_conversations, public.cx_tickets, public.cx_ticket_events to authenticated;
revoke usage on sequence public.cx_ticket_seq, public.cx_conversation_seq from public, anon, authenticated;

drop policy if exists cxc_select on public.cx_classifications;
create policy cxc_select on public.cx_classifications for select to authenticated using (public.has_cap('communication','connect.view'));
drop policy if exists cxqr_select on public.cx_quick_replies;
create policy cxqr_select on public.cx_quick_replies for select to authenticated using (public.has_cap('communication','connect.view'));
drop policy if exists cxfp_select on public.cx_forbidden_phrases;
create policy cxfp_select on public.cx_forbidden_phrases for select to authenticated using (public.has_cap('communication','connect.view'));
drop policy if exists cxconv_select on public.cx_conversations;
create policy cxconv_select on public.cx_conversations for select to authenticated using (public.has_cap('communication','connect.view'));
drop policy if exists cxt_select on public.cx_tickets;
create policy cxt_select on public.cx_tickets for select to authenticated using (public.has_cap('communication','connect.view'));
drop policy if exists cxte_select on public.cx_ticket_events;
create policy cxte_select on public.cx_ticket_events for select to authenticated using (public.has_cap('communication','connect.view'));

-- 8. Funções auxiliares ----------------------------------------------------
create or replace function public.cx_require(p_cap text)
returns void language plpgsql stable security definer
set search_path = ''
as $$
begin
  if not public.has_cap('communication', p_cap) then
    raise exception 'Sem permissão para esta ação do CIA CONNECT.' using errcode = '42501';
  end if;
end $$;

create or replace function public.cx_log(p_ticket uuid, p_conv uuid, p_action text, p_detail jsonb)
returns void language sql security definer
set search_path = ''
as $$
  insert into public.cx_ticket_events (ticket_id, conversation_id, action, detail, actor_name)
  values (p_ticket, p_conv, p_action, coalesce(p_detail, '{}'), public.care_actor_name())
$$;

-- Abre atendimentos para mensagens novas (após o último encerramento do contato). Idempotente.
create or replace function public.cx_sync_conversations()
returns int language plpgsql security definer
set search_path = ''
as $$
declare v_start timestamptz := coalesce((public.cx_setting('cx.tabulation_start') #>> '{}')::timestamptz, now()); v_n int;
begin
  insert into public.cx_conversations (contact_key, phone, requester_name, opened_at, channel, created_by)
  select m.k, max(m.from_wa_id), (array_agg(m.contact_name order by m.at desc) filter (where m.contact_name is not null))[1], min(m.at), 'WHATSAPP', null
    from (select w.contact_key k, w.from_wa_id, w.contact_name, coalesce(w.sent_at, w.received_at) at
            from public.connect_wa_messages w
           where w.contact_key is not null and w.received_at >= v_start) m
   where not exists (select 1 from public.cx_conversations c where c.contact_key = m.k and c.status = 'ABERTA')
     and m.at > coalesce((select max(c.closed_at) from public.cx_conversations c where c.contact_key = m.k), '-infinity'::timestamptz)
   group by m.k
  on conflict do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke execute on function public.cx_sync_conversations() from public, anon, authenticated;

-- Aguardando resposta desde (última mensagem recebida sem resposta enviada depois)
create or replace function public.cx_waiting_since(p_contact_key text, p_from timestamptz)
returns timestamptz language sql stable security definer
set search_path = ''
as $$
  with li as (select max(coalesce(m.sent_at, m.received_at)) at from public.connect_wa_messages m
               where m.contact_key = p_contact_key and coalesce(m.sent_at, m.received_at) >= p_from),
       fi as (select min(coalesce(m.sent_at, m.received_at)) at from public.connect_wa_messages m
               where m.contact_key = p_contact_key and coalesce(m.sent_at, m.received_at) >= p_from
                 and coalesce(m.sent_at, m.received_at) > coalesce((select max(o.created_at) from public.connect_wa_outbound o
                     where o.contact_key = p_contact_key and o.status <> 'FALHOU'), '-infinity'::timestamptz))
  select case when (select at from li) is null then null else (select at from fi) end
$$;
revoke execute on function public.cx_waiting_since(text, timestamptz) from public, anon, authenticated;

-- Configuração efetiva de uma seleção (o nível mais específico vence; campos somam)
create or replace function public.cx_effective_config(p_ids uuid[])
returns jsonb language sql stable security definer
set search_path = ''
as $$
  with n as (select c.*, array_position(p_ids, c.id) pos from public.cx_classifications c where c.id = any(p_ids))
  select jsonb_build_object(
    'sector_id', (select sector_id from n where sector_id is not null order by pos desc limit 1),
    'priority', (select priority from n where priority is not null order by pos desc limit 1),
    'sla_minutes', (select sla_minutes from n where sla_minutes is not null order by pos desc limit 1),
    'template', (select template from n where template is not null order by pos desc limit 1),
    'required', coalesce((select jsonb_agg(distinct f) from n, unnest(n.required_fields) f), '[]'),
    'extra', coalesce((select jsonb_agg(distinct f) from n, unnest(n.extra_fields || n.required_fields) f), '[]'))
$$;
grant execute on function public.cx_effective_config(uuid[]) to authenticated;

-- 9. Caixa de entrada com informações do atendimento ----------------------
drop function if exists public.cx_inbox();
create or replace function public.cx_inbox()
returns table (contact_key text, contact_name text, wa_id text, user_id text, username text,
               last_at timestamptz, last_preview text, last_direction text, unread int,
               last_inbound_at timestamptz, window_open boolean,
               conversation_id uuid, conversation_code text, opened_at timestamptz, waiting_since timestamptz,
               tickets int, open_tickets int, patient_name text,
               queue_sector_id uuid, queue_name text, assigned_to uuid, assigned_name text, priority text, recent_contacts int)
language plpgsql volatile security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform public.cx_require('connect.view');
  perform public.cx_sync_conversations();
  return query
  select i.contact_key, i.contact_name, i.wa_id, i.user_id, i.username, i.last_at, i.last_preview, i.last_direction,
         i.unread, i.last_inbound_at, i.window_open,
         c.id, c.code, c.opened_at,
         case when c.id is not null then public.cx_waiting_since(i.contact_key, c.opened_at) end,
         (select count(*)::int from public.cx_tickets t where t.conversation_id = c.id and t.deleted_at is null),
         (select count(*)::int from public.cx_tickets t where t.conversation_id = c.id and t.deleted_at is null and t.status not in ('RESOLVIDO','ENCERRADO')),
         coalesce((select p.full_name from public.patients p where p.id = c.patient_id), c.patient_name_free),
         c.queue_sector_id, (select s.name from public.sectors s where s.id = c.queue_sector_id), c.assigned_to, c.assigned_name, c.priority,
         -- reincidência: outros atendimentos do mesmo contato nos últimos N dias (cx.recurrence_days, padrão 7)
         (select count(*)::int from public.cx_conversations o where o.contact_key = i.contact_key and o.id is distinct from c.id
            and o.opened_at > now() - make_interval(days => coalesce((public.cx_setting('cx.recurrence_days'))::int, 7)))
    from public.connect_inbox() i
    left join public.cx_conversations c on c.contact_key = i.contact_key and c.status = 'ABERTA';
end $$;

-- Atendimento atual de um contato (+ sugestões de paciente pelo telefone, SEM vincular)
create or replace function public.cx_conversation_for(p_contact_key text)
returns jsonb language plpgsql volatile security definer
set search_path = ''
as $$
declare v_conv public.cx_conversations; v_digits text; v_sug jsonb;
begin
  perform public.cx_require('connect.view');
  perform public.cx_sync_conversations();
  select * into v_conv from public.cx_conversations where contact_key = p_contact_key and status = 'ABERTA';
  if not found then
    select * into v_conv from public.cx_conversations where contact_key = p_contact_key order by opened_at desc limit 1;
  end if;
  v_digits := right(regexp_replace(coalesce(p_contact_key, ''), '\D', '', 'g'), 10);
  select coalesce(jsonb_agg(distinct jsonb_build_object('patient_id', p.id, 'full_name', p.full_name,
            'age_group', public.cx_age_group(p.birth_date), 'contact_name', cc.name, 'relationship', cc.relationship)), '[]')
    into v_sug
    from public.care_contacts cc join public.patients p on p.id = cc.patient_id
   where char_length(v_digits) = 10 and p.archived_at is null
     and right(coalesce(cc.phone_digits, regexp_replace(coalesce(cc.whatsapp, cc.phone, ''), '\D', '', 'g')), 10) = v_digits;
  return jsonb_build_object('conversation', case when v_conv.id is null then null else to_jsonb(v_conv) end,
    'patient_name', (select full_name from public.patients where id = v_conv.patient_id),
    'patient_age_group', (select public.cx_age_group(birth_date) from public.patients where id = v_conv.patient_id),
    'suggestions', v_sug,
    'metrics', case when v_conv.id is null then null else jsonb_build_object(
       'msgs_in', (select count(*) from public.connect_wa_messages m where m.contact_key = v_conv.contact_key
                    and coalesce(m.sent_at, m.received_at) >= v_conv.opened_at
                    and coalesce(m.sent_at, m.received_at) <= coalesce(v_conv.closed_at, now())),
       'msgs_out', (select count(*) from public.connect_wa_outbound o where o.contact_key = v_conv.contact_key
                    and o.created_at >= v_conv.opened_at and o.created_at <= coalesce(v_conv.closed_at, now()) and o.status <> 'FALHOU'),
       'first_response_at', (select min(o.created_at) from public.connect_wa_outbound o where o.contact_key = v_conv.contact_key
                    and o.created_at >= v_conv.opened_at and o.status <> 'FALHOU'))
    end);
end $$;

-- Atendimento telefônico/presencial (sem WhatsApp)
create or replace function public.cx_conversation_new(p_channel text, p_phone text, p_requester text)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare v_conv public.cx_conversations;
begin
  perform public.cx_require('connect.tabulate');
  if p_channel not in ('TELEFONE','PRESENCIAL','OUTRO') then raise exception 'Canal inválido.'; end if;
  insert into public.cx_conversations (channel, phone, requester_name)
  values (p_channel, left(nullif(btrim(p_phone), ''), 32), left(nullif(btrim(p_requester), ''), 150))
  returning * into v_conv;
  perform public.cx_log(null, v_conv.id, 'ATENDIMENTO_CRIADO', jsonb_build_object('canal', p_channel));
  return to_jsonb(v_conv);
end $$;

-- Busca de pacientes para a tabulação (somente dados mínimos)
create or replace function public.cx_patient_search(p_q text)
returns table (id uuid, full_name text, external_id text, age_group text, birth_year int)
language plpgsql stable security definer
set search_path = ''
as $$
#variable_conflict use_column
declare v text := lower(btrim(coalesce(p_q, '')));
begin
  perform public.cx_require('connect.tabulate');
  if char_length(v) < 3 then return; end if;
  return query
  select p.id, p.full_name, p.external_id, public.cx_age_group(p.birth_date), extract(year from p.birth_date)::int
    from public.patients p
   where p.archived_at is null
     and (p.name_norm like '%' || public.norm(v) || '%' or p.external_id = btrim(p_q))
   order by p.full_name limit 15;
end $$;

-- 10. Salvar ticket (criar ou editar) --------------------------------------
create or replace function public.cx_ticket_save(p jsonb)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare
  v_old public.cx_tickets; v_t public.cx_tickets; v_conv public.cx_conversations;
  v_cat public.cx_classifications; v_rea public.cx_classifications; v_sub public.cx_classifications;
  v_det public.cx_classifications; v_out public.cx_classifications;
  v_cfg jsonb; v_req text[]; v_extra text[]; v_id uuid := nullif(p->>'id', '')::uuid;
  v_patient public.patients; v_sector text; v_oos_sector text; v_assignee text; v_now timestamptz := now();
  v_status text; v_missing text[] := '{}';
begin
  perform public.cx_require('connect.tabulate');

  -- idempotência (clique repetido)
  if v_id is null and nullif(p->>'client_ref', '') is not null then
    select * into v_t from public.cx_tickets where client_ref = (p->>'client_ref')::uuid;
    if found then return to_jsonb(v_t) || jsonb_build_object('existing', true); end if;
  end if;
  if v_id is not null then
    select * into v_old from public.cx_tickets where id = v_id for update;
    if not found or v_old.deleted_at is not null then raise exception 'Ticket não encontrado.'; end if;
  end if;

  select * into v_conv from public.cx_conversations where id = coalesce(v_old.conversation_id, nullif(p->>'conversation_id', '')::uuid);
  if not found then raise exception 'Atendimento de origem não encontrado.'; end if;

  -- hierarquia: categoria → motivo → (subcategoria) → detalhamento
  select * into v_cat from public.cx_classifications where id = nullif(p->>'category_id', '')::uuid and kind = 'CATEGORIA';
  if not found then raise exception 'Selecione a categoria.'; end if;
  select * into v_rea from public.cx_classifications where id = nullif(p->>'reason_id', '')::uuid and kind = 'MOTIVO' and parent_id = v_cat.id;
  if not found then raise exception 'Selecione o motivo da categoria %.', v_cat.label; end if;
  if nullif(p->>'subcategory_id', '') is not null then
    select * into v_sub from public.cx_classifications where id = (p->>'subcategory_id')::uuid and kind = 'SUBCATEGORIA' and parent_id = v_rea.id;
    if not found then raise exception 'Subcategoria não pertence ao motivo selecionado.'; end if;
  end if;
  if nullif(p->>'detail_id', '') is not null then
    select * into v_det from public.cx_classifications where id = (p->>'detail_id')::uuid and kind = 'DETALHAMENTO'
       and parent_id in (v_cat.id, v_rea.id, coalesce(v_sub.id, v_rea.id));
    if not found then raise exception 'Detalhamento não pertence à classificação selecionada.'; end if;
  end if;
  if nullif(p->>'outcome_id', '') is not null then
    select * into v_out from public.cx_classifications where id = (p->>'outcome_id')::uuid and kind = 'DESFECHO'
       and (parent_id is null or parent_id = v_cat.id);
    if not found then raise exception 'Desfecho inválido para esta categoria.'; end if;
  end if;
  -- classificações desativadas: só se já estavam no ticket (preserva o histórico)
  if (not v_cat.active and v_cat.id is distinct from v_old.category_id)
     or (not v_rea.active and v_rea.id is distinct from v_old.reason_id)
     or (v_sub.id is not null and not v_sub.active and v_sub.id is distinct from v_old.subcategory_id)
     or (v_det.id is not null and not v_det.active and v_det.id is distinct from v_old.detail_id)
     or (v_out.id is not null and not v_out.active and v_out.id is distinct from v_old.outcome_id) then
    raise exception 'Classificação desativada. Escolha uma opção ativa.';
  end if;

  v_cfg := public.cx_effective_config(array_remove(array[v_cat.id, v_rea.id, v_sub.id, v_det.id], null));
  select coalesce(array_agg(x), '{}') into v_req from jsonb_array_elements_text(v_cfg->'required') x;
  select coalesce(array_agg(x), '{}') into v_extra from jsonb_array_elements_text(v_cfg->'extra') x;

  if nullif(p->>'patient_id', '') is not null then
    select * into v_patient from public.patients where id = (p->>'patient_id')::uuid;
    if not found then raise exception 'Paciente não encontrado no cadastro.'; end if;
  end if;

  -- campos obrigatórios configurados
  if 'paciente' = any(v_req) and v_patient.id is null and nullif(btrim(p->>'patient_name'), '') is null then v_missing := array_append(v_missing, 'paciente'::text); end if;
  if 'detalhamento' = any(v_req) and v_det.id is null
     and exists (select 1 from public.cx_classifications d where d.kind = 'DETALHAMENTO' and d.active
                  and d.parent_id in (v_cat.id, v_rea.id, coalesce(v_sub.id, v_rea.id))) then v_missing := array_append(v_missing, 'detalhamento'::text); end if;
  if 'desfecho' = any(v_req) and v_out.id is null then v_missing := array_append(v_missing, 'desfecho'::text); end if;
  if 'observacao' = any(v_req) and nullif(btrim(p->>'observation'), '') is null then v_missing := array_append(v_missing, 'observação'::text); end if;
  if 'item' = any(v_req) and nullif(btrim(p->>'item'), '') is null then v_missing := array_append(v_missing, 'item'::text); end if;
  if 'quantidade' = any(v_req) and nullif(p->>'quantity', '') is null then v_missing := array_append(v_missing, 'quantidade'::text); end if;
  if 'especialidade' = any(v_req) and nullif(p->>'specialty', '') is null then v_missing := array_append(v_missing, 'especialidade'::text); end if;
  if 'setor_responsavel' = any(v_req) and nullif(p->>'out_of_scope_sector_id', '') is null then v_missing := array_append(v_missing, 'setor responsável'::text); end if;
  if 'tipo_ligacao' = any(v_req) and nullif(p->>'call_kind', '') is null then v_missing := array_append(v_missing, 'tipo de ligação'::text); end if;
  if 'retorno' = any(v_req) and (nullif(p->>'followup_due_at', '') is null or nullif(p->>'followup_assignee_id', '') is null) then
    v_missing := array_append(v_missing, 'prazo e responsável do retorno'::text); end if;
  if 'demanda_relacionada' = any(v_req) and nullif(p->>'related_ticket_id', '') is null then v_missing := array_append(v_missing, 'demanda relacionada'::text); end if;
  if 'referencia_externa' = any(v_req) and nullif(btrim(p->>'external_ref'), '') is null then v_missing := array_append(v_missing, 'referência'::text); end if;
  if coalesce((p->>'out_of_scope')::boolean, false) and nullif(p->>'out_of_scope_sector_id', '') is null then
    v_missing := array_append(v_missing, 'setor responsável (demanda fora da responsabilidade da Intercorrência)'::text); end if;
  if array_length(v_missing, 1) > 0 then
    raise exception 'Preencha: %.', array_to_string(v_missing, ', ');
  end if;

  v_status := coalesce(nullif(p->>'status', ''), v_old.status,
                       case when nullif(p->>'followup_due_at', '') is not null then 'AGUARDANDO_RETORNO' else 'NOVO' end);
  select name into v_sector from public.sectors where id = coalesce(nullif(p->>'sector_id', '')::uuid, (v_cfg->>'sector_id')::uuid);
  select name into v_oos_sector from public.sectors where id = nullif(p->>'out_of_scope_sector_id', '')::uuid;
  select full_name into v_assignee from public.profiles where id = nullif(p->>'followup_assignee_id', '')::uuid and status = 'approved';
  if nullif(p->>'followup_assignee_id', '') is not null and v_assignee is null then raise exception 'Responsável pelo retorno inválido.'; end if;
  if nullif(p->>'related_ticket_id', '') is not null and not exists (select 1 from public.cx_tickets where id = (p->>'related_ticket_id')::uuid and deleted_at is null) then
    raise exception 'Demanda relacionada não encontrada.'; end if;

  if v_old.id is null then
    insert into public.cx_tickets (
      code, client_ref, conversation_id, channel, created_by_name, shift, registered_during, is_demo,
      category_id, reason_id, category_label, reason_label)
    values (
      'CX-' || to_char(v_now at time zone 'America/Sao_Paulo', 'YYMMDD') || '-' || lpad(nextval('public.cx_ticket_seq')::text, 5, '0'),
      nullif(p->>'client_ref', '')::uuid, v_conv.id, v_conv.channel, public.care_actor_name(), public.cx_shift_of(v_now),
      coalesce((p->>'registered_during')::boolean, false), v_conv.is_demo,
      v_cat.id, v_rea.id, v_cat.label, v_rea.label)
    returning * into v_old;
    v_id := v_old.id;
  end if;

  update public.cx_tickets t set
    patient_id = v_patient.id,
    patient_name = coalesce(v_patient.full_name, left(nullif(btrim(p->>'patient_name'), ''), 200)),
    patient_registered = v_patient.id is not null,
    age_group = case when v_patient.id is not null then public.cx_age_group(v_patient.birth_date, t.created_at) else 'NAO_INFORMADO' end,
    requester_name = left(nullif(btrim(p->>'requester_name'), ''), 150),
    requester_relation = left(nullif(btrim(p->>'requester_relation'), ''), 60),
    phone = left(coalesce(nullif(btrim(p->>'phone'), ''), v_conv.phone), 32),
    category_id = v_cat.id, reason_id = v_rea.id, subcategory_id = v_sub.id, detail_id = v_det.id, outcome_id = v_out.id,
    -- nomes: mantém o nome gravado quando a opção não mudou (o histórico não muda se a classificação for renomeada)
    category_label = case when v_cat.id = t.category_id then t.category_label else v_cat.label end,
    reason_label = case when v_rea.id = t.reason_id then t.reason_label else v_rea.label end,
    subcategory_label = case when v_sub.id is not distinct from t.subcategory_id and t.subcategory_label is not null then t.subcategory_label else v_sub.label end,
    detail_label = case when v_det.id is not distinct from t.detail_id and t.detail_label is not null then t.detail_label else v_det.label end,
    outcome_label = case when v_out.id is not distinct from t.outcome_id and t.outcome_label is not null then t.outcome_label else v_out.label end,
    description = left(nullif(btrim(p->>'description'), ''), 4000),
    observation = left(nullif(btrim(p->>'observation'), ''), 2000),
    sector_id = coalesce(nullif(p->>'sector_id', '')::uuid, (v_cfg->>'sector_id')::uuid),
    sector_name = v_sector,
    priority = coalesce(nullif(p->>'priority', ''), v_cfg->>'priority', 'MEDIA'),
    status = v_status,
    sla_due_at = case when (v_cfg->>'sla_minutes') is not null then t.created_at + make_interval(mins => (v_cfg->>'sla_minutes')::int) end,
    out_of_scope = coalesce((p->>'out_of_scope')::boolean, false),
    out_of_scope_sector_id = nullif(p->>'out_of_scope_sector_id', '')::uuid,
    out_of_scope_sector = v_oos_sector,
    item = left(nullif(btrim(p->>'item'), ''), 200),
    quantity = nullif(p->>'quantity', '')::numeric,
    specialty = nullif(p->>'specialty', ''),
    call_kind = nullif(p->>'call_kind', ''),
    followup_due_at = nullif(p->>'followup_due_at', '')::timestamptz,
    followup_assignee_id = nullif(p->>'followup_assignee_id', '')::uuid,
    followup_assignee = v_assignee,
    related_ticket_id = nullif(p->>'related_ticket_id', '')::uuid,
    external_ref = left(nullif(btrim(p->>'external_ref'), ''), 80),
    resolved_at = case when v_status = 'RESOLVIDO' then coalesce(t.resolved_at, v_now) else null end,
    updated_at = v_now, updated_by = auth.uid()
  where t.id = v_id
  returning * into v_t;

  if v_t.related_ticket_id = v_t.id then raise exception 'Um ticket não pode se relacionar com ele mesmo.'; end if;

  perform public.cx_log(v_t.id, v_t.conversation_id,
    case when p ? 'id' and nullif(p->>'id', '') is not null then 'EDITADO' else 'CRIADO' end,
    jsonb_strip_nulls(jsonb_build_object('categoria', v_t.category_label, 'motivo', v_t.reason_label,
      'detalhamento', v_t.detail_label, 'status', v_t.status,
      'antes', case when nullif(p->>'id', '') is not null then jsonb_build_object('categoria', v_old.category_label, 'motivo', v_old.reason_label,
               'detalhamento', v_old.detail_label, 'status', v_old.status, 'desfecho', v_old.outcome_label) end)));
  return to_jsonb(v_t);
end $$;

-- Status da demanda (separado do encerramento do atendimento e do registro no Órbita)
create or replace function public.cx_ticket_set_status(p_id uuid, p_status text, p_note text default null)
returns void language plpgsql security definer
set search_path = ''
as $$
declare v_old text;
begin
  perform public.cx_require('connect.tabulate');
  if p_status not in ('NOVO','EM_ATENDIMENTO','AGUARDANDO_RETORNO','AGUARDANDO_PRESTADOR','EM_ACOMPANHAMENTO','RESOLVIDO','ENCERRADO') then raise exception 'Status inválido.'; end if;
  select status into v_old from public.cx_tickets where id = p_id and deleted_at is null for update;
  if not found then raise exception 'Ticket não encontrado.'; end if;
  update public.cx_tickets set status = p_status, updated_at = now(), updated_by = auth.uid(),
         resolved_at = case when p_status = 'RESOLVIDO' then coalesce(resolved_at, now()) else null end
   where id = p_id;
  perform public.cx_log(p_id, (select conversation_id from public.cx_tickets where id = p_id), 'STATUS',
    jsonb_strip_nulls(jsonb_build_object('de', v_old, 'para', p_status, 'nota', left(p_note, 500))));
end $$;

create or replace function public.cx_ticket_followup_done(p_id uuid, p_note text default null)
returns void language plpgsql security definer
set search_path = ''
as $$
begin
  perform public.cx_require('connect.tabulate');
  update public.cx_tickets set followup_done_at = now(), updated_at = now(), updated_by = auth.uid()
   where id = p_id and deleted_at is null and followup_due_at is not null and followup_done_at is null;
  if not found then raise exception 'Retorno não encontrado ou já concluído.'; end if;
  perform public.cx_log(p_id, (select conversation_id from public.cx_tickets where id = p_id), 'RETORNO_CONCLUIDO',
    jsonb_strip_nulls(jsonb_build_object('nota', left(p_note, 500))));
end $$;

-- Protocolo do Órbita (registro feito por uma pessoa no Órbita; aqui só se informa o número)
create or replace function public.cx_ticket_set_orbita(p_id uuid, p_protocol text)
returns void language plpgsql security definer
set search_path = ''
as $$
declare v_p text := nullif(btrim(coalesce(p_protocol, '')), ''); v_old text;
begin
  perform public.cx_require('connect.tabulate');
  if v_p is not null and (char_length(v_p) < 3 or char_length(v_p) > 40) then raise exception 'Protocolo do Órbita deve ter entre 3 e 40 caracteres.'; end if;
  select orbita_protocol into v_old from public.cx_tickets where id = p_id and deleted_at is null for update;
  if not found then raise exception 'Ticket não encontrado.'; end if;
  update public.cx_tickets set orbita_protocol = v_p,
         orbita_registered_at = case when v_p is null then null else now() end,
         orbita_registered_by = case when v_p is null then null else auth.uid() end,
         orbita_registered_name = case when v_p is null then null else public.care_actor_name() end,
         updated_at = now(), updated_by = auth.uid()
   where id = p_id;
  perform public.cx_log(p_id, (select conversation_id from public.cx_tickets where id = p_id), 'ORBITA',
    jsonb_strip_nulls(jsonb_build_object('de', v_old, 'para', v_p)));
end $$;

-- Excluir ticket (exclusão lógica; some dos indicadores, fica na auditoria)
create or replace function public.cx_ticket_delete(p_id uuid, p_reason text)
returns void language plpgsql security definer
set search_path = ''
as $$
declare v_t public.cx_tickets; v_conv_status text;
begin
  perform public.cx_require('connect.tabulate');
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Informe o motivo da exclusão.'; end if;
  select * into v_t from public.cx_tickets where id = p_id and deleted_at is null for update;
  if not found then raise exception 'Ticket não encontrado.'; end if;
  select status into v_conv_status from public.cx_conversations where id = v_t.conversation_id;
  if not public.has_cap('communication', 'connect.manage')
     and (v_t.created_by is distinct from auth.uid() or v_conv_status <> 'ABERTA') then
    raise exception 'Só a coordenação pode excluir tickets de outra pessoa ou de atendimentos encerrados.' using errcode = '42501';
  end if;
  update public.cx_tickets set deleted_at = now(), deleted_by = auth.uid(), delete_reason = left(btrim(p_reason), 300) where id = p_id;
  perform public.cx_log(p_id, v_t.conversation_id, 'EXCLUIDO', jsonb_build_object('motivo', left(btrim(p_reason), 300)));
end $$;

-- 11. Vincular paciente ao atendimento (confirmação humana) -----------------
create or replace function public.cx_conversation_set_patient(p_conv uuid, p_patient uuid, p_name_free text default null,
                                                              p_requester text default null, p_relation text default null)
returns void language plpgsql security definer
set search_path = ''
as $$
begin
  perform public.cx_require('connect.tabulate');
  if p_patient is not null and not exists (select 1 from public.patients where id = p_patient) then raise exception 'Paciente não encontrado.'; end if;
  update public.cx_conversations set patient_id = p_patient,
         patient_name_free = case when p_patient is null then left(nullif(btrim(p_name_free), ''), 200) end,
         requester_name = coalesce(left(nullif(btrim(p_requester), ''), 150), requester_name),
         requester_relation = coalesce(left(nullif(btrim(p_relation), ''), 60), requester_relation)
   where id = p_conv;
  if not found then raise exception 'Atendimento não encontrado.'; end if;
  perform public.cx_log(null, p_conv, 'PACIENTE_VINCULADO', jsonb_build_object('cadastrado', p_patient is not null));
end $$;

-- 12. Encerrar atendimento (encerrar ≠ resolver; pendências continuam) -------
create or replace function public.cx_conversation_close(p_conv uuid, p_no_ticket_reason uuid default null, p_note text default null)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare v_conv public.cx_conversations; v_n int; v_reason public.cx_classifications;
begin
  perform public.cx_require('connect.tabulate');
  select * into v_conv from public.cx_conversations where id = p_conv for update;
  if not found then raise exception 'Atendimento não encontrado.'; end if;
  if v_conv.status = 'ENCERRADA' then raise exception 'Este atendimento já foi encerrado.'; end if;
  select count(*) into v_n from public.cx_tickets where conversation_id = p_conv and deleted_at is null;
  if v_n = 0 then
    select * into v_reason from public.cx_classifications where id = p_no_ticket_reason and kind = 'SEM_TICKET' and active;
    if not found then raise exception 'Sem ticket: selecione o motivo do encerramento (ex.: mensagem duplicada, agradecimento, contato equivocado).'; end if;
    if v_reason.code = 'OUTRO' and char_length(btrim(coalesce(p_note, ''))) < 5 then raise exception 'Descreva o motivo na observação.'; end if;
  end if;
  update public.cx_conversations set status = 'ENCERRADA', closed_at = now(), closed_by = auth.uid(),
         closed_by_name = public.care_actor_name(),
         no_ticket_reason_id = case when v_n = 0 then v_reason.id end,
         no_ticket_reason = case when v_n = 0 then v_reason.label end,
         close_note = left(nullif(btrim(p_note), ''), 1000)
   where id = p_conv returning * into v_conv;
  perform public.cx_log(null, p_conv, 'ATENDIMENTO_ENCERRADO',
    jsonb_strip_nulls(jsonb_build_object('tickets', v_n, 'sem_ticket', v_conv.no_ticket_reason)));
  return to_jsonb(v_conv) || jsonb_build_object('tickets', v_n,
    'pendentes', (select count(*) from public.cx_tickets where conversation_id = p_conv and deleted_at is null and status not in ('RESOLVIDO','ENCERRADO')));
end $$;

-- Reabrir (coordenação), caso tenha sido encerrado por engano
create or replace function public.cx_conversation_reopen(p_conv uuid, p_reason text)
returns void language plpgsql security definer
set search_path = ''
as $$
declare v_key text;
begin
  perform public.cx_require('connect.manage');
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Informe o motivo da reabertura.'; end if;
  select contact_key into v_key from public.cx_conversations where id = p_conv and status = 'ENCERRADA';
  if not found then raise exception 'Atendimento não encontrado ou já aberto.'; end if;
  if v_key is not null and exists (select 1 from public.cx_conversations where contact_key = v_key and status = 'ABERTA') then
    raise exception 'Este contato já tem um atendimento aberto.'; end if;
  update public.cx_conversations set status = 'ABERTA', closed_at = null, closed_by = null, closed_by_name = null,
         no_ticket_reason_id = null, no_ticket_reason = null where id = p_conv;
  perform public.cx_log(null, p_conv, 'ATENDIMENTO_REABERTO', jsonb_build_object('motivo', left(btrim(p_reason), 300)));
end $$;

-- 13. Pendências e alertas --------------------------------------------------
create or replace function public.cx_alerts()
returns jsonb language plpgsql volatile security definer
set search_path = ''
as $$
declare v_cfg jsonb := coalesce(public.cx_setting('cx.alerts'), '{}'); v_wait int; v_esc int; v_sla int;
begin
  perform public.cx_require('connect.view');
  perform public.cx_sync_conversations();
  v_wait := coalesce((v_cfg->>'sem_resposta_min')::int, 10);
  v_esc := coalesce((v_cfg->>'escalar_min')::int, 30);
  v_sla := coalesce((v_cfg->>'sla_resposta_min')::int, 30);
  return jsonb_build_object(
    'config', v_cfg,
    'waiting', coalesce((select jsonb_agg(w order by w.waiting_since) from (
        select c.id conversation_id, c.code, c.contact_key, c.requester_name, ws.at waiting_since,
               floor(extract(epoch from now() - ws.at) / 60)::int minutes,
               ws.at < now() - make_interval(mins => v_esc) escalated,
               ws.at < now() - make_interval(mins => v_sla) sla_breached
          from public.cx_conversations c
          cross join lateral (select public.cx_waiting_since(c.contact_key, c.opened_at) at) ws
         where c.status = 'ABERTA' and c.channel = 'WHATSAPP' and ws.at is not null
           and ws.at < now() - make_interval(mins => v_wait)) w), '[]'),
    'msg_sla_overdue', (select count(*) from public.cx_conversations c
          cross join lateral (select public.cx_waiting_since(c.contact_key, c.opened_at) at) ws
         where c.status = 'ABERTA' and c.channel = 'WHATSAPP' and ws.at < now() - make_interval(mins => v_sla)),
    'sla_overdue', (select count(*) from public.cx_tickets where deleted_at is null and status not in ('RESOLVIDO','ENCERRADO')
                     and sla_due_at < now()),
    'followups_overdue', (select count(*) from public.cx_tickets where deleted_at is null and followup_done_at is null
                     and followup_due_at < now() and status not in ('RESOLVIDO','ENCERRADO')),
    'my_followups_overdue', (select count(*) from public.cx_tickets where deleted_at is null and followup_done_at is null
                     and followup_due_at < now() and followup_assignee_id = auth.uid() and status not in ('RESOLVIDO','ENCERRADO')),
    'open_tickets', (select count(*) from public.cx_tickets where deleted_at is null and status not in ('RESOLVIDO','ENCERRADO')),
    'supervisor', public.has_cap('communication', 'connect.manage'),
    'now', now());
end $$;

-- 14. Relatórios (linhas detalhadas: os mesmos registros alimentam gráficos e detalhamento) ----
create or replace function public.cx_report_tickets(p_from date, p_to date)
returns table (id uuid, code text, conversation_id uuid, conversation_code text, channel text, created_at timestamptz,
               created_by_name text, shift text, patient_id uuid, patient_name text, patient_registered boolean, age_group text,
               requester_name text, category_label text, reason_label text, subcategory_label text, detail_label text,
               outcome_label text, sector_name text, priority text, status text, out_of_scope boolean, out_of_scope_sector text,
               item text, quantity numeric, specialty text, call_kind text, followup_due_at timestamptz, followup_done_at timestamptz,
               followup_assignee text, related_ticket_id uuid, orbita_protocol text, orbita_registered_at timestamptz,
               sla_due_at timestamptz, resolved_at timestamptz, registered_during boolean, is_demo boolean,
               category_code text, reason_code text, is_clinical boolean)
language plpgsql stable security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform public.cx_require('connect.reports');
  if p_to < p_from or p_to - p_from > 400 then raise exception 'Período inválido (máximo de 400 dias).'; end if;
  return query
  select t.id, t.code, t.conversation_id, c.code, t.channel, t.created_at, t.created_by_name, t.shift, t.patient_id, t.patient_name,
         t.patient_registered, t.age_group, t.requester_name, t.category_label, t.reason_label, t.subcategory_label, t.detail_label,
         t.outcome_label, t.sector_name, t.priority, t.status, t.out_of_scope, t.out_of_scope_sector, t.item, t.quantity, t.specialty,
         t.call_kind, t.followup_due_at, t.followup_done_at, t.followup_assignee, t.related_ticket_id, t.orbita_protocol,
         t.orbita_registered_at, t.sla_due_at, t.resolved_at, t.registered_during, t.is_demo,
         cat.code, rea.code, cat.is_clinical
    from public.cx_tickets t
    join public.cx_conversations c on c.id = t.conversation_id
    left join public.cx_classifications cat on cat.id = t.category_id
    left join public.cx_classifications rea on rea.id = t.reason_id
   where t.deleted_at is null
     and t.created_at >= (p_from::timestamp at time zone 'America/Sao_Paulo')
     and t.created_at <  ((p_to + 1)::timestamp at time zone 'America/Sao_Paulo')
   order by t.created_at;
end $$;

create or replace function public.cx_report_conversations(p_from date, p_to date)
returns table (id uuid, code text, channel text, opened_at timestamptz, closed_at timestamptz, status text,
               closed_by_name text, shift text, patient_id uuid, age_group text, msgs_in int, msgs_out int,
               first_response_at timestamptz, tickets int, no_ticket_reason text, is_demo boolean)
language plpgsql stable security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform public.cx_require('connect.reports');
  if p_to < p_from or p_to - p_from > 400 then raise exception 'Período inválido (máximo de 400 dias).'; end if;
  return query
  select c.id, c.code, c.channel, c.opened_at, c.closed_at, c.status, c.closed_by_name, public.cx_shift_of(c.opened_at),
         c.patient_id, case when c.patient_id is null then 'NAO_INFORMADO'
                            else (select public.cx_age_group(p.birth_date, c.opened_at) from public.patients p where p.id = c.patient_id) end,
         (select count(*)::int from public.connect_wa_messages m where c.contact_key is not null and m.contact_key = c.contact_key
            and coalesce(m.sent_at, m.received_at) >= c.opened_at and coalesce(m.sent_at, m.received_at) <= coalesce(c.closed_at, now())),
         (select count(*)::int from public.connect_wa_outbound o where c.contact_key is not null and o.contact_key = c.contact_key
            and o.status <> 'FALHOU' and o.created_at >= c.opened_at and o.created_at <= coalesce(c.closed_at, now())),
         (select min(o.created_at) from public.connect_wa_outbound o where c.contact_key is not null and o.contact_key = c.contact_key
            and o.status <> 'FALHOU' and o.created_at >= c.opened_at),
         (select count(*)::int from public.cx_tickets t where t.conversation_id = c.id and t.deleted_at is null),
         c.no_ticket_reason, c.is_demo
    from public.cx_conversations c
   where c.opened_at >= (p_from::timestamp at time zone 'America/Sao_Paulo')
     and c.opened_at <  ((p_to + 1)::timestamp at time zone 'America/Sao_Paulo')
   order by c.opened_at;
end $$;

-- Histórico de tickets do paciente (jornada) — somente leitura
create or replace function public.cx_patient_tickets(p_patient uuid)
returns setof public.cx_tickets
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if not (public.has_cap('communication', 'connect.view') or public.care_can_see_patient(p_patient)) then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  return query select * from public.cx_tickets where patient_id = p_patient and deleted_at is null order by created_at desc limit 200;
end $$;

-- Pessoas que podem receber um retorno programado (atendimento/coordenação do CIA CONNECT)
create or replace function public.cx_team()
returns table (id uuid, full_name text)
language plpgsql stable security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform public.cx_require('connect.tabulate');
  return query
  select distinct p.id, p.full_name from public.profiles p
    join public.user_roles r on r.user_id = p.id and r.module_key = 'communication'
   where p.status = 'approved' and r.role in ('coord_atendimento','atendente')
   order by p.full_name;
end $$;

-- 15. Administração das classificações, scripts e frases (connect.manage) -----
create or replace function public.cx_admin_node_save(p jsonb)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare v public.cx_classifications; v_id uuid := nullif(p->>'id', '')::uuid; v_code text;
begin
  perform public.cx_require('connect.manage');
  v_code := upper(regexp_replace(coalesce(public.norm(coalesce(nullif(p->>'code', ''), p->>'label')), ''), '[^a-z0-9]+', '_', 'gi'));
  v_code := left(btrim(v_code, '_'), 60);
  if v_id is null then
    insert into public.cx_classifications (parent_id, kind, code, label, description, sort_order, sector_id, priority, sla_minutes,
        required_fields, extra_fields, template, linked_module, is_clinical, needs_validation)
    values (nullif(p->>'parent_id', '')::uuid, p->>'kind', v_code, btrim(p->>'label'), nullif(btrim(p->>'description'), ''),
        coalesce((p->>'sort_order')::int, (select coalesce(max(sort_order), 0) + 10 from public.cx_classifications
                   where parent_id is not distinct from nullif(p->>'parent_id', '')::uuid and kind = p->>'kind')),
        nullif(p->>'sector_id', '')::uuid, nullif(p->>'priority', ''), nullif(p->>'sla_minutes', '')::int,
        coalesce((select array_agg(x) from jsonb_array_elements_text(p->'required_fields') x), '{}'),
        coalesce((select array_agg(x) from jsonb_array_elements_text(p->'extra_fields') x), '{}'),
        nullif(btrim(p->>'template'), ''), nullif(p->>'linked_module', ''),
        coalesce((p->>'is_clinical')::boolean, false), coalesce((p->>'needs_validation')::boolean, false))
    returning * into v;
  else
    update public.cx_classifications set label = btrim(p->>'label'), description = nullif(btrim(p->>'description'), ''),
        sector_id = nullif(p->>'sector_id', '')::uuid, priority = nullif(p->>'priority', ''), sla_minutes = nullif(p->>'sla_minutes', '')::int,
        required_fields = coalesce((select array_agg(x) from jsonb_array_elements_text(p->'required_fields') x), '{}'),
        extra_fields = coalesce((select array_agg(x) from jsonb_array_elements_text(p->'extra_fields') x), '{}'),
        template = nullif(btrim(p->>'template'), ''), linked_module = nullif(p->>'linked_module', ''),
        is_clinical = coalesce((p->>'is_clinical')::boolean, is_clinical),
        needs_validation = coalesce((p->>'needs_validation')::boolean, needs_validation)
     where id = v_id returning * into v;
    if not found then raise exception 'Classificação não encontrada.'; end if;
  end if;
  insert into public.audit_logs (user_id, action, table_name, record_id, module_key, new_data)
  values (auth.uid(), case when v_id is null then 'CX_CLASSIFICACAO_CRIADA' else 'CX_CLASSIFICACAO_EDITADA' end,
          'cx_classifications', v.id::text, 'communication', jsonb_build_object('tipo', v.kind, 'nome', v.label));
  return to_jsonb(v);
end $$;

create or replace function public.cx_admin_node_active(p_id uuid, p_active boolean)
returns void language plpgsql security definer
set search_path = ''
as $$
begin
  perform public.cx_require('connect.manage');
  update public.cx_classifications set active = p_active where id = p_id;
  if not found then raise exception 'Classificação não encontrada.'; end if;
  insert into public.audit_logs (user_id, action, table_name, record_id, module_key, new_data)
  values (auth.uid(), 'CX_CLASSIFICACAO_' || case when p_active then 'ATIVADA' else 'DESATIVADA' end, 'cx_classifications', p_id::text, 'communication', '{}');
end $$;

create or replace function public.cx_admin_node_move(p_id uuid, p_dir int)
returns void language plpgsql security definer
set search_path = ''
as $$
declare v public.cx_classifications; v_other public.cx_classifications;
begin
  perform public.cx_require('connect.manage');
  select * into v from public.cx_classifications where id = p_id;
  if not found then raise exception 'Classificação não encontrada.'; end if;
  select * into v_other from public.cx_classifications
   where parent_id is not distinct from v.parent_id and kind = v.kind and id <> v.id
     and case when p_dir < 0 then (sort_order, label) < (v.sort_order, v.label) else (sort_order, label) > (v.sort_order, v.label) end
   order by case when p_dir < 0 then sort_order end desc, case when p_dir < 0 then label end desc,
            case when p_dir >= 0 then sort_order end, case when p_dir >= 0 then label end
   limit 1;
  if not found then return; end if;
  if v_other.sort_order = v.sort_order then
    update public.cx_classifications set sort_order = v.sort_order + case when p_dir < 0 then -1 else 1 end where id = v.id;
  else
    update public.cx_classifications set sort_order = v_other.sort_order where id = v.id;
    update public.cx_classifications set sort_order = v.sort_order where id = v_other.id;
  end if;
end $$;

-- Apagar de verdade só o que NUNCA foi usado e não tem filhos (o resto: desativar)
create or replace function public.cx_admin_node_delete(p_id uuid)
returns void language plpgsql security definer
set search_path = ''
as $$
begin
  perform public.cx_require('connect.manage');
  if exists (select 1 from public.cx_classifications where parent_id = p_id) then
    raise exception 'Esta classificação tem opções abaixo dela. Desative em vez de excluir.'; end if;
  if exists (select 1 from public.cx_tickets where p_id in (category_id, reason_id, subcategory_id, detail_id, outcome_id))
     or exists (select 1 from public.cx_conversations where no_ticket_reason_id = p_id) then
    raise exception 'Esta classificação já foi usada em registros. Desative para preservar o histórico.'; end if;
  delete from public.cx_classifications where id = p_id;
end $$;

create or replace function public.cx_admin_reply_save(p jsonb)
returns void language plpgsql security definer
set search_path = ''
as $$
begin
  perform public.cx_require('connect.manage');
  if nullif(p->>'id', '') is null then
    insert into public.cx_quick_replies (script_group, category_id, title, body, sort_order, active)
    values (p->>'script_group', nullif(p->>'category_id', '')::uuid, btrim(p->>'title'), btrim(p->>'body'),
            coalesce((p->>'sort_order')::int, 100), coalesce((p->>'active')::boolean, true));
  else
    update public.cx_quick_replies set script_group = p->>'script_group', category_id = nullif(p->>'category_id', '')::uuid,
           title = btrim(p->>'title'), body = btrim(p->>'body'), active = coalesce((p->>'active')::boolean, active),
           needs_validation = false, updated_at = now(), updated_by = auth.uid()
     where id = (p->>'id')::uuid;
  end if;
end $$;

create or replace function public.cx_admin_phrase_save(p jsonb)
returns void language plpgsql security definer
set search_path = ''
as $$
begin
  perform public.cx_require('connect.manage');
  if nullif(p->>'id', '') is null then
    insert into public.cx_forbidden_phrases (phrase, suggestion, active)
    values (btrim(p->>'phrase'), nullif(btrim(p->>'suggestion'), ''), coalesce((p->>'active')::boolean, true));
  else
    update public.cx_forbidden_phrases set phrase = btrim(p->>'phrase'), suggestion = nullif(btrim(p->>'suggestion'), ''),
           active = coalesce((p->>'active')::boolean, active), updated_at = now(), updated_by = auth.uid()
     where id = (p->>'id')::uuid;
  end if;
end $$;

create or replace function public.cx_admin_sector_save(p_name text)
returns uuid language plpgsql security definer
set search_path = ''
as $$
declare v uuid;
begin
  perform public.cx_require('connect.manage');
  insert into public.sectors (name) values (btrim(p_name))
  on conflict (lower(name)) do update set active = true
  returning id into v;
  return v;
end $$;


-- 16. Quem executa o quê ---------------------------------------------------
revoke execute on function
  public.cx_shift_of(timestamptz), public.cx_age_group(date, timestamptz), public.cx_require(text),
  public.cx_log(uuid, uuid, text, jsonb), public.cx_inbox(), public.cx_conversation_for(text),
  public.cx_conversation_new(text, text, text), public.cx_patient_search(text), public.cx_ticket_save(jsonb),
  public.cx_ticket_set_status(uuid, text, text), public.cx_ticket_followup_done(uuid, text), public.cx_ticket_set_orbita(uuid, text),
  public.cx_ticket_delete(uuid, text), public.cx_conversation_set_patient(uuid, uuid, text, text, text),
  public.cx_conversation_close(uuid, uuid, text), public.cx_conversation_reopen(uuid, text), public.cx_alerts(),
  public.cx_report_tickets(date, date), public.cx_report_conversations(date, date), public.cx_patient_tickets(uuid), public.cx_team(),
  public.cx_admin_node_save(jsonb), public.cx_admin_node_active(uuid, boolean), public.cx_admin_node_move(uuid, int),
  public.cx_admin_node_delete(uuid), public.cx_admin_reply_save(jsonb), public.cx_admin_phrase_save(jsonb), public.cx_admin_sector_save(text),
  public.cx_effective_config(uuid[])
from public, anon;
revoke execute on function public.cx_log(uuid, uuid, text, jsonb), public.cx_require(text) from authenticated;
grant execute on function
  public.cx_shift_of(timestamptz), public.cx_age_group(date, timestamptz), public.cx_inbox(), public.cx_conversation_for(text),
  public.cx_conversation_new(text, text, text), public.cx_patient_search(text), public.cx_ticket_save(jsonb),
  public.cx_ticket_set_status(uuid, text, text), public.cx_ticket_followup_done(uuid, text), public.cx_ticket_set_orbita(uuid, text),
  public.cx_ticket_delete(uuid, text), public.cx_conversation_set_patient(uuid, uuid, text, text, text),
  public.cx_conversation_close(uuid, uuid, text), public.cx_conversation_reopen(uuid, text), public.cx_alerts(),
  public.cx_report_tickets(date, date), public.cx_report_conversations(date, date), public.cx_patient_tickets(uuid), public.cx_team(),
  public.cx_admin_node_save(jsonb), public.cx_admin_node_active(uuid, boolean), public.cx_admin_node_move(uuid, int),
  public.cx_admin_node_delete(uuid), public.cx_admin_reply_save(jsonb), public.cx_admin_phrase_save(jsonb), public.cx_admin_sector_save(text),
  public.cx_effective_config(uuid[])
to authenticated;

-- =====================================================================
-- 17. CLASSIFICAÇÕES INICIAIS (editáveis na tela "Classificações de atendimento")
--     Reaproveitamento: grupos de registro do CIA CARE (care_events), métodos CVA/CVD do CIA LAB,
--     especialidades da equipe (care_team_members), setores existentes e módulos já cadastrados
--     (Remoções Hospitalares, Materiais e Recargas). Itens marcados "a validar" dependem da coordenação.
-- =====================================================================
create or replace function pg_temp.cx_seed(p_parent uuid, p_kind text, p_items text[], p_validate boolean default false)
returns void language plpgsql as $$
declare i int := 0; v text;
begin
  foreach v in array p_items loop
    i := i + 10;
    insert into public.cx_classifications (parent_id, kind, code, label, sort_order, needs_validation, created_by)
    values (p_parent, p_kind, left(btrim(upper(regexp_replace(translate(v, 'ÁÀÂÃÉÊÍÓÔÕÚÇáàâãéêíóôõúç', 'AAAAEEIOOOUCaaaaeeiooouc'), '[^A-Za-z0-9]+', '_', 'g')), '_'), 60),
            v, i, p_validate, null)
    on conflict do nothing;
  end loop;
end $$;

create or replace function pg_temp.cx_cat(p_code text) returns uuid language sql as $$
  select id from public.cx_classifications where kind = 'CATEGORIA' and code = p_code $$;
create or replace function pg_temp.cx_mot(p_cat text, p_code text) returns uuid language sql as $$
  select m.id from public.cx_classifications m join public.cx_classifications c on c.id = m.parent_id
   where c.kind = 'CATEGORIA' and c.code = p_cat and m.kind = 'MOTIVO' and m.code = p_code $$;

do $seed$
declare v_int uuid := (select id from public.sectors where lower(name) = 'intercorrência');
begin
  -- Idempotente: só acrescenta o que falta (não reativa o que a coordenação desativou nem altera nomes editados)

  -- Grupos definidos pela coordenação (ordem da lista) + grupos já existentes da tabulação
  insert into public.cx_classifications (kind, code, label, sort_order, priority, is_clinical, linked_module, legacy_ref,
                                         required_fields, extra_fields, needs_validation, sector_id) values
    ('CATEGORIA','CLINICA','Clínica',10,'ALTA',true,'palliative_care','care_events.INTERCORRENCIA','{paciente,desfecho}','{}',true,v_int),
    ('CATEGORIA','DISPOSITIVOS','Dispositivos',20,'ALTA',true,'palliative_care',null,'{paciente,desfecho}','{}',true,v_int),
    ('CATEGORIA','CURATIVOS','Avaliação e troca de curativos',30,'MEDIA',true,'palliative_care',null,'{paciente,desfecho}','{}',true,v_int),
    ('CATEGORIA','EQUIPAMENTOS','Equipamentos',40,'MEDIA',false,'equipment',null,'{paciente,detalhamento,desfecho}','{}',false,null),
    ('CATEGORIA','OXIGENOTERAPIA','Oxigenoterapia e recargas',50,'ALTA',false,'equipment',null,'{paciente,desfecho}','{}',false,null),
    ('CATEGORIA','MEDICAMENTOS','Medicamentos',60,'MEDIA',false,'materials',null,'{paciente,desfecho}','{item,quantidade}',false,null),
    ('CATEGORIA','MATERIAIS','Materiais',70,'MEDIA',false,'materials',null,'{paciente,desfecho}','{item,quantidade}',false,null),
    ('CATEGORIA','EXAMES_E_COLETAS','Exames e coletas',80,'MEDIA',false,'urine_collection','urine_collection_requests','{paciente,desfecho}','{referencia_externa}',false,null),
    ('CATEGORIA','REMOCOES','Remoções',90,'ALTA',false,'hospital_removals','rm_removals','{paciente,desfecho}','{referencia_externa}',false,null),
    ('CATEGORIA','APOIO_INTERCORRENCIA','Apoio Intercorrência',100,'MEDIA',false,null,null,'{desfecho}','{}',false,v_int),
    ('CATEGORIA','ESCALA_ASSISTENCIAL','Escala assistencial',110,'MEDIA',false,null,null,'{paciente,desfecho}','{especialidade}',false,null),
    ('CATEGORIA','ATUALIZACAO_ASSISTENCIAL','Atualização assistencial',120,'ALTA',false,'palliative_care',null,'{paciente,desfecho}','{}',false,null),
    ('CATEGORIA','DEMANDAS_ADMINISTRATIVAS','Demandas administrativas',130,'BAIXA',false,null,null,'{desfecho}','{}',false,null),
    ('CATEGORIA','VISITAS_ASSISTENCIAIS','Visitas assistenciais',140,'MEDIA',false,'palliative_care','care_events.VISITA','{paciente,especialidade,desfecho}','{}',false,null),
    ('CATEGORIA','ORIENTACOES','Orientações',150,'BAIXA',false,null,'care_events.ORIENTACAO','{desfecho}','{}',false,null),
    ('CATEGORIA','ATENDIMENTO_INDEVIDO','Atendimento indevido',160,'BAIXA',false,null,null,'{setor_responsavel}','{}',false,null),
    ('CATEGORIA','TELEFONIA','Telefonia',170,'MEDIA',false,null,'care_events.CONTATO_FAMILIAR','{tipo_ligacao}','{}',false,null),
    ('CATEGORIA','EXPERIENCIA_DO_PACIENTE','Experiência do paciente',180,'MEDIA',false,null,null,'{observacao}','{demanda_relacionada}',false,null)
  on conflict do nothing;
  -- Grupos da versão anterior substituídos pela nova estrutura: desativados (o histórico continua igual)
  update public.cx_classifications set active = false
   where active and ((kind = 'CATEGORIA' and parent_id is null and code in ('RECARGA','ATENDIMENTO_CLINICO','MATERIAIS_E_MEDICAMENTOS','ESCALA'))
      or (kind = 'DESFECHO' and code in ('RESOLVIDO_NO_ATENDIMENTO','ORIENTACAO_REALIZADA','ENCAMINHADO_AO_SETOR_RESPONSAVEL','AGUARDANDO_RETORNO','AGUARDANDO_OUTRO_SETOR','SEM_RESOLUCAO_NO_MOMENTO')));

  -- Clínica: grupos e detalhamentos RELATADOS pelo contato (não são diagnóstico nem conduta) — "A validar"
  perform pg_temp.cx_seed(pg_temp.cx_cat('CLINICA'), 'MOTIVO', array['Alterações respiratórias','Alterações neurológicas','Alterações cardiovasculares','Alterações gastrointestinais','Alterações geniturinárias','Alterações infecciosas','Alterações dermatológicas','Dor','Outros'], true);
  perform pg_temp.cx_seed(pg_temp.cx_mot('CLINICA','ALTERACOES_RESPIRATORIAS'), 'DETALHAMENTO', array['Falta de ar relatada','Tosse ou secreção','Queda de saturação relatada','Alteração no uso de oxigênio','Engasgo ou broncoaspiração relatada','Outros'], true);
  perform pg_temp.cx_seed(pg_temp.cx_mot('CLINICA','ALTERACOES_NEUROLOGICAS'), 'DETALHAMENTO', array['Sonolência ou rebaixamento relatado','Convulsão relatada','Agitação ou confusão','Queda','Outros'], true);
  perform pg_temp.cx_seed(pg_temp.cx_mot('CLINICA','ALTERACOES_CARDIOVASCULARES'), 'DETALHAMENTO', array['Alteração de pressão relatada','Alteração de batimentos relatada','Inchaço','Dor no peito relatada','Outros'], true);
  perform pg_temp.cx_seed(pg_temp.cx_mot('CLINICA','ALTERACOES_GASTROINTESTINAIS'), 'DETALHAMENTO', array['Vômitos','Diarreia','Intestino preso','Sangramento digestivo relatado','Barriga distendida','Recusa alimentar','Outros'], true);
  perform pg_temp.cx_seed(pg_temp.cx_mot('CLINICA','ALTERACOES_GENITURINARIAS'), 'DETALHAMENTO', array['Alteração na urina (cor, cheiro ou volume)','Dificuldade para urinar relatada','Sangue na urina relatado','Outros'], true);
  perform pg_temp.cx_seed(pg_temp.cx_mot('CLINICA','ALTERACOES_INFECCIOSAS'), 'DETALHAMENTO', array['Febre relatada','Secreção em ferida ou inserção','Outros'], true);
  perform pg_temp.cx_seed(pg_temp.cx_mot('CLINICA','ALTERACOES_DERMATOLOGICAS'), 'DETALHAMENTO', array['Lesão por pressão','Ferida ou lesão de pele','Coceira ou vermelhidão','Outros'], true);
  perform pg_temp.cx_seed(pg_temp.cx_mot('CLINICA','DOR'), 'DETALHAMENTO', array['Dor nova','Dor intensa relatada','Dor sem melhora com a medicação prescrita','Outros'], true);

  -- Dispositivos (o motivo é o dispositivo; o detalhamento, a ocorrência relatada)
  perform pg_temp.cx_seed(pg_temp.cx_cat('DISPOSITIVOS'), 'MOTIVO', array['GTT','TQT','CVD','CVA','Acesso venoso','Hipodermóclise'], true);
  perform pg_temp.cx_seed(pg_temp.cx_cat('DISPOSITIVOS'), 'DETALHAMENTO', array['Saída acidental','Obstrução','Vazamento','Sangramento no local','Sinais no local de inserção relatados','Troca ou reposição','Orientação de manuseio','Outros'], true);
  update public.cx_classifications set legacy_ref = 'urine_collection.collection_method'
   where kind = 'MOTIVO' and code in ('CVD','CVA') and parent_id = pg_temp.cx_cat('DISPOSITIVOS');

  perform pg_temp.cx_seed(pg_temp.cx_cat('CURATIVOS'), 'MOTIVO', array['Avaliação de curativo','Troca de curativo','Curativo descolado ou saturado','Falta de material para curativo','Orientação','Outros'], true);
  perform pg_temp.cx_seed(pg_temp.cx_cat('CURATIVOS'), 'DETALHAMENTO', array['Lesão por pressão','Ferida operatória','Úlcera','Inserção de dispositivo','Outros'], true);

  perform pg_temp.cx_seed(pg_temp.cx_cat('EQUIPAMENTOS'), 'MOTIVO', array['Solicitação','Troca','Manutenção','Não entregue','Atraso','Retirada','Orientação','Reincidência']);
  perform pg_temp.cx_seed(pg_temp.cx_cat('EQUIPAMENTOS'), 'DETALHAMENTO', array['Concentrador','Aspirador','Cama hospitalar','Ventilador mecânico','BIPAP','CPAP','Oxímetro','Bomba de infusão','Cadeira de rodas','Cadeira de banho','Colchão pneumático','Nebulizador','Outros']);

  perform pg_temp.cx_seed(pg_temp.cx_cat('OXIGENOTERAPIA'), 'MOTIVO', array['Solicitação de recarga','Previsão','Atraso','Recarga não realizada','Oxigênio próximo do fim','Problema no cilindro','Problema no concentrador','Orientação']);
  perform pg_temp.cx_seed(pg_temp.cx_cat('OXIGENOTERAPIA'), 'DETALHAMENTO', array['Cilindro','Concentrador','Oxigênio portátil','Outros']);

  perform pg_temp.cx_seed(pg_temp.cx_cat('MEDICAMENTOS'), 'MOTIVO', array['Não entregue','Entrega parcial','Acréscimo','Atraso','Divergência','Troca','Solicitação','Previsão','Orientação','Reincidência']);
  perform pg_temp.cx_seed(pg_temp.cx_cat('MATERIAIS'), 'MOTIVO', array['Não entregue','Entrega parcial','Acréscimo','Atraso','Divergência','Troca','Solicitação','Previsão','Orientação','Reincidência']);
  perform pg_temp.cx_seed(pg_temp.cx_cat('MATERIAIS'), 'DETALHAMENTO', array['Curativos','Sondas e cateteres','Dieta','Higiene','Outros']);

  perform pg_temp.cx_seed(pg_temp.cx_cat('EXAMES_E_COLETAS'), 'MOTIVO', array['Solicitação','Previsão','Atraso','Não realizado','Resultado','Recoleta','Ausência de material','Orientação']);
  perform pg_temp.cx_seed(pg_temp.cx_cat('EXAMES_E_COLETAS'), 'DETALHAMENTO', array['Urina (CVA)','Urina (CVD)','Sangue','Outros exames']);

  perform pg_temp.cx_seed(pg_temp.cx_cat('REMOCOES'), 'MOTIVO', array['Solicitação','Previsão','Atraso','Ida','Retorno','Internação','Cancelamento','Orientação','Desfecho']);

  perform pg_temp.cx_seed(pg_temp.cx_cat('APOIO_INTERCORRENCIA'), 'MOTIVO', array['Apoio à equipe assistencial','Contato com prestador','Contato com operadora','Contato com a família','Busca de informação','Outros']);

  perform pg_temp.cx_seed(pg_temp.cx_cat('ESCALA_ASSISTENCIAL'), 'MOTIVO', array['Paciente sem técnica','Atraso profissional','Falta profissional','Solicitação de cobertura','Troca de profissional','Previsão de chegada','Abandono de plantão relatado','Reclamação','Transferência sem sucesso']);

  perform pg_temp.cx_seed(pg_temp.cx_cat('ATUALIZACAO_ASSISTENCIAL'), 'MOTIVO', array['Óbito','Hospitalização','Alta hospitalar','Alta do Home Care']);

  perform pg_temp.cx_seed(pg_temp.cx_cat('DEMANDAS_ADMINISTRATIVAS'), 'MOTIVO', array['Documentação','Autorização da operadora','Agendamento','Cadastro','Faturamento','Outros']);

  perform pg_temp.cx_seed(pg_temp.cx_cat('VISITAS_ASSISTENCIAIS'), 'MOTIVO', array['Previsão','Atraso','Visita não realizada','Solicitação','Reagendamento','Cancelamento','Reclamação']);

  perform pg_temp.cx_seed(pg_temp.cx_cat('ORIENTACOES'), 'MOTIVO', array['Administrativa','Assistencial','Fluxo de atendimento','Equipamentos','Continuidade do cuidado','Cuidados paliativos','Informações gerais']);

  perform pg_temp.cx_seed(pg_temp.cx_cat('ATENDIMENTO_INDEVIDO'), 'MOTIVO', array['Assunto eletivo','Assunto de outro setor','Transferência sem sucesso','Canal incorreto','Demanda administrativa','Outros']);

  perform pg_temp.cx_seed(pg_temp.cx_cat('TELEFONIA'), 'MOTIVO', array['Contato ativo','Contato receptivo','Tentativa de contato','Retorno programado','Retorno realizado','Ligação interrompida','Transferência sem sucesso']);
  update public.cx_classifications set required_fields = '{retorno}' where id = pg_temp.cx_mot('TELEFONIA','RETORNO_PROGRAMADO');

  perform pg_temp.cx_seed(pg_temp.cx_cat('EXPERIENCIA_DO_PACIENTE'), 'MOTIVO', array['Reclamação','Elogio','Sugestão','Insatisfação','Reincidência','Acolhimento']);

  -- Desfechos (definidos pela coordenação; valem para todas as categorias)
  perform pg_temp.cx_seed(null, 'DESFECHO', array['Resolvido por orientação','Atendimento presencial','Atendimento médico','Remoção','Hospitalização','Alta hospitalar','Alta do Home Care','Óbito','Encaminhamento','Cancelamento','Recusa','Contato sem sucesso']);

  -- Encerramento sem ticket
  perform pg_temp.cx_seed(null, 'SEM_TICKET', array['Mensagem duplicada','Agradecimento ou encerramento cordial','Contato equivocado','Sem demanda','Teste interno','Outro']);
end $seed$;

-- Scripts (modelos para substituir pelos oficiais) e frases a evitar
insert into public.cx_quick_replies (script_group, title, body, sort_order, needs_validation, updated_by)
select g, t, b, s, true, null from (values
  ('ACOLHIMENTO','Saudação','Olá, {contato}! Aqui é {atendente}, da Solar Cuidados. Como posso ajudar?',10),
  ('IDENTIFICACAO','Identificar o paciente','Para eu localizar o cadastro, poderia me informar o nome completo do paciente e o seu vínculo com ele?',20),
  ('CONFIRMACAO_SEGURANCA','Confirmar segurança','Para sua segurança, confirma o nome completo e a data de nascimento do paciente?',30),
  ('DIRECIONAMENTO','Encaminhamento','Vou encaminhar sua solicitação ao setor responsável e retorno com uma posição.',40),
  ('OFERTA_PROTOCOLO','Oferecer protocolo','Seu atendimento foi registrado. Se quiser, posso informar o número do protocolo.',50),
  ('CONTINUIDADE','Continuidade do cuidado','Seguimos à disposição. Se houver qualquer mudança, é só nos chamar por aqui.',60)
) v(g, t, b, s)
where not exists (select 1 from public.cx_quick_replies);

-- A expressão vedada pela instituição não é gravada aqui: a regra é fixa no sistema (domain/tabulation.ts)
-- para que o termo nunca apareça em telas ou listas.
insert into public.cx_forbidden_phrases (phrase, suggestion, updated_by) values
  ('não é comigo', 'Explique para qual setor vai encaminhar e acompanhe o retorno.', null),
  ('não sei', 'Diga que vai verificar e informe quando dará o retorno.', null),
  ('não posso fazer nada', 'Informe o que pode ser feito e quem dará continuidade.', null)
on conflict do nothing;
