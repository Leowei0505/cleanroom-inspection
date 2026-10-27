# YOLO 人物模型來源與授權

- 模型：`public/models/person.onnx`，YOLOv8n COCO 80 類 ONNX。
- 來源：Ultralytics `assets`，revision `v8.3.0`，來源頁：[Ultralytics assets v8.3.0](https://github.com/ultralytics/assets/releases/tag/v8.3.0)
- 授權聲明：AGPL-3.0；完整授權文字見 `docs/licenses/Ultralytics-AGPL-3.0.txt`。
- SHA-256：`56cc5e39c415bde9b4b594fe458d1becbd5ed2081feca409b677c47ea9f7a3e3`
- 輸入／輸出：`[1,3,320,320]` → `[1,84,2100]`；類別 0 為 `person`。以 RGB、NCHW、0..1 前處理及 letterbox 座標還原。

本專案採 AGPL-3.0 發佈模型與對應原始碼。發佈 APK 或服務版本時，應一併提供該版本完整對應原始碼與授權聲明。老師的 `ppe-six.onnx` 保持原有來源及授權紀錄，與人物模型分開管理。
