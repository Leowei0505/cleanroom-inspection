# Phase 5 YOLO 無塵鞋：第一階段盤點

盤點日期：2026-10-20
分支：`feature/foot-classifier-poc`
狀態：老師模型已核對；已以現有人工確認標註訓練一個未校正 PoC，並接入開發工具選項。

## 1. 老師 YOLO 權重

APK `CleanroomInspection-0.6.11-independent-debug.apk` 內只有 `ppe-six.onnx`，沒有 `.pt`。專案 ONNX metadata 記錄的來源檢查碼為 `07172ef3ae9e256c40a1fb0ce3eefe5547d90170645aa73dded0fffc382cdb31`。

在 Hugging Face 固定版本 `a2c1a97646ade96e48adda74781dd455d0456c40` 找到 `best.pt`，大小 5,625,014 bytes。已下載到專案外並驗證 SHA-256 與上述 metadata 完全相同，因此它是 ONNX 所記錄的來源 checkpoint；不是另外找來的替代權重。

- 權重：`C:\Users\user\Desktop\cleanroom-training\weights\teacher-ppe-six-best.pt`
- 來源紀錄：`C:\Users\user\Desktop\cleanroom-training\weights\teacher-ppe-six-best.metadata.json`
- 架構：YOLOv8n，六類；`safety_shoe` 為 class id 5。
- 發佈模型卡說明其基礎為 COCO 預訓練 `yolov8n.pt`，並以自訂 PPE 資料微調；模型卡列出 `safety_shoe` 資料較少，並報告約 mAP50 0.64。這是發佈者資料，不代表本專題無塵鞋效果。
- 先前已載入老師 ONNX 的瀏覽器實測，在廠商照片只找到 `mask`，一般白鞋與未穿戴照片都沒有找到 `safety_shoe`。這是該通用 PPE 權重的現有域差異證據，不是新 `.pt` 的實測結果。
- 發佈頁標示 MIT；Ultralytics 官方 YOLOv8 文件列出 AGPL-3.0 或 Enterprise 授權。老師已授權本專題使用其模型；後續若散布權重、訓練產物或封裝 App，仍應一併保留來源與授權紀錄。

## 2. 現有圖片與標籤證據

| 來源 | 數量／解析度 | 標籤證據 | 訓練使用權／限制 | 目前可用性 |
|---|---:|---|---|---|
| `public/reference/vendor_pass_front/side/back.jpg` | 3 張，皆 768×1024 | 廠商確認整體穿戴 PASS；鞋在全身圖中偏小 | 專案已含影像；沒有獨立的原始授權 sidecar | 可人工框選；保守視為同一人／場次來源群組，不能互相當獨立測試 |
| 封存 `reference-sources/vendor_pass_360.mp4` | 1 支影片；已選 3 張影格 540×960 | 廠商確認完整穿戴為 PASS | 影格已用於既有特徵／Patch 研究；連續影格是同一群組 | 可取稀疏影格補訓練視角，不可拆到不同資料 split |
| 桌面 `shoes/` | 8 張：7 張 1024×768、1 張 500×500 | 資料夾只能證明裝備類別；沒有逐圖人工鞋型標籤 | 皆有 HYTECH 浮水印、無 EXIF；來源 URL 與訓練授權未記錄 | 鞋部清楚，可人工框選；只能列 CANDIDATE／UNVERIFIED，不能直接作正樣本 |
| `pass_001.jpg` | 283×541 | 使用者曾確認整體五項 PASS；Phase 5-14 將鞋型證據標為 UNVERIFIED | 已參與模型分析，非盲測 | 不作 cleanroom_shoe 正樣本或獨立 PASS 測試 |
| `ng_001.jpg` | 192×347 | README 只記整體 NG，未給鞋項標籤 | 鞋部狀態不明 | 不作鞋類負樣本 |
| 封存 `ng-no-ppe.jpg` | 720×1280 | 使用者確認未穿 PPE、一般鞋 | 已作 v1/v2 訓練回測資料 | 可經人工確認每隻鞋後作 YOLO 背景訓練；不可作盲測 |
| 封存 `ordinary-dark-outfit.jpg`、`ordinary-light-blazer.jpg` | 400×640、1200×1799 | 使用者指定為一般服裝／一般鞋 NG | 已用於 v2 訓練，來源授權未記錄 | 可作歷史回歸；加入訓練前需確認使用權；不能當盲測 |
| 封存 Phase 5-11 黑／白一般鞋 | 各 1280×720 | 使用者確認一般鞋 NG | 未納入 v2 訓練，但已被反覆分析／選模 | 保留為既有回歸集，不作全新盲測；ROI 中鞋較小 |

桌面五類資料夾實際存在：`clothes` 18 張、`Gloves` 23 張、`hat` 20 張、`shoes` 8 張；`mask` 不存在，共 69 張。`cleanroom-samples` 目前沒有照片，索引 `sampleCount` 為 0。樣本定位程式因此會回退掃描桌面上的類別資料夾。資料夾名稱不代表 PASS／NG。

八張 `shoes/` 原圖 SHA-256 皆不同；它們外觀上屬同一 HYTECH 水印產品圖系列的可能性高，未取得來源資料前訓練／驗證切分應保守放在同一來源群組。原廠正面、側面、背面照片與 360 影片的拍攝人物／場次關係尚無足夠來源中繼資料證明，切分前也應保守合併為一個來源群組。因而目前沒有可證明獨立泛化的 PASS 群組。`pass_001` 不補足這個缺口。

## 3. cleanroom_shoe 標註格式與訓練結果

訓練資料仍以單類別標註，輸出時保留老師六類 head 的 tensor 形狀，將原 class 5 改為 `cleanroom_shoe`：

```yaml
names:
  0: Gloves
  1: Vest
  2: goggles
  3: helmet
  4: mask
  5: cleanroom_shoe
```

每張圖片旁放同名 `.txt`。每個可見目標鞋各一行，左、右鞋皆使用 class id `0`，座標以圖片寬高正規化：

```text
5 <x_center> <y_center> <width> <height>
```

一張圖有左右兩鞋就標兩行；只看得到一鞋就標一行。只有人工確認該圖沒有符合目標標準的鞋時，才用空 `.txt` 作負樣本。鞋型標準不確定的圖先不進訓練，不以一般鞋的顏色或檔名推定標籤。

已用 `teacher-ppe-six-best.pt` 訓練 100 epochs，輸出 `cleanroom-shoe-yolov8n-poc-v2b.onnx`（12,479,625 bytes，SHA-256 `fe5c0e951b1e43ac47cd595721d84a83e045a87086d88d99b9b133a86e9f9a00`）。模型輸入 `[1,3,960,960]`，輸出 `[1,10,18900]`，`cleanroom_shoe` 為 class 5。只有 1 個確認 PASS 來源群組，因此訓練 loss 選擇 checkpoint；沒有可用的獨立 PASS validation。

## 4. 可執行訓練方案與資料缺口

1. 確認 `shoes-01.jpg` 至 `shoes-08.jpg` 的鞋型、來源與訓練使用權後再考慮作為正樣本；目前排除。
2. 使用原廠正面、側面、背面及 360 影片稀疏影格，共六張圖、同一 PASS source group；ng-no-ppe 為訓練負樣本。黑白一般鞋照片保留為已知 NG 回歸資料。
3. 以老師 checkpoint 初始化並保留六類 head 形狀，只提供 class 5 的人工鞋框標註；保留原權重，產生獨立版本 ONNX。
4. 共用 ONNX Runtime Web 推論器支援不同模型尺寸與 class map；新模型有獨立 session、SHA 驗證與 960 輸入，不改老師 `ppe-six.onnx`。
5. 開發工具可選原老師 YOLO 或 `cleanroom_shoe` 微調 PoC。Pose 一次推論，YOLO 整圖執行一次，再以框和左右 Foot ROI 的中心包含／IoU 關聯。新模型偵測只寫診斷並回 REVIEW／UNKNOWN，不推斷合規 PASS 或 NG。

## 4. 初步比較

同一份 9 張評估影像：老師 `ppe-six` 在 confidence 0.25 下沒有偵測到任何 `safety_shoe`。新模型在六張訓練來源 PASS 影像偵測出 12 個框；手工真值共 12 個，其中側面圖漏 1 個、vendor360-028 多 2 個框。這是訓練集回測，不能視為獨立辨識效果。三張已知 NG 影像（含兩張先前反覆分析的黑／白鞋）皆無目標框；它們不是盲測。

在桌面 ONNX Runtime CPU 評估中，新模型單張純模型推論約 56–62 ms，Python 前處理和後處理另計。ONNX Runtime Web WASM 冒煙測試成功載入 960 模型並完成推論；該次零張量推論約 718 ms，不能代表 Android 實際影像效能。Android debug APK 建置成功，包含新模型且 SHA 相符；目前沒有連線中的 Android 模擬器，未完成 WebView 實機推論或五次計時。

當時保留 Max Cosine 為預設；Phase 5-12 後，使用者已要求把指定鞋型 v3 設為預設，其他方法仍可於開發工具手動切回。偵測到鞋型候選也不證明符合原廠指定型態。獨立 PASS 資料仍缺至少兩個不同人物／場次來源群組，更多新鞋款 NG 也需要獨立保留作盲測。

目前正樣本不足以做來源群組隔離的 train/validation/test：原廠材料暫按一個來源群組處理，`shoes/` 八張尚未確認且可能同系列，`pass_001` 為 UNVERIFIED。至少需要三個獨立且有權訓練的合格 PASS 來源群組才能做最基本的一組 train、一組 validation、一組 test；建議先蒐集五個以上來源群組以降低單一場次偏差。這是切分可行性的下限與建議，不是達到特定準確率的保證。

本階段只取得並校驗訓練權重、盤點資料與定義標註格式；沒有建立標籤、複製原圖、訓練模型或修改 App。

## 來源

- [老師 PPE YOLOv8n 模型卡與 checkpoint](https://huggingface.co/Tanishjain9/yolov8n-ppe-detection-6classes/tree/a2c1a97646ade96e48adda74781dd455d0456c40)
- [Ultralytics YOLOv8 模型與授權](https://docs.ultralytics.com/models/yolov8)
- [Ultralytics 訓練模式](https://docs.ultralytics.com/modes/train)
- [Ultralytics ONNX 匯出](https://docs.ultralytics.com/integrations/onnx)
