import type { DhOffer, RsaPublicKey, SignedHash } from './dh.js';
export * from './dh.js';
export * from './voting.js';
import type { VotingDetail, VotingSummary } from './voting.js';
export interface Profile {
  id: string;
  login: string;
  telegramLogin: string;
  createdAt: string;
}
export interface RsaParameters {
  p: string;
  q: string;
  n: string;
  phi: string;
  e: string;
  d: string;
}
export interface User extends Profile {
  telegramLinked: boolean;
  rsa: RsaParameters;
}
export interface Challenge {
  telegramRequired: boolean;
  telegramExpiresAt: string | null;
  challengeHash: string;
  expiresAt: string;
}
export interface AuthLog {
  category?: 'voting';
  id: string;
  attemptId: string;
  time: string;
  side: 'client' | 'server';
  step: number;
  message: string;
}
/** AES-GCM packet. The IV is unique for every encrypted message. */
export interface CipherPacket {
  iv: string;
  ciphertext: string;
}
export interface ChatPeer {
  clientId: string;
  login: string;
}
export interface ChatMessage {
  id: string;
  peer: ChatPeer;
  side: 'client' | 'server';
  text: string;
  createdAt: string;
}
export interface Operations {
  'chat.history': {
    input: Record<string, never>;
    output: (Omit<ChatMessage, 'text'> & { packet: CipherPacket })[];
  };
  'chat.adminHistory': { input: Record<string, never>; output: ChatMessage[] };
  'voting.list': { input: Record<string, never>; output: VotingSummary[] };
  'voting.get': { input: { electionId: string }; output: VotingDetail };
  'voting.create': { input: { title: string }; output: { id: string } };
  'voting.open': { input: { electionId: string }; output: null };
  'voting.close': { input: { electionId: string }; output: null };
  'voting.tally': { input: { electionId: string }; output: null };
  'voting.cast': { input: { electionId: string; f: string }; output: { f: string } };
  'dh.init': { input: { clientKey: RsaPublicKey }; output: DhOffer };
  'dh.complete': {
    input: SignedHash & { exchangeId: string; B: string };
    output: { keyHash: string };
  };
  'rsa.generate': { input: Record<string, never>; output: RsaParameters };
  'users.create': {
    input: { login: string; password: string; telegramLogin: string };
    output: User;
  };
  'users.list': { input: Record<string, never>; output: User[] };
  'auth.challenge': { input: { login: string }; output: Challenge };
  'auth.login': { input: { proof: string }; output: Profile };
  'auth.me': { input: Record<string, never>; output: Profile };
  'auth.logout': { input: Record<string, never>; output: null };
  'chat.send': { input: CipherPacket; output: { id: string } };
  'chat.peers': { input: Record<string, never>; output: ChatPeer[] };
  'chat.reply': { input: { clientId: string; text: string }; output: null };
}
export type Operation = keyof Operations;
export type Request = {
  [K in Operation]: { id: string; type: K; payload: Operations[K]['input'] };
}[Operation];
export type Response =
  | { id: string; ok: true; data: unknown }
  | { id: string; ok: false; error: { code: string; message: string } };
export type ServerMessage =
  | Response
  | { type: 'voting.changed' }
  | { type: 'users.changed' }
  | { type: 'chat.changed' }
  | { type: 'auth.log'; entry: AuthLog }
  | { type: 'chat.received'; peer: ChatPeer; text: string }
  | { type: 'chat.deliver'; id: string; packet: CipherPacket };
