import test from 'node:test';
import assert from 'node:assert/strict';
import {matchBankStatement,parseBankStatement,type PayrollStatementRecord} from '../../packages/ui/payroll-bank-statement-match';

const month='2026-11';
function record(id:string,utr:string|null,patch:Partial<PayrollStatementRecord>={}){return {id,utr,month,amount:123450,employeeCode:id,employeeName:'Test Employee',status:'PAID',provider:'MANUAL',mode:'UPI',...patch}}
test('Parses BOM, quoted INR debit, ignores credit fields and keeps CSV line numbers',()=>{
  const csv='\uFEFFUTR,Debit Amount,Credit Amount,Description\r\n000761,"1,234.50",,"First\nSecond ""line"""\r\nINBOUND,0.00,120.50,Ignore\r\n000762,3,,UPI';
  assert.deepEqual(parseBankStatement(csv),[{line:2,reference:'000761',amount:123450},{line:5,reference:'000762',amount:300}]);
});
test('Rejects ambiguous headers, malformed quotes, invalid amounts and credit-only files',()=>{
  for(const csv of ['UTR,Reference,Debit Amount\nA,A,30','UTR,Amount\nA,20','UTR,Debit Amount\nA,"1.00','UTR,Debit Amount\nA,-2','UTR,Debit Amount\nA,1.001','UTR,Debit Amount\nA,=10','UTR,Debit Amount\nA,9007199254740991','UTR,Debit Amount\nA,0','UTR,Debit Amount\nA,100,extra']){
    assert.throws(()=>parseBankStatement(csv),Error,csv);
  }
});
test('Exact unique UTR and paise only; detects mismatch, missing and duplicate references',()=>{
  const payroll=[record('a',' aa001 '),record('b','aa002'),record('c','a003'),record('d','A004'),record('e','A005'),record('f',' a005 ',{month:'2026-10'}),record('g','00001'),record('h','a010',{month:'2026-10'}),record('i',null)];
  const statement=parseBankStatement('UTR,Debit Amount\nAA001,1234.50\nAA002,1234.51\nA004,1234.50\na004,1234.50\nA005,1234.50\n0001,1234.50\nA010,1234.50\n,1234.50');
  const matches=matchBankStatement(payroll,statement,month);
  assert.deepEqual(matches.filter(x=>x.record).map(x=>x.status),['Matched','Amount Mismatch','Missing In Statement','Ambiguous','Ambiguous','Missing In Statement','Missing Payroll UTR']);
  assert.equal(matches.find(x=>x.reference==='A010')?.note,'Reference belongs to another payroll month.');
  assert.equal(matches.find(x=>x.reference==='0001')?.status,'Missing In Payroll');
  assert.equal(matches.find(x=>x.id==='statement-9')?.status,'Missing In Payroll');
});
test('Excludes pending, reversed, cash and cheque; recognizes settled provider and supports legacy manual response',()=>{
  const payroll=[record('a','A001',{status:'pending',provider:'BANK_API'}),record('b','A002',{status:'reversed',provider:'RAZORPAYX'}),record('c','A003',{mode:'CASH'}),record('d','A004',{mode:'CHEQUE'}),record('e','A005',{status:'processed',provider:'BANK_API'}),record('f','A006',{mode:undefined})];
  const statement=parseBankStatement('UTR,Debit Amount\nA001,1234.50\nA002,1234.50\nA003,1234.50\nA004,1234.50\nA005,1234.50\nA006,1234.50');
  const matches=matchBankStatement(payroll,statement,month);
  assert.deepEqual(matches.filter(x=>x.status==='Matched').map(x=>x.reference),['A005','A006']);
  assert.deepEqual(matches.filter(x=>x.status==='Missing In Payroll').map(x=>x.reference),['A001','A002','A003','A004']);
});
