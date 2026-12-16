import { lazy } from 'react';
import type { PlatformModule } from '../../core/modules';
import { ConnectProvider, useConnectBadges } from './ConnectProvider';

const ConversationsPage = lazy(() => import('./pages/ConversationsPage'));
const CentralPage = lazy(() => import('./pages/CentralPage'));
const IndicatorsPage = lazy(() => import('./pages/IndicatorsPage'));
const ClassificationsPage = lazy(() => import('./pages/ClassificationsPage'));
const AuditPage = lazy(() => import('./pages/AuditPage'));

/**
 * CIA CONNECT — WhatsApp Business Cloud API (oficial) + tabulação de atendimentos.
 * Permissões próprias (connect.*) concedidas pela coordenação; o administrador técnico
 * NÃO vê as conversas sem um perfil do CIA CONNECT. Respostas somente manuais.
 * Sem inteligência artificial: classificação por pessoas, textos por modelos configuráveis.
 */
export const communicationModule: PlatformModule = {
  key: 'communication',
  name: 'CIA CONNECT',
  brand: 'CIA CONNECT',
  headerLabel: 'CIA CONNECT · WHATSAPP OFICIAL',
  tagline: 'Conversas pelo WhatsApp oficial, tabulação, tickets e acompanhamento das demandas.',
  icon: 'message',
  home: '/connect',
  paths: ['/connect'],
  visibleFor: ({ hasCap }) => hasCap('communication', 'connect.view'),
  Provider: ConnectProvider,
  useBadges: useConnectBadges,
  menu: [
    { to: '/connect', label: 'Conversas', icon: 'message', end: true, cap: 'connect.view', badge: 'semResposta' },
    { to: '/connect/central', label: 'Central de acompanhamento', icon: 'list', cap: 'connect.view', badge: 'pendencias' },
    { to: '/connect/indicadores', label: 'Indicadores', icon: 'chart', cap: 'connect.reports' },
    { to: '/connect/classificacoes', label: 'Classificações de atendimento', icon: 'settings', cap: 'connect.manage' },
    { to: '/connect/auditoria', label: 'Auditoria de respostas', icon: 'shield', cap: 'connect.audit' },
  ],
  routes: [
    { path: '/connect', element: ConversationsPage, cap: 'connect.view' },
    { path: '/connect/central', element: CentralPage, cap: 'connect.view' },
    { path: '/connect/indicadores', element: IndicatorsPage, cap: 'connect.reports' },
    { path: '/connect/classificacoes', element: ClassificationsPage, cap: 'connect.manage' },
    { path: '/connect/auditoria', element: AuditPage, cap: 'connect.audit' },
  ],
};
