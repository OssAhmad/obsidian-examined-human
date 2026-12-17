// Opt-in timing log for profiling on a device. Turn it on with localStorage['eh.timing']='1' and read
// window.__ehTimings from DevTools. Off by default; recording is a no-op then.
type Entry = { label: string; ms: number; at: number };
const entries: Entry[] = [];
(globalThis as Record<string, unknown>).__ehTimings = entries;
function enabled() {
  try { return localStorage.getItem('eh.timing') === '1'; } catch { return false; }
}
export function record(label: string, ms: number) {
  if (!enabled()) return;
  entries.push({ label, ms: Math.round(ms), at: Date.now() });
  if (entries.length > 400) entries.shift();
}
export async function timed<T>(label: string, run: () => Promise<T> | T): Promise<T> {
  const start = performance.now();
  try { return await run(); } finally { record(label, performance.now() - start); }
}
