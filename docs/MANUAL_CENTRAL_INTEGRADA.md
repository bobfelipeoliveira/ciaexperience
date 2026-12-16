# CIA Experience — Central integrada da jornada do paciente

Manual para quem **não é programador**. Ambiente: **somente TESTES** até você autorizar a produção.

---

## 1. O que muda (resumo)

| Antes | Agora |
|---|---|
| CIA CONNECT | **Central de Atendimento** |
| CIA CARE | **Acompanhamento Assistencial** |
| CIA LAB | **Exames e Coletas** |
| Remoções Hospitalares (inativo) | **Gestão de Remoções** (ativo) |
| — | **Jornada do Paciente** |
| — | **Indicadores e Relatórios** |
| — | **Acionamentos** |

"Gestão de Equipamentos" e "Gestão de Materiais" aparecem como **em preparação**. Até lá, os indicadores desses assuntos vêm dos **tickets** da Central de Atendimento.

**Nada foi apagado.**
- Categorias e desfechos antigos foram apenas **desativados**: o histórico continua.
- Tickets antigos tiveram o status traduzido para os 7 status novos.

### 1.1 Parâmetros operacionais (ajustáveis em *Classificações de atendimento*)

**Faixas etárias**
- Pediatria: 0–17 anos.
- Adultos: 18–59 anos.
- Idosos: 60 anos ou mais.

**Turnos**
- Diurno: 08h–20h.
- Noturno: 20h–08h.

**Alertas**
- Alerta após **10 min** sem resposta.
- Supervisão (escalonamento) após **30 min**.
- Som repetido a cada **30 s** enquanto houver pendência sinalizada.
- **SLA de resposta de mensagens: 30 min.**

**Classificações clínicas**
- Ficam marcadas **"A validar"** até a coordenação aprovar.
- Registram o que foi **relatado**: não são diagnóstico nem conduta.

### 1.2 Separação obrigatória

Cada atendimento registra **quatro informações diferentes**. Não misture uma com a outra:

1. **Motivo do contato:** categoria › motivo › detalhamento. Pode haver vários por atendimento.
2. **Acionamento:** quem foi chamado. É um registro independente, com o próprio histórico.
3. **Desfecho:** resolvido por orientação, atendimento presencial, atendimento médico, remoção, hospitalização, alta hospitalar, alta do Home Care, óbito, encaminhamento, cancelamento, recusa ou contato sem sucesso.
4. **Status operacional:** Novo, Em atendimento, Aguardando retorno, Aguardando prestador, Em acompanhamento, Resolvido ou Encerrado.

---

## 2. Instalação no projeto de TESTES — PASSO A PASSO

> Os scripts **só acrescentam** tabelas, colunas e funções. Eles:
> - não apagam dados;
> - não mexem no recebimento nem no envio do WhatsApp;
> - podem ser rodados de novo sem estragar nada.

**Ordem obrigatória:** primeiro o **012**, depois o **013**.

### Passo 1 — Abrir o projeto certo
1. Entre em **supabase.com**.
2. Abra o projeto **cia-experience-testes**.
3. Confira o nome no alto da tela. **Não pode ser** o `cia-experience` (produção).

### Passo 2 — Rodar o script 012
1. No menu da esquerda, clique em **SQL Editor** e depois em **New query**.
2. No GitHub, abra o arquivo:
   - branch: `feature/connect-tabulacao`
   - arquivo: `supabase/migrations/012_cia_connect_tabulacao.sql`
3. Clique em **Raw**.
4. Selecione tudo (Ctrl+A) e copie (Ctrl+C).
5. Volte ao Supabase, cole no editor (Ctrl+V) e clique em **Run**.
6. O esperado é aparecer **Success. No rows returned**.

### Passo 3 — Rodar o script 013
1. Apague o texto do editor.
2. Repita o Passo 2, agora com o arquivo `supabase/migrations/013_central_integrada_jornada.sql`.
3. O esperado é aparecer **Success. No rows returned**.

### Passo 4 — Conferir
Apague o editor, cole o texto abaixo e clique em **Run**:

```sql
select
  (select name from public.modules where key = 'communication')     as central,     -- Central de Atendimento
  (select name from public.modules where key = 'hospital_removals') as remocoes,    -- Gestão de Remoções
  (select active from public.modules where key = 'hospital_removals') as ativo,     -- true
  (select count(*) from public.cx_classifications where kind = 'CATEGORIA' and active) as categorias, -- 18
  (select count(*) from public.cx_classifications where kind = 'DESFECHO' and active)  as desfechos,  -- 12
  (select count(*) from public.role_capabilities where module_key = 'hospital_removals') as permissoes_remocao; -- 7
```

Confira cada coluna com o valor indicado no comentário (texto depois de `--`).

**Se der erro:** não tente corrigir. Tire um print e me envie.

### Passo 5 — Quem acessa o quê

O 013 dá acesso às Remoções automaticamente a quem **já atende** na Central de Atendimento:

| Perfil na Central | Perfil em Remoções | O que pode fazer |
|---|---|---|
| Coordenação do atendimento | Coordenação de remoções | Tudo, inclusive painel SOLAR × OPS, correção de remoção finalizada e exclusão com motivo |
| Atendente | Operador de remoções | Registra e atualiza remoções |
| Leitura | Consulta de remoções | Apenas consulta |

Para mudar o acesso de alguém: **Usuários** → pessoa → perfis.
- O administrador técnico **não** vê remoções nem conversas sem um perfil desses módulos.

---

## 3. Uso diário

### 3.1 Regra de ouro: copiar e colar OU preencher à mão

Todo serviço novo abre com dois botões:
- **Colar texto (preenche sozinho)**
- **Preencher manualmente**

Ao colar o texto e clicar em **Ler texto e preencher**, o sistema faz o seguinte:

1. Lê o texto **no seu navegador**.
   - Nada é enviado para fora.
   - Não usa inteligência artificial paga.
   - Não consulta serviços de CEP ou mapas.
2. Preenche os campos e marca cada um:
   - 🟢 **lido do texto**: veio escrito no texto.
   - 🟡 **deduzido — confira**: o sistema deduziu. Exemplo: o município, a partir do bairro.
   - 🔴 **obrigatório — não veio no texto**: você precisa completar.
3. Procura o paciente no cadastro.
   - **Nunca vincula sozinho.** Você clica em **"É este paciente"**.
   - Se houver **homônimos** (mesmo nome), aparece um aviso para você escolher pelo ano de nascimento ou pela operadora.
4. Verifica **duplicidade** (mesmo paciente, mesmo dia).
5. Guarda o **texto original**. Se não quiser guardar, desmarque a caixa.
6. **Só salva quando você clicar em "Conferi — registrar".**

O sistema **não inventa nada**. Exemplos:
- data sem horário → o horário fica em branco;
- responsabilidade pelo pagamento → nunca é presumida.

### 3.2 Gestão de Remoções

**Nova remoção**
1. Menu **Gestão de Remoções** → **Nova remoção**.
2. Cole o e-mail **"Solicito Atendimento de Remoção"** inteiro.
3. Clique em **Ler texto e preencher**.
4. **Linha 1 (destaque vinho) — RESPONSABILIDADE PELO PAGAMENTO:** escolha SOLAR, OPS ou A DEFINIR.
   - É obrigatória.
   - É **interna**: nunca vai no e-mail ao prestador.
5. **Linha 2 (destaque roxo) — PREVISÃO DE CHEGADA:** informe **em minutos** (ex.: 40) **ou** o **horário exato** (ex.: 22:30).
   - Se ainda não souber, deixe em branco e registre depois.
6. Complete o que estiver em vermelho e confira o que estiver em amarelo.
7. Clique em **Conferi — registrar remoção**.

**Na tela da remoção**
- Botões de andamento: **Prestador aceitou**, **A caminho**, **Chegou ao local**, **Concluir** e **Cancelar**.
  - Para concluir ou cancelar, informe o desfecho ou quem cancelou.
- **Nova previsão:**
  - a anterior **nunca é apagada**;
  - cada previsão fica no histórico com data, hora, quem informou e a **justificativa** (obrigatória a partir da 2ª).
- **Copiar e-mail padronizado:** copia o texto para colar no seu e-mail, **sem a responsabilidade pelo pagamento**.
- **Vincular atendimento:** liga a remoção a um atendimento da Central.
  - Dentro da conversa, o botão **Solicitar remoção** já faz esse vínculo.
- **Corrigir um horário:** exige motivo.
  - Remoção finalizada: somente a coordenação corrige.

**Painel SOLAR × OPS** (coordenação)
- Quantidades.
- Espera média, mediana e máxima.
- Tempos de solicitação → aceite e de solicitação → chegada.
- Cumprimento da 1ª e da última previsão.
- Atraso médio.
- Mudanças de previsão e remoções sem previsão.
- Desfechos.
- Comparação por operadora, prestador, município, turno, tipo de ambulância e tipo de remoção.
- Botões **PDF** e **Excel**.

### 3.3 Dentro da conversa (Central de Atendimento)

Clique em **Gestão do atendimento (clique para abrir)**. Ali você encontra:

- **Assumir / Devolver à fila / Distribuir** (Distribuir é da coordenação).
- **Transferir setor:** exige motivo.
- **Prioridade.**
- **Novo acionamento:** cole a mensagem ou preencha à mão.
  - Campos: quem foi acionado, responsável, horário, previsão, retorno, realização e status.
  - Toda alteração fica no histórico.
- **Notas internas:** não são enviadas ao contato.
- **Solicitar remoção.**
- **Jornada do paciente.**

Na lista de conversas:
- filtros **Meus** e **Na fila (sem responsável)**;
- etiqueta **Reincidente (N)** quando o contato teve outros atendimentos nos últimos 7 dias.

No ticket, a opção **Colar texto da solicitação** sugere a categoria e preenche item, quantidade, solicitante e telefone. Serve para:
- equipamentos e recargas;
- materiais e medicamentos;
- exames;
- hospitalização, alta e óbito.

### 3.4 Acionamentos
Menu **Acionamentos**:
- **Em aberto:** previsão vencida aparece primeiro.
- **Indicadores** (por tipo): realizados, não realizados, cancelados, sem previsão, cumprimento da previsão e tempos medianos até o retorno e até a realização.

### 3.5 Jornada do Paciente
Menu **Jornada do Paciente** → busque o paciente.

Aparece uma linha do tempo única com:
- contatos e classificações;
- acionamentos e remoções;
- acompanhamento assistencial;
- exames e coletas.

Também há contadores de exames, equipamentos, materiais e desfechos.

Cada bloco aparece **só para quem tem permissão** naquele serviço. Essa regra é aplicada no banco.

### 3.6 Indicadores e Relatórios
Menu **Indicadores e Relatórios** (coordenação). Reúne:
- os links para todos os painéis;
- o **ganho de produtividade**:
  - quantos registros foram feitos à mão e quantos colando texto;
  - o tempo mediano de cada forma;
  - a economia por registro e no período.

---

## 4. Dependências e limitações (leia antes de aprovar)

1. **Ordem dos scripts:** o 013 depende do 012.
   - Sem o 013, o sistema continua funcionando, mas sem Remoções, acionamentos, notas e jornada.
2. **Coletas de urina** não têm vínculo ao cadastro do paciente.
   - Na jornada, elas aparecem como **"sugeridas pelo nome — confira"**.
3. **Município a partir do CEP/bairro** é **dedução** por uma lista local de bairros.
   - Não há consulta a serviço externo de CEP.
   - Sempre aparece como "deduzido — confira".
4. **Equipamentos e Materiais** ainda não têm módulo próprio. Os números vêm dos tickets.
5. **Horários** usam o relógio do computador de quem registra. Os computadores devem estar no **horário de Brasília**.
6. O **texto original** colado pode conter dados pessoais.
   - Fica visível só para quem acessa o serviço.
   - Desmarque "Guardar o texto original" quando não for necessário.
7. Os **Excel exportados** contêm nomes de pacientes.
   - Guarde-os em pasta institucional protegida.
   - Não envie por canais pessoais.
8. **Respostas automáticas e disparos pagos continuam desligados.**

---

## 5. Produção — **SOMENTE com sua autorização expressa**

Quando você disser **"pode publicar a central integrada"**, a sequência é:
1. Eu junto a branch ao `main`. O site é publicado sozinho.
2. Você faz um backup.
3. Você repete os **Passos 1 a 4** no projeto **cia-experience** (produção).
4. A coordenação valida as listas marcadas "A validar".
