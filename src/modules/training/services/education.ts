import { supabase } from '../../../core/supabase';
import type { Material, PatientContact, Share, ShareChannel } from '../domain/education';
import { storagePathFor } from '../domain/education';

const BUCKET = 'edu-videos';

export async function listMaterials(): Promise<Material[]> {
  const { data, error } = await supabase.from('edu_materials').select('*').order('series').order('episode', { nullsFirst: false }).order('title');
  if (error) throw error;
  return (data ?? []) as Material[];
}

export async function saveMaterial(p: Record<string, unknown>): Promise<string> {
  const { data, error } = await supabase.rpc('edu_save_material', { p });
  if (error) throw error;
  return data as string;
}

/** Envia o arquivo ao armazenamento PRIVADO. Retorna o caminho gravado. */
export async function uploadVideo(file: File, episode: number | null): Promise<string> {
  const path = storagePathFor(episode, crypto.randomUUID(), file.type);
  const { error } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type, upsert: false, cacheControl: '3600' });
  if (error) throw error;
  return path;
}

export async function removeVideoFile(path: string): Promise<void> {
  await supabase.storage.from(BUCKET).remove([path]);
}

/** Link temporário do vídeo (o armazenamento é privado). */
export async function videoLink(path: string, seconds: number): Promise<string> {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, seconds);
  if (error || !data?.signedUrl) throw error ?? new Error('Não foi possível gerar o link do vídeo.');
  return data.signedUrl;
}

export async function linkDays(): Promise<number> {
  const { data } = await supabase.from('system_settings').select('value').eq('key', 'edu.link_days').maybeSingle();
  const n = Number((data as { value?: unknown } | null)?.value);
  return Number.isFinite(n) && n >= 1 && n <= 365 ? n : 30;
}

export async function patientContacts(patientId: string): Promise<PatientContact[]> {
  const { data, error } = await supabase.rpc('edu_patient_contacts', { p_patient: patientId });
  if (error) throw error;
  return (data ?? []) as PatientContact[];
}

export async function contactByPhone(phone: string): Promise<{ contact_key: string; last_at: string; window_open: boolean } | null> {
  const { data, error } = await supabase.rpc('edu_contact_by_phone', { p_phone: phone });
  if (error) throw error;
  return ((data ?? []) as { contact_key: string; last_at: string; window_open: boolean }[])[0] ?? null;
}

export async function logShare(p: { material_id: string; patient_id?: string | null; phone?: string | null; contact_key?: string | null;
  recipient_name?: string | null; channel: ShareChannel; note?: string | null }): Promise<string> {
  const { data, error } = await supabase.rpc('edu_log_share', { p });
  if (error) throw error;
  return data as string;
}

export async function shareResult(id: string, ok: boolean, detail: string | null): Promise<void> {
  await supabase.rpc('edu_share_result', { p_id: id, p_ok: ok, p_detail: detail });
}

export async function listShares(days = 30): Promise<Share[]> {
  const since = new Date(Date.now() - days * 86400000).toISOString();
  const { data, error } = await supabase.from('edu_shares').select('*').gte('created_at', since).order('created_at', { ascending: false }).limit(500);
  if (error) throw error;
  return (data ?? []) as Share[];
}

export interface EduReport {
  total: number; enviados: number; falhas: number; pacientes: number;
  por_canal: Record<string, number>; por_video: { episode: number | null; title: string; n: number }[]; por_pessoa: { name: string; n: number }[];
}
export async function eduReport(from: string, to: string): Promise<EduReport> {
  const { data, error } = await supabase.rpc('edu_report', { p_from: from, p_to: to });
  if (error) throw error;
  return data as EduReport;
}
