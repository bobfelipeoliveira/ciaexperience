import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Badge, EmptyState, ErrorBox, PageHeader, PageLoading } from '../../../core/components/ui';
import { friendlyError } from '../../../core/lib/errors';
import { fmtDate, todayISO, addDaysISO } from '../../../core/lib/dates';
import { normalize } from '../../../core/lib/text';
import { useAuth } from '../../../core/auth/AuthProvider';
import { supabase } from '../../../core/supabase';
import { loadPatients, type PatientRow } from '../services/care';
import { ASSISTANCE_STATUS, ELIGIBILITY, EPISODE_STATUS, ageFrom } from '../domain/labels';

const FILTER_LABEL: Record<string, string> = {
  'status=ATIVO': 'Em acompanhamento', 'status=SUSPENSO': 'Suspensos', 'status=ENCERRADO': 'Encerrados',
  'visita=atrasada': 'Visita atrasada', 'visita=programada': 'Visita programada', 'visita=sem': 'Sem visita programada',
  'inclusao=30': 'Incluídos nos últimos 30 dias', 'consentimento=pendente': 'Familiares sem autorização de comunicação',
  'elegibilidade=EM_AVALIACAO': 'Em avaliação de elegibilidade', 'elegibilidade=sem': 'Sem registro de elegibilidade',
  'evento=INTERCORRENCIA': 'Com intercorrência (30 dias)', 'evento=HOSPITALIZACAO': 'Com hospitalização (30 dias)', 'evento=REMOCAO': 'Com remoção (30 dias)',
};

export default function PatientsPage() {
  const { hasCap } = useAuth();
  const [params, setParams] = useSearchParams();
  const [rows, setRows] = useState<PatientRow[] | null>(null);
  const [subset, setSubset] = useState<Set<string> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState(params.get('q') ?? '');
  const [view, setView] = useState<'tabela' | 'cards'>('tabela');
  const [ops, setOps] = useState(''); const [reg, setReg] = useState('');

  const reload = useCallback(() => { setError(null); loadPatients().then(setRows).catch((e) => setError(friendlyError(e))); }, []);
  useEffect(reload, [reload]);

  const evento = params.get('evento'); const consent = params.get('consentimento');
  useEffect(() => {
    setSubset(null);
    if (evento) {
      void supabase.from('care_events').select('patient_id').eq('category', evento).gte('occurred_at', addDaysISO(todayISO(), -30))
        .then(({ data }) => setSubset(new Set((data ?? []).map((d) => d.patient_id as string))));
    } else if (consent) {
      void supabase.from('care_contacts').select('patient_id').neq('consent_status', 'AUTORIZADO')
        .then(({ data }) => setSubset(new Set((data ?? []).map((d) => d.patient_id as string))));
    }
  }, [evento, consent]);

  const activeFilter = [...params.entries()].filter(([k]) => k !== 'q').map(([k, v]) => `${k}=${v}`)[0];
  const filtered = useMemo(() => {
    if (!rows) return [];
    const today = todayISO(); const nq = normalize(q);
    return rows.filter((r) => {
      const ep = r.episode;
      if (nq && !normalize(`${r.full_name} ${r.social_name ?? ''} ${r.external_id ?? ''} ${r.health_plan ?? ''} ${r.neighborhood ?? ''}`).includes(nq)) return false;
      const st = params.get('status'); if (st && ep?.status !== st) return false;
      const v = params.get('visita');
      if (v === 'atrasada' && !(ep?.status === 'ATIVO' && ep.next_visit_at && ep.next_visit_at < today)) return false;
      if (v === 'programada' && !(ep?.status === 'ATIVO' && ep.next_visit_at && ep.next_visit_at >= today)) return false;
      if (v === 'sem' && !(ep?.status === 'ATIVO' && !ep.next_visit_at)) return false;
      if (params.get('inclusao') && !(ep && ep.included_at >= addDaysISO(today, -30))) return false;
      if ((evento || consent) && (!subset || !subset.has(r.id))) return false;
      if (ops && r.health_plan !== ops) return false;
      if (reg && r.neighborhood !== reg) return false;
      const el = params.get('elegibilidade'); if (el && (el === 'sem' ? !!ep?.eligibility : ep?.eligibility !== el)) return false;
      return true;
    });
  }, [rows, q, params, subset, evento, consent, ops, reg]);
  /** Nomes repetidos: só sinaliza (nunca mescla). */
  const repeated = useMemo(() => {
    const c = new Map<string, number>();
    for (const r of rows ?? []) { const k = normalize(r.full_name); c.set(k, (c.get(k) ?? 0) + 1); }
    return c;
  }, [rows]);
  const opt = (vals: (string | null)[]) => [...new Set(vals.filter((x): x is string => !!x))].sort((a, b) => a.localeCompare(b, 'pt-BR'));

  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!rows) return <PageLoading />;

  return (
    <div className="stack">
      <PageHeader title="Gestão de pacientes" subtitle="Cadastro central · pacientes em acompanhamento de cuidados paliativos"
        actions={<>
          {hasCap('palliative_care', 'care.create') && <Link className="btn btn-primary" to="/care/pacientes/novo">Incluir paciente</Link>}
        </>} />
      <div className="toolbar">
        <input className="input" style={{ maxWidth: 380 }} placeholder="Buscar por nome, nº de atendimento, operadora, bairro…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar pacientes" />
        <select className="select" value={ops} onChange={(e) => setOps(e.target.value)} aria-label="Operadora" style={{ maxWidth: 200 }}><option value="">Todas as operadoras</option>{opt(rows.map((r) => r.health_plan)).map((o) => <option key={o}>{o}</option>)}</select>
        <select className="select" value={reg} onChange={(e) => setReg(e.target.value)} aria-label="Região" style={{ maxWidth: 200 }}><option value="">Todas as regiões</option>{opt(rows.map((r) => r.neighborhood)).map((o) => <option key={o}>{o}</option>)}</select>
        <div className="chips">
          <button className="chip" aria-pressed={view === 'tabela'} onClick={() => setView('tabela')}>Tabela</button>
          <button className="chip" aria-pressed={view === 'cards'} onClick={() => setView('cards')}>Cards</button>
        </div>
        {activeFilter && <span className="row"><Badge tone="b-wine">Filtro: {FILTER_LABEL[activeFilter] ?? activeFilter}</Badge><button className="btn btn-ghost btn-sm" onClick={() => setParams({})}>Limpar filtro</button></span>}
        <span className="muted small">{filtered.length} de {rows.length}</span>
      </div>

      {rows.length === 0 ? (
        <EmptyState icon="users" title="Nenhum paciente cadastrado ainda">
          {hasCap('palliative_care', 'care.create') ? 'Use “Incluir paciente” para cadastrar o primeiro. Ou traga os pacientes da planilha da equipe médica em “Importação da planilha”.' : 'Você ainda não está vinculado(a) a nenhum paciente. A coordenação faz esse vínculo na aba Equipe da ficha.'}
        </EmptyState>
      ) : filtered.length === 0 ? (
        <EmptyState icon="filter" title="Nenhum paciente com esse filtro" />
      ) : view === 'tabela' ? (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Paciente</th><th>Idade</th><th>Operadora</th><th>Bairro / cidade</th><th>Acompanhamento</th><th>Elegibilidade</th><th>Situação assistencial</th><th>Próxima visita</th><th>Pendências</th></tr></thead>
            <tbody>
              {filtered.map((r) => (
                <tr key={r.id}>
                  <td><Link to={`/care/pacientes/${r.id}`}><b>{r.social_name || r.full_name}</b></Link>{r.is_demo && <> <span className="demo-tag">DEMO</span></>}{r.external_id && <div className="muted small">Atend. {r.external_id}</div>}{(repeated.get(normalize(r.full_name)) ?? 0) > 1 && <div><Badge tone="b-warn" title="Há outro cadastro com o mesmo nome. Confira nome, região e nascimento; nada é mesclado automaticamente.">nome repetido</Badge></div>}</td>
                  <td>{ageFrom(r.birth_date) ?? '—'}</td>
                  <td>{r.health_plan ?? '—'}</td>
                  <td>{[r.neighborhood, r.city].filter(Boolean).join(' · ') || '—'}</td>
                  <td>{r.episode ? <Badge tone={EPISODE_STATUS[r.episode.status].tone}>{EPISODE_STATUS[r.episode.status].label}</Badge> : '—'}</td>
                  <td>{r.episode?.eligibility ? <Badge tone={ELIGIBILITY[r.episode.eligibility]?.tone ?? 'b-neutral'}>{ELIGIBILITY[r.episode.eligibility]?.label}</Badge> : <span className="muted">—</span>}</td>
                  <td>{r.episode?.assistance_status ? <Badge tone={ASSISTANCE_STATUS[r.episode.assistance_status]?.tone ?? 'b-neutral'}>{ASSISTANCE_STATUS[r.episode.assistance_status]?.label}</Badge> : <span className="muted">—</span>}</td>
                  <td>{r.episode?.next_visit_at ? fmtDate(r.episode.next_visit_at) : <span className="muted">sem data</span>}</td>
                  <td>{r.open_tasks}{r.overdue_tasks > 0 && <> <Badge tone="b-crit">{r.overdue_tasks} vencida(s)</Badge></>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="req-cards">
          {filtered.map((r) => (
            <Link key={r.id} to={`/care/pacientes/${r.id}`} className="req-card" style={{ textDecoration: 'none', color: 'inherit' }}>
              <div className="row-between"><b>{r.social_name || r.full_name}</b>{r.is_demo && <span className="demo-tag">DEMO</span>}</div>
              <div className="muted small">{[ageFrom(r.birth_date) != null ? `${ageFrom(r.birth_date)} anos` : null, r.health_plan, r.neighborhood].filter(Boolean).join(' · ')}</div>
              <div className="row">{r.episode && <Badge tone={EPISODE_STATUS[r.episode.status].tone}>{EPISODE_STATUS[r.episode.status].label}</Badge>}{r.overdue_tasks > 0 && <Badge tone="b-crit">{r.overdue_tasks} pendência(s) vencida(s)</Badge>}</div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
