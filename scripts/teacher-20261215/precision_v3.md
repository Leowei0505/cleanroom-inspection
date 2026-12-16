# 原始 PPT 五項離線實驗 v3

正式系統不讀取這個實驗目錄。執行前需要使用本機的原始照片、原始 PPT 核對結果及 95 筆定位明細。私人影像和模型留在桌面無塵一新版本資料夾。所有輸出都在精準裁切-v3。重跑會覆寫同名實驗檔案。

## 本機環境

本次使用 Python 3.10、PyTorch 2.5 系列與 torchvision 0.20.1 CUDA 12.4、OpenCV 4.11、MediaPipe 0.10.21、NumPy、onnxruntime、Pillow、huggingface_hub。精準裁切-v3/deps 另安裝 timm 1.0.15、scikit-learn 1.5.2、joblib、threadpoolctl、safetensors、pyyaml 與 cloudpickle。首次特徵提取需取得 ImageNet ResNet18、EfficientNet-B0 和 DINOv2 small 權重。辨識使用本機快取。

## 在專案根目錄執行

以下次序會重產資料，請只在需要重做實驗時執行。

```powershell
$env:PYTHONUTF8='1'
python scripts/teacher-20261215/precision_roi.py
python scripts/teacher-20261215/precision_labels.py
python scripts/teacher-20261215/precision_features.py resnet mobile efficient dino
python scripts/teacher-20261215/precision_train.py
python scripts/teacher-20261215/precision_geometry.py
python scripts/teacher-20261215/precision_candidate.py
python scripts/teacher-20261215/precision_bench.py
python scripts/teacher-20261215/precision_audit.py
```

單張辨識可在 precision_bench.py 後附加一個或多個原圖路徑。只載入自己產生的可信 pickle 權重。持續使用時應保留 Inspector 實例，多次呼叫 inspect。單張耗時從讀檔算至五項和整體判定完成，排除程序啟動及模型載入。只處理可定位人體的影像，定位失敗會報錯。此腳本不包含前端傳輸、渲染與儲存。

## 報表範圍

- 分組交叉驗證.csv 使用同項目拍攝群組外五折、內四折選模，僅訓練折使用增強視野。評估照片按項目獨立分折。無 NG 訓練樣本時改用合格特徵中心異常分數。
- 規則探索統計.csv 與候選結果總表.csv 使用候選模型分組預測及事後調整的局部規則。這批照片參與特徵、候選組合和門檻設計，結果不能視為獨立測試。模型輸出是分類邊距。角度、照明或換相機後需要重驗。
- candidate 內五份權重使用全部可用標註重新擬合。全圖辨識計時.csv 用這些權重重新解碼每張原圖、定位、裁切、推論和套用規則。請勿使用此表宣稱泛化正確率。
- 局部裁切檔案按部位及頁碼排列。原判沿用 PPT 照片判讀，不將整項 NG 套用到每個局部。頁碼 75 的手套判讀衝突保留紀錄。9 筆未確認項目不參與擬合與正確率計算。
