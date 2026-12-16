import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { EmptyState, PageHeader, Spinner } from '../components/ui';
import { supabase } from '../supabase';
import { normalize } from '../lib/text';
import { useAuth } from '../auth/AuthProvider';

type Hit = { id: string; label: string; sub: string; to: string; module: string };

/**
 * Busca global. Consulta direto o banco: cada tabela devolve apenas o que o
 * RLS permite ao usuário. Nada é guardado no navegador.
 */
export default function SearchPage() {
  const [params] = useSearchParams();
  const q = (params.get('q') ?? '').trim();
  const { hasCap, hasRole } = useAuth();
  const [hits, setHits] = useState<Hit[] | null>(null);
  useEffect(() => {
    if (q.length < 3) { setHits([]); return; }
    setHits(null);
    const n = normalize(q).replace(/[%_]/g, '');
    const jobs: Promise<Hit[]>[] = [];
    if (hasCap('palliative_care', 'care.view')) {
      jobs.push(Promise.resolve(supabase.from('patients').select('id,full_name,health_plan,neighborhood').ilike('name_norm', `%${n}%`).is('archived_at', null).limit(20))
        .then(({ data }) => (data ?? []).map((p) => ({ id: p.id, label: p.full_name, sub: [p.health_plan, p.neighborhood].filter(Boolean).join(' · '), to: `/care/pacientes/${p.id}`, module: 'Acompanhamento Assistencial' }))));
    }
    if (hasRole('urine_collection', ['tecnica', 'coordenacao'])) {
      jobs.push(Promise.resolve(supabase.from('urine_collection_requests').select('id,patient_name,scheduled_date,status').ilike('patient_name_norm', `%${n}%`).is('archived_at', null).limit(20))
        .then(({ data }) => (data ?? []).map((r) => ({ id: r.id, label: r.patient_name, sub: `Coleta · ${r.status}${r.scheduled_date ? ` · ${r.scheduled_date.split('-').reverse().join('/')}` : ''}`, to: `/coletas/${r.id}`, module: 'Exames e Coletas' }))));
    }
    void Promise.all(jobs.map((j) => j.catch(() => []))).then((r) => setHits(r.flat()));
  }, [q, hasCap, hasRole]);

  return (
    <div className="stack">
      <PageHeader title="Busca" subtitle={q ? `Resultados para “${q}”` : 'Digite ao menos 3 letras na busca do topo.'} />
      {hits === null ? <Spinner /> : hits.length === 0 ? <EmptyState icon="search" title={q.length < 3 ? 'Digite ao menos 3 letras' : 'Nada encontrado'} /> : (
        <div className="stack-sm">{hits.map((h) => (
          <Link key={h.module + h.id} to={h.to} className="task-card" style={{ textDecoration: 'none' }}>
            <div className="row-between"><b>{h.label}</b><span className="badge b-wine no-dot">{h.module}</span></div>
            {h.sub && <span className="muted small">{h.sub}</span>}
          </Link>))}</div>
      )}
    </div>
  );
}
