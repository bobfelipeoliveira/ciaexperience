import { Suspense } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { AlertBox, PageHeader } from '../components/ui';
import { useAuth } from '../auth/AuthProvider';
import type { PlatformModule } from '../modules';
import { PLANNED_MODULES } from '../../modules';

/** Central de serviços: página inicial da plataforma. */
export default function HubPage({ modules }: { modules: PlatformModule[] }) {
  const { access, environment, isAdmin } = useAuth();
  const first = (access?.profile?.full_name ?? '').split(' ')[0];
  const hour = Number(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo', hour: 'numeric', hour12: false }));
  const greet = hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite';
  const withAttention = modules.filter((m) => m.HubAttention);
  return (
    <div className="stack">
      <PageHeader title={`${greet}${first ? `, ${first}` : ''}!`} subtitle="Central de serviços do CIA EXPERIENCE · Centro de Inteligência Assistencial" />
      {environment === 'DEMONSTRACAO' && (
        <AlertBox kind="warning" title="Ambiente de demonstração">Os módulos novos usam somente dados fictícios até a aprovação institucional do modo produção.</AlertBox>
      )}
      {withAttention.length > 0 && (
        <section className="card">
          <div className="card-head"><div><h2>O que precisa da nossa atenção hoje?</h2><p>Itens dos módulos que você acompanha. Clique para abrir a lista.</p></div></div>
          <Suspense fallback={<p className="muted small">Carregando…</p>}>
            <div className="attention">{withAttention.map((m) => { const A = m.HubAttention!; return <A key={m.key} />; })}</div>
          </Suspense>
          <p className="muted small" style={{ marginTop: 8 }}>Se nada aparecer acima, não há itens de atenção no momento.</p>
        </section>
      )}
      <section>
        <h2 className="section-title">Serviços disponíveis para você</h2>
        <div className="hub-grid">
          {modules.map((m) => (
            <Link key={m.key} to={m.home} className="hub-card">
              <span className="hub-icon"><Icon name={m.icon} /></span>
              <h3>{m.brand}</h3><p>{m.tagline}</p>
              <span className="small" style={{ fontWeight: 700, color: 'var(--color-primary)' }}>Abrir →</span>
            </Link>
          ))}
          {isAdmin && modules.length === 0 && <p className="muted">Você é administrador(a) técnico(a): gerencia usuários e configurações. O acesso a informações clínicas depende de um perfil assistencial concedido pela coordenação.</p>}
        </div>
      </section>
      <section>
        <h2 className="section-title">Em preparação</h2>
        <div className="hub-grid">
          {PLANNED_MODULES.filter((p) => !modules.some((m) => m.key === p.key)).map((m) => (
            <div key={m.key} className="hub-card soon" aria-disabled="true">
              <span className="hub-icon"><Icon name={m.icon} /></span>
              <h3>{m.brand}</h3><p>{m.tagline}</p>
              <span className="badge b-neutral no-dot">Em preparação</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
