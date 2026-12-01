import { useEffect, useMemo, useState, type FormEvent } from 'react';

type Message = {
  id: string;
  peer: { clientId: string; login: string };
  side: 'client' | 'server';
  text: string;
};

export function ServerChat({
  messages,
  disabled,
  onReply,
}: {
  messages: Message[];
  disabled: boolean;
  onReply: (peer: Message['peer'], text: string) => Promise<void>;
}) {
  const peers = useMemo(
    () => [...new Map(messages.map((message) => [message.peer.clientId, message.peer])).values()],
    [messages],
  );
  const [selectedId, setSelectedId] = useState('');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!selectedId && peers[0]) setSelectedId(peers[0].clientId);
  }, [peers, selectedId]);

  const selected = peers.find((peer) => peer.clientId === selectedId);
  const conversation = messages.filter((message) => message.peer.clientId === selectedId);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!selected || !text.trim()) return;
    setSending(true);
    setError('');
    try {
      await onReply(selected, text.trim());
      setText('');
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="panel server-chat" aria-label="Сообщения клиентов">
      <div className="chat-title">
        <div>
          <h2>Сообщения клиентов</h2>
          <p>
            Переписка сохраняется между сессиями. Ответы шифруются перед доставкой подключённому
            клиенту.
          </p>
        </div>
        <span className="cipher-badge">🔒 AES-128-GCM</span>
      </div>
      {!peers.length ? (
        <p className="empty">Новые сообщения появятся здесь после завершения клиентом обмена DH.</p>
      ) : (
        <div className="server-chat-layout">
          <div className="chat-peers" role="list" aria-label="Клиенты">
            {peers.map((peer) => (
              <button
                type="button"
                key={peer.clientId}
                className={peer.clientId === selectedId ? 'peer active' : 'peer'}
                onClick={() => setSelectedId(peer.clientId)}
              >
                {peer.login}
              </button>
            ))}
          </div>
          <div>
            <div className="messages" role="log" aria-live="polite">
              {conversation.map((message) => (
                <article className={`message ${message.side}`} key={message.id}>
                  <small>{message.side === 'client' ? message.peer.login : 'Сервер'}</small>
                  <div>{message.text}</div>
                </article>
              ))}
            </div>
            <form className="chat-form" onSubmit={(event) => void submit(event)}>
              <input
                aria-label="Ответ клиенту"
                value={text}
                maxLength={2000}
                disabled={disabled || sending}
                onChange={(event) => setText(event.target.value)}
                placeholder="Введите ответ…"
              />
              <button disabled={disabled || sending || !text.trim()} type="submit">
                Отправить
              </button>
            </form>
            {error && <p className="error">{error}</p>}
          </div>
        </div>
      )}
    </section>
  );
}
