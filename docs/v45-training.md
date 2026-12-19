# V4.5 裝備分類

V4.5 沿用 V4.4.2 的 Pose、MobileNet 特徵與穿戴規則。衣身和鞋套增加線性裝備分類器。裝備分數低於門檻時判為 NG，其餘沿用原有規則。

## 資料來源

一般穿搭照片來自 Oscar D. Pedrayes 與 Rubén Usamentiaga 的 [Fitting Room dataset](https://doi.org/10.5281/zenodo.13625682)，以 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 發布。訓練時選取可見衣身或鞋子的照片，使用 Pose 裁切並提取特徵。原始照片未納入此儲存庫。

合格樣本來自原始 PPT 標註及本機 Test1022 標註。NG 標註可能仍穿著無塵裝備，因此未將所有 NG 當作未穿裝備。

## 驗證範圍

裝備分類器使用固定亂數種子按照片分割，結果見 `public/models/precision-v45/evaluation.json`。照片可能來自相同人物或拍攝場次。原有 V4.4.2 參考庫包含部分回測照片，完整流程回測不能視為獨立驗收。

可用 `scripts/teacher-20261215/benchmark_v45_browser.mjs` 在開發伺服器執行原始 PPT 回測。測試時間包含已載入模型的 Pose 與分類流程，照片解碼及首次載入另計。平板與 APK 需要在實際裝置量測。
