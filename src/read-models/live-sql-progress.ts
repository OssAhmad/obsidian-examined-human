import type { CommitmentSqlDraftSnapshot } from './daily-commitment-projection.ts';
import type { CommitmentRecord } from './commitment-progress.ts';
import type { SqlRuleResult } from '../commitments/sql-rules.ts';

export async function attachLiveSqlProgress(
  snapshot: CommitmentSqlDraftSnapshot,
  today: string,
  records: CommitmentRecord[],
  execute: (key: string, inputs: {sql:string;date:string}[]) => Promise<SqlRuleResult[]>,
): Promise<void> {
  const dates=[...snapshot.dates], incomplete=[...snapshot.incomplete];
  const rules=records.flatMap(record=>{
    if(record.condition.kind!=='sql')return [];
    const predicate=record.condition;
    return record.outcomes.flatMap(outcome=>{
      const evaluationDate=outcome.end<today?outcome.end:today;
      const inPeriod=(date:string)=>outcome.start<=date&&date<=evaluationDate;
      if(outcome.state!=='open'||!dates.some(inPeriod))return [];
      if(incomplete.some(inPeriod)){
        outcome.progress={evidence:[],passed:false,draft:true,warning:'SQL preview needs a complete, valid replacement form. No result was recorded.'};
        return [];
      }
      return [{outcome,predicate,evaluationDate}];
    });
  });
  if(!rules.length)return;
  const inputs=rules.map(({predicate,evaluationDate})=>({sql:predicate.sql,date:evaluationDate}));
  const key=JSON.stringify([dates,inputs]);
  let results:SqlRuleResult[];
  try{results=await execute(key,inputs);}
  catch(error){results=inputs.map(()=>({status:'error',message:String(error)}));}
  rules.forEach(({outcome,predicate},index)=>{
    const result=results[index];
    const decided=result?.status==='pass'||result?.status==='fail';
    const passed=result?.status==='pass';
    outcome.progress={evidence:decided?[{predicate,value:Number(passed),passed}]:[],passed,draft:true,
      warning:decided?undefined:result&&'message' in result?result.message:'SQL preview returned no data.'};
  });
}
