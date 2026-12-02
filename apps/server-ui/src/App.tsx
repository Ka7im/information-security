import { AuthJournal } from '@app/ui/AuthJournal';
import { useUserManagement } from './hooks/useUserManagement';
import { CreateUserForm } from './components/CreateUserForm';
import { UserList } from './components/UserList';
import { ServerConsole } from './components/ServerConsole';
import { ServerChat } from './components/ServerChat';
import { Voting } from '@app/ui/Voting';
export default function App() {
  const management = useUserManagement();
  const { connected, users, loading, logs, clearLogs } = management;
  return (
    <main>
      <header>
        <div>
          <div className="eyebrow">Информационная безопасность / Сервер</div>
          <h1>Управление пользователями</h1>
          <p>Учётные записи и параметры RSA в одном месте.</p>
        </div>
        <span role="status" className={`status ${connected ? 'online' : ''}`}>
          ● {connected ? 'Сервер подключён' : 'Переподключение…'}
        </span>
      </header>
      <ServerConsole connected={connected} users={users.length} />
      <div className="grid">
        <CreateUserForm {...management} />
        <UserList users={users} loading={loading} />
      </div>
      <ServerChat messages={management.messages} disabled={!connected} onReply={management.reply} />
      <Voting
        connection={management.connection}
        appendLog={management.appendLog}
        connected={connected}
        revision={management.revision}
        admin
        busy={management.busy}
      />
      <AuthJournal logs={logs} onClear={clearLogs} />
    </main>
  );
}
