import { useCallback, useEffect, useState } from 'react';
import { EmptyState, ErrorBox, PageHeader, PageLoading } from '../../../core/components/ui';
import { friendlyError } from '../../../core/lib/errors';
import { fmtDateTime } from '../../../core/lib/dates';
import { loadAudit, type AuditRow } from '../services/connect';

const STATUS: Record<string, string> = { PENDENTE: 'Enviando', ACEITA: 'Aceita pela Meta', ENVIADA: 'Enviada', ENTREGUE: 'Entregue', LIDA: 'Lida', FALHOU: 'Falhou' };

/** Auditoria de respostas: quem respondeu e quando. Não mostra o texto nem o telefone completo. */
export default function AuditPage() {
  const [days, setDays] = useState(30);
  const [rows, setRows] = useState<AuditRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => { setRows(null); loadAudit(days).then(setRows).catch((e) => setError(friendlyError(e))); }, [days]);
  useEffect(reload, [reload]);
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  return (
    <div className="stack">
      <PageHeader title="Auditoria de respostas" subtitle="Central de Atendimento · quem respondeu e quando (sem o conteúdo das mensagens)"
        actions={<select className="select" value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Período">
          {[7, 30, 90, 365].map((d) => <option key={d} value={d}>Últimos {d} dias</option>)}
        </select>} />
      {!rows ? <PageLoading /> : rows.length === 0 ? <EmptyState icon="shield" title="Nenhuma resposta no período" /> : (
        <div className="table-wrap card" style={{ padding: 0 }}>
          <table className="table">
            <thead><tr><th>Data e hora</th><th>Quem respondeu</th><th>Contato</th><th>Situação</th></tr></thead>
            <tbody>{rows.map((r, i) => (
              <tr key={i}><td>{fmtDateTime(r.at)}</td><td>{r.user_name ?? 'Usuário removido'}</td><td className="mono">{r.contact_end}</td><td>{STATUS[r.status] ?? r.status}</td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}
