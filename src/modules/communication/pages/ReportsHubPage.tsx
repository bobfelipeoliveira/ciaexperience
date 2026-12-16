/** Indicadores e Relatórios — acesso a todos os painéis e o ganho de produtividade (manual × importação de texto). */
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { EmptyState, ErrorBox, PageHeader, PageLoading } from '../../../core/components/ui';
import { Icon } from '../../../core/components/Icon';
import { friendlyError } from '../../../core/lib/errors';
import { startOfMonthISO, todayISO } from '../../../core/lib/dates';
import { useAuth } from '../../../core/auth/AuthProvider';
import { productivity } from '../domain/productivity';
import { entryReport, type EntryLog } from '../services/attendance';

const secs = (v: number | null) => (v === null ? '—' : v >= 120 ? `${Math.floor(v / 60)} min ${v % 60} s` : `${v} s`);

export default function ReportsHubPage() {
  const { hasCap, hasRole, isAdmin } = useAuth();
  const [from, setFrom] = useState(startOfMonthISO(todayISO()));
  const [to, setTo] = useState(todayISO());
  const [rows, setRows] = useState<EntryLog[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setRows(null); entryReport(from, to).then((r) => { setRows(r); setError(null); }).catch((e) => setError(friendlyError(e))); }, [from, to]);
  const prod = useMemo(() => productivity(rows ?? []), [rows]);

  const links = [
    { show: hasCap('communication', 'connect.reports'), to: '/connect/indicadores', title: 'Atendimentos e classificações', text: 'Contatos ativos e receptivos, 1ª resposta, SLA, produtividade, horários de pico, reincidências e pendências.' },
    { show: hasCap('communication', 'connect.reports'), to: '/connect/acionamentos', title: 'Acionamentos', text: 'Indicadores individuais por tipo: realização, retorno e cumprimento da previsão.' },
    { show: hasCap('hospital_removals', 'removals.reports'), to: '/remocoes/painel', title: 'Remoções — SOLAR × OPS', text: 'Espera, aceite, chegada, previsões e desfechos por operadora, prestador, município, turno e tipo.' },
    { show: isAdmin || hasRole('urine_collection', ['coordenacao']), to: '/indicadores', title: 'Exames e Coletas', text: 'Indicadores das coletas de urina.' },
    { show: hasCap('palliative_care', 'care.view'), to: '/care', title: 'Acompanhamento Assistencial', text: 'Painel do programa de acompanhamento.' },
  ].filter((l) => l.show);

  return (
    <div className="stack">
      <PageHeader title="Indicadores e Relatórios" subtitle="Todos os painéis em um só lugar. Cada painel mostra apenas o que o seu perfil pode ver." />
      <div className="hub-grid">
        {links.map((l) => (
          <Link key={l.to} to={l.to} className="hub-card"><h3><Icon name="chart" /> {l.title}</h3><p className="small muted">{l.text}</p></Link>
        ))}
      </div>
      <section className="card stack-sm">
        <h3>Produtividade: registro manual × colar texto</h3>
        <p className="small muted">Mede o tempo entre abrir o formulário e confirmar o registro. A "economia" compara as medianas (manual − importação). Tempos acima de 2 horas são desconsiderados nas médias.</p>
        <div className="row wrap">
          <label className="field"><span className="field-label">De</span><input className="input" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="field"><span className="field-label">Até</span><input className="input" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
        </div>
        {error ? <ErrorBox error={error} /> : !rows ? <PageLoading /> : prod.length === 0 ? <EmptyState icon="chart" title="Ainda não há registros no período" /> : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Serviço</th><th>Manuais</th><th>Por texto colado</th><th>% por texto</th><th>Mediana manual</th><th>Mediana colando texto</th><th>Economia por registro</th><th>Economia no período</th><th>Campos faltantes (média)</th></tr></thead>
            <tbody>{prod.map((p) => (
              <tr key={p.service}><td>{p.label}</td><td>{p.manual}</td><td>{p.imported}</td><td>{p.importShare === null ? '—' : `${p.importShare}%`}</td>
                <td>{secs(p.manualMedian)}</td><td>{secs(p.importMedian)}</td><td>{secs(p.savedPerRecord)}</td><td>{p.savedTotalMin === null ? '—' : `${p.savedTotalMin} min`}</td><td>{p.avgMissing ?? '—'}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
    </div>
  );
}
