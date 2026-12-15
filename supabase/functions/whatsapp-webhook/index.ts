/**
 * CIA CONNECT · ETAPA 1 — Webhook do WhatsApp Business Cloud API (SOMENTE RECEBE).
 *
 * O que faz:
 *  • GET  → responde ao desafio de verificação da Meta (hub.challenge) se hub.verify_token conferir.
 *  • POST → confere a assinatura X-Hub-Signature-256 (HMAC-SHA256 do corpo com a chave secreta do app)
 *           e só então grava mensagens/status pela função do banco connect_wa_ingest (sem duplicidade).
 * O que NÃO faz: não envia mensagens, não responde automaticamente, não chama a API da Meta,
 * não baixa mídias e não grava o conteúdo das mensagens nos logs.
 *
 * Publicação: arquivo único (pode ser colado no editor do painel do Supabase).
 * Verificação de JWT DESLIGADA só nesta função (a Meta não envia JWT); a assinatura da Meta é obrigatória.
 *
 * Segredos (Supabase → Edge Functions → Secrets). NUNCA no GitHub, no site ou no chat:
 *   WHATSAPP_VERIFY_TOKEN  texto aleatório criado por você (o mesmo valor vai no campo "Verify token" da Meta)
 *   WHATSAPP_APP_SECRET    "App secret" do app na Meta (Configurações do app → Básico)
 * Disponíveis automaticamente: SUPABASE_URL e a chave de servidor (SUPABASE_SECRET_KEYS ou SUPABASE_SERVICE_ROLE_KEY).
 */


/** Tamanho máximo aceito do corpo. A Meta documenta payloads de até 3 MB. */
export const MAX_BODY_BYTES = 3_500_000;

const enc = new TextEncoder();

/** Compara dois textos em tempo constante (não revela onde está a diferença). */
export function safeEqual(a: string, b: string): boolean {
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

export type VerifyResult = { ok: true; challenge: string } | { ok: false; status: number };

/**
 * Passo de verificação da Meta (GET):
 *   ?hub.mode=subscribe&hub.challenge=<texto>&hub.verify_token=<seu token>
 * Responde 200 com o próprio hub.challenge quando o token confere; 403 caso contrário.
 */
export function verifyChallenge(params: URLSearchParams, expectedToken: string | undefined): VerifyResult {
  if (!expectedToken || expectedToken.length < 16) return { ok: false, status: 500 }; // segredo ausente/fraco
  const mode = params.get('hub.mode');
  const token = params.get('hub.verify_token') ?? '';
  const challenge = params.get('hub.challenge') ?? '';
  if (mode !== 'subscribe' || !safeEqual(token, expectedToken)) return { ok: false, status: 403 };
  // o desafio é devolvido como texto puro; aceita só letras, números e - _ . (a Meta envia números)
  if (!/^[A-Za-z0-9._-]{1,256}$/.test(challenge)) return { ok: false, status: 400 };
  return { ok: true, challenge };
}

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** HMAC-SHA256 do corpo BRUTO (bytes exatamente como chegaram), com a chave secreta do app. */
export async function hmacSha256Hex(secret: string, body: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const data = body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer;
  return toHex(await crypto.subtle.sign('HMAC', key, data));
}

/**
 * Valida o cabeçalho X-Hub-Signature-256 ("sha256=<hex>").
 * Retorna false para cabeçalho ausente, malformado ou assinatura diferente.
 */
export async function verifySignature(header: string | null, body: Uint8Array, appSecret: string): Promise<boolean> {
  if (!header || !appSecret) return false;
  const m = /^sha256=([0-9a-fA-F]{64})$/.exec(header.trim());
  if (!m) return false;
  const expected = await hmacSha256Hex(appSecret, body);
  return safeEqual(m[1].toLowerCase(), expected);
}

/** Lê o corpo como bytes, recusando-o se passar do limite (sem carregar tudo antes). */
export async function readBodyLimited(req: Request, limit = MAX_BODY_BYTES): Promise<Uint8Array | null> {
  const declared = Number(req.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > limit) return null;
  if (!req.body) return new Uint8Array(0);
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.byteLength;
  }
  return out;
}

/** Converte o corpo já autenticado em objeto JSON; null se não for um objeto válido. */
export function parsePayload(body: Uint8Array): Record<string, unknown> | null {
  try {
    const v = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Chave de acesso ao banco disponível na Edge Function (novo formato ou legado). Nunca vai ao navegador. */
export function serverKey(get: (name: string) => string | undefined): string | undefined {
  const keys = get('SUPABASE_SECRET_KEYS');
  if (keys) {
    try {
      const k = (JSON.parse(keys) as Record<string, string>)['default'];
      if (k) return k;
    } catch {
      /* usa a chave legada */
    }
  }
  return get('SUPABASE_SERVICE_ROLE_KEY');
}

// ---------------------------------------------------------------------------------------------
// Servidor
// ---------------------------------------------------------------------------------------------
type Env = (name: string) => string | undefined;

const text = (body: string, status: number) =>
  new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });

type Ingest = (payload: Record<string, unknown>) => Promise<{ error: unknown }>;

/** Trata uma requisição. Separado do servidor para poder ser testado sem rede nem banco. */
export async function handle(req: Request, env: Env, ingest: Ingest): Promise<Response> {
  if (req.method === 'GET') {
    const r = verifyChallenge(new URL(req.url).searchParams, env('WHATSAPP_VERIFY_TOKEN'));
    if (r.ok) return text(r.challenge, 200);
    if (r.status === 500) {
      console.error('whatsapp-webhook: WHATSAPP_VERIFY_TOKEN ausente ou curto demais.');
      return text('server not configured', 500);
    }
    return text(r.status === 400 ? 'bad request' : 'forbidden', r.status);
  }

  if (req.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'GET, POST' } });

  const appSecret = env('WHATSAPP_APP_SECRET');
  if (!appSecret) {
    console.error('whatsapp-webhook: WHATSAPP_APP_SECRET ausente.');
    return text('server not configured', 500);
  }
  const body = await readBodyLimited(req);
  if (body === null) return text('payload too large', 413);
  if (!(await verifySignature(req.headers.get('x-hub-signature-256'), body, appSecret))) {
    console.warn('whatsapp-webhook: assinatura ausente ou inválida — requisição recusada.');
    return text('invalid signature', 401);
  }
  const payload = parsePayload(body);
  if (!payload) return text('invalid json', 400);

  const { error } = await ingest(payload);
  if (error) {
    // 500 → a Meta tenta reenviar depois; a gravação é idempotente (não duplica).
    console.error('whatsapp-webhook: falha ao gravar no banco.', (error as { code?: string }).code ?? '');
    return text('temporary error', 500);
  }
  return text('EVENT_RECEIVED', 200);
}

const DenoRT = (globalThis as { Deno?: { serve: (h: (r: Request) => Promise<Response>) => unknown; env: { get: Env } } }).Deno;
if (DenoRT) {
  const env: Env = (n) => DenoRT.env.get(n);
  let client: { rpc: (fn: string, args: object) => PromiseLike<{ error: unknown }> } | null = null;
  const ingest: Ingest = async (payload) => {
    if (!client) {
      const url = env('SUPABASE_URL');
      const key = serverKey(env);
      if (!url || !key) return { error: { code: 'NO_SERVER_KEY' } };
      const { createClient } = await import('npm:@supabase/supabase-js@2.119.2');
      client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    }
    return await client!.rpc('connect_wa_ingest', { p_payload: payload });
  };
  DenoRT.serve((req) =>
    handle(req, env, ingest).catch((e) => {
      console.error('whatsapp-webhook: erro inesperado.', e instanceof Error ? e.name : '');
      return text('temporary error', 500);
    }),
  );
}
