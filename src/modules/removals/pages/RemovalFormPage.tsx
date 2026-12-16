/** Nova remoção / editar remoção — colar o e-mail do formulário OU preencher manualmente. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AlertBox, Badge, ChoiceChips, ErrorBox, PageHeader, PageLoading, TextArea, TextInput, useToast } from '../../../core/components/ui';
import { Icon } from '../../../core/components/Icon';
import { friendlyError } from '../../../core/lib/errors';
import { fmtDateTime } from '../../../core/lib/dates';
import type { Extracted } from '../../../core/import/extract';
import { EntryModeTabs, ImportLabel, KeepOriginal, PastePanel, PatientMatch, logEntry, useFillTimer, type EntryMode, type PasteResult } from '../../../core/import/SmartImport';
import { DIRECTIONS, PAYMENT, REMOVAL_FIELDS, TYPES, forecastInput, opts, removalParser, type Direction, type Payment, type RemovalType } from '../domain/removals';
import { findDuplicates, getRemoval, saveRemoval } from '../services/removals';

export const toLocalInput = (iso: string | null | undefined) => {
  if (!iso) return '';
  const d = new Date(iso); if (Number.isNaN(d.getTime())) return '';
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
export const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : null);

interface Form {
  patient_id: string | null; patient_name: string; payment_responsibility: Payment | null; removal_type: RemovalType | null;
  direction: Direction | null; ambulance_type: string; scheduled_at: string; origin: string; origin_city: string; destination: string;
  notes: string; health_plan: string; provider: string; requester_name: string; requested_at: string;
  forecast_minutes: string; forecast_time: string;
}
const EMPTY: Form = {
  patient_id: null, patient_name: '', payment_responsibility: null, removal_type: null, direction: null, ambulance_type: '', scheduled_at: '',
  origin: '', origin_city: '', destination: '', notes: '', health_plan: '', provider: '', requester_name: '', requested_at: toLocalInput(new Date().toISOString()),
  forecast_minutes: '', forecast_time: '',
};

export default function RemovalFormPage() {
  const { id } = useParams();
  const [sp] = useSearchParams();
  const conv = sp.get('atendimento');
  const nav = useNavigate();
  const toast = useToast();
  const timer = useFillTimer();
  const clientRef = useRef(crypto.randomUUID());
  const [mode, setMode] = useState<EntryMode>('IMPORTACAO');
  const [f, setF] = useState<Form>(EMPTY);
  const [ex, setEx] = useState<Record<string, Extracted>>({});
  const [paste, setPaste] = useState<PasteResult | null>(null);
  const [keep, setKeep] = useState(true);
  const [loading, setLoading] = useState(!!id);
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dups, setDups] = useState<Awaited<ReturnType<typeof findDuplicates>> | null>(null);
  const [confirmDup, setConfirmDup] = useState(false);

  useEffect(() => {
    if (!id) return;
    getRemoval(id).then(({ removal: r }) => {
      setMode('MANUAL');
      setF({
        patient_id: r.patient_id, patient_name: r.patient_name, payment_responsibility: r.payment_responsibility, removal_type: r.removal_type,
        direction: r.direction, ambulance_type: r.ambulance_type ?? '', scheduled_at: toLocalInput(r.scheduled_at), origin: r.origin ?? '',
        origin_city: r.origin_city ?? '', destination: r.destination ?? '', notes: r.notes ?? '', health_plan: r.health_plan ?? '',
        provider: r.provider ?? '', requester_name: r.requester_name ?? '', requested_at: toLocalInput(r.requested_at), forecast_minutes: '', forecast_time: '',
      });
    }).catch((e) => setError(friendlyError(e))).finally(() => setLoading(false));
  }, [id]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const apply = (r: PasteResult) => {
    const v = (k: string) => r.outcome.fields[k]?.value ?? '';
    setEx(r.outcome.fields); setPaste(r); setDups(null); setConfirmDup(false);
    setF((x) => ({
      ...x,
      patient_id: null, patient_name: v('patient_name') || x.patient_name,
      payment_responsibility: (v('payment_responsibility') as Payment) || x.payment_responsibility,
      removal_type: (v('removal_type') as RemovalType) || x.removal_type, direction: (v('direction') as Direction) || x.direction,
      ambulance_type: v('ambulance_type') || x.ambulance_type, scheduled_at: v('scheduled_at') ? toLocalInput(v('scheduled_at')) : x.scheduled_at,
      origin: v('origin') || x.origin, origin_city: v('origin_city') || x.origin_city, destination: v('destination') || x.destination,
      notes: v('notes') || x.notes, health_plan: v('health_plan') || x.health_plan, provider: v('provider') || x.provider,
      requester_name: v('requester_name') || x.requester_name,
    }));
  };

  const fc = forecastInput(f.forecast_minutes, f.forecast_time);
  const errors = useMemo(() => ({
    payment_responsibility: !f.payment_responsibility ? 'Escolha SOLAR, OPS ou A DEFINIR.' : null,
    patient_name: f.patient_name.trim().length < 2 ? 'Informe o paciente.' : null,
    removal_type: !f.removal_type ? 'Escolha o tipo.' : null,
    forecast: fc.error,
    requested_at: f.requested_at && new Date(f.requested_at).getTime() > Date.now() + 5 * 60000 ? 'Não pode estar no futuro.' : null,
  }), [f, fc.error]);
  const hasErrors = Object.values(errors).some(Boolean);
  const show = (k: keyof typeof errors) => (tried ? errors[k] : null);

  const submit = async () => {
    setTried(true);
    if (hasErrors) { toast('error', 'Revise os campos destacados.'); return; }
    setBusy(true);
    try {
      if (!id && !confirmDup) {
        const d = await findDuplicates(f.patient_id, f.patient_name, fromLocalInput(f.scheduled_at) ?? fromLocalInput(f.requested_at));
        if (d.length) { setDups(d); setBusy(false); return; }
      }
      const imported = mode === 'IMPORTACAO' && !!paste;
      const payload: Record<string, unknown> = {
        id: id ?? null, client_ref: id ? null : clientRef.current, conversation_id: conv, patient_id: f.patient_id, patient_name: f.patient_name.trim(),
        payment_responsibility: f.payment_responsibility, removal_type: f.removal_type, direction: f.direction, ambulance_type: f.ambulance_type,
        scheduled_at: fromLocalInput(f.scheduled_at), origin: f.origin, origin_city: f.origin_city, destination: f.destination, notes: f.notes,
        health_plan: f.health_plan, provider: f.provider, requester_name: f.requester_name, requested_at: fromLocalInput(f.requested_at),
        forecast_minutes: id ? null : fc.minutes, forecast_at: id ? null : fc.at, confirm_duplicate: confirmDup,
        entry_mode: imported ? 'IMPORTACAO' : 'MANUAL', source_text: imported && keep ? paste!.text : null, fill_seconds: id ? null : timer.seconds(),
      };
      const saved = await saveRemoval(payload);
      if (!id) await logEntry('REMOCAO', saved.id, imported ? 'IMPORTACAO' : 'MANUAL', timer.seconds(), imported ? paste!.detected : undefined, imported ? paste!.missing.length : undefined);
      toast('success', id ? 'Remoção atualizada.' : `Remoção ${saved.code} registrada.`);
      nav(`/remocoes/${saved.id}`);
    } catch (e) {
      const msg = friendlyError(e);
      if ((e as { hint?: string })?.hint === 'DUPLICIDADE') setDups([]);
      toast('error', msg);
    } finally { setBusy(false); }
  };

  if (loading) return <PageLoading />;
  if (error) return <ErrorBox error={error} />;
  const req = (k: string) => REMOVAL_FIELDS.find((x) => x.key === k)?.required;

  return (
    <div className="stack">
      <PageHeader title={id ? 'Editar remoção' : 'Nova remoção'}
        subtitle={conv ? 'Vinculada ao atendimento aberto na Central de Atendimento.' : 'Cole o e-mail do formulário de solicitação ou preencha manualmente. Só é salvo depois que você confirmar.'} />
      {!id && <EntryModeTabs mode={mode} onChange={setMode} />}
      {!id && mode === 'IMPORTACAO' && <PastePanel parser={removalParser} onExtract={apply} />}

      <section className="form-section rm-line rm-line1" aria-label="Responsabilidade pelo pagamento">
        <ChoiceChips<Payment> label={<ImportLabel text="RESPONSABILIDADE PELO PAGAMENTO" e={ex.payment_responsibility} required filled={!!f.payment_responsibility} />}
          required value={f.payment_responsibility} onChange={(v) => set('payment_responsibility', v)} options={opts(PAYMENT) as { value: Payment; label: string }[]}
          error={show('payment_responsibility')} hint="Informação interna: NÃO vai no e-mail ao prestador." />
      </section>

      {!id && (
        <section className="form-section rm-line rm-line2" aria-label="Previsão de chegada">
          <div className="row" style={{ gap: 6 }}><strong>PREVISÃO DE CHEGADA</strong><span className="small muted">(em minutos OU horário exato — se ainda não tiver, deixe em branco e registre depois)</span></div>
          <div className="grid grid-2">
            <TextInput label="Em minutos" inputMode="numeric" value={f.forecast_minutes} onChange={(v) => set('forecast_minutes', v.replace(/\D/g, '').slice(0, 4))} placeholder="ex.: 40" />
            <TextInput label="Horário exato" value={f.forecast_time} onChange={(v) => set('forecast_time', v.slice(0, 5))} placeholder="ex.: 22:30" />
          </div>
          {show('forecast') && <span className="error" role="alert">{errors.forecast}</span>}
          {(fc.minutes || fc.at) && <span className="small muted">1ª previsão: {fc.at ? fmtDateTime(fc.at) : `${fc.minutes} min a partir do registro`}. Novas previsões nunca apagam esta: ficam no histórico.</span>}
        </section>
      )}

      <section className="form-section stack-sm">
        <h3><Icon name="user" /> Paciente</h3>
        <TextInput label={<ImportLabel text="Paciente" e={ex.patient_name} required filled={!!f.patient_name} />} required value={f.patient_name}
          onChange={(v) => { set('patient_name', v); set('patient_id', null); }} error={show('patient_name')} maxLength={200} />
        <PatientMatch name={f.patient_name} patientId={f.patient_id} onChoose={(p) => setF((x) => ({ ...x, patient_id: p?.id ?? null, patient_name: p?.full_name ?? x.patient_name, health_plan: x.health_plan || p?.health_plan || '' }))} />
      </section>

      <section className="form-section stack-sm">
        <h3><Icon name="route" /> Remoção</h3>
        <ChoiceChips<RemovalType> label={<ImportLabel text="Tipo de remoção" e={ex.removal_type} required={req('removal_type')} filled={!!f.removal_type} />} required
          value={f.removal_type} onChange={(v) => set('removal_type', v)} options={opts(TYPES) as { value: RemovalType; label: string }[]} error={show('removal_type')} />
        <ChoiceChips<Direction> label={<ImportLabel text="Sentido" e={ex.direction} />} value={f.direction} onChange={(v) => set('direction', v)}
          options={opts(DIRECTIONS) as { value: Direction; label: string }[]} />
        <div className="grid grid-2">
          <TextInput label={<ImportLabel text="Tipo de ambulância" e={ex.ambulance_type} />} value={f.ambulance_type} onChange={(v) => set('ambulance_type', v)} maxLength={150} />
          <TextInput label={<ImportLabel text="Data da remoção" e={ex.scheduled_at} />} type="datetime-local" value={f.scheduled_at} onChange={(v) => set('scheduled_at', v)}
            hint={ex.scheduled_at?.note} />
          <TextInput label={<ImportLabel text="Origem" e={ex.origin} />} value={f.origin} onChange={(v) => set('origin', v)} maxLength={500} />
          <TextInput label={<ImportLabel text="Município de origem" e={ex.origin_city} />} value={f.origin_city} onChange={(v) => set('origin_city', v)} maxLength={120}
            hint={ex.origin_city?.note ?? 'Usado nos comparativos por município.'} />
          <TextInput label={<ImportLabel text="Destino" e={ex.destination} />} value={f.destination} onChange={(v) => set('destination', v)} maxLength={500} placeholder="A definir" />
          <TextInput label={<ImportLabel text="Operadora" e={ex.health_plan} />} value={f.health_plan} onChange={(v) => set('health_plan', v)} maxLength={120} />
          <TextInput label={<ImportLabel text="Prestador" e={ex.provider} />} value={f.provider} onChange={(v) => set('provider', v)} maxLength={120} />
          <TextInput label={<ImportLabel text="Solicitante (quem assinou)" e={ex.requester_name} />} value={f.requester_name} onChange={(v) => set('requester_name', v)} maxLength={150} />
          <TextInput label="Horário da solicitação" type="datetime-local" value={f.requested_at} onChange={(v) => set('requested_at', v)} error={show('requested_at')}
            hint="Por padrão, agora. Ajuste se o e-mail chegou antes." />
        </div>
        <TextArea label={<ImportLabel text="Observações" e={ex.notes} />} value={f.notes} onChange={(v) => set('notes', v)} maxLength={2000} rows={2} />
        {!id && mode === 'IMPORTACAO' && paste && <KeepOriginal value={keep} onChange={setKeep} />}
      </section>

      {dups && (
        <AlertBox kind="warning" title="Possível duplicidade">
          {dups.length > 0 ? (
            <ul className="small">{dups.map((d) => <li key={d.id}><a href={`#/remocoes/${d.id}`}>{d.code}</a> · {d.patient_name} · solicitada {fmtDateTime(d.requested_at)} · <Badge tone="b-neutral">{d.status}</Badge></li>)}</ul>
          ) : <p className="small">Já existe remoção deste paciente no mesmo dia.</p>}
          <label className="row small" style={{ gap: 8 }}>
            <input type="checkbox" checked={confirmDup} onChange={(e) => setConfirmDup(e.target.checked)} /> Conferi: é uma NOVA remoção (ex.: ida e volta em horários diferentes).
          </label>
        </AlertBox>
      )}

      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <button type="button" className="btn btn-primary btn-lg" disabled={busy || (!!dups && !confirmDup)} onClick={submit}>
          <Icon name="check" /> {busy ? 'Salvando…' : id ? 'Salvar alterações' : 'Conferi — registrar remoção'}
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => nav(-1)}>Cancelar</button>
      </div>
    </div>
  );
}
