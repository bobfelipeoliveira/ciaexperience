/**
 * CIA CONNECT · ETAPA 2 — Envio de resposta MANUAL pelo WhatsApp Business Cloud API.
 *
 * Fluxo (somente quando uma pessoa clica em "Enviar" na tela Conversas):
 *  1) confere o login do usuário (verificação de JWT LIGADA nesta função — padrão do Supabase);
 *  2) connect_prepare_send (banco, com o login do usuário): permissão connect.send, janela de 24 h,
 *     limites por minuto e por mês, registro com quem enviou; clique repetido não envia de novo;
 *  3) chamada à API da Meta (mensagem de texto de atendimento; NUNCA modelos pagos);
 *  4) connect_finish_send (banco, chave de servidor) grava o resultado.
 * NÃO há respostas automáticas: esta função só age a partir de um clique de uma pessoa logada.
 *
 * Segredos (Supabase → Edge Functions → Secrets). NUNCA no GitHub, no site ou no chat:
 *   WHATSAPP_ACCESS_TOKEN   token de acesso de usuário do sistema (Meta Business), permissão whatsapp_business_messaging
 *   ALLOWED_ORIGIN          (opcional) https://bobfelipeoliveira.github.io
 *   WHATSAPP_GRAPH_VERSION  (opcional) versão da Graph API; padrão abaixo
 * Disponíveis automaticamente: SUPABASE_URL, chaves publicável e de servidor.
 */

export const GRAPH_VERSION_DEFAULT = 'v27.0';

export type Prepared = {
  id: string;
  existing: boolean;
  status: string;
  phone_number_id?: string;
  to_wa_id?: string | null;
  to_user_id?: string | null;
  body?: string;
};

/** Valida o pedido vindo da tela. */
export function parseRequest(v: unknown): { contact_key: string; body: string; client_ref: string } | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const contact_key = typeof o.contact_key === 'string' ? o.contact_key.trim() : '';
  const body = typeof o.body === 'string' ? o.body : '';
  const client_ref = typeof o.client_ref === 'string' ? o.client_ref : '';
  if (!/^[A-Za-z0-9.+_-]{3,128}$/.test(contact_key)) return null;
  if (body.length < 1 || body.length > 4096) return null;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(client_ref)) return null;
  return { contact_key, body, client_ref };
}

/** Corpo do envio para a Meta: telefone em "to" ou, sem telefone, BSUID em "recipient". */
export function buildGraphPayload(p: Prepared): Record<string, unknown> {
  const base: Record<string, unknown> = { messaging_product: 'whatsapp', recipient_type: 'individual', type: 'text',
    text: { preview_url: false, body: p.body } };
  if (p.to_wa_id) base.to = p.to_wa_id;
  else if (p.to_user_id) base.recipient = p.to_user_id;
  else throw new Error('Destino ausente.');
  return base;
}

/** Interpreta a resposta da Meta sem expor dados sensíveis. */
export function parseGraphResponse(httpStatus: number, json: unknown): { wamid: string | null; code: number | null; detail: string | null } {
  const j = (json ?? {}) as { messages?: { id?: string }[]; error?: { code?: number; message?: string; error_data?: { details?: string } } };
  const id = j.messages?.[0]?.id;
  if (httpStatus >= 200 && httpStatus < 300 && typeof id === 'string' && id) return { wamid: id, code: null, detail: null };
  const code = typeof j.error?.code === 'number' ? j.error.code : httpStatus;
  const detail = (j.error?.error_data?.details || j.error?.message || `HTTP ${httpStatus}`).slice(0, 300);
  return { wamid: null, code, detail };
}

/** Mensagem amigável para quem está na tela. */
export function friendlyMetaError(code: number | null): string {
  switch (code) {
    case 131047: return 'A janela de 24 horas fechou. Aguarde o contato escrever novamente.';
    case 131026: return 'Não foi possível entregar: o número pode não ter WhatsApp.';
    case 131030: return 'Número de teste não autorizado: cadastre-o na lista de destinatários de teste da Meta.';
    case 190: return 'Token de acesso da Meta inválido ou expirado. Avise a administração.';
    case 10: case 200: return 'O token da Meta não tem permissão para enviar. Avise a administração.';
    case 130429: case 131056: return 'Limite de envio da Meta atingido. Tente novamente em alguns minutos.';
    default: return 'A Meta recusou o envio. Tente novamente ou avise a administração.';
  }
}

function keyFrom(get: (n: string) => string | undefined, dict: string, legacy: string): string | undefined {
  const raw = get(dict);
  if (raw) {
    try { const k = (JSON.parse(raw) as Record<string, string>)['default']; if (k) return k; } catch { /* legado */ }
  }
  return get(legacy);
}

// ---------------------------------------------------------------------------------------------
const DenoRT = (globalThis as { Deno?: { serve: (h: (r: Request) => Promise<Response>) => unknown; env: { get: (n: string) => string | undefined } } }).Deno;
if (DenoRT) {
  const env = (n: string) => DenoRT.env.get(n);
  const origin = env('ALLOWED_ORIGIN') ?? 'https://bobfelipeoliveira.github.io';
  const cors = {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

  DenoRT.serve(async (req) => {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'POST') return json({ error: 'Método não permitido.' }, 405);
    try {
      const auth = req.headers.get('authorization') ?? '';
      if (!/^Bearer\s+\S+/.test(auth)) return json({ error: 'Faça login novamente.' }, 401);
      const input = parseRequest(await req.json().catch(() => null));
      if (!input) return json({ error: 'Pedido inválido.' }, 400);

      const url = env('SUPABASE_URL');
      const pub = keyFrom(env, 'SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY');
      const srv = keyFrom(env, 'SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY');
      const token = env('WHATSAPP_ACCESS_TOKEN');
      if (!url || !pub || !srv || !token) {
        console.error('whatsapp-send: configuração incompleta (verifique WHATSAPP_ACCESS_TOKEN).');
        return json({ error: 'Envio ainda não configurado. Avise a administração.' }, 503);
      }
      const { createClient } = await import('npm:@supabase/supabase-js@2.119.2');
      const opts = { auth: { persistSession: false, autoRefreshToken: false } };
      const asUser = createClient(url, pub, { ...opts, global: { headers: { Authorization: auth } } });

      const prep = await asUser.rpc('connect_prepare_send', {
        p_contact_key: input.contact_key, p_body: input.body, p_client_ref: input.client_ref,
      });
      if (prep.error) {
        const forbidden = prep.error.code === '42501';
        return json({ error: prep.error.message }, forbidden ? 403 : 400);
      }
      const p = prep.data as Prepared;
      if (p.existing) return json({ id: p.id, status: p.status, existing: true });

      let result: { wamid: string | null; code: number | null; detail: string | null };
      try {
        const version = env('WHATSAPP_GRAPH_VERSION') ?? GRAPH_VERSION_DEFAULT;
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 15000);
        const r = await fetch(`https://graph.facebook.com/${version}/${encodeURIComponent(p.phone_number_id ?? '')}/messages`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify(buildGraphPayload(p)),
          signal: ctrl.signal,
        }).finally(() => clearTimeout(timer));
        result = parseGraphResponse(r.status, await r.json().catch(() => null));
      } catch (e) {
        result = { wamid: null, code: null, detail: e instanceof Error && e.name === 'AbortError' ? 'Tempo esgotado ao falar com a Meta.' : 'Falha de rede ao falar com a Meta.' };
      }

      const admin = createClient(url, srv, opts);
      const fin = await admin.rpc('connect_finish_send', {
        p_id: p.id, p_wamid: result.wamid, p_error_code: result.code, p_error_detail: result.detail,
      });
      if (fin.error) console.error('whatsapp-send: falha ao gravar o resultado.', fin.error.code ?? '');
      if (result.wamid) return json({ id: p.id, status: 'ACEITA' });
      console.warn('whatsapp-send: Meta recusou o envio.', result.code ?? '');
      return json({ id: p.id, status: 'FALHOU', error: friendlyMetaError(result.code) }, 502);
    } catch (e) {
      console.error('whatsapp-send: erro inesperado.', e instanceof Error ? e.name : '');
      return json({ error: 'Erro inesperado. Tente novamente.' }, 500);
    }
  });
}
