export type ClientErrorKind =
  | 'react_crash'
  | 'webgl_lost'
  | 'js_error'
  | 'unhandled_promise'
  | 'ws_disconnect'
  | 'api_error'
  | 'chaos_test';

const sentTimestamps: number[] = [];
const MAX_PER_MINUTE = 5;

function canSendReport(): boolean {
  const now = Date.now();
  while (sentTimestamps.length > 0 && now - sentTimestamps[0] > 60_000) {
    sentTimestamps.shift();
  }
  if (sentTimestamps.length >= MAX_PER_MINUTE) return false;
  sentTimestamps.push(now);
  return true;
}

/**
 * Sends sanitized, rate-limited client error telemetry to AWS CloudWatch via POST /api/client-error.
 * Never blocks gameplay or throws; falls back silently in offline mode.
 */
export function reportClientError(
  kind: ClientErrorKind,
  message: string,
  meta?: Record<string, string | number | boolean | undefined>
): void {
  if (!canSendReport()) return;
  try {
    const payload = JSON.stringify({
      kind,
      message: String(message || 'Unknown error').slice(0, 320),
      path: window.location.pathname.slice(0, 80),
      online: navigator.onLine,
      viewport: `${window.innerWidth}x${window.innerHeight}`,
      meta: meta ?? {},
    });

    if (navigator.sendBeacon) {
      const blob = new Blob([payload], { type: 'application/json' });
      navigator.sendBeacon('/api/client-error', blob);
    } else {
      void fetch('/api/client-error', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
        keepalive: true,
      }).catch(() => {});
    }
  } catch {
    // Telemetry must never crash the game
  }
}

let handlersInstalled = false;

export function installGlobalErrorHandlers(): void {
  if (handlersInstalled || typeof window === 'undefined') return;
  handlersInstalled = true;

  window.addEventListener('error', (ev) => {
    const msg = ev.error instanceof Error ? ev.error.message : ev.message || 'Runtime JS error';
    reportClientError('js_error', msg, {
      file: ev.filename ? ev.filename.split('/').pop() : undefined,
      line: ev.lineno || undefined,
    });
  });

  window.addEventListener('unhandledrejection', (ev) => {
    const reason =
      ev.reason instanceof Error ? ev.reason.message : String(ev.reason || 'Unhandled promise rejection');
    reportClientError('unhandled_promise', reason);
  });
}
