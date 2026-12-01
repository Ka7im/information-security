import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import type { ChatMessage } from '@app/shared';

export async function saveMessage(
  pool: pg.Pool,
  userId: string,
  side: ChatMessage['side'],
  text: string,
) {
  const id = randomUUID();
  await pool.query('INSERT INTO chat_messages(id,user_id,side,text) VALUES($1,$2,$3,$4)', [
    id,
    userId,
    side,
    text,
  ]);
  return id;
}

export async function chatHistory(pool: pg.Pool, userId?: string): Promise<ChatMessage[]> {
  const result = await pool.query<ChatMessage>(
    `SELECT m.id, m.side, m.text, m.created_at AS "createdAt",
       json_build_object('clientId', u.id, 'login', u.login) AS peer
     FROM chat_messages m JOIN users u ON u.id=m.user_id
     ${userId ? 'WHERE m.user_id=$1' : ''}
     ORDER BY m.sequence`,
    userId ? [userId] : [],
  );
  return result.rows;
}
