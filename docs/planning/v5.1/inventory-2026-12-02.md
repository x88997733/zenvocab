# ZenVocab V5.1 第 1 步：唯讀盤點報告（2026-12-02）

範圍：repo `/home/claude/zenvocab`（branch `main`，最新 commit `9311293`）。只讀取程式碼與設定，沒有修改檔案、沒有觸發 API、沒有讀取或輸出任何 Secret。Git 工作區目前無未提交變更。

標示規則：【確認】代表直接從程式碼讀到；【推測】代表根據程式碼推論，尚未實際測試。

## A. 現有架構

```
瀏覽器（React + Vite，PWA）
 ├─ localStorage ── zen_vocab_v5（單字庫）、zen_vocab_list*（舊 key，只讀）、zen_vocab_tomb（刪除標記）、偏好設定
 ├─ IndexedDB（idb-keyval）── 閱讀器：books、text、chapters、anno、cover、notes、analysis、stats、phys
 ├─ /api/drive/*（Vercel Functions）── Google OAuth
 │     login → Google 授權 → callback（換 refresh token，存 HttpOnly Cookie zv_drive_rt）
 │     token（用 Cookie 換短期 access token）、logout
 ├─ Google Drive appDataFolder ── zenvocab.json（單字庫雲端副本）
 └─ /api/gemini、/api/article、/api/news（無登入驗證）
```

## B. 資料來源與流向

| 資料 | 位置 | 寫入時機 | 雲端 | 備份 |
|---|---|---|---|---|
| 單字庫 | localStorage `zen_vocab_v5` | 每次 entries 變動（【確認】`saveEntries`） | Drive `zenvocab.json`（2 秒防抖後 `runSync`） | 只有手動匯出 |
| 刪除標記 | localStorage `zen_vocab_tomb` | 刪除單字、清除全部 | 不上傳，只用於合併 | 無 |
| 閱讀器 | IndexedDB | 閱讀、拍照、心得 | 無 | 無 |
| refresh token | HttpOnly Cookie | 登入成功 | 不適用 | 不適用 |

流程（【確認】`App.jsx` 的 `runSync`）：
1. `pullRemote()` 找出 appDataFolder 中第一個 `zenvocab.json` 並下載。
2. `mergeSync(本機, 雲端, 刪除標記)`：同 id 取較新的 updatedAt，依正規化單字去重，刪除時間不早於 updatedAt 的項目不保留。
3. 把合併結果寫回 React state，再 `pushRemote(id, merged)` 整份覆寫。

## C. 功能與程式碼位置

| 功能 | 檔案 |
|---|---|
| Google 登入 | `api/drive/login.js`、`callback.js`、`token.js`、`logout.js`、`lib/drive.js` |
| Drive 讀寫 | `src/services/drive.js` |
| 合併與刪除標記 | `src/utils/sync.js` |
| 同步流程與刪除 | `src/App.jsx`（`runSync`、`remove`、`clear`、`importData`） |
| 單字資料格式與 SRS | `src/utils/vocab.js`（`cleanEntry`、`gradeEntry`、`dueEntries`） |
| AI 呼叫 | `src/services/api.js` → `/api/gemini` |
| 閱讀器儲存 | `src/reading/lib/store.js` |
| 設定頁同步卡片 | `src/pages/SettingsPage.jsx` |

## D. 安全風險（依嚴重程度排序）

1. **【嚴重｜確認】`/api/gemini` 沒有任何驗證**：未檢查 cookie 或 token，任何人都能用你的 `GEMINI_API_KEY` 發送請求。沒有每日或每分鐘限制，也沒有輸入長度上限（`history`、`word`、`image` 都直接使用）。
2. **【高｜確認】`/api/article` 伺服器端抓取使用者提供的任意 URL**：只檢查開頭是 `http://` 或 `https://`，沒有主機白名單，也沒有封鎖私網與 metadata 位址。未登入即可呼叫。【推測】在 Vercel 環境下，可能被拿來探測內部服務或雲端 metadata 端點，需實際測試確認影響範圍。
3. **【中｜確認】`.gitignore` 沒有排除 `.env*`**：目前 repo 中沒有 env 檔，且 `git ls-files` 未見機密檔，所以是潛在風險而非現行洩漏。
4. **【中｜確認】`@vitejs/plugin-react` 使用 `"latest"`**：部署結果不可重現，升級可能破壞建置。
5. **【中｜確認】Google 登入只要求 `drive.appdata`**：無 `openid` 與 `email`，伺服器無法取得穩定的使用者 ID，因此 Gemini 額度無法綁定使用者。
6. **【低｜確認】`zv_drive_rt` Cookie 有效期 1 年**，搭配 `prompt=consent`。登出只清除 Cookie，不撤銷 Google 端的授權。
7. **【低｜確認】`client_secret` 只從環境變數讀取**，程式碼中無硬編碼。

## E. 資料遺失與覆蓋風險

1. **【高｜確認】整份覆寫**：`pushRemote` 每次都以本機合併結果覆寫雲端檔案，沒有版本紀錄，也沒有備份。若本機狀態異常，雲端會跟著被覆寫。
2. **【高｜推測】多裝置首次同步可能產生重複檔案**：`pushRemote` 在沒有 `id` 時建立新檔，而 `findFileId` 只取第一個。兩台裝置同時首次同步時，可能各自建立檔案，之後資料分叉。需要實際測試驗證。
3. **【中｜確認】刪除標記只增不減**：`zen_vocab_tomb` 沒有清理機制，長期使用會持續成長。
4. **【中｜推測】裝置時鐘偏差**：合併依賴各裝置的 `updatedAt`。時鐘快或慢的裝置可能覆蓋較新的編輯。
5. **【中｜推測】舊 key 復活**：`loadEntries` 每次都會讀取 `zen_vocab_list*` 舊 key。若舊 key 內仍有已刪除的單字，可能在重新載入後回來。需要測試。
6. **【高｜確認】閱讀器資料沒有任何備份或匯出**：清除瀏覽器資料或換裝置，閱讀資料即遺失。
7. **【低｜確認】同步失敗時只顯示 toast**：沒有佇列或重試機制，本機資料仍保留。
8. **【低｜推測】localStorage 寫入失敗**：`saveEntries` 回傳布林值，但呼叫端是否處理失敗需要再確認。

## F. OAuth refresh token 失效處理

【確認】`token.js` 遇到 `invalid_grant` 會清除 Cookie，回傳 `reauth`；`runSync` 收到 `reauth` 會把 `signedIn` 設為 false，並顯示「請到設定重新連接」。本機資料保留。

【確認】其他非 `invalid_grant` 的失敗也會回傳 `reauth`，但不會清除 Cookie，下次仍會重試。

【推測】測試模式的 refresh token 約 7 天失效，因此會頻繁觸發重新登入。

## G. V5.1 建議修改清單

| 編號 | 修改 | 難度 | 影響範圍 | 測試方式 |
|---|---|---|---|---|
| 1 | `/api/gemini` 加入 session 驗證與每日、每分鐘額度（Upstash 免費方案，先保留額度再釋放） | 中 | `api/gemini.js`、新增 session 模組、登入流程 | 未登入回 401；超額回 429；Redis 不可用時拒絕；併發測試 |
| 2 | `/api/article` 加入主機白名單，封鎖私網與 metadata 位址，設定逾時與大小上限，並要求登入 | 中 | `api/article.js` | 私網位址與 `169.254.169.254` 被拒；白名單外網域被拒 |
| 3 | 登入加入 `openid email`，驗證 ID token，簽發 HMAC session Cookie | 中高 | `api/drive/*`、`lib/drive.js` | 舊授權與新授權流程都能登入；Cookie 竄改會失效 |
| 4 | 同步前後備份：每次覆寫前在 appDataFolder 保留上一版（例如 `zenvocab.prev.json`） | 低 | `src/services/drive.js` | 同步後舊版存在；還原後筆數一致 |
| 5 | 同步加入筆數比對與異常保護：雲端筆數異常大幅下降時中止覆寫 | 低 | `src/App.jsx` 的 `runSync` | 模擬雲端空檔案、雲端少量資料時的行為 |
| 6 | 修正首次建立重複檔案：建立前再查一次，多個檔案時選定單一主檔 | 中 | `src/services/drive.js` | 兩個裝置同時首次同步，確認只有一份檔案 |
| 7 | 閱讀器 IndexedDB 加入匯出 JSON 與還原 | 中 | `src/reading/lib/store.js`、設定頁 | 匯出後清空、還原，比對筆數與內容 |
| 8 | 刪除標記定期清理（超過 N 天且雲端已無該項目） | 低 | `src/utils/sync.js` | 單元測試 |
| 9 | `.gitignore` 加入 `.env*`，並固定 `@vitejs/plugin-react` 版本 | 低 | `.gitignore`、`package.json` | `git check-ignore` 驗證；建置成功 |
| 10 | 舊 key 讀取後寫回新 key 並清除舊 key（需確認後再做） | 中 | `src/utils/vocab.js` | 比對遷移前後的單字數 |
| 11 | Gemini 輸入長度上限（`word`、`history`、`image`） | 低 | `api/gemini.js` | 超長輸入回 400 |

## H. 已確認與推測

**已確認（程式碼直接可見）**：OAuth 流程、`drive.appdata` 範圍、整份覆寫、`pushRemote` 無 id 時建立新檔、`findFileId` 取第一個、`/api/gemini` 無驗證、`/api/article` 只檢查協定、閱讀器無備份、`.gitignore` 缺少 `.env*`、`plugin-react` 為 latest。

**推測（需實際測試）**：多裝置重複檔案、裝置時鐘偏差、舊 key 復活、7 天 refresh token 失效、SSRF 的實際影響、localStorage 寫入失敗的處理。

**未檢查**：Vercel 後台的環境變數實際內容、Google Cloud 同意畫面狀態、Google 授權的實際有效期、Redis 方案的目前條款、SettingsPage 內匯出功能的實作細節。

## I. 停止點

盤點完成。等待審核，尚未開始第 2 步。
