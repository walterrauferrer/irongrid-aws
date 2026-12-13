import type { ClientMessage, ServerMessage } from '@irongrid/shared';
import type { AuthSession } from '../auth';

export class GameWsClient {
  private ws: WebSocket | null = null;
  private pingTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private session: AuthSession | null = null;
  private intentionalClose = false;
  private reconnectAttempt = 0;

  private readonly onMessage: (msg: ServerMessage) => void;
  private readonly onStatus: (connected: boolean) => void;

  constructor(
    onMessage: (msg: ServerMessage) => void,
    onStatus: (connected: boolean) => void
  ) {
    this.onMessage = onMessage;
    this.onStatus = onStatus;
  }

  public connect(session: AuthSession): void {
    this.session = session;
    this.intentionalClose = false;
    this.reconnectAttempt = 0;
    this.openSocket();
  }

  private openSocket(): void {
    if (!this.session) return;
    this.cleanupSocketOnly();

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const params = new URLSearchParams();
    if (this.session.idToken) {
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
      this.reconnectAttempt = 0;
      this.onStatus(true);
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
      // onclose will handle cleanup and auto-reconnect
    };

    ws.onclose = (ev) => {
      this.onStatus(false);
      if (this.pingTimer !== null) {
        clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
      if (ev.code === 4001 || ev.code === 4008) {
        this.intentionalClose = true;
      }
      if (!this.intentionalClose && this.session) {
        const delayMs = Math.min(5000, 750 * Math.pow(1.6, this.reconnectAttempt));
        this.reconnectAttempt++;
        this.reconnectTimer = window.setTimeout(() => this.openSocket(), delayMs);
      }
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
    this.cleanupSocketOnly();
  }
}
