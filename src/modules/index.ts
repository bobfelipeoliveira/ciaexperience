/** Módulos instalados na plataforma. Novos módulos entram nesta lista. */
import type { PlatformModule } from '../core/modules';
import { urineCollectionModule } from './urine-collection';
import { palliativeCareModule } from './palliative-care';
import { communicationModule } from './communication';

export const MODULES: PlatformModule[] = [urineCollectionModule, palliativeCareModule, communicationModule];

/** Módulos planejados (aparecem na central de serviços como "em preparação"). */
export const PLANNED_MODULES: { key: string; brand: string; tagline: string; icon: import('../core/components/Icon').IconName }[] = [
  { key: 'communication', brand: 'CIA CONNECT', icon: 'message', tagline: 'Comunicação com famílias pela API oficial do WhatsApp Business, com consentimento e controle de custos.' },
  { key: 'routes', brand: 'CIA ROUTES', icon: 'route', tagline: 'Roteirização de visitas domiciliares por região, sem enviar dados de pacientes a serviços externos.' },
  { key: 'training', brand: 'CIA ACADEMY', icon: 'book', tagline: 'Educação permanente de profissionais e materiais educativos para famílias.' },
  { key: 'intelligence', brand: 'CIA INTELLIGENCE', icon: 'chart', tagline: 'Indicadores com definição, fórmula e fonte; relatórios para a comissão.' },
];
