import {test} from 'node:test';
import assert from 'node:assert/strict';

// vocab.js 會用到 localStorage / crypto，Node 測試先補最小 stub。
globalThis.localStorage={_:{},getItem(k){return this._[k]??null;},setItem(k,v){this._[k]=v;}};
const {cleanEntry,dueByLevel,dueCounts,levelTotals,pickReviewLevel,nextDueLevel,UNGRADED}=await import('./vocab.js');

const past='2000-01-01', future='2999-01-01';
const mk=(word,level,nextReviewAt=past)=>cleanEntry({word,level,nextReviewAt});
const list=[
  mk('apple','A1'),mk('book','A1'),mk('cat','A1',future),
  mk('travel','A2'),
  mk('industrial','B2'),mk('economy','B2'),
  mk('mystery',''),mk('unknown','???'),
];

test('未標或無法辨識的分級歸未分級，不猜 B1',()=>{
  assert.equal(mk('x','').level,'');
  assert.equal(mk('x','???').level,'');
  assert.equal(mk('x','beginner').level,'A1');
  assert.equal(mk('x','b2').level,'B2');
});

test('dueByLevel 只回該級到期字，全部含未分級',()=>{
  assert.deepEqual(dueByLevel(list,'A1').map(i=>i.word),['apple','book']);
  assert.deepEqual(dueByLevel(list,'B2').map(i=>i.word),['industrial','economy']);
  assert.deepEqual(dueByLevel(list,UNGRADED).map(i=>i.word),['mystery','unknown']);
  assert.equal(dueByLevel(list,'all').length,7);
  assert.equal(dueByLevel(list,'C1').length,0);
});

test('dueCounts / levelTotals 數量正確',()=>{
  const c=dueCounts(list);
  assert.deepEqual([c.all,c.A1,c.A2,c.B1,c.B2,c.C1,c[UNGRADED]],[7,2,1,0,2,0,2]);
  const t=levelTotals(list);
  assert.deepEqual([t.all,t.A1,t.C2,t[UNGRADED]],[8,3,0,2]);
});

test('預設先 A1；A1 無待複習自動往上找最低級',()=>{
  assert.deepEqual(pickReviewLevel(list,null),{level:'A1',auto:false});
  const noA1=[mk('travel','A2'),mk('industrial','B2')];
  assert.deepEqual(pickReviewLevel(noA1,null),{level:'A2',auto:true});
  const onlyUngraded=[mk('mystery','')];
  assert.deepEqual(pickReviewLevel(onlyUngraded,null),{level:UNGRADED,auto:true});
  assert.deepEqual(pickReviewLevel([],null),{level:'A1',auto:false});
});

test('記住的選擇優先於預設',()=>{
  assert.deepEqual(pickReviewLevel(list,'B2'),{level:'B2',auto:false});
  assert.deepEqual(pickReviewLevel(list,'all'),{level:'all',auto:false});
  assert.deepEqual(pickReviewLevel(list,'bogus'),{level:'A1',auto:false});
});

test('nextDueLevel 找下一個有待複習的級別',()=>{
  assert.equal(nextDueLevel(list,'A1'),'A2');
  assert.equal(nextDueLevel(list,'B2'),UNGRADED);
  assert.equal(nextDueLevel([mk('apple','A1')],'A1'),null);
  assert.equal(nextDueLevel(list,'all'),'A1');
});
