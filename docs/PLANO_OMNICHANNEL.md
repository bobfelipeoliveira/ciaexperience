# CIA EXPERIENCE — Evolução Omnichannel Inteligente para Home Care
## Diagnóstico, arquitetura, custos e plano de implantação

**Versão:** 1.0 · **Data:** 16/12/2026 · **Status:** proposta para aprovação. Nada foi alterado em produção.
**Premissa central:** evoluir o CIA Experience existente. Não criar outro sistema, não duplicar módulos, não comprometer a integração do WhatsApp validada em 15/12/2026.

---

## 0. Resumo executivo

1. **A base atual comporta a visão.** O CIA Experience já tem o que é mais difícil de construir depois: plataforma modular, permissões finas por capacidade (`has_cap`), RLS em todas as tabelas, auditoria imutável, cadastro único de pacientes, linha do tempo clínica (CIA CARE), pendências com status operacionais, notificações e o WhatsApp oficial funcionando com webhook assinado, deduplicação, janela de 24 h e limite de custos.
2. **O CIA CONNECT hoje é uma caixa de mensagens.** Ele recebe e responde. Faltam o conceito de **atendimento** (fila, responsável, estados, SLA), **tickets**, **registros telefônicos**, **alertas** e a **ponte com os demais módulos**. Essa é a Fase 1, que **não depende de IA nem gera custo**.
3. **A IA entra na Fase 2, como copiloto.** Ela sugere tickets, classificações, respostas e alertas de qualidade, sempre com **evidência** (o trecho da conversa que justifica cada sugestão) e **validação humana**. Nenhuma resposta clínica é automática. Sem IA, tudo continua funcionando.
4. **Há três bloqueios fora do código.** É preciso decidir sobre eles antes de chegar às fases correspondentes:
   - **(a)** autorização institucional e avaliação de privacidade (relatório de impacto, contrato com o fornecedor de IA e transferência internacional, art. 33 da LGPD) **antes** de enviar conversas reais à IA;
   - **(b)** migração do Supabase para o **plano Pro (US$ 25/mês)** antes do volume real, porque o plano gratuito **não tem backup automático** e tem limite de 500 MB de banco e 1 GB de arquivos;
   - **(c)** os materiais da operação que **não estão no código** (catálogo de classificações do CIA, formato do Órbita, formulário de monitoria A1–F2, modelos de relatório). Veja a seção 2.
5. **Custo estimado da IA:** de cerca de **US$ 5** a **US$ 180 por mês a cada 1.000 conversas**, conforme o modelo escolhido (seção 12). O WhatsApp continua com **1.000 mensagens de serviço gratuitas por mês**; as mensagens recebidas são gratuitas.

---

## 1. Diagnóstico do sistema atual

### 1.1 O que já existe e será reaproveitado

| Ativo existente | Onde está | Como será reaproveitado |
|---|---|---|
| Plataforma modular (`PlatformModule`, menu, rotas, contadores, "o que precisa da nossa atenção hoje") | `src/core/modules.ts`, `App.tsx`, `HubPage` | A central omnichannel, os tickets e a supervisão entram como **telas do módulo CIA CONNECT**, não como sistema paralelo. |
| Permissões por capacidade (`modules`, `module_roles`, `role_capabilities`, `user_capability_overrides`, `has_cap`) | migrações 001 e 006 | Novas capacidades: `connect.tickets`, `connect.supervise`, `connect.qa`, `connect.kb_admin`, `connect.export` etc. A tela Usuários já exibe os blocos automaticamente. |
| RLS + funções `SECURITY DEFINER` com `search_path` vazio | todas as migrações | Mesmo padrão para todas as tabelas novas. |
| Auditoria imutável (`audit_logs`, gatilhos) | 001 | Histórico de tickets, ações da IA e ações dos profissionais. |
| Cadastro único de pacientes (`patients`, detecção de duplicidade `care_find_duplicates`) | 006 | Base da **Jornada 360°**. O vínculo telefone ↔ paciente será **N:N e confirmado**, nunca automático. |
| Linha do tempo do CIA CARE (`care_events`, 20 categorias, incluindo INTERCORRENCIA, HOSPITALIZACAO, REMOCAO e ORIENTACAO; separação clínico × não clínico) | 006/007 | Tickets validados de pacientes do programa geram eventos na linha do tempo (com validação). |
| Pendências do CIA CARE (`care_tasks`, status AGUARDANDO_RETORNO/OPERADORA/AVALIACAO) | 006 | Modelo de estados reaproveitado para tickets e retornos programados. |
| CIA LAB — coletas de urina (`urine_collection_requests`, agenda, rotas, reagendamentos, anexos) | 002–005 | Ticket "COLETAS" validado cria ou vincula uma solicitação de coleta (sem duplicar). |
| Notificações (`notifications` com `dedupe_key`), Realtime | 001 | Base dos alertas em tempo real. |
| Setores (`sectors`: Intercorrência, Coordenação de Enfermagem, Administrativo) e configurações (`system_settings`) | 001 | Setores responsáveis, SLAs e parâmetros de alertas, editáveis na tela de Configurações. |
| Módulos planejados no banco: `hospital_removals` (Remoções) e `materials` (Materiais e Recargas), inativos | 001 | **Serão ativados e implementados** como destino dos tickets de REMOÇÃO e RECARGA/MATERIAIS (sem criar módulos duplicados). |
| CIA CONNECT: webhook assinado, deduplicação por `wamid`, BSUID, status não regressivos, envio com idempotência, janela de 24 h, limite mensal de 900, auditoria sem conteúdo | 010/011, funções `whatsapp-webhook` e `whatsapp-send` | **Mantidos intactos.** A camada de atendimento é construída por cima, sem alterar o caminho de recebimento e envio. |
| Relatórios e exportação Excel (`exceljs`), gráficos (`Charts.tsx`), identidade visual (`tokens.css`, modo escuro) | core | Padrão dos novos dashboards e exportações. |
| Testes automatizados (SQL com 39+ verificações por módulo, Node, Deno, Playwright) | `supabase/tests`, `tests` | Toda fase entra com testes no mesmo padrão. |

### 1.2 Lacunas: o que precisa ser desenvolvido

| Necessidade | Situação atual |
|---|---|
| Atendimento (sessão) com fila, responsável, estados e SLA | Não existe. Hoje há só mensagens agrupadas por contato. |
| Tickets (um ou vários por conversa), com evidência, histórico, unir/dividir | Não existe. |
| Catálogo de categorias/subcategorias/SLAs/direcionamento configurável | Não existe no código: as classificações do CIA citadas (INTERCORRÊNCIA CLÍNICA, RECARGA etc.) **estão fora do repositório** (ver 2). |
| Registro telefônico (8 tipos) e retornos programados | Não existe. |
| Alertas sonoros e visuais por nível, notificação do navegador | Não existe (apenas sino de notificações). |
| Contatos (solicitante) e vínculo com pacientes N:N | Não existe. Hoje o contato é só o número/BSUID. |
| Notas internas, transferência, encerramento | Não existe. |
| Mídias (imagem, áudio, documento) | Recebidas como metadados; **arquivo não baixado** (a URL da Meta expira). |
| IA, base de conhecimento, monitoria | Não existe. |
| Remoções, Recargas/Materiais | Módulos apenas previstos (inativos). |
| Faixa etária PEDIATRIA/ADULTOS/IDOSOS/TODOS | Não existe. Pode ser calculada da data de nascimento (`patients.birth_date`) com faixas configuráveis. |
| Multiempresa | Não existe (instância única). |

### 1.3 Riscos atuais identificados (AppSec / continuidade)

| # | Severidade | Achado | Referência | Ação |
|---|---|---|---|---|
| R1 | **Alto** | Produção no **plano gratuito do Supabase: sem backup automático**, 500 MB de banco e 1 GB de arquivos. Conversas reais já estão sendo gravadas. | CIS Control 11 (Recuperação de dados); LGPD art. 46 | Decidir migração para o Pro (US$ 25/mês) **antes da Fase 1 em produção**. Enquanto isso: exportação manual semanal (procedimento no tutorial da Fase 1). |
| R2 | **Alto** | Autenticação de dois fatores **não obrigatória** no portfólio da Meta (que controla o número corporativo). | CWE-308; CIS 6.3 | Ativar 2FA obrigatório (pendência de 15/12). |
| R3 | Médio | `WHATSAPP_VERIFY_TOKEN` exposto em print. | CWE-200 | Trocar (pendência de 15/12). |
| R4 | Médio | Mídias não armazenadas: evidência perdida após a expiração da URL da Meta. | Integridade de registro | Fase 1: download seguro para Storage privado. |
| R5 | Médio | Sem política de retenção executada (a Política de Privacidade promete 5 anos). | LGPD art. 15/16 | Fase 1: rotina de retenção com aprovação. |
| R6 | Baixo | Supabase gratuito pausa após 1 semana sem uso. | Disponibilidade | Irrelevante com uso diário; resolvido pelo Pro. |

---

## 2. O que preciso de vocês (insumos que não estão no código)

Sem estes itens eu teria de **inventar** classificações, formato e critérios, o que vocês proibiram. Enviem **sem dados reais de pacientes** (modelos em branco ou exemplos anonimizados).

| # | Insumo | Uso | Fase |
|---|---|---|---|
| I1 | Catálogo completo de **categorias, subcategorias e motivos padronizados** usados nos relatórios do CIA (planilha) | Catálogo inicial de classificação | 1 |
| I2 | **Modelo de ticket do Órbita** (campos, ordem, formato de texto que vocês colam hoje) | Botão COPIAR PARA O ÓRBITA | 1 |
| I3 | **Setores, horários de funcionamento, regras de direcionamento e SLAs** atuais (mesmo que informais) | Filas, prazos, alertas | 1 |
| I4 | **Formulário de monitoria A1–F2** (critérios, pesos, definições) e exemplos anonimizados de monitorias | Monitoria preventiva e automática | 2 |
| I5 | **Scripts de atendimento, frases proibidas, padrões de qualidade, perguntas frequentes** | Base de conhecimento | 2 |
| I6 | Modelos de **relatórios atuais** (PDF/Excel) para seguir o padrão visual | Dashboards e exportações | 4 |
| I7 | Campos e etapas do processo de **remoção** usados hoje; empresas de remoção | Módulo de Remoções | 3 |
| I8 | Regras de **faixa etária** (limites de PEDIATRIA/ADULTOS/IDOSOS e significado de TODOS) | Indicadores por faixa | 1 |
| I9 | Escala/turnos da equipe (horários dos turnos) | Indicadores por turno, passagem de plantão | 1 |

---

## 3. Princípios de arquitetura

1. **Evoluir, não substituir.** Mesmo React + Vite + Supabase, mesmo contrato de módulo, mesmo padrão de segurança.
2. **Conversa original é imutável.** Mensagens nunca são editadas. Classificações, resumos e tickets ficam em tabelas separadas, com referência às mensagens de origem.
3. **Humano no comando.** A IA sugere, o profissional valida. Toda sugestão guarda modelo, versão do prompt, evidência, custo e o que o humano fez com ela.
4. **Nunca inventar.** Campo sem evidência fica vazio ("não informado"). Horários, autorizações e desfechos só entram quando constam na conversa **e** são validados.
5. **Um registro, vários usos.** O ticket validado alimenta o módulo de destino (coletas, remoções, recargas, CIA CARE) por **vínculo**, não por cópia.
6. **Canal-agnóstico.** Atendimento, ticket e contato não dependem do WhatsApp. Canais futuros (telefonia, e-mail, chat web) entram como novos adaptadores e só aparecem na tela quando estiverem ligados.
7. **Degradação segura.** Sem IA → atendimento manual completo. Sem WhatsApp → registro manual de contatos e ligações continua.
8. **Pronto para multiempresa.** Toda tabela nova nasce com `org_id` (uma única organização por enquanto).
9. **Custo sob controle.** Nenhuma chamada de IA sem necessidade: fila, agrupamento de mensagens, cache, reaproveitamento de análises e limites por dia e por mês.

---

## 4. Arquitetura proposta

```
             ┌──────────── Canais ───────────┐
 WhatsApp ──►│ whatsapp-webhook (existente)  │──┐
 (futuro) ──►│ telefonia/Avaya · e-mail · web│  │  mensagens imutáveis
             └───────────────────────────────┘  ▼
┌──────────────────────── Supabase (São Paulo) ─────────────────────────┐
│ PostgreSQL + RLS                                                       │
│  ├─ Núcleo (existente): perfis, papéis, capacidades, setores,          │
│  │   configurações, notificações, auditoria, pacientes                 │
│  ├─ CIA CONNECT (evolução): contatos, vínculos contato↔paciente,       │
│  │   atendimentos, eventos de atendimento, notas, transferências,      │
│  │   ligações, retornos, tickets, catálogo, SLAs, alertas              │
│  ├─ Inteligência: fila de jobs, análises, sugestões, base de           │
│  │   conhecimento versionada, monitorias, consumo                      │
│  └─ Módulos de destino: CIA LAB (coletas), CIA CARE (linha do tempo),  │
│      Remoções (ativar), Materiais e Recargas (ativar)                  │
│ Realtime ─► alertas na central (respeitando RLS)                       │
│ Cron + Queues (pgmq) ─► SLA, retornos vencidos, retenção, IA em fila   │
│ Storage privado ─► mídias e anexos (links temporários)                 │
│ Edge Functions: whatsapp-webhook · whatsapp-send (existentes)          │
│                 media-fetch · ai-worker · reports-export (novas)       │
└────────────────────────────────────────────────────────────────────────┘
        │ dados minimizados/pseudonimizados, somente com autorização
        ▼
  Fornecedor de IA (Claude API) · Transcrição de áudio (fornecedor a definir)
```

**Por que não um servidor próprio:** o Supabase já oferece banco, filas, agendador, funções e tempo real. Um servidor adicional criaria custo, manutenção e outra superfície de ataque sem ganho para o volume previsto.

### 4.1 Modelo de dados (novas tabelas, sem duplicar as existentes)

Todas com RLS por capacidade, auditoria e `org_id`.

| Tabela | Função | Relação com o existente |
|---|---|---|
| `organizations` | Empresa (inicialmente só Solar Cuidados) | Prepara multiempresa |
| `cx_contacts` | Solicitante (nome informado, telefone/BSUID, parentesco, preferências, consentimentos) | Ligado a `connect_wa_messages.contact_key` |
| `cx_contact_patients` | Vínculo N:N contato ↔ paciente, com **status de confirmação**, quem confirmou e quando | Usa `patients` (não duplica) |
| `cx_conversations` | **Atendimento**: canal, contato, paciente(s), estado (NOVA, NAO_RESPONDIDA, EM_ATENDIMENTO, AGUARDANDO_RETORNO, AGUARDANDO_SETOR, FINALIZADA), responsável, setor, prioridade, abertura, 1ª resposta humana, encerramento, reabertura | Agrupa mensagens existentes por janela; não altera as mensagens |
| `cx_conversation_events` | Histórico de ações (assumiu, transferiu, nota interna, encerrou, reabriu) | Auditoria operacional |
| `cx_categories` | Catálogo hierárquico (categoria → subcategoria → motivo) com setor padrão, SLA, prioridade padrão, **módulo de destino**, ativo/inativo e versão | Carga inicial a partir do insumo I1 |
| `cx_sla_policies`, `cx_alert_policies` | Tempos por categoria, prioridade, horário e dia; níveis de alerta, sons e volume | `system_settings` para valores globais |
| `cx_tickets` | Ticket com todos os campos pedidos (paciente, solicitante, telefone, categoria, subcategoria, assunto padronizado, descrição objetiva, **descrição original separada**, prioridade, setor, responsável, status, prazo, protocolo do Órbita, desfecho, origem IA/humano, confiança) | Vínculos opcionais: `urine_collection_requests`, `care_events`, `care_tasks`, remoções, recargas |
| `cx_ticket_evidence` | Mensagens e trechos que fundamentam o ticket | Referência a `connect_wa_messages` |
| `cx_ticket_events` | Histórico (criado, validado, editado campo a campo, rejeitado com motivo, unido, dividido, atualizado pela conversa) | Nunca sobrescreve a versão original |
| `cx_phone_contacts` | Registros telefônicos: os 8 tipos (planejado, realizado, receptivo, tentativa, sem sucesso, retorno programado, orientação telefônica, interrompida), origem (manual, detectado em texto, telefonia futura) e evidência | **Promessa ≠ ligação realizada** (tipos distintos) |
| `cx_followups` | Retornos e pendências com prazo, responsável, alerta e situação (pendente, cumprido, vencido, cancelado) | Alimenta alertas e a passagem de plantão |
| `cx_media` | Mídias baixadas para Storage privado (hash, tipo, tamanho, mensagem) | Completa `connect_wa_messages` |
| `cx_transcriptions` | Transcrição de áudio (texto, fornecedor, confiança, autorização) | Original preservado |
| `ai_jobs` | Fila de análises (agrupamento de mensagens, tentativas, erro) | Cron/pgmq |
| `ai_runs` | Cada chamada: modelo, versão do prompt, tokens, custo, latência, resultado bruto validado | Indicadores de IA e de consumo |
| `ai_suggestions` | Sugestões (tickets, classificação, resposta, alerta de qualidade, registro telefônico) e o desfecho humano (aceita, editada, rejeitada, motivo) | Mede acerto da IA |
| `kb_documents`, `kb_versions` | Base de conhecimento com versionamento, fluxo rascunho → aprovado → arquivado, aprovador e vigência | IA consulta somente versões aprovadas |
| `qa_forms`, `qa_criteria` | Formulário A1–F2 adaptado para texto, com pesos e versão | Insumo I4 |
| `qa_evaluations`, `qa_findings` | Monitorias (automáticas e humanas), pontuação, justificativas, impacto assistencial, revisão | Indicadores de qualidade |
| `qa_preventive_alerts` | Alertas mostrados antes do envio e o que o profissional fez | Mede a prevenção |
| `cx_surveys` | CSAT/NPS (perguntas, respostas, canal, janela) | Experiência do paciente |
| `removal_requests`, `removal_events` | **Módulo Remoções (ativação de `hospital_removals`)**: solicitação, origem, destino, empresa, autorização, previsão e linha do tempo de eventos com horário **informado/validado** | Ligado a tickets e ao CIA CARE |
| `material_requests` | **Módulo Materiais e Recargas (ativação de `materials`)**: recarga de O2, materiais, equipamentos, defeitos | Ligado a tickets |
| `usage_counters` | Consumo diário (mensagens enviadas, chamadas de IA, minutos transcritos, armazenamento) e limites | Painel de consumo |

### 4.2 Definições que evitam números errados nos relatórios

| Unidade | Definição |
|---|---|
| **Mensagem** | Cada item recebido ou enviado (texto, áudio, imagem). |
| **Conversa (atendimento)** | Sequência de mensagens com um contato, aberta pela primeira mensagem após o encerramento anterior (ou após um período sem interação configurável), até o encerramento pelo profissional. |
| **Contato** | Pessoa/número que escreve (pode representar vários pacientes). |
| **Paciente** | Cadastro em `patients`, vinculado **somente após confirmação**. |
| **Ticket** | Demanda individual. Uma conversa pode ter zero, um ou vários. |
| **Ligação** | Somente registros do tipo REALIZADO, RECEPTIVO, ORIENTAÇÃO, INTERROMPIDA (ou futura telefonia). Promessas e retornos programados **não contam**. |
| **1ª resposta** | Primeira mensagem **humana** após a mensagem do contato. Saudação automática não conta. |
| **Não respondida** | Última mensagem recebida é posterior à última resposta humana. Abrir ou visualizar não altera. |

---

## 5. Central omnichannel (interface)

Três painéis, como pedido, dentro do menu do CIA CONNECT.

- **Esquerda (fila):** abas Novas · Não respondidas · Em atendimento · Aguardando retorno · Aguardando setor · Finalizadas; alternância "Minhas / Equipe"; busca; filtros (prioridade, setor, categoria, responsável, faixa etária, canal); cronômetro de espera em cada card; responsável com avatar.
- **Centro (atendimento):** histórico completo com mídias e transcrições; compositor com sugestão da IA (Fase 2) e ações (usar, editar, outra opção, encurtar, mais acolhedora, corrigir português); respostas rápidas; nota interna (visualmente diferente, nunca enviada ao contato); transferir; registrar ligação; agendar retorno; encerrar com desfecho; histórico de ações.
- **Direita (inteligência operacional):** contato e pacientes vinculados (com confirmação de segurança: dois identificadores); histórico de atendimentos; tickets da conversa (validar, editar, rejeitar, unir, dividir, **Copiar para o Órbita**); pendências e retornos; reincidências (mesma categoria em X dias); alertas; protocolos do Órbita; jornada resumida.

**Canais:** só o WhatsApp aparece ativo. Telefonia, e-mail e chat web aparecem, se aparecerem, como "em preparação" e sem botões ativos.

### 5.1 Alertas em tempo real

| Nível | Gatilho (configurável) | Visual | Som |
|---|---|---|---|
| Nova mensagem | chegada | destaque + selo | toque curto (uma vez) |
| Atenção | X min sem resposta humana | pulsação suave | repetição espaçada |
| Próximo do limite | 80% do SLA | borda amarela pulsante | toque distinto |
| SLA ultrapassado | 100% do SLA | vermelho + cronômetro negativo | toque de urgência, frequência configurável |
| Escalonamento | Y min após SLA | notificação para supervisão | toque para supervisão |

Também:
- título da aba "(3) CIA CONNECT";
- notificação do navegador, com permissão;
- alertas de retorno prometido, ticket pendente, remoção atrasada e avaliação assistencial pendente.

**Limites dos navegadores, tratados no projeto:**
- o som só toca depois do primeiro clique na página (regra dos navegadores). Por isso a central terá um botão "Ativar alertas sonoros" no início do turno;
- abas em segundo plano reduzem os temporizadores. A notificação do navegador cobre esse caso.

**Acessibilidade e fadiga:**
- nunca só cor: há ícone e texto em todos os níveis;
- respeita "reduzir movimento" do sistema;
- volume e silêncio temporário por usuário;
- agrupamento de sons (no máximo 1 toque a cada N segundos);
- sons diferentes por nível.

---

## 6. Inteligência artificial (Fase 2)

### 6.1 Fluxo

1. A mensagem chega e é gravada (o webhook não muda).
2. Um job é criado com **agrupamento**: aguarda alguns segundos sem novas mensagens, ou a resposta do profissional, para analisar o conjunto e não mensagem a mensagem. Isso reduz chamadas e custo.
3. O `ai-worker` (Edge Function) monta o contexto:
   - mensagens novas e um resumo do que já foi analisado (reaproveitamento);
   - tickets abertos do contato;
   - trechos relevantes e **aprovados** da base de conhecimento e do catálogo.
4. A chamada à IA usa **saída estruturada (JSON com esquema)**. Cada demanda traz categoria, subcategoria, campos extraídos, **ids e citações das mensagens que a fundamentam**, confiança e "complementa o ticket X" ou "nova demanda".
5. O banco **valida** a resposta:
   - descarta campos sem evidência;
   - aplica regras do catálogo;
   - concilia com tickets abertos, sem criar duplicidade;
   - grava as sugestões.
6. A tela mostra os **pré-tickets** com selo "Sugerido pela IA". O profissional valida, edita ou rejeita, e tudo fica registrado.

### 6.2 Funções

| Função | Saída | Validação humana |
|---|---|---|
| Múltiplos tickets e conciliação | pré-tickets com evidência | obrigatória |
| Classificação e prioridade sugerida | categoria/subcategoria/prioridade | obrigatória no ticket |
| Resumo objetivo da conversa | texto curto | exibição |
| Detecção de avaliação assistencial (sinais de gravidade) | alerta imediato para a equipe, **sem orientação clínica** | obrigatória |
| Detecção de registros telefônicos (8 tipos) | pré-registro + retorno programado com prazo | obrigatória |
| Reclamação, elogio, insatisfação | marcação + indicador | revisão |
| Sugestão de resposta (com variações) | texto editável | **sempre**: nenhum envio automático |
| Monitoria preventiva (antes do envio) | motivo, oportunidade e versão sugerida | o profissional decide |
| Monitoria das conversas encerradas | pontuação A1–F2 adaptada e justificativas | revisão por amostragem |
| Extração de remoção | campos e linha do tempo propostos | obrigatória |

### 6.3 Barreiras de segurança da IA

- **Não diagnostica, não prescreve, não altera conduta.** O prompt e a validação bloqueiam isso: sugestões com conteúdo clínico prescritivo são descartadas e registradas.
- **Prompt injection** (OWASP LLM01): o texto das conversas é tratado sempre como **dado**, nunca como instrução. A IA não tem ferramentas com efeito colateral (não envia, não altera cadastro). A saída passa por esquema estrito e validação no banco.
- **Minimização (LGPD art. 6º III):** antes do envio ao fornecedor, nomes, telefones e documentos são substituídos por marcadores (pseudonimização reversível só dentro do Supabase).
- **Limites de consumo:** teto diário e mensal em US$, além de um interruptor geral "IA desligada". Quando o teto é atingido, a IA para e o atendimento segue manual.
- **Rastreabilidade:** cada execução guarda modelo, versão do prompt, tokens, custo e resultado.
- **Avaliação antes de liberar:** a IA roda primeiro em **modo sombra**, com dados fictícios e depois anonimizados, sem aparecer para a equipe. Medimos acertos contra a classificação humana e só liberamos categorias com desempenho aceito pela coordenação.

### 6.4 Fornecedor e privacidade

- **Proposta:** Claude API (Anthropic), com prompt caching para o catálogo e a base de conhecimento, e Batch API (50% mais barata) para monitorias de conversas encerradas.
- **Antes de dados reais:**
  1. autorização institucional;
  2. relatório de impacto à proteção de dados (RIPD);
  3. contrato e termos de tratamento de dados do fornecedor, incluindo retenção de dados e verificação de elegibilidade a retenção zero;
  4. base legal e salvaguardas para **transferência internacional** (art. 33);
  5. atualização da Política de Privacidade publicada.
- **Transcrição de áudio:** a Claude API não transcreve áudio. É necessário outro fornecedor (a escolher com o mesmo rito de privacidade) ou deixar áudios sem transcrição. Recomendo o **consentimento/aviso** ao contato antes de transcrever.

---

## 7. Integração com os módulos existentes

| Ticket validado | Destino | Comportamento |
|---|---|---|
| COLETAS | CIA LAB (`urine_collection_requests`) | Cria a solicitação **pré-preenchida para revisão**, ou vincula a uma existente do mesmo paciente. |
| REMOÇÃO | Remoções (`hospital_removals`, a ativar) | Cria a solicitação e a linha do tempo; eventos com horário só quando informados. |
| RECARGA / EQUIPAMENTOS / MATERIAIS / DISPOSITIVOS | Materiais e Recargas (`materials`, a ativar) | Cria o pedido vinculado. |
| INTERCORRÊNCIA CLÍNICA | Indicadores de intercorrência; CIA CARE (`care_events` INTERCORRENCIA), se o paciente estiver no Programa de Cuidados Paliativos | Evento **clínico** (visível só a quem tem `care.view_clinical`), com validação. |
| CUIDADOS PALIATIVOS | CIA CARE (evento CONTATO_FAMILIAR/ORIENTACAO; pendência em `care_tasks`) | Mantém a nomenclatura institucional obrigatória. |
| RECLAMAÇÕES / ELOGIOS | Indicadores de experiência e qualidade | Alimenta reincidência e plano de melhoria. |
| Retorno prometido | `cx_followups` | Alerta até o cumprimento. |

Regra geral: **vínculo e não cópia**. O ticket guarda o id do registro de destino; o registro de destino mostra "originado da conversa X".

---

## 8. Jornada 360° do paciente (Fase 3)

Na busca global, ao escolher um paciente, o sistema mostra:
- a linha do tempo única: conversas, ligações, tickets, intercorrências, remoções, hospitalizações, recargas, equipamentos, coletas, medicamentos, orientações, reclamações, elogios e pendências;
- os profissionais envolvidos e os protocolos do Órbita;
- os contadores: contatos no período, motivos, tempo de resposta e pendências abertas.

Conversas só aparecem na jornada quando o vínculo contato ↔ paciente foi **confirmado**. A faixa etária é calculada pela data de nascimento, com as faixas definidas por vocês (I8).

---

## 9. Dashboards e relatórios (Fase 4)

- **Grupos de indicadores:** todos os pedidos (operacionais, tempo, assistenciais, qualidade, IA, análises avançadas), com as definições da seção 4.2.
- **Fonte dos cálculos:** funções no banco que respeitam a RLS. O mesmo número aparece no painel, na exportação e no detalhamento.
- **Detalhamento ("drill-down"):** clicar em qualquer indicador abre a lista dos registros que o compõem.
- **Filtros:** período, paciente, colaborador, setor, turno, canal, categoria, faixa etária e status.
- **Exportação:**
  - Excel (exceljs, já usado) e PDF no padrão visual atual (I6);
  - exige a capacidade `connect.export`, é registrada na auditoria e tem marca d'água com usuário e data.
- **Itens especiais:**
  - mapa de calor dia × hora;
  - comparativos mensais e trimestrais;
  - "abertas no horário comercial e assumidas pela Intercorrência";
  - fora do horário e finais de semana (a partir de I3).
- **Modo apresentação:** tela cheia, sem dados identificáveis.

---

## 10. Supervisão e equipe

- **Painel em tempo real:** disponibilidade (disponível, pausa, ausente), carga por profissional, pendências, tempo de resposta individual, transferências, retornos vencidos e distribuição.
- **Passagem de plantão:** o sistema sugere uma passagem com os casos em aberto (tickets, retornos, aguardando setor, alertas assistenciais). A pessoa que sai revisa, a que entra registra ciência, e tudo fica no histórico.
- **Visão de coordenação:** qualidade por profissional, principais erros e trilhas de feedback. Acesso restrito pela capacidade `connect.supervise`.

---

## 11. Segurança e LGPD (visão AppSec)

### 11.1 Modelo de ameaças (STRIDE)

| Ameaça | Exemplo no contexto | Controle |
|---|---|---|
| **S**poofing | Webhook falso; alguém se passando por familiar | Assinatura HMAC da Meta (já existe); confirmação de segurança com dois identificadores antes de dados de saúde; vínculo contato ↔ paciente somente confirmado |
| **T**ampering | Alterar conversa ou ticket para esconder erro | Mensagens imutáveis; histórico de tickets; auditoria por gatilho |
| **R**epudiation | "Não fui eu que respondi" | `sent_by` em todo envio; trilha de ações por usuário |
| **I**nformation disclosure | Atendente vê pacientes de outro setor; exportação em massa; dados à IA | RLS por capacidade/setor; exportação controlada e auditada; pseudonimização antes da IA; mídias em Storage privado com links de 60 s |
| **D**enial of service | Rajada de mensagens elevando o custo de IA | Agrupamento, fila, teto de custo, interruptor da IA, limite de envio já existente |
| **E**levation of privilege | Usuário altera o próprio papel; instrução maliciosa na conversa faz a IA agir | Papéis só por função de administrador (já existe; metadados do usuário nunca autorizam); IA sem ferramentas de ação; saída validada |

### 11.2 Controles por tema

- **Acesso:** novas capacidades por função (atendente, coordenação de atendimento, supervisão, qualidade, administrador da base de conhecimento, leitura). Sem política "qualquer usuário autenticado".
- **Credenciais:** somente em Secrets das Edge Functions; nunca no site nem no GitHub. Chave da IA com teto de gasto definido no painel do fornecedor.
- **Anexos:** Storage privado, validação de tipo e tamanho, hash, links temporários.
- **Retenção:** rotina mensal que lista o que passou do prazo (5 anos após a última interação) para **aprovação** antes de excluir ou anonimizar. Não há exclusão automática silenciosa.
- **Registro de ações da IA e dos profissionais:** `ai_runs`, `ai_suggestions`, `cx_*_events`, `audit_logs`.
- **Contingência:**
  - **IA fora:** a central segue manual e aparece o aviso "Sugestões indisponíveis".
  - **WhatsApp fora:** registro manual e roteiro de comunicação por telefone.
  - **Supabase fora:** procedimento de contato pelo telefone institucional.
- **Testes de segurança:** toda migração entra com testes de RLS (acesso negado para perfis sem capacidade), como já fazemos. No CI: SAST (CodeQL/semgrep), SCA (`npm audit`, já no deploy) e varredura de segredos (gitleaks).

---

## 12. Custos e viabilidade

> Valores em **US$**, de tabelas públicas consultadas em 15 e 16/12/2026. Os volumes de tokens são **estimativas**: os valores reais serão medidos no piloto com dados fictícios e exibidos no painel de consumo. Nada será contratado sem sua autorização.

### 12.1 Premissas por conversa (média estimada)
- 1 análise da conversa (tickets, classificação, resumo, ligações): ~8 mil tokens de entrada (6 mil reaproveitados do cache: catálogo e base) + ~1,5 mil de saída.
- 3 sugestões de resposta: ~6,5 mil de entrada (5 mil em cache) + ~0,8 mil de saída cada.
- 3 verificações preventivas de qualidade: ~5,5 mil de entrada (4 mil em cache) + ~0,4 mil de saída cada.
- 1 monitoria pós-encerramento em lote (50% de desconto).

### 12.2 IA: custo estimado por mês

| Modelo (preço por milhão de tokens: entrada / saída) | por 1.000 conversas | 5.000 conversas | 15.000 conversas |
|---|---|---|---|
| Claude Opus 5.5 (US$ 4 / 20), maior qualidade | ~US$ 180 | ~US$ 900 | ~US$ 2.700 |
| Claude Sonnet 5.5 (US$ 2 / 10) | ~US$ 90 | ~US$ 450 | ~US$ 1.350 |
| Claude Haiku 5.5 (US$ 0,10 / 0,50), menor custo | ~US$ 5 | ~US$ 25 | ~US$ 75 |

**Estratégia recomendada para decisão:**
- medir os três no modo sombra com as mesmas conversas fictícias;
- a coordenação escolhe por **qualidade medida**, não por preço;
- é possível usar modelos diferentes por função (por exemplo, o mais capaz para extrair tickets e um mais econômico para a verificação preventiva), se a medição mostrar que a qualidade se mantém.

### 12.3 Demais custos

| Item | Custo | Observação |
|---|---|---|
| WhatsApp: mensagens recebidas | Grátis | Documentação da Meta |
| WhatsApp: mensagens de serviço (respostas em até 24 h) | 1.000 grátis/mês por número; depois, tarifa por mensagem do Brasil | Limite interno atual: 900/mês. Pode ser elevado com sua autorização. |
| WhatsApp: modelos (lembretes, pesquisas fora da janela) | Pago por mensagem (utilidade/marketing) | Exige forma de pagamento. Só com autorização. |
| Transcrição de áudio | Referência de mercado: ~US$ 0,003 a 0,024 por minuto, conforme o fornecedor | A definir; Claude não transcreve. Ex.: 30% das conversas com 1,5 min de áudio → 1.000 conversas ≈ 450 min ≈ US$ 1,50 a 11 |
| Supabase Free (atual) | US$ 0 | 500 MB de banco, 1 GB de arquivos, **sem backup**, pausa após 1 semana sem uso |
| Supabase Pro | a partir de US$ 25/mês | 8 GB de banco, 100 GB de arquivos, backup diário (7 dias); excedentes por uso |
| GitHub Pages | US$ 0 | Sem mudança |

**Armazenamento (estimativa):** 5.000 conversas/mês × ~20 mensagens ≈ 100 mil linhas/mês (~100–200 MB com índices e análises) e ~3 GB/mês de mídias. **O plano gratuito esgota em 2 a 3 meses**, e as mídias excedem 1 GB no primeiro mês. Com Pro, a margem é de anos.

### 12.4 Como reduzir custos
- agrupamento de mensagens (uma análise por bloco, não por mensagem);
- cache do catálogo e da base;
- reaproveitamento da análise anterior (só as mensagens novas);
- Batch API (50%) para monitorias;
- IA só nas filas e categorias habilitadas;
- teto diário e mensal com desligamento automático;
- mídias com compressão e retenção por tipo;
- respostas rápidas aprovadas sem IA para os casos mais comuns.

### 12.5 Painel de consumo (no sistema)
Mensagens enviadas e recebidas no mês × franquia; chamadas de IA, tokens e US$ por função, modelo, dia e profissional; minutos transcritos; armazenamento usado × limite do plano; projeção do mês; alertas em 50/80/100% dos tetos.

---

## 13. Multiempresa e comercialização futura

O que já nasce preparado, sem custo agora:
- `org_id` em toda tabela nova;
- catálogo, SLAs, base de conhecimento, formulários de monitoria e identidade visual configuráveis **por organização**;
- módulos ligáveis por organização (`modules.active` evolui para `organization_modules`);
- integrações e credenciais por organização (secrets nomeados);
- medição de consumo por organização (base para licenças).

O que **não** será feito agora: cobrança, cadastro de novas empresas e white label visível.

Antes de qualquer comercialização: análise jurídica de **titularidade intelectual** (código desenvolvido para a Solar Cuidados), contratos e certificações.

---

## 14. Sugestões adicionais (oportunidades)

1. **Detector de urgência sem IA (Fase 1):** expressões críticas configuráveis (ex.: "não está respirando", "desmaiou") disparam alerta máximo imediato para a equipe, mesmo com a IA desligada. É um complemento, não substitui a avaliação humana.
2. **Painel de promessas:** tudo o que a equipe prometeu ("vou verificar", "retorno em 30 min") vira pendência com prazo e alerta.
3. **Reincidência inteligente:** o mesmo contato com a mesma categoria em X dias abre uma pendência para a coordenação analisar a causa.
4. **Lacunas da base de conhecimento:** perguntas que a IA não conseguiu fundamentar viram uma lista para a coordenação criar conteúdos.
5. **Calibração de monitoria:** comparação periódica entre avaliadores humanos e a IA, para manter os critérios consistentes.
6. **Canal de direitos LGPD:** pedidos de acesso ou exclusão recebidos pelo WhatsApp viram ticket "DIREITOS DO TITULAR" com prazo legal.
7. **Pesquisa de satisfação dentro da janela de 24 h** (mensagem de serviço, sem custo de modelo), com uma pergunta e nota de 1 a 5.
8. **Modo contingência:** um botão da supervisão ativa uma faixa de aviso e um roteiro alternativo quando o WhatsApp ou a IA caírem.
9. **Respostas rápidas versionadas:** aprovadas pela coordenação, com variáveis (nome do contato, protocolo) e estatística de uso.
10. **Relatório executivo mensal automático:** resumo em PDF com principais falhas, reclamações recorrentes e evolução, para a diretoria.

---

## 15. Plano de implantação por fases

Cada fase:
- é desenvolvida e testada **no projeto de testes** (`cia-experience-testes`) com dados fictícios;
- chega a você com **tutorial simples** (o que clicar no Supabase, GitHub e Meta);
- só vai para produção com a sua autorização, e não altera o recebimento e o envio já validados.

### FASE 1: Fundação operacional (sem IA, sem custo de IA)
| Etapa | Entregas |
|---|---|
| 1A: Atendimento e fila | Contatos, vínculo contato ↔ paciente (confirmado), atendimentos com estados, responsável, assumir, transferir, nota interna, encerrar com desfecho, reabrir; central em 3 painéis; mídias baixadas para Storage privado |
| 1B: Alertas | Níveis configuráveis, som, pulsação, cronômetro, título da aba, notificação do navegador, regra "abrir não silencia", saudação automática não conta; detector de urgência por expressões |
| 1C: Tickets e catálogo | Catálogo configurável (carga a partir de I1), SLAs, direcionamento; tickets manuais múltiplos por conversa; editar, validar, rejeitar, unir e dividir; histórico; **Copiar para o Órbita** (formato I2) |
| 1D: Ligações e retornos | Registro dos 8 tipos (manual), retornos programados com prazo e alerta; promessa ≠ realizada |
| 1E: Integração | Ativação de Remoções e Materiais/Recargas (estrutura básica); vínculos com CIA LAB e CIA CARE; faixa etária |
| **Critério de aceite** | Testes SQL de RLS e regras, testes de tela; operação piloto com a equipe em produção somente após aprovação |

### FASE 2: Inteligência artificial (somente após autorização de privacidade e contrato)
- Fila e `ai-worker`.
- Pré-tickets com evidência e conciliação.
- Classificação, resumos e sugestões de resposta com as variações pedidas.
- Detecção de ligações.
- Base de conhecimento versionada com aprovação.
- Monitoria preventiva e pós-atendimento (A1–F2 adaptado).
- Painel de consumo e tetos.
- **Ordem:** modo sombra com dados fictícios → anonimizados → liberação por categoria.

### FASE 3: Jornada do paciente
Paciente 360°, Remoções completas com linha do tempo, reincidências, painel de promessas, continuidade do cuidado e integração ampliada com o CIA CARE.

### FASE 4: Inteligência gerencial
Dashboards completos com detalhamento, exportações PDF/Excel no padrão atual, indicadores de qualidade, supervisão em tempo real, passagem de plantão, CSAT/NPS e relatório executivo mensal.

### FASE 5: Expansão
Adaptadores de canais (telefonia/Avaya, mediante acesso autorizado; e-mail; chat web), automações administrativas autorizadas e configuradas, e camada multiempresa operacional.

---

## 16. Decisões que preciso de você

| # | Decisão | Quando |
|---|---|---|
| D1 | Aprovar esta arquitetura e o plano por fases | Agora |
| D2 | Migrar o Supabase de produção para o **Pro (US$ 25/mês)**: decisão de custo | Antes de 1A em produção |
| D3 | Enviar os insumos I1, I2, I3, I8 e I9 | Para iniciar 1C (1A e 1B podem começar sem eles) |
| D4 | Iniciar o rito de privacidade para IA (autorização institucional, RIPD, contrato) | Antes da Fase 2 com dados reais |
| D5 | Fornecedor de transcrição de áudio (ou não transcrever por ora) | Fase 2 |
| D6 | Escolha do modelo de IA após a medição no modo sombra | Fim do piloto da Fase 2 |
