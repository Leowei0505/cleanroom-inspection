import { createRouter, createWebHashHistory, createWebHistory } from 'vue-router'

const router = createRouter({
  history: import.meta.env.VITE_GITHUB_PAGES === 'true'
    ? createWebHashHistory(import.meta.env.BASE_URL)
    : createWebHistory(),
  routes: [
    { path: '/', redirect: '/statistics' },
    { path: '/statistics', name: 'statistics', component: () => import('../views/StatisticsView.vue') },
    { path: '/inspection', name: 'inspection', component: () => import('../views/InspectionView.vue') },
    { path: '/history', name: 'history', component: () => import('../views/HistoryView.vue') },
    { path: '/history/:id', name: 'history-detail', component: () => import('../views/HistoryDetailView.vue') },
    { path: '/settings', name: 'settings', component: () => import('../views/SettingsView.vue') },
  ],
  scrollBehavior: () => ({ top: 0 }),
})

export default router
