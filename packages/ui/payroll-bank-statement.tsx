'use client';
import React,{useMemo,useRef,useState} from 'react';
import {Download,FileSearch} from 'lucide-react';
import {Table,currencyValue} from './core';
import {matchBankStatement,parseBankStatement,statementMaxBytes,statementTemplate,type StatementRow,type PayrollStatementRecord,type MatchStatus} from './payroll-bank-statement-match';
import './payroll-bank-statement.css';

const statuses:MatchStatus[]=['Matched','Amount Mismatch','Missing In Statement','Missing In Payroll','Ambiguous','Missing Payroll UTR'];
const pageSize=25;
const templateHref='data:text/csv;charset=utf-8,'+encodeURIComponent(statementTemplate);
const money=(amount?:number)=>amount==null?'—':currencyValue(amount,'INR');

export function PayrollBankStatement({records,timezone}:{records:readonly PayrollStatementRecord[];timezone?:string}){
  const months=useMemo(()=>Array.from(new Set(records.map(record=>record.month).filter(month=>/^\d{4}-\d{2}$/.test(month)))).sort().reverse(),[records]);
  const [month,setMonth]=useState(''),[statement,setStatement]=useState<StatementRow[]|null>(null),[file,setFile]=useState<File|null>(null),
    [error,setError]=useState(''),[busy,setBusy]=useState(false),[filter,setFilter]=useState<MatchStatus|''>(''),[page,setPage]=useState(1);
  const input=useRef<HTMLInputElement>(null);
  const fallbackMonth=Intl.DateTimeFormat('en-CA',{timeZone:timezone??'Asia/Kolkata',year:'numeric',month:'2-digit'}).format(new Date());
  const activeMonth=month||months[0]||fallbackMonth;
  const matches=useMemo(()=>statement?matchBankStatement(records,statement,activeMonth):[],[records,statement,activeMonth]);
  const counts=useMemo(()=>matches.reduce<Partial<Record<MatchStatus,number>>>((totals,item)=>{totals[item.status]=(totals[item.status]??0)+1;return totals},{}),[matches]);
  const filtered=useMemo(()=>matches.filter(item=>!filter||item.status===filter),[matches,filter]);
  const pages=Math.max(1,Math.ceil(filtered.length/pageSize)),currentPage=Math.min(page,pages),start=(currentPage-1)*pageSize;
  const results=filtered.slice(start,start+pageSize);
  async function compare(event:React.FormEvent){
    event.preventDefault();if(!file||!activeMonth||busy)return;
    setError('');setStatement(null);setBusy(true);setFilter('');setPage(1);
    try {
      if(!file.name.toLowerCase().endsWith('.csv'))throw new Error('Select a CSV file.');
      if(!file.size||file.size>statementMaxBytes)throw new Error('Choose a nonempty CSV file up to 2 MB.');
      const content=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
      setStatement(parseBankStatement(content));
    } catch(error) {
      setError(error instanceof TypeError?'Save the statement as CSV UTF-8 and try again.':error instanceof Error?error.message:'The CSV could not be read.');
    } finally {setBusy(false)}
  }
  function clear(){
    setStatement(null);setFile(null);setError('');setFilter('');setPage(1);
    if(input.current)input.current.value='';
  }
  return <section className="panel payroll-bank-statement" aria-labelledby="payroll-bank-statement-title">
    <header className="bank-statement-header"><FileSearch size={22} aria-hidden="true"/><div>
      <h2 id="payroll-bank-statement-title">Bank Statement Match</h2>
      <p>Compare INR debits against recorded UPI and bank payments. The file stays in this browser. This preview does not update payment status or send money.</p>
    </div></header>
    <form className="bank-statement-tools" onSubmit={compare}>
      <label className="field"><span>Payroll Month</span><input type="month" required value={activeMonth} onChange={event=>{setMonth(event.target.value);setPage(1)}} disabled={busy}/></label>
      <label className="field bank-statement-file"><span>Bank Statement CSV</span><input ref={input} aria-describedby="bank-statement-csv-help" disabled={busy} type="file" accept=".csv,text/csv" onChange={event=>{setFile(event.target.files?.[0]??null);setStatement(null);setError('')}}/></label>
      <div className="bank-statement-actions"><button type="submit" className="btn primary" disabled={!file||busy}>{busy?'Comparing…':'Compare Statement'}</button>
      <a className="btn secondary" download="bank-statement-template.csv" href={templateHref}><Download size={16} aria-hidden="true"/> CSV Template</a>
      {(statement||file)&&<button type="button" className="btn secondary" onClick={clear} disabled={busy}>Clear File</button>}</div>
    </form>
    <p id="bank-statement-csv-help" className="form-help">Use UTR and Debit Amount columns (CSV UTF-8, up to 2 MB and 5,000 rows). Include debits covering the actual transfer dates for the selected payroll month, even if paid the next month. Extra columns are ignored.</p>
    {error&&<p className="notice" role="alert">{error}</p>}
    {statement&&<div className="bank-statement-results">
      <div className="bank-statement-results-header"><div><h3>Comparison Results</h3>
        <p role="status">{statement.length} statement debits · {counts.Matched??0} matched. Other bank spending may appear as Missing In Payroll.</p></div>
        <label className="field"><span>Match Status</span><select value={filter} onChange={event=>{setFilter(event.target.value as MatchStatus|'');setPage(1)}}><option value="">All Results ({matches.length})</option>{statuses.map(status=><option key={status} value={status}>{status} ({counts[status]??0})</option>)}</select></label>
      </div>
      {results.length?<div className="bank-statement-table" tabIndex={0} role="region" aria-label="Bank Statement Comparison Results">
        <Table ariaLabel="Bank Statement Comparison Results" pagination={false} columns={['result','employee','UTR','payrollAmount','statementDebit','csvLine','reviewNote']} rows={results} cell={(row,key)=>{
          const item=row as (typeof results)[number];
          if(key==='result')return <strong className="bank-match-status" data-matched={item.status==='Matched'}>{item.status}</strong>;
          if(key==='employee')return item.record?<>{item.record.employeeName}<small>{item.record.employeeCode}</small></>:'—';
          if(key==='UTR')return item.reference||'—';
          if(key==='payrollAmount')return money(item.record?.amount);
          if(key==='statementDebit')return money(item.statement?.amount);
          if(key==='csvLine')return item.statement?.line??'—';
          if(key==='reviewNote')return item.note||'—';
        }}/>
      </div>:<p>No Results For This Status.</p>}
      {pages>1&&<nav className="shared-pagination" aria-label="Bank Statement Result Pages"><span>{start+1}–{Math.min(start+pageSize,filtered.length)} of {filtered.length} results</span><div>
        <button className="btn secondary small" disabled={currentPage===1} onClick={()=>setPage(currentPage-1)}>Previous</button>
        <button className="btn secondary small" disabled={currentPage===pages} onClick={()=>setPage(currentPage+1)}>Next</button>
      </div></nav>}
    </div>}
  </section>;
}
