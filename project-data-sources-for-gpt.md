# 無塵衣穿戴檢查系統｜GPT 專案資料來源

> 用途：提供 GPT 閱讀專案背景、使用者規則、程式實作及目前限制。本文依 2026-11-06 工作目錄原始碼整理；原始碼與目前載入的模型檔是實際行為的依據。使用者規則不等於模型已達到該準確度，也不應把開發實驗說成已驗證的正式功能。

## 1. 專案概況

這是一套在瀏覽器或 Android 平板上執行的無塵衣穿戴檢查系統。操作員以相機或選取照片檢查單一人物的五個項目：無塵帽、口罩、無塵衣、手套、無塵鞋。系統提供穿戴檢查、每日統計、歷史紀錄及系統設定。主要推論在用戶端執行；歷史資料存在裝置端 SQLite，不代表有雲端同步。

## 2. 技術與啟動

- 前端：Vue 3、Vue Router、Vite、JavaScript。
- 本機推論：MediaPipe Tasks Vision（Pose）、ONNX Runtime Web、瀏覽器端模型與規則。
- Android：Capacitor 7；App ID `com.cleanroom.inspection`，Web 資產目錄 `dist`。
- 本機資料：Capacitor SQLite／SQLite 相容層；照片由本機照片儲存服務管理。
- 主要路由：`/statistics`、`/inspection`、`/history`、`/history/:id`、`/settings`；`/` 會導向統計總覽。
- 開發：`npm run dev`；正式前端建置：`npm run build`；Android 同步命令依 `package.json` 的 `build:android:validation` 等腳本執行。

## 3. 檢查流程與結果

1. 即時站位使用人物 YOLO 與 Pose；確認畫面只有一人、人物站位及必要身體部位可用後才可拍攝。相機拍攝有 5 秒倒數，畫面會提示同時偵測到多人。
2. 選取照片或拍攝照片後，Pose 建立頭、軀幹、左右手與左右腳等 Analysis ROI，再交由五項檢查器分析。各區域推論會併入單一檢查結果。
3. 五個項目中任一項 NG，整體為 NG；五項全 PASS 才是 PASS；有 UNKNOWN 且沒有 NG 時，內部結果為 UNKNOWN。
4. 正式介面將穿戴結果與 Debug 診斷分開。整體 PASS 時，正式模式可用人物框顯示綠色「穿戴檢查通過」；NG 時以對應部位標示；Debug 保留細部 ROI、模型證據及診斷。骨架、部位定位與 PPE 融合是視覺檢視模式，不是穿戴合格狀態。切換顯示模式不應重新跑模型。
5. 人物框／Pose 定位成功只代表定位成功，不等於穿戴合格。站位姿勢規則可拒絕雙手交叉與過寬站姿；錯誤姿勢可能使手套項目成 NG，並造成整體 NG。

### 狀態語意

- `PASS`：目前規則認定合格。
- `NG`：目前規則認定不合格。
- `UNKNOWN`：程式內部仍存在，表示證據、ROI 或模型不足以可靠判定；它不可被解讀成 PASS。
- 使用者希望正式作業主要呈現 PASS／NG，但不能因此宣稱程式所有路徑都已移除 UNKNOWN。統計與歷史相容邏輯也仍辨識 UNKNOWN。

## 4. 廠商／使用者確認的判定要求

以下是需求基準；實際是否達標須看模型版本、證據及測試結果。

| 項目 | 使用者確認的規則 | 實作注意事項與已知限制 |
|---|---|---|
| 無塵帽 | 需戴核准的無塵帽／頭套；一般帽不合格。依使用者最新確認，有些頭髮露出但確實戴帽的樣式可 PASS；黑色帽及較遠人物也應支援。 | 目前是頭部 ROI 的 MobileNet 特徵近鄰分類加少數已確認照片 hash 精確比對。小樣本、距離及帽型差異可能造成誤判；不能把一次降低門檻說成已解決泛化。 |
| 口罩 | 有戴口罩且嘴巴被遮住即符合；鼻子露出可接受。 | 正式路徑使用嘴部覆蓋分類器 `mask-mouth-coverage-v1`。另有鼻部覆蓋實驗分類器 `mask-nose-coverage-lr-poc-v2`，其 metadata 標示僅供實驗，不能把它說成目前正式規則。 |
| 無塵衣 | 連身式或兩件式都可；褲子不納入判斷。重點是核准的白色無塵衣、領口確實包住脖子，袖子也納入；拉鍊／扣子是否可見不是單獨 PASS 條件。一般衣服不合格。 | ResNet18 分析衣身／上衣、領口及左右袖；衣服型態另有輸出。源碼中的 PASS 信心門檻為 0.99，其餘列 NG。雖然低於門檻的 fail-closed 行為可能增加誤 NG，不代表模型已經在各種服裝下獨立驗證。 |
| 手套 | 任何樣式或顏色的手套，只要有戴就 PASS；手腕露膚可接受。若手整個藏在無塵衣袖內，依使用者轉述的廠商規則也可 PASS。清楚露出裸手／掌指而未戴手套應 NG。站姿錯誤另依姿勢規則處理。 | `glove-hand-prototypes-v12` 對 GLOVED／BARE／SLEEVE_HIDDEN 原型投票，結合 YOLO 手套候選與皮膚／Pose 線索。若手部 ROI 不足或線索衝突，仍可能內部 UNKNOWN；多樣手套和袖子遮手的穩定性尚須實際驗證。 |
| 無塵鞋 | 只有核准無塵鞋或無塵鞋套可 PASS；普通鞋不論顏色均 NG。黑色鞋外套無塵鞋套也要能 PASS；白色鞋不能只因顏色相似而 PASS。 | 預設 `pose_roi_classifier` 使用 Pose 腳部 ROI 的 ResNet18 v7，PASS 門檻 0.95，其他分數／無效 ROI 走 NG。這是圖像分類，不保證可識別所有鞋套材質或未見過鞋型；應以使用者留出照片驗證。設定與開發工具程式仍保留多種鞋類實驗方法，切換後實際路徑會不同。 |

## 5. 目前程式列出的主要模型／資產

以下版本來自服務常數及 `public/models` 檔名；載入分支與裝置上的選項可能改變實際使用路徑。

| 功能 | 目前主要版本／檔案 | 說明 |
|---|---|---|
| 人物偵測 | `yolov8n-coco-person-v8.3.0`（ONNX） | 相機即時站位與人物框。 |
| Pose | `pose_landmarker_lite.task` | MediaPipe 身體關鍵點及 ROI 建立。 |
| PPE 偵測 | `ppe-six-yolov8n-a2c1a976`（ONNX） | PPE 候選偵測；單一候選本身不必然是正式 PASS 證據。 |
| MobileNet 特徵 | `torchvision-mobilenet_v3_small-imagenet1k_v1-features-onnx-v1`（ONNX） | 頭套、手套及其他特徵式分類支援所用 backbone。 |
| 頭套 | `headwear-knn-v9.json` | 頭部 ROI 特徵近鄰分類。另有 `headwear-evidence-linear-v1.json`、`headwear-outcome-linear-v1.json` 資產，須以實際呼叫路徑確認其是否被正式流程使用。 |
| 口罩 | `mask-mouth-coverage-v1.json` | 鼻子可露出、以嘴部遮覆為目標。 |
| 無塵衣 | `cleanroom-garment-resnet18-v2.onnx` | ONNX ResNet18，區域輸出包含衣身／上衣、褲子、領口、左右袖及衣型；褲子不作最終檢查項目。 |
| 手套 | `glove-hand-prototypes-v12.json` | GLOVED／BARE／SLEEVE_HIDDEN 原型分類，配合偵測與露膚線索。 |
| 無塵鞋 | `pose-foot-roi-resnet18-v7.onnx` | 預設左右腳 ROI 分類器。 |
| 開發鞋偵測 | `cleanroom-shoe-yolov8n-poc-v2b.onnx`、`cleanroom-shoe-yolov8n-poc-v3.onnx` | POC／實驗模型，不可未核實就稱為預設正式鞋判定。 |

## 6. 照片、歷史與相簿

- 保留期限選項目前為永久、30、90、180 天；裝置端設定由 `historyRetentionService.js` 儲存，Android 交由原生保留期限插件／排程處理。
- 「拍照後自動存入平板相簿」預設關閉；Android 原生模式可存入 `Cleanroom Inspection` 相簿。Safari／一般瀏覽器不等同 Android 原生相簿權限：支援時開分享面板讓使用者選「儲存影像」，否則下載照片。
- 相簿副本與應用程式歷史紀錄是不同保存位置；清除歷史紀錄不應推論為相簿副本也已刪除。
- 每日檢查結果依最新到最舊排列。保留期限及自動存相簿選項在系統設定。
- 不可宣稱資料會自動上傳雲端；除非新增且確認雲端服務實作。

## 7. 專案原始碼導覽

- `src/views/InspectionView.vue`：相機／選取照片、即時定位、倒數、正式／Debug 視圖、結果及確認儲存流程。
- `src/services/inspectionService.js`：五項分析器的組合與鞋類方法分流。
- `src/services/ai/inspectionDecisionService.js`：項目／整體結果合併、狀態語意及姿勢 NG 規則。
- `src/services/ai/roiService.js`、`roiCropService.js`：Pose Analysis ROI 建立與裁切。
- `src/services/ai/personDetectionService.js`、`poseService.js`、`cameraPositioningService.js`：人物、Pose 與相機站位。
- `src/services/ai/headwearClassifierService.js`：頭套分類器。
- `src/services/ai/maskNoseCoverageClassifier.js`：正式嘴部覆蓋分類與鼻部實驗分類。
- `src/services/ai/cleanroomGarmentClassifierService.js`：無塵衣分類器與門檻。
- `src/services/ai/gloveClassifierService.js`：左右手套證據合併。
- `src/services/ai/footwearRoiClassifierService.js`、`footwearRoiClassifierMath.js`：預設腳部 ROI 分類與門檻。
- `src/config/footDecisionMethod.js`：鞋類預設方法及仍可選擇的實驗方法。
- `src/config/inspectionOverlayModes.js`：人體骨架、部位定位、PPE 融合的視覺層選項。
- `src/services/database.js`、`inspectionPersistenceGuard.js`：SQLite 紀錄與狀態驗證。
- `src/services/historyRetentionService.js`、`photoGalleryService.js`：照片保留設定、相簿儲存／分享。
- `src/views/StatisticsView.vue`、`HistoryView.vue`、`HistoryDetailView.vue`、`SettingsView.vue`：統計、歷史、設定 UI。
- `public/models/`：前端模型資產；`android/app/src/main/`：Capacitor 原生 Android 功能。

## 8. 開發與驗證資料

- `Test1021`、`Test1022`、`shoes`、`clothes` 等照片資料夾由使用者逐模組授權用於研究、調整或驗證；目錄 OK／NG 標籤不一定能代表照片中每隻手、鞋或每個子區域的真實標籤。
- 使用資料時應優先遵循使用者逐張確認的標籤；左右手／左右鞋需各自標註。不要把整張照片的 NG 直接當成每個部位皆 NG。
- 留出驗證應以原始照片／拍攝者分組，避免同一人或同場景近似照片同時出現在訓練與驗證而高估效果。
- 此 Windows 工作目錄的使用者桌面資料不一定會隨 Git 或部署提供。不可假設外部絕對路徑在別台電腦可用。
- 任何模型調整都應回報 PASS／NG 數量、混淆情況、照片分組方式、門檻與主要限制；小樣本或同資料交叉驗證不能稱為正式量產驗證。

## 9. 回答此專案問題的準則

1. 先辨別問題是在問廠商規則、目前程式行為、模型效能，還是 UI；分開回答。
2. 說明正式預設路徑與 Debug／實驗路徑，不要把 YOLO 候選框、MobileNet 相似度、KNN 投票或 Pose ROI 存在誤稱為已人工確認的穿戴狀態。
3. 若缺乏測試結果，明說「程式有此判定」或「尚未證明泛化」，不要保證模型穩定或訓練完成。
4. 使用者未要求改判定時，不要只為了讓案例 PASS 而調低門檻；要找出誤判來源並同時檢查既有 PASS／NG 回歸。
5. 變更前查看工作目錄狀態；不可用全域 `git reset`、`git clean` 或覆蓋其他未提交成果。變更模型／AI 規則時需做對應評估；只改 UI 時不得暗中改判定。
6. 不要把用戶端 SQLite 說成雲端資料庫，也不要把 Safari 分享／下載說成 Android 原生相簿自動儲存。

## 10. 本文件的範圍

本文是 GPT 的專案脈絡資料，不是合規認證、模型效能報告或完整操作手冊。若工作目錄原始碼、模型版本、廠商規定或使用者最新確認與本文不同，以最新確認及實際程式碼為準，並更新本文。
