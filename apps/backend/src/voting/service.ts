import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { z } from 'zod';
import {
  ballotProduct,
  countVotes,
  MAX_VOTERS,
  modPow,
  verifyVoting,
  type VotingDetail,
  type VotingResult,
  type VotingState,
  type VotingSummary,
} from '@app/shared';
import { generateRsa } from '../users/rsa.js';
import { emptyPayload } from '../protocol/schemas.js';
import { RequestError } from '../protocol/errors.js';

const electionPayload = z.object({ electionId: z.string().uuid() }).strict();
const castPayload = electionPayload.extend({ f: z.string().regex(/^[1-9][0-9]{0,616}$/) });
interface Election {
  id: string;
  title: string;
  state: VotingState;
  n: string;
  e: string;
  d?: string;
  result: VotingResult | null;
}
const publicColumns = 'id, title, state, n, e, result';
const fail = (code: string, message: string): never => {
  throw new RequestError(code, message);
};
function summary(row: Election, count: number): VotingSummary {
  return { id: row.id, title: row.title, state: row.state, key: { n: row.n, e: row.e }, count };
}
export async function handleVoting(
  pool: pg.Pool,
  type: string,
  payload: unknown,
  admin: boolean,
  userId?: string,
): Promise<unknown> {
  if (type === 'voting.list') {
    emptyPayload.parse(payload);
    const { rows } = await pool.query<Election & { count: number }>(`SELECT ${publicColumns},
      (SELECT count(*)::int FROM ballots WHERE election_id = elections.id) AS count
      FROM elections ORDER BY created_at DESC, id`);
    return rows.map((row) => summary(row, row.count));
  }
  if (type === 'voting.get') {
    const { electionId } = electionPayload.parse(payload);
    // One statement gives a consistent snapshot during close/tally/cast.
    const { rows } = await pool.query<
      Election & { ballots: { login: string; f: string }[]; own: string | null }
    >(
      `
      SELECT ${publicColumns},
      COALESCE((SELECT jsonb_agg(jsonb_build_object('login', login, 'f', f) ORDER BY login)
        FROM ballots WHERE election_id = elections.id), '[]'::jsonb) AS ballots,
      (SELECT f FROM ballots WHERE election_id = elections.id AND user_id = $2) AS own
      FROM elections WHERE id = $1`,
      [electionId, userId ?? null],
    );
    const row = rows[0];
    if (!row) return fail('NOT_FOUND', 'Голосование не найдено.');
    return {
      ...summary(row, row.ballots.length),
      ballots: ['closed', 'tallied'].includes(row.state) ? row.ballots : null,
      ownBallot: row.own,
      result: row.state === 'tallied' ? row.result : null,
    } satisfies VotingDetail;
  }
  if (type === 'voting.cast') {
    if (admin || !userId)
      return fail('UNAUTHORIZED', 'Для голосования войдите в клиентском интерфейсе.');
  } else if (!admin) return fail('FORBIDDEN', 'Управление голосованием доступно только Центру.');
  if (type === 'voting.create') {
    const { title } = z
      .object({ title: z.string().trim().min(1).max(200) })
      .strict()
      .parse(payload);
    const key = await generateRsa();
    const id = randomUUID();
    await pool.query('INSERT INTO elections(id,title,n,e,d) VALUES($1,$2,$3,$4,$5)', [
      id,
      title,
      key.n,
      key.e,
      key.d,
    ]);
    return { id };
  }
  if (!['voting.cast', 'voting.open', 'voting.close', 'voting.tally'].includes(type))
    return fail('FORBIDDEN', 'Неизвестная операция голосования.');
  const cast = type === 'voting.cast' ? castPayload.parse(payload) : undefined;
  const input = cast ?? electionPayload.parse(payload);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<Election>(
      'SELECT * FROM elections WHERE id=$1 FOR UPDATE',
      [input.electionId],
    );
    const row = rows[0];
    if (!row) return fail('NOT_FOUND', 'Голосование не найдено.');
    let response: unknown = null;
    if (cast) {
      const f = BigInt(cast.f);
      if (f >= BigInt(row.n)) return fail('INVALID_BALLOT', 'Бюллетень вне диапазона RSA.');
      const previous = await client.query<{ f: string }>(
        'SELECT f FROM ballots WHERE election_id=$1 AND user_id=$2',
        [row.id, userId],
      );
      if (previous.rows[0]) {
        if (previous.rows[0].f !== cast.f)
          return fail('ALREADY_VOTED', 'Ваш голос уже принят. Изменить его нельзя.');
      } else {
        if (row.state !== 'open') return fail('VOTING_CLOSED', 'Приём голосов не открыт.');
        const count = await client.query<{ count: number }>(
          'SELECT count(*)::int AS count FROM ballots WHERE election_id=$1',
          [row.id],
        );
        if (count.rows[0].count >= MAX_VOTERS)
          return fail('VOTING_FULL', 'Принято максимальное число бюллетеней: 15.');
        const inserted = await client.query(
          'INSERT INTO ballots(election_id,user_id,login,f) SELECT $1,id,login,$3 FROM users WHERE id=$2',
          [row.id, userId, cast.f],
        );
        if (!inserted.rowCount) return fail('UNAUTHORIZED', 'Учётная запись не найдена.');
      }
      response = { f: cast.f };
    } else if (type === 'voting.tally') {
      if (row.state !== 'closed' && row.state !== 'tallied')
        return fail('INVALID_STATE', 'Сначала закройте голосование.');
      if (row.state === 'closed') {
        const ballots = (
          await client.query<{ login: string; f: string }>(
            'SELECT login,f FROM ballots WHERE election_id=$1 ORDER BY login',
            [row.id],
          )
        ).rows;
        let result: VotingResult;
        try {
          const Q = modPow(ballotProduct(ballots, BigInt(row.n)), BigInt(row.d!), BigInt(row.n));
          result = countVotes(Q, ballots.length);
          if (
            !verifyVoting({
              ...summary(row, ballots.length),
              state: 'tallied',
              ballots,
              result,
              ownBallot: null,
            }).valid
          )
            throw new Error('Проверка агрегата не пройдена.');
        } catch {
          return fail('INVALID_AGGREGATE', 'Подсчёт невозможен: агрегат бюллетеней некорректен.');
        }
        await client.query("UPDATE elections SET state='tallied', result=$2 WHERE id=$1", [
          row.id,
          JSON.stringify(result),
        ]);
      }
    } else {
      const expected = type === 'voting.open' ? 'draft' : 'open';
      const next = type === 'voting.open' ? 'open' : 'closed';
      if (row.state !== expected)
        return fail('INVALID_STATE', 'Этот переход между этапами недоступен.');
      await client.query('UPDATE elections SET state=$2 WHERE id=$1', [row.id, next]);
    }
    await client.query('COMMIT');
    return response;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
