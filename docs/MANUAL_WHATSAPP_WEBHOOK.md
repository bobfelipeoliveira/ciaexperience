# CIA CONNECT · Etapa 1: conectar o webhook do WhatsApp (passo a passo para leigos)

**Objetivo desta etapa:** fazer a Meta (WhatsApp Business Cloud API) conseguir **entregar** ao CIA Experience as
mensagens recebidas e os avisos de status (enviada, entregue, lida, falhou), e confirmar que a conexão funciona.

**O que esta etapa NÃO faz:** não envia mensagens, não responde nada automaticamente, não baixa fotos e áudios,
não mostra nada na tela do sistema, não liga contatos a pacientes e **não mexe no projeto de produção**.

> 🔒 **Regras de ouro**
> 1. Nenhum segredo (token, App Secret, senha) vai para o chat, e-mail, WhatsApp, GitHub ou print de tela.
>    Ele só é colado em **dois lugares**: no painel do Supabase (Secrets) e no painel da Meta.
> 2. Tudo aqui é feito num **projeto de TESTES** do Supabase, separado da produção.
>    **Antes de cada passo, confira o nome do projeto no alto da tela.**
> 3. Não use dados de pacientes. Os testes usam os dados de exemplo da própria Meta.
> 4. Se um botão tiver outro nome na sua tela, **pare e me envie um print** (sem segredos visíveis).
>    Os nomes marcados com ⚠️ não puderam ser confirmados na documentação oficial.

Fontes oficiais consultadas em 15/12/2026: documentação de Webhooks e da referência de mensagens/status
da Meta (developers.facebook.com) e guias de Edge Functions, Secrets, Logs e Cobrança do Supabase (supabase.com/docs).

---

## Visão geral (5 partes)

| Parte | Onde | O que você faz | Tempo |
|---|---|---|---|
| A | Supabase | Criar o projeto de TESTES (sem pagar nada) | 5 min |
| B | Supabase (TESTES) | Criar as tabelas protegidas (rodar um código SQL) | 3 min |
| C | Seu computador + Meta + Supabase | Gerar o token de verificação e cadastrar os 2 segredos | 10 min |
| D | Supabase (TESTES) | Publicar a função `whatsapp-webhook` e desligar o JWT só nela | 10 min |
| E | Meta | Colar a URL de callback e o token, assinar "messages" e testar | 10 min |

---

## Parte A — Criar o projeto de TESTES (sem custo)

**Por que um projeto separado?** Para que nada do teste encoste nos dados e no funcionamento da produção.

⚠️ **Atenção a custos (confirmado na documentação de cobrança do Supabase):**
- O plano **Free** dá direito a **dois projetos gratuitos**, somados entre todas as organizações em que você é
  dono ou administrador. Projetos pausados não contam.
- **Uma organização em plano pago (Pro) não pode ter projeto gratuito.** Criar um projeto novo dentro dela
  **gera cobrança**.

Por isso, faça assim:

1. Entre em <https://supabase.com/dashboard> e veja em qual **organização** está o projeto de produção e qual
   é o **plano** dela (Free ou Pro). ⚠️ O plano costuma aparecer junto ao nome da organização ou em
   **Organization settings → Billing**.
2. Decida:
   - **Organização Free e menos de 2 projetos ativos no total** → pode criar o projeto de testes nela.
   - **Organização Pro** → **não crie o projeto nela.** Crie uma **organização nova no plano Free** e o projeto
     dentro dela.
   - **Já tem 2 projetos gratuitos ativos** → **pare e me avise.** Não aceite nenhuma cobrança.
3. Crie o projeto (atalho oficial: <https://database.new>):
   - **Nome:** `cia-experience-testes`
   - **Senha do banco:** clique para gerar uma senha forte e guarde-a **no seu gerenciador de senhas**.
     Não envie a ninguém.
   - **Região:** a mais próxima (ex.: São Paulo).
   - Plano: **Free**. Se aparecer qualquer tela pedindo cartão ou pagamento, **pare**.
4. Aguarde o projeto ficar pronto (alguns minutos).
5. **Anote o identificador do projeto (Project ref).** Ele aparece no endereço do navegador quando o projeto
   está aberto: `https://supabase.com/dashboard/project/`**`abcdefghijklmnopqrst`**`/...`
   (o trecho em negrito, com cerca de 20 letras). Esse identificador **não é segredo**.

---

## Parte B — Criar as tabelas protegidas (no projeto de TESTES)

1. Confira no alto da tela: projeto **cia-experience-testes**.
2. No menu da esquerda, clique em **SQL Editor** e depois em **New query**.
3. Abra no GitHub o arquivo
   `supabase/migrations/010_cia_connect_whatsapp_webhook.sql` (ramo `feature/cia-connect-webhook`),
   copie **todo** o conteúdo (⚠️ botão "Copy raw file" no canto do arquivo) e cole no SQL Editor.
4. Clique em **Run**. O esperado é uma mensagem de sucesso (ex.: "Success. No rows returned").
   - Esse código **pode ser rodado de novo** sem problema (não apaga nada).
   - Ele **não depende** das migrações anteriores do CIA Experience: é próprio para o projeto de testes.
5. Na mesma tela, apague o texto, cole a linha abaixo e clique em **Run**:

   ```sql
   select * from public.connect_wa_status_check();
   ```

   Deve aparecer uma tabela com contagens **zeradas** ("entregas válidas recebidas = 0", etc.).
   Essa conferência mostra **apenas números**, nunca o conteúdo das mensagens.

**O que foi criado (para sua tranquilidade):**
- 3 tabelas: mensagens recebidas, status e um registro técnico só com contagens.
- **RLS ligada e nenhuma permissão para usuários do site** (nem visitantes, nem usuários logados).
  Só a função do webhook grava, e somente depois de conferir a assinatura da Meta.
- **Sem duplicidade:** a Meta reenvia avisos por até 7 dias quando não recebe resposta. Cada mensagem é
  identificada pelo código único dela (`wamid`), e repetições são descartadas automaticamente.

---

## Parte C — Gerar o token de verificação e cadastrar os 2 segredos

São dois segredos:

| Nome no Supabase | O que é | De onde vem |
|---|---|---|
| `WHATSAPP_VERIFY_TOKEN` | Uma "senha combinada" que a Meta repete para provar que é ela na hora de conectar | **Você inventa** (passo C1) |
| `WHATSAPP_APP_SECRET` | A chave secreta do app; a Meta assina cada aviso com ela | Painel da Meta (passo C2) |

### C1. Gerar o token de verificação (no seu computador Windows)

1. Clique no menu Iniciar, digite **PowerShell** e abra o **Windows PowerShell**.
2. Cole o comando abaixo e tecle **Enter**. Ele usa o gerador criptográfico do Windows e cria um texto de
   64 caracteres (números e letras de a a f):

   ```powershell
   $b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); ($b | ForEach-Object { $_.ToString('x2') }) -join ''
   ```

3. Selecione o resultado e copie (Ctrl+C). **Salve no seu gerenciador de senhas** com o nome
   "CIA - WhatsApp Verify Token (TESTES)". Feche o PowerShell.
   - Alternativa: o gerador do seu gerenciador de senhas, com **40 ou mais caracteres, só letras e números**.
   - Use **um token diferente** quando for para a produção.

### C2. Copiar o App Secret da Meta

1. Em <https://developers.facebook.com/apps>, abra o app **CIA Experience**.
2. Vá em **Configurações do app → Básico** (App settings → Basic).
3. No campo **Chave secreta do app** (App secret), clique em ⚠️ **Mostrar** (Show). A Meta pode pedir sua senha.
4. Copie o valor e **não feche a página ainda** (você vai colar no passo C3).
   - Se esse valor algum dia vazar, ele pode ser **redefinido** nessa mesma tela (botão de redefinir).
     Depois de redefinir, atualize o segredo no Supabase.

### C3. Cadastrar os segredos no Supabase (projeto de TESTES)

1. Confira: projeto **cia-experience-testes**.
2. Menu da esquerda: **Edge Functions** → **Secrets** (página "Edge Function Secrets"; campos
   **Name** e **Value**, botões **Add another** e **Save** — confirmado no painel em 15/12/2026).
3. Adicione os dois segredos, com os nomes **exatamente** assim (maiúsculas e sublinhado):
   - Nome `WHATSAPP_VERIFY_TOKEN` → valor: o token do passo C1.
   - Nome `WHATSAPP_APP_SECRET` → valor: o App Secret do passo C2.
4. Salve. Observações oficiais: nomes **não podem começar com `SUPABASE_`**; só **Owner/Administrator** do
   projeto pode criar segredos.
5. Limpe a área de transferência (copie qualquer outro texto) e feche a página da Meta.

---

## Parte D — Publicar a função `whatsapp-webhook` (projeto de TESTES)

### D1. Publicar

1. Confira: projeto **cia-experience-testes**.
2. Menu da esquerda: **Edge Functions** → botão **Deploy a new function** → **Via Editor**.
3. Dê o nome **`whatsapp-webhook`** (exatamente assim, tudo minúsculo, com hífen).
4. Apague todo o código de exemplo que aparecer no editor.
5. Abra no GitHub o arquivo `supabase/functions/whatsapp-webhook/index.ts`
   (ramo `feature/cia-connect-webhook`), copie **todo** o conteúdo e cole no editor.
   O arquivo é único, de propósito, para poder ser colado assim.
6. Clique em **Deploy function** e aguarde a mensagem de sucesso (10 a 30 segundos).

### D2. Desligar a verificação de JWT **somente nesta função**

A Meta não tem (nem deve ter) o login do Supabase, então o Supabase não pode exigir JWT nessa função.
A proteção é feita pela própria função, que **recusa tudo que não tiver a assinatura da Meta**.

1. Na lista de Edge Functions, clique em **whatsapp-webhook**.
2. Abra a aba **Settings**. Em **Function configuration**, desligue a chave
   **Verify JWT with legacy secret** (fica cinza) e clique em **Save changes**.
   (Confirmado no painel em 15/12/2026.)
   - Não altere o nome nem outras opções.
   - Não desligue o JWT de nenhuma outra função.
   - (Para quem usa a linha de comando: o arquivo `supabase/config.toml` já declara
     `verify_jwt = false` apenas para `whatsapp-webhook`.)

### D3. Testar que a função está no ar **e** que o JWT foi desligado

Abra no navegador este endereço, trocando `SEU_REF` pelo identificador anotado na Parte A
(note que o token aqui é **propositalmente errado**):

```
https://SEU_REF.supabase.co/functions/v1/whatsapp-webhook?hub.mode=subscribe&hub.challenge=123&hub.verify_token=errado
```

| O que aparece | Significado |
|---|---|
| `forbidden` | ✅ Correto: a função está no ar, o JWT está desligado e ela recusou o token errado |
| Mensagem sobre autorização/JWT (ex.: "Missing authorization header") | ❌ O JWT ainda está ligado: refaça o D2 |
| `server not configured` ou erro 500 | ❌ Falta o segredo `WHATSAPP_VERIFY_TOKEN` ou ele tem menos de 16 caracteres: refaça o C3 |
| Página não encontrada | ❌ Nome da função ou identificador do projeto errado |

> Não faça esse teste com o token verdadeiro no navegador: ele ficaria gravado no histórico.
> O teste com o token verdadeiro é feito pela própria Meta, na Parte E.

---

## Parte E — Configurar a Meta

### E1. A URL de callback

A URL de callback para o **projeto de TESTES** é:

```
https://SEU_REF.supabase.co/functions/v1/whatsapp-webhook
```

(troque `SEU_REF` pelo identificador da Parte A; sem espaços e sem barra no final)

> Mais tarde, **somente com sua autorização**, a produção usará
> `https://jelsytnqwilngnoqeppv.supabase.co/functions/v1/whatsapp-webhook`. Um app da Meta tem **uma**
> URL de callback por vez: trocar para a produção é uma decisão sua, em outra etapa.

### E2. Cadastrar na Meta

1. No app **CIA Experience** em developers.facebook.com, vá em **WhatsApp → Configuration**.
   - Se o app foi criado pelo caso de uso "Connect with customers through WhatsApp", o caminho é
     **Use cases → Customize → Configuration** (os dois caminhos estão na documentação oficial).
2. Na seção **Webhook**:
   - **Callback URL:** cole a URL do passo E1.
   - **Verify token:** cole o token do passo C1 (do seu gerenciador de senhas).
3. Clique em ⚠️ **Verify and save**.
   - Nesse momento a Meta chama a função com o desafio (`hub.challenge`). A função confere o token e devolve
     o desafio. Se tudo estiver certo, a Meta salva e mostra a lista de **campos do webhook**.
4. Na lista de campos (Webhook fields), **assine apenas `messages`** (⚠️ botão "Subscribe"/"Assinar").
   Não assine outros campos nesta etapa.

### E3. Teste com dados de exemplo da Meta

1. Ao lado do campo **messages**, use o botão ⚠️ **Test** para a Meta enviar um aviso de exemplo
   (dados fictícios da própria Meta).
2. No Supabase (TESTES), rode de novo no SQL Editor:

   ```sql
   select * from public.connect_wa_status_check();
   ```

   **Resultado esperado:** "entregas válidas recebidas" passa a ser **1 ou mais**, e "mensagens registradas"
   aumenta. Se clicar em **Test** duas vezes, a mensagem de exemplo **não** é registrada duas vezes:
   o contador "duplicados descartados" aumenta. Isso é o bloqueio de duplicidade funcionando.
3. Observação da documentação oficial: alguns avisos **não são enviados enquanto o app está em modo
   de desenvolvimento (Dev)**. Se o teste não chegar, me avise antes de mudar o modo do app: mudar
   para produção exige aprovação institucional.

---

## Como conferir os registros (Logs)

No Supabase (TESTES): **Edge Functions → whatsapp-webhook → aba Logs**.

| Você vê | Significado |
|---|---|
| `GET` com status **200** | A Meta verificou a conexão com sucesso |
| `GET` com status **403** | Token de verificação diferente entre Meta e Supabase |
| `POST` com status **200** | Aviso recebido, assinatura válida, gravado |
| `POST` com status **401** e a frase "assinatura ausente ou inválida" | Alguém sem a chave da Meta tentou enviar, **ou** o `WHATSAPP_APP_SECRET` está errado |
| `POST` com status **500** e "falha ao gravar no banco" | As tabelas da Parte B não foram criadas neste projeto; a Meta tentará reenviar |

Os logs **não guardam** o conteúdo das mensagens: nem a função escreve, nem o Supabase registra o corpo
das requisições (conforme a documentação de Logs).

**Teste opcional de segurança (prova de que a assinatura é obrigatória):** na página da função, botão
**Test** → método **POST** → corpo `{"object":"whatsapp_business_account"}` → **Send Request**.
O esperado é **401 "invalid signature"**, e nada é gravado.

---

## Problemas comuns

| Sintoma | Causa provável | O que fazer |
|---|---|---|
| A Meta diz que não conseguiu validar a URL | Token diferente, JWT ligado, URL errada ou segredo ausente | Refaça o teste D3; confira o nome dos segredos; cole o token de novo nos dois lugares |
| Logs mostram POST 401 depois de clicar em Test | `WHATSAPP_APP_SECRET` diferente do App Secret do app | Copie de novo o App Secret (C2) e atualize o segredo (C3) |
| Logs mostram POST 500 | Faltou rodar a Parte B no projeto de testes | Rode o SQL da Parte B no projeto certo |
| Nenhuma chamada nos Logs | URL de callback com erro de digitação, ou app em modo Dev | Confira a URL; me avise antes de mudar o modo do app |

---

## Como desfazer (se precisar)

- **Parar de receber avisos:** na Meta, em WhatsApp → Configuration, desmarque o campo `messages`
  (ou troque a URL de callback).
- **Trocar o token de verificação:** gere outro (C1), atualize o segredo no Supabase e o campo na Meta.
- **Suspeita de vazamento do App Secret:** redefina-o na Meta (Configurações do app → Básico) e atualize
  `WHATSAPP_APP_SECRET` no Supabase.
- **Remover a função ou o projeto de testes:** é uma ação **irreversível**. Faça só depois de conversarmos.
- Nada disso afeta o CIA Experience em produção.

---

## Proteção de dados (LGPD): o que fica guardado

- Guardado: código da mensagem, telefone ou identificador do remetente (o "BSUID" da Meta, usado quando a
  pessoa adota um nome de usuário e o telefone não é informado), nome do perfil, tipo e texto da mensagem,
  código da mídia (a mídia **não** é baixada) e os status.
- Acesso: **ninguém pelo site**. Só a função do webhook grava. A conferência mostra apenas contagens.
- Ainda **pendente para as próximas etapas** (com aprovação institucional): tela de atendimento com
  permissões por perfil, prazo de retenção e exclusão automática, vínculo com cadastros e aviso de
  privacidade para quem escreve ao número.

## Próximas etapas (não fazem parte desta)

1. Conferir os resultados desta etapa juntos (sem prints com segredos).
2. Decidir, com autorização, a ligação com o projeto de produção (aplicar a 010 na produção e trocar a URL).
3. Tela de mensagens no CIA CONNECT, com permissões (`connect.send`, `connect.approve_automations`).
4. Envio de mensagens e modelos aprovados: **somente com sua autorização**, pois pode gerar custo.
