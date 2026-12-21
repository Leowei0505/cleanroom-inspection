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
  app.use(router).mount('#app')
  // The inspection page prepares its own models in sequence. Avoid a second
  // concurrent warmup on mobile browsers, where memory is more constrained.
  if (import.meta.env.VITE_GITHUB_PAGES !== 'true') {
    window.setTimeout(() => { void warmupAiInference() }, 0)
  }
}

async function warmupAiInference() {
  try {
    const [{ detectPose }, { inferMobileNetEmbeddingFromImage }] = await Promise.all([
      import('./services/ai/poseService'),
      import('./services/ai/mobilenetFeatureService'),
    ])
    const canvas = document.createElement('canvas')
    canvas.width = 224
    canvas.height = 224
    const context = canvas.getContext('2d', { alpha: false })
    if (!context) return
    context.fillStyle = 'rgb(127,127,127)'
    context.fillRect(0, 0, canvas.width, canvas.height)

    // Prime the local CPU models after the UI mounts so the first selected photo
    // does not pay model and WebAssembly initialization costs.
    await detectPose(canvas)
    await inferMobileNetEmbeddingFromImage(canvas)
  } catch (error) {
    console.warn('AI Demo 預熱未完成，將於需要時重新載入模型。', error)
  }
}

startApp()
