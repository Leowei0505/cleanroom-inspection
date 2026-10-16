import { createApp } from 'vue'
import { Capacitor } from '@capacitor/core'
import { defineCustomElements } from 'jeep-sqlite/loader'
import App from './App.vue'
import router from './router'
import { initializeDatabase } from './services/database'

async function prepareWebDatabase() {
  defineCustomElements(window)

  const sqliteElement = document.createElement('jeep-sqlite')
  document.body.appendChild(sqliteElement)
  await customElements.whenDefined('jeep-sqlite')
  await sqliteElement.componentOnReady?.()

  const startedAt = Date.now()
  while (!(await sqliteElement.isStoreOpen())) {
    if (Date.now() - startedAt > 5000) {
      throw new Error('jeep-sqlite 本機資料庫尚未準備完成。')
    }
    await new Promise((resolve) => window.setTimeout(resolve, 25))
  }
}

function startApp() {
  if (Capacitor.getPlatform() === 'web') {
    prepareWebDatabase()
      .then(() => initializeDatabase())
      .catch((error) => {
        console.error('SQLite 初始化失敗：', error)
      })
  } else {
    initializeDatabase().catch((error) => {
      console.error('SQLite 初始化失敗：', error)
    })
  }

  createApp(App).use(router).mount('#app')
}

startApp()
