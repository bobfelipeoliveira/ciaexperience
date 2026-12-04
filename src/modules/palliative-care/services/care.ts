/**
 * Acesso a dados do CIA CARE. Toda autorização é feita no banco (RLS +
 * capacidades). Nada daqui é gravado em localStorage ou arquivos públicos.
 */
import { supabase, fetchAll } from '../../../core/supabase';
import type { EpisodeStatus, TaskStatus } from '../domain/labels';

export interface Patient {
  id: string; full_name: string; social_name: string | null; birth_date: string | null; external_id: string | null;
  health_plan: string | null; care_modality: string | null; address_raw: string | null; neighborhood: string | null;
  city: string | null; state: string | null; cep: string | null; is_demo: boolean; archived_at: string | null; created_at: string;
}
export interface Episode {
  id: string; patient_id: string; status: EpisodeStatus; included_at: string; inclusion_reason: string | null;
  care_goals: string | null; goals_validated_name: string | null; goals_validated_at: string | null;
  last_visit_at: string | null; next_visit_at: string | null; closed_at: string | null; closure_reason: string | null; closure_notes: string | null;
}
export interface PatientRow extends Patient { episode: Episode | null; open_tasks: number; overdue_tasks: number }
export interface CareEvent {
  id: string; patient_id: string; occurred_at: string; category: string; title: string; description: string | null;
  original_text: string | null; clinical: boolean; source: string; corrects_id: string | null; author_name: string | null;
}
export interface CareTask {
  id: string; title: string; description: string | null; patient_id: string | null; category: string; assignee_id: string | null;
  assignee_name: string | null; due_date: string | null; priority: string; status: TaskStatus; created_by: string | null;
  created_by_name: string | null; completed_at: string | null; completed_by_name: string | null; created_at: string; updated_at: string;
  patients?: { full_name: string } | null;
}
export interface TeamMember { id: string; patient_id: string; user_id: string | null; name: string; role_label: string; is_reference: boolean; active: boolean; notes: string | null }
export interface CareContact {
  id: string; patient_id: string; name: string; relationship: string | null; phone: string | null; whatsapp: string | null;
  preferred_channel: string | null; best_times: string | null; is_primary: boolean; consent_status: 'PENDENTE' | 'AUTORIZADO' | 'REVOGADO';
  consent_at: string | null; consent_source: string | null; revoked_at: string | null; notes: string | null;
}
export type Dashboard = Record<string, number> & { periodo?: { de: string; ate: string } };

const OPEN = '(CONCLUIDA,CANCELADA)';

export async function loadPatients(): Promise<PatientRow[]> {
  const [patients, episodes, tasks] = await Promise.all([
    fetchAll<Patient>((a, b) => supabase.from('patients').select('id,full_name,social_name,birth_date,external_id,health_plan,care_modality,address_raw,neighborhood,city,state,cep,is_demo,archived_at,created_at').is('archived_at', null).order('full_name').range(a, b)),
    fetchAll<Episode>((a, b) => supabase.from('care_episodes').select('*').order('included_at', { ascending: false }).range(a, b)),
    fetchAll<{ patient_id: string | null; due_date: string | null }>((a, b) => supabase.from('care_tasks').select('patient_id,due_date').not('status', 'in', OPEN).range(a, b)),
  ]);
  const epBy = new Map<string, Episode>();
  for (const e of episodes) if (!epBy.has(e.patient_id) || e.status !== 'ENCERRADO') epBy.set(e.patient_id, e);
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
  const open = new Map<string, number>(); const overdue = new Map<string, number>();
  for (const t of tasks) {
    if (!t.patient_id) continue;
    open.set(t.patient_id, (open.get(t.patient_id) ?? 0) + 1);
    if (t.due_date && t.due_date < today) overdue.set(t.patient_id, (overdue.get(t.patient_id) ?? 0) + 1);
  }
  return patients.map((p) => ({ ...p, episode: epBy.get(p.id) ?? null, open_tasks: open.get(p.id) ?? 0, overdue_tasks: overdue.get(p.id) ?? 0 }));
}

export async function loadDashboard(): Promise<Dashboard> {
  const { data, error } = await supabase.rpc('care_dashboard');
  if (error) throw error;
  return data as Dashboard;
}

export async function findDuplicates(name: string, birth?: string, external?: string) {
  const { data, error } = await supabase.rpc('care_find_duplicates', { p_name: name, p_birth: birth || null, p_external: external || null });
  if (error) throw error;
  return (data ?? []) as { id: string; full_name: string; birth_date: string | null; external_id: string | null; health_plan: string | null; match: string }[];
}

export async function createPatient(p: Record<string, unknown>): Promise<string> {
  const { data, error } = await supabase.rpc('care_create_patient', { p });
  if (error) throw error;
  return data as string;
}

export async function loadPatient(id: string) {
  const [p, ep, ev, team, contacts, tasks] = await Promise.all([
    supabase.from('patients').select('*').eq('id', id).maybeSingle(),
    supabase.from('care_episodes').select('*').eq('patient_id', id).order('included_at', { ascending: false }),
    supabase.from('care_events').select('*').eq('patient_id', id).order('occurred_at', { ascending: false }).limit(500),
    supabase.from('care_team_members').select('*').eq('patient_id', id).order('is_reference', { ascending: false }),
    supabase.from('care_contacts').select('*').eq('patient_id', id).order('is_primary', { ascending: false }),
    supabase.from('care_tasks').select('*').eq('patient_id', id).order('due_date', { ascending: true, nullsFirst: false }),
  ]);
  for (const r of [p, ep, ev, team, contacts, tasks]) if (r.error) throw r.error;
  return {
    patient: p.data as (Patient & Record<string, unknown>) | null,
    episodes: (ep.data ?? []) as Episode[],
    events: (ev.data ?? []) as CareEvent[],
    team: (team.data ?? []) as TeamMember[],
    contacts: (contacts.data ?? []) as CareContact[],
    tasks: (tasks.data ?? []) as CareTask[],
  };
}

export async function updatePatient(id: string, patch: Record<string, unknown>) {
  const { error } = await supabase.from('patients').update(patch).eq('id', id);
  if (error) throw error;
}
export async function updateEpisode(id: string, patch: Record<string, unknown>) {
  const { error } = await supabase.from('care_episodes').update(patch).eq('id', id);
  if (error) throw error;
}
export async function closeEpisode(id: string, reason: string, notes: string) {
  const { error } = await supabase.rpc('care_close_episode', { p_episode: id, p_reason: reason, p_notes: notes || null });
  if (error) throw error;
}
export async function addEvent(e: Partial<CareEvent> & { patient_id: string; category: string; title: string }) {
  const { error } = await supabase.from('care_events').insert(e);
  if (error) throw error;
}
export async function addTeamMember(m: Partial<TeamMember> & { patient_id: string; name: string; role_label: string }) {
  const { error } = await supabase.from('care_team_members').insert(m);
  if (error) throw error;
}
export async function setTeamMemberActive(id: string, active: boolean) {
  const { error } = await supabase.from('care_team_members').update({ active }).eq('id', id);
  if (error) throw error;
}
export async function saveContact(c: Partial<CareContact> & { patient_id: string }) {
  const { id, ...rest } = c;
  const q = id ? supabase.from('care_contacts').update(rest).eq('id', id) : supabase.from('care_contacts').insert(rest);
  const { error } = await q;
  if (error) throw error;
}

export async function loadTasks(): Promise<CareTask[]> {
  return fetchAll<CareTask>((a, b) => supabase.from('care_tasks').select('*, patients(full_name)').order('due_date', { ascending: true, nullsFirst: false }).range(a, b));
}
export async function saveTask(t: Partial<CareTask>) {
  const { id, patients: _ignored, ...rest } = t;
  void _ignored;
  const q = id ? supabase.from('care_tasks').update(rest).eq('id', id) : supabase.from('care_tasks').insert(rest);
  const { error } = await q;
  if (error) throw error;
}
export async function loadComments(taskId: string) {
  const { data, error } = await supabase.from('care_task_comments').select('*').eq('task_id', taskId).order('created_at');
  if (error) throw error;
  return (data ?? []) as { id: string; body: string; author_name: string | null; created_at: string; mentions: string[] }[];
}
export async function addComment(taskId: string, body: string, mentions: string[]) {
  const { error } = await supabase.from('care_task_comments').insert({ task_id: taskId, body, mentions });
  if (error) throw error;
}

/** Profissionais aprovados (para responsável/menções). Usa a função já existente list_staff. */
export async function loadStaff(): Promise<{ id: string; full_name: string }[]> {
  const { data, error } = await supabase.rpc('list_staff', { p_module: 'palliative_care' });
  if (error) return [];
  return ((data ?? []) as { id: string; full_name: string; roles: string[] }[]).filter((s) => s.roles.some((r) => r !== 'admin'));
}
