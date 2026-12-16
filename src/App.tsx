import { lazy, Suspense, type ReactElement, type ReactNode } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './core/auth/AuthProvider';
import { ConfigMissingPage, ForgotPasswordPage, LoginPage, PendingAccessPage, ResetPasswordPage, SignupPage } from './core/auth/AuthPages';
import { AppShell } from './core/layout/AppShell';
import { EmptyState, ErrorBox, PageLoading, ToastProvider } from './core/components/ui';
import { NotificationsProvider } from './core/pages/NotificationsList';
import { appConfig } from './core/config';
import { MODULES } from './modules';
import type { PlatformModule } from './core/modules';

const UsersPage = lazy(() => import('./core/pages/UsersPage'));
const SettingsPage = lazy(() => import('./core/pages/SettingsPage'));
const HubPage = lazy(() => import('./core/pages/HubPage'));
const SearchPage = lazy(() => import('./core/pages/SearchPage'));

function Forbidden() {
  return <EmptyState icon="lock" title="Acesso restrito">Esta área não está disponível para o seu perfil.</EmptyState>;
}

function ModuleProviders({ modules, children }: { modules: PlatformModule[]; children: ReactNode }) {
  return modules.reduceRight<ReactNode>((acc, m) => (m.Provider ? <m.Provider>{acc}</m.Provider> : acc), children) as ReactElement;
}

function AuthedApp() {
  const { ready, session, access, accessError, recoveryMode, isAdmin, hasRole, hasCap, refreshAccess } = useAuth();
  if (!ready) return <PageLoading />;
  if (recoveryMode) return <ResetPasswordPage />;
  if (!session) {
    return (
      <Routes>
        <Route path="/cadastro" element={<SignupPage />} />
        <Route path="/recuperar-senha" element={<ForgotPasswordPage />} />
        <Route path="*" element={<LoginPage />} />
      </Routes>
    );
  }
  if (accessError) return <div className="content"><ErrorBox error="Não foi possível carregar seu perfil. Verifique se os scripts SQL foram executados no Supabase." onRetry={refreshAccess} /></div>;
  if (!access) return <PageLoading />;
  const modules = MODULES.filter((m) => (access.modules ?? []).some((x) => x.key === m.key && x.active)
    && (m.visibleFor ? m.visibleFor({ isAdmin, hasRole, hasCap }) : (isAdmin || hasRole(m.key, ['tecnica', 'coordenacao']))));
  if (access.profile?.status !== 'approved' || (!isAdmin && modules.length === 0)) return <PendingAccessPage />;

  return (
    <NotificationsProvider>
      <ModuleProviders modules={modules}>
        <AppShell modules={modules}>
          <Suspense fallback={<PageLoading />}>
            <Routes>
              {(() => {
                // Telas compartilhadas por mais de um serviço (ex.: Jornada do Paciente) aparecem uma vez:
                // vale a primeira rota que o perfil pode acessar.
                const all = modules.flatMap((m) => m.routes.map((r) => ({ m, r,
                  allowed: r.adminOnly ? isAdmin : r.cap ? hasCap(m.key, r.cap) : !r.roles || hasRole(m.key, r.roles) })));
                const chosen = new Map<string, (typeof all)[number]>();
                for (const x of all) { const cur = chosen.get(x.r.path); if (!cur || (!cur.allowed && x.allowed)) chosen.set(x.r.path, x); }
                return [...chosen.values()].map(({ m, r, allowed }) => {
                  const El = r.element;
                  return <Route key={m.key + r.path} path={r.path} element={allowed ? <El /> : <Forbidden />} />;
                });
              })()}
              <Route path="/" element={<HubPage modules={modules} />} />
              <Route path="/busca" element={<SearchPage />} />
              <Route path="/usuarios" element={isAdmin ? <UsersPage /> : <Forbidden />} />
              <Route path="/configuracoes" element={<SettingsPage />} />
              <Route path="/redefinir-senha" element={<ResetPasswordPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </AppShell>
      </ModuleProviders>
    </NotificationsProvider>
  );
}

export default function App() {
  if (!appConfig.isConfigured) return <HashRouter><ConfigMissingPage /></HashRouter>;
  return (
    <HashRouter>
      <ToastProvider>
        <AuthProvider>
          <AuthedApp />
        </AuthProvider>
      </ToastProvider>
    </HashRouter>
  );
}
