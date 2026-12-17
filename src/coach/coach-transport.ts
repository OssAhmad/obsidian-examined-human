// Provider requests from Obsidian go through requestUrl (no CORS limits, desktop and mobile). Replies
// arrive whole rather than streamed. The key is added here, only for the https origin it was saved
// for, and only to the two provider paths the coach uses.
import { requestUrl, type RequestUrlResponse } from 'obsidian';
import { HttpError, type Transport } from '../agent/loop.ts';
import { ANTHROPIC_VERSION } from '../agent/providers.ts';

const BODY_LIMIT = 4 * 1024 * 1024;

function abortable<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(new Error('Stopped.'));
    if (signal.aborted) return stop();
    signal.addEventListener('abort', stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

export function obsidianTransport(keyFor: (origin: string) => string | null): Transport {
  return {
    async send(request, onData, signal) {
      const url = new URL(request.url);
      if (url.protocol !== 'https:' || url.username || url.password) throw new Error('The coach only sends keys over https.');
      if (!/\/(?:chat\/completions|messages)$/.test(url.pathname)) throw new Error('That is not a chat address the coach uses.');
      if (request.body.length > BODY_LIMIT) throw new Error('The conversation is too long. Start a new one.');
      const key = keyFor(url.origin);
      if (!key) throw new Error(`No API key for ${url.host}. Add one in Settings → Coach.`);
      const headers: Record<string, string> = request.dialect === 'anthropic'
        ? { 'x-api-key': key, 'anthropic-version': ANTHROPIC_VERSION }
        : { authorization: `Bearer ${key}` };
      const response: RequestUrlResponse = await abortable(requestUrl({
        url: url.href, method: 'POST', contentType: 'application/json', headers, body: request.body, throw: false,
      }), signal);
      if (response.status < 200 || response.status > 299) throw new HttpError(response.status, (response.text ?? '').slice(0, 65536));
      onData(response.text);
    },
  };
}
