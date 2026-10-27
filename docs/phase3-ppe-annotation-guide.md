# Phase 3 PPE 標註表

請在 `phase3-ppe-annotation-template.csv` 逐列人工填寫；`sourcePath` 與 SHA-256 用來識別原始照片，不需複製或移動照片。

- `folderLabel_context_only` 只代表原始資料夾名稱，不是口罩或手套標籤。
- 狀態欄只填 `PRESENT`、`ABSENT`、`UNCERTAIN`；沒有看到該部位或無法確認時用 `UNCERTAIN`。
- 框欄格式為原圖像素 `x,y,width,height`，以照片左上角為原點；手套請按照片中的人物左手／右手標記。
- 同一人物、鞋款或拍攝場次請填相同來源群組（可在 `sourceGroup` 後加上場次代碼）；不要把同一人的左右手當成兩個獨立受測者。
- 標註完成前，覆蓋率與配對正確率都視為未標註，不作辨識效能結論。
