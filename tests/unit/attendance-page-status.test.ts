import test from 'node:test';
import assert from 'node:assert/strict';
import {matchesAttendancePageStatus as matches} from '../../packages/attendance-engine/page-status';

test('attendance list status uses the rendered live result, not merely stored status',()=>{
  const now=Date.now(),shiftEndTime=new Date(now+1_000);
  assert.equal(matches({status:'MISSING_PUNCH',workingNow:true},'WORKING',now),true);
  assert.equal(matches({status:'MISSING_PUNCH',workingNow:true},'MISSING_PUNCH',now),false);
  assert.equal(matches({status:'PRESENT',outTime:new Date(now),shiftEndTime},'OUT',now),true);
  assert.equal(matches({status:'PRESENT',outTime:new Date(now),shiftEndTime},'OUT',now+2_000),false);
  assert.equal(matches({status:'PRESENT',outTime:new Date(now),shiftEndTime,liveState:'OVER_BREAK'},'OUT',now),false);
  assert.equal(matches({status:'PRESENT',overBreakSeconds:60},'OVER_BREAK',now),true);
  assert.equal(matches({status:'SHORT_HOURS'},'INSUFFICIENT_HOURS',now),true);
});
