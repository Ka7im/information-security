import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decryptMessage, encryptMessage } from '../../client/src/chat-crypto.js';
import { decryptPacket, encryptPacket } from '../src/chat/crypto.js';

test('AES-128-GCM packets interoperate between browser and server', async () => {
  const sessionKey = 'shared DH session secret';
  const clientPacket = await encryptMessage('Привет, сервер!', sessionKey);
  assert.equal(decryptPacket(clientPacket, sessionKey), 'Привет, сервер!');

  const serverPacket = encryptPacket('Сервер: принято.', sessionKey);
  assert.equal(await decryptMessage(serverPacket, sessionKey), 'Сервер: принято.');
  assert.equal(clientPacket.iv.length, 16); // 12-byte nonce in Base64
  assert.throws(() => decryptPacket({ ...clientPacket, ciphertext: 'AAAA' }, sessionKey));
});
