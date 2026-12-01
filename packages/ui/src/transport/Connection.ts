import type { Operation, Operations, ServerMessage, AuthLog } from '@app/shared';
export class Connection {
  socket?: WebSocket;
  private timer?: ReturnType<typeof setTimeout>;
  private stopped = false;
  private queue: Promise<unknown> = Promise.resolve();
  private pending = new Map<
    string,
    {
      resolve: (data: unknown) => void;
      reject: (error: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  constructor(
    private path: string,
    private status: (connected: boolean) => void,
    private changed: () => void,
    private logged: (entry: AuthLog) => void = () => {},
    private event: (message: ServerMessage) => void = () => {},
  ) {
    this.connect();
  }
  private connect() {
    const ws = new WebSocket(
      `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${this.path}`,
    );
    this.socket = ws;
    ws.onopen = () => this.status(true);
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data) as ServerMessage;
      if ('type' in message) {
        if (
          message.type === 'users.changed' ||
          message.type === 'voting.changed' ||
          message.type === 'chat.changed'
        )
          this.changed();
        else if (message.type === 'auth.log') this.logged(message.entry);
        this.event(message);
        return;
      }
      const item = this.pending.get(message.id);
      if (!item) return;
      clearTimeout(item.timer);
      this.pending.delete(message.id);
      if (message.ok) item.resolve(message.data);
      else
        item.reject(Object.assign(new Error(message.error.message), { code: message.error.code }));
    };
    ws.onclose = () => {
      this.status(false);
      for (const item of this.pending.values()) {
        clearTimeout(item.timer);
        item.reject(new Error('Соединение потеряно. Подключитесь и повторите операцию.'));
      }
      this.pending.clear();
      if (!this.stopped) this.timer = setTimeout(() => this.connect(), 1500);
    };
    ws.onerror = () => ws.close();
  }
  request<K extends Operation>(
    type: K,
    payload: Operations[K]['input'],
    id: string = crypto.randomUUID(),
  ): Promise<Operations[K]['output']> {
    const socket = this.socket;
    const result = this.queue.then(() => {
      if (socket !== this.socket || socket?.readyState !== WebSocket.OPEN)
        throw new Error('Соединение изменилось. Повторите запрос.');
      return this.performRequest(type, payload, id);
    });
    this.queue = result.catch(() => {});
    return result;
  }
  private performRequest<K extends Operation>(
    type: K,
    payload: Operations[K]['input'],
    id: string = crypto.randomUUID(),
  ): Promise<Operations[K]['output']> {
    if (this.socket?.readyState !== WebSocket.OPEN)
      return Promise.reject(new Error('Нет подключения к серверу.'));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => {
          this.pending.delete(id);
          reject(
            new Error(
              'Сервер не ответил вовремя. Повторите запрос; при создании пользователя сначала проверьте список.',
            ),
          );
        },
        type === 'dh.init' ? 300000 : 30000,
      );
      this.pending.set(id, {
        resolve: (data) => resolve(data as Operations[K]['output']),
        reject,
        timer,
      });
      this.socket!.send(JSON.stringify({ id, type, payload }));
    });
  }
  close() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.socket?.close();
  }
}
