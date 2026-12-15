import { lazy } from 'react';
import type { PlatformModule } from '../../core/modules';

const ConversationsPage = lazy(() => import('./pages/ConversationsPage'));
const AuditPage = lazy(() => import('./pages/AuditPage'));

/**
 * CIA CONNECT — WhatsApp Business Cloud API (oficial).
 * Permissões próprias (connect.*) concedidas pela coordenação; o administrador técnico
 * NÃO vê as conversas sem um perfil do CIA CONNECT. Respostas somente manuais.
 */
export const communicationModule: PlatformModule = {
  key: 'communication',
  name: 'CIA CONNECT',
  brand: 'CIA CONNECT',
  headerLabel: 'CIA CONNECT · WHATSAPP OFICIAL',
  tagline: 'Conversas com pacientes e famílias pelo WhatsApp oficial, com respostas manuais registradas.',
  icon: 'message',
  home: '/connect',
  paths: ['/connect'],
  visibleFor: ({ hasCap }) => hasCap('communication', 'connect.view'),
  menu: [
    { to: '/connect', label: 'Conversas', icon: 'message', end: true, cap: 'connect.view' },
    { to: '/connect/auditoria', label: 'Auditoria de respostas', icon: 'shield', cap: 'connect.audit' },
  ],
  routes: [
    { path: '/connect', element: ConversationsPage, cap: 'connect.view' },
    { path: '/connect/auditoria', element: AuditPage, cap: 'connect.audit' },
  ],
};
