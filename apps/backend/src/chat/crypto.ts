import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { CipherPacket } from '@app/shared';
import { RequestError } from '../protocol/errors.js';

const aesKey = (sessionKey: string) =>
  createHash('sha256').update(sessionKey, 'utf8').digest().subarray(0, 16);

export function decryptPacket(packet: CipherPacket, sessionKey: string): string {
  try {
    const raw = Buffer.from(packet.ciphertext, 'base64');
    if (raw.length < 17) throw new Error('short ciphertext');
    const decipher = createDecipheriv(
      'aes-128-gcm',
      aesKey(sessionKey),
      Buffer.from(packet.iv, 'base64'),
    );
    decipher.setAuthTag(raw.subarray(-16));
    return Buffer.concat([decipher.update(raw.subarray(0, -16)), decipher.final()]).toString(
      'utf8',
    );
  } catch {
    throw new RequestError('INVALID_CIPHER', 'Не удалось проверить или расшифровать сообщение.');
  }
}

export function encryptPacket(text: string, sessionKey: string): CipherPacket {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-128-gcm', aesKey(sessionKey), iv);
  const ciphertext = Buffer.concat([
    cipher.update(text, 'utf8'),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  return { iv: iv.toString('base64'), ciphertext: ciphertext.toString('base64') };
}
