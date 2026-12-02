// Read-only sync status panel (phase 6). The only action is re-checking. It performs no repair and no write.
import {useCallback,useEffect,useState} from 'react';
import {RefreshCw} from 'lucide-react';
import {observeAppSync} from '../storage/appStatus.js';
import {startupCheck} from '../storage/startupCheck.js';
import {viewModel} from './statusView.js';

export default function SyncStatusPanel(){
  const [vm,setVm]=useState(null);
  const [busy,setBusy]=useState(false);

  const check=useCallback(async()=>{
    setBusy(true);
    try{
      setVm(viewModel(await observeAppSync(), startupCheck.last()));
    }catch{
      setVm(viewModel({activeSource:'localStorage',integrity:{status:'check-failed'},mirror:{},observedAt:new Date().toISOString()}));
    }finally{
      setBusy(false);
    }
  },[]);

  useEffect(()=>{check()},[check]);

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
