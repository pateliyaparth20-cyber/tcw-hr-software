// Match the rendered attendance row after its live punch state has been projected.
export function matchesAttendancePageStatus(row: {
  workingNow?:boolean; status?:string; liveState?:string|null; outTime?:Date|null; shiftEndTime?:Date|null;
  lateSeconds?:number; earlyOutSeconds?:number; overBreakSeconds?:number; overtimeSeconds?:number; breakSeconds?:number;
}, filter:string, now:number) {
  const working=Boolean(row.workingNow), state=row.liveState??(working?'WORKING':'');
  if(filter==='LATE')return Number(row.lateSeconds)>0;
  if(filter==='EARLY_OUT')return Number(row.earlyOutSeconds)>0;
  if(filter==='OVER_BREAK')return state==='OVER_BREAK'||Number(row.overBreakSeconds)>0;
  if(filter==='OVERTIME')return state==='OVERTIME'||Number(row.overtimeSeconds)>0;
  if(filter==='BREAK')return state==='BREAK'||Number(row.breakSeconds)>0;
  const shiftComplete=!!row.shiftEndTime&&now>=+row.shiftEndTime;
  const stored=String(row.status??'').trim();
  const result=stored==='MISSING_PUNCH'&&working?'WORKING':!working&&row.outTime&&!shiftComplete&&!['BREAK','OVER_BREAK'].includes(state)?'OUT':stored==='SHORT_HOURS'?'INSUFFICIENT_HOURS':stored||(working?'WORKING':'—');
  return result===filter;
}
