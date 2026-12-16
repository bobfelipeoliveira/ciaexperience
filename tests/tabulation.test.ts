// Testes das regras da tabulação do CIA CONNECT (sem IA). Dados 100% fictícios.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  renderTemplate, findForbidden, fillQuickReply, missingFields, detailsFor, outcomesFor, effectiveConfig,
  emptyDraft, suggestedCallKind, orbitaText, DEFAULT_TEMPLATE, type ClassNode,
} from '../src/modules/communication/domain/tabulation.ts';
import {
  collections, groupBy, ticketsPerConversation, filterTickets, filterConversations, conversationMetrics, heatmap, NO_FILTER,
  type TicketRow, type ConversationRow,
} from '../src/modules/communication/domain/reports.ts';

const node = (p: Partial<ClassNode> & Pick<ClassNode, 'id' | 'kind' | 'label'>): ClassNode => ({
  parent_id: null, code: p.label.toUpperCase(), description: null, sort_order: 0, active: true, sector_id: null, priority: null,
  sla_minutes: null, required_fields: [], extra_fields: [], template: null, linked_module: null, is_clinical: false,
  needs_validation: false, legacy_ref: null, ...p,
});

const TREE: ClassNode[] = [
  node({ id: 'c1', kind: 'CATEGORIA', label: 'Equipamentos', required_fields: ['paciente', 'detalhamento'], sector_id: 's1', priority: 'MEDIA', sla_minutes: 240 }),
  node({ id: 'm1', kind: 'MOTIVO', label: 'Troca', parent_id: 'c1', priority: 'ALTA' }),
  node({ id: 'm2', kind: 'MOTIVO', label: 'Orientação', parent_id: 'c1', sort_order: 2 }),
  node({ id: 'mx', kind: 'MOTIVO', label: 'Antigo', parent_id: 'c1', active: false }),
  node({ id: 'd1', kind: 'DETALHAMENTO', label: 'Concentrador', parent_id: 'c1' }),
  node({ id: 'd2', kind: 'DETALHAMENTO', label: 'Aspirador', parent_id: 'c1', sort_order: 1 }),
  node({ id: 'c2', kind: 'CATEGORIA', label: 'Materiais', extra_fields: ['item', 'quantidade'], required_fields: ['item'] }),
  node({ id: 'm3', kind: 'MOTIVO', label: 'Não entregue', parent_id: 'c2' }),
  node({ id: 'c3', kind: 'CATEGORIA', label: 'Clínico', is_clinical: true }),
  node({ id: 'm4', kind: 'MOTIVO', label: 'Dispositivos', parent_id: 'c3' }),
  node({ id: 's1x', kind: 'SUBCATEGORIA', label: 'GTT', parent_id: 'm4' }),
  node({ id: 'd3', kind: 'DETALHAMENTO', label: 'Saída acidental relatada', parent_id: 's1x' }),
  node({ id: 'o1', kind: 'DESFECHO', label: 'Orientado' }),
  node({ id: 'o2', kind: 'DESFECHO', label: 'Encaminhado ao plantão', parent_id: 'c3' }),
];

test('modelo de texto: trecho sem dado é omitido (não inventa nada)', () => {
  const out = renderTemplate(DEFAULT_TEMPLATE, { solicitante: 'Maria Teste', telefone: '(21) 90000-0000', paciente: 'Paciente Fictício', classificacao: 'Equipamentos › Troca', canal: 'WhatsApp', data: '16/12/2026', hora: '10:00' });
  assert.match(out, /^Solicitante: Maria Teste · Telefone: \(21\) 90000-0000$/m);
  assert.doesNotMatch(out, /Vínculo|Item|Quantidade|Desfecho|Observação|Retorno|\{/);
  assert.match(out, /Demanda: Equipamentos › Troca/);
  assert.equal(renderTemplate('Item: {item}', {}), '');
  assert.equal(renderTemplate('A {x} · B {y}', { x: '  ', y: '1' }), 'B 1');
  // texto fixo de uma linha cujos dados não existem não aparece (achado no teste de tela)
  assert.doesNotMatch(out, /Fora da responsabilidade/);
  assert.match(renderTemplate(DEFAULT_TEMPLATE, { setor_fora: 'Faturamento' }), /^Fora da responsabilidade da Intercorrência · Setor responsável: Faturamento$/m);
  assert.equal(renderTemplate('Texto fixo\nItem: {item}', {}), 'Texto fixo');
});

test('frases a evitar: sem acento, sem maiúsculas, palavra inteira', () => {
  const ph = [
    { id: '1', phrase: 'não sei', suggestion: 'Vou verificar', active: true },
    { id: '3', phrase: 'desativada', suggestion: null, active: false },
  ];
  assert.deepEqual(findForbidden('Olha, NAO SEI responder.', ph).map((p) => p.id), ['1']);
  const vedada = ['Paciente ', ' Paliat', 'ivo'].join(''); // montada em partes, como no sistema
  assert.deepEqual(findForbidden(`Sobre o ${vedada} da visita`, ph).map((p) => p.id), ['institucional']);
  assert.doesNotMatch(findForbidden(vedada, ph)[0].phrase, /paliat/i, 'o aviso não repete o termo');
  assert.deepEqual(findForbidden('não seis', ph), []);
  assert.deepEqual(findForbidden('frase desativada', ph), []);
});

test('resposta rápida: variável vazia vira marcador visível', () => {
  assert.equal(fillQuickReply('Olá, {solicitante}! Sou {atendente}.', { solicitante: 'Ana' }), 'Olá, Ana! Sou [atendente].');
});

test('hierarquia: inativos ocultos, detalhamento do nível mais específico, desfechos da categoria primeiro', () => {
  assert.deepEqual(detailsFor(TREE, { category: 'c1', reason: 'm1' }).map((n) => n.id), ['d1', 'd2']);
  assert.deepEqual(detailsFor(TREE, { category: 'c3', reason: 'm4', sub: 's1x' }).map((n) => n.id), ['d3']);
  assert.deepEqual(detailsFor(TREE, { category: 'c2', reason: 'm3' }), []);
  assert.deepEqual(outcomesFor(TREE, 'c3').map((n) => n.id), ['o2', 'o1']);
  assert.deepEqual(outcomesFor(TREE, 'c1').map((n) => n.id), ['o1']);
});

test('configuração efetiva: nível mais específico vence; campos se somam', () => {
  const cfg = effectiveConfig(TREE, ['c1', 'm1']);
  assert.equal(cfg.priority, 'ALTA');
  assert.equal(cfg.sla_minutes, 240);
  assert.equal(cfg.sector_id, 's1');
  assert.deepEqual(effectiveConfig(TREE, ['c2', 'm3']).visible.sort(), ['item', 'quantidade']);
  assert.equal(effectiveConfig(TREE, ['c3', 'm4']).clinical, true);
});

test('campos obrigatórios faltantes', () => {
  assert.deepEqual(missingFields(TREE, emptyDraft()), ['Categoria']);
  assert.deepEqual(missingFields(TREE, emptyDraft({ category_id: 'c1' })), ['Motivo']);
  assert.deepEqual(missingFields(TREE, emptyDraft({ category_id: 'c1', reason_id: 'm1' })), ['Paciente', 'Detalhamento']);
  assert.deepEqual(missingFields(TREE, emptyDraft({ category_id: 'c1', reason_id: 'm1', patient_name: 'Paciente Fictício', detail_id: 'd1' })), []);
  assert.deepEqual(missingFields(TREE, emptyDraft({ category_id: 'c2', reason_id: 'm3', item: 'Gaze', quantity: '-2' })), ['Quantidade válida']);
  assert.deepEqual(missingFields(TREE, emptyDraft({ category_id: 'c2', reason_id: 'm3', item: 'Gaze', out_of_scope: true })),
    ['Setor responsável (fora da responsabilidade da Intercorrência)']);
});

test('telefonia: retorno programado é ligação PLANEJADA, não realizada', () => {
  assert.equal(suggestedCallKind('RETORNO_PROGRAMADO'), 'PLANEJADA');
  assert.equal(suggestedCallKind('TENTATIVA_DE_CONTATO'), 'TENTATIVA_SEM_SUCESSO');
  assert.equal(suggestedCallKind('CONTATO_ATIVO'), 'REALIZADA');
  assert.equal(suggestedCallKind(null), null);
});

test('texto para o Órbita contém só o que foi registrado', () => {
  const txt = orbitaText({
    code: 'CX-261216-00001', created_at: '2026-12-16T13:05:00Z', created_by_name: 'Atendente Teste', channel: 'WHATSAPP',
    patient_name: 'Paciente Fictício', patient_registered: false, requester_name: null, phone: null, category_label: 'Equipamentos',
    reason_label: 'Troca', subcategory_label: null, detail_label: 'Concentrador', outcome_label: null, description: null, observation: null,
    sector_name: null, status: 'NOVO', priority: 'ALTA', shift: 'DIURNO', orbita_protocol: null, conversation_code: 'AT-000001',
  });
  assert.match(txt, /16\/12\/2026 10:05/);
  assert.match(txt, /Classificação: Equipamentos › Troca › Concentrador/);
  assert.match(txt, /não localizado no cadastro/);
  assert.doesNotMatch(txt, /Desfecho|Observação|Descrição|Solicitante|undefined|null/);
});

/* ------------------------------ indicadores ------------------------------ */
let seq = 0;
const T = (p: Partial<TicketRow>): TicketRow => ({
  id: `t${++seq}`, code: `CX-${seq}`, conversation_id: 'v1', conversation_code: 'AT-1', channel: 'WHATSAPP', created_at: '2026-12-15T13:00:00Z',
  created_by_name: 'Ana', shift: 'DIURNO', patient_id: null, patient_name: 'Paciente Fictício', patient_registered: true, age_group: 'ADULTOS',
  requester_name: null, category_label: 'Equipamentos', reason_label: 'Troca', subcategory_label: null, detail_label: null, outcome_label: null,
  sector_name: null, priority: 'MEDIA', status: 'NOVO', out_of_scope: false, out_of_scope_sector: null, item: null, quantity: null,
  specialty: null, call_kind: null, followup_due_at: null, followup_done_at: null, followup_assignee: null, related_ticket_id: null,
  orbita_protocol: null, orbita_registered_at: null, sla_due_at: null, resolved_at: null, registered_during: false, is_demo: false,
  category_code: 'EQUIPAMENTOS', reason_code: 'TROCA', is_clinical: false, ...p,
});
const C = (p: Partial<ConversationRow>): ConversationRow => ({
  id: 'v1', code: 'AT-1', channel: 'WHATSAPP', opened_at: '2026-12-15T12:50:00Z', closed_at: '2026-12-15T13:20:00Z', status: 'ENCERRADA',
  closed_by_name: 'Ana', shift: 'DIURNO', patient_id: null, age_group: 'ADULTOS', msgs_in: 3, msgs_out: 2,
  first_response_at: '2026-12-15T12:54:00Z', tickets: 0, no_ticket_reason: null, is_demo: false, ...p,
});

test('indicadores consistentes: soma dos grupos = total; demo fora; abertos ≠ encerrados', () => {
  const tickets = [
    T({ conversation_id: 'v1' }),
    T({ conversation_id: 'v1', category_label: 'Oxigenoterapia e recargas', category_code: 'OXIGENOTERAPIA', reason_code: 'ATRASO', status: 'RESOLVIDO', resolved_at: '2026-12-15T15:00:00Z' }),
    T({ conversation_id: 'v1', category_label: 'Experiência do paciente', category_code: 'EXPERIENCIA_DO_PACIENTE', reason_code: 'RECLAMACAO', related_ticket_id: 't1' }),
    T({ conversation_id: 'v2', orbita_protocol: '123', status: 'AGUARDANDO_PRESTADOR', out_of_scope: true, out_of_scope_sector: 'Faturamento' }),
    T({ conversation_id: 'v9', is_demo: true }),
  ];
  const convs = [C({ id: 'v1', tickets: 3 }), C({ id: 'v2', tickets: 1 }), C({ id: 'v3', tickets: 0, no_ticket_reason: 'Contato equivocado' }), C({ id: 'v4', status: 'ABERTA', closed_at: null }), C({ id: 'v9', tickets: 1, is_demo: true })];

  const kept = filterTickets(tickets, NO_FILTER);
  assert.equal(kept.length, 4, 'dados de demonstração ficam fora por padrão');
  assert.equal(groupBy(kept, (t) => t.category_label).reduce((s, g) => s + g.value, 0), kept.length);

  const col = collections(kept);
  assert.equal(col.abertas.length, 3);
  assert.equal(col.resolvidas.length, 1);
  assert.equal(col.noOrbita.length, 1, 'registrado no Órbita não é o mesmo que resolvido');
  assert.equal(col.noOrbita[0].status, 'AGUARDANDO_PRESTADOR');
  assert.equal(col.reclamacoes.length, 1);
  assert.equal(col.demandasNovas.length, 3, 'reclamação ligada à demanda original não conta como demanda nova');
  assert.equal(col.foraDaResponsabilidade.length, 1);

  const cv = filterConversations(convs, NO_FILTER, kept);
  const m = conversationMetrics(cv);
  assert.equal(m.total, 4);
  assert.equal(m.semTicket.length, 1);
  assert.equal(m.abertas.length, 1);
  assert.equal(m.firstResponseMedian, 4);
  assert.equal(ticketsPerConversation(cv), 4 / 3, 'média por atendimento encerrado, contando os sem ticket');

  const sector = filterConversations(convs, { ...NO_FILTER, category: 'Oxigenoterapia e recargas' }, filterTickets(tickets, { ...NO_FILTER, category: 'Oxigenoterapia e recargas' }));
  assert.deepEqual(sector.map((c) => c.id), ['v1']);

  const hm = heatmap(kept, (t) => t.created_at);
  assert.equal(hm.cells.flat().reduce((s, c) => s + c.length, 0), kept.length);
  assert.equal(hm.cells[2][10].length, 4, '15/12/2026 13h UTC = terça 10h em Brasília');
});

test('SLA vencido: aberto com prazo passado ou resolvido depois do prazo', () => {
  const now = Date.parse('2026-12-16T12:00:00Z');
  const c = collections([
    T({ sla_due_at: '2026-12-16T11:00:00Z' }),
    T({ sla_due_at: '2026-12-16T13:00:00Z' }),
    T({ sla_due_at: '2026-12-16T11:00:00+00:00', status: 'RESOLVIDO', resolved_at: '2026-12-16T08:30:00-03:00' }),
    T({ sla_due_at: '2026-12-16T11:00:00Z', status: 'RESOLVIDO', resolved_at: '2026-12-16T10:00:00Z' }),
  ], now);
  assert.equal(c.slaVencido.length, 2);
});
