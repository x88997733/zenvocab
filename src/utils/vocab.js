const KEY='zen_vocab_v5'; const LEGACY=['zen_vocab_list_permanent','zen_vocab_list_v3','zen_vocab_list_v2','zen_vocab_list'];
export const norm=v=>String(v||'').trim().toLowerCase(); export const fmtLocalDate=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
// 用本機日期（台灣），避免 UTC 在凌晨 0–8 點算成前一天。
export const today=()=>fmtLocalDate(new Date());
export function cleanEntry(item={}){if(!item.word)return null; const now=new Date().toISOString(); return {id:item.id||crypto.randomUUID(),word:String(item.word).trim(),phonetic:String(item.phonetic||''),kk:String(item.kk||''),phonicsSplit:String(item.phonicsSplit||''),phonicsRule:String(item.phonicsRule||''),partOfSpeech:String(item.partOfSpeech||''),translation:String(item.translation||''),definition:String(item.definition||''),example:String(item.example||''),exampleTranslation:String(item.exampleTranslation||''),level:normLevel(item.level),tags:Array.isArray(item.tags)?item.tags.slice(0,5):[],favorite:Boolean(item.favorite),box:Number.isFinite(item.box)?item.box:0,nextReviewAt:item.nextReviewAt||today(),createdAt:item.createdAt||now,updatedAt:item.updatedAt||now,lastReviewedAt:item.lastReviewedAt||null,correctCount:Number(item.correctCount||0),wrongCount:Number(item.wrongCount||0)};}
// 把舊資料的難度名稱統一成 CEFR（A1–C2）。未標或無法辨識時留空（未分級），不擅自猜分級。
const LEVEL_ALIASES={beginner:'A1',elementary:'A2','pre-intermediate':'A2',intermediate:'B1','upper-intermediate':'B2',advanced:'C1',proficient:'C2',expert:'C2'};
function normLevel(v){const s=String(v||'').trim(); if(/^[ABC][12]$/i.test(s))return s.toUpperCase(); return LEVEL_ALIASES[s.toLowerCase()]||'';}
export const LEVELS=['A1','A2','B1','B2','C1','C2'];
export const UNGRADED='ungraded';
export const levelOf=item=>LEVELS.includes(item?.level)?item.level:UNGRADED;
export const levelLabel=level=>level===UNGRADED?'未分級':level;
export function mergeEntries(...groups){const map=new Map(); groups.flat().forEach(raw=>{const item=cleanEntry(raw); if(!item)return; const key=norm(item.word); if(!map.has(key))map.set(key,item);}); return [...map.values()].sort((a,b)=>new Date(b.createdAt)-new Date(a.createdAt));}
export function loadEntries(){let all=[]; for(const key of [KEY,...LEGACY]){try{const parsed=JSON.parse(localStorage.getItem(key)||'[]'); if(Array.isArray(parsed))all.push(...parsed);}catch{}} return mergeEntries(all);}
export function saveEntries(list){try{localStorage.setItem(KEY,JSON.stringify(list)); return true;}catch{return false;}}
const intervals=[0,1,3,7,14,30]; export function gradeEntry(item,grade){const next={...item,lastReviewedAt:new Date().toISOString(),updatedAt:new Date().toISOString()}; if(grade==='again'){next.box=0; next.wrongCount+=1;} else {next.box=Math.min((next.box||0)+(grade==='easy'?2:1),intervals.length-1); next.correctCount+=1;} const date=new Date(); date.setDate(date.getDate()+intervals[next.box]); next.nextReviewAt=fmtLocalDate(date); return next;}
export const dueEntries=list=>list.filter(i=>!i.nextReviewAt||i.nextReviewAt<=today()).sort((a,b)=>(a.box||0)-(b.box||0));
// 依分級篩選到期單字；'all' 含未分級，'ungraded' 只看未標分級者。
export const dueByLevel=(list,level)=>dueEntries(level==='all'?list:list.filter(i=>levelOf(i)===level));
// 每級待複習數量（真實計算），含全部與未分級。
export function dueCounts(list){const c={all:0,[UNGRADED]:0}; LEVELS.forEach(l=>c[l]=0); dueEntries(list).forEach(i=>{c.all+=1; c[levelOf(i)]+=1;}); return c;}
// 每級單字總數（不分到期），用來判斷該級是否完全沒有單字。
export function levelTotals(list){const c={all:list.length,[UNGRADED]:0}; LEVELS.forEach(l=>c[l]=0); list.forEach(i=>{c[levelOf(i)]+=1;}); return c;}
// 預設先簡單：有記住的選擇就沿用；否則從 A1 往上找第一個有待複習的最低級。
export function pickReviewLevel(list,saved){
  if(saved==='all'||saved===UNGRADED||LEVELS.includes(saved))return{level:saved,auto:false};
  const counts=dueCounts(list);
  for(const l of LEVELS)if(counts[l]>0)return{level:l,auto:l!=='A1'};
  if(counts[UNGRADED]>0)return{level:UNGRADED,auto:true};
  return{level:'A1',auto:false};
}
// 目前級別做完後，下一個還有待複習的級別（往上找，再繞回未分級）；沒有回傳 null。
export function nextDueLevel(list,current){
  const counts=dueCounts(list);
  const order=[...LEVELS,UNGRADED];
  const start=order.indexOf(current);
  for(let k=1;k<=order.length;k++){const l=order[(start+k)%order.length]; if(l!==current&&counts[l]>0)return l;}
  return null;
}