'use client';
import {useState} from 'react';
import {ArrowUpRight,ClipboardCheck,RefreshCw} from 'lucide-react';
import {currencyValue,useApp,useData} from './core';
import './payroll-pre-check.css';

type Changes={net:number;gross:number;deductions:number;overtimePay:number;overtimeMinutes:number;unpaidLeaveUnits:number;absentDays:number;payableUnits:number};
type CheckRow={employeeId:string;employeeName:string;employeeCode:string;net:number;previousNet:number|null;delta:Changes|null;bankIssue:boolean;manual:boolean};
type Report={month:string;runId:string|null;prepared:boolean;hasBaseline:boolean;previousMonth:string;pendingCorrections:number;netChanges:number;bankIssues:number;bankCheckApplies:boolean;employeeCount:number;items:CheckRow[]};
const monthLabel=(month:string)=>new Intl.DateTimeFormat('en-IN',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(month+'-01T00:00Z'));
const countFormat=new Intl.NumberFormat('en-IN',{maximumFractionDigits:2});
const signed=(n:number,format:(value:number)=>string)=>(n<0?'−':'+')+format(Math.abs(n));

function highlights(row:CheckRow,hasBaseline:boolean,currency:string){
 const d=row.delta,money=(value:number)=>currencyValue(value,currency);
 return [
  row.bankIssue?'Missing or invalid bank details':'',
  row.manual?'Manual salary amount':'',
  !d&&hasBaseline?'Not in previous run':'',
  d?.gross?'Gross Pay '+signed(d.gross,money):'',
  d?.deductions?'Deductions '+signed(d.deductions,money):'',
  d?.overtimePay?'Overtime Pay '+signed(d.overtimePay,money):'',
  d?.overtimeMinutes?'Overtime '+signed(d.overtimeMinutes/60,n=>countFormat.format(n)+' h'):'',
  d?.unpaidLeaveUnits?'Unpaid Leave '+signed(d.unpaidLeaveUnits/100,n=>countFormat.format(n)+' d'):'',
  d?.absentDays?'Absences '+signed(d.absentDays,n=>countFormat.format(n)+' d'):'',
  d?.payableUnits?'Payable Days '+signed(d.payableUnits/100,n=>countFormat.format(n)+' d'):'',
 ].filter(Boolean);
}

export function PayrollPreCheck({month,runId}:{month:string;runId:string|null}){
 const {can,currency}=useApp();
 const q=useData('payroll/pre-check?month='+encodeURIComponent(month),true,false);
 const [limit,setLimit]=useState(10);
 const report=q.data?.month===month&&(q.data?.runId??null)===runId&&Array.isArray(q.data?.items)?q.data as Report:null;
 const money=(amount:number)=>currencyValue(amount,currency);
 return <section className="panel payroll-pre-check" aria-labelledby="payroll-pre-check-title">
  <header className="payroll-pre-check-heading">
   <div><span className="payroll-pre-check-icon"><ClipboardCheck size={20} aria-hidden="true"/></span><div><h2 id="payroll-pre-check-title">Payroll Pre-Check</h2><p>Review salary changes and issues before finalizing.</p></div></div>
   <button type="button" className="btn secondary small" disabled={q.isFetching} onClick={()=>void q.refetch()}><RefreshCw size={15} aria-hidden="true"/>Refresh</button>
  </header>
  {q.isFetching?<p className="payroll-pre-check-message" role="status">Checking Payroll…</p>:q.error||!report?<p className="payroll-pre-check-message" role="status">Pre-Check Unavailable. Refresh To Try Again.</p>:<>
   <dl className="payroll-pre-check-stats">
    <div><dt>Pending Punch Corrections</dt><dd>{report.pendingCorrections}</dd>{report.pendingCorrections>0&&can('attendance')&&<a href={'/attendance?tab=corrections&month='+month}>Review Corrections <ArrowUpRight size={13} aria-hidden="true"/></a>}</div>
    <div><dt>Net Salary Changes</dt><dd>{report.prepared&&report.hasBaseline?report.netChanges:'—'}</dd></div>
    <div><dt>Bank Detail Issues</dt><dd>{report.prepared&&report.bankCheckApplies?report.bankIssues:'—'}</dd>{report.bankIssues>0&&can('employees')&&<a href="/employees">Open Employees <ArrowUpRight size={13} aria-hidden="true"/></a>}</div>
   </dl>
   {!report.prepared?<p className="payroll-pre-check-message">Prepare payroll to check salaries and bank details.</p>:<>
    <p className="payroll-pre-check-message">{report.hasBaseline?<>Compared With <strong>{monthLabel(report.previousMonth)}</strong> Finalized Payroll.</>:<>No Finalized Payroll For <strong>{monthLabel(report.previousMonth)}</strong>. Salary Comparison Is Unavailable.</>}{report.bankCheckApplies?' Bank checks validate format only.':''}</p>
    {report.items.length>0?<ul className="payroll-pre-check-list">
     {report.items.slice(0,limit).map(row=>{
      const details=highlights(row,report.hasBaseline,currency);
      return <li key={row.employeeId}>
       <div className="payroll-pre-check-person"><strong data-ui-verbatim>{row.employeeName}</strong><small>{row.employeeCode}</small>{row.bankIssue&&can('employees','EDIT')&&<a className="payroll-pre-check-employee-link" href={'/employees?search='+encodeURIComponent(row.employeeCode)}>Review Bank Details <ArrowUpRight size={12} aria-hidden="true"/></a>}</div>
       <div className="payroll-pre-check-pay"><strong>{row.previousNet===null?money(row.net):money(row.previousNet)+' → '+money(row.net)}</strong>{row.delta?.net?<span className={row.delta.net<0?'decrease':'increase'}>{signed(row.delta.net,money)} Net</span>:null}</div>
       {details.length>0&&<ul className="payroll-pre-check-flags">{details.map(flag=><li key={flag}>{flag}</li>)}</ul>}
      </li>;
     })}
    </ul>:<p className="payroll-pre-check-message">{!report.employeeCount?'No Employees In This Run.':report.hasBaseline?'No Changes Or Bank Detail Issues Found In These Checks.':'No Bank Detail Issues Or Manual Salary Amounts Found.'}</p>}
    {limit<report.items.length&&<button className="btn secondary small payroll-pre-check-more" type="button" onClick={()=>setLimit(n=>n+10)}>Show More ({report.items.length-limit})</button>}
   </>}
  </>}
 </section>;
}
