import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertBox, Badge, ConfirmDialog, EmptyState, ErrorBox, PageHeader, PageLoading, useToast } from '../../../core/components/ui';
import { Icon } from '../../../core/components/Icon';
import { friendlyError } from '../../../core/lib/errors';
import { fmtDateTime } from '../../../core/lib/dates';
import { formatPhone, normalize } from '../../../core/lib/text';
import { useAuth } from '../../../core/auth/AuthProvider';
import { loadThread, markRead, sendReply, type InboxRow, type ThreadRow } from '../services/connect';
import {
  conversationFor, loadCxInbox, loadTeam, ticketsOfConversation, type ConversationInfo, type CxInboxRow, type Ticket,
} from '../services/tabulation';
import { useConnect } from '../ConnectProvider';
import { SCRIPT_GROUP, emptyDraft, fillQuickReply, findForbidden, fmtWait, minutesSince, PRIORITY, type Phrase, type Priority } from '../domain/tabulation';
import { CloseModal } from '../components/CloseModal';
import { TicketCard, TicketModal, copyTickets } from '../components/TicketWidgets';
import type { EditorContext } from '../components/TicketEditor';
import { AttendancePanel } from '../components/AttendancePanel';

const POLL_INBOX_MS = 20000;
const POLL_THREAD_MS = 10000;

/** Telefone do WhatsApp (com DDI) em formato legível. */
export function waPhone(raw: string | null | undefined): string {
  const d = (raw ?? '').replace(/\D/g, '');
  if (!d) return '';
  if (d.startsWith('55') && (d.length === 12 || d.length === 13)) return `+55 ${formatPhone(d.slice(2))}`;
  return `+${d}`;
}

const MEDIA_LABEL: Record<string, string> = {
  image: 'Imagem', audio: 'Áudio', video: 'Vídeo', document: 'Documento', sticker: 'Figurinha',
  location: 'Localização', contacts: 'Contato', reaction: 'Reação', unsupported: 'Conteúdo não suportado',
};
const STATUS_LABEL: Record<string, { text: string; tone: string }> = {
  PENDENTE: { text: 'Enviando…', tone: 'b-neutral' },
  ACEITA: { text: 'Aceita pela Meta', tone: 'b-info' },
  ENVIADA: { text: 'Enviada', tone: 'b-info' },
  ENTREGUE: { text: 'Entregue', tone: 'b-ok' },
  LIDA: { text: 'Lida', tone: 'b-ok' },
  FALHOU: { text: 'Falhou', tone: 'b-crit' },
};

function contactLabel(c: Pick<InboxRow, 'contact_name' | 'wa_id' | 'username' | 'contact_key'>): string {
  return c.contact_name || c.username || waPhone(c.wa_id) || 'Contato sem telefone';
}

function newRef(): string {
  return crypto.randomUUID();
}

export default function ConversationsPage() {
  const { hasCap, access } = useAuth();
  const toast = useToast();
  const { catalog, alerts, refreshAlerts, soundOn, enableSound, disableSound } = useConnect();
  const canSend = hasCap('communication', 'connect.send');
  const canTab = hasCap('communication', 'connect.tabulate');
  const [params, setParams] = useSearchParams();
  const [inbox, setInbox] = useState<CxInboxRow[] | null>(null);
  const [tabReady, setTabReady] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'all' | 'unread' | 'waiting' | 'open' | 'mine' | 'queue'>('all');
  const [selected, setSelected] = useState<string | null>(params.get('c'));
  const [thread, setThread] = useState<ThreadRow[] | null>(null);
  const [threadError, setThreadError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [info, setInfo] = useState<ConversationInfo | null>(null);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [team, setTeam] = useState<{ id: string; full_name: string }[]>([]);
  const [closing, setClosing] = useState(false);
  const [quick, setQuick] = useState(false);
  const [warn, setWarn] = useState<Phrase[] | null>(null);
  const [now, setNow] = useState(Date.now());
  const refRef = useRef<string>(newRef());
  const endRef = useRef<HTMLDivElement | null>(null);

  const reloadInbox = useCallback(() => {
    loadCxInbox().then((r) => { setInbox(r.rows); setTabReady(r.tabulation); setError(null); }).catch((e) => setError(friendlyError(e)));
  }, []);
  const reloadThread = useCallback((key: string, mark = true) => {
    loadThread(key).then((t) => {
      setThread(t); setThreadError(null);
      if (mark) markRead(key).then(() => setInbox((rows) => rows?.map((r) => (r.contact_key === key ? { ...r, unread: 0 } : r)) ?? rows)).catch(() => undefined);
    }).catch((e) => setThreadError(friendlyError(e)));
  }, []);
  const reloadConv = useCallback((key: string) => {
    if (!tabReady) return;
    conversationFor(key).then((i) => {
      setInfo(i);
      if (i.conversation) ticketsOfConversation(i.conversation.id).then(setTickets).catch(() => setTickets([]));
      else setTickets([]);
    }).catch(() => setInfo(null));
  }, [tabReady]);

  useEffect(() => {
    reloadInbox();
    const t = setInterval(() => { if (document.visibilityState === 'visible') reloadInbox(); }, POLL_INBOX_MS);
    const c = setInterval(() => setNow(Date.now()), 30000);   // contador de espera
    return () => { clearInterval(t); clearInterval(c); };
  }, [reloadInbox]);
  useEffect(() => { if (canTab && tabReady) loadTeam().then(setTeam).catch(() => setTeam([])); }, [canTab, tabReady]);

  useEffect(() => {
    if (!selected) return;
    setThread(null); setDraft(''); setInfo(null); setTickets([]); refRef.current = newRef();
    reloadThread(selected); reloadConv(selected);
    if (params.get('c') !== selected) setParams({ c: selected }, { replace: true });
    const t = setInterval(() => { if (document.visibilityState === 'visible') reloadThread(selected); }, POLL_THREAD_MS);
    return () => clearInterval(t);
  }, [selected, reloadThread, reloadConv]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [thread?.length]);

  const waitLimit = Number(alerts?.config?.sem_resposta_min ?? 10);
  const list = useMemo(() => (inbox ?? []).filter((c) => {
    if (filter === 'unread' && c.unread === 0) return false;
    if (filter === 'waiting' && !c.waiting_since) return false;
    if (filter === 'open' && !c.conversation_id) return false;
    if (filter === 'mine' && c.assigned_to !== access?.profile?.id) return false;
    if (filter === 'queue' && (!c.conversation_id || c.assigned_to)) return false;
    if (q && !normalize(`${contactLabel(c)} ${c.wa_id ?? ''} ${c.last_preview ?? ''} ${c.patient_name ?? ''} ${c.conversation_code ?? ''}`).includes(normalize(q))) return false;
    return true;
  }).sort((a, b) => (b.waiting_since ? 1 : 0) - (a.waiting_since ? 1 : 0) || (a.waiting_since && b.waiting_since ? a.waiting_since.localeCompare(b.waiting_since) : 0)),
  [inbox, q, filter, access?.profile?.id]);

  if (error && !inbox) return <ErrorBox error={error} onRetry={reloadInbox} />;
  if (!inbox) return <PageLoading />;
  const current = inbox.find((c) => c.contact_key === selected) ?? null;
  const totalUnread = inbox.reduce((n, c) => n + c.unread, 0);
  const waitingCount = inbox.filter((c) => c.waiting_since).length;
  const conv = info?.conversation ?? null;
  const convOpen = conv?.status === 'ABERTA';
  const me = access?.profile?.full_name ?? null;

  const ctx: EditorContext | null = catalog && conv ? {
    nodes: catalog.nodes, sectors: catalog.sectors, team, channel: conv.channel, atendente: me,
    related: tickets.map((t) => ({ id: t.id, label: `${t.code} · ${t.category_label} › ${t.reason_label}` })),
  } : null;

  const doSend = async () => {
    if (!current || !draft.trim() || sending) return;
    setSending(true); setWarn(null);
    try {
      const r = await sendReply(current.contact_key, draft, refRef.current);
      refRef.current = newRef();
      setDraft('');
      if (r.status === 'FALHOU') toast('error', 'A Meta recusou o envio.');
      else toast('success', 'Resposta enviada.');
    } catch (e) {
      if (!(e as { sameRef?: boolean }).sameRef) refRef.current = newRef();
      toast('error', e instanceof Error ? e.message : friendlyError(e));
    } finally {
      setSending(false);
      reloadThread(current.contact_key, false);
      reloadInbox(); refreshAlerts();
    }
  };
  const send = () => {
    const hits = findForbidden(draft, catalog?.phrases ?? []);
    if (hits.length) { setWarn(hits); return; }
    void doSend();
  };

  const replyVars = { contato: current?.contact_name ?? '', atendente: me ?? '', protocolo: tickets.map((t) => t.orbita_protocol ?? t.code).join(', ') };
  const replies = (catalog?.replies ?? []).filter((r) => r.active);
  const afterChange = () => { if (selected) reloadConv(selected); reloadInbox(); refreshAlerts(); };

  return (
    <div className="stack">
      <PageHeader title="Conversas"
        subtitle={<>Central de Atendimento · WhatsApp oficial · {totalUnread > 0 ? `${totalUnread} não lida(s)` : 'nenhuma mensagem não lida'}{waitingCount ? ` · ${waitingCount} aguardando resposta` : ''}</>}
        actions={soundOn
          ? <button className="btn btn-ghost btn-sm" onClick={disableSound} title="Desligar o som dos alertas"><Icon name="bell" size={16} /> Som ligado</button>
          : <button className="btn btn-secondary btn-sm" onClick={enableSound}><Icon name="bell" size={16} /> Ativar alertas sonoros</button>} />
      <AlertBox kind="info" title="Respostas somente manuais">
        Cada resposta é escrita e enviada por uma pessoa, fica registrada com o nome de quem enviou e só é possível até 24 horas
        depois da última mensagem do contato. Confirme a identidade de quem escreve antes de tratar de informações de saúde e
        compartilhe apenas o necessário.
      </AlertBox>
      {!tabReady && <AlertBox kind="warning" title="Tabulação ainda não instalada">A conversa funciona normalmente. Para tickets e encerramento, aplique o script 012 no Supabase.</AlertBox>}
      <div className={`wa-layout${selected ? ' wa-has-thread' : ''}`}>
        <section className="card wa-list" aria-label="Lista de conversas">
          <div className="wa-list-tools">
            <input className="input" placeholder="Buscar nome, telefone, paciente ou texto…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar conversas" />
            <div className="chips">
              {([['all', 'Todas'], ['waiting', `Sem resposta${waitingCount ? ` (${waitingCount})` : ''}`], ['unread', 'Não lidas'], ['open', 'Em atendimento'], ['mine', 'Meus'], ['queue', 'Na fila (sem responsável)']] as const).map(([v, l]) => (
                <button key={v} type="button" className="chip chip-sm" aria-pressed={filter === v} onClick={() => setFilter(v)}>{l}</button>
              ))}
            </div>
          </div>
          {list.length === 0 && <EmptyState icon="message" title={inbox.length ? 'Nenhuma conversa encontrada' : 'Nenhuma mensagem recebida ainda'}>
            {inbox.length ? 'Ajuste a busca.' : 'As mensagens enviadas ao número oficial aparecerão aqui.'}
          </EmptyState>}
          <ul className="wa-items">
            {list.map((c) => {
              const wait = minutesSince(c.waiting_since, now);
              const late = wait !== null && wait >= waitLimit;
              return (
                <li key={c.contact_key}>
                  <button className={`wa-item${late ? ' cx-waiting' : ''}`} aria-current={c.contact_key === selected} onClick={() => setSelected(c.contact_key)}>
                    <span className="row-between">
                      <strong className="wa-name">{contactLabel(c)}</strong>
                      <span className="small muted nowrap">{fmtDateTime(c.last_at)}</span>
                    </span>
                    <span className="row-between">
                      <span className="small muted wa-preview">{c.last_direction === 'OUT' ? 'Você: ' : ''}{c.last_preview}</span>
                      {c.unread > 0 && <span className="badge b-wine no-dot" aria-label={`${c.unread} não lidas`}>{c.unread}</span>}
                    </span>
                    <span className="row wrap small">
                      {wait !== null && <span className={`badge no-dot ${late ? 'b-crit' : 'b-warn'}`} title="Tempo aguardando resposta"><Icon name="clock" size={12} /> {fmtWait(wait)}</span>}
                      {c.conversation_code && <span className="muted">{c.conversation_code}</span>}
                      {c.patient_name && <span className="muted">· {c.patient_name}</span>}
                      {c.open_tickets > 0 && <span className="badge b-info no-dot">{c.open_tickets} ticket(s) aberto(s)</span>}
                      {c.priority && c.priority !== 'MEDIA' && <span className={`badge no-dot ${PRIORITY[c.priority as Priority]?.tone ?? 'b-neutral'}`}>{PRIORITY[c.priority as Priority]?.label ?? c.priority}</span>}
                      {!!c.recent_contacts && <span className="badge b-warn no-dot" title="Outros atendimentos deste contato nos últimos dias">Reincidente ({c.recent_contacts})</span>}
                      {c.conversation_id && (c.assigned_name ? <span className="muted">· {c.assigned_name}</span> : <span className="muted">· na fila{c.queue_name ? ` ${c.queue_name}` : ''}</span>)}
                      {!c.window_open && <span className="muted">Janela de 24 h fechada</span>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="card wa-thread" aria-label="Conversa selecionada">
          {!current && <EmptyState icon="message" title="Selecione uma conversa">Escolha um contato na lista para ver as mensagens.</EmptyState>}
          {current && <>
            <div className="wa-thread-head row-between">
              <div>
                <button className="btn btn-ghost btn-sm wa-back" onClick={() => setSelected(null)}>← Voltar</button>
                <strong>{contactLabel(current)}</strong>
                <div className="small muted">{waPhone(current.wa_id) || 'Telefone não informado pela Meta'}{current.username ? ` · ${current.username}` : ''}
                  {conv ? ` · ${conv.code} · ${convOpen ? 'em atendimento' : 'encerrado'}` : ''}</div>
              </div>
              <div className="row wrap">
                {current.window_open ? <Badge tone="b-ok">Janela aberta</Badge> : <Badge tone="b-neutral">Janela fechada</Badge>}
                {canTab && ctx && convOpen && <>
                  <button className="btn btn-secondary btn-sm" onClick={() => setQuick(true)}><Icon name="plus" size={14} /> Registrar ticket agora</button>
                  <button className="btn btn-primary btn-sm" onClick={() => setClosing(true)}><Icon name="check" size={14} /> Encerrar atendimento</button>
                </>}
              </div>
            </div>

            {tickets.length > 0 && (
              <details className="cx-conv-tickets" open>
                <summary className="row-between"><span><b>{tickets.length}</b> ticket(s) deste atendimento</span>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={(e) => { e.preventDefault(); void copyTickets(tickets.map((t) => ({ ...t, conversation_code: conv?.code })), toast); }}>
                    <Icon name="file" size={14} /> Copiar todos os tickets</button>
                </summary>
                <div className="stack-sm">{tickets.map((t) => <TicketCard key={t.id} t={t} ctx={ctx} conversationCode={conv?.code} onChanged={afterChange} compact />)}</div>
              </details>
            )}

            {conv && tabReady && catalog && (
              <AttendancePanel conversationId={conv.id} patientId={conv.patient_id} sectors={catalog.sectors} team={team} open={!!convOpen} onChanged={afterChange} />
            )}

            <div className="wa-messages" role="log" aria-live="polite">
              {threadError && <ErrorBox error={threadError} onRetry={() => reloadThread(current.contact_key)} />}
              {!thread && !threadError && <PageLoading />}
              {thread?.map((m) => (
                <div key={`${m.direction}-${m.id}`} className={`wa-bubble ${m.direction === 'IN' ? 'wa-in' : 'wa-out'}`}>
                  {m.body && <div className="wa-text">{m.body}</div>}
                  {m.msg_type !== 'text' && m.direction === 'IN' && (
                    <div className="small muted">[{MEDIA_LABEL[m.msg_type] ?? m.msg_type}] · a visualização de mídias ainda não está disponível</div>
                  )}
                  <div className="wa-meta small muted">
                    {fmtDateTime(m.at)}
                    {m.direction === 'OUT' && <> · {m.sent_by_name ?? 'Usuário removido'} · <span className={`badge ${STATUS_LABEL[m.status ?? 'PENDENTE']?.tone ?? 'b-neutral'} no-dot`}>{STATUS_LABEL[m.status ?? 'PENDENTE']?.text ?? m.status}</span></>}
                  </div>
                  {m.status === 'FALHOU' && m.error_detail && <div className="small" style={{ color: 'var(--crit-700)' }}>Motivo: {m.error_detail}</div>}
                </div>
              ))}
              <div ref={endRef} />
            </div>
            {canSend && current.window_open && (
              <form className="wa-composer" onSubmit={(e) => { e.preventDefault(); send(); }}>
                {replies.length > 0 && (
                  <select className="select select-sm" aria-label="Respostas rápidas" value="" onChange={(e) => {
                    const r = replies.find((x) => x.id === e.target.value);
                    if (r) setDraft((d) => (d ? `${d}\n` : '') + fillQuickReply(r.body, replyVars));
                  }}>
                    <option value="">Respostas rápidas (scripts)…</option>
                    {Object.entries(SCRIPT_GROUP).map(([g, gl]) => {
                      const items = replies.filter((r) => r.script_group === g);
                      return items.length ? <optgroup key={g} label={gl}>{items.map((r) => <option key={r.id} value={r.id}>{r.title}{r.needs_validation ? ' (modelo)' : ''}</option>)}</optgroup> : null;
                    })}
                  </select>
                )}
                <textarea className="textarea" rows={3} maxLength={4096} value={draft} disabled={sending}
                  onChange={(e) => setDraft(e.target.value)} placeholder="Escreva a resposta…" aria-label="Resposta"
                  onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } }} />
                {/\[[a-z_]+\]/.test(draft) && <span className="small cx-crit">Complete os campos entre colchetes antes de enviar.</span>}
                <div className="row-between">
                  <span className="small muted">{draft.length}/4096 · Ctrl+Enter envia</span>
                  <button className="btn btn-primary" type="submit" disabled={sending || !draft.trim() || /\[[a-z_]+\]/.test(draft)}>{sending ? 'Enviando…' : 'Enviar'}</button>
                </div>
              </form>
            )}
            {canSend && !current.window_open && (
              <AlertBox kind="warning" title="Janela de 24 horas fechada">
                Só é possível responder depois que o contato enviar uma nova mensagem. Mensagens iniciadas pela empresa (modelos) são pagas e não estão ativadas.
              </AlertBox>
            )}
            {!canSend && <p className="small muted wa-composer">Seu perfil permite apenas a leitura das conversas.</p>}
          </>}
        </section>
      </div>

      {warn && (
        <ConfirmDialog title="Revise a mensagem" confirmLabel="Enviar mesmo assim" onCancel={() => setWarn(null)} onConfirm={() => void doSend()} busy={sending}
          message={<>
            <p>Foram encontradas expressões da lista “frases a evitar”:</p>
            <ul>{warn.map((p) => <li key={p.id}><b>{p.id === 'institucional' ? p.phrase : `“${p.phrase}”`}</b>{p.suggestion ? ` — ${p.suggestion}` : ''}</li>)}</ul>
            <p className="small muted">Verificação por regras simples (lista configurada pela coordenação). Não é uma avaliação de qualidade por inteligência artificial.</p>
          </>} />
      )}
      {quick && ctx && conv && (
        <TicketModal ctx={ctx} conversationId={conv.id} title={`Registrar ticket agora · ${conv.code}`}
          initial={emptyDraft({ registered_during: true, patient_id: conv.patient_id, patient_name: info?.patient_name ?? conv.patient_name_free,
            requester_name: conv.requester_name ?? current?.contact_name ?? '', requester_relation: conv.requester_relation ?? '', phone: waPhone(current?.wa_id) })}
          onClose={() => setQuick(false)} onSaved={() => { setQuick(false); afterChange(); }} />
      )}
      {closing && ctx && info && conv && (
        <CloseModal info={info} saved={tickets} ctx={ctx} defaults={{ requester: current?.contact_name ?? '', phone: waPhone(current?.wa_id) }}
          onClose={() => setClosing(false)} onDone={() => { setClosing(false); afterChange(); }} onReload={afterChange} />
      )}
    </div>
  );
}
