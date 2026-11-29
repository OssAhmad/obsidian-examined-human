declare module '*.wasm' {
  const bytes: Uint8Array;
  export default bytes;
}

declare module '*.sql' {
  const sql: string;
  export default sql;
}
declare module 'eh:analytics-worker' {
  const source: string;
  export default source;
}
