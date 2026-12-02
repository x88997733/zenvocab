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
| **合計** | **75** | **75 通過、0 失敗** |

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

- `device_state` 遺失時：輪替為新 UUIDv4，deviceSeq 從 0 開始（新操作為 1、`vv = {}`）。
- 舊的未上傳操作（`ops_pending`）**不會**被當作新身分的操作：它們在同一交易中從 `ops_pending` 與 `ops_inbox` 移除，寫入 `ops_quarantine`（key 為 opId，附 reason `identity-rotated` 或 `foreign-pending`）。
- 隔離的操作不上傳、不合併、不由程式刪除。它們不在 applied 集合中，因此不會進入新操作的 `vv`。否則其他裝置永遠不會收到這些操作，新操作會一直等待。
- 已上傳的舊操作仍保留在 applied 集合中。
- 使用者可見的影響：未上傳舊操作所寫的單字，在本機不再顯示（資料仍保留於 `ops_quarantine`）。復原政策尚未決定。
- 重新開啟正常資料庫時，identity、deviceSeq、lc、pending、inbox 均不變（T-ID-07）。

## 限制與未驗證風險

1. **fake-indexeddb 不等於 Safari / iOS WebKit**。本測試不能證明 iOS 上的交易語意、配額、背景終止行為。
2. **單一程序內的命令佇列不等於跨分頁 Web Lock**。多分頁同時寫入未在此測試。
3. **fold 與因果假設**：測試基於原型的 fold 實作與 R3.5 §7.C 文字，尚未以獨立形式化模型驗證。
4. **雲端為記憶體替身**：未連接 Google Drive，未測試網路失敗、部分上傳、Drive 最終一致性與權限。
5. **Retry-After、OAuth、SSRF、Gemini、Upstash 均未在本原型中測試**，不在本次範圍。
6. **未檢驗 §21.3 的 IANA 特殊用途位址清單**（Q-14 仍未驗證）。
7. 通過測試不代表整體架構安全。
8. **隔離的操作可能其實已上傳**（上傳成功但 `markUploaded` 前崩潰）。本原型未實作 R3.5 §7.B 要求的「啟動時列舉雲端 `zenvocab.ops.{deviceId}.*` 取得最大 seq」檢查，因此無法區分。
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
