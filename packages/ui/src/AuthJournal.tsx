import type { AuthLog } from '@app/shared';

export function AuthJournal({ logs, onClear }: { logs: AuthLog[]; onClear: () => void }) {
  return (
    <section className="panel auth-journal">
      <div className="parameter-head">
        <h2>Журнал авторизации, обмена ключами и голосования</h2>
        <button type="button" className="secondary" onClick={onClear}>
          Очистить
        </button>
      </div>
      <div
        role="log"
        aria-live="polite"
        aria-label="Этапы авторизации, обмена ключами и голосования"
      >
        {!logs.length && (
          <p className="muted">Здесь появятся этапы входа, обмена DH и голосования.</p>
        )}
        {logs.map((entry) => (
          <article key={entry.id}>
            <small>
              {new Date(entry.time).toLocaleTimeString('ru-RU')} ·{' '}
              {entry.side === 'client' ? 'Клиент' : 'Сервер'} ·{' '}
              {entry.category === 'voting' ? 'Голосование' : 'Авторизация / DH'} · Этап {entry.step}{' '}
              · {entry.category === 'voting' ? 'Контекст' : 'Попытка'} {entry.attemptId}
            </small>
            <p>{entry.message}</p>
          </article>
        ))}
      </div>
    </section>
  );
}
