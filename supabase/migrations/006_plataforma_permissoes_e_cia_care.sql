-- =====================================================================
-- CIA EXPERIENCE — 006 · PERMISSÕES POR CAPACIDADE + CIA CARE (base)
-- Programa de Cuidados Paliativos — cadastro central de pacientes,
-- acompanhamento, linha do tempo, rede de apoio, equipe, pendências e
-- documentos.
--
-- Execute DEPOIS do 001 a 005. Idempotente. NÃO apaga nem altera dados
-- existentes do módulo de coletas.
--
-- PRINCÍPIOS
--  • Administrador técnico NÃO tem acesso automático a informação clínica:
--    o CIA CARE usa has_cap(), que não dá "passe livre" ao admin.
--  • Profissional assistencial vê apenas pacientes aos quais está vinculado.
--  • Registros da linha do tempo não são apagados nem editados: correções
--    são novos registros (rastreabilidade).
--  • Nomenclatura: "paciente em cuidados paliativos" / "Programa de
--    Cuidados Paliativos". Nunca rotular a pessoa pelo programa (ver tests/nomenclatura).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Novos módulos da central de serviços
-- ---------------------------------------------------------------------
insert into public.modules (key, name, description, active, sort_order) values
  ('palliative_care', 'CIA CARE',         'Programa de Cuidados Paliativos: acompanhamento individualizado do cuidado.', true, 20),
  ('communication',   'CIA CONNECT',      'Comunicação integrada à API oficial do WhatsApp Business.', false, 30),
  ('training',        'CIA ACADEMY',      'Treinamento, educação permanente e conscientização.', false, 50),
  ('intelligence',    'CIA INTELLIGENCE', 'Indicadores, relatórios e inteligência gerencial.', false, 60)
on conflict (key) do nothing;

-- ---------------------------------------------------------------------
-- 2. Papéis por módulo e capacidades (RBAC + exceções por usuário)
-- ---------------------------------------------------------------------
create table if not exists public.module_roles (
  module_key   text not null references public.modules(key) on delete cascade,
  role         text not null check (role ~ '^[a-z_]{3,40}$'),
  label        text not null,
  description  text,
  sort_order   int not null default 100,
  primary key (module_key, role)
);

create table if not exists public.role_capabilities (
  module_key  text not null,
  role        text not null,
  capability  text not null check (capability ~ '^[a-z_.]{3,60}$'),
  primary key (module_key, role, capability),
  foreign key (module_key, role) references public.module_roles(module_key, role) on delete cascade
);

create table if not exists public.user_capability_overrides (
  user_id     uuid not null references public.profiles(id) on delete cascade,
  module_key  text not null references public.modules(key) on delete cascade,
  capability  text not null check (capability ~ '^[a-z_.]{3,60}$'),
  granted     boolean not null,
  reason      text check (char_length(reason) <= 300),
  set_by      uuid references auth.users(id) on delete set null,
  set_at      timestamptz not null default now(),
  primary key (user_id, module_key, capability)
);

-- Papéis do módulo de coletas (já existentes) passam a constar do catálogo
insert into public.module_roles (module_key, role, label, sort_order) values
  ('urine_collection', 'coordenacao', 'Coordenação', 10),
  ('urine_collection', 'tecnica', 'Técnica', 20)
on conflict do nothing;

-- Perfis do CIA CARE
insert into public.module_roles (module_key, role, label, description, sort_order) values
  ('palliative_care', 'coord_medica',        'Coordenação médica',        'Acesso completo, valida registros clínicos.', 10),
  ('palliative_care', 'coord_assistencial',  'Coordenação assistencial',  'Acesso completo, valida registros clínicos.', 20),
  ('palliative_care', 'membro_comissao',     'Membro da comissão',        'Acompanha todos os pacientes do programa.', 30),
  ('palliative_care', 'prof_assistencial',   'Profissional assistencial', 'Vê apenas os pacientes aos quais está vinculado.', 40),
  ('palliative_care', 'prof_administrativo', 'Profissional administrativo','Dados administrativos e operadoras; sem acesso clínico.', 50),
  ('palliative_care', 'visualizador',        'Visualizador autorizado',   'Somente leitura e indicadores.', 60)
on conflict do nothing;

-- Capacidades do CIA CARE
--  care.view            ver cadastro e ficha (resumo)
--  care.view_all        ver TODOS os pacientes do programa (sem isso: só os vinculados)
--  care.view_clinical   ver registros clínicos (linha do tempo clínica, documentos clínicos)
--  care.create / care.edit / care.archive / care.export / care.attach
--  care.manage_tasks    criar e atualizar pendências
--  care.validate_clinical  validar objetivos do cuidado e registros clínicos
--  care.manage_team     vincular profissionais ao paciente
--  care.audit           consultar a auditoria do CIA CARE
--  care.import          importar planilhas
--  intel.view           indicadores
--  connect.send         enviar mensagens (CIA CONNECT — etapa futura)
--  connect.approve_automations
insert into public.role_capabilities (module_key, role, capability)
select 'palliative_care', r, c from (values
  ('coord_medica', array['care.view','care.view_all','care.view_clinical','care.create','care.edit','care.archive','care.export','care.attach','care.manage_tasks','care.validate_clinical','care.manage_team','care.audit','care.import','intel.view','connect.send','connect.approve_automations']),
  ('coord_assistencial', array['care.view','care.view_all','care.view_clinical','care.create','care.edit','care.archive','care.export','care.attach','care.manage_tasks','care.validate_clinical','care.manage_team','care.audit','care.import','intel.view','connect.send','connect.approve_automations']),
  ('membro_comissao', array['care.view','care.view_all','care.view_clinical','care.create','care.edit','care.attach','care.manage_tasks','intel.view','connect.send']),
  ('prof_assistencial', array['care.view','care.view_clinical','care.create','care.edit','care.attach','care.manage_tasks','connect.send']),
  ('prof_administrativo', array['care.view','care.view_all','care.create','care.edit','care.attach','care.manage_tasks','care.import']),
  ('visualizador', array['care.view','care.view_all','intel.view'])
) as v(r, caps), unnest(caps) as c
on conflict do nothing;

-- user_roles passa a aceitar os papéis do catálogo (sem alterar registros)
alter table public.user_roles drop constraint if exists user_roles_role_check;
alter table public.user_roles drop constraint if exists user_roles_role_format;
alter table public.user_roles add constraint user_roles_role_format check (role ~ '^[a-z_]{3,40}$');

-- Tem a capacidade? (NÃO concede nada ao admin automaticamente)
create or replace function public.has_cap(p_module text, p_cap text)
returns boolean language sql stable security definer
set search_path = ''
as $$
  select public.is_approved()
    and exists (select 1 from public.modules m where m.key = p_module and m.active)
    and coalesce(
      (select o.granted from public.user_capability_overrides o
        where o.user_id = auth.uid() and o.module_key = p_module and o.capability = p_cap),
      exists (select 1 from public.user_roles r join public.role_capabilities c
                on c.module_key = r.module_key and c.role = r.role
               where r.user_id = auth.uid() and r.module_key = p_module and c.capability = p_cap)
    )
$$;

create or replace function public.my_caps(p_module text)
returns text[] language sql stable security definer
set search_path = ''
as $$
  select coalesce(array_agg(distinct c.capability order by c.capability), '{}')
  from (select capability from public.role_capabilities rc
          join public.user_roles r on r.module_key = rc.module_key and r.role = rc.role
         where r.user_id = auth.uid() and r.module_key = p_module
        union select capability from public.user_capability_overrides
         where user_id = auth.uid() and module_key = p_module and granted) c
  where public.has_cap(p_module, c.capability)
$$;

-- my_access passa a devolver também as capacidades por módulo e o catálogo de papéis
create or replace function public.my_access()
returns jsonb language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'profile', (select to_jsonb(p) - 'approved_by' from public.profiles p where p.id = auth.uid()),
    'sector',  (select s.name from public.profiles p join public.sectors s on s.id = p.sector_id where p.id = auth.uid()),
    'roles',   coalesce((select jsonb_agg(jsonb_build_object('role', r.role, 'module_key', r.module_key))
                         from public.user_roles r where r.user_id = auth.uid()), '[]'::jsonb),
    'modules', coalesce((select jsonb_agg(to_jsonb(m) order by m.sort_order) from public.modules m), '[]'::jsonb),
    'caps',    coalesce((select jsonb_object_agg(m.key, to_jsonb(public.my_caps(m.key))) from public.modules m where m.active), '{}'::jsonb),
    'environment', coalesce((select value from public.system_settings where key = 'platform.environment'), '"DEMONSTRACAO"'::jsonb)
  )
$$;

-- ADMIN: conceder/remover papel (agora valida pelo catálogo de cada módulo)
create or replace function public.admin_set_user_role(p_user uuid, p_role text, p_module text, p_grant boolean)
returns void language plpgsql security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores.' using errcode = '42501'; end if;
  if p_role = 'admin' then
    p_module := null;
  elsif p_module is null or not exists (select 1 from public.module_roles where module_key = p_module and role = p_role) then
    raise exception 'Papel inválido para este módulo.';
  end if;
  if p_grant then
    insert into public.user_roles (user_id, role, module_key, granted_by)
    values (p_user, p_role, p_module, auth.uid())
    on conflict do nothing;
  else
    if p_user = auth.uid() and p_role = 'admin' then
      raise exception 'Você não pode remover o seu próprio perfil de administrador.';
    end if;
    delete from public.user_roles
     where user_id = p_user and role = p_role and coalesce(module_key, '*') = coalesce(p_module, '*');
  end if;
end $$;

-- ADMIN: exceção de capacidade por usuário (granted null = remover exceção)
create or replace function public.admin_set_capability(p_user uuid, p_module text, p_cap text, p_granted boolean, p_reason text default null)
returns void language plpgsql security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores.' using errcode = '42501'; end if;
  if p_granted is null then
    delete from public.user_capability_overrides where user_id = p_user and module_key = p_module and capability = p_cap;
  else
    insert into public.user_capability_overrides (user_id, module_key, capability, granted, reason, set_by)
    values (p_user, p_module, p_cap, p_granted, left(p_reason, 300), auth.uid())
    on conflict (user_id, module_key, capability) do update
      set granted = excluded.granted, reason = excluded.reason, set_by = excluded.set_by, set_at = now();
  end if;
end $$;

drop trigger if exists audit_ucap on public.user_capability_overrides;
create trigger audit_ucap after insert or update or delete on public.user_capability_overrides
  for each row execute function public.audit_row_change('');

insert into public.system_settings (key, value, description) values
  ('platform.environment', '"DEMONSTRACAO"'::jsonb, 'DEMONSTRACAO ou PRODUCAO. Produção só após aprovação institucional.')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------
-- 3. Cadastro central de pacientes (compartilhado entre módulos)
-- ---------------------------------------------------------------------
create table if not exists public.patients (
  id                 uuid primary key default gen_random_uuid(),
  full_name          text not null check (char_length(btrim(full_name)) between 3 and 200),
  social_name        text check (char_length(social_name) <= 200),
  birth_date         date check (birth_date between '1900-01-01' and '2100-01-01'),
  external_id        text check (char_length(external_id) <= 60),          -- nº de atendimento / prontuário
  health_plan        text check (char_length(health_plan) <= 120),
  care_modality      text check (char_length(care_modality) <= 80),         -- modalidade assistencial
  address_raw        text check (char_length(address_raw) <= 500),
  address_street     text check (char_length(address_street) <= 200),
  address_number     text check (char_length(address_number) <= 20),
  address_complement text check (char_length(address_complement) <= 120),
  neighborhood       text check (char_length(neighborhood) <= 120),
  city               text check (char_length(city) <= 120),
  state              text check (state ~ '^[A-Z]{2}$'),
  cep                text check (cep ~ '^[0-9]{5}-?[0-9]{3}$'),
  latitude           numeric(9,6), longitude numeric(9,6),
  geo_precision      text check (geo_precision in ('BAIRRO','MUNICIPIO','ENDERECO','MANUAL')),
  name_norm          text,
  is_demo            boolean not null default false,
  import_batch_id    uuid,
  archived_at        timestamptz,
  archive_reason     text check (char_length(archive_reason) <= 300),
  created_at         timestamptz not null default now(),
  created_by         uuid default auth.uid() references auth.users(id) on delete set null,
  updated_at         timestamptz not null default now(),
  updated_by         uuid references auth.users(id) on delete set null
);
create index if not exists patients_name_idx on public.patients (name_norm);
create index if not exists patients_ext_idx on public.patients (external_id);
create index if not exists patients_city_idx on public.patients (city, neighborhood);
create index if not exists patients_plan_idx on public.patients (health_plan);
create index if not exists patients_batch_idx on public.patients (import_batch_id);

-- Acompanhamento no Programa de Cuidados Paliativos (um paciente pode ter mais de um, em épocas diferentes)
create table if not exists public.care_episodes (
  id                  uuid primary key default gen_random_uuid(),
  patient_id          uuid not null references public.patients(id) on delete cascade,
  status              text not null default 'ATIVO' check (status in ('ATIVO','SUSPENSO','ENCERRADO')),
  included_at         date not null default public.today_sp(),
  inclusion_reason    text check (char_length(inclusion_reason) <= 1000),
  care_goals          text check (char_length(care_goals) <= 4000),
  goals_validated_by  uuid references auth.users(id) on delete set null,
  goals_validated_name text,
  goals_validated_at  timestamptz,
  last_visit_at       date,
  next_visit_at       date,
  closed_at           date,
  closure_reason      text check (closure_reason in ('ALTA_DO_PROGRAMA','TRANSFERENCIA','OBITO','DESISTENCIA','OUTRO')),
  closure_notes       text check (char_length(closure_notes) <= 1000),
  is_demo             boolean not null default false,
  created_at          timestamptz not null default now(),
  created_by          uuid default auth.uid() references auth.users(id) on delete set null,
  updated_at          timestamptz not null default now(),
  constraint ce_closed_consistent check ((status = 'ENCERRADO') = (closed_at is not null))
);
create unique index if not exists care_episodes_one_open on public.care_episodes (patient_id) where status <> 'ENCERRADO';
create index if not exists care_episodes_status_idx on public.care_episodes (status, next_visit_at);

-- Equipe assistencial vinculada
create table if not exists public.care_team_members (
  id          uuid primary key default gen_random_uuid(),
  patient_id  uuid not null references public.patients(id) on delete cascade,
  user_id     uuid references public.profiles(id) on delete set null,   -- quando o profissional usa o sistema
  name        text not null check (char_length(btrim(name)) between 2 and 150),
  role_label  text not null check (role_label in ('MEDICO','ENFERMEIRO','TECNICO_ENFERMAGEM','FISIOTERAPEUTA','PSICOLOGO','NUTRICIONISTA','ASSISTENTE_SOCIAL','FONOAUDIOLOGO','OUTRO')),
  is_reference boolean not null default false,
  active      boolean not null default true,
  notes       text check (char_length(notes) <= 1000),
  is_demo     boolean not null default false,
  created_at  timestamptz not null default now(),
  created_by  uuid default auth.uid() references auth.users(id) on delete set null
);
create index if not exists ctm_patient_idx on public.care_team_members (patient_id) where active;
create index if not exists ctm_user_idx on public.care_team_members (user_id) where active;

-- Família e rede de apoio (com consentimento de comunicação)
create table if not exists public.care_contacts (
  id               uuid primary key default gen_random_uuid(),
  patient_id       uuid not null references public.patients(id) on delete cascade,
  name             text not null check (char_length(btrim(name)) between 2 and 150),
  relationship     text check (char_length(relationship) <= 60),
  phone            text check (char_length(phone) <= 30),
  whatsapp         text check (char_length(whatsapp) <= 30),
  phone_digits     text,
  preferred_channel text check (preferred_channel in ('WHATSAPP','LIGACAO','EMAIL','PRESENCIAL')),
  best_times       text check (char_length(best_times) <= 120),
  is_primary       boolean not null default false,
  consent_status   text not null default 'PENDENTE' check (consent_status in ('PENDENTE','AUTORIZADO','REVOGADO')),
  consent_at       timestamptz,
  consent_source   text check (char_length(consent_source) <= 200),
  revoked_at       timestamptz,
  notes            text check (char_length(notes) <= 1000),
  is_demo          boolean not null default false,
  created_at       timestamptz not null default now(),
  created_by       uuid default auth.uid() references auth.users(id) on delete set null,
  updated_at       timestamptz not null default now(),
  constraint cc_consent_ok check (consent_status <> 'AUTORIZADO' or (consent_at is not null and char_length(btrim(coalesce(consent_source, ''))) >= 3)),
  constraint cc_revoked_ok check (consent_status <> 'REVOGADO' or revoked_at is not null)
);
create index if not exists cc_patient_idx on public.care_contacts (patient_id);
create index if not exists cc_phone_idx on public.care_contacts (phone_digits);

-- Linha do tempo (imutável: correções são novos registros)
create table if not exists public.care_events (
  id            uuid primary key default gen_random_uuid(),
  patient_id    uuid not null references public.patients(id) on delete cascade,
  occurred_at   timestamptz not null default now(),
  category      text not null check (category in ('INCLUSAO','AVALIACAO','VISITA','CONTATO_FAMILIAR','INTERCORRENCIA','HOSPITALIZACAO','REMOCAO','SOLICITACAO','DOCUMENTO','PLANO_DE_CUIDADO','DECISAO_COMISSAO','COMUNICACAO','ENCERRAMENTO','ANOTACAO','CORRECAO')),
  title         text not null check (char_length(btrim(title)) between 2 and 200),
  description   text check (char_length(description) <= 8000),
  original_text text check (char_length(original_text) <= 8000),   -- texto colado no bloco inteligente, preservado
  clinical      boolean not null default false,
  source        text not null default 'MANUAL' check (source in ('MANUAL','BLOCO_INTELIGENTE','IMPORTACAO','SISTEMA','CONNECT')),
  corrects_id   uuid references public.care_events(id) on delete set null,
  author_id     uuid default auth.uid() references auth.users(id) on delete set null,
  author_name   text,
  is_demo       boolean not null default false,
  created_at    timestamptz not null default now()
);
create index if not exists cev_patient_idx on public.care_events (patient_id, occurred_at desc);
create index if not exists cev_cat_idx on public.care_events (category, occurred_at desc);

-- Pendências e plano de ação
create table if not exists public.care_tasks (
  id             uuid primary key default gen_random_uuid(),
  title          text not null check (char_length(btrim(title)) between 3 and 200),
  description    text check (char_length(description) <= 4000),
  patient_id     uuid references public.patients(id) on delete cascade,
  category       text not null default 'ASSISTENCIAL' check (category in ('ASSISTENCIAL','ADMINISTRATIVA','CONTATO_FAMILIAR','OPERADORA','VISITA','AVALIACAO','COMISSAO','TREINAMENTO','OUTRA')),
  assignee_id    uuid references public.profiles(id) on delete set null,
  assignee_name  text check (char_length(assignee_name) <= 150),
  due_date       date,
  priority       text not null default 'MEDIA' check (priority in ('BAIXA','MEDIA','ALTA')),   -- definida por pessoas, nunca inferida
  status         text not null default 'PENDENTE' check (status in ('PENDENTE','EM_ANDAMENTO','AGUARDANDO_RETORNO','AGUARDANDO_OPERADORA','AGUARDANDO_AVALIACAO','CONCLUIDA','CANCELADA')),
  source_event_id uuid references public.care_events(id) on delete set null,
  completed_at   timestamptz,
  completed_by   uuid references auth.users(id) on delete set null,
  completed_by_name text,
  is_demo        boolean not null default false,
  created_at     timestamptz not null default now(),
  created_by     uuid default auth.uid() references auth.users(id) on delete set null,
  created_by_name text,
  updated_at     timestamptz not null default now()
);
create index if not exists ct_status_idx on public.care_tasks (status, due_date);
create index if not exists ct_assignee_idx on public.care_tasks (assignee_id, status);
create index if not exists ct_patient_idx on public.care_tasks (patient_id);

create table if not exists public.care_task_comments (
  id          uuid primary key default gen_random_uuid(),
  task_id     uuid not null references public.care_tasks(id) on delete cascade,
  body        text not null check (char_length(btrim(body)) between 1 and 2000),
  mentions    uuid[] not null default '{}',
  author_id   uuid default auth.uid() references auth.users(id) on delete set null,
  author_name text,
  created_at  timestamptz not null default now()
);
create index if not exists ctc_task_idx on public.care_task_comments (task_id, created_at);

-- Documentos (arquivo no bucket privado care-documents)
create table if not exists public.care_documents (
  id            uuid primary key default gen_random_uuid(),
  patient_id    uuid not null references public.patients(id) on delete cascade,
  storage_path  text not null unique,
  file_name     text not null check (char_length(file_name) between 1 and 200),
  mime_type     text not null check (mime_type in ('application/pdf','image/jpeg','image/png','image/webp','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','text/csv')),
  size_bytes    bigint not null check (size_bytes > 0 and size_bytes <= 20971520),
  category      text not null default 'OUTRO' check (category in ('AVALIACAO','RELATORIO','ADMINISTRATIVO','OPERADORA','MATERIAL_EDUCATIVO','OUTRO')),
  clinical      boolean not null default false,
  version       int not null default 1,
  replaces_id   uuid references public.care_documents(id) on delete set null,
  uploaded_by   uuid default auth.uid() references auth.users(id) on delete set null,
  uploaded_by_name text,
  uploaded_at   timestamptz not null default now(),
  constraint cd_path_patient check (split_part(storage_path, '/', 1) = patient_id::text)
);
create index if not exists cd_patient_idx on public.care_documents (patient_id, uploaded_at desc);

-- Lotes de importação (com reversão segura)
create table if not exists public.care_import_batches (
  id           uuid primary key default gen_random_uuid(),
  file_name    text not null,
  sheet_name   text,
  mapping      jsonb,
  total_rows   int not null default 0,
  inserted     int not null default 0,
  skipped      int not null default 0,
  errors       int not null default 0,
  report       jsonb,
  status       text not null default 'CONCLUIDO' check (status in ('CONCLUIDO','REVERTIDO')),
  reverted_at  timestamptz,
  created_by   uuid default auth.uid() references auth.users(id) on delete set null,
  created_at   timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 4. Gatilhos: normalização, autoria, imutabilidade, notificações
-- ---------------------------------------------------------------------
create or replace function public.care_actor_name()
returns text language sql stable security definer
set search_path = ''
as $$ select full_name from public.profiles where id = auth.uid() $$;

create or replace function public.patients_before_write()
returns trigger language plpgsql security definer
set search_path = ''
as $$
begin
  new.full_name := btrim(regexp_replace(new.full_name, '\s+', ' ', 'g'));
  new.name_norm := public.norm(new.full_name);
  if new.state is not null then new.state := upper(new.state); end if;
  new.updated_by := auth.uid();
  if tg_op = 'INSERT' then
    if auth.uid() is not null then new.created_by := auth.uid(); end if;
    new.created_at := now();
  else
    new.id := old.id; new.created_by := old.created_by; new.created_at := old.created_at;
    new.import_batch_id := old.import_batch_id; new.is_demo := old.is_demo;
    if (new.archived_at is distinct from old.archived_at) and auth.uid() is not null
       and not public.has_cap('palliative_care', 'care.archive') then
      raise exception 'Sem permissão para arquivar.' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists patients_bw on public.patients;
create trigger patients_bw before insert or update on public.patients for each row execute function public.patients_before_write();
drop trigger if exists patients_touch on public.patients;
create trigger patients_touch before update on public.patients for each row execute function public.touch_updated_at();

create or replace function public.care_contacts_before_write()
returns trigger language plpgsql
set search_path = ''
as $$
begin
  new.phone_digits := nullif(regexp_replace(coalesce(new.whatsapp, new.phone, ''), '\D', '', 'g'), '');
  if new.consent_status = 'AUTORIZADO' and (tg_op = 'INSERT' or old.consent_status <> 'AUTORIZADO') and new.consent_at is null then
    new.consent_at := now();
  end if;
  if new.consent_status = 'REVOGADO' and new.revoked_at is null then new.revoked_at := now(); end if;
  return new;
end $$;
drop trigger if exists cc_bw on public.care_contacts;
create trigger cc_bw before insert or update on public.care_contacts for each row execute function public.care_contacts_before_write();
drop trigger if exists cc_touch on public.care_contacts;
create trigger cc_touch before update on public.care_contacts for each row execute function public.touch_updated_at();
drop trigger if exists ce_touch on public.care_episodes;
create trigger ce_touch before update on public.care_episodes for each row execute function public.touch_updated_at();

-- Episódio: objetivos do cuidado só por quem valida registros clínicos
create or replace function public.care_episodes_before_write()
returns trigger language plpgsql security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then return new; end if;
  if (tg_op = 'INSERT' and new.care_goals is not null) or (tg_op = 'UPDATE' and new.care_goals is distinct from old.care_goals) then
    if not public.has_cap('palliative_care', 'care.validate_clinical') then
      raise exception 'Somente coordenação médica/assistencial registra os objetivos do cuidado validados.' using errcode = '42501';
    end if;
    new.goals_validated_by := auth.uid(); new.goals_validated_name := public.care_actor_name(); new.goals_validated_at := now();
  end if;
  if tg_op = 'UPDATE' and new.status is distinct from old.status and new.status = 'ENCERRADO'
     and not public.has_cap('palliative_care', 'care.archive') then
    raise exception 'Sem permissão para encerrar o acompanhamento.' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists ce_bw on public.care_episodes;
create trigger ce_bw before insert or update on public.care_episodes for each row execute function public.care_episodes_before_write();

-- Linha do tempo: carimba autor; impede edição
create or replace function public.care_events_before_insert()
returns trigger language plpgsql security definer
set search_path = ''
as $$
begin
  if auth.uid() is not null then
    new.author_id := auth.uid(); new.author_name := public.care_actor_name();
    if new.clinical and not public.has_cap('palliative_care', 'care.view_clinical') then
      raise exception 'Sem permissão para registros clínicos.' using errcode = '42501';
    end if;
  end if;
  new.created_at := now();
  return new;
end $$;
drop trigger if exists cev_bi on public.care_events;
create trigger cev_bi before insert on public.care_events for each row execute function public.care_events_before_insert();

-- Pendências: autoria, conclusão e notificação ao responsável
create or replace function public.care_tasks_before_write()
returns trigger language plpgsql security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if auth.uid() is not null then new.created_by := auth.uid(); new.created_by_name := public.care_actor_name(); end if;
    new.created_at := now();
  else
    new.created_by := old.created_by; new.created_by_name := old.created_by_name; new.created_at := old.created_at;
  end if;
  if new.assignee_id is not null and (tg_op = 'INSERT' or new.assignee_id is distinct from old.assignee_id) then
    select full_name into new.assignee_name from public.profiles where id = new.assignee_id;
  end if;
  if new.status = 'CONCLUIDA' and (tg_op = 'INSERT' or old.status <> 'CONCLUIDA') then
    new.completed_at := now(); new.completed_by := auth.uid(); new.completed_by_name := public.care_actor_name();
  elsif new.status <> 'CONCLUIDA' then
    new.completed_at := null; new.completed_by := null; new.completed_by_name := null;
  end if;
  return new;
end $$;
drop trigger if exists ct_bw on public.care_tasks;
create trigger ct_bw before insert or update on public.care_tasks for each row execute function public.care_tasks_before_write();
drop trigger if exists ct_touch on public.care_tasks;
create trigger ct_touch before update on public.care_tasks for each row execute function public.touch_updated_at();

create or replace function public.care_tasks_after_write()
returns trigger language plpgsql security definer
set search_path = ''
as $$
begin
  if new.assignee_id is not null and new.assignee_id is distinct from auth.uid()
     and (tg_op = 'INSERT' or new.assignee_id is distinct from old.assignee_id) then
    perform public.notify_users(array[new.assignee_id], 'palliative_care', 'care_task_assigned', 'info',
      'Nova pendência para você', new.title || coalesce(' — prazo ' || to_char(new.due_date, 'DD/MM/YYYY'), ''),
      '/care/pendencias', 'care_task:' || new.id::text || ':' || new.assignee_id::text);
  end if;
  return new;
end $$;
drop trigger if exists ct_aw on public.care_tasks;
create trigger ct_aw after insert or update of assignee_id on public.care_tasks for each row execute function public.care_tasks_after_write();

create or replace function public.care_comments_before_insert()
returns trigger language plpgsql security definer
set search_path = ''
as $$
declare v_task record;
begin
  new.author_id := auth.uid(); new.author_name := public.care_actor_name(); new.created_at := now();
  select id, title into v_task from public.care_tasks where id = new.task_id;
  if coalesce(array_length(new.mentions, 1), 0) > 0 then
    perform public.notify_users(new.mentions, 'palliative_care', 'care_mention', 'info',
      coalesce(new.author_name, 'Alguém') || ' mencionou você', v_task.title, '/care/pendencias',
      'care_mention:' || gen_random_uuid()::text);
  end if;
  return new;
end $$;
drop trigger if exists ctc_bi on public.care_task_comments;
create trigger ctc_bi before insert on public.care_task_comments for each row execute function public.care_comments_before_insert();

create or replace function public.care_docs_before_insert()
returns trigger language plpgsql security definer
set search_path = ''
as $$
begin
  new.uploaded_by := auth.uid(); new.uploaded_by_name := public.care_actor_name(); new.uploaded_at := now();
  if new.clinical and auth.uid() is not null and not public.has_cap('palliative_care', 'care.view_clinical') then
    raise exception 'Sem permissão para documentos clínicos.' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists cd_bi on public.care_documents;
create trigger cd_bi before insert on public.care_documents for each row execute function public.care_docs_before_insert();

-- Auditoria (módulo palliative_care: leitura restrita a quem tem care.audit)
drop trigger if exists audit_patients on public.patients;
create trigger audit_patients after insert or update or delete on public.patients for each row execute function public.audit_row_change('palliative_care');
drop trigger if exists audit_ce on public.care_episodes;
create trigger audit_ce after insert or update or delete on public.care_episodes for each row execute function public.audit_row_change('palliative_care');
drop trigger if exists audit_ctm on public.care_team_members;
create trigger audit_ctm after insert or update or delete on public.care_team_members for each row execute function public.audit_row_change('palliative_care');
drop trigger if exists audit_cc on public.care_contacts;
create trigger audit_cc after insert or update or delete on public.care_contacts for each row execute function public.audit_row_change('palliative_care');
drop trigger if exists audit_cev on public.care_events;
create trigger audit_cev after insert or update or delete on public.care_events for each row execute function public.audit_row_change('palliative_care');
drop trigger if exists audit_ct on public.care_tasks;
create trigger audit_ct after insert or update or delete on public.care_tasks for each row execute function public.audit_row_change('palliative_care');
drop trigger if exists audit_cd on public.care_documents;
create trigger audit_cd after insert or update or delete on public.care_documents for each row execute function public.audit_row_change('palliative_care');
drop trigger if exists audit_cib on public.care_import_batches;
create trigger audit_cib after insert or update on public.care_import_batches for each row execute function public.audit_row_change('palliative_care');

-- A auditoria de informação clínica NÃO fica aberta ao administrador técnico
drop policy if exists audit_read on public.audit_logs;
create policy audit_read on public.audit_logs for select to authenticated
  using (
    (module_key = 'palliative_care' and public.has_cap('palliative_care', 'care.audit'))
    or (module_key is distinct from 'palliative_care' and public.is_admin())
    or (module_key is not null and module_key <> 'palliative_care' and public.can_access_module(module_key))
  );

-- ---------------------------------------------------------------------
-- 5. Quem vê qual paciente
-- ---------------------------------------------------------------------
create or replace function public.care_can_see_patient(p_patient uuid)
returns boolean language sql stable security definer
set search_path = ''
as $$
  select public.has_cap('palliative_care', 'care.view') and (
    public.has_cap('palliative_care', 'care.view_all')
    or exists (select 1 from public.care_team_members t where t.patient_id = p_patient and t.active and t.user_id = auth.uid())
  )
$$;

alter table public.module_roles enable row level security;
alter table public.role_capabilities enable row level security;
alter table public.user_capability_overrides enable row level security;
alter table public.patients enable row level security;
alter table public.care_episodes enable row level security;
alter table public.care_team_members enable row level security;
alter table public.care_contacts enable row level security;
alter table public.care_events enable row level security;
alter table public.care_tasks enable row level security;
alter table public.care_task_comments enable row level security;
alter table public.care_documents enable row level security;
alter table public.care_import_batches enable row level security;

revoke all on public.module_roles, public.role_capabilities, public.user_capability_overrides, public.patients,
  public.care_episodes, public.care_team_members, public.care_contacts, public.care_events, public.care_tasks,
  public.care_task_comments, public.care_documents, public.care_import_batches from anon, authenticated;

grant select on public.module_roles, public.role_capabilities to authenticated;
drop policy if exists mr_read on public.module_roles;
create policy mr_read on public.module_roles for select to authenticated using (public.is_approved());
drop policy if exists rc_read on public.role_capabilities;
create policy rc_read on public.role_capabilities for select to authenticated using (public.is_approved());
grant select on public.user_capability_overrides to authenticated;
drop policy if exists uco_read on public.user_capability_overrides;
create policy uco_read on public.user_capability_overrides for select to authenticated using (user_id = auth.uid() or public.is_admin());

grant select, insert, update on public.patients to authenticated;
drop policy if exists pt_select on public.patients;
create policy pt_select on public.patients for select to authenticated
  using (public.care_can_see_patient(id) and (archived_at is null or public.has_cap('palliative_care', 'care.archive')));
drop policy if exists pt_insert on public.patients;
create policy pt_insert on public.patients for insert to authenticated with check (public.has_cap('palliative_care', 'care.create'));
drop policy if exists pt_update on public.patients;
create policy pt_update on public.patients for update to authenticated
  using (public.has_cap('palliative_care', 'care.edit') and public.care_can_see_patient(id))
  with check (public.has_cap('palliative_care', 'care.edit'));

grant select, insert, update on public.care_episodes to authenticated;
drop policy if exists ce_select on public.care_episodes;
create policy ce_select on public.care_episodes for select to authenticated using (public.care_can_see_patient(patient_id));
drop policy if exists ce_insert on public.care_episodes;
create policy ce_insert on public.care_episodes for insert to authenticated
  with check (public.has_cap('palliative_care', 'care.create') and (public.care_can_see_patient(patient_id)
    or exists (select 1 from public.patients p where p.id = patient_id and p.created_by = auth.uid())));
drop policy if exists ce_update on public.care_episodes;
create policy ce_update on public.care_episodes for update to authenticated
  using (public.has_cap('palliative_care', 'care.edit') and public.care_can_see_patient(patient_id))
  with check (public.has_cap('palliative_care', 'care.edit'));

grant select, insert, update on public.care_team_members to authenticated;
drop policy if exists ctm_select on public.care_team_members;
create policy ctm_select on public.care_team_members for select to authenticated using (public.care_can_see_patient(patient_id));
drop policy if exists ctm_write on public.care_team_members;
create policy ctm_write on public.care_team_members for insert to authenticated
  with check (public.has_cap('palliative_care', 'care.manage_team') and public.care_can_see_patient(patient_id));
drop policy if exists ctm_update on public.care_team_members;
create policy ctm_update on public.care_team_members for update to authenticated
  using (public.has_cap('palliative_care', 'care.manage_team') and public.care_can_see_patient(patient_id))
  with check (public.has_cap('palliative_care', 'care.manage_team'));

grant select, insert, update on public.care_contacts to authenticated;
drop policy if exists cc_select on public.care_contacts;
create policy cc_select on public.care_contacts for select to authenticated using (public.care_can_see_patient(patient_id));
drop policy if exists cc_insert on public.care_contacts;
create policy cc_insert on public.care_contacts for insert to authenticated
  with check (public.has_cap('palliative_care', 'care.edit') and public.care_can_see_patient(patient_id));
drop policy if exists cc_update on public.care_contacts;
create policy cc_update on public.care_contacts for update to authenticated
  using (public.has_cap('palliative_care', 'care.edit') and public.care_can_see_patient(patient_id))
  with check (public.has_cap('palliative_care', 'care.edit'));

grant select, insert on public.care_events to authenticated;
drop policy if exists cev_select on public.care_events;
create policy cev_select on public.care_events for select to authenticated
  using (public.care_can_see_patient(patient_id) and (not clinical or public.has_cap('palliative_care', 'care.view_clinical')));
drop policy if exists cev_insert on public.care_events;
create policy cev_insert on public.care_events for insert to authenticated
  with check (public.has_cap('palliative_care', 'care.create') and public.care_can_see_patient(patient_id));

grant select, insert, update on public.care_tasks to authenticated;
drop policy if exists ct_select on public.care_tasks;
create policy ct_select on public.care_tasks for select to authenticated
  using (public.has_cap('palliative_care', 'care.view') and (
    (patient_id is not null and public.care_can_see_patient(patient_id))
    or (patient_id is null and (public.has_cap('palliative_care', 'care.view_all') or assignee_id = auth.uid() or created_by = auth.uid()))
    or assignee_id = auth.uid()));
drop policy if exists ct_insert on public.care_tasks;
create policy ct_insert on public.care_tasks for insert to authenticated
  with check (public.has_cap('palliative_care', 'care.manage_tasks') and (patient_id is null or public.care_can_see_patient(patient_id)));
drop policy if exists ct_update on public.care_tasks;
create policy ct_update on public.care_tasks for update to authenticated
  using (public.has_cap('palliative_care', 'care.manage_tasks') and (
    public.has_cap('palliative_care', 'care.view_all') or assignee_id = auth.uid() or created_by = auth.uid()
    or (patient_id is not null and public.care_can_see_patient(patient_id))))
  with check (public.has_cap('palliative_care', 'care.manage_tasks'));

grant select, insert on public.care_task_comments to authenticated;
drop policy if exists ctc_select on public.care_task_comments;
create policy ctc_select on public.care_task_comments for select to authenticated
  using (exists (select 1 from public.care_tasks t where t.id = task_id));
drop policy if exists ctc_insert on public.care_task_comments;
create policy ctc_insert on public.care_task_comments for insert to authenticated
  with check (public.has_cap('palliative_care', 'care.manage_tasks') and exists (select 1 from public.care_tasks t where t.id = task_id));

grant select, insert, delete on public.care_documents to authenticated;
drop policy if exists cd_select on public.care_documents;
create policy cd_select on public.care_documents for select to authenticated
  using (public.care_can_see_patient(patient_id) and (not clinical or public.has_cap('palliative_care', 'care.view_clinical')));
drop policy if exists cd_insert on public.care_documents;
create policy cd_insert on public.care_documents for insert to authenticated
  with check (public.has_cap('palliative_care', 'care.attach') and public.care_can_see_patient(patient_id));
drop policy if exists cd_delete on public.care_documents;
create policy cd_delete on public.care_documents for delete to authenticated
  using (public.has_cap('palliative_care', 'care.archive') or (uploaded_by = auth.uid() and uploaded_at > now() - interval '24 hours'));

grant select, insert, update on public.care_import_batches to authenticated;
drop policy if exists cib_all on public.care_import_batches;
create policy cib_all on public.care_import_batches for select to authenticated using (public.has_cap('palliative_care', 'care.import'));
drop policy if exists cib_insert on public.care_import_batches;
create policy cib_insert on public.care_import_batches for insert to authenticated with check (public.has_cap('palliative_care', 'care.import'));
drop policy if exists cib_update on public.care_import_batches;
create policy cib_update on public.care_import_batches for update to authenticated
  using (public.has_cap('palliative_care', 'care.import')) with check (public.has_cap('palliative_care', 'care.import'));

-- ---------------------------------------------------------------------
-- 6. Funções do CIA CARE
-- ---------------------------------------------------------------------
-- Cadastrar paciente + incluir no Programa + registrar na linha do tempo (atômico)
-- SECURITY DEFINER: o profissional assistencial ainda não está vinculado no
-- momento da criação; a função verifica a permissão e grava tudo de uma vez.
create or replace function public.care_create_patient(p jsonb)
returns uuid language plpgsql security definer
set search_path = ''
as $$
declare v_id uuid;
begin
  if not public.has_cap('palliative_care', 'care.create') then raise exception 'Sem permissão para cadastrar.' using errcode = '42501'; end if;
  insert into public.patients (full_name, social_name, birth_date, external_id, health_plan, care_modality, address_raw,
    address_street, address_number, address_complement, neighborhood, city, state, cep, latitude, longitude, geo_precision, is_demo)
  values (p->>'full_name', nullif(p->>'social_name', ''), (nullif(p->>'birth_date', ''))::date, nullif(p->>'external_id', ''),
    nullif(p->>'health_plan', ''), nullif(p->>'care_modality', ''), nullif(p->>'address_raw', ''), nullif(p->>'address_street', ''),
    nullif(p->>'address_number', ''), nullif(p->>'address_complement', ''), nullif(p->>'neighborhood', ''), nullif(p->>'city', ''),
    nullif(upper(p->>'state'), ''), nullif(p->>'cep', ''), (p->>'latitude')::numeric, (p->>'longitude')::numeric, nullif(p->>'geo_precision', ''),
    coalesce((p->>'is_demo')::boolean, false))
  returning id into v_id;
  insert into public.care_episodes (patient_id, included_at, inclusion_reason, next_visit_at, is_demo)
  values (v_id, coalesce((nullif(p->>'included_at', ''))::date, public.today_sp()), nullif(p->>'inclusion_reason', ''),
          (nullif(p->>'next_visit_at', ''))::date, coalesce((p->>'is_demo')::boolean, false));
  insert into public.care_events (patient_id, category, title, description, source, is_demo)
  values (v_id, 'INCLUSAO', 'Inclusão no Programa de Cuidados Paliativos', nullif(p->>'inclusion_reason', ''), 'SISTEMA', coalesce((p->>'is_demo')::boolean, false));
  -- o profissional assistencial que cadastra fica vinculado (senão perderia o acesso ao próprio cadastro)
  if not public.has_cap('palliative_care', 'care.view_all') then
    insert into public.care_team_members (patient_id, user_id, name, role_label, is_reference)
    select v_id, auth.uid(), coalesce(public.care_actor_name(), 'Profissional'), coalesce(nullif(p->>'my_role_label', ''), 'OUTRO'), true;
  end if;
  return v_id;
end $$;

-- Possíveis duplicidades (nome normalizado + data de nascimento, ou identificador)
create or replace function public.care_find_duplicates(p_name text, p_birth date default null, p_external text default null, p_exclude uuid default null)
returns table (id uuid, full_name text, birth_date date, external_id text, health_plan text, match text)
language sql stable security invoker
set search_path = ''
as $$
  select p.id, p.full_name, p.birth_date, p.external_id, p.health_plan,
         case when p_external is not null and p.external_id = p_external then 'IDENTIFICADOR'
              when p.birth_date = p_birth then 'NOME_E_NASCIMENTO' else 'NOME' end
  from public.patients p
  where (p_exclude is null or p.id <> p_exclude)
    and ((nullif(btrim(coalesce(p_external, '')), '') is not null and p.external_id = btrim(p_external))
         or (public.norm(p_name) is not null and p.name_norm = public.norm(p_name)))
  order by 6, p.full_name
  limit 10
$$;

-- Encerrar acompanhamento (com motivo, registra na linha do tempo)
create or replace function public.care_close_episode(p_episode uuid, p_reason text, p_notes text default null, p_date date default null)
returns void language plpgsql security invoker
set search_path = ''
as $$
declare v_patient uuid;
begin
  update public.care_episodes
     set status = 'ENCERRADO', closed_at = coalesce(p_date, public.today_sp()), closure_reason = p_reason, closure_notes = nullif(btrim(coalesce(p_notes, '')), '')
   where id = p_episode and status <> 'ENCERRADO'
   returning patient_id into v_patient;
  if v_patient is null then raise exception 'Acompanhamento não encontrado ou já encerrado.'; end if;
  insert into public.care_events (patient_id, category, title, description, source)
  values (v_patient, 'ENCERRAMENTO', 'Acompanhamento encerrado', p_reason || coalesce(' — ' || nullif(btrim(coalesce(p_notes, '')), ''), ''), 'SISTEMA');
end $$;

-- Reverter um lote importado: remove apenas pacientes do lote que não receberam
-- nenhum registro novo depois da importação (nada criado por pessoas se perde).
create or replace function public.care_revert_import(p_batch uuid)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare v_removed int := 0; v_kept int := 0;
begin
  if not public.has_cap('palliative_care', 'care.import') then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  with candidates as (
    select p.id from public.patients p where p.import_batch_id = p_batch
  ), touched as (
    select c.id from candidates c
     where exists (select 1 from public.care_events e where e.patient_id = c.id and e.source <> 'IMPORTACAO' and e.category <> 'INCLUSAO')
        or exists (select 1 from public.care_tasks t where t.patient_id = c.id)
        or exists (select 1 from public.care_documents d where d.patient_id = c.id)
        or exists (select 1 from public.care_contacts k where k.patient_id = c.id and k.created_at > (select created_at from public.care_import_batches where id = p_batch) + interval '10 minutes')
  ), del as (
    delete from public.patients p using candidates c where p.id = c.id and c.id not in (select id from touched) returning p.id
  )
  select (select count(*) from del), (select count(*) from touched) into v_removed, v_kept;
  update public.care_import_batches set status = 'REVERTIDO', reverted_at = now() where id = p_batch;
  return jsonb_build_object('removidos', v_removed, 'mantidos_por_terem_registros_novos', v_kept);
end $$;

-- Painel: números do CIA CARE (respeitam o RLS de quem consulta)
create or replace function public.care_dashboard(p_from date default null, p_to date default null)
returns jsonb language sql stable security invoker
set search_path = ''
as $$
  with ep as (select e.* from public.care_episodes e join public.patients p on p.id = e.patient_id where p.archived_at is null),
       tk as (select * from public.care_tasks),
       f as (select coalesce(p_from, public.today_sp() - 30) d0, coalesce(p_to, public.today_sp()) d1)
  select jsonb_build_object(
    'acompanhados', (select count(distinct patient_id) from ep),
    'ativos', (select count(*) from ep where status = 'ATIVO'),
    'suspensos', (select count(*) from ep where status = 'SUSPENSO'),
    'encerrados', (select count(*) from ep where status = 'ENCERRADO'),
    'novas_inclusoes', (select count(*) from ep, f where included_at between f.d0 and f.d1),
    'visitas_programadas', (select count(*) from ep where status = 'ATIVO' and next_visit_at >= public.today_sp()),
    'visitas_atrasadas', (select count(*) from ep where status = 'ATIVO' and next_visit_at < public.today_sp()),
    'sem_visita_programada', (select count(*) from ep where status = 'ATIVO' and next_visit_at is null),
    'pendencias_abertas', (select count(*) from tk where status not in ('CONCLUIDA','CANCELADA')),
    'pendencias_vencidas', (select count(*) from tk where status not in ('CONCLUIDA','CANCELADA') and due_date < public.today_sp()),
    'pendencias_assistenciais', (select count(*) from tk where status not in ('CONCLUIDA','CANCELADA') and category in ('ASSISTENCIAL','AVALIACAO','VISITA')),
    'pendencias_administrativas', (select count(*) from tk where status not in ('CONCLUIDA','CANCELADA') and category in ('ADMINISTRATIVA','OPERADORA')),
    'familias_aguardando_contato', (select count(*) from tk where status not in ('CONCLUIDA','CANCELADA') and category = 'CONTATO_FAMILIAR'),
    'aguardando_operadora', (select count(*) from tk where status = 'AGUARDANDO_OPERADORA'),
    'intercorrencias', (select count(*) from public.care_events e, f where e.category = 'INTERCORRENCIA' and e.occurred_at::date between f.d0 and f.d1),
    'hospitalizacoes', (select count(*) from public.care_events e, f where e.category = 'HOSPITALIZACAO' and e.occurred_at::date between f.d0 and f.d1),
    'remocoes', (select count(*) from public.care_events e, f where e.category = 'REMOCAO' and e.occurred_at::date between f.d0 and f.d1),
    'contatos_sem_autorizacao', (select count(*) from public.care_contacts c join ep on ep.patient_id = c.patient_id and ep.status = 'ATIVO' where c.consent_status <> 'AUTORIZADO'),
    'periodo', (select jsonb_build_object('de', d0, 'ate', d1) from f)
  )
$$;

revoke execute on function public.patients_before_write(), public.care_contacts_before_write(), public.care_episodes_before_write(),
  public.care_events_before_insert(), public.care_tasks_before_write(), public.care_tasks_after_write(),
  public.care_comments_before_insert(), public.care_docs_before_insert() from public, anon, authenticated;
revoke execute on function public.care_create_patient(jsonb), public.care_find_duplicates(text, date, text, uuid),
  public.care_close_episode(uuid, text, text, date), public.care_revert_import(uuid), public.care_dashboard(date, date),
  public.admin_set_capability(uuid, text, text, boolean, text), public.my_caps(text) from public, anon;
grant execute on function public.care_create_patient(jsonb), public.care_find_duplicates(text, date, text, uuid),
  public.care_close_episode(uuid, text, text, date), public.care_revert_import(uuid), public.care_dashboard(date, date),
  public.admin_set_capability(uuid, text, text, boolean, text), public.my_caps(text) to authenticated;

-- ---------------------------------------------------------------------
-- 7. Armazenamento privado dos documentos do CIA CARE
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('care-documents', 'care-documents', false, 20971520,
        array['application/pdf','image/jpeg','image/png','image/webp','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','text/csv'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "care documents read" on storage.objects;
create policy "care documents read" on storage.objects for select to authenticated
  using (bucket_id = 'care-documents' and exists (
    select 1 from public.care_documents d where d.storage_path = name
      and public.care_can_see_patient(d.patient_id) and (not d.clinical or public.has_cap('palliative_care', 'care.view_clinical'))));
drop policy if exists "care documents upload" on storage.objects;
create policy "care documents upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'care-documents' and public.has_cap('palliative_care', 'care.attach')
    and public.care_can_see_patient(public.try_uuid((storage.foldername(name))[1])));
drop policy if exists "care documents delete" on storage.objects;
create policy "care documents delete" on storage.objects for delete to authenticated
  using (bucket_id = 'care-documents' and (public.has_cap('palliative_care', 'care.archive') or owner_id = auth.uid()::text));

-- Tempo real para o painel e as pendências
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'care_tasks') then
      alter publication supabase_realtime add table public.care_tasks;
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'care_events') then
      alter publication supabase_realtime add table public.care_events;
    end if;
  end if;
end $$;
