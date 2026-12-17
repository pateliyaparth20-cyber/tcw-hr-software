import assert from 'node:assert/strict';
import {test} from 'node:test';
import {loadRecruitmentWindow} from '../packages/ui/recruitment-page-data.ts';
const rows=total=>Array.from({length:total},(_,i)=>({id:'f-'+i}));
const server=(all,calls)=>async(page,size)=>{
 calls.push([page,size]);return {total:all.length,items:all.slice((page-1)*size,page*size)};
};
test('loads later generic API pages before calculating local candidate counts',async()=>{
 const fixture=rows(527),calls=[];
 assert.deepEqual(await loadRecruitmentWindow(server(fixture,calls)),{items:fixture,total:527,complete:true,pageCount:2});
 assert.deepEqual(calls,[[1,500],[2,500]]);
});
test('capped collections expose true server total and remain explicitly incomplete',async()=>{
 const fixture=rows(2101),calls=[];
 const result=await loadRecruitmentWindow(server(fixture,calls));
 assert.equal(result.items.length,2000);assert.equal(result.total,2101);assert.equal(result.complete,false);
 assert.equal(calls.length,4);
});
test('duplicate pages or shifting totals never report false completeness',async()=>{
 const fixture=rows(500);
 const result=await loadRecruitmentWindow(async page=>page===1?{total:502,items:fixture}:{total:501,items:[fixture[0],{id:'extra'}]});
 assert.equal(result.items.length,501);assert.equal(result.complete,false);
});
test('empty list complete, malformatted list rejects instead of hiding records',async()=>{
 assert.deepEqual(await loadRecruitmentWindow(server([],[])),{items:[],total:0,complete:true,pageCount:1});
 await assert.rejects(()=>loadRecruitmentWindow(async()=>({items:[],total:undefined})),/temporarily unavailable/);
});
