/**
 * CLASSIFICAÇÕES DE ATENDIMENTO — administração sem programar.
 * Categorias, motivos, subcategorias, detalhamentos, desfechos, motivos de encerramento sem ticket,
 * setores, prioridades, SLA, campos obrigatórios/condicionais, modelos de ticket, respostas rápidas e frases a evitar.
 * Opções já usadas não são apagadas (só desativadas): o histórico dos tickets é preservado.
 */
import { useMemo, useState } from 'react';
import { AlertBox, Badge, ChoiceChips, ConfirmDialog, EmptyState, Modal, PageHeader, PageLoading, SelectInput, Tabs, TextArea, TextInput, useToast } from '../../../core/components/ui';
import { Icon } from '../../../core/components/Icon';
import { friendlyError } from '../../../core/lib/errors';
import { useConnect } from '../ConnectProvider';
import {
  ALL_FIELDS, DEFAULT_TEMPLATE, EXTRA_FIELDS, FIELD_LABEL, KIND_LABEL, PRIORITY, SCRIPT_GROUP, TEMPLATE_VARS, childrenOf, renderTemplate,
  type ClassNode, type FieldKey, type NodeKind, type Phrase, type Priority,
} from '../domain/tabulation';
import {
  adminNodeActive, adminNodeDelete, adminNodeMove, adminNodeSave, adminPhraseSave, adminReplySave, adminSectorSave, type QuickReply,
} from '../services/tabulation';

type Tab = 'tree' | 'replies' | 'phrases' | 'sectors';
const CHILD_KINDS: Record<NodeKind, NodeKind[]> = {
  CATEGORIA: ['MOTIVO', 'DETALHAMENTO', 'DESFECHO'], MOTIVO: ['SUBCATEGORIA', 'DETALHAMENTO'], SUBCATEGORIA: ['DETALHAMENTO'],
  DETALHAMENTO: [], DESFECHO: [], SEM_TICKET: [],
};
const MODULES: Record<string, string> = {
  palliative_care: 'Acompanhamento Assistencial', urine_collection: 'Exames e Coletas', hospital_removals: 'Gestão de Remoções', materials: 'Gestão de Materiais', equipment: 'Gestão de Equipamentos',
};
const EXAMPLE_VARS: Record<string, string> = {
  solicitante: 'Maria (exemplo)', vinculo: 'filha', telefone: '(21) 90000-0000', paciente: 'Paciente Exemplo', canal: 'WhatsApp', data: '01/01/2027', hora: '10:00',
  categoria: 'Equipamentos', motivo: 'Troca', subcategoria: '', detalhamento: 'Concentrador', classificacao: 'Equipamentos › Troca › Concentrador',
  desfecho: 'Encaminhamento', atendente: 'Atendente Exemplo',
};

export default function ClassificationsPage() {
  const toast = useToast();
  const { catalog, catalogError, reloadCatalog } = useConnect();
  const [tab, setTab] = useState<Tab>('tree');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [edit, setEdit] = useState<Partial<ClassNode> & { kind: NodeKind } | null>(null);
  const [del, setDel] = useState<ClassNode | null>(null);
  const [busy, setBusy] = useState(false);
  const [showInactive, setShowInactive] = useState(true);

  if (catalogError) return <AlertBox kind="critical" title="Não foi possível carregar">{catalogError}</AlertBox>;
  if (!catalog) return <PageLoading />;
  const { nodes, sectors, replies, phrases } = catalog;
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try { await fn(); toast('success', ok); reloadCatalog(); return true; } catch (e) { toast('error', friendlyError(e)); return false; } finally { setBusy(false); }
  };
  const toggle = (id: string) => setExpanded((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const Row = ({ n, depth }: { n: ClassNode; depth: number }) => {
    const kids = CHILD_KINDS[n.kind].flatMap((k) => childrenOf(nodes, n.id, k, showInactive));
    const isOpen = expanded.has(n.id);
    const sector = sectors.find((s) => s.id === n.sector_id)?.name;
    return (
      <li>
        <div className={`cx-node${n.active ? '' : ' cx-inactive'}`} style={{ paddingLeft: depth * 18 }}>
          {kids.length > 0 || CHILD_KINDS[n.kind].length > 0
            ? <button className="icon-btn" aria-expanded={isOpen} aria-label={isOpen ? 'Recolher' : 'Expandir'} onClick={() => toggle(n.id)}><Icon name={isOpen ? 'chevron' : 'chevronRight'} size={16} /></button>
            : <span style={{ width: 28 }} />}
          <span className="cx-node-kind small muted">{KIND_LABEL[n.kind]}</span>
          <b>{n.label}</b>
          {!n.active && <Badge tone="b-missing">Inativa</Badge>}
          {n.needs_validation && <Badge tone="b-warn" title="Opção inicial criada pelo sistema; confirme ou ajuste">A validar</Badge>}
          {n.is_clinical && <Badge tone="b-info">Clínica</Badge>}
          {sector && <Badge tone="b-neutral">{sector}</Badge>}
          {n.priority && <Badge tone={PRIORITY[n.priority].tone}>{PRIORITY[n.priority].label}</Badge>}
          {n.sla_minutes && <Badge tone="b-neutral">SLA {n.sla_minutes} min</Badge>}
          {n.required_fields.length > 0 && <span className="small muted" title="Campos obrigatórios">obrig.: {n.required_fields.map((f) => FIELD_LABEL[f]).join(', ')}</span>}
          {n.template && <Badge tone="b-neutral">Modelo próprio</Badge>}
          <span className="cx-node-actions">
            <button className="icon-btn" aria-label="Subir" disabled={busy} onClick={() => void run(() => adminNodeMove(n.id, -1), 'Ordem atualizada.')}>↑</button>
            <button className="icon-btn" aria-label="Descer" disabled={busy} onClick={() => void run(() => adminNodeMove(n.id, 1), 'Ordem atualizada.')}>↓</button>
            <button className="btn btn-ghost btn-sm" onClick={() => setEdit({ ...n })}><Icon name="edit" size={14} /> Editar</button>
            <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void run(() => adminNodeActive(n.id, !n.active), n.active ? 'Desativada (o histórico é mantido).' : 'Ativada.')}>{n.active ? 'Desativar' : 'Ativar'}</button>
            <button className="icon-btn" aria-label="Excluir" onClick={() => setDel(n)}><Icon name="trash" size={14} /></button>
          </span>
        </div>
        {isOpen && <>
          <ul className="cx-tree">{kids.map((k) => <Row key={k.id} n={k} depth={depth + 1} />)}</ul>
          <div className="row" style={{ paddingLeft: (depth + 1) * 18 + 28 }}>
            {CHILD_KINDS[n.kind].map((k) => (
              <button key={k} className="btn btn-ghost btn-sm" onClick={() => setEdit({ kind: k, parent_id: n.id, required_fields: [], extra_fields: [] })}>
                <Icon name="plus" size={14} /> {KIND_LABEL[k]}
              </button>
            ))}
          </div>
        </>}
      </li>
    );
  };

  return (
    <div className="stack">
      <PageHeader title="Classificações de atendimento" subtitle="Ajuste categorias, motivos, detalhamentos, setores, SLA, campos e modelos sem alterar o código." />
      <Tabs value={tab} onChange={setTab} tabs={[
        { value: 'tree', label: 'Classificações' }, { value: 'replies', label: 'Respostas rápidas (scripts)' },
        { value: 'phrases', label: 'Frases a evitar' }, { value: 'sectors', label: 'Setores' },
      ]} />

      {tab === 'tree' && <>
        <AlertBox kind="info">
          Estrutura: <b>Categoria → Motivo → Subcategoria (opcional) → Detalhamento</b>. Detalhamentos criados na categoria valem para todos os motivos.
          Itens marcados <b>“A validar”</b> foram criados como ponto de partida e precisam da confirmação da coordenação — principalmente os grupos clínicos.
          Opções já usadas em tickets não podem ser apagadas: desative-as e o histórico continua igual.
        </AlertBox>
        <div className="row-between">
          <label className="row small"><input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Mostrar inativas</label>
          <div className="row">
            <button className="btn btn-ghost btn-sm" onClick={() => setExpanded(new Set(nodes.map((n) => n.id)))}>Expandir tudo</button>
            <button className="btn btn-ghost btn-sm" onClick={() => setExpanded(new Set())}>Recolher tudo</button>
            <button className="btn btn-primary btn-sm" onClick={() => setEdit({ kind: 'CATEGORIA', parent_id: null, required_fields: [], extra_fields: [] })}><Icon name="plus" size={14} /> Nova categoria</button>
          </div>
        </div>
        <section className="card"><ul className="cx-tree">{childrenOf(nodes, null, 'CATEGORIA', showInactive).map((n) => <Row key={n.id} n={n} depth={0} />)}</ul></section>
        <section className="card stack-sm">
          <div className="row-between"><h3>Desfechos gerais (valem para todas as categorias)</h3>
            <button className="btn btn-ghost btn-sm" onClick={() => setEdit({ kind: 'DESFECHO', parent_id: null, required_fields: [], extra_fields: [] })}><Icon name="plus" size={14} /> Desfecho</button></div>
          <ul className="cx-tree">{childrenOf(nodes, null, 'DESFECHO', showInactive).map((n) => <Row key={n.id} n={n} depth={0} />)}</ul>
        </section>
        <section className="card stack-sm">
          <div className="row-between"><h3>Motivos de encerramento sem ticket</h3>
            <button className="btn btn-ghost btn-sm" onClick={() => setEdit({ kind: 'SEM_TICKET', parent_id: null, required_fields: [], extra_fields: [] })}><Icon name="plus" size={14} /> Motivo</button></div>
          <ul className="cx-tree">{childrenOf(nodes, null, 'SEM_TICKET', showInactive).map((n) => <Row key={n.id} n={n} depth={0} />)}</ul>
        </section>
      </>}

      {tab === 'replies' && <RepliesTab replies={replies} nodes={nodes} onSaved={reloadCatalog} />}
      {tab === 'phrases' && <PhrasesTab phrases={phrases} onSaved={reloadCatalog} />}
      {tab === 'sectors' && <SectorsTab sectors={sectors} onSaved={reloadCatalog} />}

      {edit && <NodeModal node={edit} sectors={sectors} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reloadCatalog(); }} />}
      {del && (
        <ConfirmDialog title={`Excluir “${del.label}”?`} danger confirmLabel="Excluir" busy={busy}
          message="Só é possível excluir uma opção que nunca foi usada e não tem opções abaixo dela. Caso contrário, desative."
          onCancel={() => setDel(null)} onConfirm={() => void run(() => adminNodeDelete(del.id), 'Excluída.').then(() => setDel(null))} />
      )}
    </div>
  );
}

function NodeModal({ node, sectors, onClose, onSaved }: {
  node: Partial<ClassNode> & { kind: NodeKind }; sectors: { id: string; name: string; active: boolean }[]; onClose: () => void; onSaved: () => void;
}) {
  const toast = useToast();
  const [n, setN] = useState(node);
  const [busy, setBusy] = useState(false);
  const [newSector, setNewSector] = useState('');
  const full = ['CATEGORIA', 'MOTIVO', 'SUBCATEGORIA', 'DETALHAMENTO'].includes(n.kind);
  const req = new Set(n.required_fields ?? []);
  const extra = new Set(n.extra_fields ?? []);
  const flip = (k: 'required_fields' | 'extra_fields', f: FieldKey) => {
    const s = new Set(n[k] ?? []); if (s.has(f)) s.delete(f); else s.add(f);
    setN({ ...n, [k]: [...s] });
  };
  const preview = useMemo(() => renderTemplate(n.template || DEFAULT_TEMPLATE, EXAMPLE_VARS), [n.template]);
  const save = async () => {
    if (!n.label || n.label.trim().length < 2) { toast('error', 'Informe o nome.'); return; }
    setBusy(true);
    try {
      let sectorId = n.sector_id ?? null;
      if (newSector.trim().length >= 2) sectorId = await adminSectorSave(newSector.trim());
      await adminNodeSave({ ...n, sector_id: sectorId, needs_validation: false });
      toast('success', 'Salvo.'); onSaved();
    } catch (e) { toast('error', friendlyError(e)); } finally { setBusy(false); }
  };
  return (
    <Modal wide title={`${n.id ? 'Editar' : 'Nova'} ${KIND_LABEL[n.kind].toLowerCase()}`} onClose={onClose} footer={<>
      <button className="btn btn-ghost" onClick={onClose}>Voltar</button>
      <button className="btn btn-primary" disabled={busy} onClick={() => void save()}>{busy ? 'Salvando…' : n.needs_validation ? 'Salvar e marcar como validada' : 'Salvar'}</button>
    </>}>
      <TextInput label="Nome exibido" required value={n.label ?? ''} maxLength={120} onChange={(v) => setN({ ...n, label: v })}
        hint={n.id ? 'Renomear não altera tickets antigos: eles guardam o nome usado na época.' : undefined} />
      <TextInput label="Descrição / orientação (opcional)" value={n.description ?? ''} maxLength={500} onChange={(v) => setN({ ...n, description: v })} />
      {full && <>
        <div className="grid-2">
          <SelectInput label="Setor responsável" value={n.sector_id ?? ''} placeholder="Herdar do nível acima / não definido"
            options={sectors.filter((s) => s.active).map((s) => ({ value: s.id, label: s.name }))} onChange={(v) => setN({ ...n, sector_id: v || null })} />
          <TextInput label="…ou criar novo setor" value={newSector} maxLength={80} onChange={setNewSector} placeholder="Ex.: Logística de equipamentos" />
        </div>
        <ChoiceChips label="Prioridade" value={n.priority ?? null} onChange={(v) => setN({ ...n, priority: v as Priority | null })}
          options={(Object.keys(PRIORITY) as Priority[]).map((p) => ({ value: p, label: PRIORITY[p].label }))} hint="Vazio = herda do nível acima (padrão Média)." />
        <TextInput label="SLA (minutos para resolver)" type="number" value={n.sla_minutes ?? ''} min="1" max="43200"
          onChange={(v) => setN({ ...n, sla_minutes: v ? Number(v) : null })} hint="Vazio = sem SLA. Ex.: 60 = 1 hora; 1440 = 1 dia." />
        <fieldset className="cx-fieldset">
          <legend>Campos obrigatórios</legend>
          <div className="chips">{ALL_FIELDS.map((f) => <button key={f} type="button" className="chip chip-sm" aria-pressed={req.has(f)} onClick={() => flip('required_fields', f)}>{FIELD_LABEL[f]}</button>)}</div>
        </fieldset>
        <fieldset className="cx-fieldset">
          <legend>Campos condicionais (aparecem só nesta classificação)</legend>
          <div className="chips">{EXTRA_FIELDS.map((f) => <button key={f} type="button" className="chip chip-sm" aria-pressed={extra.has(f)} onClick={() => flip('extra_fields', f)}>{FIELD_LABEL[f]}</button>)}</div>
        </fieldset>
        {n.kind === 'CATEGORIA' && <>
          <SelectInput label="Módulo relacionado" value={n.linked_module ?? ''} placeholder="Nenhum"
            options={Object.entries(MODULES).map(([value, label]) => ({ value, label }))} onChange={(v) => setN({ ...n, linked_module: v || null })} />
          <label className="row small"><input type="checkbox" checked={!!n.is_clinical} onChange={(e) => setN({ ...n, is_clinical: e.target.checked })} /> Categoria clínica (indicadores clínicos; nunca gera conduta automática)</label>
        </>}
        <TextArea label="Modelo do texto do ticket (opcional)" value={n.template ?? ''} rows={6} maxLength={2000} onChange={(v) => setN({ ...n, template: v || null })}
          hint="Vazio = modelo padrão. Use {variável}. Trechos separados por “ · ” somem quando o dado não foi preenchido (o sistema nunca inventa)." />
        <details><summary className="small">Variáveis disponíveis</summary>
          <ul className="small">{Object.entries(TEMPLATE_VARS).map(([k, l]) => <li key={k}><code>{`{${k}}`}</code> — {l}</li>)}</ul></details>
        <div className="cx-desc"><span className="field-label">Prévia com dados de exemplo</span><pre className="cx-pre small">{preview}</pre></div>
      </>}
    </Modal>
  );
}

function RepliesTab({ replies, nodes, onSaved }: { replies: QuickReply[]; nodes: ClassNode[]; onSaved: () => void }) {
  const toast = useToast();
  const [edit, setEdit] = useState<Partial<QuickReply> | null>(null);
  const save = async () => {
    if (!edit?.title || !edit.body || !edit.script_group) { toast('error', 'Preencha grupo, título e texto.'); return; }
    try { await adminReplySave(edit); toast('success', 'Resposta salva.'); setEdit(null); onSaved(); } catch (e) { toast('error', friendlyError(e)); }
  };
  return (
    <div className="stack">
      <AlertBox kind="info">Use {'{contato}'}, {'{atendente}'} e {'{protocolo}'}. Variável sem valor aparece entre colchetes para a pessoa completar antes de enviar. Textos marcados “modelo” devem ser substituídos pelos scripts oficiais.</AlertBox>
      <div><button className="btn btn-primary btn-sm" onClick={() => setEdit({ script_group: 'ACOLHIMENTO', active: true })}><Icon name="plus" size={14} /> Nova resposta</button></div>
      {replies.length === 0 && <EmptyState title="Nenhuma resposta rápida" />}
      {Object.entries(SCRIPT_GROUP).map(([g, gl]) => {
        const items = replies.filter((r) => r.script_group === g);
        return items.length ? (
          <section key={g} className="card stack-sm"><h3>{gl}</h3>
            {items.map((r) => (
              <div key={r.id} className={`row-between cx-node${r.active ? '' : ' cx-inactive'}`}>
                <div><b>{r.title}</b> {r.needs_validation && <Badge tone="b-warn">Modelo</Badge>}{!r.active && <Badge tone="b-missing">Inativa</Badge>}<div className="small muted">{r.body}</div></div>
                <button className="btn btn-ghost btn-sm" onClick={() => setEdit(r)}><Icon name="edit" size={14} /> Editar</button>
              </div>
            ))}
          </section>
        ) : null;
      })}
      {edit && (
        <Modal title={edit.id ? 'Editar resposta rápida' : 'Nova resposta rápida'} onClose={() => setEdit(null)} footer={<>
          <button className="btn btn-ghost" onClick={() => setEdit(null)}>Voltar</button><button className="btn btn-primary" onClick={() => void save()}>Salvar</button></>}>
          <SelectInput label="Grupo" required value={edit.script_group} options={Object.entries(SCRIPT_GROUP).map(([value, label]) => ({ value, label }))} onChange={(v) => setEdit({ ...edit, script_group: v })} />
          {edit.script_group === 'CATEGORIA' && <SelectInput label="Categoria" value={edit.category_id ?? ''} options={childrenOf(nodes, null, 'CATEGORIA').map((n) => ({ value: n.id, label: n.label }))} onChange={(v) => setEdit({ ...edit, category_id: v || null })} />}
          <TextInput label="Título" required value={edit.title ?? ''} maxLength={80} onChange={(v) => setEdit({ ...edit, title: v })} />
          <TextArea label="Texto" required value={edit.body ?? ''} maxLength={1500} rows={4} onChange={(v) => setEdit({ ...edit, body: v })} />
          <label className="row small"><input type="checkbox" checked={edit.active !== false} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Ativa</label>
        </Modal>
      )}
    </div>
  );
}

function PhrasesTab({ phrases, onSaved }: { phrases: Phrase[]; onSaved: () => void }) {
  const toast = useToast();
  const [edit, setEdit] = useState<Partial<Phrase> | null>(null);
  const save = async () => {
    if (!edit?.phrase || edit.phrase.trim().length < 2) { toast('error', 'Informe a frase.'); return; }
    try { await adminPhraseSave(edit); toast('success', 'Frase salva.'); setEdit(null); onSaved(); } catch (e) { toast('error', friendlyError(e)); }
  };
  return (
    <div className="stack">
      <AlertBox kind="info">Antes de enviar, o sistema avisa se a resposta contém uma destas expressões (sem diferenciar acentos e maiúsculas). É uma regra simples, não uma avaliação de qualidade por inteligência artificial.</AlertBox>
      <div><button className="btn btn-primary btn-sm" onClick={() => setEdit({ active: true })}><Icon name="plus" size={14} /> Nova frase</button></div>
      <section className="card stack-sm">
        {phrases.map((p) => (
          <div key={p.id} className={`row-between cx-node${p.active ? '' : ' cx-inactive'}`}>
            <div><b>“{p.phrase}”</b>{!p.active && <Badge tone="b-missing">Inativa</Badge>}{p.suggestion && <div className="small muted">Sugestão: {p.suggestion}</div>}</div>
            <button className="btn btn-ghost btn-sm" onClick={() => setEdit(p)}><Icon name="edit" size={14} /> Editar</button>
          </div>
        ))}
      </section>
      {edit && (
        <Modal title={edit.id ? 'Editar frase' : 'Nova frase a evitar'} onClose={() => setEdit(null)} footer={<>
          <button className="btn btn-ghost" onClick={() => setEdit(null)}>Voltar</button><button className="btn btn-primary" onClick={() => void save()}>Salvar</button></>}>
          <TextInput label="Frase ou expressão" required value={edit.phrase ?? ''} maxLength={120} onChange={(v) => setEdit({ ...edit, phrase: v })} />
          <TextInput label="Sugestão de alternativa" value={edit.suggestion ?? ''} maxLength={300} onChange={(v) => setEdit({ ...edit, suggestion: v })} />
          <label className="row small"><input type="checkbox" checked={edit.active !== false} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Ativa</label>
        </Modal>
      )}
    </div>
  );
}

function SectorsTab({ sectors, onSaved }: { sectors: { id: string; name: string; active: boolean }[]; onSaved: () => void }) {
  const toast = useToast();
  const [name, setName] = useState('');
  return (
    <div className="stack">
      <AlertBox kind="info">Os setores são os mesmos do restante do CIA Experience. Aqui é possível incluir novos setores responsáveis.</AlertBox>
      <section className="card stack-sm">
        {sectors.map((s) => <div key={s.id} className="cx-node">{s.name}{!s.active && <Badge tone="b-missing">Inativo</Badge>}</div>)}
      </section>
      <div className="row">
        <input className="input" style={{ maxWidth: 320 }} placeholder="Nome do novo setor" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} aria-label="Nome do novo setor" />
        <button className="btn btn-primary" disabled={name.trim().length < 2} onClick={() => void adminSectorSave(name.trim()).then(() => { toast('success', 'Setor incluído.'); setName(''); onSaved(); }).catch((e) => toast('error', friendlyError(e)))}>Incluir setor</button>
      </div>
    </div>
  );
}
