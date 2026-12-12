'use client';

import {currencyValue,Table} from './core';
import {PayrollStatutoryFiling} from './payroll-statutory-filing';
import {reviewCategories,summarizeStatutoryLabels} from '../payroll-engine/statutory-review';

const names={pf:'Provident Fund (including employer EPS)',esi:'Employee State Insurance',pt:'Professional Tax',tds:'Salary TDS'};

export function PayrollStatutoryReview({run,items,currency='INR',onSettings}:{run:{id?:unknown;status?:unknown};items:readonly {components?:unknown}[];currency?:string;onSettings?:()=>void}){
 if(run.status!=='LOCKED')return null;
 const summary=summarizeStatutoryLabels(items);
 const rows=reviewCategories.map(key=>({id:key,category:names[key],...summary.amounts[key]}));
 return <section className="panel wf-panel" aria-labelledby="payroll-statutory-review-title">
  <div className="panel-heading"><div><h3 id="payroll-statutory-review-title">Statutory review · internal only</h3><p>Check saved payroll lines before preparing government returns.</p></div>{onSettings&&<button type="button" className="btn secondary" onClick={onSettings}>Review payroll settings</button>}</div>
  <div className="modal-body">
   <p>Internal comparison of matching payroll labels only. These amounts are not assessed liabilities, government challans or proof of filing or payment.</p>
   {summary.matchingRows>0&&<Table columns={['category','employee','employer']} rows={rows} pagination={false} cell={(row,key)=>{
    if(key==='category')return row.category;
    const value=row[key];
    return value?<>{currencyValue(value.amount,currency)} <small>· {value.matchedRows} matched</small></>:'Not identified';
   }}/>}
   {summary.matchingRows===0&&<p role="status">No recognized statutory lines were identified in this run. This does not mean nothing is due.</p>}
   <p className="form-help">{summary.withSettingsSnapshot} of {summary.totalRows} payroll records had a saved rule version. Records without one were excluded.{summary.ambiguousRows>0? ` Ambiguous or invalid lines were excluded from ${summary.ambiguousRows} payroll record(s).`:''}</p>
   <ul>
    <li>Check the applicable registrations, employee IDs, work states and wage bases with your payroll team.</li>
    <li>Use the official portal for each applicable return or payment. Keep its accepted return, challan or receipt with your payroll records.</li>
   </ul>
   {typeof run.id==='string'&&<PayrollStatutoryFiling key={run.id} runId={run.id}/>}
  </div>
 </section>;
}
