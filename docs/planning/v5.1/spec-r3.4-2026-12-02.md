# ZenVocab V5.1 技術規格 R3.4（2026-12-02，依第三輪技術審查修訂）

狀態：規格草案，待第四輪審查與使用者核准。本次只修改規格文件，不修改程式碼、測試程式、設定檔，不呼叫外部服務，不變更 Vercel、Production、OAuth、Google Cloud、Upstash 或 Gemini 設定。

**本文件不代表使用者核准 A-11，也不代表核准任何 P1 實作。**

## 0. 版本狀態與取代關係

| 文件 | 狀態 | 說明 |
|---|---|---|
| `docs/planning/v5.1/spec-r3.4-2026-12-02.md`（本文件） | 草案，現行 | 取代 R3.3 |
| `docs/planning/v5.1/spec-r3.3-2026-12-02.md` | 歷史版本，保留 | 被取代，不刪除。其中 §7.1 至 §7.3 的 rev 與 updatedAt 排序規則已被本文件更正（見 §1） |
| `docs/planning/v5.1/spec-r3.2-2026-12-02.md`、`spec-r3.1-…`、`spec-r3-…`、`spec-r2-…` | 歷史版本，保留 | 已被取代 |
| `docs/planning/v5.1/inventory-2026-12-02.md` | 事實依據，保留 | 本次另以 repo 原始碼補查（見 §3） |

標示規則：【確認】來自 repo 原始碼、IANA 官方頁面或已核准決策；【推測】需實測；【待查】需到官方文件或實際服務確認，未確認前不得假設；【待實測】需在真實裝置或測試環境驗證；【待批】需使用者核准；【阻止】在條件滿足前禁止進入實作。

## 1. R3.3 → R3.4 變更紀錄

### 1.1 R3.3 的錯誤更正（必讀）

| 編號 | R3.3 的說法 | 更正 | 依據 |
|---|---|---|---|
| E-1 | §7.4 以 `rev` 大者勝，`rev` 相同比 `updatedAt`，再比 `updatedBy`。 | **`rev`、`updatedBy` 在現行程式不存在。** 現行 LWW 比較的是 `updatedAt`。R3.3 把設計假設寫成了現況。`rev` 的產生規則也未定義。 | 【確認】`src/utils/sync.js` 第 30、41 行以 `updatedAt` 比較；`src/utils/vocab.js` 的 `cleanEntry` 與 `gradeEntry` 只寫入 `updatedAt`；repo 內沒有 `rev`、`deviceId`、`updatedBy` |
| E-2 | §7.4 排序的 tie-break 使用 `updatedAt`。 | **`updatedAt` 來自裝置時鐘，不能作為全域時間依據。** 本版改用 Lamport 邏輯時鐘與因果資訊。 | §5、§7.2 |
| E-3 | §10.2 只說明控制資料庫無法開啟時「停用還原」。 | **不完整。** 未處理控制資料庫遺失、損毀、與正式資料已切換但控制狀態不可讀的情況，可能載入不完整的正式資料。 | §10.2 至 §10.5 |
| E-4 | §10.6 的狀態列舉缺少 `merging`。 | `merging` 未納入狀態列舉，合併匯入沒有明確狀態機。 | §10.6、§10.10 |
| E-5 | §6.1 以手動列出的 IPv4、IPv6 拒絕清單定義防護。 | **不完整。** 清單不是 IANA 登錄表，也遺漏 AS112、AMT、PCP／TURN anycast 等範圍。 | §6.1 |
| E-6 | §5.2 規定「每分鐘超限時 Retry-After 不得超過 60 秒」，同時又規定「兩者同時超限取較大值」。 | **互相矛盾。** 同時超限時，兩條規則無法同時成立。 | §5.2 |
| E-7 | §4.3 只處理 `state`、`code` 的正常流程，未定義 OAuth `error` 回呼。 | **遺漏。** | §4.3 |
| E-8 | §10.6 切換規則「刪除備份中不存在的正式 key」雖限定於 allowlist，但回滾與 staging 的 key 隔離未說明在啟動時如何判斷 staging 是否完整。 | **不足。** 需要自描述的完整性標記。 | §10.6、§10.7 |
| E-9 | §9.6 以 `settings` 操作的 `rev` 與 `updatedAt` 決定上限。 | 因 E-1，`rev`、`updatedAt` 排序需改為本版的 ver 規則。 | §9.6、§7.4 |

### 1.2 本次修訂的對應

| 審查項目 | 位置 | 結論 |
|---|---|---|
| P0-1 rev 與衝突解決 | §5、§7.A 至 §7.L | 以 `(lc, deviceId, opId)` 作為全序版本；以 vv 判斷因果；刪除與編輯併發採 delete-wins（A-21）；模擬多情境；不依賴 `updatedAt` |
| P0-2 控制資料庫失效 | §10.2 至 §10.5 | 定義 UNKNOWN 模式、localStorage 提示、自描述 meta、決策表；fail-closed；故障注入 T-CTRL-* |
| P1-1 merging 狀態機 | §10.6、§10.7 | `merging` 納入狀態列舉；定義全部轉移；冪等合併；T-MRG-* |
| P1-2 SSRF 全球單播 | §6 | 依 IANA Special-Purpose Address Registry（Last Updated 2025-10-09）定義；未知與特殊用途一律拒絕；登錄表覆蓋測試；保留 DNS rebinding、連線釘住、重導檢查 |
| 其他：操作唯一 ID | §7.B、§7.E | 每個操作有 `opId`（UUIDv4）與 `(deviceId, deviceSeq)` |
| 其他：deviceId 與 seq | §7.B | 唯一性、重建、衝突處理 |
| 其他：OAuth error 回呼 | §4.4 | 定義 |
| 其他：Retry-After 規則 | §5.2 | 以「所有超限視窗都重置」定義，取消矛盾規則 |
| 其他：合併匯入狀態機與測試 | §10.6、§14.9 | 定義 |
| 其他：iOS／PWA 故障注入計畫 | §10.12、§14.10 | 定義 |

## 2. 架構決策紀錄

| 編號 | 決策 | 狀態 | 對 R3.3 的關係 |
|---|---|---|---|
| AD-01 | 單字資料：localStorage 工作副本 + Google Drive 雲端正式副本 | 已確認 | 不變 |
| AD-02 | review_logs：IndexedDB 待同步佇列 + Drive 每裝置分片 | 已確認 | 不變 |
| AD-03 | 閱讀器資料：IndexedDB 工作副本 + JSON 備份，不即時同步 | 已確認 | 不變 |
| AD-04 | 登入：Google OAuth + `openid email`，`sub` 為使用者 ID，驗證後才使用 | 已確認（需先測試） | 不變 |
| AD-05 | OAuth 測試：獨立測試用戶端 + Vercel Preview，Production 不變 | 已確認 | 不變 |
| AD-06 | AI 防護：session + 每日 20 次 + 每分鐘 5 次，Redis 原子預留 | 已確認 | Retry-After 規則修訂（AD-29） |
| AD-07 | Redis 與 Gemini 進入實作前，需完成限制、隱私與費用確認 | 已確認 | 不變 |
| AD-08 | SSRF：無網域白名單，完整防護 | 已確認 | IP 規則修訂（AD-28） |
| AD-09 | 每日新字以不可變 `createdAt` 換算 Asia/Taipei 推導 | 已確認 | 不變；`createdAt` 仍使用裝置時鐘，時鐘偏差風險見 §9.5 |
| AD-10 | JSON 備份超過 10 MB 只提醒 | 已確認 | 不變 |
| AD-11 | JSON 備份區分「合併匯入」與「閱讀器資料還原」 | 已確認 | 不變 |
| AD-12 | review_logs 分片超過 2 MB 切新分片，舊分片不刪除 | 已確認 | 不變 |
| AD-13 | Drive 寫入：版本偵測等 | **已撤回於單字檔** | 單字檔不採用（AD-18）；review_logs 不受影響 |
| AD-14 | review_logs 每裝置、每月、單一寫入者分片，關閉後不可變 | 草案 | 不變 |
| AD-15 | 還原：staging、切換、啟動時復原、回復點 | 草案 | 修訂：統一 restore／merge 狀態機、自描述完整性（AD-26、AD-27） |
| AD-16 | OAuth：state、nonce、PKCE、ID Token 簽章驗證、session | 草案 | 修訂：error 回呼（AD-19） |
| AD-17 | 每日新字以合併後的事件重新推導 | 草案 | 不變 |
| AD-18 | 單字同步採每裝置不可變操作日誌（方案 B） | 草案，待核准（A-11） | 排序規則修訂（AD-24、AD-25） |
| AD-19 | OAuth state 與 nonce 由 Redis 伺服器端一次性消耗；Redis 不可用時 fail-closed；error 回呼同樣消耗 state | 草案，待核准（A-16） | 修訂 |
| AD-20 | 還原控制狀態存於 `zv-control`；staging 與回復點各自為獨立資料庫；只處理 allowlist | 草案 | 不變 |
| AD-21 | 每日上限以 `settings` 操作同步 | 草案，待核准（A-09） | 排序改為 ver |
| AD-22 | SSRF 採「僅允許全球單播」 | 草案 | 修訂為登錄表驅動（AD-28） |
| AD-23 | Gemini：JSON 與圖片大小有明確上限 | 草案 | 不變 |
| AD-24 | 單字版本以 `(lc, deviceId, opId)` 全序排序；因果以 vv 判斷；不以 `updatedAt` 排序 | 草案，待核准（A-11） | **新增，取代 R3.3 §7.4 的 rev 與 updatedAt 規則** |
| AD-25 | 併發的刪除與編輯：刪除優先（delete-wins）；因果較晚的編輯可復活 | 草案，待核准（A-21） | 新增 |
| AD-26 | 控制資料不可讀時進入 UNKNOWN 模式，以自描述 meta 與 localStorage 提示判斷；無法判斷即 fail-closed | 草案 | **新增** |
| AD-27 | restore 與 merge 共用 staging／切換／驗證狀態機；`merging` 納入狀態列舉 | 草案 | **新增** |
| AD-28 | SSRF 的 IP 規則以 IANA Special-Purpose Address Registry 為準：凡登錄表任一列涵蓋的位址一律拒絕；IPv6 另需屬於 `2000::/3` | 草案，待 Q-14 重新確認 | **取代 R3.3 §6.1 的手動清單** |
| AD-29 | Retry-After 為所有超限視窗重置時間的最大值；超限時不遞增任何計數 | 草案 | **取代 R3.3 §5.2 的矛盾規則** |
| AD-30 | 裝置身分：`deviceId` 與 `deviceSeq` 存於同一 IndexedDB store，與操作同交易寫入；雲端偵測到較高 seq 時輪換身分 | 草案 | **新增** |

## 3. 現況基線（repo 補查）

### 3.1 既有基線

- 登入：refresh token 存於 HttpOnly Cookie `zv_drive_rt`，scope 僅 `drive.appdata`。【確認】
- 同步：整份覆寫 `zenvocab.json`，無版本偵測。【確認】
- AI：`/api/gemini` 無驗證、無額度。【確認】
- `/api/article`：只檢查協定。【確認】

### 3.2 單字資料的現行結構（本次新增，R3.3 未記載）

| 項目 | 現行程式 | 狀態 |
|---|---|---|
| 單字識別 | `id` 由 `crypto.randomUUID()` 產生，或保留既有值 | 【確認】`src/utils/vocab.js` `cleanEntry` |
| 時間戳 | `createdAt`、`updatedAt`、`lastReviewedAt`；`updatedAt` 在 `cleanEntry` 中若已存在會被保留 | 【確認】同上 |
| 版本欄位 | **無 `rev`、無 `updatedBy`、無 `deviceId`** | 【確認】全 repo 搜尋 |
| 合併 | `mergeSync`：同一 `id` 取較大的 `updatedAt`；同一正規化單字只留一筆，取較大 `updatedAt` | 【確認】`src/utils/sync.js` |
| 刪除 | tombstone 存於 localStorage `zen_vocab_tomb`，值為刪除時間；`deletedAt >= updatedAt` 時不保留 | 【確認】`src/utils/sync.js` 第 38 行 |
| 同一單字不同 id | 正規化後同字合併為一筆，與 `id` 規則不同 | 【確認】`src/utils/sync.js` 第 41 行 |
| 匯入 | `importData` 以 `mergeEntries` 合併，不做 id 驗證 | 【確認】`src/App.jsx` |

**對 R3.4 的意義**：現行資料沒有版本欄位。遷移時需要為每筆既有資料建立初始版本（見 §7.G），且現行「同字合併」規則需在新模型中明確保留或廢除（見 A-29）。

### 3.3 IndexedDB 使用方式（R3.3 §3.2 保留）

- 套件：`idb-keyval` `^6.2.1`。【確認】
- 閱讀器與新聞快取共用同一個預設 store，key 為字串、out-of-line、無 keyPath。【確認】
- 閱讀器 key：`books`、`stats`、`notes`、`text:{id}`、`cover:{id}`、`chapters:{id}`、`anno:{id}`、`analysis:{id}`、`phys:{id}`。【確認】
- 新聞 key：`news:{YYYY-MM-DD}:digest`、`news:{YYYY-MM-DD}:brief`、`news:{YYYY-MM-DD}:list:{category}`。【確認】
- 預設資料庫與 store 名稱（預期 `keyval-store`、`keyval`）【待查 Q-15】。

## 4. Google OAuth 與 session（P0-2 延續、AD-16、AD-19）

### 4.1 範圍與測試環境（沿用 R3.3 §4.1）

- 新增 scope：`openid`、`email`；`drive.appdata` 不變；`sub` 為穩定 ID。
- 測試用 OAuth 用戶端與 Redirect URI 只包含 Vercel Preview 網域。【待批 A-01】
- Production 全部不變。
- OAuth 一次性消耗依賴 Redis，P1-C 依賴 A-02、A-16。

### 4.2 Redis state 記錄（沿用 R3.3 §4.2）

- key：`oauth:st:{sha256(state)}`；value：`{ nonce, verifier, createdAt }`；TTL 600 秒。
- 寫入：`SET ... EX 600 NX`；失敗回 503，不重導。
- Cookie `zv_oauth` 值為原始 `state`，HttpOnly、Secure、SameSite=Lax、Max-Age=600。

### 4.3 正常回呼（沿用 R3.3 §4.3，略）

步驟：解析 → 比對 Cookie → 原子消耗（Lua）→ 清除 Cookie → token 交換 → ID Token 驗證 → session。

### 4.4 OAuth error 回呼（E-7，新增）

**問題**：使用者在 Google 同意畫面按取消、或 Google 回傳錯誤時，回呼 URL 帶有 `error` 參數，R3.3 未定義處理。

**風險情境**
- 攻擊者可在他人瀏覽器觸發帶有 `error` 的回呼，若處理方式會消耗其他使用者的 state，形成拒絕服務。
- `error_description` 可能含有不可信文字，若寫入日誌會造成日誌注入。

**規則**

| 情境 | 處理 |
|---|---|
| `error` 存在，`state` 存在且與 Cookie 相符 | 原子消耗該 state（Lua）；無論結果，清除 Cookie；不進行 token 交換；導向 `/?drive=error` |
| `error` 存在，`state` 缺失、不符或 Cookie 缺失 | 只清除 Cookie；**不消耗任何 Redis 記錄**；導向 `/?drive=error` |
| `error` 的值不在允許清單內 | 視為 `unknown_error`；只記錄此字串的雜湊前 8 碼，不記錄原值 |
| `error_description` | 不解析、不記錄、不顯示 |
| Redis 不可用 | 仍清除 Cookie 並導向錯誤頁（不需要 Redis 即可完成） |

**允許清單**（初始）：`access_denied`、`invalid_scope`、`unauthorized_client`、`server_error`、`temporarily_unavailable`。【待查 Q-19：Google 官方錯誤代碼清單與是否包含其他代碼】

**測試**：T-O25 至 T-O28（見 §14.2）。

**影響**：新增功能，不影響現有資料。舊版客戶端不經過此路徑。

### 4.5 ID Token 驗證（沿用 R3.3 §4.4）

9 步驟不變。nonce 只取自步驟 3 消耗的記錄。JWT decode 不等於驗證（T-O15）。【待查 Q-04】

### 4.6 Redis 不可用的 fail-closed（沿用 R3.3 §4.5）

登入起始 503；回呼拒絕；登出仍清除本機 Cookie。

### 4.7 Session 與金鑰輪替（沿用 R3.3 §4.6）

沿用 R3.3，不變。

### 4.8 六項檢查（本節修正）

- **問題**：R3.3 未處理 error 回呼。
- **風險**：見 §4.4。
- **規則**：見 §4.4。
- **測試**：T-O25 至 T-O28。
- **未確認假設**：Google 錯誤代碼清單（Q-19）。
- **影響**：無現有資料影響；舊版客戶端不經過此路徑。

## 5. Lamport 時鐘與版本（P0-1 核心）

### 5.1 問題（R3.3）

R3.3 以 `rev`（未定義產生規則，且現行程式不存在）與 `updatedAt`（來自裝置時鐘）決定勝負。這會導致：
- 裝置時鐘快時，較早的編輯可能永遠勝過較晚的編輯。
- 時鐘回撥時，新編輯可能輸給舊編輯。
- `rev` 相同時，比較依賴 `updatedBy`，但該欄位不存在。

### 5.2 修正：不依賴時鐘的版本模型

每個操作（operation）帶有以下欄位：

| 欄位 | 型別 | 產生方式 | 唯一性 |
|---|---|---|---|
| `opId` | UUIDv4 | 建立操作時隨機產生 | 全域唯一（碰撞機率可忽略） |
| `deviceId` | UUIDv4 | 裝置身分（§7.B） | 全域唯一 |
| `deviceSeq` | 整數 ≥ 1 | 同一裝置內遞增 | `(deviceId, deviceSeq)` 唯一 |
| `lc` | 整數 ≥ 0 | Lamport 時鐘（見下） | 不唯一，由 ver 的其他欄位打破平手 |
| `vv` | 物件 `{ deviceId: deviceSeq }` | 建立操作時，本裝置已套用的全部操作的前沿 | — |
| `updatedAt` | ISO UTC | 建立操作時的裝置時鐘 | **僅供顯示，不參與任何排序** |

**Lamport 時鐘**
- 每個裝置維護本機 `lc`。
- 建立操作：`lc = lc + 1`，寫入操作。
- 套用他人操作：`lc = max(lc, op.lc)`。
- 規則保證：若操作 B 在裝置已套用操作 A 之後建立，則 `B.lc > A.lc`（因果順序與 lc 一致）。

**全序版本（ver）**
- `ver(op) = (op.lc, op.deviceId, op.opId)`。
- 比較規則：`lc` 數值比較；`deviceId`、`opId` 以 Unicode code point 字串比較。
- 任兩個不同操作的 `ver` 必不相等（`opId` 唯一）。

**`rev` 的新定義**
- `rev` 不再是獨立計數器。單字的 `rev` 定義為其勝出操作的 `lc`，僅供顯示與相容欄位使用。
- 刪除的 `deletedRev` 為勝出刪除操作的 `lc`。

### 5.3 因果關係：vv 與 dominates

- `dominates(B, A)`：當且僅當 `A.deviceSeq ≤ B.vv[A.deviceId]`（B 建立時已看過 A）。
- 同一裝置的後續操作必須滿足 `vv[own] = deviceSeq − 1`，因此同裝置的前一操作被後一操作支配。
- `dominates` 是偏序，且在因果交付（§5.4）成立時具有傳遞性。

### 5.4 因果交付（必要條件）

- 套用操作 B 前，必須先套用 `B.vv` 中所有前沿操作。
- 若依賴的操作尚未取得，B 保留在「等待依賴」狀態，**不參與折疊**。
- 若依賴長期無法取得（檔案遺失），所有裝置都會把 B 排除在外，因此折疊結果仍然一致。UI 必須顯示「有 N 筆操作等待依賴」。

**為何需要**：沒有因果交付，C 可能透過 B 間接看過 A，但 C 的 vv 沒有 A，導致 A 被錯誤判為併發。

### 5.5 六項檢查

- **問題**：R3.3 以 `updatedAt` 排序，依賴裝置時鐘；`rev` 未定義。
- **風險**：時鐘偏差可造成較新的編輯被忽略（見 §5.1）。
- **規則**：§5.2 至 §5.4。
- **測試**：T-ORD-01 至 T-ORD-08（§14.4）。
- **未確認假設**：vv 的大小隨裝置數成長；裝置數量的上限需實測（【待實測】）。
- **影響**：現有資料無 `rev`，需在遷移時建立初始版本（§7.G）。舊版客戶端不產生操作，其寫入只能透過 `zenvocab.json` 相容期處理（A-15）。

### 5.6 時鐘偏差的處理（P0-1 第 5 點）

- **問題**：R3.3 未明確說明時鐘偏差如何影響排序。
- **規則**：
  - 單字排序（ver、因果、折疊）**完全不使用時鐘**（§5.2 至 §5.4）。
  - `updatedAt` 只供顯示。若 `updatedAt` 比本機時間晚超過 24 小時，UI 顯示警告，但不影響結果。
  - `createdAt`（每日新字）仍使用時鐘，偏差風險見 §9.1，本版不宣稱解決。
  - 設定頁顯示裝置時鐘警告，但不阻止操作。
- **測試**：T-ORD-01、T-ORD-02、T-D11、T-L12。
- **未確認假設**：使用者裝置的時鐘偏差範圍【待實測】。
- **影響**：無既有資料影響。

## 6. /api/article SSRF 防護：IANA 登錄表驅動（P1-2，AD-08、AD-22、AD-28）

### 6.1 允許條件

- 依據：IANA Special-Purpose Address Registry，IPv4 與 IPv6 兩份。本次查證看到的 Last Updated 為 **2025-10-09**。【確認：IANA 官方頁面，查證日 2026-12-02】
- **IPv4**：位址屬於 IPv4 全體位址，且**不被 §6.2 任何一列涵蓋**，才允許。
- **IPv6**：位址屬於 `2000::/3`，且**不被 §6.2 任何一列涵蓋**，才允許。
- 其餘一律拒絕。
- 位址表示：只接受 `net.isIP` 判定為規範形式的位址；拒絕 zone ID（如 `fe80::1%eth0`）；`::ffff:0:0/96`（IPv4 映射）整段拒絕（A-24）。

### 6.2 登錄表快照

**快照來源**：IANA 官方頁面的內容摘錄（經搜尋結果取得）。**不是完整原始 XML**，列表可能不完整。實作前必須以 XML 版本完整擷取並比對（Q-14）。

**IPv4**（Last Updated 2025-10-09）

| 位址範圍 | IANA 名稱 | Globally Reachable（IANA 欄，僅供參考） | 本規格判定 |
|---|---|---|---|
| 0.0.0.0/8 | "This network" | False | 拒絕 |
| 0.0.0.0/32 | This host on this network | False | 拒絕 |
| 10.0.0.0/8 | Private-Use | False | 拒絕 |
| 100.64.0.0/10 | Shared Address Space | False | 拒絕 |
| 127.0.0.0/8 | Loopback | False | 拒絕 |
| 169.254.0.0/16 | Link Local | False | 拒絕 |
| 172.16.0.0/12 | Private-Use | False | 拒絕 |
| 192.0.0.0/24 | IETF Protocol Assignments | False | 拒絕 |
| 192.0.0.0/29 | IPv4 Service Continuity Prefix | True | 拒絕 |
| 192.0.0.8/32 | IPv4 dummy address | False | 拒絕 |
| 192.0.0.9/32 | Port Control Protocol Anycast | True | 拒絕 |
| 192.0.0.10/32 | Traversal Using Relays around NAT Anycast | True | 拒絕 |
| 192.0.0.170/32、192.0.0.171/32 | NAT64/DNS64 Discovery | False | 拒絕 |
| 192.0.2.0/24 | Documentation (TEST-NET-1) | False | 拒絕 |
| 192.31.196.0/24 | AS112-v4 | True | 拒絕（A-25） |
| 192.52.193.0/24 | AMT | True | 拒絕（A-25） |
| 192.88.99.0/24 | Deprecated (6to4 Relay Anycast)，終止 2015-03 | 空白 | 拒絕（保守） |
| 192.88.99.2/32 | 6a44-relay anycast address | False | 拒絕 |
| 192.168.0.0/16 | Private-Use | False | 拒絕 |
| 192.175.48.0/24 | Direct Delegation AS112 Service | True | 拒絕（A-25） |
| 198.18.0.0/15 | Benchmarking | False | 拒絕 |
| 198.51.100.0/24 | Documentation (TEST-NET-2) | False | 拒絕 |
| 203.0.113.0/24 | Documentation (TEST-NET-3) | False | 拒絕 |
| 240.0.0.0/4 | Reserved | False | 拒絕 |
| 255.255.255.255/32 | Limited Broadcast | False | 拒絕 |

**IPv6**（Last Updated 2025-10-09）

| 位址範圍 | IANA 名稱 | Globally Reachable（IANA 欄，僅供參考） | 本規格判定 |
|---|---|---|---|
| ::1/128 | Loopback | False | 拒絕 |
| ::/128 | Unspecified | False | 拒絕 |
| ::ffff:0:0/96 | IPv4-mapped | False | 拒絕（A-24） |
| 64:ff9b::/96 | IPv4-IPv6 Translation | True | 拒絕 |
| 64:ff9b:1::/48 | IPv4-IPv6 Translation（本地） | False | 拒絕 |
| 100::/64 | Discard-Only | False | 拒絕 |
| 100:0:0:1::/64 | Dummy IPv6 Prefix | False | 拒絕 |
| 2001::/23 | IETF Protocol Assignments | False（除非更具體的配置另有允許） | 拒絕 |
| 2001::/32 | TEREDO | N/A | 拒絕 |
| 2001:1::1/128 | Port Control Protocol Anycast | True | 拒絕（A-25） |
| 2001:1::2/128 | Traversal Using Relays around NAT Anycast | True | 拒絕（A-25） |
| 2001:1::3/128 | DNS-SD Service Registration Protocol Anycast | True | 拒絕（A-25） |
| 2001:2::/48 | Benchmarking | False | 拒絕 |
| 2001:3::/32 | AMT | True | 拒絕（A-25） |
| 2001:4:112::/48 | AS112-v6 | True | 拒絕（A-25） |
| 2001:10::/28 | Deprecated (ORCHID)，終止 2014-03 | 空白 | 拒絕（保守） |
| 2001:20::/28 | ORCHIDv2 | True | 拒絕 |
| 2001:30::/28 | Drone Remote ID Protocol Entity Tags | True | 拒絕 |
| 2001:db8::/32 | Documentation | False | 拒絕 |
| 2002::/16 | 6to4 | N/A | 拒絕 |
| 2620:4f:8000::/48 | Direct Delegation AS112 Service | True | 拒絕（A-25） |
| 3fff::/20 | Documentation | False | 拒絕 |
| 5f00::/16 | Segment Routing (SRv6) SIDs | False | 拒絕 |
| fc00::/7 | Unique-Local | False | 拒絕 |
| fe80::/10 | Link-Local Unicast | False | 拒絕 |

**說明**：「Globally Reachable」欄來自 IANA，本規格**不依賴該欄**。任何出現在登錄表中的範圍都拒絕（A-25 的保守預設）。

### 6.3 未知、特殊用途與保留位址的處理

| 情況 | 處理 |
|---|---|
| 公開單播位址，未被 §6.2 任何一列涵蓋（IPv4） | 允許 |
| IPv6 屬於 `2000::/3`，未被 §6.2 涵蓋 | 允許 |
| §6.2 列出的特殊用途（不論 GR 欄） | 拒絕 |
| §6.2 列出但已終止（Deprecated） | 拒絕（保守） |
| IPv6 不屬於 `2000::/3`（包含未在登錄表列出者，如 `::/96`、`fec0::/10`） | 拒絕 |
| 解析失敗、非規範表示、含 zone ID | 拒絕 |
| 登錄表快照過期或缺列 | **測試失敗**（T-S20、T-S21）。執行時**不自動拉取**登錄表，避免 SSRF 相依與網路不確定性 |

### 6.4 連線流程（沿用 R3.3 §6.2，補充）

1. 需有效 session。
2. 只允許 `https:`，埠號 443。
3. 第一版不設網域白名單。
4. `dns.lookup(host, { all: true })`；**任一**位址不通過即拒絕。
5. 連線釘住：以已驗證的 IP 建立連線，保留 Host 與 SNI；自訂 `lookup` 只回傳已驗證的 IP。
6. **連線後檢查**（新增）：連線建立後檢查 socket 的 `remoteAddress`，若不符合 §6.1，立即中止並不回應（T-S19，防止 DNS rebinding 於解析與連線之間切換）。
7. 重導手動處理，最多 3 跳，每跳重做 2 至 6。
8. 整體 8 秒逾時。
9. 回應串流讀取，超過 2,097,152 bytes 中止。
10. Content-Type 必須是 `text/html`。
11. 每位使用者每分鐘 10 次。
12. 拒絕原因記錄於伺服器日誌，不含 URL 查詢字串。

### 6.5 六項檢查（P1-2）

- **原問題**：R3.3 §6.1 以手動清單定義防護，不是 IANA 登錄表，遺漏 AS112、AMT、PCP／TURN anycast 等範圍（E-5）。
- **風險情境**：攻擊者使用登錄表遺漏的範圍（例如 AS112、AMT anycast）存取內部或特殊服務；登錄表更新後，清單未同步。
- **修正規則**：§6.1 至 §6.4，登錄表覆蓋測試 T-S14、T-S20、T-S21。
- **測試**：T-S10 至 T-S21（§14.3）。
- **未確認假設**：
  - 快照完整性（Q-14）：本表來自搜尋結果摘錄，**未以 XML 完整比對**。
  - IANA 登錄表未來的變動頻率【待查】。
  - Node 的 `dns.lookup` 與 `net.isIP` 在邊界輸入上的行為【待實測】。
- **影響**：`/api/article` 現有使用者需要有效 session（AD-06 之前的行為不變，已在 R3.2 定義）。無資料影響。舊版客戶端不經過此路徑。

## 6A. Google Drive 單字同步：方案 B 的操作模型（P0-1，AD-18、AD-25）

### 6A.1 方案 A 的永久遺失（R3.3 §7.1，保留）

R3.3 §7.1 的模擬結果仍然成立：方案 A（整份覆寫）會永久遺失 A 的 w1。本版不重複，僅引用。

**R3.3 §7.1 所描述的方案 A 結論不變：不採用。**

### 6A.2 方案 B 概要

- 每個裝置只建立自己的操作檔，建立後不修改、不覆寫。
- 目前狀態由所有操作檔折疊（fold）而來，為純函式。
- 方案 B 的細節見 §7.A 至 §7.L。

### 6A.3 方案 C 與條件式更新（R3.3 §7.2、§7.3，保留）

沿用 R3.3。方案 C 仍不推薦；方案 A' 仍需 Q-10。

## 7. 單字操作日誌（方案 B）細節

### 7.A 操作格式

```
{
  "schemaVersion": 1,
  "opId": "UUIDv4",
  "deviceId": "UUIDv4",
  "deviceSeq": 1,
  "lc": 1,
  "vv": { "UUIDv4-of-A": 3 },
  "kind": "upsert" | "delete" | "settings" | "import",
  "wordId": "...",
  "payload": { ... },
  "updatedAt": "ISO UTC（顯示用）"
}
```

- 操作檔為一個 JSON，內含一個或多個操作（`ops` 陣列）。每個操作獨立有 `opId`。
- 檔名：`zenvocab.ops.{deviceId}.{deviceSeq:06d}.json`，其中 `deviceSeq` 為該檔內最小的 seq。
- 檔案內容：`{ "schemaVersion": 1, "deviceId", "ops": [...], "opsSha256": "sha256:..." }`。

### 7.B 裝置身分、deviceSeq 與唯一性

**儲存位置**：IndexedDB 資料庫 `zv-device`，store `device_state`，key `self`。內容：`{ deviceId, deviceSeq, lc, identityVersion }`。

**與操作的交易**：建立操作時，在同一個 readwrite 交易中：
1. 讀取 `device_state`。
2. `deviceSeq = deviceSeq + 1`，`lc = lc + 1`。
3. 寫入操作到 `ops_pending`。
4. 寫回 `device_state`。

**效果**：`deviceSeq` 與操作內容原子綁定。崩潰後不會出現「seq 已用但操作未寫入」或「操作已寫入但 seq 未前進」的情況。

**唯一性規則**
- `deviceId` 為 UUIDv4，首次啟動時產生。建立前檢查雲端是否已存在以 `zenvocab.ops.{deviceId}.` 開頭的檔案；若存在（極少見），重新產生。
- `deviceSeq` 只在同一 `deviceId` 內遞增。

**重建與衝突**

| 情況 | 處理 |
|---|---|
| `device_state` 遺失或損毀 | **輪替身分**：產生新 `deviceId`，`deviceSeq` 從 1 開始。舊裝置已上傳的操作保留。**未上傳**的舊操作遺失（已知限制，見 §7.K） |
| 瀏覽器回復舊的 IndexedDB 快照（seq 倒退） | 啟動時列舉雲端 `zenvocab.ops.{deviceId}.*`，取得最大 seq。若雲端最大 seq ≥ 本機 `deviceSeq`，**輪替身分**，不重用 seq |
| 還原備份時 `deviceId` 被匯入 | 不沿用（T-B15）；本機保留自己的身分 |
| 同一 `(deviceId, deviceSeq)` 出現在兩個檔案且內容相同 | 去重 |
| 同一 `(deviceId, deviceSeq)` 內容不同 | **完整性錯誤**：不使用任何一方，隔離兩個檔案，記錄錯誤，不刪除 |
| 同一 `opId` 內容不同 | 同上，視為完整性錯誤 |

### 7.C 折疊（fold）規則（取代 R3.3 §7.4 的排序規則）

對單字 w，設 `C_w` 為所有 `kind ∈ {upsert, delete}` 且 `wordId = w` 的操作（已完成因果交付）。

1. **極大元（maximal）**：`M_w = { A ∈ C_w : 不存在 B ∈ C_w 使 dominates(B, A) }`。
2. 若 `|M_w| = 1`：結果為該操作。
3. 若 `|M_w| > 1`（存在併發）：
   - 若 `M_w` 含任一 `delete`：結果為 `ver` 最大的 `delete`（**delete-wins**，AD-25）。
   - 否則：結果為 `ver` 最大的 `upsert`（LWW）。
   - 記錄衝突 `conflict(w) = M_w`（由操作集合推導，不另存）。
4. 若 `C_w` 為空：單字不存在。

**確定性**：結果只依賴操作集合與 vv，不依賴讀取順序、裝置時鐘或本機狀態。

**`settings`**：同一規則，但 `wordId` 為固定值 `__settings__`，每個設定欄位各自折疊。

### 7.D 「相同操作集合 → 相同結果」的證明要點

- `dominates` 只由操作內的 `vv`、`deviceId`、`deviceSeq` 決定。
- `ver` 只由操作內的 `lc`、`deviceId`、`opId` 決定。
- 極大元、delete-wins、LWW 皆為集合上的純函式。
- 因果交付保證：只有依賴滿足的操作參與折疊；若依賴都存在，集合決定唯一結果。
- 因此兩台裝置只要讀到相同的操作集合，結果必相同。

**不成立的情況**：兩台裝置讀到不同的操作集合（同步未完成）。此時結果可能暫時不同，由「同步後一致」保證收斂。

### 7.E 操作唯一 ID 與冪等性

- 每個操作有 `opId`（UUIDv4），是冪等鍵。
- 讀取時以 `opId` 去重：內容（canonical serialization）相同則保留一筆；內容不同則為完整性錯誤。
- 重送相同操作集合：去重後結果不變。
- 上傳失敗後重試：使用同一 `deviceSeq` 與同一內容，檔名相同；若雲端已有相同內容，視為成功（列舉確認，見 R3.3 §8.6 的重試流程，適用於操作檔）。
- 雲端出現兩個同名檔案且內容相同：去重。

### 7.F 本機待上傳佇列

- IndexedDB `ops_pending`：key 為 `(deviceSeq)`。
- 狀態：`pending`、`uploading`、`verified`。
- 上傳驗證通過後才標為 `verified`，並從佇列移出。
- 佇列不清除，除非驗證通過。

### 7.G 遷移（修訂 R3.3 §7.7）

**現況**：既有 `zenvocab.json` 與 localStorage 的單字沒有 `rev` 或 `deviceId`（§3.2）。

**初始版本**
- 第一個升級的裝置讀取既有資料，為每筆單字建立 `import` 操作，`lc = 0`，`vv = {}`。
- `deviceId` 為該次遷移的裝置身分（不是 `legacy:*` 偽身分）。
- 以 `updatedAt` 保留為顯示資訊；不參與排序。
- **因果規則（新增）**：遷移與相容期的 import 操作，`vv` **一律為 `{}`**，即使建立它的裝置已套用其他操作。理由：舊版客戶端的寫入不知道新版操作的存在，不應被視為支配它們。`deviceSeq` 仍照常遞增，以維持唯一性。
- 因 `lc = 0` 最小，且 `vv = {}`，import 操作與其他操作併發。遷移完成後，任何新操作（`lc ≥ 1`）都勝過 import。【確認：這是設計結果】

**同字合併規則（A-29）**
- 現行 `mergeSync` 會把正規化後相同的單字合併為一筆。新模型以 `wordId` 為鍵，因此兩筆不同 id 的同字在遷移時成為兩個單字。
- 兩種選項：(a) 遷移時合併為一筆，保留較晚的 `updatedAt` 所在的 id；(b) 保留兩筆。【待批 A-29】

**舊版客戶端相容期（A-15）**
- 舊版 V5.0 客戶端仍整份覆寫 `zenvocab.json`，不產生操作。
- 新版比對 `zenvocab.json` 的 `md5Checksum`，改變時把整份內容視為一批 `import` 操作，`lc = 0`。
- 因此，舊版客戶端在相容期內對單字的編輯，只能以 `lc = 0` 的 import 參與，**會輸給任何新版操作**。這是已知限制，需要強制升級或凍結相容期（A-15）。【推測：需 T-OPS-07 實測】

**不刪除**：`zenvocab.json` 與 `zenvocab.v2.*.json` 保留。

### 7.H 每日上限（AD-21）

- `settings` 操作的排序使用 §7.C 的規則（ver 與 vv），**不使用 `updatedAt`**。
- 上限值 = 折疊後 `dailyNewCap` 的值。

### 7.I 讀取與快取

- 操作檔不可變，可用 `fileId` 與 `md5Checksum` 快取解析結果。
- 因果交付的等待依賴狀態不快取（因為依賴可能隨後到達）。
- 每次同步只列舉並讀取新增的檔案。【待查 Q-01、Q-11】

### 7.J 快照

- 快照為可丟棄的派生檔，內容為某時刻的折疊結果，附上 `stateDigest` 與涵蓋的操作檔清單。
- `stateDigest = digest(折疊結果)`，計算方式沿用 R3.3 §7.6A。
- 快照不取代操作檔；App 不刪除操作檔。
- 快照建立時機：【待批 A-11 的一部分】。

### 7.K 殘餘風險（R3.4 版本）

| 風險 | 影響 | 處理 |
|---|---|---|
| 上傳前本機資料遺失 | 未上傳的操作遺失 | 設定頁提示同步後再清除瀏覽器資料（A-20） |
| `device_state` 遺失且有未上傳操作 | 未上傳操作遺失（身分輪替） | 同上 |
| 使用者或 Drive 刪除操作檔 | 該檔操作永久遺失，若無其他副本 | 快照不替代操作檔；需 Q-03 |
| 併發編輯同一單字 | 非併發 LWW 的勝者會覆蓋另一值；衝突記錄可由操作推導 | UI 必須顯示衝突（A-20） |
| 刪除與併發編輯 | delete-wins 時，編輯內容不生效 | 衝突記錄顯示；可由 A-21 改為 upsert-wins |
| 因果依賴的檔案遺失 | 等待依賴的操作永久不參與折疊 | UI 顯示等待數；需 Q-03 |
| 舊版客戶端相容期 | 舊版編輯輸給新版 | A-15 |

### 7.M 情境模擬（P0-1 第 3 點）

以下以兩台新版裝置 A、B，與一台舊版裝置 O（V5.0）模擬。符號：`opId` 簡寫為 `A1`、`B1`；`(lc, deviceSeq, vv)` 依 §7.A 的定義。

**初始狀態**：單字 w 由遷移 import `I`（`lc = 0`，`vv = {}`，由 A 建立）產生。A、B 皆已套用 `I`。

#### 情境 1：新舊裝置

| 步驟 | 動作 | 產生的操作 | 結果 |
|---|---|---|---|
| 1 | A 在線上修改 w | `A1` upsert，`lc = 1`，`deviceSeq = 2`，`vv = {A: 1}` | 折疊：`A1` 勝 |
| 2 | 舊版 O 同時整份覆寫 `zenvocab.json`，w 的內容為 X | — | 尚未被新版讀取 |
| 3 | A 同步，偵測 `zenvocab.json` 的 md5 改變，視為 import | `I2` import，`lc = 0`，`deviceSeq = 3`，**`vv = {}`** | `I2` 與 `A1` 併發；`A1` 的 `lc` 較大，LWW 勝出 |
| 4 | 結果 | — | w 的內容為 `A1` 的值；O 的 X 不生效；衝突記錄包含 `{A1, I2}` |

**結論**：舊版客戶端在相容期內的寫入輸給新版操作（A-15）。若 `vv` 錯誤地繼承為 `{A: 2}`，則 `I2` 會錯誤地支配 `A1`，導致新版編輯被舊版覆寫。這是 §7.G 規定 `vv = {}` 的理由。

#### 情境 2：離線修改與重新同步

| 步驟 | 動作 | 產生的操作 | 結果 |
|---|---|---|---|
| 1 | A 離線，連續修改 w 兩次 | `A2`（`lc = 1`，`deviceSeq = 2`，`vv = {A: 1}`）；`A3`（`lc = 2`，`deviceSeq = 3`，`vv = {A: 2}`） | 本機折疊：`A3` |
| 2 | B 在線上修改 w | `B1`（`lc = 1`，`deviceSeq = 1`，`vv = {A: 1}`） | B 未見 `A2`、`A3` |
| 3 | A 重新同步，取得 `B1` | — | 極大元：`A3`、`B1`（`A3` 支配 `A2`；`A3` 與 `B1` 併發） |
| 4 | 併發，無刪除，LWW | `A3.lc = 2 > B1.lc = 1` | 勝者 `A3`；衝突 `{A3, B1}` |
| 5 | B 重新同步，取得 `A2`、`A3` | — | 極大元與步驟 4 相同，勝者 `A3` |
| 6 | A、B 再次同步（重送） | 無新操作 | 結果不變（冪等） |

**確定性檢查**：A、B 在步驟 4 與 5 得到相同勝者 `A3`，衝突集合相同。

#### 情境 3：刪除與編輯的併發（delete-wins，AD-25）

| 步驟 | 動作 | 產生的操作 | 結果 |
|---|---|---|---|
| 1 | A 離線，刪除 w | `A4` delete，`lc = 3`，`deviceSeq = 4`，`vv = {A: 3}` | — |
| 2 | B 離線，編輯 w（未見 `A4`） | `B2` upsert，`lc = 3`，`deviceSeq = 2`，`vv = {A: 1, B: 1}` | — |
| 3 | 雙方同步 | — | `A4` 與 `B2` 併發（`A4` 的 `deviceSeq = 4 > B2.vv[A] = 1`；反向亦然） |
| 4 | 極大元含 delete | `A4` 為 delete | **delete-wins**：w 已刪除；衝突 `{A4, B2}`，B 的編輯內容可由衝突記錄查看 |

#### 情境 4：因果回復（刪除後重新新增）

| 步驟 | 動作 | 產生的操作 | 結果 |
|---|---|---|---|
| 1 | 情境 3 完成後，A 同步 | — | w 已刪除 |
| 2 | B 同步，取得 `A4` | — | B 的 `vv` 包含 `A: 4` |
| 3 | B 重新新增 w | `B3` upsert，`vv = {A: 4, B: 2}` | `B3` 支配 `A4`（`A4.deviceSeq = 4 ≤ B3.vv[A] = 4`）；w 存在，無衝突 |

#### 情境 5：陳舊裝置在刪除後編輯（A-21 的預設）

| 步驟 | 動作 | 結果 |
|---|---|---|
| 1 | C 離線，未見 `A4`，仍有 w | — |
| 2 | C 編輯 w：`C1` upsert，`vv = {A: 3}` | — |
| 3 | C 同步，取得 `A4` | `C1` 與 `A4` 併發（`C1` 的 `vv[A] = 3 < 4`） |
| 4 | delete-wins | w 已刪除；衝突 `{A4, C1}` |
| 替代（A-21 選項 upsert-wins） | 同上 | w 存在（復活），衝突 `{A4, C1}` |

#### 情境 6：四台裝置收斂

四台裝置 A、B、C、D 各自離線編輯後同步，操作集合相同時，每台裝置的折疊結果、衝突集合、等待依賴數都相同（T-OPS-05）。若某台缺少操作，該台結果會暫時不同，但同步後收斂（§7.D）。

#### 六項檢查（情境模擬）

- **原問題**：R3.3 未逐步模擬情境。
- **風險**：未模擬的情境可能隱藏錯誤（例如 import 的 vv 錯誤繼承，見情境 1）。
- **修正**：本節各情境的步驟與結果，對應測試 T-OPS-01、T-OPS-04、T-OPS-06、T-OPS-07、T-OPS-10、T-OPS-11、T-ORD-03。
- **未確認假設**：Drive 列舉的延遲（Q-11）可能使步驟 3 的操作在某一裝置晚到；收斂性不受影響，但中間狀態可能不同。
- **影響**：情境 1 顯示舊版客戶端相容期的限制（A-15）。

### 7.L 六項檢查（P0-1 總結）

- **原問題**：（1）R3.3 的 `rev` 與 `updatedBy` 在現行程式不存在，且產生規則未定義；（2）R3.3 以 `updatedAt` 作為 tie-break，不可靠；（3）R3.3 未定義併發刪除與編輯；（4）R3.3 未定義 deviceSeq 與 opId 的唯一性與重建。
- **風險情境**：
  - 裝置 B 時鐘快 2 小時，B 較早的編輯以 `updatedAt` 比較時會勝過 A 較晚的編輯。
  - 離線裝置 C 的編輯與裝置 D 的刪除併發：依 `updatedAt`，結果隨 C、D 的時鐘而定。
  - `device_state` 因瀏覽器回復舊快照而倒退：seq 重用，導致同一 `(deviceId, deviceSeq)` 出現不同內容。
- **修正規則**：§5.2 至 §5.4、§7.B、§7.C、§7.E。
- **測試**：§14.4 的 T-ORD-*、T-OPS-*。
- **未確認假設**：
  - vv 大小隨裝置數增長的實際影響【待實測】。
  - Drive 列舉的一致性（Q-11）。
  - 因果交付下，依賴檔案的實際可用性（Q-03）。
  - 遷移後既有使用者的衝突頻率【推測：低】。
- **影響**：
  - 現有資料：需要遷移（§7.G），既有 `updatedAt` 保留為顯示資訊。
  - 舊版客戶端：相容期內的編輯只能以 `lc = 0` 的 import 參與，會輸給新版操作（A-15）。

## 8. review_logs 同步（R3.3 §8，修訂）

### 8.1 與單字操作的一致性

- review_logs 事件已有 UUIDv4 `id`（R3.3 §8.2），可作為冪等鍵。
- 分片檔名 `(deviceId, month, seq)` 與單字操作檔相同的身分規則（§7.B）。
- 分片的 `seq` 由同一 `device_state` 的 `deviceSeq` 之外的獨立計數器管理。**修正**：為避免兩個序號互相干擾，分片 `seq` 使用獨立欄位 `shardSeq`，儲存於 `device_state.shardSeq`，與 `deviceSeq` 同一交易更新。

### 8.2 六項檢查

- **原問題**：R3.3 未說明分片 seq 與單字 deviceSeq 的關係，可能造成混用。
- **風險**：分片 seq 與操作 seq 混用造成衝突判斷錯誤。
- **規則**：§8.1。
- **測試**：T-R19（分片 seq 與操作 seq 獨立遞增）。
- **未確認假設**：無。
- **影響**：新增欄位，現有 review_logs 不受影響。

## 9. 每日新字（R3.3 §9，修訂）

### 9.1 時鐘來源（AD-09）

- 每日新字的日期來自 `new_learn` 的 `createdAt`，屬於裝置時鐘。
- 這與 §5 的 Lamport 排序不同：**每日計數不能用 Lamport 取代**，因為日期需要真實時間。
- 因此時鐘偏差風險仍然存在（R3.3 §9.5），本版不宣稱已解決。

### 9.2 其他沿用

- 規範事件、Asia/Taipei 換算、穩定排序、超限計數（R3.3 §9.1 至 §9.4）不變。
- 上限以 `settings` 操作同步（§7.H），排序改為 ver。

### 9.3 六項檢查

- **原問題**：R3.3 §9.6 的上限同步依賴 `rev` 與 `updatedAt`。
- **風險**：時鐘偏差造成不同裝置對上限的判斷不同。
- **規則**：§7.H。
- **測試**：T-L15 至 T-L17（沿用），新增 T-L18。
- **未確認假設**：時鐘偏差的實際範圍【待實測】。
- **影響**：現有資料的上限預設 5，不變。

## 10. JSON 備份、還原與合併（P0-2、P1-1，AD-15、AD-20、AD-26、AD-27）

### 10.1 還原範圍（沿用 R3.3 §10.1）

- allowlist：`books`、`stats`、`notes`；前綴 `text:`、`cover:`、`chapters:`、`anno:`、`analysis:`、`phys:`。
- `news:*` 與所有 localStorage 不在範圍內。【確認】

### 10.2 控制狀態的失效模型（P0-2）

**儲存的狀態來源**（共 4 個，互為佐證）

| 來源 | 位置 | 內容 | 寫入時機 |
|---|---|---|---|
| S1：控制記錄 | IndexedDB `zv-control`，store `control`，key `restore:state` | 狀態、`restoreId`、`transitionNo`、`rpDb`、`stagingDb`、manifest 雜湊 | 每次轉移 |
| S2：localStorage 提示 | localStorage `zv_restore_hint` | `{ restoreId, state, transitionNo, rpDb, stagingDb }` | **每次轉移，先於 S1 寫入** |
| S3：staging 自描述 meta | 在 `zv-restore-stg-*` 內，key `__zv_meta` | `{ restoreId, mode, role: "stg", sealed, manifestSha256, createdAt }` | 寫入完成後設 `sealed = true`，為最後一次寫入 |
| S4：回復點自描述 meta | 在 `zv-restore-rp-*` 內，key `__zv_meta` | `{ restoreId, role: "rp", sealed, manifestSha256 }` | 同上 |

- `__zv_meta` 不屬於 allowlist，還原與回滾都不得覆寫或刪除它。
- `transitionNo` 單調遞增。順序保證：**先寫 S2（localStorage），再寫 S1（IDB）**。因此正常情況下 `S2.transitionNo ≥ S1.transitionNo`。
- 若 S2 寫入失敗（例如 localStorage 配額），轉移失敗，還原不能開始。

**UNKNOWN 模式**

以下情況為 UNKNOWN：
- S1 不可讀（無法開啟、記錄不存在但 S2 存在、JSON 無效、schema 不符）。
- S1 與 S2 的 `restoreId` 或 `transitionNo` 不一致，且無法以 S3、S4 解決。
- 存在 `zv-restore-*` 資料庫，但無 S1 的對應記錄。

UNKNOWN 下：**閱讀器資料不載入、不寫入**。啟動流程改走 §10.4 的自描述復原。

**`indexedDB.databases()` 不可用**（【待實測】Safari 支援）：無法列舉資料庫，以 S2 作為唯一線索；若 S1 與 S2 都不可讀，且無法列舉資料庫，視為 UNKNOWN（fail-closed）。

### 10.3 三者不一致的決策表（P0-2 核心）

輸入：S1 狀態（或 `none` 表示不可讀）、S2 是否存在、stg 是否存在且 sealed、rp 是否存在且 sealed、live 的 manifest 與 stg／rp 的比對結果（`=stg`、`=rp`、`neither`）。

| # | S1 | S2 | stg | rp | live | 判定與動作 |
|---|---|---|---|---|---|---|
| D1 | `idle`／`done` | 無 | 無 | 無 | — | 正常，直接載入 |
| D2 | `idle`／`done` | 無 | 有 | 有 | — | 殘留（cleanup 中斷）：若 `done` 且 stg 未 sealed → 刪除 stg；保留 rp；載入 |
| D3 | `idle` | 無 | 有 | 任意 | — | **orphan**：不得直接刪除（S1 可能被重置）。進入 UNKNOWN → 自描述 |
| D4 | `staging` | 有 | 未 sealed | 任意 | `=rp` | 切換未開始：刪除 stg、rp；回 `idle`；載入 |
| D5 | `staging` | 有 | sealed | sealed | `=rp` | 切換未開始（寫入順序保證）：刪除 stg；保留 rp；回 `idle`；載入 |
| D6 | `staging` | 有 | sealed | sealed | `neither` | **異常**（live 不應在 switching 前被改）→ `needs-manual` |
| D7 | `switching` | 有 | sealed | sealed | `neither`／`=rp` | 前滾：以 stg 重跑切換 → verifying |
| D8 | `switching` | 有 | sealed | sealed | `=stg` | 切換已完成，尚未記錄 → verifying |
| D9 | `switching` | 有 | 不存在或未 sealed | sealed | `=rp` | 切換未開始或中斷於 stg 寫入 → 後退：視為 `rolled-back` 前狀態，刪除殘留 stg；回 `idle` |
| D10 | `switching` | 有 | 不存在或未 sealed | 不存在或未 sealed | 任意 | **無法復原** → `needs-manual` |
| D11 | `verifying` | 有 | 任意 | sealed | `=stg` | 完成 → `done` |
| D12 | `verifying` | 有 | sealed | 任意 | `neither` | 驗證失敗 → `rolling-back` |
| D13 | `rolling-back` | 有 | 任意 | sealed | 任意 | 重跑回滾（冪等）→ 驗證 `=rp` → `rolled-back`；失敗 → `needs-manual` |
| D14 | `rolling-back` | 有 | 任意 | 不存在或未 sealed | 任意 | `needs-manual` |
| D15 | `merging`（任意 phase） | 有 | 任意 | sealed | 任意 | 依 §10.7 的 merge 規則處理；無法判斷 → `needs-manual` |
| D16 | `none`（S1 不可讀） | 無 | 無 | 無 | — | 無線索，視為 D1（正常載入），並重建 S1 為 `idle`，顯示提示 |
| D17 | `none` | 有 | 任意 | 任意 | 任意 | 以 S2 的 `restoreId` 找到 stg、rp，依 S3、S4 重新判定（同 D4 至 D15） |
| D18 | `needs-manual` | 任意 | 任意 | 任意 | 任意 | 鎖定 |

**判定原則**
- live 與 stg、rp 的比對，使用 §10.8 的 manifest 比對。
- 判定時，若同時有多個狀態來源，取 `transitionNo` 較大者（S2 優先）。
- **任何無法完全對應到上表的組合，視為 `needs-manual`。**

### 10.4 啟動流程（修訂 R3.3 §10.5）

1. 取得 Web Lock `zv-restore`。其他分頁持有時等待，顯示「正在檢查還原狀態」。
2. 讀取 S1、S2，列舉 `zv-restore-*`（若可用）。
3. 依 §10.3 決策表判定。
4. 需要動作者，依 §10.5 的狀態機執行。
5. 結果為 `idle`、`done`、`rolled-back`（已確認）時，才可載入閱讀器資料。
6. 結果為 UNKNOWN 無法解決、`needs-manual` 時，**閱讀器資料不載入**；顯示錯誤與可用動作（重試判定、匯出 S1 與 S2 的內容供支援、重新執行回滾）。
7. 釋放 Web Lock。

### 10.5 狀態列舉與轉移（P1-1，含 merging）

**狀態列舉**

| 狀態 | 模式 | 閱讀器資料可用 | 說明 |
|---|---|---|---|
| `idle` | — | 是 | 無進行中操作 |
| `staging` | restore | 否 | 正在寫入 stg |
| `merging` | merge | 否 | 合併匯入進行中（含 stage、switch、verify 三個 phase） |
| `switching` | restore | 否 | 正在把 stg 寫入正式資料 |
| `verifying` | restore | 否 | 驗證正式資料 |
| `rolling-back` | 共用 | 否 | 正在從 rp 回滾 |
| `done` | — | 是 | 完成，待清理 |
| `rolled-back` | — | 是（附通知） | 已回滾至前狀態 |
| `needs-manual` | — | 否 | 自動流程無法處理 |

**轉移表**

| 從 | 條件 | 到 | 寫入（順序） |
|---|---|---|---|
| `idle` | 使用者確認還原 | `staging` | S2 → S1（含 `restoreId`、`stagingDb`、`rpDb`） |
| `staging` | rp 建立並 sealed | `staging`（phase: stg） | S2 → S1 |
| `staging` | stg 寫入完成並 sealed | `staging`（phase: verify-stg） | S2 → S1 |
| `staging` | 任一步失敗 | `idle` | 刪除 stg、rp；S2 → S1 |
| `idle` | 使用者確認合併 | `merging`（phase: rp） | S2 → S1 |
| `merging`（rp） | rp sealed | `merging`（phase: stage） | S2 → S1 |
| `merging`（stage） | stg 寫入並 sealed | `merging`（phase: switch） | S2 → S1 |
| `merging`（switch） | 寫入 live 完成 | `merging`（phase: verify） | S2 → S1 |
| `merging`（verify） | 驗證 `=expected` | `done` | S2 → S1 |
| `merging`（verify） | 驗證不符 | `rolling-back` | S2 → S1 |
| `staging`（verify-stg） | stg manifest 相符 | `switching` | S2 → S1（記錄 `rpManifestSha256`） |
| `switching` | 寫入完成 | `verifying` | S2 → S1 |
| `verifying` | `=stg` | `done` | S2 → S1 |
| `verifying` | `=rp` | `rolled-back` | S2 → S1 |
| `verifying` | `neither` | `rolling-back` | S2 → S1 |
| `rolling-back` | `=rp` | `rolled-back` | S2 → S1 |
| `rolling-back` | 自動重試超過 3 次 | `needs-manual` | S2 → S1 |
| `needs-manual` | 使用者按「重新判定」 | 依 §10.3 重新判定 | — |
| `done` | 清理完成 | `idle` | S2 → S1 |

**不可能的轉移**：`switching` 不可直接轉到 `idle`；只能經 `verifying` 或 `rolling-back`，或由 §10.3 的 D9 後退。

### 10.6 狀態機的冪等性

- `staging`：重做 = 刪除並重建。stg、rp 都是派生資料。
- `switching`：重跑 = 從 stg 的 key 逐一 put，並刪除 allowlist 內 stg 不含的正式 key。put 與 delete 皆冪等。
- `merging`：重跑 = 以 `merge(live, backup)` 重新計算並寫回。合併函式必須冪等（§10.7）。
- `rolling-back`：重跑 = 從 rp 逐一 put，並刪除 allowlist 內 rp 不含的正式 key。冪等。

### 10.7 合併匯入（merge）的規則（P1-1）

**合併函式 `merge(live, backup)`**（逐 key 計算）

| key 類型 | live 有、backup 有 | live 無、backup 有 | live 有、backup 無 |
|---|---|---|---|
| 陣列項目（`books`、`notes`）以 `id` 配對 | 依 A-22 政策：**預設「只新增」**，保留 live；選項「較新 `updatedAt`」 | 加入 | 保留 |
| 單一值（`text:`、`cover:` 等） | 依 A-22 政策，預設保留 live | 加入 | 保留 |
| `stats` | **【待查】** 需先確認 `stats` 的結構與合併語意 | 加入 | 保留 |

- 合併不刪除任何 key。
- 合併為確定性純函式：相同的 live 與 backup 得到相同結果。
- `merge(merge(L, B), B) = merge(L, B)`：冪等（只新增的情況下成立；「較新 updatedAt」在 `updatedAt` 不變時也成立）。

**與 restore 的差異**
- restore 的 stg 內容 = backup；可能刪除 live 中 backup 沒有的 allowlist key。
- merge 的 stg 內容 = `merge(live, backup)`；不刪除任何 key。
- 其餘（staging、switching、verifying、rolling-back）完全相同（AD-27）。

**合併期間崩潰**
- 因為 rp 已 sealed，且 stg 是完整計算結果，後續步驟與 restore 相同：可前滾或回滾。
- 重跑合併：`merge(live_partial, backup)` 可能與 `merge(live_original, backup)` 不同，因此**前滾必須以 stg 為準**，不得重新計算 live。

**驗證**：`expected = merge(rpValues, backup)`，驗證 live `=` expected。

**重複匯入**：同一檔案匯入兩次，第二次 `merge(live_after_first, backup) = live_after_first`，狀態機仍完整經過各階段，結果相同（T-MRG-04）。

### 10.8 Manifest 與驗證（沿用 R3.3 §10.7）

- manifest 為 allowlist 內每個 key 的 `{ store, key, type, bytes, sha256 }`，依 key code point 排序。
- `sha256`：字串以 UTF-8 bytes；Blob 以原始 bytes；JSON 以 §12.1 的 canonical serialization。
- `manifestSha256`：整份 manifest 的 canonical serialization。
- 比對需 key 集合、type、bytes、sha256 全部相符。

### 10.9 空間、持久化與備份驗證（沿用 R3.3 §10.8、§10.11）

- 峰值空間估計：`2L + B`（restore）；merge 為 `2L + S`，`S` 為 `merge` 結果大小，需估計。加 10% 餘裕。【待實測】
- 備份驗證沿用 R3.3 §10.8。新增：key 不屬於 allowlist → 拒絕（T-B22）。

### 10.10 六項檢查（P0-2）

- **原問題**：R3.3 未處理控制資料庫遺失、損毀、不可讀；未處理正式資料已部分切換而控制狀態不可讀的情況。
- **風險情境**：
  - 還原中途控制資料庫被清除：App 以為沒有還原進行，載入部分切換的正式資料。
  - 切換到一半時，S1 損毀：無法判斷 stg 是否完整。
  - 瀏覽器回復舊的控制資料庫：S1 指向已刪除的 stg。
  - localStorage 被清除但 IndexedDB 保留：S2 遺失。
- **修正規則**：§10.2 至 §10.5（四來源、UNKNOWN、決策表、fail-closed）。
- **測試**：§14.8 的 T-CTRL-*。
- **未確認假設**：
  - `indexedDB.databases()` 在 iOS Safari 的支援（Q-07）。
  - localStorage 與 IndexedDB 在 iOS PWA 中是否同時被清除（【待實測】）。
  - 切換期間 stg 完整性：`sealed` 寫入的原子性依賴 IDB 單一 put 的原子性（【推測】）。
- **影響**：新增 localStorage 鍵與 `__zv_meta` 鍵，不影響現有資料。舊版客戶端不會建立這些鍵。

### 10.11 六項檢查（P1-1，merging）

- **原問題**：`merging` 未納入狀態列舉。
- **風險情境**：合併中途崩潰，狀態無法判斷；合併重跑時以已部分寫入的 live 重新計算，產生不同結果。
- **修正規則**：§10.5、§10.6、§10.7。
- **測試**：T-MRG-01 至 T-MRG-08。
- **未確認假設**：`stats` 的合併語意【待查】；`merge` 在大量資料下的記憶體峰值【待實測】。
- **影響**：合併匯入的既有資料行為：預設只新增，不覆蓋（A-22）。舊版客戶端不受影響。

### 10.12 iOS Safari／PWA 故障注入計畫（新增）

| 編號 | 注入方式 | 預期 |
|---|---|---|
| F-IOS-01 | 在 staging 中強制關閉 App（模擬 force-quit） | 啟動後 D4 或 D5，正式資料不變 |
| F-IOS-02 | 在 switching 第 N 批（N = 1、中間、最後）強制關閉 | 啟動後 D7 或 D8，結果 `done` 或 `rolled-back` |
| F-IOS-03 | 在 verifying 中關閉 | 啟動後 D11 或 D12 |
| F-IOS-04 | 在 rolling-back 中關閉 | D13，重跑後 `rolled-back` |
| F-IOS-05 | 背景暫停（visibilitychange hidden）超過 30 秒後恢復 | 進度不遺失，狀態一致 |
| F-IOS-06 | 單批 transaction 超過實測上限（大 Blob） | 批次拆小，結果一致 |
| F-IOS-07 | 模擬 quota exceeded（大量 `cover:`） | 停止，正式資料不變 |
| F-IOS-08 | 清除 localStorage、保留 IndexedDB | UNKNOWN 或 D16，依 S1 判定 |
| F-IOS-09 | 清除 IndexedDB、保留 localStorage | D16 或 D17 |
| F-IOS-10 | `indexedDB.databases` 不存在（polyfill 移除） | 無法列舉時，依 S2，無線索則 UNKNOWN |
| F-IOS-11 | Web Locks 不可用（移除 API） | 改用 localStorage 鎖（【待查】），仍單一分頁執行 |
| F-IOS-12 | 主畫面 PWA 與 Safari 分頁各自開啟同一站點 | 兩者 storage 是否獨立【待實測】；若獨立，兩者各自的控制狀態獨立 |
| F-IOS-13 | Safari 私密瀏覽模式 | 配額極小；還原應在前置檢查即拒絕 |
| F-IOS-14 | 切換後 App 立即被系統終止，再啟動 | 依 D-表判定 |

**未確認假設**：F-IOS-12 的 storage 隔離行為【待實測】；Web Locks 在 iOS 的可用性【待實測】。

## 11. 資料模型（修訂 R3.3 §11）

| 資料 | 本機 | 雲端 | 備份 | 寫入者 |
|---|---|---|---|---|
| 單字操作 | IndexedDB `ops_pending`；`zv-device` 的 `device_state` | Drive `zenvocab.ops.{deviceId}.{deviceSeq}.json` | Drive 不刪除 | 每裝置只建立自己的檔案 |
| 單字狀態（折疊結果） | localStorage `zen_vocab_v5`（派生） | 可選快照 | 既有匯出 | 派生，任何裝置可重算 |
| 每日上限 | 折疊結果 | `settings` 操作 | 不包含 | 任一裝置（ver 決定） |
| review_logs | IndexedDB `logs_pending` | Drive 每裝置分片（`shardSeq`） | Drive 不刪除 | 每裝置 |
| 舊版 `zenvocab.json` | 只讀 | 唯讀，相容期後保留 | 歷史版本保留 | 舊版客戶端（相容期） |
| 閱讀器資料（allowlist） | IndexedDB 閱讀器資料庫 | 不同步 | JSON 備份 | 本機 |
| 新聞快取 `news:*` | IndexedDB 閱讀器資料庫 | 不同步 | 不包含、不覆蓋 | 本機 |
| 還原控制 S1 | `zv-control` | 不同步 | 不包含 | 本機 |
| 還原提示 S2 | localStorage `zv_restore_hint` | 不同步 | 不包含 | 本機 |
| 還原 stg／rp | `zv-restore-stg-*`、`zv-restore-rp-*`（含 `__zv_meta`） | 不同步 | 不包含 | 本機 |
| OAuth state | Redis `oauth:st:*` | — | — | 伺服器 |
| Gemini 額度 | Redis `q:*` | — | — | 伺服器 |

## 12. 共用規則

### 12.1 Canonical serialization（沿用 R3.3 §12.1）

沿用，不變。補充：`opsSha256`、manifest、`stateDigest` 皆使用此規則。

### 12.2 歷史版本（沿用）

沿用。

## 13. 同步流程與錯誤處理（沿用 R3.3 §13）

沿用。補充：等待依賴的操作數量必須顯示於 UI（§5.4）。

## 14. 測試

### 14.1 Gemini（沿用 R3.3 §14.1，Retry-After 修訂）

| 編號 | 測試 | 通過標準 |
|---|---|---|
| T-G1 至 T-G10 | 沿用 R3.3 | 沿用 |
| T-RA-01 | 只超過每分鐘額度 | Retry-After 等於到下一分鐘邊界的秒數，1 至 60 |
| T-RA-02 | 不同實例的時鐘偏差 | 記錄偏差，Retry-After 與實際重置相差不超過 1 秒【待實測】 |
| T-RA-03 | 只超過每日額度 | Retry-After 等於到下一個 Asia/Taipei 午夜的秒數，1 至 86400 |
| T-RA-04 | 同時超過每分鐘與每日 | Retry-After 為兩者重置時間的最大值（即每日），**不得被截斷為 60** |
| T-RA-05 | 超限請求 | 任何計數器都不遞增（Lua 原子檢查） |
| T-RA-06 | 每分鐘超限但每日未超限，再次請求於同分鐘內 | 仍為 429，計數不變 |
| T-BODY-01 至 05 | 沿用 R3.3 | 沿用 |

### 14.2 OAuth 與 session

| 編號 | 測試 | 通過標準 |
|---|---|---|
| T-O1 至 T-O24 | 沿用 R3.3 §14.2 | 沿用 |
| T-O25 | `error=access_denied`，state 與 Cookie 相符 | 消耗 state，清除 Cookie，導向錯誤頁，無 token 交換 |
| T-O26 | `error` 存在，state 缺失 | 不消耗任何 Redis 記錄；清除 Cookie |
| T-O27 | `error` 值不在允許清單 | 視為 `unknown_error`；日誌不含原值 |
| T-O28 | `error` 回呼重放 | 第二次 state 不存在，導向錯誤頁 |

### 14.3 SSRF（登錄表驅動）

見 §6 的 IP 規則。

| 編號 | 測試 | 通過標準 |
|---|---|---|
| T-S1 至 T-S9 | 沿用 R3.3 | 沿用 |
| T-S10 | `::ffff:10.0.0.1`（IPv4 映射） | 拒絕（整段 `::ffff:0:0/96` 拒絕，見 A-24） |
| T-S11 | `64:ff9b::8.8.8.8` | 拒絕 |
| T-S12 | 文件位址（192.0.2.1、198.51.100.1、203.0.113.1、2001:db8::1） | 拒絕 |
| T-S13 | 2002::/16、2001::/23 | 拒絕 |
| T-S14 | **登錄表覆蓋測試**：對 §6.2 每一列，取其位址範圍的第一個與最後一個位址 | 全部拒絕 |
| T-S15 | 登錄表覆蓋測試：IPv4 的 `/0` 以外的所有公開單播範例（如 8.8.8.8、1.1.1.1）於分類器中 | 允許（正向對照）【待實測：分類器不做實際連線】 |
| T-S16 | 不屬於 `2000::/3` 的 IPv6（如 `::/96`、`fc00::/7`、`fec0::/10`、`5f00::/16`） | 拒絕 |
| T-S17 | 含 zone ID 的 IPv6（`fe80::1%eth0`） | 拒絕 |
| T-S18 | 非標準 IPv4 表示（`0x7f.1`、`2130706433`） | 拒絕（只接受 `net.isIP` 規範形式） |
| T-S19 | 連線前解析結果為公開，連線後 `remoteAddress` 為私網（模擬 rebinding） | 拒絕，不回應 |
| T-S20 | 登錄表快照日期過舊（超過 Q-14 的更新週期） | 測試失敗，要求重新擷取 |
| T-S21 | 登錄表快照缺列（刪除一列） | 覆蓋測試失敗 |

### 14.4 操作排序與單字同步

| 編號 | 測試 | 通過標準 |
|---|---|---|
| T-ORD-01 | 裝置 A 時鐘快 2 小時、B 正常，B 較晚編輯 | B 勝（與時鐘無關） |
| T-ORD-02 | 裝置 A 時鐘慢 2 小時，A 較晚編輯 | A 勝 |
| T-ORD-03 | 因果鏈 A → B → C（C 看過 B） | C 勝，不論時鐘 |
| T-ORD-04 | 併發 A、B（互不知道）lc 相同 | 以 deviceId 字典序決定，結果一致，記錄衝突 |
| T-ORD-05 | 因果交付：C 收到 B 但未收到 B 依賴的 A | B 不參與折疊，UI 顯示等待數 |
| T-ORD-06 | 依賴 A 之後到達 | B 納入折疊，結果與一次全部到達一致 |
| T-ORD-07 | 同一 `(deviceId, deviceSeq)` 在兩檔案內容不同 | 完整性錯誤，隔離，不使用 |
| T-ORD-08 | 裝置 `device_state` 回復至舊值，雲端已有更高 seq | 輪替身分，不重用 seq |
| T-OPS-01 | §7.1 情境於方案 B | w1 保留，折疊包含 w1 與 w2（R3.3 §7.5） |
| T-OPS-02 | 同一操作檔重複上傳 | `opId` 去重，結果相同 |
| T-OPS-03 | 上傳回應遺失後重試 | 不產生內容不同的檔案 |
| T-OPS-04 | 併發編輯同一單字，無刪除 | LWW（ver），結果一致，衝突可由操作推導 |
| T-OPS-05 | 折疊的確定性：100 種隨機讀取順序 | 結果相同 |
| T-OPS-06 | 併發刪除與編輯 | delete-wins，結果一致，衝突可推導 |
| T-OPS-07 | 舊版 `zenvocab.json` 在相容期被舊客戶端改寫 | 以 `import` 匯入；輸給新版操作；不遺失既有新版操作 |
| T-OPS-08 | 初始快照重複匯入 | 結果相同 |
| T-OPS-09 | 快照與操作檔不符 | 以操作檔為準 |
| T-OPS-10 | 因果回復：B 刪除後，C 同步後重新新增同字 | 新增生效（因果較晚） |
| T-OPS-11 | 陳舊裝置 C（未見 A 的刪除）編輯同字，與 A 的刪除併發 | delete-wins（A-21 預設） |
| T-D12 | 方案 A 負向測試 | 必須失敗（w1 遺失）；通過即代表方案 A 不可採用 |
| T-SYNC-09 | 方案 A' 條件式更新（僅 Q-10 確認後） | 第二個寫入 412，重新合併後無遺失 |
| T-D1 | 舊格式（陣列）讀取 | 正確匯入為 `import` |
| T-D3 | 雲端空檔案 | 不視為刪除全部 |
| T-D6 | A 刪除，B 離線後編輯舊版本 | 依 delete-wins 與 vv，結果一致 |
| T-D9 | 同步中斷網路 | 本機不變，下次成功 |
| T-D10 | refresh token 失效 | 提示重新連接，本機保留 |
| T-D11 | 時鐘快 2 小時 | 不影響結果（ver 不使用時鐘） |
| T-R19 | 分片 `shardSeq` 與操作 `deviceSeq` 獨立遞增 | 兩者互不影響 |

### 14.5 review_logs（沿用 R3.3 §14.5）

沿用 T-R1 至 T-R18，不變。

### 14.6 每日新字

沿用 T-L1 至 T-L17、T-CANON-01 至 T-CANON-04。新增：

| 編號 | 測試 | 通過標準 |
|---|---|---|
| T-L18 | 上限以 `settings` 操作同步，兩個併發上限修改 | 以 ver 決定，結果一致（不使用 `updatedAt`） |

### 14.7 集合驗證與 manifest（沿用）

沿用 T-SUM-01 至 T-SUM-06、T-MAN-01 至 T-MAN-03。

### 14.8 控制狀態（P0-2）

| 編號 | 測試（故障注入） | 通過標準 |
|---|---|---|
| T-CTRL-01 | staging 中刪除 S1 | D16／D17 判定；正式資料不變 |
| T-CTRL-02 | staging 中 S1 寫入無效 JSON | UNKNOWN；以 S2 與 S3、S4 判定；正式資料不變 |
| T-CTRL-03 | switching 中（第 1 批後）S1 不可開啟 | D7 或 D8，前滾；結果 `done` 或 `rolling-back` |
| T-CTRL-04 | switching 中 S1 被回復為 `idle` | 由 S2 的 `transitionNo` 較大者判定為 switching；前滾 |
| T-CTRL-05 | switching 中刪除 stg | D9 或 D10；若 live `=rp` 回 `idle`，否則 `needs-manual` |
| T-CTRL-06 | switching 中刪除 rp | D10；若 live `=stg`（切換完成）則 `done`，否則 `needs-manual` |
| T-CTRL-07 | verifying 中 S1 損毀 | D11 或 D12 |
| T-CTRL-08 | localStorage 清除、S1 可讀、state 為 switching | 以 S1 判定，並重寫 S2 |
| T-CTRL-09 | S1 可讀、S2 不存在、stg 未 sealed | D4 或 D9，正式資料不變 |
| T-CTRL-10 | S2 的 `transitionNo` 大於 S1 | 以 S2 為準（S1 的寫入遺失） |
| T-CTRL-11 | S2 寫入失敗（模擬配額） | 轉移中止，還原不開始 |
| T-CTRL-12 | `indexedDB.databases()` 不可用，S1 不可讀，S2 存在 | UNKNOWN |
| T-CTRL-13 | `indexedDB.databases()` 不可用，S1 與 S2 皆不可讀 | UNKNOWN（fail-closed） |
| T-CTRL-14 | orphan stg 存在，S1 為 idle | D3 → UNKNOWN → 自描述；不直接刪除 |
| T-CTRL-15 | rolling-back 中 S1 損毀，rp sealed | D13，回滾後 `rolled-back` |
| T-CTRL-16 | `needs-manual` 狀態下重啟 | 維持鎖定，不載入閱讀器資料 |
| T-CTRL-17 | 兩分頁同時啟動，皆判定 UNKNOWN | 只有一個執行判定（Web Lock） |
| T-CTRL-18 | 同一 `restoreId` 的 stg 與 rp 的 `__zv_meta` 不一致（人為改寫） | 拒絕，`needs-manual` |
| T-CTRL-19 | `__zv_meta` 的 `sealed` 為 false，但資料已寫完 | 視為未 sealed，不使用該 stg 前滾 |

### 14.9 合併匯入（P1-1）

| 編號 | 測試 | 通過標準 |
|---|---|---|
| T-MRG-01 | merge 中（rp 完成後）崩潰 | 重啟後依 D15 判定；live 不變 |
| T-MRG-02 | merge stage 中崩潰 | 刪除 stg，回 `idle` |
| T-MRG-03 | merge switch 中崩潰（第 N 批） | 以 stg 前滾；結果 `done` |
| T-MRG-04 | 同檔匯入兩次 | 結果相同，狀態機完整經過 |
| T-MRG-05 | 回滾失敗 3 次 | `needs-manual`，rp 保留 |
| T-MRG-06 | S1 損毀於 merging | UNKNOWN，以 S2 與 S3、S4 判定 |
| T-MRG-07 | 合併後 `news:*` 不變 | 通過 |
| T-MRG-08 | 相同 id、不同內容（A-22 預設「只新增」） | 保留 live 版本；匯入版本被忽略；計數正確 |
| T-MRG-09 | `stats` 合併（待查後） | 依確定的語意 |

### 14.10 JSON 備份與閱讀器資料還原（沿用 R3.3 §14.8）

沿用 T-B1 至 T-B27。

### 14.11 iOS／PWA 故障注入（新增）

見 §10.12 的 F-IOS-01 至 F-IOS-14。

### 14.12 P0 測試清單（R3.4）

T-G1、T-G3、T-G5、T-G6、T-G8、T-RA-04、T-RA-05、T-O4、T-O7、T-O8、T-O9、T-O11、T-O12、T-O17、T-O18、T-O20、T-O21、T-O25、T-S1 至 T-S4、T-S10、T-S11、T-S14、T-S19、T-ORD-01、T-ORD-03、T-ORD-04、T-ORD-05、T-ORD-07、T-ORD-08、T-OPS-01、T-OPS-02、T-OPS-05、T-OPS-06、T-OPS-07、T-OPS-10、T-OPS-11、T-D12（負向）、T-R2、T-R3、T-R7、T-R12、T-L1、T-L2、T-L6、T-L9、T-B1、T-B3、T-B4、T-B5、T-B12、T-B13、T-B20、T-B21、T-B23、T-CTRL-01、T-CTRL-03、T-CTRL-05、T-CTRL-10、T-CTRL-13、T-MRG-01、T-MRG-03、T-MRG-06。

## 15. 工作拆分與依賴（修訂 R3.3 §15）

### 15.1 依賴關係

P1-A（只讀盤點、模擬工具、故障注入工具、假資料）

→ P1-B（測試用 OAuth 用戶端，需 A-01）

→ P1-C（ID Token、state／nonce、error 回呼、Redis；依賴 A-02、A-16）

→ P1-D（Gemini；依賴 AD-07）

→ P1-E（SSRF；依賴 P1-C；登錄表快照需 Q-14 重新確認）

P1-A → **P1-F（操作模型：deviceId、deviceSeq、Lamport、vv、因果交付、折疊；依賴 A-11）** → P1-G（review_logs 分片；依賴 P1-F 的身分與 shardSeq）→ P1-H（每日計數與 settings；依賴 P1-G）

P1-F → P1-K（Hard 評分）

P1-I（JSON 匯出）→ P1-J（還原與合併，含 UNKNOWN 與狀態機；依賴 P1-I）

P1-L（建置設定）可隨時。

**阻止條件**
- A-11 未核准：P1-F **不得**實作同步寫入。
- 方案 A：**阻止**。
- A-29（遷移同字合併）未決：P1-F 的遷移模組**阻止**。
- A-22（合併政策）未決：P1-J 的 merge 模組**阻止**。
- Q-14 未重新確認：P1-E 的登錄表快照**阻止**。

### 15.2 工作項目

| 編號 | 工作 | 難度 | 依賴 | 需核准 | 狀態 |
|---|---|---|---|---|---|
| P1-A | 只讀盤點、模擬工具（含多裝置、故障注入）、假資料 | 中 | 無 | 否 | 可開始（設計與測試） |
| P1-B | 測試用 OAuth 用戶端 | 中 | P1-A | A-01 | 待核准 |
| P1-C | ID Token、state、error 回呼、Redis | 中高 | P1-B、A-02、A-16 | A-16 | 阻止 |
| P1-D | Gemini 防護、Retry-After、大小上限 | 中 | P1-C、AD-07 | A-02、A-03 | 阻止 |
| P1-E | SSRF 登錄表驅動 | 高 | P1-C、Q-14 | 否 | 阻止（Q-14） |
| P1-F | 操作模型（deviceId、deviceSeq、Lamport、vv、因果交付、折疊）、遷移 | 高 | P1-A、A-11、A-29 | A-11、A-15、A-29 | **阻止實作方案 A；其餘待核准** |
| P1-G | review_logs 分片（`shardSeq`） | 高 | P1-F | 否 | 待 P1-F |
| P1-H | 每日計數與 settings 操作 | 中 | P1-G | A-09 | 待 P1-G |
| P1-I | JSON 匯出 | 中 | 無 | A-06 | 可設計 |
| P1-J | 還原與合併（S1–S4、UNKNOWN、狀態機） | 高 | P1-I | A-05、A-10、A-18、A-22 | 待 P1-I |
| P1-K | Hard 評分 | 低 | P1-F | 否 | 待 P1-F |
| P1-L | `.gitignore`、版本固定 | 低 | 無 | 否 | 可隨時 |

## 16. 其他修正（六項檢查）

每一項包含：原問題、風險情境、修正規則、測試、未確認假設、影響。

### 16.1 操作唯一 ID（冪等）

- **原問題**：R3.3 的操作檔以檔名與內容雜湊判斷，沒有操作層級的唯一 ID。
- **風險情境**：同一操作被不同檔案重複收錄時，若內容略有不同（例如重新序列化），會被視為不同操作。
- **修正規則**：每個操作有 `opId`（UUIDv4），去重以 `opId` 為準（§7.E）。
- **測試**：T-OPS-02、T-ORD-07。
- **未確認假設**：無。
- **影響**：新增欄位，無既有資料。

### 16.2 deviceId 與 deviceSeq 的唯一性、重建與衝突

- **原問題**：R3.3 未定義 seq 的持久化與原子性，也未定義重建。
- **風險情境**：IndexedDB 回復舊快照時 seq 倒退；`deviceId` 被備份匯入時共用。
- **修正規則**：§7.B（同交易寫入、輪替身分、雲端最大 seq 檢查、不匯入 deviceId）。
- **測試**：T-ORD-08、T-B15。
- **未確認假設**：IndexedDB 回復舊快照的行為在 iOS 上【待實測】。
- **影響**：無既有資料。舊版客戶端不產生 deviceId。

### 16.3 OAuth error 回呼

- 見 §4.4。
- **影響**：無既有資料。

### 16.4 Retry-After 同時超限

- **原問題**：R3.3 §5.2 的「每分鐘超限不得超過 60 秒」與「取較大值」矛盾（E-6）。
- **風險情境**：同時超過每分鐘與每日額度時，若截斷為 60 秒，使用者會在 60 秒後重試，立即再次被每日額度拒絕。
- **修正規則**：Retry-After = 所有超限視窗重置時間的最大值；**不截斷**；超限時所有計數器都不遞增（AD-29）。
- **測試**：T-RA-04、T-RA-05、T-RA-06。
- **未確認假設**：多個 Vercel 實例的時鐘偏差【待實測 T-RA-02】。
- **影響**：無既有資料。HTTP 429 的 Retry-After 格式為秒數（delta-seconds）。【待查：RFC 9110 的格式要求】

### 16.5 合併匯入的狀態機與測試

- 見 §10.5 至 §10.7、§14.9。
- **影響**：預設只新增（A-22）；舊版客戶端不受影響。

### 16.6 iOS Safari／PWA 故障注入計畫

- 見 §10.12、§14.11。
- **影響**：無既有資料。

## 17. 文件路徑對照

| 內容 | repo 路徑 |
|---|---|
| 盤點 | `docs/planning/v5.1/inventory-2026-12-02.md` |
| R2、R3、R3.1、R3.2、R3.3 | `docs/planning/v5.1/spec-r2…r3.3-2026-12-02.md` |
| R3.4 | `docs/planning/v5.1/spec-r3.4-2026-12-02.md` |

專案文件（claude.ai「網頁程式」）僅同步至 R3.1 為止，R3.2 之後未同步。

## 18. 待查、待實測、待批

### 18.1 R3.3 的 A-01 至 A-20 逐項交代

| 編號 | 項目 | R3.4 狀態 | 位置 |
|---|---|---|---|
| A-01 | 測試用 OAuth 用戶端 | 待批，未變更 | §4.1 |
| A-02 | Upstash 免費方案條款 | 待查、待批；阻止 P1-C | §15.1 |
| A-03 | Gemini 免費方案條款 | 待查、待批 | §15.1 |
| A-04 | 正式版 OAuth 切換 | 待批，未變更 | §4.7 |
| A-05 | 還原回復點份數（建議 3） | 待批 | §10.5 |
| A-06 | 匯出提醒文字 | 待審核 | §10.9 |
| A-07 | 分片 2 MB | 待實測 | §8 |
| A-08 | 同步競態窗口 | 已被方案 B 取代，不再適用（R3.3 已註記） | §6A.2 |
| A-09 | 超限排程與歷史日上限 | 待批 | §9 |
| A-10 | JSON 匯入上限 100 MB | 待批、待實測 | §10.9 |
| A-11 | 單字同步採方案 B | **待批，核心決策** | §6、§7 |
| A-12 | 改用 Google 官方函式庫驗證 ID Token | 待批 | §4.5 |
| A-13 | 強制登出所有裝置 | 待批 | §4.7 |
| A-14 | 登出時撤銷 Google token | 待批、待查（Q-05） | §4.7 |
| A-15 | 舊版客戶端相容期與強制升級 | 待批；本版已明確其影響（§7.G） | §7.G |
| A-16 | OAuth 依賴 Redis | 待批 | §4.2、§15.1 |
| A-17 | 圖片上限，需 Vercel body 上限 | 待批、待查（Q-13） | §5 |
| A-18 | 還原範圍 allowlist | 待批 | §10.1 |
| A-19 | 匯出回復點（`needs-manual`） | 待批 | §10.4 |
| A-20 | 使用說明：併發衝突、清除前同步 | 待批；本版要求 UI 顯示衝突 | §7.K |

### 18.2 R3.4 新增待批

| 編號 | 項目 | 說明 |
|---|---|---|
| A-21 | 併發刪除與編輯的政策：delete-wins（預設）或 upsert-wins | §7.C、T-OPS-06、T-OPS-11 |
| A-22 | 合併匯入政策：預設只新增，或「較新 `updatedAt`」 | §10.7；後者依賴裝置時鐘 |
| A-23 | `stats` 的合併語意 | §10.7，需先確認結構【待查】 |
| A-24 | IPv4 映射位址（`::ffff:0:0/96`）整段拒絕，取代 R3.3 的「取出 IPv4 再檢查」 | §6、T-S10 |
| A-25 | 登錄表中「Globally Reachable = True」的特殊範圍（AS112、AMT、PCP／TURN anycast）是否仍拒絕 | 本版預設拒絕（保守） |
| A-26 | 是否允許 `zv_restore_hint` 使用 localStorage 作為第二線索 | §10.2 |
| A-27 | 「等待依賴」操作的 UI 顯示與逾時策略 | §5.4 |
| A-28 | 是否在遷移時保留 `updatedAt` 作為初始顯示 | §7.G |
| A-29 | 遷移時同字不同 id 的處理：合併為一筆，或保留兩筆 | §7.G，阻止 P1-F 遷移 |

### 18.3 待查（Q）

| 編號 | 項目 | 影響 |
|---|---|---|
| Q-01 | Drive `files.list` 名稱前綴查詢 | §7.I、§8 |
| Q-02 | `version`、`md5Checksum`、`createdTime` 語意 | §9.1 |
| Q-03 | appDataFolder 檔案的保留與 revisions | §7.K |
| Q-04 | Google JWKS 與官方函式庫 | §4.5 |
| Q-05 | Google token 撤銷端點 | §4.7 |
| Q-06 | Google PKCE 說明 | §4.2 |
| Q-07 | iOS Safari IndexedDB、Web Locks、storage estimate、`indexedDB.databases()` | §10.2、§10.12 |
| Q-08 | Upstash 與 Gemini 免費方案限制 | §15.1 |
| Q-09 | Vercel Preview 網域規則 | §4.1 |
| Q-10 | Drive 條件式更新 | §6A.3 |
| Q-11 | Drive 建立後的列舉一致性 | §7.I |
| Q-12 | Upstash Lua 與 EVAL | §4.2、§7.E |
| Q-13 | Vercel Functions 請求 body 上限 | §5、A-17 |
| Q-14 | **IANA 登錄表重新確認**：Last Updated 2025-10-09 為本次查證結果，需於實作前以 XML 版本重新擷取並比對；查證時的頁面內容由搜尋結果摘錄，非完整原檔 | §6、P1-E 阻止 |
| Q-15 | idb-keyval 6.2.1 預設資料庫與 store 名稱 | §3.3、§10.2 |
| Q-16 | RFC 9110 對 Retry-After 格式的要求 | §16.4 |
| Q-17 | `indexedDB.databases()` 在 iOS Safari 的支援 | §10.2 |
| Q-18 | Web Locks API 在 iOS Safari 的支援 | §10.12 |
| Q-19 | Google 錯誤回呼代碼完整清單 | §4.4 |
| Q-20 | Upstash 的 Lua 原子性與 `NX`、`EX` 語意 | §4.2 |
| Q-21 | `stats` 的結構與寫入方式（repo 原始碼） | A-23 |


### 18.4 本次未解決的技術問題

- vv 大小與裝置數的關係未實測（§5.5）。
- 因果交付下，依賴檔案若永久遺失，該依賴之後的所有操作都不參與折疊（§5.4）。這是可偵測但不可自動修復的情況。
- 舊版客戶端相容期內的編輯會輸給新版操作（§7.G）。
- 時鐘偏差仍影響每日新字的日期（§9.1）。
- `stats` 合併語意未確認（A-23）。
- iOS 的 storage 隔離、Web Locks、`indexedDB.databases()` 未實測（§10.12）。
- IANA 登錄表快照需於實作前重新確認（Q-14）。

## 19. 費用與免費方案

沿用 R3.3 §19。

## 20. R3.4 完成後的停止點

R3.4 為規格草案。本文件未修改程式碼、測試程式碼、設定檔，未變更 Production、Vercel、OAuth、Google Cloud、Upstash 或 Gemini 的任何設定。

本次修訂的核心結論：

- 現行程式沒有 `rev`、`updatedBy`、`deviceId`，R3.3 的排序規則是設計假設，不是現況。R3.4 以 Lamport 時鐘與因果資訊取代時鐘排序。
- 控制狀態失效時，系統進入 UNKNOWN 模式並 fail-closed，不載入可能不完整的正式資料。
- SSRF 的 IP 規則改以 IANA 登錄表為準，並附覆蓋測試。
- **本文件不代表使用者核准 A-11，也不代表核准任何 P1 實作。**

下一步：等待第四輪審查與使用者核准。在核准前，不得開始任何 P1 項目的實作。
