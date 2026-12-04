# CIA EXPERIENCE — Expansão da plataforma (Etapa 0 e Etapa 1)

Branch de desenvolvimento: `feature/cuidados-paliativos` (a `main`, que publica o site, não foi alterada).

## 1. Diagnóstico do sistema existente

| Item | Situação encontrada |
|---|---|
| Front-end | React 19 + Vite 7 + TypeScript, HashRouter, publicado no GitHub Pages pela Action `deploy.yml` (somente a partir da `main`). |
| Banco | Supabase (projeto em São Paulo), 5 migrações (001–005), RLS em todas as tabelas, auditoria por gatilho, notificações com deduplicação. |
| Contrato de módulos | `src/core/modules.ts` já previa vários módulos (menu, rotas, provedor de dados). Só o de coletas existia. |
| Papéis | `admin` global e `coordenacao`/`tecnica` por módulo. **O admin via tudo**, inclusive auditoria de todos os módulos. Isso não serve para informação clínica. |
| Paciente | Não havia cadastro central: o nome do paciente fica dentro de cada coleta (`urine_collection_requests.patient_name`). |
| Testes | 16 testes de parser/rotas + testes SQL de RLS (15) e de rotas (5) em PostgreSQL local. |
| Pontos fortes | RLS rígido, autoria carimbada pelo banco, nada sensível no navegador, sem chaves secretas no front-end. |
| Lacunas para a expansão | Permissão por ação, cadastro central de pacientes, separação admin técnico × acesso clínico, modo demonstração, página inicial de serviços. |

## 2. Arquitetura proposta

```
GitHub Pages (somente arquivos estáticos)          Supabase (Auth + Postgres + Storage + Edge Functions)
┌──────────────────────────────┐                   ┌───────────────────────────────────────────────┐
│ Central de serviços (/)      │ ── HTTPS + JWT ─▶ │ RLS + has_cap(módulo, capacidade)             │
│ CIA LAB  (/lab, /coletas…)   │                   │ Núcleo: profiles, user_roles, module_roles,   │
│ CIA CARE (/care…)            │                   │   role_capabilities, overrides, audit_logs    │
│ CIA CONNECT* CIA ROUTES*     │                   │ Pacientes: patients (cadastro central)        │
│ CIA ACADEMY* CIA INTELLIGENCE*│                  │ CARE: care_episodes, care_events (imutável),  │
└──────────────────────────────┘                   │   care_team_members, care_contacts (consent.),│
   * em preparação                                 │   care_tasks, care_task_comments,             │
                                                   │   care_documents (bucket privado)             │
                                                   │ CONNECT (futuro): Edge Functions send/webhook │
                                                   │   com os segredos guardados SÓ no Supabase    │
                                                   └───────────────────────────────────────────────┘
```

Princípios:
- **Autorização só no banco.** A tela apenas esconde botões; quem permite ou bloqueia é o RLS.
- **Capacidades por módulo** (`care.view`, `care.view_clinical`, `care.validate_clinical`…). Perfis agrupam capacidades; exceções por usuário são possíveis e auditadas.
- **Administrador técnico ≠ acesso clínico.** `has_cap()` não dá passe livre ao admin. A auditoria do CIA CARE só é lida por quem tem `care.audit`.
- **Profissional assistencial vê apenas os pacientes aos quais está vinculado** (tabela de equipe).
- **Linha do tempo imutável.** Correções são novos registros que apontam para o original.
- **Demonstração separada.** `platform.environment = DEMONSTRACAO`, faixa visível em todas as telas e `is_demo` nos registros.

## 3. Plano de preservação do CIA LAB (coletas)

- Nenhuma tabela, função ou dado das migrações 001–005 foi apagado. A 006 é **aditiva e idempotente**.
- Alterações no núcleo (com teste de regressão):
  - `user_roles`: a lista fixa de papéis virou validação de formato + catálogo `module_roles`. Os registros existentes continuam válidos.
  - `my_access()`: devolve também `caps` e `environment`. Os campos antigos não mudaram.
  - `admin_set_user_role()`: valida o papel pelo catálogo do módulo.
  - Política `audit_read`: o admin continua lendo a auditoria das coletas, mas **não** a do CIA CARE.
- A visão geral das coletas mudou de `/` para `/lab`. A raiz `/` agora é a Central de serviços. Todas as outras rotas das coletas foram mantidas.
- Regressão verificada: testes SQL 10 e 20 sem falhas depois da 006, os 16 testes unitários continuam passando e a tela do CIA LAB foi conferida.

## 4. Estrutura dos módulos

```
src/core/            núcleo (auth, layout, central de serviços, busca global, usuários)
src/modules/
  urine-collection/  CIA LAB  (inalterado, só ganhou nome e card)
  palliative-care/   CIA CARE (novo)
    domain/labels.ts     rótulos e nomenclatura institucional
    services/care.ts     acesso a dados (sem cache local)
    pages/               Painel, Pacientes, Incluir, Ficha 360°, Pendências
    components/          itens de atenção na central de serviços
```

## 5. Estratégia de banco de dados

- Migrações numeradas e versionadas (`supabase/migrations/006_…`). Cada uma pode ser executada mais de uma vez.
- Testes automatizados em PostgreSQL local com simulação do Supabase: `supabase/tests/30_testes_cia_care.sql` (35 verificações: perfis, vínculo, acesso clínico, imutabilidade, consentimento, notificações, auditoria, reversão de importação, exceções individuais, anônimo).
- **Reversão:** a 006 só cria objetos novos. Para desfazer antes de haver dados reais, basta remover as tabelas `care_*`, `patients`, `module_roles`, `role_capabilities` e `user_capability_overrides`, e restaurar `my_access`, `admin_set_user_role` e `audit_read` a partir da 001. Esse roteiro será entregue pronto e só será executado com a sua autorização explícita.
- Importação de planilha: lote com relatório e reversão segura (`care_revert_import`). A reversão não remove pacientes que já receberam registros feitos por pessoas. **A estrutura final de importação aguarda a planilha oficial da Helda.**
- Dados de demonstração: `supabase/demo/seed_demo_160_pacientes_ficticios.sql`, com 160 pacientes inventados, sem telefones e marcados como DEMO. Remoção: `supabase/demo/remover_dados_demo.sql`.

## 6. Estratégia do WhatsApp (CIA CONNECT)

- Somente a **API oficial (WhatsApp Business Platform / Cloud API)**. Nada de WhatsApp Web, extensões ou APIs não oficiais.
- Segredos (`WHATSAPP_ACCESS_TOKEN`, `META_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`…) ficam **apenas** em *Supabase → Edge Functions → Secrets*. Nunca no GitHub, no front-end ou em conversas.
- Duas Edge Functions:
  - `whatsapp-send`: fila, idempotência, consentimento, orçamento e bloqueio no servidor.
  - `whatsapp-webhook`: valida a assinatura HMAC do corpo com `META_APP_SECRET`, deduplica e atualiza os status.
- **Bloqueio de custo no back-end:** com orçamento de R$ 0,00, qualquer mensagem cuja gratuidade não possa ser determinada com segurança é bloqueada.
- **Pendente de confirmação oficial:** a tentativa de ler a documentação da Meta a partir deste ambiente falhou (os domínios developers.facebook.com e business.whatsapp.com não estão liberados na rede da sessão). Sites de terceiros trazem informações conflitantes sobre preços no Brasil, a mudança de cobrança de outubro de 2026 e a coexistência com o app WhatsApp Business. **Nenhum valor será configurado como verdadeiro sem conferência na página oficial.** As tarifas ficarão configuráveis, com "estimado" separado de "confirmado".
- O número institucional **não será migrado** sem sua autorização. A coexistência (usar o mesmo número no app e na API) precisa ser confirmada na documentação oficial e com a Meta.

## 7. Plano de custo zero

| Recurso | Plano | Observação |
|---|---|---|
| GitHub (repositório + Pages + Actions) | Gratuito | Já em uso. |
| Supabase | Free | Pausa após inatividade (já aconteceu). Limites: 500 MB de banco, 1 GB de storage. Um 2º projeto gratuito pode ser o ambiente de demonstração. |
| Mapas | OpenStreetMap/Leaflet + base local de bairros | Nenhum endereço é enviado a geocodificadores. |
| OCR | Tesseract no navegador | Sem serviço externo. |
| WhatsApp Cloud API | Pago por mensagem, com exceções | Bloqueado por padrão. Nenhum envio real sem aprovação institucional e confirmação de custo. |
| Inteligência artificial paga | Não usada | O bloco de notas usa regras, não IA paga. |

## 8. Próximas etapas (resumo)

1. **(Você)** Autorizar onde a 006 será aplicada (veja `MANUAL_DE_IMPLANTACAO.md`, Parte 1).
2. Bloco de notas inteligente do cuidado (regras, revisão, texto original preservado).
3. Importador flexível com mapeamento de colunas, prévia e duplicidades, depois da planilha oficial.
4. Documentos versionados (tela), operadoras (solicitações, negativas, recursos).
5. Central da Comissão (reuniões, pautas, atas, decisões e plano de ação).
6. CIA CONNECT em modo demonstração (sem envio real), simulador de custos e templates.
7. CIA ROUTES (visitas domiciliares), CIA ACADEMY e CIA INTELLIGENCE (relatórios PDF/Excel/CSV).
