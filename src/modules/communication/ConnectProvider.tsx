/**
 * CIA CONNECT — dados compartilhados e ALERTAS em todo o sistema (não só na tela de conversas).
 * Recursos gratuitos do navegador: som (Web Audio API), notificação do sistema (Notifications API),
 * título da aba piscando e faixa de aviso. O som só toca depois que a pessoa clicar em "Ativar som"
 * (regra dos navegadores para reprodução automática). Visualizar a conversa NÃO desliga o alerta:
 * ele só para quando uma resposta é enviada ou o atendimento é encerrado.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../../core/auth/AuthProvider';
import { Icon } from '../../core/components/Icon';
import type { ClassNode, Phrase } from './domain/tabulation';
import { fmtWait } from './domain/tabulation';
import { loadAlerts, loadCatalog, type Alerts, type QuickReply, type Sector } from './services/tabulation';

const POLL_MS = 20000;
const SOUND_KEY = 'cx.alertSound';   // somente a preferência "ligado/desligado" (nenhum dado de paciente)

interface Catalog { nodes: ClassNode[]; replies: QuickReply[]; phrases: Phrase[]; sectors: Sector[] }
interface Ctx {
  alerts: Alerts | null;
  tabulationReady: boolean;          // false = migração 012 ainda não aplicada
  refreshAlerts: () => void;
  catalog: Catalog | null;
  catalogError: string | null;
  reloadCatalog: () => void;
  soundOn: boolean;
  enableSound: () => void;
  disableSound: () => void;
  notifyPermission: NotificationPermission | 'unsupported';
}
const ConnectCtx = createContext<Ctx | null>(null);
export const useConnect = () => {
  const v = useContext(ConnectCtx);
  if (!v) throw new Error('useConnect fora do ConnectProvider');
  return v;
};

let audioCtx: AudioContext | null = null;
function getAudio(): AudioContext | null {
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    audioCtx ??= new AC();
    return audioCtx;
  } catch { return null; }
}
/** Dois bipes curtos (agudo se escalado para supervisão). */
function beep(urgent: boolean) {
  const ctx = getAudio();
  if (!ctx || ctx.state !== 'running') return;
  const tones = urgent ? [988, 740, 988] : [880, 660];
  tones.forEach((f, i) => {
    const o = ctx.createOscillator(); const g = ctx.createGain();
    o.type = 'sine'; o.frequency.value = f;
    const t = ctx.currentTime + i * 0.22;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 0.2);
  });
}

export function ConnectProvider({ children }: { children: ReactNode }) {
  const { hasCap } = useAuth();
  const canView = hasCap('communication', 'connect.view');
  const [alerts, setAlerts] = useState<Alerts | null>(null);
  const [ready, setReady] = useState(true);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [soundOn, setSoundOn] = useState(() => { try { return localStorage.getItem(SOUND_KEY) === '1'; } catch { return false; } });
  const [perm, setPerm] = useState<NotificationPermission | 'unsupported'>(() => (typeof Notification === 'undefined' ? 'unsupported' : Notification.permission));
  const seen = useRef<Set<string>>(new Set());
  const location = useLocation();

  const refreshAlerts = useCallback(() => {
    if (!canView) return;
    loadAlerts().then((a) => { setAlerts(a); setReady(true); }).catch((e) => {
      const x = e as { code?: string; message?: string };
      if (x?.code === 'PGRST202' || /Could not find the function/i.test(x?.message ?? '')) setReady(false);
    });
  }, [canView]);

  const reloadCatalog = useCallback(() => {
    if (!canView) return;
    loadCatalog().then((c) => { setCatalog(c); setCatalogError(null); }).catch((e) => setCatalogError(e?.message ?? 'Erro ao carregar classificações'));
  }, [canView]);

  // consulta contínua, inclusive com a aba em segundo plano (o navegador pode espaçar para ~1 min)
  useEffect(() => {
    refreshAlerts();
    const t = setInterval(refreshAlerts, POLL_MS);
    const onVis = () => { if (document.visibilityState === 'visible') refreshAlerts(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVis); };
  }, [refreshAlerts]);
  useEffect(() => { reloadCatalog(); }, [reloadCatalog]);

  // o navegador só libera o áudio após um clique: reativa no primeiro clique da sessão
  useEffect(() => {
    if (!soundOn) return;
    const unlock = () => { void getAudio()?.resume(); };
    document.addEventListener('pointerdown', unlock, { once: true });
    return () => document.removeEventListener('pointerdown', unlock);
  }, [soundOn]);

  const waiting = alerts?.waiting ?? [];
  const escalated = waiting.filter((w) => w.escalated);
  const repeatSec = Math.max(10, Number(alerts?.config?.repetir_som_seg ?? 30));

  // som recorrente enquanto houver conversa sem resposta
  useEffect(() => {
    if (!soundOn || waiting.length === 0) return;
    const urgent = escalated.length > 0;
    beep(urgent);
    const t = setInterval(() => beep(urgent), repeatSec * 1000);
    return () => clearInterval(t);
  }, [soundOn, waiting.length, escalated.length, repeatSec]);

  // notificação do sistema para conversa NOVA sem resposta (e escalonamento para a supervisão)
  useEffect(() => {
    if (perm !== 'granted') return;
    for (const w of waiting) {
      const key = `${w.conversation_id}:${w.escalated ? 'esc' : 'wait'}`;
      if (seen.current.has(key)) continue;
      seen.current.add(key);
      if (w.escalated && !alerts?.supervisor) continue;
      if (document.visibilityState === 'visible' && location.pathname.startsWith('/connect')) continue;
      try {
        new Notification(w.escalated ? 'Central de Atendimento · Escalonado para supervisão' : 'Central de Atendimento · Conversa sem resposta', {
          body: `Atendimento ${w.code} aguardando há ${fmtWait(w.minutes)}.`, tag: key, requireInteraction: w.escalated,
        });
      } catch { /* navegador sem suporte */ }
    }
  }, [waiting, perm, alerts?.supervisor, location.pathname]);

  // título da aba (pisca só se a pessoa não pediu menos movimento)
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\)\s[⚠•]\s/, '');
    if (!waiting.length) { document.title = base; return; }
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let on = true;
    document.title = `(${waiting.length}) ⚠ ${base}`;
    if (reduce) return () => { document.title = base; };
    const t = setInterval(() => { on = !on; document.title = `(${waiting.length}) ${on ? '⚠' : '•'} ${base}`; }, 1500);
    return () => { clearInterval(t); document.title = base; };
  }, [waiting.length]);

  const enableSound = useCallback(() => {
    void getAudio()?.resume().then(() => beep(false));
    try { localStorage.setItem(SOUND_KEY, '1'); } catch { /* modo privado */ }
    setSoundOn(true);
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      void Notification.requestPermission().then(setPerm);
    }
  }, []);
  const disableSound = useCallback(() => {
    try { localStorage.removeItem(SOUND_KEY); } catch { /* modo privado */ }
    setSoundOn(false);
  }, []);

  const value = useMemo<Ctx>(() => ({
    alerts, tabulationReady: ready, refreshAlerts, catalog, catalogError, reloadCatalog, soundOn, enableSound, disableSound, notifyPermission: perm,
  }), [alerts, ready, refreshAlerts, catalog, catalogError, reloadCatalog, soundOn, enableSound, disableSound, perm]);

  return (
    <ConnectCtx.Provider value={value}>
      {children}
      {/* Na própria caixa de conversas o destaque fica na lista (e o som continua); aqui o aviso é para as demais telas. */}
      {canView && waiting.length > 0 && location.pathname !== '/connect' && (
        <div className={`cx-alert-float${escalated.length ? ' cx-escalated' : ''}`} role="alert" aria-live="assertive">
          <Icon name="bell" />
          <div>
            <b>{waiting.length} conversa(s) sem resposta</b>
            <div className="small">Mais antiga: {fmtWait(Math.max(...waiting.map((w) => w.minutes)))}{escalated.length ? ` · ${escalated.length} escalada(s) para a supervisão` : ''}{waiting.some((w) => w.sla_breached) ? ` · ${waiting.filter((w) => w.sla_breached).length} com SLA de resposta vencido` : ''}</div>
          </div>
          <Link className="btn btn-sm btn-primary" to={`/connect?c=${encodeURIComponent(waiting[0].contact_key)}`}>Abrir</Link>
          {!soundOn && <button className="btn btn-sm btn-ghost" onClick={enableSound}><Icon name="bell" size={16} /> Ativar som</button>}
        </div>
      )}
    </ConnectCtx.Provider>
  );
}

/** Contadores do menu. */
export function useConnectBadges(): Record<string, number> {
  const ctx = useContext(ConnectCtx);
  return {
    semResposta: ctx?.alerts?.waiting.length ?? 0,
    pendencias: (ctx?.alerts?.followups_overdue ?? 0) + (ctx?.alerts?.sla_overdue ?? 0),
  };
}
