/** CIA CONNECT — acesso a dados (somente funções do banco com verificação de permissão). */
import { supabase } from '../../../core/supabase';

export interface InboxRow {
  contact_key: string;
  contact_name: string | null;
  wa_id: string | null;
  user_id: string | null;
  username: string | null;
  last_at: string;
  last_preview: string | null;
  last_direction: 'IN' | 'OUT';
  unread: number;
  last_inbound_at: string;
  window_open: boolean;
}

export interface ThreadRow {
  direction: 'IN' | 'OUT';
  id: string;
  at: string;
  body: string | null;
  msg_type: string;
  media_mime: string | null;
  status: 'PENDENTE' | 'ACEITA' | 'ENVIADA' | 'ENTREGUE' | 'LIDA' | 'FALHOU' | null;
  error_detail: string | null;
  sent_by_name: string | null;
}

export interface AuditRow { at: string; user_name: string | null; status: string; contact_end: string }

export async function loadInbox(): Promise<InboxRow[]> {
  const { data, error } = await supabase.rpc('connect_inbox');
  if (error) throw error;
  return (data ?? []) as InboxRow[];
}

export async function loadThread(contactKey: string): Promise<ThreadRow[]> {
  const { data, error } = await supabase.rpc('connect_thread', { p_contact_key: contactKey, p_limit: 300 });
  if (error) throw error;
  return ((data ?? []) as ThreadRow[]).slice().reverse(); // mais antigas primeiro
}

export async function markRead(contactKey: string): Promise<void> {
  const { error } = await supabase.rpc('connect_mark_read', { p_contact_key: contactKey });
  if (error) throw error;
}

export async function loadAudit(days = 30): Promise<AuditRow[]> {
  const { data, error } = await supabase.rpc('connect_audit', { p_days: days });
  if (error) throw error;
  return (data ?? []) as AuditRow[];
}

/** Envia UMA resposta manual. clientRef evita envio duplicado em clique repetido. */
export async function sendReply(contactKey: string, body: string, clientRef: string): Promise<{ status: string }> {
  const { data, error } = await supabase.functions.invoke('whatsapp-send', {
    body: { contact_key: contactKey, body, client_ref: clientRef },
  });
  if (error) {
    // sem resposta do servidor (rede): o mesmo clientRef pode ser reutilizado com segurança
    if ((error as { name?: string }).name !== 'FunctionsHttpError') {
      throw Object.assign(new Error('Sem conexão com o servidor. Verifique a internet e tente novamente.'), { sameRef: true });
    }
    const ctx = (error as { context?: Response }).context;
    let msg = 'Não foi possível enviar. Tente novamente.';
    if (ctx && typeof ctx.json === 'function') {
      try { const j = await ctx.json(); if (j?.error) msg = String(j.error); } catch { /* mantém a mensagem padrão */ }
    }
    throw new Error(msg);
  }
  return data as { status: string };
}
