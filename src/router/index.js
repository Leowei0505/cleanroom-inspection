import { createRouter, createWebHistory } from 'vue-router'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'inspection-home', component: () => import('../views/InspectionView.vue') },
    { path: '/inspection', name: 'inspection', component: () => import('../views/InspectionView.vue') },
    { path: '/history', name: 'history', component: () => import('../views/HistoryView.vue') },
    { path: '/history/:id', name: 'history-detail', component: () => import('../views/HistoryDetailView.vue') },
    { path: '/settings', name: 'settings', component: () => import('../views/SettingsView.vue') },
  ],
  scrollBehavior: () => ({ top: 0 }),
})

export default router
