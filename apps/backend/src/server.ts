import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import type pg from 'pg';
import type { ChatPeer, ServerMessage } from '@app/shared';
import { attachConnection, send } from './transport/connection.js';
import { unavailableTelegram, type TelegramSender } from './telegram/bot.js';

/** Создаёт транспорт; операции и состояние соединений находятся в отдельных модулях. */
export function createApplication(
  pool: pg.Pool,
  origins: string[],
  now = Date.now,
  telegram: TelegramSender = unavailableTelegram,
  telegramAuthEnabled = true,
) {
  const http = createServer((_req, res) => {
    res.writeHead(404);
    res.end();
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
  const admins = new Set<WebSocket>();
  const chatClients = new Map<string, { peer: ChatPeer; reply: (text: string) => Promise<void> }>();
  const broadcastToAdmins = (message: ServerMessage) => {
    for (const socket of admins) send(socket, message);
  };

  http.on('upgrade', (req, socket, head) => {
    if (
      !origins.includes(req.headers.origin ?? '') ||
      !['/ws/admin', '/ws/client'].includes(req.url ?? '')
    ) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const admin = req.url === '/ws/admin';
      const clientId = admin ? undefined : randomUUID();
      if (admin) admins.add(ws);
      ws.on('close', () => admins.delete(ws));
      attachConnection({
        socket: ws,
        admin,
        pool,
        now,
        broadcastToAdmins,
        telegram,
        telegramAuthEnabled,
        clientId,
        votingChanged: () => {
          for (const target of wss.clients) send(target, { type: 'voting.changed' });
        },
        registerClient: (peer, reply) => chatClients.set(clientId!, { peer, reply }),
        unregisterClient: (id) => chatClients.delete(id),
        peers: () => [...chatClients.values()].map(({ peer }) => peer),
        replyToClient: async (id, text) => {
          const client = [...chatClients.values()].find(({ peer }) => peer.clientId === id);
          if (!client) return false;
          await client.reply(text);
          return true;
        },
      });
    });
  });
  return {
    usersChanged: () => broadcastToAdmins({ type: 'users.changed' }),
    http,
    close: async () => {
      for (const socket of wss.clients) socket.terminate();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve, reject) =>
        http.close((error) => (error ? reject(error) : resolve())),
      );
    },
  };
}
