'use client';
import {useEffect,useMemo,useState} from 'react';
import {browserHrLanguages,readHrLocale,resolveHrLocale} from './hr-login-locale';
import {DISPLAY_CURRENCY_KEY,makePayrollConverter,type PayrollReferenceRates} from './payroll-display-fx-model';

let cached:{at:number;data:PayrollReferenceRates}|null=null;
let pending:Promise<PayrollReferenceRates|null>|null=null;
function rates(){
 if(cached&&Date.now()-cached.at<300_000)return Promise.resolve(cached.data);
 if(pending)return pending;
 pending=fetch('/api/payroll-display-fx',{credentials:'omit',referrerPolicy:'no-referrer'}).then(async response=>{
  if(!response.ok)return null;
  const data=await response.json() as PayrollReferenceRates;
  cached={at:Date.now(),data};return data;
 }).catch(()=>null).finally(()=>{pending=null;});
 return pending;
}

export function usePayrollDisplayFx(original:string,hasPayroll:boolean){
 const [display,setDisplay]=useState('');
 const [reference,setReference]=useState<PayrollReferenceRates|null>(null);
 useEffect(()=>{
  const sync=()=>{
   let saved='';
   try{saved=window.localStorage.getItem(DISPLAY_CURRENCY_KEY)?.trim().toUpperCase()??'';}catch{}
   const regional=resolveHrLocale(readHrLocale(),browserHrLanguages()).currency.split(', ')[0];
   setDisplay(/^[A-Z]{3}$/.test(saved)?saved:regional);
  };
  sync();
  window.addEventListener('storage',sync);
  window.addEventListener('focus',sync);
  window.addEventListener('tcw:hr:market-preference-changed',sync);
  return ()=>{
   window.removeEventListener('storage',sync);
   window.removeEventListener('focus',sync);
   window.removeEventListener('tcw:hr:market-preference-changed',sync);
  };
 },[]);
 useEffect(()=>{
  if(!hasPayroll||!display||display===original||!/^[A-Z]{3}$/.test(display))return;
  let active=true;
  const refresh=()=>{void rates().then(value=>{if(active)setReference(value)})};
  refresh();
  const timer=window.setInterval(refresh,300_000);
  return ()=>{active=false;window.clearInterval(timer);};
 },[display,hasPayroll,original]);
 const convert=useMemo(()=>hasPayroll?makePayrollConverter(reference,original,display):null,[reference,original,display,hasPayroll]);
 return convert&&reference?{convert,date:reference.date,display,original}:null;
}

export function PayrollFxCaption({fx}:{fx:ReturnType<typeof usePayrollDisplayFx>}){
 if(!fx)return null;
 return <small className="py-fx-caption no-print" data-ui-verbatim="true">
  {fx.display} estimates only · ECB reference rate {fx.date} · Official payroll: {fx.original}
 </small>;
}

export function PayrollFxEstimate({fx,amount}:{fx:ReturnType<typeof usePayrollDisplayFx>;amount:number}){
 const estimate=fx?.convert(amount);
 return estimate?<small className="py-fx-estimate no-print" data-ui-verbatim="true" aria-label={'Estimated '+estimate}>≈ {estimate}</small>:null;
}
