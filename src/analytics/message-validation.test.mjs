import assert from 'node:assert/strict';
import test from 'node:test';
import { isWorkerRequest, isWorkerResponse } from './message-validation.ts';

test('analytics workers narrow incoming structured-clone data at the message boundary', () => {
  assert.equal(isWorkerRequest({id:1,kind:'initialize',bytes:new ArrayBuffer(16),wasm:new ArrayBuffer(8)}),true);
  assert.equal(isWorkerRequest({id:2,kind:'query',query:{sql:'SELECT 1',params:{limit:2}}}),true);
  assert.equal(isWorkerRequest({id:2,kind:'query',query:{sql:1,params:{}}}),false);
  assert.equal(isWorkerRequest({id:2,kind:'query',query:{sql:'SELECT 1',params:{limit:{}}}}),false);
  assert.equal(isWorkerResponse({id:1,ok:true}),true);
  assert.equal(isWorkerResponse({id:2,ok:true,result:{columns:['col'],rows:[[1]],truncated:false}}),true);
  assert.equal(isWorkerResponse({id:2,ok:true,result:{columns:['col'],rows:[[{value:1}]],truncated:false}}),false);
  assert.equal(isWorkerResponse({id:2,ok:false,error:'Invalid parameters'}),true);
  assert.equal(isWorkerResponse({id:'2',ok:false,error:'Invalid parameters'}),false);
});
