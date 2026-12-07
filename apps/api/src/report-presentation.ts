type Column = {key:string;label:string;kind?:'amount'|'date'|'time'|'status'|'number'};
export type ReportCell = string | number | null;
const field=(key:string,label:string,kind?:Column['kind']):Column=>({key,label,kind});
const person=[field('employeeCode','Employee code'),field('employeeName','Employee name')];
const organization=[field('department','Department'),field('branch','Branch')];
const status=field('status','Status','status');
const pay=[field('gross','Gross pay','amount'),field('deductions','Deductions','amount'),field('net','Net pay','amount')];
const columnsByReport:Record<string,Column[]>={
  employees:[...person,field('email','Email'),field('phone','Phone'),...organization,field('designation','Designation'),field('employmentType','Employment type','status'),status,field('joiningDate','Joining date','date')],
  attendance:[field('date','Attendance date','date'),...person,...organization,status,field('firstIn','First in','time'),field('lastOut','Last out','time'),field('workMinutes','Worked (minutes)','number'),field('lateMinutes','Late (minutes)','number'),field('earlyOutMinutes','Early out (minutes)','number'),field('overtimeMinutes','Overtime (minutes)','number'),field('payableUnits','Payable days','number'),field('dayType','Day type','status'),field('exceptionCode','Exception','status')],
  leave:[...person,...organization,field('leaveType','Leave type'),field('startDate','Start date','date'),field('endDate','End date','date'),field('days','Days','number'),field('paidDays','Paid days','number'),status,field('reason','Reason'),field('reviewNote','Review note')],
  'payroll-items':[field('month','Payroll month'),...person,...organization,status,...pay,field('scheduledDays','Scheduled days','number'),field('payableUnits','Payable days','number'),field('overtimeMinutes','Overtime (minutes)','number')],
  payroll:[field('month','Payroll month'),status,field('employees','Employees','number'),field('totalGross','Gross pay','amount'),field('totalDeductions','Deductions','amount'),field('totalNet','Net pay','amount'),field('lockedAt','Finalized at','time')],
  expenses:[field('date','Expense date','date'),...person,...organization,field('title','Claim'),field('category','Category'),field('amount','Amount','amount'),status,field('notes','Notes')],
  assets:[field('assetTag','Asset tag'),field('name','Asset name'),field('category','Category'),...person,...organization,status,field('purchaseDate','Purchase date','date'),field('value','Purchase value','amount')],
  goals:[field('title','Goal'),...person,...organization,field('target','Target','number'),field('progress','Progress','number'),field('dueDate','Due date','date'),status],
  candidates:[field('name','Candidate'),field('email','Email'),field('phone','Phone'),field('job','Job title'),field('department','Department'),field('stage','Stage','status'),field('interviewAt','Interview at','time'),field('createdAt','Applied on','time'),field('notes','Notes')],
};
const statuses:Record<string,string>={
  NOT_CLOCKED_IN:'Not Checked In',INSUFFICIENT_HOURS:'Insufficient Time',SHORT_HOURS:'Insufficient Time',
};

export function presentReport(type:string,records:Record<string,unknown>[],company:{currency:string;timezone:string}){
  const definitions=columnsByReport[type];
  if(!definitions)return null;
  const columns=definitions.map(({key,label,kind})=>({key,label:kind==='amount'?`${label} (${company.currency})`:label,kind}));
  const clock=new Intl.DateTimeFormat('en-GB',{timeZone:company.timezone,dateStyle:'medium',timeStyle:'short',hour12:true});
  function cell(value:unknown,kind:Column['kind']):ReportCell{
    if(value==null||value==='')return null;
    if(kind==='amount'||kind==='number'){
      const number=Number(value);
      return Number.isFinite(number)?kind==='amount'?number/100:number:null;
    }
    if(kind==='date'&&value instanceof Date)return value.toISOString().slice(0,10);
    if(kind==='time'&&value instanceof Date)return clock.format(value);
    if(typeof value!=='string')return null;
    if(kind==='status')return statuses[value]??value.toLowerCase().replace(/(^|_)([a-z])/g,(_,prefix,letter)=>(prefix?' ':'')+letter.toUpperCase());
    return value;
  }
  const items=records.map(row=>Object.fromEntries(columns.map(({key,kind})=>[key,cell(row[key],kind)])));
  return {columns,items};
}
