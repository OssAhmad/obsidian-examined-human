export type AnalysisValue = string | number | null;
export type AnalysisParameters = Record<string, AnalysisValue>;
export interface AnalysisQuery {
  sql: string;
  params: AnalysisParameters;
  rowLimit?: number;
}
export interface AnalysisResult {
  columns: string[];
  rows: AnalysisValue[][];
  truncated: boolean;
}
export const ANALYSIS_LIMITS = {
  sqlCharacters: 32_768,
  rows: 5_000,
  columns: 64,
  cellCharacters: 100_000,
  resultCharacters: 2_000_000,
  queryMilliseconds: 5_000,
  initializeMilliseconds: 20_000,
  databaseBytes: 128 * 1024 * 1024,
} as const;

export type WorkerRequest =
  | { id: number; kind: 'initialize'; bytes: ArrayBuffer; wasm: ArrayBuffer }
  | { id: number; kind: 'query'; query: AnalysisQuery };
export type WorkerResponse =
  | { id: number; ok: true; result?: AnalysisResult }
  | { id: number; ok: false; error: string };
