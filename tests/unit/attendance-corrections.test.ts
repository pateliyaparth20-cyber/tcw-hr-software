import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {Shift} from '@prisma/client';
import {canReviewCorrection,correctionInstant,projectPunchCorrection} from '../../apps/api/src/attendance-corrections';
import type {Context} from '../../apps/api/src/context';

const date=new Date('2024-02-05'),row={date,status:'MISSING_PUNCH',dayType:'WORKING',leaveUnits:0,payableUnits:0,correctionNote:''};
const shift={startMinute:540,endMinute:1080,timezone:'Asia/Kolkata',fullDayMinutes:480,halfDayMinutes:240,breakStartMinute:780,breakEndMinute:840,punchDrivenBreaks:false,graceMinutes:0,earlyOutGraceMinutes:0,overtimeAfterMinutes:480} as Shift;
const thresholds={fullDayMinutes:480,halfDayMinutes:240,policyEnabled:false};
const inTime=new Date('2024-02-05T03:30:00Z'),outTime=new Date('2024-02-05T12:30:00Z'),now=new Date('2024-02-06T00:00:00Z');

test('one missing punch is projected using shift break and payable-day rules',()=>{
  const raw=[{punchTime:inTime,punchType:'IN',verificationType:'CARD_DEVICE'}];
  const estimated=projectPunchCorrection(row,shift,raw,'OUT',outTime,thresholds,now);
  assert.equal(estimated?.workMinutes,480);
  assert.equal(estimated?.status,'PRESENT');
  assert.equal(estimated?.deltaUnits,100);
  assert.equal(raw.length,1);
  assert.equal(projectPunchCorrection(row,shift,raw,'IN',outTime,thresholds,now),null);
  assert.equal(projectPunchCorrection(row,shift,raw,'OUT',outTime,thresholds,inTime),null);
  assert.equal(projectPunchCorrection({...row,leaveUnits:50},shift,raw,'OUT',outTime,thresholds,now),null);
  assert.equal(projectPunchCorrection(row,shift,[],'OUT',outTime,thresholds,now),null);
});

test('missing check-in and overnight check-out are supported',()=>{
  assert.equal(projectPunchCorrection(row,shift,[{punchTime:outTime,punchType:'OUT'}],'IN',inTime,thresholds,now)?.workMinutes,480);
  const overnight={...shift,startMinute:1320,endMinute:360,breakStartMinute:null,breakEndMinute:null};
  const nightOut=correctionInstant('2024-02-06T06:00','Asia/Kolkata');
  const nightIn=correctionInstant('2024-02-05T22:00','Asia/Kolkata');
  assert.equal(projectPunchCorrection(row,overnight,[{punchTime:nightIn,punchType:'IN'}],'OUT',nightOut,thresholds,new Date('2024-02-06T02:00Z'))?.workMinutes,480);
});

test('invalid local dates and DST gaps or folds are rejected',()=>{
  assert.equal(correctionInstant('2024-02-05T09:00','Asia/Kolkata').toISOString(),inTime.toISOString());
  assert.throws(()=>correctionInstant('2024-02-30T09:00','Asia/Kolkata'));
  assert.throws(()=>correctionInstant('2024-03-10T02:30','America/New_York'));
  assert.throws(()=>correctionInstant('2024-11-03T01:30','America/New_York'));
});

test('only the reporting manager or an authorized attendance administrator can review, never themselves',()=>{
  const ctx=(employeeId:string,code:string,permissions:string[])=>({user:{employeeId,role:{code,permissions}}}) as Context;
  const manager=ctx('manager','MANAGER',['attendance:APPROVE','attendance:REJECT']);
  assert.equal(canReviewCorrection(manager,'worker','manager'),true);
  assert.equal(canReviewCorrection(manager,'worker','another-manager'),false);
  assert.equal(canReviewCorrection(manager,'manager','manager'),false);
  assert.equal(canReviewCorrection(ctx('admin','HR_ADMIN',['attendance:MANAGE']),'worker',undefined),true);
  assert.equal(canReviewCorrection(ctx('worker','EMPLOYEE',['attendance:VIEW']),'other','worker'),false);
});
