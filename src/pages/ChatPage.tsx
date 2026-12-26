import { Loader2 } from 'lucide-react';
import { useMatchStream } from '../lib/useMatchStream';
import { ChatPanel } from '../components/ChatPanel';

export function ChatPage() {
  const { messages, loading, error, refreshChat } = useMatchStream('demo');

  if (loading) {
    return (
      <div className="kb-card flex items-center justify-center gap-3 p-12 text-slate-300">
        <Loader2 className="h-5 w-5 animate-spin text-emerald-400" />
        <span>Loading fan chat...</span>
      </div>
    );
  }

  if (error) {
    return <div className="kb-card p-8 text-center text-rose-300">{error}</div>;
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="space-y-1">
        <h1 className="text-2xl font-extrabold text-white">Live Fan Chat</h1>
        <p className="text-sm text-slate-400">
          Real-time WebSocket chat protected by per-user rate limiting (5 msgs / 10s) and AI content moderation.
        </p>
      </div>
      <ChatPanel matchId="demo" messages={messages} tall onSent={() => void refreshChat()} />
    </div>
  );
}
