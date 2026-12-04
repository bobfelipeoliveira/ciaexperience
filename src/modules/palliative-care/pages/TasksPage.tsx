import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Badge, EmptyState, ErrorBox, Modal, PageHeader, PageLoading, SelectInput, TextArea, TextInput, useToast } from '../../../core/components/ui';
import { friendlyError } from '../../../core/lib/errors';
import { fmtDate, fmtDateTime, todayISO } from '../../../core/lib/dates';
import { normalize } from '../../../core/lib/text';
import { useAuth } from '../../../core/auth/AuthProvider';
import { addComment, loadComments, loadStaff, loadTasks, saveTask, type CareTask } from '../services/care';
import { OPEN_TASK, TASK_CATEGORY, TASK_PRIORITY, TASK_STATUS, type TaskStatus } from '../domain/labels';

type View = 'lista' | 'kanban' | 'minhas' | 'vencidas' | 'comissao';
const GROUPS: Record<string, string[]> = { assistencial: ['ASSISTENCIAL', 'AVALIACAO', 'VISITA'], administrativa: ['ADMINISTRATIVA', 'OPERADORA'] };

export default function TasksPage() {
  const { access, hasCap } = useAuth();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [rows, setRows] = useState<CareTask[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>(params.get('vencidas') ? 'vencidas' : params.get('minhas') ? 'minhas' : 'lista');
  const [q, setQ] = useState('');
  const [showDone, setShowDone] = useState(false);
  const [edit, setEdit] = useState<Record<string, unknown> | null>(null);
  const me = access?.profile?.id;
  const reload = useCallback(() => { loadTasks().then(setRows).catch((e) => setError(friendlyError(e))); }, []);
  useEffect(reload, [reload]);

  const today = todayISO();
  const list = useMemo(() => (rows ?? []).filter((t) => {
    const open = OPEN_TASK.includes(t.status);
    if (!showDone && !open && view !== 'kanban') return false;
    if (view === 'minhas' && t.assignee_id !== me) return false;
    if (view === 'vencidas' && !(open && t.due_date && t.due_date < today)) return false;
    if (view === 'comissao' && t.category !== 'COMISSAO') return false;
    const st = params.get('status'); if (st && t.status !== st) return false;
    const cat = params.get('categoria'); if (cat && t.category !== cat) return false;
    const g = params.get('grupo'); if (g && !GROUPS[g]?.includes(t.category)) return false;
    if (q && !normalize(`${t.title} ${t.patients?.full_name ?? ''} ${t.assignee_name ?? ''}`).includes(normalize(q))) return false;
    return true;
  }), [rows, view, me, today, params, q, showDone]);

  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!rows) return <PageLoading />;
  const canManage = hasCap('palliative_care', 'care.manage_tasks');
  const save = (t: Record<string, unknown>) => saveTask(t as Partial<CareTask>).then(() => { toast('success', 'Pendência salva.'); setEdit(null); reload(); }).catch((e) => toast('error', friendlyError(e)));
  const filterOn = [...params.keys()].length > 0;

  return (
    <div className="stack">
      <PageHeader title="Central de pendências" subtitle="Plano de ação do Programa · responsáveis, prazos e acompanhamento"
        actions={canManage && <button className="btn btn-primary" onClick={() => setEdit({ category: 'ASSISTENCIAL', priority: 'MEDIA', status: 'PENDENTE' })}>Nova pendência</button>} />
      <div className="toolbar">
        <div className="chips">
          {(['lista', 'kanban', 'minhas', 'vencidas', 'comissao'] as View[]).map((v) => (
            <button key={v} className="chip" aria-pressed={view === v} onClick={() => setView(v)}>{{ lista: 'Lista', kanban: 'Kanban', minhas: 'Minhas', vencidas: 'Vencidas', comissao: 'Comissão' }[v]}</button>
          ))}
        </div>
        <input className="input" style={{ maxWidth: 300 }} placeholder="Buscar pendência, paciente, responsável…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar pendências" />
        {view !== 'kanban' && <label className="row small"><input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Mostrar concluídas e canceladas</label>}
        {filterOn && <button className="btn btn-ghost btn-sm" onClick={() => setParams({})}>Limpar filtro do painel</button>}
      </div>

      {view === 'kanban' ? (
        <div className="kanban">
          {(Object.keys(TASK_STATUS) as TaskStatus[]).map((s) => {
            const col = list.filter((t) => t.status === s);
            return (
              <div key={s} className="kanban-col">
                <h4><span>{TASK_STATUS[s].label}</span><span>{col.length}</span></h4>
                {col.map((t) => <TaskCard key={t.id} t={t} today={today} onOpen={() => setEdit(t as unknown as Record<string, unknown>)} />)}
              </div>
            );
          })}
        </div>
      ) : list.length === 0 ? <EmptyState icon="check" title="Nenhuma pendência aqui" /> : (
        <div className="stack-sm">{list.map((t) => <TaskCard key={t.id} t={t} today={today} onOpen={() => setEdit(t as unknown as Record<string, unknown>)} />)}</div>
      )}
      {edit && <TaskEditor task={edit} onClose={() => setEdit(null)} onSave={save} />}
    </div>
  );
}

function TaskCard({ t, today, onOpen }: { t: CareTask; today: string; onOpen: () => void }) {
  const overdue = OPEN_TASK.includes(t.status) && !!t.due_date && t.due_date < today;
  return (
    <button className={`task-card${overdue ? ' overdue' : ''}`} onClick={onOpen}>
      <div className="row-between"><b>{t.title}</b><Badge tone={TASK_STATUS[t.status].tone}>{TASK_STATUS[t.status].label}</Badge></div>
      <span className="muted small">
        {t.patients?.full_name ? `${t.patients.full_name} · ` : ''}{TASK_CATEGORY[t.category]} · {t.assignee_name ?? 'sem responsável'} · {t.due_date ? `prazo ${fmtDate(t.due_date)}` : 'sem prazo'}
        {t.priority === 'ALTA' && ' · prioridade alta'}
      </span>
      {overdue && <span className="small" style={{ color: 'var(--crit-700)', fontWeight: 700 }}>Vencida</span>}
    </button>
  );
}

/** Formulário de pendência (usado na central e na ficha do paciente). */
export function TaskEditor({ task, onClose, onSave, lockPatient }: { task: Record<string, unknown>; onClose: () => void; onSave: (t: Record<string, unknown>) => Promise<void> | void; lockPatient?: boolean }) {
  const { hasCap } = useAuth();
  const [t, setT] = useState<Record<string, unknown>>(task);
  const [staff, setStaff] = useState<{ id: string; full_name: string }[]>([]);
  const [comments, setComments] = useState<Awaited<ReturnType<typeof loadComments>>>([]);
  const [body, setBody] = useState(''); const [mention, setMention] = useState('');
  const toast = useToast();
  const id = task.id as string | undefined;
  useEffect(() => { void loadStaff().then(setStaff); if (id) void loadComments(id).then(setComments).catch(() => {}); }, [id]);
  const canEdit = hasCap('palliative_care', 'care.manage_tasks');
  const s = (k: string) => (v: string) => setT((x) => ({ ...x, [k]: v || null }));
  const payload = () => {
    const { patients: _p, created_at: _c, updated_at: _u, created_by: _b, created_by_name: _n, completed_at: _ca, completed_by_name: _cn, assignee_name: _an, ...rest } = t;
    void _p; void _c; void _u; void _b; void _n; void _ca; void _cn; void _an;
    return rest;
  };
  return (
    <Modal wide title={id ? 'Pendência' : 'Nova pendência'} onClose={onClose} footer={canEdit ? <>
      <button className="btn btn-ghost" onClick={onClose}>Fechar</button>
      <button className="btn btn-primary" disabled={String(t.title ?? '').trim().length < 3} onClick={() => void onSave(payload())}>Salvar</button>
    </> : <button className="btn btn-ghost" onClick={onClose}>Fechar</button>}>
      {Boolean((task.patients as { full_name?: string } | undefined)?.full_name) && !lockPatient && <p className="small">Paciente: <Link to={`/care/pacientes/${task.patient_id as string}`}>{(task.patients as { full_name: string }).full_name}</Link></p>}
      <TextInput label="O que precisa ser feito" required value={t.title as string} onChange={s('title')} maxLength={200} />
      <TextArea label="Detalhes" value={t.description as string} onChange={s('description')} maxLength={4000} />
      <div className="grid grid-2">
        <SelectInput label="Status" value={t.status as string} onChange={(v) => setT((x) => ({ ...x, status: v || 'PENDENTE' }))} placeholder="Pendente" options={Object.entries(TASK_STATUS).map(([value, o]) => ({ value, label: o.label }))} />
        <SelectInput label="Categoria" value={t.category as string} onChange={(v) => setT((x) => ({ ...x, category: v || 'OUTRA' }))} options={Object.entries(TASK_CATEGORY).map(([value, label]) => ({ value, label }))} />
        <SelectInput label="Responsável" value={t.assignee_id as string} onChange={s('assignee_id')} placeholder="Sem responsável" options={staff.map((x) => ({ value: x.id, label: x.full_name }))} />
        <TextInput label="Prazo" type="date" value={t.due_date as string} onChange={s('due_date')} />
        <SelectInput label="Prioridade (definida pela equipe)" value={t.priority as string} onChange={(v) => setT((x) => ({ ...x, priority: v || 'MEDIA' }))} options={Object.entries(TASK_PRIORITY).map(([value, label]) => ({ value, label }))} />
      </div>
      {id && (
        <div className="stack-sm">
          <h3 className="section-title">Comentários</h3>
          {comments.length === 0 ? <p className="muted small">Nenhum comentário.</p> : comments.map((c) => <div key={c.id} className="small"><b>{c.author_name}</b> <span className="muted">{fmtDateTime(c.created_at)}</span><div style={{ whiteSpace: 'pre-wrap' }}>{c.body}</div></div>)}
          {canEdit && (<>
            <TextArea label="Novo comentário" value={body} onChange={setBody} maxLength={2000} rows={2} />
            <div className="row">
              <SelectInput label="Mencionar (opcional)" value={mention} onChange={setMention} placeholder="Ninguém" options={staff.map((x) => ({ value: x.id, label: x.full_name }))} />
              <button className="btn btn-secondary" disabled={!body.trim()} onClick={() => void addComment(id, body.trim(), mention ? [mention] : []).then(async () => { setBody(''); setMention(''); setComments(await loadComments(id)); }).catch((e) => toast('error', friendlyError(e)))}>Comentar</button>
            </div>
          </>)}
        </div>
      )}
    </Modal>
  );
}
