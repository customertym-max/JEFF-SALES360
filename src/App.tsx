import React, { lazy, Suspense, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { PWAProvider } from './contexts/PWAContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ToastProvider } from './components/Toast';
import { SWUpdateBanner } from './components/SWUpdateBanner';
import { AdminVerificationGate, AuthScreen, BusinessOnboardingWizard } from './components/AuthViews';
import { SubscriptionPayScreen } from './components/SubscriptionPayScreen';
import { AppShell } from './components/AppShell';
import { LandingPage } from './pages/LandingPage';

const LazySuperAdminPage = lazy(() =>
  import('./pages/SuperAdminPage').then((m) => ({ default: m.SuperAdminPage }))
);

const AdminLoader: React.FC = () => (
  <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 dark:bg-slate-950 gap-3">
    <Loader2 className="w-7 h-7 animate-spin text-blue-900 dark:text-blue-400" />
    <p className="text-xs text-slate-500">Loading Admin Console...</p>
  </div>
);

const AppRouter: React.FC = () => {
  const {
    user,
    emailVerified,
    authReady,
    userProfile,
    member,
    business,
    isSuperAdminEmail,
    isSuperAdmin,
    membershipConfirmed,
    membershipChecked,
    isLocked,
    adminViewBusinessId,
    setAdminViewBusinessId,
    logout,
  } = useAuth();

  const [publicView, setPublicView] = useState<'landing' | 'login' | 'register'>('landing');
  const [adminRoute, setAdminRoute] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.location.pathname === '/admin' : false
  );

  useEffect(() => {
    const onPopState = () => {
      setAdminRoute(window.location.pathname === '/admin');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigateAdmin = (open: boolean) => {
    setAdminRoute(open);
    const nextPath = open ? '/admin' : '/';
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 dark:bg-slate-950 gap-3">
        <Loader2 className="w-8 h-8 animate-spin text-blue-900 dark:text-blue-400" />
        <p className="text-xs font-medium text-slate-500">Loading JEFF SALES360...</p>
      </div>
    );
  }

  // Unauthenticated views
  if (!user) {
    if (adminRoute) {
      return <AuthScreen initialMode="login" onBackToLanding={() => navigateAdmin(false)} />;
    }
    if (publicView === 'login') {
      return <AuthScreen initialMode="login" onBackToLanding={() => setPublicView('landing')} />;
    }
    if (publicView === 'register') {
      return <AuthScreen initialMode="register" onBackToLanding={() => setPublicView('landing')} />;
    }
    return (
      <LandingPage
        onStartTrial={() => setPublicView('register')}
        onLogin={() => setPublicView('login')}
        onOpenAdmin={() => navigateAdmin(true)}
      />
    );
  }

  // Super Admin verification gate: customertym@gmail.com (or admins) MUST verify email to access /admin
  if (isSuperAdminEmail) {
    if (!emailVerified) {
      return <AdminVerificationGate />;
    }
    if (!adminViewBusinessId) {
      return (
        <Suspense fallback={<AdminLoader />}>
          <LazySuperAdminPage onBackToApp={() => navigateAdmin(false)} />
        </Suspense>
      );
    }
  }

  // Explicit /admin route for verified super admin only
  if (adminRoute && !adminViewBusinessId && isSuperAdmin) {
    return (
      <Suspense fallback={<AdminLoader />}>
        <LazySuperAdminPage onBackToApp={() => navigateAdmin(false)} />
      </Suspense>
    );
  }

  // Wait for user profile to load before deciding onboarding
  if (!userProfile && !adminViewBusinessId) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 dark:bg-slate-950 gap-3">
        <Loader2 className="w-7 h-7 animate-spin text-blue-900 dark:text-blue-400" />
        <p className="text-xs text-slate-500">Syncing account profile...</p>
      </div>
    );
  }

  // Customer without a business -> "Create your business" onboarding step
  if (userProfile && !userProfile.businessId && !adminViewBusinessId) {
    return <BusinessOnboardingWizard />;
  }

  // Wait for direct server confirmation of membership/business before mounting workspace or listeners
  if (!membershipChecked) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 dark:bg-slate-950 gap-3">
        <Loader2 className="w-7 h-7 animate-spin text-blue-900 dark:text-blue-400" />
        <p className="text-xs text-slate-500">Verifying workspace access...</p>
      </div>
    );
  }

  // Suspended / deactivated staff member lock
  if (member && member.active === false && !adminViewBusinessId) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-4">
        <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-red-100 dark:bg-red-900/30 text-red-600 flex items-center justify-center mx-auto font-bold text-lg">
            !
          </div>
          <h1 className="text-lg font-bold text-slate-900 dark:text-white">Account Deactivated</h1>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Your staff access for <strong>{business?.name || 'this business'}</strong> has been suspended or
            deactivated. Please contact your business owner or manager if you need access restored.
          </p>
          <button
            onClick={() => void logout()}
            className="w-full rounded-xl bg-blue-900 hover:bg-blue-800 text-white py-2.5 text-xs font-semibold"
          >
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  // Unconfirmed membership (e.g. business not created yet) -> return straight to onboarding without workspace listeners
  if (!membershipConfirmed || !business) {
    if (!adminViewBusinessId) {
      return <BusinessOnboardingWizard />;
    }
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-4">
        <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 text-center space-y-4">
          <h1 className="text-lg font-bold text-slate-900 dark:text-white">Workspace Unavailable</h1>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            The selected business workspace could not be loaded.
          </p>
          <button
            onClick={() => setAdminViewBusinessId(null)}
            className="w-full rounded-xl bg-blue-900 hover:bg-blue-800 text-white py-2.5 text-xs font-semibold"
          >
            Back to Admin Console
          </button>
        </div>
      </div>
    );
  }

  // IMMEDIATE FULL-SCREEN SUBSCRIPTION LOCK
  if (isLocked) {
    return <SubscriptionPayScreen fullScreenLock />;
  }

  return <AppShell onOpenAdmin={() => navigateAdmin(true)} />;
};

export default function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <PWAProvider>
          <AuthProvider>
            <AppRouter />
            <SWUpdateBanner />
          </AuthProvider>
        </PWAProvider>
      </ToastProvider>
    </ErrorBoundary>
  );
}
