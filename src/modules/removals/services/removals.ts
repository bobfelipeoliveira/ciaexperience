/** Gestão de Remoções — acesso ao banco SOMENTE por funções com permissão (removals.*). */
import { supabase } from '../../../core/supabase';
import type { Forecast, Removal, ReportRow } from '../domain/removals';

const LIST_COLS = 'id,code,conversation_id,ticket_id,patient_id,patient_name,payment_responsibility,health_plan,provider,ambulance_type,removal_type,direction,scheduled_at,origin,origin_city,destination,notes,requester_name,requested_at,accepted_at,first_forecast_at,current_forecast_at,forecast_count,arrived_at,completed_at,status,outcome,outcome_note,shift,entry_mode,fill_seconds,is_demo,created_at,created_by_name';

export async function listRemovals(opts: { open?: boolean; days?: number } = {}): Promise<Removal[]> {
  let q = supabase.from('rm_removals').select(LIST_COLS).is('deleted_at', null).order('requested_at', { ascending: false }).limit(500);
  if (opts.open) q = q.in('status', ['SOLICITADA', 'ACEITA', 'A_CAMINHO', 'NO_LOCAL']);
  if (opts.days) q = q.gte('requested_at', new Date(Date.now() - opts.days * 86400e3).toISOString());
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []) as unknown as Removal[];
}

export interface RemovalEvent { id: number; action: string; detail: Record<string, unknown>; actor_name: string | null; at: string }
export async function getRemoval(id: string): Promise<{ removal: Removal & { source_text: string | null }; forecasts: Forecast[]; events: RemovalEvent[] }> {
  const [r, f, e] = await Promise.all([
    supabase.from('rm_removals').select(`${LIST_COLS},source_text`).eq('id', id).is('deleted_at', null).single(),
    supabase.from('rm_forecasts').select('seq,forecast_at,informed_minutes,informed_at,informed_name,justification').eq('removal_id', id).order('seq'),
    supabase.from('rm_events').select('id,action,detail,actor_name,at').eq('removal_id', id).order('at', { ascending: false }).limit(200),
  ]);
  if (r.error) throw r.error;
  if (f.error) throw f.error;
  if (e.error) throw e.error;
  return { removal: r.data as unknown as Removal & { source_text: string | null }, forecasts: (f.data ?? []) as Forecast[], events: (e.data ?? []) as RemovalEvent[] };
}

export async function saveRemoval(p: Record<string, unknown>): Promise<Removal> {
  const { data, error } = await supabase.rpc('rm_save', { p });
  if (error) throw error;
  return data as Removal;
}
export async function findDuplicates(patientId: string | null, name: string, when: string | null, exclude?: string) {
  const { data, error } = await supabase.rpc('rm_duplicates', { p_patient: patientId, p_name: name, p_when: when, p_exclude: exclude ?? null });
  if (error) throw error;
  return (data ?? []) as { id: string; code: string; patient_name: string; requested_at: string; scheduled_at: string | null; status: string }[];
}
export async function addForecast(id: string, minutes: number | null, at: string | null, justification: string | null) {
  const { error } = await supabase.rpc('rm_add_forecast', { p_id: id, p_minutes: minutes, p_at: at, p_justification: justification });
  if (error) throw error;
}
export async function setStatus(id: string, status: string, at: string | null, outcome: string | null, note: string | null) {
  const { error } = await supabase.rpc('rm_set_status', { p_id: id, p_status: status, p_at: at, p_outcome: outcome, p_note: note });
  if (error) throw error;
}
export async function setTime(id: string, field: 'accepted_at' | 'arrived_at' | 'completed_at', at: string, reason: string) {
  const { error } = await supabase.rpc('rm_set_time', { p_id: id, p_field: field, p_at: at, p_reason: reason });
  if (error) throw error;
}
export async function linkRemoval(id: string, conv: string | null, ticket: string | null) {
  const { error } = await supabase.rpc('rm_link', { p_id: id, p_conv: conv, p_ticket: ticket });
  if (error) throw error;
}
export async function deleteRemoval(id: string, reason: string) {
  const { error } = await supabase.rpc('rm_delete', { p_id: id, p_reason: reason });
  if (error) throw error;
}
export async function logEmailCopied(id: string) { await supabase.rpc('rm_log_email', { p_id: id }); }

export async function removalReport(from: string, to: string): Promise<ReportRow[]> {
  const { data, error } = await supabase.rpc('rm_report', { p_from: from, p_to: to });
  if (error) throw error;
  return (data ?? []) as ReportRow[];
}

/** Atendimentos recentes para vincular (somente quem também tem acesso à Central de Atendimento). */
export async function recentConversations(patientId: string | null): Promise<{ id: string; code: string; opened_at: string; requester_name: string | null }[]> {
  let q = supabase.from('cx_conversations').select('id,code,opened_at,requester_name').order('opened_at', { ascending: false }).limit(20);
  if (patientId) q = q.eq('patient_id', patientId);
  const { data, error } = await q;
  if (error) return [];
  return (data ?? []) as { id: string; code: string; opened_at: string; requester_name: string | null }[];
}
