# ZenVocab V5.1 技術規格 R3.3（2026-12-02，依第二輪技術審查修訂）

狀態：規格草案，待第三輪審查與使用者核准。本次只修改規格文件，不修改程式碼、測試程式、設定檔，不呼叫外部服務，不變更 Vercel、Production、OAuth、Google Cloud、Upstash 或 Gemini 設定。

## 0. 版本狀態與取代關係

| 文件 | 狀態 | 說明 |
|---|---|---|
| `docs/planning/v5.1/spec-r3.3-2026-12-02.md`（本文件） | 草案，現行 | 取代 R3.2 |
| `docs/planning/v5.1/spec-r3.2-2026-12-02.md` | 歷史版本，保留 | 被本文件取代，不刪除。其中 §7.6 的補償論述已確認錯誤，見 §1 |
| `docs/planning/v5.1/spec-r3.1-2026-12-02.md` | 歷史版本，保留 | 已被 R3.2 取代 |
| `docs/planning/v5.1/spec-r3-2026-12-02.md`、`spec-r2-2026-12-02.md` | 歷史版本，保留 | 已被取代 |
| `docs/planning/v5.1/inventory-2026-12-02.md` | 事實依據，保留 | 本次另以 repo 原始碼補查 IndexedDB 使用方式（見 §3） |

標示規則：【確認】來自 repo 原始碼或已核准決策；【推測】需實測；【待查】需到官方文件或實際服務確認，未確認前不得假設；【待實測】需在真實裝置或測試環境驗證；【待批】需使用者核准；【阻止】在條件滿足前禁止進入實作。

## 1. R3.2 → R3.3 變更紀錄

### 1.1 R3.2 的錯誤更正（必讀）

| 位置 | R3.2 的說法 | 更正 |
|---|---|---|
| §7.6 | 「被覆蓋的變更仍保存在原裝置的待同步佇列中，下次同步會補正，因此單次覆蓋不會造成永久遺失。」 | **錯誤。** §7.3 步驟 8 已在寫後驗證通過後清除佇列，原裝置不再保留該變更。見 §7.1 的模擬。 |
| §7.4 | 寫後驗證可確認完整集合正確。 | **不成立。** 驗證只檢查寫入者自己合併後的集合，無法看見其他裝置在驗證前後的寫入，也無法防止之後的覆寫。 |
| §10.6 | 以 `stg:*`、`rp:*`、`restore:state` 等前綴存放於正式 store，並刪除「備份中不存在的正式 keys」。 | **有衝突。** 閱讀器與新聞頁共用同一個 `keyval-store`，`news:*` 快取不在備份清單內，會被誤刪。見 §3.2、§10.1。 |
| §4.2 | 以清除 Cookie 作為一次性。 | **不足。** Cookie 可被重放或保留，必須有伺服器端一次性消耗。見 §4.2。 |
| §5.4 | 圖片大小「需實測」。 | 已定義明確上限，但 Vercel 請求大小限制仍【待查】。見 §5.4。 |
| §6.1 | IPv4、IPv6 列表。 | 不完整，缺少 TEST-NET、NAT64、6to4、Teredo 等範圍。改為「僅允許全球單播」的方式。見 §6.1。 |

### 1.2 本次修訂的對應

| 審查項目 | 位置 | 結論 |
|---|---|---|
| P0-1 單字同步永久遺失風險 | §7 | 方案 A（整份覆寫）**會永久遺失**，已模擬確認。P1-F 方案 A 實作**阻止**。推薦方案 B（每裝置不可變操作日誌）。見 §7.1 至 §7.8 |
| P0-2 OAuth state 一次性 | §4 | 改為 Redis 伺服器端一次性消耗；定義並行、重複、過期、nonce 重放與 fail-closed。見 §4.2 至 §4.5 |
| P1-1 IndexedDB 還原安全性 | §10 | 定義控制狀態位置、key 相容性、隔離、啟動順序、再次崩潰與 rollback。見 §10.2 至 §10.8 |
| P1-2 其他技術細節 | §5.2、§5.4、§6.1、§7.6A、§8.6、§9.6 | 逐項補足。見各節 |

## 2. 架構決策紀錄

| 編號 | 決策 | 狀態 | 對 R3.2 的關係 |
|---|---|---|---|
| AD-01 | 單字資料：localStorage 工作副本 + Google Drive 雲端正式副本 | 已確認 | 不變 |
| AD-02 | review_logs：IndexedDB 待同步佇列 + Drive 每裝置分片 | 已確認 | 不變 |
| AD-03 | 閱讀器資料：IndexedDB 工作副本 + JSON 備份，不即時同步 | 已確認 | 不變 |
| AD-04 | 登入：Google OAuth + `openid email`，`sub` 為使用者 ID，驗證後才使用 | 已確認（需先測試） | 不變 |
| AD-05 | OAuth 測試：獨立測試用戶端 + Vercel Preview，Production 不變 | 已確認 | 不變 |
| AD-06 | AI 防護：session + 每日 20 次 + 每分鐘 5 次，Redis 原子預留，不可用時拒絕 | 已確認 | 不變 |
| AD-07 | Redis 與 Gemini 進入實作前，需完成限制、隱私與費用確認 | 已確認 | 擴大適用：OAuth 也依賴 Redis，見 AD-19 |
| AD-08 | SSRF：無網域白名單，完整防護 | 已確認 | 修訂 IP 規則為「僅允許全球單播」，見 AD-22 |
| AD-09 | 每日新字以不可變 `createdAt` 換算 Asia/Taipei 推導 | 已確認 | 不變，補充細節（§9） |
| AD-10 | JSON 備份超過 10 MB 只提醒 | 已確認 | 不變 |
| AD-11 | JSON 備份區分「合併匯入」與「閱讀器資料還原」 | 已確認 | 不變 |
| AD-12 | review_logs 分片超過 2 MB 切新分片，舊分片不刪除 | 已確認 | 不變 |
| AD-13 | Drive 寫入：版本偵測、重新讀取、合併、驗證、重試 | **部分撤回** | 單字檔的整份覆寫方案**不採用**（見 AD-18）；review_logs 不受影響 |
| AD-14 | review_logs 每裝置、每月、單一寫入者分片，關閉後不可變 | 已確認（R3.2 草案，本次不變） | 不變 |
| AD-15 | 閱讀器資料還原：staging、切換標記、啟動時復原、回復點 | 草案（R3.3 修訂） | 補充控制狀態位置與 rollback，見 AD-20 |
| AD-16 | OAuth：state、nonce、PKCE、ID Token 簽章驗證、session | 草案（R3.3 修訂） | 補充一次性消耗，見 AD-19 |
| AD-17 | 每日新字以合併後的事件重新推導 | 草案 | 補充 cap 同步，見 AD-21 |
| AD-18 | **單字同步不採用整份覆寫。** 採用每裝置不可變操作日誌（方案 B）。在使用者核准前，P1-F 方案 A 實作**阻止** | 草案，待核准（A-11） | 取代 R3.2 §7.2 的推薦 |
| AD-19 | OAuth state 與 nonce 由 Redis 伺服器端一次性消耗；Redis 不可用時 fail-closed | 草案，待核准（A-16） | 新增 |
| AD-20 | 還原的控制狀態存於獨立資料庫 `zv-control`；staging 與回復點各自為獨立資料庫；只處理 allowlist 內的 key；啟動時先復原再載入 | 草案 | 取代 R3.2 §10.6 的同庫前綴設計 |
| AD-21 | 每日新字上限以 `settings` 操作同步，跨裝置推導一致 | 草案，待核准（A-09） | 修訂 R3.2 §9.6 的本機上限 |
| AD-22 | SSRF 採「僅允許全球單播」規則，外加明確拒絕的特殊用途範圍 | 草案 | 修訂 R3.2 §6.1 |
| AD-23 | Gemini：Retry-After 以伺服器時鐘計算；JSON 與圖片大小有明確上限 | 草案 | 補充 §5 |

## 3. 現況基線與 repo 補查

### 3.1 既有基線（R3.2 §3，仍有效）

- 登入：refresh token 存於 HttpOnly Cookie `zv_drive_rt`，scope 僅 `drive.appdata`。【確認】
- 同步：整份覆寫 `zenvocab.json`，無版本偵測。【確認】
- AI：`/api/gemini` 無驗證、無額度。【確認】
- `/api/article`：只檢查協定。【確認】

### 3.2 IndexedDB 使用方式（本次以 repo 原始碼補查）

| 項目 | 查到的內容 | 狀態 |
|---|---|---|
| 使用的套件 | `idb-keyval`，`package.json` 版本 `^6.2.1` | 【確認】 |
| 呼叫方式 | `src/reading/lib/store.js`、`src/reading/lib/notes.js`、`src/news/NewsPage.jsx` 皆使用套件預設的 `get`／`set`／`del`，**沒有自建 store，沒有 keyPath** | 【確認】 |
| 共用資料庫 | 閱讀器與新聞快取共用同一個預設 store | 【確認】程式呼叫方式；資料庫與 store 名稱（預期為 `keyval-store`、`keyval`）【待查：對照 idb-keyval 6.2.1 原始碼】 |
| key 格式 | 全部為字串，且為 out-of-line key | 【確認】 |
| 閱讀器 key | `books`、`stats`、`notes`、`text:{id}`、`cover:{id}`、`chapters:{id}`、`anno:{id}`、`analysis:{id}`、`phys:{id}` | 【確認】 |
| 新聞快取 key | `news:{YYYY-MM-DD}:digest`、`news:{YYYY-MM-DD}:brief`、`news:{YYYY-MM-DD}:list:{category}` | 【確認】 |
| 其他 localStorage | `rd_goal_min`、`rd_settings`、`news_saved`、`zen_vocab_v5`、`zen_vocab_tomb` | 【確認】 |
| `cover:{id}` 的值 | `saveCover(id, blob)`，值為 Blob | 【確認】 |

**結論**：目前所有 IndexedDB 資料都是同一個 store 內的字串 key。但 R3.2 假設「同庫、前綴、刪除未列出的 key」是不安全的，因為會誤刪 `news:*`。R3.3 改為 allowlist 方式（見 §10.1）。

## 4. Google OAuth 與 session（P0-2）

### 4.1 範圍與測試環境（AD-04、AD-05）

- 新增 scope：`openid`、`email`。`drive.appdata` 不變。
- `sub` 為穩定使用者 ID；`email` 僅供顯示。
- 測試用 OAuth 用戶端與 Redirect URI 只包含 Vercel Preview 網域。【待批 A-01】
- Production 的 OAuth 用戶端、同意畫面與 Redirect URI 全部不變。
- 測試用戶端 Secret 只存於 Preview 環境變數。
- 依賴：OAuth 一次性消耗需要 Redis，因此 P1-C 依賴 AD-07 的 Redis 條款確認（A-02）。【待批 A-16】

### 4.2 Redis 中的 state 記錄（伺服器端一次性）

**儲存位置**：Upstash Redis，與 Gemini 額度共用同一個 Redis 實例，但使用獨立 key 前綴 `oauth:`。

**記錄內容**

| 欄位 | 說明 |
|---|---|
| key | `oauth:st:{sha256(state)}`，只存 state 的雜湊，不存原始 state |
| value | JSON：`{ "nonce": "...", "verifier": "...", "createdAt": "ISO UTC" }` |
| TTL | 600 秒（Redis `EX`） |

**產生規則**
- `state`：32 bytes，`crypto.getRandomValues`，base64url。
- `nonce`：32 bytes，同樣以 CSPRNG 產生。
- `code_verifier`：43 至 128 字元，PKCE S256。【待查：Google 對此類 Web 應用的 PKCE 說明】

**寫入時機**：登入起始端點，在重導到 Google 之前，以 `SET key value EX 600 NX` 寫入。`NX` 保證同一 state 不會被覆寫。寫入失敗回 503，不重導。

**瀏覽器綁定**：同時設定 Cookie `zv_oauth`，值為原始 `state`，HttpOnly、Secure、SameSite=Lax、Max-Age=600。Cookie 只用於綁定同一瀏覽器，不作為驗證的唯一依據。

### 4.3 回呼處理：並行、重複、過期

回呼流程，依序執行，任一步失敗即終止：

1. 解析 `state`、`code`、`error`。缺少 `state` 或 `code` 即拒絕。
2. 比對 URL 的 `state` 與 Cookie `zv_oauth`（常數時間比較）。不符或 Cookie 缺失即拒絕。
3. **伺服器端一次性消耗**：以單一 Lua script 在 Redis 中原子執行：讀取 `oauth:st:{sha256(state)}`，若存在則刪除並回傳內容，若不存在則回傳 nil。
4. 若回傳 nil，拒絕。
5. 無論成功或失敗，都清除 `zv_oauth` Cookie。
6. 以 `code`、步驟 3 取得的 `verifier` 向 Google token 端點交換。**交換必須在步驟 3 之後**，確保同一 state 不會交換兩次。
7. 以步驟 3 取得的 `nonce` 驗證 ID Token（見 §4.4）。
8. 建立 session。

**並行回呼**（同一 state 的兩個請求同時到達）
- Lua script 是原子操作，只有一個請求取得記錄，另一個取得 nil。
- 取得記錄者繼續；未取得者拒絕，回應與「過期」相同，不洩露原因。
- 若取得記錄者在第 6 或第 7 步失敗，state 已消耗，使用者需重新登入。這是 fail-closed 的代價。

**重複回呼**（同一 URL 再次送達，例如重新整理）
- 第一次成功後，state 已刪除，第二次取得 nil，拒絕。
- Google 的 authorization code 同樣只能使用一次，但**不依賴 Google 的拒絕行為**；拒絕由步驟 3 保證。

**過期回呼**
- 超過 600 秒後 Redis 記錄已自動刪除，步驟 3 取得 nil，拒絕。
- 過期 Cookie 由瀏覽器移除，步驟 2 即拒絕。
- 過期回呼不會進行 token 交換。

**不可把清除 Cookie 當成一次性驗證。** 清除 Cookie 只影響後續請求，無法阻止攔截的 URL 被重放；只有步驟 3 的伺服器端消耗才能阻止。

### 4.4 nonce 重放防護與 ID Token 驗證

**nonce 的使用範圍**
- nonce 只存在於步驟 3 取得的記錄中。
- 驗證 ID Token 時，比對的是**記錄中的 nonce**，不是 Cookie 中的值。
- 因為記錄在步驟 3 已刪除，同一 ID Token 再次送入時，沒有對應記錄，無法建立 session。

**ID Token 驗證順序**（沿用 R3.2 §4.3，並補充）

1. 以 Google 官方 JWKS 驗證簽章。演算法限定 RS256；依 `kid` 選金鑰；拒絕 `alg: none` 與其他演算法。【待查：JWKS 位置、快取時間，以及是否改用官方函式庫，見 A-12】
2. `iss` 為 `https://accounts.google.com` 或 `accounts.google.com`。
3. `aud` 等於本 OAuth 用戶端 ID。
4. 若有 `azp`，等於本 OAuth 用戶端 ID。
5. `exp` 晚於現在，允許時鐘偏差 60 秒。
6. `iat` 不晚於現在 60 秒以上。
7. `nonce` 等於步驟 3 記錄中的 nonce（常數時間比較）。
8. `sub` 為非空字串。
9. 若顯示 email，`email_verified` 必須為 true。

只有 1 至 8 全部通過，才使用 `sub`。**JWT decode 不等於驗證**；程式中不得有「只解碼即取用 `sub`」的路徑（T-O15）。

### 4.5 Redis 不可用時的 fail-closed 行為

| 操作 | Redis 不可用時的行為 |
|---|---|
| 登入起始（寫入 state） | 回 503，不重導 Google |
| 回呼（步驟 3 消耗） | 拒絕，不交換 token，不建立 session |
| 已有 session 的一般 API（不需要撤銷檢查） | 維持有效，由 HMAC 驗證決定 |
| Gemini（需要額度） | 回 503（既有 AD-06 規則） |
| 強制撤銷檢查（A-13，若核准） | 拒絕（fail-closed） |
| 登出 | 清除本機 Cookie，仍嘗試撤銷 Google token；Redis 不影響登出 |

【推測】Redis 可用性的實際影響需以 T-O21 實測。

### 4.6 Session（沿用 R3.2 §4.4）

| 項目 | 規定 |
|---|---|
| 格式 | payload `{ sub, iat, exp, kid }`，HMAC-SHA256 |
| 有效期 | 14 天絕對期限 |
| Cookie | `zv_session`，HttpOnly、Secure、SameSite=Lax，Path=`/` |
| 金鑰 | `SESSION_SECRET_CURRENT` 簽發；`SESSION_SECRET_PREVIOUS` 只驗證 |
| 輪替 | 新增 CURRENT，舊值移為 PREVIOUS；等舊 session 過期（14 天）後移除 |
| 登出 | 清除 `zv_session`、`zv_drive_rt`；嘗試以 Google 撤銷（A-14、Q-05） |
| 強制撤銷 | per-user 版本號存於 Redis（A-13，待批） |

### 4.7 舊使用者與正式版切換

- 舊使用者只有 `zv_drive_rt`、沒有 session：提示重新登入一次；原 `zenvocab.json` 必須可讀。
- 正式版切換為 Production 變更，需另行核准（A-04）。
- 切換前待查：測試模式 refresh token 有效期（約 7 天，【待查】），以及正式版是否需要應用程式驗證【待查】。

## 5. Gemini API 防護（AD-06、AD-07、AD-23）

### 5.1 身分

- 第 4 節完成後，`/api/gemini` 只接受有效 session。未登入或簽章不符回 401。

### 5.2 額度與 Retry-After（P1-2）

**額度規則**（沿用 R3.2）
- 每日 20 次，Asia/Taipei 日期，Key：`q:d:{sub}:{YYYY-MM-DD}`。
- 每分鐘 5 次，Key：`q:m:{sub}:{epoch_minute}`，TTL 120 秒。
- 單一 Lua script 同時檢查、`INCR`、設定 TTL。

**Retry-After 計算方式**
- 時鐘來源：Vercel 函式的系統時間（毫秒）。不同實例的時鐘偏差視為可接受，需以 T-RA-02 驗證。【待實測】
- 每分鐘超限：`windowEnd = (floor(nowMs / 60000) + 1) × 60000`，`Retry-After = ceil((windowEnd − nowMs) / 1000)`。
- 每日超限：下一個 Asia/Taipei 午夜的 UTC 毫秒為 `floor((nowMs + 8h) / 86400000) × 86400000 + 86400000 − 8h`，`Retry-After = ceil((nextMidnightMs − nowMs) / 1000)`。Asia/Taipei 無夏令時間。
- 兩者同時超限：取較大值。
- 範圍：最小 1 秒，最大 86400 秒。
- 每分鐘超限時，回應的 `Retry-After` 不得超過 60 秒。

### 5.3 失敗退還（沿用 R3.2）

| 情況 | 處理 |
|---|---|
| 401、400、本服務的 429 | 不預留 |
| 預留後、呼叫 Gemini 前錯誤 | 退還 |
| Gemini 逾時、5xx、網路錯誤、Gemini 429 | 退還；內部重試最多 3 次，整個請求只計一次 |
| Gemini 200 但回應 JSON 驗證失敗 | 退還 |
| Gemini 成功 | 保留 |
| Redis 不可用 | 503，不呼叫 Gemini |

退還以 `DECR` 執行，不低於 0。退還失敗只記錄日誌。

### 5.4 輸入大小上限（P1-2）

| 項目 | 上限 | 量測方式 |
|---|---|---|
| 純文字 JSON 請求 body | 1,048,576 bytes（1 MB） | 先檢查 `Content-Length`，再串流計數；超過即中止 |
| 圖片：單張原始大小 | 2,097,152 bytes（2 MB） | 解碼後的 bytes |
| 圖片請求 body（含 base64 與 JSON） | 3,145,728 bytes（3 MB） | 串流計數 |
| 每次請求圖片數量 | 1 | — |
| 圖片格式 | jpeg、png、webp | 以檔頭 magic bytes 驗證，不只看 MIME 標頭 |
| `word` | 4,000 字元 | — |
| `history` | 最多 20 則，每則 1,000 字元 | — |
| `title`、`author` | 各 200 字元 | — |

- 3 MB 的依據：2 MB 原始圖片經 base64 約為 2.67 MB，加上 JSON 與欄位約 0.1 MB，留有餘裕。
- 【待查】Vercel Functions 的請求 body 上限，若低於 3 MB，需下調圖片上限（A-17）。
- 【待實測】iOS Safari 上傳大圖的成功率。

### 5.5 實作前條件（AD-07）

- Upstash 免費方案限制、隱私與費用條款。【待查 Q-08】
- Gemini 免費方案限制、隱私與費用條款。【待查 Q-08】
- Upstash 是否支援 Lua script、`EVAL` 與 `GETDEL`（R3.3 不依賴 `GETDEL`，改用 Lua）。【待查 Q-12】
- 上述確認完成前，P1-C 與 P1-D 均**阻止**進入實作。

## 6. /api/article SSRF 防護（AD-08、AD-22）

### 6.1 IP 規則（P1-2）

**原則**：只允許全球單播位址。不在全球單播範圍內，或落在特殊用途範圍內，一律拒絕。

**全球單播範圍**
- IPv4：先排除下表所列範圍，其餘視為全球單播。
- IPv6：只接受 `2000::/3`，再排除下表所列範圍。

**IPv4 明確拒絕（以 IANA 特殊用途登錄表為基準）**

| 範圍 | 用途 |
|---|---|
| 0.0.0.0/8 | 本網路 |
| 10.0.0.0/8 | 私有 |
| 100.64.0.0/10 | 共享位址（CGN） |
| 127.0.0.0/8 | 迴環 |
| 169.254.0.0/16 | 連結本地 |
| 172.16.0.0/12 | 私有 |
| 192.0.0.0/24 | IETF 協定指派 |
| 192.0.2.0/24 | 文件用（TEST-NET-1） |
| 192.88.99.0/24 | 6to4 中繼（已棄用） |
| 192.168.0.0/16 | 私有 |
| 198.18.0.0/15 | 基準測試 |
| 198.51.100.0/24 | 文件用（TEST-NET-2） |
| 203.0.113.0/24 | 文件用（TEST-NET-3） |
| 224.0.0.0/4 | 多播 |
| 240.0.0.0/4 | 保留，包含 255.255.255.255 |

**IPv6 明確拒絕**

| 範圍 | 用途 |
|---|---|
| ::/128、::1/128 | 未指定、迴環 |
| ::/96 | IPv4 相容位址（已棄用），整段拒絕 |
| ::ffff:0:0/96 | IPv4 映射位址：取出 IPv4 部分，再以 IPv4 規則檢查 |
| ::ffff:0:0:0/96 | IPv4 轉譯位址，整段拒絕 |
| 64:ff9b::/96 | NAT64，整段拒絕（保守） |
| 64:ff9b:1::/48 | 本地 NAT64，拒絕 |
| 100::/64 | 僅丟棄用途 |
| 2001::/23 | IETF 協定指派（含 Teredo 2001::/32），整段拒絕 |
| 2001:db8::/32 | 文件用 |
| 2002::/16 | 6to4，整段拒絕（保守） |
| 3fff::/20 | 文件用【待查：是否為目前 IANA 登錄】 |
| fc00::/7、fe80::/10、fec0::/10 | 唯一本地、連結本地、已棄用的站台本地 |
| ff00::/8 | 多播 |

- 登錄表版本與日期需以 IANA 官方頁面確認。【待查 Q-14】
- 拒絕清單以「全球單播 allowlist」為主，即使清單遺漏某個特殊範圍，只要不在 `2000::/3`（IPv6）或全球 IPv4 範圍內，仍會被拒絕。

### 6.2 其他防護（沿用 R3.2）

1. 需有效 session。
2. 只允許 `https:`，埠號只允許 443。
3. 第一版不設網域白名單。
4. `dns.lookup(host, { all: true })`；**任一**位址不通過即拒絕。
5. 連線釘住：以已驗證的 IP 建立連線，保留 Host 與 SNI。
6. 重導手動處理，最多 3 跳，每跳重做 2 至 5。
7. 整體 8 秒逾時。
8. 回應串流讀取，超過 2,097,152 bytes 中止。
9. Content-Type 必須是 `text/html`。
10. 每位使用者每分鐘 10 次。
11. 拒絕原因記錄於伺服器日誌，不含 URL 查詢字串。

### 6.3 測試（T-S1 至 T-S9，沿用 R3.2）

見 §14.3。新增 T-S10 至 T-S13 涵蓋 IPv6 與 IPv4 映射位址。

## 7. Google Drive 單字同步（P0-1，AD-13 部分撤回、AD-18）

### 7.1 永久遺失模擬（方案 A：整份覆寫 + 寫後驗證）

假設雲端主檔為 `V0`，A 與 B 各自持有本機待同步佇列。

| 步驟 | 裝置 A | 裝置 B | 雲端主檔 | 說明 |
|---|---|---|---|---|
| 1 | 讀取 `V0` | 讀取 `V0` | `V0` | 兩者都以 `V0` 為合併基礎 |
| 2 | 本機修改單字 w1，合併得 `VA`，寫入 | — | `VA`（含 w1） | A 寫入成功 |
| 3 | 讀回 `VA`，檢查 A 的合併集合（含 w1）：全部存在，驗證通過；**清除 A 的佇列** | — | `VA` | A 的佇列已清空，w1 只存在雲端 |
| 4 | — | 本機修改單字 w2，以**步驟 1 讀到的 `V0`** 合併，得 `VB`（不含 w1），寫入 | `VB`（含 w2，**不含 w1**） | B 的覆寫移除了 w1 |
| 5 | — | 讀回 `VB`，檢查 B 的合併集合（含 w2）：全部存在，驗證通過；清除 B 的佇列 | `VB` | 驗證只檢查 B 自己的集合 |
| 結果 | 無 w1 的任何副本 | 無 w1 的任何副本 | 無 w1 | **w1 永久遺失** |

**為何寫後驗證無法發現**
- 步驟 5 的驗證集合是 B 的合併結果。w1 不在 B 的集合中，因此驗證不會檢查它。
- 步驟 3 的驗證發生在步驟 4 之前，之後沒有任何機制重新檢查 A 的變更。
- R3.2 §7.4 的「完整集合驗證」只覆蓋「當次寫入者所知道的集合」，無法覆蓋「其他裝置已確認、但不在本次集合中的變更」。

**即使 B 沒有任何實際修改**，只要 B 以陳舊的 `V0` 寫回，就會移除 w1。這表示只要有任何一次寫入基於陳舊資料，就可能遺失資料。

**結論**：方案 A 在 §7.1 的情境下會永久遺失 A 的資料。寫後驗證不能保證無遺失。

### 7.2 三種方案比較

| 項目 | 方案 A：整份覆寫 + 寫後驗證 | 方案 B：每裝置不可變操作日誌 | 方案 C：伺服器端序列化寫入 |
|---|---|---|---|
| 運作方式 | 每次寫入整份主檔 | 每裝置只新建自己的操作檔，已上傳的檔案不修改、不覆寫 | 所有寫入經過 Vercel 函式，以鎖序列化後寫入 Drive |
| §7.1 情境的結果 | **永久遺失 w1** | 不遺失：A 的操作檔仍存在，B 的合併會包含它 | 理論上可避免，但見下方限制 |
| 能否保證無遺失 | 否 | 在「已驗證上傳的檔案不被刪除」的前提下，可以（見 §7.4） | 否：鎖有過期與暫停風險，Drive 無法檢查 fencing token |
| 複雜度 | 低 | 中高：需要新的操作檔格式、折疊（fold）邏輯、快照 | 高：需要分散式鎖與 fencing；需要額外狀態儲存 |
| 成本 | 低 | 中：檔案數隨裝置與操作數增加，但可用快照控制讀取成本 | 高：Redis 需承載使用者資料，或新增資料儲存服務 |
| 遷移影響 | 無 | 高：`zenvocab.json` 需轉為初始快照；舊版客戶端相容期需處理（A-15） | 極高：改變正式副本位置，與 AD-01 衝突 |
| 對 Drive 功能的依賴 | 需要條件式更新（未確認） | 需要 `files.list` 名稱前綴查詢（Q-01）與 `createdTime`（Q-02） | 需要 Upstash 的資料容量與可靠性（未確認） |
| 殘餘風險 | 已模擬會永久遺失 | 1. 上傳前本機遺失；2. 使用者或 Drive 刪除操作檔；3. 同一單字的併發編輯，依確定性規則保留一個值（非遺失，但會丟棄另一編輯的值，需告知） | 1. 鎖失效與暫停；2. 使用者資料由 Vercel/Upstash 保存，與隱私承諾衝突；3. 服務可用性依賴 |

**方案 C 的限制說明**：鎖（例如 Redis 鎖）只能限制「同時持有鎖」的時間，無法在 Drive 寫入層檢查 fencing token。若鎖過期後舊的寫入者仍寫入，Drive 不會拒絕。因此方案 C 必須把正式副本搬到能檢查 token 的儲存中，這會改變 AD-01。**方案 C 不推薦，也不在目前的範圍內。**

### 7.3 推薦方案與阻止條件

**推薦：方案 B（AD-18）。**

理由：
- 每個操作檔只由一個裝置建立，且建立後不再修改。沒有任何裝置會覆寫其他裝置的檔案，因此 §7.1 的情境不會發生。
- 不依賴 Drive 未確認的功能（條件式更新）。
- 與 review_logs 的 AD-14 設計一致，可以共用同一層檔案讀寫與驗證程式。

**阻止條件（強制）**
- 在使用者核准 A-11 之前，**P1-F 方案 A 不得進入實作**。
- 若 Q-10 證實 Drive 的 `files.update` 支援條件式更新（If-Match 或等效機制，並回傳 412），方案 A'（整份覆寫 + 條件式更新）可以重新評估。方案 A' 必須通過 T-SYNC-09（§7.1 情境在條件式更新下不遺失），且 Q-10 的結論需記錄於本文件，才可重新核准。T-D12 是方案 A 的負向測試，不適用於方案 A'。
- 在上述任一條件滿足前，P1-F 只能進行設計與測試工具建置，不得實作同步寫入。

### 7.4 方案 B 的設計

**操作檔**
- 檔名：`zenvocab.ops.{deviceId}.{seq:06d}.json`。
- 每個檔案由單一裝置建立，建立後不修改。
- 內容：`{ "schemaVersion": 1, "deviceId", "seq", "ops": [...], "opsSha256": "sha256:..." }`。
- `opsSha256`：`ops` 陣列以 §12.1 的 canonical serialization 產生的 sha256。

**操作類型**

| 類型 | 內容 |
|---|---|
| `upsert` | 單字的完整欄位、`rev`、`updatedAt`、`updatedBy`（裝置 ID） |
| `delete` | 單字 id、`deletedRev`、`deletedAt`、`updatedBy` |
| `settings` | `dailyNewCap` 等設定，含 `rev` 與 `updatedAt`（見 §9.6） |
| `import` | 初始快照的匯入（見 §7.7） |

**折疊（fold）規則**
- 對每個單字 id，取所有 `upsert` 與 `delete` 操作中「最新」者。
- 「最新」比較順序：`rev` 大者勝；`rev` 相同比 `updatedAt`；再比 `updatedBy` 字串；仍相同比操作檔名。
- `delete` 與 `upsert` 併列時，以同一規則比較。`deletedRev ≥ rev` 保持刪除（沿用 R3.2 §7.7）。
- 折疊是確定性的純函式：相同的操作集合，任何裝置都得到相同結果。

**讀取與快取**
- 操作檔不可變，因此可以用 `fileId` 與 `md5Checksum` 快取解析結果。
- 每次同步只列舉並讀取新增的檔案。【待查：Q-01、Q-11】

**寫入**
1. 本機待上傳的操作寫入新的操作檔（create，不是 update）。
2. 上傳後讀回，驗證 `opsSha256` 與 `ops` 相符。
3. 驗證通過後，將對應操作標為 `verified` 並移出佇列。

**快照（壓縮）**
- 快照是可丟棄的派生檔，檔名 `zenvocab.snapshot.{YYYYMMDDTHHMMSSZ}.json`，內容為某時刻的折疊結果，附上它涵蓋的操作檔清單與 `opsSha256`。
- 快照不取代操作檔。操作檔只能由使用者或 Drive 刪除，App 不會刪除。
- 快照只用於加速啟動；若快照與操作檔不符，以操作檔為準。
- 快照的建立時機與保留策略：【待批 A-11 的一部分】。

### 7.5 §7.1 情境在方案 B 下的模擬

| 步驟 | 裝置 A | 裝置 B | 雲端操作檔 | 結果 |
|---|---|---|---|---|
| 1 | 本機新增 w1，寫入 `zenvocab.ops.A.000001.json` | — | `A.1`（含 w1） | — |
| 2 | 讀回驗證通過，標記 w1 為 `verified` | — | `A.1` | A 的佇列清空，但 w1 仍在雲端 |
| 3 | — | 本機新增 w2，寫入 `zenvocab.ops.B.000001.json`。列舉並讀取所有操作檔，折疊後包含 w1 與 w2 | `A.1`、`B.1` | **B 不會移除 A 的操作** |
| 4 | — | 讀回驗證通過 | `A.1`、`B.1` | 兩者都保留 |

### 7.6 寫後驗證的角色（修正 R3.2）

- 方案 B 中，寫後驗證只檢查「本次上傳的操作檔存在且內容正確」。
- 它**不**用來保證集合正確，因為集合正確性由折疊的純函式與不可變操作檔保證。
- 方案 A 的寫後驗證不能保證無遺失，R3.3 不再以它作為資料安全的依據。

#### 7.6A 集合 SHA256 的實際驗證方式（P1-2）

本節定義「集合摘要」與「寫後驗證判定」，適用於方案 B 的快照（一致性檢查），以及若方案 A' 獲採用時的寫後驗證。

**集合元素**
- 單字項目：`["item", id, rev, updatedAt, null]`，`updatedAt` 為 ISO UTC 字串。
- 墓碑：`["tomb", id, deletedRev, deletedAt, null]`。
- 欄位順序固定如上；不包含 `word` 等內容欄位，避免內容變動影響集合判定（內容一致性由 `rev` 決定）。

**摘要計算**
1. 將每個元素以 §12.1 的 canonical serialization 序列化為 JSON 陣列。
2. 依 `(kind, id)` 的 code point 排序（`item` 在 `tomb` 之前）。
3. 將排序後的陣列以 canonical serialization 序列化，計算 sha256，前綴 `sha256:`。
4. 結果記為 `digest(S)`。

**方案 B 中的用途（一致性檢查，不是保證）**
- 快照記錄 `stateDigest = digest(折疊結果)`。
- 任一裝置以相同操作集合重新折疊，必須得到相同的 `stateDigest`（T-OPS-05）。不符表示折疊實作錯誤或操作檔被改動，應停止並回報。

**寫後驗證的判定規則（方案 A／A'）**
- 不以 `digest(E) == digest(R)` 判定通過。原因：他人可能在寫入後合法地寫入較高的 `rev`，digest 會不同，但資料沒有遺失。
- 逐元素判定。對期望集合 E 中每個元素 `e`，讀回 R 中同 `id` 的元素 `r`：
  - 單字項目：`r` 存在，且 `r.rev > e.rev`，或 `r.rev == e.rev` 且兩者的 canonical 元素 sha256 相同。
  - 墓碑：`r` 存在，且 `r.deletedRev ≥ e.deletedRev`。
- 全部通過才判定通過。任一失敗即視為寫入被覆寫或不完整。
- 除錯用途：同時記錄 `digest(E)` 與 `digest(R 限定於 E 的 id)`，不作為判定依據。

**限制（必須明確）**
- 這是**時間點檢查**。通過後，他人仍可以覆寫，本檢查無法阻止或偵測之後的覆寫。
- 因此，本檢查不能作為「無資料遺失」的保證。資料安全性由方案 B 的不可變操作檔提供（§7.4、§7.5）。

**測試**：T-SUM-01 至 T-SUM-06、T-OPS-05（§14.4、§14.7）。

## 7.7 遷移

**初始快照**
- 第一個升級到新版的裝置，讀取現有 `zenvocab.json`（schemaVersion 2），建立 `import` 操作檔，內容為整份 `items` 與 `tombs`。
- `import` 操作以 `rev` 參與折疊，不會覆蓋較新的 `upsert`。
- 同一份 `zenvocab.json` 內容被重複匯入時，結果相同（`import` 是冪等的）。

**舊版客戶端相容期（A-15）**
- 舊版 V5.0 客戶端仍會整份覆寫 `zenvocab.json`。
- 新版在每次同步時，比對 `zenvocab.json` 的 `md5Checksum` 與上次讀取的值。若改變，將其內容視為一次 `import`，寫入新的操作檔。
- 相容期內，`zenvocab.json` 只讀，不再由新版寫入。
- 相容期長度與是否要求舊版強制升級：【待批 A-15】。

**不刪除**：`zenvocab.json` 與歷史版本 `zenvocab.v2.*.json` 保留，不刪除。

### 7.8 殘餘資料遺失風險（R3.3 版本）

| 風險 | 機率與影響 | 處理 |
|---|---|---|
| 裝置在上傳操作檔前遺失本機資料 | 只影響尚未上傳的操作 | 設定頁提示同步後再清除瀏覽器資料；已知的限制 |
| 使用者或 Drive 刪除操作檔 | 該裝置的操作永久遺失 | 快照不替代操作檔；需 Q-03 與使用者教育；App 不提供刪除操作檔的功能 |
| 同一單字的併發編輯 | 依 `rev` 與 `updatedAt` 保留一個值，另一個編輯的內容被覆蓋 | 不是遺失操作，而是衝突解決結果；需在使用說明中揭露（A-11） |
| 方案 B 本身的實作錯誤（例如折疊不確定） | 不確定 | 以 §14.4 的測試與 T-OPS-05 的確定性檢查驗證 |

### 7.9 P1-F 的阻止條件（重申）

- A-11 未核准前：P1-F **不得**實作方案 A。
- A-11 核准為方案 B 後：P1-F 的範圍改為操作日誌層（見 §15）。
- 若 Q-10 證實條件式更新可用，且使用者選擇方案 A'：必須完成 T-SYNC-09 並記錄結果後，才可實作。

## 8. review_logs 同步（AD-02、AD-12、AD-14）

### 8.1 方案摘要（沿用 R3.2 §8.1 的比較結論）

- 採用每裝置、每月、單一寫入者分片（方案 A）。
- 方案 B（共享月分片）與方案 C（每事件一檔）不採用。
- 依賴 Q-01（`files.list` 前綴查詢）與 Q-11（建立後的列舉一致性）。

### 8.2 檔名與唯一性（沿用 R3.2）

- 分片檔名：`zenvocab.logs.{deviceId}.{YYYY-MM}.{seq:04d}.json`。
- 事件 `id`：UUIDv4，建立後不變。
- Drive 不以檔名保證唯一；唯一性由 `deviceId` 單一寫入與事件 `id` 去重保證。

### 8.3 索引（沿用 R3.2，本機快取）

- 無共享索引檔。
- 本機快取：`logs_index_cache`（IndexedDB），可隨時由列舉重建。
- 索引不是唯一資料來源。

### 8.4 分片格式與驗證（沿用 R3.2）

```
{ "schemaVersion": 1, "deviceId", "month", "seq", "closed", "count", "eventsSha256", "events": [...] }
```

`eventsSha256` 與 `count` 必須與 `events` 一致，不符則重讀一次，仍不符則隔離（不刪除）。

### 8.5 大小與孤兒分片（沿用 R3.2）

- 2 MB = 2,097,152 bytes，為上傳檔案內容的 UTF-8 bytes。
- 單一事件上限 16 KB。
- 孤兒分片：合法者納入；不合法者隔離。

### 8.6 重複上傳的冪等性（P1-2，取代 R3.2 §8.6 的重複描述）

**分片的身分**：`(deviceId, month, seq)`。同一身分在雲端可能有多個檔案，原因是建立回應遺失後的重試。

**建立與更新規則**
1. 每個分片的第一次寫入使用 **create**，取得 `fileId`，並將 `fileId` 存於本機 `logs_shards`。
2. 同一分片之後的寫入使用 **update**（以 `fileId`），內容為該分片的完整事件集合（不超過 2 MB）。
3. 因為每個分片只有一個寫入者（同一 `deviceId`，且同一瀏覽器 profile 以 Web Locks 保證同時只有一個寫入），update 不會與其他裝置競爭。

**重試流程（回應遺失時）**
1. 若本機沒有 `fileId`，先列舉名稱為 `zenvocab.logs.{deviceId}.{month}.{seq}.json` 的檔案。
2. 若找到檔案，以其內容的 `eventsSha256` 與事件 id 集合判斷：
   - 內容包含本機所有待上傳事件：視為成功，記錄 `fileId`，不重新建立。
   - 內容不包含部分事件：以 update 寫入完整集合。
3. 若找不到檔案（列舉可能落後，【待查 Q-11】）：重新 create。可能產生重複檔案，但事件 id 去重後結果相同。

**重複檔案的處理**
- 同一 `(deviceId, month, seq)` 的多個檔案，讀取時視為同一分片。
- 事件以 `id` 去重；內容相同的事件保留一筆。
- 不刪除重複檔案。

**冪等性保證**
- 重送相同事件集合，結果相同（以 id 去重）。
- 重送不會產生新事件，也不會改變 `createdAt`。
- 同一事件出現在不同分片（例如重試時分片切換），以 id 去重。

### 8.7 部分成功（沿用 R3.2）

- 只有分片讀回驗證通過的事件才標為 `verified`。
- 其他事件保留在佇列。

### 8.8 讀取與合併（沿用 R3.2）

- 列舉、讀取、以 `id` 聯集；不刪除事件。
- 同 id 內容不同：不覆寫檔案；以 `createdAt` 最小、其次 `deviceId` 字典序最小者保留，並記錄衝突。

### 8.9 同一裝置的多分頁（沿用 R3.2）

- Web Locks 保證同一瀏覽器 profile 同時只有一個寫入者。【待實測：iOS Safari】

## 9. 每日新字（AD-09、AD-17、AD-21）

### 9.1 事件與規範事件（沿用 R3.2 §9.1、§9.2）

- `new_learn`：某 `wordId` 第一次進入新字學習時寫入，`createdAt`（UTC）建立後不可修改。
- 同一 `wordId` 多筆 `new_learn` 時，規範事件為 `createdAt` 最小者，其次 `id` 字典序最小者（UUIDv4 統一小寫比較）。
- 只有規範事件參與計數。

### 9.2 日期與排序（沿用 R3.2 §9.3）

- 日期：規範事件的 `createdAt` 換算為 Asia/Taipei 的 `YYYY-MM-DD`，以 `Intl.DateTimeFormat` 處理，不使用裝置時區。
- 同一日的排序：`createdAt` 升冪，相同時 `id` 字典序升冪。

### 9.3 計數與超限（沿用 R3.2 §9.4）

- 某日 D 的前 `cap` 筆 `countedAsNew = true`，其餘 `false`。
- 超限事件保留，不撤回評分，不刪除紀錄。是否影響學習排程：【待批 A-09】。

### 9.4 離線與晚到（沿用 R3.2 §9.5）

- 離線產生的 `new_learn` 在同步後可能使某日超限，屬於同步後校正。
- 晚到事件使已過去的日期 D 的計數增加時，D 的統計顯示「同步後更新」。

### 9.5 裝置時鐘偏差（沿用 R3.2 §9.7）

- 不修改已寫入的 `createdAt`。
- 同步時，若 `createdAt` 與 Drive 檔案的 `createdTime` 相差超過 24 小時，本機標記 `clockSuspect` 並提示。【待查 Q-02】

### 9.6 每日上限的跨裝置一致性（P1-2，修訂 R3.2 §9.6）

**問題**：R3.2 把上限設為本機設定。若兩台裝置的上限不同，同一份合併資料會得到不同的計數。

**修訂**：上限以 `settings` 操作同步（§7.4 的操作類型）。

- 上限是一個 `settings` 操作，欄位為 `{ "dailyNewCap": 3..10, "rev", "updatedAt", "updatedBy" }`，以 §7.4 的折疊規則決定最新值。
- 計數函式的輸入是「折疊後的規範事件集合」與「折疊後的上限」。兩者都由操作集合確定性地得到。
- 因此，**相同的操作集合 → 相同的上限 → 相同的計數**，與裝置、時區或讀取順序無關。
- 未同步時，各裝置可能顯示不同的計數。UI 必須顯示「上限尚未同步」。

**限制**：只有在兩台裝置都完成同步後，計數才會一致。這與 §9.4 的離線校正一致。

**測試**：T-L15 至 T-L17（見 §14.6）。

### 9.7 上限調整時的歷史日（A-09）

- 預設：所有日期以目前的折疊上限重新推導（不保存歷史上限）。
- 替代方案：每個 `settings` 操作記錄生效日期，歷史日使用當時的上限。此方案需要 cap 歷史記錄，複雜度較高。
- 【待批 A-09】。

## 10. JSON 備份與閱讀器資料還原（P1-1，AD-11、AD-15、AD-20）

### 10.1 還原範圍：allowlist

**資料範圍**由 key 的 allowlist 決定，而不是由「資料庫」或「store」決定，因為閱讀器與新聞快取共用同一個 store。

| 類別 | key 規則 | 是否屬於閱讀器資料還原的範圍 |
|---|---|---|
| 閱讀器資料 | `books`、`stats`、`notes` | 是 |
| 閱讀器資料 | 前綴 `text:`、`cover:`、`chapters:`、`anno:`、`analysis:`、`phys:` | 是 |
| 新聞快取 | 前綴 `news:` | **否**。不備份、不覆蓋、不刪除（A-18） |
| 其他 IndexedDB key | 不在上述 allowlist 內 | **否**。不備份、不覆蓋、不刪除 |
| localStorage | `zen_vocab_v5`、`zen_vocab_tomb`、`rd_goal_min`、`rd_settings`、`news_saved` | **否** |

**規則**
- 還原只讀寫 allowlist 內的 key。
- 寫入前列出「會覆蓋」與「會刪除」的 key 數量。
- 「會刪除」指：allowlist 內，存在於正式資料但不存在於備份的 key。
- allowlist 外的 key，無論備份內容為何，一律忽略。匯入檔若含 allowlist 外的 key，列為錯誤並拒絕整個檔案。

### 10.2 控制狀態的儲存位置（P1-1）

**獨立資料庫 `zv-control`**，store 名稱 `control`，out-of-line string key。

| key | 內容 | 說明 |
|---|---|---|
| `restore:state` | 見下表 | 唯一的還原狀態記錄 |
| `restore:lastDone` | `{ restoreId, finishedAt }` | 最近一次成功的還原 |
| `restore:points` | `[{ rpId, createdAt, manifestSha256 }]` | 回復點索引，最多 3 筆 |

`restore:state` 內容：

```
{ "schemaVersion": 1, "restoreId": "UUIDv4", "state": "...", "phase": "...",
  "backupManifestSha256": "sha256:...", "stagingDb": "zv-restore-stg-{id}",
  "rpDb": "zv-restore-rp-{id}", "rpManifestSha256": "sha256:...|null",
  "attempt": 0, "updatedAt": "ISO UTC" }
```

**為何獨立於閱讀器資料庫**：閱讀器資料庫在還原時會被修改，若控制狀態在同一庫，還原失敗時可能與資料一起遺失或被覆蓋。獨立資料庫可以在閱讀器資料庫損毀時仍被讀取。

**控制資料庫無法開啟**：停用還原與匯入功能，閱讀功能照常運作。此時不可能有被偵測到的進行中還原；還原只能在控制資料庫可用時開始，因此不會產生無法偵測的中斷狀態。

### 10.3 Key 相容性檢查（P1-1）

- 閱讀器資料庫與 staging、回復點資料庫都使用**相同的 key 格式**：字串、out-of-line、無 keyPath。
- 開始還原前，preflight 檢查：
  1. 閱讀器資料庫的 object store 清單與預期相符。
  2. 預期的 store 的 `keyPath` 為 `null`（out-of-line）。
  3. 所有 allowlist key 皆為字串。
  4. 值的型別只允許：可結構化複製的 JSON 值，以及 `Blob`（僅 `cover:`）。
- 任何檢查失敗：拒絕還原，不寫入任何資料，並說明原因。
- 本版只支援上述格式。若未來新增有 keyPath 的 store，必須先新增對應的 adapter 並重新核准，不得直接沿用。
- 【待查 Q-15】idb-keyval 6.2.1 的預設資料庫與 store 名稱，以及 `keyPath` 為 `null`。

### 10.4 隔離：staging 與回復點各自獨立

| 資料庫 | 用途 | 生命週期 |
|---|---|---|
| 閱讀器資料庫（idb-keyval 預設） | 正式資料 | 還原時只在切換階段寫入 |
| `zv-restore-stg-{restoreId}` | 備份內容的 staging | 建立於 staging 階段；`done` 後刪除 |
| `zv-restore-rp-{restoreId}` | 還原前的回復點 | 保留最多 3 份，只在新還原 `done` 後清理最舊者 |
| `zv-control` | 狀態記錄 | 長期存在 |

**隔離的效果**：staging 與回復點寫入期間，正式資料完全不變。切換前任何失敗，都只需刪除 staging 或回復點資料庫，不需要復原正式資料。

### 10.5 啟動順序（P1-1）

App 啟動時，**先復原，後載入**。

1. 取得 Web Lock `zv-restore`（獨占）。若其他分頁持有，等待，並顯示「正在還原」。
2. 開啟 `zv-control`。若無法開啟，依 §10.2 停用還原功能，跳到步驟 5。
3. 讀取 `restore:state`。
   - `idle`、`done`：無需復原。
   - 其他狀態：依 §10.6 的復原表執行，直到達到 `idle` 或 `rolled-back`、`needs-manual`。
4. 復原完成後，才可以載入閱讀器資料（`books`、`notes` 等）。
5. 釋放 Web Lock；閱讀器資料的寫入閘門開啟。
6. 還原期間（Web Lock 持有時），閱讀器的所有寫入都經過閘門，閘門關閉時寫入排隊或拒絕，不直接寫入閱讀器資料庫。

**其他分頁**：只要還原鎖被持有，其他分頁不得寫入閱讀器資料。

### 10.6 還原流程與再次崩潰的處理（P1-1）

**狀態**：`idle`、`staging`、`switching`、`verifying`、`rolling-back`、`done`、`rolled-back`、`needs-manual`。

**正常流程**

| 階段 | 狀態變更 | 動作 | 冪等性 |
|---|---|---|---|
| 0 | `idle` | 前置檢查（§10.3、空間估計、備份驗證 §10.8） | 無寫入 |
| 1 | → `staging` | 寫入 `restore:state`，然後建立 staging 資料庫並分批寫入備份內容 | 可直接刪除並重來 |
| 2 | `staging`（phase: `rp`） | 建立回復點資料庫，從正式資料複製 allowlist key | 可直接刪除並重來 |
| 3 | `staging`（phase: `verify-stg`） | 驗證 staging 的 manifest（§10.7） | 唯讀 |
| 4 | → `switching` | 寫入 `restore:state`（記錄 `rpManifestSha256`），然後進行切換 | 見下方 |
| 5 | `switching` | 將 staging 的 key 寫入正式資料；刪除 allowlist 內、備份中不存在的正式 key | 可重跑（put 覆寫，delete 冪等） |
| 6 | → `verifying` | 計算正式資料的 manifest，比對備份 manifest | 唯讀 |
| 7 | → `done` | 寫入 `restore:lastDone`，刪除 staging 資料庫，更新 `restore:points` | 刪除不存在的資料庫視為成功 |
| 7' | → `rolling-back`（驗證失敗） | 見下方 | — |

**切換階段的關鍵規則**
- staging 資料庫在 `done` 之前**不得刪除**。因此切換中斷後，可以用 staging 重跑切換（向前復原），不需要立即回滾。
- 切換採分批寫入：每批為一個 readwrite transaction，批次大小上限【待實測：iOS】。整體切換**不是原子操作**。
- 切換期間的正式資料可能暫時處於部分新、部分舊的狀態。這段期間閱讀器 UI 必須鎖定。

**回滾流程（`rolling-back`）**
1. 以回復點資料庫的內容覆寫 allowlist 內的正式 key，並刪除 allowlist 內不存在於回復點的 key。
2. 驗證正式資料的 manifest 與 `rpManifestSha256` 相符。
3. 相符 → `rolled-back`，保留回復點，提示使用者。
4. 不符或寫入失敗 → 增加 `attempt`，重跑步驟 1（冪等）。
5. 單次啟動內自動重試最多 3 次。仍失敗 → `needs-manual`。

**`needs-manual`**
- 閱讀器資料保持鎖定，不載入。
- 回復點資料庫不刪除。
- UI 提供「重新執行回滾」按鈕（每次按下 `attempt` 增加）。
- 提供「匯出回復點」功能（將回復點內容輸出為 JSON，格式同 §10.9）。【待批：是否提供】
- 不提供自動刪除正式資料的功能。

**再次崩潰的處理**

| 崩潰時的狀態 | 啟動時的處理 |
|---|---|
| `staging`（phase `rp` 未完成） | 刪除 rp 與 stg 資料庫，回到 `idle` |
| `staging`（phase `verify-stg` 之前） | 刪除 stg 與 rp 資料庫，回到 `idle` |
| `switching` | staging 仍存在 → 重跑切換（§10.6 的步驟 5）→ 驗證 → `done` 或 `rolling-back` |
| `switching`，但 staging 不存在（異常） | 直接進入 `rolling-back`，前提是回復點存在且 `rpManifestSha256` 有記錄 |
| `verifying` | 重新計算 manifest 比對 → `done` 或 `rolling-back` |
| `rolling-back` | 重跑回滾（冪等） |
| `needs-manual` | 保持鎖定，等待使用者操作 |

**重試流程**：
- 自動：每次啟動最多 3 次。
- 手動：`needs-manual` 時，使用者可重新執行回滾。
- 重新還原（再次選擇備份檔）：必須建立新的 `restoreId`，前一次的回復點保留。

**不可**：在回滾完成並驗證前刪除回復點資料庫。

### 10.7 Manifest 與驗證方式

- manifest 為 allowlist 內每個 key 的清單：`{ "store", "key", "type", "bytes", "sha256" }`，依 key 的 code point 排序。
- `sha256`：字串值以 UTF-8 bytes 計算；Blob 值以其原始 bytes 計算；JSON 值以 §12.1 的 canonical serialization 計算。
- `manifestSha256`：整份 manifest 以 §12.1 的 canonical serialization 計算後的 sha256。
- 比對：key 集合、每個 key 的 `type`、`bytes`、`sha256` 全部相符，才視為相符。
- 不以筆數作為驗證依據。

### 10.8 備份驗證（沿用 R3.2 §10.3 的檢查順序，補充）

1. 檔案大小：超過 100 MB 拒絕（A-10）。
2. JSON 可解析。
3. `format`、`schemaVersion` 符合。
4. `manifest.checksum` 與 `data` 的 canonical serialization 相符。
5. 逐筆驗證：key 屬於 allowlist；型別與必要欄位；MIME 白名單；base64 解碼成功。
6. 同 id 內容相同則去重；內容不同則拒絕整個檔案。
7. 錯誤報告：每筆包含 JSON 路徑、原因代碼與說明，最多 50 筆。

驗證全部通過後，才會寫入 `restore:state` 與 staging。

### 10.9 備份內容與匯出（沿用 R3.2 §10.1、§10.2）

- 匯出範圍即 §10.1 的 allowlist。
- `deviceId` 只記錄於檔頭，匯入時不沿用（T-B15）。
- 匯出前提醒與「我了解」勾選（A-06）。
- 超過 10 MB 提醒，不阻止（AD-10）。

### 10.10 合併匯入（AD-11）

- 依 `id` 合併，較新的 `updatedAt` 為準，不刪除現有資料。
- 寫入前建立回復點（同一套 `zv-restore-rp-*` 機制）。
- 合併也使用 `restore:state`，狀態為 `merging`；崩潰後重跑合併（冪等）或回滾。
- 不寫入 review_logs 與單字庫。

### 10.11 空間與持久化（P1-1）

- 峰值空間估計：回復點 ≈ 閱讀器資料大小 L；staging ≈ 備份大小 B；切換期間正式資料仍占 L。估計峰值為 `2L + B`，另加 10% 餘裕。
- `navigator.storage.estimate()` 在 iOS 上可能不精確。【待實測 Q-07】
- 空間不足：不開始還原，不寫入任何資料。
- `navigator.storage.persist()` 的效果需於 iOS PWA 實測。【推測】

### 10.12 失敗與錯誤情境

| 情境 | 處理 |
|---|---|
| App 在驗證前關閉 | 無影響 |
| App 在 staging 中關閉 | 啟動時依 §10.6 刪除 stg 與 rp |
| App 在切換中關閉 | 啟動時以 staging 重跑切換 |
| 瀏覽器崩潰 | 同上，`restore:state` 為唯一依據 |
| 空間不足（回復點） | 停止，正式資料不變 |
| 空間不足（staging） | 停止，清理 stg |
| 空間不足（切換） | 以 staging 重試；仍失敗則回滾 |
| Transaction abort | 該批失敗，依狀態重試 |
| Schema 或 key 格式不相容 | preflight 拒絕 |
| Checksum 不一致 | 驗證拒絕 |
| 切換後 manifest 不符 | 回滾 |
| 回滾失敗 | 重試 3 次後 `needs-manual` |
| 回復點損毀 | 停止，`needs-manual`，不自動覆寫正式資料 |

### 10.13 限制說明（必須告知使用者）

- 切換不是原子操作，只能保證「完成」或「可回滾」，無法保證任何瞬間都是一致的。
- 還原期間閱讀器不可用。
- 回復點與正式資料同時存在，空間需求約為 2 倍以上。
- iOS Safari／PWA 的交易大小、儲存空間估計與背景終止行為尚未實測。【待實測 Q-07】

### 10.14 iOS Safari／PWA 待實測（沿用並擴充）

- IndexedDB 單批交易的大小與耗時上限。
- `navigator.storage.estimate()` 精確度。
- `navigator.storage.persist()` 效果。
- App 在背景被終止時，切換中斷的行為。
- Web Locks 的支援與行為。
- 接近 100 MB 備份的匯入記憶體峰值。
- 大量 Blob（封面與書頁照片）的寫入耗時。

## 11. 資料模型

| 資料 | 本機 | 雲端 | 備份 | 寫入者 |
|---|---|---|---|---|
| 單字（操作日誌） | IndexedDB `ops_pending`（待上傳）+ 已驗證的本機折疊結果 | Drive `zenvocab.ops.{deviceId}.{seq}.json`，可選快照 | Drive 不刪除；匯出仍用既有單字匯出 | 每裝置只建立自己的操作檔（§7.4） |
| 每日上限 | 以 `settings` 操作同步 | 同上 | 不包含 | 任一裝置（以 rev 決定） |
| review_logs | IndexedDB `logs_pending` | Drive 每裝置分片 | Drive 不刪除 | 每裝置只寫自己的分片（§8） |
| 單字 `zenvocab.json`（舊版） | localStorage 工作副本 | 唯讀，相容期後保留 | 歷史版本保留 | 舊版客戶端（相容期內）（§7.7） |
| 閱讀器資料（allowlist） | IndexedDB 閱讀器資料庫 | 不同步 | JSON 備份 + 閱讀器資料還原 | 本機 |
| 新聞快取（`news:*`） | IndexedDB 閱讀器資料庫 | 不同步 | 不包含、不覆蓋 | 本機 |
| 還原控制狀態 | IndexedDB `zv-control` | 不同步 | 不包含 | 本機 |
| 還原 staging | IndexedDB `zv-restore-stg-*` | 不同步 | 不包含 | 本機，`done` 後刪除 |
| 還原回復點 | IndexedDB `zv-restore-rp-*` | 不同步 | 不包含 | 本機，最多 3 份 |
| OAuth state | Redis `oauth:st:*`（TTL 600 秒） | 不同步 | 不包含 | 伺服器 |
| Gemini 額度 | Redis `q:*` | 不同步 | 不包含 | 伺服器 |

**操作檔格式**：見 §7.4。
**分片格式**：見 §8.4。

## 12. 共用規則

### 12.1 Canonical serialization（P1-2，修訂 R3.2 §12.1）

用於 sha256 的 JSON 文字：

1. 物件鍵依 Unicode code point 排序，遞迴套用到所有巢狀物件。
2. 無空白（等同無縮排的 `JSON.stringify`）。
3. 陣列保留原順序。需要排序的集合（如 §7.4 的 id 集合、§10.7 的 manifest）必須在序列化前明確排序。
4. 字串以 UTF-8 編碼，不做 Unicode 正規化，以原始輸入為準。
5. 數字以 JSON 標準數字格式表示，不含前導零。不得使用 `NaN`、`Infinity`；這些值一律拒絕寫入。
6. 整數與浮點數：本規格的資料皆為整數或字串，不應有浮點數；若出現，需先以字串表示。
7. sha256 以小寫十六進位表示，前綴 `sha256:`。
8. 驗證時必須以相同規則重新計算，不得使用原始檔案的空白格式。

【推測】`JSON.stringify` 對 Unicode 與數字的輸出符合以上規則，需以 T-CANON-01 至 T-CANON-04 確認。

### 12.2 歷史版本（沿用）

- 單字舊檔：`zenvocab.v2.{savedAt}.json`，只新增，保留最近 10 版。
- 清除歷史版本必須在新版本驗證通過之後。

## 13. 同步流程與錯誤處理（總覽）

| 規則 | 內容 |
|---|---|
| 本機資料不因失敗清除 | 只有驗證通過後，才可清除佇列 |
| 狀態 | `idle`、`syncing`、`sync_failed`、`reauth_required` |
| 重試 | 最多 3 次，退避 1、2、4 秒，加 0 至 500 毫秒抖動 |
| 取消 | 使用者取消、登出、Token 失效（提示重新登入）、離線（暫停）、頁面關閉（下次啟動再同步） |
| 單次週期上限 | 30 秒，超過即停止並標為 `sync_failed` |
| 還原期間 | 同步暫停；還原鎖持有時不得同步 |

## 14. 測試

### 14.1 Gemini

| 編號 | 測試 | 通過標準 |
|---|---|---|
| T-G1 | 未登入呼叫 | 401 |
| T-G2 | 偽造 session | 401 |
| T-G3 | 同日第 21 次 | 429，計數不增加 |
| T-G4 | 同分鐘第 6 次 | 429 |
| T-G5 | 20 個併發請求 | 成功數不超過上限 |
| T-G6 | Gemini 500 | 退還 |
| T-G7 | Gemini 200 但 JSON 不合法 | 退還 |
| T-G8 | Redis 斷線 | 503，未呼叫 Gemini |
| T-G9 | Asia/Taipei 午夜跨日 | 計數歸零 |
| T-G10 | 超長輸入 | 400 |
| T-RA-01 | 每分鐘超限的 Retry-After | 等於到下一分鐘邊界的秒數，範圍 1 至 60 |
| T-RA-02 | 不同實例的時鐘偏差 | 記錄偏差，Retry-After 與實際重置相差在 1 秒內【待實測】 |
| T-RA-03 | 每日超限的 Retry-After | 等於到下一個 Asia/Taipei 午夜的秒數，範圍 1 至 86400 |
| T-RA-04 | 同時超限 | 取較大值 |
| T-BODY-01 | 文字 body 1,048,577 bytes | 413 |
| T-BODY-02 | 圖片原始大小 2,097,153 bytes | 413 |
| T-BODY-03 | 圖片請求 body 3,145,729 bytes | 413 |
| T-BODY-04 | 兩張圖片 | 400 |
| T-BODY-05 | 副檔名為 png 但內容為 jpeg | 依 magic bytes 判定，不符 MIME 則拒絕 |

### 14.2 OAuth 與 session

| 編號 | 測試 | 通過標準 |
|---|---|---|
| T-O1 | 測試用戶端、Preview 網域授權 | 取得 `sub`，僅在驗證後使用 |
| T-O2 | 舊使用者 | 提示重新登入，原雲端資料可讀 |
| T-O3 | 同一帳號兩台裝置 | 同一 `sub` |
| T-O4 | 竄改 Cookie | 拒絕 |
| T-O5 | Production 設定 | 測試期間不受影響（前後比對） |
| T-O6 | 正式版切換 | 另案，需核准 |
| T-O7 | ID Token 簽章偽造 | 拒絕 |
| T-O8 | ID Token 過期 | 拒絕 |
| T-O9 | `aud` 不符 | 拒絕 |
| T-O10 | `iss` 為其他網域 | 拒絕 |
| T-O11 | `nonce` 與記錄不符 | 拒絕 |
| T-O12 | `state` 與 Cookie 不符 | 拒絕 |
| T-O13 | 登出後重放 `zv_session` | 拒絕 |
| T-O14 | 金鑰輪替 | 舊 `kid` 仍可驗證；未知 `kid` 拒絕 |
| T-O15 | 靜態檢查：無只解碼即取用 `sub` 的路徑 | 通過 |
| T-O16 | `email_verified` 為 false | 不顯示 email |
| T-O17 | 同一 state 兩個回呼並行 | 只有一個取得記錄，另一個拒絕 |
| T-O18 | 同一回呼重複送達 | 第二次拒絕，不交換 token |
| T-O19 | 回呼在 600 秒後到達 | 拒絕，不交換 token |
| T-O20 | 攔截的 ID Token 重放 | 拒絕，不建立 session |
| T-O21 | Redis 不可用時的登入起始與回呼 | 登入起始 503；回呼拒絕；不交換 token |
| T-O22 | 回呼步驟 3 成功後，步驟 6 失敗 | state 已消耗，重新登入可成功 |
| T-O23 | 同一 state 在 Cookie 清除前後重放 | 拒絕（伺服器端消耗有效） |
| T-O24 | 登入起始 `NX` 衝突（同 state 寫入兩次） | 第二次寫入失敗，不重導 |

### 14.3 SSRF

| 編號 | 測試 | 通過標準 |
|---|---|---|
| T-S1 | `http://` | 拒絕 |
| T-S2 | 指向 127.0.0.1、10.x、169.254.169.254 | 拒絕 |
| T-S3 | DNS 同時回傳公開與私網 IP | 拒絕 |
| T-S4 | 重導到私網 | 拒絕 |
| T-S5 | 重導超過 3 跳 | 拒絕 |
| T-S6 | 回應超過 2 MB | 中止 |
| T-S7 | 回應超過 8 秒 | 中止 |
| T-S8 | DNS rebinding | 連線釘住後拒絕 |
| T-S9 | 非 `text/html` | 拒絕 |
| T-S10 | IPv4 映射位址 `::ffff:10.0.0.1` | 拒絕 |
| T-S11 | NAT64 `64:ff9b::8.8.8.8` | 拒絕（整段保守拒絕） |
| T-S12 | 文件位址（192.0.2.1、198.51.100.1、203.0.113.1、2001:db8::1） | 拒絕 |
| T-S13 | 2002::/16（6to4）與 2001::/23（Teredo） | 拒絕 |

### 14.4 單字同步（方案 B 與方案 A 的負向測試）

| 編號 | 測試 | 通過標準 |
|---|---|---|
| T-OPS-01 | §7.1 情境，在方案 B 下執行 | w1 保留於雲端，折疊結果包含 w1 與 w2 |
| T-OPS-02 | 同一操作檔重複上傳 | 事件 id 去重後結果相同 |
| T-OPS-03 | 上傳回應遺失後重試 | 不產生內容不同的分片；結果相同 |
| T-OPS-04 | 同一單字兩裝置併發編輯 | 依 `rev`、`updatedAt`、`updatedBy` 確定性選擇一個；兩裝置結果相同 |
| T-OPS-05 | 折疊的確定性：不同讀取順序 | 結果相同 |
| T-OPS-06 | 刪除與編輯併發 | 依 `deletedRev ≥ rev` 規則，結果一致 |
| T-OPS-07 | 舊版 `zenvocab.json` 在相容期被舊客戶端改寫 | 新版以 `import` 操作匯入，不遺失任何既有操作 |
| T-OPS-08 | 初始快照重複匯入 | 結果相同 |
| T-OPS-09 | 快照與操作檔不符 | 以操作檔為準 |
| T-D12 | **方案 A 負向測試**：執行 §7.1 情境於整份覆寫實作 | 必須失敗（w1 遺失）。此測試用於證明方案 A 不安全，不作為通過的標準；通過即代表方案 A 不可採用 |
| T-SYNC-09 | 若 Q-10 證實條件式更新（方案 A'）：兩裝置同時寫入 | 第二個寫入以 412 失敗，重新合併後無遺失。**僅在 Q-10 確認後才執行** |
| T-D1 | 舊格式（陣列）讀取 | 正確匯入為 `import` 操作 |
| T-D3 | 雲端空檔案 | 不視為刪除全部 |
| T-D6 | A 刪除，B 離線後編輯舊版本 | 刪除生效，不復活 |
| T-D9 | 同步中斷網路 | 本機不變，下次成功 |
| T-D10 | refresh token 失效 | 提示重新連接，本機保留 |
| T-D11 | 時鐘快 2 小時 | 不覆蓋較新的 rev |

### 14.5 review_logs 同步與分片

| 編號 | 測試 | 通過標準 |
|---|---|---|
| T-R1 | 本機新增 100 筆後同步 | 雲端 id 數一致 |
| T-R2 | 兩裝置各新增後同步 | 聯集後 id 集合一致 |
| T-R3 | 重複同步 | 無重複 id |
| T-R4 | 同 id 內容不同 | 不覆寫檔案；依規則保留一筆；記錄衝突 |
| T-R5 | 跨 UTC 月的事件 | 分到正確月份分片 |
| T-R6 | 同步中斷再恢復 | 無遺失、無重複 |
| T-R7 | 上傳成功但回應遺失 | 不產生內容不同的分片 |
| T-R8 | 兩裝置同時寫入不同分片 | 兩邊都保留 |
| T-R9 | 分片超過 2,097,152 bytes | 關閉舊分片，建立下一 seq |
| T-R10 | `eventsSha256` 或 `count` 不符 | 重讀一次；仍不符則隔離 |
| T-R11 | 同步失敗後本機佇列 | 未同步事件仍在 IndexedDB |
| T-R12 | 驗證通過前清除佇列 | 不得發生 |
| T-R13 | 同一 id 在兩分片出現 | 聯集後只保留一筆 |
| T-R14 | 本機索引快取遺失 | 重新列舉後結果一致 |
| T-R15 | 孤兒分片 | 隔離，不刪除 |
| T-R16 | 單一事件超過 16 KB | 拒絕寫入 |
| T-R17 | 同一瀏覽器 profile 兩分頁同時同步 | 只有一個寫入【待實測】 |
| T-R18 | 同一 `(deviceId, month, seq)` 出現兩個檔案 | 讀取時視為同一分片，以 id 去重 |

### 14.6 每日新字

| 編號 | 測試 | 通過標準 |
|---|---|---|
| T-L1 | 同一 wordId 當日複習 5 次，只有第一次為 new_learn | 新字數 1 |
| T-L2 | 兩裝置離線各產生 new_learn | 合併後只計 1 個，規範事件為 createdAt 較小者 |
| T-L3 | 跨 Asia/Taipei 午夜的 createdAt | 歸屬正確日期 |
| T-L4 | 裝置時區 UTC 與 Asia/Taipei | 計數相同 |
| T-L5 | 上限 5，第 6 個新字 | `countedAsNew = false`，次日恢復 |
| T-L6 | 兩裝置離線各新增 4 個新字，之後同步 | 數量正確，結果一致 |
| T-L7 | 嘗試修改 createdAt | 寫入層拒絕 |
| T-L8 | 上限由 5 改為 3 | 所有日期依新上限重新推導（A-09） |
| T-L9 | UTC 15:59:59Z 與 16:00:00Z | 分別歸屬前一日與當日 |
| T-L10 | 相同 createdAt 的兩筆 new_learn | 依 id 字典序，各裝置一致 |
| T-L11 | 晚到事件 | 該日計數更新並標示；其他日期不變 |
| T-L12 | 裝置時鐘快 2 天 | 標記 `clockSuspect`，不修改 createdAt |
| T-L13 | 裝置時區 America/New_York | 計數與 Asia/Taipei 規則一致 |
| T-L14 | 四台裝置離線產生新字後同步 | 計數一致 |
| T-L15 | 兩裝置上限分別為 5 與 3，未同步 | UI 顯示「上限尚未同步」 |
| T-L16 | 上限以 `settings` 操作同步後 | 兩裝置計數相同 |
| T-L17 | 兩個 `settings` 操作 rev 相同、updatedAt 不同 | 以 updatedAt 較新者為準，結果一致 |
| T-CANON-01 | 物件鍵順序不同 | canonical 結果相同 |
| T-CANON-02 | 中文與 emoji | UTF-8 bytes 與 sha256 一致 |
| T-CANON-03 | 大整數 | 序列化穩定 |
| T-CANON-04 | 含 `NaN` 或 `Infinity` | 拒絕寫入 |

### 14.7 集合驗證與 manifest

| 編號 | 測試 | 通過標準 |
|---|---|---|
| T-SUM-01 | 寫後驗證：所有期望 id 存在且 rev 不低於期望 | 通過 |
| T-SUM-02 | 寫後驗證：某 id 缺失 | 失敗，不通過 |
| T-SUM-03 | 寫後驗證：某 id rev 較低 | 失敗 |
| T-SUM-04 | 寫後驗證：他人寫入較高 rev | 通過 |
| T-SUM-05 | 寫後驗證：tombstone 缺失 | 失敗 |
| T-SUM-06 | 寫後驗證通過後，他人覆寫 | 驗證結果不作為永久保證；由 §7 的方案 B 負責 |
| T-MAN-01 | 還原後 manifest 與備份 manifest 相同 | 通過 |
| T-MAN-02 | 單一 key 內容不同 | 不相符 |
| T-MAN-03 | Blob 與字串混合 | 型別與 bytes 正確 |

### 14.8 JSON 備份與閱讀器資料還原

| 編號 | 測試 | 通過標準 |
|---|---|---|
| T-B1 | 匯出 manifest 與實際 key 數 | 一致 |
| T-B2 | 合併匯入兩次 | 結果相同 |
| T-B3 | 閱讀器資料還原 | 閱讀器資料與備份一致；`news:*` 不變；單字與 review_logs 不變 |
| T-B4 | staging 階段中途失敗 | 正式資料不變 |
| T-B5 | 切換後 manifest 不符 | 回滾，狀態 `rolled-back` |
| T-B6 | 竄改 checksum | 拒絕，不寫入 |
| T-B7 | 版本不支援 | 拒絕，不寫入 |
| T-B8 | 超過 10 MB | 提醒，可繼續匯出 |
| T-B9 | 未勾選「我了解」 | 不可匯出 |
| T-B10 | 封面與圖片往返 | 位元組相同 |
| T-B11 | 接近 100 MB 備份 | 完成【待實測】 |
| T-B12 | `switching` 狀態下崩潰後啟動 | 以 staging 重跑切換，結果為 `done` 或 `rolled-back` |
| T-B13 | `staging` 狀態下崩潰後啟動 | 刪除 stg 與 rp，正式資料不變 |
| T-B14 | 同 id 不同內容 | 拒絕整個檔案 |
| T-B15 | 匯入檔案 `deviceId` 與本機相同 | 不沿用 |
| T-B16 | 超過 100 MB | 拒絕 |
| T-B17 | 錯誤超過 50 筆 | 列出前 50 筆 |
| T-B18 | 回復點超過 3 份 | 移除最舊者，只在新還原 `done` 後 |
| T-B19 | 各階段空間不足 | 停止，正式資料不變 |
| T-B20 | `rolling-back` 中斷後重啟 | 重跑回滾，結果一致 |
| T-B21 | 回滾 3 次失敗 | `needs-manual`，回復點保留，閱讀器鎖定 |
| T-B22 | 備份含 allowlist 外的 key | 拒絕整個檔案 |
| T-B23 | 兩分頁同時開始還原 | 只有一個取得 Web Lock |
| T-B24 | 還原期間另一分頁寫入閱讀器資料 | 寫入被閘門阻擋或排隊 |
| T-B25 | `zv-control` 無法開啟 | 還原停用，閱讀功能正常 |
| T-B26 | 閱讀器資料庫 store keyPath 非 null | preflight 拒絕 |
| T-B27 | 切換中途閱讀器 UI 嘗試開啟書籍 | UI 鎖定，不讀取部分切換的資料 |

### 14.9 P0 測試清單（R3.3）

T-G1、T-G3、T-G5、T-G6、T-G8、T-O4、T-O7、T-O8、T-O9、T-O11、T-O12、T-O17、T-O18、T-O20、T-O21、T-S1 至 T-S4、T-S10、T-S11、T-OPS-01、T-OPS-02、T-OPS-03、T-OPS-07、T-D12（負向測試，證明方案 A 不可採用）、T-R2、T-R3、T-R7、T-R12、T-L1、T-L2、T-L6、T-L9、T-B1、T-B3、T-B4、T-B5、T-B12、T-B13、T-B20、T-B21、T-B23。

### 14.10 同步衝突與重試（沿用 R3.2，部分由 §14.4 取代）

| 編號 | 測試 | 通過標準 |
|---|---|---|
| T-SYNC-06 | 退避重試時間 | 約 1、2、4 秒，加抖動，不超過 3 次 |
| T-SYNC-07 | Drive `version`、`md5Checksum` 隨寫入改變 | 結果記錄於 §7.2 或 §12【待實測 Q-02】 |
| T-SYNC-08 | `files.list` 名稱前綴查詢與 `createdTime` | 結果記錄於 §8.3、§9.5【待實測 Q-01、Q-02】 |
| T-SYNC-10 | 建立檔案後立即列舉 | 記錄是否可見，供 §8.6 的重試設計【待實測 Q-11】 |

## 15. 工作拆分與依賴

### 15.1 依賴關係

P1-A（只讀盤點、模擬多裝置工具、假資料）

→ P1-B（測試用 OAuth 用戶端，需核准 A-01）

→ P1-C（ID Token 驗證、state／nonce／PKCE、Redis 一次性消耗；依賴 A-02、A-16）

→ P1-D（Gemini 防護；依賴 AD-07 的 A-02、A-03）

→ P1-E（SSRF，可與 P1-D 平行）

P1-A → **P1-F（操作日誌層，方案 B；依賴 A-11 核准）** → P1-G（review_logs 分片，共用操作檔的底層讀寫與驗證）→ P1-H（新字計算，依賴 settings 操作）

P1-F → P1-K（Hard 評分與 box 規則）

P1-I（JSON 匯出）→ P1-J（JSON 合併匯入與閱讀器資料還原；依賴 §10 的控制狀態與 allowlist）

P1-L（`.gitignore`、版本固定）可隨時進行。

**阻止條件**

- A-11 未核准：P1-F 只能做設計與測試工具，**不得實作同步寫入**。
- 方案 A（整份覆寫）：**阻止**，除非 Q-10 證實條件式更新且經核准。
- P1-C 與 P1-D：**阻止**，直到 A-02、A-03 完成。

### 15.2 工作項目

| 編號 | 工作 | 難度 | 影響範圍 | 依賴 | 需核准 | 狀態 |
|---|---|---|---|---|---|---|
| P1-A | 只讀盤點、模擬多裝置工具（含 §7.1 情境）、故障注入、假資料 | 中 | 測試目錄 | 無 | 否 | 可開始（設計與測試） |
| P1-B | 測試用 OAuth 用戶端與 Preview 設定 | 中 | OAuth 測試環境 | P1-A | 是（A-01） | 待核准 |
| P1-C | ID Token 驗證、state／nonce 一次性消耗、session | 中高 | 登入、Redis | P1-B、A-02、A-16 | 是（A-16） | 阻止 |
| P1-D | Gemini 防護、Redis 預留、Retry-After、大小上限 | 中 | `api/gemini.js`、新模組 | P1-C、AD-07 | 是（A-02、A-03） | 阻止 |
| P1-E | `/api/article` SSRF 防護（IP allowlist） | 高 | `api/article.js` | P1-C | 否 | 待 P1-C |
| P1-F | 操作日誌層（方案 B）：操作檔、折疊、快照、遷移 | 高 | `drive.js`、新模組、`sync.js` | P1-A、A-11 | 是（A-11、A-15） | **阻止實作方案 A** |
| P1-G | review_logs 每裝置分片；與 P1-F 共用檔案層 | 高 | 新模組、`drive.js` | P1-F | 否 | 待 P1-F |
| P1-H | `new_learn` 與每日新字計算、settings 同步 | 中 | `vocab.js`、學習流程 | P1-G | 是（A-09） | 待 P1-G |
| P1-I | JSON 匯出（allowlist、manifest、提醒） | 中 | 閱讀器 store、設定頁 | 無 | 是（A-06） | 可設計 |
| P1-J | JSON 合併匯入與閱讀器資料還原（控制狀態、staging、回滾） | 高 | 同上、`zv-control` | P1-I | 是（A-05、A-10、A-18） | 待 P1-I |
| P1-K | Hard 評分與 box 規則 | 低 | `vocab.js` | P1-F | 否 | 待 P1-F |
| P1-L | `.gitignore` 加入 `.env*`，固定 `@vitejs/plugin-react` 版本 | 低 | 建置 | 無 | 否 | 可隨時 |

### 15.3 注意

- P1-B 與所有 Production 變更需核准。
- P1-F 的方案選擇（A-11）影響 P1-G 與 P1-H，應先決定。
- P1-J 必須在 P1-I 通過 T-B1 後才能驗收。
- 本文件通過第三輪審查與核准前，不啟動任何 P1 實作。

## 16. 編號與引用一致性

| 項目 | 檢查結果 |
|---|---|
| AD-01 至 AD-23 | 全部在 §2 定義，並在對應章節被引用 |
| P1-A 至 P1-L | 全部在 §15.2，依賴項皆存在 |
| P1-11 | 已不存在（R3.2 已修正為 P1-D） |
| 測試編號 | §14 中的 T-OPS、T-SUM、T-MAN、T-RA、T-BODY、T-CANON 等皆有定義；§14.9 列出的 P0 測試皆在 §14 的表格中 |
| T-S1 至 T-S13 | §6.3 與 §14.3 一致 |
| A-01 至 A-20、Q-01 至 Q-15 | 全部在 §18 中有對應項目 |
| 「完整還原」 | 僅出現在說明變更的段落（§1、§10 的更正說明），正式名稱為「閱讀器資料還原」 |
| claude/ 路徑 | 僅作為專案文件對照（§17） |

## 17. 文件路徑對照

| 內容 | repo 路徑 | 專案文件路徑 |
|---|---|---|
| 盤點 | `docs/planning/v5.1/inventory-2026-12-02.md` | `claude/zenvocab-v51-inventory-2026-12-02.md` |
| R2 | `docs/planning/v5.1/spec-r2-2026-12-02.md` | `claude/zenvocab-v51-spec-r2-2026-12-02.md` |
| R3 | `docs/planning/v5.1/spec-r3-2026-12-02.md` | `claude/zenvocab-v51-spec-r3-2026-12-02.md` |
| R3.1 | `docs/planning/v5.1/spec-r3.1-2026-12-02.md` | `claude/zenvocab-v51-spec-r3.1-2026-12-02.md` |
| R3.2 | `docs/planning/v5.1/spec-r3.2-2026-12-02.md` | 未同步至專案 |
| R3.3 | `docs/planning/v5.1/spec-r3.3-2026-12-02.md` | 未同步至專案 |

## 18. 待查、待實測、待批事項

### 18.1 R3.2 的 A-01 至 A-14 逐項交代

| 編號 | 項目 | R3.3 狀態 | 位置 |
|---|---|---|---|
| A-01 | 測試用 OAuth 用戶端與 Preview Redirect URI | 待批，未變更 | §4.1 |
| A-02 | Upstash Redis 免費方案條款 | 待查、待批；現在也阻止 P1-C | §5.5、§15.1 |
| A-03 | Gemini 免費方案條款 | 待查、待批 | §5.5 |
| A-04 | 正式版 OAuth 切換 | 待批，未變更 | §4.7 |
| A-05 | 閱讀器資料還原的回復點份數（建議 3） | 建議保留，待批；確認字串為「還原」 | §10.6、T-B18 |
| A-06 | 匯出提醒的文字內容 | 待審核 | §10.9 |
| A-07 | 分片 2 MB | 待實測；定義已明確 | §8.5 |
| A-08 | 同步競態窗口的可接受程度 | **已由 P0-1 取代**：方案 A 會永久遺失，不再以 T-SYNC-05 的失敗率為判斷依據；見 A-11 | §7 |
| A-09 | 超限新字的學習排程，與上限調整時歷史日的處理 | 待批 | §9.3、§9.7 |
| A-10 | JSON 匯入上限 100 MB | 待批、待實測 | §10.8 |
| A-11 | 單字同步採方案 B（操作日誌）作為正式方案 | **待批，核心決策** | §7.3 |
| A-12 | ID Token 驗證是否改用 Google 官方函式庫 | 待批 | §4.4 |
| A-13 | 強制登出所有裝置（需 Redis 版本號） | 待批 | §4.6 |
| A-14 | 登出時以 Google 撤銷 refresh token | 待批、待查 | §4.6 |

### 18.2 R3.3 新增待批

| 編號 | 項目 | 說明 |
|---|---|---|
| A-15 | 舊版 V5.0 客戶端的相容期長度，以及是否要求強制升級 | §7.7 |
| A-16 | OAuth 一次性消耗依賴 Redis，因此 P1-C 需等待 AD-07 完成 | §4.2、§15.1 |
| A-17 | 圖片上限（單張 2 MB、請求 3 MB），需確認 Vercel 請求 body 上限後才能定案 | §5.4 |
| A-18 | 還原範圍採 allowlist，明確排除 `news:*` 與所有 localStorage | §10.1 |
| A-19 | 是否提供「匯出回復點」功能（`needs-manual` 狀態下） | §10.6 |
| A-20 | 單字同步的使用說明：揭露同一單字併發編輯的結果規則，以及「清除瀏覽器資料前需同步」 | §7.8 |

### 18.3 待查（Q）

| 編號 | 項目 | 影響 |
|---|---|---|
| Q-01 | Drive `files.list` 名稱前綴查詢在 appDataFolder 是否可用 | 方案 B 與 review_logs 列舉 |
| Q-02 | Drive `version`、`md5Checksum`、`createdTime` 的語意與變動方式 | §9.5、T-SYNC-07 |
| Q-03 | appDataFolder 檔案是否產生 revisions；Drive 是否會清除檔案 | 方案 B 的不可刪除假設 |
| Q-04 | Google JWKS 位置、快取，以及是否可改用官方函式庫 | §4.4 |
| Q-05 | Google 撤銷 token 的端點與回應格式 | §4.6 |
| Q-06 | Google PKCE 說明（Web 應用） | §4.2 |
| Q-07 | iOS Safari 的 IndexedDB 單批交易大小、Web Locks、storage estimate | §10.11、§10.14 |
| Q-08 | Upstash 與 Gemini 免費方案限制 | §5.5 |
| Q-09 | Vercel Preview 網域規則 | §4.1 |
| Q-10 | Drive `files.update` 是否支援條件式更新（If-Match 或等效機制，且回傳 412） | §7.3，決定是否可重新評估方案 A' |
| Q-11 | Drive 建立檔案後，`files.list` 是否立即可見 | §8.6 |
| Q-12 | Upstash 是否支援 Lua script 與 `EVAL` | §5.5、§4.3 |
| Q-13 | Vercel Functions 的請求 body 上限 | §5.4、A-17 |
| Q-14 | IANA 特殊用途位址登錄表的目前版本與內容（含 3fff::/20 與其他新增範圍） | §6.1 |
| Q-15 | idb-keyval 6.2.1 的預設資料庫與 store 名稱，以及 `keyPath` 為 `null` | §3.2、§10.3 |

### 18.4 本次未解決的技術問題

- 方案 B 的快照與長期讀取成本尚未估算（需實測操作檔數量與大小）。
- 方案 B 的「不可刪除」假設依賴 Drive 與使用者行為，無法在程式內完全保證（§7.8）。
- 同一單字的併發編輯會依規則丟棄一個值，這不是遺失操作，但仍是使用者可見的結果（A-20）。
- iOS 上的切換交易大小與空間估計未實測（§10.14）。
- 清除瀏覽器資料仍會遺失尚未上傳的操作（§7.8）。
- 所有 Q 項目均未確認，不得作為實作依據。

## 19. 費用與免費方案

| 項目 | 用途 | 狀態 |
|---|---|---|
| Google OAuth | 登入 | 免費【待查】 |
| Google Drive appDataFolder | 雲端 | 使用者自己的儲存空間【待查：配額與檔案數上限】 |
| Vercel Hobby | 部署 | 【待查：商業條款、Preview 限制、請求 body 上限（Q-13）】 |
| Upstash Redis | 額度與 OAuth state | 免費【待查】；OAuth 增加的讀寫量需估算 |
| Gemini API | AI | 【待查】 |

所有數字需到官方頁面確認。超出免費方案時先停止並回報，不自動升級。本文件不包含任何付費服務的採用決策。

## 20. R3.3 完成後的停止點

R3.3 為規格草案。本文件未修改程式碼、測試程式碼、設定檔，未變更 Production、Vercel、OAuth、Google Cloud、Upstash 或 Gemini 的任何設定。

本次修訂的核心結論：**方案 A（整份覆寫 + 寫後驗證）會永久遺失資料，不可採用；推薦方案 B（每裝置不可變操作日誌），但需使用者核准 A-11 後才能實作。**

下一步：等待第三輪審查與使用者核准。在核准前，不得開始任何 P1 項目的實作。
