export const DISPLAY_CURRENCY_KEY='tcw:hr:display-currency:v1';
const DAY=86_400_000;
const MAX_AGE=6*DAY;
type Rates=Record<string,number>;
export type PayrollReferenceRates={date:string;rates:Rates};

export function isFreshPayrollRateDate(date:unknown,now=Date.now()):date is string{
 if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))return false;
 const stamp=Date.parse(date+'T00:00:00Z');
 return Number.isFinite(stamp)&&new Date(stamp).toISOString().slice(0,10)===date&&stamp<=now&&now-stamp<MAX_AGE;
}

export function parseEcbPayrollRates(xml:string,now=Date.now()):PayrollReferenceRates|null{
 if(xml.length>50_000)return null;
 const day=/<Cube\s+time=['"](\d{4}-\d{2}-\d{2})['"]\s*>([\s\S]*?)<\/Cube>/.exec(xml);
 if(!day||!isFreshPayrollRateDate(day[1],now))return null;
 const rates:Rates={EUR:1};
 for(const row of day[2].matchAll(/<Cube\s+currency=['"]([A-Z]{3})['"]\s+rate=['"](\d+(?:\.\d+)?)['"]\s*\/>/g)){
  const code=row[1],rate=Number(row[2]);
  if(!Number.isFinite(rate)||rate<=0||Object.hasOwn(rates,code))return null;
  rates[code]=rate;
 }
 return Object.keys(rates).length>1?{date:day[1],rates}:null;
}

function cur(value:string){
 if(!/^[A-Z]{3}$/.test(value))return null;
 try{
  return new Intl.NumberFormat(undefined,{style:'currency',currency:value,currencyDisplay:'code'});
 }catch{return null}
}

export function makePayrollConverter(reference:PayrollReferenceRates|null,original:string,display:string,now=Date.now()):((amount:number)=>string|null)|null{
 if(!reference||!isFreshPayrollRateDate(reference.date,now)||original===display||!reference.rates||!Object.hasOwn(reference.rates,original)||!Object.hasOwn(reference.rates,display))return null;
 const from=reference.rates[original],to=reference.rates[display],source=cur(original),target=cur(display);
 if(!source||!target||source.resolvedOptions().maximumFractionDigits!==2||!Number.isFinite(from)||from<=0||!Number.isFinite(to)||to<=0)return null;
 return minor=>{
  if(!Number.isSafeInteger(minor))return null;
  const value=minor/100*to/from;
  return Number.isFinite(value)?target.format(value):null;
 };
}
