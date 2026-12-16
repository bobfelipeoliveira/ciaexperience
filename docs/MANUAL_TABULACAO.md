# Central de Atendimento (antigo CIA CONNECT) — Tabulação de atendimentos, tickets e indicadores

> Atualizado: parâmetros operacionais, 7 status, 18 categorias e 12 desfechos. A evolução para a central integrada (acionamentos, remoções, jornada) está em `docs/MANUAL_CENTRAL_INTEGRADA.md`.

Guia simples para quem **não é programador**. Nada aqui usa inteligência artificial, serviços pagos ou envio automático de mensagens.

---

## 1. O que muda para a equipe

| Antes | Agora |
|---|---|
| A conversa terminava sem registro padronizado | O botão **Encerrar atendimento** abre uma janela com Paciente → Categoria → Motivo → Detalhamento → Desfecho |
| Um atendimento gerava um registro | Um atendimento pode gerar **vários tickets** (ex.: Recarga + Equipamentos + Atendimento clínico) |
| Urgências esperavam o fim da conversa | **Registrar ticket agora** grava o ticket sem encerrar a conversa |
| Encerrar = resolver | **Encerrar a conversa não resolve a demanda.** Pendências continuam na **Central de acompanhamento** |
| Texto para o Órbita digitado à mão | **Copiar ticket para o Órbita** monta o texto só com o que foi registrado |
| Conversa esquecida | Conversa sem resposta fica **destacada em vermelho**, com contador de espera, som (se ativado) e aviso nas outras telas. Abrir a conversa **não** desliga o alerta; só responder desliga |

Situações diferentes, que **não** se confundem:
- **Gerado no CIA Experience** ≠ **Registrado no Órbita** (quando você informa o nº do protocolo)
- **Registrado no Órbita** ≠ **Resolvido** (resolver é uma ação separada)

Telas novas no menu **CIA CONNECT**:
- **Central de acompanhamento** — demandas em aberto, retornos programados, atendimento telefônico
- **Indicadores** (coordenação) — números clicáveis, mapa de calor, ranking, Excel e PDF
- **Classificações de atendimento** (coordenação) — criar, renomear, ordenar, ativar/desativar opções, campos obrigatórios, setores, SLA e modelos de texto, **sem alterar o código**

---

## 2. Instalação — PASSO A PASSO

> A alteração **só acrescenta** tabelas e funções novas. Não apaga nem altera dados existentes, nem mexe no recebimento ou envio do WhatsApp.

### Passo 1 — No projeto de TESTES (pode fazer agora)

1. Entre em **supabase.com** → abra o projeto **cia-experience-testes**.
   Confira o nome no alto da tela. **Não** pode ser o `cia-experience` (produção).
2. Menu da esquerda → **SQL Editor** → **New query**.
3. No GitHub, abra o arquivo
   `supabase/migrations/012_cia_connect_tabulacao.sql` (branch `feature/connect-tabulacao`) → botão **Raw** → selecione tudo (Ctrl+A) → copie (Ctrl+C).
4. Cole no SQL Editor (Ctrl+V) → **Run**.
   Deve aparecer **Success. No rows returned**.
5. Para conferir, apague o texto do editor, cole a consulta abaixo e clique em **Run**:

```sql
select
  (select count(*) from public.cx_classifications where kind = 'CATEGORIA' and active) as categorias,      -- esperado: 18
  (select count(*) from public.cx_classifications where kind = 'MOTIVO' and active) as motivos,            -- esperado: 132
  (select count(*) from public.cx_classifications where kind = 'DETALHAMENTO' and active) as detalhamentos, -- esperado: 76
  (select count(*) from public.cx_classifications where kind = 'DESFECHO' and active) as desfechos,         -- esperado: 12
  (select count(*) from public.cx_quick_replies) as respostas_rapidas;                                      -- esperado: 6
```

Se der erro, **não tente corrigir**: tire um print e me envie.

### Passo 2 — Validação da coordenação (antes da produção)

As listas iniciais são um **ponto de partida** e aparecem com a etiqueta **"A validar"**. Peça à coordenação para revisar:

- **Grupos e detalhamentos clínicos** e **desfechos clínicos**. São apenas o que foi *relatado* pelo contato: não são diagnóstico nem conduta.
- **Faixas etárias:** Pediatria até 17 anos; Idosos a partir de 60.
- **Turnos:** diurno das 8h às 20h; noturno das 20h às 8h.
- **Tempos de alerta:** destaque após 10 min sem resposta; escalar à supervisão após 30 min; repetir o som a cada 30 s; SLA de resposta de mensagens: 30 min.
- **Textos das 6 respostas rápidas** (acolhimento, identificação, confirmação de segurança, direcionamento, oferta de protocolo, continuidade).
- **Setores responsáveis e SLA** de cada categoria. Começam vazios, então os indicadores de SLA ficam em "—" até isso ser configurado.

Tudo isso pode ser ajustado depois em **Classificações de atendimento**, sem programador.

### Passo 3 — Produção (**SOMENTE com sua autorização expressa**)

Quando você disser "pode publicar a tabulação":
1. Eu junto a branch ao `main`; o site é publicado sozinho pelo GitHub.
2. Você repete o **Passo 1** no projeto **cia-experience** (produção).

A ordem não causa problema: se as telas forem publicadas antes do SQL, a caixa de conversas continua funcionando como hoje e mostra um aviso de que a tabulação ainda não foi instalada.

---

## 3. Uso diário (atendente)

1. **Conversas** → clique no contato.
2. Se houver urgência: **Registrar ticket agora** → escolha os botões → **Registrar ticket**.
3. Ao terminar: **Encerrar atendimento**.
   - Confirme o **paciente**. O sistema sugere pelo telefone, mas **nunca vincula sozinho**.
   - Use **Adicionar outro ticket** para cada demanda.
   - Sem demanda (mensagem duplicada, agradecimento, contato equivocado…)? Marque **Encerrar sem ticket** e escolha o motivo.
   - **Revisar e finalizar** → **Finalizar atendimento**.
4. Na tela final: **Copiar todos os tickets** → cole no Órbita → volte e use **Informar protocolo do Órbita**.
5. Acompanhe as pendências na **Central de acompanhamento** e mude a situação para **Resolvida** quando concluir.

O campo de mensagem avisa quando aparece uma **frase a evitar** (regra simples de texto, não é avaliação por IA). A expressão vedada pela instituição é bloqueada por uma regra fixa e nunca é exibida.

---

## 4. Custos e limites (custo zero)

- Receber mensagens no WhatsApp é gratuito. Nada é enviado automaticamente.
- As respostas continuam manuais, dentro da janela de 24 h, com o limite interno de 900 por mês (abaixo das 1.000 gratuitas da Meta).
- Tudo roda no plano atual do Supabase e do GitHub. Nenhum serviço novo.
- **Testes:** use apenas dados fictícios e o número de teste.

---

## 5. Segurança (resumo técnico)

- Cada tela e ação verifica o perfil no banco (`has_cap`):
  - **atendente:** tabular
  - **coordenação:** indicadores e classificações
  - **leitura:** só visualizar
- RLS ativo em todas as tabelas novas. Gravações só por funções auditadas (`cx_ticket_events`).
- Exclusão de ticket é **lógica**, com motivo. A atendente só exclui os próprios tickets enquanto a conversa estiver aberta.
- Opções já usadas não podem ser apagadas, só desativadas. Renomear não altera o histórico (o texto da época fica gravado no ticket).
- Nenhuma chave secreta no navegador. Nenhum dado de paciente em `localStorage`; apenas a preferência de som (ligado/desligado).
