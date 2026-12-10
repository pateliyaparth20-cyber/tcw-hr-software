import {test} from 'node:test';
import assert from 'node:assert/strict';
import {summarizeStatutoryLabels} from '../../packages/payroll-engine/statutory-review';

const snapshot={name:'Payroll rules',type:'SETTINGS_SNAPSHOT',settingsId:'rule-1'};
const line=(type:string,name:string,amount:unknown)=>({type,name,amount});

test('summarizes exact saved labels by contribution side in integer minor units',()=>{
 const result=summarizeStatutoryLabels([
  {components:[snapshot,line('DEDUCTION','Provident Fund',100),line('EMPLOYER','Employer PF',50),line('EMPLOYER','Employer EPS',75),line('DEDUCTION','Professional Tax',0)]},
  {components:[snapshot,line('DEDUCTION','Employee State Insurance',0),line('EMPLOYER','Employer ESI',190),line('DEDUCTION','Tax Deducted at Source',240),line('EARNING','Provident Fund',200),line('DEDUCTION',' Employer ESI ',55)]},
 ]);
 assert.equal(result.withSettingsSnapshot,2);
 assert.equal(result.matchingRows,2);
 assert.deepEqual(result.amounts.pf,{employee:{amount:100,matchedRows:1},employer:{amount:125,matchedRows:1}});
 assert.deepEqual(result.amounts.esi,{employee:{amount:0,matchedRows:1},employer:{amount:190,matchedRows:1}});
 assert.deepEqual(result.amounts.pt,{employee:{amount:0,matchedRows:1},employer:null});
 assert.deepEqual(result.amounts.tds,{employee:{amount:240,matchedRows:1},employer:null});
});

test('does not infer liability from legacy rows, duplicates, missing and invalid lines',()=>{
 const result=summarizeStatutoryLabels([
  {components:[line('DEDUCTION','Tax Deducted at Source',70)]},
  {components:[{...snapshot,settingsId:null},line('DEDUCTION','Tax Deducted at Source',100)]},
  {components:[snapshot,line('DEDUCTION','Provident Fund',50),line('DEDUCTION','Provident Fund',75),line('EMPLOYER','Employer PF',90),line('DEDUCTION','Tax Deducted at Source','8')]},
  {components:'legacy'},
 ]);
 assert.equal(result.totalRows,4);
 assert.equal(result.withSettingsSnapshot,1);
 assert.equal(result.ambiguousRows,1);
 assert.equal(result.matchingRows,1);
 assert.deepEqual(result.amounts.pf,{employee:null,employer:{amount:90,matchedRows:1}});
 assert.deepEqual(result.amounts.tds,{employee:null,employer:null});
});
