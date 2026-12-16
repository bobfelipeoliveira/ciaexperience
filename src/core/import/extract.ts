/**
 * IMPORTAÇÃO INTELIGENTE — núcleo compartilhado por todos os serviços.
 *
 * Regras (iguais às da importação de coletas):
 *  - Extração 100% local, por regras (sem IA paga e sem enviar o texto a serviços externos).
 *  - NUNCA inventa: o que não estiver no texto volta como "missing".
 *  - O que for deduzido (ex.: município a partir do bairro) volta como "inferred" e precisa de confirmação.
 *  - A pessoa revisa, completa e só então confirma o registro.
 */
import { normalize } from '../lib/text.ts';

export type Confidence = 'found' | 'inferred' | 'missing';
export interface Extracted<T = string> { value: T | null; confidence: Confidence; evidence?: string; note?: string }

export interface FieldSpec { key: string; label: string; required?: boolean }

export interface ParseOutcome {
  fields: Record<string, Extracted>;
  /** Avisos gerais (ex.: "texto parece ser de outro serviço") */
  warnings: string[];
}

export interface ImportParser {
  service: string;               // REMOCAO, ACIONAMENTO, SOLICITACAO… (vai para os indicadores de produtividade)
  label: string;
  fields: FieldSpec[];
  example: string;               // exemplo FICTÍCIO exibido na tela
  parse: (text: string, now?: Date) => ParseOutcome;
}

export const found = (value: string, evidence?: string): Extracted => ({ value, confidence: 'found', evidence });
export const inferred = (value: string, note: string, evidence?: string): Extracted => ({ value, confidence: 'inferred', note, evidence });
export const missing = (note?: string): Extracted => ({ value: null, confidence: 'missing', note });

/** Normaliza quebras de linha, espaços e marcadores de e-mail/WhatsApp ("*negrito*", "> citação"). */
export function prepare(text: string): string {
  return (text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/ /g, ' ')
    .split('\n')
    .map((l) => l.replace(/^\s*>+\s?/, '').replace(/\*([^*\n]+)\*/g, '$1').replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .trim();
}

/** Linhas no formato "Rótulo: valor" (aceita variações de acento/maiúsculas e "Rótulo - valor"). */
export function labeledLines(text: string): { key: string; label: string; value: string; line: string }[] {
  const out: { key: string; label: string; value: string; line: string }[] = [];
  for (const line of prepare(text).split('\n')) {
    const m = line.match(/^([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ0-9 ./()º°-]{1,40}?)\s*[:：]\s*(.*)$/);
    if (!m) continue;
    out.push({ key: normalize(m[1]).replace(/[^a-z0-9 ]/g, '').trim(), label: m[1].trim(), value: m[2].trim(), line });
  }
  return out;
}

/** Procura o primeiro rótulo que case com algum sinônimo (comparação sem acento). */
export function pick(lines: ReturnType<typeof labeledLines>, synonyms: string[]): { value: string; line: string } | null {
  const syn = synonyms.map((s) => normalize(s).replace(/[^a-z0-9 ]/g, '').trim());
  for (const l of lines) {
    if (syn.some((s) => l.key === s || l.key.startsWith(s + ' ') || l.key.endsWith(' ' + s))) {
      if (l.value) return { value: l.value, line: l.line };
    }
  }
  return null;
}

export function pickField(lines: ReturnType<typeof labeledLines>, synonyms: string[], missingNote?: string): Extracted {
  const p = pick(lines, synonyms);
  return p ? found(p.value, p.line) : missing(missingNote);
}

/**
 * "15/12/2026 22:07" → "2026-12-15T22:07:00-03:00" (horário de Brasília).
 * Sem horário no texto → não inventa: devolve null com aviso.
 */
export function parseBrDateTime(s: string | null | undefined): { iso: string | null; dateOnly: string | null } {
  const m = (s ?? '').match(/(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:\D{1,4}(\d{1,2})[:hH](\d{2})?)?/);
  if (!m) return { iso: null, dateOnly: null };
  const d = Number(m[1]); const mo = Number(m[2]); let y = Number(m[3]);
  if (y < 100) y += 2000;
  if (d < 1 || d > 31 || mo < 1 || mo > 12) return { iso: null, dateOnly: null };
  const date = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  if (m[4] === undefined) return { iso: null, dateOnly: date };
  const h = Number(m[4]); const mi = Number(m[5] ?? '0');
  if (h > 23 || mi > 59) return { iso: null, dateOnly: date };
  return { iso: `${date}T${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}:00-03:00`, dateOnly: date };
}

export function findCep(s: string | null | undefined): string | null {
  const m = (s ?? '').match(/\b(\d{5})-?(\d{3})\b/);
  return m ? `${m[1]}-${m[2]}` : null;
}

/** Assinatura: primeira linha "com cara de nome" depois de At.te / Atenciosamente / Att. */
export function findSignature(text: string): string | null {
  const lines = prepare(text).split('\n');
  const i = lines.findIndex((l) => /^(at\.?\s*te|att\.?|atenciosamente|abs\.?|cordialmente)\b[.,]?/i.test(l));
  if (i < 0) return null;
  for (const l of lines.slice(i + 1, i + 4)) {
    if (/^[A-Za-zÀ-ÿ' ]{5,80}$/.test(l) && l.trim().split(/\s+/).length >= 2) return l.trim();
  }
  return null;
}

/** Corresponde um valor livre a uma lista fechada (ex.: "APH" → APH; "óbito" → OBITO). */
export function matchOption<T extends string>(raw: string | null | undefined, options: { value: T; words: string[] }[]): T | null {
  const n = ` ${normalize(raw ?? '').replace(/[^a-z0-9]+/g, ' ')} `;
  for (const o of options) if (o.words.some((w) => n.includes(` ${normalize(w)} `))) return o.value;
  return null;
}

/** Campos obrigatórios que não vieram do texto (para destacar na revisão). */
export function missingRequired(specs: FieldSpec[], fields: Record<string, Extracted>, filled: Record<string, unknown> = {}): FieldSpec[] {
  return specs.filter((f) => f.required && !fields[f.key]?.value && !filled[f.key]);
}

export function countDetected(fields: Record<string, Extracted>): number {
  return Object.values(fields).filter((f) => f.value && f.confidence !== 'missing').length;
}
