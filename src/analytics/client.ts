import workerProgram from 'eh:analytics-worker';
import wasmBinary from 'sql.js/dist/sql-wasm.wasm';
import { isWorkerResponse } from './message-validation.ts';
import { ANALYSIS_LIMITS, type AnalysisQuery, type AnalysisResult, type WorkerRequest, type WorkerResponse } from './types.ts';

type RequestPayload = Omit<Extract<WorkerRequest, { kind: 'initialize' }>, 'id'> | Omit<Extract<WorkerRequest, { kind: 'query' }>, 'id'>;

/** Serializes analytical requests against one in-memory snapshot. A timed-out
 * query destroys the entire worker, so execution cannot keep blocking a view. */
export class AnalyticsClient {
  private worker: Worker | null = null;
  private path: string | null = null;
  private generation = 0;
  private sequence = 0;
  private tail: Promise<unknown> = Promise.resolve();
  private rejectPending: ((reason: Error) => void) | null = null;

  constructor(private readSource: (path: string) => Promise<Uint8Array>) {}

  async query(path: string, query: AnalysisQuery): Promise<AnalysisResult> {
    const generation = this.generation;
    const operation = this.tail.then(async () => {
      if (generation !== this.generation) throw new Error('Analysis refresh superseded.');
      if (!this.worker || this.path !== path) await this.initialize(path, generation);
      if (generation !== this.generation) throw new Error('Analysis refresh superseded.');
      const reply = await this.send({ kind: 'query', query }, ANALYSIS_LIMITS.queryMilliseconds);
      if (!reply.result) throw new Error('No analytical result was returned.');
      return reply.result;
    });
    this.tail = operation.catch(() => {});
    return operation;
  }

  invalidate(): void {
    this.generation++;
    this.resetWorker(new Error('Analysis refresh superseded.'));
    this.tail = Promise.resolve();
  }

  private resetWorker(reason?: Error): void {
    const reject = this.rejectPending;
    this.rejectPending = null;
    this.worker?.terminate();
    this.worker = null;
    this.path = null;
    if (reason) reject?.(reason);
  }

  private async initialize(path: string, generation: number): Promise<void> {
    this.resetWorker();
    const bytes = await this.readSource(path);
    if (generation !== this.generation) throw new Error('Analysis refresh superseded.');
    if (bytes.byteLength > ANALYSIS_LIMITS.databaseBytes) throw new Error('Database is too large for an analytical snapshot.');
    if (typeof Worker === 'undefined') throw new Error('This Obsidian environment does not support isolated analytical workers.');
    const url = URL.createObjectURL(new Blob([workerProgram], { type: 'text/javascript' }));
    try {
      this.worker = new Worker(url);
    } catch {
      throw new Error('Unable to start an isolated analytical worker in this environment.');
    } finally {
      URL.revokeObjectURL(url);
    }
    const snapshot = bytes.slice().buffer;
    const wasm = wasmBinary.slice().buffer;
    try {
      await this.send({ kind: 'initialize', bytes: snapshot, wasm }, ANALYSIS_LIMITS.initializeMilliseconds, [snapshot, wasm]);
      this.path = path;
    } catch (error) {
      if (generation === this.generation) this.resetWorker();
      throw error;
    }
  }

  private send(payload: RequestPayload, milliseconds: number, transfer: Transferable[] = []): Promise<Extract<WorkerResponse, { ok: true }>> {
    const worker = this.worker;
    if (!worker) return Promise.reject(new Error('Analytical worker unavailable.'));
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        window.clearTimeout(timer);
        worker.onmessage = null;
        worker.onerror = null;
        if (this.rejectPending === fail) this.rejectPending = null;
      };
      const fail = (error: Error) => { cleanup(); reject(error); };
      const timer = window.setTimeout(() => {
        this.resetWorker(new Error('Analytical query timed out. Narrow the query or date range.'));
      }, milliseconds);
      this.rejectPending = fail;
      worker.onerror = () => {
        this.resetWorker(new Error('The isolated analytical worker stopped. Refresh or simplify the query.'));
      };
      worker.onmessage = (event: MessageEvent<unknown>) => {
        const reply = event.data;
        if (!isWorkerResponse(reply)) {
          this.resetWorker(new Error('The analytical worker returned an invalid response. Refresh and retry.'));
          return;
        }
        if (reply.id !== id) return;
        cleanup();
        if (reply.ok) resolve(reply);
        else reject(new Error(reply.error));
      };
      try {
        worker.postMessage({ ...payload, id }, transfer);
      } catch {
        this.resetWorker(new Error('Could not send data to the analytical worker.'));
      }
    });
  }
}
