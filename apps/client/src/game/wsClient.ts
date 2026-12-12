import type { ClientMessage, ServerMessage } from '@irongrid/shared';
import type { AuthSession } from '../auth';

export class GameWsClient {
  private ws: WebSocket | null = null;
  private pingTimer: number | null = null;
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
    this.disconnect();
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const params = new URLSearchParams();
    if (session.idToken) {
      params.set('token', session.idToken);
    } else {
      params.set('email', session.email);
      params.set('callsign', session.callsign);
    }
    const url = `${proto}//${window.location.host}/ws?${params.toString()}`;
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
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

    ws.onclose = () => {
      this.onStatus(false);
      if (this.pingTimer !== null) {
        clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
    };
  }

  public send(msg: ClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  public disconnect(): void {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }
}
