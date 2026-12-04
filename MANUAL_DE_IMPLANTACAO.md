# Manual de implantação — CIA EXPERIENCE (expansão)

Este manual é para quem **não é da área de tecnologia** e usa **Windows**. Tudo é feito **pelo navegador** (Chrome ou Edge). Não é preciso instalar nada.

> **Regras de segurança (valem para todos os passos)**
> - Nunca cole senhas, tokens ou chaves secretas em conversas com inteligência artificial, e-mails ou no GitHub.
> - A chave **service_role / secret** do Supabase **nunca** vai para o site.
> - Enquanto o sistema estiver em **modo demonstração**, use **apenas dados fictícios** no CIA CARE.

---

## Parte 1 — Decidir onde a nova estrutura será testada (precisa da sua autorização)

A expansão está pronta na branch `feature/cuidados-paliativos`. Ela **ainda não está no site** e **ainda não foi aplicada no banco**. Escolha uma opção:

| Opção | O que acontece | Custo |
|---|---|---|
| **A (recomendada)** | Criar um **2º projeto gratuito no Supabase** só para demonstração. O banco das coletas fica totalmente separado. | R$ 0 |
| B | Aplicar a migração 006 no **mesmo** projeto das coletas, em modo demonstração. É mais simples, mas mexe no banco em uso. | R$ 0 |

Responda na conversa: **"Opção A"** ou **"Opção B"**. Nada será aplicado antes disso.

---

## Parte 2 — Aplicar a migração 006 no Supabase (depois da autorização)

### Passo 1 — Abrir o arquivo da migração no GitHub
1. Abra `https://github.com/bobfelipeoliveira/ciaexperience`.
2. Perto do canto superior esquerdo há um botão com o nome da branch (normalmente **main**). Clique nele e escolha **feature/cuidados-paliativos**.
3. Entre na pasta **supabase** e depois em **migrations**.
4. Clique em **006_plataforma_permissoes_e_cia_care.sql**.
5. No canto superior direito da caixa do código, clique no ícone de **copiar** (dois quadradinhos sobrepostos). Ao passar o mouse, aparece "Copy raw file".

### Passo 2 — Abrir o editor SQL do Supabase
1. Abra `https://supabase.com/dashboard` e entre na sua conta.
2. Clique no projeto (na Opção A, o novo projeto de demonstração).
3. No menu da esquerda, clique em **SQL Editor**.
4. Clique em **New query** (ou no **+**).

### Passo 3 — Executar
1. Clique dentro da área de texto e cole com **Ctrl + V**.
2. Clique em **Run** (canto inferior direito), ou aperte **Ctrl + Enter**.
3. Resultado esperado: **"Success. No rows returned"**.
4. Se aparecer uma mensagem vermelha, **não tente de novo**. Tire um print (tecla **Windows + Shift + S**) e envie na conversa.

> Na **Opção A**, antes da 006 é preciso executar a 001, 002, 003, 004 e 005, **nessa ordem**, do mesmo jeito.

### Passo 4 — Conferir se deu certo
Em uma nova query, cole e execute:
```sql
select key, name, active from public.modules order by sort_order;
```
Deve aparecer uma linha **palliative_care · CIA CARE · true**.

---

## Parte 3 — Dar a você um perfil do CIA CARE

O administrador técnico **não** vê informações clínicas automaticamente. Isso é proposital. Para usar o CIA CARE:

1. No site, entre com o seu login de administrador.
2. Menu **Usuários** → aba **Ativos**.
3. No seu nome, na linha **CIA CARE**, marque o perfil adequado. Para testes, use **Coordenação assistencial**.
4. Saia do sistema (**Sair**) e entre de novo. O menu **CIA CARE** vai aparecer.

---

## Parte 4 — (Opcional) Carregar os 160 pacientes fictícios

1. No GitHub (branch `feature/cuidados-paliativos`), abra `supabase/demo/seed_demo_160_pacientes_ficticios.sql` e copie o arquivo.
2. No Supabase, abra **SQL Editor → New query**, cole e clique em **Run**.
3. Resultado esperado: uma tabela com **160**.
4. Para apagar depois, use `supabase/demo/remover_dados_demo.sql`. Ele mostra a contagem primeiro; a linha que apaga vem comentada e só roda se você a selecionar.

---

## Parte 5 — Ver as telas novas

O site público só mostra a branch **main**. Para ver a expansão antes de publicar, há duas formas gratuitas. A escolha é sua:

1. **GitHub Codespaces** (gratuito até a cota mensal da sua conta): abre o sistema em uma aba do navegador, só para você.
2. **Publicar na main** depois de aprovar. É uma decisão de publicação em produção e **só será feita com a sua autorização explícita**.

Os próximos tutoriais, passo a passo e com prints, serão enviados conforme a opção escolhida.

---

## Solução de problemas

| O que aparece | O que fazer |
|---|---|
| "relation ... does not exist" | Faltou executar uma migração anterior. Confira a ordem 001 → 006. |
| "permission denied" no site | O seu usuário não tem o perfil do módulo. Veja a Parte 3. |
| Site "sem conexão" | O projeto do Supabase pode estar pausado. No painel do Supabase, clique em **Resume project**. |
| O CIA CARE não aparece no menu | Saia e entre de novo depois de receber o perfil. |
