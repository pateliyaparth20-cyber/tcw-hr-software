export type StatementRow = {line:number;reference:string;amount:number};
export type PayrollStatementRecord = {id:string;month:string;employeeCode:string;employeeName:string;amount:number;status:string;utr?:string|null;provider:string;mode?:string|null};
export type MatchStatus = 'Matched'|'Amount Mismatch'|'Missing In Statement'|'Missing In Payroll'|'Ambiguous'|'Missing Payroll UTR';
export type StatementMatch = {id:string;status:MatchStatus;reference:string;record?:PayrollStatementRecord;statement?:StatementRow;note?:string};
export const statementMaxBytes=2_000_000;
const statementMaxRows=5_000;
export const statementTemplate='UTR,Debit Amount\r\n';
const refKey=(value:string)=>value.trim().toUpperCase();
const numericDebit=/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d{1,2})?$/;
const isBankRecord=(r:PayrollStatementRecord)=>r.provider==='MANUAL'
  ? r.status==='PAID' && (r.mode==='UPI'||r.mode==='BANK_TRANSFER'||(r.mode==null&&Boolean(r.utr?.trim())))
  : ['BANK_API','RAZORPAYX'].includes(r.provider)&&r.status==='processed';

// Strict CSV quoting, including CRLF and quoted statement fields containing commas/newlines.
function parseCsv(text:string){
  const rows:{line:number;cells:string[]}[]=[];
  let cells:string[]=[],value='',quoted=false,closed=false,line=1,startLine=1;
  function finishField(){cells.push(value);value='';closed=false}
  function finishRow(){
    finishField();
    if(cells.some(cell=>cell.trim()!=='')){
      if(rows.length>=statementMaxRows+1)throw new Error('Use 5,000 debit rows or fewer per CSV.');
      rows.push({line:startLine,cells});
    }
    cells=[];
  }
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(quoted){
      if(c==='"'){
        if(text[i+1]==='"'){value+='"';i++}
        else{quoted=false;closed=true}
      }else{
        value+=c;
        if(c==='\n'||(c==='\r'&&text[i+1]!=='\n'))line++;
      }
    }else if(c===',') finishField();
    else if(c==='\n'||c==='\r'){
      finishRow();
      if(c==='\r'&&text[i+1]==='\n')i++;
      startLine=++line;
    }else if(c==='"'&&!closed&&!value){quoted=true}
    else if(closed||c==='"')throw new Error(`Invalid CSV quoting on line ${line}.`);
    else value+=c;
  }
  if(quoted)throw new Error(`Unclosed CSV quote starting on line ${startLine}.`);
  finishRow();return rows;
}

export function parseBankStatement(text:string):StatementRow[]{
  const parsed=parseCsv(text.replace(/^\uFEFF/,''));
  const header=parsed.shift()?.cells.map(cell=>cell.trim().toLowerCase().replace(/[\s_-]+/g,' '))??[];
  const references=header.flatMap((h,i)=>['utr','reference','bank reference','transaction reference','upi reference'].includes(h)?[i]:[]);
  const debit=header.flatMap((h,i)=>['debit amount','debit','withdrawal amount','withdrawal'].includes(h)?[i]:[]);
  if(references.length!==1||debit.length!==1)throw new Error('The CSV must have one UTR column and one Debit Amount column. Use the template to set up these headings.');
  if(!parsed.length)throw new Error('This CSV has no transactions.');
  const rows:StatementRow[]=[];
  for(const {line,cells} of parsed){
    if(cells.length!==header.length)throw new Error(`Line ${line} has a different number of columns than the header.`);
    const raw=cells[debit[0]].trim();
    if(!raw||/^0(?:\.0{1,2})?$/.test(raw))continue; // blank/zero debits (e.g. credit entries)
    if(!numericDebit.test(raw))throw new Error(`Line ${line} needs a positive INR debit amount, such as 12500.50.`);
    const [rupees,paise='']=raw.replace(/,/g,'').split('.');
    const amount=Number(rupees)*100+Number(paise.padEnd(2,'0'));
    if(!Number.isSafeInteger(amount)||amount<=0)throw new Error(`Line ${line} has an invalid debit amount.`);
    const reference=cells[references[0]].trim();
    if(reference.length>120||/[\x00-\x1F\x7F]/.test(reference))throw new Error(`Line ${line} has an invalid bank reference.`);
    rows.push({line,reference,amount});
  }
  if(!rows.length)throw new Error('No positive debits were found in the CSV.');
  return rows;
}

function indexReferences<T>(items:readonly T[],key:(item:T)=>string|undefined|null){
  const indexed=new Map<string,T[]>();
  for(const item of items){
    const ref=refKey(key(item)??'');
    if(!ref)continue;
    const existing=indexed.get(ref);
    if(existing)existing.push(item);
    else indexed.set(ref,[item]);
  }
  return indexed;
}

export function matchBankStatement(records:readonly PayrollStatementRecord[], statement:readonly StatementRow[], month:string):StatementMatch[]{
  const payroll=records.filter(isBankRecord),byPayroll=indexReferences(payroll,r=>r.utr),byStatement=indexReferences(statement,r=>r.reference);
  const relevant=payroll.filter(r=>r.month===month),used=new Set<StatementRow>();
  const results=relevant.map((record):StatementMatch=>{
    const reference=record.utr?.trim()??'',key=refKey(reference),base={id:'payroll-'+record.id,reference,record};
    if(!key)return {...base,status:'Missing Payroll UTR'};
    const matches=byStatement.get(key)??[];
    if((byPayroll.get(key)?.length??0)>1||matches.length>1)return {...base,status:'Ambiguous',note:'Reference appears more than once in payroll or the statement.'};
    if(!matches.length)return {...base,status:'Missing In Statement'};
    const entry=matches[0];used.add(entry);
    return {...base,statement:entry,status:entry.amount===record.amount?'Matched':'Amount Mismatch'};
  });
  for(const entry of statement){
    if(used.has(entry))continue;
    const key=refKey(entry.reference),payrollRows=byPayroll.get(key)??[],statementRows=byStatement.get(key)??[];
    const duplicate=payrollRows.length>1||statementRows.length>1;
    results.push({id:'statement-'+entry.line,status:duplicate?'Ambiguous':'Missing In Payroll',reference:entry.reference,statement:entry,
      note:duplicate?'Repeated reference. Review the original records.':!key?'Statement row has no UTR.':payrollRows.length?'Reference belongs to another payroll month.':'No recorded payroll payment for this UTR.'});
  }
  return results;
}
