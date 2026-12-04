import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertBox, Badge, EmptyState, PageHeader, useToast } from '../../../core/components/ui';
import { friendlyError } from '../../../core/lib/errors';
import { todayISO } from '../../../core/lib/dates';
import { normalize } from '../../../core/lib/text';
import { useAuth } from '../../../core/auth/AuthProvider';
import { addEventReturning, createPatient, loadPatients, saveContact, saveTask, updateEpisode, updatePatient, uploadDocument, type PatientRow } from '../services/care';
import { interpretAll, KIND_TO_EVENT, SMART_KIND_LABEL, CLINICAL_KINDS, type SmartKind, type SmartRecord, type CadastralFields } from '../domain/smartCare';
import { ATTACH_ACCEPT, STORAGE_MIME, extractText, type Extracted } from '../domain/extractText';

interface Attach { id: string; file: File; status: 'lendo' | 'pronto' | 'erro'; result?: Extracted; error?: string; progress?: string }
interface Item extends SmartRecord {
  key: string; selected: boolean; done: boolean; error?: string; attachId?: string;
  taskSel: boolean[]; fieldSel: Record<string, boolean>;
}
const CAD_LABEL: Record<string, string> = {
  full_name: 'Nome', birth_date: 'Nascimento', external_id: 'Nº de atendimento', health_plan: 'Operadora', address_raw: 'Endereço',
  neighborhood: 'Bairro', city: 'Cidade', cep: 'CEP', family_name: 'Familiar / responsável', family_phone: 'Telefone do familiar',
};
const PATIENT_FIELDS = ['full_name', 'birth_date', 'external_id', 'health_plan', 'address_raw', 'neighborhood', 'city', 'cep'];
const TASK_CATEGORY: Partial<Record<SmartKind, string>> = { CONTATO_FAMILIAR: 'CONTATO_FAMILIAR', VISITA: 'VISITA', AVALIACAO: 'AVALIACAO' };

export default function SmartCarePage() {
  const { hasCap, environment } = useAuth();
  const toast = useToast();
  const [patients, setPatients] = useState<PatientRow[]>([]);
  const [text, setText] = useState('');
  const [forced, setForced] = useState<SmartKind | ''>('');
  const [attachs, setAttachs] = useState<Attach[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const clinicalOk = hasCap('palliative_care', 'care.view_clinical');
  const canValidate = hasCap('palliative_care', 'care.validate_clinical');
  useEffect(() => { loadPatients().then(setPatients).catch(() => setPatients([])); }, []);
  const refs = useMemo(() => patients.map((p) => ({ id: p.id, full_name: p.full_name, social_name: p.social_name, external_id: p.external_id, birth_date: p.birth_date })), [patients]);

  async function addFiles(list: FileList | null) {
    if (!list) return;
    for (const file of Array.from(list).slice(0, 10)) {
      const id = crypto.randomUUID();
      setAttachs((a) => [...a, { id, file, status: 'lendo' }]);
      try {
        const result = await extractText(file, (p, s) => setAttachs((a) => a.map((x) => x.id === id ? { ...x, progress: `${s} ${Math.round(p * 100)}%` } : x)));
        setAttachs((a) => a.map((x) => x.id === id ? { ...x, status: 'pronto', result } : x));
      } catch (e) { setAttachs((a) => a.map((x) => x.id === id ? { ...x, status: 'erro', error: friendlyError(e) } : x)); }
    }
  }

  function interpret() {
    const today = todayISO();
    const fk = forced || undefined;
    const mk = (r: SmartRecord, attachId?: string): Item => ({
      ...r, key: crypto.randomUUID(), selected: r.missing.length === 0 && r.ambiguities.length === 0, done: false, attachId,
      taskSel: r.tasks.map(() => true), fieldSel: Object.fromEntries(Object.keys(r.cadastral).map((k) => [k, true])),
      clinical: r.clinical && clinicalOk,
    });
    const out: Item[] = interpretAll(text, refs, today, fk).map((r) => mk(r));
    for (const a of attachs.filter((x) => x.status === 'pronto')) {
      const recs = a.result!.text ? interpretAll(a.result!.text, refs, today, fk) : [];
      if (recs.length === 0) {
        out.push(mk({ ...interpretAll(`Documento: ${a.file.name}`, refs, today, fk ?? 'OUTRO')[0], text: '', title: `Documento: ${a.file.name}`.slice(0, 200), missing: ['Paciente (escolha abaixo)', 'Texto não extraído: confira o documento'] }, a.id));
      } else recs.forEach((r, i) => out.push(mk(r, i === 0 ? a.id : undefined)));
    }
    setItems(out.map((x, i) => ({ ...x, index: i })));
    if (out.length === 0) toast('info', 'Cole um texto ou anexe um arquivo.');
  }

  const upd = (key: string, patch: Partial<Item>) => setItems((xs) => xs.map((x) => (x.key === key ? { ...x, ...patch } : x)));

  async function apply(it: Item) {
    const attach = attachs.find((a) => a.id === it.attachId);
    const occurred = it.date ? new Date(`${it.date}T${it.time ?? '12:00'}:00-03:00`).toISOString() : undefined;
    const original = it.text.slice(0, 8000) || null;
    let patientId = it.patient?.id ?? null;
    const cad = Object.fromEntries(Object.entries(it.cadastral).filter(([k]) => it.fieldSel[k])) as CadastralFields;

    if (it.kind === 'NOVO_PACIENTE') {
      if (!cad.full_name) throw new Error('Informe o nome do paciente.');
      patientId = await createPatient({ ...Object.fromEntries(Object.entries(cad).filter(([k]) => PATIENT_FIELDS.includes(k))), my_role_label: 'OUTRO', is_demo: environment === 'DEMONSTRACAO' });
      if (cad.family_name) await saveContact({ patient_id: patientId, name: cad.family_name.slice(0, 150), whatsapp: cad.family_phone ?? null, is_primary: true, consent_status: 'PENDENTE' });
    } else if (!patientId) throw new Error('Escolha o paciente.');

    if (it.kind === 'ATUALIZACAO_CADASTRAL') {
      const patch = Object.fromEntries(Object.entries(cad).filter(([k]) => PATIENT_FIELDS.includes(k)));
      if (Object.keys(patch).length) await updatePatient(patientId!, patch);
      if (cad.family_name) await saveContact({ patient_id: patientId!, name: cad.family_name.slice(0, 150), whatsapp: cad.family_phone ?? null, consent_status: 'PENDENTE' });
    }

    let docId: string | null = null;
    if (attach) {
      const e = (attach.file.name.split('.').pop() ?? '').toLowerCase();
      docId = await uploadDocument(patientId!, attach.file, STORAGE_MIME[e] ?? attach.file.type, {
        clinical: it.clinical, extracted_text: attach.result?.text, extraction_method: attach.result?.method,
        category: CLINICAL_KINDS.has(it.kind) ? 'RELATORIO' : 'OUTRO',
      });
    }
    const eventId = await addEventReturning({
      patient_id: patientId, category: KIND_TO_EVENT[it.kind] === 'INCLUSAO' ? 'ANOTACAO' : KIND_TO_EVENT[it.kind],
      title: it.title.slice(0, 200), description: it.professional ? `Profissional citado no texto: ${it.professional}` : null,
      original_text: original, occurred_at: occurred, clinical: it.clinical, source: 'BLOCO_INTELIGENTE', document_id: docId,
    });
    for (const [i, t] of it.tasks.entries()) {
      if (!it.taskSel[i]) continue;
      await saveTask({ title: t.title, patient_id: patientId, category: TASK_CATEGORY[it.kind] ?? 'ASSISTENCIAL', status: 'PENDENTE', priority: 'MEDIA', due_date: t.due, ...({ source_event_id: eventId } as object) });
    }
    if (it.kind === 'VISITA' && it.date) {
      const ep = patients.find((p) => p.id === patientId)?.episode;
      if (ep && ep.status !== 'ENCERRADO' && (!ep.last_visit_at || ep.last_visit_at < it.date)) await updateEpisode(ep.id, { last_visit_at: it.date }).catch(() => {});
    }
  }

  async function confirm(list: Item[]) {
    setBusy(true);
    let ok = 0;
    for (const it of list) {
      try { await apply(it); ok++; upd(it.key, { done: true, error: undefined }); }
      catch (e) { upd(it.key, { error: friendlyError(e) }); }
    }
    setBusy(false);
    if (ok) { toast('success', `${ok} registro(s) confirmado(s).`); loadPatients().then(setPatients).catch(() => {}); }
  }

  const pending = items.filter((i) => !i.done);
  const selected = pending.filter((i) => i.selected);

  return (
    <div className="stack">
      <PageHeader title="CIA SMART CARE · Bloco inteligente" subtitle="Cole anotações, evoluções ou documentos. O sistema sugere os campos; você revisa e confirma." />
      <AlertBox kind="info" title="Como funciona">
        A leitura é feita por regras, no seu navegador: nenhum texto é enviado a serviços de inteligência artificial. O sistema <b>não cria</b> diagnósticos, sintomas, condutas,
        datas ou profissionais: só aponta o que está escrito. O texto original e o documento são guardados.{!canValidate && ' Registros clínicos ficam aguardando validação da coordenação.'}
      </AlertBox>

      <section className="card stack">
        <div className="field"><span className="field-label">Tipo de registro</span>
          <div className="chips">
            <button className="chip" aria-pressed={forced === ''} onClick={() => setForced('')}>Detectar automaticamente</button>
            {(Object.keys(SMART_KIND_LABEL) as SmartKind[]).map((k) => <button key={k} className="chip" aria-pressed={forced === k} onClick={() => setForced(k)}>{SMART_KIND_LABEL[k]}</button>)}
          </div>
        </div>
        <label className="field"><span className="field-label">Cole aqui (pode ser texto longo e vários registros; separe com uma linha "---" se quiser)</span>
          <textarea className="textarea" rows={10} value={text} onChange={(e) => setText(e.target.value)} maxLength={200000}
            placeholder={'Ex.: 05/12/2026 14:30 – Visita domiciliar ao paciente Nome Completo. Enf. Nome. Família orientada... Solicitar...'} />
        </label>
        <div className="row">
          <input ref={fileRef} type="file" accept={ATTACH_ACCEPT} multiple hidden onChange={(e) => { void addFiles(e.target.files); e.target.value = ''; }} />
          <button className="btn btn-secondary" onClick={() => fileRef.current?.click()}>Anexar PDF, Word, Excel ou imagem</button>
          <button className="btn btn-primary" onClick={interpret} disabled={!text.trim() && !attachs.some((a) => a.status === 'pronto')}>Interpretar</button>
          {(text || attachs.length > 0) && <button className="btn btn-ghost" onClick={() => { setText(''); setAttachs([]); setItems([]); }}>Limpar</button>}
        </div>
        {attachs.length > 0 && (
          <div className="stack-sm">{attachs.map((a) => (
            <div key={a.id} className="row small">
              <b>{a.file.name}</b>
              {a.status === 'lendo' && <span className="muted">{a.progress ?? 'lendo…'}</span>}
              {a.status === 'pronto' && <Badge tone={a.result!.reliable ? 'b-ok' : 'b-warn'}>{a.result!.method}{a.result!.reliable ? '' : ' · revisar'}</Badge>}
              {a.result?.note && <span className="muted">{a.result.note}</span>}
              {a.status === 'erro' && <Badge tone="b-crit">{a.error}</Badge>}
              <button className="btn btn-ghost btn-sm" onClick={() => setAttachs((x) => x.filter((y) => y.id !== a.id))}>Remover</button>
            </div>))}</div>
        )}
      </section>

      {items.length > 0 && (
        <section className="stack">
          <div className="row-between">
            <h2 className="section-title">Prévia: {items.length} registro(s) · {items.filter((i) => i.done).length} confirmado(s)</h2>
            <button className="btn btn-primary" disabled={busy || selected.length === 0} onClick={() => void confirm(selected)}>{busy ? 'Gravando…' : `Confirmar selecionados (${selected.length})`}</button>
          </div>
          {items.map((it) => <PreviewCard key={it.key} it={it} patients={patients} clinicalOk={clinicalOk} busy={busy} onChange={(p) => upd(it.key, p)} onConfirm={() => void confirm([it])} />)}
        </section>
      )}
      {items.length === 0 && <EmptyState icon="sparkles" title="Nada interpretado ainda">Cole um texto ou anexe um arquivo e clique em “Interpretar”.</EmptyState>}
    </div>
  );
}

function PreviewCard({ it, patients, clinicalOk, busy, onChange, onConfirm }: { it: Item; patients: PatientRow[]; clinicalOk: boolean; busy: boolean; onChange: (p: Partial<Item>) => void; onConfirm: () => void }) {
  const [q, setQ] = useState('');
  const current = patients.find((p) => p.id === it.patient?.id);
  const options = q.length >= 2 ? patients.filter((p) => normalize(p.full_name).includes(normalize(q))).slice(0, 8) : it.patientCandidates.map((c) => patients.find((p) => p.id === c.id)).filter(Boolean) as PatientRow[];
  const isCad = it.kind === 'NOVO_PACIENTE' || it.kind === 'ATUALIZACAO_CADASTRAL';
  return (
    <div className="card stack-sm" style={{ opacity: it.done ? 0.6 : 1 }}>
      <div className="row-between">
        <label className="row"><input type="checkbox" checked={it.selected} disabled={it.done} onChange={(e) => onChange({ selected: e.target.checked })} style={{ width: 20, height: 20 }} /><b>Registro {it.index + 1}</b></label>
        {it.done ? <Badge tone="b-ok">Confirmado</Badge> : <button className="btn btn-secondary btn-sm" disabled={busy} onClick={onConfirm}>Confirmar este</button>}
      </div>
      {it.error && <AlertBox kind="critical">{it.error}</AlertBox>}
      <div className="grid grid-2">
        <label className="field"><span className="field-label">Tipo <span className="muted small">({it.kindReason})</span></span>
          <select className="select" value={it.kind} disabled={it.done} onChange={(e) => { const k = e.target.value as SmartKind; onChange({ kind: k, clinical: CLINICAL_KINDS.has(k) && clinicalOk }); }}>
            {(Object.keys(SMART_KIND_LABEL) as SmartKind[]).map((k) => <option key={k} value={k}>{SMART_KIND_LABEL[k]}</option>)}
          </select>
        </label>
        {it.kind !== 'NOVO_PACIENTE' && (
          <div className="field"><span className="field-label">Paciente</span>
            {current ? <div className="row"><Link to={`/care/pacientes/${current.id}`} target="_blank"><b>{current.full_name}</b></Link>{!it.done && <button className="btn btn-ghost btn-sm" onClick={() => onChange({ patient: null })}>Trocar</button>}</div> : (
              <div className="stack-sm">
                <input className="input" placeholder="Buscar paciente pelo nome…" value={q} onChange={(e) => setQ(e.target.value)} disabled={it.done} />
                {options.map((p) => <button key={p.id} className="btn btn-ghost btn-sm" style={{ justifyContent: 'flex-start' }} onClick={() => { onChange({ patient: { id: p.id, full_name: p.full_name } }); setQ(''); }}>{p.full_name}{p.birth_date ? ` · ${p.birth_date.split('-').reverse().join('/')}` : ''}</button>)}
              </div>)}
          </div>
        )}
        <label className="field"><span className="field-label">Data do acontecimento</span><input className="input" type="date" value={it.date ?? ''} disabled={it.done} onChange={(e) => onChange({ date: e.target.value || null })} /></label>
        <label className="field"><span className="field-label">Profissional citado</span><input className="input" value={it.professional ?? ''} disabled={it.done} onChange={(e) => onChange({ professional: e.target.value || null })} placeholder="Não identificado no texto" /></label>
      </div>
      <label className="field"><span className="field-label">Título na linha do tempo</span><input className="input" value={it.title} maxLength={200} disabled={it.done} onChange={(e) => onChange({ title: e.target.value })} /></label>
      {clinicalOk && <label className="row small"><input type="checkbox" checked={it.clinical} disabled={it.done} onChange={(e) => onChange({ clinical: e.target.checked })} /> Registro clínico (visível só a perfis com acesso clínico; requer validação)</label>}

      {isCad && Object.keys(it.cadastral).length > 0 && (
        <div className="table-wrap"><table className="table"><thead><tr><th></th><th>Campo</th><th>Atual no sistema</th><th>Proposto (do texto)</th></tr></thead><tbody>
          {Object.entries(it.cadastral).map(([k, v]) => {
            const cur = current ? String((current as unknown as Record<string, unknown>)[k] ?? '') : '';
            const tag = !cur ? <Badge tone="b-ok" dot={false}>novo</Badge> : cur === v ? <Badge tone="b-neutral" dot={false}>igual</Badge> : <Badge tone="b-warn" dot={false}>alteração</Badge>;
            return <tr key={k}><td><input type="checkbox" checked={!!it.fieldSel[k]} disabled={it.done} onChange={(e) => onChange({ fieldSel: { ...it.fieldSel, [k]: e.target.checked } })} /></td><td>{CAD_LABEL[k] ?? k}</td><td>{it.kind === 'NOVO_PACIENTE' ? '—' : cur || '—'}</td><td>{v} {it.kind !== 'NOVO_PACIENTE' && tag}</td></tr>;
          })}
        </tbody></table></div>
      )}

      {it.tasks.length > 0 && (
        <div className="stack-sm"><span className="field-label">Pendências sugeridas</span>
          {it.tasks.map((t, i) => (
            <div key={i} className="row">
              <input type="checkbox" checked={it.taskSel[i]} disabled={it.done} onChange={(e) => onChange({ taskSel: it.taskSel.map((v, j) => (j === i ? e.target.checked : v)) })} />
              <input className="input" style={{ flex: 1 }} value={t.title} disabled={it.done} onChange={(e) => onChange({ tasks: it.tasks.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)) })} />
              <input className="input" type="date" style={{ maxWidth: 170 }} value={t.due ?? ''} disabled={it.done} aria-label="Prazo" onChange={(e) => onChange({ tasks: it.tasks.map((x, j) => (j === i ? { ...x, due: e.target.value || null } : x)) })} />
            </div>))}
        </div>
      )}
      {(it.missing.length > 0 || it.ambiguities.length > 0) && (
        <AlertBox kind="warning" title="Revise antes de confirmar">
          <ul style={{ margin: '4px 0 0 18px' }}>{[...it.missing.map((m) => `Ausente: ${m}`), ...it.ambiguities].map((m, i) => <li key={i}>{m}</li>)}</ul>
        </AlertBox>
      )}
      {it.text && <details className="small"><summary>Texto original (será guardado sem alterações{it.text.length > 8000 ? '; acima de 8.000 caracteres, anexe o arquivo para preservar a íntegra' : ''})</summary><pre style={{ whiteSpace: 'pre-wrap' }}>{it.text}</pre></details>}
    </div>
  );
}
