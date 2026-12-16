/** CIA CONNECT — tabulação, tickets, pendências e classificações (somente funções do banco com permissão). */
import { supabase } from '../../../core/supabase';
import { OPEN_STATUSES, type ClassNode, type Phrase, type TicketDraft } from '../domain/tabulation';
import type { ConversationRow, TicketRow } from '../domain/reports';
import type { InboxRow } from './connect';
import { loadInbox } from './connect';
import { logEntry } from '../../../core/import/SmartImport';

export interface CxInboxRow extends InboxRow {
  conversation_id: string | null;
  conversation_code: string | null;
  opened_at: string | null;
  waiting_since: string | null;
  tickets: number;
  open_tickets: number;
  patient_name: string | null;
  /** Gestão do atendimento (migração 012/013; opcionais para compatibilidade) */
  queue_sector_id?: string | null;
  queue_name?: string | null;
  assigned_to?: string | null;
  assigned_name?: string | null;
  priority?: string | null;
  recent_contacts?: number | null;
}

export interface Conversation {
  id: string; code: string; channel: string; contact_key: string | null; phone: string | null; requester_name: string | null;
  requester_relation: string | null; patient_id: string | null; patient_name_free: string | null; status: 'ABERTA' | 'ENCERRADA';
  opened_at: string; closed_at: string | null; closed_by_name: string | null; no_ticket_reason: string | null; close_note: string | null; is_demo: boolean;
}
export interface PatientSuggestion { patient_id: string; full_name: string; age_group: string; contact_name: string | null; relationship: string | null }
export interface ConversationInfo {
  conversation: Conversation | null; patient_name: string | null; patient_age_group: string | null; suggestions: PatientSuggestion[];
  metrics: { msgs_in: number; msgs_out: number; first_response_at: string | null } | null;
}

export interface Ticket {
  id: string; code: string; conversation_id: string; channel: string; patient_id: string | null; patient_name: string | null;
  patient_registered: boolean; age_group: string; requester_name: string | null; requester_relation: string | null; phone: string | null;
  category_id: string; reason_id: string; subcategory_id: string | null; detail_id: string | null; outcome_id: string | null;
  category_label: string; reason_label: string; subcategory_label: string | null; detail_label: string | null; outcome_label: string | null;
  description: string | null; observation: string | null; sector_id: string | null; sector_name: string | null; priority: string;
  status: string; sla_due_at: string | null; out_of_scope: boolean; out_of_scope_sector_id: string | null; out_of_scope_sector: string | null;
  item: string | null; quantity: number | null; specialty: string | null; call_kind: string | null; followup_due_at: string | null;
  followup_assignee_id: string | null; followup_assignee: string | null; followup_done_at: string | null; related_ticket_id: string | null;
  external_ref: string | null; orbita_protocol: string | null; orbita_registered_at: string | null; orbita_registered_name: string | null;
  shift: string; registered_during: boolean; resolved_at: string | null; deleted_at: string | null; is_demo: boolean;
  created_at: string; created_by: string | null; created_by_name: string | null; updated_at: string;
}

export interface QuickReply { id: string; script_group: string; category_id: string | null; title: string; body: string; sort_order: number; active: boolean; needs_validation: boolean }
export interface Sector { id: string; name: string; active: boolean }
export interface WaitingItem { conversation_id: string; code: string; contact_key: string; requester_name: string | null; waiting_since: string; minutes: number; escalated: boolean; sla_breached?: boolean }
export interface Alerts {
  config: { sem_resposta_min?: number; escalar_min?: number; repetir_som_seg?: number; sla_resposta_min?: number };
  waiting: WaitingItem[]; msg_sla_overdue?: number; sla_overdue: number; followups_overdue: number; my_followups_overdue: number; open_tickets: number; supervisor: boolean; now: string;
}

const isMissingFn = (e: unknown) => {
  const x = e as { code?: string; message?: string };
  return x?.code === 'PGRST202' || x?.code === '42883' || /Could not find the function/i.test(x?.message ?? '');
};

/** Caixa com dados do atendimento. Se a migração 012 ainda não foi aplicada, cai na caixa original (o WhatsApp continua funcionando). */
export async function loadCxInbox(): Promise<{ rows: CxInboxRow[]; tabulation: boolean }> {
  const { data, error } = await supabase.rpc('cx_inbox');
  if (!error) return { rows: (data ?? []) as CxInboxRow[], tabulation: true };
  if (!isMissingFn(error)) throw error;
  const base = await loadInbox();
  return { rows: base.map((r) => ({ ...r, conversation_id: null, conversation_code: null, opened_at: null, waiting_since: null, tickets: 0, open_tickets: 0, patient_name: null })), tabulation: false };
}

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw error;
  return data as T;
}

export const conversationFor = (contactKey: string) => rpc<ConversationInfo>('cx_conversation_for', { p_contact_key: contactKey });
export const newConversation = (channel: string, phone: string, requester: string) =>
  rpc<Conversation>('cx_conversation_new', { p_channel: channel, p_phone: phone, p_requester: requester });
export const searchPatients = (q: string) =>
  rpc<{ id: string; full_name: string; external_id: string | null; age_group: string; birth_year: number | null }[]>('cx_patient_search', { p_q: q });
export const setConversationPatient = (conv: string, patientId: string | null, nameFree: string | null, requester: string, relation: string) =>
  rpc<void>('cx_conversation_set_patient', { p_conv: conv, p_patient: patientId, p_name_free: nameFree, p_requester: requester, p_relation: relation });
export const closeConversation = (conv: string, noTicketReason: string | null, note: string | null) =>
  rpc<{ tickets: number; pendentes: number }>('cx_conversation_close', { p_conv: conv, p_no_ticket_reason: noTicketReason, p_note: note });
export const reopenConversation = (conv: string, reason: string) => rpc<void>('cx_conversation_reopen', { p_conv: conv, p_reason: reason });
export const loadAlerts = () => rpc<Alerts>('cx_alerts');
export const loadTeam = () => rpc<{ id: string; full_name: string }[]>('cx_team');
export const setTicketStatus = (id: string, status: string, note?: string) => rpc<void>('cx_ticket_set_status', { p_id: id, p_status: status, p_note: note ?? null });
export const setOrbita = (id: string, protocol: string | null) => rpc<void>('cx_ticket_set_orbita', { p_id: id, p_protocol: protocol });
export const deleteTicket = (id: string, reason: string) => rpc<void>('cx_ticket_delete', { p_id: id, p_reason: reason });
export const followupDone = (id: string, note?: string) => rpc<void>('cx_ticket_followup_done', { p_id: id, p_note: note ?? null });
export const patientTickets = (patient: string) => rpc<Ticket[]>('cx_patient_tickets', { p_patient: patient });
export const reportTickets = (from: string, to: string) => rpc<TicketRow[]>('cx_report_tickets', { p_from: from, p_to: to });
export const reportConversations = (from: string, to: string) => rpc<ConversationRow[]>('cx_report_conversations', { p_from: from, p_to: to });

export function draftToPayload(d: TicketDraft, conversationId: string, description: string) {
  const local = d.followup_due_at ? new Date(d.followup_due_at) : null;
  return {
    id: d.id ?? null, client_ref: d.client_ref, conversation_id: conversationId,
    category_id: d.category_id, reason_id: d.reason_id, subcategory_id: d.subcategory_id, detail_id: d.detail_id, outcome_id: d.outcome_id,
    status: d.status, patient_id: d.patient_id, patient_name: d.patient_id ? null : d.patient_name,
    requester_name: d.requester_name, requester_relation: d.requester_relation, phone: d.phone,
    description, observation: d.observation, out_of_scope: d.out_of_scope, out_of_scope_sector_id: d.out_of_scope_sector_id,
    item: d.item, quantity: d.quantity ? d.quantity.replace(',', '.') : null, specialty: d.specialty, call_kind: d.call_kind,
    followup_due_at: local && !Number.isNaN(local.getTime()) ? local.toISOString() : null, followup_assignee_id: d.followup_assignee_id,
    related_ticket_id: d.related_ticket_id, external_ref: d.external_ref, priority: d.priority, registered_during: d.registered_during,
  };
}
export const saveTicket = (payload: ReturnType<typeof draftToPayload>) => rpc<Ticket & { existing?: boolean }>('cx_ticket_save', { p: payload });

/** Depois de registrar um ticket NOVO: indicador manual × importação e (se houver) o texto original colado. Nunca bloqueia o registro. */
export async function afterTicketSaved(d: TicketDraft, t: Ticket & { existing?: boolean }) {
  if (d.id || t.existing) return;
  const mode = d.entry_mode ?? 'MANUAL';
  const secs = d.started_at ? Math.min(86400, Math.round((Date.now() - d.started_at) / 1000)) : 0;
  await logEntry('TICKET', t.id, mode, secs, d.import_detected, d.import_missing);
  if (mode === 'IMPORTACAO' && d.source_text) {
    try { await rpc<void>('cx_ticket_set_source', { p_id: t.id, p_text: d.source_text }); } catch { /* opcional */ }
  }
}

/* Leituras diretas (RLS: connect.view) */
export async function loadCatalog(): Promise<{ nodes: ClassNode[]; replies: QuickReply[]; phrases: Phrase[]; sectors: Sector[] }> {
  const [n, r, p, s] = await Promise.all([
    supabase.from('cx_classifications').select('*').order('sort_order'),
    supabase.from('cx_quick_replies').select('*').order('sort_order'),
    supabase.from('cx_forbidden_phrases').select('*').order('phrase'),
    supabase.from('sectors').select('id, name, active').order('name'),
  ]);
  for (const x of [n, r, p, s]) if (x.error) throw x.error;
  return { nodes: (n.data ?? []) as ClassNode[], replies: (r.data ?? []) as QuickReply[], phrases: (p.data ?? []) as Phrase[], sectors: (s.data ?? []) as Sector[] };
}

export async function ticketsOfConversation(conv: string): Promise<Ticket[]> {
  const { data, error } = await supabase.from('cx_tickets').select('*').eq('conversation_id', conv).is('deleted_at', null).order('created_at');
  if (error) throw error;
  return (data ?? []) as Ticket[];
}

export async function loadTicket(id: string): Promise<Ticket | null> {
  const { data, error } = await supabase.from('cx_tickets').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return data as Ticket | null;
}

export async function loadConversation(id: string): Promise<Conversation | null> {
  const { data, error } = await supabase.from('cx_conversations').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return data as Conversation | null;
}

export async function ticketHistory(id: string) {
  const { data, error } = await supabase.from('cx_ticket_events').select('id, action, detail, actor_name, at').eq('ticket_id', id).order('at');
  if (error) throw error;
  return (data ?? []) as { id: number; action: string; detail: Record<string, unknown>; actor_name: string | null; at: string }[];
}

/** Central de acompanhamento: tickets em aberto (inclusive de atendimentos encerrados) + últimos resolvidos. */
export async function loadTicketBoard(opts: { open: boolean; days?: number }): Promise<(Ticket & { cx_conversations: { code: string; contact_key: string | null; status: string } | null })[]> {
  let q = supabase.from('cx_tickets').select('*, cx_conversations(code, contact_key, status)').is('deleted_at', null).order('created_at', { ascending: false }).limit(500);
  if (opts.open) q = q.in('status', OPEN_STATUSES);
  else q = q.gte('created_at', new Date(Date.now() - (opts.days ?? 30) * 86400000).toISOString());
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []) as never;
}

/** Atendimentos telefônicos/presenciais ainda abertos (para continuar ou encerrar). */
export async function loadOpenOffline(): Promise<Conversation[]> {
  const { data, error } = await supabase.from('cx_conversations').select('*').neq('channel', 'WHATSAPP').eq('status', 'ABERTA').order('opened_at').limit(50);
  if (error) throw error;
  return (data ?? []) as Conversation[];
}

/* Administração (connect.manage) */
export const adminNodeSave = (p: Partial<ClassNode> & { id?: string | null }) => rpc<ClassNode>('cx_admin_node_save', { p });
export const adminNodeActive = (id: string, active: boolean) => rpc<void>('cx_admin_node_active', { p_id: id, p_active: active });
export const adminNodeMove = (id: string, dir: number) => rpc<void>('cx_admin_node_move', { p_id: id, p_dir: dir });
export const adminNodeDelete = (id: string) => rpc<void>('cx_admin_node_delete', { p_id: id });
export const adminReplySave = (p: Partial<QuickReply>) => rpc<void>('cx_admin_reply_save', { p });
export const adminPhraseSave = (p: Partial<Phrase>) => rpc<void>('cx_admin_phrase_save', { p });
export const adminSectorSave = (name: string) => rpc<string>('cx_admin_sector_save', { p_name: name });
