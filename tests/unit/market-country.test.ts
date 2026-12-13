import assert from 'node:assert/strict';
import test from 'node:test';
import {checkoutMarket,companyCountryCode,countryCodes,isCountryCode,isTwoDecimalCurrency} from '../../packages/market-country';

test('billing country uses the saved code or exact country name, not browser locale',()=>{
 assert.equal(countryCodes.length,249);
 assert.equal(companyCountryCode('India'),'IN');
 assert.equal(companyCountryCode(' United States '),'US');
 assert.equal(companyCountryCode('ae'),'AE');
 assert.equal(companyCountryCode('en-US'),'');
 assert.equal(isCountryCode('ZZ'),false);
});

test('checkout does not relabel INR and only presents cards for an explicit non-India country',()=>{
 assert.deepEqual(checkoutMarket('US'),{currency:'INR',billingCountry:'US',methods:['card']});
 assert.deepEqual(checkoutMarket('IN').methods,['upi','card','netbanking','wallet']);
 assert.deepEqual(checkoutMarket(null).methods,checkoutMarket('IN').methods);
});

test('current amount storage accepts only supported two-decimal currencies',()=>{
 for(const code of ['INR','USD','GBP','EUR','AED'])assert.equal(isTwoDecimalCurrency(code),true);
 for(const code of ['JPY','KWD','XXX','ZZZ'])assert.equal(isTwoDecimalCurrency(code),false);
});
