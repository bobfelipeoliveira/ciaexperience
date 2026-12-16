import { lazy } from 'react';
import type { PlatformModule } from '../../core/modules';
import { UrineDataProvider, useUrineData } from './hooks/UrineData';

const OverviewPage = lazy(() => import('./pages/OverviewPage'));
const NewRequestPage = lazy(() => import('./pages/NewRequestPage'));
const RequestsListPage = lazy(() => import('./pages/RequestsListPage'));
const RequestDetailPage = lazy(() => import('./pages/RequestDetailPage'));
const AgendaPage = lazy(() => import('./pages/AgendaPage'));
const MapPage = lazy(() => import('./pages/MapPage'));
const RoutesPage = lazy(() => import('./pages/RoutesPage'));
const AlertsPage = lazy(() => import('./pages/AlertsPage'));
const IndicatorsPage = lazy(() => import('./pages/IndicatorsPage'));
const ReportsPage = lazy(() => import('./pages/ReportsPage'));
const ImportPage = lazy(() => import('./pages/ImportPage'));
const UrineHubAttention = lazy(() => import('./components/HubAttention'));

export const urineCollectionModule: PlatformModule = {
  key: 'urine_collection',
  name: 'Exames e Coletas',
  headerLabel: 'EXAMES E COLETAS · COLETAS DE URINA',
  brand: 'Exames e Coletas',
  tagline: 'Coletas de urina: solicitações, agenda, rotas, alertas e indicadores.',
  icon: 'droplet',
  home: '/lab',
  paths: ['/lab', '/coletas', '/agenda', '/rotas', '/mapa', '/alertas', '/indicadores', '/relatorios', '/importacao'],
  Provider: UrineDataProvider,
  HubAttention: UrineHubAttention,
  useBadges: () => {
    const { alerts } = useUrineData();
    return { alerts: alerts.filter((a) => a.severity !== 'info').length };
  },
  menu: [
    { to: '/lab', label: 'Visão geral', icon: 'home', end: true },
    { to: '/coletas/nova', label: 'Nova coleta', icon: 'plus' },
    { to: '/coletas', label: 'Solicitações', icon: 'list', end: true },
    { to: '/agenda', label: 'Agenda', icon: 'calendar' },
    { to: '/rotas', label: 'Rotas de urina', icon: 'route' },
    { to: '/mapa', label: 'Mapa operacional', icon: 'map', roles: ['coordenacao'] },
    { to: '/alertas', label: 'Alertas', icon: 'bell', badge: 'alerts' },
    { to: '/indicadores', label: 'Indicadores', icon: 'chart', roles: ['coordenacao'] },
    { to: '/relatorios', label: 'Relatórios', icon: 'file', roles: ['coordenacao'] },
  ],
  routes: [
    { path: '/lab', element: OverviewPage },
    { path: '/coletas/nova', element: NewRequestPage },
    { path: '/coletas', element: RequestsListPage },
    { path: '/coletas/:id', element: RequestDetailPage },
    { path: '/agenda', element: AgendaPage },
    { path: '/rotas', element: RoutesPage },
    { path: '/mapa', element: MapPage, roles: ['coordenacao'] },
    { path: '/alertas', element: AlertsPage },
    { path: '/indicadores', element: IndicatorsPage, roles: ['coordenacao'] },
    { path: '/relatorios', element: ReportsPage, roles: ['coordenacao'] },
    { path: '/importacao', element: ImportPage, adminOnly: true },
  ],
};
