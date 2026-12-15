import type { Context, Edit, ImportMode, Preview, Queries, QueryResult } from './model.ts';
import type { DatabaseInspection } from '../../src/read-models/database-inspection.ts';
import type { Stage } from './snapshot.ts';
import type { Task } from './worker.ts';

export interface Device { name: string; folder?: string; files?: string[]; lock: boolean }
export interface Profile {profile:DatabaseInspection; checksum:string}
type Reply = {id:number; value?:unknown; error?:string; result?:unknown};
type Waiter = {resolve:(value:unknown)=>void; reject:(error:Error)=>void};
let id = 0;
const pending = new Map<number, Waiter>();
let port: MessagePort;
export const connected = new Promise<void>(resolve => {
  window.addEventListener('message', event => {
    if (port || event.data !== 'eh' || !event.ports[0] || (event.source && event.source !== window)) return;
    port = event.ports[0];
    port.onmessage = message => {
      const reply = JSON.parse(message.data) as Reply;
      const waiter = pending.get(reply.id);
      if (reply.error) waiter?.reject(new Error(reply.error));
      else waiter?.resolve(reply.value);
      pending.delete(reply.id);
    };
    resolve();
  });
});
export function host<T>(action:string, fields:object = {}):Promise<T> {
  const request = ++id;
  return new Promise<T>((resolve,reject) => {
    pending.set(request, { resolve: value => resolve(value as T), reject });
    port.postMessage(JSON.stringify({ id: request, action, ...fields }));
  });
}
async function download(length:number) {
  const bytes = new Uint8Array(length);
  for (let offset=0;offset<length;) {
    const part = atob(await host<string>('part',{offset}));
    if (!part.length) throw new Error('Incomplete file received.');
    for (let i=0;i<part.length;i++) bytes[offset++]=part.charCodeAt(i);
  }
  return bytes;
}
export async function persist({bytes,...metadata}:Stage,keep:number) {
  await host('begin',{length:bytes.length});
  for (let i=0;i<bytes.length;i+=196608) {
    const part=bytes.subarray(i,i+196608);
    let value='';
    for (let j=0;j<part.length;j+=8192) value+=String.fromCharCode(...part.subarray(j,j+8192));
    await host('chunk',{data:btoa(value)});
  }
  return host<{backup:string;warning:string}>('save',{...metadata,keep});
}
export class Session {
  private worker = new Worker('worker.js');
  private waiting = new Map<number, Waiter>();
  private dead = false;
  stamp='';
  checksum='';
  constructor(readonly name:string, private context:()=>Context) {
    this.worker.onmessage=({data}:MessageEvent<Reply>)=>{
      const waiter=this.waiting.get(data.id);
      if(data.error) waiter?.reject(new Error(data.error));
      else waiter?.resolve(data.result);
      this.waiting.delete(data.id);
    };
    this.worker.onerror=()=>this.close('The database worker stopped. Refresh to reopen your file.');
  }
  close(message='View closed.') {
    this.worker.terminate();
    this.dead=true;
    for(const pending of this.waiting.values()) pending.reject(new Error(message));
    this.waiting.clear();
  }
  private request<T>(task:Task,transfer:Transferable[]=[]):Promise<T> {
    const request=++id;
    return new Promise<T>((resolve,reject)=>{
      if(this.dead) return reject(new Error('Refresh to reopen the database.'));
      const timer=setTimeout(()=>this.close('The operation took too long. Refresh to reopen the database.'),45000);
      this.waiting.set(request,{
        resolve:value=>{clearTimeout(timer);resolve(value as T);},
        reject:error=>{clearTimeout(timer);reject(error);},
      });
      this.worker.postMessage({...task,ctx:this.context(),id:request},transfer);
    });
  }
  async open() {
    const file=await host<{length:number;stamp:string}>('open',{name:this.name});
    const bytes=await download(file.length);
    const loaded=await this.request<Profile>({kind:'open',bytes,name:this.name},[bytes.buffer]);
    this.checksum=loaded.checksum;
    this.stamp=file.stamp;
    if(!await host<boolean>('remember',{name:this.name}))throw new Error('Could not remember this database. Please check device storage.');
    return loaded.profile;
  }
  create(){return this.request<{stage:Stage}>({kind:'create',name:this.name});}
  query<K extends keyof Queries>(key:K,...args:Parameters<Queries[K]>) {
    return this.request<QueryResult<K>>({kind:'query',key,args});
  }
  async preview(mode:ImportMode) {
    const {path,length}=await host<{path:string;length:number}>('note');
    const bytes=await download(length);
    return this.request<Preview>({kind:'preview',mode,source:{path,bytes}},[bytes.buffer]);
  }
  edit(edit:Edit) {
    return this.request<{stage:Stage;result?:{value?:{commitmentSqlNotes?:unknown[]};commitmentSqlNotes?:unknown[];
      ambiguous?:number;overridden?:number;unchangedSections?:string[]}}>({
      kind:'edit',edit,checksum:this.checksum,
    });
  }
}
