import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import sharp from 'sharp';

type InvoiceContent={
 number:string; issued:string; status:string; product:string; period:string;
 seller:string[]; buyer:string[]; paymentReference:string; review:boolean;
 charges:Array<[string,string]>;
};

export async function invoiceLogo(value:unknown){
 const match=typeof value==='string'&&value.length<=8_000_000?value.match(/^data:image\/(?:png|jpeg);base64,([A-Za-z0-9+/=]+)$/):null;
 const inputs=[match?Buffer.from(match[1],'base64'):null,await readFile(resolve('apps/web/public/tcw-logo.png')).catch(()=>null)];
 for(const input of inputs){
  if(!input)continue;
  try{return await sharp(input,{limitInputPixels:25_000_000}).resize(120,120,{fit:'contain',background:'#ffffff'}).flatten({background:'#ffffff'}).jpeg({quality:82}).toBuffer();}
  catch{continue;}
 }
 return null;
}

const blue='0.12 0.29 0.62',ink='0.11 0.17 0.30',muted='0.31 0.38 0.50',pale='0.93 0.96 1';
const escapeText=(value:string)=>value.normalize('NFKC').replace(/[\x00-\x1f]/g,' ').replace(/[^\x20-\x7e]/g,'?').replace(/[()\\]/g,c=>'\\'+c);
function wrap(value:string,width:number){
 const lines:string[]=[];
 let remaining=value.trim().replace(/\s+/g,' ');
 while(remaining.length>width){
  const space=remaining.lastIndexOf(' ',width);
  const cut=space>width/2?space:width;
  lines.push(remaining.slice(0,cut));remaining=remaining.slice(cut).trimStart();
 }
 if(remaining)lines.push(remaining);
 return lines;
}

export function renderSubscriptionInvoice(data:InvoiceContent,logo:Buffer|null){
 const commands:string[]=[];
 const text=(x:number,y:number,size:number,value:string,bold=false,color=ink)=>commands.push(`${color} rg BT /F${bold?2:1} ${size} Tf ${x} ${y} Td (${escapeText(value)}) Tj ET`);
 const rect=(x:number,y:number,w:number,h:number,color:string)=>commands.push(`${color} rg ${x} ${y} ${w} ${h} re f`);
 rect(0,829,595,13,blue);
 if(logo)commands.push('q 49 0 0 49 38 742 cm /Logo Do Q');
 text(logo?99:38,770,18,'TCW HR Software',true,blue);
 text(logo?99:38,750,10,'Subscription billing',false,muted);
 text(384,774,25,'INVOICE',true,blue);
 text(384,751,10,data.issued+'  |  '+data.status,false,muted);
 text(38,710,10,'INVOICE NUMBER',true,blue);
 text(38,693,11,data.number,true);
 rect(38,675,519,1,pale);

 function party(x:number,label:string,lines:string[]){
  text(x,653,10,label,true,blue);
  let y=633;
  const rows=lines.flatMap(line=>wrap(line,42));
  const leading=Math.min(12,Math.floor(325/Math.max(rows.length,1)));
  rows.forEach((line,index)=>{text(x,y,Math.min(10,leading-1),line,index===0);y-=leading;});
  return y;
 }
 const tableY=Math.min(party(38,'ISSUED BY',data.seller),party(304,'BILLED TO',data.buyer))-23;
 rect(38,tableY,519,27,blue);
 text(50,tableY+9,10,'PRODUCT AND SERVICE PERIOD',true,'1 1 1');
 text(50,tableY-23,12,data.product,true);
 if(data.period)text(50,tableY-42,10,data.period,false,muted);
 let y=tableY-67;
 for(const [label,value] of data.charges){
  const strong=label==='Total' || label==='Amount paid';
  if(strong)rect(305,y-7,252,23,pale);
  text(319,y,10,label,strong);
  text(458,y,10,value,strong,blue);
  y-=24;
 }
 if(data.paymentReference)text(38,y-10,10,'Payment reference: '+data.paymentReference,false,muted);
 if(data.review)text(38,y-28,10,'Payment received; billing review required before applying the plan.',false,muted);

 const stream=commands.join('\n');
 const resources=`/Font << /F1 4 0 R /F2 5 0 R >> ${logo?'/XObject << /Logo 7 0 R >>':''}`;
 const objects=[
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << ${resources} >> /Contents 6 0 R >>`,
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>',
  `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
 ];
 if(logo){const encoded=logo.toString('hex')+'>';objects.push(`<< /Type /XObject /Subtype /Image /Width 120 /Height 120 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter [/ASCIIHexDecode /DCTDecode] /Length ${encoded.length} >>\nstream\n${encoded}\nendstream`);}
 let pdf='%PDF-1.4\n';
 const offsets=objects.map((object,index)=>{const offset=pdf.length;pdf+=`${index+1} 0 obj\n${object}\nendobj\n`;return offset;});
 const xref=pdf.length;
 pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.map(offset=>String(offset).padStart(10,'0')+' 00000 n \n').join('')+`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
 return Buffer.from(pdf,'ascii');
}
