import { Component, ErrorInfo, ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Register global Google Maps auth/quota handlers before React mounts
declare global {
  interface Window {
    gm_authFailure?: () => void;
  }
}

window.gm_authFailure = () => {
  window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
};

const originalConsoleError = console.error;
console.error = (...args: unknown[]) => {
  originalConsoleError.apply(console, args);
  const message = args.map((item) => String(item)).join(' ');
  if (message.includes('OverQuotaMapError') || message.includes('QuotaExceededError')) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }
};

class AppErrorBoundary extends Component<{ children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null };

  static getDerivedStateFromError(err: Error) {
    return { error: err?.message || 'An unexpected rendering error occurred.' };
  }

  componentDidCatch(err: Error, info: ErrorInfo) {
    console.error('[Discover Rwanda] Uncaught UI error:', err, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="w-full h-full flex items-center justify-center bg-[#081016] text-slate-100 p-6">
          <div className="max-w-md w-full rounded-xl border border-white/15 bg-[#0f1a24] p-6 text-center shadow-2xl">
            <h1 className="font-display text-2xl font-bold text-white mb-2">Discover Rwanda</h1>
            <p className="text-xs text-slate-300 leading-relaxed mb-4">{this.state.error}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-5 py-2 rounded-lg bg-emerald-400 text-slate-950 font-semibold text-xs hover:bg-emerald-300 cursor-pointer"
            >
              Reload App
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>
);
