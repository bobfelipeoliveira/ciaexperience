import { lazy } from 'react';
import type { PlatformModule } from '../../core/modules';

const LibraryPage = lazy(() => import('./pages/LibraryPage'));
const SharesPage = lazy(() => import('./pages/SharesPage'));

/**
 * Educação Permanente — usa o módulo já existente no banco (training). Vídeos em armazenamento privado;
 * encaminhamento a paciente e/ou telefone sempre por clique de uma pessoa, com registro.
 */
export const trainingModule: PlatformModule = {
  key: 'training',
  name: 'Educação Permanente',
  brand: 'Educação Permanente',
  headerLabel: 'EDUCAÇÃO PERMANENTE · CONHECIMENTO QUE CUIDA',
  tagline: 'Vídeos educativos para profissionais, pacientes e famílias, com encaminhamento registrado.',
  icon: 'book',
  home: '/educacao',
  paths: ['/educacao'],
  visibleFor: ({ hasCap }) => hasCap('training', 'edu.view'),
  menu: [
    { to: '/educacao', label: 'Vídeos', icon: 'book', end: true, cap: 'edu.view' },
    { to: '/educacao/encaminhamentos', label: 'Encaminhamentos', icon: 'message', cap: 'edu.send' },
  ],
  routes: [
    { path: '/educacao', element: LibraryPage, cap: 'edu.view' },
    { path: '/educacao/encaminhamentos', element: SharesPage, cap: 'edu.send' },
  ],
};
