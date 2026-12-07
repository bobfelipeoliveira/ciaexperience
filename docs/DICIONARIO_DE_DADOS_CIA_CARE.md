# Dicionário de dados: planilha da Comissão → CIA CARE

> **Origem da análise:** arquivo `.xlsx` enviado em 07/12/2026. Ele tem 2 abas: `Página1` e `Abril `.
> **Este documento NÃO contém dados de pacientes.**
> - Registra só a estrutura, contagens e categorias institucionais (nomes de operadoras e rótulos de frequência).
> - Nomes de pacientes, diagnósticos e nomes de médicos **não foram exibidos nem copiados**.
> - Desses campos, a análise usou apenas contagens e padrões de formato.
> - O arquivo **não aparentava estar anonimizado**. Por isso a leitura foi restrita a agregados.

## 1. Visão geral

| Item | Resultado |
|---|---|
| Aba principal | `Página1`: título na linha 1, **9 colunas** (A–I), **117 linhas com dados** (área formatada até a linha 386, o resto está vazio) |
| Aba `Abril ` | 1 célula preenchida, sem estrutura de tabela. **Ignorar.** |
| Identificador estável | ❌ **Não existe.** Não há nº de atendimento, prontuário, carteirinha, CPF nem data de nascimento. |
| Nomes repetidos | 4 repetições exatas. **6** repetições depois de ignorar acentos, maiúsculas e espaços. |
| Linhas só com o nome | 10 (todas as outras colunas vazias) |

## 2. Mapeamento coluna → sistema

| Col. | Título original | Preenchimento | Destino no sistema | Observações |
|---|---|---|---|---|
| A | `Nome` | 117/117 | `patients.full_name` | 113 distintos. 5 estão todo em MAIÚSCULAS, 2 têm espaços sobrando e 1 tem mais de 60 caracteres, com texto extra junto do nome. Mediana de 4 palavras e máximo de 18. **Não serve como identificador.** |
| B | `OPS` | 99/117 | `patients.health_plan` | 13 grafias para 10 operadoras. Padronizar `Assim`/`ASSIM`, `Cassi`/`CASSI` e `Sul América`/`Sul America`. São 18 vazias. |
| C | `Diagnóstico` | 19/117 | **Registro clínico** na linha do tempo, com validação profissional | 13 valores distintos depois de normalizar. É dado sensível (LGPD art. 11). **Não entra pela sincronização automática de cadastro**: vai para a linha do tempo como registro clínico "aguardando validação". |
| D | `Frequencia` | 102/117 | **Novo campo** `care_episodes.visit_frequency`, mais o status | Mistura 3 coisas diferentes. Ver a seção 3. |
| E | `Região` | 101/117 | `patients.neighborhood` | 57 grafias, que viram 52 depois de padronizar. Uma região concentra 12 pacientes. Cidade e UF não informadas (padrão a confirmar: Rio de Janeiro/RJ). |
| F | `Agendada` | 60/117 | `care_episodes.next_visit_at` | 43 são datas válidas (05/10/2026 a 30/12/2026). **17 são texto livre**, como "dd/mm a dd/mm" ou palavras: essas vão para revisão manual, nunca para uma data presumida. |
| G | `Quem indicou` | 66/117 | **Novo campo** `care_episodes.referral_source` | 5 valores: Coordenação Médica (40), Amil (16), Sem informação (6), Liminar (2) e Médico(a) de rota (2). São 51 vazias. |
| H | `Médico Rota` | 75/117 | `care_team_members` (função Médico) | 27 nomes distintos. São profissionais, não usuários do sistema: entram como membro da equipe só com nome e função. |
| I | `Medico Paliaivista` (sic) | 77/117 | `care_team_members` (função Médico, **referência**) | 6 nomes distintos. |

## 3. Coluna `Frequencia`: três informações numa só

| Valor na planilha | Qtde | Significado provável | Destino proposto |
|---|---|---|---|
| Mensal | 26 | frequência | `visit_frequency = MENSAL` |
| Bimestral | 5 | frequência | `BIMESTRAL` |
| Quinzenal | 2 | frequência | `QUINZENAL` |
| Trimestral | 2 | frequência | `TRIMESTRAL` |
| Semanal | 1 | frequência | `SEMANAL` |
| Avaliar / Avaliação | 39 + 1 | aguardando 1ª avaliação | status ATIVO + pendência "Avaliação inicial" |
| Demanda | 4 | sem frequência fixa | `visit_frequency = SOB_DEMANDA` |
| Stand by | 9 | acompanhamento pausado | status **SUSPENSO** (a confirmar) |
| Hospitalizado / Hospitalização | 5 + 5 | internado no momento | registro "Hospitalização" na linha do tempo, sem data inventada, e status a confirmar |
| Não Teve Visita | 3 | sem visita realizada | pendência "Agendar visita" |
| (vazio) | 15 | — | nada é alterado |

**Regras confirmadas pela coordenação em 07/12/2026** e implementadas na migração 008:

| Valor | Significado confirmado | O que o sistema faz |
|---|---|---|
| Stand by | aguardando agendamento | situação "Aguardando agendamento" + pendência "Agendar visita" |
| Avaliar / Avaliação | aguardando avaliação médica | situação "Aguardando avaliação médica" + pendência "Agendar avaliação médica" |
| Hospitalizado / Hospitalização | paciente internou | situação "Internado" + registro de internação na linha do tempo (a data da internação **não** é presumida) |
| Não Teve Visita | verificar o motivo | situação "Verificar ausência de visita" + pendência "Verificar por que não houve visita" |
| Semanal … Trimestral, Demanda | frequência de visitas | frequência + situação "Em acompanhamento" |
| outro valor | — | não altera nada; aparece como erro para revisão manual |

## 4. Problema principal: não há identificador estável

A regra do projeto é **nunca usar só o nome** para reconhecer um paciente. Na planilha atual, a única coluna que identifica a pessoa é `Nome`, que já tem 6 repetições. A sincronização automática **não pode ser ligada com segurança** neste formato. O sistema recusa uma configuração cujo identificador seja só o nome.

**Decisão da coordenação (07/12/2026): opção 1, com transição.** Implementada na migração 009 e testada com dados fictícios (SQL 60: 13/13):

- **Pacientes atuais (117, sem número):**
  - entram por uma **importação única** (CIA SYNC → Configuração → "Nova: importação única dos pacientes atuais");
  - os nomes repetidos ou parecidos vão para a **Revisão**;
  - a fonte se encerra sozinha depois da importação, e esses pacientes passam a ser atualizados **no sistema**.
- **Pacientes novos:**
  - a comissão preenche a coluna **"Nº Atendimento"** e, se possível, a **"Data de nascimento"**;
  - o robô sincroniza somente por esse número.
- **Linha sem número:**
  - se for de um paciente atual, é ignorada em silêncio;
  - se não for, aparece na Revisão pedindo o Nº Atendimento. Nenhum paciente novo some sem aviso.
- **Paciente atual que ganhar número na planilha:** aparece como duplicidade para **vincular** ao cadastro existente e nunca é duplicado.

**Opções avaliadas:**

1. **Recomendada:** a comissão acrescenta à planilha uma coluna **`Nº Atendimento`** (ou carteirinha/prontuário) e, se possível, **`Data de nascimento`**.
   - O CIA EXPERIENCE continua sem alterar a planilha: quem acrescenta a coluna é a comissão.
   - Com isso, a sincronização automática pode ser ligada.
2. **Importação única com revisão:**
   - Os 117 cadastros entram uma vez, pela tela **CIA SYNC → Importar arquivo**.
   - As 6 repetições de nome vão para a **revisão de duplicidade**, para decisão humana.
   - Depois disso o **sistema passa a ser a fonte oficial**, e a planilha é encerrada (etapa 18 do manual).
   - Neste caso o robô de 6 em 6 horas não é usado.
3. Identificador composto de Nome + Operadora: **não recomendado**. Ele continua dependente do nome e quebra quando a operadora muda.

## 5. Ajustes no sistema (migração 008: implementados e testados com dados fictícios, SQL 50: 29/29)

- `care_episodes.visit_frequency`: SEMANAL, QUINZENAL, MENSAL, BIMESTRAL, TRIMESTRAL ou SOB_DEMANDA.
- `care_episodes.referral_source`: quem indicou.
- Padronização de operadoras na importação: maiúsculas, acentos e sinônimos.
- Na importação:
  - `Médico Rota` e `Medico Paliaivista` entram na equipe;
  - `Diagnóstico` entra na linha do tempo como registro clínico a validar;
  - `Agendada` em texto livre vai para revisão.
