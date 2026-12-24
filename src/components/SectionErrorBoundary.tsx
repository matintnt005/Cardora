import { Component, type ErrorInfo, type ReactNode } from 'react';
import { RefreshCw, WifiOff } from 'lucide-react';
import type { Lang } from '../types/vocab';

interface SectionErrorBoundaryProps {
  lang: Lang;
  children: ReactNode;
  variant?: 'inline' | 'modal';
  onDismiss?: () => void;
}

interface SectionErrorBoundaryState {
  hasError: boolean;
  retryKey: number;
}

export class SectionErrorBoundary extends Component<
  SectionErrorBoundaryProps,
  SectionErrorBoundaryState
> {
  state: SectionErrorBoundaryState = {
    hasError: false,
    retryKey: 0,
  };

  static getDerivedStateFromError(): Partial<SectionErrorBoundaryState> {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Gracefully handled by fallback UI so offline/chunk failures never break the study screen
  }

  private handleRetry = () => {
    this.setState((prev) => ({
      hasError: false,
      retryKey: prev.retryKey + 1,
    }));
  };

  render() {
    if (this.state.hasError) {
      const isFa = this.props.lang === 'fa';
      const title = isFa
        ? 'بارگذاری این بخش ناموفق بود'
        : 'Could not load this section';
      const description = isFa
        ? 'ممکن است اتصال اینترنت قطع شده باشد یا نسخه جدیدی منتشر شده باشد. دوباره تلاش کنید.'
        : 'This can happen while offline or after an update. Tap Retry to try again.';
      const retryLabel = isFa ? 'تلاش مجدد' : 'Retry';
      const closeLabel = isFa ? 'بستن' : 'Close';

      const card = (
        <div
          dir={isFa ? 'rtl' : 'ltr'}
          className="liquid-glass mx-auto flex max-w-md flex-col items-center gap-3 rounded-2xl border border-[#1A1715]/12 bg-[#FFFDF9]/96 px-5 py-6 text-center text-[#1A1715] shadow-xl dark:border-white/12 dark:bg-[#080a11]/94 dark:text-white"
        >
          <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[#FEF3C7] text-[#B45309] dark:bg-[#fde047]/15 dark:text-[#fde047]">
            <WifiOff className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-[#1A1715] dark:text-white">
              {title}
            </h3>
            <p className="text-xs leading-relaxed text-[#625B54] dark:text-white/65">
              {description}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={this.handleRetry}
              className="tactile-btn-sm inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#fef08a] via-[#facc15] to-[#f59e0b] px-4 py-2 text-xs font-bold text-[#1A1715] hover:brightness-105 cursor-pointer dark:text-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] dark:focus-visible:ring-[#facc15]"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{retryLabel}</span>
            </button>
            {this.props.onDismiss && (
              <button
                type="button"
                onClick={this.props.onDismiss}
                className="tactile-btn-sm rounded-full border border-[#1A1715]/15 bg-[#FFFDF9] px-4 py-2 text-xs font-medium text-[#625B54] hover:bg-[#F1ECE1] cursor-pointer dark:border-white/15 dark:bg-white/[0.04] dark:text-white/75 dark:hover:bg-white/[0.1]"
              >
                {closeLabel}
              </button>
            )}
          </div>
        </div>
      );

      if (this.props.variant === 'modal') {
        return (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[70] flex items-center justify-center bg-[#1A1715]/45 px-4 backdrop-blur-sm dark:bg-black/75"
          >
            {card}
          </div>
        );
      }

      return <div className="mx-auto max-w-6xl px-4 py-6">{card}</div>;
    }

    return <div key={this.state.retryKey}>{this.props.children}</div>;
  }
}
