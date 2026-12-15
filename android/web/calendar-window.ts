export const WINDOW_DAYS=21;
export const WINDOW_STEP=7;

/** Switch windows near a horizontal edge, never at the initial central anchor. */
export function calendarWindowShift(left:number,scrollWidth:number,viewport:number,dayWidth:number):-1|0|1 {
  const max=scrollWidth-viewport;
  const edge=3*dayWidth;
  if(max<=edge*2||viewport<=0)return 0;
  if(left<=edge)return -1;
  if(max-left<=edge)return 1;
  return 0;
}
