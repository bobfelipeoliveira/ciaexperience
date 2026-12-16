-- =====================================================================
-- 013 — CENTRAL INTEGRADA DA JORNADA DO PACIENTE
-- Execute DEPOIS de 001…012. Idempotente (pode rodar de novo sem problema).
-- NÃO apaga nem altera dados existentes. NÃO mexe no recebimento/envio do WhatsApp.
--
-- • Nomes dos módulos em português (Central de Atendimento, Acompanhamento Assistencial,
--   Exames e Coletas, Gestão de Remoções, Gestão de Materiais).
-- • Acionamentos independentes (enfermeiro, médico, remoção, telemedicina, laboratório…),
--   com previsão, retorno, realização, status e histórico.
-- • Gestão do atendimento: fila (setor), profissional responsável, transferência, prioridade
--   e notas internas (nunca enviadas ao contato).
-- • Gestão de Remoções (reaproveita o módulo "hospital_removals" já cadastrado): responsabilidade
--   pelo pagamento, previsões SEM sobrescrever (histórico), aceite, chegada, conclusão e desfecho.
-- • Registro do modo de preenchimento (manual × importação por copiar e colar) e do tempo gasto.
-- • Jornada do paciente consolidada (cada parte só aparece para quem tem permissão no módulo).
-- =====================================================================

-- 1. Nomes em português -------------------------------------------------
update public.modules set name = 'Exames e Coletas'            where key = 'urine_collection';
update public.modules set name = 'Acompanhamento Assistencial' where key = 'palliative_care';
update public.modules set name = 'Central de Atendimento'      where key = 'communication';
update public.modules set name = 'Gestão de Remoções', active = true,
       description = 'Remoções: solicitação, previsões com histórico, aceite, chegada, desfecho e indicadores SOLAR x OPS.'
 where key = 'hospital_removals';
update public.modules set name = 'Gestão de Materiais' where key = 'materials';
update public.modules set name = 'Educação Permanente' where key = 'training';
update public.modules set name = 'Indicadores e Relatórios (avançado)' where key = 'intelligence';

-- 2. Perfis e permissões da Gestão de Remoções --------------------------
insert into public.module_roles (module_key, role, label, description, sort_order) values
  ('hospital_removals', 'coord_remocoes',    'Coordenação de remoções', 'Registra, corrige, vê indicadores e administra.', 10),
  ('hospital_removals', 'operador_remocoes', 'Registro de remoções',    'Registra remoções, previsões e status.', 20),
  ('hospital_removals', 'leitor_remocoes',   'Consulta de remoções',    'Somente leitura.', 30)
on conflict do nothing;
insert into public.role_capabilities (module_key, role, capability)
select 'hospital_removals', r, c from (values
  ('coord_remocoes',    array['removals.view','removals.edit','removals.reports','removals.manage']),
  ('operador_remocoes', array['removals.view','removals.edit']),
  ('leitor_remocoes',   array['removals.view'])
) as v(r, caps), unnest(caps) as c
on conflict do nothing;
-- Quem já atende na Central de Atendimento recebe o perfil equivalente em Remoções (pode ser retirado na tela de usuários)
insert into public.user_roles (user_id, role, module_key)
select r.user_id, case r.role when 'coord_atendimento' then 'coord_remocoes' when 'atendente' then 'operador_remocoes' else 'leitor_remocoes' end,
       'hospital_removals'
  from public.user_roles r
 where r.module_key = 'communication' and r.role in ('coord_atendimento','atendente','leitor')
on conflict do nothing;

create or replace function public.rm_require(p_cap text)
returns void language plpgsql stable security definer
set search_path = ''
as $$
begin
  if not public.has_cap('hospital_removals', p_cap) then
    raise exception 'Sem permissão para esta ação na Gestão de Remoções.' using errcode = '42501';
  end if;
end $$;

-- 3. Histórico do atendimento: novas ações (atribuição, transferência, prioridade, nota, acionamento) ----
alter table public.cx_ticket_events drop constraint if exists cx_ticket_events_action_check;
alter table public.cx_ticket_events add constraint cx_ticket_events_action_check check (action in (
  'CRIADO','EDITADO','STATUS','ORBITA','EXCLUIDO','RETORNO_CONCLUIDO','ATENDIMENTO_ENCERRADO','ATENDIMENTO_REABERTO',
  'ATENDIMENTO_CRIADO','PACIENTE_VINCULADO','ATRIBUIDO','TRANSFERIDO','PRIORIDADE','NOTA','ACIONAMENTO','REMOCAO_VINCULADA'));

-- 4. Notas internas (NUNCA enviadas ao contato) ----------------------------
create table if not exists public.cx_conversation_notes (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.cx_conversations(id) on delete cascade,
  body            text not null check (char_length(btrim(body)) between 2 and 2000),
  author_id       uuid default auth.uid() references auth.users(id) on delete set null,
  author_name     text,
  created_at      timestamptz not null default now()
);
create index if not exists cxn_conv_idx on public.cx_conversation_notes (conversation_id, created_at);
alter table public.cx_conversation_notes enable row level security;
drop policy if exists cxn_select on public.cx_conversation_notes;
create policy cxn_select on public.cx_conversation_notes for select to authenticated using (public.has_cap('communication', 'connect.view'));
revoke insert, update, delete on public.cx_conversation_notes from authenticated, anon;
grant select on public.cx_conversation_notes to authenticated;

-- Assumir / distribuir (atendente assume para si; coordenação distribui para qualquer pessoa da equipe)
create or replace function public.cx_conversation_assign(p_conv uuid, p_user uuid default null)
returns void language plpgsql volatile security definer
set search_path = ''
as $$
declare v_conv public.cx_conversations; v_target uuid := coalesce(p_user, auth.uid()); v_name text;
begin
  perform public.cx_require('connect.tabulate');
  select * into v_conv from public.cx_conversations where id = p_conv for update;
  if v_conv.id is null then raise exception 'Atendimento não encontrado.'; end if;
  if v_conv.status <> 'ABERTA' then raise exception 'Atendimento encerrado.'; end if;
  if v_target <> auth.uid() and not public.has_cap('communication', 'connect.manage') then
    raise exception 'Somente a coordenação distribui atendimentos para outra pessoa.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.user_roles r join public.role_capabilities c on c.module_key = r.module_key and c.role = r.role
                  where r.user_id = v_target and r.module_key = 'communication' and c.capability = 'connect.tabulate') then
    raise exception 'A pessoa escolhida não faz atendimentos na Central.';
  end if;
  select full_name into v_name from public.profiles where id = v_target;
  update public.cx_conversations set assigned_to = v_target, assigned_name = v_name, assigned_at = now() where id = p_conv;
  insert into public.cx_ticket_events (conversation_id, action, detail, actor_name)
  values (p_conv, 'ATRIBUIDO', jsonb_build_object('de', v_conv.assigned_name, 'para', v_name), public.care_actor_name());
end $$;

create or replace function public.cx_conversation_release(p_conv uuid)
returns void language plpgsql volatile security definer
set search_path = ''
as $$
declare v_conv public.cx_conversations;
begin
  perform public.cx_require('connect.tabulate');
  select * into v_conv from public.cx_conversations where id = p_conv for update;
  if v_conv.id is null then raise exception 'Atendimento não encontrado.'; end if;
  if v_conv.assigned_to is distinct from auth.uid() and not public.has_cap('communication', 'connect.manage') then
    raise exception 'Somente quem assumiu ou a coordenação pode devolver à fila.' using errcode = '42501';
  end if;
  update public.cx_conversations set assigned_to = null, assigned_name = null, assigned_at = null where id = p_conv;
  insert into public.cx_ticket_events (conversation_id, action, detail, actor_name)
  values (p_conv, 'ATRIBUIDO', jsonb_build_object('de', v_conv.assigned_name, 'para', null), public.care_actor_name());
end $$;

-- Transferir para a fila de outro setor (exige justificativa; a pessoa responsável é liberada)
create or replace function public.cx_conversation_transfer(p_conv uuid, p_sector uuid, p_note text)
returns void language plpgsql volatile security definer
set search_path = ''
as $$
declare v_conv public.cx_conversations; v_from text; v_to text;
begin
  perform public.cx_require('connect.tabulate');
  if char_length(btrim(coalesce(p_note, ''))) < 3 then raise exception 'Informe o motivo da transferência.'; end if;
  select * into v_conv from public.cx_conversations where id = p_conv for update;
  if v_conv.id is null or v_conv.status <> 'ABERTA' then raise exception 'Atendimento não encontrado ou encerrado.'; end if;
  select name into v_to from public.sectors where id = p_sector and active;
  if v_to is null then raise exception 'Setor inválido.'; end if;
  select name into v_from from public.sectors where id = v_conv.queue_sector_id;
  update public.cx_conversations set queue_sector_id = p_sector, assigned_to = null, assigned_name = null, assigned_at = null where id = p_conv;
  insert into public.cx_ticket_events (conversation_id, action, detail, actor_name)
  values (p_conv, 'TRANSFERIDO', jsonb_build_object('de', v_from, 'para', v_to, 'motivo', left(btrim(p_note), 300)), public.care_actor_name());
end $$;

create or replace function public.cx_conversation_set_priority(p_conv uuid, p_priority text)
returns void language plpgsql volatile security definer
set search_path = ''
as $$
declare v_old text;
begin
  perform public.cx_require('connect.tabulate');
  if p_priority not in ('BAIXA','MEDIA','ALTA','URGENTE') then raise exception 'Prioridade inválida.'; end if;
  select priority into v_old from public.cx_conversations where id = p_conv and status = 'ABERTA' for update;
  if v_old is null then raise exception 'Atendimento não encontrado ou encerrado.'; end if;
  update public.cx_conversations set priority = p_priority where id = p_conv;
  insert into public.cx_ticket_events (conversation_id, action, detail, actor_name)
  values (p_conv, 'PRIORIDADE', jsonb_build_object('de', v_old, 'para', p_priority), public.care_actor_name());
end $$;

create or replace function public.cx_conversation_note_add(p_conv uuid, p_body text)
returns uuid language plpgsql volatile security definer
set search_path = ''
as $$
declare v_id uuid;
begin
  perform public.cx_require('connect.tabulate');
  if not exists (select 1 from public.cx_conversations where id = p_conv) then raise exception 'Atendimento não encontrado.'; end if;
  insert into public.cx_conversation_notes (conversation_id, body, author_name)
  values (p_conv, btrim(p_body), public.care_actor_name()) returning id into v_id;
  insert into public.cx_ticket_events (conversation_id, action, detail, actor_name)
  values (p_conv, 'NOTA', jsonb_build_object('nota', v_id), public.care_actor_name());
  return v_id;
end $$;

-- 5. Acionamentos ----------------------------------------------------------
create sequence if not exists public.cx_dispatch_seq;
create table if not exists public.cx_dispatches (
  id               uuid primary key default gen_random_uuid(),
  code             text not null unique default ('AC-' || lpad(nextval('public.cx_dispatch_seq')::text, 6, '0')),
  client_ref       uuid unique,
  conversation_id  uuid references public.cx_conversations(id) on delete set null,
  ticket_id        uuid references public.cx_tickets(id) on delete set null,
  patient_id       uuid references public.patients(id) on delete set null,
  patient_name     text check (char_length(patient_name) <= 200),
  kind             text not null check (kind in ('ENFERMEIRO_INTERNO','ENFERMEIRO_EXTERNO','MEDICO','REMOCAO','TELEMEDICINA',
                     'EQUIPAMENTOS','RECARGA','LABORATORIO','FARMACIA','MATERIAIS','COORDENACAO','OPERADORA')),
  responsible      text check (char_length(responsible) <= 150),      -- quem foi acionado (pessoa, prestador ou serviço)
  reason           text check (char_length(reason) <= 300),           -- motivo do acionamento
  triggered_at     timestamptz not null default now(),                -- horário do acionamento
  forecast_at      timestamptz,                                       -- previsão informada
  returned_at      timestamptz,                                       -- retorno do acionado
  done_at          timestamptz,                                       -- realização
  status           text not null default 'ACIONADO' check (status in ('ACIONADO','AGUARDANDO_RETORNO','EM_ANDAMENTO','REALIZADO','NAO_REALIZADO','CANCELADO')),
  note             text check (char_length(note) <= 2000),
  shift            text,
  entry_mode       text not null default 'MANUAL' check (entry_mode in ('MANUAL','IMPORTACAO')),
  source_text      text check (char_length(source_text) <= 8000),     -- texto colado (rastreabilidade)
  fill_seconds     int check (fill_seconds between 0 and 86400),
  is_demo          boolean not null default false,
  deleted_at       timestamptz,
  deleted_by       uuid references auth.users(id) on delete set null,
  delete_reason    text check (char_length(delete_reason) <= 300),
  created_at       timestamptz not null default now(),
  created_by       uuid default auth.uid() references auth.users(id) on delete set null,
  created_by_name  text,
  updated_at       timestamptz not null default now()
);
create index if not exists cxd_conv_idx on public.cx_dispatches (conversation_id);
create index if not exists cxd_patient_idx on public.cx_dispatches (patient_id);
create index if not exists cxd_time_idx on public.cx_dispatches (triggered_at);

create table if not exists public.cx_dispatch_events (
  id           bigint generated always as identity primary key,
  dispatch_id  uuid not null references public.cx_dispatches(id) on delete cascade,
  action       text not null check (action in ('CRIADO','EDITADO','ATUALIZADO','EXCLUIDO')),
  detail       jsonb not null default '{}',
  actor_id     uuid default auth.uid() references auth.users(id) on delete set null,
  actor_name   text,
  at           timestamptz not null default now()
);
create index if not exists cxde_idx on public.cx_dispatch_events (dispatch_id, at);

alter table public.cx_dispatches enable row level security;
alter table public.cx_dispatch_events enable row level security;
drop policy if exists cxd_select on public.cx_dispatches;
create policy cxd_select on public.cx_dispatches for select to authenticated using (public.has_cap('communication', 'connect.view'));
drop policy if exists cxde_select on public.cx_dispatch_events;
create policy cxde_select on public.cx_dispatch_events for select to authenticated using (public.has_cap('communication', 'connect.view'));
revoke insert, update, delete on public.cx_dispatches, public.cx_dispatch_events from authenticated, anon;
grant select on public.cx_dispatches, public.cx_dispatch_events to authenticated;

create or replace function public.cx_ts(p text)
returns timestamptz language sql stable
set search_path = ''
as $$ select nullif(btrim(coalesce(p, '')), '')::timestamptz $$;

-- Criar/editar acionamento (idempotente por client_ref)
create or replace function public.cx_dispatch_save(p jsonb)
returns jsonb language plpgsql volatile security definer
set search_path = ''
as $$
declare v_row public.cx_dispatches; v_id uuid := nullif(p->>'id', '')::uuid; v_conv public.cx_conversations;
        v_patient uuid := nullif(p->>'patient_id', '')::uuid; v_pname text; v_old jsonb;
begin
  perform public.cx_require('connect.tabulate');
  if v_id is null and nullif(p->>'client_ref', '') is not null then
    select * into v_row from public.cx_dispatches where client_ref = (p->>'client_ref')::uuid;
    if v_row.id is not null then return to_jsonb(v_row); end if;
  end if;
  if coalesce(p->>'kind', '') = '' then raise exception 'Selecione quem foi acionado.'; end if;
  if v_id is not null then
    -- Edição: o que não veio no formulário permanece (nunca apagar o vínculo com o paciente por omissão)
    select * into v_row from public.cx_dispatches where id = v_id and deleted_at is null;
    if v_row.id is null then raise exception 'Acionamento não encontrado.'; end if;
    if not (p ? 'patient_id') then v_patient := v_row.patient_id; end if;
    if not (p ? 'conversation_id') then p := p || jsonb_build_object('conversation_id', v_row.conversation_id); end if;
    if not (p ? 'patient_name') then p := p || jsonb_build_object('patient_name', v_row.patient_name); end if;
  end if;
  if nullif(p->>'conversation_id', '') is not null then
    select * into v_conv from public.cx_conversations where id = (p->>'conversation_id')::uuid;
    if v_conv.id is null then raise exception 'Atendimento não encontrado.'; end if;
    v_patient := coalesce(v_patient, v_conv.patient_id);
  end if;
  if v_patient is not null then
    select full_name into v_pname from public.patients where id = v_patient;
    if v_pname is null then raise exception 'Paciente não encontrado.'; end if;
  else
    v_pname := coalesce(nullif(btrim(p->>'patient_name'), ''), v_conv.patient_name_free);
  end if;
  if public.cx_ts(p->>'forecast_at') is not null and public.cx_ts(p->>'forecast_at') < coalesce(public.cx_ts(p->>'triggered_at'), now()) - interval '1 minute' then
    raise exception 'A previsão não pode ser anterior ao acionamento.';
  end if;
  if public.cx_ts(p->>'done_at') is not null and public.cx_ts(p->>'done_at') > now() + interval '5 minutes' then
    raise exception 'A realização não pode estar no futuro.';
  end if;
  if p->>'status' in ('REALIZADO') and public.cx_ts(p->>'done_at') is null then raise exception 'Informe o horário da realização.'; end if;

  if v_id is null then
    insert into public.cx_dispatches (client_ref, conversation_id, ticket_id, patient_id, patient_name, kind, responsible, reason,
      triggered_at, forecast_at, returned_at, done_at, status, note, shift, entry_mode, source_text, fill_seconds, created_by_name)
    values (nullif(p->>'client_ref', '')::uuid, v_conv.id, nullif(p->>'ticket_id', '')::uuid, v_patient, v_pname, p->>'kind',
      nullif(btrim(p->>'responsible'), ''), nullif(btrim(p->>'reason'), ''),
      coalesce(public.cx_ts(p->>'triggered_at'), now()), public.cx_ts(p->>'forecast_at'), public.cx_ts(p->>'returned_at'), public.cx_ts(p->>'done_at'),
      coalesce(nullif(p->>'status', ''), 'ACIONADO'), nullif(btrim(p->>'note'), ''),
      public.cx_shift_of(coalesce(public.cx_ts(p->>'triggered_at'), now())), coalesce(nullif(p->>'entry_mode', ''), 'MANUAL'),
      nullif(p->>'source_text', ''), nullif(p->>'fill_seconds', '')::int, public.care_actor_name())
    returning * into v_row;
    insert into public.cx_dispatch_events (dispatch_id, action, detail, actor_name) values (v_row.id, 'CRIADO', to_jsonb(v_row) - 'source_text', public.care_actor_name());
    if v_row.conversation_id is not null then
      insert into public.cx_ticket_events (conversation_id, action, detail, actor_name)
      values (v_row.conversation_id, 'ACIONAMENTO', jsonb_build_object('acionamento', v_row.code, 'tipo', v_row.kind), public.care_actor_name());
    end if;
  else
    select * into v_row from public.cx_dispatches where id = v_id and deleted_at is null for update;
    if v_row.id is null then raise exception 'Acionamento não encontrado.'; end if;
    v_old := to_jsonb(v_row);
    update public.cx_dispatches set kind = p->>'kind', responsible = nullif(btrim(p->>'responsible'), ''), reason = nullif(btrim(p->>'reason'), ''),
      patient_id = v_patient, patient_name = v_pname,
      triggered_at = coalesce(public.cx_ts(p->>'triggered_at'), triggered_at), forecast_at = public.cx_ts(p->>'forecast_at'),
      returned_at = public.cx_ts(p->>'returned_at'), done_at = public.cx_ts(p->>'done_at'),
      status = coalesce(nullif(p->>'status', ''), status), note = nullif(btrim(p->>'note'), ''), updated_at = now()
     where id = v_id returning * into v_row;
    insert into public.cx_dispatch_events (dispatch_id, action, detail, actor_name)
    select v_row.id, 'EDITADO', coalesce(jsonb_object_agg(k, jsonb_build_object('de', v_old->k, 'para', to_jsonb(v_row)->k)), '{}'), public.care_actor_name()
      from jsonb_object_keys(to_jsonb(v_row)) k
     where k not in ('updated_at') and (v_old->k) is distinct from (to_jsonb(v_row)->k);
  end if;
  return to_jsonb(v_row);
end $$;

create or replace function public.cx_dispatch_delete(p_id uuid, p_reason text)
returns void language plpgsql volatile security definer
set search_path = ''
as $$
declare v_row public.cx_dispatches;
begin
  perform public.cx_require('connect.tabulate');
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Informe o motivo da exclusão.'; end if;
  select * into v_row from public.cx_dispatches where id = p_id and deleted_at is null for update;
  if v_row.id is null then raise exception 'Acionamento não encontrado.'; end if;
  if v_row.created_by is distinct from auth.uid() and not public.has_cap('communication', 'connect.manage') then
    raise exception 'Somente quem registrou ou a coordenação pode excluir.' using errcode = '42501';
  end if;
  update public.cx_dispatches set deleted_at = now(), deleted_by = auth.uid(), delete_reason = btrim(p_reason) where id = p_id;
  insert into public.cx_dispatch_events (dispatch_id, action, detail, actor_name)
  values (p_id, 'EXCLUIDO', jsonb_build_object('motivo', btrim(p_reason)), public.care_actor_name());
end $$;

create or replace function public.cx_report_dispatches(p_from date, p_to date)
returns setof public.cx_dispatches language plpgsql stable security definer
set search_path = ''
as $$
begin
  perform public.cx_require('connect.reports');
  if p_to - p_from > 400 then raise exception 'Período máximo: 400 dias.'; end if;
  return query select d.* from public.cx_dispatches d
   where d.deleted_at is null
     and (d.triggered_at at time zone 'America/Sao_Paulo')::date between p_from and p_to
   order by d.triggered_at;
end $$;

-- 6. Gestão de Remoções ----------------------------------------------------
create sequence if not exists public.rm_removal_seq;
create table if not exists public.rm_removals (
  id                     uuid primary key default gen_random_uuid(),
  code                   text not null unique default ('RM-' || lpad(nextval('public.rm_removal_seq')::text, 6, '0')),
  client_ref             uuid unique,
  conversation_id        uuid references public.cx_conversations(id) on delete set null,
  ticket_id              uuid references public.cx_tickets(id) on delete set null,
  patient_id             uuid references public.patients(id) on delete set null,
  patient_name           text not null check (char_length(btrim(patient_name)) between 2 and 200),
  -- Linha 1 do formulário: SOMENTE INTERNO (nunca vai no e-mail)
  payment_responsibility text not null check (payment_responsibility in ('SOLAR','OPS','A_DEFINIR')),
  health_plan            text check (char_length(health_plan) <= 120),     -- operadora
  provider               text check (char_length(provider) <= 120),        -- prestador
  ambulance_type         text check (char_length(ambulance_type) <= 150),
  removal_type           text not null check (removal_type in ('APH','ELETIVO','OBITO')),
  direction              text check (direction in ('IDA','VOLTA','IDA_E_VOLTA')),
  scheduled_at           timestamptz,                                       -- "Data da Remoção" do e-mail
  origin                 text check (char_length(origin) <= 500),
  origin_city            text check (char_length(origin_city) <= 120),      -- município (comparativos)
  destination            text check (char_length(destination) <= 500),
  notes                  text check (char_length(notes) <= 2000),
  requester_name         text check (char_length(requester_name) <= 150),   -- quem assinou a solicitação
  requested_at           timestamptz not null default now(),                -- horário da solicitação
  accepted_at            timestamptz,
  first_forecast_at      timestamptz,
  current_forecast_at    timestamptz,
  forecast_count         int not null default 0,
  arrived_at             timestamptz,                                       -- chegada efetiva
  completed_at           timestamptz,
  status                 text not null default 'SOLICITADA' check (status in ('SOLICITADA','ACEITA','A_CAMINHO','NO_LOCAL','CONCLUIDA','CANCELADA')),
  outcome                text check (outcome in ('REALIZADA','HOSPITALIZACAO','RETORNO_AO_DOMICILIO','OBITO','CANCELADA_PELA_FAMILIA',
                           'CANCELADA_PELA_EQUIPE','CANCELADA_PELO_PRESTADOR','CANCELADA_PELA_OPERADORA','RECUSA','OUTRO')),
  outcome_note           text check (char_length(outcome_note) <= 1000),
  shift                  text,
  entry_mode             text not null default 'MANUAL' check (entry_mode in ('MANUAL','IMPORTACAO')),
  source_text            text check (char_length(source_text) <= 8000),
  fill_seconds           int check (fill_seconds between 0 and 86400),
  is_demo                boolean not null default false,
  deleted_at             timestamptz,
  deleted_by             uuid references auth.users(id) on delete set null,
  delete_reason          text check (char_length(delete_reason) <= 300),
  created_at             timestamptz not null default now(),
  created_by             uuid default auth.uid() references auth.users(id) on delete set null,
  created_by_name        text,
  updated_at             timestamptz not null default now(),
  constraint rm_times_ok check ((accepted_at is null or accepted_at >= requested_at - interval '1 minute')
                            and (arrived_at is null or arrived_at >= requested_at - interval '1 minute')
                            and (completed_at is null or arrived_at is null or completed_at >= arrived_at)),
  constraint rm_cancel_ok check (status <> 'CANCELADA' or outcome is not null)
);
create index if not exists rm_req_idx on public.rm_removals (requested_at);
create index if not exists rm_patient_idx on public.rm_removals (patient_id);
create index if not exists rm_conv_idx on public.rm_removals (conversation_id);

-- Previsões: SOMENTE ACRESCENTAR (nunca sobrescrever)
create table if not exists public.rm_forecasts (
  id               bigint generated always as identity primary key,
  removal_id       uuid not null references public.rm_removals(id) on delete restrict,
  seq              int not null,
  forecast_at      timestamptz not null,
  informed_minutes int check (informed_minutes between 1 and 2880),     -- quando informada em minutos
  informed_at      timestamptz not null default now(),
  informed_by      uuid default auth.uid() references auth.users(id) on delete set null,
  informed_name    text,
  justification    text check (char_length(justification) <= 500),
  unique (removal_id, seq),
  constraint rmf_just_ok check (seq = 1 or char_length(btrim(coalesce(justification, ''))) >= 3)
);
create or replace function public.rm_forecasts_append_only()
returns trigger language plpgsql
set search_path = ''
as $$ begin raise exception 'Previsões não podem ser alteradas nem apagadas: registre uma nova previsão com justificativa.'; end $$;
drop trigger if exists rm_forecasts_no_change on public.rm_forecasts;
create trigger rm_forecasts_no_change before update or delete on public.rm_forecasts
  for each row execute function public.rm_forecasts_append_only();

create table if not exists public.rm_events (
  id          bigint generated always as identity primary key,
  removal_id  uuid not null references public.rm_removals(id) on delete cascade,
  action      text not null check (action in ('CRIADA','EDITADA','PREVISAO','STATUS','VINCULADA','EXCLUIDA','EMAIL_COPIADO')),
  detail      jsonb not null default '{}',
  actor_id    uuid default auth.uid() references auth.users(id) on delete set null,
  actor_name  text,
  at          timestamptz not null default now()
);
create index if not exists rme_idx on public.rm_events (removal_id, at);

alter table public.rm_removals enable row level security;
alter table public.rm_forecasts enable row level security;
alter table public.rm_events enable row level security;
drop policy if exists rm_select on public.rm_removals;
create policy rm_select on public.rm_removals for select to authenticated using (public.has_cap('hospital_removals', 'removals.view'));
drop policy if exists rmf_select on public.rm_forecasts;
create policy rmf_select on public.rm_forecasts for select to authenticated using (public.has_cap('hospital_removals', 'removals.view'));
drop policy if exists rme_select on public.rm_events;
create policy rme_select on public.rm_events for select to authenticated using (public.has_cap('hospital_removals', 'removals.view'));
revoke insert, update, delete on public.rm_removals, public.rm_forecasts, public.rm_events from authenticated, anon;
grant select on public.rm_removals, public.rm_forecasts, public.rm_events to authenticated;

-- Possíveis duplicidades: mesmo paciente (cadastro ou nome) no mesmo dia, não cancelada
create or replace function public.rm_duplicates(p_patient uuid, p_name text, p_when timestamptz, p_exclude uuid default null)
returns table (id uuid, code text, patient_name text, requested_at timestamptz, scheduled_at timestamptz, status text)
language plpgsql stable security definer
set search_path = ''
as $$
begin
  perform public.rm_require('removals.view');
  return query
  select r.id, r.code, r.patient_name, r.requested_at, r.scheduled_at, r.status
    from public.rm_removals r
   where r.deleted_at is null and r.status <> 'CANCELADA' and r.id is distinct from p_exclude
     and ((p_patient is not null and r.patient_id = p_patient) or public.norm(r.patient_name) = public.norm(coalesce(p_name, '')))
     and abs(extract(epoch from coalesce(r.scheduled_at, r.requested_at) - coalesce(p_when, now()))) < 86400
   order by r.requested_at desc limit 5;
end $$;

-- Registrar previsão (minutos OU horário exato); a primeira não exige justificativa, as demais sim
create or replace function public.rm_add_forecast(p_id uuid, p_minutes int, p_at timestamptz, p_justification text default null)
returns jsonb language plpgsql volatile security definer
set search_path = ''
as $$
declare v_row public.rm_removals; v_at timestamptz; v_seq int;
begin
  perform public.rm_require('removals.edit');
  select * into v_row from public.rm_removals where id = p_id and deleted_at is null for update;
  if v_row.id is null then raise exception 'Remoção não encontrada.'; end if;
  if v_row.status in ('CONCLUIDA','CANCELADA') then raise exception 'Remoção finalizada: não recebe nova previsão.'; end if;
  if (p_minutes is null) = (p_at is null) then raise exception 'Informe a previsão em minutos OU o horário exato.'; end if;
  v_at := coalesce(p_at, now() + make_interval(mins => p_minutes));
  if v_at < now() - interval '2 hours' then raise exception 'Previsão no passado: confira o horário.'; end if;
  v_seq := v_row.forecast_count + 1;
  if v_seq > 1 and char_length(btrim(coalesce(p_justification, ''))) < 3 then
    raise exception 'Nova previsão: informe a justificativa (a anterior fica guardada no histórico).';
  end if;
  insert into public.rm_forecasts (removal_id, seq, forecast_at, informed_minutes, informed_name, justification)
  values (p_id, v_seq, v_at, p_minutes, public.care_actor_name(), nullif(btrim(p_justification), ''));
  update public.rm_removals set first_forecast_at = coalesce(first_forecast_at, v_at), current_forecast_at = v_at,
         forecast_count = v_seq, updated_at = now() where id = p_id returning * into v_row;
  insert into public.rm_events (removal_id, action, detail, actor_name)
  values (p_id, 'PREVISAO', jsonb_build_object('seq', v_seq, 'previsao', v_at, 'minutos', p_minutes, 'justificativa', p_justification), public.care_actor_name());
  return to_jsonb(v_row) - 'source_text';
end $$;

-- Criar/editar remoção (edição NÃO mexe nas previsões nem no status)
create or replace function public.rm_save(p jsonb)
returns jsonb language plpgsql volatile security definer
set search_path = ''
as $$
declare v_row public.rm_removals; v_id uuid := nullif(p->>'id', '')::uuid; v_patient uuid := nullif(p->>'patient_id', '')::uuid;
        v_pname text; v_old jsonb; v_req timestamptz := coalesce(public.cx_ts(p->>'requested_at'), now()); v_dup int;
begin
  perform public.rm_require('removals.edit');
  if v_id is null and nullif(p->>'client_ref', '') is not null then
    select * into v_row from public.rm_removals where client_ref = (p->>'client_ref')::uuid;
    if v_row.id is not null then return to_jsonb(v_row) - 'source_text'; end if;
  end if;
  if coalesce(p->>'payment_responsibility', '') not in ('SOLAR','OPS','A_DEFINIR') then
    raise exception 'Informe a RESPONSABILIDADE PELO PAGAMENTO (SOLAR, OPS ou A DEFINIR).';
  end if;
  if coalesce(p->>'removal_type', '') not in ('APH','ELETIVO','OBITO') then raise exception 'Informe o tipo de remoção (APH, ELETIVO ou ÓBITO).'; end if;
  if v_patient is not null then
    select full_name into v_pname from public.patients where id = v_patient;
    if v_pname is null then raise exception 'Paciente não encontrado.'; end if;
  else
    v_pname := nullif(btrim(p->>'patient_name'), '');
  end if;
  if v_pname is null then raise exception 'Informe o paciente.'; end if;
  if v_req > now() + interval '5 minutes' then raise exception 'O horário da solicitação não pode estar no futuro.'; end if;

  if v_id is null then
    select count(*) into v_dup from public.rm_duplicates(v_patient, v_pname, coalesce(public.cx_ts(p->>'scheduled_at'), v_req));
    if v_dup > 0 and coalesce((p->>'confirm_duplicate')::boolean, false) is not true then
      raise exception 'Possível duplicidade: já existe remoção deste paciente no mesmo dia. Confira ou confirme o registro.' using errcode = 'P0001', hint = 'DUPLICIDADE';
    end if;
    insert into public.rm_removals (client_ref, conversation_id, ticket_id, patient_id, patient_name, payment_responsibility, health_plan,
      provider, ambulance_type, removal_type, direction, scheduled_at, origin, origin_city, destination, notes, requester_name, requested_at,
      shift, entry_mode, source_text, fill_seconds, created_by_name)
    values (nullif(p->>'client_ref', '')::uuid, nullif(p->>'conversation_id', '')::uuid, nullif(p->>'ticket_id', '')::uuid, v_patient, v_pname,
      p->>'payment_responsibility', nullif(btrim(p->>'health_plan'), ''), nullif(btrim(p->>'provider'), ''), nullif(btrim(p->>'ambulance_type'), ''),
      p->>'removal_type', nullif(p->>'direction', ''), public.cx_ts(p->>'scheduled_at'), nullif(btrim(p->>'origin'), ''),
      nullif(btrim(p->>'origin_city'), ''), nullif(btrim(p->>'destination'), ''), nullif(btrim(p->>'notes'), ''),
      nullif(btrim(p->>'requester_name'), ''), v_req, public.cx_shift_of(v_req), coalesce(nullif(p->>'entry_mode', ''), 'MANUAL'),
      nullif(p->>'source_text', ''), nullif(p->>'fill_seconds', '')::int, public.care_actor_name())
    returning * into v_row;
    insert into public.rm_events (removal_id, action, detail, actor_name)
    values (v_row.id, 'CRIADA', to_jsonb(v_row) - 'source_text', public.care_actor_name());
    if nullif(p->>'forecast_minutes', '') is not null or nullif(p->>'forecast_at', '') is not null then
      perform public.rm_add_forecast(v_row.id, nullif(p->>'forecast_minutes', '')::int, public.cx_ts(p->>'forecast_at'), null);
    end if;
    if v_row.conversation_id is not null then
      insert into public.cx_ticket_events (conversation_id, action, detail, actor_name)
      values (v_row.conversation_id, 'REMOCAO_VINCULADA', jsonb_build_object('remocao', v_row.code), public.care_actor_name());
    end if;
  else
    select * into v_row from public.rm_removals where id = v_id and deleted_at is null for update;
    if v_row.id is null then raise exception 'Remoção não encontrada.'; end if;
    v_old := to_jsonb(v_row);
    update public.rm_removals set patient_id = v_patient, patient_name = v_pname, payment_responsibility = p->>'payment_responsibility',
      health_plan = nullif(btrim(p->>'health_plan'), ''), provider = nullif(btrim(p->>'provider'), ''),
      ambulance_type = nullif(btrim(p->>'ambulance_type'), ''), removal_type = p->>'removal_type', direction = nullif(p->>'direction', ''),
      scheduled_at = public.cx_ts(p->>'scheduled_at'), origin = nullif(btrim(p->>'origin'), ''), origin_city = nullif(btrim(p->>'origin_city'), ''),
      destination = nullif(btrim(p->>'destination'), ''), notes = nullif(btrim(p->>'notes'), ''),
      requester_name = nullif(btrim(p->>'requester_name'), ''), requested_at = v_req, shift = public.cx_shift_of(v_req), updated_at = now()
     where id = v_id returning * into v_row;
    insert into public.rm_events (removal_id, action, detail, actor_name)
    select v_row.id, 'EDITADA', coalesce(jsonb_object_agg(k, jsonb_build_object('de', v_old->k, 'para', to_jsonb(v_row)->k)), '{}'), public.care_actor_name()
      from jsonb_object_keys(to_jsonb(v_row)) k
     where k not in ('updated_at','source_text') and (v_old->k) is distinct from (to_jsonb(v_row)->k);
  end if;
  return to_jsonb(v_row) - 'source_text';
end $$;

-- Status com horário (aceite, a caminho, chegada, conclusão, cancelamento) e desfecho
create or replace function public.rm_set_status(p_id uuid, p_status text, p_at timestamptz default null, p_outcome text default null, p_note text default null)
returns jsonb language plpgsql volatile security definer
set search_path = ''
as $$
declare v_row public.rm_removals; v_at timestamptz := coalesce(p_at, now());
begin
  perform public.rm_require('removals.edit');
  select * into v_row from public.rm_removals where id = p_id and deleted_at is null for update;
  if v_row.id is null then raise exception 'Remoção não encontrada.'; end if;
  if v_row.status in ('CONCLUIDA','CANCELADA') and not public.has_cap('hospital_removals', 'removals.manage') then
    raise exception 'Remoção finalizada: somente a coordenação corrige.' using errcode = '42501';
  end if;
  if p_status not in ('SOLICITADA','ACEITA','A_CAMINHO','NO_LOCAL','CONCLUIDA','CANCELADA') then raise exception 'Status inválido.'; end if;
  if v_at > now() + interval '5 minutes' then raise exception 'O horário não pode estar no futuro.'; end if;
  if v_at < v_row.requested_at - interval '1 minute' then raise exception 'O horário não pode ser anterior à solicitação.'; end if;
  if p_status = 'CANCELADA' and (p_outcome is null or p_outcome not like 'CANCELADA%' and p_outcome not in ('RECUSA','OBITO','OUTRO')) then
    raise exception 'Cancelamento: informe quem cancelou (família, equipe, prestador ou operadora), recusa, óbito ou outro.';
  end if;
  if p_status = 'CONCLUIDA' and p_outcome is null then raise exception 'Conclusão: informe o desfecho.'; end if;
  update public.rm_removals set
    status = p_status,
    accepted_at  = case when p_status in ('ACEITA','A_CAMINHO','NO_LOCAL','CONCLUIDA') then coalesce(accepted_at, case when p_status = 'ACEITA' then v_at end) else accepted_at end,
    arrived_at   = case when p_status in ('NO_LOCAL','CONCLUIDA') then coalesce(arrived_at, case when p_status = 'NO_LOCAL' then v_at end) else arrived_at end,
    completed_at = case when p_status = 'CONCLUIDA' then v_at else completed_at end,
    outcome = coalesce(p_outcome, outcome), outcome_note = coalesce(nullif(btrim(p_note), ''), outcome_note), updated_at = now()
   where id = p_id returning * into v_row;
  insert into public.rm_events (removal_id, action, detail, actor_name)
  values (p_id, 'STATUS', jsonb_build_object('status', p_status, 'horario', v_at, 'desfecho', p_outcome, 'nota', p_note), public.care_actor_name());
  return to_jsonb(v_row) - 'source_text';
end $$;

-- Corrigir um horário já registrado (aceite/chegada/conclusão) — fica no histórico
create or replace function public.rm_set_time(p_id uuid, p_field text, p_at timestamptz, p_reason text)
returns void language plpgsql volatile security definer
set search_path = ''
as $$
declare v_old timestamptz; v_row public.rm_removals;
begin
  perform public.rm_require('removals.edit');
  if p_field not in ('accepted_at','arrived_at','completed_at') then raise exception 'Campo inválido.'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Informe o motivo da correção.'; end if;
  select * into v_row from public.rm_removals where id = p_id and deleted_at is null for update;
  if v_row.id is null then raise exception 'Remoção não encontrada.'; end if;
  if v_row.status in ('CONCLUIDA','CANCELADA') and not public.has_cap('hospital_removals', 'removals.manage') then
    raise exception 'Remoção finalizada: somente a coordenação corrige horários.' using errcode = '42501';
  end if;
  if p_at is null or p_at > now() + interval '5 minutes' then raise exception 'Informe um horário válido (não pode estar no futuro).'; end if;
  execute format('select %I from public.rm_removals where id = $1 and deleted_at is null', p_field) into v_old using p_id;
  execute format('update public.rm_removals set %I = $1, updated_at = now() where id = $2', p_field) using p_at, p_id;
  insert into public.rm_events (removal_id, action, detail, actor_name)
  values (p_id, 'EDITADA', jsonb_build_object(p_field, jsonb_build_object('de', v_old, 'para', p_at), 'motivo', btrim(p_reason)), public.care_actor_name());
end $$;

create or replace function public.rm_link(p_id uuid, p_conv uuid, p_ticket uuid default null)
returns void language plpgsql volatile security definer
set search_path = ''
as $$
declare v_code text;
begin
  perform public.rm_require('removals.edit');
  if p_conv is not null and not exists (select 1 from public.cx_conversations where id = p_conv) then raise exception 'Atendimento não encontrado.'; end if;
  update public.rm_removals set conversation_id = coalesce(p_conv, conversation_id), ticket_id = coalesce(p_ticket, ticket_id), updated_at = now()
   where id = p_id and deleted_at is null returning code into v_code;
  if v_code is null then raise exception 'Remoção não encontrada.'; end if;
  insert into public.rm_events (removal_id, action, detail, actor_name)
  values (p_id, 'VINCULADA', jsonb_build_object('atendimento', p_conv, 'ticket', p_ticket), public.care_actor_name());
  if p_conv is not null then
    insert into public.cx_ticket_events (conversation_id, action, detail, actor_name)
    values (p_conv, 'REMOCAO_VINCULADA', jsonb_build_object('remocao', v_code), public.care_actor_name());
  end if;
end $$;

create or replace function public.rm_delete(p_id uuid, p_reason text)
returns void language plpgsql volatile security definer
set search_path = ''
as $$
begin
  perform public.rm_require('removals.manage');
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Informe o motivo da exclusão.'; end if;
  update public.rm_removals set deleted_at = now(), deleted_by = auth.uid(), delete_reason = btrim(p_reason) where id = p_id and deleted_at is null;
  if not found then raise exception 'Remoção não encontrada.'; end if;
  insert into public.rm_events (removal_id, action, detail, actor_name) values (p_id, 'EXCLUIDA', jsonb_build_object('motivo', btrim(p_reason)), public.care_actor_name());
end $$;

create or replace function public.rm_log_email(p_id uuid)
returns void language plpgsql volatile security definer
set search_path = ''
as $$
begin
  perform public.rm_require('removals.view');
  insert into public.rm_events (removal_id, action, actor_name) values (p_id, 'EMAIL_COPIADO', public.care_actor_name());
end $$;

-- Linhas do painel (as mesmas alimentam gráficos e detalhamento). Tempos em minutos.
-- Referência da espera: solicitação; no ELETIVO com data marcada, a data marcada.
create or replace function public.rm_report(p_from date, p_to date)
returns table (id uuid, code text, patient_name text, payment_responsibility text, health_plan text, provider text, ambulance_type text,
               removal_type text, direction text, origin_city text, shift text, status text, outcome text, requested_at timestamptz,
               scheduled_at timestamptz, accepted_at timestamptz, arrived_at timestamptz, completed_at timestamptz,
               first_forecast_at timestamptz, current_forecast_at timestamptz, forecast_count int, entry_mode text, fill_seconds int,
               wait_min numeric, accept_min numeric, arrival_min numeric, delay_first_min numeric,
               met_first boolean, met_last boolean, is_demo boolean, created_by_name text)
language plpgsql stable security definer
set search_path = ''
as $$
begin
  perform public.rm_require('removals.reports');
  if p_to - p_from > 400 then raise exception 'Período máximo: 400 dias.'; end if;
  return query
  select r.id, r.code, r.patient_name, r.payment_responsibility, r.health_plan, r.provider, r.ambulance_type, r.removal_type, r.direction,
         r.origin_city, r.shift, r.status, r.outcome, r.requested_at, r.scheduled_at, r.accepted_at, r.arrived_at, r.completed_at,
         r.first_forecast_at, r.current_forecast_at, r.forecast_count, r.entry_mode, r.fill_seconds,
         round((extract(epoch from r.arrived_at - case when r.removal_type = 'ELETIVO' and r.scheduled_at > r.requested_at then r.scheduled_at else r.requested_at end) / 60)::numeric, 1),
         round((extract(epoch from r.accepted_at - r.requested_at) / 60)::numeric, 1),
         round((extract(epoch from r.arrived_at - r.requested_at) / 60)::numeric, 1),
         round((extract(epoch from r.arrived_at - r.first_forecast_at) / 60)::numeric, 1),
         case when r.arrived_at is null or r.first_forecast_at is null then null else r.arrived_at <= r.first_forecast_at end,
         case when r.arrived_at is null or r.current_forecast_at is null then null else r.arrived_at <= r.current_forecast_at end,
         r.is_demo, r.created_by_name
    from public.rm_removals r
   where r.deleted_at is null and (r.requested_at at time zone 'America/Sao_Paulo')::date between p_from and p_to
   order by r.requested_at;
end $$;

-- 7. Produtividade: modo de registro (manual × copiar e colar) e tempo de preenchimento ----
create table if not exists public.app_entry_logs (
  id              bigint generated always as identity primary key,
  service         text not null check (service ~ '^[A-Z_]{3,40}$'),   -- REMOCAO, ACIONAMENTO, TICKET, COLETA…
  record_id       uuid,
  entry_mode      text not null check (entry_mode in ('MANUAL','IMPORTACAO')),
  fill_seconds    int not null check (fill_seconds between 0 and 86400),
  fields_detected int check (fields_detected between 0 and 200),       -- campos preenchidos pela importação
  fields_missing  int check (fields_missing between 0 and 200),        -- obrigatórios não encontrados no texto
  user_id         uuid default auth.uid() references auth.users(id) on delete set null,
  user_name       text,
  created_at      timestamptz not null default now()
);
create index if not exists ael_idx on public.app_entry_logs (created_at, service);
alter table public.app_entry_logs enable row level security;
revoke insert, update, delete, select on public.app_entry_logs from authenticated, anon;

create or replace function public.app_log_entry(p_service text, p_record uuid, p_mode text, p_seconds int, p_detected int default null, p_missing int default null)
returns void language plpgsql volatile security definer
set search_path = ''
as $$
begin
  if not public.is_approved() then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  insert into public.app_entry_logs (service, record_id, entry_mode, fill_seconds, fields_detected, fields_missing, user_name)
  values (upper(p_service), p_record, p_mode, least(greatest(coalesce(p_seconds, 0), 0), 86400), p_detected, p_missing, public.care_actor_name());
end $$;

create or replace function public.app_entry_report(p_from date, p_to date)
returns setof public.app_entry_logs language plpgsql stable security definer
set search_path = ''
as $$
begin
  if not (public.is_admin() or public.has_cap('communication', 'connect.reports') or public.has_cap('hospital_removals', 'removals.reports')) then
    raise exception 'Sem permissão para indicadores.' using errcode = '42501';
  end if;
  return query select * from public.app_entry_logs l
   where (l.created_at at time zone 'America/Sao_Paulo')::date between p_from and p_to order by l.created_at;
end $$;

-- Tickets criados a partir de texto colado: guarda a forma de registro e o texto original (uma única vez, por quem criou)
alter table public.cx_tickets add column if not exists entry_mode text not null default 'MANUAL';
alter table public.cx_tickets add column if not exists source_text text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'cxt_entry_mode_ok') then
    alter table public.cx_tickets add constraint cxt_entry_mode_ok check (entry_mode in ('MANUAL','IMPORTACAO'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'cxt_source_len_ok') then
    alter table public.cx_tickets add constraint cxt_source_len_ok check (char_length(source_text) <= 8000);
  end if;
end $$;

create or replace function public.cx_ticket_set_source(p_id uuid, p_text text)
returns void language plpgsql volatile security definer
set search_path = ''
as $$
begin
  perform public.cx_require('connect.tabulate');
  update public.cx_tickets set entry_mode = 'IMPORTACAO', source_text = nullif(left(p_text, 8000), '')
   where id = p_id and deleted_at is null and created_by = auth.uid() and entry_mode = 'MANUAL'
     and created_at > now() - interval '1 hour';
  if not found then raise exception 'Somente quem acabou de registrar o ticket pode anexar o texto original.' using errcode = '42501'; end if;
end $$;

-- 8. Jornada do paciente (cada bloco só aparece para quem tem permissão naquele módulo) ----
create or replace function public.patient_journey(p_patient uuid)
returns jsonb language plpgsql stable security definer
set search_path = ''
as $$
declare v_p public.patients; v_out jsonb;
begin
  if not (public.has_cap('communication', 'connect.view') or public.has_cap('palliative_care', 'care.view')
          or public.has_cap('hospital_removals', 'removals.view')) then
    raise exception 'Sem permissão para a jornada do paciente.' using errcode = '42501';
  end if;
  select * into v_p from public.patients where id = p_patient;
  if v_p.id is null then raise exception 'Paciente não encontrado.'; end if;
  v_out := jsonb_build_object('patient', jsonb_build_object('id', v_p.id, 'full_name', v_p.full_name, 'external_id', v_p.external_id,
             'health_plan', v_p.health_plan, 'age_group', public.cx_age_group(v_p.birth_date), 'city', v_p.city));
  if public.has_cap('communication', 'connect.view') then
    v_out := v_out || jsonb_build_object(
      'conversations', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'code', c.code, 'channel', c.channel, 'opened_at', c.opened_at,
          'closed_at', c.closed_at, 'status', c.status, 'no_ticket_reason', c.no_ticket_reason) order by c.opened_at desc)
          from public.cx_conversations c where c.patient_id = p_patient), '[]'),
      'tickets', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'code', t.code, 'at', t.created_at, 'category', t.category_label,
          'reason', t.reason_label, 'detail', t.detail_label, 'outcome', t.outcome_label, 'status', t.status, 'orbita', t.orbita_protocol,
          'category_code', cat.code, 'conversation_id', t.conversation_id) order by t.created_at desc)
          from public.cx_tickets t left join public.cx_classifications cat on cat.id = t.category_id
         where t.patient_id = p_patient and t.deleted_at is null), '[]'),
      'dispatches', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'code', d.code, 'at', d.triggered_at, 'kind', d.kind,
          'responsible', d.responsible, 'status', d.status, 'forecast_at', d.forecast_at, 'done_at', d.done_at) order by d.triggered_at desc)
          from public.cx_dispatches d where d.patient_id = p_patient and d.deleted_at is null), '[]'));
  end if;
  if public.has_cap('hospital_removals', 'removals.view') then
    v_out := v_out || jsonb_build_object('removals', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'code', r.code,
          'at', r.requested_at, 'type', r.removal_type, 'direction', r.direction, 'status', r.status, 'outcome', r.outcome,
          'destination', r.destination, 'arrived_at', r.arrived_at) order by r.requested_at desc)
          from public.rm_removals r where r.patient_id = p_patient and r.deleted_at is null), '[]'));
  end if;
  if public.has_cap('palliative_care', 'care.view') then
    v_out := v_out || jsonb_build_object('care_events', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'at', e.occurred_at,
          'category', e.category, 'title', e.title) order by e.occurred_at desc)
          from (select * from public.care_events where patient_id = p_patient order by occurred_at desc limit 100) e), '[]'));
  end if;
  -- Coletas não têm vínculo de cadastro: são SUGERIDAS pelo nome (conferir antes de considerar)
  if public.has_module_role('urine_collection', array['coordenacao','tecnica']) then
    v_out := v_out || jsonb_build_object('collections_by_name', coalesce((select jsonb_agg(jsonb_build_object('id', u.id,
          'scheduled_date', u.scheduled_date, 'status', u.status, 'method', u.collection_method) order by u.scheduled_date desc nulls last)
          from (select * from public.urine_collection_requests where patient_name_norm = public.norm(v_p.full_name) limit 50) u), '[]'));
  end if;
  return v_out;
end $$;

-- Busca de pacientes para a jornada e para a importação (dados mínimos)
create or replace function public.patient_lookup(p_q text)
returns table (id uuid, full_name text, external_id text, birth_year int, health_plan text, city text)
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if not (public.has_cap('communication', 'connect.view') or public.has_cap('palliative_care', 'care.view')
          or public.has_cap('hospital_removals', 'removals.view')) then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_q, ''))) < 3 then return; end if;
  return query
  select p.id, p.full_name, p.external_id, extract(year from p.birth_date)::int, p.health_plan, p.city
    from public.patients p
   where p.archived_at is null and (p.name_norm like '%' || public.norm(p_q) || '%' or p.external_id = btrim(p_q))
   order by p.full_name limit 20;
end $$;

-- 9. Quem executa o quê ---------------------------------------------------
revoke execute on function public.rm_require(text), public.cx_conversation_assign(uuid, uuid), public.cx_conversation_release(uuid),
  public.cx_conversation_transfer(uuid, uuid, text), public.cx_conversation_set_priority(uuid, text), public.cx_conversation_note_add(uuid, text),
  public.cx_ts(text), public.cx_dispatch_save(jsonb), public.cx_dispatch_delete(uuid, text), public.cx_report_dispatches(date, date),
  public.rm_duplicates(uuid, text, timestamptz, uuid), public.rm_add_forecast(uuid, int, timestamptz, text), public.rm_save(jsonb),
  public.rm_set_status(uuid, text, timestamptz, text, text), public.rm_set_time(uuid, text, timestamptz, text), public.rm_link(uuid, uuid, uuid),
  public.rm_delete(uuid, text), public.rm_log_email(uuid), public.rm_report(date, date),
  public.app_log_entry(text, uuid, text, int, int, int), public.app_entry_report(date, date),
  public.patient_journey(uuid), public.patient_lookup(text), public.rm_forecasts_append_only(), public.cx_ticket_set_source(uuid, text)
  from public, anon;
grant execute on function public.cx_conversation_assign(uuid, uuid), public.cx_conversation_release(uuid),
  public.cx_conversation_transfer(uuid, uuid, text), public.cx_conversation_set_priority(uuid, text), public.cx_conversation_note_add(uuid, text),
  public.cx_dispatch_save(jsonb), public.cx_dispatch_delete(uuid, text), public.cx_report_dispatches(date, date),
  public.rm_duplicates(uuid, text, timestamptz, uuid), public.rm_add_forecast(uuid, int, timestamptz, text), public.rm_save(jsonb),
  public.rm_set_status(uuid, text, timestamptz, text, text), public.rm_set_time(uuid, text, timestamptz, text), public.rm_link(uuid, uuid, uuid),
  public.rm_delete(uuid, text), public.rm_log_email(uuid), public.rm_report(date, date),
  public.app_log_entry(text, uuid, text, int, int, int), public.app_entry_report(date, date),
  public.patient_journey(uuid), public.patient_lookup(text), public.cx_ticket_set_source(uuid, text)
  to authenticated;
