import React from 'react';
import {
  ArrowRight,
  BarChart3,
  Check,
  Monitor,
  Moon,
  Printer,
  Scissors,
  ShieldCheck,
  ShoppingCart,
  Store,
  Sun,
  WifiOff,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { PWAInstallButton } from '../components/PWAInstallButton';

export const LandingPage: React.FC<{
  onStartTrial: () => void;
  onLogin: () => void;
  onOpenAdmin: () => void;
}> = ({ onStartTrial, onLogin, onOpenAdmin }) => {
  const { darkMode, toggleDarkMode } = useAuth();

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 bg-white/90 dark:bg-slate-950/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3.5 flex items-center justify-between gap-8">
          <a href="#top" className="text-lg font-extrabold tracking-tight text-blue-900 dark:text-white whitespace-nowrap shrink-0">
            JEFF SALES360
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300">
            <a href="#modules" className="hover:text-blue-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              Modules
            </a>
            <a href="#cyber" className="hover:text-blue-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              Cyber Cafe
            </a>
            <a href="#kinyozi" className="hover:text-blue-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              Kinyozi
            </a>
            <a href="#pricing" className="hover:text-blue-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              Pricing
            </a>
            <button
              onClick={onLogin}
              className="hover:text-blue-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Sign In
            </button>
          </nav>

          <button
            onClick={onStartTrial}
            className="rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
          >
            Start Free Trial
          </button>
        </div>
      </header>

      {/* Hero Section */}
      <section id="top" className="max-w-7xl mx-auto px-4 sm:px-6 pt-12 pb-16 lg:py-20">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
          <div className="lg:col-span-7 flex flex-col justify-center space-y-6">
            <div className="flex flex-wrap items-center gap-3 text-xs font-medium text-slate-500 dark:text-slate-400">
              <span>Built for Kenya</span>
              <span aria-hidden="true">·</span>
              <span>KES Currency</span>
              <span aria-hidden="true">·</span>
              <span>Offline-First POS</span>
            </div>

            <h1 className="text-4xl sm:text-5xl font-extrabold tracking-tight text-slate-900 dark:text-white leading-[1.1] max-w-2xl text-balance">
              Run your shop, cyber cafe, supermarket, or kinyozi from one fast counter.
            </h1>

            <p className="text-base sm:text-lg text-slate-600 dark:text-slate-300 max-w-xl leading-relaxed">
              Sell faster with camera and USB barcode scanning, track M-Pesa and cash totals, time cyber PCs with printing services, manage kinyozi chairs, barbers, and services, and control multi-branch stock even when the internet drops.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                onClick={onStartTrial}
                className="inline-flex items-center gap-2 rounded-xl bg-green-600 hover:bg-green-700 text-white px-6 py-3.5 text-sm font-bold transition-colors min-h-[48px]"
              >
                Start 7-Day Free Trial
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                onClick={onLogin}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 px-5 py-3.5 text-sm font-semibold min-h-[48px]"
              >
                Sign In to Account
              </button>
              <PWAInstallButton />
              <button
                onClick={toggleDarkMode}
                aria-label="Toggle dark mode"
                className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 min-h-[48px] min-w-[48px] flex items-center justify-center"
              >
                {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="lg:col-span-5 flex flex-col justify-between rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8">
            <div className="flex items-center justify-center py-4">
              <img
                src="/assets/aistudio/JEFF_SALES360_9cb87291.png"
                alt="JEFF SALES360 Logo"
                className="max-h-52 w-auto object-contain"
                referrerPolicy="no-referrer"
              />
            </div>
            <div className="border-t border-slate-100 dark:border-slate-800 pt-5 grid grid-cols-3 gap-4 text-center">
              <div>
                <div className="text-xl font-mono font-bold text-blue-900 dark:text-blue-400">58/80mm</div>
                <div className="text-xs text-slate-500 mt-0.5">Thermal Print</div>
              </div>
              <div>
                <div className="text-xl font-mono font-bold text-green-600">KES 1,000</div>
                <div className="text-xs text-slate-500 mt-0.5">Flat Monthly</div>
              </div>
              <div>
                <div className="text-xl font-mono font-bold text-slate-900 dark:text-white">Offline</div>
                <div className="text-xs text-slate-500 mt-0.5">Auto Sync</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Modules for Shops, Cyber Cafes, Supermarkets & Kinyozis */}
      <section id="modules" className="max-w-7xl mx-auto px-4 sm:px-6 py-14 border-t border-slate-200 dark:border-slate-800">
        <div className="max-w-2xl mb-10">
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Tailored for retail counters, digital hubs, and kinyozis across Kenya
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-2">
            Every business gets isolated cloud data, multi-branch support, and granular staff permissions.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-3">
            <Store className="w-6 h-6 text-blue-900 dark:text-blue-400" />
            <h3 className="text-lg font-bold">01. Shops & Mini-Marts</h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Fast touch POS with Cash, M-Pesa, Card, and Credit/Debt tracking. Hold & resume queues, manage customer balances, and alert before stock runs out.
            </p>
          </div>

          <div id="cyber" className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-3">
            <Monitor className="w-6 h-6 text-green-600" />
            <h3 className="text-lg font-bold">02. Cyber Cafes & Printing</h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Live PC timers with minimum charge and rounding rules, prepaid bundles (30m/1hr), and one-tap printing, photocopy, scanning, lamination, and eCitizen/KRA billing.
            </p>
          </div>

          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-3">
            <ShoppingCart className="w-6 h-6 text-blue-900 dark:text-blue-400" />
            <h3 className="text-lg font-bold">03. Supermarkets & Multi-Branch</h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              USB/Bluetooth and phone camera barcode scanning, supplier purchase orders, stock takes, expiry tracking, VAT configuration, and 58mm/80mm/A4 PDF receipts.
            </p>
          </div>

          <div id="kinyozi" className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-3">
            <Scissors className="w-6 h-6 text-green-600" />
            <h3 className="text-lg font-bold">04. Kinyozi &amp; Salons</h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Services &amp; add-ons price list, live barber chair board, barber profiles with commission or chair-rent pay models, and fast M-Pesa &amp; cash receipts.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 mt-6">
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 flex items-start gap-3.5">
            <WifiOff className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold text-sm">Offline-First & Auto Sync</div>
              <div className="text-xs text-slate-500 mt-1">Keep selling when Wi-Fi drops; sales and stock sync automatically once reconnected.</div>
            </div>
          </div>
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 flex items-start gap-3.5">
            <Printer className="w-5 h-5 text-blue-900 dark:text-blue-400 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold text-sm">Thermal & A4 Receipts</div>
              <div className="text-xs text-slate-500 mt-1">Print directly to 58mm/80mm thermal printers or download crisp PDFs with your logo and KRA PIN.</div>
            </div>
          </div>
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 flex items-start gap-3.5">
            <BarChart3 className="w-5 h-5 text-green-600 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold text-sm">Profit, Loss & Staff Controls</div>
              <div className="text-xs text-slate-500 mt-1">Track real net profit after COGS & expenses, plus per-attendant permissions and shift logs.</div>
            </div>
          </div>
        </div>
      </section>

      {/* Pricing Card */}
      <section id="pricing" className="max-w-7xl mx-auto px-4 sm:px-6 py-16 border-t border-slate-200 dark:border-slate-800">
        <div className="max-w-xl mx-auto rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">All-Inclusive Business Plan</h2>
              <p className="text-xs text-slate-500 mt-1">For shops, cyber cafes, supermarkets &amp; kinyozis</p>
            </div>
            <ShieldCheck className="w-7 h-7 text-green-600" />
          </div>

          <div className="flex items-baseline gap-2">
            <span className="text-4xl font-mono font-extrabold text-blue-900 dark:text-white">KES 1,000</span>
            <span className="text-sm text-slate-500">/ 30 days</span>
          </div>

          <div className="rounded-xl bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-900 px-4 py-3 text-xs font-semibold text-green-800 dark:text-green-300">
            Includes a 7-day free trial · Pay via M-Pesa to 0769060973
          </div>

          <ul className="space-y-2.5 text-sm text-slate-700 dark:text-slate-300">
            {[
              'Unlimited products, POS receipts & barcode scanning',
              'Multiple branches & unlimited staff accounts with permissions',
              'Full Cyber Cafe PC timer & digital services billing',
              'Kinyozi & salon services, chairs, barbers & pay models',
              'Customer debts, supplier purchase orders & expense tracking',
              'Exportable PDF financial reports & offline PWA app',
            ].map((item, idx) => (
              <li key={idx} className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-green-600 shrink-0 mt-1" />
                <span>{item}</span>
              </li>
            ))}
          </ul>

          <button
            onClick={onStartTrial}
            className="w-full rounded-xl bg-blue-900 hover:bg-blue-800 text-white py-3.5 text-sm font-bold min-h-[48px]"
          >
            Create Account & Start 7-Day Free Trial
          </button>
        </div>
      </section>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 dark:border-slate-800 py-8 px-4 sm:px-6">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500">
          <span>© {new Date().getFullYear()} JEFF SALES360 · Kenya</span>
          <div className="flex items-center gap-5">
            <a href="#modules" className="hover:text-slate-900 dark:hover:text-white">Features</a>
            <a href="#pricing" className="hover:text-slate-900 dark:hover:text-white">Pricing</a>
            <button onClick={onOpenAdmin} className="hover:text-slate-900 dark:hover:text-white">
              Admin Console
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
};
