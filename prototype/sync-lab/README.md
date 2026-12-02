# ZenVocab Sync Lab（隔離測試原型）

狀態：獨立測試原型。不屬於正式應用程式，不連接 Google Drive、OAuth、Upstash、Gemini 或 Production，不使用真實使用者資料，不修改 main、正式網站或 R3.5 規格。

對應規格：`docs/planning/v5.1/spec-r3.5-2026-12-02.md`（R3.5 §5、§6.2、§7.A–§7.G.1、§7.C、§7.E、§10、§21）。

## 目的

在真實 JavaScript 執行環境（Node 22 + `node:crypto` + `fake-indexeddb`）中，驗證 R3.5 操作日誌核心設計的可行性：
- 操作格式、SHA-256 身分、canonical 序列化
- deviceSeq / vv / lc 因果規則
- 任意投遞順序下的 fold 結果一致性
- 離線雙裝置與重新同步
- 去重、遷移（add-only）、§7.G.1 封鎖的遷移刪除
- IndexedDB 單一交易提交、失敗注入、重啟恢復

## 架構

| 檔案 | 責任 |
|---|---|
| `src/canon.js` | canonical JSON（鍵依 code point 排序、無空白）、`sha256Hex` |
| `src/ops.js` | 操作建立與驗證：真實裝置 op（UUIDv4）、legacy op（`legacy:` 身分）、opId 決定性推導、§7.G.1 遷移刪除封鎖 |
| `src/core.js` | 純函式核心：`newDevice`、`createLocal`、`receive`、`settle`、`computeV`、`dominates`、`fold`、`visibleWords`、`markUploaded` |
| `src/cloud.js` | 雲端替身：device 檔（contiguous seq）、import 檔（md5 命名）、`Cloud.put` 去重與碰撞偵測 |
| `src/store.js` | IndexedDB 封裝（`zv-device`，schema v2；stores：`device_state`、`ops_inbox`、`ops_pending`、`ops_quarantine`），單一 readwrite 交易，`abortAfter` 失敗注入 |
| `src/replica.js` | 持久化副本：開啟時修復 lc（只往上）；identity 遺失時輪替，舊的未上傳操作移入 `ops_quarantine` 並移出 applied 集合；`ops_pending` 只能包含目前 deviceId 的操作，外來操作同樣隔離；命令佇列序列化；commit 原子化 |

## 執行方式

```
cd prototype/sync-lab
npm install
npm test
```

測試框架為 Node 內建 `node:test`。`fake-indexeddb` 僅列於本原型的 devDependencies。

## 測試目錄與結果

執行環境：Node v22.23.4、npm 10.9.9。

| 檔案 | 測試數 | 結果 |
|---|---|---|
| `test/ops.test.js` | 21 | 全數通過 |
| `test/core.test.js` | 10 | 全數通過 |
| `test/fold.test.js` | 7 | 全數通過（含 120 種投遞順序排列測試） |
| `test/sync.test.js` | 7 | 全數通過 |
| `test/migration.test.js` | 6 | 全數通過 |
| `test/idb.test.js` | 11 | 全數通過 |
| `test/identity.test.js` | 13 | 全數通過（身分輪替與未上傳操作隔離） |
| `test/cloud-recovery.test.js` | 18 | 全數通過（雲端感知輪替 CR-01–CR-11；deviceId 唯一性 UU-01–UU-07） |
| `test/applied-and-uuid.test.js` | 17 | 全數通過（已套用操作雲端確認 AS-01–AS-10；本機 UUID 排除與隔離一致性 LU-01–LU-07） |
| `test/import-filename.test.js` | 8 | 全數通過（import 檔名格式 IF-01–IF-08） |
| **合計** | **118** | **118 通過、0 失敗** |

重點測試的輸入、預期與實際：

- **permutation determinism**：5 個操作（3 裝置、含刪除）的 120 種投遞順序 → 預期 fold 完全相同 → 實際 1 種結果。這個測試在開發中曾抓到兩個問題，已修正：測試端忘記依 wordId 排序 Map，以及 B 端未先收到 A 的前置操作。兩者都是測試撰寫錯誤，不是核心規則錯誤。
- **A→B→C 傳遞因果**：C 先收到 B 的操作 → 預期該操作停在 verified、不可見 → 實際符合；再收到 A → 預期兩者皆 applied → 實際符合。
- **交易中斷（abort after 1 / 2 writes）**：預期重啟後 device_state、ops_inbox、ops_pending 皆為空、記憶體不變 → 實際符合。
- **拆成兩個交易的負向對照**：預期 seq 已前進但 op 缺失（說明 §21.0A 單一交易的必要性） → 實際符合；隨後寫入被 fail-closed 拒絕。
- **遷移刪除**：預設（§7.G.1 封鎖）→ 預期 validator 拒絕 → 實際拒絕，理由含 "blocked"。

### 假設測試（非產品決策，需審查確認）

以下測試驗證的是原型內的假設行為，不代表 R3.5 已核准：

- `migration.test.js` 的「add-only 不會傳播舊版刪除」：這是**已知風險**測試，斷言風險確實存在，用來標記 §7.G.1 封鎖的必要性，並非期望行為。
- `idb.test.js` 的「invariant 違反時 fail-closed 拒絕寫入」：原型的假設，R3.5 規格未明定此行為。
- `idb.test.js` 的「device_state 遺失時輪替身分」與「lc 開啟時只往上修復」：依 R3.5 §7.B 的文字推導，但輪替後的 UX 與警告文字屬原型實作細節。

## 身分輪替與未上傳操作（R3.5 §7.B、§7.K）

啟動流程只在確認雲端狀態後才寫入。雲端為記憶體替身（`Cloud`），不連接真實 Drive。

**待處理 pending 操作的分類**（依 deviceId 分組，逐筆比對雲端 `view`）：

| 雲端狀態 | 判定 | 處理 |
|---|---|---|
| 雲端有相同 seq、相同 opId、相同 canonical 內容 | 已上傳（確認） | 移出 `ops_pending`，保留在 applied set，單字仍可見 |
| 雲端 max seq 可靠，且該筆 seq > max | 未上傳（確認） | 移入 `ops_quarantine`，移出 applied set，不上傳、不合併、不刪除 |
| 雲端有相同 seq 但內容不同 | 衝突 | **halt**，不覆寫 |
| 雲端 listing 失敗或不完整 | 未知 | **halt** |
| 雲端檔案驗證失敗、檔名與內容不符、deviceId 不符 | 未知 | **halt** |
| 雲端序號不連續（gap） | 未知 | **halt** |
| 沒有提供 cloud | 無法判斷 | **halt**（`no-cloud`） |

`view()` 只有在所有檔案都通過驗證、序號 1..max 連續、且同一 seq 內容一致時才回報 reliable。

**halt 的效果**：不寫入任何 store（不寫 device_state、不移動 pending、不寫 quarantine）；副本為 fail-closed，`createOp` 會拋出 `halted: <reason>`；`recovery()` 回傳 reason 與 detail。之後雲端狀態恢復，重新開啟即可繼續（CR-04、CR-06）。

**新 deviceId 唯一性**（UU-01–UU-07）：
- 使用 `opts.newDeviceId`（測試注入）或 `randomUUID()` 產生候選 UUIDv4。
- 每個候選都會以 `cloud.listDeviceFiles(id)` 查詢。listing 不可靠 → halt（`uniqueness-unverified`），**不會**假設唯一。有任一檔案 → 視為已佔用，重新產生。
- 最多 `maxUuidAttempts`（預設 8）次；超過 → halt（`uniqueness-retry-exhausted`）。
- 只有 listing 可靠且為零檔案的候選會被採用，因此最後使用的 deviceId 在雲端查詢時已確認沒有操作檔。

**已知限制**：查詢與第一次上傳之間仍有競態（實務上 UUIDv4 碰撞機率極低，本原型不處理）。

**正常開啟**（device_state 存在、無外來 pending）：不查雲端，identity、deviceSeq、lc、pending、inbox、quarantine 均不變（T-ID-07）。

## 已套用操作的雲端確認（P0-1）

**能否識別本機原身分？不能可靠識別。** `device_state` 遺失後：
- `ops_inbox` 沒有來源標記。自己的操作與從雲端收到的他機操作，在結構上相同（都帶 deviceId）。
- `ops_pending` 只涵蓋尚未上傳的操作。已 markUploaded 的自身操作不在其中。
- 雲端保存所有裝置的操作檔，本身也無法指出哪個 deviceId 屬於本機。

因此本原型**不猜測身分**，改採不需識別身分的規則：
- rotation 前，對 inbox 中**每一筆**有 deviceId 的已套用操作，都要求雲端 `view(deviceId)` 可靠，且同 seq 的操作 opId 與 canonical 內容完全相同。
- 已套用的 legacy 操作，改以 `importView()` 的 opId 與內容比對。
- 任一筆無法確認 → halt（`applied-op-not-in-cloud`、`cloud-conflict` 或 `cloud-status-unknown`），不寫入任何 store。
- 不因無法確認而 quarantine 或刪除已套用操作。這類操作不會被設為新操作的因果依賴，因為整次啟動會停止。

**限制**：正常開啟（device_state 存在）不做此檢查，只在 rotation 路徑執行。

## 遷移匯入檔名驗證（R3.5 §7.A）

`zenvocab.import.` 前綴的檔案必須符合 `^zenvocab\.import\.[0-9a-f]{32}\.json$`。格式錯誤的檔名會使 `importView()` 回傳 `reliable: false`，而不是被靜默忽略。rotation 每次都會檢查 import 檔案，即使沒有已套用的 legacy 操作，因此格式錯誤的檔案會使 rotation halt，且不寫入任何 IndexedDB store。

檔名只驗證格式，不驗證 md5 與 Drive 檔案的 `md5Checksum` 是否相符，也不從 import ops 推導原始檔案的 md5（兩者不是同一項資料）。

## 本機 UUID 排除（P0-2）

新候選 UUIDv4 在雲端查詢前，先與本機所有記錄中的 deviceId 比對：inbox 操作、ops_pending、ops_quarantine。命中即計為 `localCollisions`，不查雲端，直接換下一個候選。之後才查雲端（`listDeviceFiles`）。

已隔離的 deviceId 也會被排除，因此後續輪替不會重用它（LU-06）。

隔離後，`pendingOps()`、`ops_pending`、`ops_inbox` 都不包含隔離操作，僅 `ops_quarantine` 保留（LU-04、LU-05）。

## 限制與未驗證風險

1. **fake-indexeddb 不等於 Safari / iOS WebKit**。本測試不能證明 iOS 上的交易語意、配額、背景終止行為。
2. **單一程序內的命令佇列不等於跨分頁 Web Lock**。多分頁同時寫入未在此測試。
3. **fold 與因果假設**：測試基於原型的 fold 實作與 R3.5 §7.C 文字，尚未以獨立形式化模型驗證。
4. **雲端為記憶體替身**：未連接 Google Drive，未測試網路失敗、部分上傳、Drive 最終一致性與權限。
5. **Retry-After、OAuth、SSRF、Gemini、Upstash 均未在本原型中測試**，不在本次範圍。
6. **未檢驗 §21.3 的 IANA 特殊用途位址清單**（Q-14 仍未驗證）。
7. 通過測試不代表整體架構安全。
8. **雲端確認僅適用於 rotation 路徑**（P0-1 的已套用操作檢查不在正常開啟執行）。正常開啟時，若已 markUploaded 的本機操作在雲端被刪除，不會被偵測。正常開啟（device_state 存在）且 pending 為本裝置操作時，不查雲端；若「上傳成功但 `markUploaded` 前崩潰」發生在這條路徑，pending 會保留到下一次上傳（同名同內容檔案會被去重），但本原型不會自動標記為已上傳。
8b. **無法可靠識別本機原身分**：inbox 無來源標記，`device_state` 遺失後只能以「每筆已套用操作都須在雲端確認」的方式處理。若雲端的某筆操作被刪除或損毀，輪替會 halt，直到雲端修復或由人工決策。建議的根本解法是持久化身分歷史（需要 R3.5 修改，本次未做）。
8c. 候選 UUID 在本機查詢與第一次上傳之間仍有競態（UUIDv4 機率極低，未處理）。
9. 隔離的單字在本機消失，但尚無復原 UI 或復原政策（需審查決定）。

## iOS 真機測試計畫（待辦，本次未執行）

- 在 iOS Safari（實機，非模擬器）與 iOS 版 PWA 中，分別執行：
  1. 建立 device_state、ops_inbox、ops_pending 並以 `tx.abort()` 注入失敗，重新整理後檢查資料一致性。
  2. 在寫入中途切換至背景，檢查交易是否完整提交或完整回滾。
  3. 雙分頁同時寫入，檢查序列化行為。
  4. 儲存空間接近配額時的錯誤路徑。
- 記錄每項的輸入、預期、實際結果與裝置型號、iOS 版本。
- 此計畫需由使用者核准後才能執行。

## 本次未做的事

- 未整合至正式應用程式，未部署，未合併至 main。
- 未核准 A-11、A-15、A-21、A-29、A-33、A-34。
- 未啟動 P1-F。
- 未修改 R3.5 規格文件。
