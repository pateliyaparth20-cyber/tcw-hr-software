import {parseEcbPayrollRates} from '../../../../../packages/ui/payroll-display-fx-model';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const ECB_URL='https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';

export async function GET(){
 try{
  // Fixed public feed: no request URL, cookies, amount, employee, or currency inputs are forwarded.
  const upstream=await fetch(ECB_URL,{next:{revalidate:3600},redirect:'error',signal:AbortSignal.timeout(3500)});
  if(upstream.ok){
   const reference=parseEcbPayrollRates(await upstream.text());
   if(reference)return Response.json(reference,{headers:{'Cache-Control':'public, max-age=300'}});
  }
 }catch{/* Hide unavailable estimates while official payroll amounts remain usable. */}
 return Response.json({unavailable:true},{status:503,headers:{'Cache-Control':'no-store'}});
}
