import {useEffect,useRef,useState} from 'react';
import {Volume2,Search,Plus} from 'lucide-react';

// extra：額外的操作 [{ label, icon, run(text) }]，會接在三個預設按鈕後面。

// 選取文字時，在選取範圍附近浮出「發音／查詢／加入單字庫」。
// 點選單以外的地方會關閉選單。
export default function SelectionMenu({targetRef,onSpeak,onLookup,onAdd,extra=[]}){
  const [menu,setMenu]=useState(null);
  const textRef=useRef('');

  useEffect(()=>{
    function onSelectionChange(){
      const sel=window.getSelection();
      const el=targetRef.current;
      if(!el||!sel||sel.rangeCount===0)return;
      const text=sel.toString().trim();
      if(!text||!el.contains(sel.anchorNode))return;
      const rect=sel.getRangeAt(0).getBoundingClientRect();
      if(!rect.width&&!rect.height)return;
      textRef.current=text;
      // iOS 系統選單通常會出現在選取文字上方，所以我們的選單優先放在下方；下方放不下才放上方。
      const below=rect.bottom+60<window.innerHeight;
      const half=150;
      const center=rect.left+rect.width/2;
      setMenu({
        left:Math.min(Math.max(center,half),window.innerWidth-half),
        top:below?rect.bottom+10:rect.top-10,
        below,
      });
    }
    function onPointerDown(e){
      if(e.target.closest?.('.sel-menu'))return;
      setMenu(null);
    }
    document.addEventListener('selectionchange',onSelectionChange);
    document.addEventListener('pointerdown',onPointerDown);
    return()=>{
      document.removeEventListener('selectionchange',onSelectionChange);
      document.removeEventListener('pointerdown',onPointerDown);
    };
  },[targetRef]);

  function run(fn){
    const text=textRef.current;
    setMenu(null);
    window.getSelection()?.removeAllRanges();
    fn(text);
  }

  if(!menu)return null;
  return <div className={`sel-menu${menu.below?' below':''}`} style={{left:menu.left,top:menu.top}}>
    <button onClick={()=>run(onSpeak)}><Volume2/>發音</button>
    <button onClick={()=>run(onLookup)}><Search/>查詢</button>
    <button onClick={()=>run(onAdd)}><Plus/>加入單字庫</button>
    {extra.map(x=><button key={x.label} onClick={()=>run(x.run)}>{x.icon&&<x.icon/>}{x.label}</button>)}
  </div>;
}
