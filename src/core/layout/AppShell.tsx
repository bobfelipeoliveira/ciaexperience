import { Suspense, useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { Icon, BrandMark } from '../components/Icon';
import { PageLoading } from '../components/ui';
import { useAuth } from '../auth/AuthProvider';
import { initials } from '../lib/text';
import { appConfig } from '../config';
import type { PlatformModule } from '../modules';
import { useNotifications } from '../pages/NotificationsList';

/** Preferências de tela (só deste navegador; nunca dados de pacientes). */
function pref(key: string, fallback: string): string { try { return localStorage.getItem('cia.' + key) ?? fallback; } catch { return fallback; } }
function setPref(key: string, v: string) { try { localStorage.setItem('cia.' + key, v); } catch { /* navegador sem armazenamento */ } }

function ModuleMenu({ mod, skip }: { mod: PlatformModule; skip?: Set<string> }) {
  const { hasRole, hasCap, isAdmin } = useAuth();
  const badges = mod.useBadges?.() ?? {};
  const [collapsed, setCollapsed] = useState(() => pref('nav.' + mod.key, '0') === '1');
  const toggle = () => setCollapsed((c) => { setPref('nav.' + mod.key, c ? '0' : '1'); return !c; });
  return (
    <div className="nav-group">
      <button onClick={toggle} aria-expanded={!collapsed}><span>{mod.headerLabel}</span><Icon name="chevron" size={14} className={collapsed ? 'rot90' : undefined} /></button>
      {!collapsed && mod.menu.filter((i) => !skip?.has(i.to) && (i.adminOnly ? isAdmin : i.cap ? hasCap(mod.key, i.cap) : !i.roles || hasRole(mod.key, i.roles))).map((i) => (
        <NavLink key={i.to} to={i.to} end={i.end}>
          <Icon name={i.icon} />{i.label}
          {i.badge && badges[i.badge] ? <span className="nav-badge">{badges[i.badge]}</span> : null}
        </NavLink>
      ))}
    </div>
  );
}

export function AppShell({ modules, children }: { modules: PlatformModule[]; children: ReactNode }) {
  const { access, isAdmin, signOut, primaryRoleLabel, environment, hasCap, hasRole } = useAuth();
  /** Telas compartilhadas (ex.: Jornada do Paciente) aparecem só no primeiro serviço em que o perfil pode abri-las. */
  const sharedShown = (prev: PlatformModule[]) => new Set(prev.flatMap((m) => m.menu
    .filter((i) => (i.adminOnly ? isAdmin : i.cap ? hasCap(m.key, i.cap) : !i.roles || hasRole(m.key, i.roles))).map((i) => i.to)));
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [theme, setTheme] = useState(() => pref('theme', 'light'));
  useEffect(() => { document.documentElement.dataset.theme = theme; setPref('theme', theme); }, [theme]);
  const { unread } = useNotifications();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);
  const name = access?.profile?.full_name ?? '';
  const current = modules.find((m) => m.paths.some((p) => loc.pathname === p || loc.pathname.startsWith(p + '/')));

  return (
    <div className="shell">
      <aside className={`sidebar${open ? ' open' : ''}`} aria-label="Menu principal">
        <div className="brand">
          <div className="brand-mark"><BrandMark /></div>
          <div><div className="brand-title">{appConfig.appName}</div><div className="brand-sub">{appConfig.appSubtitle}</div></div>
        </div>
        <nav className="nav">
          <NavLink to="/" end><Icon name="grid" />Central de serviços</NavLink>
          {modules.map((m, k) => <ModuleMenu key={m.key} mod={m} skip={sharedShown(modules.slice(0, k))} />)}
          <div className="nav-section">Plataforma</div>
          {isAdmin && <NavLink to="/usuarios"><Icon name="users" />Usuários</NavLink>}
          {isAdmin && <NavLink to="/importacao"><Icon name="upload" />Importar planilha</NavLink>}
          <NavLink to="/configuracoes"><Icon name="settings" />Configurações</NavLink>
          <button className="btn btn-ghost" style={{ color: '#fff', justifyContent: 'flex-start', gap: 12, padding: '8px 12px' }} onClick={() => void signOut()}><Icon name="logout" />Sair</button>
        </nav>
        <div className="sidebar-foot">{appConfig.company}<br />{appConfig.slogan}</div>
      </aside>
      <div className={`backdrop${open ? ' open' : ''}`} onClick={() => setOpen(false)} />
      <div className="main">
        {environment === 'DEMONSTRACAO' && modules.some((m) => m.key !== 'urine_collection') && <div className="env-banner" role="note">AMBIENTE DE DEMONSTRAÇÃO · use somente dados fictícios nos módulos novos</div>}
        <header className="topbar">
          <button className="icon-btn menu-toggle" onClick={() => setOpen(true)} aria-label="Abrir menu"><Icon name="menu" /></button>
          <div className="topbar-title">
            <strong>{appConfig.appName}</strong>
            <span>{appConfig.appSubtitle}</span>
          </div>
          {current && <span className="module-pill">{current.headerLabel}</span>}
          <form className="global-search" role="search" onSubmit={(e) => { e.preventDefault(); if (q.trim()) navigate(`/busca?q=${encodeURIComponent(q.trim())}`); }}>
            <input type="search" placeholder="Buscar paciente, coleta…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Busca global" />
          </form>
          <div className="topbar-actions">
            <button className="icon-btn" onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))} aria-label={theme === 'dark' ? 'Usar tema claro' : 'Usar tema escuro'} title="Alternar tema claro/escuro"><Icon name="moon" /></button>
            <Link to="/alertas" className="icon-btn" aria-label={`Notificações${unread ? ` (${unread} novas)` : ''}`}>
              <Icon name="bell" />{unread > 0 && <span className="dot">{unread > 99 ? '99+' : unread}</span>}
            </Link>
            <Link to="/configuracoes" className="user-chip" style={{ textDecoration: 'none', color: 'inherit' }}>
              <span className="avatar">{initials(name)}</span>
              <span className="who"><b>{name.split(' ').slice(0, 2).join(' ')}</b><small>{primaryRoleLabel}</small></span>
            </Link>
          </div>
        </header>
        <main className="content"><Suspense fallback={<PageLoading />}>{children}</Suspense></main>
      </div>
    </div>
  );
}
