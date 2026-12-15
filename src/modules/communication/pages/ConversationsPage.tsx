import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertBox, Badge, EmptyState, ErrorBox, PageHeader, PageLoading, useToast } from '../../../core/components/ui';
import { friendlyError } from '../../../core/lib/errors';
import { fmtDateTime } from '../../../core/lib/dates';
import { formatPhone, normalize } from '../../../core/lib/text';
import { useAuth } from '../../../core/auth/AuthProvider';
import { loadInbox, loadThread, markRead, sendReply, type InboxRow, type ThreadRow } from '../services/connect';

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
  const { hasCap } = useAuth();
  const toast = useToast();
  const canSend = hasCap('communication', 'connect.send');
  const [inbox, setInbox] = useState<InboxRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [onlyUnread, setOnlyUnread] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [thread, setThread] = useState<ThreadRow[] | null>(null);
  const [threadError, setThreadError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const refRef = useRef<string>(newRef());
  const endRef = useRef<HTMLDivElement | null>(null);

  const reloadInbox = useCallback(() => {
    loadInbox().then((r) => { setInbox(r); setError(null); }).catch((e) => setError(friendlyError(e)));
  }, []);
  const reloadThread = useCallback((key: string, mark = true) => {
    loadThread(key).then((t) => {
      setThread(t); setThreadError(null);
      if (mark) markRead(key).then(() => setInbox((rows) => rows?.map((r) => (r.contact_key === key ? { ...r, unread: 0 } : r)) ?? rows)).catch(() => undefined);
    }).catch((e) => setThreadError(friendlyError(e)));
  }, []);

  useEffect(() => {
    reloadInbox();
    const t = setInterval(() => { if (document.visibilityState === 'visible') reloadInbox(); }, POLL_INBOX_MS);
    return () => clearInterval(t);
  }, [reloadInbox]);

  useEffect(() => {
    if (!selected) return;
    setThread(null); setDraft(''); refRef.current = newRef();
    reloadThread(selected);
    const t = setInterval(() => { if (document.visibilityState === 'visible') reloadThread(selected); }, POLL_THREAD_MS);
    return () => clearInterval(t);
  }, [selected, reloadThread]);

  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [thread?.length]);

  const list = useMemo(() => (inbox ?? []).filter((c) => {
    if (onlyUnread && c.unread === 0) return false;
    if (q && !normalize(`${contactLabel(c)} ${c.wa_id ?? ''} ${c.last_preview ?? ''}`).includes(normalize(q))) return false;
    return true;
  }), [inbox, q, onlyUnread]);

  if (error && !inbox) return <ErrorBox error={error} onRetry={reloadInbox} />;
  if (!inbox) return <PageLoading />;
  const current = inbox.find((c) => c.contact_key === selected) ?? null;
  const totalUnread = inbox.reduce((n, c) => n + c.unread, 0);

  const send = async () => {
    if (!current || !draft.trim() || sending) return;
    setSending(true);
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
      reloadInbox();
    }
  };

  return (
    <div className="stack">
      <PageHeader title="Conversas" subtitle={<>CIA CONNECT · WhatsApp oficial · {totalUnread > 0 ? `${totalUnread} não lida(s)` : 'nenhuma mensagem não lida'}</>} />
      <AlertBox kind="info" title="Respostas somente manuais">
        Cada resposta é escrita e enviada por uma pessoa, fica registrada com o nome de quem enviou e só é possível até 24 horas
        depois da última mensagem do contato. Confirme a identidade de quem escreve antes de tratar de informações de saúde e
        compartilhe apenas o necessário.
      </AlertBox>
      <div className={`wa-layout${selected ? ' wa-has-thread' : ''}`}>
        <section className="card wa-list" aria-label="Lista de conversas">
          <div className="wa-list-tools">
            <input className="input" placeholder="Buscar nome, telefone ou texto…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar conversas" />
            <label className="row small"><input type="checkbox" checked={onlyUnread} onChange={(e) => setOnlyUnread(e.target.checked)} /> Só não lidas</label>
          </div>
          {list.length === 0 && <EmptyState icon="message" title={inbox.length ? 'Nenhuma conversa encontrada' : 'Nenhuma mensagem recebida ainda'}>
            {inbox.length ? 'Ajuste a busca.' : 'As mensagens enviadas ao número oficial aparecerão aqui.'}
          </EmptyState>}
          <ul className="wa-items">
            {list.map((c) => (
              <li key={c.contact_key}>
                <button className="wa-item" aria-current={c.contact_key === selected} onClick={() => setSelected(c.contact_key)}>
                  <span className="row-between">
                    <strong className="wa-name">{contactLabel(c)}</strong>
                    <span className="small muted nowrap">{fmtDateTime(c.last_at)}</span>
                  </span>
                  <span className="row-between">
                    <span className="small muted wa-preview">{c.last_direction === 'OUT' ? 'Você: ' : ''}{c.last_preview}</span>
                    {c.unread > 0 && <span className="badge b-wine no-dot" aria-label={`${c.unread} não lidas`}>{c.unread}</span>}
                  </span>
                  {!c.window_open && <span className="small muted">Janela de 24 h fechada</span>}
                </button>
              </li>
            ))}
          </ul>
        </section>

        <section className="card wa-thread" aria-label="Conversa selecionada">
          {!current && <EmptyState icon="message" title="Selecione uma conversa">Escolha um contato na lista para ver as mensagens.</EmptyState>}
          {current && <>
            <div className="wa-thread-head row-between">
              <div>
                <button className="btn btn-ghost btn-sm wa-back" onClick={() => setSelected(null)}>← Voltar</button>
                <strong>{contactLabel(current)}</strong>
                <div className="small muted">{waPhone(current.wa_id) || 'Telefone não informado pela Meta'}{current.username ? ` · ${current.username}` : ''}</div>
              </div>
              {current.window_open ? <Badge tone="b-ok">Janela aberta</Badge> : <Badge tone="b-neutral">Janela fechada</Badge>}
            </div>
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
              <form className="wa-composer" onSubmit={(e) => { e.preventDefault(); void send(); }}>
                <textarea className="textarea" rows={3} maxLength={4096} value={draft} disabled={sending}
                  onChange={(e) => setDraft(e.target.value)} placeholder="Escreva a resposta…" aria-label="Resposta"
                  onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send(); } }} />
                <div className="row-between">
                  <span className="small muted">{draft.length}/4096 · Ctrl+Enter envia</span>
                  <button className="btn btn-primary" type="submit" disabled={sending || !draft.trim()}>{sending ? 'Enviando…' : 'Enviar'}</button>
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
    </div>
  );
}
