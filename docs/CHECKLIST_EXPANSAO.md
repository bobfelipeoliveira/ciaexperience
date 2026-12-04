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
| 3 | Documentos (tela de envio) | Não iniciado | Bucket privado e políticas já criados |
| 3 | Operadora (solicitações, negativas, recursos) | Não iniciado | |
| 4 | Central de pendências (lista, kanban, minhas, vencidas, comissão, menções) | Em teste | SQL 30 (notificação e menção) + tela |
| 4 | Pendências em visão de calendário | Não iniciado | |
| 5 | Bloco de notas inteligente do cuidado | Não iniciado | |
| 6 | Importador flexível (Excel/CSV/colar) | Bloqueado | Aguarda a planilha oficial (Helda) |
| 6 | Reversão segura de lote | Em teste | SQL 30 |
| 7 | 160 pacientes fictícios | Em teste | `supabase/demo/seed_demo_160_pacientes_ficticios.sql` testado localmente |
| 8 | CIA CONNECT: Edge Functions, webhook, fila | Não iniciado | |
| 8 | Fatos oficiais de preço/coexistência do WhatsApp | Bloqueado | Documentação da Meta inacessível neste ambiente; conferir na fonte oficial |
| 8 | Modo produção do WhatsApp | Bloqueado | Exige aprovação institucional |
| 9 | Controle financeiro (orçamento, alertas 50/80/100%, simulador) | Não iniciado | |
| 10 | CIA ROUTES (visitas) | Não iniciado | Reaproveitará o roteirizador do CIA LAB |
| 11 | Central da Comissão | Não iniciado | |
| 12 | CIA ACADEMY | Não iniciado | Materiais do Enf. André |
| 13 | CIA INTELLIGENCE (relatórios PDF/Excel/CSV) | Não iniciado | Indicadores do painel já têm definição e fonte |
| — | Nomenclatura institucional (expressão proibida) | Em teste | `tests/nomenclatura.test.ts` roda a cada build |
