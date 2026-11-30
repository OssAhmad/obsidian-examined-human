import initSqlJs, { type SqlJsStatic } from 'sql.js';
import wasmBinary from 'sql.js/dist/sql-wasm.wasm';

let sqlPromise: Promise<SqlJsStatic> | null = null;

export function getSqlJs(): Promise<SqlJsStatic> {
  // Allocate the WASM input once, not at every dashboard query.
  sqlPromise ??= initSqlJs({
    wasmBinary: wasmBinary.slice().buffer,
    locateFile: () => '',
  });
  return sqlPromise;
}
