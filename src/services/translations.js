// UI labels are translated at display time. Stored inspection values stay unchanged.
const rows = `
統計總覽|Statistics|Thống kê
穿戴檢查|PPE inspection|Kiểm tra trang phục
歷史紀錄|History|Lịch sử
系統設定|System settings|Cài đặt hệ thống
返回統計總覽|Back to statistics|Về trang thống kê
← 返回歷史紀錄|← Back to history|← Về lịch sử
回到歷史紀錄|Return to history|Quay lại lịch sử
顯示與語言|Display and language|Hiển thị và ngôn ngữ
介面主題|Appearance|Giao diện
深色|Dark|Tối
白色|Light|Sáng
介面語言|Language|Ngôn ngữ
管理此裝置的基本設定與分析資料。|Manage device preferences and analysis data.|Quản lý cài đặt thiết bị và dữ liệu phân tích.
照片與歷史紀錄|Photos and history|Ảnh và lịch sử
照片|Photo|Ảnh
調整照片與結果顯示比例|Adjust photo and result balance|Điều chỉnh tỷ lệ ảnh và kết quả
照片顯示比例|Photo / result balance|Tỷ lệ ảnh / kết quả
保留期限|Retention period|Thời gian lưu
EXTERNAL DEVICE|EXTERNAL DEVICE|THIẾT BỊ NGOÀI
外部設備連線|External device connection|Kết nối thiết bị ngoài
預留繼電器連線設定。儲存資料不會直接連線或控制設備。|Relay connection settings are reserved here. Saving does not connect to or control the device.|Khu vực dành cho cài đặt kết nối rơ-le. Lưu cài đặt không kết nối hoặc điều khiển thiết bị.
連線方式|Connection type|Phương thức kết nối
區域網路 IP／PORT|Local network IP/PORT|Mạng nội bộ IP/PORT
藍牙|Bluetooth|Bluetooth
設備 IP 位址|Device IP address|Địa chỉ IP thiết bị
通訊埠 PORT|Port|Cổng PORT
藍牙連線功能已預留|Bluetooth connection is reserved|Đã dự trù kết nối Bluetooth
待確認控制器的藍牙規格與通訊協定，目前不會搜尋或連接設備。|Waiting for the controller's Bluetooth specifications and protocol. Device discovery and connection are not active yet.|Đang chờ xác nhận thông số và giao thức Bluetooth của bộ điều khiển. Tính năng tìm kiếm và kết nối thiết bị chưa hoạt động.
儲存連線設定|Save connection settings|Lưu cài đặt kết nối
連線設定尚未儲存。|Connection settings have not been saved.|Cài đặt kết nối chưa được lưu.
已儲存藍牙模式；設備尚未連線。|Bluetooth mode saved. The device is not connected.|Đã lưu chế độ Bluetooth. Thiết bị chưa kết nối.
連線資料已儲存在此裝置，尚未連接繼電器。|Connection details are saved on this device. The relay is not connected.|Thông tin kết nối đã lưu trên thiết bị này. Rơ-le chưa được kết nối.
已儲存區網模式，請補上 IP 與 PORT 後再設定。|Local network mode saved. Add the IP and port to continue setup.|Đã lưu chế độ mạng nội bộ. Hãy nhập IP và PORT để tiếp tục cài đặt.
請同時填寫 IP 位址與 PORT。|Enter both an IP address and port.|Vui lòng nhập cả địa chỉ IP và PORT.
IP 位址格式不正確，請輸入 IPv4 位址。|Invalid IP address. Enter an IPv4 address.|Địa chỉ IP không hợp lệ. Vui lòng nhập địa chỉ IPv4.
PORT 必須是 1 至 65535 的整數。|Port must be an integer from 1 to 65535.|PORT phải là số nguyên từ 1 đến 65535.
無法儲存連線設定，請檢查裝置儲存空間後再試。|Unable to save connection settings. Check device storage and try again.|Không thể lưu cài đặt kết nối. Hãy kiểm tra bộ nhớ thiết bị rồi thử lại.
永久保留|Keep indefinitely|Lưu vĩnh viễn
30 天|30 days|30 ngày
90 天|90 days|90 ngày
180 天|180 days|180 ngày
拍照後自動存入平板相簿|Save captures to the device gallery|Tự lưu ảnh chụp vào thư viện thiết bị
只儲存相機拍攝的照片，預設關閉。|Only camera captures are saved. Off by default.|Chỉ lưu ảnh chụp từ máy ảnh. Mặc định tắt.
到期時會一併刪除歷史紀錄與 App 內照片；相簿副本不受此期限影響。|Expired records and in-app photos are deleted together. Gallery copies are retained.|Khi hết hạn, bản ghi và ảnh trong ứng dụng sẽ bị xóa. Bản sao trong thư viện được giữ lại.
檢查照片與分析資料|Inspection photos and analysis data|Ảnh kiểm tra và dữ liệu phân tích
匯出本機保留的檢查照片、每筆判定 JSON 與辨識耗時 JSON，整理成 ZIP。|Export locally retained inspection photos, one decision JSON and one timing JSON per record, packaged as a ZIP.|Xuất ảnh kiểm tra được lưu cục bộ, JSON kết quả và JSON thời gian cho từng bản ghi dưới dạng ZIP.
正在整理檢查資料…|Preparing inspection data…|Đang chuẩn bị dữ liệu kiểm tra…
匯出檢查資料|Export inspection data|Xuất dữ liệu kiểm tra
ZIP 分檔數|ZIP parts|Số tệp ZIP
匯出失敗，原始紀錄已保留，請確認儲存空間後再試。|Export failed. Original records are preserved. Check available storage and try again.|Xuất dữ liệu thất bại. Bản ghi gốc vẫn được giữ. Hãy kiểm tra dung lượng và thử lại.
已取消分享，原始檢查紀錄已保留。|Sharing was canceled. Original inspection records are preserved.|Đã hủy chia sẻ. Các bản ghi gốc vẫn được giữ.
瀏覽器可能需要允許多檔下載。|The browser may ask to allow multiple downloads.|Trình duyệt có thể yêu cầu cho phép tải nhiều tệp.
刪除歷史紀錄|Delete history|Xóa lịch sử
清除此裝置的全部檢查紀錄、測試資料及 App 內檢查照片。相簿副本不會刪除。|Permanently remove all inspection records, test data, and in-app inspection photos from this device. Gallery copies will remain.|Xóa vĩnh viễn mọi bản ghi kiểm tra, dữ liệu thử nghiệm và ảnh kiểm tra trong ứng dụng trên thiết bị này. Bản sao trong thư viện sẽ được giữ lại.
清除全部歷史紀錄|Clear all history|Xóa toàn bộ lịch sử
正在清除歷史紀錄…|Clearing history…|Đang xóa lịch sử…
清除確認訊息|This will permanently delete all inspection records, test data, and in-app inspection photos from this device. Gallery copies will remain. Continue?|Thao tác này sẽ xóa vĩnh viễn mọi bản ghi kiểm tra, dữ liệu thử nghiệm và ảnh trong ứng dụng trên thiết bị này. Bản sao trong thư viện sẽ được giữ lại. Tiếp tục?
已清除|Removed|Đã xóa
筆檢查紀錄及 App 內照片。|inspection records and in-app photos.|bản ghi kiểm tra và ảnh trong ứng dụng.
目前沒有歷史紀錄。|There are no history records to remove.|Không có bản ghi lịch sử nào để xóa.
清除失敗，請確認裝置儲存空間後再試。|Unable to clear history. Check the device storage and try again.|Không thể xóa lịch sử. Hãy kiểm tra bộ nhớ thiết bị rồi thử lại.
目前沒有可匯出的檢查紀錄。|There are no inspection records to export.|Không có bản ghi kiểm tra để xuất.
匯出失敗，請確認儲存空間後再試。|Export failed. Check available storage and try again.|Xuất thất bại. Hãy kiểm tra dung lượng lưu trữ rồi thử lại.
已準備匯出資料|Export package is ready|Gói dữ liệu đã sẵn sàng
檢查資料已下載|Inspection data downloaded|Dữ liệu kiểm tra đã được tải xuống
紀錄|Records|Bản ghi
筆|records|bản ghi
張|photos|ảnh
未附照片|Photos unavailable|Ảnh không có sẵn
最近一次 AI 分析報告|Latest AI analysis report|Báo cáo phân tích AI gần nhất
準備檔案中…|Preparing file…|Đang chuẩn bị tệp…
匯出 JSON|Export JSON|Xuất JSON
複製 JSON|Copy JSON|Sao chép JSON
開發工具|Developer tools|Công cụ phát triển
查看目前正式使用的 PPE 判定方法。|View the current PPE decision methods.|Xem phương pháp đánh giá PPE hiện tại.
正式 PPE 判定方法|Current PPE decision methods|Phương pháp đánh giá PPE hiện tại
使用模組|Active modules|Mô-đun đang dùng
正式判定流程使用的模型與方法版本。|Model and method versions used by the production inspection flow.|Phiên bản mô hình và phương pháp được dùng trong quy trình kiểm tra chính thức.
ACTIVE MODULES|ACTIVE MODULES|MÔ-ĐUN ĐANG DÙNG
關於系統|About|Giới thiệu
無塵衣穿戴檢查系統|Cleanroom inspection system|Hệ thống kiểm tra trang phục phòng sạch
本機模式|Local mode|Chế độ cục bộ
底部導覽|Bottom navigation|Điều hướng dưới
統計期間篩選|Statistics period filter|Lọc thời gian thống kê
快速選擇期間|Quick date ranges|Chọn nhanh khoảng thời gian
今天|Today|Hôm nay
7 天|7 days|7 ngày
30 天|30 days|30 ngày
自訂|Custom|Tùy chọn
開始|Start|Bắt đầu
結束|End|Kết thúc
請選擇統計期間|Select a date range|Chọn khoảng thời gian
請選擇開始日期與結束日期。|Select both a start and end date.|Chọn ngày bắt đầu và kết thúc.
開始日期不可晚於結束日期。|The start date cannot follow the end date.|Ngày bắt đầu không được sau ngày kết thúc.
檢查統計摘要|Inspection summary|Tóm tắt kiểm tra
總檢查筆數|Total inspections|Tổng số lần kiểm tra
目前統計期間|Selected period|Khoảng thời gian đã chọn
通過筆數|Passed|Đã đạt
檢查結果通過|Inspection passed|Kết quả đạt
未通過筆數|Failed|Không đạt
需要留意的紀錄|Records to review|Bản ghi cần xem
通過率|Pass rate|Tỷ lệ đạt
NG 原因統計|NG reasons|Nguyên nhân không đạt
依未通過項目計數|Count by failed item|Đếm theo mục không đạt
正在讀取統計資料…|Loading statistics…|Đang tải thống kê…
最近未通過紀錄|Recent failed records|Bản ghi không đạt gần đây
最多顯示 5 筆|Up to 5 records|Tối đa 5 bản ghi
正在讀取紀錄…|Loading records…|Đang tải bản ghi…
目前期間沒有未通過紀錄|No failed records in this period|Không có bản ghi không đạt trong khoảng này
每日檢查結果|Daily inspection results|Kết quả kiểm tra hằng ngày
當日結果分佈|Daily result breakdown|Phân bố kết quả trong ngày
返回每日長條圖|Back to daily bars|Quay lại biểu đồ cột theo ngày
筆檢查|inspections|lượt kiểm tra
PASS · NG（點日期查看單日）|PASS · NG (select a date)|PASS · NG (chọn ngày để xem)
目前期間沒有檢查紀錄|No inspections in this period|Không có kiểm tra trong khoảng này
通過|Passed|Đạt
未通過|Failed|Không đạt
無法判定|Unknown|Chưa xác định
測試範例|Test examples|Mẫu thử
全部|All|Tất cả
篩選檢查結果|Filter inspection results|Lọc kết quả kiểm tra
依日期範圍篩選|Filter by date range|Lọc theo khoảng ngày
開始日期|Start date|Ngày bắt đầu
結束日期|End date|Ngày kết thúc
至|to|đến
清除|Clear|Xóa lọc
共|Total|Tổng
筆|records|bản ghi
檢查時間|Inspection time|Thời gian kiểm tra
結果|Result|Kết quả
操作員|Operator|Người vận hành
目前沒有符合條件的紀錄。|No records match the filters.|Không có bản ghi phù hợp.
正在讀取本機紀錄…|Loading local records…|Đang tải bản ghi cục bộ…
歷史紀錄頁碼|History pages|Trang lịch sử
上一頁|Previous page|Trang trước
下一頁|Next page|Trang sau
第|Page|Trang
頁|page|trang
檢查紀錄|Inspection record|Bản ghi kiểm tra
操作員編號|Operator ID|Mã người vận hành
檢查項目|Inspection items|Hạng mục kiểm tra
檢查照片|Inspection photo|Ảnh kiểm tra
顯示辨識框線|Show detection outlines|Hiện khung nhận diện
綠框：通過 · 紅框：未通過 · 黃框：無法判定|Green: passed · Red: failed · Yellow: unknown|Xanh: đạt · Đỏ: không đạt · Vàng: chưa xác định
已隱藏辨識框線。|Detection outlines hidden.|Đã ẩn khung nhận diện.
紅框標示未通過部位|Red outlines mark failed areas|Khung đỏ đánh dấu khu vực không đạt
未通過部位|Failed areas|Khu vực không đạt
部分未通過項目沒有可用定位框，請參照右側項目|Some failed items have no saved location box. Refer to the list on the right.|Một số mục không đạt chưa có khung vị trí. Xem danh sách bên phải.
此照片沒有可用的區域框線資料。|No region outlines are available for this photo.|Ảnh này không có dữ liệu khung vùng.
尚未放入測試圖片|Test image unavailable|Chưa có ảnh thử
尚未附上照片|No photo attached|Chưa có ảnh
檢查照片會顯示於此；可將測試照片放在 public/test-images 資料夾。|Inspection photos appear here. Test photos can be placed in public/test-images.|Ảnh kiểm tra sẽ hiện ở đây. Có thể đặt ảnh thử trong public/test-images.
正在讀取檢查紀錄…|Loading inspection record…|Đang tải bản ghi kiểm tra…
找不到這筆紀錄|Record not found|Không tìm thấy bản ghi
此 ID 不在本機資料庫中。|This ID is not in the local database.|Mã này không có trong cơ sở dữ liệu cục bộ.
無塵帽|Cleanroom hood|Mũ phòng sạch
頭套|Hood|Mũ
鞋套|Shoe covers|Bao giày
口罩|Mask|Khẩu trang
無塵衣|Cleanroom suit|Quần áo phòng sạch
手套|Gloves|Găng tay
無塵鞋|Cleanroom shoes|Giày phòng sạch
拍攝區域|Capture area|Khu vực chụp
相機設定|Camera settings|Cài đặt máy ảnh
拍攝倒數|Capture countdown|Đếm ngược khi chụp
立即拍攝|Capture now|Chụp ngay
自動儲存照片|Save photos automatically|Tự lưu ảnh
檢查畫面模式|Inspection view mode|Chế độ xem kiểm tra
正式|Standard|Chính thức
判讀模型|Classification model|Mô hình phân loại
V4.5.1 正式|V4.5.1 Standard|V4.5.1 Chính thức
V4.6 PPT136 測試|V4.6 PPT136 Test|V4.6 PPT136 Thử nghiệm
V4.7 測試|V4.7 Test|V4.7 Thử nghiệm
V4.7.1 測試|V4.7.1 Test|V4.7.1 Thử nghiệm
V4.7.2 黑帽優化|V4.7.2 Black hood optimization|V4.7.2 Tối ưu mũ đen
即時相機畫面|Live camera view|Hình ảnh máy ảnh trực tiếp
轉正後的即時相機畫面|Rotated live camera view|Hình ảnh trực tiếp đã xoay
秒後拍攝|seconds to capture|giây đến khi chụp
鏡頭縮放|Camera zoom|Thu phóng máy ảnh
縮小|Zoom out|Thu nhỏ
重設為一倍|Reset zoom to 1×|Đặt lại 1×
放大|Zoom in|Phóng to
穿戴檢查照片預覽|Inspection photo preview|Xem trước ảnh kiểm tra
穿戴檢查通過|Inspection passed|Kiểm tra đạt
啟用相機|Enable camera|Bật máy ảnh
無法啟用即時相機|Unable to start live camera|Không thể bật máy ảnh trực tiếp
正在準備辨識模型|Preparing recognition model|Đang chuẩn bị mô hình
辨識模型準備失敗|Model preparation failed|Chuẩn bị mô hình thất bại
照片無法顯示|Unable to display photo|Không thể hiển thị ảnh
啟動相機開始檢查|Start the camera to inspect|Bật máy ảnh để kiểm tra
也可以從相簿選擇照片|You can also select a photo from the gallery|Bạn cũng có thể chọn ảnh từ thư viện
從相簿選照片|Choose from gallery|Chọn từ thư viện
使用裝置相機|Use device camera|Dùng máy ảnh thiết bị
重新載入模型|Reload model|Tải lại mô hình
查看錯誤資訊|View error details|Xem thông tin lỗi
設定拍攝倒數|Set capture countdown|Đặt đếm ngược
循環拍攝倒數|Cycle capture delay|Đổi thời gian đếm ngược
相機選項|Camera options|Tùy chọn máy ảnh
切換前後鏡頭|Switch cameras|Đổi camera trước/sau
關閉相機|Close camera|Tắt máy ảnh
關閉|Close|Đóng
合格|Pass|Đạt
選擇照片|Select photo|Chọn ảnh
使用裝置相機拍照|Capture with device camera|Chụp bằng máy ảnh thiết bị
相機操作|Camera controls|Điều khiển máy ảnh
模型準備失敗，請重試|Model preparation failed. Try again.|Chuẩn bị mô hình thất bại. Hãy thử lại.
正在準備辨識模型，完成後即可拍照|Preparing model. Capture will be available shortly.|Đang chuẩn bị mô hình. Có thể chụp sau khi hoàn tất.
重新載入|Reload|Tải lại
拍照|Capture|Chụp ảnh
重新拍攝|Retake|Chụp lại
重新選擇照片|Select another photo|Chọn ảnh khác
再檢查一張|Inspect another|Kiểm tra ảnh khác
正在啟動…|Starting…|Đang khởi động…
啟動相機|Start camera|Bật máy ảnh
執行穿戴判定|Run inspection|Thực hiện kiểm tra
確認結果|Confirm result|Xác nhận kết quả
儲存中…|Saving…|Đang lưu…
關閉設定|Close settings|Đóng cài đặt
完成|Done|Hoàn tất
相簿|Gallery|Thư viện
設定|Settings|Cài đặt
立即|Now|Ngay
秒|seconds|giây
距離太近|Too close|Quá gần
全身未入鏡|Full body out of frame|Chưa thấy toàn thân
姿勢需調整|Adjust posture|Cần chỉnh tư thế
請後退一步|Please step back|Vui lòng lùi một bước
讓頭頂與鞋套完整入鏡|Keep your head and shoe covers fully in frame|Để đầu và bao giày nằm trọn trong khung hình
放下雙手，雙腳自然站立|Lower both hands and stand naturally|Hạ hai tay và đứng tự nhiên
手臂與身體稍微分開|Keep your arms slightly away from your body|Giữ tay hơi cách xa cơ thể
判定|Decision|Đánh giá
總計|Total|Tổng cộng
判定耗時|Decision timing|Thời gian đánh giá
自動儲存|Auto save|Tự lưu
手動儲存|Manual save|Lưu thủ công
Debug 檢視|Debug view|Xem gỡ lỗi
開發者檢視|Developer tools|Công cụ nhà phát triển
DEBUG 已啟用|DEBUG enabled|DEBUG đã bật
正式模式|Standard mode|Chế độ tiêu chuẩn
正常模式維持原本畫面；啟用 Debug 後，判定結果會改用獨立的診斷畫面。|The normal capture screen stays the same. When enabled, Debug opens a separate diagnostic result view.|Màn hình chụp thông thường giữ nguyên. Khi bật, Debug mở màn hình kết quả chẩn đoán riêng.
Debug 結果畫面|Debug result view|Màn hình kết quả Debug
開啟新版七項 ROI 預覽|Open new seven-ROI preview|Mở xem trước bảy ROI mới
5 秒後自動儲存並返回相機|Auto-save and return to camera in 5 seconds|Tự lưu và quay lại máy ảnh sau 5 giây
秒後拍攝|seconds to capture|giây đến khi chụp
站姿不符合檢查需求，請調整姿勢後重新拍攝。|Posture is unsuitable. Adjust your posture and retake the photo.|Tư thế chưa phù hợp. Hãy điều chỉnh và chụp lại.
照片品質或人體定位不足，請重新拍攝。|Image quality or body tracking is insufficient. Retake the photo.|Chất lượng ảnh hoặc định vị cơ thể chưa đủ. Hãy chụp lại.
辨識功能尚未完成，這張照片目前無法判定。|Recognition is incomplete. This photo cannot be assessed yet.|Nhận diện chưa hoàn tất. Chưa thể đánh giá ảnh này.
手動模擬結果，非 AI 判定；不會寫入正式檢查紀錄。|Manual simulation. This is not an AI result and will not be saved as an inspection.|Kết quả mô phỏng thủ công. Đây không phải kết quả AI và sẽ không lưu vào lịch sử chính thức.
口罩配戴與嘴部遮覆判定；鼻子露出可接受|Checks mask use and mouth coverage. An exposed nose is accepted.|Kiểm tra đeo khẩu trang và che miệng. Có thể để lộ mũi.
無法讀取本機資料庫中的檢查紀錄。|Unable to read local inspection records.|Không thể đọc bản ghi kiểm tra cục bộ.
無法讀取歷史紀錄。|Unable to read history.|Không thể đọc lịch sử.
無塵帽未通過|Cleanroom hood failed|Mũ phòng sạch không đạt
口罩未通過|Mask failed|Khẩu trang không đạt
無塵衣未通過|Cleanroom suit failed|Quần áo phòng sạch không đạt
手套未通過|Gloves failed|Găng tay không đạt
無塵鞋未通過|Cleanroom shoes failed|Giày phòng sạch không đạt
尚無可匯出的分析報告。完成照片分析後，診斷資料會暫存在本次 App 執行期間。|No report is available. Diagnostic data is kept during this app session after analysis.|Chưa có báo cáo để xuất. Dữ liệu chẩn đoán được lưu trong phiên ứng dụng sau khi phân tích.
尚無可匯出的分析報告。|No report is available.|Chưa có báo cáo để xuất.
診斷 JSON 已複製。|Diagnostic JSON copied.|Đã sao chép JSON chẩn đoán.
尚無可複製的分析報告。|No report to copy.|Chưa có báo cáo để sao chép.
已更新；到期紀錄會每日自動清除。|Updated. Expired records will be removed daily.|Đã cập nhật. Bản ghi hết hạn sẽ được xóa hằng ngày.
已設定為永久保留。|Set to keep indefinitely.|Đã đặt lưu vĩnh viễn.
拍攝照片會在確認檢查結果時一併存入相簿。|Captured photos will be saved to the gallery when the result is confirmed.|Ảnh chụp sẽ được lưu vào thư viện khi xác nhận kết quả.
相簿自動儲存已關閉。|Automatic gallery saving is off.|Đã tắt tự lưu vào thư viện.
無法判讀|Unable to assess|Không thể đánh giá
待確認|Review needed|Cần xác nhận
判定結果|Decision|Kết quả đánh giá
穿戴判定|PPE assessment|Đánh giá trang phục
判定檢視|Judgment review|Xem xét phán định
Debug 判定部位定位|Debug judgment region location|Debug định vị khu vực phán định
預設只看本次判定裁切，點選項目後再檢視部位細節。|Review the actual crops used for this decision, then select an item for details.|Xem các vùng cắt đã dùng cho lần đánh giá này, sau đó chọn hạng mục để xem chi tiết.
分析完成|Analysis complete|Phân tích hoàn tất
正式檢視|Standard view|Chế độ chính thức
影像檢視模式|Image review mode|Chế độ xem ảnh
判定框|Decision regions|Khung đánh giá
骨架|Skeleton|Khung xương
比較|Compare|So sánh
預設只顯示實際裁切範圍|Only the actual crop regions are shown by default|Mặc định chỉ hiển thị vùng cắt thực tế
只顯示人體 Pose 骨架|Show only the body pose skeleton|Chỉ hiển thị khung xương cơ thể
檢視校正候選與 PPE 比較框|Review calibrated candidates and PPE comparison boxes|Xem các vùng hiệu chỉnh và khung PPE so sánh
點選照片中的框線或右側項目，可查看對應的實際裁切內容。|Select a box in the photo or an item on the right to view its actual crop.|Chọn khung trên ảnh hoặc hạng mục bên phải để xem vùng cắt thực tế.
骨架定位資訊僅供 Debug 檢視。|Skeleton location data is for Debug review only.|Dữ liệu định vị khung xương chỉ dùng để xem Debug.
比較用候選框不影響正式判定結果。|Comparison candidate boxes do not affect the standard decision.|Khung ứng viên so sánh không ảnh hưởng đến kết quả chính thức.
目前沒有可顯示的判定框|No decision regions are available|Chưa có khung đánh giá để hiển thị
人體骨架資料尚未產生|Body skeleton data has not been generated|Chưa tạo dữ liệu khung xương cơ thể
比較候選框尚未產生|Comparison candidate boxes have not been generated|Chưa tạo khung ứng viên so sánh
定位狀態|Location status|Trạng thái định vị
左右各一框|One box for each hand|Mỗi tay một khung
左右手各一框|One box per hand|Mỗi tay một khung
左右腳各一框|One box per foot|Mỗi chân một khung
部分定位|Partially located|Định vị một phần
未定位|Not located|Chưa định vị
定位|Location|Định vị
ROI 座標|ROI coordinates|Tọa độ ROI
ROI 來源|ROI source|Nguồn ROI
YOLO11n 直接定位|Located directly by YOLO11n|Định vị trực tiếp bằng YOLO11n
顯示手部低分候選|Show low-confidence hand candidates|Hiển thị ứng viên tay có độ tin cậy thấp
低分候選載入中|Loading low-confidence candidates|Đang tải ứng viên độ tin cậy thấp
低分候選載入失敗|Could not load low-confidence candidates|Không tải được ứng viên độ tin cậy thấp
橘色虛線為低分候選，不影響正式判定|Orange dashed boxes are low-confidence candidates and do not affect the decision|Khung nét đứt màu cam là ứng viên độ tin cậy thấp, không ảnh hưởng kết quả
Pose 備援|Pose fallback|Dự phòng Pose
來源未記錄|Source not recorded|Chưa ghi nhận nguồn
左手|Left hand|Tay trái
右手|Right hand|Tay phải
本次實際裁切|Actual crop used|Vùng cắt thực tế
目前選取部位的實際裁切|Actual crop for the selected region|Vùng cắt thực tế của vị trí đã chọn
選取照片框線查看裁切|Select a photo box to view its crop|Chọn khung trên ảnh để xem vùng cắt
骨架與校正前後候選框集中在「比較」頁，不與主判定框同時疊圖。|Skeleton and pre/post-calibration candidates are grouped under Compare, separate from the decision regions.|Khung xương và ứng viên trước/sau hiệu chỉnh nằm trong mục So sánh, tách khỏi khung đánh giá chính.
項完成|items complete|hạng mục hoàn tất
待複核|Needs review|Cần xem lại
部分項目需要人工複核|Some items need manual review|Một số mục cần xem lại thủ công
判定證據|Decision evidence|Bằng chứng đánh giá
完整判定|Full assessment|Đánh giá đầy đủ
分析區域|Analysis regions|Vùng phân tích
分數|Score|Điểm
門檻|Threshold|Ngưỡng
模型|Model|Mô hình
自動|Automatic|Tự động
重試|Retry|Thử lại
設定失敗|Settings failed|Cài đặt thất bại
匯出失敗|Export failed|Xuất thất bại
已下載|Downloaded|Đã tải xuống
正在讀取|Loading|Đang tải
分析中…|Analyzing…|Đang phân tích…
偵測人體中…|Detecting body…|Đang phát hiện cơ thể…
人體定位完成|Body tracking complete|Đã định vị cơ thể
人體定位失敗|Body tracking failed|Định vị cơ thể thất bại
人體定位原因：|Body tracking reason: |Lý do định vị cơ thể:
人體定位：|Body tracking: |Định vị cơ thể:
偵測到|Detected|Phát hiện
個人，請讓畫面中只留一人。| people. Keep only one person in frame.| người. Chỉ để một người trong khung.
· 穩定|· Stable|· Ổn định
幀|frames|khung hình
對應項目：|Corresponding item: |Hạng mục tương ứng:
部分定位點可見度不足 ·|Some landmarks have low visibility ·|Một số điểm định vị chưa rõ ·
相機已啟用|Camera active|Máy ảnh đang bật
前鏡頭|Front camera|Camera trước
後鏡頭|Rear camera|Camera sau
正在啟動相機…|Starting camera…|Đang bật máy ảnh…
影像已載入|Image loaded|Đã tải ảnh
相機尚未啟用|Camera inactive|Máy ảnh chưa bật
相機權限未開啟，請在 Safari 允許此網站使用相機。|Camera permission is denied. Allow camera access in Safari.|Chưa cấp quyền máy ảnh. Hãy cho phép truy cập trong Safari.
找不到可用的相機。|No camera is available.|Không tìm thấy máy ảnh.
相機啟動失敗，請確認權限後再試一次。|Camera could not start. Check permissions and try again.|Không thể bật máy ảnh. Kiểm tra quyền rồi thử lại.
無法切換鏡頭，請確認裝置是否支援其他相機。|Could not switch cameras. Check device support.|Không thể đổi camera. Hãy kiểm tra thiết bị có hỗ trợ không.
拍攝照片失敗，請再試一次。|Capture failed. Try again.|Chụp ảnh thất bại. Hãy thử lại.
照片讀取失敗，請改選其他圖片。|Could not read the photo. Select another image.|Không đọc được ảnh. Hãy chọn ảnh khác.
判定服務執行失敗。|Inspection failed.|Kiểm tra thất bại.
儲存失敗，請確認本機資料庫後再試一次。|Save failed. Check the local database and try again.|Lưu thất bại. Kiểm tra cơ sở dữ liệu cục bộ rồi thử lại.
目前使用 MANUAL 固定 ROI|Using manual fixed ROIs|Đang dùng ROI cố định thủ công
人體定位模型載入失敗|Body tracking model could not load|Không tải được mô hình định vị cơ thể
照片讀取失敗，無法執行人體定位|Could not read the image for body tracking|Không đọc được ảnh để định vị cơ thể
人物定位暫時無法使用，請稍後重試|Person tracking is temporarily unavailable. Try again later.|Định vị người tạm thời không khả dụng. Hãy thử lại sau.
請調整拍攝距離，讓全身完整入鏡後重新拍攝|Adjust the distance to show the full body, then retake the photo.|Điều chỉnh khoảng cách để thấy toàn thân rồi chụp lại.
請一次拍攝一人，並讓全身完整入鏡|Capture one person at a time with the full body visible.|Mỗi lần chỉ chụp một người và lấy đủ toàn thân.
檢查姿勢未符合要求，請調整後重新拍攝|Adjust the inspection posture and retake the photo.|Điều chỉnh tư thế kiểm tra rồi chụp lại.
正在將照片存入相簿…|Saving photo to gallery…|Đang lưu ảnh vào thư viện…
正在開啟照片分享…|Opening photo sharing…|Đang mở chia sẻ ảnh…
請在分享面板選擇「儲存影像」存入相簿。|Choose Save Image in the share panel to save to the gallery.|Chọn Lưu ảnh trong bảng chia sẻ để lưu vào thư viện.
已取消分享，照片尚未存入相簿。|Sharing canceled. The photo was not saved to the gallery.|Đã hủy chia sẻ. Ảnh chưa được lưu vào thư viện.
有項目缺少可分析的 ROI、模型特徵或有效分數。|Some items lack an analyzable ROI, model features or a valid score.|Một số mục thiếu ROI, đặc trưng mô hình hoặc điểm hợp lệ.
尚有項目需要人工確認|Some items need manual review.|Một số mục cần kiểm tra thủ công.
請面向鏡頭站好，雙手自然下垂並分開、雙腳自然站立，再拍攝。|Face the camera, keep your hands relaxed and apart, and stand naturally before taking the photo.|Đứng hướng về máy ảnh, thả lỏng và tách hai tay, đứng tự nhiên rồi chụp.
請往後退一步，確認頭頂、雙手和鞋子都在畫面內，再重新拍攝。|Step back and ensure your head, hands and shoes are visible, then retake the photo.|Lùi lại và đảm bảo đầu, hai tay và giày đều trong khung rồi chụp lại.
請讓其他人離開畫面後重新拍攝。|Ask other people to leave the frame, then retake the photo.|Hãy để người khác ra khỏi khung rồi chụp lại.
請調整距離與站位後重新拍攝。|Adjust your distance and position, then retake the photo.|Điều chỉnh khoảng cách và vị trí rồi chụp lại.
模擬結果不會保存至歷史紀錄|Simulation results are not saved to history.|Kết quả mô phỏng không được lưu vào lịch sử.
無法比較|Unable to compare|Không thể so sánh
· 證據不足，請人工覆核。|· Insufficient evidence. Review manually.|· Chưa đủ bằng chứng. Hãy kiểm tra thủ công.
無法判定|Unknown|Chưa xác định
左手套|Left glove|Găng tay trái
右手套|Right glove|Găng tay phải
左鞋|Left shoe|Giày trái
右鞋|Right shoe|Giày phải
領口|Collar|Cổ áo
左袖|Left sleeve|Tay áo trái
右袖|Right sleeve|Tay áo phải
衣身|Garment body|Thân áo
無塵上衣|Cleanroom top|Áo phòng sạch
STATISTICS OVERVIEW|STATISTICS OVERVIEW|TỔNG QUAN THỐNG KÊ
FAILURE BREAKDOWN|FAILURE BREAKDOWN|CHI TIẾT KHÔNG ĐẠT
RECENT FAILED CHECKS|RECENT FAILED CHECKS|KIỂM TRA KHÔNG ĐẠT GẦN ĐÂY
DAILY INSPECTION TREND|DAILY INSPECTION TREND|XU HƯỚNG KIỂM TRA HẰNG NGÀY
INSPECTION ARCHIVE|INSPECTION ARCHIVE|LỊCH SỬ KIỂM TRA
RECORD DETAILS|RECORD DETAILS|CHI TIẾT BẢN GHI
OPERATOR|OPERATOR|NGƯỜI VẬN HÀNH
PHOTO EVIDENCE|PHOTO EVIDENCE|ẢNH BẰNG CHỨNG
DEVICE PREFERENCES|DEVICE PREFERENCES|TÙY CHỌN THIẾT BỊ
PHOTO STORAGE|PHOTO STORAGE|LƯU ẢNH
DIAGNOSTICS|DIAGNOSTICS|CHẨN ĐOÁN
DEVELOPER TOOLS|DEVELOPER TOOLS|CÔNG CỤ PHÁT TRIỂN
ABOUT|ABOUT|GIỚI THIỆU
`.trim().split('\n').map(line => line.split('|'))

const catalogs = {
  en: new Map(rows.map(([source, en]) => [source, en])),
  vi: new Map(rows.map(([source, , vi]) => [source, vi])),
}
const keys = [...new Set(rows.map(([source]) => source))].sort((a, b) => b.length - a.length)
const caches = { en: new Map(), vi: new Map() }

export function translateText(value, language) {
  if (typeof value !== 'string' || language === 'zh-TW') return value
  const catalog = catalogs[language]
  if (!catalog) return value
  if (catalog.has(value)) return catalog.get(value)
  if (!/[\u3400-\u9fff]/u.test(value)) return value
  const reviewCount = value.match(/^(\d+) 項待複核$/u)
  if (reviewCount) {
    const count = Number(reviewCount[1])
    return language === 'en'
      ? `${count} ${count === 1 ? 'item needs' : 'items need'} review`
      : `${count} mục cần xem lại`
  }
  const itemReason = value.match(/^(頭套|口罩|無塵衣|手套|鞋套)(未符合規範|需要人工確認)$/u)
  if (itemReason) {
    const label = catalog.get(itemReason[1])
    const reason = language === 'en'
      ? (itemReason[2] === '未符合規範' ? 'does not meet requirements' : 'needs manual review')
      : (itemReason[2] === '未符合規範' ? 'không đạt yêu cầu' : 'cần kiểm tra thủ công')
    return label + ' ' + reason
  }
  const cache = caches[language]
  if (cache.has(value)) return cache.get(value)
  let result = catalog.get(value)
  if (!result) {
    // Handle labels embedded in dynamic messages without changing the underlying record.
    result = value
    for (const key of keys) {
      if (result.includes(key)) result = result.split(key).join(catalog.get(key))
    }
  }
  if (cache.size > 2000) cache.clear()
  cache.set(value, result)
  return result
}
