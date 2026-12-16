/**
 * Janela de ENCERRAR ATENDIMENTO: paciente/solicitante, vários tickets (adicionar, editar, excluir, revisar),
 * encerramento sem ticket com motivo. Tudo que o sistema já sabe vem preenchido.
 */
import { useMemo, useState } from 'react';
import { AlertBox, Badge, ChoiceChips, Modal, TextArea, TextInput, useToast } from '../../../core/components/ui';
import { Icon } from '../../../core/components/Icon';
import { friendlyError } from '../../../core/lib/errors';
import { fmtDateTime } from '../../../core/lib/dates';
import { CHANNEL, childrenOf, classificationPath, emptyDraft, fmtWait, minutesSince, missingFields, type TicketDraft } from '../domain/tabulation';
import { closeConversation, draftToPayload, saveTicket, afterTicketSaved, setConversationPatient, type ConversationInfo, type Ticket } from '../services/tabulation';
import { TicketEditor, describe, type EditorContext } from './TicketEditor';
import { PatientPicker, TicketCard, copyTickets, type PatientChoice } from './TicketWidgets';

export function CloseModal({ info, saved, ctx, defaults, onClose, onDone, onReload }: {
  info: ConversationInfo; saved: Ticket[]; ctx: EditorContext;
  defaults: { requester: string; phone: string };
  onClose: () => void; onDone: () => void; onReload: () => void;
}) {
  const toast = useToast();
  const conv = info.conversation!;
  // Preenchimento automático: o que já está no atendimento; se não houver, o que foi informado no primeiro ticket já registrado.
  const first = saved.find((t) => t.patient_id || t.patient_name) ?? null;
  const [patient, setPatient] = useState<PatientChoice>(() => (conv.patient_id || info.patient_name || conv.patient_name_free
    ? { patient_id: conv.patient_id, patient_name: info.patient_name ?? conv.patient_name_free, age_group: info.patient_age_group }
    : { patient_id: first?.patient_id ?? null, patient_name: first?.patient_name ?? null, age_group: first?.age_group ?? null }));
  const [requester, setRequester] = useState(conv.requester_name ?? saved.find((t) => t.requester_name)?.requester_name ?? defaults.requester);
  const [relation, setRelation] = useState(conv.requester_relation ?? saved.find((t) => t.requester_relation)?.requester_relation ?? '');
  const base = (): Partial<TicketDraft> => ({ patient_id: patient.patient_id, patient_name: patient.patient_name, requester_name: requester, requester_relation: relation, phone: defaults.phone });
  const [drafts, setDrafts] = useState<TicketDraft[]>(() => (saved.length ? [] : [emptyDraft()]));
  const [open, setOpen] = useState<string | null>(drafts[0]?.key ?? null);
  const [noTicket, setNoTicket] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [step, setStep] = useState<'edit' | 'review'>('edit');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ tickets: Ticket[]; pendentes: number } | null>(null);
  const noTicketReasons = childrenOf(ctx.nodes, null, 'SEM_TICKET');
  const reasonNode = ctx.nodes.find((n) => n.id === reason);

  // rascunhos sempre com o paciente/solicitante atuais (podem ser trocados por ticket no futuro, se necessário)
  const effective = useMemo(() => drafts.map((d) => ({ ...d, ...base() })), [drafts, patient, requester, relation]); // eslint-disable-line react-hooks/exhaustive-deps
  const problems = effective.map((d) => missingFields(ctx.nodes, d));
  const totalTickets = saved.length + (noTicket ? 0 : effective.length);
  const canReview = noTicket ? !!reason && (reasonNode?.code !== 'OUTRO' || note.trim().length >= 5) : totalTickets > 0 && problems.every((p) => p.length === 0);
  const durationMin = minutesSince(conv.opened_at);

  const finish = async () => {
    setBusy(true);
    try {
      await setConversationPatient(conv.id, patient.patient_id, patient.patient_id ? null : patient.patient_name, requester, relation);
      const created: Ticket[] = [];
      if (!noTicket) {
        for (const d of effective) {
          const t = await saveTicket(draftToPayload(d, conv.id, describe(ctx, d)));
          void afterTicketSaved(d, t);
          created.push(t);
          setDrafts((xs) => xs.filter((x) => x.key !== d.key));   // não repete se algo falhar depois
        }
      }
      const r = await closeConversation(conv.id, noTicket ? reason : null, note.trim() || null);
      setDone({ tickets: [...saved, ...created], pendentes: r.pendentes });
      onReload();
    } catch (e) {
      toast('error', `${friendlyError(e)} Os tickets já salvos foram mantidos; corrija e tente de novo.`);
      onReload();
      setStep('edit');
    } finally { setBusy(false); }
  };

  if (done) {
    return (
      <Modal wide title={`Atendimento ${conv.code} encerrado`} onClose={onDone} footer={<>
        {done.tickets.length > 0 && <button className="btn btn-secondary" onClick={() => void copyTickets(done.tickets.map((t) => ({ ...t, conversation_code: conv.code })), toast)}>
          <Icon name="file" size={16} /> Copiar todos os tickets</button>}
        <button className="btn btn-primary" onClick={onDone}>Concluir</button>
      </>}>
        <AlertBox kind="success" title={done.tickets.length ? `${done.tickets.length} ticket(s) vinculados ao atendimento` : 'Encerrado sem ticket'}>
          {done.pendentes > 0 ? `${done.pendentes} demanda(s) continuam pendentes na Central de acompanhamento.` : 'Nenhuma demanda pendente.'}
          {' '}Registre no Órbita e informe o protocolo em cada ticket.
        </AlertBox>
        <div className="stack-sm">{done.tickets.map((t) => <TicketCard key={t.id} t={t} ctx={null} conversationCode={conv.code} onChanged={onReload} compact />)}</div>
      </Modal>
    );
  }

  return (
    <Modal wide title={<>Encerrar atendimento <span className="muted">· {conv.code}</span></>} onClose={busy ? () => undefined : onClose} footer={step === 'edit' ? <>
      <span className="small muted" style={{ marginRight: 'auto' }}>{noTicket ? 'Encerramento sem ticket' : `${totalTickets} ticket(s)`}</span>
      <button className="btn btn-ghost" onClick={onClose}>Voltar à conversa</button>
      <button className="btn btn-primary" disabled={!canReview} onClick={() => setStep('review')}>Revisar e finalizar</button>
    </> : <>
      <button className="btn btn-ghost" onClick={() => setStep('edit')} disabled={busy}>Voltar e ajustar</button>
      <button className="btn btn-primary" onClick={() => void finish()} disabled={busy}>{busy ? 'Finalizando…' : 'Finalizar atendimento'}</button>
    </>}>
      <div className="cx-auto small">
        <span><Icon name="clock" size={14} /> Início {fmtDateTime(conv.opened_at)} · duração {fmtWait(durationMin)}</span>
        <span>{CHANNEL[conv.channel] ?? conv.channel}{defaults.phone ? ` · ${defaults.phone}` : ''}</span>
        {info.metrics && <span>{info.metrics.msgs_in} recebida(s) · {info.metrics.msgs_out} enviada(s)</span>}
        <span>Atendente: {ctx.atendente ?? '—'}</span>
      </div>
      <p className="small muted">Data, hora, turno, canal, telefone, duração e histórico são gravados automaticamente.</p>

      {step === 'edit' && <>
        <section className="stack-sm">
          <h3 className="cx-h">1. Paciente e solicitante</h3>
          <PatientPicker value={patient} onChange={setPatient} suggestions={info.suggestions} />
          <div className="grid-2">
            <TextInput label="Solicitante" value={requester} maxLength={150} onChange={setRequester} />
            <TextInput label="Vínculo com o paciente" value={relation} maxLength={60} onChange={setRelation} placeholder="Ex.: filha, cuidador" />
          </div>
        </section>

        <section className="stack-sm">
          <div className="row-between">
            <h3 className="cx-h">2. Tickets</h3>
            <label className="row small"><input type="checkbox" checked={noTicket} disabled={saved.length > 0} onChange={(e) => setNoTicket(e.target.checked)} /> Encerrar sem ticket</label>
          </div>

          {saved.length > 0 && <div className="stack-sm">
            <span className="small muted">Registrados durante o atendimento:</span>
            {saved.map((t) => <TicketCard key={t.id} t={t} ctx={ctx} conversationCode={conv.code} onChanged={onReload} compact />)}
          </div>}

          {noTicket ? (
            <div className="stack-sm">
              <ChoiceChips label="Motivo do encerramento sem ticket" required value={reason} allowClear={false}
                options={noTicketReasons.map((n) => ({ value: n.id, label: n.label }))} onChange={setReason} />
              <TextArea label="Observação" required={reasonNode?.code === 'OUTRO'} value={note} maxLength={1000} rows={2} onChange={setNote} />
            </div>
          ) : <>
            {effective.map((d, i) => {
              const n = (id: string | null) => ctx.nodes.find((x) => x.id === id)?.label;
              const isOpen = open === d.key;
              return (
                <div key={d.key} className={`card cx-draft${problems[i].length ? ' cx-draft-warn' : ''}`}>
                  <div className="row-between">
                    <button type="button" className="link-btn" onClick={() => setOpen(isOpen ? null : d.key)} aria-expanded={isOpen}>
                      <b>Novo ticket {saved.length + i + 1}</b> · {classificationPath([n(d.category_id), n(d.reason_id), n(d.detail_id)]) || 'sem classificação'}
                    </button>
                    <div className="row">
                      {problems[i].length > 0 ? <Badge tone="b-warn">Falta: {problems[i].join(', ')}</Badge> : <Badge tone="b-ok">Completo</Badge>}
                      <button type="button" className="btn btn-ghost btn-sm" aria-label="Excluir este ticket" onClick={() => setDrafts((xs) => xs.filter((x) => x.key !== d.key))}><Icon name="trash" size={14} /></button>
                    </div>
                  </div>
                  {isOpen && <TicketEditor ctx={ctx} draft={d} onChange={(nd) => setDrafts((xs) => xs.map((x) => (x.key === d.key ? nd : x)))} showPatient />}
                </div>
              );
            })}
            <button type="button" className="btn btn-secondary" onClick={() => { const nd = emptyDraft(); setDrafts((xs) => [...xs, nd]); setOpen(nd.key); }}>
              <Icon name="plus" size={16} /> Adicionar outro ticket
            </button>
            <TextArea label="Observação do atendimento (opcional)" value={note} maxLength={1000} rows={2} onChange={setNote} />
          </>}
        </section>
      </>}

      {step === 'review' && (
        <section className="stack-sm">
          <h3 className="cx-h">Revisão</h3>
          <div className="small">Paciente: <b>{patient.patient_name ?? 'não informado'}</b>{patient.patient_name && !patient.patient_id ? ' (não cadastrado)' : ''} · Solicitante: {requester || '—'}{relation ? ` (${relation})` : ''}</div>
          {noTicket
            ? <AlertBox kind="info" title="Encerramento sem ticket">Motivo: {reasonNode?.label}{note ? ` · ${note}` : ''}</AlertBox>
            : <>
              {saved.map((t) => <div key={t.id} className="card"><b>{t.code}</b> · {classificationPath([t.category_label, t.reason_label, t.subcategory_label, t.detail_label])} <span className="small muted">(já registrado)</span></div>)}
              {effective.map((d, i) => (
                <div key={d.key} className="card stack-sm">
                  <b>Novo ticket {saved.length + i + 1}</b>
                  <pre className="cx-pre small">{describe(ctx, d)}</pre>
                </div>
              ))}
            </>}
          <AlertBox kind="warning">Encerrar o atendimento <b>não</b> resolve as demandas: as que estiverem pendentes continuam na Central de acompanhamento.</AlertBox>
        </section>
      )}
    </Modal>
  );
}
