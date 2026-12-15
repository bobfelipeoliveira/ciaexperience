# CIA CONNECT · Ida para a produção, caixa de mensagens e migração do número (passo a passo)

> Pré-requisito: a Etapa 1 (webhook) já foi validada no projeto de testes — ver `MANUAL_WHATSAPP_WEBHOOK.md`.
> Fontes oficiais consultadas em 15/12/2026: Meta (Messages API, Access Tokens, Pricing, Registration,
> Migrate an existing number, Onboard Business app users) e Supabase (Edge Functions, Secrets, Billing).

## Decisões já tomadas (registradas)
| Tema | Decisão | Consequência |
|---|---|---|
| Aprovação institucional para dados reais | Aprovada | Pode ir para a produção |
| Pagamento na Meta | **Sem cartão por enquanto** | Receber é grátis; até **1.000 respostas/mês grátis** por número. Sem cartão, a Meta não entrega o que passar disso. Modelos (mensagens iniciadas pela empresa) **não** estão ativados |
| Número oficial | Está no app WhatsApp Business → **excluir a conta do app e levar para a API** | **Irreversível na prática:** o histórico do app se perde (fazer backup), o app deixa de funcionar com esse número e a equipe passa a responder só pelo CIA CONNECT |
| Primeira entrega | Caixa de mensagens + resposta **manual** | Sem respostas automáticas |

## 🔒 Regras de ouro (continuam valendo)
1. Segredos (tokens, App Secret, PIN de 6 dígitos, senhas) **nunca** vão para o chat, e-mail, GitHub ou print.
2. Siga **na ordem**. A migração do número (Parte 8) é a **última** e só depois de tudo testado.
3. Se a tela tiver outro nome, **pare e envie um print** (sem segredos). Itens com ⚠️ não puderam ser confirmados.

---

## O que foi construído
- **Tela "Conversas"** (menu CIA CONNECT): lista de contatos, não lidas, conversa, resposta manual,
  situação de cada resposta (enviando → aceita → enviada → entregue → lida, ou falhou com o motivo).
- **Janela de 24 h:** só é possível responder até 24 horas depois da última mensagem do contato (regra da Meta).
- **Perfis próprios do CIA CONNECT:** Coordenação do atendimento (vê, responde, auditoria) · Atendente (vê e responde)
  · Leitura. **Ninguém** recebe acesso automaticamente, nem o administrador técnico.
- **Controles de custo e abuso:** até 20 respostas por minuto por pessoa; **limite mensal de 900 respostas**
  (abaixo das 1.000 grátis). Ajustável depois, com sua autorização.
- **Auditoria:** quem respondeu e quando, **sem** copiar o texto e com o telefone mascarado.
- **Sem duplicidade:** clique repetido não envia duas vezes; reenvios da Meta não duplicam mensagens.

---

## PARTE 1 — Banco de dados da PRODUÇÃO (009, 010 e 011)

1. Supabase → projeto **cia-experience** (produção) → confira o nome no alto da tela.
2. **Backup:** como nas migrações anteriores, faça o backup antes (você já fez esse procedimento).
3. **SQL Editor → New query**, e rode **um arquivo por vez, nesta ordem** (copie do GitHub, ramo
   `feature/cia-connect-webhook`, pasta `supabase/migrations/`):
   1. `009_cia_sync_transicao_planilha.sql` (pendente desde antes)
   2. `010_cia_connect_whatsapp_webhook.sql`
   3. `011_cia_connect_caixa_mensagens.sql`
   Cada um deve terminar com mensagem de sucesso. Se algum der erro, **pare** e me envie o print do erro.
4. Conferência (cole e rode):

   ```sql
   select
     exists (select 1 from information_schema.columns where table_name = 'care_sync_sources' and column_name = 'one_shot') as m009_ok,
     to_regclass('public.connect_wa_messages') is not null as m010_ok,
     (select active from public.modules where key = 'communication') as m011_connect_ativo,
     (select count(*) = 3 from public.module_roles where module_key = 'communication') as m011_perfis_ok,
     (select relrowsecurity from pg_class where oid = 'public.connect_wa_outbound'::regclass) as m011_rls_ok;
   ```
   **Esperado:** `true` nas 5 colunas. Me envie o print e escreva **"009, 010 e 011 aplicadas, pode publicar"**.

## PARTE 2 — Publicar o site (eu faço)
Quando você autorizar, eu publico o site. Até alguém receber um perfil do CIA CONNECT, nada muda para os usuários.
A tela "Conversas" só aparece para quem tiver perfil.

## PARTE 3 — Funções e segredos na PRODUÇÃO

### 3.1 Segredos (Edge Functions → Secrets, no projeto **cia-experience**)
| Name | Value |
|---|---|
| `WHATSAPP_VERIFY_TOKEN` | **um token NOVO**, gerado no PowerShell como na Etapa 1 (não reutilize o de testes) |
| `WHATSAPP_APP_SECRET` | o mesmo App Secret da Meta (Configurações do app → Básico → Mostrar) |
| `WHATSAPP_ACCESS_TOKEN` | o token permanente da **Parte 4** (pode cadastrar depois) |

Mantenha o PowerShell com o token novo aberto até terminar a Parte 5.

### 3.2 Função `whatsapp-webhook` (receber)
Igual à Etapa 1: **Edge Functions → Deploy a new function → Via Editor**, nome `whatsapp-webhook`, cole
`supabase/functions/whatsapp-webhook/index.ts`, **Deploy function**. Depois, em **Settings**, **desligue**
"Verify JWT with legacy secret" e clique em **Save changes**.
Teste no navegador (token errado de propósito; esperado: `forbidden`):
```
https://jelsytnqwilngnoqeppv.supabase.co/functions/v1/whatsapp-webhook?hub.mode=subscribe&hub.challenge=123&hub.verify_token=errado
```

### 3.3 Função `whatsapp-send` (responder)
**Deploy a new function → Via Editor**, nome **`whatsapp-send`**, cole `supabase/functions/whatsapp-send/index.ts`,
**Deploy function**.
⚠️ **Nesta função o JWT fica LIGADO** (não mexa em "Verify JWT with legacy secret"): só usuários logados podem pedir envio.

## PARTE 4 — Token permanente de envio (usuário do sistema da Meta)
Pela documentação da Meta, quem usa a API para a própria empresa deve usar um **System User access token**.

1. Abra o **Business settings** (Configurações do negócio) do portfólio empresarial da Solar
   (Meta Business Suite) → **System Users** (Usuários do sistema).
2. **+Add** (Adicionar) → nome `cia-connect` → papel **Employee** (Funcionário) → criar.
3. Clique no usuário criado → **Assign assets** (Atribuir ativos):
   - **App** CIA Experience → permissão **Manage app** (Gerenciar app).
   - **Conta do WhatsApp** e **Messaging account**: a Meta exige atribuir **as duas**, explicitamente.
4. Recarregue a página e confira que o app aparece com controle total.
5. **Generate token** (Gerar token) → selecione o app CIA Experience → validade: **Never** (Nunca expira) ⚠️ →
   permissões: `business_management`, `whatsapp_business_management`, `whatsapp_business_messaging` →
   **Generate token**.
6. Copie o token **direto** para o Supabase (produção), Secret `WHATSAPP_ACCESS_TOKEN` → **Save**. Não salve em outro lugar.
   - Se vazar: na mesma tela, revogue/gere outro e atualize o Secret.

## PARTE 5 — Apontar a Meta para a PRODUÇÃO
Casos de uso → **Personalizar** → **Etapa 2. Configuração de produção** → **Configurar webhooks** (abra a setinha):
- **URL de callback:** `https://jelsytnqwilngnoqeppv.supabase.co/functions/v1/whatsapp-webhook`
- **Verificar token:** o token **novo** da Parte 3.1
- **Verificar e salvar** → confira que o campo **messages** continua assinado.
A partir daqui o projeto de testes deixa de receber avisos (ele pode ficar parado).

## PARTE 6 — Dar acesso às pessoas
Site → **Usuários** → escolha a pessoa → bloco **CIA CONNECT** → marque o perfil:
- **Coordenação do atendimento** · **Atendente** · **Leitura**.
Comece só com você (Coordenação do atendimento) para o teste.

## PARTE 7 — Teste completo com o número de TESTE da Meta (antes de mexer no número oficial)
1. Meta → Casos de uso → Personalizar → **Etapa 1. Experimente** ⚠️:
   - cadastre **o seu celular** como destinatário de teste (a Meta envia um código);
   - envie a mensagem de teste para o seu celular.
2. Do seu celular, **responda** "teste" para o número de teste.
3. No site: **CIA CONNECT → Conversas** → a mensagem deve aparecer (atualiza sozinha a cada 20 s).
4. Responda pela tela. Deve chegar no seu celular, e a situação deve mudar para **Entregue/Lida**.
5. **Auditoria de respostas** deve mostrar seu nome, o horário e o final do telefone.
Me envie prints de 3, 4 e 5. **Só depois** seguimos para a Parte 8.

---

## PARTE 8 — Migração do número oficial ⚠️ IRREVERSÍVEL — fazer só comigo, no dia combinado

**Antes do dia (checklist):**
- [ ] Partes 1 a 7 concluídas e testadas.
- [ ] Equipe treinada na tela Conversas; perfis concedidos.
- [ ] **Backup das conversas** do WhatsApp Business (Android: Google Drive · iPhone: iCloud), conforme a ajuda oficial.
- [ ] Combinar um horário de **pouco movimento** e avisar a equipe.
- [ ] Nome de exibição definido (a Meta aprova o nome).
- [ ] Celular do número em mãos (para receber o código de verificação por SMS ou ligação).

**No dia:**
1. No celular, **WhatsApp Business → Configurações → Conta → Apagar minha conta** (caminho da documentação da
   Meta). As mensagens recebidas nesse intervalo **ficam em fila**. Pode levar **até 3 minutos** para o número ficar livre.
2. Meta → **Etapa 2 → Registre seu número de telefone do WhatsApp** ⚠️ (me envie print antes de confirmar):
   adicionar o número, nome de exibição, verificar com o código.
3. **PIN de verificação em duas etapas (6 dígitos):** a Meta pede um PIN no registro. Gere um PIN, guarde-o com
   segurança e **não envie no chat**.
   - A Meta limita a **10 tentativas de registro a cada 72 horas** por número: não fique repetindo em caso de erro, me chame.
4. Teste: de outro celular, mande "teste" para o número oficial e veja em **Conversas**.

**Não faça neste dia:** cadastrar cartão ou "Adicionar informações de pagamento" (decisão: sem custo).

## PARTE 9 — Publicar o app na Meta (modo ao vivo) e aviso de privacidade
A documentação informa que alguns webhooks **não são enviados com o app em modo de desenvolvimento**. Para
receber mensagens de qualquer pessoa no número oficial, o app precisa estar **publicado**, e a Meta exige uma
**URL de Política de Privacidade**. Vamos preparar juntos o texto do **aviso de privacidade do atendimento por
WhatsApp** (LGPD: finalidade, base legal, retenção, direitos do titular, encarregado). Ele precisa de aprovação
institucional e do jurídico antes de ser publicado.

---

## Próximas melhorias (não incluídas agora)
- Prazo de retenção e exclusão automática das conversas (definir com o jurídico/LGPD).
- Visualização segura de fotos e áudios recebidos.
- Vínculo opcional da conversa com o cadastro do paciente no CIA CARE (com permissão).
- Modelos de mensagem (lembretes): **pagos**, só com sua autorização.

## Problemas comuns
| Sintoma | Causa provável | O que fazer |
|---|---|---|
| "Envio ainda não configurado" | Falta `WHATSAPP_ACCESS_TOKEN` | Parte 4 |
| "Token de acesso da Meta inválido ou expirado" | Token revogado/expirado | Gere outro (Parte 4) e atualize o Secret |
| "O token da Meta não tem permissão" | Usuário do sistema sem a conta do WhatsApp **e** a Messaging account | Parte 4, passo 3 |
| "Número de teste não autorizado" | Seu celular não está na lista de teste | Parte 7, passo 1 |
| "A janela de 24 horas está fechada" | Passaram 24 h da última mensagem do contato | Aguarde o contato escrever |
| "Limite mensal de respostas atingido" | Passou de 900 no mês | Decisão de custo: fale comigo |
| Conversas não aparecem | Pessoa sem perfil, ou Meta ainda apontando para o projeto de testes | Partes 5 e 6 |
| Mensagens reais com 2 tiques, mas nada chega (nem nos Logs) | App "Não publicado", conta do WhatsApp sem inscrição no app, ou app sem autorização de **mensagens** na conta | Roteiro de diagnóstico abaixo |

## Roteiro de diagnóstico: "a mensagem chega na Meta, mas não no CIA Experience"
Validado em 15/12/2026 com o número corporativo. Tudo é feito no **Explorador da Graph API** (developers.facebook.com/tools/explorer), app **CIA Experience**, com token gerado na hora. Nunca cole o token no chat e cubra o campo em prints.

1. **App publicado?** Painel do app → menu à esquerda → **Publicar** deve mostrar "Publicado". Exige URLs de Privacidade/Termos/Exclusão, ícone e categoria (Configurações do app → Básico).
2. **Contagem no banco** (SQL Editor da produção): `select * from public.connect_wa_status_check();` e
   `select received_at, fields, messages from public.connect_wa_webhook_log order by id desc limit 5;` (só contagens e nomes de campos, sem conteúdo).
3. **Saúde do número** (GET): `ID_DO_NUMERO?fields=health_status`. Olhe o bloco `"entity_type": "APP"`:
   - **141011** ("App does not have the required permissions") → gere token marcando **whatsapp_business_management E whatsapp_business_messaging**, autorize só a conta da empresa ("Aceitar apenas as contas atuais") e consulte de novo: deve ficar `AVAILABLE`. **Foi esta a causa no nosso caso.**
   - 138024/138025 (SIP), 141010 (verificação da empresa) e 141006 (pagamento; bloqueia só conversas iniciadas pela empresa) **não** impedem o recebimento.
4. **Inscrição da conta no app**: GET `ID_DA_CONTA_WHATSAPP/subscribed_apps` deve listar "CIA Experience". Se não listar (ou após corrigir permissões), POST no mesmo caminho → `{"success": true}`. Volte o método para GET.
5. **Desvio de endereço**: GET `ID_DO_NUMERO?fields=webhook_configuration` deve mostrar só `"application"` com a URL do Supabase de produção.
6. **Estado do número**: GET `ID_DA_CONTA_WHATSAPP/phone_numbers?fields=status,platform_type,code_verification_status` → `CONNECTED`, `CLOUD_API`, `VERIFIED`.

Não clique em "Ir para a análise do app" nem em "Adicionar informações de pagamento": não são necessários para receber/responder dentro da janela de 24 h (e pagamento é decisão de custo).
