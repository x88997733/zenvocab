import {useRef} from 'react';
import {Download,Upload,Trash2,Smartphone,Cloud,RefreshCw,LogOut} from 'lucide-react';

export default function SettingsPage({entries,onImport,onClear,toast,drive,onSyncNow,onSignIn,onSignOut}){
  const ref=useRef();

  function exp(){
    if(!entries.length)return toast('目前沒有單字可匯出','error');
    const b=new Blob([JSON.stringify(entries,null,2)],{type:'application/json'});
    const u=URL.createObjectURL(b);
    const a=document.createElement('a');
    a.href=u;
    a.download=`zen_vocab_5_${new Date().toISOString().slice(0,10)}.json`;
    a.click();
    URL.revokeObjectURL(u);
    toast('單字備份檔已匯出');
  }

  const status=drive.busy?'同步中…':drive.signedIn?`已連接 Google 雲端硬碟${drive.last?` · 上次同步 ${drive.last}`:''}`:'尚未連接，資料只保存在這台裝置';

  return <div className="page">
    <header className="page-title"><h1>設定與備份</h1><p>備份與清除只處理單字；書籍、心得與閱讀紀錄會跟著 Google 雲端硬碟一起同步（進書櫃時自動同步），不會被匯出或清除。</p></header>
    <section className="settings-list">
      <div className="install-tip"><Cloud/><div><strong>雲端同步（Google 雲端硬碟）</strong><span>{status}</span></div></div>
      {drive.signedIn
        ?<>
          <button onClick={onSyncNow} disabled={drive.busy}><RefreshCw/><div><strong>立即同步</strong><span>合併本機與雲端的單字；書櫃進書櫃時自動同步</span></div></button>
          <button onClick={onSignOut}><LogOut/><div><strong>中斷雲端同步</strong><span>資料會保留在這台裝置</span></div></button>
        </>
        :<button onClick={onSignIn}><Cloud/><div><strong>連接 Google 雲端硬碟</strong><span>用 Google 帳號登入，資料存在你自己的雲端硬碟</span></div></button>}
      <button onClick={exp}><Download/><div><strong>匯出單字備份</strong><span>只下載單字 JSON，不含書籍與心得</span></div></button>
      <button onClick={()=>ref.current?.click()}><Upload/><div><strong>匯入單字備份</strong><span>自動合併、不覆蓋既有單字</span></div></button>
      <input ref={ref} hidden type="file" accept="application/json,.json" onChange={onImport}/>
      <div className="install-tip"><Smartphone/><div><strong>安裝到手機桌面</strong><span>iPhone：Safari 分享 → 加入主畫面。Android：Chrome 選單 → 安裝應用程式。</span></div></div>
      <button className="danger" onClick={onClear}><Trash2/><div><strong>清除全部單字</strong><span>只刪單字，不刪書籍與心得；清除前請先匯出單字備份</span></div></button>
    </section>
  </div>;
}
