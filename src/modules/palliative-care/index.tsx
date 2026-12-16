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

/**
 * Acompanhamento Assistencial (antigo CIA CARE) — Programa de Cuidados Paliativos.
 * Permissões por capacidade (care.*) vindas do banco. O administrador técnico
 * NÃO enxerga este módulo sem um perfil do Acompanhamento Assistencial.
 */
export const palliativeCareModule: PlatformModule = {
  key: 'palliative_care',
  name: 'Acompanhamento Assistencial',
  brand: 'Acompanhamento Assistencial',
  headerLabel: 'ACOMPANHAMENTO ASSISTENCIAL · PROGRAMA DE CUIDADOS PALIATIVOS',
  tagline: 'Acompanhamento individualizado do cuidado: pacientes, linha do tempo, família, equipe e pendências.',
  icon: 'heart',
  home: '/care',
  paths: ['/care'],
  HubAttention: CareHubAttention,
  visibleFor: ({ hasCap }) => hasCap('palliative_care', 'care.view'),
  menu: [
    { to: '/care', label: 'Painel do Programa', icon: 'activity', end: true, cap: 'care.view' },
    { to: '/care/pacientes', label: 'Pacientes', icon: 'users', cap: 'care.view' },
    { to: '/care/pendencias', label: 'Pendências', icon: 'check', cap: 'care.view' },
    { to: '/care/bloco', label: 'Bloco Inteligente', icon: 'sparkles', cap: 'care.create' },
    { to: '/care/sync', label: 'Sincronização da planilha', icon: 'refresh', cap: 'care.import' },
  ],
  routes: [
    { path: '/care', element: CareDashboardPage, cap: 'care.view' },
    { path: '/care/pacientes', element: PatientsPage, cap: 'care.view' },
    { path: '/care/pacientes/novo', element: NewPatientPage, cap: 'care.create' },
    { path: '/care/pacientes/:id', element: PatientRecordPage, cap: 'care.view' },
    { path: '/care/pendencias', element: TasksPage, cap: 'care.view' },
    { path: '/care/bloco', element: SmartCarePage, cap: 'care.create' },
    { path: '/care/sync', element: SyncPage, cap: 'care.import' },
    { path: '/jornada', element: JourneyPage, cap: 'care.view' },
    { path: '/jornada/:id', element: JourneyPage, cap: 'care.view' },
  ],
};
