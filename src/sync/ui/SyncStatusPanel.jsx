// Read-only sync status panel (phase 6). The only action is re-checking. It performs no repair and no write.
// Startup results are subscribed to, not sampled once: the panel shows the final result whichever finishes first.
import {useCallback,useEffect,useState} from 'react';
import {RefreshCw} from 'lucide-react';
import {observeAppSync} from '../storage/appStatus.js';
import {startupCheck} from '../storage/startupCheck.js';
import {viewModel} from './statusView.js';

export default function SyncStatusPanel(){
  const [obs,setObs]=useState(null);
  const [startup,setStartup]=useState(null);
  const [busy,setBusy]=useState(false);

  // Subscribe, then read last(): this covers a startup result that already arrived and one that arrives later.
  // Re-checking never re-runs the startup check.
  useEffect(()=>{
    setStartup(startupCheck.last());
    return startupCheck.subscribe(setStartup);
  },[]);

  const check=useCallback(async()=>{
    setBusy(true);
    try{
      setObs(await observeAppSync());
    }catch{
      setObs({activeSource:'localStorage',integrity:{status:'check-failed'},mirror:{},observedAt:new Date().toISOString()});
    }finally{
      setBusy(false);
    }
  },[]);

  useEffect(()=>{check()},[check]);

  const vm=obs?viewModel(obs,startup):null;

  return <div className="install-tip sync-status" data-tone={vm?.tone??'pending'}>
    <RefreshCw/>
    <div>
      <strong>資料同步狀態（唯讀）</strong>
      <span>{vm?vm.headline:'檢查中…'}</span>
      {vm && <dl>{vm.rows.map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
      <button onClick={check} disabled={busy}>重新檢查</button>
    </div>
  </div>;
}
