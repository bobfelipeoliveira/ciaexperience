import { useCallback, useEffect, useState } from 'react';
import { Badge } from '../../../core/components/ui';
import { fmtDate, todayISO } from '../../../core/lib/dates';
import { friendlyError } from '../../../core/lib/errors';
import { loadDoctors, loadPatients, loadVisits, type CareVisit, type PatientRow } from '../services/care';
import { VISIT_KIND, VISIT_STATUS, visitStatus } from '../domain/labels';
import { NewVisitModal, VisitActionModal } from '../pages/AgendaPage';

/** Agenda do paciente dentro da ficha (mesmas ações da Agenda médica). */
export function PatientVisits({ patientId, canEdit, onChanged }: { patientId: string; canEdit: boolean; onChanged: () => void }) {
  const [visits, setVisits] = useState<CareVisit[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [action, setAction] = useState<{ v: CareVisit; kind: 'REALIZADA' | 'REAGENDAR' | 'CANCELAR' } | null>(null);
  const [ctx, setCtx] = useState<{ p: PatientRow; doctors: Awaited<ReturnType<typeof loadDoctors>> } | null>(null);
  const reload = useCallback(() => { loadVisits(patientId).then(setVisits).catch((e) => setErr(friendlyError(e))); }, [patientId]);
  useEffect(reload, [reload]);
  const today = todayISO();
  async function openNew() {
    try {
      const [ps, doctors] = await Promise.all([loadPatients(), loadDoctors()]);
      const p = ps.find((x) => x.id === patientId); if (p) setCtx({ p, doctors });
    } catch (e) { setErr(friendlyError(e)); }
  }
  const done = () => { setAction(null); setCtx(null); reload(); onChanged(); };
  const list = (visits ?? []).slice().sort((a, b) => b.scheduled_for.localeCompare(a.scheduled_for)).slice(0, 8);
  return (
    <div className="stack-sm">
      <div className="row-between"><h3 className="section-title">Agenda do paciente</h3>{canEdit && <button className="btn btn-secondary btn-sm" onClick={() => void openNew()}>Agendar</button>}</div>
      {err && <p className="small">{err}</p>}
      {visits && visits.length === 0 && <p className="muted small">Nenhuma visita registrada na agenda.</p>}
      {list.map((v) => { const st = visitStatus(v.status, v.scheduled_for, today); return (
        <div key={v.id} className="row-between small">
          <span><b>{fmtDate(v.scheduled_for)}</b> · {VISIT_KIND[v.kind]}{v.doctor_name ? ` · ${v.doctor_name}` : ''}{v.done_at && v.done_at !== v.scheduled_for ? ` · realizada em ${fmtDate(v.done_at)}` : ''}</span>
          <span className="row"><Badge tone={VISIT_STATUS[st].tone}>{VISIT_STATUS[st].label}</Badge>
            {canEdit && v.status === 'PREVISTA' && <>
              {v.scheduled_for <= today && <button className="btn btn-ghost btn-sm" onClick={() => setAction({ v, kind: 'REALIZADA' })}>Realizada</button>}
              <button className="btn btn-ghost btn-sm" onClick={() => setAction({ v, kind: 'REAGENDAR' })}>Reagendar</button>
              <button className="btn btn-ghost btn-sm" onClick={() => setAction({ v, kind: 'CANCELAR' })}>Cancelar</button></>}
          </span>
        </div>); })}
      {action && <VisitActionModal {...action} onClose={() => setAction(null)} onDone={done} />}
      {ctx && <NewVisitModal patients={[ctx.p]} initial={ctx.p} doctors={ctx.doctors} onClose={() => setCtx(null)} onDone={done} />}
    </div>
  );
}
