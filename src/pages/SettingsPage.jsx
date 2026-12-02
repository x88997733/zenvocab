import {useRef} from 'react';
import {Download,Upload,Trash2,Smartphone,Cloud,RefreshCw,LogOut} from 'lucide-react';
import SyncStatusPanel from '../sync/ui/SyncStatusPanel.jsx';

export default function SettingsPage({entries,onImport,onClear,toast,drive,onSyncNow,onSignIn,onSignOut}){
  const ref=useRef();

  function exp(){
    if(!entries.length)return toast('目前沒有資料可匯出','error');
    const b=new Blob([JSON.stringify(entries,null,2)],{type:'application/json'});
    const u=URL.createObjectURL(b);
    const a=document.createElement('a');
    a.href=u;
    a.download=`zen_vocab_5_${new Date().toISOString().slice(0,10)}.json`;
    a.click();
    URL.revokeObjectURL(u);
    toast('備份檔已匯出');
  }

  const status=drive.busy?'同步中…':drive.signedIn?`已連接 Google 雲端硬碟${drive.last?` · 上次同步 ${drive.last}`:''}`:'尚未連接，資料只保存在這台裝置';

  return <div className="page">
    <header className="page-title"><span>SETTINGS</span><h1>設定與備份</h1><p>單字資料會存在這台裝置；連接 Google 雲端硬碟後可跨裝置同步。</p></header>
    <section className="settings-list">
      <div className="install-tip"><Cloud/><div><strong>雲端同步（Google 雲端硬碟）</strong><span>{status}</span></div></div>
      <SyncStatusPanel/>
      {drive.signedIn
        ?<>
          <button onClick={onSyncNow} disabled={drive.busy}><RefreshCw/><div><strong>立即同步</strong><span>合併本機與雲端的單字</span></div></button>
          <button onClick={onSignOut}><LogOut/><div><strong>中斷雲端同步</strong><span>資料會保留在這台裝置</span></div></button>
        </>
        :<button onClick={onSignIn}><Cloud/><div><strong>連接 Google 雲端硬碟</strong><span>用 Google 帳號登入，資料存在你自己的雲端硬碟</span></div></button>}
      <button onClick={exp}><Download/><div><strong>匯出備份</strong><span>下載 JSON 單字資料</span></div></button>
      <button onClick={()=>ref.current?.click()}><Upload/><div><strong>匯入備份</strong><span>自動合併、不覆蓋既有單字</span></div></button>
      <input ref={ref} hidden type="file" accept="application/json,.json" onChange={onImport}/>
      <div className="install-tip"><Smartphone/><div><strong>安裝到手機桌面</strong><span>iPhone：Safari 分享 → 加入主畫面。Android：Chrome 選單 → 安裝應用程式。</span></div></div>
      <button className="danger" onClick={onClear}><Trash2/><div><strong>清除全部資料</strong><span>清除前請先匯出備份</span></div></button>
    </section>
  </div>;
}
