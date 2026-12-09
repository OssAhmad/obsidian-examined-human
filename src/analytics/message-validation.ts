import type { AnalysisQuery, AnalysisResult, AnalysisValue, WorkerRequest, WorkerResponse } from './types.ts';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isMessageId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function isAnalysisValue(value: unknown): value is AnalysisValue {
  return value === null || typeof value === 'number' || typeof value === 'string';
}

function isAnalysisQuery(value: unknown): value is AnalysisQuery {
  return isRecord(value) && typeof value.sql === 'string' && isRecord(value.params)
    && Object.values(value.params).every(isAnalysisValue);
}

function isAnalysisResult(value: unknown): value is AnalysisResult {
  return isRecord(value) && typeof value.truncated === 'boolean'
    && Array.isArray(value.columns) && value.columns.every((column: unknown) => typeof column === 'string')
    && Array.isArray(value.rows) && value.rows.every((row: unknown) => Array.isArray(row) && row.every(isAnalysisValue));
}

export function isWorkerRequest(value: unknown): value is WorkerRequest {
  if (!isRecord(value) || !isMessageId(value.id)) return false;
  switch (value.kind) {
    case 'initialize': return value.bytes instanceof ArrayBuffer && value.wasm instanceof ArrayBuffer;
    case 'query': return isAnalysisQuery(value.query);
    default: return false;
  }
}

export function isWorkerResponse(value: unknown): value is WorkerResponse {
  if (!isRecord(value) || !isMessageId(value.id)) return false;
  if (value.ok === true) return value.result === undefined || isAnalysisResult(value.result);
  return value.ok === false && typeof value.error === 'string';
}
