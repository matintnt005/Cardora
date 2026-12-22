import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Copy,
  Download,
  KeyRound,
  Mail,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { Lang } from '../types/vocab';
import { translations } from '../lib/i18n';
import {
  ApiAuthError,
  downloadRecoveryKeyBackup,
  recoverUsernameWithKey,
  resetPasswordWithKey,
  updateAccountEmail,
} from '../lib/api';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

interface AccountRecoveryModalProps {
  open: boolean;
  onClose: () => void;
  lang: Lang;
  onFillUsername: (username: string) => void;
}

export function AccountRecoveryModal({
  open,
  onClose,
  lang,
  onFillUsername,
}: AccountRecoveryModalProps) {
  const t = translations[lang];
  const isFa = lang === 'fa';

  const [tab, setTab] = useState<'reset' | 'find'>('reset');

  // Shared key input
  const [recoveryKey, setRecoveryKey] = useState('');

  // Reset tab state
  const [identifier, setIdentifier] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [resetBusy, setResetBusy] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetResult, setResetResult] = useState<{
    username: string;
    recoveryKey: string;
  } | null>(null);
  const [copiedNewKey, setCopiedNewKey] = useState(false);

  // Find username tab state
  const [findBusy, setFindBusy] = useState(false);
  const [findError, setFindError] = useState<string | null>(null);
  const [foundAccount, setFoundAccount] = useState<{
    username: string;
    maskedEmail: string | null;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    setResetError(null);
    setFindError(null);
    setCopiedNewKey(false);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;

  const mapError = (err: unknown): string => {
    if (err instanceof ApiAuthError) {
      if (err.code === 'auth/invalid-recovery-key') return t.invalidRecoveryKeyErr;
      if (err.code === 'auth/weak-password') return t.weakNewPasswordErr;
      if (err.code === 'auth/too-many-requests') return t.tooManyAttemptsErr;
    }
    return t.genericRecoveryErr;
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (resetBusy) return;
    if (!recoveryKey.trim()) {
      setResetError(t.invalidRecoveryKeyErr);
      return;
    }
    if (newPassword.length < 6 || newPassword.length > 128) {
      setResetError(t.weakNewPasswordErr);
      return;
    }
    if (newPassword !== confirmPassword) {
      setResetError(t.passwordMismatchErr);
      return;
    }
    setResetBusy(true);
    setResetError(null);
    try {
      const res = await resetPasswordWithKey(
        recoveryKey.trim(),
        newPassword,
        identifier.trim() || undefined
      );
      setResetResult(res);
      setRecoveryKey('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err) {
      setResetError(mapError(err));
    } finally {
      setResetBusy(false);
    }
  };

  const handleFindUsername = async (e: React.FormEvent) => {
    e.preventDefault();
    if (findBusy) return;
    if (!recoveryKey.trim()) {
      setFindError(t.invalidRecoveryKeyErr);
      return;
    }
    setFindBusy(true);
    setFindError(null);
    setFoundAccount(null);
    try {
      const res = await recoverUsernameWithKey(recoveryKey.trim());
      setFoundAccount(res);
    } catch (err) {
      setFindError(mapError(err));
    } finally {
      setFindBusy(false);
    }
  };

  const handleCopyRotated = async () => {
    if (!resetResult) return;
    try {
      await navigator.clipboard.writeText(resetResult.recoveryKey);
      setCopiedNewKey(true);
      setTimeout(() => setCopiedNewKey(false), 2000);
    } catch {
      // Clipboard blocked
    }
  };

  const handleFinishAndFill = (uname: string) => {
    onFillUsername(uname);
    setResetResult(null);
    setFoundAccount(null);
    setRecoveryKey('');
    onClose();
  };

  const inputClass =
    'auth-autofill-transparent w-full min-h-[44px] rounded-xl border border-[#1A1715]/15 bg-[#F1ECE1]/60 px-3.5 text-sm text-[#1A1715] placeholder:text-[#8A8177] transition-colors focus:border-[#B45309] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] dark:border-white/15 dark:bg-white/[0.04] dark:text-white dark:placeholder:text-white/30 dark:focus:border-[#facc15]/60 dark:focus-visible:ring-[#facc15]';

  return createPortal(
    <div
      dir={isFa ? 'rtl' : 'ltr'}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-[#1A1715]/45 dark:bg-black/80 backdrop-blur-md p-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="recovery-modal-title"
        className="liquid-glass relative w-full max-w-md max-h-[90svh] overflow-y-auto rounded-[28px] border border-[#1A1715]/12 bg-[#FFFDF9]/98 p-5 sm:p-6 shadow-[0_24px_80px_rgba(26,23,21,0.22)] dark:border-white/15 dark:bg-[#0b0b0f]/95 dark:shadow-[0_24px_80px_rgba(0,0,0,0.85)]"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label={isFa ? 'بستن' : 'Close'}
          className="tactile-btn-sm absolute top-4 end-4 inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#1A1715]/12 bg-[#F1ECE1]/70 text-[#625B54] hover:bg-[#E7DFCE] hover:text-[#1A1715] dark:border-white/10 dark:bg-white/[0.05] dark:text-white/70 dark:hover:bg-white/[0.12] dark:hover:text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] dark:focus-visible:ring-[#facc15]"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="pe-10">
          <div className="inline-flex items-center gap-2 text-[#B45309] dark:text-[#fde047] mb-1.5">
            <KeyRound className="h-4.5 w-4.5" />
            <h2
              id="recovery-modal-title"
              className="text-lg font-semibold tracking-tight text-[#1A1715] dark:text-white"
            >
              {t.recoveryModalTitle}
            </h2>
          </div>
          <p className="text-xs text-[#625B54] dark:text-white/55 leading-relaxed">{t.recoveryModalSub}</p>
        </div>

        {/* 2 Recessed Tabs */}
        {!resetResult && (
          <div
            role="tablist"
            className="mt-4 grid grid-cols-2 gap-1 rounded-xl border border-[#1A1715]/12 bg-[#F1ECE1]/70 p-1 dark:border-white/15 dark:bg-white/[0.03]"
          >
            <button
              role="tab"
              type="button"
              aria-selected={tab === 'reset'}
              onClick={() => {
                setTab('reset');
                setResetError(null);
                setFindError(null);
              }}
              className={`tactile-btn-sm min-h-[40px] flex items-center justify-center gap-1.5 rounded-lg px-2 text-xs cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] dark:focus-visible:ring-[#facc15] ${
                tab === 'reset'
                  ? 'bg-[#1A1715] text-[#FFFDF9] font-semibold shadow-sm dark:bg-white dark:text-black'
                  : 'text-[#625B54] hover:text-[#1A1715] hover:bg-[#1A1715]/[0.05] dark:text-white/65 dark:hover:text-white dark:hover:bg-white/[0.05]'
              }`}
            >
              <KeyRound className="tactile-icon-shift h-3.5 w-3.5 shrink-0" />
              <span>{t.recoveryTabReset}</span>
            </button>
            <button
              role="tab"
              type="button"
              aria-selected={tab === 'find'}
              onClick={() => {
                setTab('find');
                setResetError(null);
                setFindError(null);
              }}
              className={`tactile-btn-sm min-h-[40px] flex items-center justify-center gap-1.5 rounded-lg px-2 text-xs cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] dark:focus-visible:ring-[#facc15] ${
                tab === 'find'
                  ? 'bg-[#1A1715] text-[#FFFDF9] font-semibold shadow-sm dark:bg-white dark:text-black'
                  : 'text-[#625B54] hover:text-[#1A1715] hover:bg-[#1A1715]/[0.05] dark:text-white/65 dark:hover:text-white dark:hover:bg-white/[0.05]'
              }`}
            >
              <Search className="tactile-icon-shift h-3.5 w-3.5 shrink-0" />
              <span>{t.recoveryTabFindUser}</span>
            </button>
          </div>
        )}

        {/* Reset Success + Rotated Key */}
        {resetResult ? (
          <div className="mt-5 space-y-4">
            <div className="rounded-2xl border border-emerald-600/25 bg-emerald-500/[0.08] p-3.5 space-y-1 dark:border-emerald-400/30 dark:bg-emerald-400/[0.07]">
              <div className="flex items-center gap-2 text-emerald-800 dark:text-emerald-300 text-sm font-semibold">
                <ShieldCheck className="h-4 w-4 shrink-0" />
                <span>{t.resetSuccessTitle}</span>
              </div>
              <p className="text-xs text-[#625B54] dark:text-white/70 leading-relaxed">{t.resetSuccessSub}</p>
              <p className="text-xs text-[#625B54] dark:text-white/55 pt-1">
                {t.usernameLabel}:{' '}
                <span dir="ltr" className="font-mono font-semibold text-[#1A1715] dark:text-white">
                  {resetResult.username}
                </span>
              </p>
            </div>

            <div className="rounded-2xl border border-[#B45309]/30 bg-gradient-to-b from-[#FEF3C7]/85 to-[#FEF3C7]/35 p-4 space-y-3 dark:border-[#facc15]/40 dark:from-[#fef08a]/[0.08] dark:to-[#f59e0b]/[0.03]">
              <div
                dir="ltr"
                className="rounded-xl border border-[#B45309]/30 bg-[#FEF3C7] px-3 py-3 text-center font-mono text-sm sm:text-base font-semibold tracking-[0.12em] text-[#92400E] select-all dark:border-[#facc15]/30 dark:bg-black/50 dark:text-[#fef08a]"
              >
                {resetResult.recoveryKey}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={handleCopyRotated}
                  className="tactile-btn-sm min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#1A1715]/15 bg-[#FFFDF9] px-3 text-xs font-medium text-[#1A1715] hover:bg-[#F1ECE1] dark:border-white/15 dark:bg-white/[0.07] dark:text-white dark:hover:bg-white/[0.14] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] dark:focus-visible:ring-[#facc15]"
                >
                  {copiedNewKey ? (
                    <Check key="copied" className="tactile-icon-pop h-3.5 w-3.5 text-emerald-700 dark:text-emerald-300" />
                  ) : (
                    <Copy key="copy" className="h-3.5 w-3.5" />
                  )}
                  <span>{copiedNewKey ? t.keyCopied : t.copyKey}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadRecoveryKeyBackup(resetResult.username, resetResult.recoveryKey)
                  }
                  className="tactile-btn-sm min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#B45309]/30 bg-[#FEF3C7] px-3 text-xs font-medium text-[#92400E] hover:bg-[#FDE68A]/80 dark:border-[#facc15]/35 dark:bg-[#facc15]/15 dark:text-[#fef08a] dark:hover:bg-[#facc15]/25 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] dark:focus-visible:ring-[#facc15]"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{t.downloadBackupTxt}</span>
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={() => handleFinishAndFill(resetResult.username)}
              className="tactile-btn w-full min-h-[44px] rounded-full bg-gradient-to-r from-[#fef08a] via-[#facc15] to-[#f59e0b] px-4 text-sm font-semibold text-[#1A1715] dark:text-[#111] shadow-[0_6px_24px_rgba(180,83,9,0.22)] dark:shadow-[0_6px_24px_rgba(250,204,21,0.28)] hover:brightness-105 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] dark:focus-visible:ring-[#facc15]"
            >
              {t.loginNowButton}
            </button>
          </div>
        ) : tab === 'reset' ? (
          <form onSubmit={handleResetPassword} className="mt-4 space-y-3">
            <div className="space-y-1.5">
              <label
                htmlFor="rec-reset-key"
                className="block text-[11px] font-medium text-[#625B54] dark:text-white/70"
              >
                {t.recoveryKeyLabel}
              </label>
              <input
                id="rec-reset-key"
                type="text"
                dir="ltr"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                value={recoveryKey}
                onChange={(e) => setRecoveryKey(e.target.value)}
                className={`${inputClass} font-mono tracking-wider`}
                placeholder={t.recoveryKeyPlaceholder}
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="rec-reset-id"
                className="block text-[11px] font-medium text-[#625B54] dark:text-white/70"
              >
                {t.optionalIdentifierLabel}
              </label>
              <input
                id="rec-reset-id"
                type="text"
                dir="ltr"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                className={inputClass}
                placeholder={t.optionalIdentifierPlaceholder}
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="rec-new-pass"
                className="block text-[11px] font-medium text-[#625B54] dark:text-white/70"
              >
                {t.newPasswordLabel}
              </label>
              <input
                id="rec-new-pass"
                type="password"
                dir="ltr"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className={inputClass}
                placeholder="••••••••"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="rec-conf-pass"
                className="block text-[11px] font-medium text-[#625B54] dark:text-white/70"
              >
                {t.confirmPasswordLabel}
              </label>
              <input
                id="rec-conf-pass"
                type="password"
                dir="ltr"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className={inputClass}
                placeholder="••••••••"
              />
            </div>

            {resetError && (
              <p className="text-xs text-rose-700 dark:text-rose-300" role="alert">
                {resetError}
              </p>
            )}

            <button
              type="submit"
              disabled={resetBusy}
              className="tactile-btn w-full min-h-[44px] rounded-full bg-gradient-to-r from-[#fef08a] via-[#facc15] to-[#f59e0b] px-4 text-sm font-semibold text-[#1A1715] dark:text-[#111] shadow-[0_6px_24px_rgba(180,83,9,0.22)] dark:shadow-[0_6px_24px_rgba(250,204,21,0.28)] hover:brightness-105 disabled:opacity-50 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] dark:focus-visible:ring-[#facc15]"
            >
              {resetBusy ? '...' : t.resetPasswordButton}
            </button>
          </form>
        ) : (
          <div className="mt-4 space-y-3.5">
            <form onSubmit={handleFindUsername} className="space-y-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="rec-find-key"
                  className="block text-[11px] font-medium text-[#625B54] dark:text-white/70"
                >
                  {t.recoveryKeyLabel}
                </label>
                <input
                  id="rec-find-key"
                  type="text"
                  dir="ltr"
                  autoCapitalize="characters"
                  autoCorrect="off"
                  spellCheck={false}
                  value={recoveryKey}
                  onChange={(e) => setRecoveryKey(e.target.value)}
                  className={`${inputClass} font-mono tracking-wider`}
                  placeholder={t.recoveryKeyPlaceholder}
                />
              </div>

              {findError && (
                <p className="text-xs text-rose-700 dark:text-rose-300" role="alert">
                  {findError}
                </p>
              )}

              <button
                type="submit"
                disabled={findBusy}
                className="tactile-btn w-full min-h-[44px] rounded-full bg-gradient-to-r from-[#fef08a] via-[#facc15] to-[#f59e0b] px-4 text-sm font-semibold text-[#1A1715] dark:text-[#111] shadow-[0_6px_24px_rgba(180,83,9,0.22)] dark:shadow-[0_6px_24px_rgba(250,204,21,0.28)] hover:brightness-105 disabled:opacity-50 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] dark:focus-visible:ring-[#facc15]"
              >
                {findBusy ? '...' : t.findUsernameButton}
              </button>
            </form>

            {foundAccount && (
              <div className="rounded-2xl border border-[#B45309]/30 bg-gradient-to-b from-[#FEF3C7]/85 to-[#FEF3C7]/35 p-4 space-y-3 dark:border-[#facc15]/35 dark:from-[#fef08a]/[0.07] dark:to-[#f59e0b]/[0.02]">
                <p className="text-[11px] text-[#625B54] dark:text-white/60 text-center">
                  {t.foundUsernameTitle}
                </p>
                <div
                  dir="ltr"
                  className="rounded-xl border border-[#B45309]/25 bg-[#FEF3C7] px-3 py-2.5 text-center font-mono text-base font-semibold text-[#92400E] select-all dark:border-white/15 dark:bg-black/50 dark:text-[#fef08a]"
                >
                  {foundAccount.username}
                </div>
                {foundAccount.maskedEmail && (
                  <p className="text-[11px] text-[#625B54] dark:text-white/55 text-center">
                    {t.findUserEmailHint(foundAccount.maskedEmail)}
                  </p>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => handleFinishAndFill(foundAccount.username)}
                    className="tactile-btn min-h-[42px] rounded-full bg-[#1A1715] text-[#FFFDF9] px-3 text-xs font-semibold hover:bg-[#1A1715]/90 dark:bg-white dark:text-black dark:hover:bg-white/90 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] dark:focus-visible:ring-[#facc15]"
                  >
                    {t.fillUsernameAndLogin}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIdentifier(foundAccount.username);
                      setTab('reset');
                    }}
                    className="tactile-btn-sm min-h-[42px] rounded-full border border-[#1A1715]/15 bg-[#FFFDF9] px-3 text-xs font-medium text-[#1A1715] hover:bg-[#F1ECE1] dark:border-white/15 dark:bg-white/[0.06] dark:text-white dark:hover:bg-white/[0.12] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] dark:focus-visible:ring-[#facc15]"
                  >
                    {t.alsoResetPassword}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

interface PostSignupKeyModalProps {
  open: boolean;
  lang: Lang;
  username: string;
  recoveryKey: string;
  accountPassword: string;
  onEmailLinked: (email: string) => void;
  onContinue: () => void;
}

export function PostSignupKeyModal({
  open,
  lang,
  username,
  recoveryKey,
  accountPassword,
  onEmailLinked,
  onContinue,
}: PostSignupKeyModalProps) {
  const t = translations[lang];
  const isFa = lang === 'fa';

  const [copied, setCopied] = useState(false);
  const [emailInput, setEmailInput] = useState('');
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [emailSaved, setEmailSaved] = useState(false);

  if (!open || typeof document === 'undefined') return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(recoveryKey);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked
    }
  };

  const handleLinkEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (emailBusy) return;
    const trimmed = emailInput.trim();
    if (!trimmed) return;
    if (trimmed.length > 120 || !EMAIL_REGEX.test(trimmed)) {
      setEmailError(t.invalidEmailErr);
      return;
    }
    setEmailBusy(true);
    setEmailError(null);
    try {
      const res = await updateAccountEmail(accountPassword, trimmed);
      if (res.email) {
        onEmailLinked(res.email);
        setEmailSaved(true);
      }
    } catch (err) {
      if (err instanceof ApiAuthError && err.code === 'auth/email-already-taken') {
        setEmailError(t.emailAlreadyTakenErr);
      } else if (err instanceof ApiAuthError && err.code === 'auth/invalid-email') {
        setEmailError(t.invalidEmailErr);
      } else {
        setEmailError(t.genericRecoveryErr);
      }
    } finally {
      setEmailBusy(false);
    }
  };

  return createPortal(
    <div
      dir={isFa ? 'rtl' : 'ltr'}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-[#1A1715]/50 dark:bg-black/85 backdrop-blur-md p-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="signup-key-title"
        className="liquid-glass relative w-full max-w-md max-h-[90svh] overflow-y-auto rounded-[28px] border border-[#B45309]/25 bg-[#FFFDF9]/98 p-5 sm:p-6 shadow-[0_24px_80px_rgba(26,23,21,0.24)] dark:border-[#facc15]/30 dark:bg-[#0b0b0f]/95 dark:shadow-[0_24px_80px_rgba(0,0,0,0.9)]"
      >
        <div className="inline-flex items-center gap-2 text-[#B45309] dark:text-[#fde047] mb-1.5">
          <ShieldCheck className="h-5 w-5 shrink-0" />
          <h2
            id="signup-key-title"
            className="text-lg font-semibold tracking-tight text-[#1A1715] dark:text-white"
          >
            {t.signupKeyTitle}
          </h2>
        </div>
        <p className="text-xs text-[#625B54] dark:text-white/65 leading-relaxed">{t.signupKeySub}</p>

        <div className="mt-4 rounded-2xl border border-[#B45309]/30 bg-gradient-to-b from-[#FEF3C7]/85 to-[#FEF3C7]/35 p-4 space-y-3 dark:border-[#facc15]/40 dark:from-[#fef08a]/[0.09] dark:to-[#f59e0b]/[0.03]">
          <div className="flex items-center justify-between text-[11px] text-[#625B54] dark:text-white/55">
            <span>{t.usernameLabel}</span>
            <span dir="ltr" className="font-mono font-medium text-[#1A1715] dark:text-white">
              {username}
            </span>
          </div>
          <div
            dir="ltr"
            className="rounded-xl border border-[#B45309]/30 bg-[#FEF3C7] px-3 py-3.5 text-center font-mono text-sm sm:text-base font-semibold tracking-[0.12em] text-[#92400E] select-all shadow-sm dark:border-[#facc15]/35 dark:bg-black/60 dark:text-[#fef08a] dark:shadow-[0_0_24px_rgba(250,204,21,0.14)]"
          >
            {recoveryKey}
          </div>
          <p className="text-[11px] text-[#92400E] dark:text-amber-300/85 leading-relaxed">
            {t.signupKeyWarning}
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleCopy}
              className="tactile-btn-sm min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#1A1715]/15 bg-[#FFFDF9] px-3 text-xs font-medium text-[#1A1715] hover:bg-[#F1ECE1] dark:border-white/15 dark:bg-white/[0.07] dark:text-white dark:hover:bg-white/[0.14] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] dark:focus-visible:ring-[#facc15]"
            >
              {copied ? (
                <Check key="copied" className="tactile-icon-pop h-3.5 w-3.5 text-emerald-700 dark:text-emerald-300" />
              ) : (
                <Copy key="copy" className="h-3.5 w-3.5" />
              )}
              <span>{copied ? t.keyCopied : t.copyKey}</span>
            </button>
            <button
              type="button"
              onClick={() => downloadRecoveryKeyBackup(username, recoveryKey)}
              className="tactile-btn-sm min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#B45309]/30 bg-[#FEF3C7] px-3 text-xs font-medium text-[#92400E] hover:bg-[#FDE68A]/80 dark:border-[#facc15]/35 dark:bg-[#facc15]/15 dark:text-[#fef08a] dark:hover:bg-[#facc15]/25 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] dark:focus-visible:ring-[#facc15]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{t.downloadBackupTxt}</span>
            </button>
          </div>
        </div>

        {/* Optional quick email link */}
        {accountPassword && (
          <form
            onSubmit={handleLinkEmail}
            className="mt-4 rounded-2xl border border-[#1A1715]/10 bg-[#F1ECE1]/60 p-3.5 space-y-2 dark:border-white/10 dark:bg-white/[0.03]"
          >
            <label
              htmlFor="signup-optional-email"
              className="flex items-center gap-1.5 text-[11px] font-medium text-[#625B54] dark:text-white/70"
            >
              <Mail className="h-3.5 w-3.5 text-[#8A8177] dark:text-white/55" />
              <span>{t.optionalLinkEmailLabel}</span>
            </label>
            {emailSaved ? (
              <p className="text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                <Check className="tactile-icon-pop h-3.5 w-3.5 shrink-0" />
                <span>{t.emailLinkedConfirm}</span>
              </p>
            ) : (
              <>
                <div className="flex gap-2">
                  <input
                    id="signup-optional-email"
                    type="email"
                    dir="ltr"
                    maxLength={120}
                    autoComplete="email"
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    placeholder={t.optionalLinkEmailPlaceholder}
                    className="auth-autofill-transparent flex-1 min-h-[40px] rounded-xl border border-[#1A1715]/15 bg-[#FFFDF9] px-3 text-xs text-[#1A1715] placeholder:text-[#8A8177] focus:border-[#B45309] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] dark:border-white/15 dark:bg-black/30 dark:text-white dark:placeholder:text-white/30 dark:focus:border-[#facc15]/60 dark:focus-visible:ring-[#facc15]"
                  />
                  <button
                    type="submit"
                    disabled={emailBusy || !emailInput.trim()}
                    className="tactile-btn-sm min-h-[40px] shrink-0 rounded-xl border border-[#1A1715]/15 bg-[#FFFDF9] px-3 text-xs font-medium text-[#1A1715] hover:bg-[#E7DFCE] dark:border-white/15 dark:bg-white/[0.08] dark:text-white dark:hover:bg-white/[0.15] disabled:opacity-40 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] dark:focus-visible:ring-[#facc15]"
                  >
                    {emailBusy ? '...' : t.linkEmailNowButton}
                  </button>
                </div>
                {emailError && (
                  <p className="text-[11px] text-rose-700 dark:text-rose-300" role="alert">
                    {emailError}
                  </p>
                )}
              </>
            )}
          </form>
        )}

        <button
          type="button"
          onClick={onContinue}
          className="tactile-btn mt-4 w-full min-h-[46px] rounded-full bg-gradient-to-r from-[#fef08a] via-[#facc15] to-[#f59e0b] px-4 text-sm font-bold text-[#1A1715] dark:text-[#111] shadow-[0_8px_28px_rgba(180,83,9,0.22)] dark:shadow-[0_8px_28px_rgba(250,204,21,0.3)] hover:brightness-105 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] dark:focus-visible:ring-[#facc15]"
        >
          {t.savedKeyEnterApp}
        </button>
      </div>
    </div>,
    document.body
  );
}
