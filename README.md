# 無塵衣穿戴檢查系統

Vue 3 + Vite + JavaScript 前端骨架，透過 Vue Router 提供穿戴檢查、歷史紀錄、紀錄詳細頁與系統設定。進入 `/` 會直接顯示穿戴檢查。Android 專案由 Capacitor 管理；目前沒有後端、AI 模型或資料庫，歷史紀錄使用前端假資料。

## 畫面樣式

每個畫面各有一份同名 CSS，修改頁面時可直接開啟對應檔案：

| Vue 畫面 | CSS |
| --- | --- |
| `InspectionView.vue` | `src/assets/styles/InspectionView.css` |
| `HistoryView.vue` | `src/assets/styles/HistoryView.css` |
| `HistoryDetailView.vue` | `src/assets/styles/HistoryDetailView.css` |
| `SettingsView.vue` | `src/assets/styles/SettingsView.css` |

共用版面樣式放在 `App.vue`，頂部導覽樣式放在 `src/components/common/AppHeader.vue`。

所有 Vue 單檔元件都依照 `<template>`、`<script>`、`<style>` 的順序排列。class 會使用具體的元件名稱；子元素與狀態採用 `元件__子元素--狀態` 命名，例如 `camera-frame__corner--top-left`。每個頁面的根 class（例如 `.inspection-view`）也會在對應的 View CSS 中明確定義。

## 開發

```sh
npm install
npm run dev
```

## 建置與同步 Android

```sh
npm run build
npx cap sync android
```

修改網頁程式後，重新 build 並 sync，將最新 `dist` 複製到 Android 專案。

## Android Studio

先安裝 Android Studio，並在 SDK Manager 安裝 Android SDK 與 Emulator。再執行：

```sh
npx cap open android
```

在 Android Studio 開啟專案後，從 **Tools → Device Manager** 建立平板模擬器，按下 Run 選擇模擬器即可測試。首次開啟時 Android Studio 會同步 Gradle 並安裝所需 SDK 元件。
