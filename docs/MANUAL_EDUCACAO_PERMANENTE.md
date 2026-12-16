# Educação Permanente — manual rápido

Menu **Educação Permanente**. Os vídeos ficam em armazenamento **privado**: não existe link público permanente.

## Instalação (uma vez)
1. Supabase → projeto **cia-experience** → **SQL Editor** → **+**.
2. Abra `supabase/migrations/014_educacao_permanente.sql` no GitHub → **Raw** → Ctrl+A → Ctrl+C.
   - Confira: a 2ª linha é `-- 014 — EDUCAÇÃO PERMANENTE ...`.
3. Cole no editor → **Run** → **Success**.
4. Conferência (resultado esperado: `true · 7 · false`):
```sql
select (select active from public.modules where key = 'training') as ativo,
       (select count(*) from public.role_capabilities where module_key = 'training') as permissoes,
       (select public from storage.buckets where id = 'edu-videos') as publico;
```

## Perfis
| Perfil | Pode |
|---|---|
| Coordenação da educação | cadastrar/validar vídeos, encaminhar, ver todos os encaminhamentos |
| Encaminhamento de vídeos | assistir e encaminhar |
| Consulta de vídeos | somente assistir |

Quem já atende na Central recebe o perfil equivalente automaticamente.

## Cadastrar um vídeo (coordenação)
**Vídeos → Novo vídeo** → escolha o arquivo MP4 (até 50 MB).
- O número do episódio e o título são sugeridos pelo nome do arquivo. Confira.
- Informe o **Público** e **quem validou** o conteúdo (profissional habilitado) e a data.

## Encaminhar
**Vídeos → Encaminhar**:
1. Paciente (opcional): digite o nome e confirme **É este paciente**.
   - Aparecem os familiares do cadastro (consentimento revogado não aparece) e as conversas do WhatsApp oficial.
2. Telefone (opcional): DDD + número.
3. Escolha como enviar:
   - **WhatsApp oficial**: só aparece se a pessoa escreveu para a Central nas últimas 24 h (gratuito).
   - **WhatsApp deste computador**: abre o WhatsApp com a mensagem pronta. Confira e clique em enviar.
   - **Copiar mensagem**: para colar onde quiser.

A mensagem leva só o primeiro nome, o título e o link. O link vale 30 dias (ajustável em `edu.link_days`).
Cada envio fica registrado em **Encaminhamentos**.

## Limites
- Envio pelo WhatsApp oficial fora da janela de 24 h exige mensagem paga da Meta: **não ativado**.
- Plano gratuito do Supabase: 1 GB de armazenamento e cota mensal de transferência. Prefira vídeos comprimidos (≈10 MB cada).
