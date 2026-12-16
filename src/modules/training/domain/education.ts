/** Educação Permanente — regras puras (sem acesso ao banco). Nenhum dado clínico do paciente vai na mensagem. */

export type Audience = 'PROFISSIONAL' | 'PACIENTE_FAMILIA' | 'AMBOS';
export type ShareChannel = 'WHATSAPP_OFICIAL' | 'WHATSAPP_COMPUTADOR' | 'COPIA';

export interface Material {
  id: string; series: string; episode: number | null; title: string; theme: string | null; description: string | null;
  audience: Audience; storage_path: string | null; mime_type: string | null; size_bytes: number | null; duration_s: number | null;
  validated_by: string | null; validated_at: string | null; active: boolean; created_at: string;
}

export interface Share {
  id: string; material_id: string; patient_id: string | null; recipient_name: string | null; phone_digits: string | null;
  channel: ShareChannel; status: 'REGISTRADO' | 'ENVIADO' | 'FALHOU'; error_detail: string | null; link_expires_at: string | null;
  created_at: string; created_by_name: string | null;
}

export interface PatientContact {
  source: 'CADASTRO' | 'WHATSAPP'; name: string; relationship: string | null; phone_digits: string | null;
  consent: string | null; contact_key: string | null; last_at: string | null; window_open: boolean | null;
}

export const AUDIENCE: Record<Audience, string> = {
  PROFISSIONAL: 'Profissionais (capacitação)',
  PACIENTE_FAMILIA: 'Pacientes e famílias',
  AMBOS: 'Profissionais, pacientes e famílias',
};

export const CHANNEL: Record<ShareChannel, string> = {
  WHATSAPP_OFICIAL: 'WhatsApp oficial (Central)',
  WHATSAPP_COMPUTADOR: 'WhatsApp deste computador',
  COPIA: 'Mensagem copiada',
};

export const MAX_VIDEO_BYTES = 50 * 1024 * 1024;

/** Celular/telefone brasileiro → somente dígitos com 55. Retorna null se inválido. */
export function normalizePhoneBR(raw: string | null | undefined): string | null {
  let d = (raw ?? '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 10 || d.length === 11) d = '55' + d;
  if (!/^55\d{10,11}$/.test(d)) return null;
  return d;
}

export function fmtDuration(s: number | null | undefined): string {
  if (!s && s !== 0) return '—';
  const m = Math.floor(s / 60), r = Math.round(s % 60);
  return `${m}:${String(r).padStart(2, '0')}`;
}

export function fmtSize(b: number | null | undefined): string {
  if (!b) return '—';
  return b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.round(b / 1024)} KB`;
}

export function episodeLabel(m: Pick<Material, 'episode' | 'title'>): string {
  return m.episode ? `Episódio ${String(m.episode).padStart(2, '0')} · ${m.title}` : m.title;
}

/** Lê o número do episódio do nome do arquivo (ex.: "ep01-desobstrucao.mp4" → 1). */
export function episodeFromFilename(name: string): number | null {
  const m = /(?:^|[^a-z])(?:ep|epis[oó]dio)[\s._-]*0*(\d{1,3})/i.exec(name);
  return m ? Number(m[1]) : null;
}

/** Sugere um título a partir do nome do arquivo (ex.: "ep01-desobstrucao-gastrostomia" → "Desobstrucao gastrostomia"). */
export function titleFromFilename(name: string): string {
  const base = name.replace(/\.[a-z0-9]+$/i, '').replace(/^[0-9a-f]{8}-/i, '')
    .replace(/(?:^|[^a-z])(?:ep|epis[oó]dio)[\s._-]*\d{1,3}/i, ' ').replace(/[._-]+/g, ' ').trim();
  return base ? base.charAt(0).toUpperCase() + base.slice(1) : '';
}

/** Primeiro nome apenas (cumprimento), nunca dados clínicos. */
export function firstName(name: string | null | undefined): string {
  return (name ?? '').trim().split(/\s+/)[0] ?? '';
}

/** Texto enviado ao destinatário: cumprimento, título do vídeo, link e validade. */
export function buildShareMessage(m: Pick<Material, 'series' | 'episode' | 'title'>, link: string, opts: { recipientName?: string | null; days: number }): string {
  const hi = firstName(opts.recipientName);
  return [
    `${hi ? `Olá, ${hi}!` : 'Olá!'} A Solar Cuidados preparou um vídeo educativo para você:`,
    `*${m.series} — ${episodeLabel(m)}*`,
    '',
    link,
    '',
    `O link fica disponível por ${opts.days} dias. Em caso de dúvida, fale com a nossa equipe. Este material não substitui as orientações da equipe assistencial.`,
  ].join('\n');
}

/** Link "clique para conversar" do WhatsApp com a mensagem pronta (abre o WhatsApp deste computador/celular). */
export function waMeLink(phoneDigits: string, text: string): string {
  return `https://wa.me/${phoneDigits}?text=${encodeURIComponent(text)}`;
}

/** Caminho do arquivo no armazenamento: somente letras, números, "/", "_", "-" e ".". */
export function storagePathFor(episode: number | null, uuid: string, mime: string): string {
  const ext = mime === 'video/webm' ? 'webm' : 'mp4';
  return `${episode ? `ep${String(episode).padStart(2, '0')}` : 'avulsos'}/${uuid}.${ext}`;
}
