<template>
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <template v-if="name === 'gallery'"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8.5" cy="9" r="1.5"/><path d="m4 17 5-5 3 3 3-4 6 6"/></template>
    <template v-else-if="name === 'flip'"><path d="M4 9a8 8 0 0 1 14-3l2 3m0-5v5h-5M20 15a8 8 0 0 1-14 3l-2-3m0 5v-5h5"/></template>
    <template v-else-if="name === 'settings'"><path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="2.5" fill="var(--icon-bg, #252525)"/><circle cx="15" cy="17" r="2.5" fill="var(--icon-bg, #252525)"/></template>
    <template v-else-if="name === 'stats'"><path d="M4 20h16M7 16v-5m5 5V5m5 11V8"/></template>
    <template v-else-if="name === 'inspect'"><rect x="3" y="6" width="18" height="14" rx="3"/><path d="m7 6 2-3h6l2 3"/><circle cx="12" cy="13" r="3.5"/></template>
    <template v-else-if="name === 'history'"><path d="M3 12a9 9 0 1 0 3-7L3 8m0-5v5h5m4-2v6l4 2"/></template>
    <template v-else-if="name === 'timer'"><circle cx="12" cy="13" r="8"/><path d="M9 2h6m-3 0v3m0 4v4l3 2"/></template>
    <template v-else-if="name === 'menu'"><circle v-for="point in [[7,6],[17,6],[7,12],[17,12],[7,18],[17,18]]" :key="point.join()" :cx="point[0]" :cy="point[1]" r="1.4" fill="currentColor" stroke="none"/></template>
    <template v-else-if="name === 'camera'"><rect x="3" y="6" width="18" height="14" rx="3"/><path d="m7 6 2-3h6l2 3"/><circle cx="12" cy="13" r="3.5"/></template>
  </svg>
</template>

<script setup>
defineProps({ name: { type: String, required: true } })
</script>
