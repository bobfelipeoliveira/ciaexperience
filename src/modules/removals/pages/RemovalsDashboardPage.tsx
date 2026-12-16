/** Painel de Remoções — comparativo SOLAR × OPS, tempos, cumprimento de previsões e desfechos. Excel e PDF. */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertBox, ErrorBox, PageHeader, PageLoading, StatCard, useToast } from '../../../core/components/ui';
import { ChartCard, HBarChart } from '../../../core/components/Charts';
import { Icon } from '../../../core/components/Icon';
import { friendlyError } from '../../../core/lib/errors';
import { fmtDateTime, startOfMonthISO, todayISO } from '../../../core/lib/dates';
import {
  GROUPS, OUTCOMES, PAYMENT, STATUS, TYPES, fmtMin, fmtPct, groupStats, outcomeCounts, removalStats,
  type GroupKey, type Payment, type RemovalStats, type ReportRow,
} from '../domain/removals';
import { removalReport } from '../services/removals';

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = name; a.rel = 'noopener'; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const METRICS: [string, (s: RemovalStats) => string | number][] = [
  ['Remoções', (s) => s.total], ['Concluídas', (s) => s.concluidas], ['Canceladas', (s) => s.canceladas], ['Em aberto', (s) => s.emAberto],
  ['Espera média', (s) => fmtMin(s.esperaMedia)], ['Espera mediana', (s) => fmtMin(s.esperaMediana)], ['Espera máxima', (s) => fmtMin(s.esperaMax)],
  ['Solicitação → aceite (média)', (s) => fmtMin(s.aceiteMedio)], ['Solicitação → chegada (média)', (s) => fmtMin(s.chegadaMedia)],
  ['Cumpriu a 1ª previsão', (s) => fmtPct(s.cumprePrimeira)], ['Cumpriu a última previsão', (s) => fmtPct(s.cumpreUltima)],
  ['Atraso médio vs 1ª previsão', (s) => fmtMin(s.atrasoMedioPrimeira)], ['Mudanças de previsão', (s) => s.mudancasPrevisao],
  ['Remoções com previsão alterada', (s) => s.comMudanca], ['Sem previsão', (s) => s.semPrevisao],
];

export default function RemovalsDashboardPage() {
  const toast = useToast();
  const [from, setFrom] = useState(startOfMonthISO(todayISO()));
  const [to, setTo] = useState(todayISO());
  const [rows, setRows] = useState<ReportRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [group, setGroup] = useState<GroupKey>('provider');
  const [type, setType] = useState('');
  const [includeDemo, setIncludeDemo] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setRows(null);
    removalReport(from, to).then((r) => { setRows(r); setError(null); }).catch((e) => setError(friendlyError(e)));
  }, [from, to]);
  useEffect(load, [load]);

  const R = useMemo(() => (rows ?? []).filter((r) => (includeDemo || !r.is_demo) && (!type || r.removal_type === type)), [rows, includeDemo, type]);
  const by = (p: Payment) => removalStats(R.filter((r) => r.payment_responsibility === p));
  const all = removalStats(R); const solar = by('SOLAR'); const ops = by('OPS'); const indef = by('A_DEFINIR');
  const groups = useMemo(() => groupStats(R, group), [R, group]);
  const outs = useMemo(() => outcomeCounts(R), [R]);
  const imported = R.filter((r) => r.entry_mode === 'IMPORTACAO');
  const avgFill = (list: ReportRow[]) => { const a = list.map((r) => r.fill_seconds).filter((x): x is number => x !== null); return a.length ? Math.round(a.reduce((s, x) => s + x, 0) / a.length) : null; };
  const demoCount = (rows ?? []).filter((r) => r.is_demo).length;

  const exportXlsx = async () => {
    setBusy(true);
    try {
      const ExcelJS = (await import('exceljs')).default;
      const wb = new ExcelJS.Workbook(); wb.creator = 'CIA EXPERIENCE';
      const ws = wb.addWorksheet('SOLAR x OPS');
      ws.addRows([['Gestão de Remoções — SOLAR × OPS'], [`Período: ${from} a ${to}${type ? ` · tipo ${TYPES[type as keyof typeof TYPES]}` : ''}${includeDemo ? ' · INCLUI DEMONSTRAÇÃO' : ''}`], [],
        ['Indicador', 'SOLAR', 'OPS', 'A DEFINIR', 'Total'], ...METRICS.map(([l, f]) => [l, f(solar), f(ops), f(indef), f(all)])]);
      ws.getRow(1).font = { bold: true, size: 14 }; ws.getRow(4).font = { bold: true }; ws.getColumn(1).width = 36; [2, 3, 4, 5].forEach((c) => { ws.getColumn(c).width = 16; });
      const wg = wb.addWorksheet(`Por ${GROUPS[group]}`.slice(0, 30));
      wg.addRow([GROUPS[group], 'Total', 'SOLAR', 'OPS', 'Espera média SOLAR', 'Espera média OPS', '1ª previsão SOLAR', '1ª previsão OPS', 'Atraso médio']).font = { bold: true };
      groups.forEach((g) => wg.addRow([g.group, g.all.total, g.solar.total, g.ops.total, fmtMin(g.solar.esperaMedia), fmtMin(g.ops.esperaMedia), fmtPct(g.solar.cumprePrimeira), fmtPct(g.ops.cumprePrimeira), fmtMin(g.all.atrasoMedioPrimeira)]));
      wg.columns.forEach((c) => { c.width = 20; });
      const wr = wb.addWorksheet('Remoções');
      const cols: [string, (r: ReportRow) => string | number | null][] = [
        ['Código', (r) => r.code], ['Paciente', (r) => r.patient_name], ['Pagamento', (r) => PAYMENT[r.payment_responsibility]], ['Operadora', (r) => r.health_plan],
        ['Prestador', (r) => r.provider], ['Tipo', (r) => TYPES[r.removal_type]], ['Ambulância', (r) => r.ambulance_type], ['Município', (r) => r.origin_city],
        ['Turno', (r) => r.shift], ['Status', (r) => STATUS[r.status]?.label ?? r.status], ['Desfecho', (r) => (r.outcome ? OUTCOMES[r.outcome] ?? r.outcome : null)],
        ['Solicitação', (r) => fmtDateTime(r.requested_at)], ['Aceite', (r) => fmtDateTime(r.accepted_at)], ['1ª previsão', (r) => fmtDateTime(r.first_forecast_at)],
        ['Última previsão', (r) => fmtDateTime(r.current_forecast_at)], ['Nº previsões', (r) => r.forecast_count], ['Chegada', (r) => fmtDateTime(r.arrived_at)],
        ['Espera (min)', (r) => r.wait_min], ['Aceite (min)', (r) => r.accept_min], ['Chegada (min)', (r) => r.arrival_min], ['Atraso vs 1ª (min)', (r) => r.delay_first_min],
        ['Registro', (r) => (r.entry_mode === 'IMPORTACAO' ? 'Importação' : 'Manual')], ['Preenchimento (s)', (r) => r.fill_seconds], ['Registrado por', (r) => r.created_by_name],
      ];
      wr.addRow(cols.map((c) => c[0])).font = { bold: true };
      R.forEach((r) => wr.addRow(cols.map((c) => c[1](r))));
      wr.columns.forEach((c) => { c.width = 18; });
      const buf = await wb.xlsx.writeBuffer();
      download(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `remocoes_${from}_${to}.xlsx`);
    } catch (e) { toast('error', friendlyError(e)); } finally { setBusy(false); }
  };

  if (error) return <ErrorBox error={error} onRetry={load} />;
  return (
    <div className="stack cx-report">
      <PageHeader title="Painel de Remoções — SOLAR × OPS" subtitle="Tempos de espera, aceite, chegada e cumprimento das previsões, separados pela responsabilidade do pagamento."
        actions={<div className="row no-print">
          <button className="btn btn-secondary" onClick={() => window.print()}><Icon name="download" size={16} /> PDF</button>
          <button className="btn btn-primary" disabled={busy || !rows} onClick={() => void exportXlsx()}><Icon name="download" size={16} /> {busy ? 'Gerando…' : 'Excel (.xlsx)'}</button>
        </div>} />
      <section className="card stack-sm no-print">
        <div className="row wrap">
          <label className="field"><span className="field-label">De</span><input className="input" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="field"><span className="field-label">Até</span><input className="input" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
          <label className="field"><span className="field-label">Tipo</span><select className="select" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">Todos</option>{Object.entries(TYPES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          <label className="field"><span className="field-label">Comparar por</span><select className="select" value={group} onChange={(e) => setGroup(e.target.value as GroupKey)}>
            {Object.entries(GROUPS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        </div>
        {demoCount > 0 && <label className="row small"><input type="checkbox" checked={includeDemo} onChange={(e) => setIncludeDemo(e.target.checked)} /> Incluir dados de DEMONSTRAÇÃO ({demoCount})</label>}
      </section>
      <p className="print-only small">Período {from} a {to} · gerado em {fmtDateTime(new Date().toISOString())}</p>
      {includeDemo && <AlertBox kind="warning">Os números incluem registros FICTÍCIOS de demonstração.</AlertBox>}
      {!rows ? <PageLoading /> : (
        <>
          <div className="grid-stats">
            <StatCard label="Remoções" value={all.total} foot={`SOLAR ${solar.total} · OPS ${ops.total} · a definir ${indef.total}`} />
            <StatCard label="Espera mediana" value={fmtMin(all.esperaMediana)} foot={`média ${fmtMin(all.esperaMedia)} · máx. ${fmtMin(all.esperaMax)}`} />
            <StatCard label="Cumpriu a 1ª previsão" value={fmtPct(all.cumprePrimeira)} foot={`última: ${fmtPct(all.cumpreUltima)}`} />
            <StatCard label="Sem previsão" value={all.semPrevisao} accent={all.semPrevisao ? 'var(--warn-700)' : undefined} foot={`${all.mudancasPrevisao} mudança(s) de previsão`} />
          </div>

          <section className="card">
            <h3>SOLAR × OPS</h3>
            <div className="table-wrap"><table className="table">
              <thead><tr><th>Indicador</th><th>SOLAR</th><th>OPS</th><th>A DEFINIR</th><th>Total</th></tr></thead>
              <tbody>{METRICS.map(([l, f]) => <tr key={l}><td>{l}</td><td><strong>{f(solar)}</strong></td><td><strong>{f(ops)}</strong></td><td>{f(indef)}</td><td>{f(all)}</td></tr>)}</tbody>
            </table></div>
            <p className="small muted">Espera = da solicitação (ou da data agendada, nas eletivas) até a chegada. "Cumpriu" = chegou até o horário previsto. Remoções sem chegada registrada não entram nos tempos.</p>
          </section>

          <section className="card">
            <h3>Por {GROUPS[group].toLowerCase()}</h3>
            {groups.length === 0 ? <p className="muted">Sem dados no período.</p> : (
              <div className="table-wrap"><table className="table">
                <thead><tr><th>{GROUPS[group]}</th><th>Total</th><th>SOLAR</th><th>OPS</th><th>Espera média SOLAR</th><th>Espera média OPS</th><th>1ª previsão SOLAR</th><th>1ª previsão OPS</th><th>Atraso médio</th><th>Canceladas</th></tr></thead>
                <tbody>{groups.map((g) => (
                  <tr key={g.group}><td>{g.group}</td><td>{g.all.total}</td><td>{g.solar.total}</td><td>{g.ops.total}</td><td>{fmtMin(g.solar.esperaMedia)}</td><td>{fmtMin(g.ops.esperaMedia)}</td>
                    <td>{fmtPct(g.solar.cumprePrimeira)}</td><td>{fmtPct(g.ops.cumprePrimeira)}</td><td>{fmtMin(g.all.atrasoMedioPrimeira)}</td><td>{g.all.canceladas}</td></tr>
                ))}</tbody>
              </table></div>
            )}
          </section>

          <div className="grid grid-2">
            <ChartCard title="Desfechos e cancelamentos" data={outs}><HBarChart data={outs} /></ChartCard>
            <ChartCard title="Forma de registro" subtitle="Ganho de produtividade da importação do e-mail"
              data={[{ label: 'Importação de texto', value: imported.length }, { label: 'Manual', value: R.length - imported.length }]}>
              <HBarChart data={[{ label: 'Importação de texto', value: imported.length }, { label: 'Manual', value: R.length - imported.length }]} />
              <p className="small muted">Tempo médio de preenchimento: importação {avgFill(imported) ?? '—'} s · manual {avgFill(R.filter((r) => r.entry_mode !== 'IMPORTACAO')) ?? '—'} s.</p>
            </ChartCard>
          </div>
        </>
      )}
    </div>
  );
}
