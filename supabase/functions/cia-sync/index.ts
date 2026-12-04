/**
 * CIA SYNC — robô de sincronização Google Sheets → CIA EXPERIENCE (temporário).
 *
 * Lê a planilha SOMENTE LEITURA (escopo spreadsheets.readonly) com uma conta de
 * serviço institucional. A planilha nunca é alterada e não precisa ser pública:
 * basta compartilhá-la, como "Leitor", com o e-mail da conta de serviço.
 *
 * Segredos (Supabase → Edge Functions → Secrets). NUNCA no GitHub nem no site:
 *   GOOGLE_SERVICE_ACCOUNT_JSON  conteúdo do arquivo JSON da chave da conta de serviço
 *   CIA_SYNC_CRON_SECRET         texto aleatório longo; o mesmo valor fica no Vault do banco (agendamento)
 *   ALLOWED_ORIGIN               (opcional) https://bobfelipeoliveira.github.io
 * Disponíveis automaticamente nas Edge Functions: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY.
 *
 * Chamadas aceitas:
 *  • Agendamento (Supabase Cron): cabeçalho x-cia-sync-secret → processa as fontes ativas cujo horário chegou.
 *  • Usuário logado com a capacidade care.sync: {"source_id": "...", "dry_run": true|false} → execução manual/prévia.
 * Toda a regra de negócio (3 vias, conflitos, duplicidade, trava, auditoria) está no banco: care_sync_ingest().
 */
import { createClient } from 'npm:@supabase/supabase-js@2.119.2';

const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

const origin = Deno.env.get('ALLOWED_ORIGIN') ?? '*';
const cors = {
  'Access-Control-Allow-Origin': origin,
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

function b64url(data: ArrayBuffer | Uint8Array | string): string {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Token OAuth 2.0 da conta de serviço (JWT assinado RS256, válido por 1 hora). */
async function googleAccessToken(): Promise<string> {
  const raw = Deno.env.get('GOOGLE_SERVICE_ACCOUNT_JSON');
  if (!raw) throw new Error('Segredo GOOGLE_SERVICE_ACCOUNT_JSON não configurado.');
  const sa = JSON.parse(raw) as { client_email: string; private_key: string };
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({ iss: sa.client_email, scope: SHEETS_SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 }));
  const pem = sa.private_key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${header}.${claims}`));
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${header}.${claims}.${b64url(sig)}` }),
  });
  if (!res.ok) throw new Error(`Google recusou a autenticação da conta de serviço (HTTP ${res.status}).`);
  return (await res.json()).access_token as string;
}

interface Source { id: string; name: string; spreadsheet_id: string; sheet_range: string; header_row: number }

/** Lê a aba e transforma em [{row, values:{cabeçalho: valor}}]. */
async function readSheet(src: Source, token: string) {
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(src.spreadsheet_id)}/values/${encodeURIComponent(src.sheet_range)}?majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 403 || res.status === 404) throw new Error(`Sem acesso à planilha (HTTP ${res.status}). Confira se ela foi compartilhada como "Leitor" com o e-mail da conta de serviço e se o intervalo "${src.sheet_range}" existe.`);
  if (!res.ok) throw new Error(`Falha ao ler a planilha (HTTP ${res.status}).`);
  const values = ((await res.json()).values ?? []) as string[][];
  const hIdx = Math.max(0, (src.header_row ?? 1) - 1);
  const headers = (values[hIdx] ?? []).map((h) => String(h ?? '').trim());
  const rows: { row: number; values: Record<string, string> }[] = [];
  for (let i = hIdx + 1; i < values.length; i++) {
    const line = values[i] ?? [];
    if (!line.some((c) => String(c ?? '').trim() !== '')) continue;
    const obj: Record<string, string> = {};
    headers.forEach((h, j) => { if (h) obj[h] = String(line[j] ?? ''); });
    rows.push({ row: i + 1, values: obj });
  }
  return rows;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Método não permitido.' }, 405);

  const url = Deno.env.get('SUPABASE_URL')!;
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const cronSecret = Deno.env.get('CIA_SYNC_CRON_SECRET');
  const body = await req.json().catch(() => ({})) as { source_id?: string; dry_run?: boolean };

  let sources: Source[] = [];
  let trigger: 'AGENDADO' | 'MANUAL' = 'AGENDADO';
  let dryRun = false;

  if (cronSecret && req.headers.get('x-cia-sync-secret') === cronSecret) {
    const { data, error } = await admin.rpc('care_sync_due_sources');
    if (error) return json({ error: 'Falha ao consultar as fontes.' }, 500);
    sources = (data ?? []) as Source[];
  } else {
    // Chamada manual: o usuário precisa ter care.sync (verificado no banco com o token DELE)
    const auth = req.headers.get('Authorization') ?? '';
    if (!auth.startsWith('Bearer ')) return json({ error: 'Não autorizado.' }, 401);
    const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
    const { data: ok } = await asUser.rpc('has_cap', { p_module: 'palliative_care', p_cap: 'care.sync' });
    if (ok !== true) return json({ error: 'Seu perfil não pode executar a sincronização.' }, 403);
    if (!body.source_id) return json({ error: 'Informe a fonte.' }, 400);
    const { data } = await admin.from('care_sync_sources').select('id,name,spreadsheet_id,sheet_range,header_row,kind,stopped_at').eq('id', body.source_id).maybeSingle();
    if (!data || data.kind !== 'GOOGLE_SHEETS' || data.stopped_at) return json({ error: 'Fonte não encontrada, não é Google Sheets ou foi encerrada.' }, 404);
    sources = [data as Source];
    trigger = 'MANUAL';
    dryRun = body.dry_run === true;
  }

  if (sources.length === 0) return json({ ok: true, message: 'Nenhuma fonte para sincronizar agora.' });

  let token: string;
  try { token = await googleAccessToken(); } catch (e) {
    for (const s of sources) await admin.rpc('care_sync_fail', { p_source: s.id, p_trigger: trigger, p_message: String((e as Error).message) });
    return json({ error: (e as Error).message }, 502);
  }

  const results = [];
  for (const s of sources) {
    try {
      if (!s.spreadsheet_id || !s.sheet_range) throw new Error('Fonte sem ID da planilha ou intervalo configurado.');
      const rows = await readSheet(s, token);
      const { data, error } = await admin.rpc('care_sync_ingest', { p_source: s.id, p_trigger: trigger, p_rows: rows, p_dry_run: dryRun });
      if (error) throw new Error(error.message);
      results.push({ source: s.name, ...data });
    } catch (e) {
      const msg = String((e as Error).message);
      // Trava de concorrência não é falha: outra execução já está cuidando desta fonte
      if (!msg.includes('em andamento') && !dryRun) await admin.rpc('care_sync_fail', { p_source: s.id, p_trigger: trigger, p_message: msg });
      results.push({ source: s.name, error: msg });
    }
  }
  return json({ ok: true, results });
});
