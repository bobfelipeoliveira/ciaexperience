import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { loadDashboard, type Dashboard } from '../services/care';
import { CARE_INDICATORS } from '../pages/CareDashboardPage';

/** Itens de atenção do CIA CARE na central de serviços. */
export default function CareHubAttention() {
  const [d, setD] = useState<Dashboard | null>(null);
  useEffect(() => { loadDashboard().then(setD).catch(() => setD(null)); }, []);
  if (!d) return null;
  return <>{CARE_INDICATORS.filter((i) => i.attention && (d[i.key] ?? 0) > 0).map((i) => <Link key={i.key} to={i.to}><span>CIA CARE · {i.label}</span><b>{d[i.key]}</b></Link>)}</>;
}
