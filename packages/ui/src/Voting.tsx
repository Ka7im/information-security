import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import {
  makeBallot,
  type AuthLog,
  MAX_VOTERS,
  verifyVoting,
  type Profile,
  type VotingDetail,
  type VotingState,
  type VotingSummary,
} from '@app/shared';
import type { Connection } from './connection';

const stages: Record<VotingState, string> = {
  draft: 'Подготовка',
  open: 'Приём голосов',
  closed: 'Голосование закрыто',
  tallied: 'Результаты опубликованы',
};
interface Props {
  appendLog: (entry: AuthLog) => void;
  connection: RefObject<Connection | null>;
  connected: boolean;
  revision: number;
  profile?: Profile;
  admin?: boolean;
  busy?: boolean;
}
export function Voting({
  appendLog,
  connection,
  connected,
  revision,
  profile,
  admin = false,
  busy = false,
}: Props) {
  const [list, setList] = useState<VotingSummary[]>([]);
  const [selected, setSelected] = useState('');
  const [detail, setDetail] = useState<VotingDetail>();
  const [title, setTitle] = useState('');
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const log = useCallback(
    (step: number, message: string, electionId: string) => {
      appendLog({
        id: crypto.randomUUID(),
        attemptId: electionId,
        time: new Date().toISOString(),
        side: admin ? 'server' : 'client',
        category: 'voting',
        step,
        message: `Голосование ${electionId}: ${message}`,
      });
    },
    [appendLog, admin],
  );
  const observed = useRef('');
  useEffect(() => {
    if (!detail) return;
    const state = `${detail.id}:${detail.state}`;
    if (observed.current === state) return;
    observed.current = state;
    log(
      2,
      `Получены данные «${detail.title}». Этап: ${stages[detail.state]}. Принято ${detail.count} / ${MAX_VOTERS}.`,
      detail.id,
    );
  }, [detail, log]);
  useEffect(() => {
    if (!connected) {
      setDetail(undefined);
      return;
    }
    let active = true;
    const transport = connection.current!;
    void (async () => {
      try {
        const elections = await transport.request('voting.list', {});
        if (!active) return;
        setList(elections);
        const id = selected || elections[0]?.id;
        if (!id) {
          setDetail(undefined);
          return;
        }
        if (!selected) {
          setSelected(id);
          return;
        }
        const value = await transport.request('voting.get', { electionId: id });
        if (active) {
          setDetail(value);
          setError('');
        }
      } catch (e) {
        if (active) setError((e as Error).message);
      }
    })();
    return () => {
      active = false;
    };
  }, [connected, connection, revision, selected, refresh, profile?.id]);
  async function manage(type: 'voting.create' | 'voting.open' | 'voting.close' | 'voting.tally') {
    setWorking(true);
    setError('');
    try {
      if (type === 'voting.create') {
        const result = await connection.current!.request(type, { title });
        setSelected(result.id);
        setDetail(undefined);
        setTitle('');
      } else await connection.current!.request(type, { electionId: selected });
      setRefresh((n) => n + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setWorking(false);
    }
  }
  const disabled = !connected || working || busy;
  return (
    <section className="panel voting">
      <div className="eyebrow">Лабораторная №6</div>
      <h2>{admin ? 'Центр электронного голосования' : 'Электронное голосование'}</h2>
      <p>Один избиратель — один голос. За / против / воздержался. До {MAX_VOTERS} участников.</p>
      {admin && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void manage('voting.create');
          }}
        >
          <label>
            Название голосования
            <input
              value={title}
              maxLength={200}
              required
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <button disabled={disabled || !title.trim()}>Создать голосование и ключ RSA</button>
        </form>
      )}
      <label>
        Голосование
        <select
          value={selected}
          disabled={!connected || working}
          onChange={(e) => {
            setSelected(e.target.value);
            setDetail(undefined);
          }}
        >
          <option value="" disabled>
            Выберите голосование
          </option>
          {list.map((v) => (
            <option key={v.id} value={v.id}>
              {v.title} — {stages[v.state]}
            </option>
          ))}
        </select>
      </label>
      {!list.length && <p>Голосований пока нет. Центр может создать первое.</p>}
      <button disabled={disabled} onClick={() => setRefresh((n) => n + 1)}>
        Обновить голосование
      </button>
      {working && <p role="status">Выполняется операция Центра…</p>}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {detail && detail.id === selected && (
        <>
          <h3>{detail.title}</h3>
          <p role="status">
            {stages[detail.state]} · Принято голосов: {detail.count} / {MAX_VOTERS}
          </p>
          <details>
            <summary>Открытый ключ Центра</summary>
            <p>m = {detail.key.n}</p>
            <p>e = {detail.key.e}</p>
          </details>
          {admin && (
            <div className="voting-actions">
              {detail.state === 'draft' && (
                <button disabled={disabled} onClick={() => void manage('voting.open')}>
                  Открыть приём голосов
                </button>
              )}
              {detail.state === 'open' && (
                <button disabled={disabled} onClick={() => void manage('voting.close')}>
                  Закрыть голосование
                </button>
              )}
              {detail.state === 'closed' && (
                <button disabled={disabled} onClick={() => void manage('voting.tally')}>
                  Подсчитать результаты
                </button>
              )}
            </div>
          )}
          {!admin && profile && (
            <BallotForm
              key={`${profile.id}:${detail.id}`}
              voting={detail}
              profile={profile}
              transport={connection.current!}
              log={log}
              disabled={disabled}
              onAccepted={() => setRefresh((n) => n + 1)}
            />
          )}
          {!admin && !profile && (
            <p>
              Для участия войдите в систему. Опубликованные результаты можно проверить без входа.
            </p>
          )}
          {detail.ballots && (
            <details open>
              <summary>Опубликованный реестр бюллетеней</summary>
              {detail.ballots.length ? (
                <table>
                  <thead>
                    <tr>
                      <th>Избиратель</th>
                      <th>Зашифрованный бюллетень fᵢ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.ballots.map((b) => (
                      <tr key={b.login}>
                        <td>{b.login}</td>
                        <td>{b.f}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p>Нет бюллетеней.</p>
              )}
            </details>
          )}
          {detail.result && <Verification voting={detail} log={log} />}
        </>
      )}
    </section>
  );
}

function BallotForm({
  log,
  voting,
  profile,
  transport,
  disabled,
  onAccepted,
}: {
  log: (step: number, message: string, electionId: string) => void;
  voting: VotingDetail;
  profile: Profile;
  transport: Connection;
  disabled: boolean;
  onAccepted: () => void;
}) {
  const storageKey = `voting:${profile.id}:${voting.id}`;
  const [receipt, setReceipt] = useState(() => {
    try {
      return localStorage.getItem(storageKey) ?? sessionStorage.getItem(storageKey) ?? '';
    } catch {
      return '';
    }
  });
  const [choice, setChoice] = useState(0);
  const [local, setLocal] = useState<Awaited<ReturnType<typeof makeBallot>>>();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [accepted, setAccepted] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  async function vote() {
    setWorking(true);
    setError('');
    try {
      let f = receipt;
      if (!f) {
        log(
          3,
          'Подготовка бюллетеня: генерация 128-битного q и проверка Миллера — Рабина (64 раунда).',
          voting.id,
        );
        const ballot = await makeBallot(choice, voting.key);
        if (!alive.current) return;
        setLocal(ballot);
        log(
          3,
          `Локальные вычисления: b = ${ballot.b}; q = ${ballot.q}; t = b × q = ${ballot.t}; f = t^e mod m = ${ballot.f}.`,
          voting.id,
        );
        f = ballot.f;
        // Persist before sending so a lost response never causes a new ballot.
        localStorage.setItem(storageKey, f);
        setReceipt(f);
        log(4, 'Квитанция f сохранена в localStorage до отправки.', voting.id);
      }
      log(
        4,
        `${receipt ? 'Повторная отправка того же' : 'Отправка'} бюллетеня: f = ${f}.`,
        voting.id,
      );
      const response = await transport.request('voting.cast', { electionId: voting.id, f });
      if (!alive.current) return;
      setAccepted(response.f === f);
      log(
        4,
        response.f === f
          ? 'Сервер подтвердил приём: полученный f совпадает с квитанцией.'
          : 'Ошибка подтверждения: полученный f не совпадает с квитанцией.',
        voting.id,
      );
      onAccepted();
    } catch (e) {
      if (alive.current) {
        setError((e as Error).message);
        log(4, `Ошибка подготовки или отправки: ${(e as Error).message}`, voting.id);
      }
    } finally {
      if (alive.current) setWorking(false);
    }
  }
  const savedReceipt = receipt || voting.ownBallot || '';
  const already = accepted || !!voting.ownBallot;
  const published = voting.ballots?.find((b) => b.login === profile.login);
  const checkedReceipt = useRef('');
  useEffect(() => {
    if (!voting.ballots || !savedReceipt) return;
    const signature = `${savedReceipt}:${published?.f ?? ''}`;
    if (checkedReceipt.current === signature) return;
    checkedReceipt.current = signature;
    log(
      5,
      published?.f === savedReceipt
        ? 'Проверка квитанции: мой бюллетень присутствует в реестре и совпадает.'
        : 'Проверка квитанции: бюллетень отсутствует или не совпадает!',
      voting.id,
    );
  }, [voting.ballots, voting.id, savedReceipt, published?.f, log]);
  return (
    <div className="voting-ballot">
      {already ? (
        <p role="status">Ваш голос принят. Повторное голосование запрещено.</p>
      ) : (
        voting.state === 'open' && (
          <>
            <fieldset disabled={disabled || working || !!receipt || voting.count >= MAX_VOTERS}>
              <legend>Ваш выбор</legend>
              {[
                [2, 'За'],
                [3, 'Против'],
                [1, 'Воздержался'],
              ].map(([value, label]) => (
                <label key={value}>
                  <input
                    type="radio"
                    name={`vote-${voting.id}`}
                    checked={choice === value}
                    onChange={() => setChoice(Number(value))}
                  />{' '}
                  {label}
                </label>
              ))}
            </fieldset>
            <button
              disabled={
                disabled || working || (!receipt && (!choice || voting.count >= MAX_VOTERS))
              }
              onClick={() => void vote()}
            >
              {working
                ? 'Подготовка и отправка…'
                : receipt
                  ? 'Повторить отправку того же бюллетеня'
                  : 'Подтвердить и отправить голос'}
            </button>
          </>
        )
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {savedReceipt && (
        <details>
          <summary>Моя квитанция</summary>
          <p>f = {savedReceipt}</p>
        </details>
      )}
      {local && (
        <details>
          <summary>Мои вычисления (только в этом окне)</summary>
          <p>b = {local.b}</p>
          <p>q = {local.q}</p>
          <p>t = b × q = {local.t}</p>
          <p>f = t^e mod m = {local.f}</p>
        </details>
      )}
      {voting.ballots && savedReceipt && (
        <p role="status">
          {published?.f === savedReceipt
            ? 'Проверка квитанции: мой бюллетень присутствует и совпадает.'
            : 'Проверка квитанции: бюллетень отсутствует или не совпадает!'}
        </p>
      )}
    </div>
  );
}

function Verification({
  voting,
  log,
}: {
  voting: VotingDetail;
  log: (step: number, message: string, electionId: string) => void;
}) {
  const [check, setCheck] = useState<ReturnType<typeof verifyVoting>>();
  useEffect(() => setCheck(undefined), [voting]);
  const result = voting.result!;
  return (
    <div>
      <h3>Результаты голосования</h3>
      <p>
        За: {result.r} · Против: {result.p} · Воздержались: {result.u}
      </p>
      <details>
        <summary>Контрольное число R</summary>
        <p>{result.R}</p>
      </details>
      <button
        onClick={() => {
          const verification = verifyVoting(voting);
          setCheck(verification);
          log(
            7,
            `Независимая проверка: ${verification.valid ? 'пройдена' : 'обнаружено несоответствие'}. За ${result.r}, против ${result.p}, воздержались ${result.u}; R = ${result.R}.`,
            voting.id,
          );
          if (verification.Q !== undefined)
            log(
              7,
              `Q = 2^r × 3^p × R = ${verification.Q}; F = ∏f mod m = ${verification.F}; Q^e mod m = ${verification.encrypted}.`,
              voting.id,
            );
          for (const item of verification.checks)
            log(7, `${item.ok ? '✓' : '✗'} ${item.label}`, voting.id);
        }}
      >
        Независимо проверить подсчёт
      </button>
      {check && (
        <div role="status">
          <h4>{check.valid ? 'Проверка пройдена' : 'Обнаружено несоответствие'}</h4>
          <ul>
            {check.checks.map((c, i) => (
              <li key={i}>
                {c.ok ? '✓' : '✗'} {c.label}
              </li>
            ))}
          </ul>
          <details>
            <summary>Вычисления проверки в браузере</summary>
            <p>Q = 2^r × 3^p × R = {check.Q}</p>
            <p>F = ∏fᵢ mod m = {check.F}</p>
            <p>Q^e mod m = {check.encrypted}</p>
          </details>
        </div>
      )}
    </div>
  );
}
