import { modPow, validateRsa, type RsaPublicKey } from './dh.js';

export const MAX_VOTERS = 15;
export type VotingState = 'draft' | 'open' | 'closed' | 'tallied';
export interface VotingResult {
  r: number;
  p: number;
  u: number;
  R: string;
}
export interface VotingSummary {
  id: string;
  title: string;
  state: VotingState;
  count: number;
  key: RsaPublicKey;
}
export interface VotingDetail extends VotingSummary {
  ballots: { login: string; f: string }[] | null;
  result: VotingResult | null;
  ownBallot: string | null;
}
export function votingInteger(value: string): bigint {
  if (!/^[1-9][0-9]{0,616}$/.test(value)) throw new Error('Некорректное число голосования.');
  return BigInt(value);
}
export function ballotProduct(ballots: { f: string }[], m: bigint): bigint {
  return ballots.reduce((product, { f }) => {
    const value = votingInteger(f);
    if (value >= m) throw new Error('Бюллетень вне диапазона RSA.');
    return (product * value) % m;
  }, 1n);
}
export function countVotes(Q: bigint, N: number): VotingResult {
  if (Q < 1n || !Number.isInteger(N) || N < 0 || N > MAX_VOTERS)
    throw new Error('Некорректный агрегат голосования.');
  let r = 0,
    p = 0;
  while (Q % 2n === 0n) {
    Q /= 2n;
    r++;
  }
  while (Q % 3n === 0n) {
    Q /= 3n;
    p++;
  }
  if (r + p > N) throw new Error('Агрегат содержит недопустимое число голосов.');
  return { r, p, u: N - r - p, R: String(Q) };
}
export function verifyVoting(voting: VotingDetail) {
  const checks: { label: string; ok: boolean }[] = [];
  try {
    validateRsa(voting.key);
    if (!voting.result || !voting.ballots || voting.state !== 'tallied')
      throw new Error('Результаты ещё не опубликованы.');
    const { r, p, u, R: text } = voting.result;
    const N = voting.ballots.length;
    const countsOk =
      [r, p, u].every((x) => Number.isInteger(x) && x >= 0 && x <= MAX_VOTERS) &&
      r + p + u === N &&
      N === voting.count &&
      N <= MAX_VOTERS;
    checks.push({
      label: 'Числа голосов неотрицательны, их сумма равна числу бюллетеней',
      ok: countsOk,
    });
    if (!countsOk) return { valid: false, checks };
    const R = votingInteger(text);
    checks.push({ label: 'R не делится на 2 и на 3', ok: R % 2n !== 0n && R % 3n !== 0n });
    const Q = 2n ** BigInt(r) * 3n ** BigInt(p) * R;
    const m = BigInt(voting.key.n);
    checks.push({ label: '0 < Q < m', ok: Q > 0n && Q < m });
    checks.push({
      label: 'В реестре нет повторных избирателей',
      ok: new Set(voting.ballots.map((b) => b.login)).size === N,
    });
    const F = ballotProduct(voting.ballots, m);
    const encrypted = modPow(Q, BigInt(voting.key.e), m);
    checks.push({ label: 'Q^e mod m = произведение fᵢ mod m', ok: encrypted === F });
    if (N === 0) checks.push({ label: 'Для пустого голосования R = 1', ok: R === 1n });
    return {
      valid: checks.every((c) => c.ok),
      checks,
      Q: String(Q),
      F: String(F),
      encrypted: String(encrypted),
    };
  } catch (error) {
    checks.push({ label: (error as Error).message, ok: false });
    return { valid: false, checks };
  }
}

function randomBelow(limit: bigint): bigint {
  const bits = limit.toString(2).length;
  const bytes = new Uint8Array(Math.ceil(bits / 8));
  for (;;) {
    crypto.getRandomValues(bytes);
    bytes[0] &= 255 >>> (bytes.length * 8 - bits);
    const n = BigInt('0x' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(''));
    if (n < limit) return n;
  }
}
export function probablePrime(n: bigint, rounds = 64): boolean {
  if (n < 2n) return false;
  for (const p of [2n, 3n, 5n, 7n, 11n, 13n, 17n, 19n, 23n, 29n, 31n, 37n]) {
    if (n === p) return true;
    if (n % p === 0n) return false;
  }
  let d = n - 1n,
    s = 0;
  while (d % 2n === 0n) {
    d /= 2n;
    s++;
  }
  for (let i = 0; i < rounds; i++) {
    let x = modPow(2n + randomBelow(n - 3n), d, n);
    if (x === 1n || x === n - 1n) continue;
    let passed = false;
    for (let j = 1; j < s; j++) {
      x = (x * x) % n;
      if (x === n - 1n) {
        passed = true;
        break;
      }
    }
    if (!passed) return false;
  }
  return true;
}
export async function makeBallot(b: number, key: RsaPublicKey) {
  if (![1, 2, 3].includes(b)) throw new Error('Выберите за, против или воздержался.');
  validateRsa(key);
  let q: bigint;
  do {
    // Yield to the UI while searching for a prime.
    await new Promise((resolve) => setTimeout(resolve, 0));
    q = randomBelow(1n << 128n) | (1n << 127n) | 1n;
  } while (!probablePrime(q));
  const t = BigInt(b) * q;
  return { b, q: String(q), t: String(t), f: String(modPow(t, BigInt(key.e), BigInt(key.n))) };
}
