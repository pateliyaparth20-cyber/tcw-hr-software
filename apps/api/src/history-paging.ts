import {BadRequestException} from '@nestjs/common';

type Paging={page:number;pageSize:number};
type PageWindow={skip:number;take:number};

function pageInteger(value:unknown,fallback:number,max:number,label:string){
 if(value===undefined)return fallback;
 if(typeof value!=='string'||!/^\d{1,9}$/.test(value))throw new BadRequestException(label+' must be a positive integer.');
 const n=Number(value);
 if(n<1||n>max)throw new BadRequestException(label+' is outside the allowed range.');
 return n;
}

// Older web, mobile and native consumers retain their existing response shape.
export function historyPaging(query:Record<string,unknown>):Paging|null{
 if(query.paging!=='true')return null;
 return {page:pageInteger(query.page,1,10_000_000,'Page'),pageSize:pageInteger(query.pageSize,25,100,'Page size')};
}
export async function readHistoryPage<T>(requested:Paging,count:()=>Promise<number>,find:(window:PageWindow)=>Promise<T[]>){
 const total=await count();
 const page=Math.min(requested.page,Math.max(1,Math.ceil(total/requested.pageSize)));
 const items=total?await find({skip:(page-1)*requested.pageSize,take:requested.pageSize}):[];
 return {items,total,page,pageSize:requested.pageSize};
}
