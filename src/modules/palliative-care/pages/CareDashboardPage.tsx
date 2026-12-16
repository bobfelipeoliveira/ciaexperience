import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ErrorBox, PageHeader, PageLoading, StatCard, AlertBox } from '../../../core/components/ui';
import { friendlyError } from '../../../core/lib/errors';
import { useAuth } from '../../../core/auth/AuthProvider';
import { loadAttentionExtra, loadDashboard, type Dashboard } from '../services/care';
import { PROGRAM_NAME } from '../domain/labels';

/**
 * Cada indicador tem: definição, fórmula e fonte (exigência do CIA INTELLIGENCE)
 * e um destino de drill-down (lista filtrada).
 */
export const CARE_INDICATORS: { key: string; label: string; to: string; definition: string; attention?: boolean }[] = [
  { key: 'ativos', label: 'Em acompanhamento', to: '/care/pacientes?status=ATIVO', definition: 'Pacientes com acompanhamento ATIVO no Programa. Fonte: care_episodes.status.' },
  { key: 'novas_inclusoes', label: 'Novas inclusões (30 dias)', to: '/care/pacientes?inclusao=30', definition: 'Acompanhamentos com data de inclusão nos últimos 30 dias. Fonte: care_episodes.included_at.' },
  { key: 'suspensos', label: 'Acompanhamentos suspensos', to: '/care/pacientes?status=SUSPENSO', definition: 'Fonte: care_episodes.status = SUSPENSO.' },
  { key: 'encerrados', label: 'Acompanhamentos encerrados', to: '/care/pacientes?status=ENCERRADO', definition: 'Fonte: care_episodes.status = ENCERRADO.' },
  { key: 'visitas_programadas', label: 'Visitas programadas', to: '/care/pacientes?visita=programada', definition: 'Ativos com próxima visita hoje ou depois. Fonte: care_episodes.next_visit_at.' },
  { key: 'visitas_atrasadas', label: 'Visitas atrasadas', to: '/care/pacientes?visita=atrasada', attention: true, definition: 'Ativos com próxima visita anterior a hoje (fuso America/Sao_Paulo).' },
  { key: 'sem_visita_programada', label: 'Sem visita programada', to: '/care/pacientes?visita=sem', attention: true, definition: 'Ativos sem data de próxima visita.' },
  { key: 'pendencias_abertas', label: 'Pendências abertas', to: '/care/pendencias', definition: 'Pendências que não estão Concluídas nem Canceladas. Fonte: care_tasks.' },
  { key: 'pendencias_vencidas', label: 'Pendências vencidas', to: '/care/pendencias?vencidas=1', attention: true, definition: 'Pendências abertas com prazo anterior a hoje.' },
  { key: 'pendencias_assistenciais', label: 'Pendências assistenciais', to: '/care/pendencias?grupo=assistencial', definition: 'Categorias Assistencial, Avaliação e Visita.' },
  { key: 'pendencias_administrativas', label: 'Pendências administrativas', to: '/care/pendencias?grupo=administrativa', definition: 'Categorias Administrativa e Operadora.' },
  { key: 'familias_aguardando_contato', label: 'Famílias aguardando contato', to: '/care/pendencias?categoria=CONTATO_FAMILIAR', attention: true, definition: 'Pendências abertas da categoria Contato com a família.' },
  { key: 'aguardando_operadora', label: 'Aguardando operadora', to: '/care/pendencias?status=AGUARDANDO_OPERADORA', attention: true, definition: 'Pendências com status Aguardando operadora.' },
  { key: 'intercorrencias', label: 'Intercorrências (30 dias)', to: '/care/pacientes?evento=INTERCORRENCIA', definition: 'Registros de Intercorrência na linha do tempo, últimos 30 dias.' },
  { key: 'hospitalizacoes', label: 'Hospitalizações (30 dias)', to: '/care/pacientes?evento=HOSPITALIZACAO', definition: 'Registros de Hospitalização na linha do tempo, últimos 30 dias.' },
  { key: 'remocoes', label: 'Remoções (30 dias)', to: '/care/pacientes?evento=REMOCAO', definition: 'Registros de Remoção na linha do tempo, últimos 30 dias.' },
  { key: 'contatos_sem_autorizacao', label: 'Contatos sem autorização de comunicação', to: '/care/pacientes?consentimento=pendente', attention: true, definition: 'Familiares de pacientes ativos sem consentimento AUTORIZADO. Nenhuma mensagem é enviada a eles.' },
];

/** Itens de atenção que vêm de care_attention_extra() (validação clínica e revisão da planilha). */
export const EXTRA_ATTENTION = [
  { key: 'clinicos_aguardando_validacao', label: 'Registros clínicos aguardando validação', to: '/care/pacientes' },
  { key: 'sync_aguardando_revisao', label: 'Planilha: itens aguardando revisão', to: '/care/sync' },
];

export default function CareDashboardPage() {
  const { hasCap } = useAuth();
  const nav = useNavigate();
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => { setError(null); loadDashboard().then(setData).catch((e) => setError(friendlyError(e))); }, []);
  useEffect(reload, [reload]);
  const [extra, setExtra] = useState<Record<string, number>>({});
  useEffect(() => { void loadAttentionExtra().then(setExtra); }, []);
  const cap = (c: string) => hasCap('palliative_care', c);

  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!data) return <PageLoading />;
  const attention = [
    ...CARE_INDICATORS.filter((i) => i.attention && (data[i.key] ?? 0) > 0).map((i) => ({ key: i.key, label: i.label, to: i.to, n: data[i.key] })),
    ...EXTRA_ATTENTION.filter((i) => (extra[i.key] ?? 0) > 0).map((i) => ({ ...i, n: extra[i.key] })),
  ];

  return (
    <div className="stack">
      <PageHeader title="Acompanhamento Assistencial" subtitle={`${PROGRAM_NAME} · acompanhamento individualizado do cuidado`}
        actions={<>
          {hasCap('palliative_care', 'care.create') && <Link className="btn btn-primary" to="/care/pacientes/novo">Incluir paciente</Link>}
          <Link className="btn btn-secondary" to="/care/pendencias">Central de pendências</Link>
        </>} />

      <section className="quick-actions" aria-label="Ações rápidas">
        {cap('care.create') && <Link className="quick" to="/care/bloco"><b>Bloco inteligente</b><span>Colar evolução, visita, contato ou anexar documento</span></Link>}
        {cap('care.create') && <Link className="quick" to="/care/pacientes/novo"><b>Incluir paciente</b><span>Novo cadastro com verificação de duplicidade</span></Link>}
        <Link className="quick" to="/care/pendencias?minhas=1"><b>Minhas pendências</b><span>O que está sob a minha responsabilidade</span></Link>
        <Link className="quick" to="/care/pacientes"><b>Consultar paciente</b><span>Ficha, linha do tempo, documentos e histórico</span></Link>
      </section>

      <section className="card">
        <div className="card-head"><div><h2>O que precisa da nossa atenção hoje?</h2><p>Clique em um item para ver a lista correspondente.</p></div></div>
        {attention.length === 0
          ? <AlertBox kind="success" title="Nada urgente por aqui.">Não há visitas atrasadas, pendências vencidas nem famílias aguardando contato.</AlertBox>
          : <div className="attention">{attention.map((i) => <Link key={i.key} to={i.to}><span>{i.label}</span><b>{i.n}</b></Link>)}</div>}
      </section>

      <section>
        <h2 className="section-title">Indicadores do Programa</h2>
        <div className="grid grid-stats">
          {CARE_INDICATORS.map((i) => (
            <div key={i.key} title={i.definition} className="stat-wrap">
              <StatCard label={i.label} value={data[i.key] ?? 0} onClick={() => nav(i.to)} foot="ver lista" />
            </div>
          ))}
        </div>
        <p className="muted small" style={{ marginTop: 8 }}>
          Os números consideram somente os pacientes que o seu perfil pode ver. Passe o mouse sobre um indicador para ver a definição e a fonte.
        </p>
      </section>
    </div>
  );
}
