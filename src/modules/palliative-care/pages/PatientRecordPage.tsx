import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlertBox, Badge, ChoiceChips, EmptyState, ErrorBox, Modal, PageHeader, PageLoading, SelectInput, Tabs, TextArea, TextInput, useToast } from '../../../core/components/ui';
import { friendlyError } from '../../../core/lib/errors';
import { fmtDate, fmtDateTime, todayISO } from '../../../core/lib/dates';
import { formatPhone } from '../../../core/lib/text';
import { useAuth } from '../../../core/auth/AuthProvider';
import PatientDocuments from '../components/PatientDocuments';
import { addEvent, addTeamMember, loadValidations, validateEvent, closeEpisode, loadPatient, loadStaff, saveContact, saveTask, setTeamMemberActive, updateEpisode, type CareContact } from '../services/care';
import { ASSISTANCE_STATUS, ELIGIBILITY, CARE_SITUATION, VISIT_FREQUENCY, CLINICAL_BY_DEFAULT, CLOSURE_REASONS, CONSENT, EPISODE_STATUS, EVENT_CATEGORY, TASK_CATEGORY, TASK_STATUS, TEAM_ROLES, ageFrom, OPEN_TASK } from '../domain/labels';
import { TaskEditor } from './TasksPage';
import { EpisodeQuickEdit } from '../components/EpisodeQuickEdit';
import { PatientVisits } from '../components/PatientVisits';

type Tab = 'resumo' | 'linha' | 'avaliacoes' | 'plano' | 'equipe' | 'familia' | 'pendencias' | 'documentos' | 'operadora' | 'comunicacao';
type Data = Awaited<ReturnType<typeof loadPatient>>;

export default function PatientRecordPage() {
  const { id = '' } = useParams();
  const { hasCap } = useAuth();
  const toast = useToast();
  const [d, setD] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('resumo');
  const reload = useCallback(() => { loadPatient(id).then(setD).catch((e) => setError(friendlyError(e))); }, [id]);
  useEffect(reload, [reload]);
  const cap = (c: string) => hasCap('palliative_care', c);

  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!d) return <PageLoading />;
  if (!d.patient) return <EmptyState icon="lock" title="Paciente não encontrado">O cadastro não existe ou o seu perfil não tem acesso a ele.</EmptyState>;
  const p = d.patient;
  const ep = d.episodes.find((e) => e.status !== 'ENCERRADO') ?? d.episodes[0] ?? null;
  const age = ageFrom(p.birth_date);

  const run = async (fn: () => Promise<void>, ok: string) => { try { await fn(); toast('success', ok); reload(); } catch (e) { toast('error', friendlyError(e)); } };

  return (
    <div className="stack">
      <PageHeader title={(p.social_name as string) || p.full_name}
        subtitle={<>{p.social_name ? `${p.full_name} · ` : ''}{age != null ? `${age} anos · ` : ''}{p.health_plan ?? 'Operadora não informada'}{p.is_demo && <> · <span className="demo-tag">DEMO · DADOS FICTÍCIOS</span></>}</>}
        actions={<Link className="btn btn-ghost" to="/care/pacientes">Voltar à lista</Link>} />

      <Tabs value={tab} onChange={setTab} tabs={[
        { value: 'resumo', label: 'Resumo' }, { value: 'linha', label: 'Linha do tempo' }, { value: 'avaliacoes', label: 'Avaliações' },
        { value: 'plano', label: 'Plano de cuidado' }, { value: 'equipe', label: 'Equipe' }, { value: 'familia', label: 'Família e rede de apoio' },
        { value: 'pendencias', label: `Pendências (${d.tasks.filter((t) => OPEN_TASK.includes(t.status)).length})` },
        { value: 'documentos', label: 'Documentos' }, { value: 'operadora', label: 'Operadora' }, { value: 'comunicacao', label: 'Comunicação' },
      ]} />

      {tab === 'resumo' && <Summary d={d} ep={ep} cap={cap} run={run} reload={reload} />}
      {tab === 'linha' && <Timeline d={d} cap={cap} run={run} />}
      {tab === 'plano' && <CarePlan ep={ep} cap={cap} run={run} />}
      {tab === 'equipe' && <Team d={d} cap={cap} run={run} />}
      {tab === 'familia' && <Family d={d} cap={cap} run={run} />}
      {tab === 'pendencias' && <PatientTasks d={d} cap={cap} run={run} />}
      {tab === 'avaliacoes' && (
        <AlertBox kind="info" title="Avaliações multidisciplinares — aguardando validação da comissão">
          Os instrumentos de avaliação (por exemplo PPS ou ESAS-r) só serão disponibilizados depois de validados pela Comissão de Cuidados Paliativos,
          com a versão, a fonte e a forma de registro aprovadas. Até lá, registre avaliações como texto na Linha do tempo (categoria “Avaliação”).
        </AlertBox>
      )}
      {tab === 'documentos' && <PatientDocuments patientId={p.id} canAttach={cap('care.attach')} canClinical={cap('care.view_clinical')} />}
      {tab === 'operadora' && <AlertBox kind="info" title="Operadora — próxima etapa">Solicitações, negativas e recursos serão controlados aqui. Por enquanto, use pendências com a categoria “Operadora”.</AlertBox>}
      {tab === 'comunicacao' && <AlertBox kind="info" title="Comunicação (Central de Atendimento) — em configuração">O envio de mensagens pela API oficial do WhatsApp ainda não está ativo. Nenhuma mensagem é enviada a partir desta tela. Somente contatos com comunicação AUTORIZADA poderão receber mensagens.</AlertBox>}
    </div>
  );
}

type Run = (fn: () => Promise<void>, ok: string) => Promise<void>;
type Cap = (c: string) => boolean;

function Summary({ d, ep, cap, run, reload }: { d: Data; ep: Data['episodes'][number] | null; cap: Cap; run: Run; reload: () => void }) {
  const p = d.patient!;
  const [closing, setClosing] = useState(false);
  const [reason, setReason] = useState(''); const [notes, setNotes] = useState('');
  const [quick, setQuick] = useState(false);
  const lastEvents = d.events.slice(0, 5);
  return (
    <div className="grid grid-2">
      <section className="card stack-sm">
        <h2>Acompanhamento</h2>
        {ep ? (<>
          <div className="row"><Badge tone={EPISODE_STATUS[ep.status].tone}>{EPISODE_STATUS[ep.status].label}</Badge><span className="muted small">desde {fmtDate(ep.included_at)}</span></div>
          {ep.inclusion_reason && <p className="small">{ep.inclusion_reason}</p>}
          <div className="kv"><span>Frequência médica</span><b>{ep.visit_frequency ? VISIT_FREQUENCY[ep.visit_frequency] ?? ep.visit_frequency : 'não definida'}</b></div>
          <div className="kv"><span>Elegibilidade</span><b>{ep.eligibility ? <Badge tone={ELIGIBILITY[ep.eligibility]?.tone ?? 'b-neutral'}>{ELIGIBILITY[ep.eligibility]?.label ?? ep.eligibility}</Badge> : 'não registrada'}</b></div>
          {ep.eligibility_by_name && <p className="muted small">Elegibilidade registrada por {ep.eligibility_by_name}{ep.eligibility_at ? ` · ${fmtDateTime(ep.eligibility_at)}` : ''}{ep.eligibility_notes ? ` · ${ep.eligibility_notes}` : ''}</p>}
          <div className="kv"><span>Situação assistencial</span><b>{ep.assistance_status ? <Badge tone={ASSISTANCE_STATUS[ep.assistance_status]?.tone ?? 'b-neutral'}>{ASSISTANCE_STATUS[ep.assistance_status]?.label ?? ep.assistance_status}</Badge> : 'não informada'}</b></div>
          <div className="kv"><span>Situação do acompanhamento</span><b>{ep.care_situation ? <Badge tone={CARE_SITUATION[ep.care_situation]?.tone ?? 'b-neutral'}>{CARE_SITUATION[ep.care_situation]?.label ?? ep.care_situation}</Badge> : 'não informada'}</b></div>
          <div className="kv"><span>Médico de rota</span><b>{d.team.find((t) => t.active && t.role_label === 'MEDICO' && !t.is_reference)?.name ?? '—'}</b></div>
          <div className="kv"><span>Médico paliativista</span><b>{d.team.find((t) => t.active && t.role_label === 'MEDICO' && t.is_reference)?.name ?? '—'}</b></div>
          <div className="kv"><span>Última visita</span><b>{ep.last_visit_at ? fmtDate(ep.last_visit_at) : '—'}</b></div>
          <div className="kv"><span>Próxima visita</span><b>{ep.next_visit_at ? fmtDate(ep.next_visit_at) : 'sem data'}</b></div>
          {ep.referral_source && <div className="kv"><span>Quem indicou</span><b>{ep.referral_source}</b></div>}
          {ep.status !== 'ENCERRADO' && cap('care.edit') && (
            <div className="row">
              <button className="btn btn-secondary btn-sm" onClick={() => setQuick(true)}>Atualizar situação</button>
              {ep.status === 'ATIVO'
                ? <button className="btn btn-ghost btn-sm" onClick={() => void run(() => updateEpisode(ep.id, { status: 'SUSPENSO' }), 'Acompanhamento suspenso.')}>Suspender</button>
                : <button className="btn btn-ghost btn-sm" onClick={() => void run(() => updateEpisode(ep.id, { status: 'ATIVO' }), 'Acompanhamento reativado.')}>Reativar</button>}
              {cap('care.archive') && <button className="btn btn-ghost btn-sm" onClick={() => setClosing(true)}>Encerrar acompanhamento</button>}
            </div>
          )}
          {quick && <EpisodeQuickEdit ep={ep} patientName={p.full_name} onClose={() => setQuick(false)} onDone={() => { setQuick(false); reload(); }} />}
          <PatientVisits patientId={p.id} canEdit={ep.status !== 'ENCERRADO' && cap('care.edit')} onChanged={reload} />
          {ep.status === 'ENCERRADO' && <p className="small">Encerrado em {fmtDate(ep.closed_at)} · {CLOSURE_REASONS[ep.closure_reason ?? ''] ?? ep.closure_reason}</p>}
        </>) : <p className="muted">Sem acompanhamento registrado.</p>}
      </section>
      <section className="card stack-sm">
        <h2>Dados cadastrais</h2>
        <div className="kv"><span>Nascimento</span><b>{p.birth_date ? fmtDate(p.birth_date) : '—'}</b></div>
        <div className="kv"><span>Nº de atendimento</span><b>{p.external_id ?? '—'}</b></div>
        <div className="kv"><span>Modalidade</span><b>{(p.care_modality as string) ?? '—'}</b></div>
        <div className="kv"><span>Endereço</span><b>{[p.address_raw, p.neighborhood, p.city, p.state].filter(Boolean).join(' · ') || '—'}</b></div>
        <div className="kv"><span>Equipe de referência</span><b>{d.team.filter((t) => t.active && t.is_reference).map((t) => t.name).join(', ') || '—'}</b></div>
        <div className="kv"><span>Familiar principal</span><b>{d.contacts.find((c) => c.is_primary)?.name ?? '—'}</b></div>
      </section>
      <section className="card stack-sm" style={{ gridColumn: '1 / -1' }}>
        <h2>Últimos registros</h2>
        {lastEvents.length === 0 ? <p className="muted">Nenhum registro.</p> : <ul className="timeline">{lastEvents.map((e) => <li key={e.id}><b>{e.title}</b> <span className="muted small">· {EVENT_CATEGORY[e.category]} · {fmtDateTime(e.occurred_at)}</span></li>)}</ul>}
      </section>
      {closing && ep && (
        <Modal title="Encerrar acompanhamento" onClose={() => setClosing(false)} footer={<>
          <button className="btn btn-ghost" onClick={() => setClosing(false)}>Voltar</button>
          <button className="btn btn-danger" disabled={!reason} onClick={() => void run(() => closeEpisode(ep.id, reason, notes), 'Acompanhamento encerrado.').then(() => setClosing(false))}>Encerrar</button>
        </>}>
          <SelectInput label="Motivo" required value={reason} onChange={setReason} options={Object.entries(CLOSURE_REASONS).map(([value, label]) => ({ value, label }))} />
          <TextArea label="Observações" value={notes} onChange={setNotes} maxLength={1000} />
          <p className="muted small">O encerramento fica registrado na linha do tempo. O histórico do paciente é preservado.</p>
        </Modal>
      )}
    </div>
  );
}

function Timeline({ d, cap, run }: { d: Data; cap: Cap; run: Run }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ category: 'ANOTACAO', title: '', description: '', occurred_at: '', clinical: false, corrects_id: '' });
  const [cat, setCat] = useState<string | null>(null);
  const list = cat ? d.events.filter((e) => e.category === cat) : d.events;
  const [vals, setVals] = useState<Awaited<ReturnType<typeof loadValidations>>>(new Map());
  const [vkey, setVkey] = useState(0);
  useEffect(() => { void loadValidations(d.events.filter((e) => e.clinical).map((e) => e.id)).then(setVals).catch(() => {}); }, [d.events, vkey]);
  const save = () => run(() => addEvent({
    patient_id: d.patient!.id, category: f.corrects_id ? 'CORRECAO' : f.category, title: f.title.trim(), description: f.description.trim() || null,
    occurred_at: f.occurred_at ? new Date(f.occurred_at).toISOString() : undefined, clinical: f.clinical, corrects_id: f.corrects_id || null,
  }), 'Registro incluído na linha do tempo.').then(() => { setOpen(false); setF({ category: 'ANOTACAO', title: '', description: '', occurred_at: '', clinical: false, corrects_id: '' }); });
  return (
    <section className="card stack">
      <div className="card-head">
        <div><h2>Linha do tempo</h2><p>Registros não são editados nem apagados: para corrigir, crie um registro de correção.</p></div>
        {cap('care.create') && <button className="btn btn-primary" onClick={() => setOpen(true)}>Novo registro</button>}
      </div>
      <div className="chips">
        <button className="chip" aria-pressed={!cat} onClick={() => setCat(null)}>Todos</button>
        {[...new Set(d.events.map((e) => e.category))].map((c) => <button key={c} className="chip" aria-pressed={cat === c} onClick={() => setCat(c)}>{EVENT_CATEGORY[c]}</button>)}
      </div>
      {list.length === 0 ? <EmptyState icon="history" title="Nenhum registro" /> : (
        <ul className="timeline">
          {list.map((e) => (
            <li key={e.id} className={e.clinical ? 'ev-clinical' : undefined}>
              <div className="row-between"><b>{e.title}</b><span className="muted small">{fmtDateTime(e.occurred_at)}</span></div>
              <div className="row"><Badge tone="b-neutral" dot={false}>{EVENT_CATEGORY[e.category]}</Badge>{e.clinical && <Badge tone="b-info" dot={false}>Registro clínico</Badge>}{e.corrects_id && <Badge tone="b-warn" dot={false}>Corrige registro anterior</Badge>}{e.source === 'BLOCO_INTELIGENTE' && <Badge tone="b-neutral" dot={false}>Bloco inteligente</Badge>}{e.source === 'SINCRONIZACAO' && <Badge tone="b-neutral" dot={false}>Planilha</Badge>}<span className="muted small">por {e.author_name ?? 'Sistema'}</span></div>
              {e.clinical && (vals.get(e.id)
                ? <div className="small"><Badge tone="b-ok" dot={false}>Validado</Badge> <span className="muted">por {vals.get(e.id)!.validated_name ?? '—'} em {fmtDateTime(vals.get(e.id)!.validated_at)}</span></div>
                : <div className="small row"><Badge tone="b-warn" dot={false}>Aguardando validação profissional</Badge>{cap('care.validate_clinical') && <button className="btn btn-secondary btn-sm" onClick={() => void run(() => validateEvent(e.id), 'Registro validado.').then(() => setVkey((k) => k + 1))}>Validar registro</button>}</div>)}
              {e.description && <p className="small" style={{ whiteSpace: 'pre-wrap' }}>{e.description}</p>}
              {e.original_text && <details className="small"><summary>Texto original colado</summary><pre style={{ whiteSpace: 'pre-wrap' }}>{e.original_text}</pre></details>}
              {cap('care.create') && <button className="btn btn-ghost btn-sm" onClick={() => { setF((x) => ({ ...x, corrects_id: e.id, title: `Correção: ${e.title}`.slice(0, 200) })); setOpen(true); }}>Registrar correção</button>}
            </li>
          ))}
        </ul>
      )}
      {open && (
        <Modal title={f.corrects_id ? 'Registrar correção' : 'Novo registro'} onClose={() => setOpen(false)} footer={<>
          <button className="btn btn-ghost" onClick={() => setOpen(false)}>Cancelar</button>
          <button className="btn btn-primary" disabled={f.title.trim().length < 2} onClick={() => void save()}>Salvar</button>
        </>}>
          {!f.corrects_id && <SelectInput label="Categoria" required value={f.category} onChange={(v) => setF((x) => ({ ...x, category: v || 'ANOTACAO', clinical: CLINICAL_BY_DEFAULT.has(v) && cap('care.view_clinical') }))}
            options={Object.entries(EVENT_CATEGORY).filter(([k]) => !['INCLUSAO', 'ENCERRAMENTO', 'CORRECAO'].includes(k)).map(([value, label]) => ({ value, label }))} />}
          <TextInput label="Título" required value={f.title} onChange={(v) => setF((x) => ({ ...x, title: v }))} maxLength={200} />
          <TextArea label="Descrição" rows={5} value={f.description} onChange={(v) => setF((x) => ({ ...x, description: v }))} maxLength={8000} />
          <TextInput label="Quando aconteceu (se diferente de agora)" type="datetime-local" value={f.occurred_at} onChange={(v) => setF((x) => ({ ...x, occurred_at: v }))} />
          {cap('care.view_clinical') && <label className="row"><input type="checkbox" checked={f.clinical} onChange={(e) => setF((x) => ({ ...x, clinical: e.target.checked }))} /> Registro clínico (visível apenas a perfis com acesso clínico)</label>}
        </Modal>
      )}
    </section>
  );
}

function CarePlan({ ep, cap, run }: { ep: Data['episodes'][number] | null; cap: Cap; run: Run }) {
  const [goals, setGoals] = useState(ep?.care_goals ?? '');
  if (!ep) return <EmptyState title="Sem acompanhamento" />;
  return (
    <section className="card stack">
      <div><h2>Plano individualizado de cuidado</h2><p className="muted small">Objetivos do cuidado definidos pela equipe e validados pela coordenação médica ou assistencial. O sistema não sugere condutas.</p></div>
      {ep.goals_validated_at && <AlertBox kind="success" title="Objetivos validados">por {ep.goals_validated_name} em {fmtDateTime(ep.goals_validated_at)}</AlertBox>}
      {cap('care.validate_clinical') ? (<>
        <TextArea label="Objetivos do cuidado" rows={8} value={goals} onChange={setGoals} maxLength={4000} />
        <div><button className="btn btn-primary" disabled={goals === (ep.care_goals ?? '')} onClick={() => void run(() => updateEpisode(ep.id, { care_goals: goals || null }), 'Objetivos registrados e validados.')}>Salvar e validar</button></div>
      </>) : <div className="card flat" style={{ whiteSpace: 'pre-wrap' }}>{ep.care_goals || 'Ainda não registrados.'}</div>}
    </section>
  );
}

function Team({ d, cap, run }: { d: Data; cap: Cap; run: Run }) {
  const [open, setOpen] = useState(false);
  const [staff, setStaff] = useState<{ id: string; full_name: string }[]>([]);
  const [f, setF] = useState({ user_id: '', name: '', role_label: '', is_reference: false });
  useEffect(() => { if (open) void loadStaff().then(setStaff); }, [open]);
  return (
    <section className="card stack">
      <div className="card-head"><div><h2>Equipe assistencial</h2><p>Profissionais vinculados com acesso ao sistema passam a ver este paciente.</p></div>
        {cap('care.manage_team') && <button className="btn btn-primary" onClick={() => setOpen(true)}>Vincular profissional</button>}</div>
      {d.team.length === 0 ? <EmptyState icon="users" title="Nenhum profissional vinculado" /> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>Nome</th><th>Função</th><th>Referência</th><th>Usa o sistema</th><th></th></tr></thead><tbody>
          {d.team.map((t) => (
            <tr key={t.id} style={{ opacity: t.active ? 1 : 0.55 }}>
              <td>{t.name}</td><td>{TEAM_ROLES[t.role_label]}</td><td>{t.is_reference ? 'Sim' : '—'}</td><td>{t.user_id ? 'Sim' : 'Não'}</td>
              <td>{cap('care.manage_team') && <button className="btn btn-ghost btn-sm" onClick={() => void run(() => setTeamMemberActive(t.id, !t.active), t.active ? 'Vínculo desativado.' : 'Vínculo reativado.')}>{t.active ? 'Desvincular' : 'Reativar'}</button>}</td>
            </tr>))}
        </tbody></table></div>
      )}
      {open && (
        <Modal title="Vincular profissional" onClose={() => setOpen(false)} footer={<>
          <button className="btn btn-ghost" onClick={() => setOpen(false)}>Cancelar</button>
          <button className="btn btn-primary" disabled={!f.role_label || (!f.user_id && f.name.trim().length < 2)} onClick={() => void run(() => addTeamMember({
            patient_id: d.patient!.id, user_id: f.user_id || null, name: f.user_id ? staff.find((s) => s.id === f.user_id)!.full_name : f.name.trim(), role_label: f.role_label, is_reference: f.is_reference,
          }), 'Profissional vinculado.').then(() => setOpen(false))}>Vincular</button>
        </>}>
          <SelectInput label="Usuário do sistema" value={f.user_id} onChange={(v) => setF((x) => ({ ...x, user_id: v }))} placeholder="Não usa o sistema (informar nome)" options={staff.map((s) => ({ value: s.id, label: s.full_name }))} />
          {!f.user_id && <TextInput label="Nome do profissional" value={f.name} onChange={(v) => setF((x) => ({ ...x, name: v }))} maxLength={150} />}
          <SelectInput label="Função" required value={f.role_label} onChange={(v) => setF((x) => ({ ...x, role_label: v }))} options={Object.entries(TEAM_ROLES).map(([value, label]) => ({ value, label }))} />
          <label className="row"><input type="checkbox" checked={f.is_reference} onChange={(e) => setF((x) => ({ ...x, is_reference: e.target.checked }))} /> Profissional de referência</label>
        </Modal>
      )}
    </section>
  );
}

function Family({ d, cap, run }: { d: Data; cap: Cap; run: Run }) {
  const [edit, setEdit] = useState<Partial<CareContact> | null>(null);
  const save = () => run(() => saveContact({ ...edit!, patient_id: d.patient!.id }), 'Contato salvo.').then(() => setEdit(null));
  return (
    <section className="card stack">
      <div className="card-head"><div><h2>Família e rede de apoio</h2><p>Mensagens só podem ser enviadas a contatos com comunicação AUTORIZADA. A revogação vale imediatamente.</p></div>
        {cap('care.edit') && <button className="btn btn-primary" onClick={() => setEdit({ consent_status: 'PENDENTE', preferred_channel: 'WHATSAPP' })}>Adicionar contato</button>}</div>
      {d.contacts.length === 0 ? <EmptyState icon="users" title="Nenhum contato cadastrado" /> : (
        <div className="req-cards">{d.contacts.map((c) => (
          <div key={c.id} className="req-card stack-sm">
            <div className="row-between"><b>{c.name}{c.is_primary && ' · principal'}</b><Badge tone={CONSENT[c.consent_status].tone}>{CONSENT[c.consent_status].label}</Badge></div>
            <span className="muted small">{[c.relationship, formatPhone(c.whatsapp || c.phone), c.best_times].filter(Boolean).join(' · ')}</span>
            {c.consent_status === 'AUTORIZADO' && <span className="small">Autorizado em {fmtDateTime(c.consent_at)} · {c.consent_source}</span>}
            {c.consent_status === 'REVOGADO' && <span className="small">Revogado em {fmtDateTime(c.revoked_at)}</span>}
            {cap('care.edit') && <div><button className="btn btn-ghost btn-sm" onClick={() => setEdit(c)}>Editar</button></div>}
          </div>))}</div>
      )}
      {edit && (
        <Modal title={edit.id ? 'Editar contato' : 'Novo contato'} onClose={() => setEdit(null)} footer={<>
          <button className="btn btn-ghost" onClick={() => setEdit(null)}>Cancelar</button>
          <button className="btn btn-primary" disabled={(edit.name ?? '').trim().length < 2} onClick={() => void save()}>Salvar</button>
        </>}>
          <TextInput label="Nome" required value={edit.name} onChange={(v) => setEdit((x) => ({ ...x, name: v }))} maxLength={150} />
          <div className="grid grid-2">
            <TextInput label="Parentesco / vínculo" value={edit.relationship} onChange={(v) => setEdit((x) => ({ ...x, relationship: v }))} maxLength={60} />
            <TextInput label="WhatsApp" value={edit.whatsapp} onChange={(v) => setEdit((x) => ({ ...x, whatsapp: v }))} inputMode="tel" maxLength={30} />
            <TextInput label="Telefone" value={edit.phone} onChange={(v) => setEdit((x) => ({ ...x, phone: v }))} inputMode="tel" maxLength={30} />
            <TextInput label="Melhores horários" value={edit.best_times} onChange={(v) => setEdit((x) => ({ ...x, best_times: v }))} maxLength={120} />
          </div>
          <label className="row"><input type="checkbox" checked={!!edit.is_primary} onChange={(e) => setEdit((x) => ({ ...x, is_primary: e.target.checked }))} /> Familiar principal</label>
          <ChoiceChips label="Autorização de comunicação" value={edit.consent_status ?? 'PENDENTE'} allowClear={false}
            onChange={(v) => setEdit((x) => ({ ...x, consent_status: v ?? 'PENDENTE', consent_at: v === 'AUTORIZADO' ? x?.consent_at ?? null : x?.consent_at }))}
            options={[{ value: 'PENDENTE', label: 'Pendente' }, { value: 'AUTORIZADO', label: 'Autorizado' }, { value: 'REVOGADO', label: 'Revogado' }]} />
          {edit.consent_status === 'AUTORIZADO' && <TextInput label="Como a autorização foi obtida" required value={edit.consent_source} onChange={(v) => setEdit((x) => ({ ...x, consent_source: v }))} maxLength={200} placeholder="Ex.: termo assinado na visita de 10/12, registrado pela Enf. X" />}
        </Modal>
      )}
    </section>
  );
}

function PatientTasks({ d, cap, run }: { d: Data; cap: Cap; run: Run }) {
  const [edit, setEdit] = useState<Record<string, unknown> | null>(null);
  const today = todayISO();
  return (
    <section className="card stack">
      <div className="card-head"><h2>Pendências do paciente</h2>{cap('care.manage_tasks') && <button className="btn btn-primary" onClick={() => setEdit({ patient_id: d.patient!.id, category: 'ASSISTENCIAL', priority: 'MEDIA', status: 'PENDENTE' })}>Nova pendência</button>}</div>
      {d.tasks.length === 0 ? <EmptyState icon="check" title="Nenhuma pendência" /> : (
        <div className="stack-sm">{d.tasks.map((t) => (
          <button key={t.id} className={`task-card${OPEN_TASK.includes(t.status) && t.due_date && t.due_date < today ? ' overdue' : ''}`} onClick={() => setEdit(t as unknown as Record<string, unknown>)}>
            <div className="row-between"><b>{t.title}</b><Badge tone={TASK_STATUS[t.status].tone}>{TASK_STATUS[t.status].label}</Badge></div>
            <span className="muted small">{TASK_CATEGORY[t.category]} · {t.assignee_name ?? 'sem responsável'} · {t.due_date ? `prazo ${fmtDate(t.due_date)}` : 'sem prazo'}</span>
          </button>))}</div>
      )}
      {edit && <TaskEditor task={edit} onClose={() => setEdit(null)} onSave={(t) => run(() => saveTask(t), 'Pendência salva.').then(() => setEdit(null))} lockPatient />}
    </section>
  );
}
