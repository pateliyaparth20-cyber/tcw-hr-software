import {Prisma} from '@prisma/client';
import {z} from 'zod';
import {id} from '../../../packages/validation';
import type {Database} from '../../../packages/database';

export const leavePageQuery=z.object({
  pagination:z.literal('v1'),
  page:z.coerce.number().int().min(1).max(1000000).default(1),
  pageSize:z.coerce.number().int().min(1).max(100).default(10),
  status:z.enum(['ALL','PENDING','APPROVED','REJECTED','CANCELLED']).default('ALL'),
  leaveTypeId:id.optional(),
  year:z.string().regex(/^[1-9][0-9]{3}$/).optional(),
  sort:z.enum(['RECENT','START']).default('RECENT'),
  search:z.string().trim().max(120).default('')
});
type PageQuery=z.infer<typeof leavePageQuery>;
export async function pagedLeaveRequests(db:Database,tenantId:string,visibleEmployeeIds:string[],assignedIds:string[],input:PageQuery) {
  // Parent workflow supplies the same scope as the legacy list; assigned records
  // outside that scope are visible only while pending. Tenant filters apply to
  // both lookup joins, so no cross-tenant names participate in search.
  const uuidList=(values:string[])=>Prisma.sql`string_to_array(${values.join(',')},',')::uuid[]`;
  const scope=Prisma.sql`l.tenant_id=${tenantId}::uuid AND
    (l."employeeId"=ANY(${uuidList(visibleEmployeeIds)}) OR
     (l.id=ANY(${uuidList(assignedIds)}) AND l.status='PENDING'))`;
  const search=input.search?Prisma.sql` AND strpos(lower(concat(
      trim(concat(e."firstName",' ',e."lastName")),' ',e."employeeCode",' ',e.designation,' ',t.name,' ',l.reason,' ',l.status
    )),lower(${input.search}))>0`:Prisma.empty;
  const matches=Prisma.sql`${scope}
    ${input.status==='ALL'?Prisma.empty:Prisma.sql` AND l.status=${input.status}`}
    ${input.leaveTypeId?Prisma.sql` AND l."leaveTypeId"=${input.leaveTypeId}::uuid`:Prisma.empty}
    ${input.year?Prisma.sql` AND l."startDate">=make_date(${Number(input.year)}::int,1,1)
      AND l."startDate"<make_date(${Number(input.year)+1}::int,1,1)`:Prisma.empty}
    ${search}`;
  const from=Prisma.sql`FROM leave_requests l
    ${input.search?Prisma.sql`LEFT JOIN employees e ON e.id=l."employeeId" AND e.tenant_id=l.tenant_id
      LEFT JOIN leave_types t ON t.id=l."leaveTypeId" AND t.tenant_id=l.tenant_id`:Prisma.empty}`;
  const order=input.sort==='START'?Prisma.sql`l."startDate" ASC,l.created_at DESC,l.id DESC`:Prisma.sql`l.created_at DESC,l.id DESC`;
  return db.$transaction(async tx=>{
    const [stats,years,unfiltered]=await Promise.all([
      tx.$queryRaw<{total:bigint}[]>(Prisma.sql`SELECT count(*) AS total ${from} WHERE ${matches}`),
      tx.$queryRaw<{year:number}[]>(Prisma.sql`SELECT DISTINCT EXTRACT(YEAR FROM l."startDate")::int AS year
        FROM leave_requests l WHERE ${scope} ORDER BY year DESC`),
      tx.leaveRequest.groupBy({by:['status'],where:{tenantId,OR:[{employeeId:{in:visibleEmployeeIds}},
        ...(assignedIds.length?[{id:{in:assignedIds},status:'PENDING'}]:[])]},_count:{_all:true}})
    ]);
    const filteredTotal=Number(stats[0].total);
    const page=Math.min(input.page,Math.max(1,Math.ceil(filteredTotal/input.pageSize)));
    const ids=await tx.$queryRaw<{id:string}[]>(Prisma.sql`SELECT l.id ${from} WHERE ${matches} ORDER BY ${order}
      LIMIT ${input.pageSize} OFFSET ${(page-1)*input.pageSize}`);
    const items=ids.length?await tx.leaveRequest.findMany({where:{tenantId,id:{in:ids.map(r=>r.id)}}}):[];
    const byId=new Map(items.map(row=>[row.id,row]));
    const list=ids.flatMap(({id})=>{const row=byId.get(id);return row?[row]:[];});
    return {list,summary:unfiltered,paging:{version:1,page,pageSize:input.pageSize,filteredTotal,years:years.map(r=>String(r.year))}};
  },{isolationLevel:'RepeatableRead'});
}
