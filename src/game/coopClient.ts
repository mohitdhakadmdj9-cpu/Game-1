import { CoopClientMessage, CoopServerMessage, CoopSessionInfo } from './coopTypes';

export type CoopConnectionStatus = 'disconnected' | 'connecting' | 'connected';

export interface CoopClientCallbacks {
  onStatusChange?: (status: CoopConnectionStatus) => void;
  onMessage: (msg: CoopServerMessage) => void;
}

export class CoopClient {
  private ws: WebSocket | null = null;
  private status: CoopConnectionStatus = 'disconnected';
  private callbacks: CoopClientCallbacks;
  private session: CoopSessionInfo | null = null;
  private queue: CoopClientMessage[] = [];
  private reconnectTimer: number | null = null;
  private reconnectAttempts = 0;
  private manualClose = false;

  constructor(callbacks: CoopClientCallbacks) {
    this.callbacks = callbacks;
  }

  public getSession(): CoopSessionInfo | null {
    return this.session;
  }

  public connect(): void {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return;
    this.manualClose = false;
    this.setStatus('connecting');
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws/coop`);
    this.ws = ws;

    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.reconnectAttempts = 0;
      this.setStatus('connected');
      if (this.session) {
        this.rawSend({
          type: 'room:reconnect',
          code: this.session.code,
          playerId: this.session.playerId,
          sessionToken: this.session.sessionToken,
        });
      }
      for (const m of this.queue.splice(0, this.queue.length)) this.rawSend(m);
    };

    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      try {
        const msg = JSON.parse(String(ev.data)) as CoopServerMessage;
        if (msg.type === 'room:joined') this.session = msg.session;
        else if (msg.type === 'room:left') this.session = null;
        this.callbacks.onMessage(msg);
      } catch {
        // ignore malformed packet
      }
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.setStatus('disconnected');
      if (!this.manualClose && this.session && this.reconnectAttempts < 5) {
        const delay = Math.min(4000, 450 * Math.pow(1.6, this.reconnectAttempts++));
        this.reconnectTimer = window.setTimeout(() => {
          this.reconnectTimer = null;
          this.connect();
        }, delay);
      }
    };

    ws.onerror = () => {};
  }

  public send(msg: CoopClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.rawSend(msg);
      return;
    }
    if (msg.type !== 'player:state' && msg.type !== 'enemy:sync' && this.queue.length < 16) {
      this.queue.push(msg);
    }
    if (!this.ws && !this.manualClose) this.connect();
  }

  private rawSend(msg: CoopClientMessage): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(JSON.stringify(msg));
    } catch {
      // ignore send error
    }
  }

  public disconnect(): void {
    this.manualClose = true;
    this.session = null;
    this.queue.length = 0;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.setStatus('disconnected');
  }

  private setStatus(status: CoopConnectionStatus): void {
    if (this.status === status) return;
    this.status = status;
    this.callbacks.onStatusChange?.(status);
  }
}
