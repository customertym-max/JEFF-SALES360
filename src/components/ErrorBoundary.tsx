import React, { Component, ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db, sanitizeErrorMessage } from '../lib/firebase';
import { APP_VERSION, generateId } from '../types';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    errorMessage: '',
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, errorMessage: error.message || 'An unexpected error occurred.' };
  }

  public componentDidCatch(error: Error, _errorInfo: ErrorInfo) {
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    const msg = sanitizeErrorMessage(error?.message || 'Runtime UI error');
    const logId = generateId('err');
    const route =
      typeof window !== 'undefined' ? window.location.pathname.slice(0, 120) : '/';
    const platform =
      typeof navigator !== 'undefined'
        ? (navigator.userAgent.includes('Mobile') ? 'mobile' : 'desktop')
        : 'web';

    setDoc(doc(db, 'errorLogs', logId), {
      id: logId,
      uid,
      businessId: '',
      route,
      message: msg || 'Unexpected error',
      appVersion: APP_VERSION,
      platform,
      createdAt: serverTimestamp(),
    }).catch(() => {
      // Never cascade errors inside ErrorBoundary
    });
  }

  public render() {
    if (this.state.hasError) {
      let friendlyMsg = sanitizeErrorMessage(this.state.errorMessage);
      try {
        const parsed = JSON.parse(this.state.errorMessage);
        if (parsed?.error) {
          friendlyMsg = `Database access issue (${parsed.operationType}): ${sanitizeErrorMessage(String(parsed.error))}`;
        }
      } catch {
        // plain string message
      }

      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
          <div className="max-w-md w-full rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 text-center space-y-4">
            <div className="mx-auto w-12 h-12 rounded-xl bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400 flex items-center justify-center">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">Something went wrong</h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 break-words">{friendlyMsg}</p>
            <button
              onClick={() => window.location.reload()}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-blue-900 text-white text-sm font-semibold hover:bg-blue-800 transition-colors min-h-[44px]"
            >
              <RotateCcw className="w-4 h-4" />
              Reload Application
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
