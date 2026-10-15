import { createApp } from 'vue'
import { Capacitor } from '@capacitor/core'
import { defineCustomElements } from 'jeep-sqlite/loader'
import App from './App.vue'
import router from './router'
import { initializeDatabase } from './services/database'

function startApp() {
  if (Capacitor.getPlatform() === 'web') {
    defineCustomElements(window)
    document.body.appendChild(document.createElement('jeep-sqlite'))
  }

  createApp(App).use(router).mount('#app')

  initializeDatabase().catch((error) => {
    console.error('SQLite 初始化失敗：', error)
  })
}

startApp()
