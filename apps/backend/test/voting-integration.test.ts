import { answerOffer, generateClientRsa } from '../../client/src/dh.js';
import { encryptPacket, decryptPacket } from '../src/chat/crypto.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import {
  makeBallot,
  verifyVoting,
  type AuthLog,
  type Operation,
  type Operations,
  type VotingDetail,
} from '@app/shared';
import { config } from '../src/config.js';
import { createPool } from '../src/database/pool.js';
import { migrate } from '../src/database/migrations.js';
import { createApplication } from '../src/server.js';
import { createProof, hashPassword } from '../src/auth/crypto.js';
import { generateRsa } from '../src/users/rsa.js';

test(
  'Voting PostgreSQL/WebSocket: lifecycle, permissions, concurrency, restart',
  { timeout: 300000 },
  async () => {
    const root = createPool(config.databaseUrl);
    const schema = `voting_test_${randomUUID().replaceAll('-', '')}`;
    await root.query(`CREATE SCHEMA ${schema}`);
    const url = new URL(config.databaseUrl);
    url.searchParams.set('options', `-c search_path=${schema}`);
    const db = createPool(url.toString());
    let app = createApplication(db, ['http://localhost:5173'], Date.now, undefined, false);
    const sockets: WebSocket[] = [];
    const events: unknown[] = [];
    const votingLogs = new Map<WebSocket, AuthLog[]>();
    let port = 0;
    async function start() {
      app.http.listen(0, '127.0.0.1');
      await once(app.http, 'listening');
      port = (app.http.address() as AddressInfo).port;
    }
    async function connect(admin = false) {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/${admin ? 'admin' : 'client'}`, {
        origin: 'http://localhost:5173',
      });
      sockets.push(ws);
      votingLogs.set(ws, []);
      ws.on('message', (raw) => {
        const event = JSON.parse(raw.toString());
        if (event.type === 'auth.log' && event.entry.category === 'voting')
          votingLogs.get(ws)!.push(event.entry);
      });
      ws.on('message', (raw) => events.push(JSON.parse(raw.toString())));
      await once(ws, 'open');
      return ws;
    }
    function request<K extends Operation>(
      ws: WebSocket,
      type: K,
      payload: Operations[K]['input'],
    ): Promise<Operations[K]['output']> {
      return new Promise((resolve, reject) => {
        const id = randomUUID();
        const timer = setTimeout(
          () => {
            ws.off('message', listener);
            reject(new Error('Timeout'));
          },
          type === 'dh.init' ? 240000 : 15000,
        );
        function listener(raw: Buffer) {
          const response = JSON.parse(raw.toString());
          if (response.id !== id) return;
          clearTimeout(timer);
          ws.off('message', listener);
          if (response.ok) resolve(response.data);
          else
            reject(Object.assign(new Error(response.error.message), { code: response.error.code }));
        }
        ws.on('message', listener);
        ws.send(JSON.stringify({ id, type, payload }));
      });
    }
    async function login(ws: WebSocket, name: string) {
      const challenge = await request(ws, 'auth.challenge', { login: name });
      return request(ws, 'auth.login', {
        proof: createProof(hashPassword('test-password'), challenge.challengeHash),
      });
    }
    const rejects = (promise: Promise<unknown>, code: string) =>
      assert.rejects(promise, (e: unknown) => (e as { code: string }).code === code);
    try {
      await migrate(db);
      await migrate(db);
      await start();
      const userKey = await generateRsa();
      for (let i = 0; i < 17; i++)
        await db.query(
          `INSERT INTO users(id,login,password_hash,telegram_login,p,q,n,phi,e,d)
      VALUES($1,$2,$3,'test',$4,$5,$6,$7,$8,$9)`,
          [
            randomUUID(),
            `voter${i}`,
            hashPassword('test-password'),
            userKey.p,
            userKey.q,
            userKey.n,
            userKey.phi,
            userKey.e,
            userKey.d,
          ],
        );
      const admin = await connect(true),
        publicWs = await connect();
      await rejects(request(publicWs, 'voting.create', { title: 'Forbidden' }), 'FORBIDDEN');
      const { id } = await request(admin, 'voting.create', { title: 'Main election' });
      const input = { electionId: id };
      const original = await request(publicWs, 'voting.get', input);
      assert.equal(original.ballots, null);
      assert.deepEqual(Object.keys(original.key).sort(), ['e', 'n']);
      await rejects(request(publicWs, 'voting.cast', { ...input, f: '1' }), 'UNAUTHORIZED');
      await rejects(request(admin, 'voting.cast', { ...input, f: '1' }), 'UNAUTHORIZED');
      await rejects(request(publicWs, 'voting.open', input), 'FORBIDDEN');
      await rejects(request(admin, 'voting.tally', input), 'INVALID_STATE');
      const voter = await connect();
      await login(voter, 'voter0');
      const ballot = await makeBallot(2, original.key);
      await rejects(request(voter, 'voting.cast', { ...input, f: ballot.f }), 'VOTING_CLOSED');
      await request(admin, 'voting.open', input);
      for (const f of ['0', '-1', 'abc', '1'.repeat(618)])
        await rejects(request(voter, 'voting.cast', { ...input, f }), 'INVALID_REQUEST');
      await rejects(
        request(voter, 'voting.cast', { ...input, f: original.key.n }),
        'INVALID_BALLOT',
      );
      const duplicate = await connect();
      await login(duplicate, 'voter0');
      await Promise.all([
        request(voter, 'voting.cast', { ...input, f: ballot.f }),
        request(duplicate, 'voting.cast', { ...input, f: ballot.f }),
      ]);
      await rejects(request(duplicate, 'voting.cast', { ...input, f: '1' }), 'ALREADY_VOTED');
      assert.equal((await request(publicWs, 'voting.get', input)).count, 1);
      assert.equal((await request(publicWs, 'voting.get', input)).ownBallot, null);
      assert.equal((await request(voter, 'voting.get', input)).ownBallot, ballot.f);
      const others: WebSocket[] = [];
      for (let i = 1; i < 17; i++) {
        const ws = await connect();
        await login(ws, `voter${i}`);
        others.push(ws);
      }
      const ballots = await Promise.all(others.map(() => makeBallot(1, original.key)));
      const submitted = await Promise.allSettled(
        others.map((ws, i) => request(ws, 'voting.cast', { ...input, f: ballots[i].f })),
      );
      assert.equal(submitted.filter((r) => r.status === 'fulfilled').length, 14);
      for (const r of submitted)
        if (r.status === 'rejected') assert.equal(r.reason.code, 'VOTING_FULL');
      await request(admin, 'voting.close', input);
      const registry = await request(publicWs, 'voting.get', input);
      assert.equal(registry.ballots?.length, 15);
      await request(admin, 'voting.tally', input);
      const tallied = await request(publicWs, 'voting.get', input);
      assert.equal(verifyVoting(tallied).valid, true);
      assert.deepEqual([tallied.result?.r, tallied.result?.p, tallied.result?.u], [1, 0, 14]);
      await request(admin, 'voting.tally', input);
      await request(voter, 'voting.cast', { ...input, f: ballot.f });
      await rejects(request(admin, 'voting.open', input), 'INVALID_STATE');
      const empty = { electionId: (await request(admin, 'voting.create', { title: 'Empty' })).id };
      await request(admin, 'voting.open', empty);
      await request(admin, 'voting.close', empty);
      await request(admin, 'voting.tally', empty);
      assert.deepEqual((await request(publicWs, 'voting.get', empty)).result, {
        r: 0,
        p: 0,
        u: 0,
        R: '1',
      });
      const race = { electionId: (await request(admin, 'voting.create', { title: 'Race' })).id };
      await request(admin, 'voting.open', race);
      const raceKey = (await request(publicWs, 'voting.get', race)).key;
      const raceBallot = await makeBallot(3, raceKey);
      const raced = await Promise.allSettled([
        request(voter, 'voting.cast', { ...race, f: raceBallot.f }),
        request(admin, 'voting.close', race),
      ]);
      assert.equal(raced[1].status, 'fulfilled');
      if (raced[0].status === 'rejected') assert.equal(raced[0].reason.code, 'VOTING_CLOSED');
      const raceDetail = await request(publicWs, 'voting.get', race);
      assert.equal(raceDetail.count, raced[0].status === 'fulfilled' ? 1 : 0);
      await request(admin, 'voting.tally', race);
      const secret = (await db.query<{ d: string }>('SELECT d FROM elections WHERE id=$1', [id]))
        .rows[0].d;
      assert.ok(!JSON.stringify(events).includes(secret));
      assert.ok(!JSON.stringify(events).includes(ballot.q));
      const adminLogs = votingLogs.get(admin)!;
      assert.equal(new Set(adminLogs.map((entry) => entry.id)).size, adminLogs.length);
      for (const fragment of [
        'RSA-2048',
        'Приём голосов открыт',
        'Бюллетень пользователя',
        'Повторная отправка',
        'Приём голосов закрыт',
        'F = ∏f mod m',
        'Результаты опубликованы',
        'ALREADY_VOTED',
        'VOTING_FULL',
      ])
        assert.ok(
          adminLogs.some((entry) => entry.message.includes(fragment)),
          fragment,
        );
      const voterLogs = votingLogs.get(voter)!;
      assert.ok(voterLogs.some((entry) => entry.message.includes(ballot.f)));
      assert.ok(voterLogs.some((entry) => entry.message.includes('VOTING_CLOSED')));
      assert.ok(!voterLogs.some((entry) => entry.message.includes(ballots[0].f)));
      assert.ok(!votingLogs.get(publicWs)!.some((entry) => entry.message.includes(ballot.f)));
      assert.ok(adminLogs.every((entry) => entry.attemptId && entry.side === 'server'));
      assert.ok(events.some((e) => (e as { type?: string }).type === 'voting.changed'));
      await rejects(request(publicWs, 'chat.history', {}), 'UNAUTHORIZED');
      await rejects(request(voter, 'chat.adminHistory', {}), 'FORBIDDEN');
      await rejects(request(voter, 'chat.history', {}), 'DH_REQUIRED');
      const clientKey = await generateClientRsa();
      async function exchange(ws: WebSocket) {
        const offer = await request(ws, 'dh.init', {
          clientKey: { n: clientKey.n, e: clientKey.e },
        });
        const answer = await answerOffer(offer, clientKey);
        await request(ws, 'dh.complete', answer.payload);
        return answer.K;
      }
      const chatKey = await exchange(voter);
      const sent = await request(voter, 'chat.send', encryptPacket('Persistent message', chatKey));
      const peer = (await request(admin, 'chat.peers', {}))[0];
      await request(admin, 'chat.reply', { clientId: peer.clientId, text: 'Persistent reply' });
      const originalHistory = await request(admin, 'chat.adminHistory', {});
      assert.equal(originalHistory.length, 2);
      assert.equal(originalHistory[0].id, sent.id);
      assert.deepEqual(
        originalHistory.map((m) => m.side),
        ['client', 'server'],
      );
      const clientHistory = await request(voter, 'chat.history', {});
      assert.deepEqual(
        clientHistory.map((m) => decryptPacket(m.packet, chatKey)),
        ['Persistent message', 'Persistent reply'],
      );
      await app.close();
      app = createApplication(db, ['http://localhost:5173'], Date.now, undefined, false);
      await start();
      const restarted = await connect();
      const restored: VotingDetail = await request(restarted, 'voting.get', input);
      assert.deepEqual(restored, tallied);
      await login(restarted, 'voter0');
      assert.equal((await request(restarted, 'voting.get', input)).ownBallot, ballot.f);
      await rejects(request(restarted, 'voting.cast', { ...input, f: '1' }), 'ALREADY_VOTED');
      const restartedAdmin = await connect(true);
      assert.deepEqual(await request(restartedAdmin, 'chat.adminHistory', {}), originalHistory);
      const newKey = await exchange(restarted);
      const restoredHistory = await request(restarted, 'chat.history', {});
      assert.deepEqual(
        restoredHistory.map((m) => m.id),
        originalHistory.map((m) => m.id),
      );
      assert.deepEqual(
        restoredHistory.map((m) => decryptPacket(m.packet, newKey)),
        ['Persistent message', 'Persistent reply'],
      );
      assert.notEqual(newKey, chatKey);
      await request(restartedAdmin, 'chat.reply', {
        clientId: peer.clientId,
        text: 'New session reply',
      });
      await request(restarted, 'auth.logout', {});
      await rejects(request(restarted, 'chat.history', {}), 'UNAUTHORIZED');
      await rejects(
        request(restartedAdmin, 'chat.reply', { clientId: peer.clientId, text: 'Offline' }),
        'CLIENT_OFFLINE',
      );
      await login(restarted, 'voter1');
      await exchange(restarted);
      assert.deepEqual(await request(restarted, 'chat.history', {}), []);
      assert.equal((await request(restartedAdmin, 'chat.adminHistory', {})).length, 3);
    } finally {
      for (const ws of sockets) ws.terminate();
      await app.close();
      await db.end();
      await root.query(`DROP SCHEMA ${schema} CASCADE`);
      await root.end();
    }
  },
);
