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
| 8 | CIA CONNECT: webhook de recebimento (etapa 1) | ✅ Validado em TESTES e em PRODUÇÃO (15/12/2026): mensagem real recebida do número corporativo, assinatura conferida e registrada (connect_wa_webhook_log, campo messages) | docs/MANUAL_WHATSAPP_WEBHOOK.md · migração 010 · função whatsapp-webhook |
| 8 | CIA CONNECT: caixa de mensagens + resposta manual (etapa 2) | ✅ Validado em PRODUÇÃO (15/12/2026): mensagem real exibida em Conversas; resposta manual "Aceita pela Meta" e confirmada no celular de destino; tentativas com falha registradas na auditoria | docs/MANUAL_CIA_CONNECT_PRODUCAO.md · migração 011 · função whatsapp-send · tela Conversas |
| 8 | CIA CONNECT: migração do número oficial | ✅ Concluída: +55 21 99627-7565 na Cloud API (CONNECTED/CLOUD_API/VERIFIED); usuário do sistema cia-connect com app, conta do WhatsApp e conta de mensagens | Pendências: 2FA obrigatório no portfólio, troca do verify token, nome de exibição em análise, verificação da empresa (opcional) |
| 8 | Fatos oficiais de preço/coexistência do WhatsApp | ✅ Conferidos na documentação oficial (15/12/2026): 1.000 mensagens de serviço gratuitas/mês por número; sem forma de pagamento, conversas iniciadas pela empresa ficam bloqueadas (erro 141006) | Limite interno: 900 respostas/mês |
| 8 | Modo produção do WhatsApp | ✅ App publicado (Live) em 15/12/2026, com aprovação institucional informada; Política de Privacidade e Termos publicados | privacidade.html · termos.html |
| 9 | Controle financeiro (orçamento, alertas 50/80/100%, simulador) | Não iniciado | |
| 10 | CIA ROUTES (visitas) | Não iniciado | Reaproveitará o roteirizador do CIA LAB |
| 11 | Central da Comissão | Não iniciado | |
| 12 | CIA ACADEMY | Não iniciado | Materiais do Enf. André |
| 13 | CIA INTELLIGENCE (relatórios PDF/Excel/CSV) | Não iniciado | Indicadores do painel já têm definição e fonte |
| — | Nomenclatura institucional (expressão proibida) | Em teste | `tests/nomenclatura.test.ts` roda a cada build |
