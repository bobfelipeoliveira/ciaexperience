-- =====================================================================
-- 014 — EDUCAÇÃO PERMANENTE (vídeos "Conhecimento que Cuida")
-- Execute DEPOIS de 001…013. Idempotente (pode rodar de novo sem problema).
-- NÃO apaga nem altera dados existentes. NÃO mexe no recebimento/envio do WhatsApp.
--
-- • Biblioteca de vídeos educativos em armazenamento PRIVADO (sem link público permanente).
-- • Encaminhamento a paciente e/ou número de telefone: cada envio fica registrado
--   (quem, quando, vídeo, destino, canal). O link enviado expira (padrão 30 dias).
-- • WhatsApp oficial: somente dentro da janela de 24 h (sem modelos pagos).
--   Fora da janela: abrir o WhatsApp do computador com a mensagem pronta, ou copiar.
-- • Nada é enviado automaticamente: toda ação depende do clique de uma pessoa.
-- =====================================================================

-- 1. Módulo e perfis -------------------------------------------------------
update public.modules set name = 'Educação Permanente', active = true,
       description = 'Biblioteca de vídeos educativos e encaminhamento a pacientes, famílias e profissionais.'
 where key = 'training';

insert into public.module_roles (module_key, role, label, description, sort_order) values
  ('training', 'coord_educacao',   'Coordenação da educação', 'Cadastra e valida vídeos, encaminha e vê indicadores.', 10),
  ('training', 'envio_educacao',   'Encaminhamento de vídeos', 'Assiste e encaminha vídeos a pacientes e telefones.', 20),
  ('training', 'leitor_educacao',  'Consulta de vídeos',       'Somente assiste aos vídeos.', 30)
on conflict do nothing;
insert into public.role_capabilities (module_key, role, capability)
select 'training', r, c from (values
  ('coord_educacao',  array['edu.view','edu.send','edu.reports','edu.manage']),
  ('envio_educacao',  array['edu.view','edu.send']),
  ('leitor_educacao', array['edu.view'])
) as v(r, caps), unnest(caps) as c
on conflict do nothing;
-- Quem já atende na Central recebe o perfil equivalente (pode ser retirado na tela de usuários)
insert into public.user_roles (user_id, role, module_key)
select r.user_id, case r.role when 'coord_atendimento' then 'coord_educacao' when 'atendente' then 'envio_educacao' else 'leitor_educacao' end,
       'training'
  from public.user_roles r
 where r.module_key = 'communication' and r.role in ('coord_atendimento','atendente','leitor')
on conflict do nothing;

insert into public.system_settings (key, value, description) values
  ('edu.link_days', '30'::jsonb, 'Validade (em dias) do link do vídeo enviado a pacientes e telefones.')
on conflict (key) do nothing;

create or replace function public.edu_require(p_cap text)
returns void language plpgsql stable security definer
set search_path = ''
as $$
begin
  if not public.has_cap('training', p_cap) then
    raise exception 'Sem permissão para esta ação na Educação Permanente.' using errcode = '42501';
  end if;
end $$;

-- 2. Biblioteca ------------------------------------------------------------
create table if not exists public.edu_materials (
  id              uuid primary key default gen_random_uuid(),
  series          text not null default 'Conhecimento que Cuida' check (char_length(series) between 2 and 80),
  episode         int check (episode between 1 and 999),
  title           text not null check (char_length(btrim(title)) between 3 and 150),
  theme           text check (char_length(theme) <= 80),
  description     text check (char_length(description) <= 2000),
  audience        text not null default 'PROFISSIONAL' check (audience in ('PROFISSIONAL','PACIENTE_FAMILIA','AMBOS')),
  storage_path    text check (char_length(storage_path) <= 300),
  mime_type       text check (mime_type in ('video/mp4','video/webm')),
  size_bytes      bigint check (size_bytes between 0 and 52428800),
  duration_s      int check (duration_s between 0 and 36000),
  validated_by    text check (char_length(validated_by) <= 150),
  validated_at    date,
  active          boolean not null default true,
  created_at      timestamptz not null default now(),
  created_by      uuid default auth.uid(),
  updated_at      timestamptz not null default now(),
  updated_by      uuid
);
create unique index if not exists edu_materials_episode_uq on public.edu_materials (series, episode) where episode is not null;

-- 3. Encaminhamentos (registro permanente) ---------------------------------
create table if not exists public.edu_shares (
  id              uuid primary key default gen_random_uuid(),
  material_id     uuid not null references public.edu_materials(id) on delete restrict,
  patient_id      uuid references public.patients(id) on delete set null,
  recipient_name  text check (char_length(recipient_name) <= 150),
  phone_digits    text check (phone_digits ~ '^[0-9]{10,15}$'),
  contact_key     text check (char_length(contact_key) <= 128),
  channel         text not null check (channel in ('WHATSAPP_OFICIAL','WHATSAPP_COMPUTADOR','COPIA')),
  status          text not null default 'REGISTRADO' check (status in ('REGISTRADO','ENVIADO','FALHOU')),
  error_detail    text check (char_length(error_detail) <= 300),
  link_expires_at timestamptz,
  note            text check (char_length(note) <= 500),
  created_at      timestamptz not null default now(),
  created_by      uuid default auth.uid(),
  created_by_name text,
  check (patient_id is not null or phone_digits is not null or contact_key is not null)
);
create index if not exists edu_shares_material_idx on public.edu_shares (material_id, created_at desc);
create index if not exists edu_shares_patient_idx on public.edu_shares (patient_id, created_at desc);

alter table public.edu_materials enable row level security;
alter table public.edu_shares enable row level security;
revoke all on public.edu_materials, public.edu_shares from anon;
revoke insert, update, delete on public.edu_materials, public.edu_shares from authenticated;
grant select on public.edu_materials, public.edu_shares to authenticated;

drop policy if exists edu_materials_read on public.edu_materials;
create policy edu_materials_read on public.edu_materials for select to authenticated
  using (public.has_cap('training', 'edu.view') and (active or public.has_cap('training', 'edu.manage')));
drop policy if exists edu_shares_read on public.edu_shares;
create policy edu_shares_read on public.edu_shares for select to authenticated
  using (public.has_cap('training', 'edu.reports') or (created_by = auth.uid() and public.has_cap('training', 'edu.send')));

-- 4. Armazenamento PRIVADO dos vídeos (até 50 MB por arquivo) -----------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('edu-videos', 'edu-videos', false, 52428800, array['video/mp4','video/webm'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "edu videos read" on storage.objects;
create policy "edu videos read" on storage.objects for select to authenticated
  using (bucket_id = 'edu-videos' and public.has_cap('training', 'edu.view'));
drop policy if exists "edu videos upload" on storage.objects;
create policy "edu videos upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'edu-videos' and public.has_cap('training', 'edu.manage'));
drop policy if exists "edu videos delete" on storage.objects;
create policy "edu videos delete" on storage.objects for delete to authenticated
  using (bucket_id = 'edu-videos' and public.has_cap('training', 'edu.manage'));
-- Sem política de UPDATE: para trocar um vídeo, envie um arquivo novo.

-- 5. Funções ---------------------------------------------------------------
create or replace function public.edu_save_material(p jsonb)
returns uuid language plpgsql security definer
set search_path = ''
as $$
declare v_id uuid := nullif(p->>'id', '')::uuid; v_path text := nullif(btrim(p->>'storage_path'), '');
begin
  perform public.edu_require('edu.manage');
  if v_path is not null and (v_path !~ '^[A-Za-z0-9/_.-]+$' or v_path like '%..%' or char_length(v_path) not between 5 and 300) then raise exception 'Caminho do arquivo inválido.'; end if;
  if v_id is null then
    insert into public.edu_materials (series, episode, title, theme, description, audience, storage_path, mime_type,
                                      size_bytes, duration_s, validated_by, validated_at, active, updated_by)
    values (coalesce(nullif(btrim(p->>'series'), ''), 'Conhecimento que Cuida'), nullif(p->>'episode', '')::int,
            btrim(p->>'title'), nullif(btrim(p->>'theme'), ''), nullif(btrim(p->>'description'), ''),
            coalesce(nullif(p->>'audience', ''), 'PROFISSIONAL'), v_path, nullif(p->>'mime_type', ''),
            nullif(p->>'size_bytes', '')::bigint, nullif(p->>'duration_s', '')::int,
            nullif(btrim(p->>'validated_by'), ''), nullif(p->>'validated_at', '')::date,
            coalesce((p->>'active')::boolean, true), auth.uid())
    returning id into v_id;
  else
    update public.edu_materials set
      series = coalesce(nullif(btrim(p->>'series'), ''), series),
      episode = case when p ? 'episode' then nullif(p->>'episode', '')::int else episode end,
      title = coalesce(nullif(btrim(p->>'title'), ''), title),
      theme = case when p ? 'theme' then nullif(btrim(p->>'theme'), '') else theme end,
      description = case when p ? 'description' then nullif(btrim(p->>'description'), '') else description end,
      audience = coalesce(nullif(p->>'audience', ''), audience),
      storage_path = coalesce(v_path, storage_path),
      mime_type = coalesce(nullif(p->>'mime_type', ''), mime_type),
      size_bytes = coalesce(nullif(p->>'size_bytes', '')::bigint, size_bytes),
      duration_s = coalesce(nullif(p->>'duration_s', '')::int, duration_s),
      validated_by = case when p ? 'validated_by' then nullif(btrim(p->>'validated_by'), '') else validated_by end,
      validated_at = case when p ? 'validated_at' then nullif(p->>'validated_at', '')::date else validated_at end,
      active = coalesce((p->>'active')::boolean, active),
      updated_at = now(), updated_by = auth.uid()
    where id = v_id;
    if not found then raise exception 'Vídeo não encontrado.'; end if;
  end if;
  return v_id;
exception when unique_violation then
  raise exception 'Já existe um vídeo com esse número de episódio nesta série.';
end $$;

-- Contatos do paciente (familiares com consentimento e conversas do WhatsApp oficial)
create or replace function public.edu_patient_contacts(p_patient uuid)
returns table (source text, name text, relationship text, phone_digits text, consent text,
               contact_key text, last_at timestamptz, window_open boolean)
language plpgsql stable security definer
set search_path = ''
as $$
begin
  perform public.edu_require('edu.send');
  return query
  select 'CADASTRO'::text, c.name, c.relationship,
         nullif(regexp_replace(coalesce(nullif(c.whatsapp, ''), c.phone, ''), '\D', '', 'g'), ''),
         c.consent_status, null::text, null::timestamptz, null::boolean
    from public.care_contacts c
   where c.patient_id = p_patient and coalesce(c.consent_status, 'PENDENTE') <> 'REVOGADO'
  union all
  select 'WHATSAPP'::text, coalesce(cv.requester_name, 'Conversa ' || cv.code), cv.requester_relation,
         nullif(regexp_replace(coalesce(cv.phone, ''), '\D', '', 'g'), ''), null::text, cv.contact_key,
         w.at, (w.at > now() - interval '23 hours 55 minutes')
    from public.cx_conversations cv
    left join lateral (select max(coalesce(m.sent_at, m.received_at)) as at from public.connect_wa_messages m
                        where m.contact_key = cv.contact_key and m.from_wa_id is not null) w on true
   where cv.patient_id = p_patient and cv.contact_key is not null
   order by 1, 2;
end $$;

-- Procura conversa do WhatsApp oficial pelo número (para enviar dentro da janela de 24 h)
create or replace function public.edu_contact_by_phone(p_phone text)
returns table (contact_key text, last_at timestamptz, window_open boolean)
language plpgsql stable security definer
set search_path = ''
as $$
declare v_d text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
begin
  perform public.edu_require('edu.send');
  if char_length(v_d) < 10 then return; end if;
  if char_length(v_d) in (10, 11) then v_d := '55' || v_d; end if;
  return query
  select m.contact_key, max(coalesce(m.sent_at, m.received_at)),
         max(coalesce(m.sent_at, m.received_at)) > now() - interval '23 hours 55 minutes'
    from public.connect_wa_messages m
   where m.from_wa_id is not null
     and (m.from_wa_id = v_d
          -- celulares brasileiros podem chegar com ou sem o 9º dígito
          or (v_d ~ '^55[0-9]{2}9[0-9]{8}$' and m.from_wa_id = substr(v_d, 1, 4) || substr(v_d, 6))
          or (v_d ~ '^55[0-9]{10}$' and m.from_wa_id = substr(v_d, 1, 4) || '9' || substr(v_d, 5)))
   group by m.contact_key
   order by 2 desc limit 1;
end $$;

create or replace function public.edu_log_share(p jsonb)
returns uuid language plpgsql security definer
set search_path = ''
as $$
declare
  v_id uuid; v_mat public.edu_materials; v_phone text := nullif(regexp_replace(coalesce(p->>'phone', ''), '\D', '', 'g'), '');
  v_days int := coalesce((select (value #>> '{}')::int from public.system_settings where key = 'edu.link_days'), 30);
begin
  perform public.edu_require('edu.send');
  select * into v_mat from public.edu_materials where id = nullif(p->>'material_id', '')::uuid and active;
  if not found then raise exception 'Vídeo não encontrado ou desativado.'; end if;
  if v_phone is not null and char_length(v_phone) in (10, 11) then v_phone := '55' || v_phone; end if;
  if v_phone is not null and v_phone !~ '^[0-9]{12,15}$' then raise exception 'Telefone inválido. Use DDD + número.'; end if;
  if nullif(p->>'patient_id', '') is null and v_phone is null and nullif(p->>'contact_key', '') is null then
    raise exception 'Informe o paciente e/ou o número de telefone.';
  end if;
  if (select count(*) from public.edu_shares where created_by = auth.uid() and created_at > now() - interval '1 minute') >= 30 then
    raise exception 'Muitos encaminhamentos em pouco tempo. Aguarde um minuto.';
  end if;
  insert into public.edu_shares (material_id, patient_id, recipient_name, phone_digits, contact_key, channel, status,
                                 link_expires_at, note, created_by_name)
  values (v_mat.id, nullif(p->>'patient_id', '')::uuid, nullif(left(btrim(p->>'recipient_name'), 150), ''), v_phone,
          nullif(p->>'contact_key', ''), p->>'channel',
          case when p->>'channel' = 'WHATSAPP_OFICIAL' then 'REGISTRADO' else 'ENVIADO' end,
          now() + make_interval(days => greatest(1, least(v_days, 365))), nullif(left(btrim(p->>'note'), 500), ''),
          (select pr.full_name from public.profiles pr where pr.id = auth.uid()))
  returning id into v_id;
  return v_id;
end $$;

-- Resultado do envio pelo WhatsApp oficial (somente quem registrou, uma única vez)
create or replace function public.edu_share_result(p_id uuid, p_ok boolean, p_detail text)
returns void language plpgsql security definer
set search_path = ''
as $$
begin
  perform public.edu_require('edu.send');
  update public.edu_shares set status = case when p_ok then 'ENVIADO' else 'FALHOU' end,
         error_detail = case when p_ok then null else left(p_detail, 300) end
   where id = p_id and created_by = auth.uid() and status = 'REGISTRADO' and channel = 'WHATSAPP_OFICIAL';
end $$;

create or replace function public.edu_report(p_from date, p_to date)
returns jsonb language plpgsql stable security definer
set search_path = ''
as $$
declare v jsonb;
begin
  perform public.edu_require('edu.reports');
  with s as (
    select s.*, m.title, m.episode from public.edu_shares s join public.edu_materials m on m.id = s.material_id
     where (s.created_at at time zone 'America/Sao_Paulo')::date between p_from and p_to)
  select jsonb_build_object(
    'total', (select count(*) from s),
    'enviados', (select count(*) from s where status = 'ENVIADO'),
    'falhas', (select count(*) from s where status = 'FALHOU'),
    'pacientes', (select count(distinct patient_id) from s),
    'por_canal', coalesce((select jsonb_object_agg(channel, n) from (select channel, count(*) n from s group by 1) x), '{}'::jsonb),
    'por_video', coalesce((select jsonb_agg(jsonb_build_object('episode', episode, 'title', title, 'n', n) order by n desc)
                             from (select episode, title, count(*) n from s group by 1, 2) x), '[]'::jsonb),
    'por_pessoa', coalesce((select jsonb_agg(jsonb_build_object('name', coalesce(created_by_name, '—'), 'n', n) order by n desc)
                              from (select created_by_name, count(*) n from s group by 1) x), '[]'::jsonb)
  ) into v;
  return v;
end $$;

-- A busca de paciente passa a valer também para quem encaminha vídeos
create or replace function public.patient_lookup(p_q text)
returns table (id uuid, full_name text, external_id text, birth_year int, health_plan text, city text)
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if not (public.has_cap('communication', 'connect.view') or public.has_cap('palliative_care', 'care.view')
          or public.has_cap('hospital_removals', 'removals.view') or public.has_cap('training', 'edu.send')) then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_q, ''))) < 3 then return; end if;
  return query
  select p.id, p.full_name, p.external_id, extract(year from p.birth_date)::int, p.health_plan, p.city
    from public.patients p
   where p.archived_at is null and (p.name_norm like '%' || public.norm(p_q) || '%' or p.external_id = btrim(p_q))
   order by p.full_name limit 20;
end $$;

-- 6. Quem executa o quê ----------------------------------------------------
revoke execute on function public.edu_require(text), public.edu_save_material(jsonb), public.edu_patient_contacts(uuid),
  public.edu_contact_by_phone(text), public.edu_log_share(jsonb), public.edu_share_result(uuid, boolean, text),
  public.edu_report(date, date), public.patient_lookup(text)
  from public, anon;
grant execute on function public.edu_save_material(jsonb), public.edu_patient_contacts(uuid),
  public.edu_contact_by_phone(text), public.edu_log_share(jsonb), public.edu_share_result(uuid, boolean, text),
  public.edu_report(date, date), public.patient_lookup(text)
  to authenticated;

notify pgrst, 'reload schema';
