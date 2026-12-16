import { lazy } from 'react';
import type { PlatformModule } from '../../core/modules';

const RemovalsListPage = lazy(() => import('./pages/RemovalsListPage'));
const RemovalFormPage = lazy(() => import('./pages/RemovalFormPage'));
const RemovalDetailPage = lazy(() => import('./pages/RemovalDetailPage'));
const RemovalsDashboardPage = lazy(() => import('./pages/RemovalsDashboardPage'));
const JourneyPage = lazy(() => import('../journey/JourneyPage'));
const ReportsHubPage = lazy(() => import('../communication/pages/ReportsHubPage'));

/**
 * Gestão de Remoções — usa o módulo já existente no banco (hospital_removals), sem duplicar estruturas.
 * Permissões próprias (removals.*). Previsões só por acréscimo; pagamento SOLAR/OPS é informação interna.
 */
export const removalsModule: PlatformModule = {
  key: 'hospital_removals',
  name: 'Gestão de Remoções',
  brand: 'Gestão de Remoções',
  headerLabel: 'GESTÃO DE REMOÇÕES',
  tagline: 'Solicitações de ambulância, previsões com histórico, chegada, desfecho e painel SOLAR × OPS.',
  icon: 'route',
  home: '/remocoes',
  paths: ['/remocoes'],
  visibleFor: ({ hasCap }) => hasCap('hospital_removals', 'removals.view'),
  menu: [
    { to: '/remocoes', label: 'Remoções', icon: 'list', end: true, cap: 'removals.view' },
    { to: '/remocoes/nova', label: 'Nova remoção', icon: 'plus', cap: 'removals.edit' },
    { to: '/remocoes/painel', label: 'Painel SOLAR × OPS', icon: 'chart', cap: 'removals.reports' },
    { to: '/jornada', label: 'Jornada do Paciente', icon: 'activity', cap: 'removals.view' },
  ],
  routes: [
    { path: '/remocoes', element: RemovalsListPage, cap: 'removals.view' },
    { path: '/remocoes/nova', element: RemovalFormPage, cap: 'removals.edit' },
    { path: '/remocoes/painel', element: RemovalsDashboardPage, cap: 'removals.reports' },
    { path: '/remocoes/:id', element: RemovalDetailPage, cap: 'removals.view' },
    { path: '/remocoes/:id/editar', element: RemovalFormPage, cap: 'removals.edit' },
    // compartilhadas (a primeira rota registrada vale; o banco confere a permissão de cada bloco)
    { path: '/jornada', element: JourneyPage, cap: 'removals.view' },
    { path: '/jornada/:id', element: JourneyPage, cap: 'removals.view' },
    { path: '/indicadores-e-relatorios', element: ReportsHubPage, cap: 'removals.reports' },
  ],
};
