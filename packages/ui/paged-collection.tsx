'use client';
import {useEffect,useState,type ReactNode} from 'react';

type PagerOptions={total:number;page:number;pageSize:number;onPage:(page:number)=>void;onPageSize?:(size:number)=>void;busy?:boolean;label?:string;itemLabel?:string};

export function WorkspacePager({total,page,pageSize,onPage,onPageSize,busy=false,label='List pagination',itemLabel='records'}:PagerOptions){
 const pages=Math.max(1,Math.ceil(total/pageSize)),current=Math.min(Math.max(1,page),pages);
 if(total<=(onPageSize?25:pageSize))return null;
 const start=(current-1)*pageSize,end=Math.min(start+pageSize,total);
 return <nav className="shared-pagination no-print" aria-label={label} aria-busy={busy||undefined}>
  <span aria-live="polite" aria-atomic="true">{start+1}–{end} of {total} {itemLabel}</span>
  <div>
   {onPageSize&&<label>Rows <select aria-label="Rows per page" value={pageSize} disabled={busy} onChange={event=>onPageSize(Number(event.target.value))}>{[25,50,100].map(size=><option key={size} value={size}>{size}</option>)}</select></label>}
   <button type="button" className="btn secondary small" disabled={busy||current<=1} onClick={()=>onPage(current-1)} aria-label="Previous page">Previous</button>
   <span>Page {current} of {pages}</span>
   <button type="button" className="btn secondary small" disabled={busy||current>=pages} onClick={()=>onPage(current+1)} aria-label="Next page">Next</button>
  </div>
 </nav>;
}

export function PagedCollection<T>({rows,children,resetKey='',pageSize=25}:{rows:T[];children:(rows:T[])=>ReactNode;resetKey?:string;pageSize?:number}){
 const [page,setPage]=useState(1),pages=Math.max(1,Math.ceil(rows.length/pageSize)),current=Math.min(page,pages),start=(current-1)*pageSize;
 useEffect(()=>setPage(1),[resetKey,pageSize]);
 useEffect(()=>setPage(p=>Math.min(p,pages)),[pages]);
 return <><div className="collection-screen">{children(rows.slice(start,start+pageSize))}</div><div className="collection-print-only">{children(rows)}</div><WorkspacePager total={rows.length} page={current} pageSize={pageSize} onPage={setPage}/></>;
}
