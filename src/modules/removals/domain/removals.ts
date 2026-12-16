/**
 * GESTÃO DE REMOÇÕES — regras puras (sem acesso ao banco): rótulos, leitura do e-mail de solicitação,
 * e-mail padronizado e indicadores SOLAR × OPS.
 */
import {
  countDetected, findCep, findSignature, found, inferred, labeledLines, matchOption, missing, parseBrDateTime, pick, pickField,
  type Extracted, type ImportParser,
} from '../../../core/import/extract.ts';
import { parseAddress, findPlaceInText } from '../../urine-collection/domain/address.ts';
import { findNeighborhood } from '../../urine-collection/geo/gazetteer.ts';
import { normalize } from '../../../core/lib/text.ts';

export type Payment = 'SOLAR' | 'OPS' | 'A_DEFINIR';
export type RemovalType = 'APH' | 'ELETIVO' | 'OBITO';
export type Direction = 'IDA' | 'VOLTA' | 'IDA_E_VOLTA';
export type RemovalStatus = 'SOLICITADA' | 'ACEITA' | 'A_CAMINHO' | 'NO_LOCAL' | 'CONCLUIDA' | 'CANCELADA';

export const PAYMENT: Record<Payment, string> = { SOLAR: 'SOLAR', OPS: 'OPS (operadora)', A_DEFINIR: 'A DEFINIR' };
export const TYPES: Record<RemovalType, string> = { APH: 'APH', ELETIVO: 'ELETIVO', OBITO: 'ÓBITO' };
export const DIRECTIONS: Record<Direction, string> = { IDA: 'IDA', VOLTA: 'VOLTA', IDA_E_VOLTA: 'IDA E VOLTA' };
export const STATUS: Record<RemovalStatus, { label: string; tone: string }> = {
  SOLICITADA: { label: 'Solicitada', tone: 'b-warn' },
  ACEITA: { label: 'Aceita pelo prestador', tone: 'b-info' },
  A_CAMINHO: { label: 'A caminho', tone: 'b-info' },
  NO_LOCAL: { label: 'Chegou ao local', tone: 'b-info' },
  CONCLUIDA: { label: 'Concluída', tone: 'b-ok' },
  CANCELADA: { label: 'Cancelada', tone: 'b-missing' },
};
export const OUTCOMES: Record<string, string> = {
  REALIZADA: 'Remoção realizada',
  HOSPITALIZACAO: 'Hospitalização',
  RETORNO_AO_DOMICILIO: 'Retorno ao domicílio',
  OBITO: 'Óbito',
  CANCELADA_PELA_FAMILIA: 'Cancelada pela família',
  CANCELADA_PELA_EQUIPE: 'Cancelada pela equipe',
  CANCELADA_PELO_PRESTADOR: 'Cancelada pelo prestador',
  CANCELADA_PELA_OPERADORA: 'Cancelada pela operadora',
  RECUSA: 'Recusa',
  OUTRO: 'Outro',
};
export const CANCEL_OUTCOMES = ['CANCELADA_PELA_FAMILIA', 'CANCELADA_PELA_EQUIPE', 'CANCELADA_PELO_PRESTADOR', 'CANCELADA_PELA_OPERADORA', 'RECUSA', 'OBITO', 'OUTRO'];
export const DONE_OUTCOMES = ['REALIZADA', 'HOSPITALIZACAO', 'RETORNO_AO_DOMICILIO', 'OBITO', 'OUTRO'];
export const opts = (m: Record<string, string>) => Object.entries(m).map(([value, label]) => ({ value, label }));

export interface Removal {
  id: string; code: string; conversation_id: string | null; ticket_id: string | null; patient_id: string | null; patient_name: string;
  payment_responsibility: Payment; health_plan: string | null; provider: string | null; ambulance_type: string | null;
  removal_type: RemovalType; direction: Direction | null; scheduled_at: string | null; origin: string | null; origin_city: string | null;
  destination: string | null; notes: string | null; requester_name: string | null; requested_at: string; accepted_at: string | null;
  first_forecast_at: string | null; current_forecast_at: string | null; forecast_count: number; arrived_at: string | null;
  completed_at: string | null; status: RemovalStatus; outcome: string | null; outcome_note: string | null; shift: string | null;
  entry_mode: 'MANUAL' | 'IMPORTACAO'; fill_seconds: number | null; is_demo: boolean; created_at: string; created_by_name: string | null;
}
export interface Forecast { seq: number; forecast_at: string; informed_minutes: number | null; informed_at: string; informed_name: string | null; justification: string | null }

// ---------------------------------------------------------------------------------------------
// Leitura do e-mail "Solicito Atendimento de Remoção"
// ---------------------------------------------------------------------------------------------
export const REMOVAL_FIELDS = [
  { key: 'patient_name', label: 'Paciente', required: true },
  { key: 'payment_responsibility', label: 'Responsabilidade pelo pagamento', required: true },
  { key: 'removal_type', label: 'Tipo de remoção', required: true },
  { key: 'ambulance_type', label: 'Tipo de ambulância' },
  { key: 'direction', label: 'Sentido' },
  { key: 'scheduled_at', label: 'Data da remoção' },
  { key: 'origin', label: 'Origem' },
  { key: 'origin_city', label: 'Município de origem' },
  { key: 'destination', label: 'Destino' },
  { key: 'notes', label: 'Observações' },
  { key: 'health_plan', label: 'Operadora' },
  { key: 'provider', label: 'Prestador' },
  { key: 'requester_name', label: 'Solicitante (assinatura)' },
];

const TYPE_WORDS: { value: RemovalType; words: string[] }[] = [
  { value: 'OBITO', words: ['obito', 'óbito', 'funeraria', 'funerária'] },
  { value: 'ELETIVO', words: ['eletivo', 'eletiva'] },
  { value: 'APH', words: ['aph', 'pre hospitalar', 'urgencia', 'emergencia'] },
];
const DIR_WORDS: { value: Direction; words: string[] }[] = [
  { value: 'IDA_E_VOLTA', words: ['ida e volta', 'ida volta'] },
  { value: 'VOLTA', words: ['volta', 'retorno'] },
  { value: 'IDA', words: ['ida', 'somente ida'] },
];

/** Município a partir do endereço: explícito no texto = "encontrado"; deduzido pelo bairro = "inferido" (confirmar). */
export function cityFromAddress(origin: string | null): Extracted {
  if (!origin) return missing();
  const literal = (c: string) => normalize(origin).includes(normalize(c));
  const a = parseAddress(origin);
  if (a.city && literal(a.city)) return found(a.city, origin);
  const p = findPlaceInText(origin);
  if (p.city && literal(p.city)) return found(p.city, origin);
  if (a.city) return inferred(a.city, 'Deduzido pelo endereço (não estava escrito). Confirme o município.', origin);
  if (p.neighborhood) {
    const nb = findNeighborhood(p.neighborhood);
    if (nb?.city) return inferred(nb.city, `Deduzido pelo bairro "${p.neighborhood}". Confirme o município.`, origin);
  }
  return missing('Município não identificado no endereço.');
}

export function parseRemovalEmail(text: string): { fields: Record<string, Extracted>; warnings: string[] } {
  const lines = labeledLines(text);
  const warnings: string[] = [];
  const f: Record<string, Extracted> = {};
  f.patient_name = pickField(lines, ['paciente', 'nome do paciente', 'nome']);

  // Responsabilidade pelo pagamento: SOMENTE se escrita no texto (o e-mail padrão não traz — é informação interna)
  const pay = pick(lines, ['responsabilidade pelo pagamento', 'responsabilidade', 'pagamento', 'custeio']);
  const payVal = pay ? matchOption<Payment>(pay.value, [{ value: 'SOLAR', words: ['solar'] }, { value: 'OPS', words: ['ops', 'operadora', 'convenio'] }, { value: 'A_DEFINIR', words: ['a definir', 'definir'] }]) : null;
  f.payment_responsibility = payVal ? found(payVal, pay!.line) : missing('Informação interna: escolha SOLAR, OPS ou A DEFINIR.');

  const amb = pick(lines, ['tipo de ambulancia', 'ambulancia', 'tipo de viatura', 'viatura']);
  f.ambulance_type = amb ? found(amb.value, amb.line) : missing();

  const tipo = pick(lines, ['tipo de remocao', 'tipo da remocao', 'modalidade']);
  const tipoVal = tipo ? matchOption(tipo.value, TYPE_WORDS) : null;
  if (tipoVal) f.removal_type = found(tipoVal, tipo!.line);
  else {
    const fromAmb = amb ? matchOption(amb.value, TYPE_WORDS) : null;
    f.removal_type = fromAmb ? inferred(fromAmb, 'Deduzido pelo tipo de ambulância. Confirme.', amb!.line) : missing();
  }

  const dir = pick(lines, ['sentido', 'trajeto', 'ida volta']);
  const dirVal = dir ? matchOption(dir.value, DIR_WORDS) : null;
  f.direction = dirVal ? found(dirVal, dir!.line) : missing();

  const dt = pick(lines, ['data da remocao', 'data e hora', 'data/hora', 'data', 'horario']);
  if (dt) {
    const p = parseBrDateTime(dt.value);
    f.scheduled_at = p.iso ? found(p.iso, dt.line) : missing(p.dateOnly ? 'Data sem horário no texto: complete o horário.' : 'Data não reconhecida.');
  } else f.scheduled_at = missing();

  const origin = pick(lines, ['origem', 'endereco de origem', 'local de origem', 'endereco']);
  f.origin = origin ? found(origin.value, origin.line) : missing();
  f.origin_city = cityFromAddress(origin?.value ?? null);
  const cep = findCep(origin?.value);
  if (cep && f.origin_city.confidence !== 'found') warnings.push(`CEP ${cep} encontrado na origem: o sistema não consulta serviços externos de CEP; confirme o município.`);

  const dest = pick(lines, ['destino', 'local de destino', 'hospital de destino']);
  f.destination = dest ? found(dest.value, dest.line) : missing();
  f.notes = pickField(lines, ['observacoes', 'observacao', 'obs', 'quadro', 'motivo']);
  f.health_plan = pickField(lines, ['operadora', 'convenio', 'plano', 'plano de saude']);
  f.provider = pickField(lines, ['prestador', 'empresa', 'empresa de remocao', 'fornecedor']);

  const sig = findSignature(text);
  const req = pick(lines, ['solicitante', 'solicitado por']);
  f.requester_name = req ? found(req.value, req.line) : sig ? found(sig, 'assinatura do e-mail') : missing();

  if (!/remo[cç][aã]o|ambul[aâ]ncia/i.test(text)) warnings.push('O texto não parece ser uma solicitação de remoção. Confira antes de salvar.');
  return { fields: f, warnings };
}

export const removalParser: ImportParser = {
  service: 'REMOCAO',
  label: 'Solicitação de remoção (e-mail do formulário)',
  fields: REMOVAL_FIELDS,
  example: [
    'Solicito Atendimento de Remoção',
    'Paciente: Paciente Ficticio Exemplo',
    'Tipo de Ambulancia: Ambulancia Pre Hospitalar Adulto UTI (APH)',
    'Tipo de Remoção: APH',
    'Data da Remoção: 15/12/2026 22:07',
    'Origem: Rua Ficticia, 100 (apartamento 101) - Tauá, 21920000',
    'Destino: A Definir',
    'Observações: texto de exemplo',
    '',
    'At.te,',
    'Solicitante Ficticia Exemplo',
  ].join('\n'),
  parse: (text) => parseRemovalEmail(text),
};
export { countDetected };

// ---------------------------------------------------------------------------------------------
// E-mail padronizado (SEM responsabilidade pelo pagamento — informação interna)
// ---------------------------------------------------------------------------------------------
const fmt = (iso: string | null) => {
  if (!iso) return 'A definir';
  const d = new Date(iso);
  return d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(',', '');
};
export function buildRemovalEmail(r: Pick<Removal, 'patient_name' | 'ambulance_type' | 'removal_type' | 'direction' | 'scheduled_at' | 'origin' | 'destination' | 'notes' | 'code'>): { subject: string; body: string } {
  const lines = [
    'Solicito Atendimento de Remoção',
    `Paciente: ${r.patient_name}`,
    r.ambulance_type ? `Tipo de Ambulância: ${r.ambulance_type}` : null,
    `Tipo de Remoção: ${TYPES[r.removal_type]}`,
    r.direction ? `Sentido: ${DIRECTIONS[r.direction]}` : null,
    `Data da Remoção: ${fmt(r.scheduled_at)}`,
    r.origin ? `Origem: ${r.origin}` : null,
    `Destino: ${r.destination || 'A definir'}`,
    r.notes ? `Observações: ${r.notes}` : null,
    `Referência interna: ${r.code}`,
  ].filter((l): l is string => l !== null);
  return { subject: `Solicitação de remoção ${TYPES[r.removal_type]} — ${r.code}`, body: lines.join('\n') };
}

// ---------------------------------------------------------------------------------------------
// Previsão: em minutos OU horário exato (nunca os dois)
// ---------------------------------------------------------------------------------------------
export function forecastInput(minutes: string, time: string, now = new Date()): { minutes: number | null; at: string | null; error: string | null } {
  const m = minutes.trim(); const t = time.trim();
  if (!m && !t) return { minutes: null, at: null, error: null };
  if (m && t) return { minutes: null, at: null, error: 'Informe a previsão em minutos OU o horário — não os dois.' };
  if (m) {
    const n = Number(m.replace(',', '.'));
    if (!Number.isInteger(n) || n < 1 || n > 2880) return { minutes: null, at: null, error: 'Minutos: número inteiro entre 1 e 2880.' };
    return { minutes: n, at: null, error: null };
  }
  const hm = t.match(/^(\d{1,2})[:hH](\d{2})$/);
  if (!hm || Number(hm[1]) > 23 || Number(hm[2]) > 59) return { minutes: null, at: null, error: 'Horário no formato 22:30.' };
  // Horário de Brasília; se já passou hoje há mais de 2 h, entende como amanhã (madrugada)
  const sp = new Date(now.toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
  const target = new Date(sp); target.setHours(Number(hm[1]), Number(hm[2]), 0, 0);
  if (target.getTime() < sp.getTime() - 2 * 3600e3) target.setDate(target.getDate() + 1);
  const offsetMs = sp.getTime() - now.getTime();
  return { minutes: null, at: new Date(target.getTime() - offsetMs).toISOString(), error: null };
}

// ---------------------------------------------------------------------------------------------
// Indicadores SOLAR × OPS
// ---------------------------------------------------------------------------------------------
export interface ReportRow {
  id: string; code: string; patient_name: string; payment_responsibility: Payment; health_plan: string | null; provider: string | null;
  ambulance_type: string | null; removal_type: RemovalType; direction: Direction | null; origin_city: string | null; shift: string | null;
  status: RemovalStatus; outcome: string | null; requested_at: string; scheduled_at: string | null; accepted_at: string | null;
  arrived_at: string | null; completed_at: string | null; first_forecast_at: string | null; current_forecast_at: string | null;
  forecast_count: number; entry_mode: string; fill_seconds: number | null; wait_min: number | null; accept_min: number | null;
  arrival_min: number | null; delay_first_min: number | null; met_first: boolean | null; met_last: boolean | null; is_demo: boolean;
  created_by_name: string | null;
}

export interface RemovalStats {
  total: number; concluidas: number; canceladas: number; emAberto: number;
  esperaMedia: number | null; esperaMediana: number | null; esperaMax: number | null;
  aceiteMedio: number | null; chegadaMedia: number | null;
  cumprePrimeira: number | null; cumpreUltima: number | null; atrasoMedioPrimeira: number | null;
  mudancasPrevisao: number; semPrevisao: number; comMudanca: number;
}

const num = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number(v));
const avg = (a: number[]) => (a.length ? Math.round((a.reduce((s, x) => s + x, 0) / a.length) * 10) / 10 : null);
export function median(a: number[]): number | null {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y); const m = Math.floor(s.length / 2);
  return Math.round((s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) * 10) / 10;
}
const pct = (ok: number, n: number) => (n ? Math.round((ok / n) * 1000) / 10 : null);

export function removalStats(rows: ReportRow[]): RemovalStats {
  const waits = rows.map((r) => num(r.wait_min)).filter((x): x is number => x !== null);
  const accepts = rows.map((r) => num(r.accept_min)).filter((x): x is number => x !== null);
  const arrivals = rows.map((r) => num(r.arrival_min)).filter((x): x is number => x !== null);
  const withFirst = rows.filter((r) => r.met_first !== null);
  const withLast = rows.filter((r) => r.met_last !== null);
  const delays = rows.map((r) => num(r.delay_first_min)).filter((x): x is number => x !== null).map((x) => Math.max(0, x));
  return {
    total: rows.length,
    concluidas: rows.filter((r) => r.status === 'CONCLUIDA').length,
    canceladas: rows.filter((r) => r.status === 'CANCELADA').length,
    emAberto: rows.filter((r) => r.status !== 'CONCLUIDA' && r.status !== 'CANCELADA').length,
    esperaMedia: avg(waits), esperaMediana: median(waits), esperaMax: waits.length ? Math.max(...waits) : null,
    aceiteMedio: avg(accepts), chegadaMedia: avg(arrivals),
    cumprePrimeira: pct(withFirst.filter((r) => r.met_first).length, withFirst.length),
    cumpreUltima: pct(withLast.filter((r) => r.met_last).length, withLast.length),
    atrasoMedioPrimeira: avg(delays),
    mudancasPrevisao: rows.reduce((s, r) => s + Math.max(0, (r.forecast_count ?? 0) - 1), 0),
    comMudanca: rows.filter((r) => (r.forecast_count ?? 0) > 1).length,
    semPrevisao: rows.filter((r) => (r.forecast_count ?? 0) === 0 && r.status !== 'CANCELADA').length,
  };
}

export type GroupKey = 'health_plan' | 'provider' | 'origin_city' | 'shift' | 'ambulance_type' | 'removal_type';
export const GROUPS: Record<GroupKey, string> = {
  health_plan: 'Operadora', provider: 'Prestador', origin_city: 'Município', shift: 'Turno', ambulance_type: 'Tipo de ambulância', removal_type: 'Tipo de remoção',
};
export function groupStats(rows: ReportRow[], key: GroupKey): { group: string; solar: RemovalStats; ops: RemovalStats; all: RemovalStats }[] {
  const by = new Map<string, ReportRow[]>();
  for (const r of rows) {
    const raw = r[key];
    const g = (key === 'removal_type' ? TYPES[raw as RemovalType] : raw) || 'Não informado';
    const list = by.get(g) ?? []; list.push(r); by.set(g, list);
  }
  return [...by.entries()]
    .map(([group, list]) => ({
      group, all: removalStats(list),
      solar: removalStats(list.filter((r) => r.payment_responsibility === 'SOLAR')),
      ops: removalStats(list.filter((r) => r.payment_responsibility === 'OPS')),
    }))
    .sort((a, b) => b.all.total - a.all.total);
}

export function outcomeCounts(rows: ReportRow[]): { label: string; value: number }[] {
  const m = new Map<string, number>();
  for (const r of rows) if (r.outcome) m.set(OUTCOMES[r.outcome] ?? r.outcome, (m.get(OUTCOMES[r.outcome] ?? r.outcome) ?? 0) + 1);
  return [...m.entries()].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
}

export const fmtMin = (v: number | null) => (v === null ? '—' : v >= 120 ? `${Math.floor(v / 60)} h ${Math.round(v % 60)} min` : `${Math.round(v)} min`);
export const fmtPct = (v: number | null) => (v === null ? '—' : `${v.toLocaleString('pt-BR')}%`);
