import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, EmptyState, ErrorBox, PageHeader, PageLoading, StatCard } from '../../../core/components/ui';
import { friendlyError } from '../../../core/lib/errors';
import { fmtDateTime } from '../../../core/lib/dates';
import { normalize } from '../../../core/lib/text';
import { useAuth } from '../../../core/auth/AuthProvider';
import { loadPatients, type PatientRow } from '../services/care';
import { CARE_SITUATION, ELIGIBILITY } from '../domain/labels';
import { EpisodeQuickEdit } from '../components/EpisodeQuickEdit';

type F = 'EM_AVALIACAO' | 'SEM_REGISTRO' | 'ELEGIVEL' | 'NAO_ELEGIVEL';

/** Avaliações e elegibilidade: fila da Comissão (competência II da ata de 21/12/2026). */
export default function EligibilityPage() {
  const { hasCap } = useAuth();
  const canEdit = hasCap('palliative_care', 'care.edit');
  const [rows, setRows] = useState<PatientRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [f, setF] = useState<F>('EM_AVALIACAO');
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState<PatientRow | null>(null);
  const reload = useCallback(() => { loadPatients().then((r) => { setRows(r); setError(null); }).catch((e) => setError(friendlyError(e))); }, []);
  useEffect(reload, [reload]);
  const active = useMemo(() => (rows ?? []).filter((r) => r.episode && r.episode.status !== 'ENCERRADO'), [rows]);
  const of = (k: F) => active.filter((r) => (k === 'SEM_REGISTRO' ? !r.episode?.eligibility : r.episode?.eligibility === k));
  const list = of(f).filter((r) => !q || normalize(`${r.full_name} ${r.external_id ?? ''}`).includes(normalize(q)));
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!rows) return <PageLoading />;
  return (
    <div className="stack">
      <PageHeader title="Avaliações e elegibilidade" subtitle="Fila da Comissão: quem está em avaliação e as decisões registradas. A decisão é sempre da equipe; o sistema não sugere elegibilidade." />
      <div className="grid grid-stats">
        <StatCard label="Em avaliação" value={of('EM_AVALIACAO').length} onClick={() => setF('EM_AVALIACAO')} />
        <StatCard label="Sem registro de elegibilidade" value={of('SEM_REGISTRO').length} onClick={() => setF('SEM_REGISTRO')} />
        <StatCard label="Elegíveis" value={of('ELEGIVEL').length} onClick={() => setF('ELEGIVEL')} />
        <StatCard label="Não elegíveis" value={of('NAO_ELEGIVEL').length} onClick={() => setF('NAO_ELEGIVEL')} />
      </div>
      <div className="toolbar">
        <input className="input" style={{ maxWidth: 300 }} placeholder="Buscar paciente" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar paciente" />
        <span className="muted small">{list.length} paciente(s)</span>
      </div>
      {list.length === 0 ? <EmptyState icon="check" title="Nenhum paciente nesta lista" /> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>Paciente</th><th>Operadora</th><th>Região</th><th>Situação do acompanhamento</th><th>Elegibilidade</th>{canEdit && <th></th>}</tr></thead><tbody>
          {list.map((r) => { const ep = r.episode!; return (
            <tr key={r.id}>
              <td><Link to={`/care/pacientes/${r.id}`}><b>{r.social_name || r.full_name}</b></Link></td>
              <td>{r.health_plan ?? '—'}</td><td>{r.neighborhood ?? '—'}</td>
              <td>{ep.care_situation ? <Badge tone={CARE_SITUATION[ep.care_situation]?.tone ?? 'b-neutral'}>{CARE_SITUATION[ep.care_situation]?.label ?? ep.care_situation}</Badge> : '—'}</td>
              <td>{ep.eligibility ? <><Badge tone={ELIGIBILITY[ep.eligibility].tone}>{ELIGIBILITY[ep.eligibility].label}</Badge>
                <div className="muted small">{ep.eligibility_by_name}{ep.eligibility_at ? ` · ${fmtDateTime(ep.eligibility_at)}` : ''}</div></> : <span className="muted">não registrada</span>}</td>
              {canEdit && <td><button className="btn btn-secondary btn-sm" onClick={() => setEdit(r)}>Atualizar</button></td>}
            </tr>); })}
        </tbody></table></div>
      )}
      {edit?.episode && <EpisodeQuickEdit ep={edit.episode} patientName={edit.full_name} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload(); }} />}
    </div>
  );
}
