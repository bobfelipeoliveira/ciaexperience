/**
 * Leitura de tabelas para importação (Excel .xlsx, CSV ou texto colado do Google Sheets/Excel).
 * Tudo acontece no navegador. Datas viram dd/mm/aaaa (como a planilha exibe).
 */
export interface Table { sheet: string; headers: string[]; rows: { row: number; values: Record<string, string> }[] }

/** CSV/TSV com aspas. Detecta separador (; , ou tab) pela 1ª linha. */
export function parseDelimited(text: string, sheet = 'Texto colado', headerRow = 1): Table {
  const src = text.replace(/\r\n?/g, '\n').replace(/^﻿/, '');
  const first = src.split('\n')[0] ?? '';
  const sep = first.includes('\t') ? '\t' : (first.split(';').length >= first.split(',').length ? ';' : ',');
  const lines: string[][] = []; let cur: string[] = []; let cell = ''; let q = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) { if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; continue; }
    if (c === '"' && cell === '') q = true;
    else if (c === sep) { cur.push(cell); cell = ''; }
    else if (c === '\n') { cur.push(cell); lines.push(cur); cur = []; cell = ''; }
    else cell += c;
  }
  if (cell !== '' || cur.length) { cur.push(cell); lines.push(cur); }
  return toTable(lines, sheet, headerRow);
}

export function toTable(lines: string[][], sheet: string, headerRow = 1): Table {
  const h = Math.max(0, headerRow - 1);
  const seen = new Map<string, number>();
  const headers = (lines[h] ?? []).map((x, i) => {
    let name = String(x ?? '').trim() || `Coluna ${i + 1}`;
    const n = (seen.get(name) ?? 0) + 1; seen.set(name, n);
    if (n > 1) name = `${name} (${n})`;
    return name;
  });
  const rows: Table['rows'] = [];
  for (let i = h + 1; i < lines.length; i++) {
    const l = lines[i] ?? [];
    if (!l.some((c) => String(c ?? '').trim())) continue;
    const values: Record<string, string> = {};
    headers.forEach((hd, j) => { values[hd] = String(l[j] ?? '').trim(); });
    rows.push({ row: i + 1, values });
  }
  return { sheet, headers, rows };
}

export async function readWorkbook(file: File, headerRow = 1): Promise<Table[]> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.csv') || name.endsWith('.txt') || name.endsWith('.tsv')) return [parseDelimited(await file.text(), file.name, headerRow)];
  if (!name.endsWith('.xlsx')) throw new Error('Use um arquivo .xlsx ou .csv (no Google Sheets: Arquivo → Fazer download).');
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await file.arrayBuffer());
  const out: Table[] = [];
  wb.eachSheet((ws) => {
    const lines: string[][] = [];
    ws.eachRow({ includeEmpty: true }, (row, n) => {
      const vals = (row.values as unknown[]).slice(1).map((v) => {
        if (v == null) return '';
        if (v instanceof Date) return v.toLocaleDateString('pt-BR', { timeZone: 'UTC' });
        if (typeof v === 'object') {
          const o = v as Record<string, unknown>;
          if ('text' in o) return String(o.text);
          if ('result' in o) return o.result instanceof Date ? (o.result as Date).toLocaleDateString('pt-BR', { timeZone: 'UTC' }) : String(o.result ?? '');
          if ('richText' in o) return (o.richText as { text: string }[]).map((t) => t.text).join('');
          return '';
        }
        return String(v);
      });
      lines[n - 1] = vals;
    });
    out.push(toTable(Array.from(lines, (l) => l ?? []), ws.name, headerRow));
  });
  return out;
}

/** Sugestão de campo por nome de coluna (o usuário sempre confirma). */
const SYN: [string, RegExp][] = [
  ['medico_paliativista', /palia/], // inclui a grafia da planilha: "Paliaivista"
  ['medico_rota', /medico.*rota|rota.*medico/],
  ['diagnostico', /^(diagnostico|diagnosticos|cid)$/],
  ['frequencia_situacao', /^(frequencia|frequencia de visita|frequencia visitas)$/],
  ['next_visit_at', /^(agendada|agendado|proxima visita|data agendada|agendamento)$/],
  ['referral_source', /(quem indicou|indicacao|indicado por)/],
  ['health_plan', /^(ops|operadora)$/],
  ['neighborhood', /^(regiao|bairro)$/],
  ['full_name', /^(nome|paciente|nome do paciente|nome completo|beneficiario)$/],
  ['social_name', /nome social/],
  ['birth_date', /(nascimento|data de nasc|dn|dt nasc)/],
  ['external_id', /(atendimento|prontuario|carteirinha|matricula|codigo|registro|id paciente)/],
  ['health_plan', /(operadora|convenio|plano)/],
  ['care_modality', /(modalidade|tipo de atendimento|programa)/],
  ['address_raw', /^(endereco|logradouro|endereco completo)$/],
  ['neighborhood', /bairro/],
  ['city', /(cidade|municipio)/],
  ['state', /^(uf|estado)$/],
  ['cep', /^cep$/],
];
export function suggestField(header: string): string {
  const n = header.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  return SYN.find(([, re]) => re.test(n))?.[0] ?? 'ignorar';
}
