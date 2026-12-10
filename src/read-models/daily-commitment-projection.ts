import type { Database } from 'sql.js';
import { assertDailyDraftPreservesDetails, projectDirectDailyDraft } from '../logger/daily-direct.ts';
import type { NutritionThresholds } from '../logger/meals.ts';
import { hasTableColumns, queryRows } from './sql.ts';
import { queryDailyAssessment } from './daily.ts';
import { addIsoDays } from '../domain/date.ts';
import { writeHistoricalDailyNote } from '../logger/daily-note.ts';
import { dailyFormSections, entryLines, findEhForm } from '../forms/form-document.ts';
import { previewDailyReplacement } from '../logger/daily-replacement.ts';

export interface CommitmentSqlDraftSnapshot {
  bytes:Uint8Array;
  dates:ReadonlySet<string>;
  incomplete:ReadonlySet<string>;
}
export interface CommitmentDraftProjectionOptions {
  openProjection: ()=>Database;
  thresholds: NutritionThresholds;
  sleepBoundary: number;
  captureSqlDraft?: (snapshot:CommitmentSqlDraftSnapshot)=>void;
}

export function projectCommitmentEvidence(db:Database, start:string, today:string, options?:CommitmentDraftProjectionOptions) {
  const markdown=new Map<string,string>();
  const directDates=new Set<string>();
  if(!hasTableColumns(db,'eh_daily_review',['date','draft_metrics','draft_markdown'])||
     !hasTableColumns(db,'eh_daily_draft_rows',['date','section']))return {markdown,directDates,projection:null};
  const rows=queryRows(db,`SELECT r.date,r.draft_markdown,
      (SELECT COUNT(*) FROM eh_daily_draft_rows d WHERE d.date=r.date AND d.section='Sessions') AS sessions
    FROM eh_daily_review r WHERE r.date BETWEEN ? AND ? AND
    (r.draft_metrics IS NOT NULL OR r.draft_markdown IS NOT NULL OR
      EXISTS(SELECT 1 FROM eh_daily_draft_rows d WHERE d.date=r.date))
    ORDER BY r.date`,[addIsoDays(start,-1),today]);
  const direct=[];
  for(const row of rows){
    if(typeof row.draft_markdown==='string'){
      if(String(row.date)>=start)markdown.set(String(row.date),row.draft_markdown);
    }else{
      direct.push(row);
      directDates.add(String(row.date));
    }
  }
  if(!direct.length||!options)return {markdown,directDates,projection:null};
  const projection=options.openProjection();
  const sleepDays=new Set<string>();
  try{
    projection.run('PRAGMA foreign_keys = ON');
    for(const row of direct){
      const date=String(row.date);
      try{
        const issues=projectDirectDailyDraft(projection,date,today,options.thresholds);
        if(Number(row.sessions)>issues.filter(issue=>issue.section==='Sessions').length){
          sleepDays.add(date);
          if(date<today)sleepDays.add(addIsoDays(date,1));
        }
      }catch{ /* Corrupt date drafts never invalidate other days. */ }
    }
    for(const date of sleepDays)if(date>=start&&date<=today&&!markdown.has(date)){
      updateInferredCommitmentSleep(projection,date,today,options.sleepBoundary);
    }
    return {markdown,directDates,projection};
  }catch(error){projection.close();throw error;}
}

/** SQL may use valid rows from an unfinished new day. An incomplete
 * replacement must preserve its existing observations in the scratch copy
 * and flag the period so its result is not shown as evidence. */
export function captureSqlDraftProjection(projection:Database|null, markdown:ReadonlyMap<string,string>, directDates:ReadonlySet<string>,
  today:string,reference:string,options:CommitmentDraftProjectionOptions):void{
  if(!options.captureSqlDraft||(!markdown.size&&!directDates.size))return;
  const scratch=projection??options.openProjection();
  const incomplete=new Set<string>();
  try{
    scratch.run('PRAGMA foreign_keys=ON');
    for(const [date,sourceText] of markdown){
      try{
        const form=findEhForm(sourceText,'daily');
        if(!form||entryLines(dailyFormSections(form.body,[]).get('admin events')?.content??'').length)throw new Error('Pending Admin Events');
        scratch.run('SAVEPOINT eh_sql_draft');
        try{
          assertDailyDraftPreservesDetails(scratch,date);
          writeHistoricalDailyNote(scratch,{noteDate:date,todayDate:today,fileName:date,filePath:'@eh/days/'+date,
            sourceText,sourceChecksum:'preview',pluginVersion:'preview',nutritionThresholds:options.thresholds,
            valuationReferenceUnit:reference,sleepDayBoundaryHour:options.sleepBoundary,
            replaceExisting:true,activeMarkdownOnly:true,validationDraft:true});
          scratch.run('RELEASE eh_sql_draft');
        }catch(error){
          scratch.run('ROLLBACK TO eh_sql_draft');
          scratch.run('RELEASE eh_sql_draft');
          if(Object.values(previewDailyReplacement(scratch,date).records).some(count=>count>0))throw error;
          projectDirectDailyDraft(scratch,date,today,options.thresholds);
        }
      }catch{incomplete.add(date);}
    }
    // Queries see projected observations, not the unparsed or future draft rows.
    scratch.run('DELETE FROM eh_daily_draft_rows');
    scratch.run('UPDATE eh_daily_review SET draft_markdown=NULL,draft_metrics=NULL');
    options.captureSqlDraft({bytes:scratch.export(),dates:new Set([...directDates,...markdown.keys()]),incomplete});
  }finally{if(!projection)scratch.close();}
}

/** Shared by the preview copy and the guarded writer; never called on a reader. */
export function updateInferredCommitmentSleep(db:Database,date:string,today:string,boundary:number):void{
  const hours=queryDailyAssessment(db,date,today,undefined,boundary,false).metrics?.sleepHours;
  if(hours==null)return;
  // Do not turn an otherwise unobserved date into a logged zero.
  if(hours>0)db.run('INSERT INTO daily_metrics(date,sleep_hours) VALUES(?,?) ON CONFLICT(date) DO UPDATE SET sleep_hours=excluded.sleep_hours',[date,hours]);
  else db.run('UPDATE daily_metrics SET sleep_hours=0 WHERE date=? AND sleep_hours IS NOT NULL',[date]);
}
