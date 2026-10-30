# Phase 5-16 專案清理紀錄

完成日期：2026-10-18。使用者已核准 A+B+C 清理範圍。

## Git 保護與封存

- 分支：`feature/foot-classifier-poc`。
- 清理前的 tracked、untracked 工作內容已存入 `stash@{0}`（`phase5-16 pre-cleanup checkpoint`），並重新套用回工作目錄；既有修改未覆蓋。
- Phase 5 證據、評估資料、原廠影片/影格與 `照片影片/` 已移到專案外 `C:\Users\user\Desktop\cleanroom-archive\phase5-evidence`。
- 封存前以 SHA-256 驗證來源與副本。321 個原始路徑映射為 303 個唯一封存檔案，18 個重複路徑列在外部 `file-index.json`，指向封存原件或保留的 runtime 原件。唯一封存資料共 54.87 MiB；專案內已移除 321 個原檔。
- 根目錄 `pass_001.jpg`、`ng_001.jpg` 經 SHA-256 證明與 `public/test-images/` 副本完全相同後移除；App 所需的 `public/test-images/` 保留。
- 歷史分析工具已改為讀寫外部封存路徑；預設為上述 Desktop 目錄，也可設定 `CLEANROOM_ARCHIVE_DIR` 指向 `phase5-evidence`。

## 清理前容量盤點

| 路徑 | 清理前 | 處置 |
|---|---:|---|
| `src/` | 0.42 MiB | KEEP |
| `public/` | 48.89 MiB | 保留模型、參考與測試圖片；重建忽略的 WASM 資產 |
| `scripts/` | 0.14 MiB | 保留建置、研究及樣本管理工具；研究輸出改存外部 |
| `tests/` | 0.03 MiB | KEEP |
| `android/` | 556.94 MiB | 保留 Android 原始工程；清除 build、Gradle 與 Capacitor 生成副本後重建 |
| `evaluation-data/` | 41.27 MiB | 已封存到專案外 |
| `reference-sources/` | 1.17 MiB | 已封存到專案外 |
| `照片影片/` | 13.74 MiB | 已封存到專案外 |
| `node_modules/` | 289.52 MiB | 清除後由 lockfile 重裝 |
| `dist/` | 115.32 MiB | 清除後重新建置 |
| `.vs/` | 13.73 MiB | 因目前開啟中的 Visual Studio 使用而保留；沒有強制關閉 IDE |
| `.git/` | 71.79 MiB | KEEP，含 Git 歷史與檢查點 |
| `.local-ssl/`、`.env.validation`、專題 DOCX、根目錄截圖 | — | REVIEW，保留 |

清理前專案目錄按盤點資料夾加總約 1.13 GiB；清理重建後實測約 697.56 MiB，減少約 455 MiB。封存與重複副本清理將約 56 MiB 證據/影片移出專案（外部封存約 54.98 MiB，含索引；不是全機淨節省）。重建輸出及快取曾約 975 MiB，清理後 build 重新產生必要輸出。`.vs` 未清除。

## KEEP 與 REVIEW

- 保留正式五項檢查、Pose/ROI、MobileNet/MediaPipe 模型、參考 manifest、v1/v2 分類頭、歷史/統計與 Android 原始碼。
- 保留 `public/test-images/`：既有檢查及歷史紀錄使用這些 URL。
- `.local-ssl/` 和 `.env.validation` 含本機設定/憑證用途，根目錄 DOCX 與截圖用途不明；均未移除。
- `.vs/` 屬可再生快取，但 Visual Studio 正在執行並持有它；關閉 IDE 後可自行清除。

## 外部樣本資料夾

唯一手動樣本目錄為 `C:\Users\user\Desktop\cleanroom-samples`，索引為 `samples-index.json`。掃描命令：`npm run samples:scan`；其他位置以 `CLEANROOM_SAMPLES_DIR` 指定。掃描記錄相對/原始路徑、大小、影像尺寸、SHA-256、重複路徑及失敗原因。未標記樣本預設 `UNVERIFIED`。開發審核頁 `http://localhost:5173/scripts/samples/review.html` 可用現有 Pose/ROI/檢查 pipeline 分析，並分開保存 AI 輸出與人工標籤/來源群組/使用權/資料切分。掃描會保留既有人工欄位；它不會訓練模型。

樣本不在 `public/`、`src/` 或 Android assets。Android App 離線執行不需讀取此資料夾。只有人工確認、具適當使用權且完成來源分組的資料才可供未來明確訓練流程挑選；本次沒有訓練或覆蓋 v1/v2。

## 本次驗收

- 清理前 Git stash checkpoint：完成；原工作目錄修改仍在。
- `npm ci`：成功，安裝 226 packages，npm audit 0 vulnerabilities。
- `npm test`：32/32 通過。
- `npm run build`：成功，Vite 正式建置成功。
- `npm run samples:scan`：成功；外部樣本目錄目前為空，索引為 0 筆。
- 掃描器煙霧測試：臨時放入 1 張圖片及 1 個相同內容副本，兩次掃描均去重為 1 筆；確認人工標籤重掃保留，完成後已還原空索引並移除測試檔。
- 外部影片/NG 影格按需恢復：`npm run predev` 成功，研究頁所需 3 張影片影格及 `ng_no_ppe.jpg` 可由封存索引恢復；只恢復必要素材，不複製整份研究資料夾。
- `npx cap sync android`：成功。
- `android\gradlew.bat -p android assembleDebug`（JDK 21）：成功；APK 已安裝到 Android 模擬器並啟動 `com.cleanroom.inspection`。
- 正式 `dist/` 與 Android assets 不含 `dev-evaluation` 或 `evaluation-data`；外部 `cleanroom-samples` 不在套件中。
- 清理後實測：`src` 0.42 MiB、`public` 48.80 MiB、`scripts` 0.12 MiB、`tests` 0.03 MiB、`android` 237.89 MiB、`node_modules` 274.86 MiB、`dist` 49.78 MiB、`.vs` 13.26 MiB、`.git` 71.81 MiB；整個工作目錄約 697.56 MiB。
- 保留媒體精確重複掃描：只發現 `public/test-images/vendor_person_01.jpg` 與 `public/reference/vendor_pass_front.jpg` 一組完全相同圖片；已移除前者，保留 runtime 原廠參考圖。根目錄 `pass_001.jpg`、`ng_001.jpg` 也以 SHA 驗證後移除，`public/test-images/` 原件保留。
- 瀏覽器審核頁的目錄選取及完整 AI 分析尚未完成端到端操作；掃描器、資料保持、來源按需恢復及建置已驗證。審核頁需使用支援 `showDirectoryPicker()` 的桌面 Chrome/Edge。
- `.vs`：保留，原因為 IDE 使用中。
