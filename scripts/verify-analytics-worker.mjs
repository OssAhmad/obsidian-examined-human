/** Smoke-test the exact browser-target worker bundle with a local Worker thread.
 * No real database, vault adapter, or network is used. */
import { build } from 'esbuild';
import { Worker } from 'node:worker_threads';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { createSchemaV1Database } from '../test-support/database.mjs';

const require = createRequire(import.meta.url);
const db = createSchemaV1Database();
db.run("INSERT INTO engagements(name,type_id) SELECT 'Demo',id FROM engagement_types WHERE code='course'");
const bytes = db.export();
const wasm = await readFile(require.resolve('sql.js/dist/sql-wasm.wasm'));
const workerCode = (await build({ entryPoints: ['src/analytics/worker.ts'], bundle:true, write:false, platform:'browser', format:'iife', target:'es2018' })).outputFiles[0].text;
const worker = new Worker(
  'const { parentPort } = require("node:worker_threads");\n' +
  'globalThis.fetch = () => { throw new Error("Unexpected network fetch inside analytical worker."); };\n' +
  'globalThis.XMLHttpRequest = function () { throw new Error("Unexpected XMLHttpRequest inside analytical worker."); };\n' +
  'globalThis.self = { postMessage: m => parentPort.postMessage(m), location: { href: "blob:local-test" } };\n' +
  'globalThis.importScripts = () => {};\n' + workerCode +
  '\nparentPort.on("message", data => self.onmessage({ data }));',
  { eval: true }
);
let id = 0;
function send(payload) {
  return new Promise((resolve, reject) => {
    const current = ++id;
    const timeout = setTimeout(() => { cleanup(); reject(new Error('Worker did not respond')); }, 10000);
    const cleanup = () => { clearTimeout(timeout); worker.off('message', onMessage); worker.off('error', onError); };
    const onMessage = message => { if (message.id === current) { cleanup(); resolve(message); } };
    const onError = error => { cleanup(); reject(error); };
    worker.on('message', onMessage); worker.on('error', onError);
    worker.postMessage({ ...payload, id:current });
  });
}
try {
  const initialized = await send({kind:'initialize', bytes:bytes.slice().buffer, wasm:Uint8Array.from(wasm).buffer});
  assert.equal(initialized.ok,true, initialized.error);
  const result = await send({kind:'query',query:{sql:'SELECT name FROM engagements',params:{}}});
  assert.equal(result.ok,true,result.error);
  assert.deepEqual(result.result.rows,[['Demo']]);
  const rejected = await send({kind:'query',query:{sql:'DELETE FROM engagements',params:{}}});
  assert.equal(rejected.ok,false);
  const next = await send({kind:'query',query:{sql:'SELECT COUNT(*) FROM engagements',params:{}}});
  assert.deepEqual(next.result.rows,[[1]]);
  assert.deepEqual(db.export(),bytes);
  console.log('Bundled analytical worker smoke test passed.');
} finally { await worker.terminate(); db.close(); }
