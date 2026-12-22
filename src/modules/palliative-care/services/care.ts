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
  visit_frequency?: string | null; care_situation?: string | null; referral_source?: string | null;
  eligibility?: string | null; eligibility_at?: string | null; eligibility_by_name?: string | null; eligibility_notes?: string | null;
  assistance_status?: string | null;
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

/* ============================ Documentos ============================ */
export interface CareDocument {
  id: string; patient_id: string; storage_path: string; file_name: string; mime_type: string; size_bytes: number; category: string;
  clinical: boolean; version: number; replaces_id: string | null; uploaded_by_name: string | null; uploaded_at: string; extraction_method: string | null;
}
/** Envia ao bucket PRIVADO e registra. O caminho começa pelo id do paciente (exigido pelas políticas). */
export async function uploadDocument(patientId: string, file: File, mime: string, opts: { category?: string; clinical?: boolean; extracted_text?: string; extraction_method?: string; replaces_id?: string | null; version?: number }) {
  const safe = file.name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9._-]+/g, '_').slice(-80);
  const path = `${patientId}/${crypto.randomUUID()}-${safe}`;
  const up = await supabase.storage.from('care-documents').upload(path, file, { contentType: mime, upsert: false });
  if (up.error) throw up.error;
  const { data, error } = await supabase.from('care_documents').insert({
    patient_id: patientId, storage_path: path, file_name: file.name.slice(0, 200), mime_type: mime, size_bytes: file.size,
    category: opts.category ?? 'OUTRO', clinical: !!opts.clinical, extracted_text: opts.extracted_text?.slice(0, 200000) || null,
    extraction_method: opts.extraction_method ?? null, replaces_id: opts.replaces_id ?? null, version: opts.version ?? 1,
  }).select('id').single();
  if (error) { await supabase.storage.from('care-documents').remove([path]); throw error; }
  return data.id as string;
}
export async function loadDocuments(patientId: string): Promise<CareDocument[]> {
  const { data, error } = await supabase.from('care_documents').select('id,patient_id,storage_path,file_name,mime_type,size_bytes,category,clinical,version,replaces_id,uploaded_by_name,uploaded_at,extraction_method').eq('patient_id', patientId).order('uploaded_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as CareDocument[];
}
/** Link temporário (60 s). Nunca gera link público. */
export async function openDocument(path: string) {
  const { data, error } = await supabase.storage.from('care-documents').createSignedUrl(path, 60);
  if (error) throw error;
  window.open(data.signedUrl, '_blank', 'noopener');
}

/* ============================ Validação clínica ============================ */
export async function validateEvent(id: string, notes?: string) {
  const { error } = await supabase.rpc('care_validate_event', { p_event: id, p_notes: notes ?? null });
  if (error) throw error;
}
export async function loadValidations(eventIds: string[]) {
  if (!eventIds.length) return new Map<string, { validated_name: string | null; validated_at: string }>();
  const { data } = await supabase.from('care_event_validations').select('event_id,validated_name,validated_at').in('event_id', eventIds);
  return new Map((data ?? []).map((v) => [v.event_id as string, v as { validated_name: string | null; validated_at: string }]));
}
export async function loadAttentionExtra(): Promise<Record<string, number>> {
  const { data, error } = await supabase.rpc('care_attention_extra');
  if (error) return {};
  return data as Record<string, number>;
}
export async function addEventReturning(e: Record<string, unknown>): Promise<string> {
  const { data, error } = await supabase.from('care_events').insert(e).select('id').single();
  if (error) throw error;
  return data.id as string;
}

/* ============================ CIA SYNC ============================ */
export interface SyncSource {
  id: string; name: string; kind: 'GOOGLE_SHEETS' | 'ARQUIVO'; spreadsheet_id: string | null; sheet_range: string | null; header_row: number;
  key_columns: string[]; mapping: Record<string, string>; active: boolean; frequency_hours: number; review_updates: boolean;
  last_run_at: string | null; next_run_at: string | null; stopped_at: string | null;
  one_shot?: boolean; legacy_source_id?: string | null;
}
export interface SyncRun {
  id: string; source_id: string; trigger_kind: string; status: string; started_at: string; finished_at: string | null; rows_read: number;
  identified: number; created: number; updated: number; unchanged: number; ignored: number; duplicates: number; conflicts: number; errors: number; missing: number; error_message: string | null; legacy_skipped?: number;
}
export interface SyncChange {
  id: string; run_id: string; source_key: string | null; row_number: number | null; patient_id: string | null; kind: string; field: string | null;
  sheet_value: string | null; system_value: string | null; base_value: string | null; row_data: Record<string, string> | null; status: string; message: string | null;
  decided_by_name: string | null; decided_at: string | null; created_at: string;
}
export async function loadSyncSources(): Promise<SyncSource[]> {
  const { data, error } = await supabase.from('care_sync_sources').select('*').order('created_at');
  if (error) throw error;
  return (data ?? []) as SyncSource[];
}
export async function saveSyncSource(s: Partial<SyncSource>) {
  const { id, last_run_at: _a, next_run_at: _b, stopped_at: _c, ...rest } = s; void _a; void _b; void _c;
  const q = id ? supabase.from('care_sync_sources').update(rest).eq('id', id).select('id').single() : supabase.from('care_sync_sources').insert(rest).select('id').single();
  const { data, error } = await q;
  if (error) throw error;
  return data.id as string;
}
export async function loadSyncRuns(limit = 50): Promise<SyncRun[]> {
  const { data, error } = await supabase.from('care_sync_runs').select('*').order('started_at', { ascending: false }).limit(limit);
  if (error) throw error;
  return (data ?? []) as SyncRun[];
}
export async function loadSyncChanges(filter: { runId?: string; pendingOnly?: boolean; kind?: string }): Promise<SyncChange[]> {
  let q = supabase.from('care_sync_changes').select('*').order('created_at', { ascending: false }).limit(1000);
  if (filter.runId) q = q.eq('run_id', filter.runId);
  if (filter.pendingOnly) q = q.eq('status', 'PENDENTE_REVISAO');
  if (filter.kind) q = q.eq('kind', filter.kind);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []) as SyncChange[];
}
export type SyncRow = { row: number; values: Record<string, string> };
export async function ingestRows(sourceId: string, rows: SyncRow[], dryRun: boolean) {
  const { data, error } = await supabase.rpc('care_sync_ingest', { p_source: sourceId, p_trigger: 'ARQUIVO', p_rows: rows, p_dry_run: dryRun });
  if (error) throw error;
  return data as { run_id?: string; previa: boolean; contagens: Record<string, number>; alteracoes?: { linha: number; chave: string; tipo: string; campo: string | null; planilha: string | null; sistema: string | null; mensagem: string | null }[] };
}
/** Execução manual/prévia do robô (Edge Function). */
export async function runSheetSync(sourceId: string, dryRun: boolean) {
  const { data, error } = await supabase.functions.invoke('cia-sync', { body: { source_id: sourceId, dry_run: dryRun } });
  if (error) throw error;
  return data as { ok: boolean; results?: { source: string; error?: string; contagens?: Record<string, number>; alteracoes?: unknown[] }[]; error?: string };
}
export async function decideChange(id: string, approve: boolean, linkPatient?: string | null) {
  const { error } = await supabase.rpc('care_sync_decide', { p_change: id, p_approve: approve, p_link_patient: linkPatient ?? null });
  if (error) throw error;
}
export async function revertRun(id: string) {
  const { data, error } = await supabase.rpc('care_sync_revert', { p_run: id });
  if (error) throw error;
  return data as { revertidos: number; mantidos_por_terem_registros_novos: number };
}
export async function stopSource(id: string) {
  const { error } = await supabase.rpc('care_sync_stop', { p_source: id });
  if (error) throw error;
}

/* ------------------------------ Agenda médica (015) ------------------------------ */
export interface CareVisit {
  id: string; patient_id: string; kind: 'VISITA' | 'AVALIACAO'; scheduled_for: string; doctor_name: string | null;
  status: 'PREVISTA' | 'REALIZADA' | 'REAGENDADA' | 'CANCELADA'; done_at: string | null; rescheduled_to: string | null;
  notes: string | null; source: string; created_by_name: string | null; updated_by_name: string | null; created_at: string; updated_at: string;
}
export async function loadVisits(patientId?: string): Promise<CareVisit[]> {
  return fetchAll<CareVisit>((a, b) => {
    let q = supabase.from('care_visits').select('*');
    if (patientId) q = q.eq('patient_id', patientId);
    return q.order('scheduled_for', { ascending: true }).range(a, b);
  });
}
export async function createVisit(v: { patient_id: string; kind: string; scheduled_for: string; doctor_name?: string; notes?: string }): Promise<string> {
  const { data, error } = await supabase.rpc('care_visit_create', { p: v });
  if (error) throw error;
  return data as string;
}
export async function updateVisit(id: string, action: 'REALIZADA' | 'REAGENDAR' | 'CANCELAR' | 'EDITAR', opts: { date?: string | null; notes?: string | null; doctor?: string | null } = {}) {
  const { error } = await supabase.rpc('care_visit_update', { p_id: id, p_action: action, p_date: opts.date ?? null, p_notes: opts.notes ?? null, p_doctor: opts.doctor ?? null });
  if (error) throw error;
}
/** Médicos ativos da equipe de cada paciente (rota = não referência; paliativista = referência) */
export async function loadDoctors(): Promise<Map<string, { rota: string | null; paliativista: string | null }>> {
  const rows = await fetchAll<{ patient_id: string; name: string; is_reference: boolean }>((a, b) =>
    supabase.from('care_team_members').select('patient_id,name,is_reference').eq('active', true).eq('role_label', 'MEDICO').order('created_at', { ascending: false }).range(a, b));
  const out = new Map<string, { rota: string | null; paliativista: string | null }>();
  for (const r of rows) {
    const cur = out.get(r.patient_id) ?? { rota: null, paliativista: null };
    if (r.is_reference) cur.paliativista ??= r.name; else cur.rota ??= r.name;
    out.set(r.patient_id, cur);
  }
  return out;
}

/* ------------------------------ Dicionário de nomes (015) ------------------------------ */
export interface NameVariant { name: string; name_norm: string; uses: number; canonical: string | null }
export interface NameAlias { id: string; kind: 'MEDICO' | 'OPERADORA'; alias_norm: string; canonical: string; created_by_name: string | null; created_at: string }
export async function loadNameVariants(kind: 'MEDICO' | 'OPERADORA'): Promise<NameVariant[]> {
  const { data, error } = await supabase.rpc('care_name_variants', { p_kind: kind });
  if (error) throw error;
  return (data ?? []) as NameVariant[];
}
export async function loadAliases(): Promise<NameAlias[]> {
  const { data, error } = await supabase.from('care_name_aliases').select('*').order('canonical');
  if (error) throw error;
  return (data ?? []) as NameAlias[];
}
export async function saveAlias(kind: 'MEDICO' | 'OPERADORA', alias: string, canonical: string): Promise<number> {
  const { data, error } = await supabase.rpc('care_alias_save', { p_kind: kind, p_alias: alias, p_canonical: canonical });
  if (error) throw error;
  return (data as number) ?? 0;
}
export async function deleteAlias(id: string) {
  const { error } = await supabase.rpc('care_alias_delete', { p_id: id });
  if (error) throw error;
}
