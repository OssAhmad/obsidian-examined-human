import { Model, type Context, type Edit, type ImportMode, type Queries, type Source } from './model.ts';
import { Snapshot } from './snapshot.ts';

type Task =
  | { kind: 'open'; name: string; bytes: Uint8Array }
  | { kind: 'create'; name: string }
  | { kind: 'query'; key: keyof Queries; args: unknown[] }
  | { kind: 'edit'; checksum: string; edit: Edit }
  | { kind: 'preview'; mode: ImportMode; source: Source };
export type Request = Task & { ctx: Context; id: number };

let model: Model | undefined;
async function respond(request: Request) {
  const { ctx } = request;
  if (request.kind === 'open') {
    const { snapshot, profile } = await Snapshot.load(request.name, request.bytes);
    model?.data.reader.close();
    model = new Model(snapshot);
    return { profile, checksum: snapshot.checksum };
  }
  if (request.kind === 'create') return { stage: await Model.create(request.name, ctx.settings) };
  if (!model) throw new Error('Open an EH database first.');
  if (request.kind === 'preview') return model.preview(ctx, request.mode, request.source);
  if (request.kind === 'edit') return model.edit(ctx, request.checksum, request.edit);
  const queries = model.queries(ctx);
  if (!Object.hasOwn(queries, request.key)) throw new Error('Unknown report.');
  return (queries[request.key] as (...args: unknown[]) => unknown)(...request.args);
}

const port = self as unknown as { postMessage(data: unknown, transfer: Transferable[]): void };
let queue = Promise.resolve();
self.onmessage = ({ data }: MessageEvent<Request>) => {
  queue = queue.then(async () => {
    try {
      const result = await respond(data);
      const transfer = result && typeof result === 'object' && 'stage' in result
        ? [(result as {stage: {bytes: Uint8Array}}).stage.bytes.buffer as ArrayBuffer] : [];
      port.postMessage({ id: data.id, result }, transfer);
    } catch (error) {
      port.postMessage({ id: data.id, error: error instanceof Error ? error.message : 'Unable to open this record.' }, []);
    }
  });
};
export type { Task };
