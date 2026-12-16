/** Formulário de UM ticket: seleção em cascata por botões (Categoria → Motivo → Subcategoria → Detalhamento). */
import { useEffect, useMemo, useState } from 'react';
import { AlertBox, ChoiceChips, SelectInput, TextArea, TextInput } from '../../../core/components/ui';
import { Icon } from '../../../core/components/Icon';
import {
  CALL_KIND, CHANNEL, DEFAULT_TEMPLATE, PRIORITY, SPECIALTY, STATUS, childrenOf, classificationPath, detailsFor, effectiveConfig,
  fmtDT, outcomesFor, renderTemplate, suggestedCallKind,
  type CallKind, type ClassNode, type Priority, type TicketDraft, type TicketStatus,
} from '../domain/tabulation';
import type { Sector, Ticket } from '../services/tabulation';
import { PastePanel, type PasteResult } from '../../../core/import/SmartImport';
import { requestParser } from '../domain/importers';

export interface EditorContext {
  nodes: ClassNode[];
  sectors: Sector[];
  team: { id: string; full_name: string }[];
  related: { id: string; label: string }[];      // outros tickets (mesmo atendimento/paciente) para "demanda relacionada"
  channel: string;
  atendente: string | null;
  createdAt?: string;
}

/** Monta as variáveis do modelo a partir do que já foi selecionado (nada é inventado). */
export function templateVars(ctx: EditorContext, d: TicketDraft): Record<string, string> {
  const n = (id: string | null) => ctx.nodes.find((x) => x.id === id)?.label ?? '';
  const { data, hora } = fmtDT(ctx.createdAt ?? new Date().toISOString());
  const due = d.followup_due_at ? new Date(d.followup_due_at) : null;
  return {
    solicitante: d.requester_name, vinculo: d.requester_relation, telefone: d.phone, paciente: d.patient_name ?? '',
    canal: CHANNEL[ctx.channel] ?? ctx.channel, data, hora,
    categoria: n(d.category_id), motivo: n(d.reason_id), subcategoria: n(d.subcategory_id), detalhamento: n(d.detail_id),
    classificacao: classificationPath([n(d.category_id), n(d.reason_id), n(d.subcategory_id), n(d.detail_id)]),
    item: d.item, quantidade: d.quantity, especialidade: d.specialty ? SPECIALTY[d.specialty] ?? d.specialty : '',
    tipo_ligacao: d.call_kind ? CALL_KIND[d.call_kind] : '',
    setor_fora: d.out_of_scope ? ctx.sectors.find((s) => s.id === d.out_of_scope_sector_id)?.name ?? '' : '',
    retorno_prazo: due && !Number.isNaN(due.getTime()) ? `${fmtDT(due.toISOString()).data} ${fmtDT(due.toISOString()).hora}` : '',
    retorno_responsavel: ctx.team.find((t) => t.id === d.followup_assignee_id)?.full_name ?? '',
    referencia: d.external_ref, desfecho: n(d.outcome_id), observacao: d.observation, atendente: ctx.atendente ?? '',
  };
}

export function describe(ctx: EditorContext, d: TicketDraft): string {
  if (d.description_edited) return d.description;
  const cfg = effectiveConfig(ctx.nodes, [d.category_id, d.reason_id, d.subcategory_id, d.detail_id]);
  return renderTemplate(cfg.template ?? DEFAULT_TEMPLATE, templateVars(ctx, d));
}

const toLocalInput = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso); const off = d.getTimezoneOffset();
  return new Date(d.getTime() - off * 60000).toISOString().slice(0, 16);
};

export function ticketToDraft(t: Ticket): TicketDraft {
  return {
    key: t.id, id: t.id, client_ref: crypto.randomUUID(), category_id: t.category_id, reason_id: t.reason_id, subcategory_id: t.subcategory_id,
    detail_id: t.detail_id, outcome_id: t.outcome_id, status: t.status as TicketStatus, patient_id: t.patient_id, patient_name: t.patient_name,
    requester_name: t.requester_name ?? '', requester_relation: t.requester_relation ?? '', phone: t.phone ?? '', observation: t.observation ?? '',
    description: t.description ?? '', description_edited: true, out_of_scope: t.out_of_scope, out_of_scope_sector_id: t.out_of_scope_sector_id,
    item: t.item ?? '', quantity: t.quantity !== null ? String(t.quantity) : '', specialty: t.specialty, call_kind: t.call_kind as CallKind | null,
    followup_due_at: toLocalInput(t.followup_due_at), followup_assignee_id: t.followup_assignee_id, related_ticket_id: t.related_ticket_id,
    external_ref: t.external_ref ?? '', priority: t.priority as Priority, registered_during: t.registered_during,
  };
}

export function TicketEditor({ ctx, draft, onChange, showPatient = false }: {
  ctx: EditorContext; draft: TicketDraft; onChange: (d: TicketDraft) => void; showPatient?: boolean;
}) {
  const { nodes } = ctx;
  const d = draft;
  const set = (patch: Partial<TicketDraft>) => onChange({ ...d, ...patch });
  const categories = useMemo(() => childrenOf(nodes, null, 'CATEGORIA'), [nodes]);
  const reasons = d.category_id ? childrenOf(nodes, d.category_id, 'MOTIVO') : [];
  const subs = d.reason_id ? childrenOf(nodes, d.reason_id, 'SUBCATEGORIA') : [];
  const details = detailsFor(nodes, { category: d.category_id, reason: d.reason_id, sub: d.subcategory_id });
  const outcomes = outcomesFor(nodes, d.category_id);
  const cfg = effectiveConfig(nodes, [d.category_id, d.reason_id, d.subcategory_id, d.detail_id]);
  const req = (f: Parameters<typeof cfg.required.includes>[0]) => cfg.required.includes(f);
  const vis = (f: Parameters<typeof cfg.visible.includes>[0]) => cfg.visible.includes(f);
  const cat = nodes.find((n) => n.id === d.category_id);
  const reason = nodes.find((n) => n.id === d.reason_id);
  const text = describe(ctx, d);
  const toOpts = (list: ClassNode[]) => list.map((n) => ({ value: n.id, label: n.label, title: n.needs_validation ? 'Opção inicial — a validar pela coordenação' : n.description ?? undefined }));
  // mantém o selecionado visível mesmo se foi desativado depois (edição de ticket antigo)
  const withCurrent = (list: ClassNode[], id: string | null) => (id && !list.some((n) => n.id === id) && nodes.find((n) => n.id === id)
    ? [...list, nodes.find((n) => n.id === id)!] : list);

  // telefonia: sugere o tipo de ligação pelo motivo (a pessoa pode mudar)
  useEffect(() => {
    if (cat?.code === 'TELEFONIA' && reason && !d.call_kind) set({ call_kind: suggestedCallKind(reason.code) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reason?.id]);

  const [pasteOpen, setPasteOpen] = useState(false);
  /** Colar texto: sugere categoria e preenche item/quantidade/solicitante/telefone/observação. Nada é inventado; a pessoa confirma tudo. */
  const applyPaste = (r: PasteResult) => {
    const v = (k: string) => r.outcome.fields[k]?.value ?? '';
    const catNode = categories.find((n) => n.code === v('category_code'));
    const obs = v('observation');
    onChange({
      ...d,
      ...(catNode && catNode.id !== d.category_id ? { category_id: catNode.id, reason_id: null, subcategory_id: null, detail_id: null, outcome_id: null, call_kind: null } : {}),
      item: d.item || v('item'), quantity: d.quantity || v('quantity'),
      requester_name: d.requester_name || v('requester_name'), phone: d.phone || v('phone'),
      observation: d.observation || obs,
      patient_name: d.patient_id || d.patient_name ? d.patient_name : (v('patient_name') || null),
      entry_mode: 'IMPORTACAO', source_text: r.text, import_detected: r.detected, import_missing: r.missing.length,
    });
    setPasteOpen(false);
  };

  return (
    <div className="stack cx-editor">
      {!d.id && (
        <details open={pasteOpen} onToggle={(e) => setPasteOpen((e.target as HTMLDetailsElement).open)}>
          <summary className="small"><Icon name="paperclip" size={14} /> Colar texto da solicitação (preenche sozinho){d.entry_mode === 'IMPORTACAO' ? ' · preenchido por texto colado — confira' : ''}</summary>
          {pasteOpen && <PastePanel parser={requestParser} onExtract={applyPaste} />}
        </details>
      )}
      {d.entry_mode === 'IMPORTACAO' && !d.category_id && <AlertBox kind="warning">A categoria não foi identificada no texto: escolha abaixo.</AlertBox>}
      <ChoiceChips label="Categoria" required value={d.category_id} allowClear={false}
        options={toOpts(withCurrent(categories, d.category_id))}
        onChange={(v) => set({ category_id: v, reason_id: null, subcategory_id: null, detail_id: null, outcome_id: null, call_kind: null })} />

      {d.category_id && (
        <ChoiceChips label="Motivo" required value={d.reason_id} allowClear={false}
          options={toOpts(withCurrent(reasons, d.reason_id))}
          onChange={(v) => set({ reason_id: v, subcategory_id: null, detail_id: null, call_kind: null })}
          hint={cat?.is_clinical ? 'Grupos clínicos: registre o que foi RELATADO. O sistema não sugere diagnóstico nem conduta.' : undefined} />
      )}

      {subs.length > 0 && (
        <ChoiceChips label="Subcategoria" value={d.subcategory_id} options={toOpts(withCurrent(subs, d.subcategory_id))}
          onChange={(v) => set({ subcategory_id: v, detail_id: null })} />
      )}

      {d.reason_id && details.length > 0 && (
        <ChoiceChips label="Detalhamento" required={req('detalhamento')} value={d.detail_id}
          options={toOpts(withCurrent(details, d.detail_id))} onChange={(v) => set({ detail_id: v })} />
      )}

      {d.reason_id && <>
        {vis('item') && <div className="grid-2">
          <TextInput label="Item" required={req('item')} value={d.item} maxLength={200} onChange={(v) => set({ item: v })} placeholder="Ex.: fralda G, sonda nº…" />
          {vis('quantidade') && <TextInput label="Quantidade" required={req('quantidade')} value={d.quantity} inputMode="decimal" onChange={(v) => set({ quantity: v })} />}
        </div>}
        {vis('especialidade') && (
          <ChoiceChips label="Especialidade profissional" required={req('especialidade')} value={d.specialty}
            options={Object.entries(SPECIALTY).map(([value, label]) => ({ value, label }))} onChange={(v) => set({ specialty: v })} />
        )}
        {vis('tipo_ligacao') && (
          <ChoiceChips label="Tipo de ligação" required={req('tipo_ligacao')} value={d.call_kind}
            options={(Object.keys(CALL_KIND) as CallKind[]).map((k) => ({ value: k, label: CALL_KIND[k] }))}
            onChange={(v) => set({ call_kind: v })} hint="Diferencia ligação feita de ligação apenas planejada." />
        )}
        {vis('setor_responsavel') && (
          <SelectInput label="Setor responsável" required={req('setor_responsavel')} value={d.out_of_scope_sector_id}
            options={ctx.sectors.filter((s) => s.active).map((s) => ({ value: s.id, label: s.name }))}
            onChange={(v) => set({ out_of_scope_sector_id: v || null })} />
        )}
        {vis('retorno') && (
          <div className="grid-2">
            <TextInput label="Prazo do retorno" required={req('retorno')} type="datetime-local" value={d.followup_due_at} onChange={(v) => set({ followup_due_at: v })} />
            <SelectInput label="Responsável pelo retorno" required={req('retorno')} value={d.followup_assignee_id}
              options={ctx.team.map((t) => ({ value: t.id, label: t.full_name }))} onChange={(v) => set({ followup_assignee_id: v || null })} />
          </div>
        )}
        {vis('demanda_relacionada') && (
          <SelectInput label="Demanda relacionada" required={req('demanda_relacionada')} value={d.related_ticket_id}
            options={ctx.related.map((r) => ({ value: r.id, label: r.label }))} onChange={(v) => set({ related_ticket_id: v || null })}
            hint="Relaciona a manifestação à demanda original, sem contar duas vezes nos indicadores." placeholder={ctx.related.length ? 'Selecione…' : 'Nenhum ticket anterior encontrado'} />
        )}
        {vis('referencia_externa') && (
          <TextInput label="Referência (opcional)" required={req('referencia_externa')} value={d.external_ref} maxLength={80}
            onChange={(v) => set({ external_ref: v })} hint={cat?.linked_module ? 'Nº da solicitação no módulo correspondente, se houver.' : undefined} />
        )}

        <ChoiceChips label="Desfecho" required={req('desfecho')} value={d.outcome_id} options={toOpts(withCurrent(outcomes, d.outcome_id))}
          onChange={(v) => set({ outcome_id: v })} />

        <ChoiceChips label="Status operacional" value={d.status ?? 'NOVO'} allowClear={false}
          options={(Object.keys(STATUS) as TicketStatus[]).filter((s) => s !== 'ENCERRADO' || d.id).map((s) => ({ value: s, label: STATUS[s].label }))}
          onChange={(v) => set({ status: v })} hint="Encerrar o atendimento não resolve a demanda: pendências continuam na central de acompanhamento." />

        <label className="row cx-toggle">
          <input type="checkbox" checked={d.out_of_scope} onChange={(e) => set({ out_of_scope: e.target.checked })} />
          <span><b>Demanda fora da responsabilidade da Intercorrência</b><span className="small muted"> — marca o mesmo ticket, sem criar outro</span></span>
        </label>
        {d.out_of_scope && !vis('setor_responsavel') && (
          <SelectInput label="Setor responsável" required value={d.out_of_scope_sector_id}
            options={ctx.sectors.filter((s) => s.active).map((s) => ({ value: s.id, label: s.name }))}
            onChange={(v) => set({ out_of_scope_sector_id: v || null })} />
        )}

        <ChoiceChips label="Prioridade" value={d.priority ?? cfg.priority ?? 'MEDIA'} allowClear={false}
          options={(Object.keys(PRIORITY) as Priority[]).map((p) => ({ value: p, label: PRIORITY[p].label }))}
          onChange={(v) => set({ priority: v })} />

        <TextArea label="Observação" required={req('observacao')} value={d.observation} maxLength={2000} rows={2}
          onChange={(v) => set({ observation: v })} placeholder="Somente quando necessário" />

        {showPatient && !d.patient_id && !d.patient_name && cfg.required.includes('paciente') && (
          <AlertBox kind="warning">Esta categoria exige o paciente. Selecione o paciente no topo da janela.</AlertBox>
        )}

        <div className="cx-desc">
          <div className="row-between">
            <span className="field-label">Descrição padronizada (gerada pelo modelo, sem IA)</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => {
              if (d.description_edited) set({ description_edited: false, description: '' }); else set({ description: text, description_edited: true });
            }}><Icon name={d.description_edited ? 'refresh' : 'edit'} size={14} /> {d.description_edited ? 'Voltar ao modelo' : 'Editar texto'}</button>
          </div>
          {d.description_edited
            ? <textarea className="textarea" rows={5} maxLength={4000} value={d.description} onChange={(e) => set({ description: e.target.value })} aria-label="Descrição do ticket" />
            : <pre className="cx-pre">{text || 'Selecione as opções para gerar a descrição.'}</pre>}
        </div>
      </>}
    </div>
  );
}
