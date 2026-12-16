/**
 * Regras de importação (colar texto) da Central de Atendimento:
 *  - acionamentos (enfermeiro, médico, telemedicina, laboratório, farmácia…)
 *  - solicitações que viram ticket: equipamentos, recargas, materiais, medicamentos, exames e coletas,
 *    atualizações assistenciais (hospitalização, alta, óbito), atendimentos de enfermagem.
 * Extração por regras locais; nada é inventado. Tudo passa por revisão antes de salvar.
 */
import {
  found, inferred, labeledLines, matchOption, missing, parseBrDateTime, pick, pickField, prepare, findSignature,
  type Extracted, type ImportParser,
} from '../../../core/import/extract.ts';
import { normalize } from '../../../core/lib/text.ts';

export type DispatchKind =
  | 'ENFERMEIRO_INTERNO' | 'ENFERMEIRO_EXTERNO' | 'MEDICO' | 'REMOCAO' | 'TELEMEDICINA' | 'EQUIPAMENTOS'
  | 'RECARGA' | 'LABORATORIO' | 'FARMACIA' | 'MATERIAIS' | 'COORDENACAO' | 'OPERADORA';
export const DISPATCH_KIND: Record<DispatchKind, string> = {
  ENFERMEIRO_INTERNO: 'Enfermeiro interno', ENFERMEIRO_EXTERNO: 'Enfermeiro externo', MEDICO: 'Médico', REMOCAO: 'Remoção',
  TELEMEDICINA: 'Telemedicina / TytoCare', EQUIPAMENTOS: 'Equipamentos', RECARGA: 'Recarga (oxigênio)', LABORATORIO: 'Laboratório',
  FARMACIA: 'Farmácia', MATERIAIS: 'Materiais', COORDENACAO: 'Coordenação', OPERADORA: 'Operadora',
};
export type DispatchStatus = 'ACIONADO' | 'AGUARDANDO_RETORNO' | 'EM_ANDAMENTO' | 'REALIZADO' | 'NAO_REALIZADO' | 'CANCELADO';
export const DISPATCH_STATUS: Record<DispatchStatus, { label: string; tone: string; closed?: boolean }> = {
  ACIONADO: { label: 'Acionado', tone: 'b-warn' },
  AGUARDANDO_RETORNO: { label: 'Aguardando retorno', tone: 'b-neutral' },
  EM_ANDAMENTO: { label: 'Em andamento', tone: 'b-info' },
  REALIZADO: { label: 'Realizado', tone: 'b-ok', closed: true },
  NAO_REALIZADO: { label: 'Não realizado', tone: 'b-missing', closed: true },
  CANCELADO: { label: 'Cancelado', tone: 'b-missing', closed: true },
};

const KIND_WORDS: { value: DispatchKind; words: string[] }[] = [
  { value: 'TELEMEDICINA', words: ['telemedicina', 'tytocare', 'tyto care', 'teleconsulta'] },
  { value: 'ENFERMEIRO_EXTERNO', words: ['enfermeiro externo', 'enfermeira externa', 'enfermagem externa', 'visita de enfermagem'] },
  { value: 'ENFERMEIRO_INTERNO', words: ['enfermeiro interno', 'enfermeira interna', 'enfermagem interna', 'plantao de enfermagem'] },
  { value: 'MEDICO', words: ['medico', 'medica', 'plantonista', 'visita medica'] },
  { value: 'REMOCAO', words: ['remocao', 'ambulancia'] },
  { value: 'RECARGA', words: ['recarga', 'cilindro', 'oxigenio'] },
  { value: 'EQUIPAMENTOS', words: ['equipamento', 'equipamentos', 'concentrador', 'cama hospitalar', 'aspirador'] },
  { value: 'LABORATORIO', words: ['laboratorio', 'coleta', 'exame'] },
  { value: 'FARMACIA', words: ['farmacia', 'medicamento', 'medicamentos'] },
  { value: 'MATERIAIS', words: ['material', 'materiais', 'insumo', 'insumos'] },
  { value: 'COORDENACAO', words: ['coordenacao', 'coordenadora', 'coordenador', 'supervisao'] },
  { value: 'OPERADORA', words: ['operadora', 'convenio', 'plano de saude'] },
];

/** "Previsão: 16:30" ou "previsão de 40 min" → horário ISO (em relação ao acionamento/agora). Nunca inventa. */
export function parseForecast(raw: string | null, base: Date): Extracted {
  if (!raw) return missing();
  const mins = raw.match(/(\d{1,4})\s*(min|minutos|h|hora|horas)\b/i);
  if (mins) {
    const n = Number(mins[1]) * (/^h/i.test(mins[2]) ? 60 : 1);
    return inferred(new Date(base.getTime() + n * 60000).toISOString(), `Calculado: ${mins[0]} a partir do acionamento. Confirme.`, raw);
  }
  const full = parseBrDateTime(raw);
  if (full.iso) return found(full.iso, raw);
  const hm = raw.match(/\b(\d{1,2})[:hH](\d{2})\b/);
  if (hm) {
    const sp = base.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    return inferred(`${sp}T${hm[1].padStart(2, '0')}:${hm[2]}:00-03:00`, 'Somente o horário estava no texto: data de hoje. Confirme.', raw);
  }
  return missing('Previsão não reconhecida.');
}

export function parseDispatch(text: string, now = new Date()): { fields: Record<string, Extracted>; warnings: string[] } {
  const lines = labeledLines(text);
  const plain = normalize(prepare(text));
  const f: Record<string, Extracted> = {};
  const kindLine = pick(lines, ['acionado', 'acionamento', 'tipo', 'servico', 'quem foi acionado']);
  const kind = matchOption(kindLine?.value ?? '', KIND_WORDS);
  if (kind) f.kind = found(kind, kindLine!.line);
  else {
    const k2 = matchOption(plain, KIND_WORDS);
    f.kind = k2 ? inferred(k2, 'Deduzido por palavra no texto. Confirme quem foi acionado.') : missing();
  }
  f.patient_name = pickField(lines, ['paciente', 'nome do paciente']);
  f.responsible = pickField(lines, ['responsavel', 'profissional', 'enfermeiro', 'enfermeira', 'medico', 'medica', 'prestador', 'contato']);
  f.reason = pickField(lines, ['motivo', 'demanda', 'solicitacao', 'descricao']);
  const at = pick(lines, ['horario do acionamento', 'acionado em', 'horario', 'data', 'data e hora']);
  if (at) {
    const p = parseBrDateTime(at.value);
    f.triggered_at = p.iso ? found(p.iso, at.line) : missing('Data/hora do acionamento não reconhecida.');
  } else f.triggered_at = missing('Sem horário no texto: será usado o horário do registro.');
  const base = f.triggered_at.value ? new Date(f.triggered_at.value) : now;
  f.forecast_at = parseForecast(pick(lines, ['previsao', 'previsao de chegada', 'previsao de atendimento', 'chegada prevista'])?.value ?? null, base);
  return { fields: f, warnings: [] };
}

export const dispatchParser: ImportParser = {
  service: 'ACIONAMENTO',
  label: 'Acionamento (mensagem ou e-mail)',
  fields: [
    { key: 'kind', label: 'Quem foi acionado', required: true },
    { key: 'patient_name', label: 'Paciente' },
    { key: 'responsible', label: 'Responsável' },
    { key: 'reason', label: 'Motivo' },
    { key: 'triggered_at', label: 'Horário do acionamento' },
    { key: 'forecast_at', label: 'Previsão' },
  ],
  example: 'Acionamento: Enfermeiro externo\nPaciente: Paciente Ficticio Exemplo\nResponsável: Enf. Ficticia\nMotivo: avaliação de curativo\nPrevisão: 40 min',
  parse: (t, now) => parseDispatch(t, now),
};

// ---------------------------------------------------------------------------------------------
// Solicitações que viram ticket (categoria sugerida pelo texto, SEMPRE confirmada pela pessoa)
// ---------------------------------------------------------------------------------------------
const CATEGORY_WORDS: { value: string; words: string[] }[] = [
  { value: 'ATUALIZACAO_ASSISTENCIAL', words: ['obito', 'faleceu', 'falecimento', 'hospitalizado', 'hospitalizada', 'hospitalizacao', 'internado', 'internada', 'internacao', 'alta hospitalar', 'alta do home care', 'teve alta'] },
  { value: 'REMOCOES', words: ['remocao', 'ambulancia'] },
  { value: 'OXIGENOTERAPIA', words: ['recarga', 'cilindro', 'oxigenio', 'concentrador'] },
  { value: 'EXAMES_E_COLETAS', words: ['exame', 'exames', 'coleta', 'urina', 'sangue', 'laboratorio'] },
  { value: 'EQUIPAMENTOS', words: ['equipamento', 'cama', 'colchao', 'cadeira de rodas', 'cadeira de banho', 'aspirador', 'bomba de infusao'] },
  { value: 'MEDICAMENTOS', words: ['medicamento', 'medicamentos', 'remedio', 'remedios', 'receita'] },
  { value: 'MATERIAIS', words: ['material', 'materiais', 'fralda', 'fraldas', 'gaze', 'luva', 'luvas', 'seringa', 'sonda', 'insumo'] },
  { value: 'CURATIVOS', words: ['curativo', 'curativos', 'ferida', 'lesao'] },
  { value: 'DISPOSITIVOS', words: ['gtt', 'tqt', 'cvd', 'cva', 'acesso venoso', 'hipodermoclise', 'traqueostomia', 'gastrostomia'] },
];

export function parseRequest(text: string): { fields: Record<string, Extracted>; warnings: string[] } {
  const lines = labeledLines(text);
  const plain = normalize(prepare(text));
  const f: Record<string, Extracted> = {};
  const catLine = pick(lines, ['categoria', 'tipo de solicitacao', 'solicitacao', 'assunto', 'servico']);
  const cat = matchOption(catLine?.value ?? '', CATEGORY_WORDS);
  if (cat) f.category_code = found(cat, catLine!.line);
  else {
    const c2 = matchOption(plain, CATEGORY_WORDS);
    f.category_code = c2 ? inferred(c2, 'Categoria sugerida por palavra no texto. Confirme.') : missing();
  }
  f.patient_name = pickField(lines, ['paciente', 'nome do paciente']);
  f.requester_name = (() => {
    const p = pick(lines, ['solicitante', 'familiar', 'responsavel', 'cuidador', 'cuidadora']);
    if (p) return found(p.value, p.line);
    const s = findSignature(text);
    return s ? found(s, 'assinatura') : missing();
  })();
  f.phone = (() => {
    const p = pick(lines, ['telefone', 'celular', 'contato', 'whatsapp']);
    const m = (p?.value ?? '').match(/\(?\d{2}\)?\s*9?\d{4}[-\s]?\d{4}/);
    return m ? found(m[0], p!.line) : missing();
  })();
  f.item = pickField(lines, ['item', 'material', 'materiais', 'equipamento', 'medicamento', 'exame', 'produto']);
  f.quantity = (() => {
    const p = pick(lines, ['quantidade', 'qtd', 'qtde']);
    const m = (p?.value ?? '').match(/\d{1,4}/);
    return m ? found(m[0], p!.line) : missing();
  })();
  f.observation = pickField(lines, ['observacoes', 'observacao', 'obs', 'detalhes']);
  return { fields: f, warnings: [] };
}

export const requestParser: ImportParser = {
  service: 'SOLICITACAO',
  label: 'Solicitação (equipamentos, recargas, materiais, medicamentos, exames, hospitalização, alta, óbito…)',
  fields: [
    { key: 'category_code', label: 'Categoria', required: true },
    { key: 'patient_name', label: 'Paciente' },
    { key: 'requester_name', label: 'Solicitante' },
    { key: 'phone', label: 'Telefone' },
    { key: 'item', label: 'Item' },
    { key: 'quantity', label: 'Quantidade' },
    { key: 'observation', label: 'Observação' },
  ],
  example: 'Solicitação: materiais\nPaciente: Paciente Ficticio Exemplo\nItem: fraldas G\nQuantidade: 2\nSolicitante: Familiar Ficticia\nTelefone: (21) 90000-0000',
  parse: (t) => parseRequest(t),
};
