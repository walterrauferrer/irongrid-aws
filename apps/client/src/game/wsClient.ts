import type { ClientMessage, ServerMessage } from '@irongrid/shared';
import type { AuthSession } from '../auth';
import { reportClientError } from './errorTelemetry';

export type WsConnectionPhase =
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'offline'
  | 'duplicate_session'
  | 'rate_limited'
  | 'auth_failed';

export interface WsConnectionInfo {
  connected: boolean;
  phase: WsConnectionPhase;
  attempt: number;
  closeCode?: number;
}

export class GameWsClient {
  private ws: WebSocket | null = null;
  private pingTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private session: AuthSession | null = null;
  private intentionalClose = false;
  private everConnected = false;
  private reconnectAttempt = 0;

  private readonly onMessage: (msg: ServerMessage) => void;
  private readonly onStatus: (info: WsConnectionInfo) => void;
  private readonly refreshSession?: () => Promise<AuthSession | null>;
  private refreshingToken = false;

  private readonly handleOnline = (): void => {
    if (this.session && !this.intentionalClose && (!this.ws || this.ws.readyState !== WebSocket.OPEN)) {
      this.reconnectAttempt = 0;
      this.openSocketWithFreshToken(true);
    }
  };

  private readonly handleOffline = (): void => {
    this.onStatus({ connected: false, phase: 'offline', attempt: this.reconnectAttempt });
  };

  private readonly handleVisibility = (): void => {
    if (
      typeof document !== 'undefined' &&
      document.visibilityState === 'visible' &&
      this.session &&
      !this.intentionalClose &&
      (!this.ws || this.ws.readyState === WebSocket.CLOSED || this.ws.readyState === WebSocket.CLOSING)
    ) {
      this.reconnectAttempt = 0;
      this.openSocketWithFreshToken(true);
    }
  };

  constructor(
    onMessage: (msg: ServerMessage) => void,
    onStatus: (info: WsConnectionInfo) => void,
    refreshSession?: () => Promise<AuthSession | null>
  ) {
    this.onMessage = onMessage;
    this.onStatus = onStatus;
    this.refreshSession = refreshSession;
    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.handleOnline);
      window.addEventListener('offline', this.handleOffline);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibility);
    }
  }

  public connect(session: AuthSession): void {
    this.session = session;
    this.intentionalClose = false;
    this.everConnected = false;
    this.reconnectAttempt = 0;
    this.openSocket();
  }

  public retryNow(updatedSession?: AuthSession): void {
    if (updatedSession) {
      this.session = updatedSession;
    }
    if (!this.session) return;
    this.intentionalClose = false;
    this.reconnectAttempt = 0;
    this.openSocketWithFreshToken(!updatedSession);
  }

  private openSocketWithFreshToken(tryRefresh: boolean): void {
    if (!this.session || this.intentionalClose) return;
    if (tryRefresh && this.session.mode === 'cognito' && this.refreshSession && !this.refreshingToken) {
      this.refreshingToken = true;
      void this.refreshSession()
        .then((fresh) => {
          if (fresh && fresh.idToken && this.session && !this.intentionalClose) {
            this.session = fresh;
          }
        })
        .catch(() => {
          // Proceed with current session; if truly expired, reconnect loop will surface auth_failed
        })
        .finally(() => {
          this.refreshingToken = false;
          if (this.session && !this.intentionalClose) {
            this.openSocket();
          }
        });
      return;
    }
    this.openSocket();
  }

  private openSocket(): void {
    if (!this.session) return;
    this.cleanupSocketOnly();

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      this.onStatus({ connected: false, phase: 'offline', attempt: this.reconnectAttempt });
      return;
    }

    this.onStatus({
      connected: false,
      phase: this.reconnectAttempt > 0 ? 'reconnecting' : 'connecting',
      attempt: this.reconnectAttempt,
    });

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const params = new URLSearchParams();
    if (this.session.mode === 'guest') {
      params.set('guest', '1');
      params.set('callsign', this.session.callsign);
    } else if (this.session.idToken) {
      params.set('token', this.session.idToken);
    } else {
      params.set('email', this.session.email);
      params.set('callsign', this.session.callsign);
    }

    // In local Vite dev (:5173), connect directly to local game-server (:8080)
    // to bypass Windows Vite WS proxy ECONNABORTED drops; in AWS use same-origin CloudFront /ws!
    const host =
      window.location.port === '5173'
        ? `${window.location.hostname}:8080`
        : window.location.host;
    const url = `${proto}//${host}/ws?${params.toString()}`;

    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      this.everConnected = true;
      this.reconnectAttempt = 0;
      this.onStatus({ connected: true, phase: 'connected', attempt: 0 });
      this.send({ type: 'list_rooms' });
      this.pingTimer = window.setInterval(() => {
        this.send({ type: 'ping', clientTime: performance.now() });
      }, 2000);
    };

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as ServerMessage;
        this.onMessage(msg);
      } catch {
        // Ignore malformed messages
      }
    };

    ws.onerror = () => {
      // onclose handles state transitions and auto-reconnect
    };

    ws.onclose = (ev) => {
      if (this.pingTimer !== null) {
        clearInterval(this.pingTimer);
        this.pingTimer = null;
      }

      if (ev.code === 4001) {
        this.intentionalClose = true;
        this.onStatus({ connected: false, phase: 'duplicate_session', attempt: 0, closeCode: 4001 });
        return;
      }

      if (ev.code === 4008) {
        this.intentionalClose = true;
        reportClientError('ws_disconnect', 'WebSocket rate limit exceeded (4008)', { code: 4008 });
        this.onStatus({ connected: false, phase: 'rate_limited', attempt: 0, closeCode: 4008 });
        return;
      }

      if (this.intentionalClose || !this.session) {
        this.onStatus({ connected: false, phase: 'reconnecting', attempt: 0, closeCode: ev.code });
        return;
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        this.onStatus({ connected: false, phase: 'offline', attempt: this.reconnectAttempt, closeCode: ev.code });
        return;
      }

      // If Cognito auth repeatedly fails before ever connecting, signal auth_failed so UI can refresh token
      if (!this.everConnected && this.session.mode === 'cognito' && this.reconnectAttempt >= 2) {
        reportClientError('ws_disconnect', 'WS failed to connect after Cognito retries', {
          code: ev.code,
          attempts: this.reconnectAttempt,
        });
        this.onStatus({
          connected: false,
          phase: 'auth_failed',
          attempt: this.reconnectAttempt,
          closeCode: ev.code,
        });
        return;
      }

      this.reconnectAttempt++;
      if (this.reconnectAttempt === 3) {
        reportClientError('ws_disconnect', `WebSocket dropped (code ${ev.code}) after 3 reconnect tries`, {
          code: ev.code,
        });
      }
      this.onStatus({
        connected: false,
        phase: 'reconnecting',
        attempt: this.reconnectAttempt,
        closeCode: ev.code,
      });

      const delayMs = Math.min(5000, 750 * Math.pow(1.6, this.reconnectAttempt - 1));
      this.reconnectTimer = window.setTimeout(() => this.openSocketWithFreshToken(true), delayMs);
    };
  }

  public send(msg: ClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  private cleanupSocketOnly(): void {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.onopen = null;
      this.ws.onmessage = null;
      this.ws.onerror = null;
      this.ws.onclose = null;
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }

  public disconnect(): void {
    this.intentionalClose = true;
    this.session = null;
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.handleOnline);
      window.removeEventListener('offline', this.handleOffline);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibility);
    }
    this.cleanupSocketOnly();
  }
}
