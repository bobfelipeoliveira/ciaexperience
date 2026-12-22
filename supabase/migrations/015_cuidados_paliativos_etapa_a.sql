-- =====================================================================
-- 015 — CUIDADOS PALIATIVOS · Etapa A (importação, gestão de pacientes e agenda médica)
--   Comissão de Cuidados Paliativos (CCP) nomeada em 21/12/2026.
--   • O módulo "Acompanhamento Assistencial" passa a se chamar "Cuidados Paliativos"
--     (mesma chave palliative_care, mesmos dados, mesmas permissões).
--   • Quatro campos separados no acompanhamento:
--       frequência médica (visit_frequency, já existia) · elegibilidade (novo) ·
--       situação assistencial (novo) · situação do acompanhamento (care_situation, já existia)
--   • Elegível / Não elegível só por quem valida registros clínicos (coordenação médica/assistencial).
--   • Dicionário de nomes (médicos e operadoras): padroniza grafias sem perder o original da planilha.
--   • Agenda médica com histórico: prevista, realizada, reagendada, cancelada (vencida = prevista com data passada).
--   • Óbito registrado no encerramento: situação assistencial = Óbito, visitas previstas canceladas e
--     pendência de ACOLHIMENTO à família criada para uma pessoa (nada é enviado automaticamente).
--   • Fonte de importação pronta para a planilha da equipe médica, já com as colunas
--     "ID" e "Data de nascimento" (opcionais até serem preenchidas).
-- Nada é apagado. Idempotente. Requer 006 a 014.
-- =====================================================================

-- 0. Nome do módulo -----------------------------------------------------
update public.modules set name = 'Cuidados Paliativos' where key = 'palliative_care';

-- 1. Novos campos do acompanhamento ------------------------------------
alter table public.care_episodes add column if not exists eligibility          text;
alter table public.care_episodes add column if not exists eligibility_at       timestamptz;
alter table public.care_episodes add column if not exists eligibility_by_name  text;
alter table public.care_episodes add column if not exists eligibility_notes    text;
alter table public.care_episodes add column if not exists assistance_status    text;
alter table public.care_episodes drop constraint if exists care_episodes_eligibility_check;
alter table public.care_episodes add constraint care_episodes_eligibility_check
  check (eligibility in ('EM_AVALIACAO','ELEGIVEL','NAO_ELEGIVEL'));
alter table public.care_episodes drop constraint if exists care_episodes_eligibility_notes_check;
alter table public.care_episodes add constraint care_episodes_eligibility_notes_check check (char_length(eligibility_notes) <= 1000);
alter table public.care_episodes drop constraint if exists care_episodes_assistance_status_check;
alter table public.care_episodes add constraint care_episodes_assistance_status_check
  check (assistance_status in ('EM_DOMICILIO','HOSPITALIZADO','OBITO'));

-- Pendência de acolhimento (pós-óbito)
alter table public.care_tasks drop constraint if exists care_tasks_category_check;
alter table public.care_tasks add constraint care_tasks_category_check
  check (category in ('ASSISTENCIAL','ADMINISTRATIVA','CONTATO_FAMILIAR','OPERADORA','VISITA','AVALIACAO','COMISSAO','TREINAMENTO','OUTRA','ACOLHIMENTO'));

-- 2. Regras dos quatro campos (antes de gravar) -------------------------
create or replace function public.care_episodes_cp_before()
returns trigger language plpgsql security definer
set search_path = ''
as $$
begin
  -- "Avaliar" na planilha / aguardando avaliação médica → elegibilidade em avaliação (se ainda não registrada)
  if new.care_situation = 'AGUARDANDO_AVALIACAO_MEDICA' and new.eligibility is null
     and (tg_op = 'INSERT' or new.care_situation is distinct from old.care_situation) then
    new.eligibility := 'EM_AVALIACAO';
  end if;
  -- Internado → situação assistencial hospitalizado; saiu da internação → não informada (nada é presumido)
  if new.care_situation = 'INTERNADO' and coalesce(new.assistance_status, '') <> 'OBITO'
     and (tg_op = 'INSERT' or new.care_situation is distinct from old.care_situation) then
    new.assistance_status := 'HOSPITALIZADO';
  elsif tg_op = 'UPDATE' and old.care_situation = 'INTERNADO' and new.care_situation is distinct from 'INTERNADO'
     and new.assistance_status = 'HOSPITALIZADO' and old.assistance_status is not distinct from new.assistance_status then
    new.assistance_status := null;
  end if;
  -- Óbito: somente pelo encerramento do acompanhamento
  if new.status = 'ENCERRADO' and new.closure_reason = 'OBITO' then
    new.assistance_status := 'OBITO';
  elsif new.assistance_status = 'OBITO' and (tg_op = 'INSERT' or old.assistance_status is distinct from 'OBITO') then
    raise exception 'O óbito é registrado pelo encerramento do acompanhamento (motivo Óbito).' using errcode = '22023';
  end if;
  -- Elegibilidade: decisão clínica (CCP) só por quem valida registros clínicos
  if tg_op = 'INSERT' or new.eligibility is distinct from old.eligibility then
    if new.eligibility in ('ELEGIVEL','NAO_ELEGIVEL') and auth.uid() is not null
       and not public.has_cap('palliative_care', 'care.validate_clinical') then
      raise exception 'Somente a coordenação médica/assistencial registra a decisão de elegibilidade.' using errcode = '42501';
    end if;
    new.eligibility_at := case when new.eligibility is null then null else now() end;
    new.eligibility_by_name := case when new.eligibility is null then null
                                    when auth.uid() is null then 'Sistema (planilha)' else public.care_actor_name() end;
  end if;
  return new;
end $$;
drop trigger if exists ce_cp_before on public.care_episodes;
create trigger ce_cp_before before insert or update on public.care_episodes
  for each row execute function public.care_episodes_cp_before();

-- 3. Dicionário de nomes (médicos e operadoras) --------------------------
create table if not exists public.care_name_aliases (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('MEDICO','OPERADORA')),
  alias_norm  text not null check (char_length(alias_norm) between 2 and 150),
  canonical   text not null check (char_length(btrim(canonical)) between 2 and 150),
  created_at  timestamptz not null default now(),
  created_by  uuid default auth.uid() references auth.users(id) on delete set null,
  created_by_name text,
  unique (kind, alias_norm)
);
alter table public.care_name_aliases enable row level security;
revoke all on public.care_name_aliases from anon;
revoke insert, update, delete on public.care_name_aliases from authenticated;
grant select on public.care_name_aliases to authenticated;
drop policy if exists cna_select on public.care_name_aliases;
create policy cna_select on public.care_name_aliases for select to authenticated using (public.has_cap('palliative_care', 'care.view'));

create or replace function public.care_alias(p_kind text, p_raw text)
returns text language sql stable security definer
set search_path = ''
as $$
  select coalesce((select a.canonical from public.care_name_aliases a where a.kind = p_kind and a.alias_norm = public.norm(p_raw)),
                  left(btrim(regexp_replace(p_raw, '\s+', ' ', 'g')), 150))
$$;

-- Operadora: dicionário primeiro, depois as grafias conhecidas (008)
create or replace function public.care_canonical_health_plan(p text)
returns text language sql stable set search_path = ''
as $$
  select coalesce(
    (select a.canonical from public.care_name_aliases a where a.kind = 'OPERADORA' and a.alias_norm = public.norm(p)),
    case public.norm(p)
      when 'amil' then 'Amil' when 'bradesco' then 'Bradesco' when 'bradesco saude' then 'Bradesco Saúde'
      when 'cassi' then 'Cassi' when 'assim' then 'Assim' when 'unimed' then 'Unimed'
      when 'unimed brasil' then 'Unimed Brasil' when 'solar - unimed brasil' then 'Unimed Brasil'
      when 'sul america' then 'SulAmérica' when 'sulamerica' then 'SulAmérica'
      when 'fiosaude' then 'Fiosaúde' when 'klini saude' then 'Klini Saúde' when 'ferj' then 'FERJ' when 'hli' then 'HLI'
      when 'fund. real grandeza' then 'Real Grandeza' when 'fund real grandeza' then 'Real Grandeza'
      when 'fundacao real grandeza' then 'Real Grandeza' when 'real grandeza' then 'Real Grandeza'
      else left(btrim(regexp_replace(p, '\s+', ' ', 'g')), 120) end)
$$;

create or replace function public.care_sync_norm_value(p_field text, p_value text)
returns text language sql stable
set search_path = ''
as $$
  select case
    when nullif(btrim(coalesce(p_value, '')), '') is null then null
    when p_field in ('birth_date','next_visit_at') then public.care_parse_date(p_value)::text
    when p_field = 'state' then upper(left(btrim(p_value), 2))
    when p_field = 'cep' then case when regexp_replace(p_value, '\D', '', 'g') ~ '^\d{8}$'
                                   then substr(regexp_replace(p_value, '\D', '', 'g'), 1, 5) || '-' || substr(regexp_replace(p_value, '\D', '', 'g'), 6, 3) end
    when p_field = 'full_name' then btrim(regexp_replace(p_value, '\s+', ' ', 'g'))
    when p_field = 'health_plan' then public.care_canonical_health_plan(p_value)
    when p_field = 'referral_source' then left(btrim(regexp_replace(p_value, '\s+', ' ', 'g')), 120)
    else left(btrim(regexp_replace(p_value, '\s+', ' ', 'g')), 500)
  end
$$;

-- Mesmo mapeamento de 008, com o dicionário de médicos
create or replace function public.care_sync_map_row(p_mapping jsonb, p_vals jsonb)
returns jsonb language plpgsql stable set search_path = ''
as $$
declare m record; raw text; fr jsonb; out jsonb := '{}'::jsonb; f text;
begin
  for m in select key, value #>> '{}' as field from jsonb_each(p_mapping) loop
    raw := nullif(btrim(coalesce(p_vals->>m.key, '')), '');
    f := m.field;
    if raw is null then continue; end if;
    if f = any(public.care_sync_fields()) then
      out := out || jsonb_strip_nulls(jsonb_build_object(f, public.care_sync_norm_value(f, raw)));
    elsif f = 'frequencia_situacao' then
      fr := public.care_sync_frequency(raw);
      if fr = '{}'::jsonb then out := out || jsonb_build_object('__erro_frequencia', left(raw, 60));
      else out := out || fr; end if;
    elsif f in ('medico_rota','medico_paliativista') then
      out := out || jsonb_build_object(f, public.care_alias('MEDICO', raw));
    elsif f = any(public.care_sync_extra_fields()) then
      out := out || jsonb_build_object(f, left(btrim(regexp_replace(raw, '\s+', ' ', 'g')), case when f = 'diagnostico' then 2000 else 150 end));
    end if;
  end loop;
  return out;
end $$;

-- Grafias em uso no sistema (para montar o dicionário). Médicos: só nomes, sem pacientes.
create or replace function public.care_name_variants(p_kind text)
returns table (name text, name_norm text, uses bigint, canonical text)
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if not public.has_cap('palliative_care', 'care.view') then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  if p_kind not in ('MEDICO','OPERADORA') then raise exception 'Tipo inválido.'; end if;
  return query
    with src as (
      select m.name as n from public.care_team_members m where p_kind = 'MEDICO' and m.active and m.role_label = 'MEDICO'
      union all
      select p.health_plan from public.patients p where p_kind = 'OPERADORA' and p.archived_at is null
    ), g as (
      select min(src.n) as name, public.norm(src.n) as nn, count(*) as uses from src where public.norm(src.n) is not null group by public.norm(src.n)
    )
    select g.name, g.nn, g.uses, a.canonical from g
      left join public.care_name_aliases a on a.kind = p_kind and a.alias_norm = g.nn
     order by g.name;
end $$;

-- Grava uma grafia → nome padrão e padroniza os registros existentes (auditoria registra o antes/depois)
create or replace function public.care_alias_save(p_kind text, p_alias text, p_canonical text)
returns int language plpgsql security definer
set search_path = ''
as $$
declare v_norm text := public.norm(p_alias); v_can text := btrim(regexp_replace(coalesce(p_canonical, ''), '\s+', ' ', 'g')); n int := 0;
begin
  if not public.has_cap('palliative_care', 'care.import') then
    raise exception 'Somente quem importa a planilha mantém o dicionário de nomes.' using errcode = '42501';
  end if;
  if p_kind not in ('MEDICO','OPERADORA') then raise exception 'Tipo inválido.'; end if;
  if v_norm is null or char_length(v_norm) < 2 or char_length(v_can) not between 2 and 150 then
    raise exception 'Informe a grafia e o nome padrão (2 a 150 caracteres).';
  end if;
  insert into public.care_name_aliases (kind, alias_norm, canonical, created_by_name)
  values (p_kind, v_norm, v_can, public.care_actor_name())
  on conflict (kind, alias_norm) do update set canonical = excluded.canonical, created_by_name = excluded.created_by_name, created_at = now();
  if p_kind = 'MEDICO' then
    update public.care_team_members set name = v_can
     where role_label = 'MEDICO' and public.norm(name) = v_norm and name is distinct from v_can;
    get diagnostics n = row_count;
    update public.care_visits set doctor_name = v_can where public.norm(doctor_name) = v_norm and doctor_name is distinct from v_can;
  else
    update public.patients set health_plan = v_can where public.norm(health_plan) = v_norm and health_plan is distinct from v_can;
    get diagnostics n = row_count;
  end if;
  return n;
end $$;

create or replace function public.care_alias_delete(p_id uuid)
returns void language plpgsql security definer
set search_path = ''
as $$
begin
  if not public.has_cap('palliative_care', 'care.import') then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  delete from public.care_name_aliases where id = p_id;   -- só a regra; os registros já padronizados ficam como estão
end $$;

-- 4. Agenda médica ------------------------------------------------------
create table if not exists public.care_visits (
  id              uuid primary key default gen_random_uuid(),
  patient_id      uuid not null references public.patients(id) on delete cascade,
  kind            text not null default 'VISITA' check (kind in ('VISITA','AVALIACAO')),
  scheduled_for   date not null,
  doctor_name     text check (char_length(doctor_name) <= 150),
  status          text not null default 'PREVISTA' check (status in ('PREVISTA','REALIZADA','REAGENDADA','CANCELADA')),
  done_at         date,
  rescheduled_to  uuid references public.care_visits(id) on delete set null,
  notes           text check (char_length(notes) <= 500),     -- administrativo: sem dados clínicos
  source          text not null default 'MANUAL' check (source in ('MANUAL','PLANILHA')),
  is_demo         boolean not null default false,
  created_at      timestamptz not null default now(),
  created_by      uuid default auth.uid() references auth.users(id) on delete set null,
  created_by_name text,
  updated_at      timestamptz not null default now(),
  updated_by_name text,
  constraint cv_done_ok check ((status = 'REALIZADA') = (done_at is not null))
);
create index if not exists care_visits_patient_idx on public.care_visits (patient_id, status, scheduled_for);
create index if not exists care_visits_date_idx on public.care_visits (scheduled_for) where status = 'PREVISTA';
alter table public.care_visits enable row level security;
revoke all on public.care_visits from anon;
revoke insert, update, delete on public.care_visits from authenticated;
grant select on public.care_visits to authenticated;
drop policy if exists cv_select on public.care_visits;
create policy cv_select on public.care_visits for select to authenticated using (public.care_can_see_patient(patient_id));
drop trigger if exists audit_cv on public.care_visits;
create trigger audit_cv after insert or update or delete on public.care_visits for each row execute function public.audit_row_change('palliative_care');

-- Médico de rota atual do paciente (equipe)
create or replace function public.care_route_doctor(p_patient uuid)
returns text language sql stable security definer
set search_path = ''
as $$
  select m.name from public.care_team_members m
   where m.patient_id = p_patient and m.active and m.role_label = 'MEDICO' and not m.is_reference
   order by m.created_at desc limit 1
$$;

-- Médico de rota incluído depois da data (ordem da importação) → completa as visitas previstas sem médico
create or replace function public.care_team_fill_visits()
returns trigger language plpgsql security definer
set search_path = ''
as $$
begin
  if new.active and new.role_label = 'MEDICO' and not new.is_reference then
    update public.care_visits set doctor_name = new.name
     where patient_id = new.patient_id and status = 'PREVISTA' and doctor_name is null;
  end if;
  return null;
end $$;
drop trigger if exists ctm_fill_visits on public.care_team_members;
create trigger ctm_fill_visits after insert on public.care_team_members for each row execute function public.care_team_fill_visits();

-- Visitas → próxima/última visita do acompanhamento (fonte única: a agenda)
create or replace function public.care_visits_after()
returns trigger language plpgsql security definer
set search_path = ''
as $$
declare v_pid uuid := coalesce(new.patient_id, old.patient_id);
begin
  perform set_config('cia.visit_sync', '1', true);
  update public.care_episodes e
     set next_visit_at = (select min(v.scheduled_for) from public.care_visits v where v.patient_id = v_pid and v.status = 'PREVISTA'),
         last_visit_at = greatest(e.last_visit_at, (select max(v.done_at) from public.care_visits v where v.patient_id = v_pid and v.status = 'REALIZADA'))
   where e.patient_id = v_pid and e.status <> 'ENCERRADO';
  perform set_config('cia.visit_sync', '', true);
  if tg_op = 'UPDATE' and new.status = 'REALIZADA' and old.status <> 'REALIZADA' then
    insert into public.care_events (patient_id, category, title, description, clinical, source, is_demo)
    values (new.patient_id, 'VISITA',
            case new.kind when 'AVALIACAO' then 'Avaliação médica realizada' else 'Visita médica realizada' end,
            'Data: ' || to_char(new.done_at, 'DD/MM/YYYY') || coalesce(' · ' || new.doctor_name, '') || ' (registro da agenda; a evolução clínica fica no prontuário oficial).',
            false, 'MANUAL', new.is_demo);
  end if;
  return null;
end $$;
drop trigger if exists cv_after on public.care_visits;
create trigger cv_after after insert or update or delete on public.care_visits for each row execute function public.care_visits_after();

-- Próxima visita gravada no acompanhamento (planilha ou tela antiga) → entra na agenda como prevista
create or replace function public.care_episodes_visit_after()
returns trigger language plpgsql security definer
set search_path = ''
as $$
declare v_sync boolean := nullif(current_setting('cia.sync_run', true), '') is not null;
begin
  if coalesce(current_setting('cia.visit_sync', true), '') = '1' then return null; end if;
  if new.next_visit_at is not null and new.status <> 'ENCERRADO'
     and (tg_op = 'INSERT' or new.next_visit_at is distinct from old.next_visit_at)
     and not exists (select 1 from public.care_visits v where v.patient_id = new.patient_id and v.status = 'PREVISTA' and v.scheduled_for = new.next_visit_at) then
    insert into public.care_visits (patient_id, kind, scheduled_for, doctor_name, source, is_demo, created_by_name, notes)
    values (new.patient_id, case when new.care_situation = 'AGUARDANDO_AVALIACAO_MEDICA' then 'AVALIACAO' else 'VISITA' end,
            new.next_visit_at, public.care_route_doctor(new.patient_id), case when v_sync then 'PLANILHA' else 'MANUAL' end,
            new.is_demo, coalesce(public.care_actor_name(), 'Sistema (planilha)'),
            case when v_sync then 'Data trazida da coluna "Agendada" da planilha: confirme se a visita aconteceu.' end);
  end if;
  return null;
end $$;
drop trigger if exists ce_visit_after on public.care_episodes;
create trigger ce_visit_after after insert or update of next_visit_at, status on public.care_episodes
  for each row execute function public.care_episodes_visit_after();

-- Óbito: cancela visitas previstas e cria a pendência de acolhimento (para uma pessoa)
create or replace function public.care_episodes_death_after()
returns trigger language plpgsql security definer
set search_path = ''
as $$
begin
  if new.status = 'ENCERRADO' and new.closure_reason = 'OBITO'
     and (tg_op = 'INSERT' or old.status is distinct from 'ENCERRADO' or old.closure_reason is distinct from 'OBITO') then
    update public.care_visits set status = 'CANCELADA', notes = left(coalesce(notes || ' · ', '') || 'Cancelada: óbito registrado.', 500),
           updated_by_name = coalesce(public.care_actor_name(), 'Sistema'), updated_at = now()
     where patient_id = new.patient_id and status = 'PREVISTA';
    if not exists (select 1 from public.care_tasks t where t.patient_id = new.patient_id and t.category = 'ACOLHIMENTO' and t.status not in ('CONCLUIDA','CANCELADA')) then
      insert into public.care_tasks (title, description, patient_id, category, status, priority, source, is_demo)
      values ('Acolhimento à família (pós-óbito)',
              'Criada automaticamente ao registrar o óbito. Contato humano com a família; nenhuma mensagem automática é enviada para este paciente.',
              new.patient_id, 'ACOLHIMENTO', 'PENDENTE', 'ALTA', 'AUTOMATICO', new.is_demo);
    end if;
  end if;
  return null;
end $$;
drop trigger if exists ce_death_after on public.care_episodes;
create trigger ce_death_after after insert or update of status, closure_reason on public.care_episodes
  for each row execute function public.care_episodes_death_after();

-- Ações da agenda
create or replace function public.care_visit_create(p jsonb)
returns uuid language plpgsql security definer
set search_path = ''
as $$
declare v_pid uuid := (p->>'patient_id')::uuid; v_date date := (p->>'scheduled_for')::date; v_id uuid; v_demo boolean;
begin
  if not (public.has_cap('palliative_care', 'care.edit') and public.care_can_see_patient(v_pid)) then
    raise exception 'Sem permissão para agendar.' using errcode = '42501';
  end if;
  if v_date is null or v_date < public.today_sp() - 365 or v_date > public.today_sp() + 730 then raise exception 'Data inválida.'; end if;
  if not exists (select 1 from public.care_episodes e where e.patient_id = v_pid and e.status <> 'ENCERRADO') then
    raise exception 'O paciente não tem acompanhamento aberto.';
  end if;
  select is_demo into v_demo from public.patients where id = v_pid;
  insert into public.care_visits (patient_id, kind, scheduled_for, doctor_name, notes, is_demo, created_by_name)
  values (v_pid, coalesce(nullif(p->>'kind', ''), 'VISITA'), v_date,
          coalesce(nullif(btrim(p->>'doctor_name'), ''), public.care_route_doctor(v_pid)),
          nullif(btrim(coalesce(p->>'notes', '')), ''), v_demo, public.care_actor_name())
  returning id into v_id;
  return v_id;
end $$;

-- p_action: REALIZADA (p_date = data em que aconteceu) · REAGENDAR (p_date = nova data) · CANCELAR (p_notes = motivo) · EDITAR (médico/observação)
create or replace function public.care_visit_update(p_id uuid, p_action text, p_date date default null, p_notes text default null, p_doctor text default null)
returns uuid language plpgsql security definer
set search_path = ''
as $$
declare v record; v_new uuid; v_who text := public.care_actor_name(); v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
begin
  select * into v from public.care_visits where id = p_id for update;
  if v.id is null then raise exception 'Visita não encontrada.'; end if;
  if not (public.has_cap('palliative_care', 'care.edit') and public.care_can_see_patient(v.patient_id)) then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  if v.status <> 'PREVISTA' then raise exception 'Somente visitas previstas podem ser alteradas.'; end if;
  if p_action = 'REALIZADA' then
    if p_date is null or p_date > public.today_sp() then raise exception 'Informe a data em que a visita aconteceu (não pode ser futura).'; end if;
    update public.care_visits set status = 'REALIZADA', done_at = p_date, notes = coalesce(v_notes, notes), updated_by_name = v_who, updated_at = now() where id = p_id;
  elsif p_action = 'REAGENDAR' then
    if p_date is null or p_date < public.today_sp() - 30 or p_date > public.today_sp() + 730 then raise exception 'Nova data inválida.'; end if;
    insert into public.care_visits (patient_id, kind, scheduled_for, doctor_name, notes, is_demo, created_by_name)
    values (v.patient_id, v.kind, p_date, coalesce(nullif(btrim(coalesce(p_doctor, '')), ''), v.doctor_name), v_notes, v.is_demo, v_who)
    returning id into v_new;
    update public.care_visits set status = 'REAGENDADA', rescheduled_to = v_new, updated_by_name = v_who, updated_at = now() where id = p_id;
    return v_new;
  elsif p_action = 'CANCELAR' then
    if v_notes is null or char_length(v_notes) < 3 then raise exception 'Informe o motivo do cancelamento.'; end if;
    update public.care_visits set status = 'CANCELADA', notes = left(v_notes, 500), updated_by_name = v_who, updated_at = now() where id = p_id;
  elsif p_action = 'EDITAR' then
    update public.care_visits set doctor_name = coalesce(nullif(btrim(coalesce(p_doctor, '')), ''), doctor_name),
           notes = coalesce(v_notes, notes), updated_by_name = v_who, updated_at = now() where id = p_id;
  else raise exception 'Ação inválida.'; end if;
  return p_id;
end $$;

-- 5. Fonte de importação da planilha da equipe médica --------------------
--    Identificador: Nome + Região (até a planilha ter ID). "ID" e "Data de nascimento" já previstos.
insert into public.care_sync_sources (name, kind, header_row, key_columns, mapping, review_updates)
select 'Planilha da equipe médica (CCP)', 'ARQUIVO', 1, array['Nome','Região'],
  jsonb_build_object(
    'ID', 'external_id', 'Data de nascimento', 'birth_date',
    'Nome', 'full_name', 'OPS', 'health_plan', 'Diagnóstico', 'diagnostico',
    'Frequencia', 'frequencia_situacao', 'Frequência', 'frequencia_situacao',
    'Região', 'neighborhood', 'Agendada', 'next_visit_at', 'Quem indicou', 'referral_source',
    'Médico Rota', 'medico_rota', 'Medico Paliaivista', 'medico_paliativista', 'Médico Paliativista', 'medico_paliativista'),
  true
where not exists (select 1 from public.care_sync_sources where name = 'Planilha da equipe médica (CCP)');

-- 6. Permissões das funções ----------------------------------------------
revoke execute on function public.care_episodes_cp_before(), public.care_team_fill_visits(), public.care_visits_after(), public.care_episodes_visit_after(),
  public.care_episodes_death_after(), public.care_alias(text, text), public.care_route_doctor(uuid),
  public.care_name_variants(text), public.care_alias_save(text, text, text), public.care_alias_delete(uuid),
  public.care_visit_create(jsonb), public.care_visit_update(uuid, text, date, text, text) from public, anon;
grant execute on function public.care_name_variants(text), public.care_alias_save(text, text, text), public.care_alias_delete(uuid),
  public.care_visit_create(jsonb), public.care_visit_update(uuid, text, date, text, text) to authenticated;

notify pgrst, 'reload schema';
