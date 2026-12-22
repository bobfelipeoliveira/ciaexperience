import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertBox, Badge, EmptyState, ErrorBox, Modal, PageHeader, PageLoading, SelectInput, StatCard, TextArea, TextInput, useToast } from '../../../core/components/ui';
import { Icon } from '../../../core/components/Icon';
import { friendlyError } from '../../../core/lib/errors';
import { addDaysISO, fmtDate, todayISO } from '../../../core/lib/dates';
import { normalize } from '../../../core/lib/text';
import { useAuth } from '../../../core/auth/AuthProvider';
import { createVisit, loadDoctors, loadPatients, loadVisits, updateVisit, type CareVisit, type PatientRow } from '../services/care';
import { ELIGIBILITY, VISIT_KIND, VISIT_STATUS, visitStatus } from '../domain/labels';

type View = 'vencidas' | 'proximas' | 'realizadas' | 'historico' | 'avaliacoes' | 'sem_visita';
type Doctors = Map<string, { rota: string | null; paliativista: string | null }>;

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = name; a.rel = 'noopener'; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export default function AgendaPage() {
  const { hasCap } = useAuth();
  const canEdit = hasCap('palliative_care', 'care.edit');
  const [patients, setPatients] = useState<PatientRow[] | null>(null);
  const [visits, setVisits] = useState<CareVisit[]>([]);
  const [doctors, setDoctors] = useState<Doctors>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>('vencidas');
  const [q, setQ] = useState(''); const [doc, setDoc] = useState(''); const [reg, setReg] = useState(''); const [ops, setOps] = useState('');
  const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  const [action, setAction] = useState<{ v: CareVisit; kind: 'REALIZADA' | 'REAGENDAR' | 'CANCELAR' } | null>(null);
  const [newFor, setNewFor] = useState<PatientRow | 'escolher' | null>(null);
  const today = todayISO();

  const reload = useCallback(async () => {
    try {
      const [p, v, d] = await Promise.all([loadPatients(), loadVisits(), loadDoctors()]);
      setPatients(p); setVisits(v); setDoctors(d); setError(null);
    } catch (e) { setError(friendlyError(e)); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  const byId = useMemo(() => new Map((patients ?? []).map((p) => [p.id, p])), [patients]);
  const active = useMemo(() => (patients ?? []).filter((p) => p.episode && p.episode.status !== 'ENCERRADO'), [patients]);
  const withPrevista = useMemo(() => new Set(visits.filter((v) => v.status === 'PREVISTA').map((v) => v.patient_id)), [visits]);
  const opt = (vals: (string | null | undefined)[]) => [...new Set(vals.filter((x): x is string => !!x))].sort((a, b) => a.localeCompare(b, 'pt-BR')).map((x) => ({ value: x, label: x }));
  const doctorOpts = opt([...visits.map((v) => v.doctor_name), ...[...doctors.values()].flatMap((d) => [d.rota, d.paliativista])]);
  const regionOpts = opt(active.map((p) => p.neighborhood));
  const opsOpts = opt(active.map((p) => p.health_plan));

  const patientOk = (p: PatientRow | undefined, docName: string | null) => {
    if (!p) return false;
    if (q && !normalize(`${p.full_name} ${p.social_name ?? ''} ${p.external_id ?? ''}`).includes(normalize(q))) return false;
    if (reg && p.neighborhood !== reg) return false;
    if (ops && p.health_plan !== ops) return false;
    if (doc) { const d = doctors.get(p.id); if (docName !== doc && d?.rota !== doc && d?.paliativista !== doc) return false; }
    return true;
  };
  const visitRows = useMemo(() => visits.filter((v) => {
    const st = visitStatus(v.status, v.scheduled_for, today);
    if (view === 'vencidas' && st !== 'VENCIDA') return false;
    if (view === 'proximas' && st !== 'PREVISTA') return false;
    if (view === 'realizadas' && st !== 'REALIZADA') return false;
    if (view === 'historico' && !['REAGENDADA', 'CANCELADA'].includes(st)) return false;
    const d = st === 'REALIZADA' ? v.done_at ?? v.scheduled_for : v.scheduled_for;
    if (from && d < from) return false;
    if (to && d > to) return false;
    return patientOk(byId.get(v.patient_id), v.doctor_name);
  }).sort((a, b) => (view === 'realizadas' || view === 'historico' ? b.scheduled_for.localeCompare(a.scheduled_for) : a.scheduled_for.localeCompare(b.scheduled_for))),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [visits, view, q, doc, reg, ops, from, to, byId, doctors, today]);
  const patientRows = useMemo(() => active.filter((p) => {
    if (withPrevista.has(p.id)) return false;
    if (view === 'avaliacoes' && !(p.episode?.eligibility === 'EM_AVALIACAO' || p.episode?.care_situation === 'AGUARDANDO_AVALIACAO_MEDICA')) return false;
    if (view === 'sem_visita' && p.episode?.status !== 'ATIVO') return false;
    return patientOk(p, null);
  }),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [active, withPrevista, view, q, doc, reg, ops, doctors]);

  if (error) return <ErrorBox error={error} onRetry={() => void reload()} />;
  if (!patients) return <PageLoading />;

  const count = {
    vencidas: visits.filter((v) => visitStatus(v.status, v.scheduled_for, today) === 'VENCIDA').length,
    semana: visits.filter((v) => v.status === 'PREVISTA' && v.scheduled_for >= today && v.scheduled_for <= addDaysISO(today, 7)).length,
    realizadas30: visits.filter((v) => v.status === 'REALIZADA' && (v.done_at ?? '') >= addDaysISO(today, -30)).length,
    avaliacoes: active.filter((p) => !withPrevista.has(p.id) && (p.episode?.eligibility === 'EM_AVALIACAO' || p.episode?.care_situation === 'AGUARDANDO_AVALIACAO_MEDICA')).length,
    semVisita: active.filter((p) => p.episode?.status === 'ATIVO' && !withPrevista.has(p.id)).length,
  };
  const isPatientView = view === 'avaliacoes' || view === 'sem_visita';

  async function exportXlsx() {
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Agenda médica');
    if (isPatientView) {
      ws.addRow(['Paciente', 'Nº atendimento', 'Operadora', 'Região', 'Médico de rota', 'Médico paliativista', 'Elegibilidade', 'Última visita']);
      patientRows.forEach((p) => ws.addRow([p.full_name, p.external_id ?? '', p.health_plan ?? '', p.neighborhood ?? '', doctors.get(p.id)?.rota ?? '', doctors.get(p.id)?.paliativista ?? '',
        p.episode?.eligibility ? ELIGIBILITY[p.episode.eligibility]?.label : 'Não registrada', p.episode?.last_visit_at ? fmtDate(p.episode.last_visit_at) : '']));
    } else {
      ws.addRow(['Data prevista', 'Tipo', 'Situação', 'Realizada em', 'Paciente', 'Operadora', 'Região', 'Médico', 'Observação']);
      visitRows.forEach((v) => { const p = byId.get(v.patient_id); ws.addRow([fmtDate(v.scheduled_for), VISIT_KIND[v.kind], VISIT_STATUS[visitStatus(v.status, v.scheduled_for, today)].label,
        v.done_at ? fmtDate(v.done_at) : '', p?.full_name ?? '', p?.health_plan ?? '', p?.neighborhood ?? '', v.doctor_name ?? '', v.notes ?? '']); });
    }
    ws.getRow(1).font = { bold: true };
    ws.columns.forEach((c) => { c.width = 22; });
    const buf = await wb.xlsx.writeBuffer();
    download(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `agenda_medica_${view}_${today}.xlsx`);
  }

  const VIEWS: [View, string, number | null][] = [['vencidas', 'Vencidas', count.vencidas], ['proximas', 'Previstas', null], ['realizadas', 'Realizadas', null],
    ['historico', 'Reagendadas e canceladas', null], ['avaliacoes', 'Avaliações pendentes', count.avaliacoes], ['sem_visita', 'Sem visita programada', count.semVisita]];

  return (
    <div className="stack">
      <PageHeader title="Agenda médica" subtitle="Visitas e avaliações por paciente, médico, região e operadora"
        actions={<>
          <button className="btn btn-secondary" onClick={() => void exportXlsx()}><Icon name="download" size={16} /> Excel</button>
          <button className="btn btn-secondary" onClick={() => window.print()}><Icon name="download" size={16} /> PDF</button>
          {canEdit && <button className="btn btn-primary" onClick={() => setNewFor('escolher')}><Icon name="plus" size={16} /> Agendar</button>}
        </>} />
      <div className="grid grid-stats">
        <StatCard label="Vencidas (confirmar)" value={count.vencidas} onClick={() => setView('vencidas')} />
        <StatCard label="Previstas nos próximos 7 dias" value={count.semana} onClick={() => setView('proximas')} />
        <StatCard label="Realizadas (30 dias)" value={count.realizadas30} onClick={() => setView('realizadas')} />
        <StatCard label="Avaliações pendentes" value={count.avaliacoes} onClick={() => setView('avaliacoes')} />
        <StatCard label="Em acompanhamento sem visita" value={count.semVisita} onClick={() => setView('sem_visita')} />
      </div>
      <div className="chips">
        {VIEWS.map(([v, l, c]) => <button key={v} className="chip" aria-pressed={view === v} onClick={() => setView(v)}>{l}{c ? ` (${c})` : ''}</button>)}
      </div>
      <div className="toolbar">
        <input className="input" style={{ maxWidth: 260 }} placeholder="Paciente ou nº de atendimento" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar paciente" />
        <select className="select" style={{ maxWidth: 220 }} value={doc} onChange={(e) => setDoc(e.target.value)} aria-label="Médico"><option value="">Todos os médicos</option>{doctorOpts.map((o) => <option key={o.value}>{o.value}</option>)}</select>
        <select className="select" style={{ maxWidth: 220 }} value={reg} onChange={(e) => setReg(e.target.value)} aria-label="Região"><option value="">Todas as regiões</option>{regionOpts.map((o) => <option key={o.value}>{o.value}</option>)}</select>
        <select className="select" style={{ maxWidth: 220 }} value={ops} onChange={(e) => setOps(e.target.value)} aria-label="Operadora"><option value="">Todas as operadoras</option>{opsOpts.map((o) => <option key={o.value}>{o.value}</option>)}</select>
        {!isPatientView && <>
          <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="De" style={{ maxWidth: 160 }} />
          <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="Até" style={{ maxWidth: 160 }} />
        </>}
        <span className="muted small">{isPatientView ? patientRows.length : visitRows.length} registro(s)</span>
      </div>
      {view === 'vencidas' && count.vencidas > 0 && <AlertBox kind="warning">Visitas previstas com data passada. Confirme com o médico se aconteceram (<b>Realizada</b>), <b>Reagende</b> ou <b>Cancele</b> informando o motivo. Datas trazidas da planilha aparecem aqui até serem confirmadas.</AlertBox>}

      {isPatientView ? (
        patientRows.length === 0 ? <EmptyState icon="check" title="Nenhum paciente nesta lista" /> : (
          <div className="table-wrap"><table className="table"><thead><tr><th>Paciente</th><th>Operadora</th><th>Região</th><th>Médico de rota</th><th>Médico paliativista</th><th>Elegibilidade</th><th>Última visita</th>{canEdit && <th></th>}</tr></thead><tbody>
            {patientRows.map((p) => (
              <tr key={p.id}>
                <td><Link to={`/care/pacientes/${p.id}`}><b>{p.social_name || p.full_name}</b></Link></td>
                <td>{p.health_plan ?? '—'}</td><td>{p.neighborhood ?? '—'}</td>
                <td>{doctors.get(p.id)?.rota ?? <span className="muted">não definido</span>}</td><td>{doctors.get(p.id)?.paliativista ?? '—'}</td>
                <td>{p.episode?.eligibility ? <Badge tone={ELIGIBILITY[p.episode.eligibility].tone}>{ELIGIBILITY[p.episode.eligibility].label}</Badge> : <span className="muted">não registrada</span>}</td>
                <td>{p.episode?.last_visit_at ? fmtDate(p.episode.last_visit_at) : '—'}</td>
                {canEdit && <td><button className="btn btn-secondary btn-sm" onClick={() => setNewFor(p)}>Agendar</button></td>}
              </tr>))}
          </tbody></table></div>)
      ) : visitRows.length === 0 ? <EmptyState icon="calendar" title="Nenhuma visita nesta lista" /> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>Data</th><th>Tipo</th><th>Paciente</th><th>Operadora</th><th>Região</th><th>Médico</th><th>Situação</th>{canEdit && <th></th>}</tr></thead><tbody>
          {visitRows.map((v) => { const p = byId.get(v.patient_id); const st = visitStatus(v.status, v.scheduled_for, today); return (
            <tr key={v.id}>
              <td><b>{fmtDate(v.scheduled_for)}</b>{v.done_at && v.done_at !== v.scheduled_for && <div className="muted small">realizada em {fmtDate(v.done_at)}</div>}</td>
              <td>{VISIT_KIND[v.kind]}</td>
              <td>{p ? <Link to={`/care/pacientes/${p.id}`}>{p.social_name || p.full_name}</Link> : '—'}{v.source === 'PLANILHA' && <div className="muted small">data da planilha</div>}</td>
              <td>{p?.health_plan ?? '—'}</td><td>{p?.neighborhood ?? '—'}</td><td>{v.doctor_name ?? <span className="muted">não definido</span>}</td>
              <td><Badge tone={VISIT_STATUS[st].tone}>{VISIT_STATUS[st].label}</Badge>{v.notes && <div className="muted small">{v.notes}</div>}</td>
              {canEdit && <td className="row">{v.status === 'PREVISTA' && <>
                {v.scheduled_for <= today && <button className="btn btn-secondary btn-sm" onClick={() => setAction({ v, kind: 'REALIZADA' })}>Realizada</button>}
                <button className="btn btn-ghost btn-sm" onClick={() => setAction({ v, kind: 'REAGENDAR' })}>Reagendar</button>
                <button className="btn btn-ghost btn-sm" onClick={() => setAction({ v, kind: 'CANCELAR' })}>Cancelar</button></>}</td>}
            </tr>); })}
        </tbody></table></div>
      )}
      {action && <VisitActionModal {...action} patient={byId.get(action.v.patient_id)} onClose={() => setAction(null)} onDone={() => { setAction(null); void reload(); }} />}
      {newFor && <NewVisitModal patients={active} initial={newFor === 'escolher' ? null : newFor} doctors={doctors} onClose={() => setNewFor(null)} onDone={() => { setNewFor(null); void reload(); }} />}
    </div>
  );
}

export function VisitActionModal({ v, kind, patient, onClose, onDone }: { v: CareVisit; kind: 'REALIZADA' | 'REAGENDAR' | 'CANCELAR'; patient?: PatientRow; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const today = todayISO();
  const [date, setDate] = useState(kind === 'REALIZADA' ? (v.scheduled_for <= today ? v.scheduled_for : today) : '');
  const [notes, setNotes] = useState('');
  const [doctor, setDoctor] = useState(v.doctor_name ?? '');
  const [busy, setBusy] = useState(false);
  const title = { REALIZADA: 'Confirmar visita realizada', REAGENDAR: 'Reagendar visita', CANCELAR: 'Cancelar visita' }[kind];
  async function save() {
    setBusy(true);
    try { await updateVisit(v.id, kind, { date: date || null, notes: notes || null, doctor: doctor || null }); toast('success', 'Agenda atualizada.'); onDone(); }
    catch (e) { toast('error', friendlyError(e)); } finally { setBusy(false); }
  }
  const ok = kind === 'CANCELAR' ? notes.trim().length >= 3 : !!date;
  return (
    <Modal title={title} onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Voltar</button><button className="btn btn-primary" disabled={busy || !ok} onClick={() => void save()}>Salvar</button></>}>
      <div className="stack-sm">
        <p className="small"><b>{patient?.full_name ?? 'Paciente'}</b> · {VISIT_KIND[v.kind]} prevista para {fmtDate(v.scheduled_for)}</p>
        {kind === 'REALIZADA' && <TextInput label="Data em que aconteceu" type="date" value={date} onChange={setDate} max={today} required />}
        {kind === 'REAGENDAR' && <><TextInput label="Nova data" type="date" value={date} onChange={setDate} min={addDaysISO(today, -30)} required /><TextInput label="Médico" value={doctor} onChange={setDoctor} maxLength={150} /></>}
        <TextArea label={kind === 'CANCELAR' ? 'Motivo do cancelamento' : 'Observação (opcional)'} value={notes} onChange={setNotes} maxLength={500} required={kind === 'CANCELAR'}
          hint="Somente informação administrativa. A evolução clínica fica no prontuário oficial." />
      </div>
    </Modal>
  );
}

export function NewVisitModal({ patients, initial, doctors, onClose, onDone }: { patients: PatientRow[]; initial: PatientRow | null; doctors: Doctors; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [pid, setPid] = useState(initial?.id ?? '');
  const p = patients.find((x) => x.id === pid);
  const [kind, setKind] = useState(p?.episode?.eligibility === 'EM_AVALIACAO' || p?.episode?.care_situation === 'AGUARDANDO_AVALIACAO_MEDICA' ? 'AVALIACAO' : 'VISITA');
  const [date, setDate] = useState('');
  const [doctor, setDoctor] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const docDefault = pid ? doctors.get(pid)?.rota ?? '' : '';
  async function save() {
    setBusy(true);
    try { await createVisit({ patient_id: pid, kind, scheduled_for: date, doctor_name: doctor || undefined, notes: notes || undefined }); toast('success', 'Visita agendada.'); onDone(); }
    catch (e) { toast('error', friendlyError(e)); } finally { setBusy(false); }
  }
  return (
    <Modal title="Agendar visita ou avaliação" onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Voltar</button><button className="btn btn-primary" disabled={busy || !pid || !date} onClick={() => void save()}>Agendar</button></>}>
      <div className="stack-sm">
        {initial ? <p className="small"><b>{initial.full_name}</b> · {[initial.health_plan, initial.neighborhood].filter(Boolean).join(' · ')}</p>
          : <SelectInput label="Paciente" value={pid} onChange={setPid} required options={patients.map((x) => ({ value: x.id, label: `${x.full_name}${x.neighborhood ? ` · ${x.neighborhood}` : ''}` }))} />}
        <SelectInput label="Tipo" value={kind} onChange={setKind} options={Object.entries(VISIT_KIND).map(([value, label]) => ({ value, label }))} />
        <TextInput label="Data" type="date" value={date} onChange={setDate} min={addDaysISO(todayISO(), -365)} required />
        <TextInput label="Médico" value={doctor} onChange={setDoctor} maxLength={150} placeholder={docDefault || 'Nome do médico'} hint={docDefault ? `Em branco = médico de rota (${docDefault})` : undefined} />
        <TextArea label="Observação (opcional)" value={notes} onChange={setNotes} maxLength={500} hint="Somente informação administrativa (ex.: período, contato para confirmar)." />
      </div>
    </Modal>
  );
}
