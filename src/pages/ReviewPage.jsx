import {useMemo,useRef,useState} from 'react';
import {GraduationCap,Volume2,Mic,MicOff,RotateCcw,Check,Smile,Plus,X} from 'lucide-react';
import {dueByLevel,dueCounts,levelTotals,levelLabel,pickReviewLevel,nextDueLevel,LEVELS,UNGRADED,norm} from '../utils/vocab';
import {speak,similarity} from '../utils/speech';
import {useSpeech} from '../hooks/useSpeech';
import {lookupWord} from '../services/api';
import SelectionMenu from '../components/SelectionMenu';

const BATCH=5; // 每組五個，背完可選擇再背一組或結束
const LEVEL_KEY='zen_review_level'; // 記住上次選的分級

export default function ReviewPage({entries,onGrade,toast,addEntries}){
  // 預設先簡單：沒選過就從 A1 開始，A1 今天沒有待複習才自動往上找最低級。
  const [initial]=useState(()=>pickReviewLevel(entries,localStorage.getItem(LEVEL_KEY)));
  const [level,setLevel]=useState(initial.level);
  const [autoNote,setAutoNote]=useState(initial.auto?`A1 今天沒有待複習，先從 ${levelLabel(initial.level)} 開始`:'');
  // 每級各自的今日進度：切換分級不清除，切回來接續。
  const [sessions,setSessions]=useState(()=>({[initial.level]:{total:dueByLevel(entries,initial.level).length,done:0}}));
  const [inBatch,setInBatch]=useState(0);
  const [batchOver,setBatchOver]=useState(false);
  const [ended,setEnded]=useState(false);
  const [index,setIndex]=useState(0);
  const [show,setShow]=useState(false);
  const [spoken,setSpoken]=useState('');
  const [score,setScore]=useState(null);
  const [detail,setDetail]=useState(null);
  const [busy,setBusy]=useState(false);
  const cardRef=useRef(null);
  const sheetRef=useRef(null);
  const {listening,start,stop}=useSpeech();

  const queue=useMemo(()=>dueByLevel(entries,level),[entries,level]);
  const counts=useMemo(()=>dueCounts(entries),[entries]);
  const totals=useMemo(()=>levelTotals(entries),[entries]);
  const session=sessions[level]||{total:queue.length,done:0};
  const item=queue[Math.min(index,Math.max(queue.length-1,0))];
  const inLibrary=Boolean(detail)&&entries.some(x=>norm(x.word)===norm(detail.word));
  const nextLevel=nextDueLevel(entries,level);

  function switchLevel(next){
    if(next===level)return;
    localStorage.setItem(LEVEL_KEY,next);
    setLevel(next);
    setAutoNote('');
    setSessions(s=>s[next]?s:{...s,[next]:{total:dueByLevel(entries,next).length,done:0}});
    setInBatch(0);setBatchOver(false);setEnded(false);setIndex(0);
    setShow(false);setSpoken('');setScore(null);
  }

  function grade(g){
    onGrade(item.id,g);setShow(false);setSpoken('');setScore(null);
    setSessions(s=>{const cur=s[level]||{total:queue.length,done:0};return{...s,[level]:{...cur,done:cur.done+1}};});
    const n=inBatch+1;
    if(n>=BATCH){setBatchOver(true);setInBatch(0);}else setInBatch(n);
    if(index>=queue.length-1)setIndex(0);
  }

  function mic(){
    if(listening)return stop();
    start(alts=>{const best=alts.map(t=>({t,s:similarity(t,item.word)})).sort((a,b)=>b.s-a.s)[0];setSpoken(best.t);setScore(best.s)},msg=>toast(msg,'error'),t=>setSpoken(t));
  }

  function validText(text){
    if(!/[a-z]/i.test(text)){toast('請選取英文單字或片語','error');return false;}
    if(text.length>100){toast('選取的內容太長，請只選單字或片語','error');return false;}
    return true;
  }

  async function lookup(text){
    if(!validText(text))return;
    setBusy(true);
    try{setDetail(await lookupWord(text));}
    catch(e){toast(e.message||'查詢失敗','error');}
    finally{setBusy(false);}
  }

  function addOne(entry){
    const n=addEntries([entry]);
    toast(n?`已加入「${entry.word}」`:'單字已存在',n?'success':'info');
  }

  async function addFromText(text){
    if(!validText(text))return;
    setBusy(true);
    try{addOne(await lookupWord(text));}
    catch(e){toast(e.message||'加入失敗','error');}
    finally{setBusy(false);}
  }

  const chip=(value,label)=>{
    const noWords=value!=='all'&&totals[value]===0;
    return <button key={value} className={level===value?'active':''} disabled={noWords}
      title={noWords?`${label} 尚未有單字`:`${label} 待複習 ${counts[value]} 個`}
      onClick={()=>switchLevel(value)}>{label}<small>{counts[value]}</small></button>;
  };
  const levelBar=<>
    <div className="level-tabs review-levels" role="tablist" aria-label="英文分級">
      {chip('all','全部')}
      {LEVELS.map(l=>chip(l,l))}
      {totals[UNGRADED]>0&&chip(UNGRADED,'未分級')}
    </div>
    {autoNote&&<p className="review-note">{autoNote}，也可以點上面自己選。</p>}
  </>;

  if(ended)return <div className="page">{levelBar}<div className="review-done"><Smile/><h1>今天先到這裡</h1><p>{levelLabel(level)} 今天完成 {session.done} 個單字。明天再來，每天一組五個，慢慢就記住了。</p></div></div>;
  if(batchOver)return <div className="page">{levelBar}<div className="review-done"><Check/><h1>這一組完成了</h1><p>{levelLabel(level)} 已完成 {BATCH} 個{queue.length?`，還剩 ${queue.length} 個待複習`:''}。要再背一組五個，還是今天到這裡？</p><div className="batch-choice">{queue.length
      ?<button className="primary" onClick={()=>setBatchOver(false)}>再背五個</button>
      :nextLevel&&<button className="primary" onClick={()=>switchLevel(nextLevel)}>換 {levelLabel(nextLevel)}（{counts[nextLevel]} 個）</button>}<button onClick={()=>setEnded(true)}>結束</button></div></div></div>;
  if(!item)return <div className="page">{levelBar}<div className="review-done"><Smile/>
    <h1>{counts.all===0?'今天複習完成':`${levelLabel(level)} 今天複習完成`}</h1>
    <p>{counts.all===0?'做得很好。明天再回來複習到期字卡。':`${levelLabel(level)} 沒有待複習的單字了，其他級別還有 ${counts.all} 個。`}</p>
    {nextLevel&&<div className="batch-choice"><button className="primary" onClick={()=>switchLevel(nextLevel)}>換 {levelLabel(nextLevel)}（{counts[nextLevel]} 個）</button><button onClick={()=>switchLevel('all')}>全部一起複習</button></div>}
  </div></div>;

  return <div className="page review-page">
    {levelBar}
    <header className="review-head"><div><span>{levelLabel(level)} 今日 {session.done} / {session.total}</span><strong>本組 {inBatch+1} / {BATCH}</strong></div><div className="progress"><i style={{width:`${session.total?Math.min(session.done/session.total,1)*100:0}%`}}/></div></header>
    <article className="review-card" ref={cardRef}>
      <div className="review-word">
        <span>{item.level||'未分級'}</span>
        <h1>{item.word}</h1>
        <p>{item.phonetic}</p>
        {item.phonicsSplit&&<p className="phonics-hint">{item.phonicsSplit}</p>}
        <button onClick={()=>speak(item.word)}><Volume2/>聽發音</button>
      </div>
      <div className="speech-test">
        <button onClick={mic} className={listening?'recording':''}>{listening?<MicOff/>:<Mic/>}</button>
        <div><strong>唸看看這個單字</strong><span>{spoken?`系統聽到：${spoken}`:'這是語音辨識匹配，不是專業音素評分'}</span>{score!==null&&<b>匹配度 {score}%</b>}</div>
      </div>
      {show
        ?<div className="answer"><h2>{item.translation}</h2><p>{item.definition}</p><div className="example"><p>{item.example}</p><button onClick={()=>speak(item.example)}><Volume2/></button><small>{item.exampleTranslation}</small></div></div>
        :<button className="show-answer" onClick={()=>setShow(true)}>顯示答案</button>}
    </article>
    <SelectionMenu targetRef={cardRef} onSpeak={speak} onLookup={lookup} onAdd={addFromText}/>
    <SelectionMenu targetRef={sheetRef} onSpeak={speak} onLookup={lookup} onAdd={addFromText}/>
    {show&&<div className="grade-grid">
      <button onClick={()=>grade('again')}><RotateCcw/><strong>忘記</strong><span>今天再看</span></button>
      <button onClick={()=>grade('good')}><Check/><strong>記得</strong><span>延後複習</span></button>
      <button onClick={()=>grade('easy')}><GraduationCap/><strong>很熟</strong><span>拉長間隔</span></button>
    </div>}
    {detail&&<div className="modal-backdrop" onClick={()=>setDetail(null)}>
      <section className="sheet" ref={sheetRef} onClick={e=>e.stopPropagation()}>
        <header><div><h2>{detail.word}</h2><p>{detail.phonetic} · {detail.partOfSpeech} · {detail.level||'未分級'}</p></div><button onClick={()=>setDetail(null)}><X/></button></header>
        <div className="detail-actions">
          <button onClick={()=>speak(detail.word)}><Volume2/>聽發音</button>
          <button onClick={()=>addOne(detail)} disabled={busy||inLibrary}>{inLibrary?'已在單字庫':<><Plus/>加入單字庫</>}</button>
        </div>
        {(detail.kk||detail.phonicsSplit)&&<div className="phonics">{detail.kk&&<span>KK [{detail.kk}]</span>}{detail.phonicsSplit&&<b>{detail.phonicsSplit}</b>}{detail.phonicsRule&&<p>{detail.phonicsRule}</p>}</div>}
        <h3>{detail.translation}</h3>
        <p>{detail.definition}</p>
        <div className="example"><p>{detail.example}</p><button onClick={()=>speak(detail.example)}><Volume2/></button><small>{detail.exampleTranslation}</small></div>
      </section>
    </div>}
  </div>;
}
