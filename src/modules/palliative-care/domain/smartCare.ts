/**
 * CIA SMART CARE — interpretação POR REGRAS de textos colados (sem IA paga).
 *
 * Princípios:
 *  • Nunca inventa: só sugere o que está ESCRITO no texto (rótulos, datas, nomes
 *    de profissionais com título, palavras-chave). Diagnósticos, sintomas e
 *    condutas não são extraídos nem resumidos: o texto original é preservado.
 *  • Tudo é SUGESTÃO para revisão humana; ambiguidades e ausências são listadas.
 *  • Registros clínicos ficam marcados para validação por profissional habilitado.
 */
import { normalize } from '../../../core/lib/text.ts';

export type SmartKind =
  | 'EVOLUCAO' | 'NOVO_PACIENTE' | 'ATUALIZACAO_CADASTRAL' | 'AVALIACAO' | 'VISITA' | 'CONTATO_FAMILIAR'
  | 'INTERCORRENCIA' | 'SOLICITACAO_TERAPIA' | 'PENDENCIA' | 'ORIENTACAO' | 'OUTRO';

export const SMART_KIND_LABEL: Record<SmartKind, string> = {
  EVOLUCAO: 'Nova evolução', NOVO_PACIENTE: 'Novo paciente', ATUALIZACAO_CADASTRAL: 'Atualização cadastral', AVALIACAO: 'Avaliação',
  VISITA: 'Visita', CONTATO_FAMILIAR: 'Contato familiar', INTERCORRENCIA: 'Intercorrência', SOLICITACAO_TERAPIA: 'Solicitação de terapia',
  PENDENCIA: 'Pendência', ORIENTACAO: 'Orientação', OUTRO: 'Outros registros',
};
/** Categoria da linha do tempo correspondente */
export const KIND_TO_EVENT: Record<SmartKind, string> = {
  EVOLUCAO: 'EVOLUCAO', NOVO_PACIENTE: 'INCLUSAO', ATUALIZACAO_CADASTRAL: 'ATUALIZACAO_CADASTRAL', AVALIACAO: 'AVALIACAO', VISITA: 'VISITA',
  CONTATO_FAMILIAR: 'CONTATO_FAMILIAR', INTERCORRENCIA: 'INTERCORRENCIA', SOLICITACAO_TERAPIA: 'SOLICITACAO_TERAPIA', PENDENCIA: 'ANOTACAO',
  ORIENTACAO: 'ORIENTACAO', OUTRO: 'OUTRO',
};
export const CLINICAL_KINDS = new Set<SmartKind>(['EVOLUCAO', 'AVALIACAO', 'INTERCORRENCIA']);

export interface PatientRef { id: string; full_name: string; social_name?: string | null; external_id?: string | null; birth_date?: string | null }
export interface CadastralFields {
  full_name?: string; birth_date?: string; external_id?: string; health_plan?: string; address_raw?: string;
  neighborhood?: string; city?: string; cep?: string; family_name?: string; family_phone?: string;
}
export interface SmartRecord {
  index: number;
  text: string;                       // trecho original, intacto
  kind: SmartKind;
  kindReason: string;                 // por que esta sugestão (palavras encontradas)
  patient: PatientRef | null;
  patientCandidates: PatientRef[];
  patientNameInText: string | null;   // nome escrito após "Paciente:" (mesmo sem cadastro)
  date: string | null;                // ISO, só se escrita explicitamente
  time: string | null;
  professional: string | null;        // só com título explícito (Enf., Dr., Dra., Fisio…)
  title: string;
  clinical: boolean;
  tasks: { title: string; due: string | null }[];
  cadastral: CadastralFields;
  missing: string[];
  ambiguities: string[];
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Datas explícitas: 05/12/2026, 5/12/26, 05/12 (ano do contexto), 2026-12-05. */
export function findDate(text: string, today: string): { iso: string | null; relative: string | null } {
  const year = Number(today.slice(0, 4));
  let m = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (m) return { iso: `${m[1]}-${m[2]}-${m[3]}`, relative: null };
  m = text.match(/\b(\d{1,2})[/.](\d{1,2})(?:[/.](\d{2,4}))?\b/);
  if (m) {
    const d = Number(m[1]); const mo = Number(m[2]);
    let y = m[3] ? Number(m[3]) : year;
    if (y < 100) y += 2000;
    if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12) {
      const iso = `${y}-${pad(mo)}-${pad(d)}`;
      const dt = new Date(iso + 'T12:00:00');
      if (!Number.isNaN(dt.getTime()) && dt.getDate() === d) return { iso, relative: null };
    }
  }
  const rel = normalize(text).match(/\b(hoje|ontem|anteontem|amanha)\b/);
  return { iso: null, relative: rel ? rel[1] : null };
}

const PROF_RE = /\b(Enf[ªa]?\.?|Enfermeir[oa]|T[ée]c\.?(?:\s+de\s+enfermagem)?|Dr[ªa]?\.?|M[ée]dic[oa]|Fisio(?:terapeuta)?\.?|Psic(?:[óo]log[oa])?\.?|Nutri(?:cionista)?\.?|Fono(?:audi[óo]log[oa])?\.?|A\.?\s?S\.?|Assistente\s+social)\s+([A-ZÁÉÍÓÚÂÊÔÃÕÇ][a-záéíóúâêôãõç]+(?:\s+(?:d[aeo]s?\s+)?[A-ZÁÉÍÓÚÂÊÔÃÕÇ][a-záéíóúâêôãõç]+){0,3})/;

export function findProfessional(text: string): string | null {
  const m = text.match(PROF_RE);
  return m ? `${m[1].replace(/\s+/g, ' ')} ${m[2]}`.trim() : null;
}

const KIND_RULES: { kind: SmartKind; words: RegExp }[] = [
  { kind: 'INTERCORRENCIA', words: /\b(intercorrencia|queda|caiu|febre|febril|sangramento|convuls\w*|dispneia|falta de ar|dor intensa|piora|rebaixamento|vomitos?|pronto[- ]socorro|emergencia|samu)\b/ },
  { kind: 'SOLICITACAO_TERAPIA', words: /\b(solicit\w*|pedido|pedir)\b.{0,40}\b(fisioterapia|fisio|fonoaudiologia|fono|terapia ocupacional|psicologia|nutricao|nutricionista|terapia)\b/ },
  { kind: 'VISITA', words: /\b(visita domiciliar|visita|vd)\b/ },
  { kind: 'CONTATO_FAMILIAR', words: /\b(contato com (a )?familia|liguei|ligacao|telefonei|conversei com (a |o )?(filh|espos|famili|cuidador|neta|neto|irma)|familiar (informa|relata|refere))\w*/ },
  { kind: 'AVALIACAO', words: /\b(avaliacao|avaliad[oa]|escala|pps|esas)\b/ },
  { kind: 'ORIENTACAO', words: /\b(orientad[oa]s?(?! (?:no|em) (?:tempo|espaco))|orientacao|orientacoes|oriento)\b/ },
  { kind: 'EVOLUCAO', words: /\b(evolucao|evolui|evoluindo|segue|mantem|apresenta|encontra-se|estavel|consciente|orientad[oa] no tempo|aceitacao|eliminacoes|sinais vitais)\b/ },
];

const TASK_RE = /\b(solicitar|providenciar|agendar|aguardando|aguardar|verificar|retornar|encaminhar|reavaliar|enviar|pendente|pend[eê]ncia|renovar|confirmar)\b/i;

/** Campos cadastrais SOMENTE por rótulo explícito ("Rótulo: valor"). */
export function extractCadastral(text: string): CadastralFields {
  const out: CadastralFields = {};
  const get = (labels: string) => {
    const re = new RegExp(`(?:^|\\n|;|\\|)\\s*(?:${labels})\\s*[:\\-–]\\s*([^\\n;|]+)`, 'i');
    const m = text.match(re);
    return m ? m[1].trim().replace(/\s+/g, ' ') : undefined;
  };
  out.full_name = get('paciente|nome(?: completo)?(?: do paciente)?');
  const birth = get('data de nascimento|nascimento|nasc\\.?|dn|d\\.n\\.');
  if (birth) { const d = findDate(birth, '2000-01-01'); if (d.iso && /\d{4}|\d{2}$/.test(birth)) out.birth_date = d.iso; }
  out.external_id = get('n[ºo°]?\\.? ?(?:de )?atendimento|atendimento|prontu[áa]rio|carteirinha|matr[íi]cula');
  out.health_plan = get('conv[êe]nio|operadora|plano(?: de sa[úu]de)?');
  out.address_raw = get('endere[çc]o|end\\.?');
  out.neighborhood = get('bairro');
  out.city = get('cidade|munic[íi]pio');
  const cep = get('cep'); if (cep && /\d{5}-?\d{3}/.test(cep)) out.cep = cep.match(/\d{5}-?\d{3}/)![0];
  out.family_name = get('respons[áa]vel|familiar|cuidador(?:a)?|contato');
  const phone = get('telefone|tel\\.?|celular|whatsapp|zap');
  if (phone && /\d{4}[-\s]?\d{4}/.test(phone)) out.family_phone = phone;
  Object.keys(out).forEach((k) => (out as Record<string, unknown>)[k] === undefined && delete (out as Record<string, unknown>)[k]);
  return out;
}

/** Divide um texto longo em registros: separadores (---, ===, ___) ou várias linhas iniciando por data/"Paciente:". */
export function splitRecords(text: string): string[] {
  const clean = text.replace(/\r\n?/g, '\n').trim();
  if (!clean) return [];
  const bySep = clean.split(/\n\s*(?:-{3,}|={3,}|_{3,}|\*{3,})\s*\n/).map((s) => s.trim()).filter(Boolean);
  if (bySep.length > 1) return bySep;
  const lines = clean.split('\n');
  const starts: number[] = [];
  lines.forEach((l, i) => { if (/^\s*(\[?\d{1,2}\/\d{1,2}(\/\d{2,4})?\]?[\s,–-]|paciente\s*:)/i.test(l)) starts.push(i); });
  if (starts.length < 2) return [clean];
  const parts: string[] = [];
  if (starts[0] > 0) parts.push(lines.slice(0, starts[0]).join('\n'));
  starts.forEach((s, k) => parts.push(lines.slice(s, starts[k + 1] ?? lines.length).join('\n')));
  return parts.map((p) => p.trim()).filter(Boolean);
}

/** Procura pacientes citados. Nome completo = forte; primeiro + último nome = possível. */
export function matchPatients(text: string, patients: PatientRef[], labeledName: string | null): PatientRef[] {
  const nt = ' ' + normalize(text).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ') + ' ';
  const strong: PatientRef[] = []; const weak: PatientRef[] = [];
  const nLabel = labeledName ? normalize(labeledName) : null;
  for (const p of patients) {
    const names = [p.full_name, p.social_name].filter(Boolean).map((n) => normalize(n!).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim());
    const ext = p.external_id ? normalize(p.external_id).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim() : '';
    if (ext.length >= 3 && nt.includes(' ' + ext + ' ')) { strong.push(p); continue; }
    if (names.some((n) => n.length > 5 && (nt.includes(' ' + n + ' ') || (nLabel && nLabel === n)))) { strong.push(p); continue; }
    if (names.some((n) => { const t = n.split(' ').filter((w) => w.length > 2); return t.length >= 2 && nt.includes(' ' + t[0] + ' ') && nt.includes(' ' + t[t.length - 1] + ' '); })) weak.push(p);
  }
  return strong.length ? strong : weak;
}

function firstSentence(text: string): string {
  const line = text.split('\n').map((l) => l.trim()).find((l) => l.length > 3 && !/^paciente\s*:/i.test(l)) ?? text.trim();
  return line.replace(/^\[?\d{1,2}\/\d{1,2}(\/\d{2,4})?\]?[\s,–-]*/, '').slice(0, 90);
}

export function interpret(record: string, index: number, patients: PatientRef[], today: string, forcedKind?: SmartKind): SmartRecord {
  const n = normalize(record);
  const cadastral = extractCadastral(record);
  const labeledName = cadastral.full_name ?? null;
  const candidates = matchPatients(record, patients, labeledName);
  const { iso, relative } = findDate(record.replace(/(?:nascimento|nasc\.?|dn)\s*[:\-–]\s*[^\n;|]+/gi, ''), today);
  const time = record.match(/\b([01]?\d|2[0-3])[:h]([0-5]\d)\b/)?.slice(1, 3).join(':') ?? null;

  let kind: SmartKind = 'OUTRO'; let reason = 'nenhuma palavra-chave encontrada';
  const cadCount = ['birth_date', 'health_plan', 'address_raw', 'neighborhood', 'external_id', 'cep'].filter((k) => (cadastral as Record<string, string>)[k]).length;
  if (forcedKind) { kind = forcedKind; reason = 'escolhido por você'; }
  else if (cadCount >= 2 && candidates.length === 0) { kind = 'NOVO_PACIENTE'; reason = 'dados cadastrais com rótulo e paciente não encontrado no sistema'; }
  else if (cadCount >= 2) { kind = 'ATUALIZACAO_CADASTRAL'; reason = 'dados cadastrais com rótulo'; }
  else {
    for (const r of KIND_RULES) { const m = n.match(r.words); if (m) { kind = r.kind; reason = `encontrado: "${m[0]}"`; break; } }
    if (kind === 'OUTRO' && TASK_RE.test(record)) { kind = 'PENDENCIA'; reason = 'ação a fazer identificada'; }
  }

  const tasks = record.split(/\n|(?<=[.;!?])\s+/).map((s) => s.trim()).filter((s) => s.length > 6 && TASK_RE.test(s))
    .slice(0, 5).map((s) => ({ title: s.replace(/^[-•*\d.)\s]+/, '').slice(0, 200), due: null as string | null }));

  const missing: string[] = []; const ambiguities: string[] = [];
  const patient = candidates.length === 1 ? candidates[0] : null;
  if (kind !== 'NOVO_PACIENTE') {
    if (candidates.length === 0) missing.push(labeledName ? `Paciente "${labeledName}" não encontrado no cadastro` : 'Paciente não identificado');
    if (candidates.length > 1) ambiguities.push(`Mais de um paciente possível: ${candidates.map((c) => c.full_name).join(', ')}`);
  } else if (!cadastral.full_name) missing.push('Nome do paciente (use "Paciente: Nome completo")');
  if (!iso) (relative ? ambiguities.push(`Data relativa ("${relative}"): confirme a data exata`) : missing.push('Data do acontecimento'));
  const professional = findProfessional(record);
  if (!professional && kind !== 'NOVO_PACIENTE' && kind !== 'ATUALIZACAO_CADASTRAL') missing.push('Profissional responsável (ex.: "Enf. Nome")');
  if (kind === 'OUTRO') ambiguities.push('Tipo de registro não identificado: escolha manualmente');

  return {
    index, text: record, kind, kindReason: reason, patient, patientCandidates: candidates, patientNameInText: labeledName,
    date: iso, time, professional, title: `${SMART_KIND_LABEL[kind]}${firstSentence(record) ? ': ' + firstSentence(record) : ''}`.slice(0, 200),
    clinical: CLINICAL_KINDS.has(kind), tasks, cadastral, missing, ambiguities,
  };
}

export function interpretAll(text: string, patients: PatientRef[], today: string, forcedKind?: SmartKind): SmartRecord[] {
  return splitRecords(text).slice(0, 100).map((r, i) => interpret(r, i, patients, today, forcedKind));
}
