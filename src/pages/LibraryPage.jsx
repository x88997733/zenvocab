import {useMemo,useState} from 'react';
import {Search,BookOpen} from 'lucide-react';
import WordCard from '../components/WordCard';
import {LEVELS,UNGRADED,levelOf,today} from '../utils/vocab';

export default function LibraryPage({entries,onOpen,onDelete,onFavorite}){
  const [q,setQ]=useState('');
  const [filter,setFilter]=useState('all');
  const [level,setLevel]=useState('all');

  const counts=useMemo(()=>{
    const c={};
    entries.forEach(x=>{const l=levelOf(x);c[l]=(c[l]||0)+1;});
    return c;
  },[entries]);

  const list=useMemo(()=>{
    const todayStr=today();
    const keyword=q.toLowerCase();
    return entries.filter(x=>
      (level==='all'||levelOf(x)===level)
      &&(filter==='all'||(filter==='favorite'&&x.favorite)||(filter==='due'&&x.nextReviewAt<=todayStr))
      &&[x.word,x.translation,...x.tags].join(' ').toLowerCase().includes(keyword)
    );
  },[entries,q,filter,level]);

  return <div className="page">
    <header className="page-title"><h1>我的單字庫</h1><p>共 {entries.length} 個單字，保存在這台裝置；連接雲端硬碟後會自動同步。</p></header>
    <div className="library-tools">
      <div className="filter-tabs">
        <button className={filter==='all'?'active':''} onClick={()=>setFilter('all')}>全部</button>
        <button className={filter==='due'?'active':''} onClick={()=>setFilter('due')}>待複習</button>
        <button className={filter==='favorite'?'active':''} onClick={()=>setFilter('favorite')}>收藏</button>
      </div>
      <div className="level-tabs">
        <button className={level==='all'?'active':''} onClick={()=>setLevel('all')}>全部等級</button>
        {LEVELS.map(l=><button key={l} className={level===l?'active':''} onClick={()=>setLevel(l)}>{l}<small>{counts[l]||0}</small></button>)}
        {counts[UNGRADED]>0&&<button className={level===UNGRADED?'active':''} onClick={()=>setLevel(UNGRADED)}>未分級<small>{counts[UNGRADED]}</small></button>}
      </div>
      <label><Search/><input value={q} onChange={e=>setQ(e.target.value)} placeholder="搜尋單字或中文"/></label>
    </div>
    {list.length
      ?<div className="word-list">{list.map(i=><WordCard key={i.id} item={i} onOpen={onOpen} onDelete={onDelete} onToggleFavorite={onFavorite}/>)}</div>
      :<div className="empty"><BookOpen/><strong>這裡還沒有符合條件的單字</strong><span>先使用查單字或掃描功能加入字卡。</span></div>}
  </div>;
}
