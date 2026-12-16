# CIA EXPERIENCE — Revisão do Plano Omnichannel sob a Diretriz de CUSTO ZERO

> **Status:** proposta para aprovação. Nada aqui foi implementado ou alterado em produção.
> **Base:** `docs/PLANO_OMNICHANNEL.md` (mesma branch). Este documento **substitui** as seções de custo, IA e fases daquele plano enquanto valer a diretriz de orçamento adicional R$ 0,00.
> **Data:** 16/12/2026.

---

## 0. Fontes consultadas e o que NÃO foi possível verificar

| Fonte | Situação | Fatos usados |
|---|---|---|
| supabase.com/pricing | Lida nesta sessão | Free: 500 MB de banco, 1 GB de arquivos, 5 GB de tráfego de saída, 50 mil usuários/mês, CPU compartilhada, 2 projetos ativos, **pausa após 1 semana sem uso**, **sem backup automático**, log de 1 dia, Realtime com 200 conexões simultâneas e 2 milhões de mensagens/mês, upload máximo de 50 MB. Cron, Queues e Vector disponíveis. |
| Documentação de preços do WhatsApp (developers.facebook.com) | Lida anteriormente nesta sessão | Mensagens recebidas são gratuitas. São **1.000 mensagens de serviço gratuitas por número por mês**, e a partir da 1.001ª há cobrança. Modelos (templates) são pagos por mensagem. Sem forma de pagamento, mensagens iniciadas pela empresa são bloqueadas (erro 141006). |
| README do WebLLM (github.com/mlc-ai/web-llm) | Lido | Roda 100% no navegador com WebGPU, sem servidor. Modelos pré-compilados incluem Llama-3.2-1B/3B, Qwen, Gemma-2B, Mistral-7B e Phi. |
| README do Transformers.js (github.com/huggingface/transformers.js) | Lido | Roda no navegador em CPU (WASM) ou em GPU (WebGPU, "ainda experimental em muitos navegadores"). Quantização q4/q8. Modelos e binários baixados de CDN por padrão (isso pode ser trocado por hospedagem própria). |
| README e FAQ do Ollama (github.com/ollama/ollama) | Lidos | Escuta em **127.0.0.1:11434** por padrão. Mudar para 0.0.0.0 expõe o serviço à rede. Origens web liberadas via `OLLAMA_ORIGINS`. `OLLAMA_NUM_PARALLEL` vem com 1 por padrão na maioria dos casos ("mais requisições paralelas exigem mais memória"). **Não tem autenticação nativa** (ver seção 4). |
| Termos e limites do nível gratuito do Gemini (ai.google.dev) | **NÃO verificado**: o domínio é bloqueado neste ambiente | Fica tratado como **não aprovado para dados reais**, até que a TI/jurídico leia os termos vigentes. |
| Limite de invocações de Edge Functions no Free | **NÃO capturado** na página lida | Deve ser conferido em *Supabase → Usage*. Está marcado como "a confirmar" nas estimativas. |

---

## 1. Resumo Executivo

1. **A prova de conceito (PoC) cabe em R$ 0,00 adicionais.** Usa o que já existe (GitHub Pages, Supabase Free, WhatsApp Cloud API já validado, exceljs, Postgres) mais uma camada de **regras configuráveis** e, opcionalmente, uma **IA local** sem custo de licença.
2. **O gargalo real não é a IA, é o WhatsApp.** São 1.000 respostas gratuitas por número/mês; o sistema já trava em 900. Isso dá cerca de **30 respostas por dia**, ou **~250–300 conversas/mês com resposta pelo WhatsApp**. Acima disso, há duas saídas: pagar (exige cartão) ou desviar para telefone. Mensagens recebidas continuam ilimitadas e gratuitas.
3. **O segundo gargalo é o banco (500 MB) e a ausência de backup.** Com limpeza dos logs brutos do webhook, a PoC aguenta folgadamente até ~15 mil mensagens/mês. O backup precisa ser manual (seção 9).
4. **IA generativa: nenhuma opção gratuita é ao mesmo tempo boa em português, rápida, multiusuário e aprovada para dados de pacientes.** Por isso:
   - a **Camada 1 (regras)** faz o trabalho pesado: chamados múltiplos, classificação, monitoria parcial, alertas e sugestões a partir dos scripts da empresa;
   - a **Camada 2 (IA)** é **opcional, desligada por padrão**, com rótulo claro, e roda **somente local**, nunca em serviço gratuito externo com dados reais;
   - a **Camada 3 (SQL)** faz todos os indicadores.
5. **Nenhuma funcionalidade existente é alterada.** Tudo entra como módulo novo e com chaves liga/desliga em `system_settings`.

---

## 2. Tabela de viabilidade (todas as funcionalidades pedidas)

Classes de viabilidade: **GV** = GRATUITA E VIÁVEL · **GL** = GRATUITA COM LIMITAÇÕES · **IL** = DEPENDENTE DE INFRAESTRUTURA LOCAL · **IF** = DEPENDENTE DE INVESTIMENTO FUTURO.

Prioridade: **P0** = PoC imediata · **P1** = logo após validar a PoC · **P2** = depois · **P3** = só com investimento.

| # | Funcionalidade solicitada | Tecnologia proposta | Alternativa gratuita | Limitações | Custo adicional/mês | Dependências | Viabilidade | Prioridade |
|---|---|---|---|---|---|---|---|---|
| 1 | Caixa de entrada WhatsApp (receber) | Já existe: webhook + `connect_wa_*` | — (já gratuito) | Nenhuma de custo; o banco cresce (seção 6) | R$ 0 | Meta + Supabase | **GV** | já em produção |
| 2 | Responder pelo WhatsApp (janela de 24 h) | Já existe: `whatsapp-send` + teto de 900 | — | 1.000 respostas gratuitas por número/mês. Acima disso há cobrança, e sem cartão é bloqueado | R$ 0 até o teto | Meta | **GL** | já em produção |
| 3 | Mensagens iniciadas pela empresa (templates, lembretes, pesquisas) | Templates Meta | Não há. Usar **telefone** ou a janela aberta pelo próprio paciente | Pagas por mensagem; bloqueadas sem forma de pagamento | > R$ 0 | Cartão + aprovação | **IF** | P3 (bloqueado) |
| 4 | Contatos ↔ pacientes (vários números por paciente, confirmação humana) | Tabelas `cx_contacts`, `cx_contact_patients` + RLS | — | Nenhuma relevante | R$ 0 | Supabase | **GV** | P0 |
| 5 | Conversas com status, setor, responsável e SLA | `cx_conversations` + funções SQL + pg_cron | — | Precisão do cron é de minutos (não de segundos) | R$ 0 | Supabase | **GV** | P0 |
| 6 | **Geração de vários chamados a partir de uma conversa** | **Motor de regras** (dicionário de termos e expressões em português por categoria) + proposta para confirmação humana | IA local opcional para os casos que as regras não pegarem | Regras não entendem ironia, erros graves de digitação ou frases muito indiretas → mostrar "não classificado" em vez de adivinhar | R$ 0 | Catálogo de categorias da CIA (insumo I1) | **GV** | **P0** |
| 7 | Chamado com evidência (trecho da mensagem que gerou) | `cx_ticket_evidence` com id da mensagem + trecho | — | — | R$ 0 | — | **GV** | P0 |
| 8 | Registro de contatos telefônicos (manual) | Formulário + `cx_phone_contacts` | — | Sem integração com a central | R$ 0 | — | **GV** | P0 |
| 9 | Integração com a telefonia (Avaya) | Conector futuro | Registro manual (item 8) | Sem API/licença hoje | — | Avaya, TI | **IF** | P3 |
| 10 | Transcrição de áudios do WhatsApp | whisper.cpp num PC interno, ou Whisper via Transformers.js no navegador | Atendente ouve e resume manualmente | Lento em CPU comum; precisa de PC ligado; qualidade variável com ruído | R$ 0 | PC interno | **IL** | P2 |
| 11 | Armazenar mídias (fotos, áudios, PDFs) | Supabase Storage privado + URL assinada | Não guardar; abrir pela Meta enquanto disponível | 1 GB no Free; a Meta expira as mídias depois de um tempo | R$ 0 até 1 GB | Supabase | **GL** | P1 |
| 12 | Sugestão de resposta humanizada | **Biblioteca de scripts da empresa** + preenchimento de variáveis (nome do contato, setor, prazo cadastrado) + regras de contexto | IA local reescreve o script (opcional) | Sem IA, a sugestão é "modelo + variáveis", não texto livre. **Nunca é enviada sozinha** | R$ 0 | Scripts (insumo I5) | **GV** | **P0** |
| 13 | Bloqueio de frases proibidas / erros de atendimento | Lista de expressões + checagem antes de enviar (aviso, não bloqueio clínico) | — | Só pega o que está na lista | R$ 0 | Insumo I5 | **GV** | P0 |
| 14 | Monitoria preventiva A1–F2 | **Regras** para os critérios objetivos (tempo de resposta, saudação, identificação, promessa sem retorno, chamado não aberto, frase proibida) | IA local para critérios subjetivos (tom, empatia) | Critérios subjetivos **sem IA = avaliação humana**. A tela mostra "Avaliação automática por regras — parcial" | R$ 0 | Formulário A1–F2 (insumo I4) | **GL** | P1 |
| 15 | Promessas de retorno e acompanhamentos | Detector de promessa ("vou verificar", "retorno em…") + `cx_followups` com prazo **informado pelo atendente** | — | A IA/regra nunca inventa horário; o atendente confirma o prazo | R$ 0 | — | **GV** | P0 |
| 16 | Alertas na tela (som, notificação, piscar) | Realtime + Web Audio API + Notifications API + título/ícone piscando | — | O som exige um clique inicial ("ativar alertas"); abas em segundo plano reduzem timers. A notificação depende de permissão do navegador | R$ 0 | Navegador moderno | **GV** | P0 |
| 17 | Alerta com a aba/PC fechado (push no celular) | Web Push (VAPID) por Edge Function | E-mail não (custo/complexidade) | Exige service worker e cadastro por aparelho | R$ 0 | — | **GL** | P2 |
| 18 | Base de conhecimento (protocolos, scripts) com busca | Postgres full-text em **português** + `unaccent` + `pg_trgm` | Embeddings locais (opcional) | Busca por palavras, não por "significado" | R$ 0 | — | **GV** | P1 |
| 19 | Busca semântica / RAG | pgvector + embeddings gerados localmente | Full-text (item 18) | Modelo de embeddings integrado ao Supabase é voltado ao inglês | R$ 0 | PC/navegador para gerar vetores | **IL** | P2 |
| 20 | Resumo automático de conversa | IA local (Ollama) | Resumo estruturado por regras: últimas mensagens, chamados abertos, promessas e pendências | Sem IA, é "ficha-resumo", não texto corrido | R$ 0 | PC interno | **IL** | P2 |
| 21 | Jornada do paciente (linha do tempo) | Consulta SQL unindo CIA CARE (`care_events`), conversas, chamados e contatos telefônicos | — | Só o que estiver registrado no sistema | R$ 0 | — | **GV** | P1 |
| 22 | Remoções hospitalares | Ativar módulo existente `hospital_removals` (`removal_requests`/`removal_events`) | — | Campos dependem do insumo I7 | R$ 0 | Insumo I7 | **GV** | P1 |
| 23 | Materiais e recargas de O2 | Ativar módulo existente `materials` (`material_requests`) | — | — | R$ 0 | — | **GV** | P1 |
| 24 | Pesquisa de satisfação | Pergunta enviada **dentro da janela aberta** pelo paciente (resposta de serviço) | Pesquisa por telefone | Fora da janela exige template = pago | R$ 0 dentro do teto | Meta | **GL** | P2 |
| 25 | Painel gerencial e indicadores | Funções/views SQL + gráficos existentes (`Charts.tsx`) | — | Indicadores com amostra pequena podem enganar → exibir "n=" | R$ 0 | — | **GV** | P0 |
| 26 | Exportação Excel / PDF rastreável | exceljs (já instalado) + impressão em PDF do navegador; cada linha com id de origem | — | — | R$ 0 | — | **GV** | P1 |
| 27 | Relatório no padrão Órbita | Exportação no layout do modelo | — | Sem integração direta | R$ 0 | Modelo Órbita (insumo I2) | **GV** | P2 |
| 28 | Integração direta com Órbita | API futura | Exportação (item 27) | Não existe API conhecida | — | Fornecedor | **IF** | P3 |
| 29 | **Consumo e Infraestrutura** (painel de limites) | Função SQL `get_usage_snapshot()` + `usage_counters` + entradas manuais marcadas | — | Tráfego de saída e invocações de funções **não são lidos por SQL**: entrada manual vinda do painel Supabase/Meta, marcada como "manual" | R$ 0 | — | **GV** | **P0** |
| 30 | Desligar recursos opcionais ao atingir o limite | Chaves em `system_settings` + verificação nas funções | — | **Nunca** desliga o recebimento de mensagens nem o atendimento humano | R$ 0 | — | **GV** | P0 |
| 31 | Modo de demonstração executiva | Projeto de **testes** + dados fictícios `is_demo` + **simulador de WhatsApp** | Número de teste da Meta (opcional) | O projeto de testes Free pausa após 7 dias sem uso | R$ 0 | Projeto de testes | **GV** | **P0** |
| 32 | IA generativa "de verdade" com qualidade alta em português e multiusuário | API paga (com contrato e DPA) | Ollama local (item 33) | — | > R$ 0 | Contrato, avaliação LGPD | **IF** | P3 |
| 33 | IA local para sugestões/resumos | Ollama num PC interno + "worker" que busca tarefas no Supabase | WebLLM no navegador | Ver seção 4 (memória, velocidade, 1 requisição por vez) | R$ 0 (energia do PC) | PC com RAM suficiente, ligado no expediente | **IL** | P2 |
| 34 | IA no navegador do atendente | WebLLM / Transformers.js (WebGPU) | — | Download de ~1–2 GB por PC; precisa de GPU compatível; qualidade limitada em português; PCs fracos travam | R$ 0 | PCs com WebGPU; acesso ao CDN de modelos | **GL / IL** | P2 (só demo) |
| 35 | IA de API gratuita (ex.: nível gratuito Gemini) | — | — | Termos não verificados; níveis gratuitos costumam permitir uso dos dados para melhoria do produto | R$ 0 | Avaliação jurídica | **Somente dados fictícios (demo)** | P3 |
| 36 | Multi-empresa / white label | `organizations` + `org_id` + RLS por organização | — | Aumenta a complexidade; o Free comporta poucos inquilinos | R$ 0 | — | **GL** | P3 |
| 37 | Outros canais (Instagram, e-mail, site) | Conectores futuros | — | **Não serão exibidos como ativos** | depende | Contas/APIs | **IF** | P3 |
| 38 | Backup | Exportação manual semanal (seção 9) | — | Depende de disciplina; sem restauração com ponto no tempo | R$ 0 | Pessoa responsável | **GL** | **P0** |

---

## 3. Arquitetura híbrida em 3 camadas (o que cada uma faz)

```
                ┌──────────────── CIA EXPERIENCE (GitHub Pages, já existe) ──────────────┐
                │  Conversas · Chamados · Jornada · Painéis · Consumo · Modo Demo           │
                │  Alertas: Realtime + Web Audio + Notifications + título piscando          │
                └───────────────▲──────────────────────────────────────▲────────────────────┘
                                │ RLS / RPC                               │ (opcional, só LAN/local)
 ┌──────────────────────────────┴───────────────────────┐     ┌──────────┴───────────────────┐
 │ SUPABASE FREE (já existe)                             │     │ CAMADA 2 — IA OPCIONAL         │
 │ CAMADA 1 — REGRAS (SQL/TS, configuráveis na tela)     │     │ desligada por padrão           │
 │  • classificador por dicionário/expressões (pt-BR)    │     │  A) Worker local + Ollama      │
 │  • proposta de N chamados por conversa + evidência    │◄───►│     (127.0.0.1, sem porta      │
 │  • detector de promessa, urgência, frase proibida     │ só  │      aberta; o worker só faz   │
 │  • monitoria A1–F2: critérios objetivos               │saída│      conexões de SAÍDA)        │
 │  • sugestões = scripts da empresa + variáveis         │HTTPS│  B) WebLLM no navegador (demo) │
 │ CAMADA 3 — ANALÍTICA (SQL, pg_cron, views)            │     │  Toda saída = SUGESTÃO,        │
 │  • SLA, filas, indicadores, consumo, alertas          │     │  validada por humano           │
 │ Edge Functions: whatsapp-webhook / whatsapp-send      │     └────────────────────────────────┘
 └──────────────────────────────▲───────────────────────┘
                                │ (inalterado)
                        WhatsApp Cloud API (Meta)
```

**Princípio:** se SQL, TypeScript ou uma regra resolvem, não se usa IA. A IA entra só onde a regra falhou, e mesmo assim como sugestão.

**Rótulos obrigatórios na tela** (para nunca apresentar uma análise limitada como "IA"):

| Origem | Rótulo exibido |
|---|---|
| Regra | "Sugestão automática por regras" |
| IA local | "Sugestão de IA local — revisar" |
| Humano | "Avaliação humana" |
| Monitoria por regras | "Avaliação automática parcial (critérios objetivos)" |

**Interface única de IA (para trocar no futuro sem refazer):** `system_settings.ai.provider` aceita `off` | `rules` | `local_worker` | `browser` | `api:<fornecedor>`. Todas as opções gravam nas mesmas tabelas `ai_jobs` / `ai_runs` / `ai_suggestions`. Trocar por uma API paga no futuro = mudar a configuração + incluir o conector, sem mexer nas telas.

### 3.1 Como funciona a geração de vários chamados sem IA (P0)
1. Cada mensagem recebida é dividida em frases.
2. Cada frase é comparada com o dicionário da categoria. Exemplos fictícios: *"acabou o oxigênio"* → Recarga de O2; *"concentrador parou"* → Equipamento com defeito; *"febre", "falta de ar"* → **Intercorrência** (prioridade máxima + alerta).
3. Para cada categoria encontrada, o sistema **propõe** um chamado, com o trecho da mensagem como evidência.
4. O atendente **confirma, edita ou descarta** cada proposta. Nada é aberto sozinho.
5. O descarte e a correção viram estatística, que serve para melhorar o dicionário (calibração sem IA).
6. Se nada casar → "não classificado". O sistema nunca adivinha.

> Detecção de termos clínicos serve **apenas para priorizar e alertar**. Não é diagnóstico nem conduta (CLINICAL_BY_DEFAULT continua valendo).

---

## 4. Comparativo das opções de IA gratuitas

| Critério | Regras (Camada 1) | Ollama em PC interno (worker) | WebLLM / Transformers.js no navegador | API com nível gratuito (ex.: Gemini) |
|---|---|---|---|---|
| Qualidade em português | Alta para o que está no dicionário; zero fora dele | Média; depende do modelo (7–8B > 3B) | Baixa a média (modelos 1–3B) | Alta |
| Velocidade | Instantânea | Segundos a dezenas de segundos por resposta em CPU; melhor com GPU | Lenta na 1ª vez (download); depois depende da GPU do PC | Rápida |
| Privacidade | Dados não saem do Supabase | Dados ficam na rede da empresa | Dados ficam no PC do atendente | **Dados vão para terceiro** |
| Segurança | RLS existente | **Sem autenticação nativa**: nunca abrir porta; usar só 127.0.0.1 + worker de saída | Risco baixo; o modelo vem de CDN externo | Chave de API + termos |
| Facilidade | Alta | Média (instalar, manter PC ligado) | Média (compatibilidade de navegador) | Alta |
| Memória / processamento | Desprezível | Muita RAM (modelos 7–8B em 4 bits ocupam vários GB) | 1–2 GB de download + GPU | Nenhum local |
| Precisa de PC ligado? | Não | **Sim**, no horário de uso | Não (cada PC roda o seu) | Não |
| Vários atendentes ao mesmo tempo | Sim | **Fila** (por padrão 1 requisição por vez por modelo) | Cada PC por si | Sim, até o limite gratuito |
| Limites gratuitos | Nenhum | Nenhum (só hardware) | Nenhum | Cotas por minuto/dia (não verificadas aqui) |
| **Pode usar dados reais?** | Sim | Sim, após aprovação interna (dados não saem) | Sim, após aprovação (dados não saem) | **Não**, até avaliação jurídica/contratual. Só demo fictícia |
| Classificação | GV | IL | GL | GL (só demo) |

**Por que não abrir o Ollama para a internet nem para a rede:** ele não tem login. Quem alcança a porta usa o modelo e pode baixar modelos. Arquitetura segura:
- o Ollama fica em `127.0.0.1`;
- um pequeno "worker" no mesmo PC **busca tarefas** no Supabase (conexão de saída HTTPS, com usuário técnico de permissão mínima, apenas `ai_jobs` e `ai_suggestions`);
- o worker processa e devolve a sugestão;
- nenhuma porta é aberta e não há túnel.

O site não chama o PC diretamente, porque o GitHub Pages é HTTPS e um IP da rede local em HTTP seria bloqueado pelo navegador (conteúdo misto).

**Recomendação:** P0 com Camada 1 apenas. Piloto da Camada 2 (Ollama worker) **somente com dados fictícios** se existir um PC interno adequado (insumo I10, abaixo). WebLLM apenas no modo demo.

---

## 5. Regras do WhatsApp sem cobrança (o que fica liberado e o que fica bloqueado)

| Ação | Custo pela regra da Meta | Na PoC |
|---|---|---|
| Receber mensagens | Gratuito | Liberado |
| Responder dentro de 24 h da última mensagem do paciente | Gratuito até 1.000/mês por número | Liberado, **teto interno de 900** (já existe) |
| Resposta automática | Gratuita se dentro da janela, mas **proibida por diretriz** | **Bloqueado** |
| Template (lembrete, pesquisa, retomar conversa fora da janela) | Pago | **Bloqueado** (sem forma de pagamento → erro 141006) |
| Envio em massa | Pago | **Bloqueado** |
| Demonstração | — | **Simulador interno** (não chama a Meta) no projeto de testes; número de teste da Meta só para destinatários verificados, se necessário |

Quando o teto de 900 for atingido, o sistema:
- mostra a faixa "Limite gratuito do mês atingido — use o telefone para retornar";
- **continua recebendo e exibindo** todas as mensagens;
- **nunca descarta** nada;
- não faz upgrade automático.

---

## 6. Estimativa de capacidade dentro dos limites gratuitos

**Premissas** (estimativas a medir na PoC):
- ~15 mensagens por conversa, ~40% enviadas pela equipe;
- ~6 KB por mensagem **sem** limpeza: mensagem + log bruto do webhook + status de entrega + chamados/evidências + índices;
- ~2,5 KB por mensagem **com** limpeza dos logs brutos após 30 dias;
- espaço livre estimado: ~350 MB dos 500 MB (o uso atual deve ser medido no painel Consumo).

| Cenário (por mês) | Conversas | Mensagens | Respostas da equipe | WhatsApp (teto 900) | Crescimento do banco sem → com limpeza | Meses até encher (com limpeza) | Realtime (2 mi msgs) | Veredito |
|---|---|---|---|---|---|---|---|---|
| A — piloto | 100 | 1.500 | 600 | ✅ dentro | 9 → 4 MB | > 7 anos | ✅ folgado | **GV** |
| B — operação pequena | 300 | 4.500 | 1.800 | ⚠️ **excede**: ~900 respostas vão para o telefone | 27 → 11 MB | ~2,5 anos | ✅ | **GL** |
| C — operação média | 1.000 | 15.000 | 6.000 | ❌ só 15% pelo WhatsApp | 90 → 38 MB | ~9 meses | ✅ (~300 mil c/ 20 telas) | **GL** (banco ok, WhatsApp não) |
| D — operação cheia | 3.000 | 45.000 | 18.000 | ❌ | 270 → 112 MB | ~3 meses | ⚠️ atenção | **IF** |
| E — grande | 10.000 | 150.000 | 60.000 | ❌ | 900 → 375 MB | < 1 mês | ❌ | **IF** (Pro ~US$ 25 + mensagens) |

**Outros limites:**
- **Arquivos (1 GB):** em média 150 KB por foto/áudio comprimido ≈ 6.500 mídias. Recomendação para a PoC: não guardar mídias, ou guardar só as marcadas pelo atendente.
- **Tráfego de saída (5 GB):** painéis com consulta agregada (não lista completa) e Realtime em vez de "atualizar a cada X segundos".
- **Conexões Realtime (200):** suficiente para dezenas de atendentes com 2–3 abas cada.
- **Edge Functions:** ~1 chamada por mensagem recebida + ~3 por resposta (status). O limite do Free deve ser conferido em *Usage* (não capturado aqui).
- **IA local:** um PC atende uma fila. A ~10–30 s por sugestão, isso dá ~100–300 sugestões por hora. Basta para uso **sob demanda** (botão "sugerir"), não para analisar toda mensagem.

> **Conclusão:** em custo zero, o sistema (banco, regras, painéis) aguenta o **cenário C**. O canal WhatsApp gratuito aguenta o **cenário A** e parte do B. O que mais limita é a cota de respostas da Meta, não a tecnologia.

---

## 7. Painel "CONSUMO E INFRAESTRUTURA" (P0)

| Indicador | Origem | Tipo |
|---|---|---|
| Tamanho do banco (MB / 500) | `pg_database_size()` | **Automático** |
| Arquivos (MB / 1.024) | soma de `storage.objects` | Automático |
| Respostas WhatsApp no mês (n / 900 / 1.000) | `connect_wa_outbound` | Automático |
| Mensagens recebidas no mês | `connect_wa_messages` | Automático |
| Tarefas de IA no mês / fila | `ai_jobs` | Automático |
| Tráfego de saída (GB / 5) | Painel Supabase → digitado | **Manual** (com data da leitura) |
| Invocações de funções / Realtime | Painel Supabase → digitado | **Manual** |
| Projeção de esgotamento | Regressão linear simples dos últimos 30 dias | **Estimado** |
| Custo potencial se ultrapassar | Tabela de preços cadastrada com data | **Estimado** |

**Alertas por indicador:**
- 50%: aviso informativo.
- 75%: aviso amarelo à coordenação.
- 90%: aviso vermelho e desligamento dos recursos opcionais. Os recursos opcionais são: IA, download de mídias e modo demo no projeto de produção.
- 100%: mantém só o essencial.

**Nunca são desligados:**
- o recebimento de mensagens;
- o atendimento humano;
- o histórico.

**Nunca acontece:**
- upgrade automático;
- cadastro de cartão;
- disparo pago.

---

## 8. Modo de Demonstração Executiva (P0, no projeto de TESTES)

- **Onde:** projeto `cia-experience-testes`. Nunca na produção.
- **Faixa fixa na tela:** "AMBIENTE DE DEMONSTRAÇÃO — DADOS FICTÍCIOS".
- **Dados:** seed com pacientes, familiares e telefones fictícios (`is_demo = true`), sem nenhum dado real.
- **Simulador de WhatsApp:** uma tela "enviar como paciente" grava a mensagem pela mesma função de entrada (`connect_wa_ingest`) **sem chamar a Meta**.
- **Roteiros prontos** (1 clique cada):
  1. Intercorrência (alerta + chamado prioritário).
  2. Recarga de O2.
  3. Equipamento quebrado.
  4. Pedido de remoção.
  5. Reclamação.
  6. Contato telefônico registrado.
  7. Retorno prometido e vencido (alerta).
  8. **Uma conversa com 3 demandas → 3 chamados propostos**.
  9. Resposta inadequada do atendente → aviso de frase proibida + monitoria.
  10. Sugestão humanizada a partir do script.
  11. Mensagem sem resposta há X minutos → alerta sonoro.
  12. Jornada do paciente.
  13. Painel gerencial.
- **Indicador "trabalho manual evitado":** contagem de chamados pré-preenchidos, campos auto-preenchidos e minutos estimados. É marcado como "**estimativa de demonstração**", separado dos indicadores reais.

---

## 9. Segurança (inegociável) e STRIDE resumido

| Ameaça (STRIDE) | Risco no custo zero | Controle |
|---|---|---|
| **S**poofing | Webhook falso | HMAC `X-Hub-Signature-256` (já existe) |
| **T**ampering | Regras alteradas por qualquer um | Edição de dicionário/scripts só com capacidade `cx.rules.manage` + auditoria |
| **R**epudiation | "Não fui eu que descartei o chamado" | `cx_ticket_events` + `audit_logs` (existe) |
| **I**nformation disclosure | Envio de dados reais para IA gratuita externa; Ollama exposto | Bloqueio por configuração (`ai.provider` não aceita API externa com dados reais); Ollama só em 127.0.0.1 + worker de saída |
| **D**enial of service | Cotas esgotadas | Painel Consumo + tetos + desligamento dos opcionais |
| **E**levation of privilege | Worker com chave ampla | Usuário técnico só com `ai_jobs`/`ai_suggestions`. **Nunca** service_role fora das Edge Functions |

**Riscos remanescentes (do plano anterior), agora com solução de custo zero:**
- **R1 — sem backup no Free:** exportação **manual semanal** feita pelo responsável no próprio computador (Supabase CLI `db dump`), com arquivo **criptografado** e guardado fora do GitHub. O tutorial passo a passo vem junto com a fase P0.
- **R2 — 2FA no portfólio Meta:** ativar (gratuito).
- **R3 — token de verificação do webhook:** trocar (gratuito).
- **R4 — mídias:** item 11.
- **R5 — retenção:** pg_cron limpando logs brutos com mais de 30 dias. As mensagens seguem a política de 5 anos.

---

## 10. Melhor arquitetura de PoC com custo adicional zero (recomendação)

1. **Ambiente:** projeto de **testes** + modo demo + simulador. A produção não é tocada até a sua autorização.
2. **Camada 1 completa (P0):**
   - contatos ↔ pacientes com confirmação;
   - conversas com SLA;
   - motor de regras;
   - proposta de vários chamados com evidência;
   - promessas e retornos;
   - frases proibidas;
   - sugestões a partir de scripts;
   - alertas no navegador.
3. **Camada 3 (P0):** painéis SQL + painel **Consumo e Infraestrutura** + exportação Excel.
4. **Camada 2:** **desligada**. A interface já fica pronta (`ai.provider = off`). Piloto opcional com Ollama worker **só com dados fictícios**, se houver PC.
5. **WhatsApp:** inalterado. Teto 900 mantido, templates e automações bloqueados.
6. **Depois de validar na demo:** pedir sua autorização para aplicar as migrações na produção, módulo a módulo, com chaves desligadas por padrão.

### Caminho de evolução (quando houver orçamento)

| Investimento | O que destrava |
|---|---|
| Supabase Pro (~US$ 25/mês) | Backup diário, 8 GB de banco, 100 GB de arquivos |
| Forma de pagamento na Meta | Respostas acima de 1.000 e templates |
| API de IA com contrato/DPA | Qualidade alta em português e multiusuário. Troca só de configuração |
| Avaya / Órbita / outros canais | Conectores no mesmo modelo de dados |

---

## 11. Quick Wins (custo zero, sem tocar na produção)
1. Ativar 2FA no portfólio Meta.
2. Trocar o token de verificação do webhook.
3. Fazer o 1º backup manual (tutorial a ser entregue).
4. Me enviar os insumos I1 (catálogo de classificações) e I5 (scripts e frases proibidas). Com eles, o motor de regras já nasce útil.

## 12. Roadmap revisado (custo zero)

| Fase | Entrega | Onde |
|---|---|---|
| **Z0** | Painel Consumo + backup manual + 2FA/token | Testes → produção (com autorização) |
| **Z1** | Contatos, conversas, SLA, alertas, modo demo + simulador | Testes |
| **Z2** | Motor de regras + vários chamados + promessas + scripts + frases proibidas | Testes |
| **Z3** | Painéis, exportações, jornada; ativação de Remoções e Materiais | Testes → produção |
| **Z4** | Monitoria A1–F2 por regras (parcial, rotulada) | Testes → produção |
| **Z5** | Piloto opcional de IA local (dados fictícios) e transcrição local | Testes |

Cada fase termina com testes automatizados e um **tutorial bem simples**.

## 13. Decisões e insumos pendentes

- **D-Z1:** aprovar esta arquitetura de custo zero (Camada 1 + 3 agora; Camada 2 desligada).
- **D-Z2:** limpar os logs brutos do webhook após 30 dias (as mensagens em si seguem 5 anos).
- **D-Z3:** na PoC, não armazenar mídias (ou só as marcadas pelo atendente).
- **D-Z4:** quem será o responsável pelo backup manual semanal.
- **Insumos I1–I9** (do plano anterior) + **I10:** existe um PC interno que possa ficar ligado no expediente? Informar RAM, processador e se tem placa de vídeo. Só é necessário para a fase Z5.
