import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  MailCheck,
  RefreshCw,
  ShieldCheck,
  Upload,
  WifiOff,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  clearOnboardingDraft,
  readOnboardingDraft,
  saveOnboardingDraft,
} from '../utils/onboardingDraft';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { useToast } from './Toast';
import { SaveErrorBanner } from './SaveErrorBanner';
import {
  businessOnboardingSchema,
  compressImageToDataUrl,
  mapAuthErrorToMessage,
  normalizeKenyanPhone,
  registerSchema,
  staffSignupSchema,
} from '../utils/validation';
import { checkRateLimit, recordRateLimitAttempt, resetRateLimit } from '../utils/rateLimit';
import { createBusinessOnboarding } from '../services/firestoreService';
import { handleSaveFailure, SaveErrorState } from '../utils/safeSave';
import { BusinessType } from '../types';

type AuthMode = 'login' | 'register' | 'reset';
type SignupKind = 'business' | 'staff';

export const AuthScreen: React.FC<{
  initialMode?: AuthMode;
  onBackToLanding?: () => void;
}> = ({ initialMode = 'login', onBackToLanding }) => {
  const { loginWithEmail, registerBusinessOwner, registerInvitedStaff, sendResetEmail } = useAuth();
  const { isOnline } = useOnlineStatus();
  const { showToast } = useToast();
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [signupKind, setSignupKind] = useState<SignupKind>('business');

  const [fullName, setFullName] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [businessType, setBusinessType] = useState<BusinessType | ''>('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [showConfirmPass, setShowConfirmPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleModeSwitch = (next: AuthMode) => {
    setMode(next);
    setErrorMsg('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setErrorMsg('');

    const rateKey = `auth_${mode}`;
    if (mode !== 'register') {
      const rate = checkRateLimit(rateKey, mode === 'login' ? 6 : 5, 10 * 60 * 1000);
      if (!rate.allowed) {
        setErrorMsg(`Too many attempts. Please wait ${rate.waitSeconds} seconds and try again.`);
        return;
      }
    }

    if (mode === 'register' && !isOnline) {
      setErrorMsg('Creating a new business or staff account requires an internet connection.');
      return;
    }

    setLoading(true);

    try {
      if (mode === 'login') {
        if (!email.trim() || !password) {
          setErrorMsg('Please enter your email and password.');
          setLoading(false);
          return;
        }
        await loginWithEmail(email, password);
        resetRateLimit(rateKey);
        showToast('Signed in successfully', 'success');
      } else if (mode === 'register') {
        if (signupKind === 'business') {
          if (!businessType) {
            setErrorMsg('Please select your Business Type.');
            setLoading(false);
            return;
          }
          const parsed = registerSchema.safeParse({
            fullName,
            businessName,
            businessType,
            phone,
            email,
            password,
            confirmPassword,
          });
          if (!parsed.success) {
            setErrorMsg(parsed.error.issues[0]?.message || 'Please check your registration details.');
            setLoading(false);
            return;
          }
          await registerBusinessOwner({
            fullName: parsed.data.fullName,
            businessName: parsed.data.businessName,
            businessType: parsed.data.businessType,
            phone: parsed.data.phone,
            email: parsed.data.email,
            password: parsed.data.password,
          });
          resetRateLimit(rateKey);
          const pendingDraft = readOnboardingDraft(undefined, parsed.data.email);
          if (pendingDraft) {
            showToast(
              pendingDraft.recoveryReason ||
                'Tap Launch Business below to finish setting up your workspace.',
              'info'
            );
          } else {
            showToast('Business created! Your 7-day free trial is now active.', 'success');
          }
        } else {
          const parsed = staffSignupSchema.safeParse({
            fullName,
            phone,
            email,
            password,
            confirmPassword,
          });
          if (!parsed.success) {
            setErrorMsg(parsed.error.issues[0]?.message || 'Please check your details.');
            setLoading(false);
            return;
          }
          await registerInvitedStaff({
            fullName: parsed.data.fullName,
            phone: parsed.data.phone,
            email: parsed.data.email,
            password: parsed.data.password,
          });
          resetRateLimit(rateKey);
          showToast('Account created! Loading your workspace...', 'success');
        }
      } else {
        if (!email.trim()) {
          setErrorMsg('Please enter a valid email.');
          setLoading(false);
          return;
        }
        await sendResetEmail(email);
        resetRateLimit(rateKey);
        showToast('Password reset link sent to your email.', 'success');
        setMode('login');
      }
    } catch (err) {
      recordRateLimitAttempt(rateKey, 10 * 60 * 1000);
      const ctx = mode === 'register' ? 'signup' : mode === 'reset' ? 'reset' : 'login';
      setErrorMsg(mapAuthErrorToMessage(err, ctx));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col justify-center py-8 px-4 sm:px-6">
      <div className="sm:mx-auto sm:w-full sm:max-w-md">
        {onBackToLanding && (
          <button
            type="button"
            onClick={onBackToLanding}
            className="mb-5 inline-flex items-center gap-2 text-sm font-medium text-slate-600 dark:text-slate-400 hover:text-blue-900 dark:hover:text-white"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Home
          </button>
        )}

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 shadow-sm">
          <div className="flex flex-col items-center text-center mb-5">
            <img
              src="/assets/aistudio/JEFF_SALES360_9cb87291.png"
              alt="JEFF SALES360"
              className="h-14 w-auto object-contain mb-3"
              referrerPolicy="no-referrer"
            />
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">
              {mode === 'login' && 'Sign in to JEFF SALES360'}
              {mode === 'register' &&
                (signupKind === 'business' ? 'Start your 7-day free trial' : 'Join your team via invite')}
              {mode === 'reset' && 'Reset your password'}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {mode === 'login' && 'Sign in with your email and password'}
              {mode === 'register' &&
                (signupKind === 'business'
                  ? 'KES 1,000/month after trial · M-Pesa 0769060973'
                  : 'Use the exact email address invited by your business owner')}
              {mode === 'reset' && 'Enter your account email to receive a reset link'}
            </p>
          </div>

          {mode === 'register' && (
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl mb-4">
              <button
                type="button"
                onClick={() => {
                  setSignupKind('business');
                  setErrorMsg('');
                }}
                className={`py-2 text-xs font-semibold rounded-lg transition-colors ${
                  signupKind === 'business'
                    ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                New Business
              </button>
              <button
                type="button"
                onClick={() => {
                  setSignupKind('staff');
                  setErrorMsg('');
                }}
                className={`py-2 text-xs font-semibold rounded-lg transition-colors ${
                  signupKind === 'staff'
                    ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Invited Staff
              </button>
            </div>
          )}

          {mode === 'register' && !isOnline && (
            <div className="mb-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 p-3 flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
              <WifiOff className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
              <span>You are offline. Reconnect to the internet to create a new business or staff account.</span>
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="mb-4 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 p-3 text-xs font-medium text-red-700 dark:text-red-300"
            >
              {errorMsg}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3.5" noValidate>
            {mode === 'register' && (
              <>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Full Name
                  </label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="e.g. Jeff Mwangi"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-900"
                  />
                </div>

                {signupKind === 'business' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Business Name
                      </label>
                      <input
                        type="text"
                        required
                        value={businessName}
                        onChange={(e) => setBusinessName(e.target.value)}
                        placeholder="e.g. Neema Mart"
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-900"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Business Type
                      </label>
                      <select
                        required
                        value={businessType}
                        onChange={(e) => setBusinessType(e.target.value as BusinessType | '')}
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-900"
                      >
                        <option value="" disabled>
                          Select business type...
                        </option>
                        <option value="shop">Shop / Mini-Mart</option>
                        <option value="cyber">Cyber Cafe</option>
                        <option value="supermarket">Supermarket</option>
                        <option value="kinyozi">Kinyozi / Barbershop</option>
                      </select>
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Kenyan Phone Number (07XX / 01XX)
                  </label>
                  <input
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="e.g. 0712345678"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-900"
                  />
                </div>
              </>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Email Address
              </label>
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@business.co.ke"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-900"
              />
            </div>

            {mode !== 'reset' && (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Password
                  </label>
                  {mode === 'login' && (
                    <button
                      type="button"
                      onClick={() => handleModeSwitch('reset')}
                      className="text-xs font-medium text-blue-900 dark:text-blue-400 hover:underline"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <input
                    type={showPass ? 'text' : 'password'}
                    required
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'register' ? 'Minimum 8 characters' : '••••••••'}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 pr-10 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-900"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass(!showPass)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    aria-label="Toggle password visibility"
                  >
                    {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            {mode === 'register' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Confirm Password
                </label>
                <div className="relative">
                  <input
                    type={showConfirmPass ? 'text' : 'password'}
                    required
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter password"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 pr-10 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-900"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPass(!showConfirmPass)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    aria-label="Toggle confirm password visibility"
                  >
                    {showConfirmPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={loading || (mode === 'register' && !isOnline)}
              className="w-full rounded-xl bg-blue-900 hover:bg-blue-800 text-white py-3 text-sm font-semibold transition-colors flex items-center justify-center gap-2 min-h-[46px] disabled:opacity-60"
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              {mode === 'login' && (loading ? 'Signing in...' : 'Sign In')}
              {mode === 'register' &&
                (loading
                  ? signupKind === 'business'
                    ? 'Finishing your setup...'
                    : 'Creating account...'
                  : signupKind === 'business'
                  ? 'Create Business & Start 7-Day Trial'
                  : 'Create Staff Account')}
              {mode === 'reset' && (loading ? 'Sending...' : 'Send Reset Email')}
            </button>
          </form>

          <div className="mt-5 text-center text-xs text-slate-600 dark:text-slate-400">
            {mode === 'login' ? (
              <>
                New to JEFF SALES360?{' '}
                <button
                  type="button"
                  onClick={() => handleModeSwitch('register')}
                  className="font-semibold text-green-600 hover:underline"
                >
                  Create a business account
                </button>
              </>
            ) : (
              <>
                Already have an account?{' '}
                <button
                  type="button"
                  onClick={() => handleModeSwitch('login')}
                  className="font-semibold text-blue-900 dark:text-blue-400 hover:underline"
                >
                  Sign in
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export const AdminVerificationGate: React.FC = () => {
  const { user, resendVerification, refreshVerification, logout } = useAuth();
  const { showToast } = useToast();
  const [checking, setChecking] = useState(false);
  const [resending, setResending] = useState(false);
  const sentInitialRef = useRef(false);

  const refreshRef = useRef(refreshVerification);
  const toastRef = useRef(showToast);
  refreshRef.current = refreshVerification;
  toastRef.current = showToast;

  useEffect(() => {
    if (!sentInitialRef.current && user && !user.emailVerified) {
      sentInitialRef.current = true;
      resendVerification().catch(() => {
        // user can tap resend manually if throttled
      });
    }
  }, [user, resendVerification]);

  useEffect(() => {
    const checkQuietly = async () => {
      try {
        const ok = await refreshRef.current();
        if (ok) {
          toastRef.current('Admin email verified!', 'success');
        }
      } catch {
        // ignore background check error
      }
    };
    const onFocus = () => {
      void checkQuietly();
    };
    window.addEventListener('focus', onFocus);
    const interval = setInterval(() => {
      void checkQuietly();
    }, 5000);
    return () => {
      window.removeEventListener('focus', onFocus);
      clearInterval(interval);
    };
  }, []);

  const handleCheck = async () => {
    if (checking) return;
    setChecking(true);
    try {
      const ok = await refreshVerification();
      if (ok) {
        showToast('Email verified! Opening Admin Console.', 'success');
      } else {
        showToast('Email not verified yet. Please check your inbox or spam folder.', 'info');
      }
    } catch {
      showToast('Could not verify status right now. Please try again.', 'error');
    } finally {
      setChecking(false);
    }
  };

  const handleResend = async () => {
    if (resending) return;
    setResending(true);
    try {
      await resendVerification();
      showToast('Verification email sent!', 'success');
    } catch {
      showToast('Please wait a moment before requesting another email.', 'info');
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-4">
      <div className="max-w-md w-full rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-7 text-center space-y-4">
        <div className="mx-auto w-14 h-14 rounded-2xl bg-blue-50 dark:bg-blue-950/50 text-blue-900 dark:text-blue-400 flex items-center justify-center">
          <MailCheck className="w-7 h-7" />
        </div>
        <h2 className="text-xl font-bold text-slate-900 dark:text-white">Verify your email to access admin</h2>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          We sent a verification link to <strong className="text-slate-900 dark:text-white">{user?.email}</strong>. Click the link in your inbox, then tap Continue below.
        </p>
        <div className="space-y-2.5 pt-2">
          <button
            type="button"
            onClick={() => void handleCheck()}
            disabled={checking}
            className="w-full rounded-xl bg-green-600 hover:bg-green-700 text-white py-3 text-sm font-semibold flex items-center justify-center gap-2 min-h-[46px] disabled:opacity-60"
          >
            {checking ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
            I Have Verified — Continue
          </button>
          <button
            type="button"
            onClick={() => void handleResend()}
            disabled={resending}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-center gap-2 min-h-[44px] disabled:opacity-60"
          >
            <RefreshCw className={`w-4 h-4 ${resending ? 'animate-spin' : ''}`} />
            Resend Verification Email
          </button>
          <button
            type="button"
            onClick={() => void logout()}
            className="w-full py-2 text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
          >
            Sign out & use another account
          </button>
        </div>
      </div>
    </div>
  );
};

export const BusinessOnboardingWizard: React.FC = () => {
  const { user, userProfile, reloadContext, logout } = useAuth();
  const { isOnline } = useOnlineStatus();
  const { showToast } = useToast();
  const draft = readOnboardingDraft(user?.uid, user?.email);

  const [ownerName, setOwnerName] = useState(draft?.fullName || userProfile?.name || user?.displayName || '');
  const [phone, setPhone] = useState(draft?.phone || userProfile?.phone || '');
  const [businessName, setBusinessName] = useState(draft?.businessName || '');
  const [businessType, setBusinessType] = useState<BusinessType | ''>(draft?.businessType || '');
  const [location, setLocation] = useState(draft?.location || 'Kenya');
  const [kraPin, setKraPin] = useState(draft?.kraPin || '');
  const [branchName, setBranchName] = useState(draft?.branchName || 'Main');
  const [logoUrl, setLogoUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [recoveryNotice, setRecoveryNotice] = useState(draft?.recoveryReason || '');
  const [wizardError, setWizardError] = useState<SaveErrorState | null>(draft?.recoveryError || null);
  const lastLoadedUidRef = useRef<string>(user?.uid || '');

  // Sync user-scoped draft when user identity arrives or switches so reload/retry restores exact values
  useEffect(() => {
    if (!user) return;
    const switchedUser = lastLoadedUidRef.current !== '' && lastLoadedUidRef.current !== user.uid;
    lastLoadedUidRef.current = user.uid;
    const matched = readOnboardingDraft(user.uid, user.email);
    if (matched) {
      if (switchedUser) {
        setOwnerName(matched.fullName || userProfile?.name || user.displayName || '');
        setPhone(matched.phone || userProfile?.phone || '');
        setBusinessName(matched.businessName || '');
        setBusinessType(matched.businessType || '');
        setLocation(matched.location || 'Kenya');
        setBranchName(matched.branchName || 'Main');
        setKraPin(matched.kraPin || '');
        setRecoveryNotice(matched.recoveryReason || '');
        setWizardError(matched.recoveryError || null);
      } else {
        if (matched.fullName && !ownerName) setOwnerName(matched.fullName);
        if (matched.phone && !phone) setPhone(matched.phone);
        if (matched.businessName && !businessName) setBusinessName(matched.businessName);
        if (matched.businessType && !businessType) setBusinessType(matched.businessType);
        if (matched.location && location === 'Kenya') setLocation(matched.location);
        if (matched.branchName && branchName === 'Main') setBranchName(matched.branchName);
        if (matched.kraPin && !kraPin) setKraPin(matched.kraPin);
        if (matched.recoveryReason && !recoveryNotice) setRecoveryNotice(matched.recoveryReason);
        if (matched.recoveryError && !wizardError) setWizardError(matched.recoveryError);
      }
    } else if (switchedUser) {
      setOwnerName(userProfile?.name || user.displayName || '');
      setPhone(userProfile?.phone || '');
      setBusinessName('');
      setBusinessType('');
      setLocation('Kenya');
      setBranchName('Main');
      setKraPin('');
      setRecoveryNotice('');
      setWizardError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid]);

  useEffect(() => {
    if (!user) return;
    saveOnboardingDraft({
      uid: user.uid,
      email: user.email || '',
      fullName: ownerName,
      businessName,
      businessType,
      phone,
      location,
      branchName,
      kraPin,
      recoveryReason: recoveryNotice,
      recoveryError: wizardError || undefined,
    });
  }, [user, ownerName, businessName, businessType, phone, location, branchName, kraPin, recoveryNotice, wizardError]);

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageToDataUrl(file, 1200, 0.72, 140000);
      setLogoUrl(compressed);
      showToast('Logo attached', 'success');
    } catch {
      showToast('Could not process logo image', 'error');
    }
  };

  const submitOnboarding = async () => {
    if (!user || loading) return;
    setWizardError(null);
    if (!isOnline) {
      showToast('Connect to the internet to complete business setup.', 'error');
      return;
    }
    if (!businessType) {
      showToast('Please select your Business Type before launching.', 'error');
      return;
    }
    const parsed = businessOnboardingSchema.safeParse({
      name: businessName,
      type: businessType,
      location,
      phone,
      email: user.email || '',
      kraPin,
      branchName,
    });
    if (!parsed.success) {
      showToast(parsed.error.issues[0]?.message || 'Please check your business details', 'error');
      return;
    }
    if (ownerName.trim().length < 2) {
      showToast('Your full name is required', 'error');
      return;
    }
    const cleanedPhone = parsed.data.phone.replace(/[\s\-()]/g, '').trim().slice(0, 40);
    const normalizedPhone = normalizeKenyanPhone(parsed.data.phone) || cleanedPhone;
    if (!normalizedPhone || normalizedPhone.length < 6) {
      showToast('Enter a valid phone number', 'error');
      return;
    }

    const safeUid = user.uid.replace(/[^a-zA-Z0-9_-]/g, '');
    const candidateBizId = `biz_${safeUid.slice(0, 28)}`;

    setLoading(true);
    try {
      await user.getIdToken(true);
      await createBusinessOnboarding({
        ownerUid: user.uid,
        ownerName: ownerName.trim(),
        ownerEmail: user.email || '',
        ownerPhone: normalizedPhone,
        businessName: parsed.data.name,
        businessType: parsed.data.type,
        location: parsed.data.location,
        kraPin: parsed.data.kraPin,
        logoUrl,
        branchName: parsed.data.branchName,
      });
      clearOnboardingDraft(user.uid, undefined, user.email);
      setRecoveryNotice('');
      await reloadContext();
      showToast('Business created! Your 7-day free trial is active.', 'success');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: true,
        actionLabel: 'create business',
        route: 'business-onboarding',
        path: `businesses/${candidateBizId}`,
        uid: user.uid,
        member: { role: 'owner' },
        business: { id: candidateBizId, name: parsed.data.name },
        fallbackMessage: mapAuthErrorToMessage(err, 'signup'),
      });
      setWizardError(errState);
      showToast(errState.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitOnboarding();
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 py-10 px-4 sm:px-6 flex items-center justify-center">
      <div className="max-w-xl w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 shadow-sm">
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-900 text-white flex items-center justify-center">
              <Building2 className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-slate-900 dark:text-white">Create your business</h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Starts a 7-day free trial automatically · KES 1,000/month afterwards
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void logout()}
            className="text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
          >
            Sign Out
          </button>
        </div>

        {recoveryNotice && (
          <div className="mb-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 p-3 text-xs text-amber-900 dark:text-amber-200">
            {recoveryNotice}
          </div>
        )}

        <div className="mb-4">
          <SaveErrorBanner
            error={wizardError}
            onRetry={() => void submitOnboarding()}
            onDismiss={() => setWizardError(null)}
            retrying={loading}
          />
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Owner Full Name
              </label>
              <input
                type="text"
                required
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
                placeholder="e.g. Jeff Kamau"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Phone Number (07XX / 01XX)
              </label>
              <input
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="0712345678"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Business Name
              </label>
              <input
                type="text"
                required
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
                placeholder="e.g. Neema Cyber & Mart"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Business Type
              </label>
              <select
                required
                value={businessType}
                onChange={(e) => setBusinessType(e.target.value as BusinessType | '')}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
              >
                <option value="" disabled>
                  Select business type...
                </option>
                <option value="shop">Retail Shop / Duka / Minimart</option>
                <option value="cyber">Cyber Cafe & Printing Hub</option>
                <option value="supermarket">Supermarket / Wholesale</option>
                <option value="kinyozi">Kinyozi / Barbershop & Salon</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Location / Town
              </label>
              <input
                type="text"
                required
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="e.g. CBD, Nairobi"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                First Branch Name
              </label>
              <input
                type="text"
                required
                value={branchName}
                onChange={(e) => setBranchName(e.target.value)}
                placeholder="Main"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                KRA PIN (Optional)
              </label>
              <input
                type="text"
                value={kraPin}
                onChange={(e) => setKraPin(e.target.value.toUpperCase())}
                placeholder="P051234567X"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Business Logo (Optional)
              </label>
              <label className="flex items-center gap-2.5 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
                <Upload className="w-4 h-4 text-blue-900 dark:text-blue-400" />
                <span>{logoUrl ? 'Logo selected (click to change)' : 'Upload PNG/JPG logo'}</span>
                <input type="file" accept="image/*" onChange={(e) => void handleLogoUpload(e)} className="hidden" />
              </label>
            </div>
          </div>

          <div className="rounded-xl bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-900 p-3.5 flex items-start gap-3">
            <ShieldCheck className="w-5 h-5 text-green-600 shrink-0 mt-0.5" />
            <p className="text-xs text-green-900 dark:text-green-200 leading-relaxed">
              Your 7-day free trial begins immediately with all features unlocked. After 7 days, renew for <strong>KES 1,000/month</strong> via M-Pesa to <strong>0769060973</strong>.
            </p>
          </div>

          <button
            type="submit"
            disabled={loading || !isOnline}
            className="w-full rounded-xl bg-blue-900 hover:bg-blue-800 text-white py-3 text-sm font-semibold flex items-center justify-center gap-2 min-h-[48px] disabled:opacity-60"
          >
            {loading && <Loader2 className="w-4 h-4 animate-spin" />}
            Launch Business & Start Free Trial
          </button>
        </form>
      </div>
    </div>
  );
};
