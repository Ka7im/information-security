import { useState, type FormEvent } from 'react';

export function Chat({
  messages,
  disabled,
  onSend,
}: {
  messages: { id: string; side: 'client' | 'server'; text: string }[];
  disabled: boolean;
  onSend: (text: string) => Promise<void>;
}) {
  const [text, setText] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault();
    const value = text;
    if (!value.trim()) return;
    setText('');
    await onSend(value);
  }
  return (
    <section className="panel chat" aria-label="Защищённый чат">
      <div className="chat-title">
        <div>
          <h2>Защищённый мессенджер</h2>
          <p>AES-128-GCM · новый IV для каждого сообщения</p>
        </div>
        <span className="cipher-badge">🔒 Шифрование активно</span>
      </div>
      <div className="messages" role="log" aria-live="polite">
        {messages.length ? (
          messages.map((message) => (
            <article key={message.id} className={`message ${message.side}`}>
              <small>{message.side === 'client' ? 'Вы' : 'Сервер'}</small>
              <div>{message.text}</div>
            </article>
          ))
        ) : (
          <p className="empty">Отправьте первое зашифрованное сообщение серверу.</p>
        )}
      </div>
      <form className="chat-form" onSubmit={(event) => void submit(event)}>
        <input
          aria-label="Текст сообщения"
          value={text}
          maxLength={2000}
          disabled={disabled}
          onChange={(event) => setText(event.target.value)}
          placeholder="Введите сообщение…"
        />
        <button disabled={disabled || !text.trim()} type="submit">
          Отправить
        </button>
      </form>
    </section>
  );
}
