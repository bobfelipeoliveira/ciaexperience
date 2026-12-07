import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suggestField, parseDelimited } from '../src/modules/palliative-care/domain/tableReader.ts';

test('títulos da planilha da Comissão são sugeridos corretamente', () => {
  const map = Object.fromEntries(['Nome', 'OPS', 'Diagnóstico', 'Frequencia', 'Região', 'Agendada', 'Quem indicou', 'Médico Rota', 'Medico Paliaivista', 'Nº Atendimento']
    .map((h) => [h, suggestField(h)]));
  assert.deepEqual(map, {
    Nome: 'full_name', OPS: 'health_plan', 'Diagnóstico': 'diagnostico', Frequencia: 'frequencia_situacao', 'Região': 'neighborhood',
    Agendada: 'next_visit_at', 'Quem indicou': 'referral_source', 'Médico Rota': 'medico_rota', 'Medico Paliaivista': 'medico_paliativista',
    'Nº Atendimento': 'external_id',
  });
});

test('colagem do Google Sheets (TSV) com dados fictícios', () => {
  const t = parseDelimited('Nome\tOPS\tFrequencia\nPaciente Teste 01\tAmil\tStand by\n', 'colado', 1);
  assert.deepEqual(t.headers, ['Nome', 'OPS', 'Frequencia']);
  assert.equal(t.rows[0].values.Frequencia, 'Stand by');
});
