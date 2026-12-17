export const RECRUITMENT_FETCH_PAGE_SIZE=500;
export const RECRUITMENT_MAX_FETCH_PAGES=4;
type Identified={id:unknown};
type Page<T>={items:T[];total:number};
export async function loadRecruitmentWindow<T extends Identified>(loadPage:(page:number,size:number)=>Promise<Page<T>>,maxPages=RECRUITMENT_MAX_FETCH_PAGES){
 const indexed=new Map<string,T>();
 let total=0,pageCount=0,unstable=false;
 for(let page=1;page<=maxPages;page++){
  const result=await loadPage(page,RECRUITMENT_FETCH_PAGE_SIZE);
  if(!Array.isArray(result?.items)||!Number.isSafeInteger(result.total)||result.total<0)throw new Error('Recruitment records are temporarily unavailable.');
  if(page>1&&total!==result.total)unstable=true;
  total=result.total;
  pageCount=page;
  for(const row of result.items){
   if(!row||row.id==null){unstable=true;continue;}
   const id=String(row.id);
   if(indexed.has(id))unstable=true;
   indexed.set(id,row);
  }
  if(indexed.size>=total||result.items.length<RECRUITMENT_FETCH_PAGE_SIZE)break;
 }
 const items=Array.from(indexed.values());
 return {items,total,complete:items.length===total&&!unstable,pageCount};
}
