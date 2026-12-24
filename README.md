# ZenVocab

手機優先的 AI 英文學習與閱讀 PWA：背單字、掃描書頁、書櫃閱讀。

## 功能

### 英文單字
- AI 查單字與片語：音標（IPA＋KK）、拼讀拆解、詞性、中文翻譯、例句、CEFR 等級
- 手機拍照掃描書頁，AI 挑選 5–12 個重點字自動加入
- 本機單字庫：搜尋、收藏、A1–C2 等級篩選
- Leitner 間隔複習（0／1／3／7／14／30 天），每組 5 張
- 語音播放與語音辨識匹配（顯示辨識文字與目標文字的匹配度，不是專業口音評分）
- 連續學習天數（查字、掃描加入新字或完成複習的當天計入）
- 單字 JSON 匯入／匯出備份（只含單字，不含書籍與心得）
- 可連接 Google 雲端硬碟同步單字（只用 App 專屬隱藏資料夾 `drive.appdata`）

### 書櫃與閱讀
- 匯入 TXT、EPUB、PDF，自動轉台灣繁體
- 登錄實體書：拍封面辨識書名／作者／ISBN、拍目錄、拍內頁 OCR 查字
- 閱讀器：捲動／左右翻頁、目錄、書籤、劃線、筆記、搜尋、字級／行距／主題、朗讀逐句高亮
- 選取文字查單字、AI 解釋、金句卡；本章重點、讀後思考題、書籍解析
- 讀書心得 AI 提問整理；閱讀統計與已讀完書櫃
- 書籍全文、封面、劃線、心得與統計存在這台裝置的 IndexedDB，不隨單字備份匯出

### 其他
- PWA 加入手機主畫面，離線可開啟 App 外殼
- 新聞功能已移除；每日新聞改由晨報提供

## 部署到 Vercel

1. 將專案推上 GitHub。
2. 在 Vercel 匯入 Repository。
3. Settings → Environment Variables 新增：
   - `GEMINI_API_KEY`（必填）
   - `GEMINI_MODEL`（選填，預設 `gemini-3.1-flash-lite`）
   - `GOOGLE_CLIENT_SECRET`（選填，要用 Google 雲端硬碟同步才需要）
4. Deploy。

請不要把 API Key 寫進 `src` 裡的任何檔案，也不要把 Key 提交到 GitHub；若曾經外洩，請到 Google AI Studio 重新產生一組並更新 Vercel 環境變數。

## 本機執行

```bash
npm install
npm run dev
```

本機開發若要測試 `/api/gemini` 等後端功能，建議使用 `vercel dev` 並設定上述環境變數；單純 `npm run dev` 只會啟動前端。

## 手機安裝

- iPhone Safari：分享 → 加入主畫面
- Android Chrome：選單 → 安裝應用程式
