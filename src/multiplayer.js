export class MultiplayerConnection {
  constructor(initialMessage, onMessage, onClose) {
    this.onMessage = onMessage;
    this.onClose = onClose;
    this.intentionalClose = false;
    this.offset = 0;
    this.bestRoundTrip = Infinity;
    const url = new URL('/ws', window.location.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    this.socket = new WebSocket(url);
    this.timeout = setTimeout(() => {
      if (this.socket.readyState === WebSocket.CONNECTING) this.socket.close();
    }, 10000);
    this.socket.addEventListener('open', () => {
      clearTimeout(this.timeout);
      this.send(initialMessage);
      this.ping();
      this.pingTimer = setInterval(() => this.ping(), 10000);
    });
    this.socket.addEventListener('message', event => {
      let message;
      try {
        message = JSON.parse(event.data);
      } catch {
        this.onMessage({ type: 'error', message: 'The server sent an invalid response.' });
        this.socket.close(1002, 'Invalid server response');
        return;
      }
      if (message.type === 'pong' && Number.isFinite(message.sentAt) && Number.isFinite(message.serverNow)) {
        const received = Date.now();
        const roundTrip = received - message.sentAt;
        if (roundTrip >= 0 && roundTrip < this.bestRoundTrip) {
          this.bestRoundTrip = roundTrip;
          this.offset = message.serverNow - (message.sentAt + received) / 2;
          this.onMessage({ type: 'clock' });
        }
      } else {
        if (message.type === 'joined' && this.bestRoundTrip === Infinity) this.offset = message.serverNow - Date.now();
        this.onMessage(message);
      }
    });
    this.socket.addEventListener('close', event => {
      clearTimeout(this.timeout);
      clearInterval(this.pingTimer);
      this.onClose(this.intentionalClose, event.reason);
    });
    this.socket.addEventListener('error', () => {
      // The close event provides a single, user-visible connection failure.
    });
  }

  ping() {
    this.send({ type: 'ping', sentAt: Date.now() });
  }

  send(message) {
    if (this.socket.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify(message));
    return true;
  }

  serverNow() {
    return Date.now() + this.offset;
  }

  close() {
    this.intentionalClose = true;
    clearTimeout(this.timeout);
    clearInterval(this.pingTimer);
    this.socket.close();
  }
}
