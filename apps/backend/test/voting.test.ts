import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkPrimeSync } from 'node:crypto';
import {
  ballotProduct,
  countVotes,
  makeBallot,
  modPow,
  probablePrime,
  verifyVoting,
  type VotingDetail,
} from '@app/shared';
import { generateRsa } from '../src/users/rsa.js';

test('Voting: client primes, exact RSA aggregate, public verification and tampering', async () => {
  const key = await generateRsa();
  const choices = [2, 3, 1, 2, 1, 3, 2, 2, 1, 3, 2, 1, 3, 2, 1];
  const prepared = await Promise.all(choices.map((b) => makeBallot(b, key)));
  for (const ballot of prepared) {
    assert.equal(BigInt(ballot.q).toString(2).length, 128);
    assert.ok(checkPrimeSync(BigInt(ballot.q), { checks: 64 }));
    assert.equal(BigInt(ballot.t), BigInt(ballot.b) * BigInt(ballot.q));
    assert.equal(modPow(BigInt(ballot.f), BigInt(key.d), BigInt(key.n)), BigInt(ballot.t));
  }
  const exact = prepared.reduce((n, b) => n * BigInt(b.t), 1n);
  assert.ok(exact < BigInt(key.n));
  const ballots = prepared.map((b, i) => ({ login: `voter${i}`, f: b.f }));
  const Q = modPow(ballotProduct(ballots, BigInt(key.n)), BigInt(key.d), BigInt(key.n));
  assert.equal(Q, exact);
  const result = countVotes(Q, choices.length);
  assert.deepEqual([result.r, result.p, result.u], [6, 4, 5]);
  const voting: VotingDetail = {
    id: 'test',
    title: 'Test',
    state: 'tallied',
    key: { n: key.n, e: key.e },
    count: choices.length,
    ballots,
    result,
    ownBallot: null,
  };
  assert.equal(verifyVoting(voting).valid, true);
  assert.equal(
    verifyVoting({ ...voting, result: { ...result, r: result.r + 1, u: result.u - 1 } }).valid,
    false,
  );
  assert.equal(
    verifyVoting({ ...voting, result: { ...result, R: String(BigInt(result.R) * 2n) } }).valid,
    false,
  );
  assert.equal(
    verifyVoting({ ...voting, ballots: [{ ...ballots[0], f: '1' }, ...ballots.slice(1)] }).valid,
    false,
  );
  assert.equal(verifyVoting({ ...voting, result: { ...result, r: 1e10 } }).valid, false);
  assert.equal(
    verifyVoting({ ...voting, ballots: [ballots[0], ...ballots.slice(0, -1)] }).valid,
    false,
  );
  assert.equal(
    verifyVoting({ ...voting, count: 0, ballots: [], result: countVotes(1n, 0) }).valid,
    true,
  );
  const abstentions = prepared.filter((b) => b.b === 1);
  const abstentionQ = abstentions.reduce((n, b) => n * BigInt(b.t), 1n);
  assert.deepEqual(countVotes(abstentionQ, abstentions.length), {
    r: 0,
    p: 0,
    u: 5,
    R: String(abstentionQ),
  });
  await assert.rejects(makeBallot(4, key));
  assert.throws(() => countVotes(0n, 1));
  assert.throws(() => countVotes(8n, 2));
  assert.throws(() => ballotProduct([{ f: key.n }], BigInt(key.n)));
  for (const n of [0n, 1n, 4n, 9n, 341n, 561n, 3215031751n]) assert.equal(probablePrime(n), false);
  for (const n of [2n, 5n, 127n, 65537n]) assert.equal(probablePrime(n), true);
});
