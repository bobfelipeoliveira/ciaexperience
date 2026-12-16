import { Link } from 'react-router-dom';
import { useUrineData } from '../hooks/UrineData';

/** Alertas de coletas na central de serviços. */
export default function UrineHubAttention() {
  const { alerts, loading } = useUrineData();
  const items = alerts.filter((a) => a.severity !== 'info');
  if (loading) return null;
  return <>{items.map((a) => <Link key={a.kind + a.title} to="/alertas"><span>Exames e Coletas · {a.title}</span><b>{a.total}</b></Link>)}</>;
}
