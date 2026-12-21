import type { Context, Edit, ImportMode, Preview, Queries, QueryResult } from './model.ts';
import type { DatabaseInspection } from '../../src/read-models/database-inspection.ts';
import type { Upload } from './snapshot.ts';
import type { Task } from './worker.ts';
import { record, timed } from './timing.ts';

/** `secure` blocks screenshots; `hideNames` keeps commitment names off widgets and nudges. Both opt-in. */
export interface Device { name: string; folder?: string; files?: string[]; lock: boolean; secure?: boolean; hideNames?: boolean }
export interface Profile {profile:DatabaseInspection; checksum:string}
type Reply = {id:number; value?:unknown; error?:string; result?:unknown; stream?:number; data?:string};
type Waiter = {resolve:(value:unknown)=>void; reject:(error:Error)=>void};
let id = 0;
const pending = new Map<number, Waiter>();
let port: MessagePort;
/** Payloads Android streams for one coach request, by stream number. */
const streams = new Map<number, (payload: string) => void>();
let streamId = 0;
/** Registers a stream listener; returns its number and a function that removes it. */
export function openStream(listener:(payload:string)=>void):{stream:number;close:()=>void} {
  const stream = ++streamId;
  streams.set(stream, listener);
  return { stream, close: () => { streams.delete(stream); } };
}
export const connected = new Promise<void>(resolve => {
  window.addEventListener('message', event => {
    if (port || event.data !== 'eh' || !event.ports[0] || (event.source && event.source !== window)) return;
    port = event.ports[0];
    port.onmessage = message => {
      const reply = JSON.parse(message.data) as Reply;
      if (reply.stream !== undefined) { streams.get(reply.stream)?.(reply.data ?? ''); return; }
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
/** Android offers bytes once at transfer/<token> on the page's own origin; Base64 parts are the fallback. */
async function download({length,token}:{length:number;token?:string}) {
  if (token) {
    try {
      const response = await fetch('transfer/'+token,{cache:'no-store'});
      if (response.ok) {
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (bytes.length===length) return bytes;
      }
    } catch { /* Read the same bytes in parts below. */ }
  }
  const bytes = new Uint8Array(length);
  for (let offset=0;offset<length;) {
    const part = atob(await host<string>('part',{offset}));
    if (!part.length) throw new Error('Incomplete file received.');
    for (let i=0;i<part.length;i++) bytes[offset++]=part.charCodeAt(i);
  }
  return bytes;
}
export interface Saved { backup:string; warning:string; stamp?:string; timings?:Record<string,number> }
export interface EditResult { value?:{commitmentSqlNotes?:unknown[]}; commitmentSqlNotes?:unknown[];
  ambiguous?:number; overridden?:number; unchangedSections?:string[] }
/** A synchronous edit carries its upload; a speculative one carries the adopted checksum and profile. */
export interface EditReply { stage?:Upload; result?:EditResult; timings?:Record<string,number>; profile?:DatabaseInspection; checksum?:string }
/** Chunks go out back to back without waiting; Android appends them in order and `save` checks the length and hash. */
export async function persist({chunks,length,...metadata}:Upload,stamp:string,keep:number) {
  const began=performance.now();
  await host('begin',{length});
  for (const chunk of chunks) port.postMessage('chunk:'+chunk);
  const saved=await host<Saved>('save',{...metadata,stamp,keep});
  record('persist.total',performance.now()-began);
  for (const [step,ms] of Object.entries(saved.timings??{})) record('host.'+step,ms);
  return saved;
}
// Reports that depend only on the database bytes, the context and their arguments. Revisiting a screen
// reuses them until the checksum changes. Calendar and Practice read the clock, so they always run.
const REUSABLE = new Set<keyof Queries>(['home','calendar','daily','commitments','nutrition','finance','exercise','exerciseWorkload',
  'engagements','medical','report','catalog','foods','muscleChoices','entryRows','sidebarLifetime','sidebarActivity',
  'engagementHeatmap','commitmentHeatmap']);
export class Session {
  private worker = new Worker('worker.js');
  private reports = new Map<string, Promise<unknown>>();
  private reportsFor = '';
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
    const file=await timed('open.hostRead',()=>host<{length:number;stamp:string;token?:string}>('open',{name:this.name}));
    const bytes=await timed('open.download',()=>download(file));
    const loaded=await timed('open.worker',()=>this.request<Profile>({kind:'open',bytes,name:this.name},[bytes.buffer]));
    this.checksum=loaded.checksum;
    this.stamp=file.stamp;
    if(!await timed('open.remember',()=>host<boolean>('remember',{name:this.name})))throw new Error('Could not remember this database. Please check device storage.');
    return loaded.profile;
  }
  create(){return this.request<{stage:Upload}>({kind:'create',name:this.name});}
  /** Adopts the saved stage after Android verified it, with the file's new fingerprint. */
  async promote(checksum:string,stamp:string|undefined) {
    const next=await this.request<Profile>({kind:'promote',checksum});
    this.checksum=next.checksum;
    if(stamp)this.stamp=stamp;
    return next.profile;
  }
  discard(){return this.request<void>({kind:'discard'}).catch(()=>{/* A closed worker has nothing staged. */});}
  upload(checksum:string){return timed('edit.upload',()=>this.request<Upload>({kind:'upload',checksum}));}
  /** Android saved a speculative state: it is now on disk. */
  async confirm(checksum:string,stamp:string|undefined) {
    await this.request<void>({kind:'confirm',checksum});
    if(stamp)this.stamp=stamp;
  }
  /** Returns to the last state Android confirmed; undefined when nothing was speculative. */
  async rollback() {
    const back=await this.request<Profile|undefined>({kind:'rollback'});
    if(back)this.checksum=back.checksum;
    return back?.profile;
  }
  query<K extends keyof Queries>(key:K,...args:Parameters<Queries[K]>):Promise<QueryResult<K>> {
    if(!REUSABLE.has(key))return timed('query.'+String(key),()=>this.request<QueryResult<K>>({kind:'query',key,args}));
    if(this.reportsFor!==this.checksum){this.reports.clear();this.reportsFor=this.checksum;}
    const id=JSON.stringify([key,args,this.context()]);
    let report=this.reports.get(id);
    if(report)record('cached.'+String(key),0);
    else {
      report=timed('query.'+String(key),()=>this.request<QueryResult<K>>({kind:'query',key,args}));
      this.reports.set(id,report);
      report.catch(()=>{if(this.reports.get(id)===report)this.reports.delete(id);});
      // Keep the most recent screens only.
      if(this.reports.size>24)this.reports.delete(this.reports.keys().next().value!);
    }
    // Views may sort or trim what they receive, so each one gets its own copy.
    return report.then(value=>structuredClone(value) as QueryResult<K>);
  }
  async preview(mode:ImportMode) {
    const note=await host<{path:string;length:number;token?:string}>('note');
    const bytes=await download(note);
    const path=note.path;
    return this.request<Preview>({kind:'preview',mode,source:{path,bytes}},[bytes.buffer]);
  }
  /** With `speculative`, the worker adopts the change at once; confirm() or rollback() settles it. */
  async edit(edit:Edit,speculative=false) {
    const reply=await timed('edit.worker',()=>this.request<EditReply>({kind:'edit',edit,checksum:this.checksum,speculative}));
    for(const [phase,ms] of Object.entries(reply.timings??{}))record('edit.'+phase,ms);
    if(reply.checksum)this.checksum=reply.checksum;
    return reply;
  }
}
