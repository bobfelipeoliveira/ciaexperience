/** Planilha da equipe médica: análise antes de importar. Dados 100% fictícios. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeSheet, classifyFrequency, doctorKey, findColumn, isDateText } from '../src/modules/palliative-care/domain/medicalSheet.ts';
import { visitStatus } from '../src/modules/palliative-care/domain/labels.ts';
import type { Table } from '../src/modules/palliative-care/domain/tableReader.ts';

const H = ['Nome', 'OPS', 'Diagnóstico', 'Frequencia', 'Região', 'Agendada', 'Quem indicou', 'Médico Rota', 'Medico Paliaivista'];
const row = (r: number, v: string[]) => ({ row: r, values: Object.fromEntries(H.map((h, i) => [h, v[i] ?? ''])) });
const T: Table = { sheet: 'Página1', headers: H, rows: [
  row(2, ['Ana Ficticia', 'AMIL', '', 'Mensal', 'Bairro A', '10/01/2027', 'Coord', 'Dra. Rota Ficticia', 'Dr Pal Ficticio']),
  row(3, ['Bruno Ficticio', 'amil ', '', 'Avaliar', 'Bairro B', 'Rota - texto', '', 'Rota Ficticia', 'Dr Pal Ficticio']),
  row(4, ['ana  ficticia', '', '', 'Stand by', 'bairro a', '', '', '', '']),
  row(5, ['Carla Ficticia', 'Bradesco', '', 'Qualquer', '', '', '', 'Não tem medico', '']),
  row(6, ['Bruno Ficticio', 'AMIL', '', 'Hospitalização', 'Bairro C', '', '', '', '']),
] };

test('regras da coluna Frequencia iguais às do banco', () => {
  assert.deepEqual(classifyFrequency(' mensal '), { kind: 'FREQUENCIA', frequency: 'MENSAL' });
  assert.deepEqual(classifyFrequency('Demanda'), { kind: 'FREQUENCIA', frequency: 'SOB_DEMANDA' });
  assert.equal((classifyFrequency('Avaliação') as { eligibility?: string }).eligibility, 'EM_AVALIACAO');
  assert.equal((classifyFrequency('HOSPITALIZADO') as { assistance?: string }).assistance, 'HOSPITALIZADO');
  assert.equal((classifyFrequency('Não teve visita') as { situation?: string }).situation, 'VERIFICAR_AUSENCIA_VISITA');
  assert.equal(classifyFrequency('xyz').kind, 'DESCONHECIDO');
  assert.equal(classifyFrequency('').kind, 'VAZIO');
});

test('datas e colunas', () => {
  assert.ok(isDateText('10/01/2027') && isDateText('2027-01-10') && !isDateText('31/02/2027') && !isDateText('Rota - Ana'));
  assert.equal(findColumn(['Frequência', 'Médico Paliativista'], 'Frequencia'), 'Frequência');
  assert.equal(findColumn(['Medico Paliaivista'], 'Medico Paliaivista', 'Médico Paliativista'), 'Medico Paliaivista');
  assert.equal(doctorKey('Dra. Rota  Ficticia'), 'rota ficticia');
});

test('relatório de inconsistências: não mescla, só aponta', () => {
  const r = analyzeSheet(T);
  assert.equal(r.withName, 5);
  assert.equal(r.distinctNames, 3);
  assert.deepEqual(r.missingColumns, []);
  assert.deepEqual(r.optionalMissing, ['ID', 'Data de nascimento']);
  const ana = r.repeatedNames.find((x) => x.rows.includes(2));
  assert.ok(ana?.sameRegion, 'Ana: mesmo nome e mesma região');
  const bruno = r.repeatedNames.find((x) => x.rows.includes(3));
  assert.equal(bruno?.sameRegion, false, 'Bruno: regiões diferentes');
  assert.equal(r.frequency.desconhecidos, 1);
  assert.equal(r.scheduled.textos, 1);
  assert.equal(r.scheduled.datas, 1);
  assert.ok(r.issues.some((i) => i.kind === 'Região vazia' && i.row === 5));
  assert.equal(r.doctors.length, 1, 'grafias do mesmo médico agrupadas; "Não tem medico" ignorado');
  assert.equal(r.plans.length, 1, 'AMIL/amil agrupados');
});

test('visita vencida = prevista com data passada', () => {
  assert.equal(visitStatus('PREVISTA', '2026-01-01', '2026-12-22'), 'VENCIDA');
  assert.equal(visitStatus('PREVISTA', '2027-01-01', '2026-12-22'), 'PREVISTA');
  assert.equal(visitStatus('REALIZADA', '2026-01-01', '2026-12-22'), 'REALIZADA');
});
