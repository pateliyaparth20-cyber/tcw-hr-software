import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makePayrollConverter,parseEcbPayrollRates,isFreshPayrollRateDate} from '../packages/ui/payroll-display-fx-model.ts';

const now=Date.parse('2026-03-13T12:00:00Z');
const xml=`<gesmes:Envelope><Cube><Cube time='2026-03-12'>
 <Cube currency='INR' rate='100.0'/>
 <Cube currency='USD' rate='1.2'/>
 <Cube currency='JPY' rate='175'/>
 </Cube></Cube></gesmes:Envelope>`;
const fixture=parseEcbPayrollRates(xml,now);
test('reliable fixed ECB EUR cross rate, original amount unchanged',()=>{
 assert.deepEqual(fixture,{date:'2026-03-12',rates:{EUR:1,INR:100,USD:1.2,JPY:175}});
 const original=100_000;
 assert.match(makePayrollConverter(fixture,'INR','USD',now)(original),/USD.*12[.,]00|12[.,]00.*USD/);
 assert.equal(original,100_000);
 assert.match(makePayrollConverter(fixture,'INR','JPY',now)(original),/JPY.*1[,\s.]?750|1[,\s.]?750.*JPY/);
});
test('no stale, future, invalid, unsupported, or same-currency estimate',()=>{
 assert.equal(makePayrollConverter(fixture,'INR','INR',now),null);
 assert.equal(makePayrollConverter(fixture,'INR','RUB',now),null);
 assert.equal(makePayrollConverter(fixture,'JPY','USD',now),null);
 assert.equal(makePayrollConverter(fixture,'INR','USD',Date.parse('2026-03-18')),null);
 assert.equal(parseEcbPayrollRates(xml.replace('2026-03-12','2026-03-14'),now),null);
 assert.equal(isFreshPayrollRateDate('2026-02-30',now),false);
 assert.equal(makePayrollConverter(fixture,'INR','USD',now)(NaN),null);
});
test('malformed, duplicated, empty, invalid, and oversized feeds are unavailable',()=>{
 assert.equal(parseEcbPayrollRates('offline',now),null);
 assert.equal(parseEcbPayrollRates(xml.replace("rate='100.0'","rate='0'"),now),null);
 assert.equal(parseEcbPayrollRates(xml.replace("currency='JPY'","currency='INR'"),now),null);
 assert.equal(parseEcbPayrollRates(xml.padEnd(100_000,'x'),now),null);
});
