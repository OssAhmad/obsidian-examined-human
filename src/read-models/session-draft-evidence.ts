import type { Database } from 'sql.js';
import { hasTableColumns, queryRows } from './sql.ts';
import { reviewSessionRow, sessionDeletionBlocked } from '../logger/daily/resolve.ts';
import { stagedDailyRows } from '../logger/daily-row-edit.ts';
import { parseDatabaseTime } from '../events.ts';
import type { SessionObservation } from '../commitments/session-evidence.ts';

export interface SessionDraftOverlay {
  rows: DraftSessionObservation[];
  touched: SessionObservation[];
  complete: boolean;
}

interface DraftSessionObservation extends SessionObservation {
  draftRowKey?: string;
  engagementType?: string;
  notes?: string | null;
}

function readRow(db: Database,date: string,line: string,id: string,ordinal: number,draftRowKey?:string): DraftSessionObservation | null {
  const session=reviewSessionRow(db,line,ordinal);
  if(!session?.parsedInterval||!session.resolvedEngagement)return null;
  const start=parseDatabaseTime(session.parsedInterval.start),end=parseDatabaseTime(session.parsedInterval.end);
  if(start==null||end==null||end<=start)return null;
  return {id,date,engagement:session.resolvedEngagement.id,engagementName:session.resolvedEngagement.name,
    start,end,sessionType:session.sessionType?.code??null,draftRowKey,
    engagementType:session.engagementType,notes:session.notes||null};
}

/** Overlay working session rows in memory; never write to the reader database.
 * The caller supplies only the dates through today for open periods. */
export function sessionDraftOverlays(db: Database,start: string,end: string,canonical: readonly SessionObservation[],includeMarkdown=true): Map<string,SessionDraftOverlay> {
  const result=new Map<string,SessionDraftOverlay>();
  if(!hasTableColumns(db,'eh_daily_review',['date','draft_markdown'])||
     !hasTableColumns(db,'eh_daily_draft_rows',['date','section','id','line','base_key']))return result;
  const saved=new Map<string,SessionObservation[]>();
  for(const row of canonical){
    const rows=saved.get(row.date)??[];
    rows.push(row);
    saved.set(row.date,rows);
  }
  const changes=queryRows(db,"SELECT id,date,base_key,line FROM eh_daily_draft_rows WHERE section='Sessions' AND date BETWEEN ? AND ? ORDER BY date,id",[start,end]);
  const byDate=new Map<string,typeof changes>();
  for(const row of changes){
    const date=String(row.date),rows=byDate.get(date)??[];
    rows.push(row);
    byDate.set(date,rows);
  }
  for(const [date,rows] of byDate){
    const kept=new Map((saved.get(date)??[]).map(row=>[row.id,row]));
    const touched:SessionObservation[]=[];
    let complete=true;
    for(const row of rows){
      const base=row.base_key==null?null:String(row.base_key);
      const oldId=base===null?undefined:'stored:'+base;
      const prior=kept.get(oldId);
      try{
        if(base!==null&&!prior&&!queryRows(db,'SELECT 1 FROM sessions WHERE id=? AND date=?',[base,date]).length){
          complete=false;continue;
        }
        const draftId=String(row.id);
        const next=typeof row.line==='string'
          ? readRow(db,date,row.line,'draft:'+date+':'+draftId,Number(row.id),base??'draft:'+draftId)
          : null;
        if((row.line!==null&&!next)||(row.line===null&&base!==null&&sessionDeletionBlocked(db,base))){
          complete=false;continue;
        }
        if(prior){kept.delete(oldId);touched.push(prior);}
        if(next){kept.set(next.id,next);touched.push(next);}
      }catch{complete=false; /* A bad row must not hide valid neighbors. */}
    }
    result.set(date,{rows:[...kept.values()],touched,complete});
  }
  if(!includeMarkdown)return result;
  const full=queryRows(db,'SELECT date,draft_markdown FROM eh_daily_review WHERE draft_markdown IS NOT NULL AND date BETWEEN ? AND ?',[start,end]);
  for(const source of full){
    const date=String(source.date);
    const rows:SessionObservation[]=[];
    let complete=true;
    try{
      for(const row of stagedDailyRows(String(source.draft_markdown),date,'Sessions')){
        const parsed=readRow(db,date,row.text,'draft:'+date+':markdown:'+row.ordinal,row.ordinal);
        if(parsed)rows.push(parsed);
        else complete=false;
      }
    }catch{complete=false;}
    result.set(date,{rows,touched:[...(saved.get(date)??[]),...rows],complete});
  }
  return result;
}
