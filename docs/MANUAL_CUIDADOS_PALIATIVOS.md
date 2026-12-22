# Cuidados Paliativos: Etapa A (importação, pacientes e agenda médica)

Comissão de Cuidados Paliativos (CCP), nomeada em 21/12/2026.
O módulo "Acompanhamento Assistencial" passa a se chamar **Cuidados Paliativos**. Ele continua com os mesmos dados e as mesmas permissões, e nenhum dado é apagado.

> **Regras de segurança**
> - Nunca cole senhas ou chaves no chat, no GitHub ou no WhatsApp.
> - A planilha da equipe médica **não** vai para o GitHub. Ela é lida apenas no navegador de quem importa.
> - Nenhum paciente é mesclado ou excluído automaticamente.

## O que muda

| Menu | O que faz |
|---|---|
| Dashboard paliativo | Painel do Programa (o mesmo de antes) |
| Gestão de pacientes | Lista com elegibilidade e situação assistencial, filtros por operadora e região, e o aviso "nome repetido" |
| Avaliações e elegibilidade | Fila da Comissão. **Elegível/Não elegível** só pode ser registrado pela coordenação médica ou assistencial, e o registro guarda quem decidiu e quando |
| Agenda médica | Visitas e avaliações previstas, vencidas, realizadas, reagendadas e canceladas. Filtros por médico, região, operadora e período. Exporta Excel e PDF |
| Acolhimento pós-óbito | Pendências criadas automaticamente quando um acompanhamento é encerrado com o motivo **Óbito** |
| Materiais educativos | Atalho para a biblioteca da Educação Permanente |
| Monitoramento ativo | **Desligado** até a aprovação do protocolo, dos modelos de mensagem e dos contatos autorizados |
| Intercorrências, Discussão de casos, Comissão e indicadores | Em preparação (próximas etapas). A tela explica o que usar enquanto isso |
| Importação da planilha | Prévia, **relatório de inconsistências**, revisão humana e **dicionário de nomes** (médicos e operadoras) |

**Quatro campos separados na ficha:**

| Campo | Valores |
|---|---|
| Frequência médica | Semanal… Sob demanda |
| Elegibilidade | Em avaliação, Elegível ou Não elegível |
| Situação assistencial | Em domicílio, Hospitalizado ou Óbito |
| Situação do acompanhamento | Em acompanhamento, Aguardando agendamento… |

**Como a coluna "Frequencia" da planilha é lida:**

| Valor na planilha | Resultado no sistema |
|---|---|
| Mensal, Quinzenal… | Frequência médica |
| Avaliar | Elegibilidade **Em avaliação** + pendência "Agendar avaliação médica" |
| Hospitalizado | Situação assistencial **Hospitalizado** |
| Stand by | Situação do acompanhamento "Aguardando agendamento" |
| Não teve visita | Situação do acompanhamento "Verificar ausência de visita" |
| Qualquer outro valor | Não é importado. Aparece no relatório de inconsistências |

O sistema **nunca presume elegibilidade**.

**Coluna "Agendada":**
- Uma data vira uma visita **prevista** na agenda, com o médico de rota.
- Se a data já passou, a visita aparece como **Vencida (confirmar)** até alguém marcar se foi realizada, reagendar ou cancelar.
- Texto livre (por exemplo, "Rota - nome") **não** vira data.

**Identificação do paciente:**
- Enquanto a planilha não tiver ID, o paciente é identificado por **Nome + Região**.
- Nome repetido na mesma região vai para a aba **Revisão**. Uma pessoa decide; nada é mesclado.
- As colunas **ID** e **Data de nascimento** já estão previstas. Quando a equipe preenchê-las, elas são lidas automaticamente.

---

## Passo a passo (produção)

### Passo 1: backup (1 minuto)
1. No GitHub, abra `supabase/manutencao/backup_antes_015.sql`, clique em **Raw**, depois **Ctrl+A** e **Ctrl+C**.
2. No Supabase (projeto **cia-experience**), abra **SQL Editor** → **New query**, cole (**Ctrl+V**) e clique em **Run**.
3. Devem aparecer 3 linhas com quantidades (patients, care_episodes, care_tasks). Tire um print.

### Passo 2: migração 015
1. No GitHub, abra `supabase/migrations/015_cuidados_paliativos_etapa_a.sql`, clique em **Raw**, depois **Ctrl+A** e **Ctrl+C**.
2. No SQL Editor, abra uma **nova** query, cole e clique em **Run**. Deve aparecer **Success**.

### Passo 3: conferência (mande o print)
Cole e rode:
```sql
select
  (select name from public.modules where key = 'palliative_care') as modulo,
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'care_episodes'
     and column_name in ('eligibility','assistance_status')) = 2 as campos_novos,
  to_regclass('public.care_visits') is not null as agenda,
  to_regclass('public.care_name_aliases') is not null as dicionario,
  (select count(*) from public.care_sync_sources where name = 'Planilha da equipe médica (CCP)') as fonte_planilha,
  (select value #>> '{}' from public.system_settings where key = 'platform.environment') as ambiente;
```
Esperado: `Cuidados Paliativos · true · true · true · 1`, e o ambiente atual.

Com o print, o site é publicado (atualização da `main`).

### Passo 4: ambiente de produção (somente com a aprovação institucional)
Enquanto o ambiente estiver como **DEMONSTRACAO**, os pacientes importados ficam marcados como "DEMO". Com a aprovação da Direção Técnica/CCP, rode:
```sql
update public.system_settings set value = '"PRODUCAO"' where key = 'platform.environment';
```
A faixa "AMBIENTE DE DEMONSTRAÇÃO" some do topo do sistema.

### Passo 5: importar a planilha
1. No Google Sheets da equipe: **Arquivo → Fazer download → Microsoft Excel (.xlsx)**. Guarde o arquivo em pasta pessoal, nunca compartilhada.
2. No sistema: **Cuidados Paliativos → Importação da planilha → Importar arquivo**. A fonte "Planilha da equipe médica (CCP)" já vem escolhida.
3. Clique em **Escolher arquivo Excel ou CSV**.
4. Leia o **Relatório de inconsistências** e, se quiser, clique em **Baixar relatório (Excel)**. Esse arquivo contém nomes: guarde-o com cuidado.
5. Clique em **1. Ver prévia (não grava)** e confira as contagens.
6. Clique em **2. Confirmar importação**.
7. Abra a aba **Revisão** e decida os nomes repetidos.
8. Abra a aba **Dicionário de nomes** e padronize as grafias dos médicos e das operadoras.
9. **Apague o arquivo .xlsx baixado** do computador e esvazie a Lixeira.

Reimportar a mesma planilha **não duplica** pacientes. Alterações de pacientes já existentes vão para a Revisão.

### Passo 6: colunas novas na planilha (para a Helda)
Na aba **Página1** da planilha da equipe, inclua no fim duas colunas com exatamente estes títulos: **ID** e **Data de nascimento** (dd/mm/aaaa).
Também há um modelo vazio em **Importação da planilha → Baixar modelo vazio da planilha**.
