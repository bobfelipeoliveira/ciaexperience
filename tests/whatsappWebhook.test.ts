// Testes do webhook do WhatsApp com dados 100% FICTÍCIOS (números de exemplo da documentação da Meta).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import {
  handle, verifyChallenge, verifySignature, safeEqual, serverKey, parsePayload, MAX_BODY_BYTES,
} from '../supabase/functions/whatsapp-webhook/index.ts';

const TOKEN = 'token-de-teste-ficticio-0123456789';
const SECRET = 'segredo-de-teste-ficticio';
const URL_BASE = 'https://exemplo.supabase.co/functions/v1/whatsapp-webhook';
const env = (vars: Record<string, string>) => (n: string) => vars[n];
const ENV = env({ WHATSAPP_VERIFY_TOKEN: TOKEN, WHATSAPP_APP_SECRET: SECRET });

const payload = JSON.stringify({
  object: 'whatsapp_business_account',
  entry: [{ id: '000000000000000', changes: [{ field: 'messages', value: {
    messaging_product: 'whatsapp',
    metadata: { display_phone_number: '15550783881', phone_number_id: '106540352242922' },
    contacts: [{ profile: { name: 'Pessoa Ficticia' }, wa_id: '16505551234' }],
    messages: [{ from: '16505551234', id: 'wamid.TESTE1', timestamp: '1700000000', type: 'text', text: { body: 'teste' } }],
  } }] }],
});
const sign = (body: string, secret = SECRET) => 'sha256=' + createHmac('sha256', secret).update(body).digest('hex');

function capture() {
  const calls: unknown[] = [];
  return { calls, ingest: async (p: Record<string, unknown>) => { calls.push(p); return { error: null }; } };
}

test('GET: desafio devolvido quando o token confere', async () => {
  const r = await handle(new Request(`${URL_BASE}?hub.mode=subscribe&hub.challenge=1158201444&hub.verify_token=${TOKEN}`), ENV, capture().ingest);
  assert.equal(r.status, 200);
  assert.equal(await r.text(), '1158201444');
});

test('GET: token errado, modo errado ou desafio inválido são recusados', () => {
  const p = (q: string) => new URLSearchParams(q);
  assert.deepEqual(verifyChallenge(p(`hub.mode=subscribe&hub.challenge=1&hub.verify_token=errado`), TOKEN), { ok: false, status: 403 });
  assert.deepEqual(verifyChallenge(p(`hub.mode=unsubscribe&hub.challenge=1&hub.verify_token=${TOKEN}`), TOKEN), { ok: false, status: 403 });
  assert.deepEqual(verifyChallenge(p(`hub.mode=subscribe&hub.challenge=<script>x</script>&hub.verify_token=${TOKEN}`), TOKEN), { ok: false, status: 400 });
  assert.deepEqual(verifyChallenge(p(`hub.mode=subscribe&hub.challenge=1&hub.verify_token=`), undefined), { ok: false, status: 500 });
  assert.deepEqual(verifyChallenge(p(`hub.mode=subscribe&hub.challenge=1&hub.verify_token=curto`), 'curto'), { ok: false, status: 500 });
});

test('POST: assinatura válida grava; resposta 200', async () => {
  const c = capture();
  const r = await handle(new Request(URL_BASE, { method: 'POST', body: payload, headers: { 'X-Hub-Signature-256': sign(payload) } }), ENV, c.ingest);
  assert.equal(r.status, 200);
  assert.equal(await r.text(), 'EVENT_RECEIVED');
  assert.equal(c.calls.length, 1);
  assert.equal((c.calls[0] as { object: string }).object, 'whatsapp_business_account');
});

test('POST: sem assinatura, assinatura errada ou corpo alterado → 401 e NADA é gravado', async () => {
  const c = capture();
  const send = (h: Record<string, string>, body = payload) => handle(new Request(URL_BASE, { method: 'POST', body, headers: h }), ENV, c.ingest);
  assert.equal((await send({})).status, 401);
  assert.equal((await send({ 'X-Hub-Signature-256': sign(payload, 'outro-segredo') })).status, 401);
  assert.equal((await send({ 'X-Hub-Signature-256': sign(payload) }, payload.replace('teste', 'TESTE'))).status, 401);
  assert.equal((await send({ 'X-Hub-Signature-256': 'sha1=abc' })).status, 401);
  assert.equal(c.calls.length, 0);
});

test('POST: falha no banco → 500 (a Meta reenvia; a gravação não duplica)', async () => {
  const r = await handle(new Request(URL_BASE, { method: 'POST', body: payload, headers: { 'X-Hub-Signature-256': sign(payload) } }), ENV,
    async () => ({ error: { code: 'XX000' } }));
  assert.equal(r.status, 500);
});

test('POST: segredo do app ausente → 500 sem gravar; corpo grande → 413; JSON inválido → 400', async () => {
  const c = capture();
  const r1 = await handle(new Request(URL_BASE, { method: 'POST', body: payload, headers: { 'X-Hub-Signature-256': sign(payload) } }),
    env({ WHATSAPP_VERIFY_TOKEN: TOKEN }), c.ingest);
  assert.equal(r1.status, 500);
  const big = 'x'.repeat(MAX_BODY_BYTES + 1);
  assert.equal((await handle(new Request(URL_BASE, { method: 'POST', body: big, headers: { 'X-Hub-Signature-256': sign(big) } }), ENV, c.ingest)).status, 413);
  const bad = '[1,2,3]';
  assert.equal((await handle(new Request(URL_BASE, { method: 'POST', body: bad, headers: { 'X-Hub-Signature-256': sign(bad) } }), ENV, c.ingest)).status, 400);
  assert.equal(c.calls.length, 0);
});

test('GET: textos distintos para token errado e segredo ausente', async () => {
  const q = `${URL_BASE}?hub.mode=subscribe&hub.challenge=1&hub.verify_token=errado`;
  const r1 = await handle(new Request(q), ENV, capture().ingest);
  assert.equal(r1.status, 403);
  assert.equal(await r1.text(), 'forbidden');
  const r2 = await handle(new Request(q), env({}), capture().ingest);
  assert.equal(r2.status, 500);
  assert.equal(await r2.text(), 'server not configured');
});

test('outros métodos → 405', async () => {
  assert.equal((await handle(new Request(URL_BASE, { method: 'PUT', body: '{}' }), ENV, capture().ingest)).status, 405);
});

test('auxiliares: comparação, assinatura em maiúsculas, chave do servidor, JSON', async () => {
  assert.equal(safeEqual('abc', 'abc'), true);
  assert.equal(safeEqual('abc', 'abd'), false);
  assert.equal(safeEqual('abc', 'abcd'), false);
  const bytes = new TextEncoder().encode(payload);
  assert.equal(await verifySignature(sign(payload).toUpperCase().replace('SHA256=', 'sha256='), bytes, SECRET), true);
  assert.equal(serverKey(env({ SUPABASE_SECRET_KEYS: '{"default":"novo"}', SUPABASE_SERVICE_ROLE_KEY: 'legado' })), 'novo');
  assert.equal(serverKey(env({ SUPABASE_SECRET_KEYS: 'xx', SUPABASE_SERVICE_ROLE_KEY: 'legado' })), 'legado');
  assert.equal(parsePayload(new TextEncoder().encode('{"a":1}'))?.a, 1);
  assert.equal(parsePayload(new Uint8Array([0xff, 0xfe])), null);
});
