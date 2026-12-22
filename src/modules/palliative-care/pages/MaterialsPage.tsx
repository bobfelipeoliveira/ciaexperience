import { Link } from 'react-router-dom';
import { AlertBox, PageHeader } from '../../../core/components/ui';
import { useAuth } from '../../../core/auth/AuthProvider';

/** Materiais educativos: reaproveita a biblioteca da Educação Permanente (sem duplicar conteúdo). */
export default function MaterialsPage() {
  const { hasCap } = useAuth();
  const can = hasCap('training', 'edu.view');
  return (
    <div className="stack">
      <PageHeader title="Materiais educativos" subtitle="Ações educativas para equipes e famílias (competência IV da Comissão)" />
      <AlertBox kind="info">Os vídeos e materiais ficam na biblioteca da <b>Educação Permanente</b>, com encaminhamento ao paciente ou a um telefone e registro de quem enviou. Assim não existe uma segunda biblioteca para manter.</AlertBox>
      {can ? <div><Link className="btn btn-primary" to="/educacao">Abrir a biblioteca</Link></div>
        : <AlertBox kind="warning">Seu usuário ainda não tem perfil na Educação Permanente. Peça à coordenação o perfil “Leitura” ou “Envio” desse módulo.</AlertBox>}
    </div>
  );
}
