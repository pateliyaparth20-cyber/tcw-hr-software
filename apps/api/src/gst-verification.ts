import {FieldValidationError} from '../../../packages/validation/field-errors';

type TaxProfile = {country?:string;taxId?:string};
const indian=(country?:string)=>!country?.trim()||/^(india|in)$/i.test(country.trim());

export function gstinToVerify(profile:TaxProfile,previous:TaxProfile){
  const value=(profile.taxId??previous.taxId??'').trim().toUpperCase();
  if(!value||!indian(profile.country??previous.country))return '';
  return indian(previous.country)&&value===previous.taxId?.trim().toUpperCase()?'':value;
}

export class GstVerification {
  constructor(private request:typeof fetch=fetch){}

  async verify(gstin:string){
    if(!gstin)return;
    const id=process.env.CASHFREE_GST_CLIENT_ID?.trim();
    const secret=process.env.CASHFREE_GST_CLIENT_SECRET?.trim();
    if(!id||!secret)throw new FieldValidationError({taxId:'GST registration verification is unavailable. Leave GSTIN blank or contact your administrator.'},503);
    let response:Response,body:unknown;
    try{
      response=await this.request('https://api.cashfree.com/verification/gstin',{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(8500),
        headers:{'Content-Type':'application/json','x-client-id':id,'x-client-secret':secret},
        body:JSON.stringify({GSTIN:gstin}),
      });
      body=await response.json();
    }catch{
      throw new FieldValidationError({taxId:'GST registration could not be checked. Try again.'},503);
    }
    if(!response.ok||!body||typeof body!=='object'||!('valid' in body))
      throw new FieldValidationError({taxId:'GST registration could not be checked. Try again.'},503);
    if(body.valid===false||body.valid==='false')
      throw new FieldValidationError({taxId:'This GSTIN was not found in GST registration records.'});
    if((body.valid!==true&&body.valid!=='true')||!('GSTIN' in body)||body.GSTIN!==gstin||!('gst_in_status' in body)||typeof body.gst_in_status!=='string')
      throw new FieldValidationError({taxId:'GST registration could not be checked. Try again.'},503);
    if(body.gst_in_status.trim().toLowerCase()!=='active')
      throw new FieldValidationError({taxId:'This GSTIN does not have an active registration.'});
  }
}
