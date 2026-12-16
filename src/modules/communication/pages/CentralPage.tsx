/** Central de acompanhamento: pendências (mesmo após o encerramento da conversa), retornos e tickets. */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertBox, EmptyState, ErrorBox, Modal, PageHeader, PageLoading, StatCard, Tabs, TextInput, useToast } from '../../../core/components/ui';
import { Icon } from '../../../core/components/Icon';
import { friendlyError } from '../../../core/lib/errors';
import { normalize } from '../../../core/lib/text';
import { useAuth } from '../../../core/auth/AuthProvider';
import { useConnect } from '../ConnectProvider';
import { STATUS, type TicketStatus } from '../domain/tabulation';
import { loadOpenOffline, loadTeam, loadTicketBoard, newConversation, ticketsOfConversation, type Conversation, type ConversationInfo, type Ticket } from '../services/tabulation';
import { TicketCard, copyTickets } from '../components/TicketWidgets';
import { CloseModal } from '../components/CloseModal';
import type { EditorContext } from '../components/TicketEditor';

type Row = Ticket & { cx_conversations: { code: string; contact_key: string | null; status: string } | null };
type Tab = 'pendencias' | 'retornos' | 'todos';

export default function CentralPage() {
  const { hasCap, access } = useAuth();
  const toast = useToast();
  const { catalog, refreshAlerts } = useConnect();
  const canTab = hasCap('communication', 'connect.tabulate');
  const [tab, setTab] = useState<Tab>('pendencias');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<string>('');
  const [team, setTeam] = useState<{ id: string; full_name: string }[]>([]);
  const [phone, setPhone] = useState<{ channel: string; phone: string; requester: string } | null>(null);
  const [phoneInfo, setPhoneInfo] = useState<ConversationInfo | null>(null);
  const [phoneSaved, setPhoneSaved] = useState<Ticket[]>([]);
  const [offline, setOffline] = useState<Conversation[]>([]);

  const reload = useCallback(() => {
    loadTicketBoard({ open: tab !== 'todos', days: 30 }).then((r) => { setRows(r); setError(null); }).catch((e) => setError(friendlyError(e)));
    loadOpenOffline().then(setOffline).catch(() => setOffline([]));
  }, [tab]);
  useEffect(() => { setRows(null); reload(); const t = setInterval(reload, 30000); return () => clearInterval(t); }, [reload]);
  useEffect(() => { if (canTab) loadTeam().then(setTeam).catch(() => setTeam([])); }, [canTab]);

  const now = Date.now();
  const list = useMemo(() => (rows ?? []).filter((t) => {
    if (tab === 'retornos' && !(t.followup_due_at && !t.followup_done_at)) return false;
    if (status && t.status !== status) return false;
    if (q && !normalize(`${t.code} ${t.patient_name ?? ''} ${t.category_label} ${t.reason_label} ${t.detail_label ?? ''} ${t.requester_name ?? ''} ${t.orbita_protocol ?? ''} ${t.cx_conversations?.code ?? ''}`).includes(normalize(q))) return false;
    return true;
  }).sort((a, b) => {
    const late = (t: Row) => ((t.followup_due_at && !t.followup_done_at && new Date(t.followup_due_at).getTime() < now) || (t.sla_due_at && new Date(t.sla_due_at).getTime() < now) ? 0 : 1);
    return tab === 'todos' ? b.created_at.localeCompare(a.created_at) : late(a) - late(b) || (a.followup_due_at ?? a.created_at).localeCompare(b.followup_due_at ?? b.created_at);
  }), [rows, tab, q, status, now]);

  if (error && !rows) return <ErrorBox error={error} onRetry={reload} />;
  const ctxFor = (convChannel: string): EditorContext | null => (catalog ? {
    nodes: catalog.nodes, sectors: catalog.sectors, team, channel: convChannel, atendente: access?.profile?.full_name ?? null,
    related: (rows ?? []).map((t) => ({ id: t.id, label: `${t.code} · ${t.patient_name ?? ''} · ${t.category_label} › ${t.reason_label}` })),
  } : null);
  const open = (rows ?? []);
  const lateFollow = open.filter((t) => t.followup_due_at && !t.followup_done_at && new Date(t.followup_due_at).getTime() < now).length;
  const lateSla = open.filter((t) => t.sla_due_at && STATUS[t.status as TicketStatus]?.open && new Date(t.sla_due_at).getTime() < now).length;
  const semOrbita = open.filter((t) => !t.orbita_protocol).length;

  const startPhone = async () => {
    if (!phone) return;
    try {
      const c = await newConversation(phone.channel, phone.phone, phone.requester);
      setPhoneSaved([]);
      setPhoneInfo({ conversation: c, patient_name: null, patient_age_group: null, suggestions: [], metrics: null });
      setPhone(null);
    } catch (e) { toast('error', friendlyError(e)); }
  };

  const resume = async (c: Conversation) => {
    try { setPhoneSaved(await ticketsOfConversation(c.id)); setPhoneInfo({ conversation: c, patient_name: c.patient_name_free, patient_age_group: null, suggestions: [], metrics: null }); }
    catch (e) { toast('error', friendlyError(e)); }
  };

  return (
    <div className="stack">
      <PageHeader title="Central de acompanhamento" subtitle="Demandas em aberto continuam aqui mesmo depois que a conversa é encerrada."
        actions={canTab ? <button className="btn btn-secondary" onClick={() => setPhone({ channel: 'TELEFONE', phone: '', requester: '' })}><Icon name="phone" size={16} /> Registrar atendimento telefônico</button> : undefined} />
      {tab !== 'todos' && rows && (
        <div className="grid-stats">
          <StatCard label="Demandas em aberto" value={open.length} onClick={() => { setTab('pendencias'); setStatus(''); }} />
          <StatCard label="Retornos vencidos" value={lateFollow} accent={lateFollow ? 'var(--crit-700)' : undefined} onClick={() => setTab('retornos')} />
          <StatCard label="SLA vencido" value={lateSla} accent={lateSla ? 'var(--crit-700)' : undefined} />
          <StatCard label="Sem protocolo do Órbita" value={semOrbita} foot="Gerados no CIA Experience" />
        </div>
      )}
      {canTab && offline.length > 0 && (
        <AlertBox kind="warning" title={`${offline.length} atendimento(s) fora do WhatsApp ainda aberto(s)`}>
          <div className="row wrap">{offline.map((c) => (
            <button key={c.id} className="btn btn-sm btn-secondary" onClick={() => void resume(c)}>{c.code} · {c.requester_name ?? c.phone ?? 'sem nome'} · continuar/encerrar</button>
          ))}</div>
        </AlertBox>
      )}
      <Tabs value={tab} onChange={(v) => { setTab(v); setStatus(''); }} tabs={[
        { value: 'pendencias', label: 'Pendências' }, { value: 'retornos', label: 'Retornos programados' }, { value: 'todos', label: 'Todos os tickets (30 dias)' },
      ]} />
      <div className="row wrap">
        <input className="input" style={{ maxWidth: 360 }} placeholder="Buscar ticket, paciente, protocolo…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar tickets" />
        <select className="select" style={{ maxWidth: 260 }} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filtrar por situação">
          <option value="">Todas as situações</option>
          {(Object.keys(STATUS) as TicketStatus[]).map((s) => <option key={s} value={s}>{STATUS[s].label}</option>)}
        </select>
        {list.length > 0 && <button className="btn btn-ghost" onClick={() => void copyTickets(list.map((t) => ({ ...t, conversation_code: t.cx_conversations?.code })), toast)}>
          <Icon name="file" size={16} /> Copiar todos os tickets da lista</button>}
      </div>
      {!rows ? <PageLoading /> : list.length === 0 ? <EmptyState icon="check" title="Nada por aqui">Nenhum ticket para este filtro.</EmptyState> : (
        <div className="stack-sm">
          {list.map((t) => (
            <TicketCard key={t.id} t={t} ctx={canTab ? ctxFor(t.channel) : null} conversationCode={t.cx_conversations?.code}
              conversationLink={t.cx_conversations?.contact_key ? `/connect?c=${encodeURIComponent(t.cx_conversations.contact_key)}` : null}
              onChanged={() => { reload(); refreshAlerts(); }} />
          ))}
        </div>
      )}

      {phone && (
        <Modal title="Registrar atendimento telefônico" onClose={() => setPhone(null)} footer={<>
          <button className="btn btn-ghost" onClick={() => setPhone(null)}>Voltar</button>
          <button className="btn btn-primary" onClick={() => void startPhone()}>Continuar para a tabulação</button>
        </>}>
          <AlertBox kind="info">Use para ligações e atendimentos fora do WhatsApp. Os tickets ficam vinculados a este atendimento.</AlertBox>
          <div className="chips">
            {[['TELEFONE', 'Telefone'], ['PRESENCIAL', 'Presencial'], ['OUTRO', 'Outro canal']].map(([v, l]) => (
              <button key={v} type="button" className="chip" aria-pressed={phone.channel === v} onClick={() => setPhone({ ...phone, channel: v })}>{l}</button>
            ))}
          </div>
          <TextInput label="Telefone" value={phone.phone} maxLength={32} onChange={(v) => setPhone({ ...phone, phone: v })} inputMode="tel" />
          <TextInput label="Quem entrou em contato" value={phone.requester} maxLength={150} onChange={(v) => setPhone({ ...phone, requester: v })} />
        </Modal>
      )}
      {phoneInfo?.conversation && ctxFor(phoneInfo.conversation.channel) && (
        <CloseModal info={phoneInfo} saved={phoneSaved} ctx={ctxFor(phoneInfo.conversation.channel)!}
          defaults={{ requester: phoneInfo.conversation.requester_name ?? '', phone: phoneInfo.conversation.phone ?? '' }}
          onClose={() => { setPhoneInfo(null); reload(); toast('info', 'O atendimento continua aberto no topo desta tela, para continuar ou encerrar depois.'); }}
          onDone={() => { setPhoneInfo(null); reload(); refreshAlerts(); }} onReload={() => { reload(); if (phoneInfo?.conversation) ticketsOfConversation(phoneInfo.conversation.id).then(setPhoneSaved).catch(() => undefined); }} />
      )}
    </div>
  );
}
