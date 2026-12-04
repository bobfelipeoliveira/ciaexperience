# Dicionário de dados: planilha da Comissão → CIA CARE

> **Situação: AGUARDANDO A CÓPIA ANONIMIZADA DA PLANILHA.**
>
> A planilha original contém dados de saúde de pacientes. Por isso ela **não foi aberta** durante o desenvolvimento: abri-la enviaria dados reais a um serviço externo de IA, o que viola as regras do projeto e a LGPD (art. 11, dados sensíveis).
> Este documento será preenchido a partir de uma **cópia anonimizada em Excel**, com **os títulos reais** de todas as abas e linhas **fictícias**. Ele **não** contém nem conterá dados de pacientes. Nenhum conteúdo foi inventado.

## Como preparar a cópia anonimizada

1. Na planilha: **Arquivo → Fazer uma cópia**.
2. Na cópia, mantenha **todas as abas** e **a linha de títulos exatamente como está**.
3. Substitua o conteúdo das células por valores fictícios **do mesmo formato**:

| Tipo de dado | Exemplo de valor fictício |
|---|---|
| Nome | `Paciente Teste 01` |
| Data | `01/02/1940` |
| Nº de atendimento | `TESTE-0001` |
| Telefone | `(21) 90000-0000` |

4. **Conserve os padrões reais**, porque são eles que a análise precisa ver:
   - células vazias;
   - datas escritas de formas diferentes;
   - abreviações de operadoras;
   - status usados;
   - linhas repetidas de propósito.
5. Para as colunas de texto livre (evoluções, observações), escreva frases fictícias parecidas no formato. Exemplo: "Visita em 03/12 por Enf. X; família orientada".
6. **Arquivo → Fazer download → Microsoft Excel (.xlsx)** e envie o arquivo.

## O que será analisado (por aba)

- quantidade de pacientes (linhas com dados) e quantidade de colunas;
- **identificador estável** candidato:
  - nº de atendimento, prontuário ou carteirinha;
  - unicidade e quantos vazios ele tem;
  - se nenhum servir sozinho, a combinação nome + data de nascimento;
- campos obrigatórios ausentes, duplicidades e inconsistências (datas impossíveis, formatos misturados);
- operadoras, localidades, modalidades e status (valores distintos e padronização);
- avaliações, evoluções e histórico:
  - se são colunas (uma por data) ou abas separadas;
  - como serão levadas à linha do tempo, sempre como registro **a validar**;
- informações administrativas × assistenciais × clínicas:
  - o que é clínico fica visível apenas a perfis com acesso clínico.

## Campos de destino disponíveis hoje (sincronização automática)

| Campo no sistema | Rótulo | Observação |
|---|---|---|
| `external_id` | Nº de atendimento / prontuário | melhor candidato a identificador |
| `full_name` | Nome completo | **nunca** sozinho como identificador |
| `social_name` | Nome social | |
| `birth_date` | Data de nascimento | aceita dd/mm/aaaa, aaaa-mm-dd e data do Excel |
| `health_plan` | Operadora / convênio | |
| `care_modality` | Modalidade assistencial | |
| `address_raw` | Endereço | não é enviado a serviços de mapa |
| `neighborhood` / `city` / `state` / `cep` | Bairro, cidade, UF, CEP | |
| `ignorar` | Não importar | colunas sem destino ou sensíveis demais |

Colunas de evolução, avaliação, visita e pendência **não** entram pela sincronização automática de cadastro. Depois da análise, elas serão importadas para a linha do tempo pelo **Bloco Inteligente**, com revisão humana, ou por um importador específico, que só será construído depois da análise.

## Mapeamento coluna → campo (a preencher após a análise)

| Aba | Coluna original | Campo no sistema | Tipo | Vazios | Valores distintos / padrão | Sensível? | Decisão |
|---|---|---|---|---|---|---|---|
| — | — | — | — | — | — | — | aguardando cópia anonimizada |
