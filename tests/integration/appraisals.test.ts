import test from 'node:test';
import assert from 'node:assert/strict';
import {embeddedDatabase} from '../helpers/database';
import {seed} from '../../prisma/seed';
import {createApp} from '../../apps/api/src/app';
import {hashPassword} from '../../packages/auth';

test('quarterly appraisals link goals through the authenticated HR, employee and manager workflow', async t => {
  process.env.NODE_ENV = 'test';
  process.env.APP_ORIGINS = 'http://localhost:3000';
  const fixture = await embeddedDatabase();
  const {db} = fixture;
  t.after(() => fixture.close());
  await seed(db, {
    adminEmail: 'appraisal-admin@example.test', adminPassword: 'SyntheticAdmin!2026',
    ownerEmail: 'appraisal-owner@example.test', ownerPassword: 'SyntheticHR!2026', companyCode: 'APPRAISAL'
  });
  const company = await db.tenant.update({where: {code: 'APPRAISAL'}, data: {plan: 'ENTERPRISE'}});
  const foreignCompany = await db.tenant.create({data: {name: 'Another appraisal company', code: 'APPRAISAL-OTHER', plan: 'ENTERPRISE'}});
  const {app, io} = await createApp(db);
  await app.listen(0, '127.0.0.1');
  t.after(async () => {io.close(); await app.close();});
  const base = 'http://127.0.0.1:' + app.getHttpServer().address().port + '/api/';
  const password = 'SyntheticReview!2026';
  const passwordHash = await hashPassword(password);
  const cycling = 'performance/appraisal-cycles';
  const reviewing = 'performance/appraisals';
  type Auth = {cookie: string; csrf: string};
  async function call(route: string, auth?: Auth, body?: unknown) {
    const response = await fetch(base + route, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        'Origin': 'http://localhost:3000', 'X-PeopleOS-Portal': 'TENANT',
        ...(body !== undefined ? {'Content-Type': 'application/json'} : {}),
        ...(auth ? {'Cookie': auth.cookie, 'X-CSRF-Token': auth.csrf} : {})
      },
      ...(body !== undefined ? {body: JSON.stringify(body)} : {})
    });
    const data = await response.json();
    return {status: response.status, data, response};
  }
  async function login(email: string, companyCode = company.code, secret = password) {
    const result = await call('auth/login', undefined, {email, companyCode, password: secret});
    assert.equal(result.status, 200, JSON.stringify(result.data));
    return {cookie: result.response.headers.get('set-cookie')!.split(';')[0], csrf: result.data.csrf};
  }
  async function person(code: string, roleCode?: string, managerId?: string, tenantId = company.id) {
    const email = code.toLowerCase() + '@example.test';
    const employee = await db.employee.create({data: {
      tenantId, employeeCode: code, firstName: code, lastName: 'Fixture', email, joiningDate: new Date('2024-01-01'), managerId
    }});
    if (roleCode) {
      const role = await db.role.findUniqueOrThrow({where: {code: roleCode}});
      await db.user.create({data: {tenantId, employeeId: employee.id, roleId: role.id, name: code, email, passwordHash}});
    }
    return employee;
  }
  const hr = await login('appraisal-owner@example.test', company.code, 'SyntheticHR!2026');
  const manager = await person('MANAGER', 'MANAGER');
  const manager2 = await person('MANAGER-TWO', 'TEAM_LEADER');
  const hrEmployee = await person('SECOND-HR', 'HR_ADMIN', manager.id);
  const employee = await person('SELF', 'EMPLOYEE', manager.id);
  const employee2 = await person('COLLEAGUE', 'EMPLOYEE', manager.id);
  const employeeWithoutLogin = await person('NO-LOGIN', undefined, manager.id);
  const employeeWithoutManager = await person('NO-MANAGER', 'EMPLOYEE');
  const alternateTenantHr = await person('APPRAISAL-FOREIGN-HR', 'HR_ADMIN', undefined, foreignCompany.id);
  const self = await login(employee.email), peer = await login(employee2.email);
  const boss = await login(manager.email), replacement = await login(manager2.email);
  const foreignHr = await login(alternateTenantHr.email, foreignCompany.code);
  const employeeHr = await login(hrEmployee.email);
  assert.equal((await call(cycling)).status, 401);

  let cycleId = '', reviewId = '', secondReviewId = '', goalId = '';
  await t.test('HR alone opens one cycle per quarter and assigns only eligible same-tenant employees', async () => {
    const quarter = {year: 2026, quarter: 4};
    assert.equal((await call(cycling, self, quarter)).status, 403);
    assert.equal((await call(cycling, boss, quarter)).status, 403);
    assert.equal((await call(cycling, hr, {...quarter, quarter: 5})).status, 400);
    assert.equal((await call(cycling, hr, {...quarter, tenantId: foreignCompany.id})).status, 400);
    const opening = await call(cycling, hr, quarter);
    assert.equal(opening.status, 200, JSON.stringify(opening.data));
    cycleId = opening.data.id;
    assert.equal((await call(cycling, hr, quarter)).status, 409);
    assert.equal((await call(cycling, foreignHr, quarter)).status, 200);
    assert.equal((await call(cycling + '/' + cycleId, self)).status, 404);
    assert.equal((await call(cycling + '/' + cycleId, foreignHr)).status, 404);
    const assign = cycling + '/' + cycleId + '/assign';
    assert.equal((await call(assign, foreignHr, {employeeId: alternateTenantHr.id})).status, 404);
    assert.equal((await call(assign, hr, {employeeId: alternateTenantHr.id})).status, 404);
    assert.equal((await call(assign, hr, {employeeId: employeeWithoutLogin.id})).status, 409);
    assert.equal((await call(assign, hr, {employeeId: employeeWithoutManager.id})).status, 409);
    assert.equal((await call(assign, boss, {employeeId: employee.id})).status, 403);
    const first = await call(assign, hr, {employeeId: employee.id});
    assert.equal(first.status, 200, JSON.stringify(first.data));
    reviewId = first.data.id;
    assert.equal((await call(assign, hr, {employeeId: employee.id})).status, 409);
    const second = await call(assign, hr, {employeeId: employee2.id});
    assert.equal(second.status, 200, JSON.stringify(second.data));
    secondReviewId = second.data.id;
    assert.equal((await call(cycling + '/' + cycleId + '/close', hr, {})).status, 409);
    const mine = await call(cycling + '/' + cycleId, self);
    assert.equal(mine.status, 200);
    assert.deepEqual(mine.data.items.map((item: any) => item.id), [reviewId]);
    assert.deepEqual(Object.keys(mine.data.items[0].employee).sort(), ['employeeCode', 'firstName', 'id', 'lastName']);
    assert.equal(mine.response.headers.get('cache-control'), 'private, no-store');
    assert.equal((await call(cycling + '/' + cycleId, boss)).data.items.length, 2);
    assert.equal((await call(cycling, replacement)).data.items.length, 0);
    assert.equal((await call(reviewing + '/' + reviewId, peer)).status, 404);
    assert.equal((await call(reviewing + '/' + reviewId, foreignHr)).status, 404);
  });

  await t.test('self-review captures only quarter goals and is immutable', async () => {
    async function goal(date: string, employeeId: string, title: string, status = 'ACTIVE') {
      return db.goal.create({data: {tenantId: company.id, employeeId, title, dueDate: new Date(date), target: 10, progress: 4, status}});
    }
    goalId = (await goal('2026-10-01', employee.id, 'Quarter start goal')).id;
    await goal('2026-12-31', employee.id, 'Quarter end goal');
    await goal('2026-09-30', employee.id, 'Not this prior quarter');
    await goal('2027-01-01', employee.id, 'Next quarter');
    await goal('2026-11-01', employee.id, 'Cancelled goal', 'CANCELLED');
    await goal('2026-11-01', employee2.id, 'Peer private goal');
    const route = reviewing + '/' + reviewId;
    const draft = await call(route, self);
    assert.deepEqual(draft.data.goals.map((row: any) => row.title), ['Quarter start goal', 'Quarter end goal']);
    assert.equal(draft.data.canSubmit, true);
    assert.equal((await call(route + '/final-review', boss, {rating: 4, feedback: 'Too early'})).status, 409);
    assert.equal((await call(route + '/self-review', boss, {review: 'Substitute'})).status, 403);
    assert.equal((await call(route + '/self-review', peer, {review: 'Peer'})).status, 404);
    assert.equal((await call(route + '/self-review', self, {review: ' '})).status, 400);
    assert.equal((await call(route + '/self-review', self, {review: 'Private self-review', rating: 4})).status, 400);
    const submitted = await call(route + '/self-review', self, {review: ' Private results and lessons '});
    assert.equal(submitted.status, 200, JSON.stringify(submitted.data));
    assert.equal(submitted.data.status, 'AWAITING_MANAGER');
    assert.equal((await call(route + '/self-review', self, {review: 'Duplicate'})).status, 409);
    await db.goal.update({where: {id: goalId}, data: {progress: 10, title: 'Changed after submission'}});
    const forBoss = await call(route, boss);
    assert.equal(forBoss.data.canFinalize, true);
    assert.equal(forBoss.data.selfReview, 'Private results and lessons');
    assert.equal(forBoss.data.finalRating, null);
    assert.equal(forBoss.data.goals[0].progress, 4);
    assert.equal(forBoss.data.goals[0].title, 'Quarter start goal');
    assert.equal((await call(route + '/final-review', self, {rating: 4, feedback: 'Not authorized'})).status, 403);
    assert.equal((await call(route + '/final-review', hr, {rating: 4, feedback: 'HR cannot substitute'})).status, 403);
    assert.equal((await call(route + '/final-review', employeeHr, {rating: 4, feedback: 'HR without management relation'})).status, 403);
  });

  await t.test('only the current direct manager may finalize; HR can cancel unfinished and close the cycle', async () => {
    const route = reviewing + '/' + reviewId;
    await db.employee.update({where: {id: employee.id}, data: {managerId: manager2.id}});
    assert.equal((await call(route, boss)).status, 404);
    assert.equal((await call(route + '/final-review', boss, {rating: 4, feedback: 'Former manager'})).status, 404);
    assert.equal((await call(route + '/final-review', replacement, {rating: 6, feedback: 'Out of range'})).status, 400);
    const finalized = await call(route + '/final-review', replacement, {rating: 4, feedback: 'Private feedback with examples'});
    assert.equal(finalized.status, 200, JSON.stringify(finalized.data));
    assert.equal(finalized.data.status, 'FINALIZED');
    assert.equal((await call(route + '/final-review', replacement, {rating: 5, feedback: 'Duplicate'})).status, 409);
    const mine = await call(route, self);
    assert.equal(mine.data.finalRating, 4);
    assert.equal(mine.data.managerFeedback, 'Private feedback with examples');
    assert.equal(mine.data.canSubmit, false);
    assert.equal((await call(route + '/cancel', hr, {reason: 'Cannot cancel finalized'})).status, 409);
    assert.equal((await call(reviewing + '/' + secondReviewId + '/cancel', boss, {reason: 'Cannot cancel as manager'})).status, 403);
    assert.equal((await call(reviewing + '/' + secondReviewId + '/cancel', hr, {reason: 'Employee went on extended leave'})).status, 200);
    assert.equal((await call(reviewing + '/' + secondReviewId, peer)).data.cancelReason, 'Employee went on extended leave');
    assert.equal((await call(cycling + '/' + cycleId + '/close', hr, {})).status, 200);
    assert.equal((await call(cycling + '/' + cycleId + '/assign', hr, {employeeId: hrEmployee.id})).status, 409);
    assert.equal((await call(route, self)).data.cycle.status, 'CLOSED');
    const audits = await db.auditLog.findMany({where: {tenantId: company.id, entityId: reviewId}});
    assert.equal(audits.length, 3);
    assert.doesNotMatch(JSON.stringify(audits), /Private results|Private feedback/);
  });

  await t.test('appraisal endpoints respect the Performance subscription entitlement', async () => {
    await db.tenant.update({where: {id: company.id}, data: {plan: 'GROWTH'}});
    assert.equal((await call(cycling, hr)).status, 403);
    assert.equal((await call(reviewing + '/' + reviewId, self)).status, 403);
  });
});
