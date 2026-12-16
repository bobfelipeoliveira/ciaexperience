/** Detalhe da remoção: status, previsões (histórico, nunca sobrescrito), e-mail padronizado e vínculo com o atendimento. */
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Badge, ErrorBox, Modal, PageHeader, PageLoading, SelectInput, TextArea, TextInput, useToast } from '../../../core/components/ui';
import { Icon } from '../../../core/components/Icon';
import { friendlyError } from '../../../core/lib/errors';
import { fmtDateTime } from '../../../core/lib/dates';
import { useAuth } from '../../../core/auth/AuthProvider';
import {
  CANCEL_OUTCOMES, DIRECTIONS, DONE_OUTCOMES, OUTCOMES, PAYMENT, STATUS, TYPES, buildRemovalEmail, fmtMin, forecastInput,
  type RemovalStatus,
} from '../domain/removals';
import { addForecast, deleteRemoval, getRemoval, linkRemoval, logEmailCopied, recentConversations, setStatus, setTime } from '../services/removals';
import { fromLocalInput, toLocalInput } from './RemovalFormPage';

type Data = Awaited<ReturnType<typeof getRemoval>>;
type Dialog =
  | { kind: 'status'; status: RemovalStatus }
  | { kind: 'forecast' } | { kind: 'time' } | { kind: 'link' } | { kind: 'delete' } | null;

const NEXT: { status: RemovalStatus; label: string; icon: 'check' | 'route' | 'pin' | 'x' | 'clock' }[] = [
  { status: 'ACEITA', label: 'Prestador aceitou', icon: 'check' },
  { status: 'A_CAMINHO', label: 'A caminho', icon: 'route' },
  { status: 'NO_LOCAL', label: 'Chegou ao local', icon: 'pin' },
  { status: 'CONCLUIDA', label: 'Concluir', icon: 'check' },
  { status: 'CANCELADA', label: 'Cancelar', icon: 'x' },
];
const minsBetween = (a: string | null, b: string | null) => (a && b ? (new Date(b).getTime() - new Date(a).getTime()) / 60000 : null);

export default function RemovalDetailPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const { hasCap } = useAuth();
  const canEdit = hasCap('hospital_removals', 'removals.edit');
  const canManage = hasCap('hospital_removals', 'removals.manage');
  const canConnect = hasCap('communication', 'connect.view');
  const [d, setD] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  // campos dos diálogos
  const [at, setAt] = useState(''); const [outcome, setOutcome] = useState(''); const [note, setNote] = useState('');
  const [fm, setFm] = useState(''); const [ft, setFt] = useState(''); const [just, setJust] = useState('');
  const [field, setField] = useState<'accepted_at' | 'arrived_at' | 'completed_at'>('arrived_at');
  const [convs, setConvs] = useState<Awaited<ReturnType<typeof recentConversations>>>([]);
  const [showText, setShowText] = useState(false);

  const load = useCallback(() => { if (id) getRemoval(id).then((x) => { setD(x); setError(null); }).catch((e) => setError(friendlyError(e))); }, [id]);
  useEffect(load, [load]);

  const open = (x: Dialog) => {
    setAt(toLocalInput(new Date().toISOString())); setOutcome(''); setNote(''); setFm(''); setFt(''); setJust(''); setDialog(x);
    if (x?.kind === 'link') recentConversations(d?.removal.patient_id ?? null).then(setConvs);
  };
  const run = async (fn: () => Promise<void>, ok: string) => {
    setBusy(true);
    try { await fn(); toast('success', ok); setDialog(null); load(); } catch (e) { toast('error', friendlyError(e)); } finally { setBusy(false); }
  };

  if (error) return <ErrorBox error={error} onRetry={load} />;
  if (!d) return <PageLoading />;
  const r = d.removal;
  const finished = r.status === 'CONCLUIDA' || r.status === 'CANCELADA';
  const editable = canEdit && (!finished || canManage);
  const st = STATUS[r.status];
  const fcIn = forecastInput(fm, ft);

  const copyEmail = async () => {
    const e = buildRemovalEmail(r);
    try {
      await navigator.clipboard.writeText(`${e.subject}\n\n${e.body}`);
      toast('success', 'E-mail copiado (sem a responsabilidade pelo pagamento). Cole no seu e-mail.');
      logEmailCopied(r.id).catch(() => {});
    } catch { toast('error', 'Não foi possível copiar automaticamente. Selecione o texto e copie.'); }
  };

  return (
    <div className="stack">
      <PageHeader title={`Remoção ${r.code}`} subtitle={<>{r.patient_name} · {TYPES[r.removal_type]}{r.direction ? ` · ${DIRECTIONS[r.direction]}` : ''}</>}
        actions={<div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <button className="btn btn-secondary" onClick={copyEmail}><Icon name="mail" /> Copiar e-mail padronizado</button>
          {editable && <Link className="btn btn-ghost" to={`/remocoes/${r.id}/editar`}><Icon name="edit" /> Editar</Link>}
        </div>} />

      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <Badge tone={st.tone}>{st.label}</Badge>
        <span className="rm-pay">PAGAMENTO: <strong>{PAYMENT[r.payment_responsibility]}</strong></span>
        {r.outcome && <Badge tone="b-neutral">Desfecho: {OUTCOMES[r.outcome] ?? r.outcome}</Badge>}
        {r.entry_mode === 'IMPORTACAO' && <Badge tone="b-info">registrada por importação de texto</Badge>}
        {r.is_demo && <Badge tone="b-neutral">demonstração</Badge>}
      </div>

      {editable && !finished && (
        <section className="form-section stack-sm">
          <h3><Icon name="activity" /> Atualizar andamento</h3>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            {NEXT.map((n) => (
              <button key={n.status} className={`btn ${n.status === 'CANCELADA' ? 'btn-ghost' : 'btn-secondary'}`} disabled={r.status === n.status} onClick={() => open({ kind: 'status', status: n.status })}>
                <Icon name={n.icon} /> {n.label}
              </button>
            ))}
            <button className="btn btn-primary" onClick={() => open({ kind: 'forecast' })}><Icon name="clock" /> {r.forecast_count ? 'Nova previsão' : 'Registrar previsão'}</button>
          </div>
        </section>
      )}

      <div className="grid grid-2">
        <section className="card stack-sm">
          <h3>Tempos</h3>
          <dl className="kv">
            <dt>Solicitação</dt><dd>{fmtDateTime(r.requested_at)}</dd>
            <dt>Data da remoção</dt><dd>{r.scheduled_at ? fmtDateTime(r.scheduled_at) : 'A definir'}</dd>
            <dt>Aceite</dt><dd>{r.accepted_at ? `${fmtDateTime(r.accepted_at)} (${fmtMin(minsBetween(r.requested_at, r.accepted_at))})` : '—'}</dd>
            <dt>1ª previsão</dt><dd>{r.first_forecast_at ? fmtDateTime(r.first_forecast_at) : <Badge tone="b-warn">sem previsão</Badge>}</dd>
            <dt>Previsão atual</dt><dd>{r.current_forecast_at ? `${fmtDateTime(r.current_forecast_at)} (${r.forecast_count} previsão(ões))` : '—'}</dd>
            <dt>Chegada efetiva</dt><dd>{r.arrived_at ? `${fmtDateTime(r.arrived_at)} (${fmtMin(minsBetween(r.requested_at, r.arrived_at))} após a solicitação)` : '—'}</dd>
            <dt>Conclusão</dt><dd>{r.completed_at ? fmtDateTime(r.completed_at) : '—'}</dd>
            <dt>Turno</dt><dd>{r.shift ?? '—'}</dd>
          </dl>
          {editable && (r.accepted_at || r.arrived_at || r.completed_at) && <button className="btn btn-ghost btn-sm" onClick={() => open({ kind: 'time' })}>Corrigir um horário</button>}
        </section>
        <section className="card stack-sm">
          <h3>Dados</h3>
          <dl className="kv">
            <dt>Paciente</dt><dd>{r.patient_name} {r.patient_id ? <Badge tone="b-ok">cadastrado</Badge> : <Badge tone="b-warn">sem vínculo ao cadastro</Badge>}</dd>
            <dt>Operadora</dt><dd>{r.health_plan ?? '—'}</dd>
            <dt>Prestador</dt><dd>{r.provider ?? '—'}</dd>
            <dt>Ambulância</dt><dd>{r.ambulance_type ?? '—'}</dd>
            <dt>Origem</dt><dd>{r.origin ?? '—'}{r.origin_city ? ` (${r.origin_city})` : ''}</dd>
            <dt>Destino</dt><dd>{r.destination ?? 'A definir'}</dd>
            <dt>Observações</dt><dd>{r.notes ?? '—'}</dd>
            <dt>Solicitante</dt><dd>{r.requester_name ?? '—'}</dd>
            <dt>Registrado por</dt><dd>{r.created_by_name ?? '—'}</dd>
            <dt>Atendimento</dt><dd>{r.conversation_id ? <Badge tone="b-ok">vinculado</Badge> : '—'} {editable && canConnect && <button className="btn btn-ghost btn-sm" onClick={() => open({ kind: 'link' })}>Vincular atendimento</button>}</dd>
            {r.outcome_note && <><dt>Nota do desfecho</dt><dd>{r.outcome_note}</dd></>}
          </dl>
        </section>
      </div>

      <section className="card stack-sm">
        <h3><Icon name="clock" /> Histórico de previsões (nunca é apagado)</h3>
        {d.forecasts.length === 0 ? <p className="muted small">Nenhuma previsão registrada.</p> : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>#</th><th>Previsão</th><th>Informada</th><th>Por</th><th>Justificativa</th></tr></thead>
            <tbody>{d.forecasts.map((x) => (
              <tr key={x.seq}><td>{x.seq}ª</td><td>{fmtDateTime(x.forecast_at)}{x.informed_minutes ? ` (${x.informed_minutes} min)` : ''}</td>
                <td>{fmtDateTime(x.informed_at)}</td><td>{x.informed_name ?? '—'}</td><td>{x.justification ?? '—'}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </section>

      <section className="card stack-sm">
        <h3><Icon name="history" /> Histórico</h3>
        <ul className="timeline small">
          {d.events.map((e) => (
            <li key={e.id}><strong>{fmtDateTime(e.at)}</strong> · {e.actor_name ?? '—'} · {eventLabel(e.action, e.detail)}</li>
          ))}
        </ul>
        {d.removal.source_text && (
          <div>
            <button className="btn btn-ghost btn-sm" onClick={() => setShowText((v) => !v)}>{showText ? 'Ocultar' : 'Ver'} texto original colado</button>
            {showText && <pre className="cx-pre">{d.removal.source_text}</pre>}
          </div>
        )}
        {canManage && <button className="btn btn-danger btn-sm" onClick={() => open({ kind: 'delete' })}><Icon name="trash" /> Excluir (coordenação)</button>}
      </section>

      {dialog?.kind === 'status' && (
        <Modal title={`${NEXT.find((n) => n.status === dialog.status)?.label}`} onClose={() => setDialog(null)}
          footer={<button className="btn btn-primary" disabled={busy || ((dialog.status === 'CONCLUIDA' || dialog.status === 'CANCELADA') && !outcome)}
            onClick={() => run(() => setStatus(r.id, dialog.status, fromLocalInput(at), outcome || null, note || null), 'Andamento registrado.')}>Confirmar</button>}>
          <div className="stack-sm">
            {dialog.status !== 'CANCELADA' && <TextInput label="Horário" type="datetime-local" value={at} onChange={setAt} hint="Por padrão, agora. Ajuste se aconteceu antes." />}
            {(dialog.status === 'CONCLUIDA' || dialog.status === 'CANCELADA') && (
              <SelectInput label={dialog.status === 'CANCELADA' ? 'Quem cancelou / motivo' : 'Desfecho'} required value={outcome} onChange={setOutcome}
                options={(dialog.status === 'CANCELADA' ? CANCEL_OUTCOMES : DONE_OUTCOMES).map((o) => ({ value: o, label: OUTCOMES[o] }))} />
            )}
            <TextArea label="Observação" value={note} onChange={setNote} maxLength={1000} rows={2} />
          </div>
        </Modal>
      )}
      {dialog?.kind === 'forecast' && (
        <Modal title={r.forecast_count ? 'Nova previsão (a anterior fica no histórico)' : 'Previsão de chegada'} onClose={() => setDialog(null)}
          footer={<button className="btn btn-primary" disabled={busy || !!fcIn.error || (!fcIn.minutes && !fcIn.at) || (r.forecast_count > 0 && just.trim().length < 3)}
            onClick={() => run(() => addForecast(r.id, fcIn.minutes, fcIn.at, just || null), 'Previsão registrada.')}>Registrar</button>}>
          <div className="stack-sm">
            <div className="grid grid-2">
              <TextInput label="Em minutos" inputMode="numeric" value={fm} onChange={(v) => setFm(v.replace(/\D/g, '').slice(0, 4))} placeholder="ex.: 40" />
              <TextInput label="OU horário exato" value={ft} onChange={(v) => setFt(v.slice(0, 5))} placeholder="ex.: 22:30" />
            </div>
            {fcIn.error && <span className="error">{fcIn.error}</span>}
            <TextArea label="Justificativa" required={r.forecast_count > 0} value={just} onChange={setJust} maxLength={500} rows={2}
              hint={r.forecast_count > 0 ? 'Obrigatória: por que a previsão mudou (ex.: prestador informou trânsito).' : 'Opcional na primeira previsão.'} />
          </div>
        </Modal>
      )}
      {dialog?.kind === 'time' && (
        <Modal title="Corrigir horário" onClose={() => setDialog(null)}
          footer={<button className="btn btn-primary" disabled={busy || !at || note.trim().length < 3} onClick={() => run(() => setTime(r.id, field, fromLocalInput(at)!, note), 'Horário corrigido (registrado no histórico).')}>Corrigir</button>}>
          <div className="stack-sm">
            <SelectInput label="Qual horário" value={field} onChange={(v) => setField(v as typeof field)}
              options={[{ value: 'accepted_at', label: 'Aceite' }, { value: 'arrived_at', label: 'Chegada efetiva' }, { value: 'completed_at', label: 'Conclusão' }]} />
            <TextInput label="Horário correto" type="datetime-local" value={at} onChange={setAt} />
            <TextArea label="Motivo da correção" required value={note} onChange={setNote} maxLength={300} rows={2} />
          </div>
        </Modal>
      )}
      {dialog?.kind === 'link' && (
        <Modal title="Vincular a um atendimento" onClose={() => setDialog(null)}>
          {convs.length === 0 ? <p className="muted">Nenhum atendimento recente {r.patient_id ? 'deste paciente' : ''} encontrado.</p> : (
            <ul className="stack-sm">{convs.map((c) => (
              <li key={c.id} className="row" style={{ gap: 8 }}>
                <span>{c.code} · {fmtDateTime(c.opened_at)} · {c.requester_name ?? '—'}</span>
                <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => run(() => linkRemoval(r.id, c.id, null), 'Remoção vinculada ao atendimento.')}>Vincular</button>
              </li>
            ))}</ul>
          )}
        </Modal>
      )}
      {dialog?.kind === 'delete' && (
        <Modal title="Excluir remoção" onClose={() => setDialog(null)}
          footer={<button className="btn btn-danger" disabled={busy || note.trim().length < 3} onClick={() => run(async () => { await deleteRemoval(r.id, note); nav('/remocoes'); }, 'Remoção excluída (fica registrada na auditoria).')}>Excluir</button>}>
          <TextArea label="Motivo da exclusão" required value={note} onChange={setNote} maxLength={300} rows={2} />
        </Modal>
      )}
    </div>
  );
}

function eventLabel(action: string, d: Record<string, unknown>): string {
  switch (action) {
    case 'CRIADA': return 'Remoção registrada';
    case 'PREVISAO': return `Previsão ${d.seq}ª: ${fmtDateTime(String(d.previsao))}${d.justificativa ? ` — ${d.justificativa}` : ''}`;
    case 'STATUS': return `Andamento: ${STATUS[d.status as RemovalStatus]?.label ?? d.status}${d.desfecho ? ` · ${OUTCOMES[String(d.desfecho)] ?? d.desfecho}` : ''}${d.nota ? ` — ${d.nota}` : ''}`;
    case 'EDITADA': return `Alterou: ${Object.keys(d).filter((k) => k !== 'motivo').join(', ')}${d.motivo ? ` — ${d.motivo}` : ''}`;
    case 'VINCULADA': return 'Vinculada a atendimento';
    case 'EMAIL_COPIADO': return 'E-mail padronizado copiado';
    case 'EXCLUIDA': return `Excluída — ${d.motivo}`;
    default: return action;
  }
}
