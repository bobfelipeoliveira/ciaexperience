import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { loadAttentionExtra, loadDashboard, type Dashboard } from '../services/care';
import { CARE_INDICATORS, EXTRA_ATTENTION } from '../pages/CareDashboardPage';

/** Itens de atenção do CIA CARE na central de serviços. */
export default function CareHubAttention() {
  const [d, setD] = useState<Dashboard | null>(null);
  const [x, setX] = useState<Record<string, number>>({});
  useEffect(() => { loadDashboard().then(setD).catch(() => setD(null)); void loadAttentionExtra().then(setX); }, []);
  if (!d) return null;
  return <>{EXTRA_ATTENTION.filter((i) => (x[i.key] ?? 0) > 0).map((i) => <Link key={i.key} to={i.to}><span>Acompanhamento · {i.label}</span><b>{x[i.key]}</b></Link>)}{CARE_INDICATORS.filter((i) => i.attention && (d[i.key] ?? 0) > 0).map((i) => <Link key={i.key} to={i.to}><span>Acompanhamento · {i.label}</span><b>{d[i.key]}</b></Link>)}</>;
}
