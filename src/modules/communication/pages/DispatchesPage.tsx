/** Acionamentos: em aberto (com previsão vencida em destaque) e indicadores individuais por tipo de acionamento. */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge, EmptyState, ErrorBox, PageHeader, PageLoading, StatCard, Tabs, useToast } from '../../../core/components/ui';
import { Icon } from '../../../core/components/Icon';
import { friendlyError } from '../../../core/lib/errors';
import { fmtDateTime, startOfMonthISO, todayISO } from '../../../core/lib/dates';
import { useAuth } from '../../../core/auth/AuthProvider';
import { DISPATCH_KIND, DISPATCH_STATUS, type DispatchKind } from '../domain/importers';
import { dispatchStats } from '../domain/productivity';
import { openDispatches, reportDispatches, type Dispatch } from '../services/attendance';
import { DispatchModal } from '../components/AttendancePanel';

const fmtMin = (v: number | null) => (v === null ? '—' : v >= 120 ? `${Math.floor(v / 60)} h ${Math.round(v % 60)} min` : `${Math.round(v)} min`);

export default function DispatchesPage() {
  const { hasCap } = useAuth();
  const toast = useToast();
  const canReports = hasCap('communication', 'connect.reports');
  const canTab = hasCap('communication', 'connect.tabulate');
  const [tab, setTab] = useState<'abertos' | 'indicadores'>('abertos');
  const [open, setOpen] = useState<Dispatch[] | null>(null);
  const [rows, setRows] = useState<Dispatch[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [from, setFrom] = useState(startOfMonthISO(todayISO()));
  const [to, setTo] = useState(todayISO());
  const [edit, setEdit] = useState<Dispatch | null | 'new'>(null);
  const [busy, setBusy] = useState(false);

  const loadOpen = useCallback(() => { openDispatches().then((r) => { setOpen(r); setError(null); }).catch((e) => setError(friendlyError(e))); }, []);
  useEffect(() => { loadOpen(); const t = setInterval(loadOpen, 30000); return () => clearInterval(t); }, [loadOpen]);
  useEffect(() => {
    if (tab !== 'indicadores' || !canReports) return;
    setRows(null);
    reportDispatches(from, to).then(setRows).catch((e) => setError(friendlyError(e)));
  }, [tab, from, to, canReports]);

  const now = Date.now();
  const late = (open ?? []).filter((d) => d.forecast_at && new Date(d.forecast_at).getTime() < now);
  const stats = useMemo(() => dispatchStats((rows ?? []).filter((r) => !r.is_demo)), [rows]);

  const exportXlsx = async () => {
    if (!rows) return;
    setBusy(true);
    try {
      const ExcelJS = (await import('exceljs')).default;
      const wb = new ExcelJS.Workbook(); wb.creator = 'CIA EXPERIENCE';
      const ws = wb.addWorksheet('Por tipo');
      ws.addRow(['Acionamento', 'Total', 'Realizados', 'Não realizados', 'Cancelados', 'Em aberto', 'Sem previsão', 'Cumpriu a previsão (%)', 'Mediana até realização (min)', 'Mediana até retorno (min)']).font = { bold: true };
      stats.forEach((s) => ws.addRow([DISPATCH_KIND[s.kind as DispatchKind] ?? s.kind, s.total, s.realizados, s.naoRealizados, s.cancelados, s.abertos, s.semPrevisao, s.cumprePrevisao, s.tempoRealizacaoMediana, s.tempoRetornoMediana]));
      ws.columns.forEach((c) => { c.width = 20; });
      const wr = wb.addWorksheet('Acionamentos');
      wr.addRow(['Código', 'Tipo', 'Paciente', 'Responsável', 'Motivo', 'Acionado', 'Previsão', 'Retorno', 'Realização', 'Status', 'Turno', 'Registro', 'Registrado por']).font = { bold: true };
      rows.forEach((d) => wr.addRow([d.code, DISPATCH_KIND[d.kind], d.patient_name, d.responsible, d.reason, fmtDateTime(d.triggered_at), fmtDateTime(d.forecast_at), fmtDateTime(d.returned_at), fmtDateTime(d.done_at), DISPATCH_STATUS[d.status]?.label, d.shift, d.entry_mode === 'IMPORTACAO' ? 'Importação' : 'Manual', d.created_by_name]));
      wr.columns.forEach((c) => { c.width = 18; });
      const buf = await wb.xlsx.writeBuffer();
      const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const a = document.createElement('a'); a.href = url; a.download = `acionamentos_${from}_${to}.xlsx`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) { toast('error', friendlyError(e)); } finally { setBusy(false); }
  };

  if (error && !open) return <ErrorBox error={error} onRetry={loadOpen} />;
  return (
    <div className="stack cx-report">
      <PageHeader title="Acionamentos" subtitle="Enfermagem, médico, telemedicina, remoção, laboratório, farmácia, equipamentos, recargas, materiais, coordenação e operadora — cada um com responsável, previsão, retorno e realização."
        actions={<div className="row no-print">
          {canTab && <button className="btn btn-primary" onClick={() => setEdit('new')}><Icon name="plus" size={16} /> Acionamento avulso</button>}
          {tab === 'indicadores' && <>
            <button className="btn btn-secondary" onClick={() => window.print()}><Icon name="download" size={16} /> PDF</button>
            <button className="btn btn-secondary" disabled={busy || !rows} onClick={() => void exportXlsx()}><Icon name="download" size={16} /> Excel</button>
          </>}
        </div>} />
      <Tabs value={tab} onChange={setTab} tabs={[{ value: 'abertos', label: `Em aberto${open ? ` (${open.length})` : ''}` }, ...(canReports ? [{ value: 'indicadores' as const, label: 'Indicadores' }] : [])]} />
      {tab === 'abertos' && (!open ? <PageLoading /> : (
        <>
          <div className="grid-stats">
            <StatCard label="Em aberto" value={open.length} />
            <StatCard label="Previsão vencida" value={late.length} accent={late.length ? 'var(--crit-700)' : undefined} />
            <StatCard label="Sem previsão" value={open.filter((d) => !d.forecast_at).length} />
          </div>
          {open.length === 0 ? <EmptyState icon="check" title="Nenhum acionamento em aberto" /> : (
            <div className="table-wrap"><table className="table">
              <thead><tr><th>Acionamento</th><th>Paciente</th><th>Responsável</th><th>Acionado</th><th>Previsão</th><th>Status</th><th /></tr></thead>
              <tbody>{[...open].sort((a, b) => Number(!!b.forecast_at && new Date(b.forecast_at).getTime() < now) - Number(!!a.forecast_at && new Date(a.forecast_at).getTime() < now)).map((d) => (
                <tr key={d.id}>
                  <td>{d.code} · {DISPATCH_KIND[d.kind]}{d.reason && <div className="small muted">{d.reason}</div>}</td>
                  <td>{d.patient_name ?? '—'}</td><td>{d.responsible ?? '—'}</td><td>{fmtDateTime(d.triggered_at)}</td>
                  <td>{d.forecast_at ? fmtDateTime(d.forecast_at) : '—'}{d.forecast_at && new Date(d.forecast_at).getTime() < now && <> <Badge tone="b-crit">vencida</Badge></>}</td>
                  <td><Badge tone={DISPATCH_STATUS[d.status].tone}>{DISPATCH_STATUS[d.status].label}</Badge></td>
                  <td>{canTab && <button className="btn btn-ghost btn-sm" onClick={() => setEdit(d)}>Atualizar</button>}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </>
      ))}
      {tab === 'indicadores' && (
        <>
          <section className="card no-print"><div className="row wrap">
            <label className="field"><span className="field-label">De</span><input className="input" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
            <label className="field"><span className="field-label">Até</span><input className="input" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
          </div></section>
          <p className="print-only small">Período {from} a {to}</p>
          {!rows ? <PageLoading /> : stats.length === 0 ? <EmptyState icon="chart" title="Sem acionamentos no período" /> : (
            <div className="table-wrap"><table className="table">
              <thead><tr><th>Acionamento</th><th>Total</th><th>Realizados</th><th>Não realizados</th><th>Cancelados</th><th>Em aberto</th><th>Sem previsão</th><th>Cumpriu a previsão</th><th>Mediana até realização</th><th>Mediana até retorno</th></tr></thead>
              <tbody>{stats.map((s) => (
                <tr key={s.kind}><td>{DISPATCH_KIND[s.kind as DispatchKind] ?? s.kind}</td><td>{s.total}</td><td>{s.realizados}</td><td>{s.naoRealizados}</td><td>{s.cancelados}</td><td>{s.abertos}</td><td>{s.semPrevisao}</td>
                  <td>{s.cumprePrevisao === null ? '—' : `${s.cumprePrevisao}%`}</td><td>{fmtMin(s.tempoRealizacaoMediana)}</td><td>{fmtMin(s.tempoRetornoMediana)}</td></tr>
              ))}</tbody>
            </table></div>
          )}
        </>
      )}
      {edit && <DispatchModal conversationId={null} current={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); loadOpen(); }} />}
    </div>
  );
}
