/** Lista de remoções: em andamento (com previsão vencida em destaque) e histórico recente. */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Badge, EmptyState, ErrorBox, PageHeader, PageLoading, StatCard, Tabs, TextInput } from '../../../core/components/ui';
import { Icon } from '../../../core/components/Icon';
import { friendlyError } from '../../../core/lib/errors';
import { fmtDateTime } from '../../../core/lib/dates';
import { normalize } from '../../../core/lib/text';
import { useAuth } from '../../../core/auth/AuthProvider';
import { PAYMENT, STATUS, TYPES, type Removal } from '../domain/removals';
import { listRemovals } from '../services/removals';

type Tab = 'abertas' | 'todas';
export const forecastLate = (r: Removal, now = Date.now()) =>
  !r.arrived_at && r.status !== 'CANCELADA' && r.status !== 'CONCLUIDA' && !!r.current_forecast_at && new Date(r.current_forecast_at).getTime() < now;

export default function RemovalsListPage() {
  const { hasCap } = useAuth();
  const nav = useNavigate();
  const [tab, setTab] = useState<Tab>('abertas');
  const [rows, setRows] = useState<Removal[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const load = useCallback(() => {
    listRemovals(tab === 'abertas' ? { open: true } : { days: 60 }).then((r) => { setRows(r); setError(null); }).catch((e) => setError(friendlyError(e)));
  }, [tab]);
  useEffect(() => { setRows(null); load(); const t = setInterval(load, 30000); return () => clearInterval(t); }, [load]);

  const now = Date.now();
  const list = useMemo(() => (rows ?? []).filter((r) => !q || normalize(`${r.code} ${r.patient_name} ${r.provider ?? ''} ${r.health_plan ?? ''} ${r.origin_city ?? ''}`).includes(normalize(q)))
    .sort((a, b) => Number(forecastLate(b, now)) - Number(forecastLate(a, now)) || b.requested_at.localeCompare(a.requested_at)), [rows, q, now]);

  if (error && !rows) return <ErrorBox error={error} onRetry={load} />;
  const late = (rows ?? []).filter((r) => forecastLate(r, now)).length;
  const noForecast = (rows ?? []).filter((r) => r.forecast_count === 0 && r.status !== 'CANCELADA' && r.status !== 'CONCLUIDA').length;

  return (
    <div className="stack">
      <PageHeader title="Gestão de Remoções" subtitle="Solicitações, previsões, chegada e desfecho. Responsabilidade pelo pagamento (SOLAR / OPS) é informação interna."
        actions={hasCap('hospital_removals', 'removals.edit') && <Link className="btn btn-primary" to="/remocoes/nova"><Icon name="plus" /> Nova remoção</Link>} />
      {tab === 'abertas' && rows && (
        <div className="grid-stats">
          <StatCard label="Em andamento" value={rows.length} />
          <StatCard label="Previsão vencida" value={late} accent={late ? 'var(--crit-700)' : undefined} foot="sem chegada após a previsão atual" />
          <StatCard label="Sem previsão" value={noForecast} accent={noForecast ? 'var(--warn-700, #8a5a00)' : undefined} />
        </div>
      )}
      <Tabs value={tab} onChange={setTab} tabs={[{ value: 'abertas', label: 'Em andamento' }, { value: 'todas', label: 'Últimos 60 dias' }]} />
      <TextInput label="Buscar" value={q} onChange={setQ} placeholder="código, paciente, prestador, operadora, município" />
      {!rows ? <PageLoading /> : list.length === 0 ? <EmptyState icon="route" title={tab === 'abertas' ? 'Nenhuma remoção em andamento' : 'Nenhuma remoção no período'} /> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Código</th><th>Paciente</th><th>Tipo</th><th>Pagamento</th><th>Status</th><th>Previsão atual</th><th>Solicitada</th><th>Prestador</th></tr></thead>
          <tbody>{list.map((r) => (
            <tr key={r.id} className="hbar-click" style={{ cursor: 'pointer' }} onClick={() => nav(`/remocoes/${r.id}`)}>
              <td><Link to={`/remocoes/${r.id}`}>{r.code}</Link></td>
              <td>{r.patient_name}</td>
              <td>{TYPES[r.removal_type]}</td>
              <td><strong>{PAYMENT[r.payment_responsibility]}</strong></td>
              <td><Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge></td>
              <td>{r.current_forecast_at ? fmtDateTime(r.current_forecast_at) : <Badge tone="b-warn">sem previsão</Badge>}
                {forecastLate(r, now) && <> <Badge tone="b-crit">vencida</Badge></>}{r.forecast_count > 1 && <span className="small muted"> ({r.forecast_count}ª)</span>}</td>
              <td>{fmtDateTime(r.requested_at)}</td>
              <td>{r.provider ?? '—'}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </div>
  );
}
