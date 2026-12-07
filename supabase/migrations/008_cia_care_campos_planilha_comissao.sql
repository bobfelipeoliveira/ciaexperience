-- =====================================================================
-- 008 — CIA CARE: campos operacionais da planilha da Comissão
--   • Frequência de visitas, situação do acompanhamento e "quem indicou"
--   • Regras da coordenação (07/12/2026) para a coluna "Frequencia":
--       Stand by        → situação AGUARDANDO_AGENDAMENTO  (+ pendência "Agendar visita")
--       Avaliar         → situação AGUARDANDO_AVALIACAO_MEDICA (+ pendência "Agendar avaliação médica")
--       Hospitalizado   → situação INTERNADO (+ registro de hospitalização, SEM data inventada)
--       Não teve visita → situação VERIFICAR_AUSENCIA_VISITA (+ pendência "Verificar por que não houve visita")
--       Semanal/Quinzenal/Mensal/Bimestral/Trimestral/Demanda → frequência + situação EM_ACOMPANHAMENTO
--   • Diagnóstico → registro CLÍNICO na linha do tempo, aguardando validação profissional
--     (nunca exposto a perfis sem acesso clínico, nem nas telas de revisão da sincronização)
--   • Médico de rota / paliativista → equipe do paciente (nunca remove quem já está na equipe)
-- Idempotente: pode ser executada mais de uma vez. Requer 006 e 007.
-- =====================================================================

-- 1. Novos campos ------------------------------------------------------
alter table public.care_episodes add column if not exists visit_frequency text;
alter table public.care_episodes add column if not exists care_situation  text;
alter table public.care_episodes add column if not exists referral_source text;
alter table public.care_episodes drop constraint if exists care_episodes_visit_frequency_check;
alter table public.care_episodes add constraint care_episodes_visit_frequency_check
  check (visit_frequency in ('SEMANAL','QUINZENAL','MENSAL','BIMESTRAL','TRIMESTRAL','SOB_DEMANDA'));
alter table public.care_episodes drop constraint if exists care_episodes_care_situation_check;
alter table public.care_episodes add constraint care_episodes_care_situation_check
  check (care_situation in ('EM_ACOMPANHAMENTO','AGUARDANDO_AGENDAMENTO','AGUARDANDO_AVALIACAO_MEDICA','INTERNADO','VERIFICAR_AUSENCIA_VISITA'));
alter table public.care_episodes drop constraint if exists care_episodes_referral_source_check;
alter table public.care_episodes add constraint care_episodes_referral_source_check check (char_length(referral_source) <= 120);

-- Origem de pendências e membros de equipe (para a reversão segura de lotes)
alter table public.care_tasks add column if not exists source text not null default 'MANUAL';
alter table public.care_tasks drop constraint if exists care_tasks_source_check;
alter table public.care_tasks add constraint care_tasks_source_check check (source in ('MANUAL','BLOCO_INTELIGENTE','AUTOMATICO'));
alter table public.care_team_members add column if not exists source text not null default 'MANUAL';
alter table public.care_team_members drop constraint if exists care_team_members_source_check;
alter table public.care_team_members add constraint care_team_members_source_check check (source in ('MANUAL','SINCRONIZACAO'));

-- 2. Situação do acompanhamento gera a ação correspondente --------------
create or replace function public.care_episodes_situation_after()
returns trigger language plpgsql security definer
set search_path = ''
as $$
declare v_title text; v_cat text;
  v_sync boolean := nullif(current_setting('cia.sync_run', true), '') is not null;  -- veio da sincronização?
begin
  if new.care_situation is null or (tg_op = 'UPDATE' and new.care_situation is not distinct from old.care_situation) then
    return new;
  end if;
  if new.care_situation = 'INTERNADO' then
    insert into public.care_events (patient_id, category, title, description, clinical, source, is_demo)
    values (new.patient_id, 'HOSPITALIZACAO', 'Paciente internado',
            'Situação do acompanhamento alterada para "Internado". A data da internação não foi informada: '
            || 'este registro marca quando a informação chegou ao sistema.', false, case when v_sync then 'SISTEMA' else 'MANUAL' end, new.is_demo);
    return new;
  end if;
  v_title := case new.care_situation
    when 'AGUARDANDO_AGENDAMENTO' then 'Agendar visita'
    when 'AGUARDANDO_AVALIACAO_MEDICA' then 'Agendar avaliação médica'
    when 'VERIFICAR_AUSENCIA_VISITA' then 'Verificar por que não houve visita' end;
  v_cat := case new.care_situation when 'AGUARDANDO_AVALIACAO_MEDICA' then 'AVALIACAO' when 'AGUARDANDO_AGENDAMENTO' then 'VISITA' else 'ASSISTENCIAL' end;
  if v_title is not null and not exists (
       select 1 from public.care_tasks t where t.patient_id = new.patient_id and t.title = v_title
          and t.status not in ('CONCLUIDA','CANCELADA')) then
    insert into public.care_tasks (title, description, patient_id, category, status, source, is_demo)
    values (v_title, 'Criada automaticamente pela situação do acompanhamento.', new.patient_id, v_cat, 'PENDENTE', case when v_sync then 'AUTOMATICO' else 'MANUAL' end, new.is_demo);
  end if;
  return new;
end $$;
drop trigger if exists ce_situation_aw on public.care_episodes;
create trigger ce_situation_aw after insert or update of care_situation on public.care_episodes
  for each row execute function public.care_episodes_situation_after();

-- 3. Campos da sincronização --------------------------------------------
create or replace function public.care_sync_episode_fields()
returns text[] language sql immutable set search_path = ''
as $$ select array['next_visit_at','visit_frequency','care_situation','referral_source'] $$;

-- Campos comparados em 3 vias (paciente + acompanhamento aberto)
create or replace function public.care_sync_fields()
returns text[] language sql immutable set search_path = ''
as $$ select array['full_name','social_name','birth_date','external_id','health_plan','care_modality','address_raw','neighborhood','city','state','cep',
                   'next_visit_at','visit_frequency','care_situation','referral_source'] $$;

-- Campos complementares (geram registros, não sobrescrevem nada)
create or replace function public.care_sync_extra_fields()
returns text[] language sql immutable set search_path = ''
as $$ select array['diagnostico','medico_rota','medico_paliativista'] $$;

-- Campos clínicos: nunca aparecem em care_sync_changes nem na prévia
create or replace function public.care_sync_clinical_fields()
returns text[] language sql immutable set search_path = ''
as $$ select array['diagnostico'] $$;

-- Grafias da mesma operadora → uma só
create or replace function public.care_canonical_health_plan(p text)
returns text language sql immutable set search_path = ''
as $$
  select case public.norm(p)
    when 'amil' then 'Amil' when 'bradesco' then 'Bradesco' when 'bradesco saude' then 'Bradesco Saúde'
    when 'cassi' then 'Cassi' when 'assim' then 'Assim' when 'unimed' then 'Unimed'
    when 'sul america' then 'SulAmérica' when 'sulamerica' then 'SulAmérica'
    when 'fiosaude' then 'Fiosaúde' when 'klini saude' then 'Klini Saúde' when 'ferj' then 'FERJ'
    when 'fund. real grandeza' then 'Real Grandeza' when 'fundacao real grandeza' then 'Real Grandeza' when 'real grandeza' then 'Real Grandeza'
    else left(btrim(regexp_replace(p, '\s+', ' ', 'g')), 120) end
$$;

create or replace function public.care_sync_norm_value(p_field text, p_value text)
returns text language sql immutable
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

-- Coluna "Frequencia" da Comissão → frequência e/ou situação ({} quando não reconhecido)
create or replace function public.care_sync_frequency(p text)
returns jsonb language sql immutable set search_path = ''
as $$
  select case
    when n is null then '{}'::jsonb
    when n in ('semanal') then '{"visit_frequency":"SEMANAL","care_situation":"EM_ACOMPANHAMENTO"}'
    when n in ('quinzenal') then '{"visit_frequency":"QUINZENAL","care_situation":"EM_ACOMPANHAMENTO"}'
    when n in ('mensal') then '{"visit_frequency":"MENSAL","care_situation":"EM_ACOMPANHAMENTO"}'
    when n in ('bimestral') then '{"visit_frequency":"BIMESTRAL","care_situation":"EM_ACOMPANHAMENTO"}'
    when n in ('trimestral') then '{"visit_frequency":"TRIMESTRAL","care_situation":"EM_ACOMPANHAMENTO"}'
    when n in ('demanda','sob demanda') then '{"visit_frequency":"SOB_DEMANDA","care_situation":"EM_ACOMPANHAMENTO"}'
    when n in ('stand by','standby','stand-by') then '{"care_situation":"AGUARDANDO_AGENDAMENTO"}'
    when n in ('avaliar','avaliacao') then '{"care_situation":"AGUARDANDO_AVALIACAO_MEDICA"}'
    when n in ('hospitalizado','hospitalizada','hospitalizacao','internado','internada') then '{"care_situation":"INTERNADO"}'
    when n in ('nao teve visita') then '{"care_situation":"VERIFICAR_AUSENCIA_VISITA"}'
    else '{}'::jsonb end::jsonb
  from (select public.norm(p) as n) x
$$;

-- Aplica o mapeamento de uma linha: {campo: valor normalizado}. Inclui campos complementares
-- e, se a "Frequencia" não for reconhecida, a marca __erro_frequencia (tratada pelo motor).
create or replace function public.care_sync_map_row(p_mapping jsonb, p_vals jsonb)
returns jsonb language plpgsql immutable set search_path = ''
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
    elsif f = any(public.care_sync_extra_fields()) then
      out := out || jsonb_build_object(f, left(btrim(regexp_replace(raw, '\s+', ' ', 'g')), case when f = 'diagnostico' then 2000 else 150 end));
    end if;
  end loop;
  return out;
end $$;

-- Versão sem dados clínicos (para revisão/prévia, visível a quem importa)
create or replace function public.care_sync_safe(p jsonb)
returns jsonb language sql immutable set search_path = ''
as $$ select coalesce(p, '{}'::jsonb) - public.care_sync_clinical_fields() - '__erro_frequencia' $$;

-- Valor atual de um campo (paciente ou acompanhamento aberto) como texto
create or replace function public.care_patient_field(p_patient uuid, p_field text)
returns text language plpgsql stable security definer
set search_path = ''
as $$
declare v text;
begin
  if not p_field = any(public.care_sync_fields()) then return null; end if;
  if p_field = any(public.care_sync_episode_fields()) then
    execute format('select (%I)::text from public.care_episodes where patient_id = $1 and status <> ''ENCERRADO'' order by included_at desc limit 1', p_field)
      into v using p_patient;
  else
    execute format('select (%I)::text from public.patients where id = $1', p_field) into v using p_patient;
  end if;
  return v;
end $$;

create or replace function public.care_patient_set_field(p_patient uuid, p_field text, p_value text, p_run uuid)
returns void language plpgsql security definer
set search_path = ''
as $$
begin
  if not p_field = any(public.care_sync_fields()) then raise exception 'Campo não permitido: %', p_field; end if;
  if p_field = any(public.care_sync_episode_fields()) then
    if p_field = 'next_visit_at' then
      update public.care_episodes set next_visit_at = p_value::date where patient_id = p_patient and status <> 'ENCERRADO';
    else
      execute format('update public.care_episodes set %I = $1 where patient_id = $2 and status <> ''ENCERRADO''', p_field)
        using p_value, p_patient;
    end if;
    update public.patients set last_synced_at = now(), source_version = coalesce(p_run, source_version) where id = p_patient;
  elsif p_field = 'birth_date' then
    update public.patients set birth_date = p_value::date, last_synced_at = now(), source_version = p_run where id = p_patient;
  else
    execute format('update public.patients set %I = $1, last_synced_at = now(), source_version = $2 where id = $3', p_field)
      using p_value, p_run, p_patient;
  end if;
end $$;

-- Campos complementares: diagnóstico vira registro clínico a validar; médicos entram na equipe.
-- Age só quando o valor mudou em relação à base. Devolve os campos NÃO aplicados (ficam fora da base,
-- para serem aplicados quando alguém com permissão rodar a sincronização).
create or replace function public.care_sync_apply_extras(p_patient uuid, p_mapped jsonb, p_base jsonb, p_run uuid,
                                                         p_source uuid, p_key text, p_row int)
returns text[] language plpgsql security definer
set search_path = ''
as $$
declare v text; f text; v_demo boolean; v_skip text[] := '{}';
begin
  select is_demo into v_demo from public.patients where id = p_patient;
  v := p_mapped->>'diagnostico';
  if v is not null and v is distinct from (p_base->>'diagnostico') then
    if auth.uid() is not null and not public.has_cap('palliative_care', 'care.view_clinical') then
      v_skip := array_append(v_skip, 'diagnostico');
      insert into public.care_sync_changes (run_id, source_id, source_key, row_number, patient_id, kind, field, status, message)
      values (p_run, p_source, p_key, p_row, p_patient, 'ERRO', 'diagnostico', 'INFORMATIVO',
              'Diagnóstico não importado: seu perfil não tem acesso clínico. Peça a uma coordenadora para sincronizar.');
    else
      insert into public.care_events (patient_id, category, title, description, clinical, source, is_demo)
      values (p_patient, 'AVALIACAO', 'Diagnóstico informado na planilha da Comissão', v, true, 'SINCRONIZACAO', v_demo);
      insert into public.care_sync_changes (run_id, source_id, source_key, row_number, patient_id, kind, field, status, message)
      values (p_run, p_source, p_key, p_row, p_patient, 'ATUALIZADO', 'diagnostico', 'INFORMATIVO',
              'Diagnóstico registrado na linha do tempo como registro clínico, aguardando validação profissional.');
    end if;
  end if;
  foreach f in array array['medico_rota','medico_paliativista'] loop
    v := p_mapped->>f;
    if v is null or v is not distinct from (p_base->>f) or char_length(v) < 2 then continue; end if;
    if not exists (select 1 from public.care_team_members m where m.patient_id = p_patient and m.active and public.norm(m.name) = public.norm(v)) then
      insert into public.care_team_members (patient_id, name, role_label, is_reference, notes, source, is_demo)
      values (p_patient, v, 'MEDICO', f = 'medico_paliativista',
              case f when 'medico_rota' then 'Médico de rota (planilha da Comissão)' else 'Médico paliativista (planilha da Comissão)' end,
              'SINCRONIZACAO', v_demo);
    end if;
    insert into public.care_sync_changes (run_id, source_id, source_key, row_number, patient_id, kind, field, sheet_value, base_value, status, message)
    values (p_run, p_source, p_key, p_row, p_patient, 'ATUALIZADO', f, v, p_base->>f, 'INFORMATIVO',
            case when p_base ? f then 'Médico mudou na planilha: o novo entrou na equipe; o anterior foi mantido (revise a equipe).'
                 else 'Médico incluído na equipe do paciente.' end);
  end loop;
  return v_skip;
end $$;

-- 4. Motor da sincronização (mesmo de 007, com campos do acompanhamento, complementares e
--    proteção de dados clínicos nas telas de revisão) ---------------------------------------
create or replace function public.care_sync_ingest(p_source uuid, p_trigger text, p_rows jsonb, p_dry_run boolean default false)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare
  s record; r jsonb; v_run uuid; v_key text; v_vals jsonb; v_mapped jsonb; v_rownum int;
  v_sr record; v_patient uuid; f text; sv text; bv text; cv text; v_dup uuid;
  v_seen text[] := '{}'; v_skip text[] := '{}'; v_changed boolean; v_row_upd boolean; v_counts jsonb; v_result jsonb; v_preview jsonb;
  c_read int := 0; c_ident int := 0; c_new int := 0; c_upd int := 0; c_same int := 0; c_ign int := 0;
  c_dup int := 0; c_conf int := 0; c_err int := 0; c_miss int := 0;
  v_is_demo boolean := coalesce((select value #>> '{}' from public.system_settings where key = 'platform.environment'), 'DEMONSTRACAO') = 'DEMONSTRACAO';
begin
  -- Quem pode: o robô (sem usuário, via service_role) ou quem tem care.import/care.sync
  if auth.uid() is not null and not (public.has_cap('palliative_care', 'care.import') or public.has_cap('palliative_care', 'care.sync')) then
    raise exception 'Sem permissão para sincronizar.' using errcode = '42501';
  end if;
  select * into s from public.care_sync_sources where id = p_source;
  if s.id is null then raise exception 'Fonte de sincronização não encontrada.'; end if;
  if s.stopped_at is not null then raise exception 'Esta sincronização foi encerrada definitivamente.'; end if;
  if coalesce(array_length(s.key_columns, 1), 0) = 0 then raise exception 'Defina as colunas do identificador estável antes de sincronizar.'; end if;
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'Formato de linhas inválido.'; end if;
  if jsonb_array_length(p_rows) > 20000 then raise exception 'Limite de 20.000 linhas por execução.'; end if;
  -- Sem execuções simultâneas da mesma fonte
  if not pg_try_advisory_xact_lock(hashtext('care_sync:' || p_source::text)) then
    raise exception 'Já existe uma sincronização desta fonte em andamento.';
  end if;

  begin  -- subtransação: na prévia, tudo é desfeito no final
    insert into public.care_sync_runs (source_id, trigger_kind, content_hash)
    values (p_source, case when p_dry_run then 'PREVIA' else p_trigger end, md5(p_rows::text))
    returning id into v_run;
    perform set_config('cia.sync_run', v_run::text, true);   -- ações automáticas deste lote são marcadas como da sincronização

    for r in select * from jsonb_array_elements(p_rows) loop
      c_read := c_read + 1;
      v_rownum := (r->>'row')::int;
      v_vals := coalesce(r->'values', '{}'::jsonb);
      -- identificador estável = colunas-chave normalizadas
      select string_agg(upper(btrim(regexp_replace(coalesce(v_vals->>k, ''), '\s+', ' ', 'g'))), '|' order by ord)
        into v_key from unnest(s.key_columns) with ordinality as t(k, ord);
      if v_key is null or replace(v_key, '|', '') = '' then
        c_ign := c_ign + 1;
        insert into public.care_sync_changes (run_id, source_id, row_number, kind, status, message)
        values (v_run, p_source, v_rownum, 'IGNORADO', 'INFORMATIVO', 'Linha sem identificador: não importada.');
        continue;
      end if;
      if v_key = any(v_seen) then
        c_dup := c_dup + 1;
        insert into public.care_sync_changes (run_id, source_id, source_key, row_number, kind, status, message, row_data)
        values (v_run, p_source, v_key, v_rownum, 'DUPLICIDADE', 'PENDENTE_REVISAO', 'Identificador repetido na planilha: só a primeira linha foi considerada.', public.care_sync_safe(public.care_sync_map_row(s.mapping, v_vals)));
        continue;
      end if;
      v_seen := v_seen || v_key;
      c_ident := c_ident + 1;

      -- aplica o mapeamento cabeçalho → campo, normalizando
      v_mapped := public.care_sync_map_row(s.mapping, v_vals);
      if v_mapped ? '__erro_frequencia' then
        c_err := c_err + 1;
        insert into public.care_sync_changes (run_id, source_id, source_key, row_number, kind, field, sheet_value, status, message)
        values (v_run, p_source, v_key, v_rownum, 'ERRO', 'care_situation', v_mapped->>'__erro_frequencia', 'INFORMATIVO',
                'Valor da coluna Frequência não reconhecido: frequência/situação não importadas. Revise manualmente.');
        v_mapped := v_mapped - '__erro_frequencia';
      end if;
      if not (v_mapped ? 'next_visit_at') and exists (select 1 from jsonb_each(s.mapping) m where m.value #>> '{}' = 'next_visit_at' and nullif(btrim(coalesce(v_vals->>m.key, '')), '') is not null) then
        c_err := c_err + 1;
        insert into public.care_sync_changes (run_id, source_id, source_key, row_number, kind, field, sheet_value, status, message)
        values (v_run, p_source, v_key, v_rownum, 'ERRO', 'next_visit_at',
                left((select v_vals->>m.key from jsonb_each(s.mapping) m where m.value #>> '{}' = 'next_visit_at' limit 1), 60), 'INFORMATIVO',
                'Data agendada em texto livre: não importada (nenhuma data é presumida). Revise manualmente.');
      end if;
      if not (v_mapped ? 'birth_date') and exists (select 1 from jsonb_each(s.mapping) m where m.value #>> '{}' = 'birth_date' and nullif(btrim(coalesce(v_vals->>m.key, '')), '') is not null) then
        c_err := c_err + 1;
        insert into public.care_sync_changes (run_id, source_id, source_key, row_number, kind, field, status, message)
        values (v_run, p_source, v_key, v_rownum, 'ERRO', 'birth_date', 'INFORMATIVO', 'Data de nascimento em formato não reconhecido: campo não importado.');
      end if;

      select * into v_sr from public.care_sync_rows where source_id = p_source and source_key = v_key;
      if v_sr.ignored then
        c_ign := c_ign + 1;
        update public.care_sync_rows set last_run_id = v_run, last_seen_at = now(), missing_since = null where source_id = p_source and source_key = v_key;
        continue;
      end if;
      if v_sr.source_key is not null and v_sr.patient_id is null and exists (
           select 1 from public.care_sync_changes x where x.source_id = p_source and x.source_key = v_key and x.kind = 'DUPLICIDADE' and x.status = 'PENDENTE_REVISAO') then
        c_dup := c_dup + 1;   -- já aguardando revisão: não cria outra pendência (idempotência)
        update public.care_sync_rows set last_run_id = v_run, last_seen_at = now(), missing_since = null where source_id = p_source and source_key = v_key;
        continue;
      end if;

      if v_sr.source_key is null or v_sr.patient_id is null then
        -- linha nova: procurar paciente já existente (sem vínculo) para evitar duplicidade
        if coalesce(v_mapped->>'full_name', '') = '' then
          c_err := c_err + 1;
          insert into public.care_sync_changes (run_id, source_id, source_key, row_number, kind, status, message, row_data)
          values (v_run, p_source, v_key, v_rownum, 'ERRO', 'INFORMATIVO', 'Linha nova sem nome do paciente: não importada.', public.care_sync_safe(v_mapped));
          continue;
        end if;
        select p.id into v_dup from public.patients p
         where p.archived_at is null
           and ((v_mapped ? 'external_id' and p.external_id = v_mapped->>'external_id')
             or (p.name_norm = public.norm(v_mapped->>'full_name')
                 and (not v_mapped ? 'birth_date' or p.birth_date is null or p.birth_date = (v_mapped->>'birth_date')::date)))
           and not exists (select 1 from public.care_sync_rows x where x.patient_id = p.id and x.source_id = p_source)
         limit 1;
        if v_dup is not null then
          c_dup := c_dup + 1;
          insert into public.care_sync_changes (run_id, source_id, source_key, row_number, patient_id, kind, status, message, row_data)
          values (v_run, p_source, v_key, v_rownum, v_dup, 'DUPLICIDADE', 'PENDENTE_REVISAO',
                  'Já existe paciente com mesmo nome/nascimento ou identificador. Confirme se é a mesma pessoa.', public.care_sync_safe(v_mapped));
          insert into public.care_sync_rows (source_id, source_key, base, first_run_id, last_run_id, last_seen_at)
          values (p_source, v_key, '{}'::jsonb, v_run, v_run, now())
          on conflict (source_id, source_key) do update set last_run_id = v_run, last_seen_at = now(), missing_since = null;
          continue;
        end if;
        insert into public.patients (full_name, social_name, birth_date, external_id, health_plan, care_modality, address_raw,
                                     neighborhood, city, state, cep, is_demo, import_batch_id, source, source_key, last_synced_at, source_version)
        values (v_mapped->>'full_name', v_mapped->>'social_name', (v_mapped->>'birth_date')::date, v_mapped->>'external_id',
                v_mapped->>'health_plan', v_mapped->>'care_modality', v_mapped->>'address_raw', v_mapped->>'neighborhood',
                v_mapped->>'city', v_mapped->>'state', v_mapped->>'cep', v_is_demo, v_run, 'SINCRONIZACAO', v_key, now(), v_run)
        returning id into v_patient;
        insert into public.care_episodes (patient_id, inclusion_reason, is_demo)
        values (v_patient, 'Cadastro importado da planilha da comissão (' || s.name || ').', v_is_demo);
        insert into public.care_events (patient_id, category, title, description, source, is_demo)
        values (v_patient, 'INCLUSAO', 'Inclusão no Programa de Cuidados Paliativos', 'Importado pela sincronização: ' || s.name, 'SINCRONIZACAO', v_is_demo);
        for f in select unnest(public.care_sync_episode_fields()) loop
          if v_mapped ? f then perform public.care_patient_set_field(v_patient, f, v_mapped->>f, v_run); end if;
        end loop;
        v_skip := public.care_sync_apply_extras(v_patient, v_mapped, '{}'::jsonb, v_run, p_source, v_key, v_rownum);
        insert into public.care_sync_rows (source_id, source_key, patient_id, base, base_hash, first_run_id, last_run_id, last_seen_at)
        values (p_source, v_key, v_patient, v_mapped - v_skip, md5((v_mapped - v_skip)::text), v_run, v_run, now())
        on conflict (source_id, source_key) do update set patient_id = excluded.patient_id, base = excluded.base,
          base_hash = excluded.base_hash, last_run_id = v_run, last_seen_at = now(), missing_since = null;
        insert into public.care_sync_changes (run_id, source_id, source_key, row_number, patient_id, kind, status, row_data, message)
        values (v_run, p_source, v_key, v_rownum, v_patient, 'NOVO', 'APLICADO', public.care_sync_safe(v_mapped), 'Novo paciente cadastrado.');
        c_new := c_new + 1;
        continue;
      end if;

      -- linha já vinculada: comparação em 3 vias campo a campo
      v_changed := false; v_row_upd := false;
      if v_sr.base_hash is not distinct from md5(v_mapped::text) then
        c_same := c_same + 1;
        update public.care_sync_rows set last_run_id = v_run, last_seen_at = now(), missing_since = null
         where source_id = p_source and source_key = v_key;
        continue;
      end if;
      for f in select jsonb_object_keys(v_mapped) loop
        if f = any(public.care_sync_extra_fields()) then continue; end if;   -- tratados à parte (não sobrescrevem)
        sv := v_mapped->>f;                          -- planilha agora (nunca nulo aqui: vazio não apaga)
        bv := v_sr.base->>f;                         -- última versão importada
        cv := public.care_patient_field(v_sr.patient_id, f);  -- sistema agora
        if sv is not distinct from bv then continue; end if;       -- planilha não mudou este campo
        if sv is not distinct from cv then continue; end if;       -- sistema já tem o mesmo valor
        v_changed := true;
        if cv is null or cv is not distinct from bv then
          -- sistema não foi alterado desde a última importação
          if s.review_updates then
            insert into public.care_sync_changes (run_id, source_id, source_key, row_number, patient_id, kind, field, sheet_value, system_value, base_value, status, message)
            values (v_run, p_source, v_key, v_rownum, v_sr.patient_id, 'ATUALIZADO', f, sv, cv, bv, 'PENDENTE_REVISAO', 'Atualização aguardando revisão.');
          else
            perform public.care_patient_set_field(v_sr.patient_id, f, sv, v_run);
            insert into public.care_sync_changes (run_id, source_id, source_key, row_number, patient_id, kind, field, sheet_value, system_value, base_value, previous_value, status)
            values (v_run, p_source, v_key, v_rownum, v_sr.patient_id, 'ATUALIZADO', f, sv, cv, bv, cv, 'APLICADO');
          end if;
          v_row_upd := true;
        else
          -- planilha e sistema mudaram de formas diferentes: revisão humana
          c_conf := c_conf + 1;
          insert into public.care_sync_changes (run_id, source_id, source_key, row_number, patient_id, kind, field, sheet_value, system_value, base_value, status, message)
          values (v_run, p_source, v_key, v_rownum, v_sr.patient_id, 'CONFLITO', f, sv, cv, bv, 'PENDENTE_REVISAO',
                  'O valor foi alterado no sistema e também na planilha. O sistema foi preservado.');
        end if;
      end loop;
      v_skip := public.care_sync_apply_extras(v_sr.patient_id, v_mapped, v_sr.base, v_run, p_source, v_key, v_rownum);
      if not v_changed then c_same := c_same + 1; end if;
      if v_row_upd then c_upd := c_upd + 1; end if;
      -- a base passa a ser a versão atual da planilha (campos vazios mantêm a base anterior)
      update public.care_sync_rows set base = (v_sr.base || v_mapped) - v_skip, base_hash = md5((v_mapped - v_skip)::text),
             last_run_id = v_run, last_seen_at = now(), missing_since = null
       where source_id = p_source and source_key = v_key;
      update public.patients set last_synced_at = now() where id = v_sr.patient_id and not v_changed;
    end loop;

    -- linhas que sumiram da planilha: apenas sinaliza (nunca exclui o paciente)
    with gone as (
      update public.care_sync_rows set missing_since = coalesce(missing_since, now())
       where source_id = p_source and not (source_key = any(v_seen)) and missing_since is null
      returning source_key, patient_id
    ), ins as (
      insert into public.care_sync_changes (run_id, source_id, source_key, patient_id, kind, status, message)
      select v_run, p_source, source_key, patient_id, 'AUSENTE', 'INFORMATIVO', 'Linha não encontrada na planilha. O paciente foi mantido no sistema.' from gone
      returning 1
    ) select count(*) into c_miss from ins;

    update public.care_sync_runs set status = 'CONCLUIDO', finished_at = now(), rows_read = c_read, identified = c_ident,
      created = c_new, updated = c_upd, unchanged = c_same, ignored = c_ign, duplicates = c_dup, conflicts = c_conf,
      errors = c_err, missing = c_miss
     where id = v_run;
    if not p_dry_run then
      update public.care_sync_sources set last_run_at = now(),
        next_run_at = public.care_sync_next_run(frequency_hours, now())
       where id = p_source;
    end if;

    v_counts := jsonb_build_object('lidas', c_read, 'identificadas', c_ident, 'novas', c_new, 'atualizadas', c_upd,
      'sem_alteracao', c_same, 'ignoradas', c_ign, 'duplicidades', c_dup, 'conflitos', c_conf, 'erros', c_err, 'ausentes', c_miss);
    if p_dry_run then
      select coalesce(jsonb_agg(jsonb_build_object('linha', row_number, 'chave', source_key, 'tipo', kind, 'campo', field,
               'planilha', sheet_value, 'sistema', system_value, 'mensagem', message, 'dados', public.care_sync_safe(row_data)) order by row_number), '[]'::jsonb)
        into v_preview from (select * from public.care_sync_changes where run_id = v_run limit 1000) x;
      raise exception using errcode = 'P0001', message = 'CIA_SYNC_DRY_RUN';
    end if;
  exception when others then
    if sqlerrm = 'CIA_SYNC_DRY_RUN' then
      return jsonb_build_object('previa', true, 'contagens', v_counts, 'alteracoes', v_preview);
    end if;
    raise;
  end;
  return jsonb_build_object('run_id', v_run, 'previa', false, 'contagens', v_counts);
end $$;

-- 5. Revisão humana (cadastro novo também recebe frequência/situação/agendamento) --------
create or replace function public.care_sync_decide(p_change uuid, p_approve boolean, p_link_patient uuid default null)
returns void language plpgsql security definer
set search_path = ''
as $$
declare c record; v_patient uuid; cv text; v_is_demo boolean; f text;
begin
  if not (public.has_cap('palliative_care', 'care.sync') or public.has_cap('palliative_care', 'care.import')) then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  select * into c from public.care_sync_changes where id = p_change for update;
  perform set_config('cia.sync_run', coalesce(c.run_id::text, ''), true);
  if c.id is null or c.status <> 'PENDENTE_REVISAO' then raise exception 'Alteração não encontrada ou já decidida.'; end if;
  if p_approve then
    if c.kind in ('ATUALIZADO','CONFLITO') then
      cv := public.care_patient_field(c.patient_id, c.field);
      perform public.care_patient_set_field(c.patient_id, c.field, c.sheet_value, c.run_id);
      update public.care_sync_changes set previous_value = cv where id = p_change;
    elsif c.kind = 'DUPLICIDADE' then
      if p_link_patient is not null then
        v_patient := p_link_patient;   -- é a mesma pessoa: vincula; o sistema é preservado, só campos vazios são completados
        if not exists (select 1 from public.patients where id = v_patient) then raise exception 'Paciente não encontrado.'; end if;
        for f in select jsonb_object_keys(coalesce(c.row_data, '{}'::jsonb)) loop
          if f = any(public.care_sync_fields()) and public.care_patient_field(v_patient, f) is null then
            perform public.care_patient_set_field(v_patient, f, c.row_data->>f, c.run_id);
          end if;
        end loop;
      else
        if coalesce(c.row_data->>'full_name', '') = '' then raise exception 'Linha sem nome: não é possível cadastrar.'; end if;
        v_is_demo := coalesce((select value #>> '{}' from public.system_settings where key = 'platform.environment'), 'DEMONSTRACAO') = 'DEMONSTRACAO';
        insert into public.patients (full_name, social_name, birth_date, external_id, health_plan, care_modality, address_raw,
          neighborhood, city, state, cep, is_demo, import_batch_id, source, source_key, last_synced_at, source_version)
        values (c.row_data->>'full_name', c.row_data->>'social_name', (c.row_data->>'birth_date')::date, c.row_data->>'external_id',
          c.row_data->>'health_plan', c.row_data->>'care_modality', c.row_data->>'address_raw', c.row_data->>'neighborhood',
          c.row_data->>'city', c.row_data->>'state', c.row_data->>'cep', v_is_demo, c.run_id, 'SINCRONIZACAO', c.source_key, now(), c.run_id)
        returning id into v_patient;
        insert into public.care_episodes (patient_id, inclusion_reason, is_demo) values (v_patient, 'Cadastro importado da planilha (após revisão).', v_is_demo);
        insert into public.care_events (patient_id, category, title, source, is_demo) values (v_patient, 'INCLUSAO', 'Inclusão no Programa de Cuidados Paliativos', 'SINCRONIZACAO', v_is_demo);
        for f in select unnest(public.care_sync_episode_fields()) loop
          if c.row_data ? f then perform public.care_patient_set_field(v_patient, f, c.row_data->>f, c.run_id); end if;
        end loop;
      end if;
      if c.source_key is not null then
        update public.care_sync_rows set patient_id = v_patient, base = coalesce(c.row_data, '{}'::jsonb),
               base_hash = md5(coalesce(c.row_data, '{}'::jsonb)::text), ignored = false
         where source_id = c.source_id and source_key = c.source_key;
      end if;
      update public.care_sync_changes set patient_id = v_patient where id = p_change;
    end if;
  end if;
  if not p_approve and c.kind = 'DUPLICIDADE' and c.source_key is not null then
    -- recusado: a linha não será importada nas próximas execuções (até ser reativada)
    update public.care_sync_rows set ignored = true where source_id = c.source_id and source_key = c.source_key and patient_id is null;
  end if;
  update public.care_sync_changes set status = case when p_approve then 'APROVADO' else 'REJEITADO' end,
    decided_by = auth.uid(), decided_by_name = public.care_actor_name(), decided_at = now()
   where id = p_change;
end $$;

-- 6. Reversão: pendências automáticas intocadas e equipe vinda da planilha não impedem desfazer --
create or replace function public.care_sync_revert(p_run uuid)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare c record; v_rev int := 0; v_kept int := 0; cv text;
begin
  if not public.has_cap('palliative_care', 'care.sync') then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  if not exists (select 1 from public.care_sync_runs where id = p_run and status = 'CONCLUIDO') then
    raise exception 'Lote não encontrado ou não pode ser revertido.';
  end if;
  for c in select * from public.care_sync_changes where run_id = p_run and status in ('APLICADO','APROVADO') and kind in ('ATUALIZADO','CONFLITO') order by created_at desc loop
    cv := public.care_patient_field(c.patient_id, c.field);
    if cv is not distinct from c.sheet_value then
      perform public.care_patient_set_field(c.patient_id, c.field, c.previous_value, null);
      update public.care_sync_rows set base = case when c.base_value is null then base - c.field else jsonb_set(base, array[c.field], to_jsonb(c.base_value)) end, base_hash = null
       where source_id = c.source_id and source_key = c.source_key;
      update public.care_sync_changes set status = 'REVERTIDO' where id = c.id; v_rev := v_rev + 1;
    else v_kept := v_kept + 1; end if;
  end loop;
  for c in select * from public.care_sync_changes where run_id = p_run and kind = 'NOVO' and status = 'APLICADO' loop
    if exists (select 1 from public.care_events e where e.patient_id = c.patient_id and e.source not in ('SINCRONIZACAO','SISTEMA'))
       or exists (select 1 from public.care_tasks t where t.patient_id = c.patient_id and (t.source <> 'AUTOMATICO' or t.status <> 'PENDENTE'))
       or exists (select 1 from public.care_event_validations v join public.care_events e on e.id = v.event_id where e.patient_id = c.patient_id)
       or exists (select 1 from public.care_documents d where d.patient_id = c.patient_id)
       or exists (select 1 from public.care_team_members m where m.patient_id = c.patient_id and m.source <> 'SINCRONIZACAO')
       or exists (select 1 from public.care_contacts k where k.patient_id = c.patient_id) then
      v_kept := v_kept + 1;
    else
      delete from public.care_sync_rows where source_id = c.source_id and source_key = c.source_key;
      delete from public.patients where id = c.patient_id;
      update public.care_sync_changes set status = 'REVERTIDO' where id = c.id; v_rev := v_rev + 1;
    end if;
  end loop;
  update public.care_sync_runs set status = 'REVERTIDO' where id = p_run;
  return jsonb_build_object('revertidos', v_rev, 'mantidos_por_terem_registros_novos', v_kept);
end $$;

-- 7. Permissões: funções internas não são chamáveis diretamente ---------------------------
revoke execute on function public.care_sync_apply_extras(uuid, jsonb, jsonb, uuid, uuid, text, int),
  public.care_episodes_situation_after(), public.care_patient_field(uuid, text),
  public.care_patient_set_field(uuid, text, text, uuid) from public, anon, authenticated;
