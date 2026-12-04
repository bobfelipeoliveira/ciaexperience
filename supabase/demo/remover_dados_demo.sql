-- Remove SOMENTE os dados de demonstração (is_demo = true) do CIA CARE.
-- Pacientes reais (is_demo = false) não são tocados. Confira a contagem antes.
select count(*) as pacientes_demo_que_serao_removidos from public.patients where is_demo;
-- Depois de conferir, selecione e execute a linha abaixo:
-- delete from public.patients where is_demo;   -- remove junto linha do tempo, contatos, equipe e pendências do paciente
-- delete from public.care_tasks where is_demo and patient_id is null;
