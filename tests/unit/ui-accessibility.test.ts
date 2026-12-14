import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
// This suite renders HTML in Node; Next.js applies the stylesheet in the browser.
const loadStyles=require.extensions['.css'];
require.extensions['.css']=()=>{};
const {Badge,Modal,RecordForm,notificationTarget}=require('../../packages/ui/core') as typeof import('../../packages/ui/core');
if(loadStyles)require.extensions['.css']=loadStyles;
else delete require.extensions['.css'];

test('notification links stay inside the HR application',()=>{
  assert.equal(notificationTarget({url:'/payroll?month=2026-08'}),'/payroll?month=2026-08');
  for(const url of ['//outside.example','/\\outside.example','/\n/outside.example','https://outside.example'])assert.equal(notificationTarget({url}),'/notifications');
});

test('record dialogs expose their title as the accessible name',()=>{
  const html=renderToStaticMarkup(React.createElement(Modal,{title:'Edit employee',onClose:()=>{},children:'Form'}));
  const labelledBy=html.match(/aria-labelledby="([^"]+)"/)?.[1];
  assert(labelledBy);assert(html.includes(`<h2 id="${labelledBy}">Edit employee</h2>`));
});

test('time and duration inputs retain their distinct field labels',()=>{
  const html=renderToStaticMarkup(React.createElement(RecordForm,{fields:[{key:'start',label:'Shift start',type:'time'},{key:'duration',label:'Working time',type:'duration'}],onSave:async()=>{},onCancel:()=>{}}));
  assert.match(html,/<input id="field-start"/);assert.match(html,/for="field-start"/);
  assert.match(html,/<input id="field-duration"/);assert(!html.includes('aria-label="Time"'));
});

test('attendance badges distinguish Half Day from Insufficient Time',()=>{
 const half=renderToStaticMarkup(React.createElement(Badge,{value:'HALF_DAY'}));
 const insufficient=renderToStaticMarkup(React.createElement(Badge,{value:'INSUFFICIENT_HOURS'}));
 assert.match(half,/>Half Day</);assert.doesNotMatch(half,/Insufficient/);assert.match(insufficient,/>Insufficient Time</);
});
