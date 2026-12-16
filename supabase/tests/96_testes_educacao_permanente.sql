-- Testes da migração 014 (Educação Permanente). DADOS 100% FICTÍCIOS. NÃO executar em produção.
\set QUIET on
\pset pager off
create or replace function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin execute sql; raise notice 'FALHOU (deveria bloquear): %', label;
exception when others then raise notice 'OK bloqueado: % -> %', label, left(sqlerrm, 90); end $$;
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if coalesce(ok, false) then raise notice 'OK: %', label; else raise notice 'FALHOU: %', label; end if; end $$;
create or replace function pg_temp.as_user(u uuid) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', coalesce(u::text,''), false); end $$;

\ir ../migrations/014_educacao_permanente.sql
\set QUIET on
select pg_temp.check((select active from public.modules where key = 'training'), 'módulo Educação Permanente ativo');
select pg_temp.check((select count(*) from public.user_roles where module_key = 'training') = 3, 'perfis concedidos a quem já atende (3 pessoas)');
select pg_temp.check((select count(*) from public.role_capabilities where module_key = 'training') = 7, '7 permissões');
select pg_temp.check((select not public from storage.buckets where id = 'edu-videos'), 'armazenamento de vídeos é privado');

insert into public.care_contacts (patient_id, name, relationship, whatsapp, consent_status, consent_at, consent_source, revoked_at)
values ('00000000-0000-0000-0000-0000000a9000', 'Familiar Ficticio Edu', 'Filha', '(21) 98888-0096', 'AUTORIZADO', now(), 'Termo fictício', null),
       ('00000000-0000-0000-0000-0000000a9000', 'Contato Revogado Ficticio', 'Vizinho', '(21) 97777-0096', 'REVOGADO', now(), 'Termo fictício', now());

set role authenticated;
-- leitura não cadastra
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c3');
select pg_temp.expect_fail($$select public.edu_save_material('{"title":"Teste leitor"}')$$, 'perfil de leitura cadastra vídeo');
-- coordenação cadastra
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select public.edu_save_material(jsonb_build_object('episode', 1, 'title', 'Desobstrução de Gastrostomia (GTT)', 'theme', 'Dispositivos',
  'audience', 'PROFISSIONAL', 'storage_path', 'ep01/video-teste.mp4', 'mime_type', 'video/mp4', 'size_bytes', 14000000, 'duration_s', 235)) as m1 \gset
select pg_temp.expect_fail($$select public.edu_save_material('{"episode":1,"title":"Duplicado"}')$$, 'episódio repetido na mesma série');
select pg_temp.expect_fail($$select public.edu_save_material('{"title":"Caminho ruim","storage_path":"../../x"}')$$, 'caminho de arquivo inválido');
select public.edu_save_material(jsonb_build_object('id', :'m1', 'validated_by', 'Enf. Ficticia Validadora', 'validated_at', '2026-12-01'));
select pg_temp.check((select validated_by = 'Enf. Ficticia Validadora' and storage_path = 'ep01/video-teste.mp4' from public.edu_materials where id = :'m1'),
  'edição mantém o arquivo e registra a validação');

-- atendente encaminha
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
select pg_temp.check((select count(*) from public.edu_materials) = 1, 'atendente vê a biblioteca');
select pg_temp.check((select count(*) from public.edu_patient_contacts('00000000-0000-0000-0000-0000000a9000') where name = 'Contato Revogado Ficticio') = 0
  and (select count(*) from public.edu_patient_contacts('00000000-0000-0000-0000-0000000a9000') where name = 'Familiar Ficticio Edu') = 1,
  'contatos do paciente: consentimento revogado não aparece');
select pg_temp.check((select phone_digits from public.edu_patient_contacts('00000000-0000-0000-0000-0000000a9000') where name = 'Familiar Ficticio Edu') = '21988880096',
  'telefone do familiar normalizado');
select pg_temp.check((select contact_key = '5521900000090' from public.edu_contact_by_phone('(21) 90000-0090')), 'acha a conversa do WhatsApp pelo número');
select pg_temp.check((select count(*) from public.edu_contact_by_phone('(21) 91234-0000')) = 0, 'número sem conversa não retorna nada');
select public.edu_log_share(jsonb_build_object('material_id', :'m1', 'patient_id', '00000000-0000-0000-0000-0000000a9000',
  'phone', '(21) 98888-0096', 'recipient_name', 'Familiar Ficticio Edu', 'channel', 'WHATSAPP_COMPUTADOR')) as s1 \gset
select pg_temp.check((select phone_digits = '5521988880096' and status = 'ENVIADO' and link_expires_at > now() + interval '29 days'
  and created_by_name = 'Atendente Ficticio' from public.edu_shares where id = :'s1'), 'encaminhamento registrado (telefone com 55, link de 30 dias, autor)');
select public.edu_log_share(jsonb_build_object('material_id', :'m1', 'contact_key', '5521900000090', 'channel', 'WHATSAPP_OFICIAL')) as s2 \gset
select public.edu_share_result(:'s2', false, 'janela fechada (fictício)');
select public.edu_share_result(:'s2', true, null);
select pg_temp.check((select status = 'FALHOU' from public.edu_shares where id = :'s2'), 'resultado do envio gravado uma única vez');
select pg_temp.expect_fail(format($$select public.edu_log_share('{"material_id":"%s","channel":"COPIA"}')$$, :'m1'), 'encaminhar sem paciente e sem telefone');
select pg_temp.expect_fail(format($$select public.edu_log_share('{"material_id":"%s","phone":"123","channel":"COPIA"}')$$, :'m1'), 'telefone inválido');
select pg_temp.expect_fail(format($$select public.edu_log_share('{"material_id":"%s","phone":"21988880096","channel":"SMS"}')$$, :'m1'), 'canal inválido');
select pg_temp.expect_fail($$insert into public.edu_shares (material_id, phone_digits, channel) values (gen_random_uuid(), '5521988880096', 'COPIA')$$, 'gravação direta na tabela');
select pg_temp.expect_fail('select public.edu_report(current_date, current_date)', 'atendente vê relatório geral');
select pg_temp.check((select count(*) from public.edu_shares) = 2, 'atendente vê os próprios encaminhamentos');
select pg_temp.check((select count(*) from public.patient_lookup('Ficticio')) >= 0, 'busca de paciente liberada para quem encaminha');

-- leitura não encaminha nem vê encaminhamentos
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c3');
select pg_temp.expect_fail(format($$select public.edu_log_share('{"material_id":"%s","phone":"21988880096","channel":"COPIA"}')$$, :'m1'), 'perfil de leitura encaminha');
select pg_temp.check((select count(*) from public.edu_shares) = 0, 'perfil de leitura não vê encaminhamentos (RLS)');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c4');
select pg_temp.check((select count(*) from public.edu_materials) = 0, 'sem perfil não vê a biblioteca (RLS)');

-- coordenação: relatório e desativação
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select pg_temp.check((select (r->>'total')::int = 2 and (r->>'enviados')::int = 1 and (r->>'falhas')::int = 1 and (r->>'pacientes')::int = 1
  from public.edu_report(current_date, current_date) r), 'relatório: total, enviados, falhas, pacientes');
select public.edu_save_material(jsonb_build_object('id', :'m1', 'active', false));
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
select pg_temp.check((select count(*) from public.edu_materials) = 0, 'vídeo desativado some da biblioteca de quem encaminha');
select pg_temp.expect_fail(format($$select public.edu_log_share('{"material_id":"%s","phone":"21988880096","channel":"COPIA"}')$$, :'m1'), 'encaminhar vídeo desativado');
reset role;
