/**
 * CIA CONNECT — regras da tabulação (sem inteligência artificial).
 * Funções puras: árvore de classificações, campos exibidos, textos padronizados (modelos),
 * texto para o Órbita, frases a evitar e respostas rápidas. Nada aqui inventa informação:
 * um trecho de modelo cujo dado não foi preenchido é simplesmente omitido.
 */

export type NodeKind = 'CATEGORIA' | 'MOTIVO' | 'SUBCATEGORIA' | 'DETALHAMENTO' | 'DESFECHO' | 'SEM_TICKET';
export type FieldKey =
  | 'paciente' | 'detalhamento' | 'desfecho' | 'observacao' | 'item' | 'quantidade' | 'especialidade'
  | 'setor_responsavel' | 'retorno' | 'tipo_ligacao' | 'demanda_relacionada' | 'referencia_externa';

export interface ClassNode {
  id: string;
  parent_id: string | null;
  kind: NodeKind;
  code: string;
  label: string;
  description: string | null;
  sort_order: number;
  active: boolean;
  sector_id: string | null;
  priority: Priority | null;
  sla_minutes: number | null;
  required_fields: FieldKey[];
  extra_fields: FieldKey[];
  template: string | null;
  linked_module: string | null;
  is_clinical: boolean;
  needs_validation: boolean;
  legacy_ref: string | null;
}

export type Priority = 'BAIXA' | 'MEDIA' | 'ALTA' | 'URGENTE';
export type TicketStatus = 'NOVO' | 'EM_ATENDIMENTO' | 'AGUARDANDO_RETORNO' | 'AGUARDANDO_PRESTADOR' | 'EM_ACOMPANHAMENTO' | 'RESOLVIDO' | 'ENCERRADO';
export type CallKind = 'REALIZADA' | 'PLANEJADA' | 'TENTATIVA_SEM_SUCESSO';

export const FIELD_LABEL: Record<FieldKey, string> = {
  paciente: 'Paciente', detalhamento: 'Detalhamento', desfecho: 'Desfecho', observacao: 'Observação',
  item: 'Item', quantidade: 'Quantidade', especialidade: 'Especialidade profissional',
  setor_responsavel: 'Setor responsável', retorno: 'Retorno (prazo e responsável)', tipo_ligacao: 'Tipo de ligação',
  demanda_relacionada: 'Demanda relacionada', referencia_externa: 'Referência (nº da solicitação em outro módulo)',
};
export const ALL_FIELDS = Object.keys(FIELD_LABEL) as FieldKey[];
export const EXTRA_FIELDS: FieldKey[] = ['item', 'quantidade', 'especialidade', 'setor_responsavel', 'retorno', 'tipo_ligacao', 'demanda_relacionada', 'referencia_externa'];

export const KIND_LABEL: Record<NodeKind, string> = {
  CATEGORIA: 'Categoria', MOTIVO: 'Motivo', SUBCATEGORIA: 'Subcategoria', DETALHAMENTO: 'Detalhamento',
  DESFECHO: 'Desfecho', SEM_TICKET: 'Encerramento sem ticket',
};

export const STATUS: Record<TicketStatus, { label: string; tone: string; open: boolean }> = {
  NOVO: { label: 'Novo', tone: 'b-warn', open: true },
  EM_ATENDIMENTO: { label: 'Em atendimento', tone: 'b-info', open: true },
  AGUARDANDO_RETORNO: { label: 'Aguardando retorno', tone: 'b-neutral', open: true },
  AGUARDANDO_PRESTADOR: { label: 'Aguardando prestador', tone: 'b-neutral', open: true },
  EM_ACOMPANHAMENTO: { label: 'Em acompanhamento', tone: 'b-info', open: true },
  RESOLVIDO: { label: 'Resolvido', tone: 'b-ok', open: false },
  ENCERRADO: { label: 'Encerrado', tone: 'b-missing', open: false },
};
export const OPEN_STATUSES = (Object.keys(STATUS) as TicketStatus[]).filter((s) => STATUS[s].open);

export const PRIORITY: Record<Priority, { label: string; tone: string }> = {
  BAIXA: { label: 'Baixa', tone: 'b-neutral' }, MEDIA: { label: 'Média', tone: 'b-info' },
  ALTA: { label: 'Alta', tone: 'b-warn' }, URGENTE: { label: 'Urgente', tone: 'b-crit' },
};
export const CALL_KIND: Record<CallKind, string> = {
  REALIZADA: 'Ligação realizada', PLANEJADA: 'Ligação planejada (ainda não feita)', TENTATIVA_SEM_SUCESSO: 'Tentativa sem sucesso',
};
export const CHANNEL: Record<string, string> = { WHATSAPP: 'WhatsApp', TELEFONE: 'Telefone', PRESENCIAL: 'Presencial', OUTRO: 'Outro canal' };
export const AGE_GROUP: Record<string, string> = { PEDIATRIA: 'Pediatria', ADULTOS: 'Adultos', IDOSOS: 'Idosos', NAO_INFORMADO: 'Não informado' };
export const SHIFT: Record<string, string> = { DIURNO: 'Diurno', NOTURNO: 'Noturno' };
/** Mesmas especialidades da equipe do CIA CARE (care_team_members.role_label). */
export const SPECIALTY: Record<string, string> = {
  MEDICO: 'Médico(a)', ENFERMEIRO: 'Enfermeiro(a)', TECNICO_ENFERMAGEM: 'Técnico(a) de enfermagem', FISIOTERAPEUTA: 'Fisioterapeuta',
  PSICOLOGO: 'Psicólogo(a)', NUTRICIONISTA: 'Nutricionista', ASSISTENTE_SOCIAL: 'Assistente social', FONOAUDIOLOGO: 'Fonoaudiólogo(a)', OUTRO: 'Outro',
};

const byOrder = (a: ClassNode, b: ClassNode) => a.sort_order - b.sort_order || a.label.localeCompare(b.label, 'pt-BR');

export function childrenOf(nodes: ClassNode[], parentId: string | null, kind: NodeKind, includeInactive = false): ClassNode[] {
  return nodes.filter((n) => n.parent_id === parentId && n.kind === kind && (includeInactive || n.active)).sort(byOrder);
}

/** Detalhamentos do nível mais específico que tiver opções (subcategoria → motivo → categoria). */
export function detailsFor(nodes: ClassNode[], sel: { category?: string | null; reason?: string | null; sub?: string | null }): ClassNode[] {
  for (const id of [sel.sub, sel.reason, sel.category]) {
    if (!id) continue;
    const d = childrenOf(nodes, id, 'DETALHAMENTO');
    if (d.length) return d;
  }
  return [];
}

/** Desfechos: os da categoria primeiro, depois os gerais. */
export function outcomesFor(nodes: ClassNode[], categoryId: string | null | undefined): ClassNode[] {
  return [...(categoryId ? childrenOf(nodes, categoryId, 'DESFECHO') : []), ...childrenOf(nodes, null, 'DESFECHO')];
}

export interface EffectiveConfig { required: FieldKey[]; visible: FieldKey[]; sector_id: string | null; priority: Priority | null; sla_minutes: number | null; template: string | null; clinical: boolean }

/** Mesma regra do banco (cx_effective_config): o nível mais específico vence; campos se somam. */
export function effectiveConfig(nodes: ClassNode[], ids: (string | null | undefined)[]): EffectiveConfig {
  const path = ids.map((id) => nodes.find((n) => n.id === id)).filter((n): n is ClassNode => !!n);
  const last = <K extends keyof ClassNode>(k: K) => [...path].reverse().find((n) => n[k] !== null && n[k] !== undefined)?.[k] ?? null;
  const required = [...new Set(path.flatMap((n) => n.required_fields))];
  return {
    required,
    visible: [...new Set([...path.flatMap((n) => n.extra_fields), ...required])].filter((f) => EXTRA_FIELDS.includes(f)),
    sector_id: last('sector_id') as string | null,
    priority: last('priority') as Priority | null,
    sla_minutes: last('sla_minutes') as number | null,
    template: last('template') as string | null,
    clinical: path.some((n) => n.is_clinical),
  };
}

/** Rascunho de ticket na tela (antes de salvar). */
export interface TicketDraft {
  key: string;                 // identificação local
  id?: string;                 // preenchido depois de salvo
  client_ref: string;
  category_id: string | null;
  reason_id: string | null;
  subcategory_id: string | null;
  detail_id: string | null;
  outcome_id: string | null;
  status: TicketStatus | null;
  patient_id: string | null;
  patient_name: string | null;
  requester_name: string;
  requester_relation: string;
  phone: string;
  observation: string;
  description: string;
  description_edited: boolean; // se a pessoa editou, não sobrescrever com o modelo
  out_of_scope: boolean;
  out_of_scope_sector_id: string | null;
  item: string;
  quantity: string;
  specialty: string | null;
  call_kind: CallKind | null;
  followup_due_at: string;     // datetime-local
  followup_assignee_id: string | null;
  related_ticket_id: string | null;
  external_ref: string;
  priority: Priority | null;
  registered_during: boolean;
  /** Importação inteligente (opcional): forma de registro, início do preenchimento e texto original */
  entry_mode?: 'MANUAL' | 'IMPORTACAO';
  started_at?: number;
  source_text?: string | null;
  import_detected?: number;
  import_missing?: number;
}

export function emptyDraft(base: Partial<TicketDraft> = {}): TicketDraft {
  return {
    key: Math.random().toString(36).slice(2), client_ref: crypto.randomUUID(),
    category_id: null, reason_id: null, subcategory_id: null, detail_id: null, outcome_id: null, status: null,
    patient_id: null, patient_name: null, requester_name: '', requester_relation: '', phone: '', observation: '',
    description: '', description_edited: false, out_of_scope: false, out_of_scope_sector_id: null, item: '', quantity: '',
    specialty: null, call_kind: null, followup_due_at: '', followup_assignee_id: null, related_ticket_id: null,
    external_ref: '', priority: null, registered_during: false, entry_mode: 'MANUAL', started_at: Date.now(), ...base,
  };
}

/** Campos obrigatórios que faltam (mesmas regras do banco), para avisar ANTES de salvar. */
export function missingFields(nodes: ClassNode[], d: TicketDraft): string[] {
  const out: string[] = [];
  if (!d.category_id) return ['Categoria'];
  if (!d.reason_id) return ['Motivo'];
  const cfg = effectiveConfig(nodes, [d.category_id, d.reason_id, d.subcategory_id, d.detail_id]);
  const has = (f: FieldKey) => cfg.required.includes(f);
  if (has('paciente') && !d.patient_id && !d.patient_name?.trim()) out.push('Paciente');
  if (has('detalhamento') && !d.detail_id && detailsFor(nodes, { category: d.category_id, reason: d.reason_id, sub: d.subcategory_id }).length) out.push('Detalhamento');
  if (has('desfecho') && !d.outcome_id) out.push('Desfecho');
  if (has('observacao') && !d.observation.trim()) out.push('Observação');
  if (has('item') && !d.item.trim()) out.push('Item');
  if (has('quantidade') && !d.quantity.trim()) out.push('Quantidade');
  if (has('especialidade') && !d.specialty) out.push('Especialidade');
  if (has('setor_responsavel') && !d.out_of_scope_sector_id) out.push('Setor responsável');
  if (has('tipo_ligacao') && !d.call_kind) out.push('Tipo de ligação');
  if (has('retorno') && (!d.followup_due_at || !d.followup_assignee_id)) out.push('Prazo e responsável do retorno');
  if (has('demanda_relacionada') && !d.related_ticket_id) out.push('Demanda relacionada');
  if (has('referencia_externa') && !d.external_ref.trim()) out.push('Referência');
  if (d.out_of_scope && !d.out_of_scope_sector_id) out.push('Setor responsável (fora da responsabilidade da Intercorrência)');
  if (d.quantity.trim() && !(Number(d.quantity.replace(',', '.')) > 0)) out.push('Quantidade válida');
  return out;
}

/** Sugestão de tipo de ligação pelo motivo de TELEFONIA (a pessoa pode trocar). */
export function suggestedCallKind(reasonCode: string | null | undefined): CallKind | null {
  if (!reasonCode) return null;
  if (reasonCode === 'RETORNO_PROGRAMADO') return 'PLANEJADA';
  if (reasonCode === 'TENTATIVA_DE_CONTATO') return 'TENTATIVA_SEM_SUCESSO';
  return 'REALIZADA';
}

/* ----------------------------- Modelos de texto ----------------------------- */
export const DEFAULT_TEMPLATE = [
  'Solicitante: {solicitante} · Vínculo: {vinculo} · Telefone: {telefone}',
  'Paciente: {paciente}',
  'Canal: {canal} · Data: {data} {hora}',
  'Demanda: {classificacao}',
  'Item: {item} · Quantidade: {quantidade}',
  'Especialidade: {especialidade}',
  'Ligação: {tipo_ligacao}',
  'Fora da responsabilidade da Intercorrência · Setor responsável: {setor_fora}',
  'Retorno programado: {retorno_prazo} · Responsável: {retorno_responsavel}',
  'Referência: {referencia}',
  'Desfecho: {desfecho}',
  'Observação: {observacao}',
].join('\n');

export const TEMPLATE_VARS: Record<string, string> = {
  solicitante: 'Nome de quem entrou em contato', vinculo: 'Vínculo com o paciente', telefone: 'Telefone', paciente: 'Paciente',
  canal: 'Canal', data: 'Data', hora: 'Hora', categoria: 'Categoria', motivo: 'Motivo', subcategoria: 'Subcategoria',
  detalhamento: 'Detalhamento', classificacao: 'Categoria › Motivo › … (completo)', item: 'Item', quantidade: 'Quantidade',
  especialidade: 'Especialidade', tipo_ligacao: 'Tipo de ligação', setor_fora: 'Setor responsável (fora da responsabilidade)',
  retorno_prazo: 'Prazo do retorno', retorno_responsavel: 'Responsável pelo retorno', referencia: 'Referência externa',
  desfecho: 'Desfecho', observacao: 'Observação', atendente: 'Quem registrou',
};

/**
 * Preenche um modelo. Regra anti-invenção: cada trecho (separado por " · ") que usa uma variável
 * sem valor é removido; a linha cujas variáveis estão todas vazias some inteira (inclusive o texto fixo). Variáveis desconhecidas ficam vazias.
 */
export function renderTemplate(template: string, vars: Record<string, string | null | undefined>): string {
  const val = (k: string) => (vars[k] ?? '').toString().trim();
  const varsOf = (t: string) => [...t.matchAll(/\{([a-z_]+)\}/g)].map((m) => m[1]);
  return template.split('\n').map((line) => {
    // linha que usa variáveis, mas nenhuma tem valor: some inteira (nem o texto fixo fica, para não sugerir algo que não ocorreu)
    const used = varsOf(line);
    return used.length && used.every((k) => val(k) === '') ? '' : line;
  }).map((line) => line.split(' · ').filter((seg) => {
    const used = [...seg.matchAll(/\{([a-z_]+)\}/g)].map((m) => m[1]);
    return used.every((k) => val(k) !== '');
  }).map((seg) => seg.replace(/\{([a-z_]+)\}/g, (_, k: string) => val(k))).join(' · ').trim())
    .filter((l) => l !== '').join('\n');
}

export function classificationPath(labels: (string | null | undefined)[]): string {
  return labels.filter((l) => l && l.trim()).join(' › ');
}

/* ----------------------------- Texto para o Órbita ----------------------------- */
export interface TicketLike {
  code: string; created_at: string; created_by_name: string | null; channel: string; patient_name: string | null; patient_registered?: boolean;
  requester_name: string | null; requester_relation?: string | null; phone: string | null; category_label: string; reason_label: string;
  subcategory_label: string | null; detail_label: string | null; outcome_label: string | null; description: string | null;
  observation: string | null; sector_name: string | null; status: string; priority: string; shift: string;
  orbita_protocol: string | null; conversation_code?: string | null; out_of_scope?: boolean; out_of_scope_sector?: string | null;
}

export function fmtDT(ts: string): { data: string; hora: string } {
  const d = new Date(ts);
  return {
    data: d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }),
    hora: d.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }),
  };
}

export function orbitaText(t: TicketLike): string {
  const { data, hora } = fmtDT(t.created_at);
  const lines = [
    `Ticket ${t.code}${t.conversation_code ? ` · Atendimento ${t.conversation_code}` : ''} · CIA Experience`,
    `Data/hora: ${data} ${hora} · Turno: ${SHIFT[t.shift] ?? t.shift} · Canal: ${CHANNEL[t.channel] ?? t.channel}`,
    `Paciente: ${t.patient_name ?? 'não informado'}${t.patient_name && t.patient_registered === false ? ' (não localizado no cadastro)' : ''}`,
    t.requester_name ? `Solicitante: ${t.requester_name}${t.requester_relation ? ` (${t.requester_relation})` : ''}${t.phone ? ` · Tel.: ${t.phone}` : ''}` : (t.phone ? `Telefone: ${t.phone}` : ''),
    `Classificação: ${classificationPath([t.category_label, t.reason_label, t.subcategory_label, t.detail_label])}`,
    t.out_of_scope ? `Demanda fora da responsabilidade da Intercorrência${t.out_of_scope_sector ? ` · Setor: ${t.out_of_scope_sector}` : ''}` : '',
    t.description ? `Descrição: ${t.description.replace(/\n/g, ' | ')}` : '',
    t.observation ? `Observação: ${t.observation}` : '',
    t.outcome_label ? `Desfecho: ${t.outcome_label}` : '',
    `Situação: ${STATUS[t.status as TicketStatus]?.label ?? t.status} · Prioridade: ${PRIORITY[t.priority as Priority]?.label ?? t.priority}${t.sector_name ? ` · Setor: ${t.sector_name}` : ''}`,
    `Registrado por: ${t.created_by_name ?? 'não informado'}`,
  ];
  return lines.filter((l) => l !== '').join('\n');
}

/* ----------------------------- Qualidade por regras ----------------------------- */
export interface Phrase { id: string; phrase: string; suggestion: string | null; active: boolean }

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ');

/** Regra institucional fixa: a expressão vedada é montada em partes para nunca aparecer escrita no sistema. */
const INSTITUTIONAL = new RegExp(['pacientes?', 'paliat' + 'iv[oa]s?'].join('\\s+'), 'i');
export const INSTITUTIONAL_RULE: Phrase = {
  id: 'institucional', phrase: 'termo não adotado pela instituição para se referir ao paciente',
  suggestion: 'Use "paciente" ou "paciente em acompanhamento".', active: true,
};

/** Frases a evitar encontradas no texto (comparação sem acentos e sem diferenciar maiúsculas). */
export function findForbidden(text: string, phrases: Phrase[]): Phrase[] {
  const t = ` ${norm(text)} `;
  const fixed = INSTITUTIONAL.test(t) ? [INSTITUTIONAL_RULE] : [];
  return [...fixed, ...phrases.filter((p) => p.active && p.phrase.trim().length > 1).filter((p) => {
    const f = norm(p.phrase.trim()).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^a-z0-9])${f}([^a-z0-9]|$)`).test(t);
  })];
}

/** Preenche variáveis de uma resposta rápida; variável sem valor vira um marcador visível para a pessoa completar. */
export function fillQuickReply(body: string, vars: Record<string, string | null | undefined>): string {
  return body.replace(/\{([a-z_]+)\}/g, (_, k: string) => (vars[k] ?? '').toString().trim() || `[${k}]`);
}

export const SCRIPT_GROUP: Record<string, string> = {
  ACOLHIMENTO: 'Acolhimento', IDENTIFICACAO: 'Identificação', CONFIRMACAO_SEGURANCA: 'Confirmação de segurança',
  DIRECIONAMENTO: 'Direcionamento', OFERTA_PROTOCOLO: 'Oferta de protocolo', CONTINUIDADE: 'Continuidade do cuidado', CATEGORIA: 'Por categoria',
};

/** Minutos entre dois instantes (para contadores de espera). */
export function minutesSince(iso: string | null | undefined, now = Date.now()): number | null {
  if (!iso) return null;
  return Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000));
}

export function fmtWait(min: number | null): string {
  if (min === null) return '';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return h < 24 ? `${h} h ${min % 60} min` : `${Math.floor(h / 24)} d ${h % 24} h`;
}
