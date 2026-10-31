# 無塵衣穿戴檢查系統｜GPT 專案資料來源

> 用途：提供給 GPT 作為本專案的背景資料。這份文件記錄目前程式、模型資產和使用者確認的檢查規則；程式實際行為與本文件或舊文件不一致時，應先指出差異，再以目前程式碼為準。

## 1. 專案基本資料

- 專案名稱：無塵衣穿戴檢查系統（Cleanroom Inspection）
- 本機專案目錄：`C:\Users\user\Desktop\cleanroom-inspection`
- 本文件盤點日期：2026-10-30
- 盤點 Git 分支：`feature/foot-classifier-poc`
- 盤點時最新提交：`06ddbce`（`Add camera countdown and multi-person guidance`）
- Android application ID：`com.cleanroom.inspection`
- App 顯示名稱：`Cleanroom Inspection`
- 專案用途：拍攝或選取一張人員照片，檢查五項無塵室穿戴：無塵帽、口罩、無塵衣、手套、無塵鞋；將結果保存並供歷史紀錄和統計查看。

這是輔助檢查工具。模型判斷不等於人工標註、稽核結論或已完成現場驗證的保證；討論準確率時，必須引用有標籤證據且與訓練資料分離的驗證資料，不能只看模型分數或單張示範照片。

## 2. 技術與執行環境

- 前端：Vue 3、JavaScript、Vite、Vue Router。
- AI 推論：瀏覽器／裝置端 ONNX Runtime Web、MediaPipe Tasks Vision；模型由 `public/models/` 隨 App 靜態提供。
- 手機／平板：Capacitor 7 Android；Web 版本使用 Capacitor SQLite 的 `jeep-sqlite` 儲存。
- 資料：檢查紀錄存在本機 SQLite。盤點的主要流程沒有顯示雲端 API 作為判定或資料庫的必要依賴；不要把本機紀錄說成已自動同步到雲端。
- App 入口：`src/main.js`；路由：`src/router/index.js`。
- 主要畫面：`src/views/InspectionView.vue`（拍照、選照片、人物定位、穿戴檢查）、`StatisticsView.vue`、`HistoryView.vue`、`HistoryDetailView.vue`、`SettingsView.vue`。
- Capacitor 網頁輸出目錄：`dist/`。

常用指令：

```text
npm install
npm run dev
npm test
npm run build
npx cap sync android
```

Android 驗證版建置另有 `npm run build:android:validation`。執行完整 Android 打包需符合本機 Java／Android SDK 環境。版本號目前在 `package.json` 為 `0.1.0`；Android Gradle 設定為 `versionCode 1`、`versionName "1.0"`。

## 3. 一次檢查的資料流程

1. 操作者啟動相機或使用「選擇照片」。相機拍攝按鈕有 5 秒倒數。
2. 人物定位流程用本機 YOLO person 模型找人物，用 MediaPipe Pose 取得人體關鍵點並建立部位 ROI。
3. 相機預覽以約每秒一次的間隔執行 YOLO 人數檢查；畫面有多人時提示重新拍攝。正式照片分析要求人物偵測數量為一，並將人框與 Pose 結果配對。
4. 系統依頭部、口罩、衣服、左右手、左右腳 ROI 分別執行對應分析。
5. 五個檢查項目合併成整體結果，並把結果、ROI／診斷 metadata 等存入本機 SQLite。
6. 歷史與統計畫面讀取本機檢查紀錄。

Pose 使用 MediaPipe `PoseLandmarker`，設定最多一個 Pose，Pose 模型檔為 `pose_landmarker_lite.task`。YOLO person 模型只負責人物偵測／定位，不是穿戴分類器。可用的關鍵點和 ROI 對照見 `src/services/ai/poseService.js`、`src/services/ai/roi*.js`、`src/views/InspectionView.vue`。

「YOLO＋Pose 實驗模式」是定位與 PPE 空間融合的實驗開關，預設關閉；不能把該實驗框線當成正式 PPE 合格判定。`src/config/yoloPoseExperiment.js`、`src/services/ai/ppePoseFusionService.js` 說明實驗模式。開發工具中的手動模擬／ROI 比較也不會自動代表正式 AI 結果。

## 4. 五個正式檢查項目與使用者確認規則

以下「使用者規則」來自本專案對話中使用者明確確認的需求；「程式現況」是本次盤點讀到的程式。兩者若有落差，GPT 必須標明，不能把規則意圖寫成已完全實作。

### 無塵帽／頭套

- 使用者規則：只接受無塵帽／頭罩；一般帽不合格。鬢角可露出，其他頭髮露出算 NG。
- 程式現況：以 YOLO 選定人物的頭部範圍裁切，取 MobileNetV3 特徵，再以 KNN／相似案例投票判 PASS 或 NG；模型版本 `headwear-knn-v1`。模型或頭部區域無法取得時，服務目前會把該情況轉成 NG（有理由文字），而不是回傳 UNKNOWN。
- 來源：`src/services/ai/headwearClassifierService.js`、`public/models/headwear-knn-v1.json`。

### 口罩鼻部遮覆

- 使用者規則：檢查口罩是否確實遮住鼻部；鼻部外露算 NG。
- 程式現況：MobileNetV3 特徵加線性分類頭，模型 `mask-nose-coverage-lr-poc-v2`；會計算鼻部遮覆 PASS／NG。分類器缺少 ROI、模型載入失敗或分數落在拒判帶時，內部仍可能回傳 `UNKNOWN`。
- 來源：`src/services/ai/maskNoseCoverageClassifier.js`、`public/models/mask-nose-coverage-linear-poc-v2.json`。

### 無塵衣

- 使用者規則：連身式、兩件式都可 PASS；兩件式只檢查無塵上衣，不要求檢查褲子。只接受白色無塵衣；領口需確實包住脖子；左右袖都要納入檢查。拉鍊／扣子不作為通過條件。
- 程式現況：使用 ResNet18 v2 衣物 ROI 分類；先估計連身式或兩件式，再選擇整件衣身或上衣 ROI，並檢查領口和左右袖。褲子與拉鍊／扣子在合併規則中標為不適用，不影響無塵衣結果。型態或 ROI 的分類處理仍須以模型輸出和程式為準。
- 來源：`src/services/ai/cleanroomGarmentClassifierService.js`、`src/services/ai/inspectionDecisionService.js`、`public/models/cleanroom-garment-resnet18-v2.onnx`。

### 手套

- 使用者規則：左右手分開檢查；露出手腕皮膚可以接受；看得到裸露掌指且未戴手套算 NG；若有效 ROI 顯示無塵衣袖遮住手、露膚比例低，即使 Pose／YOLO 沒找到手或手套也算 PASS。
- 程式現況：以左右手 ROI 結合可見皮膚比例、Pose 手指／手腕線索、YOLO PPE 偵測與 MobileNet 手部原型相似度判斷。原型模型為 `glove-hand-prototypes-v10`，包含 `GLOVED`、裸手與 `SLEEVE_HIDDEN` 等外觀證據類別。依廠商最新規則，有效 ROI 顯示袖子遮手且露膚低時，即使 Pose／YOLO 沒找到手或手套也 PASS；看得到裸露掌指仍 NG，ROI 無法建立則依二分規則列 NG。
- 注意：這是多種證據的融合規則；不可只憑畫面上有一個框，就說模型已找到手套或通過。模型輸出分數也不是人工標籤。
- 來源：`src/services/ai/gloveClassifierService.js`、`src/services/ai/inspectionDecisionService.js`、`public/models/glove-hand-prototypes-v10.json`。

### 無塵鞋

- 使用者規則：左右腳分開檢查；接受核准的無塵鞋與鞋套；一般鞋（包含容易誤判的白鞋）不應因顏色而 PASS；無法確認也依需求當 NG。
- 程式現況：預設方法為直接分類 Pose 左右腳 ROI 的 ResNet18 v5 (`pose-foot-roi-resnet18-v5`)，PASS 機率門檻為 `0.97`，其餘列 NG。新增使用者確認的「黑鞋＋藍色鞋套」左右腳 PASS 樣本；黑色一般鞋（無鞋套）仍維持 NG。訓練加入色相、飽和度、亮度及對比增強，但樣本鞋型有限，不能保證所有未見過的鞋型都能判對。YOLO 鞋類與其他分類方法仍保留作為實驗／比較選項。
- 來源：`src/config/footDecisionMethod.js`、`src/services/ai/footwearRoiClassifierService.js`、`src/services/ai/footwearRoiClassifierMath.js`、`src/services/ai/cleanroomShoeYoloService.js`。

### 整體 PASS／NG 與 UNKNOWN 差異（需優先留意）

- 五個項目都 PASS，整體才 PASS；任何項目 NG，整體 NG。
- **目前程式合併器仍支援 `UNKNOWN`**：沒有 NG、但至少一項 UNKNOWN 時，整體仍會是 UNKNOWN。資料庫相容層也保留 UNKNOWN 狀態。
- 使用者曾要求對外只顯示 PASS／NG，並將無法判定視為 NG；但目前程式中口罩與其他部分分析流程仍可產生 UNKNOWN。因此 GPT 不可聲稱全系統已完全沒有「無法判定」。需區分服務內部結果、整體檢查畫面、統計顯示與資料庫既有紀錄。
- 統計畫面目前把「不是 PASS」的整體紀錄算作 NG，NG 項目統計也把非 PASS 的項目計入未通過。因此統計可只呈現 PASS／NG，但不代表分類器或檢查畫面內部已移除 UNKNOWN。
- 來源：`src/services/ai/inspectionDecisionService.js`、`src/services/inspectionPersistenceGuard.js`、`src/utils/inspectionStatistics.js`、`src/services/database.js`。

## 5. 歷史與統計功能

- 統計摘要提供總檢查數、PASS 數、NG 數、通過率、NG 項目統計、每日趨勢及最近 NG 紀錄。
- 統計預設顯示最近 7 天，並可切換 30 天或自訂日期區間。
- 歷史紀錄可依 PASS／NG 篩選，亦可用起訖日期查看日期範圍；歷史紀錄詳情路由為 `/history/:id`。
- 統計按日期範圍讀取 SQLite 紀錄；趨勢中的非 PASS 紀錄歸入 NG。舊資料沒有完整狀態時，Persistence Guard 會依明確舊欄位相容轉換，不能假設每筆舊紀錄都具有完整逐項 AI 證據。

## 6. 主要模型及資產清單

下列檔名均於本次盤點的 `public/models/` 中找到。模型「存在」不代表每個模型都是目前正式預設，也不代表經過獨立現場驗證。

| 資產 | 目前用途／狀態 |
| --- | --- |
| `person.onnx`、`person.metadata.json` | YOLOv8n COCO person 偵測，人物定位；版本常數 `yolov8n-coco-person-v8.3.0` |
| `pose_landmarker_lite.task` | MediaPipe Pose 關鍵點定位 |
| `mobilenetv3-small-imagenet1k-v1-features.onnx`、`.meta.json` | MobileNetV3 特徵抽取器，提供若干分類器特徵；不是單一全系統 PASS／NG 模型 |
| `headwear-knn-v1.json`、`headwear-evidence-linear-v1.json`、`headwear-outcome-linear-v1.json` | 頭部／頭套分類及證據模型；主要頭套服務目前引用 KNN v1 |
| `mask-nose-coverage-linear-poc-v2.json` | 口罩鼻部遮覆線性分類頭 v2 |
| `cleanroom-garment-resnet18-v2.onnx` | 無塵衣 ROI 分類 ResNet18 v2 |
| `glove-hand-prototypes-v10.json` | 手套手部原型分類 v10 |
| `pose-foot-roi-resnet18-v5.onnx`、metadata | 預設鞋類 Pose ROI 分類器 ResNet18 v5 |
| `footwear-linear-classifier-v1.json`、`footwear-linear-classifier-v2.json` | 鞋類線性分類研究版本，不是預設鞋類方法 |
| `ppe-six.onnx`、metadata | PPE 多類物件偵測資產；由對應實驗／偵測流程使用 |
| `cleanroom-shoe-yolov8n-poc-v2b.onnx`、metadata | 無塵鞋 YOLO 實驗模型 v2b |
| `cleanroom-shoe-yolov8n-poc-v3.onnx`、metadata | 無塵鞋 YOLO 實驗模型 v3 |

鞋類方法有 localStorage 選項及模型遷移預設；以本機「開發工具」目前選值可能覆寫預設行為。上述表格所稱預設，是程式遷移後預設到 `pose_roi_classifier`，不是保證每台既有裝置的設定都相同。

### 參考資料與測試圖片

- `public/reference/` 包含廠商正面、側面、背面參考照，以及 ROI manifest、多參考特徵和手／腳 patch bank JSON。
- `public/test-images/` 是否存在、內容與標籤，需在執行環境讀取該目錄及 README 確認；不要只根據舊文件的檔名推定標籤。
- `C:\Users\user\Desktop\Test1021`、`C:\Users\user\Desktop\clothes`、`C:\Users\user\Desktop\shoes`、其他桌面樣本資料夾屬於使用者本機外部資料，不一定有提交到 Git，也不保證這次執行 GPT 的環境能讀到。不要引用舊盤點的張數當作最新數量。
- 過往對話中使用者已授權特定本機 Test1021、clothes、shoes、gloves、hat 樣本用於其對應項目的訓練／驗證或暫定標註；這項授權背景不代表資料已存在目前工作區、每張照片標籤已確認，或可跨用途任意使用。開始資料分析前仍應檢查實際檔案、標籤和用途。

## 7. 資料與標籤使用原則

1. 把來源資料夾類別、模型預測、人工標籤分開保存和描述。
2. 不可只憑檔名、資料夾 `OK/NG`、白色外觀或 AI 預測替樣本建立人工真值；若使用者已逐張確認或指定規則，記錄標籤根據和適用的穿戴部位。
3. 左右手、左右腳應逐側記錄，整張照片的 OK／NG 不必然等同每個部位標籤。
4. 同一人物、同一連拍／影片、同一雙鞋的相近影格應分組切分，避免相似影格同時落入訓練與測試造成資料洩漏。
5. 照片訓練、驗證、參考、展示用途不可混為一談。要回報模型成效時，指出樣本數、切分方式、混淆矩陣／錯誤案例；沒有獨立測試資料就清楚說明限制。
6. 外部原始照片不應因為使用者曾授權訓練，就自動複製進 Git、`public/` 或 APK。先沿用專案的樣本索引、審核和匯出流程。

相關工具：`npm run samples:scan`、`npm run samples:analyze`、`npm run samples`、`npm run samples:export`、`npm run samples:shoe-review`、`npm run samples:wear-review`。這些工具整理或審核資料，不會因執行本身就自動更新 App 正式模型。

## 8. 儲存、頁面與維護位置

- SQLite／檢查紀錄：`src/services/database.js`、`src/services/inspectionPersistenceGuard.js`。
- 判定與整體合併：`src/services/ai/inspectionDecisionService.js`、`src/services/inspectionService.js`。
- 統計：`src/services/statisticsService.js`、`src/utils/inspectionStatistics.js`、`src/views/StatisticsView.vue`。
- 拍照、選照片、人數提醒、YOLO／Pose：`src/views/InspectionView.vue`、`src/services/ai/personDetectionService.js`、`src/services/ai/poseService.js`。
- 開發工具及目前方法文字：`src/views/SettingsView.vue`，各模型設定在 `src/config/`。
- 核心決策／統計測試：`tests/inspectionDecisionService.test.js`、`tests/statisticsService.test.js`，另有其他 `tests/*.test.js`。
- 模型及參考資料：`public/models/`、`public/reference/`。
- 樣本審核、訓練與資料工具：`scripts/samples/`、`scripts/foot-classifier/`、`scripts/yolo-cleanroom-shoe/`。

## 9. 目前已知限制與回答 GPT 的注意事項

- 多人提示由相機預覽約每秒執行一次 YOLO 人數偵測；時間間隔不是即時連續保證，也不是現場安全設備。手機／平板效能需以實機量測。
- 拍攝倒數為 5 秒。選照片的分析不會因相機倒數自動多選或分析多張照片。
- 判定門檻與目前模型版本要查程式／模型 JSON；不要根據畫面截圖推導全域門檻。
- YOLO 找到人或畫出 ROI 只代表偵測／定位成功，不代表該 PPE 分類器成功或 PASS。
- ROI 框準確與分類準確是不同問題；Pose ROI 是部位裁切來源，不是衣物／鞋子類別標籤。
- `README.md` 內容可能落後目前實作；若 README 說沒有模型、資料庫或歷史功能，應以程式、`package.json`、模型檔與測試核對，不要照抄過期敘述。
- 本次只盤點程式、設定、文件與模型檔名，沒有重新訓練模型、讀取所有外部桌面樣本、在平板量測 2 秒效能或執行測試套件。因此不能宣稱本文件已驗證模型現場準確率、最新樣本總數或平板效能。

## 10. GPT 回答本專案問題的建議順序

1. 先確認問題是程式行為、模型方法、人工標籤、資料授權，還是使用者操作。
2. 說明目前實際程式如何運作，再另外說明使用者想要的規則；如有差異，明確指出差異和涉及檔案。
3. 談模型結果時列出模型版本、ROI 來源、使用的判斷訊號和門檻；不能用「有框到」代替「分類正確」。
4. 談訓練或驗證前先檢查實際樣本及逐項標籤，避免推測資料夾張數、照片內容、授權範圍或模型效能。
5. 不要把實驗選項、開發工具結果、歷史舊資料和正式 AI 判定混稱為同一結果。
