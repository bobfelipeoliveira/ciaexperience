import { Link } from 'react-router-dom';
import { AlertBox, PageHeader } from '../../../core/components/ui';

/**
 * Itens do menu de Cuidados Paliativos ainda em preparação.
 * Regra: nenhuma função é apresentada como funcionando antes de estar pronta e testada.
 */
const PLANNED: Record<string, { title: string; stage: string; text: string; today: string; link?: { to: string; label: string } }> = {
  monitoramento: {
    title: 'Monitoramento ativo', stage: 'Etapa C · DESATIVADO',
    text: 'Contato periódico com a família pelo WhatsApp (frequência, dias e horários por paciente) com três respostas: 1) Paciente confortável, sem alterações importantes; 2) Paciente apresentou desconforto ou alteração; 3) Familiar deseja conversar com a equipe. As opções 2 e 3 geram alerta e pendência para uma pessoa da equipe.',
    today: 'Os disparos permanecem DESLIGADOS até a aprovação do protocolo, dos modelos de mensagem (Meta) e dos contatos autorizados. A ausência de resposta nunca será tratada como estabilidade clínica. Nenhuma mensagem é enviada a partir deste módulo.',
  },
  intercorrencias: {
    title: 'Intercorrências', stage: 'Etapa B',
    text: 'Atendimentos da Central (WhatsApp e tickets) de pacientes do Programa, com identificação na conversa, classificação complementar validada pela Comissão e reincidência em 24/48/72 horas.',
    today: 'Hoje: registre intercorrências na Linha do tempo da ficha do paciente; atendimentos da Central já aparecem na Jornada do Paciente.',
    link: { to: '/jornada', label: 'Abrir a Jornada do Paciente' },
  },
  discussao: {
    title: 'Discussão de casos', stage: 'Etapa D',
    text: 'Pauta das reuniões da Comissão, participantes, casos discutidos, decisões e pendências geradas.',
    today: 'Hoje: registre a decisão na ficha do paciente (Linha do tempo → categoria “Decisão da comissão”) e crie pendências da categoria “Comissão”.',
    link: { to: '/care/pendencias', label: 'Abrir pendências' },
  },
  indicadores: {
    title: 'Comissão e indicadores', stage: 'Etapa D',
    text: 'Indicadores para a Comissão e a Direção: cadastrados/ativos/em avaliação, por operadora, região e médico, cumprimento de frequência e visitas, contatos, respostas do monitoramento, intercorrências, reincidência, remoções, hospitalizações, tempos de resposta, óbitos e acolhimentos, com filtros e exportação em PDF/Excel.',
    today: 'Hoje: o Dashboard paliativo e a Agenda médica (com exportação em Excel) já mostram os números principais.',
    link: { to: '/care/agenda', label: 'Abrir a Agenda médica' },
  },
};

export function PlannedPage({ id }: { id: keyof typeof PLANNED }) {
  const p = PLANNED[id];
  return (
    <div className="stack">
      <PageHeader title={p.title} subtitle={`Cuidados Paliativos · ${p.stage}`} />
      <AlertBox kind="info" title="Em preparação">{p.text}</AlertBox>
      <AlertBox kind={id === 'monitoramento' ? 'warning' : 'info'}>{p.today}</AlertBox>
      {p.link && <div><Link className="btn btn-secondary" to={p.link.to}>{p.link.label}</Link></div>}
    </div>
  );
}
export const MonitoringPage = () => <PlannedPage id="monitoramento" />;
export const IncidentsPage = () => <PlannedPage id="intercorrencias" />;
export const CaseDiscussionPage = () => <PlannedPage id="discussao" />;
export const CommitteePage = () => <PlannedPage id="indicadores" />;
