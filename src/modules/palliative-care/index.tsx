import { lazy } from 'react';
import type { PlatformModule } from '../../core/modules';

const CareDashboardPage = lazy(() => import('./pages/CareDashboardPage'));
const PatientsPage = lazy(() => import('./pages/PatientsPage'));
const NewPatientPage = lazy(() => import('./pages/NewPatientPage'));
const PatientRecordPage = lazy(() => import('./pages/PatientRecordPage'));
const TasksPage = lazy(() => import('./pages/TasksPage'));
const CareHubAttention = lazy(() => import('./components/HubAttention'));

/**
 * CIA CARE — Programa de Cuidados Paliativos.
 * Permissões por capacidade (care.*) vindas do banco. O administrador técnico
 * NÃO enxerga este módulo sem um perfil do CIA CARE.
 */
export const palliativeCareModule: PlatformModule = {
  key: 'palliative_care',
  name: 'CIA CARE',
  brand: 'CIA CARE',
  headerLabel: 'CIA CARE · PROGRAMA DE CUIDADOS PALIATIVOS',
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
  ],
  routes: [
    { path: '/care', element: CareDashboardPage, cap: 'care.view' },
    { path: '/care/pacientes', element: PatientsPage, cap: 'care.view' },
    { path: '/care/pacientes/novo', element: NewPatientPage, cap: 'care.create' },
    { path: '/care/pacientes/:id', element: PatientRecordPage, cap: 'care.view' },
    { path: '/care/pendencias', element: TasksPage, cap: 'care.view' },
  ],
};
