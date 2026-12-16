/** Gestão do atendimento (fila, responsável, transferência, prioridade, notas internas) e acionamentos. */
import { supabase } from '../../../core/supabase';
import type { DispatchKind, DispatchStatus } from '../domain/importers';

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw error;
  return data as T;
}

export const assignConversation = (conv: string, user?: string | null) => rpc<void>('cx_conversation_assign', { p_conv: conv, p_user: user ?? null });
export const releaseConversation = (conv: string) => rpc<void>('cx_conversation_release', { p_conv: conv });
export const transferConversation = (conv: string, sector: string, note: string) => rpc<void>('cx_conversation_transfer', { p_conv: conv, p_sector: sector, p_note: note });
export const setConversationPriority = (conv: string, priority: string) => rpc<void>('cx_conversation_set_priority', { p_conv: conv, p_priority: priority });
export const addConversationNote = (conv: string, body: string) => rpc<void>('cx_conversation_note_add', { p_conv: conv, p_body: body });

export interface ConversationNote { id: string; body: string; author_name: string | null; created_at: string }
export async function listNotes(conv: string): Promise<ConversationNote[]> {
  const { data, error } = await supabase.from('cx_conversation_notes').select('id,body,author_name,created_at').eq('conversation_id', conv).order('created_at', { ascending: false }).limit(100);
  if (error) throw error;
  return (data ?? []) as ConversationNote[];
}

export interface ConversationState { id: string; queue_sector_id: string | null; assigned_to: string | null; assigned_name: string | null; assigned_at: string | null; priority: string }
export async function conversationState(conv: string): Promise<ConversationState | null> {
  const { data, error } = await supabase.from('cx_conversations').select('id,queue_sector_id,assigned_to,assigned_name,assigned_at,priority').eq('id', conv).maybeSingle();
  if (error) throw error;
  return data as ConversationState | null;
}

export interface Dispatch {
  id: string; code: string; conversation_id: string | null; ticket_id: string | null; patient_id: string | null; patient_name: string | null;
  kind: DispatchKind; responsible: string | null; reason: string | null; triggered_at: string; forecast_at: string | null; returned_at: string | null;
  done_at: string | null; status: DispatchStatus; note: string | null; shift: string | null; entry_mode: 'MANUAL' | 'IMPORTACAO';
  fill_seconds: number | null; is_demo: boolean; created_at: string; created_by: string | null; created_by_name: string | null;
}
const D_COLS = 'id,code,conversation_id,ticket_id,patient_id,patient_name,kind,responsible,reason,triggered_at,forecast_at,returned_at,done_at,status,note,shift,entry_mode,fill_seconds,is_demo,created_at,created_by,created_by_name';

export async function listDispatches(conv: string): Promise<Dispatch[]> {
  const { data, error } = await supabase.from('cx_dispatches').select(D_COLS).eq('conversation_id', conv).is('deleted_at', null).order('triggered_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as Dispatch[];
}
export async function openDispatches(): Promise<Dispatch[]> {
  const { data, error } = await supabase.from('cx_dispatches').select(D_COLS).is('deleted_at', null)
    .in('status', ['ACIONADO', 'AGUARDANDO_RETORNO', 'EM_ANDAMENTO']).order('triggered_at', { ascending: true }).limit(300);
  if (error) throw error;
  return (data ?? []) as Dispatch[];
}
export interface DispatchEvent { id: number; action: string; detail: Record<string, unknown>; actor_name: string | null; at: string }
export async function dispatchEvents(id: string): Promise<DispatchEvent[]> {
  const { data, error } = await supabase.from('cx_dispatch_events').select('id,action,detail,actor_name,at').eq('dispatch_id', id).order('at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as DispatchEvent[];
}
export const saveDispatch = (p: Record<string, unknown>) => rpc<Dispatch>('cx_dispatch_save', { p });
export const deleteDispatch = (id: string, reason: string) => rpc<void>('cx_dispatch_delete', { p_id: id, p_reason: reason });
export const reportDispatches = (from: string, to: string) => rpc<Dispatch[]>('cx_report_dispatches', { p_from: from, p_to: to });

export interface EntryLog { id: number; service: string; record_id: string | null; entry_mode: 'MANUAL' | 'IMPORTACAO'; fill_seconds: number; fields_detected: number | null; fields_missing: number | null; user_name: string | null; created_at: string }
export const entryReport = (from: string, to: string) => rpc<EntryLog[]>('app_entry_report', { p_from: from, p_to: to });

export const patientJourney = (patient: string) => rpc<Record<string, unknown>>('patient_journey', { p_patient: patient });
export const patientLookup = (q: string) => rpc<{ id: string; full_name: string; external_id: string | null; birth_year: number | null; health_plan: string | null; city: string | null }[]>('patient_lookup', { p_q: q });
