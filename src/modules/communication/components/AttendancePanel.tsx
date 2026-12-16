/**
 * Gestão do atendimento dentro da conversa: responsável, fila (setor), prioridade, notas internas,
 * acionamentos (com histórico) e remoções vinculadas. Tudo registrado no histórico do atendimento.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, ChoiceChips, Modal, SelectInput, TextArea, TextInput, useToast } from '../../../core/components/ui';
import { Icon } from '../../../core/components/Icon';
import { friendlyError } from '../../../core/lib/errors';
import { fmtDateTime } from '../../../core/lib/dates';
import { useAuth } from '../../../core/auth/AuthProvider';
import { EntryModeTabs, ImportLabel, KeepOriginal, PastePanel, logEntry, useFillTimer, type EntryMode, type PasteResult } from '../../../core/import/SmartImport';
import type { Extracted } from '../../../core/import/extract';
import { DISPATCH_KIND, DISPATCH_STATUS, dispatchParser, type DispatchKind, type DispatchStatus } from '../domain/importers';
import { PRIORITY, type Priority } from '../domain/tabulation';
import type { Sector } from '../services/tabulation';
import {
  addConversationNote, assignConversation, conversationState, deleteDispatch, dispatchEvents, listDispatches, listNotes, releaseConversation,
  saveDispatch, setConversationPriority, transferConversation, type ConversationNote, type ConversationState, type Dispatch, type DispatchEvent,
} from '../services/attendance';

const toLocal = (iso: string | null | undefined) => {
  if (!iso) return '';
  const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const fromLocal = (v: string) => (v ? new Date(v).toISOString() : null);

export function AttendancePanel({ conversationId, patientId, sectors, team, open, onChanged }: {
  conversationId: string; patientId: string | null; sectors: Sector[]; team: { id: string; full_name: string }[]; open: boolean; onChanged: () => void;
}) {
  const { hasCap, access } = useAuth();
  const toast = useToast();
  const canTab = hasCap('communication', 'connect.tabulate');
  const canManage = hasCap('communication', 'connect.manage');
  const canRemoval = hasCap('hospital_removals', 'removals.edit');
  const me = access?.profile?.id ?? null;
  const [st, setSt] = useState<ConversationState | null>(null);
  const [notes, setNotes] = useState<ConversationNote[]>([]);
  const [disp, setDisp] = useState<Dispatch[]>([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<null | 'transfer' | 'assign' | { dispatch: Dispatch | null }>(null);
  const [sector, setSector] = useState(''); const [why, setWhy] = useState(''); const [who, setWho] = useState('');

  const load = useCallback(() => {
    conversationState(conversationId).then(setSt).catch(() => setSt(null));
    listNotes(conversationId).then(setNotes).catch(() => setNotes([]));
    listDispatches(conversationId).then(setDisp).catch(() => setDisp([]));
  }, [conversationId]);
  useEffect(load, [load]);

  const run = async (fn: () => Promise<void>, ok: string) => {
    setBusy(true);
    try { await fn(); toast('success', ok); setDialog(null); load(); onChanged(); } catch (e) { toast('error', friendlyError(e)); } finally { setBusy(false); }
  };
  const queue = sectors.find((s) => s.id === st?.queue_sector_id)?.name ?? 'Intercorrência (padrão)';
  const openDisp = disp.filter((x) => !DISPATCH_STATUS[x.status]?.closed).length;

  return (
    <details className="cx-conv-tickets">
      <summary className="row-between">
        <span><Icon name="users" size={14} /> Gestão do atendimento (clique para abrir)
          {st?.assigned_name ? <> · <b>{st.assigned_name}</b></> : <> · <Badge tone="b-warn">sem responsável</Badge></>}
          {' · '}{queue}
          {st && st.priority !== 'MEDIA' && <> · <Badge tone={PRIORITY[st.priority as Priority]?.tone ?? 'b-neutral'}>{PRIORITY[st.priority as Priority]?.label ?? st.priority}</Badge></>}
          {openDisp > 0 && <> · <Badge tone="b-info">{openDisp} acionamento(s) em aberto</Badge></>}
        </span>
      </summary>
      <div className="stack-sm">
        {canTab && open && (
          <div className="row wrap" style={{ gap: 6 }}>
            {st?.assigned_to !== me && <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => run(() => assignConversation(conversationId), 'Atendimento assumido por você.')}>Assumir</button>}
            {st?.assigned_to && (st.assigned_to === me || canManage) && <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => run(() => releaseConversation(conversationId), 'Atendimento devolvido à fila.')}>Devolver à fila</button>}
            {canManage && <button className="btn btn-ghost btn-sm" onClick={() => { setWho(''); setDialog('assign'); }}>Distribuir</button>}
            <button className="btn btn-ghost btn-sm" onClick={() => { setSector(''); setWhy(''); setDialog('transfer'); }}>Transferir setor</button>
            <select className="select select-sm" aria-label="Prioridade do atendimento" value={st?.priority ?? 'MEDIA'} disabled={busy}
              onChange={(e) => void run(() => setConversationPriority(conversationId, e.target.value), 'Prioridade atualizada.')}>
              {(Object.keys(PRIORITY) as Priority[]).map((p) => <option key={p} value={p}>Prioridade: {PRIORITY[p].label}</option>)}
            </select>
            <button className="btn btn-primary btn-sm" onClick={() => setDialog({ dispatch: null })}><Icon name="phone" size={14} /> Novo acionamento</button>
            {canRemoval && <Link className="btn btn-secondary btn-sm" to={`/remocoes/nova?atendimento=${conversationId}`}><Icon name="route" size={14} /> Solicitar remoção</Link>}
            {patientId && <Link className="btn btn-ghost btn-sm" to={`/jornada/${patientId}`}><Icon name="activity" size={14} /> Jornada do paciente</Link>}
          </div>
        )}
        {!open && patientId && <Link className="btn btn-ghost btn-sm" to={`/jornada/${patientId}`}><Icon name="activity" size={14} /> Jornada do paciente</Link>}

        {disp.length > 0 && (
          <div className="table-wrap"><table className="table small">
            <thead><tr><th>Acionamento</th><th>Responsável</th><th>Acionado</th><th>Previsão</th><th>Status</th><th /></tr></thead>
            <tbody>{disp.map((x) => (
              <tr key={x.id}>
                <td>{x.code} · {DISPATCH_KIND[x.kind] ?? x.kind}{x.reason ? <div className="muted">{x.reason}</div> : null}</td>
                <td>{x.responsible ?? '—'}</td>
                <td>{fmtDateTime(x.triggered_at)}</td>
                <td>{x.forecast_at ? fmtDateTime(x.forecast_at) : '—'}{!DISPATCH_STATUS[x.status]?.closed && x.forecast_at && new Date(x.forecast_at).getTime() < Date.now() && <> <Badge tone="b-crit">vencida</Badge></>}</td>
                <td><Badge tone={DISPATCH_STATUS[x.status]?.tone ?? 'b-neutral'}>{DISPATCH_STATUS[x.status]?.label ?? x.status}</Badge></td>
                <td>{canTab && <button className="btn btn-ghost btn-sm" onClick={() => setDialog({ dispatch: x })}>Atualizar</button>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}

        <div className="stack-sm">
          <span className="field-label">Notas internas (não são enviadas ao contato)</span>
          {canTab && open && (
            <div className="row" style={{ gap: 6, alignItems: 'flex-start' }}>
              <textarea className="textarea" rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} aria-label="Nova nota interna" placeholder="Ex.: família pediu retorno após as 14h" />
              <button className="btn btn-secondary btn-sm" disabled={busy || note.trim().length < 2} onClick={() => run(async () => { await addConversationNote(conversationId, note); setNote(''); }, 'Nota registrada.')}>Salvar nota</button>
            </div>
          )}
          {notes.length === 0 ? <span className="small muted">Nenhuma nota.</span> : (
            <ul className="small stack-sm">{notes.map((n) => <li key={n.id}><b>{fmtDateTime(n.created_at)} · {n.author_name ?? '—'}:</b> {n.body}</li>)}</ul>
          )}
        </div>
      </div>

      {dialog === 'transfer' && (
        <Modal title="Transferir para outro setor" onClose={() => setDialog(null)}
          footer={<button className="btn btn-primary" disabled={busy || !sector || why.trim().length < 3} onClick={() => run(() => transferConversation(conversationId, sector, why), 'Atendimento transferido.')}>Transferir</button>}>
          <div className="stack-sm">
            <SelectInput label="Setor de destino" required value={sector} onChange={setSector} options={sectors.filter((s) => s.active).map((s) => ({ value: s.id, label: s.name }))} />
            <TextArea label="Motivo da transferência" required value={why} onChange={setWhy} maxLength={500} rows={2} hint="O responsável atual é liberado e o atendimento entra na fila do setor." />
          </div>
        </Modal>
      )}
      {dialog === 'assign' && (
        <Modal title="Distribuir atendimento" onClose={() => setDialog(null)}
          footer={<button className="btn btn-primary" disabled={busy || !who} onClick={() => run(() => assignConversation(conversationId, who), 'Atendimento distribuído.')}>Distribuir</button>}>
          <SelectInput label="Profissional" required value={who} onChange={setWho} options={team.map((t) => ({ value: t.id, label: t.full_name }))} />
        </Modal>
      )}
      {dialog && typeof dialog === 'object' && (
        <DispatchModal conversationId={conversationId} current={dialog.dispatch} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); load(); onChanged(); }} />
      )}
    </details>
  );
}

/** Novo acionamento (colar texto OU manual) / atualizar acionamento existente (com histórico). */
export function DispatchModal({ conversationId, current, onClose, onSaved }: {
  conversationId: string | null; current: Dispatch | null; onClose: () => void; onSaved: () => void;
}) {
  const toast = useToast();
  const timer = useFillTimer();
  const ref = useRef(crypto.randomUUID());
  const [mode, setMode] = useState<EntryMode>(current ? 'MANUAL' : 'IMPORTACAO');
  const [ex, setEx] = useState<Record<string, Extracted>>({});
  const [paste, setPaste] = useState<PasteResult | null>(null);
  const [keep, setKeep] = useState(true);
  const [busy, setBusy] = useState(false);
  const [events, setEvents] = useState<DispatchEvent[]>([]);
  const [f, setF] = useState({
    kind: (current?.kind ?? null) as DispatchKind | null, responsible: current?.responsible ?? '', reason: current?.reason ?? '',
    triggered_at: toLocal(current?.triggered_at ?? new Date().toISOString()), forecast_at: toLocal(current?.forecast_at),
    returned_at: toLocal(current?.returned_at), done_at: toLocal(current?.done_at), status: (current?.status ?? 'ACIONADO') as DispatchStatus, note: current?.note ?? '',
  });
  useEffect(() => { if (current) dispatchEvents(current.id).then(setEvents).catch(() => setEvents([])); }, [current]);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const apply = (r: PasteResult) => {
    const v = (k: string) => r.outcome.fields[k]?.value ?? '';
    setEx(r.outcome.fields); setPaste(r);
    setF((x) => ({ ...x, kind: (v('kind') as DispatchKind) || x.kind, responsible: v('responsible') || x.responsible, reason: v('reason') || x.reason,
      triggered_at: v('triggered_at') ? toLocal(v('triggered_at')) : x.triggered_at, forecast_at: v('forecast_at') ? toLocal(v('forecast_at')) : x.forecast_at }));
  };
  const doneMissing = f.status === 'REALIZADO' && !f.done_at;
  const save = async () => {
    if (!f.kind) { toast('error', 'Escolha quem foi acionado.'); return; }
    if (doneMissing) { toast('error', 'Informe o horário da realização.'); return; }
    setBusy(true);
    try {
      const imported = !current && mode === 'IMPORTACAO' && !!paste;
      const saved = await saveDispatch({
        id: current?.id ?? null, client_ref: current ? null : ref.current, conversation_id: current?.conversation_id ?? conversationId, kind: f.kind,
        responsible: f.responsible, reason: f.reason, triggered_at: fromLocal(f.triggered_at), forecast_at: fromLocal(f.forecast_at),
        returned_at: fromLocal(f.returned_at), done_at: fromLocal(f.done_at), status: f.status, note: f.note,
        entry_mode: imported ? 'IMPORTACAO' : 'MANUAL', source_text: imported && keep ? paste!.text : null, fill_seconds: current ? null : timer.seconds(),
      });
      if (!current) await logEntry('ACIONAMENTO', saved.id, imported ? 'IMPORTACAO' : 'MANUAL', timer.seconds(), imported ? paste!.detected : undefined, imported ? paste!.missing.length : undefined);
      toast('success', current ? 'Acionamento atualizado (alteração registrada no histórico).' : `Acionamento ${saved.code} registrado.`);
      onSaved();
    } catch (e) { toast('error', friendlyError(e)); } finally { setBusy(false); }
  };
  const remove = async () => {
    const reason = window.prompt('Motivo da exclusão do acionamento:');
    if (!reason || !current) return;
    setBusy(true);
    try { await deleteDispatch(current.id, reason); toast('success', 'Acionamento excluído (registrado na auditoria).'); onSaved(); }
    catch (e) { toast('error', friendlyError(e)); } finally { setBusy(false); }
  };
  return (
    <Modal wide title={current ? `Acionamento ${current.code}` : 'Novo acionamento'} onClose={onClose} footer={<>
      {current && <button className="btn btn-ghost" style={{ marginRight: 'auto' }} onClick={() => void remove()} disabled={busy}><Icon name="trash" size={14} /> Excluir</button>}
      <button className="btn btn-ghost" onClick={onClose} disabled={busy}>Voltar</button>
      <button className="btn btn-primary" onClick={() => void save()} disabled={busy || !f.kind}>{busy ? 'Salvando…' : current ? 'Salvar alterações' : 'Conferi — registrar acionamento'}</button>
    </>}>
      <div className="stack-sm">
        {!current && <EntryModeTabs mode={mode} onChange={setMode} />}
        {!current && mode === 'IMPORTACAO' && <PastePanel parser={dispatchParser} onExtract={apply} />}
        <ChoiceChips<DispatchKind> label={<ImportLabel text="Quem foi acionado" e={ex.kind} required filled={!!f.kind} />} required value={f.kind} allowClear={false}
          onChange={(v) => set('kind', v)} options={(Object.keys(DISPATCH_KIND) as DispatchKind[]).map((k) => ({ value: k, label: DISPATCH_KIND[k] }))} />
        <div className="grid grid-2">
          <TextInput label={<ImportLabel text="Responsável (pessoa, prestador ou serviço)" e={ex.responsible} />} value={f.responsible} onChange={(v) => set('responsible', v)} maxLength={150} />
          <TextInput label={<ImportLabel text="Motivo" e={ex.reason} />} value={f.reason} onChange={(v) => set('reason', v)} maxLength={300} />
          <TextInput label={<ImportLabel text="Horário do acionamento" e={ex.triggered_at} />} type="datetime-local" value={f.triggered_at} onChange={(v) => set('triggered_at', v)} />
          <TextInput label={<ImportLabel text="Previsão" e={ex.forecast_at} />} type="datetime-local" value={f.forecast_at} onChange={(v) => set('forecast_at', v)} hint={ex.forecast_at?.note} />
          <TextInput label="Retorno do acionado" type="datetime-local" value={f.returned_at} onChange={(v) => set('returned_at', v)} />
          <TextInput label="Realização" type="datetime-local" value={f.done_at} onChange={(v) => set('done_at', v)} error={doneMissing ? 'Obrigatório para "Realizado".' : null} />
        </div>
        <ChoiceChips<DispatchStatus> label="Status" value={f.status} allowClear={false} onChange={(v) => set('status', v ?? 'ACIONADO')}
          options={(Object.keys(DISPATCH_STATUS) as DispatchStatus[]).map((s) => ({ value: s, label: DISPATCH_STATUS[s].label }))} />
        <TextArea label="Observação" value={f.note} onChange={(v) => set('note', v)} maxLength={2000} rows={2} />
        {!current && mode === 'IMPORTACAO' && paste && <KeepOriginal value={keep} onChange={setKeep} />}
        {events.length > 0 && (
          <details><summary className="small">Histórico deste acionamento ({events.length})</summary>
            <ul className="small">{events.map((e) => <li key={e.id}>{fmtDateTime(e.at)} · {e.actor_name ?? '—'} · {e.action === 'EDITADO' ? `alterou ${Object.keys(e.detail).join(', ')}` : e.action.toLowerCase()}</li>)}</ul>
          </details>
        )}
      </div>
    </Modal>
  );
}
