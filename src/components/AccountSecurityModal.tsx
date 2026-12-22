import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Copy,
  Download,
  KeyRound,
  Lock,
  Mail,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { Lang } from '../types/vocab';
import { translations } from '../lib/i18n';
import {
  ApiAuthError,
  changeAccountPassword,
  downloadRecoveryKeyBackup,
  regenerateRecoveryKey,
  updateAccountEmail,
} from '../lib/api';

type SecurityTab = 'key' | 'email' | 'password';

interface AccountSecurityModalProps {
  open: boolean;
  onClose: () => void;
  lang: Lang;
  username: string;
  email: string | null;
  hasRecoveryKey: boolean;
  onEmailUpdated: (email: string | null) => void;
  onRecoveryKeyGenerated: () => void;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function AccountSecurityModal({
  open,
  onClose,
  lang,
  username,
  email,
  hasRecoveryKey,
  onEmailUpdated,
  onRecoveryKeyGenerated,
}: AccountSecurityModalProps) {
  const t = translations[lang];
  const isFa = lang === 'fa';

  const [tab, setTab] = useState<SecurityTab>('key');

  // Recovery Key tab state
  const [keyPassword, setKeyPassword] = useState('');
  const [generatedKey, setGeneratedKey] = useState<string | null>(null);
  const [keyCopied, setKeyCopied] = useState(false);
  const [keyBusy, setKeyBusy] = useState(false);
  const [keyError, setKeyError] = useState<string | null>(null);

  // Email tab state
  const [emailInput, setEmailInput] = useState(email || '');
  const [emailPassword, setEmailPassword] = useState('');
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [emailSuccess, setEmailSuccess] = useState<string | null>(null);

  // Password tab state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passBusy, setPassBusy] = useState(false);
  const [passError, setPassError] = useState<string | null>(null);
  const [passSuccess, setPassSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setEmailInput(email || '');
    setKeyError(null);
    setEmailError(null);
    setEmailSuccess(null);
    setPassError(null);
    setPassSuccess(null);
    setKeyPassword('');
    setEmailPassword('');
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setGeneratedKey(null);
    setKeyCopied(false);
  }, [open, email]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;

  const mapError = (err: unknown): string => {
    if (err instanceof ApiAuthError) {
      if (err.code === 'auth/wrong-password') return t.wrongCurrentPasswordErr;
      if (err.code === 'auth/invalid-email') return t.invalidEmailErr;
      if (err.code === 'auth/email-already-taken') return t.emailAlreadyTakenErr;
      if (err.code === 'auth/weak-password') return t.weakNewPasswordErr;
      if (err.code === 'auth/too-many-requests') return t.tooManyAttemptsErr;
    }
    return t.genericRecoveryErr;
  };

  const handleGenerateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (keyBusy) return;
    if (!keyPassword) {
      setKeyError(t.wrongCurrentPasswordErr);
      return;
    }
    setKeyBusy(true);
    setKeyError(null);
    setKeyCopied(false);
    try {
      const res = await regenerateRecoveryKey(keyPassword);
      setGeneratedKey(res.recoveryKey);
      setKeyPassword('');
      onRecoveryKeyGenerated();
    } catch (err) {
      setKeyError(mapError(err));
    } finally {
      setKeyBusy(false);
    }
  };

  const handleCopyKey = async () => {
    if (!generatedKey) return;
    try {
      await navigator.clipboard.writeText(generatedKey);
      setKeyCopied(true);
      setTimeout(() => setKeyCopied(false), 2000);
    } catch {
      // Clipboard fallback ignored if blocked by browser policy
    }
  };

  const handleSaveEmail = async (e: React.FormEvent, clearEmail = false) => {
    e.preventDefault();
    if (emailBusy) return;
    const trimmed = clearEmail ? '' : emailInput.trim();
    if (!clearEmail && trimmed && (trimmed.length > 120 || !EMAIL_REGEX.test(trimmed))) {
      setEmailError(t.invalidEmailErr);
      return;
    }
    if (!emailPassword) {
      setEmailError(t.wrongCurrentPasswordErr);
      return;
    }
    setEmailBusy(true);
    setEmailError(null);
    setEmailSuccess(null);
    try {
      const res = await updateAccountEmail(emailPassword, trimmed);
      onEmailUpdated(res.email);
      setEmailInput(res.email || '');
      setEmailPassword('');
      setEmailSuccess(res.email ? t.emailSavedMsg : t.emailRemovedMsg);
    } catch (err) {
      setEmailError(mapError(err));
    } finally {
      setEmailBusy(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (passBusy) return;
    if (!currentPassword) {
      setPassError(t.wrongCurrentPasswordErr);
      return;
    }
    if (newPassword.length < 6 || newPassword.length > 128) {
      setPassError(t.weakNewPasswordErr);
      return;
    }
    if (newPassword !== confirmPassword) {
      setPassError(t.passwordMismatchErr);
      return;
    }
    setPassBusy(true);
    setPassError(null);
    setPassSuccess(null);
    try {
      await changeAccountPassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPassSuccess(t.passwordChangedMsg);
    } catch (err) {
      setPassError(mapError(err));
    } finally {
      setPassBusy(false);
    }
  };

  const inputClass =
    'auth-autofill-transparent w-full min-h-[44px] rounded-xl border border-[#1A1715]/15 bg-[#F1ECE1]/60 px-3.5 text-sm text-[#1A1715] placeholder:text-[#8A8177] transition-colors focus:border-[#B45309] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] dark:border-white/15 dark:bg-white/[0.04] dark:text-white dark:placeholder:text-white/30 dark:focus:border-[#facc15]/60 dark:focus-visible:ring-[#facc15]';

  return createPortal(
    <div
      dir={isFa ? 'rtl' : 'ltr'}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-[#1A1715]/45 dark:bg-black/75 backdrop-blur-md p-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="account-security-title"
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

        {/* Header */}
        <div className="pe-10">
          <div className="inline-flex items-center gap-2 text-[#B45309] dark:text-[#fde047] mb-1.5">
            {hasRecoveryKey ? (
              <ShieldCheck className="h-4.5 w-4.5" />
            ) : (
              <ShieldAlert className="h-4.5 w-4.5 text-[#D97706] dark:text-amber-400" />
            )}
            <h2
              id="account-security-title"
              className="text-lg font-semibold tracking-tight text-[#1A1715] dark:text-white"
            >
              {t.securitySettingsTitle}
            </h2>
          </div>
          <p className="text-xs text-[#625B54] dark:text-white/55 leading-relaxed">{t.securitySettingsSub}</p>
        </div>

        {/* Account Summary */}
        <div className="mt-4 rounded-2xl border border-[#1A1715]/10 bg-[#F1ECE1]/60 p-3.5 space-y-2 text-xs dark:border-white/10 dark:bg-white/[0.03]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#625B54] dark:text-white/50">{t.usernameLabel}</span>
            <span dir="ltr" className="font-mono font-medium text-[#1A1715] dark:text-white truncate">
              {username}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#625B54] dark:text-white/50">{t.emailLinkedLabel}</span>
            <span
              dir="ltr"
              className={`truncate ${email ? 'text-[#1A1715]/90 dark:text-white/90 font-mono' : 'text-[#8A8177] dark:text-white/35'}`}
            >
              {email || t.emailNotLinkedLabel}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#625B54] dark:text-white/50">{t.recoveryKeyLabel}</span>
            <span
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium ${
                hasRecoveryKey
                  ? 'border border-emerald-600/25 bg-emerald-500/10 text-emerald-800 dark:border-emerald-400/25 dark:bg-emerald-400/10 dark:text-emerald-300'
                  : 'border border-[#B45309]/25 bg-[#FEF3C7] text-[#92400E] dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-300'
              }`}
            >
              {hasRecoveryKey ? t.securityStatusProtected : t.securityStatusMissing}
            </span>
          </div>
        </div>

        {/* 3 Recessed Smoked-Glass Tabs */}
        <div
          role="tablist"
          className="mt-4 grid grid-cols-3 gap-1 rounded-xl border border-[#1A1715]/12 bg-[#F1ECE1]/70 p-1 dark:border-white/15 dark:bg-white/[0.03]"
        >
          {(
            [
              { id: 'key', label: t.securityTabKey, Icon: KeyRound },
              { id: 'email', label: t.securityTabEmail, Icon: Mail },
              { id: 'password', label: t.securityTabPassword, Icon: Lock },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => setTab(id)}
                className={`tactile-btn-sm min-h-[40px] flex flex-col sm:flex-row items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] leading-tight cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] dark:focus-visible:ring-[#facc15] ${
                  active
                    ? 'bg-[#1A1715] text-[#FFFDF9] font-semibold shadow-sm dark:bg-white dark:text-black'
                    : 'text-[#625B54] hover:text-[#1A1715] hover:bg-[#1A1715]/[0.05] dark:text-white/65 dark:hover:text-white dark:hover:bg-white/[0.05]'
                }`}
              >
                <Icon className="tactile-icon-shift h-3.5 w-3.5 shrink-0" />
                <span className="text-center line-clamp-1">{label}</span>
              </button>
            );
          })}
        </div>

        {/* Tab 1: Recovery Key */}
        {tab === 'key' && (
          <div className="mt-4 space-y-3.5">
            <p className="text-xs text-[#625B54] dark:text-white/65 leading-relaxed">{t.recoveryKeyHint}</p>

            {generatedKey ? (
              <div className="rounded-2xl border border-[#B45309]/30 bg-gradient-to-b from-[#FEF3C7]/85 to-[#FEF3C7]/35 p-4 space-y-3 dark:border-[#facc15]/40 dark:from-[#fef08a]/[0.08] dark:to-[#f59e0b]/[0.03]">
                <p className="text-[11px] text-[#92400E] dark:text-[#fef08a]/90 leading-relaxed">
                  {t.recoveryKeyShownOnce}
                </p>
                <div
                  dir="ltr"
                  className="rounded-xl border border-[#B45309]/30 bg-[#FEF3C7] px-3 py-3 text-center font-mono text-sm sm:text-base font-semibold tracking-[0.12em] text-[#92400E] select-all shadow-sm dark:border-[#facc15]/30 dark:bg-black/50 dark:text-[#fef08a] dark:shadow-[0_0_24px_rgba(250,204,21,0.12)]"
                >
                  {generatedKey}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={handleCopyKey}
                    className="tactile-btn-sm min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#1A1715]/15 bg-[#FFFDF9] px-3 text-xs font-medium text-[#1A1715] hover:bg-[#F1ECE1] dark:border-white/15 dark:bg-white/[0.07] dark:text-white dark:hover:bg-white/[0.14] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] dark:focus-visible:ring-[#facc15]"
                  >
                    {keyCopied ? (
                      <Check key="copied" className="tactile-icon-pop h-3.5 w-3.5 text-emerald-700 dark:text-emerald-300" />
                    ) : (
                      <Copy key="copy" className="h-3.5 w-3.5" />
                    )}
                    <span>{keyCopied ? t.keyCopied : t.copyKey}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadRecoveryKeyBackup(username, generatedKey)}
                    className="tactile-btn-sm min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#B45309]/30 bg-[#FEF3C7] px-3 text-xs font-medium text-[#92400E] hover:bg-[#FDE68A]/80 dark:border-[#facc15]/35 dark:bg-[#facc15]/15 dark:text-[#fef08a] dark:hover:bg-[#facc15]/25 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] dark:focus-visible:ring-[#facc15]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>{t.downloadBackupTxt}</span>
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleGenerateKey} className="space-y-3">
                {hasRecoveryKey && (
                  <p className="text-[11px] text-[#92400E] leading-relaxed rounded-xl border border-[#B45309]/25 bg-[#FEF3C7]/75 px-3 py-2 dark:text-amber-300/85 dark:border-amber-400/20 dark:bg-amber-400/[0.06]">
                    {t.recoveryKeyRegenWarning}
                  </p>
                )}
                <div className="space-y-1.5">
                  <label
                    htmlFor="sec-key-password"
                    className="block text-[11px] font-medium text-[#625B54] dark:text-white/70"
                  >
                    {t.currentPasswordLabel}
                  </label>
                  <input
                    id="sec-key-password"
                    type="password"
                    autoComplete="current-password"
                    dir="ltr"
                    value={keyPassword}
                    onChange={(e) => setKeyPassword(e.target.value)}
                    className={inputClass}
                    placeholder="••••••••"
                  />
                </div>
                {keyError && (
                  <p className="text-xs text-rose-700 dark:text-rose-300" role="alert">
                    {keyError}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={keyBusy}
                  className="tactile-btn w-full min-h-[44px] rounded-full bg-gradient-to-r from-[#fef08a] via-[#facc15] to-[#f59e0b] px-4 text-sm font-semibold text-[#1A1715] dark:text-[#111] shadow-[0_6px_24px_rgba(180,83,9,0.22)] dark:shadow-[0_6px_24px_rgba(250,204,21,0.28)] hover:brightness-105 disabled:opacity-50 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] dark:focus-visible:ring-[#facc15]"
                >
                  {keyBusy
                    ? '...'
                    : hasRecoveryKey
                    ? t.regenerateKeyButton
                    : t.generateKeyButton}
                </button>
              </form>
            )}
          </div>
        )}

        {/* Tab 2: Login Email (Optional) */}
        {tab === 'email' && (
          <form onSubmit={(e) => handleSaveEmail(e, false)} className="mt-4 space-y-3">
            <p className="text-xs text-[#625B54] dark:text-white/60 leading-relaxed">{t.accountEmailHint}</p>
            <div className="space-y-1.5">
              <label
                htmlFor="sec-email-input"
                className="block text-[11px] font-medium text-[#625B54] dark:text-white/70"
              >
                {t.optionalLinkEmailLabel}
              </label>
              <input
                id="sec-email-input"
                type="email"
                autoComplete="email"
                dir="ltr"
                maxLength={120}
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                className={inputClass}
                placeholder={t.optionalLinkEmailPlaceholder}
              />
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="sec-email-password"
                className="block text-[11px] font-medium text-[#625B54] dark:text-white/70"
              >
                {t.currentPasswordLabel}
              </label>
              <input
                id="sec-email-password"
                type="password"
                autoComplete="current-password"
                dir="ltr"
                value={emailPassword}
                onChange={(e) => setEmailPassword(e.target.value)}
                className={inputClass}
                placeholder="••••••••"
              />
            </div>
            {emailError && (
              <p className="text-xs text-rose-700 dark:text-rose-300" role="alert">
                {emailError}
              </p>
            )}
            {emailSuccess && (
              <p className="text-xs text-emerald-700 dark:text-emerald-300" role="status">
                {emailSuccess}
              </p>
            )}
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={emailBusy}
                className="tactile-btn flex-1 min-h-[44px] rounded-full bg-gradient-to-r from-[#fef08a] via-[#facc15] to-[#f59e0b] px-4 text-sm font-semibold text-[#1A1715] dark:text-[#111] shadow-[0_6px_24px_rgba(180,83,9,0.22)] dark:shadow-[0_6px_24px_rgba(250,204,21,0.28)] hover:brightness-105 disabled:opacity-50 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] dark:focus-visible:ring-[#facc15]"
              >
                {emailBusy ? '...' : t.saveEmailButton}
              </button>
              {email && (
                <button
                  type="button"
                  disabled={emailBusy}
                  onClick={(e) => handleSaveEmail(e, true)}
                  className="tactile-btn-sm min-h-[44px] rounded-full border border-[#1A1715]/15 bg-[#F1ECE1]/70 px-4 text-xs font-medium text-[#1A1715]/85 hover:bg-rose-500/12 hover:text-rose-700 hover:border-rose-500/35 dark:border-white/15 dark:bg-white/[0.05] dark:text-white/80 dark:hover:bg-rose-500/15 dark:hover:text-rose-200 dark:hover:border-rose-400/30 disabled:opacity-50 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] dark:focus-visible:ring-[#facc15]"
                >
                  {t.removeEmailButton}
                </button>
              )}
            </div>
          </form>
        )}

        {/* Tab 3: Change Password */}
        {tab === 'password' && (
          <form onSubmit={handleChangePassword} className="mt-4 space-y-3">
            <div className="space-y-1.5">
              <label
                htmlFor="sec-cur-pass"
                className="block text-[11px] font-medium text-[#625B54] dark:text-white/70"
              >
                {t.currentPasswordLabel}
              </label>
              <input
                id="sec-cur-pass"
                type="password"
                autoComplete="current-password"
                dir="ltr"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className={inputClass}
                placeholder="••••••••"
              />
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="sec-new-pass"
                className="block text-[11px] font-medium text-[#625B54] dark:text-white/70"
              >
                {t.newPasswordLabel}
              </label>
              <input
                id="sec-new-pass"
                type="password"
                autoComplete="new-password"
                dir="ltr"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className={inputClass}
                placeholder="••••••••"
              />
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="sec-conf-pass"
                className="block text-[11px] font-medium text-[#625B54] dark:text-white/70"
              >
                {t.confirmPasswordLabel}
              </label>
              <input
                id="sec-conf-pass"
                type="password"
                autoComplete="new-password"
                dir="ltr"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className={inputClass}
                placeholder="••••••••"
              />
            </div>
            {passError && (
              <p className="text-xs text-rose-700 dark:text-rose-300" role="alert">
                {passError}
              </p>
            )}
            {passSuccess && (
              <p className="text-xs text-emerald-700 dark:text-emerald-300" role="status">
                {passSuccess}
              </p>
            )}
            <button
              type="submit"
              disabled={passBusy}
              className="tactile-btn w-full min-h-[44px] rounded-full bg-gradient-to-r from-[#fef08a] via-[#facc15] to-[#f59e0b] px-4 text-sm font-semibold text-[#1A1715] dark:text-[#111] shadow-[0_6px_24px_rgba(180,83,9,0.22)] dark:shadow-[0_6px_24px_rgba(250,204,21,0.28)] hover:brightness-105 disabled:opacity-50 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] dark:focus-visible:ring-[#facc15]"
            >
              {passBusy ? '...' : t.changePasswordButton}
            </button>
          </form>
        )}
      </div>
    </div>,
    document.body
  );
}
