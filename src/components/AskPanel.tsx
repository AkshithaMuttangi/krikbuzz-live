import { useState, type FormEvent } from 'react';
import { Database, Loader2, Send, Sparkles } from 'lucide-react';
import { apiRequest, ApiError } from '../lib/api';
import type { AskResponse } from '../types';

const SUGGESTED_QUESTIONS = [
  'Who is the top scorer?',
  'What is the current score?',
  'What is the current run rate?',
  'Who is currently batting?',
  'Who has taken the most wickets?',
  'What happened in the last delivery?',
  'How many runs were scored in the previous over?',
];

interface QaEntry {
  question: string;
  response: AskResponse;
}

export function AskPanel({ matchId, compact = false }: { matchId: string; compact?: boolean }) {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<QaEntry[]>([]);

  async function askQuestion(qText: string) {
    const clean = qText.trim();
    if (!clean) return;
    setLoading(true);
    setError(null);
    try {
      const response = await apiRequest<AskResponse>(
        `/api/matches/${encodeURIComponent(matchId)}/ask`,
        {
          method: 'POST',
          body: JSON.stringify({ question: clean }),
        }
      );
      setHistory((prev) => [{ question: clean, response }, ...prev.slice(0, 9)]);
      setQuestion('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to ask the assistant right now.');
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void askQuestion(question);
  }

  return (
    <section className="kb-card p-5 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-bold text-white">
            <Sparkles className="h-4 w-4 text-emerald-400" />
            Ask the Match
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Strictly grounded in live PostgreSQL match facts — never invents stats.
          </p>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 border border-sky-500/30 px-2.5 py-0.5 text-[10px] font-semibold text-sky-300 shrink-0">
          <Database className="h-3 w-3" /> SQL Grounded
        </span>
      </div>

      {/* Quick chips */}
      <div className="flex flex-wrap gap-1.5">
        {(compact ? SUGGESTED_QUESTIONS.slice(0, 4) : SUGGESTED_QUESTIONS).map((q) => (
          <button
            key={q}
            type="button"
            disabled={loading}
            onClick={() => void askQuestion(q)}
            className="rounded-full border border-slate-700/80 bg-slate-900/70 px-2.5 py-1 text-[11px] text-slate-300 hover:border-emerald-500/50 hover:text-emerald-200 transition cursor-pointer disabled:opacity-50"
          >
            {q}
          </button>
        ))}
      </div>

      {/* Input */}
      <form onSubmit={handleSubmit} className="flex items-center gap-2">
        <label htmlFor={`ask-input-${compact ? 'mini' : 'full'}`} className="sr-only">
          Ask a question about the match
        </label>
        <input
          id={`ask-input-${compact ? 'mini' : 'full'}`}
          type="text"
          maxLength={300}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask about score, run rate, top scorer, last ball..."
          className="kb-input py-2 text-sm"
        />
        <button
          type="submit"
          disabled={loading || !question.trim()}
          className="kb-btn-primary px-3.5 py-2 shrink-0"
          aria-label="Ask"
        >
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        </button>
      </form>

      {error && (
        <p role="alert" className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {error}
        </p>
      )}

      {/* Answers */}
      {history.length > 0 && (
        <div className={`space-y-2.5 overflow-y-auto ${compact ? 'max-h-60' : 'max-h-[420px]'}`}>
          {history.map((item, idx) => (
            <div
              key={`${idx}-${item.question}`}
              className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-3.5 space-y-1.5 animate-slide-in"
            >
              <p className="text-xs font-semibold text-emerald-300">Q: {item.question}</p>
              <p className="text-sm text-slate-100 leading-relaxed">{item.response.answer}</p>
              <div className="flex items-center gap-2 pt-0.5 text-[10px] text-slate-500">
                <span
                  className={`rounded px-1.5 py-0.5 font-semibold uppercase ${
                    item.response.supported
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-amber-500/15 text-amber-300'
                  }`}
                >
                  {item.response.supported ? 'Verified Fact' : 'Refused (No Data)'}
                </span>
                <span>via {item.response.provider}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
