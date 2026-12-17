# V4.2 Android 驗證狀態

2026-12-18 已用 JDK 21 執行 `npm run build`、`npx cap sync android`、`android\gradlew.bat assembleDebug`，產生 `android/app/build/outputs/apk/debug/app-debug.apk`。APK 內包含 `models/precision-v4-ppt-test/mobile-batch.onnx`（3,713,751 bytes）。

已將 APK 安裝至 Android 模擬器並啟動 `com.cleanroom.inspection/.MainActivity`。Capacitor 日誌顯示本機 Pose 模型與 ONNX Runtime Web 資源載入。尚未在 APK 內完成逐張判定與計時，因此沒有 APK 小於 2 秒的驗收結果。瀏覽器目前只完成少量照片實測，不能推論全部照片均達標。

下一項驗收須在目標平板與 Android WebView 上，對原始 PPT 的 136 張照片逐張記錄首次與暖機後的完整判定時間、五項判定及失敗原因。每項正確率與 NG 召回率均應分別計算；90% 應用獨立拍攝群組的測試結果驗證。
