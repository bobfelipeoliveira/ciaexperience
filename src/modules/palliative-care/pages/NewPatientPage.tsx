import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertBox, PageHeader, SelectInput, TextArea, TextInput, useToast } from '../../../core/components/ui';
import { friendlyError } from '../../../core/lib/errors';
import { fmtDate, todayISO } from '../../../core/lib/dates';
import { useAuth } from '../../../core/auth/AuthProvider';
import { createPatient, findDuplicates } from '../services/care';
import { PROGRAM_NAME, TEAM_ROLES } from '../domain/labels';

type Form = Record<string, string>;
const EMPTY: Form = {
  full_name: '', social_name: '', birth_date: '', external_id: '', health_plan: '', care_modality: '',
  address_raw: '', neighborhood: '', city: '', state: 'RJ', cep: '', included_at: todayISO(), inclusion_reason: '', next_visit_at: '', my_role_label: '',
};

export default function NewPatientPage() {
  const { hasCap, environment } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [f, setF] = useState<Form>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [dups, setDups] = useState<Awaited<ReturnType<typeof findDuplicates>>>([]);
  const [ack, setAck] = useState(false);
  const set = (k: string) => (v: string) => setF((p) => ({ ...p, [k]: v }));
  const needsMyRole = !hasCap('palliative_care', 'care.view_all');

  // Verificação de duplicidade enquanto digita (nome normalizado + nascimento ou identificador)
  useEffect(() => {
    if (f.full_name.trim().length < 5 && !f.external_id.trim()) { setDups([]); return; }
    const t = window.setTimeout(() => { findDuplicates(f.full_name, f.birth_date, f.external_id).then(setDups).catch(() => setDups([])); }, 400);
    return () => window.clearTimeout(t);
  }, [f.full_name, f.birth_date, f.external_id]);
  useEffect(() => setAck(false), [dups.length]);

  const nameErr = f.full_name.trim() && f.full_name.trim().length < 3 ? 'Informe o nome completo.' : null;
  const canSave = f.full_name.trim().length >= 3 && (dups.length === 0 || ack) && (!needsMyRole || f.my_role_label) && !busy;

  async function save() {
    setBusy(true);
    try {
      const id = await createPatient({ ...f, is_demo: environment === 'DEMONSTRACAO' });
      toast('success', 'Paciente incluído no Programa.');
      nav(`/care/pacientes/${id}`);
    } catch (e) { toast('error', friendlyError(e)); } finally { setBusy(false); }
  }

  return (
    <div className="stack">
      <PageHeader title="Incluir paciente no Programa" subtitle={PROGRAM_NAME} />
      {environment === 'DEMONSTRACAO' && (
        <AlertBox kind="warning" title="Ambiente de demonstração">
          Use somente dados fictícios. O cadastro será marcado como DEMO. Dados reais só depois da aprovação institucional para o modo produção.
        </AlertBox>
      )}
      <div className="form-section stack">
        <h2 className="section-title">Identificação</h2>
        <div className="grid grid-2">
          <TextInput label="Nome completo" required value={f.full_name} onChange={set('full_name')} maxLength={200} error={nameErr} autoComplete="off" />
          <TextInput label="Nome social" value={f.social_name} onChange={set('social_name')} maxLength={200} hint="Se houver, será o nome exibido." />
          <TextInput label="Data de nascimento" type="date" value={f.birth_date} onChange={set('birth_date')} max={todayISO()} />
          <TextInput label="Nº de atendimento / prontuário" value={f.external_id} onChange={set('external_id')} maxLength={60} />
          <TextInput label="Operadora / convênio" value={f.health_plan} onChange={set('health_plan')} maxLength={120} />
          <TextInput label="Modalidade assistencial" value={f.care_modality} onChange={set('care_modality')} maxLength={80} placeholder="Ex.: internação domiciliar, atendimento domiciliar…" />
        </div>
        {dups.length > 0 && (
          <AlertBox kind="warning" title="Possível paciente já cadastrado">
            <ul style={{ margin: '6px 0 10px 18px' }}>
              {dups.map((d) => <li key={d.id}><Link to={`/care/pacientes/${d.id}`}>{d.full_name}</Link> {d.birth_date && `· nasc. ${fmtDate(d.birth_date)}`} {d.external_id && `· atend. ${d.external_id}`} <span className="muted">({d.match === 'IDENTIFICADOR' ? 'mesmo nº de atendimento' : d.match === 'NOME_E_NASCIMENTO' ? 'mesmo nome e nascimento' : 'mesmo nome'})</span></li>)}
            </ul>
            <label className="row"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> Conferi: é outra pessoa, quero cadastrar mesmo assim.</label>
          </AlertBox>
        )}
      </div>

      <div className="form-section stack">
        <h2 className="section-title">Endereço</h2>
        <p className="muted small">O endereço não é enviado a serviços externos de mapas. A localização aproximada usa a base local de bairros.</p>
        <div className="grid grid-2">
          <TextInput label="Endereço (rua, número, complemento)" value={f.address_raw} onChange={set('address_raw')} maxLength={500} />
          <TextInput label="Bairro" value={f.neighborhood} onChange={set('neighborhood')} maxLength={120} />
          <TextInput label="Cidade" value={f.city} onChange={set('city')} maxLength={120} />
          <TextInput label="UF" value={f.state} onChange={(v) => set('state')(v.toUpperCase().slice(0, 2))} maxLength={2} />
          <TextInput label="CEP" value={f.cep} onChange={set('cep')} maxLength={9} inputMode="numeric" placeholder="00000-000" />
        </div>
      </div>

      <div className="form-section stack">
        <h2 className="section-title">Inclusão no Programa</h2>
        <div className="grid grid-2">
          <TextInput label="Data de inclusão" type="date" value={f.included_at} onChange={set('included_at')} max={todayISO()} />
          <TextInput label="Próxima visita programada" type="date" value={f.next_visit_at} onChange={set('next_visit_at')} />
        </div>
        <TextArea label="Motivo / contexto da inclusão" value={f.inclusion_reason} onChange={set('inclusion_reason')} maxLength={1000}
          hint="Registre apenas o que foi informado pela equipe. Os objetivos do cuidado são registrados e validados pela coordenação na ficha." />
        {needsMyRole && (
          <SelectInput label="Sua função no cuidado deste paciente" required value={f.my_role_label} onChange={set('my_role_label')}
            options={Object.entries(TEAM_ROLES).map(([value, label]) => ({ value, label }))}
            hint="Você ficará vinculado(a) ao paciente como profissional de referência." />
        )}
      </div>

      <div className="row">
        <button className="btn btn-primary btn-lg" disabled={!canSave} onClick={() => void save()}>{busy ? 'Salvando…' : 'Incluir no Programa'}</button>
        <Link className="btn btn-ghost" to="/care/pacientes">Cancelar</Link>
      </div>
    </div>
  );
}
