-- =====================================================================
-- CIA EXPERIENCE — DADOS DE DEMONSTRAÇÃO (100% FICTÍCIOS)
-- 160 pacientes em acompanhamento de cuidados paliativos, inventados.
-- • Todos com is_demo = true e o sufixo "(DEMO)" no nome.
-- • Nenhum telefone é cadastrado (evita qualquer disparo real por engano).
-- • Execute SOMENTE com o sistema em modo DEMONSTRACAO, depois do 006.
-- • Para apagar tudo depois: supabase/demo/remover_dados_demo.sql
-- =====================================================================
do $$
declare
  v_first text[] := array['Aurora','Benedito','Celina','Dirceu','Eulália','Fausto','Glória','Horácio','Iracema','Jurandir','Leonor','Moacir','Nair','Odete','Plínio','Quitéria','Rosalina','Sebastião','Terezinha','Ubirajara'];
  v_last  text[] := array['Albuquerque Demo','Bastos Demo','Cardoso Demo','Duarte Demo','Esteves Demo','Figueira Demo','Guedes Demo','Holanda Demo'];
  v_bairro text[] := array['Tijuca','Méier','Copacabana','Botafogo','Barra da Tijuca','Campo Grande','Madureira','Icaraí','Jacarepaguá','Penha'];
  v_city  text[] := array['Rio de Janeiro','Rio de Janeiro','Rio de Janeiro','Rio de Janeiro','Rio de Janeiro','Rio de Janeiro','Rio de Janeiro','Niterói','Rio de Janeiro','Rio de Janeiro'];
  v_plan  text[] := array['Operadora Demo A','Operadora Demo B','Operadora Demo C','Operadora Demo D'];
  v_cat   text[] := array['VISITA','CONTATO_FAMILIAR','INTERCORRENCIA','HOSPITALIZACAO','ANOTACAO','AVALIACAO','SOLICITACAO'];
  v_tcat  text[] := array['ASSISTENCIAL','CONTATO_FAMILIAR','OPERADORA','VISITA','ADMINISTRATIVA','AVALIACAO'];
  v_tst   text[] := array['PENDENTE','EM_ANDAMENTO','AGUARDANDO_RETORNO','AGUARDANDO_OPERADORA','AGUARDANDO_AVALIACAO','CONCLUIDA'];
  i int; v_id uuid; v_b int; v_status text; v_today date := public.today_sp();
begin
  if (select value #>> '{}' from public.system_settings where key = 'platform.environment') <> 'DEMONSTRACAO' then
    raise exception 'O sistema não está em modo DEMONSTRACAO. Nada foi inserido.';
  end if;
  if exists (select 1 from public.patients where is_demo) then
    raise exception 'Já existem dados de demonstração. Rode remover_dados_demo.sql antes, se quiser recriar.';
  end if;
  for i in 1..160 loop
    v_b := 1 + (i % 10);
    v_status := case when i % 23 = 0 then 'ENCERRADO' when i % 17 = 0 then 'SUSPENSO' else 'ATIVO' end;
    insert into public.patients (full_name, birth_date, external_id, health_plan, care_modality, neighborhood, city, state, is_demo)
    values (v_first[1 + (i % 20)] || ' ' || v_last[1 + ((i / 20) % 8)] || ' ' || i || ' (DEMO)',
            date '1930-01-01' + ((i * 97) % 18000), 'DEMO-' || lpad(i::text, 4, '0'), v_plan[1 + (i % 4)],
            case when i % 3 = 0 then 'Atendimento domiciliar' else 'Internação domiciliar' end,
            v_bairro[v_b], v_city[v_b], 'RJ', true)
    returning id into v_id;
    insert into public.care_episodes (patient_id, status, included_at, inclusion_reason, next_visit_at, closed_at, closure_reason, is_demo)
    values (v_id, v_status, v_today - (i * 3 % 365), 'Inclusão fictícia para demonstração.',
            case when v_status = 'ATIVO' and i % 9 <> 0 then v_today + ((i % 21) - 5) end,
            case when v_status = 'ENCERRADO' then v_today - (i % 30) end,
            case when v_status = 'ENCERRADO' then 'ALTA_DO_PROGRAMA' end, true);
    insert into public.care_events (patient_id, category, title, source, is_demo, occurred_at)
    values (v_id, 'INCLUSAO', 'Inclusão no Programa de Cuidados Paliativos', 'SISTEMA', true, now() - make_interval(days => i * 3 % 365));
    insert into public.care_events (patient_id, category, title, description, clinical, source, is_demo, occurred_at)
    select v_id, v_cat[1 + ((i + g) % 7)], 'Registro fictício ' || g, 'Texto de demonstração, sem dados reais.',
           v_cat[1 + ((i + g) % 7)] in ('AVALIACAO','INTERCORRENCIA','HOSPITALIZACAO'), 'MANUAL', true, now() - make_interval(days => (i * g) % 60)
    from generate_series(1, 1 + i % 4) g;
    insert into public.care_contacts (patient_id, name, relationship, is_primary, consent_status, consent_source, is_demo)
    values (v_id, 'Familiar Demo ' || i, case when i % 2 = 0 then 'Filha' else 'Cônjuge' end, true,
            case when i % 4 = 0 then 'PENDENTE' when i % 13 = 0 then 'REVOGADO' else 'AUTORIZADO' end,
            case when i % 4 <> 0 then 'Consentimento fictício (demonstração)' end, true);
    if i % 2 = 0 then
      insert into public.care_tasks (title, patient_id, category, status, due_date, priority, is_demo)
      values ('Pendência fictícia ' || i, v_id, v_tcat[1 + ((i / 2) % 6)], v_tst[1 + ((i / 2 + i / 12) % 6)], v_today + ((i % 15) - 6),
              case when i % 10 = 0 then 'ALTA' else 'MEDIA' end, true);
    end if;
  end loop;
  raise notice 'Pronto: 160 pacientes fictícios de demonstração criados.';
end $$;

select count(*) as pacientes_demo from public.patients where is_demo;
