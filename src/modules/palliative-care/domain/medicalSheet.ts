/**
 * Planilha da equipe médica (Comissão de Cuidados Paliativos): análise ANTES de importar.
 * Roda só no navegador; nada é enviado para fora. Não altera, não mescla e não exclui nada:
 * apenas aponta repetições, campos vazios, valores não reconhecidos e grafias diferentes.
 */
import type { Table } from './tableReader';

export const SHEET_COLUMNS = ['ID', 'Data de nascimento', 'Nome', 'OPS', 'Diagnóstico', 'Frequencia', 'Região', 'Agendada', 'Quem indicou', 'Médico Rota', 'Medico Paliaivista'] as const;
/** Colunas opcionais até a equipe preencher (identificação mais segura que nome + região) */
export const OPTIONAL_COLUMNS = ['ID', 'Data de nascimento'];

const n = (s: string | null | undefined) => (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

/** Encontra a coluna pelo título, sem diferença de acento/caixa (aceita "Frequência"/"Frequencia", "Médico Paliativista"/"Medico Paliaivista"). */
export function findColumn(headers: string[], ...names: string[]): string | null {
  const wanted = names.map(n);
  return headers.find((h) => wanted.includes(n(h))) ?? null;
}

export type FreqClass =
  | { kind: 'FREQUENCIA'; frequency: string }
  | { kind: 'SITUACAO'; situation: string; eligibility?: string; assistance?: string }
  | { kind: 'DESCONHECIDO' } | { kind: 'VAZIO' };

/** Mesmas regras do banco (care_sync_frequency + migração 015). */
export function classifyFrequency(raw: string | null | undefined): FreqClass {
  const v = n(raw);
  if (!v) return { kind: 'VAZIO' };
  const F: Record<string, string> = { semanal: 'SEMANAL', quinzenal: 'QUINZENAL', mensal: 'MENSAL', bimestral: 'BIMESTRAL', trimestral: 'TRIMESTRAL', demanda: 'SOB_DEMANDA', 'sob demanda': 'SOB_DEMANDA' };
  if (F[v]) return { kind: 'FREQUENCIA', frequency: F[v] };
  if (['stand by', 'standby', 'stand  by'].includes(v)) return { kind: 'SITUACAO', situation: 'AGUARDANDO_AGENDAMENTO' };
  if (['avaliar', 'avaliacao'].includes(v)) return { kind: 'SITUACAO', situation: 'AGUARDANDO_AVALIACAO_MEDICA', eligibility: 'EM_AVALIACAO' };
  if (['hospitalizado', 'hospitalizada', 'hospitalizacao', 'internado', 'internada'].includes(v)) return { kind: 'SITUACAO', situation: 'INTERNADO', assistance: 'HOSPITALIZADO' };
  if (v === 'nao teve visita') return { kind: 'SITUACAO', situation: 'VERIFICAR_AUSENCIA_VISITA' };
  return { kind: 'DESCONHECIDO' };
}

/** dd/mm/aaaa, aaaa-mm-dd ou dd-mm-aaaa válidos */
export function isDateText(raw: string): boolean {
  const s = raw.trim();
  let d: number, m: number, y: number;
  let r = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(s);
  if (r) { d = +r[1]; m = +r[2]; y = +r[3]; if (y < 100) y += 2000; }
  else if ((r = /^(\d{4})-(\d{2})-(\d{2})/.exec(s))) { y = +r[1]; m = +r[2]; d = +r[3]; }
  else return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return y > 1900 && dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** Chave de comparação de nomes de médicos: sem títulos (dr, dra), sem acento, sem pontuação. */
export function doctorKey(name: string): string {
  return n(name).split(' ').filter((w) => !['dr', 'dra', 'doutor', 'doutora', 'de', 'da', 'do', 'dos', 'das'].includes(w)).join(' ');
}

export interface Issue { row: number; name: string; kind: string; detail: string }
export interface VariantGroup { key: string; spellings: { value: string; count: number }[] }
export interface SheetReport {
  rows: number; withName: number; distinctNames: number;
  missingColumns: string[]; optionalMissing: string[];
  empty: Record<string, number>;
  frequency: { frequencias: number; situacoes: number; desconhecidos: number; vazios: number };
  scheduled: { datas: number; textos: number; vazios: number };
  repeatedNames: { name: string; rows: number[]; sameRegion: boolean }[];
  doctors: VariantGroup[]; plans: VariantGroup[];
  issues: Issue[];
}

function groupVariants(values: string[], keyFn: (s: string) => string): VariantGroup[] {
  const by = new Map<string, Map<string, number>>();
  for (const v of values) {
    const k = keyFn(v); if (!k) continue;
    const g = by.get(k) ?? new Map<string, number>();
    g.set(v.trim(), (g.get(v.trim()) ?? 0) + 1); by.set(k, g);
  }
  return [...by.entries()].map(([key, m]) => ({ key, spellings: [...m.entries()].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count) }))
    .sort((a, b) => a.key.localeCompare(b.key));
}

/** Agrupa médicos cujos nomes, sem títulos, são iguais ou um contém o outro (ex.: "Dra. Ana" e "Ana Souza"). */
function groupDoctors(values: string[]): VariantGroup[] {
  const base = groupVariants(values, doctorKey);
  const out: VariantGroup[] = [];
  for (const g of base) {
    const hit = out.find((o) => {
      const a = o.key.split(' '), b = g.key.split(' ');
      return a[0] === b[0] && (a.every((w) => b.includes(w)) || b.every((w) => a.includes(w)));
    });
    if (hit) hit.spellings.push(...g.spellings); else out.push({ key: g.key, spellings: [...g.spellings] });
  }
  return out;
}

export function analyzeSheet(t: Table): SheetReport {
  const col = {
    nome: findColumn(t.headers, 'Nome'), ops: findColumn(t.headers, 'OPS', 'Operadora'), diag: findColumn(t.headers, 'Diagnóstico'),
    freq: findColumn(t.headers, 'Frequencia'), regiao: findColumn(t.headers, 'Região'), agendada: findColumn(t.headers, 'Agendada'),
    indicou: findColumn(t.headers, 'Quem indicou'), rota: findColumn(t.headers, 'Médico Rota'),
    pal: findColumn(t.headers, 'Medico Paliaivista', 'Médico Paliativista'), id: findColumn(t.headers, 'ID'), nasc: findColumn(t.headers, 'Data de nascimento'),
  };
  const required: [string, string | null][] = [['Nome', col.nome], ['OPS', col.ops], ['Diagnóstico', col.diag], ['Frequencia', col.freq], ['Região', col.regiao], ['Agendada', col.agendada], ['Quem indicou', col.indicou], ['Médico Rota', col.rota], ['Médico Paliativista', col.pal]];
  const get = (r: Table['rows'][number], c: string | null) => (c ? (r.values[c] ?? '').trim() : '');
  const rows = t.rows.filter((r) => Object.values(r.values).some((v) => String(v).trim()));
  const issues: Issue[] = [];
  const empty: Record<string, number> = {};
  const freq = { frequencias: 0, situacoes: 0, desconhecidos: 0, vazios: 0 };
  const sched = { datas: 0, textos: 0, vazios: 0 };
  const names = new Map<string, { name: string; rows: number[]; regions: Set<string> }>();
  let withName = 0;
  for (const r of rows) {
    const name = get(r, col.nome);
    if (!name) { issues.push({ row: r.row, name: '', kind: 'Sem nome', detail: 'Linha com dados mas sem nome: não será importada.' }); continue; }
    withName++;
    const k = n(name);
    const e = names.get(k) ?? { name, rows: [], regions: new Set<string>() };
    e.rows.push(r.row); e.regions.add(n(get(r, col.regiao))); names.set(k, e);
    for (const [label, c] of required) if (c && label !== 'Nome' && !get(r, c)) empty[label] = (empty[label] ?? 0) + 1;
    const fc = classifyFrequency(get(r, col.freq));
    if (fc.kind === 'FREQUENCIA') freq.frequencias++;
    else if (fc.kind === 'SITUACAO') freq.situacoes++;
    else if (fc.kind === 'VAZIO') { freq.vazios++; issues.push({ row: r.row, name, kind: 'Frequência vazia', detail: 'Sem frequência nem situação: revisar na ficha.' }); }
    else { freq.desconhecidos++; issues.push({ row: r.row, name, kind: 'Frequência não reconhecida', detail: `Valor "${get(r, col.freq)}" não será importado.` }); }
    const ag = get(r, col.agendada);
    if (!ag) sched.vazios++;
    else if (isDateText(ag)) sched.datas++;
    else { sched.textos++; issues.push({ row: r.row, name, kind: 'Agendada em texto', detail: `"${ag.slice(0, 60)}" não é data: nenhuma data será presumida.` }); }
    if (!get(r, col.regiao)) issues.push({ row: r.row, name, kind: 'Região vazia', detail: 'Sem região, o identificador fica só com o nome: risco de confundir homônimos.' });
    if (!get(r, col.ops)) issues.push({ row: r.row, name, kind: 'Operadora vazia', detail: 'Preencher a OPS na ficha do paciente.' });
    if (col.nasc && get(r, col.nasc) && !isDateText(get(r, col.nasc))) issues.push({ row: r.row, name, kind: 'Nascimento inválido', detail: 'Data de nascimento em formato não reconhecido.' });
  }
  const repeatedNames = [...names.values()].filter((e) => e.rows.length > 1)
    .map((e) => ({ name: e.name, rows: e.rows, sameRegion: e.regions.size < e.rows.length }));
  for (const rn of repeatedNames) {
    issues.push({ row: rn.rows[0], name: rn.name, kind: 'Nome repetido', detail: `Aparece nas linhas ${rn.rows.join(', ')}. ${rn.sameRegion ? 'Mesma região: só a 1ª linha entra; as demais vão para a Revisão.' : 'Regiões diferentes: entram como cadastros separados. Confirme se é a mesma pessoa.'}` });
  }
  const doctorValues = rows.flatMap((r) => [get(r, col.rota), get(r, col.pal)]).filter((v) => v && !/^n[aã]o tem/i.test(v));
  return {
    rows: rows.length, withName, distinctNames: names.size,
    missingColumns: required.filter(([, c]) => !c).map(([l]) => l),
    optionalMissing: [['ID', col.id], ['Data de nascimento', col.nasc]].filter(([, c]) => !c).map(([l]) => l as string),
    empty, frequency: freq, scheduled: sched, repeatedNames,
    doctors: groupDoctors(doctorValues).filter((g) => g.spellings.length > 1),
    plans: groupVariants(rows.map((r) => get(r, col.ops)).filter(Boolean), n).filter((g) => g.spellings.length > 1),
    issues: issues.sort((a, b) => a.row - b.row),
  };
}
