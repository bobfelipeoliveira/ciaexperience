// Testes das funções puras do envio manual (dados 100% fictícios).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRequest, buildGraphPayload, parseGraphResponse, friendlyMetaError } from '../supabase/functions/whatsapp-send/index.ts';

const REF = '0b7c2f4e-1a2b-4c3d-8e9f-001122334455';

test('pedido válido e inválidos', () => {
  assert.deepEqual(parseRequest({ contact_key: '5511900000001', body: 'Olá', client_ref: REF }), { contact_key: '5511900000001', body: 'Olá', client_ref: REF });
  assert.equal(parseRequest({ contact_key: 'US.T80CCCC', body: 'x', client_ref: REF })?.contact_key, 'US.T80CCCC');
  assert.equal(parseRequest(null), null);
  assert.equal(parseRequest({ contact_key: '55 11', body: 'x', client_ref: REF }), null);
  assert.equal(parseRequest({ contact_key: '5511900000001', body: '', client_ref: REF }), null);
  assert.equal(parseRequest({ contact_key: '5511900000001', body: 'x'.repeat(4097), client_ref: REF }), null);
  assert.equal(parseRequest({ contact_key: '5511900000001', body: 'x', client_ref: 'abc' }), null);
});

test('corpo para a Meta: telefone em "to"; sem telefone, BSUID em "recipient"; sem modelos', () => {
  const a = buildGraphPayload({ id: '1', existing: false, status: 'PENDENTE', to_wa_id: '5511900000001', body: 'Olá' });
  assert.deepEqual(a, { messaging_product: 'whatsapp', recipient_type: 'individual', type: 'text', text: { preview_url: false, body: 'Olá' }, to: '5511900000001' });
  const b = buildGraphPayload({ id: '1', existing: false, status: 'PENDENTE', to_user_id: 'US.T80CCCC', body: 'Olá' });
  assert.equal(b.recipient, 'US.T80CCCC');
  assert.equal('to' in b, false);
  assert.throws(() => buildGraphPayload({ id: '1', existing: false, status: 'PENDENTE', body: 'x' }));
});

test('resposta da Meta: aceita, recusada e erro de rede', () => {
  assert.deepEqual(parseGraphResponse(200, { messages: [{ id: 'wamid.X' }] }), { wamid: 'wamid.X', code: null, detail: null });
  assert.deepEqual(parseGraphResponse(400, { error: { code: 131047, message: 'Re-engagement message', error_data: { details: 'Mais de 24 horas' } } }),
    { wamid: null, code: 131047, detail: 'Mais de 24 horas' });
  assert.deepEqual(parseGraphResponse(500, null), { wamid: null, code: 500, detail: 'HTTP 500' });
  assert.equal(parseGraphResponse(400, { error: { code: 1, message: 'y'.repeat(400) } }).detail?.length, 300);
  assert.match(friendlyMetaError(131047), /24 horas/);
  assert.match(friendlyMetaError(190), /Token/);
  assert.match(friendlyMetaError(null), /recusou/);
});
