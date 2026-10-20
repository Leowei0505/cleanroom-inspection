# 給 GPT 的本專案資料來源說明

盤點日期：2026-10-19
專案：`C:\Users\user\Desktop\cleanroom-inspection`
分支：`feature/foot-classifier-poc`

## 使用本文件時的規則

- 這份文件說明目前可見的資料位置與專案內 AI 資源，不代表每張影像的人工標籤或授權已確認。
- 資料夾名稱只能作為「裝備類別」線索，不能據此推定 PASS、NG、訓練資格或來源授權。
- 新樣本預設 `UNVERIFIED`。AI 預測不可轉成人工標籤；沒有人體 Pose 的局部特寫應保留為局部樣本並標示需要專用分析，不可直接標成 NG。
- 不得因資料庫或檔名中出現 `pass`／`ng` 就當作該裝備的已確認標籤；需核對人工標註與標籤證據欄位。
- 專案內模型和測試素材與桌面外部原始樣本是不同資料來源。未經確認，不要將外部影像複製進 App、重新訓練模型或改正式判定器。

## 桌面樣本資料夾現況

預期類別資料夾在 Windows 桌面，掃描範圍應包含各資料夾中的所有子資料夾。影像副檔名以 `.jpg`、`.jpeg`、`.png`、`.webp`、`.bmp`、`.gif` 為目前掃描器支援範圍。

| 類別線索 | 預期路徑 | 盤點結果 |
| --- | --- | ---: |
| 無塵衣／服裝 | `C:\Users\user\Desktop\clothes` | 18 張 |
| 手套 | `C:\Users\user\Desktop\Gloves` | 23 張 |
| 無塵帽 | `C:\Users\user\Desktop\hat` | 20 張 |
| 口罩 | `C:\Users\user\Desktop\mask` | 未找到此資料夾 |
| 無塵鞋 | `C:\Users\user\Desktop\shoes` | 8 張 |
| **合計（已找到）** | 以上四個現存資料夾 | **69 張** |

本次盤點找到的四個類別資料夾目前沒有子資料夾。`mask` 目錄不在桌面，故目前找到的 69 張不含口罩照片；不要用其他資料夾的照片數補足。之後若 `mask` 資料夾位於其他位置，須先確認實際路徑再納入。

樣本索引位置為 `C:\Users\user\Desktop\cleanroom-samples\samples-index.json`。盤點時索引中有 0 筆樣本；尚未將上述四個目錄的 69 張影像寫入該索引。這是重要的現況：在桌面五個預期資料夾未全部存在時，應先檢查 `scripts/samples/location.mjs` 的路徑選擇結果，不能假定 `npm run samples:analyze` 已經分析了這 69 張。

## 專案內可追溯的影像與模型資源

### 原廠參考影像

`public/reference/` 目前包含：

- `vendor_pass_front.jpg`
- `vendor_pass_side.jpg`
- `vendor_pass_back.jpg`
- `vendor_pass_front.manifest.json`
- `vendor_pass_front.multiref.json`
- `vendor_pass_demo_regions.json`
- `vendor_pass_foot.patchbank.json`
- `vendor_pass_hand.patchbank.json`

原廠照片及相關標準影片曾由使用者確認為 PASS 參考。它們可用於參考或建立對照，但已作為參考資料使用的影格不能再充當獨立測試證據。模型輸出本身不是人工標籤。

### 專案測試圖片

`public/test-images/` 目前包含 `pass_001.jpg`、`ng_001.jpg` 與 `README.txt`。使用前需依 `README.txt` 和樣本索引核對每個檢查項目的人工標籤、標籤證據、用途及是否曾參與訓練／模型選擇。特別是 `pass_001` 的整體既有 PASS 標籤不等於嚴格鞋型評估中的鞋部標籤已驗證；鞋類資料不足時應保留 `UNVERIFIED`。

目前公開模型資源位於 `public/models/`：Pose Landmarker、MobileNetV3-Small ONNX 特徵抽取器、鞋類 Logistic v1/v2 權重。Phase 5-15 的正式預設鞋類方法維持 Max Cosine；v1/v2 是實驗比較方法，不因這份文件而更換或重訓。

`docs/` 內的 `vendor-reference-video.md`、`hand-patch-anomaly.md`、`mobilenetv3-small.md` 及各 Phase 報告是技術背景文件，不是原始影像標籤資料。若報告敘述與最新樣本索引或程式不一致，應以目前程式、索引、實際來源檔及人工標註紀錄核對。

## 分析與人工審核流程

- 指令：`npm run samples:scan` 建立／更新 SHA-256 去重索引；`npm run samples:analyze` 透過現有本機瀏覽器 AI 流程分析可用樣本；`npm run samples` 開啟人工審核頁；`npm run samples:export` 僅匯出符合人工標籤、權利和分組條件的資料清單。
- 索引的類別欄位 `equipmentCategory` 表示來源資料夾提供的裝備類別線索，不是 `labelEvidence`。人工標籤層包含 `CONFIRMED_PASS`、`CONFIRMED_NG`、`PROXY_PASS`、`UNVERIFIED`，新加入樣本應從 `UNVERIFIED` 開始。
- 完整人體照片若符合現有 Pose 條件，才可走目前整體五項檢查流程。局部特寫或不完整人體照片仍保留在索引中，供後續專用分析；無法使用全身 Pose 不表示穿戴 NG。
- 相同影片的影格、同一人物、鞋款或拍攝場次須按來源群組管理；不能把相鄰影格或同張照片左右腳當成獨立受測者。
- 只有人工確認標籤、訓練使用權為 `ALLOWED`、來源分組完整且指定資料切分的樣本，才符合核准資料匯出條件。匯出不會自動訓練或替換 App 模型。
- 原始樣本留在桌面外部資料夾；Android App 不讀取 `cleanroom-samples`，也不應將原始樣本加入 `public` 或 APK。

## 給後續 GPT 的任務提示

分析樣本前，先確認實際來源路徑、索引是否包含該檔、SHA-256、影像尺寸、人工標籤證據、來源群組、訓練使用權及既有訓練／測試用途。把「類別」「AI 預測」「人工標籤」分開報告。沒有足夠證據時回報 `UNVERIFIED` 或 `UNKNOWN`，不要推測標籤、門檻或模型準確率；不要依檔名、資料夾、顏色、背景替模型決策。
