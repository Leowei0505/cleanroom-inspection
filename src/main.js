import { createApp } from 'vue'
import { Capacitor } from '@capacitor/core'
import { defineCustomElements } from 'jeep-sqlite/loader'
import App from './App.vue'
import router from './router'
import { initializeDatabase } from './services/database'
import { translate } from './services/displayPreferences.js'
import './assets/styles/DisplayTheme.css'

async function prepareWebDatabase() {
  defineCustomElements(window)

  const sqliteElement = document.createElement('jeep-sqlite')
  sqliteElement.wasmPath = `${import.meta.env.BASE_URL}assets`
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

  const app = createApp(App)
  app.config.globalProperties.$tr = translate
  const preventContentExtraction = (event) => event.preventDefault()
  for (const eventName of ['copy', 'cut', 'contextmenu', 'dragstart', 'selectstart']) {
    document.addEventListener(eventName, preventContentExtraction, true)
  }
  app.use(router).mount('#app')
  if (Capacitor.getPlatform() === 'android') {
    requestAnimationFrame(() => {
      import('./services/ai/inspectionStartup.js')
        .then(({ warmInspection }) => warmInspection())
        .catch(error => console.warn('Inspection preloading failed', error))
    })
  }
}

startApp()
