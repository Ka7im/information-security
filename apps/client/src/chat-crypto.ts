import type { CipherPacket } from '@app/shared';

const encode = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const decode = (value: string) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0));

async function keyFrom(sessionKey: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sessionKey));
  return crypto.subtle.importKey('raw', hash.slice(0, 16), 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ]);
}

export async function encryptMessage(text: string, sessionKey: string): Promise<CipherPacket> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    await keyFrom(sessionKey),
    new TextEncoder().encode(text),
  );
  return { iv: encode(iv), ciphertext: encode(new Uint8Array(ciphertext)) };
}

export async function decryptMessage(packet: CipherPacket, sessionKey: string) {
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: decode(packet.iv) },
    await keyFrom(sessionKey),
    decode(packet.ciphertext),
  );
  return new TextDecoder().decode(plaintext);
}
