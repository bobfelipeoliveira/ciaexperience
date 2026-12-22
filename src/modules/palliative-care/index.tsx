import { lazy } from 'react';
import type { PlatformModule } from '../../core/modules';
const JourneyPage = lazy(() => import('../journey/JourneyPage'));

const CareDashboardPage = lazy(() => import('./pages/CareDashboardPage'));
const PatientsPage = lazy(() => import('./pages/PatientsPage'));
const NewPatientPage = lazy(() => import('./pages/NewPatientPage'));
const PatientRecordPage = lazy(() => import('./pages/PatientRecordPage'));
const TasksPage = lazy(() => import('./pages/TasksPage'));
const SmartCarePage = lazy(() => import('./pages/SmartCarePage'));
const SyncPage = lazy(() => import('./pages/SyncPage'));
const CareHubAttention = lazy(() => import('./components/HubAttention'));
const AgendaPage = lazy(() => import('./pages/AgendaPage'));
const EligibilityPage = lazy(() => import('./pages/EligibilityPage'));
const PostDeathPage = lazy(() => import('./pages/PostDeathPage'));
const MaterialsPage = lazy(() => import('./pages/MaterialsPage'));
const MonitoringPage = lazy(() => import('./pages/PlannedPage').then((m) => ({ default: m.MonitoringPage })));
const IncidentsPage = lazy(() => import('./pages/PlannedPage').then((m) => ({ default: m.IncidentsPage })));
const CaseDiscussionPage = lazy(() => import('./pages/PlannedPage').then((m) => ({ default: m.CaseDiscussionPage })));
const CommitteePage = lazy(() => import('./pages/PlannedPage').then((m) => ({ default: m.CommitteePage })));

/**
 * Cuidados Paliativos (antigo Acompanhamento Assistencial / CIA CARE) — Programa de Cuidados Paliativos
 * da Comissão de Cuidados Paliativos (CCP). Permissões por capacidade (care.*) vindas do banco.
 * O administrador técnico NÃO enxerga este módulo sem um perfil de Cuidados Paliativos.
 */
export const palliativeCareModule: PlatformModule = {
  key: 'palliative_care',
  name: 'Cuidados Paliativos',
  brand: 'Cuidados Paliativos',
  headerLabel: 'CUIDADOS PALIATIVOS · COMISSÃO DE CUIDADOS PALIATIVOS',
  tagline: 'Pacientes, elegibilidade, agenda médica, linha do tempo, família, acolhimento e pendências do Programa.',
  icon: 'heart',
  home: '/care',
  paths: ['/care'],
  HubAttention: CareHubAttention,
  visibleFor: ({ hasCap }) => hasCap('palliative_care', 'care.view'),
  menu: [
    { to: '/care', label: 'Dashboard paliativo', icon: 'activity', end: true, cap: 'care.view' },
    { to: '/care/pacientes', label: 'Gestão de pacientes', icon: 'users', cap: 'care.view' },
    { to: '/care/elegibilidade', label: 'Avaliações e elegibilidade', icon: 'check', cap: 'care.view' },
    { to: '/care/agenda', label: 'Agenda médica', icon: 'calendar', cap: 'care.view' },
    { to: '/care/monitoramento', label: 'Monitoramento ativo', icon: 'bell', cap: 'care.view' },
    { to: '/care/intercorrencias', label: 'Intercorrências', icon: 'alert', cap: 'care.view' },
    { to: '/care/discussao', label: 'Discussão de casos', icon: 'message', cap: 'care.view' },
    { to: '/care/acolhimento', label: 'Acolhimento pós-óbito', icon: 'heart', cap: 'care.view' },
    { to: '/care/comissao', label: 'Comissão e indicadores', icon: 'chart', cap: 'care.view' },
    { to: '/care/materiais', label: 'Materiais educativos', icon: 'book', cap: 'care.view' },
    { to: '/care/pendencias', label: 'Pendências', icon: 'list', cap: 'care.view' },
    { to: '/care/sync', label: 'Importação da planilha', icon: 'upload', cap: 'care.import' },
    { to: '/care/bloco', label: 'Bloco Inteligente', icon: 'sparkles', cap: 'care.create' },
  ],
  routes: [
    { path: '/care', element: CareDashboardPage, cap: 'care.view' },
    { path: '/care/pacientes', element: PatientsPage, cap: 'care.view' },
    { path: '/care/pacientes/novo', element: NewPatientPage, cap: 'care.create' },
    { path: '/care/pacientes/:id', element: PatientRecordPage, cap: 'care.view' },
    { path: '/care/pendencias', element: TasksPage, cap: 'care.view' },
    { path: '/care/bloco', element: SmartCarePage, cap: 'care.create' },
    { path: '/care/sync', element: SyncPage, cap: 'care.import' },
    { path: '/care/agenda', element: AgendaPage, cap: 'care.view' },
    { path: '/care/elegibilidade', element: EligibilityPage, cap: 'care.view' },
    { path: '/care/monitoramento', element: MonitoringPage, cap: 'care.view' },
    { path: '/care/intercorrencias', element: IncidentsPage, cap: 'care.view' },
    { path: '/care/discussao', element: CaseDiscussionPage, cap: 'care.view' },
    { path: '/care/acolhimento', element: PostDeathPage, cap: 'care.view' },
    { path: '/care/comissao', element: CommitteePage, cap: 'care.view' },
    { path: '/care/materiais', element: MaterialsPage, cap: 'care.view' },
    { path: '/jornada', element: JourneyPage, cap: 'care.view' },
    { path: '/jornada/:id', element: JourneyPage, cap: 'care.view' },
  ],
};
