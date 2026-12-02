# src/sync — 同步核心（Phase 1，純邏輯）

對應 R3.5（v5.1 同步規格）。本階段只包含純函式核心，**尚未接入 App**：沒有 UI、沒有 Drive、沒有 IndexedDB、沒有行為變更。

| 檔案 | 內容 |
|---|---|
| `canon.js` | canonical JSON（§12.1）與同步的 SHA-256（純 JavaScript，不依賴 Node 或瀏覽器的 async crypto） |
| `ops.js` | 操作格式、deviceId／opId 規則、驗證、legacy 內容身分、§7.G.1 遷移刪除封鎖 |
| `core.js` | 因果（deviceSeq、vv、lc）、套用條件、fold（§7.C） |
| `files.js` | 操作檔與 import 檔的驗證：摘要、連續序號、內容衝突、import 檔名格式（`^zenvocab\.import\.[0-9a-f]{32}\.json$`）。以「列表（listing）」為輸入，不直接呼叫 Drive |

測試：`npm test`（`node --test`，不需要新增相依套件）。

測試支援 `test/support/memoryDrive.js` 只存在於測試，不會進入 App。

## Phase 2：IndexedDB 儲存（`storage/`）

| 檔案 | 內容 |
|---|---|
| `storage/db.js` | IndexedDB adapter。schema v3：`device_state`、`ops_inbox`、`ops_pending`、`ops_quarantine`、`meta`、`legacy_snapshot`。每次邏輯提交都在同一個 readwrite transaction 內完成；升級只新增 store，不改既有資料。 |
| `storage/replica.js` | 沿用 Sync Lab 已驗證的 replica：startup reconciliation、identity rotation、quarantine、fail-closed。寫入全部經過單一 transaction。 |
| `storage/migration.js` | localStorage → IndexedDB 的**只讀複製**。複製所有鍵，以內容摘要去重，複製後重新驗證，來源不變才標記完成。`readSourceStatus()` 只回報是否可切換讀取來源，本階段不切換。 |

`DeviceDb.open()` 的 blocked 行為：`onblocked` 會以 `DbBlockedError` 結束 Promise（只結束一次）。之後才成功的連線會立即關閉，不會阻擋後續的 schema 升級。測試以真實的阻擋連線模擬這個情境。`npm test` 使用 `--test-force-exit`，讓測試失敗時進程仍能結束。

測試以 `fake-indexeddb` 執行（dev 依賴），模擬 IDB 規格，**不等於 iOS Safari 實機驗證**。

## Phase 3：快照鏡像（snapshot mode）

| 檔案 | 內容 |
|---|---|
| `storage/locks.js` | Web Locks 包裝。沒有 `navigator.locks` 時直接 fail closed。 |
| `storage/mirror.js` | 每次 `saveEntries` 之後，把整份單字清單以快照寫入 IndexedDB `entries` store。寫入依序排隊，並在 `zenvocab-entries` 鎖內執行。失敗只記錄在 `status()`，不拋給 UI。`read()` 會驗證摘要。 |
| `src/utils/vocab.js` | `saveEntries` 在 localStorage 寫入成功後才呼叫 mirror，兩邊不會分歧。 |

行為：localStorage 仍是唯一的讀取來源，寫入行為不變；mirror 不寫、不刪 localStorage。第一次儲存時會執行一次 localStorage 複製遷移。Drive 同步仍是整檔覆寫，未改動。

Phase 3 尚未包含：切換讀取來源（須等資料確認完整）、把 mirror 狀態顯示在 UI、iOS Safari 上 Web Locks 的實機驗證、以及 Drive 與 op-log 的接線。

## Phase 4：資料完整性檢查（唯讀）

`storage/integrity.js` 的 `checkIntegrity(db, storage)` 比對 localStorage 的 `zen_vocab_v5` 與 IndexedDB 鏡像。
狀態依序為：`source-unreadable` > `corrupt` > `incomplete` > `diverged` > `consistent`。
遷移驗證呼叫 `migration.js` 的 `readSourceStatus`，檢查完成狀態、快照是否存在、結構（唯一的 `{key, value}` 字串陣列）、count、row.digest 與內容摘要。
- `incomplete`：遷移未完成（`migration-not-complete`），或快照遺失（`snapshot-missing`）。
- `source-unreadable`：無法解析的 app 清單（`app-list-not-an-array`），或 localStorage 讀取拋出例外（`storage-read-failed`）。讀取例外不會向呼叫端拋出。
- `corrupt`：結構損毀（`snapshot-malformed`）、count 不符、摘要不符，或鏡像摘要不符。
- 只有遷移驗證通過、且 localStorage 與鏡像一致時，才回報 `consistent` 與 `eligibleForSwitch: true`。
- 只讀：不呼叫 `db.commit`，也不寫 storage。已測試。
- `switchAllowed` 固定為 `false`。`eligibleForSwitch` 只表示「資料完整，之後可以考慮切換」，本階段不採取任何動作。
- 檢查前應先 `mirror.flush()`，否則尚在排隊的儲存會被報成 `diverged`。
- `diverged` 會附上 `onlyInSource`、`onlyInMirror`、`changed` 的 id 清單。

## Phase 5：讀取來源 adapter 與切換前檢查（未切換）

`storage/readSource.js` 的 `createReadSource({ db, storage, mirror, hasLocks })`：
- **正式來源仍是 localStorage。** `SWITCH_ENABLED = false`，`selectSource('indexeddb')` 會拋出 `read-source-switch-disabled`，來源維持不變。
- `readFormal()`：解析 `zen_vocab_v5`，失敗以資料形式回傳（`app-list-not-json`、`app-list-not-an-array`、`storage-read-failed`），不拋出。
- `preSwitchCheck()`：先 flush mirror，再列出阻擋項（`web-locks-unavailable`、`mirror-error`、`integrity-<status>`）。`allowed = criteriaMet && switchEnabled`，目前恆為 `false`。
- `reconcile()`：只在 localStorage 可讀、且鏡像為 `diverged` 或缺失時，重建 IDB 鏡像。**不寫 localStorage，不刪任何列。** `corrupt` 鏡像不會被自動覆寫，只回報，以保留證據。
  `repaired` 只有在寫入被嘗試、Web Locks 可用、鏡像狀態為 ok，且寫入後完整性結果為 `consistent` 時才為 `true`；`after` 永遠取自 `checkIntegrity`。
- `observe()`：唯讀，不拋出。回報切換狀態、鏡像狀態、遷移狀態與完整性結果。

`hasLocks` 預設為 `false`（fail-closed）：沒有明確提供 Web Locks 狀態時，`reconcile` 不會寫入鏡像，`preSwitchCheck` 會列出 `web-locks-unavailable`。

App 的 `loadEntries` 仍會合併所有歷史鍵，本階段沒有改動；`readFormal` 只讀 `zen_vocab_v5`，與完整性檢查的定義一致。

## Phase 6：同步狀態顯示（唯讀）

- `storage/appStatus.js`：`observeAppSync()` 開啟正式資料庫、呼叫 `observe()`，並一定關閉連線。依賴可注入。不寫入，不修復，不切換，**任何失敗路徑（含預設依賴初始化、localStorage 存取、mirror.status、db.close）都回傳 `integrity.status: 'check-failed'`，不 reject**。
- `ui/statusView.js`：純函式，把觀測結果轉成文字與語氣。`diverged` 顯示為「本機與鏡像資料尚未一致」，不承諾自動修復。
- `ui/SyncStatusPanel.jsx`：設定頁的唯讀面板，只有「重新檢查」按鈕。沒有修復或寫入的操作。
- `src/pages/SettingsPage.jsx`：只新增一行 import 與一行渲染。`App.jsx` 未修改。

## Phase 7：啟動時自動檢查（唯讀）

- `storage/startupCheck.js`：`createStartupCheck()` 每個實例只執行一次唯讀觀測，把結果記錄到 console 與內部狀態（`last()`），完成時通知 `subscribe()` 的訂閱者。面板訂閱並讀取 `last()`，因此不論面板或啟動檢查先完成，都會取得最終結果。
- `SyncStatusPanel` 的 `observe` 與 `startup` 參數預設為正式依賴，App 不需傳入。`panel.ui.test.js` 以 jsdom 實際渲染面板，用手動釋放的 Promise 重現「面板先完成、啟動檢查後完成」的順序，並檢查畫面文字。移除 `notify()` 會使該測試失敗。任何失敗都記為 `check-failed`，不拋出。每個實例各自持有結果，不共用。
- `src/main.jsx`：在 render 之後呼叫一次 `startupCheck.run()`。`App.jsx` 未修改。
- 狀態面板新增「啟動檢查」列，顯示最近一次啟動檢查的結果與時間；本次開啟尚未完成時顯示「本次開啟尚未完成」。

## Phase 2 尚未包含

- 多分頁互斥（R3.5 §10.4 的 Web Lock）：目前只有單一程序內的佇列。
- 遷移之後 localStorage 的新寫入：快照是時間點複本，切換讀取來源的階段必須處理。
- 正式 App 接線（`src/App.jsx`、Drive 讀寫）仍未變更。

## 尚未包含（後續階段）

- 接入 `src/App.jsx` 與 Drive 讀寫（`src/services/drive.js`）
- 真實 Google Drive、OAuth、iOS WebKit 的驗證

Phase 1 不替換任何既有功能；既有的整檔同步仍是唯一的運作路徑。
