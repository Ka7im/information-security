export function ServerConsole({ connected, users }: { connected: boolean; users: number }) {
  return (
    <section className="panel server-console" aria-label="Консоль сервера">
      <div>
        <div className="eyebrow">Оконный интерфейс сервера</div>
        <h2>Консоль защищённого мессенджера</h2>
        <p>
          Сервер принимает AES-128-GCM пакеты, проверяет тег аутентификации и отправляет
          зашифрованный ответ в рамках сессионного ключа DH.
        </p>
      </div>
      <div className="server-metrics">
        <div>
          <small>WebSocket backend</small>
          <strong className={connected ? 'metric-online' : 'metric-offline'}>
            {connected ? 'Подключён' : 'Недоступен'}
          </strong>
        </div>
        <div>
          <small>Пользователей</small>
          <strong>{users}</strong>
        </div>
        <div>
          <small>Режим сообщений</small>
          <strong>AES-128-GCM</strong>
        </div>
      </div>
    </section>
  );
}
