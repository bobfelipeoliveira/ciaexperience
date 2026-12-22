import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertBox, Badge, EmptyState, ErrorBox, PageHeader, PageLoading } from '../../../core/components/ui';
import { friendlyError } from '../../../core/lib/errors';
import { fmtDateTime } from '../../../core/lib/dates';
import { supabase } from '../../../core/supabase';
import { TASK_STATUS, type TaskStatus } from '../domain/labels';

interface Row { id: string; title: string; status: TaskStatus; assignee_name: string | null; created_at: string; completed_at: string | null; completed_by_name: string | null; patient_id: string; patients: { full_name: string } | null }

/** Acolhimento pós-óbito: pendências criadas automaticamente ao registrar o óbito (contato humano com a família). */
export default function PostDeathPage() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => {
    void supabase.from('care_tasks').select('id,title,status,assignee_name,created_at,completed_at,completed_by_name,patient_id,patients(full_name)')
      .eq('category', 'ACOLHIMENTO').order('created_at', { ascending: false })
      .then(({ data, error: e }) => { if (e) setError(friendlyError(e)); else { setRows((data ?? []) as unknown as Row[]); setError(null); } });
  }, []);
  useEffect(reload, [reload]);
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!rows) return <PageLoading />;
  const open = rows.filter((r) => r.status !== 'CONCLUIDA' && r.status !== 'CANCELADA');
  return (
    <div className="stack">
      <PageHeader title="Acolhimento pós-óbito" subtitle="Acolhimento humano à família após o óbito (competência V da Comissão)" />
      <AlertBox kind="info">Ao encerrar um acompanhamento com o motivo <b>Óbito</b>, o sistema: marca a situação assistencial como óbito, cancela as visitas previstas, preserva todo o histórico e cria aqui uma pendência de acolhimento. <b>Nenhuma mensagem automática é enviada</b>: o contato é feito por uma pessoa da equipe.</AlertBox>
      <p className="small"><b>{open.length}</b> acolhimento(s) em aberto · {rows.length - open.length} concluído(s)</p>
      {rows.length === 0 ? <EmptyState icon="heart" title="Nenhum acolhimento registrado" /> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>Paciente</th><th>Criada em</th><th>Responsável</th><th>Situação</th><th></th></tr></thead><tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td><Link to={`/care/pacientes/${r.patient_id}`}>{r.patients?.full_name ?? 'Paciente'}</Link></td>
              <td>{fmtDateTime(r.created_at)}</td>
              <td>{r.assignee_name ?? <span className="muted">não definido</span>}</td>
              <td><Badge tone={TASK_STATUS[r.status].tone}>{TASK_STATUS[r.status].label}</Badge>{r.completed_at && <div className="muted small">{r.completed_by_name} · {fmtDateTime(r.completed_at)}</div>}</td>
              <td><Link className="btn btn-ghost btn-sm" to="/care/pendencias">Abrir em Pendências</Link></td>
            </tr>))}
        </tbody></table></div>
      )}
    </div>
  );
}
