# Checklist geral da expansão

Estados: **Não iniciado** · **Em desenvolvimento** · **Aguardando configuração** · **Em teste** · **Validado** · **Bloqueado**

"Validado" exige evidência de teste **e** conferência por uma pessoa da instituição. Testes automatizados sozinhos levam no máximo a "Em teste".

| # | Item | Estado | Evidência / observação |
|---|---|---|---|
| 0 | Diagnóstico e branch `feature/cuidados-paliativos` | Em teste | `docs/EXPANSAO_PLATAFORMA.md`; `main` intocada |
| 1 | Permissões por capacidade + admin sem acesso clínico | Em teste | SQL 30: 35/35 OK (local) |
| 1 | Regressão do CIA LAB (coletas) | Em teste | SQL 10: 15/15, SQL 20: 5/5, unitários 17/17, tela /lab conferida |
| 1 | Migração 006 aplicada no Supabase | Aguardando configuração | Depende da sua autorização (Parte 1 do manual) |
| 2 | Central de serviços, busca global, menu recolhível, tema escuro | Em teste | Capturas com dados simulados |
| 2 | Faixa "Ambiente de demonstração" | Em teste | Visível nos módulos novos |
| 3 | Cadastro central de pacientes + duplicidade | Em teste | SQL 30 + tela |
| 3 | Ficha 360°: Resumo, Linha do tempo, Plano, Equipe, Família, Pendências | Em teste | Telas com dados simulados |
| 3 | Ficha 360°: Avaliações (PPS/ESAS-r) | Bloqueado | Aguarda validação da Comissão (não inventar protocolos) |
| 3 | Documentos (envio, versões, link temporário, extração de texto) | Em teste | Aba Documentos com dados simulados; PDF/Word/Excel/imagem |
| 3 | Operadora (solicitações, negativas, recursos) | Não iniciado | |
| 4 | Central de pendências (lista, kanban, minhas, vencidas, comissão, menções) | Em teste | SQL 30 (notificação e menção) + tela |
| 4 | Pendências em visão de calendário | Não iniciado | |
| 5 | CIA SMART CARE: Bloco Inteligente (regras, sem IA paga) | Em teste | `tests/smartCare.test.ts` 7/7 + tela com texto fictício |
| 5 | Validação de registros clínicos por profissional habilitado | Em teste | SQL 40 + tela (botão só para quem tem care.validate_clinical) |
| 6 | Importador flexível (Excel/CSV/colar) com prévia | Em teste | CIA SYNC → Importar arquivo; SQL 40 |
| 6 | Análise da planilha da Comissão + dicionário de dados | Concluído | Somente estrutura e contagens (`docs/DICIONARIO_DE_DADOS_CIA_CARE.md`) |
| 6 | Migração 008: frequência, situação, quem indicou, diagnóstico a validar, médicos na equipe | Em teste | SQL 50: 29/29 OK (local); regras confirmadas pela coordenação |
| 6 | Identificador estável na planilha da Comissão | Em teste | Decisão: atuais por importação única; novos com Nº Atendimento (migração 009, SQL 60: 13/13) |
| 6 | CIA SYNC: motor 3 vias, conflitos, duplicidade, idempotência, trava, reversão | Em teste | SQL 40: 31/31 OK (local) |
| 6 | CIA SYNC: Edge Function + Supabase Cron 00/06/12/18h | Aguardando configuração | Etapas 4–12 do `docs/MANUAL_CIA_SYNC.md`; não testado contra o Google real |
| 6 | Migrações 007 e 008 aplicadas no Supabase | Aguardando configuração | Autorizado em 07/12/2026; aplicação feita por você no SQL Editor |
| 6 | Perfil "Referência do Programa" (Helda) | Em teste | SQL 40; login real aguarda o e-mail institucional |
| 6 | Reversão segura de lote | Em teste | SQL 30 |
| 7 | 160 pacientes fictícios | Em teste | `supabase/demo/seed_demo_160_pacientes_ficticios.sql` testado localmente |
| 8 | CIA CONNECT: webhook de recebimento (etapa 1) | ✅ Validado no projeto de TESTES em 15/12/2026: verificação da Meta aprovada ("Configurar webhooks" concluído) e 1 entrega assinada registrada (connect_wa_status_check) | docs/MANUAL_WHATSAPP_WEBHOOK.md · migração 010 · função whatsapp-webhook |
| 8 | CIA CONNECT: caixa de mensagens + resposta manual (etapa 2) | Implementado e testado localmente (SQL 39 verificações, Node, Deno, navegador); aguardando aplicação em produção | docs/MANUAL_CIA_CONNECT_PRODUCAO.md · migração 011 · função whatsapp-send · tela Conversas |
| 8 | CIA CONNECT: migração do número oficial | Decidido: excluir a conta do app e registrar na API | Somente após a etapa 2 validada em produção (Parte 8 do manual) |
| 8 | Fatos oficiais de preço/coexistência do WhatsApp | Bloqueado | Documentação da Meta inacessível neste ambiente; conferir na fonte oficial |
| 8 | Modo produção do WhatsApp | Bloqueado | Exige aprovação institucional |
| 9 | Controle financeiro (orçamento, alertas 50/80/100%, simulador) | Não iniciado | |
| 10 | CIA ROUTES (visitas) | Não iniciado | Reaproveitará o roteirizador do CIA LAB |
| 11 | Central da Comissão | Não iniciado | |
| 12 | CIA ACADEMY | Não iniciado | Materiais do Enf. André |
| 13 | CIA INTELLIGENCE (relatórios PDF/Excel/CSV) | Não iniciado | Indicadores do painel já têm definição e fonte |
| — | Nomenclatura institucional (expressão proibida) | Em teste | `tests/nomenclatura.test.ts` roda a cada build |
