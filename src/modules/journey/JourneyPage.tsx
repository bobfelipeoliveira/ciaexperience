/**
 * JORNADA DO PACIENTE — visão única dos contatos, classificações, acionamentos, remoções, exames/coletas,
 * equipamentos, materiais e desfechos. Cada bloco só aparece para quem tem permissão no serviço
 * correspondente (regra aplicada NO BANCO pela função patient_journey).
 * Coletas de urina não têm vínculo ao cadastro: aparecem como "sugeridas pelo nome — confira".
 */
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Badge, EmptyState, ErrorBox, PageHeader, PageLoading, StatCard, TextInput } from '../../core/components/ui';
import { Icon } from '../../core/components/Icon';
import { friendlyError } from '../../core/lib/errors';
import { fmtDateTime, fmtDate } from '../../core/lib/dates';
import { supabase } from '../../core/supabase';
import { DISPATCH_KIND, DISPATCH_STATUS, type DispatchKind, type DispatchStatus } from '../communication/domain/importers';
import { STATUS as TICKET_STATUS, type TicketStatus } from '../communication/domain/tabulation';
import { OUTCOMES, STATUS as RM_STATUS, TYPES, type RemovalStatus, type RemovalType } from '../removals/domain/removals';

type J = {
  patient: { id: string; full_name: string; external_id: string | null; health_plan: string | null; age_group: string | null; city: string | null };
  conversations?: { id: string; code: string; channel: string; opened_at: string; closed_at: string | null; status: string; no_ticket_reason: string | null }[];
  tickets?: { id: string; code: string; at: string; category: string; reason: string; detail: string | null; outcome: string | null; status: string; orbita: string | null; category_code: string | null }[];
  dispatches?: { id: string; code: string; at: string; kind: DispatchKind; responsible: string | null; status: DispatchStatus; forecast_at: string | null; done_at: string | null }[];
  removals?: { id: string; code: string; at: string; type: RemovalType; direction: string | null; status: RemovalStatus; outcome: string | null; destination: string | null; arrived_at: string | null }[];
  care_events?: { id: string; at: string; category: string; title: string }[];
  collections_by_name?: { id: string; scheduled_date: string | null; status: string; method: string | null }[];
};
type Kind = 'contato' | 'ticket' | 'acionamento' | 'remocao' | 'assistencial' | 'coleta';
interface Item { at: string; kind: Kind; title: string; detail?: string; badge?: { tone: string; text: string }; to?: string; group?: string }
const KIND_LABEL: Record<Kind, string> = { contato: 'Contatos', ticket: 'Classificações (tickets)', acionamento: 'Acionamentos', remocao: 'Remoções', assistencial: 'Acompanhamento assistencial', coleta: 'Exames e coletas' };
const GROUPS: Record<string, string> = {
  EXAMES_E_COLETAS: 'Exames e coletas', EQUIPAMENTOS: 'Equipamentos', OXIGENOTERAPIA: 'Equipamentos', MATERIAIS: 'Materiais', MEDICAMENTOS: 'Materiais',
  ATUALIZACAO_ASSISTENCIAL: 'Atualizações assistenciais', REMOCOES: 'Remoções',
};

export function journeyItems(j: J): Item[] {
  const out: Item[] = [];
  for (const c of j.conversations ?? []) out.push({ at: c.opened_at, kind: 'contato', title: `Atendimento ${c.code}`, detail: `${c.channel}${c.closed_at ? ` · encerrado ${fmtDateTime(c.closed_at)}` : ' · em aberto'}${c.no_ticket_reason ? ' · sem ticket' : ''}`, badge: { tone: c.status === 'ABERTA' ? 'b-info' : 'b-neutral', text: c.status === 'ABERTA' ? 'aberto' : 'encerrado' } });
  for (const t of j.tickets ?? []) out.push({ at: t.at, kind: 'ticket', group: t.category_code ? GROUPS[t.category_code] : undefined, title: `${t.code} · ${t.category} › ${t.reason}${t.detail ? ` › ${t.detail}` : ''}`, detail: `${t.outcome ? `Desfecho: ${t.outcome}` : 'Sem desfecho'}${t.orbita ? ` · Órbita ${t.orbita}` : ''}`, badge: { tone: TICKET_STATUS[t.status as TicketStatus]?.tone ?? 'b-neutral', text: TICKET_STATUS[t.status as TicketStatus]?.label ?? t.status } });
  for (const d of j.dispatches ?? []) out.push({ at: d.at, kind: 'acionamento', title: `${d.code} · ${DISPATCH_KIND[d.kind] ?? d.kind}`, detail: `${d.responsible ?? ''}${d.forecast_at ? ` · previsão ${fmtDateTime(d.forecast_at)}` : ''}${d.done_at ? ` · realizado ${fmtDateTime(d.done_at)}` : ''}`, badge: { tone: DISPATCH_STATUS[d.status]?.tone ?? 'b-neutral', text: DISPATCH_STATUS[d.status]?.label ?? d.status } });
  for (const r of j.removals ?? []) out.push({ at: r.at, kind: 'remocao', title: `${r.code} · Remoção ${TYPES[r.type] ?? r.type}`, detail: `${r.destination ? `Destino: ${r.destination}` : ''}${r.outcome ? ` · ${OUTCOMES[r.outcome] ?? r.outcome}` : ''}`, badge: { tone: RM_STATUS[r.status]?.tone ?? 'b-neutral', text: RM_STATUS[r.status]?.label ?? r.status }, to: `/remocoes/${r.id}` });
  for (const e of j.care_events ?? []) out.push({ at: e.at, kind: 'assistencial', title: e.title, detail: e.category });
  for (const u of j.collections_by_name ?? []) if (u.scheduled_date) out.push({ at: `${u.scheduled_date}T12:00:00-03:00`, kind: 'coleta', title: `Coleta de urina${u.method ? ` (${u.method})` : ''}`, detail: 'Sugerida pelo nome — confira se é o mesmo paciente', badge: { tone: 'b-neutral', text: u.status }, to: `/coletas/${u.id}` });
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

function PatientSearch() {
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [list, setList] = useState<{ id: string; full_name: string; birth_year: number | null; health_plan: string | null; external_id: string | null }[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (q.trim().length < 3) { setList(null); return; }
    const t = setTimeout(() => {
      supabase.rpc('patient_lookup', { p_q: q.trim() }).then(({ data, error }) => { if (error) setErr(friendlyError(error)); else { setErr(null); setList(data ?? []); } });
    }, 350);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <div className="stack">
      <PageHeader title="Jornada do Paciente" subtitle="Tudo o que aconteceu com o paciente em um só lugar: contatos, classificações, acionamentos, remoções, exames, equipamentos, materiais e desfechos." />
      <TextInput label="Buscar paciente (nome ou código)" value={q} onChange={setQ} placeholder="Digite ao menos 3 letras" />
      {err && <ErrorBox error={err} />}
      {list && list.length === 0 && <EmptyState icon="search" title="Nenhum paciente encontrado" />}
      {list && list.length > 0 && (
        <ul className="stack-sm">{list.map((p) => (
          <li key={p.id}><button className="btn btn-ghost" onClick={() => nav(`/jornada/${p.id}`)}>{p.full_name}{p.birth_year ? ` · nasc. ${p.birth_year}` : ''}{p.health_plan ? ` · ${p.health_plan}` : ''}{p.external_id ? ` · ${p.external_id}` : ''}</button></li>
        ))}</ul>
      )}
    </div>
  );
}

export default function JourneyPage() {
  const { id } = useParams();
  const [j, setJ] = useState<J | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [kind, setKind] = useState<Kind | ''>('');
  useEffect(() => {
    if (!id) return;
    setJ(null);
    supabase.rpc('patient_journey', { p_patient: id }).then(({ data, error: e }) => { if (e) setError(friendlyError(e)); else { setError(null); setJ(data as J); } });
  }, [id]);
  const items = useMemo(() => (j ? journeyItems(j) : []), [j]);
  if (!id) return <PatientSearch />;
  if (error) return <ErrorBox error={error} />;
  if (!j) return <PageLoading />;
  const shown = items.filter((i) => !kind || i.kind === kind);
  const byGroup = (g: string) => items.filter((i) => i.group === g).length;
  const counts = (Object.keys(KIND_LABEL) as Kind[]).map((k) => ({ k, n: items.filter((i) => i.kind === k).length })).filter((x) => x.n > 0);
  const outcomes = (j.tickets ?? []).filter((t) => t.outcome).length + (j.removals ?? []).filter((r) => r.outcome).length;

  return (
    <div className="stack">
      <PageHeader title={`Jornada · ${j.patient.full_name}`}
        subtitle={<>{j.patient.external_id ? `${j.patient.external_id} · ` : ''}{j.patient.health_plan ?? 'operadora não informada'}{j.patient.city ? ` · ${j.patient.city}` : ''}</>}
        actions={<Link className="btn btn-ghost" to="/jornada"><Icon name="search" /> Outro paciente</Link>} />
      <div className="grid-stats">
        <StatCard label="Contatos" value={(j.conversations ?? []).length} />
        <StatCard label="Classificações" value={(j.tickets ?? []).length} foot={`${(j.tickets ?? []).filter((t) => TICKET_STATUS[t.status as TicketStatus]?.open).length} em aberto`} />
        <StatCard label="Acionamentos" value={(j.dispatches ?? []).length} />
        <StatCard label="Remoções" value={(j.removals ?? []).length} />
        <StatCard label="Exames e coletas" value={byGroup('Exames e coletas') + (j.collections_by_name ?? []).length} />
        <StatCard label="Equipamentos" value={byGroup('Equipamentos')} foot="pelos tickets (módulo próprio em preparação)" />
        <StatCard label="Materiais" value={byGroup('Materiais')} foot="pelos tickets (módulo próprio em preparação)" />
        <StatCard label="Desfechos registrados" value={outcomes} />
      </div>
      <div className="chips">
        <button className="chip chip-sm" aria-pressed={!kind} onClick={() => setKind('')}>Tudo ({items.length})</button>
        {counts.map(({ k, n }) => <button key={k} className="chip chip-sm" aria-pressed={kind === k} onClick={() => setKind(k)}>{KIND_LABEL[k]} ({n})</button>)}
      </div>
      {shown.length === 0 ? <EmptyState icon="activity" title="Nada registrado para este paciente nos serviços que você acessa." /> : (
        <ul className="timeline">
          {shown.map((i, n) => (
            <li key={`${i.kind}-${n}`}>
              <div className="row wrap" style={{ gap: 6 }}>
                <strong>{i.kind === 'coleta' ? fmtDate(i.at.slice(0, 10)) : fmtDateTime(i.at)}</strong>
                <Badge tone="b-neutral" dot={false}>{KIND_LABEL[i.kind]}</Badge>
                {i.group && <Badge tone="b-info" dot={false}>{i.group}</Badge>}
                {i.badge && <Badge tone={i.badge.tone}>{i.badge.text}</Badge>}
              </div>
              <div>{i.to ? <Link to={i.to}>{i.title}</Link> : i.title}</div>
              {i.detail && <div className="small muted">{i.detail}</div>}
            </li>
          ))}
        </ul>
      )}
      <p className="small muted">Registros clínicos e classificações são informativos e devem ser validados por profissionais habilitados. Cada bloco aparece apenas para quem tem permissão no serviço correspondente.</p>
    </div>
  );
}
