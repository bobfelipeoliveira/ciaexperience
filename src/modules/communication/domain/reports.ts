/**
 * CIA CONNECT — indicadores calculados a partir das MESMAS linhas exibidas no detalhamento
 * (cx_report_tickets / cx_report_conversations). Assim, clicar em um número sempre mostra
 * exatamente os registros que o formaram.
 */
import { AGE_GROUP, OPEN_STATUSES, SHIFT, type TicketStatus } from './tabulation.ts';

export interface TicketRow {
  id: string; code: string; conversation_id: string; conversation_code: string; channel: string; created_at: string;
  created_by_name: string | null; shift: string; patient_id: string | null; patient_name: string | null; patient_registered: boolean;
  age_group: string; requester_name: string | null; category_label: string; reason_label: string; subcategory_label: string | null;
  detail_label: string | null; outcome_label: string | null; sector_name: string | null; priority: string; status: string;
  out_of_scope: boolean; out_of_scope_sector: string | null; item: string | null; quantity: number | null; specialty: string | null;
  call_kind: string | null; followup_due_at: string | null; followup_done_at: string | null; followup_assignee: string | null;
  related_ticket_id: string | null; orbita_protocol: string | null; orbita_registered_at: string | null; sla_due_at: string | null;
  resolved_at: string | null; registered_during: boolean; is_demo: boolean; category_code: string | null; reason_code: string | null;
  is_clinical: boolean | null;
}

export interface ConversationRow {
  id: string; code: string; channel: string; opened_at: string; closed_at: string | null; status: string; closed_by_name: string | null;
  shift: string; patient_id: string | null; age_group: string; msgs_in: number; msgs_out: number; first_response_at: string | null;
  tickets: number; no_ticket_reason: string | null; is_demo: boolean;
}

export type AgeFilter = 'TODOS' | 'PEDIATRIA' | 'ADULTOS' | 'IDOSOS';
export interface Filters { age: AgeFilter; shift: string; professional: string; sector: string; category: string; includeDemo: boolean }
export const NO_FILTER: Filters = { age: 'TODOS', shift: '', professional: '', sector: '', category: '', includeDemo: false };

export function filterTickets(rows: TicketRow[], f: Filters): TicketRow[] {
  return rows.filter((r) => (f.includeDemo || !r.is_demo)
    && (f.age === 'TODOS' || r.age_group === f.age)
    && (!f.shift || r.shift === f.shift)
    && (!f.professional || (r.created_by_name ?? '') === f.professional)
    && (!f.sector || (r.sector_name ?? '') === f.sector)
    && (!f.category || r.category_label === f.category));
}

export function filterConversations(rows: ConversationRow[], f: Filters, ticketsKept: TicketRow[]): ConversationRow[] {
  // filtros que só existem no ticket (setor, categoria) limitam aos atendimentos que têm tickets compatíveis
  const byTicket = f.sector || f.category ? new Set(ticketsKept.map((t) => t.conversation_id)) : null;
  return rows.filter((r) => (f.includeDemo || !r.is_demo)
    && (f.age === 'TODOS' || r.age_group === f.age)
    && (!f.shift || r.shift === f.shift)
    && (!f.professional || (r.closed_by_name ?? '') === f.professional)
    && (!byTicket || byTicket.has(r.id)));
}

const SP = 'America/Sao_Paulo';
const parts = (iso: string) => {
  const d = new Date(iso);
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: SP, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', weekday: 'short' });
  const p = Object.fromEntries(fmt.formatToParts(d).map((x) => [x.type, x.value]));
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
  return { day: `${p.year}-${p.month}-${p.day}`, month: `${p.year}-${p.month}`, hour: Number(p.hour) % 24, weekday: wd };
};
export const dayOf = (iso: string) => parts(iso).day;
export const monthOf = (iso: string) => parts(iso).month;
export const hourOf = (iso: string) => parts(iso).hour;
export const weekdayOf = (iso: string) => parts(iso).weekday;

export interface Group<T> { label: string; value: number; rows: T[] }

export function groupBy<T>(rows: T[], key: (r: T) => string | null | undefined, empty = 'Não informado'): Group<T>[] {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const k = (key(r) ?? '').toString().trim() || empty;
    const list = m.get(k);
    if (list) list.push(r); else m.set(k, [r]);
  }
  return [...m.entries()].map(([label, rs]) => ({ label, value: rs.length, rows: rs })).sort((a, b) => b.value - a.value || a.label.localeCompare(b.label, 'pt-BR'));
}

/** Agrupamento temporal em ordem cronológica. */
export function groupByTime<T>(rows: T[], at: (r: T) => string, unit: 'day' | 'month'): Group<T>[] {
  const g = groupBy(rows, (r) => (unit === 'day' ? dayOf(at(r)) : monthOf(at(r))));
  return g.sort((a, b) => a.label.localeCompare(b.label));
}

/** Mapa de calor dia da semana × hora. */
export function heatmap<T>(rows: T[], at: (r: T) => string): { cells: T[][][]; max: number } {
  const cells: T[][][] = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => [] as T[]));
  for (const r of rows) { const p = parts(at(r)); cells[p.weekday][p.hour].push(r); }
  const max = Math.max(1, ...cells.flat().map((c) => c.length));
  return { cells, max };
}

export function median(nums: number[]): number | null {
  const v = nums.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}
const minutesBetween = (a: string, b: string) => (new Date(b).getTime() - new Date(a).getTime()) / 60000;

export const isOpen = (t: TicketRow) => OPEN_STATUSES.includes(t.status as TicketStatus);
const reasonIs = (t: TicketRow, ...codes: string[]) => codes.includes(t.reason_code ?? '');
const catIs = (t: TicketRow, code: string) => t.category_code === code;

/** Coleções nomeadas usadas nos cartões e listas do painel (cada uma é clicável). */
export function collections(tickets: TicketRow[], now = Date.now()) {
  return {
    abertas: tickets.filter(isOpen),
    resolvidas: tickets.filter((t) => t.status === 'RESOLVIDO'),
    noOrbita: tickets.filter((t) => !!t.orbita_protocol),
    semOrbita: tickets.filter((t) => !t.orbita_protocol && t.status !== 'ENCERRADO'),
    slaVencido: tickets.filter((t) => t.sla_due_at && (t.resolved_at ? new Date(t.resolved_at).getTime() > new Date(t.sla_due_at).getTime() : isOpen(t) && new Date(t.sla_due_at).getTime() < now)),
    comSla: tickets.filter((t) => !!t.sla_due_at),
    retornosVencidos: tickets.filter((t) => t.followup_due_at && !t.followup_done_at && isOpen(t) && new Date(t.followup_due_at).getTime() < now),
    equipamentos: tickets.filter((t) => catIs(t, 'EQUIPAMENTOS')),
    oxigenoterapia: tickets.filter((t) => catIs(t, 'OXIGENOTERAPIA')),
    dispositivos: tickets.filter((t) => catIs(t, 'DISPOSITIVOS')),
    curativos: tickets.filter((t) => catIs(t, 'CURATIVOS')),
    medicamentos: tickets.filter((t) => catIs(t, 'MEDICAMENTOS')),
    materiais: tickets.filter((t) => catIs(t, 'MATERIAIS')),
    atualizacoes: tickets.filter((t) => catIs(t, 'ATUALIZACAO_ASSISTENCIAL')),
    obitos: tickets.filter((t) => catIs(t, 'ATUALIZACAO_ASSISTENCIAL') && reasonIs(t, 'OBITO')),
    hospitalizacoes: tickets.filter((t) => catIs(t, 'ATUALIZACAO_ASSISTENCIAL') && reasonIs(t, 'HOSPITALIZACAO')),
    altas: tickets.filter((t) => catIs(t, 'ATUALIZACAO_ASSISTENCIAL') && reasonIs(t, 'ALTA_HOSPITALAR', 'ALTA_DO_HOME_CARE')),
    clinicos: tickets.filter((t) => !!t.is_clinical),
    materiaisFaltantes: tickets.filter((t) => (catIs(t, 'MATERIAIS') || catIs(t, 'MEDICAMENTOS')) && reasonIs(t, 'NAO_ENTREGUE', 'ENTREGA_PARCIAL', 'ATRASO', 'DIVERGENCIA')),
    semTecnica: tickets.filter((t) => catIs(t, 'ESCALA_ASSISTENCIAL') && reasonIs(t, 'PACIENTE_SEM_TECNICA')),
    transferenciasSemSucesso: tickets.filter((t) => reasonIs(t, 'TRANSFERENCIA_SEM_SUCESSO')),
    indevidos: tickets.filter((t) => catIs(t, 'ATENDIMENTO_INDEVIDO') || t.out_of_scope),
    foraDaResponsabilidade: tickets.filter((t) => t.out_of_scope),
    eletivas: tickets.filter((t) => reasonIs(t, 'ASSUNTO_ELETIVO')),
    outrosSetores: tickets.filter((t) => reasonIs(t, 'ASSUNTO_DE_OUTRO_SETOR') || !!t.out_of_scope_sector),
    contatosAtivos: tickets.filter((t) => catIs(t, 'TELEFONIA') && reasonIs(t, 'CONTATO_ATIVO')),
    contatosReceptivos: tickets.filter((t) => catIs(t, 'TELEFONIA') && reasonIs(t, 'CONTATO_RECEPTIVO')),
    tentativas: tickets.filter((t) => catIs(t, 'TELEFONIA') && (reasonIs(t, 'TENTATIVA_DE_CONTATO') || t.call_kind === 'TENTATIVA_SEM_SUCESSO')),
    ligacoesRealizadas: tickets.filter((t) => t.call_kind === 'REALIZADA'),
    ligacoesPlanejadas: tickets.filter((t) => t.call_kind === 'PLANEJADA'),
    remocoes: tickets.filter((t) => catIs(t, 'REMOCOES')),
    reclamacoes: tickets.filter((t) => reasonIs(t, 'RECLAMACAO', 'INSATISFACAO')),
    elogios: tickets.filter((t) => reasonIs(t, 'ELOGIO')),
    reincidencias: tickets.filter((t) => reasonIs(t, 'REINCIDENCIA')),
    // manifestações ligadas a outra demanda não contam de novo como demanda nova
    demandasNovas: tickets.filter((t) => !(catIs(t, 'EXPERIENCIA_DO_PACIENTE') && t.related_ticket_id)),
    duranteAtendimento: tickets.filter((t) => t.registered_during),
  };
}

export function conversationMetrics(convs: ConversationRow[]) {
  const firstResp = convs.filter((c) => c.first_response_at).map((c) => minutesBetween(c.opened_at, c.first_response_at!));
  const handling = convs.filter((c) => c.closed_at).map((c) => minutesBetween(c.opened_at, c.closed_at!));
  return {
    total: convs.length,
    encerradas: convs.filter((c) => c.status === 'ENCERRADA'),
    abertas: convs.filter((c) => c.status === 'ABERTA'),
    semTicket: convs.filter((c) => c.status === 'ENCERRADA' && c.tickets === 0),
    comTicket: convs.filter((c) => c.tickets > 0),
    msgsIn: convs.reduce((s, c) => s + c.msgs_in, 0),
    msgsOut: convs.reduce((s, c) => s + c.msgs_out, 0),
    firstResponseMedian: median(firstResp),
    handlingMedian: median(handling),
  };
}

export function resolutionMedian(tickets: TicketRow[]): number | null {
  return median(tickets.filter((t) => t.resolved_at).map((t) => minutesBetween(t.created_at, t.resolved_at!)));
}

/** Média de tickets por atendimento ENCERRADO (atendimentos sem ticket entram no denominador). */
export function ticketsPerConversation(convs: ConversationRow[]): number | null {
  const closed = convs.filter((c) => c.status === 'ENCERRADA');
  if (!closed.length) return null;
  return closed.reduce((s, c) => s + c.tickets, 0) / closed.length;
}

export function fmtMinutes(m: number | null): string {
  if (m === null) return '—';
  if (m < 1) return '< 1 min';
  if (m < 60) return `${Math.round(m)} min`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h} h ${Math.round(m % 60)} min` : `${Math.round(h / 24)} dias`;
}

export const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(1)}%` : '—');
export const ageLabel = (a: string) => AGE_GROUP[a] ?? a;
export const shiftLabel = (s: string) => SHIFT[s] ?? s;
