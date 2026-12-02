import { WebSocket } from 'ws';
import type pg from 'pg';
import type { ChatPeer, ServerMessage } from '@app/shared';
import { AuthSession } from '../auth/session.js';
import { createAuthJournal } from '../auth/journal.js';
import { AdminSession } from '../users/admin-session.js';
import { RequestError, toResponseError } from '../protocol/errors.js';
import { chatReplyPayload, emptyPayload, parseRequest } from '../protocol/schemas.js';
import type { TelegramSender } from '../telegram/bot.js';
import { chatHistory } from '../chat/repository.js';
import { handleVoting } from '../voting/service.js';

export function send(socket: WebSocket, message: ServerMessage) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

interface ConnectionOptions {
  socket: WebSocket;
  admin: boolean;
  pool: pg.Pool;
  now: () => number;
  telegram: TelegramSender;
  telegramAuthEnabled: boolean;
  broadcastToAdmins: (message: ServerMessage) => void;
  votingChanged: () => void;
  clientId?: string;
  registerClient: (peer: ChatPeer, reply: (text: string) => Promise<void>) => void;
  unregisterClient: (clientId: string) => void;
  peers: () => ChatPeer[];
  replyToClient: (clientId: string, text: string) => Promise<boolean>;
}

export function attachConnection({
  socket,
  admin,
  pool,
  now,
  telegram,
  telegramAuthEnabled,
  broadcastToAdmins,
  votingChanged,
  clientId,
  registerClient,
  unregisterClient,
  peers,
  replyToClient,
}: ConnectionOptions) {
  const journal = createAuthJournal(now, (clientEntry, serverEntry) => {
    send(socket, { type: 'auth.log', entry: clientEntry });
    broadcastToAdmins({ type: 'auth.log', entry: serverEntry });
  });
  const isConnected = () => socket.readyState === WebSocket.OPEN;
  const session = admin
    ? new AdminSession(pool, isConnected)
    : new AuthSession(pool, now, isConnected, journal.log, telegram, telegramAuthEnabled);
  let busy = false;

  socket.on('error', () => {
    /* Состояние очищается обработчиком close. */
  });
  socket.on('close', () => {
    if (clientId) unregisterClient(clientId);
    session.clear();
  });
  socket.on('message', async (raw) => {
    let id = '';
    let ownsBusy = false;
    let authRequest = false;
    let votingJournal: ReturnType<typeof createAuthJournal> | undefined;
    try {
      const request = parseRequest(raw.toString());
      id = request.id;
      if (busy) throw new RequestError('BUSY', 'Дождитесь завершения предыдущего запроса.');
      busy = true;
      ownsBusy = true;
      authRequest =
        !admin && ['auth.challenge', 'auth.login', 'dh.init', 'dh.complete'].includes(request.type);
      if (request.type === 'auth.challenge') journal.startAttempt(id);
      let data: unknown;
      if (request.type.startsWith('voting.')) {
        if (!['voting.list', 'voting.get'].includes(request.type)) {
          votingJournal = createAuthJournal(now, (clientEntry, serverEntry) => {
            if (!admin)
              send(socket, { type: 'auth.log', entry: { ...clientEntry, category: 'voting' } });
            broadcastToAdmins({ type: 'auth.log', entry: { ...serverEntry, category: 'voting' } });
          });
          votingJournal.startAttempt(id);
          votingJournal.log(1, `Запрос ${request.type}: начата обработка.`);
        }
        data = await handleVoting(
          pool,
          request.type,
          request.payload,
          admin,
          session instanceof AuthSession ? session.votingUserId() : undefined,
          votingJournal?.log,
        );
      } else if (admin && request.type === 'chat.adminHistory') {
        emptyPayload.parse(request.payload);
        data = await chatHistory(pool);
      } else if (admin && request.type === 'chat.peers') data = peers();
      else if (admin && request.type === 'chat.reply') {
        const { clientId: target, text } = chatReplyPayload.parse(request.payload);
        if (!(await replyToClient(target, text)))
          throw new RequestError(
            'CLIENT_OFFLINE',
            'Клиент отключился или ещё не создал сессионный ключ.',
          );
        data = null;
      } else data = await session.handle(request.type, request.payload);
      send(socket, { id, ok: true, data });
      if (['chat.send', 'chat.reply'].includes(request.type))
        broadcastToAdmins({ type: 'chat.changed' });
      if (
        !admin &&
        clientId &&
        ['auth.logout', 'auth.challenge', 'auth.login', 'dh.init'].includes(request.type)
      )
        unregisterClient(clientId);
      if (
        request.type.startsWith('voting.') &&
        !['voting.list', 'voting.get'].includes(request.type)
      )
        votingChanged();
      if (!admin && request.type === 'dh.complete' && clientId) {
        const peer = (session as AuthSession).chatPeer(clientId);
        if (peer)
          registerClient(peer, async (text) => {
            const reply = await (session as AuthSession).saveChatReply(text);
            send(socket, { type: 'chat.deliver', ...reply });
          });
      }
      if (!admin && request.type === 'chat.send' && clientId) {
        const peer = (session as AuthSession).chatPeer(clientId);
        const text = (session as AuthSession).takeIncomingChat();
        if (peer && text) broadcastToAdmins({ type: 'chat.received', peer, text });
      }
      if (admin && request.type === 'users.create') broadcastToAdmins({ type: 'users.changed' });
    } catch (error) {
      const responseError = toResponseError(error);
      votingJournal?.log(0, `Голосование: ошибка ${responseError.code}: ${responseError.message}`);
      if (authRequest) journal.log(6, `Ошибка ${responseError.code}: ${responseError.message}`);
      send(socket, { id, ok: false, error: responseError });
    } finally {
      // Отклонённый параллельный запрос не снимает блокировку текущего.
      if (ownsBusy) busy = false;
    }
  });
}
