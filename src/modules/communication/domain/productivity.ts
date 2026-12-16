/** Indicadores de produtividade: registros manuais × importados (colar texto) e acionamentos. Funções puras. */
export interface EntryRow { service: string; entry_mode: 'MANUAL' | 'IMPORTACAO'; fill_seconds: number; fields_detected: number | null; fields_missing: number | null; user_name: string | null }
export const SERVICE_LABEL: Record<string, string> = {
  REMOCAO: 'Remoções', ACIONAMENTO: 'Acionamentos', TICKET: 'Tickets (solicitações)', COLETA: 'Coletas', SOLICITACAO: 'Solicitações',
};
const avg = (a: number[]) => (a.length ? Math.round(a.reduce((s, x) => s + x, 0) / a.length) : null);
const med = (a: number[]) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y); const m = Math.floor(s.length / 2);
  return Math.round(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2);
};

export interface ProductivityRow {
  service: string; label: string; manual: number; imported: number; importShare: number | null;
  manualAvg: number | null; importAvg: number | null; manualMedian: number | null; importMedian: number | null;
  /** Economia estimada por registro importado (mediana manual − mediana importação), em segundos */
  savedPerRecord: number | null; savedTotalMin: number | null; avgMissing: number | null;
}

/** Tempos acima de 2 h são descartados das médias (formulário esquecido aberto), mas contam no total de registros. */
export function productivity(rows: EntryRow[]): ProductivityRow[] {
  const by = new Map<string, EntryRow[]>();
  for (const r of rows) { const l = by.get(r.service) ?? []; l.push(r); by.set(r.service, l); }
  return [...by.entries()].map(([service, list]) => {
    const m = list.filter((r) => r.entry_mode === 'MANUAL'); const i = list.filter((r) => r.entry_mode === 'IMPORTACAO');
    const secs = (l: EntryRow[]) => l.map((r) => r.fill_seconds).filter((s) => s > 0 && s <= 7200);
    const mm = med(secs(m)); const im = med(secs(i));
    const saved = mm !== null && im !== null ? mm - im : null;
    const miss = i.map((r) => r.fields_missing).filter((x): x is number => x !== null);
    return {
      service, label: SERVICE_LABEL[service] ?? service, manual: m.length, imported: i.length,
      importShare: list.length ? Math.round((i.length / list.length) * 1000) / 10 : null,
      manualAvg: avg(secs(m)), importAvg: avg(secs(i)), manualMedian: mm, importMedian: im,
      savedPerRecord: saved, savedTotalMin: saved !== null ? Math.round((saved * i.length) / 6) / 10 : null,
      avgMissing: miss.length ? Math.round((miss.reduce((s, x) => s + x, 0) / miss.length) * 10) / 10 : null,
    };
  }).sort((a, b) => b.manual + b.imported - (a.manual + a.imported));
}

export interface DispatchRow { kind: string; status: string; triggered_at: string; forecast_at: string | null; returned_at: string | null; done_at: string | null; responsible: string | null; shift: string | null; is_demo: boolean }
export interface DispatchStats { kind: string; total: number; realizados: number; naoRealizados: number; cancelados: number; abertos: number; semPrevisao: number; cumprePrevisao: number | null; tempoRealizacaoMediana: number | null; tempoRetornoMediana: number | null }

export function dispatchStats(rows: DispatchRow[]): DispatchStats[] {
  const by = new Map<string, DispatchRow[]>();
  for (const r of rows) { const l = by.get(r.kind) ?? []; l.push(r); by.set(r.kind, l); }
  const mins = (a: string, b: string | null) => (b ? (new Date(b).getTime() - new Date(a).getTime()) / 60000 : null);
  return [...by.entries()].map(([kind, l]) => {
    const withF = l.filter((r) => r.forecast_at && r.done_at);
    const done = l.map((r) => mins(r.triggered_at, r.done_at)).filter((x): x is number => x !== null && x >= 0);
    const ret = l.map((r) => mins(r.triggered_at, r.returned_at)).filter((x): x is number => x !== null && x >= 0);
    return {
      kind, total: l.length,
      realizados: l.filter((r) => r.status === 'REALIZADO').length,
      naoRealizados: l.filter((r) => r.status === 'NAO_REALIZADO').length,
      cancelados: l.filter((r) => r.status === 'CANCELADO').length,
      abertos: l.filter((r) => ['ACIONADO', 'AGUARDANDO_RETORNO', 'EM_ANDAMENTO'].includes(r.status)).length,
      semPrevisao: l.filter((r) => !r.forecast_at).length,
      cumprePrevisao: withF.length ? Math.round((withF.filter((r) => new Date(r.done_at!).getTime() <= new Date(r.forecast_at!).getTime()).length / withF.length) * 1000) / 10 : null,
      tempoRealizacaoMediana: med(done), tempoRetornoMediana: med(ret),
    };
  }).sort((a, b) => b.total - a.total);
}
