import { lazy } from 'react';
import type { PlatformModule } from '../../core/modules';
import { ConnectProvider, useConnectBadges } from './ConnectProvider';

const ConversationsPage = lazy(() => import('./pages/ConversationsPage'));
const CentralPage = lazy(() => import('./pages/CentralPage'));
const IndicatorsPage = lazy(() => import('./pages/IndicatorsPage'));
const ClassificationsPage = lazy(() => import('./pages/ClassificationsPage'));
const AuditPage = lazy(() => import('./pages/AuditPage'));
const DispatchesPage = lazy(() => import('./pages/DispatchesPage'));
const ReportsHubPage = lazy(() => import('./pages/ReportsHubPage'));
const JourneyPage = lazy(() => import('../journey/JourneyPage'));

/**
 * Central de Atendimento (antigo CIA CONNECT) — WhatsApp Business Cloud API (oficial) + tabulação de atendimentos.
 * Permissões próprias (connect.*) concedidas pela coordenação; o administrador técnico
 * NÃO vê as conversas sem um perfil da Central de Atendimento. Respostas somente manuais.
 * Sem inteligência artificial: classificação por pessoas, textos por modelos configuráveis.
 */
export const communicationModule: PlatformModule = {
  key: 'communication',
  name: 'Central de Atendimento',
  brand: 'Central de Atendimento',
  headerLabel: 'CENTRAL DE ATENDIMENTO · WHATSAPP OFICIAL',
  tagline: 'Omnichannel: conversas pelo WhatsApp oficial e telefone, filas, tabulação, acionamentos e acompanhamento das demandas.',
  icon: 'message',
  home: '/connect',
  paths: ['/connect', '/jornada', '/indicadores-e-relatorios'],
  visibleFor: ({ hasCap }) => hasCap('communication', 'connect.view'),
  Provider: ConnectProvider,
  useBadges: useConnectBadges,
  menu: [
    { to: '/connect', label: 'Conversas', icon: 'message', end: true, cap: 'connect.view', badge: 'semResposta' },
    { to: '/connect/central', label: 'Central de acompanhamento', icon: 'list', cap: 'connect.view', badge: 'pendencias' },
    { to: '/connect/acionamentos', label: 'Acionamentos', icon: 'phone', cap: 'connect.view' },
    { to: '/jornada', label: 'Jornada do Paciente', icon: 'activity', cap: 'connect.view' },
    { to: '/connect/indicadores', label: 'Indicadores de atendimento', icon: 'chart', cap: 'connect.reports' },
    { to: '/indicadores-e-relatorios', label: 'Indicadores e Relatórios', icon: 'grid', cap: 'connect.reports' },
    { to: '/connect/classificacoes', label: 'Classificações de atendimento', icon: 'settings', cap: 'connect.manage' },
    { to: '/connect/auditoria', label: 'Auditoria de respostas', icon: 'shield', cap: 'connect.audit' },
  ],
  routes: [
    { path: '/connect', element: ConversationsPage, cap: 'connect.view' },
    { path: '/connect/central', element: CentralPage, cap: 'connect.view' },
    { path: '/connect/indicadores', element: IndicatorsPage, cap: 'connect.reports' },
    { path: '/connect/acionamentos', element: DispatchesPage, cap: 'connect.view' },
    { path: '/jornada', element: JourneyPage, cap: 'connect.view' },
    { path: '/jornada/:id', element: JourneyPage, cap: 'connect.view' },
    { path: '/indicadores-e-relatorios', element: ReportsHubPage, cap: 'connect.reports' },
    { path: '/connect/classificacoes', element: ClassificationsPage, cap: 'connect.manage' },
    { path: '/connect/auditoria', element: AuditPage, cap: 'connect.audit' },
  ],
};
