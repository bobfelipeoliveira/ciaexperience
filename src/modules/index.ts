/** Módulos instalados na plataforma. Novos módulos entram nesta lista. */
import type { PlatformModule } from '../core/modules';
import { urineCollectionModule } from './urine-collection';
import { palliativeCareModule } from './palliative-care';
import { communicationModule } from './communication';
import { removalsModule } from './removals';

export const MODULES: PlatformModule[] = [urineCollectionModule, palliativeCareModule, communicationModule, removalsModule];

/** Módulos planejados (aparecem na central de serviços como "em preparação"). */
export const PLANNED_MODULES: { key: string; brand: string; tagline: string; icon: import('../core/components/Icon').IconName }[] = [
  { key: 'equipment', brand: 'Gestão de Equipamentos', icon: 'package', tagline: 'Em preparação. Enquanto isso, as solicitações de equipamentos e recargas são acompanhadas pelos tickets da Central de Atendimento.' },
  { key: 'materials', brand: 'Gestão de Materiais', icon: 'package', tagline: 'Em preparação. Enquanto isso, os indicadores de materiais e medicamentos vêm dos tickets da Central de Atendimento.' },
  { key: 'routes', brand: 'Rotas de Visitas', icon: 'route', tagline: 'Roteirização de visitas domiciliares por região, sem enviar dados de pacientes a serviços externos.' },
  { key: 'training', brand: 'Educação Permanente', icon: 'book', tagline: 'Educação permanente de profissionais e materiais educativos para famílias.' },
];
