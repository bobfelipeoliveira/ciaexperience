-- =====================================================================
-- 009 — CIA SYNC: transição da planilha da Comissão (decisão da coordenação, 07/12/2026)
--   • Os pacientes ATUAIS (sem Nº Atendimento) entram por uma IMPORTAÇÃO ÚNICA, com revisão de
--     homônimos. A fonte se encerra sozinha depois da importação; daí em diante, esses pacientes
--     são atualizados NO SISTEMA (a planilha não os sobrescreve).
--   • Pacientes NOVOS entram na planilha com "Nº Atendimento" (e, se possível, data de nascimento);
--     o robô sincroniza somente por esse número.
--   • Linha sem número: se for um paciente atual, é ignorada em silêncio; se não for, aparece para
--     revisão ("preencha o Nº Atendimento") — nenhum paciente novo some sem aviso.
--   • Identificador só com o nome é recusado pelo banco, exceto na importação única.
--   • Identificador comparado sem diferença de acento/caixa/espaços.
-- Idempotente. Requer 007 e 008 (se a 007 ou a 008 forem reexecutadas, execute a 009 em seguida).
-- =====================================================================
alter table public.care_sync_sources add column if not exists one_shot boolean not null default false;
alter table public.care_sync_sources add column if not exists legacy_source_id uuid references public.care_sync_sources(id) on delete set null;
alter table public.care_sync_runs add column if not exists legacy_skipped int not null default 0;

create or replace function public.care_sync_ingest(p_source uuid, p_trigger text, p_rows jsonb, p_dry_run boolean default false)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare
  s record; r jsonb; v_run uuid; v_key text; v_vals jsonb; v_mapped jsonb; v_rownum int;
  v_sr record; v_patient uuid; f text; sv text; bv text; cv text; v_dup uuid;
  v_seen text[] := '{}'; v_skip text[] := '{}'; v_changed boolean; v_row_upd boolean; v_counts jsonb; v_result jsonb; v_preview jsonb;
  c_read int := 0; c_ident int := 0; c_new int := 0; c_upd int := 0; c_same int := 0; c_ign int := 0;
  c_legacy int := 0; v_name text; c_dup int := 0; c_conf int := 0; c_err int := 0; c_miss int := 0;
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
  -- Identificador só com o nome: permitido apenas na importação única dos pacientes atuais (com revisão de homônimos)
  if not s.one_shot and not exists (select 1 from unnest(s.key_columns) k where coalesce(s.mapping->>k, '') <> 'full_name') then
    raise exception 'O identificador não pode ser só o nome. Use o Nº Atendimento (ou marque a fonte como importação única).';
  end if;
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
      select string_agg(upper(coalesce(public.norm(v_vals->>k), '')), '|' order by ord)   -- sem diferença de acento, caixa e espaços
        into v_key from unnest(s.key_columns) with ordinality as t(k, ord);
      if v_key is null or replace(v_key, '|', '') = '' then
        c_ign := c_ign + 1;
        v_name := public.care_sync_map_row(s.mapping, v_vals)->>'full_name';
        -- paciente atual (já trazido pela importação única): atualizado no sistema, não pela planilha
        if s.legacy_source_id is not null and v_name is not null and exists (
             select 1 from public.care_sync_rows r join public.patients p on p.id = r.patient_id
              where r.source_id = s.legacy_source_id and p.name_norm = public.norm(v_name)) then
          c_legacy := c_legacy + 1;
          continue;
        end if;
        insert into public.care_sync_changes (run_id, source_id, row_number, kind, status, message, row_data)
        values (v_run, p_source, v_rownum, 'IGNORADO', 'INFORMATIVO',
                case when s.legacy_source_id is not null
                     then 'Linha sem Nº Atendimento e sem cadastro correspondente: não importada. Preencha o Nº Atendimento na planilha.'
                     else 'Linha sem identificador: não importada.' end,
                case when v_name is not null then jsonb_build_object('full_name', v_name) end);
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
      errors = c_err, missing = c_miss, legacy_skipped = c_legacy
     where id = v_run;
    if not p_dry_run then
      update public.care_sync_sources set last_run_at = now(),
        next_run_at = case when one_shot then null else public.care_sync_next_run(frequency_hours, now()) end,
        -- importação única: encerra sozinha (as revisões pendentes continuam decidíveis e o lote, reversível)
        active = case when one_shot then false else active end,
        stopped_at = case when one_shot then now() else stopped_at end
       where id = p_source;
    end if;

    v_counts := jsonb_build_object('lidas', c_read, 'identificadas', c_ident, 'novas', c_new, 'atualizadas', c_upd,
      'sem_alteracao', c_same, 'ignoradas', c_ign, 'atuais_sem_numero', c_legacy, 'duplicidades', c_dup, 'conflitos', c_conf, 'erros', c_err, 'ausentes', c_miss);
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
