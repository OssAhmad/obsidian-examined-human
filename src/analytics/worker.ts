import initSqlJs, { type Database } from 'sql.js';
import { runAnalysisQuery } from './query.ts';
import { isWorkerRequest } from './message-validation.ts';
import type { WorkerResponse } from './types.ts';

const worker = self as unknown as {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  postMessage(message: WorkerResponse): void;
};
let db: Database | null = null;

worker.onmessage = event => {
  const request = event.data;
  if (!isWorkerRequest(request)) return;
  void (async () => {
    try {
      if (request.kind === 'initialize') {
        const SQL = await initSqlJs({ wasmBinary: request.wasm, locateFile: () => '' });
        db?.close();
        db = new SQL.Database(new Uint8Array(request.bytes));
        db.run('PRAGMA query_only = ON');
        worker.postMessage({ id: request.id, ok: true });
      } else {
        if (!db) throw new Error('Analytical snapshot is not initialized.');
        const result = runAnalysisQuery(db, request.query);
        worker.postMessage({ id: request.id, ok: true, result });
      }
    } catch (error) {
      worker.postMessage({ id: request.id, ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  })();
};
