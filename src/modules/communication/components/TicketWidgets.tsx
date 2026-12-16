/** Paciente (com confirmação humana), cartão do ticket com ações e janelas de edição/registro. */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertBox, Badge, ConfirmDialog, Modal, TextInput, useToast } from '../../../core/components/ui';
import { Icon } from '../../../core/components/Icon';
import { friendlyError } from '../../../core/lib/errors';
import { fmtDateTime } from '../../../core/lib/dates';
import {
  AGE_GROUP, CHANNEL, PRIORITY, STATUS, classificationPath, emptyDraft, missingFields, orbitaText,
  type Priority, type TicketDraft, type TicketStatus,
} from '../domain/tabulation';
import {
  deleteTicket, draftToPayload, followupDone, saveTicket, afterTicketSaved, searchPatients, setOrbita, setTicketStatus,
  type PatientSuggestion, type Ticket,
} from '../services/tabulation';
import { TicketEditor, describe, ticketToDraft, type EditorContext } from './TicketEditor';

export interface PatientChoice { patient_id: string | null; patient_name: string | null; age_group?: string | null }

export function PatientPicker({ value, onChange, suggestions }: {
  value: PatientChoice; onChange: (v: PatientChoice) => void; suggestions: PatientSuggestion[];
}) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<{ id: string; full_name: string; external_id: string | null; age_group: string; birth_year: number | null }[]>([]);
  const [free, setFree] = useState(false);
  useEffect(() => {
    if (q.trim().length < 3) { setResults([]); return; }
    const t = setTimeout(() => { searchPatients(q).then(setResults).catch(() => setResults([])); }, 300);
    return () => clearTimeout(t);
  }, [q]);

  if (value.patient_id || value.patient_name) {
    return (
      <div className="cx-patient-chosen row-between">
        <div>
          <b>{value.patient_name}</b>
          {value.patient_id ? <span className="small muted"> · cadastro confirmado{value.age_group ? ` · ${AGE_GROUP[value.age_group] ?? value.age_group}` : ''}</span>
            : <span className="small muted"> · não localizado no cadastro</span>}
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange({ patient_id: null, patient_name: null })}>Trocar</button>
      </div>
    );
  }
  return (
    <div className="stack-sm">
      {suggestions.length > 0 && (
        <div className="stack-sm">
          <span className="small muted">Telefone encontrado no cadastro de contatos. <b>Confirme</b> antes de vincular:</span>
          <div className="chips">
            {suggestions.map((s) => (
              <button key={s.patient_id} type="button" className="chip" onClick={() => onChange({ patient_id: s.patient_id, patient_name: s.full_name, age_group: s.age_group })}>
                <Icon name="check" size={14} /> {s.full_name}{s.contact_name ? ` (contato: ${s.contact_name}${s.relationship ? `, ${s.relationship}` : ''})` : ''}
              </button>
            ))}
          </div>
        </div>
      )}
      {!free ? <>
        <input className="input" placeholder="Buscar paciente pelo nome ou nº de atendimento (mín. 3 letras)…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar paciente" />
        {results.length > 0 && (
          <ul className="cx-results">
            {results.map((r) => (
              <li key={r.id}><button type="button" className="link-btn" onClick={() => onChange({ patient_id: r.id, patient_name: r.full_name, age_group: r.age_group })}>
                {r.full_name}{r.external_id ? ` · nº ${r.external_id}` : ''}{r.birth_year ? ` · nasc. ${r.birth_year}` : ''} · {AGE_GROUP[r.age_group] ?? r.age_group}
              </button></li>
            ))}
          </ul>
        )}
        <button type="button" className="link-btn small" onClick={() => setFree(true)}>Paciente não está no cadastro? Informar o nome</button>
      </> : (
        <div className="row">
          <input className="input" placeholder="Nome do paciente como informado" maxLength={200} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Nome do paciente" />
          <button type="button" className="btn btn-secondary" disabled={q.trim().length < 3} onClick={() => onChange({ patient_id: null, patient_name: q.trim() })}>Usar</button>
          <button type="button" className="btn btn-ghost" onClick={() => setFree(false)}>Buscar no cadastro</button>
        </div>
      )}
    </div>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const s = STATUS[status as TicketStatus];
  return <Badge tone={s?.tone ?? 'b-neutral'}>{s?.label ?? status}</Badge>;
}
export function OrbitaBadge({ protocol }: { protocol: string | null }) {
  return protocol
    ? <Badge tone="b-ok" title="Registrado no Órbita por uma pessoa">Órbita nº {protocol}</Badge>
    : <Badge tone="b-neutral" title="Gerado no CIA Experience; ainda sem protocolo do Órbita">Gerado no CIA Experience</Badge>;
}

async function copy(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch {
    const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy'); ta.remove(); return ok;
  }
}
export async function copyTickets(tickets: (Ticket & { conversation_code?: string | null })[], toast: ReturnType<typeof useToast>) {
  const text = tickets.map((t) => orbitaText(t)).join('\n\n----------\n\n');
  const ok = await copy(text);
  toast(ok ? 'success' : 'error', ok ? `${tickets.length} ticket(s) copiado(s). Cole no Órbita.` : 'Não foi possível copiar. Selecione o texto manualmente.');
}

/** Cartão com as ações pedidas: copiar para o Órbita, informar protocolo, editar, ver conversa, status. */
export function TicketCard({ t, ctx, conversationCode, conversationLink, onChanged, compact }: {
  t: Ticket; ctx: EditorContext | null; conversationCode?: string | null; conversationLink?: string | null; onChanged: () => void; compact?: boolean;
}) {
  const toast = useToast();
  const [edit, setEdit] = useState(false);
  const [orb, setOrb] = useState(false);
  const [protocol, setProtocol] = useState(t.orbita_protocol ?? '');
  const [del, setDel] = useState(false);
  const [delReason, setDelReason] = useState('');
  const [busy, setBusy] = useState(false);
  const overdue = t.followup_due_at && !t.followup_done_at && STATUS[t.status as TicketStatus]?.open && new Date(t.followup_due_at) < new Date();
  const slaLate = t.sla_due_at && STATUS[t.status as TicketStatus]?.open && new Date(t.sla_due_at) < new Date();
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try { await fn(); toast('success', ok); onChanged(); } catch (e) { toast('error', friendlyError(e)); } finally { setBusy(false); }
  };

  return (
    <article className={`card cx-ticket${overdue || slaLate ? ' cx-late' : ''}`}>
      <div className="row-between">
        <div className="stack-sm" style={{ minWidth: 0 }}>
          <div className="row wrap">
            <b>{t.code}</b>
            <StatusBadge status={t.status} />
            <OrbitaBadge protocol={t.orbita_protocol} />
            {t.priority !== 'MEDIA' && <Badge tone={PRIORITY[t.priority as Priority]?.tone}>{PRIORITY[t.priority as Priority]?.label}</Badge>}
            {t.out_of_scope && <Badge tone="b-warn" title="Demanda fora da responsabilidade da Intercorrência">Fora da Intercorrência{t.out_of_scope_sector ? ` · ${t.out_of_scope_sector}` : ''}</Badge>}
            {t.registered_during && <Badge tone="b-info" title="Registrado durante o atendimento">Durante o atendimento</Badge>}
            {t.is_demo && <Badge tone="b-neutral">Demonstração</Badge>}
          </div>
          <div>{classificationPath([t.category_label, t.reason_label, t.subcategory_label, t.detail_label])}</div>
          <div className="small muted">
            {t.patient_name ?? 'Paciente não informado'}{t.patient_name && !t.patient_registered ? ' (não cadastrado)' : ''}
            {' · '}{CHANNEL[t.channel] ?? t.channel} · {fmtDateTime(t.created_at)} · {t.created_by_name ?? '—'}
            {conversationCode ? ` · Atendimento ${conversationCode}` : ''}
          </div>
          {t.outcome_label && <div className="small">Desfecho: {t.outcome_label}</div>}
          {t.followup_due_at && <div className={`small ${overdue ? 'cx-crit' : ''}`}>
            Retorno: {fmtDateTime(t.followup_due_at)} · {t.followup_assignee ?? '—'}{t.followup_done_at ? ` · concluído em ${fmtDateTime(t.followup_done_at)}` : overdue ? ' · VENCIDO' : ''}
          </div>}
          {t.sla_due_at && <div className={`small ${slaLate ? 'cx-crit' : 'muted'}`}>SLA: {fmtDateTime(t.sla_due_at)}{slaLate ? ' · VENCIDO' : ''}</div>}
          {!compact && t.description && <pre className="cx-pre small">{t.description}</pre>}
        </div>
      </div>
      <div className="row wrap cx-actions">
        <button className="btn btn-sm btn-primary" onClick={() => void copyTickets([{ ...t, conversation_code: conversationCode }], toast)}><Icon name="file" size={14} /> Copiar ticket para o Órbita</button>
        <button className="btn btn-sm btn-secondary" onClick={() => setOrb(true)}><Icon name="edit" size={14} /> {t.orbita_protocol ? 'Corrigir protocolo do Órbita' : 'Informar protocolo do Órbita'}</button>
        {ctx && <button className="btn btn-sm btn-ghost" onClick={() => setEdit(true)}><Icon name="edit" size={14} /> Editar ticket</button>}
        {conversationLink && <Link className="btn btn-sm btn-ghost" to={conversationLink}><Icon name="message" size={14} /> Visualizar conversa original</Link>}
        <select className="select select-sm" aria-label="Situação da demanda" value={t.status} disabled={busy}
          onChange={(e) => void run(() => setTicketStatus(t.id, e.target.value), 'Situação atualizada.')}>
          {(Object.keys(STATUS) as TicketStatus[]).map((s) => <option key={s} value={s}>{STATUS[s].label}</option>)}
        </select>
        {t.followup_due_at && !t.followup_done_at && (
          <button className="btn btn-sm btn-ghost" disabled={busy} onClick={() => void run(() => followupDone(t.id), 'Retorno concluído.')}><Icon name="check" size={14} /> Retorno feito</button>
        )}
        <button className="btn btn-sm btn-ghost" onClick={() => setDel(true)} aria-label="Excluir ticket"><Icon name="trash" size={14} /></button>
      </div>

      {orb && (
        <Modal title={`Protocolo do Órbita · ${t.code}`} onClose={() => setOrb(false)} footer={<>
          <button className="btn btn-ghost" onClick={() => setOrb(false)}>Voltar</button>
          <button className="btn btn-primary" disabled={busy} onClick={() => void run(async () => { await setOrbita(t.id, protocol.trim() || null); setOrb(false); }, 'Protocolo registrado.')}>Salvar</button>
        </>}>
          <p className="small">Registre primeiro no Órbita (use “Copiar ticket para o Órbita”) e depois informe aqui o número gerado. Deixe vazio para remover.</p>
          <TextInput label="Nº do protocolo no Órbita" value={protocol} maxLength={40} onChange={setProtocol} />
        </Modal>
      )}
      {del && (
        <ConfirmDialog title={`Excluir ${t.code}?`} danger confirmLabel="Excluir" busy={busy}
          message="O ticket sai dos indicadores, mas fica registrado na auditoria com o motivo."
          onCancel={() => setDel(false)} onConfirm={() => void run(async () => { await deleteTicket(t.id, delReason); setDel(false); }, 'Ticket excluído.')}>
          <TextInput label="Motivo da exclusão" required value={delReason} maxLength={300} onChange={setDelReason} />
        </ConfirmDialog>
      )}
      {edit && ctx && <TicketModal ctx={{ ...ctx, createdAt: t.created_at }} conversationId={t.conversation_id} initial={ticketToDraft(t)}
        title={`Editar ${t.code}`} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); onChanged(); }} />}
    </article>
  );
}

/** Janela para registrar UM ticket já (urgência durante o atendimento) ou editar um existente. */
export function TicketModal({ ctx, conversationId, initial, title, onClose, onSaved }: {
  ctx: EditorContext; conversationId: string; initial?: TicketDraft; title: string; onClose: () => void; onSaved: (t: Ticket) => void;
}) {
  const toast = useToast();
  const [d, setD] = useState<TicketDraft>(() => initial ?? emptyDraft({ registered_during: true }));
  const [busy, setBusy] = useState(false);
  const missing = missingFields(ctx.nodes, d);
  const save = async () => {
    if (missing.length) { toast('error', `Preencha: ${missing.join(', ')}.`); return; }
    setBusy(true);
    try {
      const t = await saveTicket(draftToPayload(d, conversationId, describe(ctx, d)));
      void afterTicketSaved(d, t);
      toast('success', `Ticket ${t.code} ${d.id ? 'atualizado' : 'registrado'}.`);
      onSaved(t);
    } catch (e) { toast('error', friendlyError(e)); } finally { setBusy(false); }
  };
  return (
    <Modal wide title={title} onClose={onClose} footer={<>
      {missing.length > 0 && <span className="small muted" style={{ marginRight: 'auto' }}>Falta: {missing.join(', ')}</span>}
      <button className="btn btn-ghost" onClick={onClose} disabled={busy}>Voltar</button>
      <button className="btn btn-primary" onClick={() => void save()} disabled={busy}>{busy ? 'Salvando…' : d.id ? 'Salvar alterações' : 'Registrar ticket'}</button>
    </>}>
      {!d.id && <AlertBox kind="info">O ticket é registrado agora, sem encerrar a conversa. Use para encaminhar demandas urgentes.</AlertBox>}
      <PatientPicker value={{ patient_id: d.patient_id, patient_name: d.patient_name }} suggestions={[]}
        onChange={(v) => setD({ ...d, patient_id: v.patient_id, patient_name: v.patient_name })} />
      <TicketEditor ctx={ctx} draft={d} onChange={setD} showPatient />
    </Modal>
  );
}
