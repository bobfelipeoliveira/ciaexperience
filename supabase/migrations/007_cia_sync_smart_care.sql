-- =====================================================================
-- CIA EXPERIENCE — 007 · CIA SYNC (planilha → sistema) + SMART CARE
-- Execute DEPOIS da 006. Idempotente. Não apaga dados existentes.
--
-- CIA SYNC (temporário, até o CIA EXPERIENCE substituir a planilha):
--  • Identificador estável escolhido pela coordenação (uma ou mais colunas);
--    nunca só o nome, nunca a posição da linha.
--  • Comparação em 3 vias: última versão importada (base) × planilha atual ×
--    sistema atual. Alteração feita no sistema NUNCA é sobrescrita
--    automaticamente: vira CONFLITO para revisão humana.
--  • Célula vazia na planilha não apaga nada. Linha removida da planilha não
--    remove o paciente (fica marcada como "ausente da planilha").
--  • Idempotente (mesma planilha → nenhuma alteração nova), sem execuções
--    simultâneas (trava por fonte), auditado e com reversão por lote.
--  • A planilha original nunca é alterada (acesso somente leitura).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Linha do tempo: novas categorias, documento vinculado, validação
-- ---------------------------------------------------------------------
alter table public.care_events drop constraint if exists care_events_category_check;
alter table public.care_events add constraint care_events_category_check check (category in (
  'INCLUSAO','AVALIACAO','VISITA','CONTATO_FAMILIAR','INTERCORRENCIA','HOSPITALIZACAO','REMOCAO','SOLICITACAO',
  'DOCUMENTO','PLANO_DE_CUIDADO','DECISAO_COMISSAO','COMUNICACAO','ENCERRAMENTO','ANOTACAO','CORRECAO',
  'EVOLUCAO','SOLICITACAO_TERAPIA','ORIENTACAO','ATUALIZACAO_CADASTRAL','OUTRO'));
alter table public.care_events drop constraint if exists care_events_source_check;
alter table public.care_events add constraint care_events_source_check
  check (source in ('MANUAL','BLOCO_INTELIGENTE','IMPORTACAO','SINCRONIZACAO','SISTEMA','CONNECT'));
alter table public.care_events add column if not exists document_id uuid references public.care_documents(id) on delete set null;

-- Validação de registros clínicos (tabela à parte: a linha do tempo continua imutável)
create table if not exists public.care_event_validations (
  event_id        uuid primary key references public.care_events(id) on delete cascade,
  validated_by    uuid default auth.uid() references auth.users(id) on delete set null,
  validated_name  text,
  validated_at    timestamptz not null default now(),
  notes           text check (char_length(notes) <= 1000)
);
alter table public.care_event_validations enable row level security;
revoke all on public.care_event_validations from anon, authenticated;
grant select on public.care_event_validations to authenticated;
drop policy if exists cevv_select on public.care_event_validations;
create policy cevv_select on public.care_event_validations for select to authenticated
  using (exists (select 1 from public.care_events e where e.id = event_id));

create or replace function public.care_validate_event(p_event uuid, p_notes text default null)
returns void language plpgsql security definer
set search_path = ''
as $$
begin
  if not public.has_cap('palliative_care', 'care.validate_clinical') then
    raise exception 'Somente profissionais habilitados (coordenação) validam registros clínicos.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.care_events e where e.id = p_event and e.clinical and public.care_can_see_patient(e.patient_id)) then
    raise exception 'Registro clínico não encontrado.';
  end if;
  insert into public.care_event_validations (event_id, validated_by, validated_name, notes)
  values (p_event, auth.uid(), public.care_actor_name(), nullif(btrim(coalesce(p_notes, '')), ''))
  on conflict (event_id) do nothing;
end $$;
drop trigger if exists audit_cevv on public.care_event_validations;
create trigger audit_cevv after insert on public.care_event_validations for each row execute function public.audit_row_change('palliative_care');

-- ---------------------------------------------------------------------
-- 2. Origem dos dados do paciente
-- ---------------------------------------------------------------------
alter table public.patients add column if not exists source text not null default 'MANUAL';
alter table public.patients drop constraint if exists patients_source_check;
alter table public.patients add constraint patients_source_check check (source in ('MANUAL','IMPORTACAO','SINCRONIZACAO','BLOCO_INTELIGENTE'));
alter table public.patients add column if not exists source_key text;
alter table public.patients add column if not exists last_synced_at timestamptz;
alter table public.patients add column if not exists source_version uuid;

-- ---------------------------------------------------------------------
-- 3. Perfil "Referência do Programa" (ex.: Helda) e capacidade de sincronização
-- ---------------------------------------------------------------------
insert into public.module_roles (module_key, role, label, description, sort_order) values
  ('palliative_care', 'referencia_programa', 'Referência do Programa',
   'Consulta, cadastra e atualiza pacientes, registra evoluções e visitas, anexa documentos, cria pendências e usa o bloco inteligente. Registros clínicos aguardam validação da coordenação.', 35)
on conflict (module_key, role) do update set label = excluded.label, description = excluded.description;

insert into public.role_capabilities (module_key, role, capability)
select 'palliative_care', 'referencia_programa', c from unnest(array[
  'care.view','care.view_all','care.view_clinical','care.create','care.edit','care.attach','care.manage_tasks','care.import','intel.view']) c
on conflict do nothing;
-- quem administra o CIA SYNC
insert into public.role_capabilities (module_key, role, capability)
select 'palliative_care', r, 'care.sync' from unnest(array['coord_medica','coord_assistencial']) r
on conflict do nothing;

-- ---------------------------------------------------------------------
-- 4. CIA SYNC: tabelas
-- ---------------------------------------------------------------------
create table if not exists public.care_sync_sources (
  id               uuid primary key default gen_random_uuid(),
  name             text not null check (char_length(btrim(name)) between 3 and 120),
  kind             text not null default 'GOOGLE_SHEETS' check (kind in ('GOOGLE_SHEETS','ARQUIVO')),
  spreadsheet_id   text check (spreadsheet_id ~ '^[A-Za-z0-9_-]{20,100}$'),
  sheet_range      text check (char_length(sheet_range) <= 120),     -- ex.: 'Pacientes!A1:AZ'
  header_row       int not null default 1 check (header_row between 1 and 50),
  key_columns      text[] not null default '{}',                     -- colunas que formam o identificador estável
  mapping          jsonb not null default '{}'::jsonb,               -- { "Cabeçalho da planilha": "campo_do_sistema" | "ignorar" }
  active           boolean not null default false,
  frequency_hours  int not null default 6 check (frequency_hours in (6, 12, 24)),
  review_updates   boolean not null default true,                    -- atualizações exigem revisão humana?
  last_run_at      timestamptz,
  next_run_at      timestamptz,
  stopped_at       timestamptz,                                      -- encerramento definitivo (migração concluída)
  created_at       timestamptz not null default now(),
  created_by       uuid default auth.uid() references auth.users(id) on delete set null,
  updated_at       timestamptz not null default now()
);

create table if not exists public.care_sync_runs (
  id             uuid primary key default gen_random_uuid(),
  source_id      uuid not null references public.care_sync_sources(id) on delete cascade,
  trigger_kind   text not null check (trigger_kind in ('AGENDADO','MANUAL','ARQUIVO','PREVIA')),
  status         text not null default 'EXECUTANDO' check (status in ('EXECUTANDO','CONCLUIDO','FALHOU','REVERTIDO')),
  started_at     timestamptz not null default now(),
  finished_at    timestamptz,
  rows_read      int not null default 0,
  identified     int not null default 0,
  created        int not null default 0,
  updated        int not null default 0,
  unchanged      int not null default 0,
  ignored        int not null default 0,
  duplicates     int not null default 0,
  conflicts      int not null default 0,
  errors         int not null default 0,
  missing        int not null default 0,
  content_hash   text,
  error_message  text check (char_length(error_message) <= 2000),
  created_by     uuid default auth.uid() references auth.users(id) on delete set null
);
create unique index if not exists care_sync_one_running on public.care_sync_runs (source_id) where status = 'EXECUTANDO';
create index if not exists care_sync_runs_idx on public.care_sync_runs (source_id, started_at desc);

-- Vínculo estável linha-da-planilha ↔ paciente, com a última versão importada (base)
create table if not exists public.care_sync_rows (
  source_id      uuid not null references public.care_sync_sources(id) on delete cascade,
  source_key     text not null,
  patient_id     uuid references public.patients(id) on delete set null,
  base           jsonb not null default '{}'::jsonb,
  base_hash      text,
  first_run_id   uuid,
  last_run_id    uuid,
  last_seen_at   timestamptz,
  missing_since  timestamptz,
  ignored        boolean not null default false,   -- revisor decidiu não importar esta linha
  primary key (source_id, source_key)
);
create index if not exists care_sync_rows_patient on public.care_sync_rows (patient_id);

create table if not exists public.care_sync_changes (
  id              uuid primary key default gen_random_uuid(),
  run_id          uuid not null references public.care_sync_runs(id) on delete cascade,
  source_id       uuid not null references public.care_sync_sources(id) on delete cascade,
  source_key      text,
  row_number      int,
  patient_id      uuid references public.patients(id) on delete set null,
  kind            text not null check (kind in ('NOVO','ATUALIZADO','IGNORADO','DUPLICIDADE','CONFLITO','ERRO','AUSENTE')),
  field           text,
  sheet_value     text,
  system_value    text,
  base_value      text,
  previous_value  text,           -- valor do sistema antes de aplicar (para reverter)
  row_data        jsonb,          -- dados mapeados da linha (para NOVO/DUPLICIDADE)
  status          text not null check (status in ('APLICADO','PENDENTE_REVISAO','APROVADO','REJEITADO','REVERTIDO','INFORMATIVO')),
  message         text check (char_length(message) <= 500),
  decided_by      uuid references auth.users(id) on delete set null,
  decided_by_name text,
  decided_at      timestamptz,
  created_at      timestamptz not null default now()
);
create index if not exists care_sync_changes_run on public.care_sync_changes (run_id, kind);
create index if not exists care_sync_changes_pending on public.care_sync_changes (status) where status = 'PENDENTE_REVISAO';

drop trigger if exists css_touch on public.care_sync_sources;
create trigger css_touch before update on public.care_sync_sources for each row execute function public.touch_updated_at();
drop trigger if exists audit_css on public.care_sync_sources;
create trigger audit_css after insert or update or delete on public.care_sync_sources for each row execute function public.audit_row_change('palliative_care');
drop trigger if exists audit_csr on public.care_sync_runs;
create trigger audit_csr after insert or update on public.care_sync_runs for each row execute function public.audit_row_change('palliative_care');

alter table public.care_sync_sources enable row level security;
alter table public.care_sync_runs enable row level security;
alter table public.care_sync_rows enable row level security;
alter table public.care_sync_changes enable row level security;
revoke all on public.care_sync_sources, public.care_sync_runs, public.care_sync_rows, public.care_sync_changes from anon, authenticated;
grant select on public.care_sync_sources, public.care_sync_runs, public.care_sync_changes to authenticated;
grant insert, update on public.care_sync_sources to authenticated;

drop policy if exists css_select on public.care_sync_sources;
create policy css_select on public.care_sync_sources for select to authenticated
  using (public.has_cap('palliative_care', 'care.sync') or public.has_cap('palliative_care', 'care.import'));
drop policy if exists css_insert on public.care_sync_sources;
create policy css_insert on public.care_sync_sources for insert to authenticated with check (public.has_cap('palliative_care', 'care.sync'));
drop policy if exists css_update on public.care_sync_sources;
create policy css_update on public.care_sync_sources for update to authenticated
  using (public.has_cap('palliative_care', 'care.sync')) with check (public.has_cap('palliative_care', 'care.sync'));
drop policy if exists csr_select on public.care_sync_runs;
create policy csr_select on public.care_sync_runs for select to authenticated
  using (public.has_cap('palliative_care', 'care.sync') or public.has_cap('palliative_care', 'care.import'));
drop policy if exists csc_select on public.care_sync_changes;
create policy csc_select on public.care_sync_changes for select to authenticated
  using (public.has_cap('palliative_care', 'care.sync') or public.has_cap('palliative_care', 'care.import'));
-- care_sync_rows: sem acesso direto (contém a base importada); só pelas funções.

-- ---------------------------------------------------------------------
-- 5. Normalização de valores vindos da planilha
-- ---------------------------------------------------------------------
create or replace function public.care_parse_date(p text)
returns date language plpgsql immutable
set search_path = ''
as $$
declare v text := btrim(coalesce(p, '')); m text[]; d date;
begin
  if v = '' then return null; end if;
  m := regexp_match(v, '^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$');
  if m is not null then
    d := make_date(case when length(m[3]) = 2 then 2000 + m[3]::int - case when m[3]::int > 30 then 100 else 0 end else m[3]::int end, m[2]::int, m[1]::int);
    return d;
  end if;
  m := regexp_match(v, '^(\d{4})-(\d{2})-(\d{2})');
  if m is not null then return make_date(m[1]::int, m[2]::int, m[3]::int); end if;
  if v ~ '^\d{5}$' then return date '1899-12-30' + v::int; end if;   -- número de série do Excel/Sheets
  return null;
exception when others then return null;
end $$;

-- Campos do paciente que a sincronização pode preencher
create or replace function public.care_sync_fields()
returns text[] language sql immutable
set search_path = ''
as $$ select array['full_name','social_name','birth_date','external_id','health_plan','care_modality','address_raw','neighborhood','city','state','cep'] $$;

create or replace function public.care_sync_norm_value(p_field text, p_value text)
returns text language sql immutable
set search_path = ''
as $$
  select case
    when nullif(btrim(coalesce(p_value, '')), '') is null then null
    when p_field = 'birth_date' then public.care_parse_date(p_value)::text
    when p_field = 'state' then upper(left(btrim(p_value), 2))
    when p_field = 'cep' then case when regexp_replace(p_value, '\D', '', 'g') ~ '^\d{8}$'
                                   then substr(regexp_replace(p_value, '\D', '', 'g'), 1, 5) || '-' || substr(regexp_replace(p_value, '\D', '', 'g'), 6, 3) end
    when p_field = 'full_name' then btrim(regexp_replace(p_value, '\s+', ' ', 'g'))
    else left(btrim(regexp_replace(p_value, '\s+', ' ', 'g')), 500)
  end
$$;

-- Valor atual de um campo do paciente como texto (para comparação)
create or replace function public.care_patient_field(p_patient uuid, p_field text)
returns text language plpgsql stable security definer
set search_path = ''
as $$
declare v text;
begin
  if not p_field = any(public.care_sync_fields()) then return null; end if;
  execute format('select (%I)::text from public.patients where id = $1', p_field) into v using p_patient;
  return v;
end $$;

-- Grava um campo (somente campos permitidos)
create or replace function public.care_patient_set_field(p_patient uuid, p_field text, p_value text, p_run uuid)
returns void language plpgsql security definer
set search_path = ''
as $$
begin
  if not p_field = any(public.care_sync_fields()) then raise exception 'Campo não permitido: %', p_field; end if;
  if p_field = 'birth_date' then
    update public.patients set birth_date = p_value::date, last_synced_at = now(), source_version = p_run where id = p_patient;
  else
    execute format('update public.patients set %I = $1, last_synced_at = now(), source_version = $2 where id = $3', p_field)
      using p_value, p_run, p_patient;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 6. Motor da sincronização (usado pelo robô e pela importação de arquivo)
--   p_rows: [{"row": 2, "values": {"Cabeçalho": "valor", ...}}, ...]
--   p_dry_run: calcula tudo e desfaz (prévia para revisão)
-- ---------------------------------------------------------------------
create or replace function public.care_sync_ingest(p_source uuid, p_trigger text, p_rows jsonb, p_dry_run boolean default false)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare
  s record; r jsonb; v_run uuid; v_key text; v_vals jsonb; v_mapped jsonb; v_rownum int;
  v_sr record; v_patient uuid; f text; sv text; bv text; cv text; v_dup uuid;
  v_seen text[] := '{}'; v_changed boolean; v_row_upd boolean; v_counts jsonb; v_result jsonb; v_preview jsonb;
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
        values (v_run, p_source, v_key, v_rownum, 'DUPLICIDADE', 'PENDENTE_REVISAO', 'Identificador repetido na planilha: só a primeira linha foi considerada.', v_vals);
        continue;
      end if;
      v_seen := v_seen || v_key;
      c_ident := c_ident + 1;

      -- aplica o mapeamento cabeçalho → campo, normalizando
      select coalesce(jsonb_object_agg(m.value #>> '{}', public.care_sync_norm_value(m.value #>> '{}', v_vals->>m.key))
                        filter (where (m.value #>> '{}') = any(public.care_sync_fields())), '{}'::jsonb)
        into v_mapped from jsonb_each(s.mapping) m;
      v_mapped := jsonb_strip_nulls(v_mapped);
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
          values (v_run, p_source, v_key, v_rownum, 'ERRO', 'INFORMATIVO', 'Linha nova sem nome do paciente: não importada.', v_mapped);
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
                  'Já existe paciente com mesmo nome/nascimento ou identificador. Confirme se é a mesma pessoa.', v_mapped);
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
        insert into public.care_sync_rows (source_id, source_key, patient_id, base, base_hash, first_run_id, last_run_id, last_seen_at)
        values (p_source, v_key, v_patient, v_mapped, md5(v_mapped::text), v_run, v_run, now())
        on conflict (source_id, source_key) do update set patient_id = excluded.patient_id, base = excluded.base,
          base_hash = excluded.base_hash, last_run_id = v_run, last_seen_at = now(), missing_since = null;
        insert into public.care_sync_changes (run_id, source_id, source_key, row_number, patient_id, kind, status, row_data, message)
        values (v_run, p_source, v_key, v_rownum, v_patient, 'NOVO', 'APLICADO', v_mapped, 'Novo paciente cadastrado.');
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
      if not v_changed then c_same := c_same + 1; end if;
      if v_row_upd then c_upd := c_upd + 1; end if;
      -- a base passa a ser a versão atual da planilha (campos vazios mantêm a base anterior)
      update public.care_sync_rows set base = v_sr.base || v_mapped, base_hash = md5(v_mapped::text),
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
               'planilha', sheet_value, 'sistema', system_value, 'mensagem', message, 'dados', row_data) order by row_number), '[]'::jsonb)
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

-- Próxima execução: horários fixos de Brasília (00h, 06h, 12h, 18h) respeitando a frequência
create or replace function public.care_sync_next_run(p_hours int, p_from timestamptz)
returns timestamptz language sql stable
set search_path = ''
as $$
  select min(t) from (
    select ((date_trunc('day', p_from at time zone 'America/Sao_Paulo') + make_interval(hours => h)) at time zone 'America/Sao_Paulo') + make_interval(days => d) as t
    from generate_series(0, 1) d, generate_series(0, 18, greatest(p_hours, 6)) h
  ) x where t > p_from
$$;

-- Registra falha de uma execução (chamado pelo robô quando a leitura da planilha falha)
create or replace function public.care_sync_fail(p_source uuid, p_trigger text, p_message text)
returns uuid language plpgsql security definer
set search_path = ''
as $$
declare v uuid;
begin
  if auth.uid() is not null and not public.has_cap('palliative_care', 'care.sync') then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  insert into public.care_sync_runs (source_id, trigger_kind, status, finished_at, error_message)
  values (p_source, p_trigger, 'FALHOU', now(), left(p_message, 2000)) returning id into v;
  perform public.notify_users(public.module_staff_ids('palliative_care', array['coord_medica','coord_assistencial']), 'palliative_care',
    'care_sync_failed', 'warning', 'CIA SYNC: falha na sincronização', left(p_message, 200), '/care/sync', 'care_sync_fail:' || v::text);
  return v;
end $$;

-- Fontes que o robô deve processar agora
create or replace function public.care_sync_due_sources()
returns setof public.care_sync_sources language sql stable security definer
set search_path = ''
as $$
  select * from public.care_sync_sources
   where kind = 'GOOGLE_SHEETS' and active and stopped_at is null
     and (next_run_at is null or next_run_at <= now() + interval '10 minutes')
$$;

-- Revisão humana de uma alteração pendente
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

-- Reversão de um lote: desfaz cadastros e atualizações que ninguém mexeu depois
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
       or exists (select 1 from public.care_tasks t where t.patient_id = c.patient_id)
       or exists (select 1 from public.care_documents d where d.patient_id = c.patient_id)
       or exists (select 1 from public.care_team_members m where m.patient_id = c.patient_id)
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

-- Encerramento definitivo (quando o CIA EXPERIENCE substituir a planilha)
create or replace function public.care_sync_stop(p_source uuid)
returns void language plpgsql security definer
set search_path = ''
as $$
begin
  if not public.has_cap('palliative_care', 'care.sync') then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  update public.care_sync_sources set active = false, stopped_at = now(), next_run_at = null where id = p_source;
end $$;

-- Pendências de revisão entram no painel
create or replace function public.care_sync_pending_count()
returns int language sql stable security invoker
set search_path = ''
as $$ select count(*)::int from public.care_sync_changes where status = 'PENDENTE_REVISAO' $$;

revoke execute on function public.care_validate_event(uuid, text), public.care_sync_ingest(uuid, text, jsonb, boolean),
  public.care_sync_fail(uuid, text, text), public.care_sync_due_sources(), public.care_sync_decide(uuid, boolean, uuid),
  public.care_sync_revert(uuid), public.care_sync_stop(uuid), public.care_sync_pending_count(),
  public.care_patient_field(uuid, text), public.care_patient_set_field(uuid, text, text, uuid),
  public.care_sync_next_run(int, timestamptz) from public, anon;
revoke execute on function public.care_patient_field(uuid, text), public.care_patient_set_field(uuid, text, text, uuid),
  public.care_sync_due_sources() from authenticated;
grant execute on function public.care_validate_event(uuid, text), public.care_sync_ingest(uuid, text, jsonb, boolean),
  public.care_sync_fail(uuid, text, text), public.care_sync_decide(uuid, boolean, uuid), public.care_sync_revert(uuid),
  public.care_sync_stop(uuid), public.care_sync_pending_count(), public.care_sync_next_run(int, timestamptz) to authenticated;
grant execute on function public.care_sync_ingest(uuid, text, jsonb, boolean), public.care_sync_fail(uuid, text, text),
  public.care_sync_due_sources() to service_role;

-- ---------------------------------------------------------------------
-- 7. Documentos: Word (.docx) e texto; texto extraído guardado junto
-- ---------------------------------------------------------------------
alter table public.care_documents drop constraint if exists care_documents_mime_type_check;
alter table public.care_documents add constraint care_documents_mime_type_check check (mime_type in (
  'application/pdf','image/jpeg','image/png','image/webp','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','text/csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document','text/plain'));
alter table public.care_documents add column if not exists extracted_text text check (char_length(extracted_text) <= 200000);
alter table public.care_documents add column if not exists extraction_method text check (char_length(extraction_method) <= 40);
update storage.buckets set allowed_mime_types = array['application/pdf','image/jpeg','image/png','image/webp',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','text/csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document','text/plain']
 where id = 'care-documents';

-- Contadores de atenção (respeitam o RLS de quem consulta)
create or replace function public.care_attention_extra()
returns jsonb language sql stable security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'clinicos_aguardando_validacao', (select count(*) from public.care_events e
        where e.clinical and e.category not in ('INCLUSAO','ENCERRAMENTO')
          and not exists (select 1 from public.care_event_validations v where v.event_id = e.id)),
    'sync_aguardando_revisao', (select count(*) from public.care_sync_changes where status = 'PENDENTE_REVISAO')
  )
$$;
revoke execute on function public.care_attention_extra() from public, anon;
grant execute on function public.care_attention_extra() to authenticated;
