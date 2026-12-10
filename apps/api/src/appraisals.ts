import {BadRequestException, ConflictException, ForbiddenException, NotFoundException} from '@nestjs/common';
import type {Prisma} from '@prisma/client';
import {z} from 'zod';
import type {Database} from '../../../packages/database';
import {hasPermission} from '../../../packages/permissions';
import {id} from '../../../packages/validation';
import {audit, requirePermission, tenant, type Context} from './context';

const hrRoles = new Set(['HR_ADMIN', 'COMPANY_OWNER']);
const readableEmployee = {id: true, employeeCode: true, firstName: true, lastName: true, managerId: true, deletedAt: true, status: true} as const;
const cycleSummary = {id: true, year: true, quarter: true, status: true, closedAt: true} as const;
const note = z.string().trim().min(1, 'Please enter a review or reason.').max(4000);
const cycleInput = z.object({year: z.number().int().min(2000).max(2100), quarter: z.number().int().min(1).max(4)}).strict();
const assignment = z.object({employeeId: id}).strict();
const selfInput = z.object({review: note}).strict();
const managerInput = z.object({feedback: note, rating: z.number().int().min(1).max(5)}).strict();
const cancelInput = z.object({reason: note}).strict();
const pagination = z.coerce.number().int().min(1).max(100000).default(1);
const PAGE_SIZE = 25;
type Db = Database | Prisma.TransactionClient;
type Subject = Pick<Prisma.EmployeeGetPayload<{select: typeof readableEmployee}>, 'id' | 'managerId' | 'deletedAt' | 'status'>;

function managesCycle(ctx: Context) {
  return hrRoles.has(ctx.user.role.code) && hasPermission(ctx.user.role.permissions, 'performance', 'MANAGE');
}
function checkHr(ctx: Context) {
  if (!managesCycle(ctx)) throw new ForbiddenException('Only HR can manage appraisal cycles.');
}
function canReview(ctx: Context, employee: Subject) {
  return Boolean(ctx.user.employeeId && ctx.user.employeeId !== employee.id && ctx.user.employeeId === employee.managerId
    && hasPermission(ctx.user.role.permissions, 'performance', 'APPROVE'));
}
function employeeFilter(ctx: Context): Prisma.EmployeeWhereInput {
  if (managesCycle(ctx)) return {};
  if (!ctx.user.employeeId) return {id: {in: []}};
  const own = {id: ctx.user.employeeId};
  return {
    deletedAt: null,
    ...(hasPermission(ctx.user.role.permissions, 'performance', 'APPROVE')
      ? {OR: [own, {managerId: ctx.user.employeeId}]} : own)
  };
}
function canParticipate(employee: Subject) {
  return !employee.deletedAt && ['ACTIVE', 'PROBATION', 'NOTICE'].includes(employee.status);
}
function conciseEmployee(employee: Prisma.EmployeeGetPayload<{select: typeof readableEmployee}>) {
  return {id: employee.id, firstName: employee.firstName, lastName: employee.lastName, employeeCode: employee.employeeCode};
}
export function quarterDates(year: number, quarter: number) {
  return {gte: new Date(Date.UTC(year, (quarter - 1) * 3, 1)), lt: new Date(Date.UTC(year, quarter * 3, 1))};
}
async function goals(db: Db, tenantId: string, employeeId: string, year: number, quarter: number) {
  const rows = await db.goal.findMany({
    where: {tenantId, employeeId, dueDate: quarterDates(year, quarter), status: {not: 'CANCELLED'}},
    select: {id: true, title: true, progress: true, target: true, status: true, dueDate: true},
    orderBy: [{dueDate: 'asc'}, {id: 'asc'}]
  });
  return rows.map(row => ({...row, dueDate: row.dueDate.toISOString().slice(0, 10)}));
}
async function lockCycle(db: Prisma.TransactionClient, tenantId: string, cycleId: string) {
  await db.$queryRaw`SELECT id FROM appraisal_cycles WHERE tenant_id = ${tenantId}::uuid AND id = ${cycleId}::uuid FOR UPDATE`;
  const cycle = await db.appraisalCycle.findUnique({where: {tenantId_id: {tenantId, id: cycleId}}, select: cycleSummary});
  if (!cycle) throw new NotFoundException('Appraisal cycle not found.');
  if (cycle.status !== 'OPEN') throw new ConflictException('This appraisal cycle is closed.');
  return cycle;
}
async function obtainEmployee(db: Prisma.TransactionClient, tenantId: string, employeeId: string) {
  // Lock the subject across review writes; a reporting-manager update cannot race final authorization.
  await db.$queryRaw`SELECT id FROM employees WHERE tenant_id = ${tenantId}::uuid AND id = ${employeeId}::uuid FOR UPDATE`;
  const employee = await db.employee.findUnique({where: {tenantId_id: {tenantId, id: employeeId}}, select: readableEmployee});
  if (!employee) throw new NotFoundException('Employee not found.');
  return employee;
}
async function eligibleAccount(db: Db, tenantId: string, employeeId: string, grant: string) {
  return db.user.findFirst({where: {
    tenantId, employeeId, active: true, role: {scope: 'TENANT', permissions: {has: grant}}
  }, select: {id: true}});
}

export class Appraisals {
  constructor(private readonly db: Database) {}

  async cycles(ctx: Context, method: string, parts: string[], body: unknown, query: Record<string, unknown>) {
    const tenantId = tenant(ctx);
    requirePermission(ctx, 'performance', 'VIEW');
    if (ctx.session.proxyParentSessionId) throw new ForbiddenException('Use a company account to open private appraisals.');
    if (parts.length > 2) throw new NotFoundException('Appraisal cycle route not found.');
    const [cycleRef, action] = parts;
    const cycleId = cycleRef ? id.parse(cycleRef) : undefined;
    const visibility: Prisma.AppraisalWhereInput = {tenantId, employee: employeeFilter(ctx)};

    if (method === 'GET' && !cycleId) {
      const where: Prisma.AppraisalCycleWhereInput = {tenantId, ...(!managesCycle(ctx) ? {reviews: {some: visibility}} : {})};
      const page = pagination.parse(query.page);
      const [items, total] = await Promise.all([
        this.db.appraisalCycle.findMany({where, select: cycleSummary, orderBy: [{year: 'desc'}, {quarter: 'desc'}], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE}),
        this.db.appraisalCycle.count({where})
      ]);
      return {items, total, page, pageSize: PAGE_SIZE, canManage: managesCycle(ctx)};
    }
    if (method === 'GET' && cycleId && !action) {
      const cycle = await this.db.appraisalCycle.findFirst({
        where: {tenantId, id: cycleId, ...(!managesCycle(ctx) ? {reviews: {some: visibility}} : {})},
        select: cycleSummary
      });
      if (!cycle) throw new NotFoundException('Appraisal cycle not found.');
      const where = {...visibility, cycleId};
      const page = pagination.parse(query.page);
      const [rows, total, unfinished] = await Promise.all([
        this.db.appraisal.findMany({
          where, select: {id: true, status: true, finalRating: true, employee: {select: readableEmployee}},
          orderBy: [{employee: {employeeCode: 'asc'}}, {id: 'asc'}], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE
        }),
        this.db.appraisal.count({where}),
        this.db.appraisal.count({where: {...where, status: {in: ['AWAITING_SELF', 'AWAITING_MANAGER']}}})
      ]);
      const items = rows.map(row => ({id: row.id, status: row.status, finalRating: row.finalRating, employee: conciseEmployee(row.employee)}));
      return {cycle, items, total, unfinished, page, pageSize: PAGE_SIZE};
    }
    if (method !== 'POST') throw new NotFoundException('Appraisal cycle route not found.');
    checkHr(ctx);

    if (!cycleId) {
      const input = cycleInput.parse(body);
      return this.db.$transaction(async tx => {
        const created = await tx.appraisalCycle.createMany({data: {tenantId, ...input, openedBy: ctx.user.id}, skipDuplicates: true});
        if (!created.count) throw new ConflictException('An appraisal cycle already exists for that quarter.');
        const cycle = await tx.appraisalCycle.findUniqueOrThrow({where: {tenantId_year_quarter: {tenantId, ...input}}, select: cycleSummary});
        await audit(tx, ctx, 'CREATE', 'appraisal-cycle', cycle.id, undefined, {year: cycle.year, quarter: cycle.quarter});
        return cycle;
      });
    }
    if (action === 'assign') {
      const {employeeId} = assignment.parse(body);
      return this.db.$transaction(async tx => {
        await lockCycle(tx, tenantId, cycleId);
        const employee = await obtainEmployee(tx, tenantId, employeeId);
        if (!canParticipate(employee) || !await eligibleAccount(tx, tenantId, employeeId, 'performance:VIEW')) {
          throw new ConflictException('Activate the employee and link a sign-in account before assigning a review.');
        }
        const manager = employee.managerId && employee.managerId !== employeeId
          ? await tx.employee.findUnique({where: {tenantId_id: {tenantId, id: employee.managerId}}, select: readableEmployee})
          : null;
        if (!manager || !canParticipate(manager) || !await eligibleAccount(tx, tenantId, manager.id, 'performance:APPROVE')) {
          throw new ConflictException('Assign an active reporting manager with Performance approval access first.');
        }
        const created = await tx.appraisal.createMany({data: {tenantId, cycleId, employeeId}, skipDuplicates: true});
        if (!created.count) throw new ConflictException('This employee already has a review for that quarter.');
        const row = await tx.appraisal.findUniqueOrThrow({
          where: {tenantId_cycleId_employeeId: {tenantId, cycleId, employeeId}},
          select: {id: true, status: true}
        });
        await audit(tx, ctx, 'ASSIGN', 'appraisal', row.id, undefined, {cycleId, employeeId, status: row.status});
        return row;
      });
    }
    if (action === 'close') {
      z.object({}).strict().parse(body ?? {});
      return this.db.$transaction(async tx => {
        const cycle = await lockCycle(tx, tenantId, cycleId);
        const unfinished = await tx.appraisal.count({where: {tenantId, cycleId, status: {in: ['AWAITING_SELF', 'AWAITING_MANAGER']}}});
        if (unfinished) throw new ConflictException('Finish or cancel every outstanding review before closing the cycle.');
        const closed = await tx.appraisalCycle.update({
          where: {tenantId_id: {tenantId, id: cycleId}},
          data: {status: 'CLOSED', closedAt: new Date(), closedBy: ctx.user.id}, select: cycleSummary
        });
        await audit(tx, ctx, 'CLOSE', 'appraisal-cycle', cycleId, {status: cycle.status}, {status: closed.status});
        return closed;
      });
    }
    throw new NotFoundException('Appraisal cycle route not found.');
  }

  async reviews(ctx: Context, method: string, parts: string[], body: unknown) {
    const tenantId = tenant(ctx);
    requirePermission(ctx, 'performance', 'VIEW');
    if (ctx.session.proxyParentSessionId) throw new ForbiddenException('Use a company account to open private appraisals.');
    const [reviewRef, action] = parts;
    if (!reviewRef || parts.length > 2) throw new NotFoundException('Appraisal route not found.');
    const reviewId = id.parse(reviewRef);
    const where = {id: reviewId, tenantId, employee: employeeFilter(ctx)};
    if (method === 'GET' && !action) {
      const row = await this.db.appraisal.findFirst({where, include: {cycle: {select: cycleSummary}, employee: {select: readableEmployee}}});
      if (!row) throw new NotFoundException('Appraisal not found.');
      const own = ctx.user.employeeId === row.employee.id;
      const open = row.cycle.status === 'OPEN';
      const pending = ['AWAITING_SELF', 'AWAITING_MANAGER'].includes(row.status);
      return {
        id: row.id, cycle: row.cycle, employee: conciseEmployee(row.employee), status: row.status,
        goals: row.goalsSnapshot ?? (row.status === 'AWAITING_SELF' ? await goals(this.db, tenantId, row.employee.id, row.cycle.year, row.cycle.quarter) : []),
        selfReview: row.selfReview, selfSubmittedAt: row.selfSubmittedAt,
        managerFeedback: row.managerFeedback, finalRating: row.finalRating, finalizedAt: row.finalizedAt,
        cancelReason: row.cancelReason, cancelledAt: row.cancelledAt,
        canSubmit: open && own && row.status === 'AWAITING_SELF' && canParticipate(row.employee),
        canFinalize: open && row.status === 'AWAITING_MANAGER' && canParticipate(row.employee) && canReview(ctx, row.employee),
        canCancel: open && pending && managesCycle(ctx)
      };
    }
    if (method !== 'POST' || !['self-review', 'final-review', 'cancel'].includes(action)) throw new NotFoundException('Appraisal route not found.');
    return this.db.$transaction(async tx => {
      const target = await tx.appraisal.findFirst({where, select: {id: true, cycleId: true, employeeId: true}});
      if (!target) throw new NotFoundException('Appraisal not found.');
      const cycle = await lockCycle(tx, tenantId, target.cycleId);
      const employee = await obtainEmployee(tx, tenantId, target.employeeId);
      const row = await tx.appraisal.findUniqueOrThrow({where: {tenantId_id: {tenantId, id: reviewId}}});
      let update: Prisma.AppraisalUpdateInput;
      if (action === 'self-review') {
        if (employee.id !== ctx.user.employeeId) throw new ForbiddenException('Only the employee can submit their self-review.');
        if (row.status !== 'AWAITING_SELF') throw new ConflictException('This self-review is no longer open.');
        if (!canParticipate(employee)) throw new ConflictException('Inactive employees cannot submit an appraisal.');
        const {review} = selfInput.parse(body);
        update = {
          status: 'AWAITING_MANAGER', selfReview: review, selfSubmittedBy: ctx.user.id, selfSubmittedAt: new Date(),
          goalsSnapshot: await goals(tx, tenantId, employee.id, cycle.year, cycle.quarter)
        };
      } else if (action === 'final-review') {
        if (!canReview(ctx, employee)) throw new ForbiddenException('Only the current reporting manager can finalize this appraisal.');
        if (row.status !== 'AWAITING_MANAGER') throw new ConflictException('This appraisal is not awaiting manager review.');
        if (!canParticipate(employee)) throw new ConflictException('Inactive employees cannot receive a final review.');
        const actor = await tx.employee.findUnique({where: {tenantId_id: {tenantId, id: ctx.user.employeeId}}, select: readableEmployee});
        if (!actor || !canParticipate(actor)) throw new ForbiddenException('An active reporting manager account is required.');
        const {feedback, rating} = managerInput.parse(body);
        update = {status: 'FINALIZED', managerFeedback: feedback, finalRating: rating, finalizedBy: ctx.user.id, finalizedAt: new Date()};
      } else {
        checkHr(ctx);
        if (!['AWAITING_SELF', 'AWAITING_MANAGER'].includes(row.status)) throw new ConflictException('Only an unfinished appraisal can be cancelled.');
        const {reason} = cancelInput.parse(body);
        update = {status: 'CANCELLED', cancelReason: reason, cancelledBy: ctx.user.id, cancelledAt: new Date()};
      }
      const saved = await tx.appraisal.update({
        where: {tenantId_id: {tenantId, id: reviewId}}, data: update, select: {id: true, status: true}
      });
      // Review contents and ratings are private; record only the transition in the general audit log.
      await audit(tx, ctx, action.toUpperCase(), 'appraisal', reviewId, {status: row.status}, {status: saved.status});
      return saved;
    });
  }
}
