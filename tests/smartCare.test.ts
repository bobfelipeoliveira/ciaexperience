import { test } from 'node:test';
import assert from 'node:assert/strict';
import { interpretAll, splitRecords, extractCadastral, findDate } from '../src/modules/palliative-care/domain/smartCare.ts';

// Pacientes 100% fictícios
const P = [
  { id: '1', full_name: 'Maria Aparecida Ficticia', external_id: 'DEMO-0001' },
  { id: '2', full_name: 'Joao Carlos Inventado', external_id: 'DEMO-0002' },
  { id: '3', full_name: 'Maria Helena Ficticia', external_id: 'DEMO-0003' },
];
const today = '2026-12-04';

test('evolução com paciente, data, profissional e pendência', () => {
  const [r] = interpretAll('05/12/2026 14:30 - Paciente Joao Carlos Inventado segue estável. Enf. Ana Souza. Solicitar fralda para a família.', P, today);
  assert.equal(r.patient?.id, '2');
  assert.equal(r.date, '2026-12-05');
  assert.equal(r.time, '14:30');
  assert.equal(r.professional, 'Enf. Ana Souza');
  assert.equal(r.kind, 'EVOLUCAO');
  assert.equal(r.clinical, true);
  assert.equal(r.tasks.length, 1);
});

test('não inventa: sem data, sem profissional e sem paciente vira ausência', () => {
  const [r] = interpretAll('Paciente com boa aceitação da dieta.', P, today);
  assert.equal(r.patient, null);
  assert.equal(r.date, null);
  assert.equal(r.professional, null);
  assert.ok(r.missing.some((m) => m.includes('Paciente')));
  assert.ok(r.missing.some((m) => m.includes('Data')));
});

test('data relativa exige confirmação', () => {
  const [r] = interpretAll('Hoje visita domiciliar à Maria Aparecida Ficticia. Dra. Paula Lima', P, today);
  assert.equal(r.date, null);
  assert.equal(r.kind, 'VISITA');
  assert.ok(r.ambiguities.some((a) => a.includes('hoje')));
});

test('ambiguidade entre pacientes de nomes parecidos', () => {
  const [r] = interpretAll('Contato com a família da Maria Ficticia em 03/12.', P, today);
  assert.equal(r.patient, null);
  assert.equal(r.patientCandidates.length, 2);
  assert.ok(r.ambiguities[0].includes('Mais de um paciente'));
});

test('novo paciente por rótulos, sem confundir nascimento com data do registro', () => {
  const text = 'Paciente: Lucia Nova Ficticia\nData de nascimento: 10/03/1941\nConvênio: Operadora Demo B\nBairro: Tijuca\nResponsável: Pedro (filho)\nTelefone: (21) 90000-0000';
  const [r] = interpretAll(text, P, today);
  assert.equal(r.kind, 'NOVO_PACIENTE');
  assert.equal(r.cadastral.full_name, 'Lucia Nova Ficticia');
  assert.equal(r.cadastral.birth_date, '1941-03-10');
  assert.equal(r.cadastral.health_plan, 'Operadora Demo B');
  assert.equal(r.date, null);
});

test('vários registros colados de uma vez', () => {
  const t = '01/12 Maria Aparecida Ficticia: queda da própria altura. Enf. Rui\n02/12 Joao Carlos Inventado: solicitado fisioterapia motora. Dr. Caio\n03/12 DEMO-0003 orientada família sobre mudança de decúbito.';
  const rs = interpretAll(t, P, today);
  assert.equal(rs.length, 3);
  assert.deepEqual(rs.map((r) => r.kind), ['INTERCORRENCIA', 'SOLICITACAO_TERAPIA', 'ORIENTACAO']);
  assert.equal(rs[2].patient?.id, '3');
  assert.equal(splitRecords('a\n---\nb').length, 2);
});

test('datas inválidas não são aceitas', () => {
  assert.equal(findDate('31/02/2026', today).iso, null);
  assert.equal(extractCadastral('CEP: 123').cep, undefined);
});
