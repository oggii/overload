// AI texts (this branch only): written by Claude through the Claude Code CLI on this PC. The app computes every number
// and hands it over as facts; the model writes the sentences. Nothing is written until you press a button.
import { useEffect, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { call, useApp, useCall } from '../lib/api';
import { Section } from '../components/ui';
import { LANE_LABEL, LANES } from '../lib/format';

interface Reply { text: string; model: string; ms: number; cached: boolean }
export const TONES: [string, string][] = [['objective', 'Objective'], ['roast', 'Roast'], ['praise', 'Praise']];
export const MODELS: [string, string][] = [['haiku', 'Haiku: fastest'], ['sonnet', 'Sonnet: balanced'], ['opus', 'Opus: most thorough, slowest']];

/** Runs one AI call on demand and keeps its answer; a newer request wins over an older one still running. */
function useAi(name: string) {
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState<Reply | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = useRef(0);
  const ask = async (args: Record<string, unknown>) => {
    const mine = ++run.current;
    setBusy(true); setError(null);
    try { const r = await call<Reply>(name, args); if (mine === run.current) setReply(r); }
    catch (e: any) { if (mine === run.current) { setError(e.message); setReply(null); } }
    if (mine === run.current) setBusy(false);
  };
  return { busy, reply, error, ask, clear: () => { run.current++; setReply(null); setError(null); setBusy(false); } };
}

/** The answer as paragraphs. Text from the model is never run through the app's translator. */
function Answer({ reply, error, busy, waiting }: { reply: Reply | null; error: string | null; busy: boolean; waiting: string }) {
  if (busy) return <p className="px-4 py-3 text-label text-ash">{waiting}</p>;
  if (error) return <p className="px-4 py-3 text-label text-loss">{error}</p>;
  if (!reply) return null;
  return (
    <div className="px-4 py-3">
      <div data-no-i18n className="selectable flex max-w-[78ch] flex-col gap-2 text-[14px] leading-relaxed">{reply.text.split(/\n+/).filter((p) => p.trim()).map((p, i) => <p key={i}>{p}</p>)}</div>
      <p className="mt-2 text-meta text-dim">{`Written by Claude (${reply.model}) from the numbers on this page${reply.cached ? '' : ` in ${(reply.ms / 1000).toFixed(0)} s`}. The numbers are the app's; the wording is the model's.`}</p>
    </div>
  );
}

function ToneButtons({ tone, setTone }: { tone: string; setTone: (t: string) => void }) {
  return <div className="flex items-center gap-1.5" role="group" aria-label="Tone">{TONES.map(([id, label]) => <button key={id} type="button" aria-pressed={tone === id} className={`btn !h-7 ${tone === id ? '!border-rune !text-rune' : ''}`} onClick={() => setTone(id)}>{label}</button>)}</div>;
}
const title = (text: string) => <span className="flex items-center gap-2"><Sparkles size={16} className="text-rune" aria-hidden />{text}</span>;

/** Post-game: a written review of this game in one of three tones. */
export function AiReview({ id, riotId }: { id: string; riotId: string }) {
  const { settings, setSettings } = useApp();
  const tone = settings.ai?.tone || 'objective';
  const ai = useAi('ai:review');
  useEffect(() => { ai.clear(); }, [id, riotId]);
  const write = (t: string, fresh = false) => ai.ask({ id, riotId, tone: t, fresh });
  return (
    <Section title={title('AI review')} note="A written review of this game, from the numbers below"
      right={<div className="flex flex-wrap items-center gap-2"><ToneButtons tone={tone} setTone={(t) => { setSettings({ ai: { ...settings.ai, tone: t } }); if (ai.reply || ai.busy) write(t); }} />
        <button type="button" className="btn btn-primary !h-7" disabled={ai.busy} onClick={() => write(tone, !!ai.reply)}>{ai.busy ? 'Writing…' : ai.reply ? 'Write again' : 'Write the review'}</button></div>}>
      <Answer reply={ai.reply} error={ai.error} busy={ai.busy} waiting="Claude is reading the game. This takes a few seconds." />
      {!ai.reply && !ai.error && !ai.busy && <p className="px-4 py-3 text-label text-dim">Nothing is sent until you press the button. It uses the Claude Code sign-in on this PC.</p>}
    </Section>
  );
}

/** Lens: an analysis of the recent ranked games, and questions about them. */
export function AiCoach({ riotId, pages }: { riotId: string; pages: number }) {
  const { settings } = useApp();
  const tone = settings.ai?.tone || 'objective';
  const [lane, setLane] = useState('');
  const [q, setQ] = useState('');
  const analysis = useAi('ai:analysis');
  const answer = useAi('ai:ask');
  useEffect(() => { analysis.clear(); answer.clear(); }, [riotId]);
  return (
    <Section title={title('AI coach')} note="Your recent ranked games in words, and answers to your questions about them">
      <div className="flex flex-wrap items-center gap-2 border-b hair px-4 py-3">
        <select className="input !h-8" value={lane} onChange={(e) => setLane(e.target.value)} aria-label="Lane"><option value="">All lanes</option>{LANES.map((l) => <option key={l} value={l}>{LANE_LABEL[l]}</option>)}</select>
        <button type="button" className="btn btn-primary !h-8" disabled={analysis.busy} onClick={() => analysis.ask({ riotId, pages, lane: lane || undefined, tone, fresh: !!analysis.reply })}>{analysis.busy ? 'Writing…' : analysis.reply ? 'Write again' : 'Analyse my games'}</button>
        <span className="text-meta text-dim">Strengths, weaknesses and what to practise first</span>
      </div>
      <Answer reply={analysis.reply} error={analysis.error} busy={analysis.busy} waiting="Claude is reading your numbers. This takes a few seconds." />
      <form className="flex flex-wrap items-center gap-2 border-t hair px-4 py-3" onSubmit={(e) => { e.preventDefault(); if (q.trim().length >= 5) answer.ask({ riotId, pages, question: q }); }}>
        <input className="input !h-8 min-w-[260px] flex-1" maxLength={400} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask about your games: why do I lose lane against Zed?" aria-label="Question about your games" />
        <button type="submit" className="btn !h-8" disabled={answer.busy || q.trim().length < 5}>{answer.busy ? 'Thinking…' : 'Ask'}</button>
      </form>
      <Answer reply={answer.reply} error={answer.error} busy={answer.busy} waiting="Claude is looking through your last 60 games." />
    </Section>
  );
}

/** Live: three lines for the lane about to be played. */
export function AiBriefing({ champion, opponent, lane }: { champion?: string; opponent?: string; lane?: string }) {
  const ai = useAi('ai:briefing');
  useEffect(() => { ai.clear(); }, [champion, opponent]);
  if (!champion || !opponent) return null;
  return (
    <Section title={title('AI briefing')} note="Three lines for this lane" right={<button type="button" className="btn btn-primary !h-7" disabled={ai.busy} onClick={() => ai.ask({ champion, opponent, lane, fresh: !!ai.reply })}>{ai.busy ? 'Writing…' : ai.reply ? 'Write again' : 'Brief me'}</button>}>
      <Answer reply={ai.reply} error={ai.error} busy={ai.busy} waiting="Claude is writing the briefing." />
      {!ai.reply && !ai.error && !ai.busy && <p className="px-4 py-3 text-label text-dim">The first two lines are the model's general knowledge of the two champions and may be older than the patch. The third is your own record and note.</p>}
    </Section>
  );
}

/** Settings: whether Claude Code is there, which model writes, and a test. */
export function AiSettings() {
  const { settings, setSettings } = useApp();
  const st = useCall<{ found: boolean; path?: string; version?: string; model: string }>('ai:status', {}, 'ai');
  const test = useAi('ai:ask');
  const row = 'flex items-center justify-between gap-4 border-b hair px-4 py-2.5 last:border-b-0';
  const label = (a: string, b: string) => <span><span className="block text-[14px] font-semibold">{a}</span><span className="block text-label text-ash">{b}</span></span>;
  return (
    <Section title="AI texts" note="Written by Claude through Claude Code on this PC">
      <div className={row}>{label('Claude Code', st.loading && !st.data ? 'Looking for it' : st.data?.found ? `Found: ${st.data.version || 'version unknown'}` : 'Not found. Install it with npm install -g @anthropic-ai/claude-code, run "claude" once and sign in.')}
        <span className={`text-label font-semibold ${st.data?.found ? 'text-win' : 'text-loss'}`}>{st.data ? (st.data.found ? 'Ready' : 'Missing') : ''}</span></div>
      <div className={row}>{label('Model', 'Reviews and answers use your Claude plan. Sonnet is a good default.')}
        <select className="input" value={settings.ai?.model || 'sonnet'} onChange={(e) => setSettings({ ai: { ...settings.ai, model: e.target.value } })} aria-label="Model">{MODELS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
      <div className={row}>{label('Tone of reviews', 'Also switchable on the review itself.')}<ToneButtons tone={settings.ai?.tone || 'objective'} setTone={(t) => setSettings({ ai: { ...settings.ai, tone: t } })} /></div>
      <div className={row}>{label('Path to claude.exe', 'Only needed when Claude Code is not found by itself.')}
        <input className="input w-[320px]" defaultValue={settings.ai?.cli || ''} placeholder="found automatically" aria-label="Path to claude.exe" onBlur={(e) => { if (e.target.value.trim() !== (settings.ai?.cli || '')) setSettings({ ai: { ...settings.ai, cli: e.target.value.trim() } }).then(st.reload); }} /></div>
      <div className={row}>{label('Test', 'Asks one question about your last games.')}<button type="button" className="btn" disabled={test.busy || !st.data?.found} onClick={() => test.ask({ question: 'In one sentence: on which champion did I win most often?', fresh: true })}>{test.busy ? 'Asking…' : 'Run the test'}</button></div>
      <Answer reply={test.reply} error={test.error} busy={test.busy} waiting="Waiting for Claude." />
    </Section>
  );
}
