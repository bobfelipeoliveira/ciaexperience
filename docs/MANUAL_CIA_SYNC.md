# Manual CIA SYNC, Helda e Bloco Inteligente: implantação em 18 etapas

Este guia é para quem não é da área de tecnologia. Ele usa o Windows e o navegador (Chrome ou Edge).

> **Leia antes de começar**
>
> 1. **Nunca cole senhas, chaves ou o arquivo JSON da conta de serviço no chat**, no GitHub, no WhatsApp ou em e-mail. Eles só vão em dois lugares: nos **Secrets** do Supabase e no **Vault**, conforme as etapas abaixo.
> 2. **Telas não conferidas.** Na data deste manual não foi possível abrir as documentações oficiais do Google Cloud e do Supabase a partir do ambiente de desenvolvimento, porque o acesso estava bloqueado. Por isso, os **códigos** (SQL, função e permissões) foram testados, mas os **nomes de menus e botões** seguem as telas conhecidas e podem ter mudado. Os pontos com esse risco estão marcados com ⚠️. Se a tela for diferente, **pare e envie uma captura de tela**. Não tente adivinhar.
> 3. **Custo esperado: zero.** A Google Sheets API e as Edge Functions e o Cron do Supabase, no volume deste uso (4 leituras por dia), ficam dentro das cotas gratuitas. **Se alguma tela pedir cartão de crédito, faturamento ou upgrade de plano, pare e não confirme.**
> 4. **A planilha continua privada e nunca é alterada.** O robô só tem permissão de **leitura** (escopo `spreadsheets.readonly`) e acesso somente à planilha compartilhada com ele.
> 5. **Dados reais só com aprovação institucional.** Enquanto o sistema estiver em "AMBIENTE DE DEMONSTRAÇÃO", teste com uma **cópia anonimizada** da planilha (etapas 5 e 12).

### Visão geral

```
Planilha Google (privada) ──leitura──> Robô "cia-sync" (Supabase Edge Function)
       ▲ compartilhada como Leitor             │ 00h · 06h · 12h · 18h (Brasília), por Supabase Cron
       │ com o e-mail da conta de serviço       ▼
                                   Banco CIA EXPERIENCE: care_sync_ingest()
                                   • nunca duplica (identificador estável)
                                   • nunca apaga e não sobrescreve o que foi editado no sistema
                                   • conflitos vão para a Revisão humana
```

---

## Etapa 1: Abrir o Google Cloud Console

- **Site:** https://console.cloud.google.com
- **O que fazer:** entre com a **conta Google institucional** da Solar Cuidados. Não use uma conta pessoal, porque a conta de serviço ficará vinculada a ela.
- **Resultado esperado:** o painel do Google Cloud abre. Na primeira vez, ele pode pedir para aceitar os Termos de Serviço. Aceite somente os termos. **Não ative a avaliação gratuita (free trial) nem informe cartão**: este uso não precisa disso.
- **Como testar:** o nome da sua conta aparece no canto superior direito.
- ⚠️ Se aparecer a mensagem de que a organização bloqueia o uso do Google Cloud, quem resolve é o administrador do Google Workspace da empresa.
- **Como desfazer:** nada a desfazer.

## Etapa 2: Criar ou selecionar o projeto

- **Menu:** no topo da página, clique no **seletor de projetos** (ao lado do logotipo "Google Cloud") e depois em **Novo projeto** ⚠️.
- **Nome sugerido:** `cia-experience-sync`.
- **Organização/local:** deixe a organização da Solar Cuidados, se ela aparecer.
- **Botão:** **Criar**.
- **Resultado esperado:** uma notificação de projeto criado aparece. Selecione o projeto no seletor.
- **Como testar:** o nome `cia-experience-sync` aparece no seletor do topo.
- **Como desfazer:** em **IAM e administrador → Configurações → Encerrar** ⚠️. O Google mantém o projeto por 30 dias antes de apagar.

## Etapa 3: Ativar a Google Sheets API

- **Menu:** ☰ → **APIs e serviços → Biblioteca** ⚠️.
- **O que fazer:** pesquise `Google Sheets API`, abra o resultado e clique em **Ativar**.
- **Resultado esperado:** abre a página da API com o status "API ativada".
- **Como testar:** em **APIs e serviços → APIs e serviços ativados**, a "Google Sheets API" aparece na lista.
- **Como desfazer:** na página da API, clique em **Desativar API**.
- Observação: **não** é preciso ativar a Google Drive API. O robô lê apenas valores da planilha.

## Etapa 4: Criar a conta de serviço e a chave

1. Abra ☰ → **IAM e administrador → Contas de serviço → + Criar conta de serviço** ⚠️.
2. Use o nome `cia-sync-leitor` e a descrição "Leitura da planilha da comissão para o CIA EXPERIENCE". Clique em **Criar e continuar**.
3. **Permissões do projeto:** **não conceda nenhum papel**. Deixe em branco e clique em **Continuar** e depois em **Concluir**. A conta só precisa enxergar a planilha que for compartilhada com ela.
4. Abra a conta criada, vá na aba **Chaves → Adicionar chave → Criar nova chave → JSON → Criar** ⚠️.
5. O navegador baixa um arquivo `.json`. **Esse arquivo é uma senha.**
   - Guarde-o temporariamente na pasta Downloads, apenas até a etapa 6.
   - Não envie esse arquivo a ninguém.
   - Não salve o arquivo em pastas sincronizadas nem em pastas compartilhadas.

- **Resultado esperado:** a conta aparece com um e-mail parecido com `cia-sync-leitor@cia-experience-sync.iam.gserviceaccount.com`. **Copie esse e-mail**: ele não é secreto e será usado na etapa 5.
- ⚠️ Se aparecer que a criação de chaves está **desativada por política da organização** (`iam.disableServiceAccountKeyCreation`), só o administrador do Google Workspace/Cloud pode liberar uma exceção para este projeto. Envie a captura de tela e não tente contornar.
- **Como desfazer:** na conta de serviço, aba **Chaves**, clique no ícone da lixeira da chave. Depois disso, a chave deixa de funcionar na hora. Para remover tudo, use **Excluir** na conta de serviço.

## Etapa 5: Compartilhar SOMENTE a planilha necessária, como Leitor

1. Abra a planilha da comissão no Google Sheets e clique em **Compartilhar**.
2. Em "Adicionar pessoas", cole o **e-mail da conta de serviço** da etapa 4.
3. Troque o papel para **Leitor**. Não escolha Comentarista nem Editor.
4. **Desmarque "Notificar pessoas"**: a conta de serviço não tem caixa de entrada.
5. Clique em **Compartilhar** (ou **Enviar**).
6. **Não mude** o "Acesso geral". Ele deve continuar **Restrito**. A planilha **não** deve ficar pública nem acessível por "qualquer pessoa com o link".

- **Para testes:**
  - Faça uma **cópia anonimizada**: **Arquivo → Fazer uma cópia**.
  - Na cópia, troque nomes, documentos e telefones por valores fictícios, mantendo os títulos das colunas.
  - Compartilhe **somente a cópia** com a conta de serviço até a aprovação institucional.
- **Resultado esperado:** o e-mail da conta aparece na lista de pessoas com acesso como "Leitor".
- **Como testar:** a etapa 12 confirma a leitura.
- **Como desfazer:** em **Compartilhar**, ao lado do e-mail da conta, escolha **Remover acesso**.

## Etapa 6: Guardar as credenciais com segurança no Supabase

- **Site:** https://supabase.com/dashboard → projeto **CIA EXPERIENCE** (São Paulo).
- **Menu:** **Edge Functions → Secrets** ⚠️. Em algumas versões fica em **Project Settings → Edge Functions**.
- Crie os segredos abaixo, um por vez, com **Add new secret** ⚠️:

| Nome (exatamente assim) | Valor |
|---|---|
| `GOOGLE_SERVICE_ACCOUNT_JSON` | Abra o arquivo `.json` da etapa 4 no **Bloco de Notas** (botão direito → Abrir com → Bloco de Notas), selecione tudo (Ctrl+A), copie (Ctrl+C) e cole no campo de valor. |
| `CIA_SYNC_CRON_SECRET` | Um texto aleatório longo. Veja abaixo como gerar. **Anote-o temporariamente** no Bloco de Notas, porque ele será usado também na etapa 11. |
| `ALLOWED_ORIGIN` | `https://bobfelipeoliveira.github.io` |

**Como gerar o texto aleatório no Windows:**
1. Tecle **Win + R**, digite `powershell` e pressione Enter.
2. Cole o comando abaixo e pressione Enter.
3. Copie o resultado (64 letras e números).

```powershell
-join ((48..57)+(65..90)+(97..122) | Get-Random -Count 64 | ForEach-Object {[char]$_})
```

- **Depois de salvar:**
  - **Apague o arquivo `.json`** da pasta Downloads e esvazie a Lixeira.
  - Se precisar de nova chave no futuro, gere outra na etapa 4.
- **Resultado esperado:** os três nomes aparecem na lista. Os valores ficam ocultos.
- **Como desfazer:** use o ícone de excluir ao lado de cada segredo.

## Etapas 7, 8 e 9: Criar as tabelas, rodar o SQL e criar as políticas RLS

As três etapas estão em dois arquivos, aplicados **nesta ordem**: **`supabase/migrations/007_cia_sync_smart_care.sql`** depois **`supabase/migrations/008_cia_care_campos_planilha_comissao.sql`** (campos da planilha da Comissão: frequência, situação, quem indicou, diagnóstico como registro a validar e médicos na equipe) e depois **`supabase/migrations/009_cia_sync_transicao_planilha.sql`** (importação única dos pacientes atuais e robô só para quem tem Nº Atendimento). Se uma delas for executada de novo, execute as seguintes logo em seguida, na ordem. Ele cria as tabelas do CIA SYNC, os novos campos e categorias, o perfil "Referência do Programa", as funções de sincronização e **todas as políticas RLS**. Ele também é **idempotente**: pode ser executado de novo sem duplicar nada.

> **Pré-requisitos:**
> - a migration 006 já foi aplicada (já foi);
> - um **backup** feito antes, como da outra vez: **Relatórios → Exportar Excel** no sistema.
>
> **Esta etapa altera a produção.** Só execute depois de aprovar a publicação.

1. No GitHub, abra o arquivo `supabase/migrations/007_cia_sync_smart_care.sql`, clique em **Raw**, selecione tudo (Ctrl+A) e copie (Ctrl+C).
2. No Supabase, abra **SQL Editor → New query** ⚠️, cole o conteúdo (Ctrl+V) e clique em **Run**.
3. **Resultado esperado:** "Success. No rows returned".
   Repita os passos 1 a 3 com os arquivos `008_cia_care_campos_planilha_comissao.sql` e `009_cia_sync_transicao_planilha.sql`, nessa ordem. O resultado esperado é o mesmo.
4. **Como testar (etapa 9, RLS):** numa nova consulta, cole o SQL abaixo e clique em **Run**.

```sql
select tablename, rowsecurity from pg_tables
where schemaname = 'public' and (tablename like 'care_sync%' or tablename = 'care_event_validations')
order by 1;
select role, label from public.module_roles where role = 'referencia_programa';
```

   - Todas as linhas devem mostrar `rowsecurity = true`.
   - A segunda consulta deve mostrar "Referência do Programa".

- **Como desfazer:**
  - As mudanças só **acrescentam** tabelas, colunas e permissões. Nada existente é apagado.
  - Se algo der errado, **não tente apagar tabelas**. Envie a mensagem de erro (sem dados de pacientes) para análise.
  - A volta completa é pelo backup.

## Etapa 10: Criar a Edge Function `cia-sync`

1. No Supabase, abra **Edge Functions → Deploy a new function → Via Editor** ⚠️.
2. Use o nome **`cia-sync`**, exatamente assim, em minúsculas.
3. Apague o código de exemplo.
4. No GitHub, abra `supabase/functions/cia-sync/index.ts`, clique em **Raw**, copie tudo e cole no editor.
5. Clique em **Deploy function** ⚠️.

- **Resultado esperado:** a função aparece com o status ativo e um endereço parecido com `https://SEU-PROJETO.supabase.co/functions/v1/cia-sync`.
- **Como testar:** na tela da função, as abas **Logs** ou **Invocations** ⚠️ abrem sem erro.
- **Sobre a opção "Verify JWT" / "Enforce JWT verification"** ⚠️:
  - Deixe **ligada**.
  - Se o teste da etapa 12 falhar com **401 "Invalid JWT"**, o projeto usa as chaves novas (`sb_publishable_...`). Nesse caso, desligue a opção. Isso é seguro: a função faz a própria verificação. Ela aceita o robô só com o segredo `CIA_SYNC_CRON_SECRET` e aceita pessoas só com login válido e a permissão `care.sync` conferida no banco.
- **Como desfazer:** use **Edge Functions → cia-sync → Delete function** ⚠️.

## Etapa 11: Configurar o Supabase Cron (00h, 06h, 12h e 18h de Brasília)

1. No GitHub, abra `supabase/cron/agendar_cia_sync.sql`, clique em **Raw** e copie tudo.
2. No **SQL Editor → New query**, cole o conteúdo e **troque os 3 textos entre `< >`**:

| Texto | Onde achar |
|---|---|
| `<URL DO PROJETO ...>` | **Project Settings → API** (ou **Data API**) → "Project URL" ⚠️ |
| `<CHAVE PUBLICA anon/publishable>` | **Project Settings → API Keys** → chave **anon** ou **publishable** ⚠️. **Nunca use a `service_role` nem a `secret`.** |
| `<MESMO TEXTO DO SEGREDO ...>` | o texto aleatório gerado na etapa 6 |

3. Clique em **Run**.
4. **Apague o texto do editor** sem salvar a consulta e apague a anotação temporária do Bloco de Notas.

- **Resultado esperado:** a última consulta lista `cia-sync-6h | 0 3,9,15,21 * * * | true`.
- **Por que 3, 9, 15 e 21?** O agendador do banco trabalha no horário UTC. Brasília é UTC−3 (sem horário de verão desde 2019). Portanto, 03h, 09h, 15h e 21h UTC equivalem a **00h, 06h, 12h e 18h** de Brasília. A tela do CIA SYNC mostra os horários já em Brasília.
- **Frequência menor (12h ou 24h):** escolha na tela **CIA SYNC → Configuração**. O agendamento continua a cada 6h, mas o sistema só lê a planilha quando chega o horário configurado.
- **Como testar:** depois do próximo horário, a aba **Histórico** do CIA SYNC mostra uma execução "AGENDADO". No SQL, esta consulta mostra as execuções:

```sql
select status, return_message, start_time from cron.job_run_details order by start_time desc limit 5;
```

- **Como desfazer:**
  - Para **pausar**, use **CIA SYNC → Desativar automática** na tela.
  - Para remover, execute `supabase/cron/encerrar_cia_sync.sql` (etapa 18).

## Etapa 12: Testar a primeira sincronização (com a cópia anonimizada)

> **Transição combinada (07/12/2026).** São duas fontes, nesta ordem:
> 1. **"Nova: importação única dos pacientes atuais".**
>    - Tipo "Somente arquivo".
>    - O identificador é a coluna **Nome**: é aceito só neste caso, porque os pacientes atuais não têm número.
>    - Use **Importar arquivo** → **Ver prévia** → **Confirmar**, e decida os nomes repetidos na **Revisão**.
>    - Depois da importação, a fonte se encerra sozinha.
> 2. **"Nova: robô dos pacientes novos (Nº Atendimento)".**
>    - O identificador é a coluna **Nº Atendimento**.
>    - Em "Pacientes atuais (já importados)", escolha a fonte do passo 1.
>    - Siga os passos abaixo com esta fonte.

1. No sistema, abra **CIA CARE → CIA SYNC · Planilha → Configuração**. É preciso ter o perfil de coordenação.
2. Preencha os campos:
   - **Link ou ID da planilha:** cole o link da **cópia anonimizada**.
   - **Aba e intervalo:** o nome da aba exatamente como aparece embaixo na planilha, seguido de `!A1:AZ`. Exemplo: `Pacientes!A1:AZ`. Se o nome tiver espaços, use aspas simples: `'Pacientes ativos'!A1:AZ`.
   - **Mapeamento:** clique em **"Ler títulos de uma cópia ANONIMIZADA"** e escolha o `.xlsx` baixado da cópia (**Arquivo → Fazer download → Microsoft Excel**). Confira, linha a linha, o campo sugerido para cada coluna.
   - **Identificador:** marque a coluna estável, como **nº de atendimento, prontuário ou carteirinha**. O sistema **não aceita só o nome**.
   - Deixe marcado **"Atualizações exigem revisão humana"**.
3. Clique em **Salvar configuração**.
4. Na aba **Painel**, clique em **Prévia (não grava)**.

- **Resultado esperado:** uma mensagem com as contagens de lidas, novas, atualizadas, conflitos e erros. **Nada é gravado na prévia.**
- **Se der erro:**

| Mensagem | O que fazer |
|---|---|
| "Sem acesso à planilha (HTTP 403/404)" | Volte à etapa 5. Confira o compartilhamento e o nome da aba. |
| "Google recusou a autenticação" | O segredo da etapa 6 está incompleto. Cole o JSON inteiro de novo. |
| 401 "Invalid JWT" | Veja a etapa 10. |

- Com a prévia certa, clique em **Sincronizar agora**.
- **Como desfazer:** use **Histórico → Reverter** no lote. Isso remove os cadastros e as atualizações daquele lote. Pacientes que já receberam registros novos no sistema **são mantidos**.

## Etapa 13: Verificar os registros importados

- **Histórico → Detalhes:** filtre por Novo cadastro, Atualização, Conflito, Duplicidade, Ignorado, Erro e Ausente.
- **Revisão:** decida cada item.
  - Para **Conflito**: **Usar planilha** ou **Manter sistema**.
  - Para **Duplicidade**: **É a mesma pessoa**, **Cadastrar como novo** ou **Não importar**.
- Confira a lista de pacientes em **CIA CARE → Pacientes**:
  - Os cadastros importados ficam com a origem "SINCRONIZACAO".
  - Abra 3 a 5 fichas e compare com a cópia da planilha.
- **Regras que você pode testar na cópia:**
  - Apague uma célula na cópia e sincronize. **O dado não é apagado no sistema.**
  - Apague uma linha e sincronize. **O paciente continua**, e a linha aparece como "Ausente da planilha".
  - Altere no sistema um campo que também mudou na planilha. Isso vira **Conflito** e nada é sobrescrito.
- **Como desfazer:** use **Reverter** o lote, como na etapa 12.

## Etapa 14: Criar o usuário da Helda

A Helda terá **login individual**, com e-mail institucional dela e **senha criada por ela mesma**. Ninguém mais conhece essa senha, e não existe senha fixa no código.

1. Envie à Helda o endereço https://bobfelipeoliveira.github.io/ciaexperience/ e peça que clique em **Criar conta**, usando o **e-mail institucional**.
2. Ela recebe um e-mail de confirmação e clica no link.
3. No sistema, como administrador, abra **Usuários → Aguardando aprovação → Aprovar**.

- *Alternativa:* use **Supabase → Authentication → Users → Invite user** ⚠️ com o e-mail dela. Ela define a própria senha pelo link do convite. Mesmo assim, ela precisa aparecer como **Ativa** em Usuários.
- **Resultado esperado:** a Helda aparece em **Usuários → Ativos**.
- **Como desfazer:** use **Usuários → Bloquear**. O acesso é cortado imediatamente e o histórico é preservado.

## Etapa 15: Configurar as permissões da Helda

- Em **Usuários**, na linha da Helda, conceda o perfil **CIA CARE · Referência do Programa**.
- **O que esse perfil permite** (conferido no banco, não só na tela):
  - consultar todos os pacientes do Programa, incluindo informações clínicas;
  - cadastrar e atualizar pacientes;
  - registrar evoluções, visitas, contatos e intercorrências;
  - anexar documentos;
  - criar e acompanhar pendências;
  - usar o **Bloco Inteligente**;
  - importar arquivos e acompanhar a revisão no CIA SYNC.
- **O que esse perfil NÃO permite:**
  - **validar registros clínicos**, que fica com coordenação médica ou assistencial;
  - configurar ou executar o robô da planilha;
  - administrar usuários.
- Ajustes finos (dar ou tirar uma permissão específica só da Helda) existem no banco (`admin_set_capability`), mas ainda não têm tela: peça o comando pronto quando precisar.
- **Como testar:** a Helda entra e vê a página do CIA CARE com os atalhos **Bloco inteligente**, **Incluir paciente**, **Minhas pendências** e **Consultar paciente**. O botão "Validar registro" **não** aparece para ela.
- **Como desfazer:** em Usuários, remova o perfil.

## Etapa 16: Testar o Bloco Inteligente (com dados fictícios)

1. Abra **CIA CARE → Bloco Inteligente**.
2. Cole um texto **fictício**, como este:

   ```
   03/12/2026 Visita domiciliar realizada por Enf. Ana Teste. Paciente: Paciente Ficticio 1 (DEMO).
   Família orientada sobre mudança de decúbito. Agendar retorno em 7 dias.
   ---
   04/12/2026 Contato familiar com a filha, que relatou boa aceitação da dieta. Paciente: Paciente Ficticio 2 (DEMO).
   ```

3. Clique em **Interpretar**.

- **Resultado esperado:**
  - dois cartões: **Visita** e **Contato familiar**;
  - paciente, data e profissional preenchidos **somente com o que está escrito**;
  - a pendência "Agendar retorno" é sugerida;
  - avisos para o que faltar.
- Revise, ajuste e clique em **Confirmar este** ou **Confirmar selecionados**.
- Na ficha do paciente, a linha do tempo mostra o registro com a etiqueta "Bloco inteligente" e o texto original guardado.
- Teste também **Anexar** com um PDF ou Word fictício. O documento aparece em **Documentos**, e o texto extraído entra na prévia.
- **Regras:**
  - O sistema **não inventa** diagnósticos, sintomas, condutas, datas ou profissionais.
  - Registros marcados como clínicos aparecem como **"Aguardando validação profissional"** até alguém da coordenação clicar em **Validar registro**.
  - Nenhum texto sai do navegador para serviços de inteligência artificial.
- **Como desfazer:** registros não são apagados. Use **Registrar correção** na linha do tempo. As pendências podem ser canceladas.

## Etapa 17: Publicar pelo GitHub

> Somente depois da sua autorização explícita e com a etapa 7 concluída.

- A versão nova fica no ramo `feature/cuidados-paliativos`. Publicar significa levá-la ao ramo `main`. O GitHub Actions publica o site sozinho.
- **Para conferir:** em https://github.com/bobfelipeoliveira/ciaexperience/actions, o último "Deploy" deve aparecer com ✓ verde. Abra o site e pressione **Ctrl+F5**.
- **Como desfazer:** no GitHub, use **Actions → Deploy → execução anterior → Re-run all jobs** ⚠️. Ou peça a reversão do último commit do `main`. O banco não é afetado pela reversão do site.

## Etapa 18: Encerrar a sincronização definitivamente

Faça isto quando o CIA EXPERIENCE substituir a planilha e a comissão parar de usá-la.

1. **No sistema:** abra **CIA SYNC → Configuração → Encerrar definitivamente**. O robô para de ler a fonte, e os pacientes e históricos são mantidos.
2. **No Supabase:** em **SQL Editor**, cole e rode o conteúdo de `supabase/cron/encerrar_cia_sync.sql`. Ele remove o agendamento e os segredos do Vault. Resultado esperado: `agendamentos_restantes = 0`.
3. **No Supabase:** abra **Edge Functions**.
   - Apague a função `cia-sync`.
   - Em **Secrets**, apague `GOOGLE_SERVICE_ACCOUNT_JSON` e `CIA_SYNC_CRON_SECRET`.
4. **No Google Cloud:** abra a conta de serviço, vá na aba **Chaves** e **exclua a chave**. Opcionalmente, exclua a conta de serviço.
5. **Na planilha:** em **Compartilhar**, remova o acesso do e-mail da conta de serviço.

- **Como testar:**
  - Na tela, o CIA SYNC mostra "Encerrada em ...".
  - No Google Cloud, a conta não tem chaves.
  - A planilha não lista mais a conta de serviço.
- **Como desfazer:**
  - Recomece pela etapa 4, com uma nova chave.
  - Crie uma nova fonte em **Configuração**.
  - Execute de novo a etapa 11.

---

### Resumo de segurança

| Item | Onde fica | Nunca em |
|---|---|---|
| JSON da conta de serviço | Supabase Edge Functions → Secrets | GitHub, site, chat, e-mail |
| `CIA_SYNC_CRON_SECRET` | Secrets + Vault do banco | GitHub, site, chat |
| Chave `service_role` | só dentro do Supabase (automática na função) | site, GitHub, chat |
| Planilha | Google Drive, privada, conta de serviço como **Leitor** | pública ou "qualquer pessoa com o link" |
| Dados de pacientes | banco com RLS e bucket privado | GitHub, arquivos estáticos, localStorage |
