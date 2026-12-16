// Testes da importação inteligente (colar texto) — dados 100% fictícios.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBrDateTime, findSignature, missingRequired, countDetected } from '../src/core/import/extract.ts';
import {
  parseRemovalEmail, buildRemovalEmail, forecastInput, removalStats, groupStats, median, REMOVAL_FIELDS, type ReportRow,
} from '../src/modules/removals/domain/removals.ts';
import { parseDispatch, parseRequest } from '../src/modules/communication/domain/importers.ts';

const EMAIL = `Solicito Atendimento de Remoção
Paciente: Paciente Ficticio Remocao
Tipo de Ambulancia: Ambulancia Pre Hospitalar Adulto UTI (APH)
Tipo de Remoção: APH
Data da Remoção: 15/12/2026 22:07
Origem: Rua Ficticia Teste, 199 (apartamento 101) - Tauá, 21920000
Destino: A Definir
Observações: QUADRO FICTICIO DE TESTE

Este e-mail foi gerado automaticamente pelo formulário.
At.te,
SOLICITANTE FICTICIA DE TESTE`;

test('e-mail de remoção: extrai todos os campos do formulário', () => {
  const { fields: f } = parseRemovalEmail(EMAIL);
  assert.equal(f.patient_name.value, 'Paciente Ficticio Remocao');
  assert.equal(f.ambulance_type.value, 'Ambulancia Pre Hospitalar Adulto UTI (APH)');
  assert.equal(f.removal_type.value, 'APH');
  assert.equal(f.removal_type.confidence, 'found');
  assert.equal(f.scheduled_at.value, '2026-12-15T22:07:00-03:00');
  assert.match(f.origin.value ?? '', /Tauá, 21920000/);
  assert.equal(f.destination.value, 'A Definir');
  assert.equal(f.notes.value, 'QUADRO FICTICIO DE TESTE');
  assert.equal(f.requester_name.value, 'SOLICITANTE FICTICIA DE TESTE');
});

test('e-mail de remoção: NÃO inventa pagamento, sentido, operadora nem prestador', () => {
  const { fields: f } = parseRemovalEmail(EMAIL);
  for (const k of ['payment_responsibility', 'direction', 'health_plan', 'provider']) {
    assert.equal(f[k].value, null, k); assert.equal(f[k].confidence, 'missing', k);
  }
  const miss = missingRequired(REMOVAL_FIELDS, f).map((x) => x.key);
  assert.deepEqual(miss, ['payment_responsibility']);
  assert.ok(countDetected(f) >= 8);
});

test('e-mail de remoção: município deduzido pelo bairro fica como "inferido" (confirmar)', () => {
  const { fields: f } = parseRemovalEmail(EMAIL);
  assert.equal(f.origin_city.confidence, 'inferred');
  assert.equal(f.origin_city.value, 'Rio de Janeiro');
});

test('data sem horário não é completada', () => {
  assert.deepEqual(parseBrDateTime('15/12/2026'), { iso: null, dateOnly: '2026-12-15' });
  const { fields } = parseRemovalEmail('Paciente: Fulano Ficticio\nData da Remoção: 15/12/2026\nTipo de Remoção: Eletivo');
  assert.equal(fields.scheduled_at.value, null);
  assert.equal(fields.removal_type.value, 'ELETIVO');
  assert.equal(parseBrDateTime('31/13/2026 10:00').iso, null);
});

test('tipo deduzido pela ambulância quando falta o tipo', () => {
  const { fields } = parseRemovalEmail('Paciente: Fulano Ficticio\nTipo de Ambulancia: Ambulancia UTI (APH)');
  assert.equal(fields.removal_type.value, 'APH'); assert.equal(fields.removal_type.confidence, 'inferred');
});

test('e-mail padronizado NUNCA leva a responsabilidade pelo pagamento', () => {
  const e = buildRemovalEmail({ code: 'RM-000001', patient_name: 'Paciente Ficticio', ambulance_type: 'UTI', removal_type: 'OBITO',
    direction: 'IDA_E_VOLTA', scheduled_at: '2026-12-15T22:07:00-03:00', origin: 'Rua X', destination: null, notes: null });
  assert.doesNotMatch(e.body, /SOLAR|OPS|pagamento|A_DEFINIR/i);
  assert.match(e.body, /Tipo de Remoção: ÓBITO/);
  assert.match(e.body, /Sentido: IDA E VOLTA/);
  assert.match(e.body, /Data da Remoção: 15\/12\/2026 22:07/);
  assert.match(e.body, /Destino: A definir/);
});

test('previsão: minutos OU horário', () => {
  assert.deepEqual(forecastInput('40', ''), { minutes: 40, at: null, error: null });
  assert.ok(forecastInput('40', '22:30').error);
  assert.ok(forecastInput('0', '').error);
  assert.ok(forecastInput('', '25:00').error);
  const now = new Date('2026-12-16T01:00:00Z'); // 22:00 em Brasília
  const r = forecastInput('', '22:30', now);
  assert.equal(r.at, '2026-12-16T01:30:00.000Z');
  const r2 = forecastInput('', '00:15', now); // depois da meia-noite
  assert.equal(r2.at, '2026-12-16T03:15:00.000Z');
});

const row = (p: Partial<ReportRow>): ReportRow => ({
  id: 'x', code: 'RM', patient_name: 'P', payment_responsibility: 'SOLAR', health_plan: null, provider: null, ambulance_type: null,
  removal_type: 'APH', direction: null, origin_city: null, shift: 'DIURNO', status: 'CONCLUIDA', outcome: 'REALIZADA',
  requested_at: '', scheduled_at: null, accepted_at: null, arrived_at: null, completed_at: null, first_forecast_at: null,
  current_forecast_at: null, forecast_count: 1, entry_mode: 'MANUAL', fill_seconds: null, wait_min: null, accept_min: null,
  arrival_min: null, delay_first_min: null, met_first: null, met_last: null, is_demo: false, created_by_name: null, ...p,
});

test('indicadores SOLAR × OPS: média, mediana, máximo, cumprimento e mudanças de previsão', () => {
  const rows = [
    row({ wait_min: 60, met_first: true, met_last: true, delay_first_min: -5 }),
    row({ wait_min: 90, met_first: false, met_last: true, delay_first_min: 20, forecast_count: 3 }),
    row({ wait_min: 150, payment_responsibility: 'OPS', provider: 'Prestador B', met_first: false, met_last: false, delay_first_min: 40 }),
    row({ status: 'CANCELADA', outcome: 'CANCELADA_PELA_FAMILIA', forecast_count: 0, payment_responsibility: 'OPS' }),
    row({ status: 'SOLICITADA', outcome: null, forecast_count: 0 }),
  ];
  const s = removalStats(rows);
  assert.equal(s.total, 5); assert.equal(s.canceladas, 1); assert.equal(s.emAberto, 1);
  assert.equal(s.esperaMedia, 100); assert.equal(s.esperaMediana, 90); assert.equal(s.esperaMax, 150);
  assert.equal(s.cumprePrimeira, 33.3); assert.equal(s.cumpreUltima, 66.7);
  assert.equal(s.atrasoMedioPrimeira, 20); // atraso negativo conta como 0
  assert.equal(s.mudancasPrevisao, 2); assert.equal(s.comMudanca, 1); assert.equal(s.semPrevisao, 1);
  const g = groupStats(rows, 'provider');
  assert.equal(g[0].group, 'Não informado'); assert.equal(g[0].solar.total, 3); assert.equal(g[0].ops.total, 1);
  assert.equal(median([1, 2, 3, 4]), 2.5);
});

test('acionamento colado: tipo, responsável e previsão em minutos (inferida, para confirmar)', () => {
  const now = new Date('2026-12-16T15:00:00Z');
  const { fields: f } = parseDispatch('Acionamento: Telemedicina TytoCare\nPaciente: Paciente Ficticio\nResponsável: Dra. Ficticia\nPrevisão: 40 min', now);
  assert.equal(f.kind.value, 'TELEMEDICINA');
  assert.equal(f.responsible.value, 'Dra. Ficticia');
  assert.equal(f.forecast_at.value, '2026-12-16T15:40:00.000Z');
  assert.equal(f.forecast_at.confidence, 'inferred');
  assert.equal(f.triggered_at.value, null);
});

test('solicitação colada: categoria por palavra-chave (inferida) e campos de item', () => {
  const { fields: f } = parseRequest('Paciente: Paciente Ficticio\nPreciso de fraldas\nItem: Fralda G\nQuantidade: 2 pacotes\nTelefone: (21) 90000-0000');
  assert.equal(f.category_code.value, 'MATERIAIS'); assert.equal(f.category_code.confidence, 'inferred');
  assert.equal(f.item.value, 'Fralda G'); assert.equal(f.quantity.value, '2'); assert.equal(f.phone.value, '(21) 90000-0000');
  const o = parseRequest('Informo que o paciente foi hospitalizado hoje');
  assert.equal(o.fields.category_code.value, 'ATUALIZACAO_ASSISTENCIAL');
  assert.equal(o.fields.patient_name.value, null);
});

test('assinatura', () => {
  assert.equal(findSignature('texto\nAtenciosamente,\nFulana Ficticia da Silva'), 'Fulana Ficticia da Silva');
  assert.equal(findSignature('sem assinatura'), null);
});

import { productivity, dispatchStats, type EntryRow, type DispatchRow } from '../src/modules/communication/domain/productivity.ts';

test('produtividade manual × importação: medianas, economia e descarte de formulário esquecido', () => {
  const e = (mode: 'MANUAL' | 'IMPORTACAO', s: number, missing: number | null = null): EntryRow => ({ service: 'REMOCAO', entry_mode: mode, fill_seconds: s, fields_detected: null, fields_missing: missing, user_name: null });
  const [p] = productivity([e('MANUAL', 180), e('MANUAL', 240), e('MANUAL', 9000), e('IMPORTACAO', 60, 1), e('IMPORTACAO', 40, 0)]);
  assert.equal(p.manual, 3); assert.equal(p.imported, 2); assert.equal(p.importShare, 40);
  assert.equal(p.manualMedian, 210); assert.equal(p.importMedian, 50);   // 9000 s descartado
  assert.equal(p.savedPerRecord, 160); assert.equal(p.savedTotalMin, 5.3); assert.equal(p.avgMissing, 0.5);
});

test('indicadores de acionamento por tipo', () => {
  const d = (p: Partial<DispatchRow>): DispatchRow => ({ kind: 'MEDICO', status: 'REALIZADO', triggered_at: '2026-12-16T10:00:00Z', forecast_at: null, returned_at: null, done_at: null, responsible: null, shift: 'DIURNO', is_demo: false, ...p });
  const [s] = dispatchStats([
    d({ forecast_at: '2026-12-16T11:00:00Z', done_at: '2026-12-16T10:50:00Z', returned_at: '2026-12-16T10:10:00Z' }),
    d({ forecast_at: '2026-12-16T11:00:00Z', done_at: '2026-12-16T11:30:00Z' }),
    d({ status: 'ACIONADO' }),
  ]);
  assert.equal(s.total, 3); assert.equal(s.realizados, 2); assert.equal(s.abertos, 1); assert.equal(s.semPrevisao, 1);
  assert.equal(s.cumprePrevisao, 50); assert.equal(s.tempoRealizacaoMediana, 70); assert.equal(s.tempoRetornoMediana, 10);
});
