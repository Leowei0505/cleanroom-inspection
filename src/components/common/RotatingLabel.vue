<template>
  <span class="rotating-label" :aria-label="text">
    <span v-for="(character, index) in Array.from(text)" :key="index" class="rotating-label__cell" aria-hidden="true">
      <span class="rotating-label__character">{{ character === ' ' ? '\u00a0' : character }}</span>
    </span>
  </span>
</template>

<script setup>
defineProps({ text: { type: String, required: true } })
</script>

<style>
.rotating-label { display: inline-flex; align-items: center; white-space: nowrap; }
/* Only reverse the visual order when the first cell lands at the bottom. */
@media (pointer: coarse) and (max-width: 600px), (pointer: coarse) and (max-height: 600px) {
  .app-shell--inspection .rotating-label {
    flex-direction: var(--inspection-physical-order, var(--inspection-label-order, row));
  }
}
.rotating-label__cell { display: inline-grid; place-items: center; }
.rotating-label__character {
  display: inline-block;
  transform: rotate(var(--inspection-control-rotation, 0deg));
  transform-origin: center;
  transition: transform 180ms ease-out;
}
.rotating-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  transform: rotate(var(--inspection-control-rotation, 0deg));
  transform-origin: center;
  transition: transform 180ms ease-out;
}
@media (prefers-reduced-motion: reduce) {
  .rotating-label__character, .rotating-icon { transition: none; }
}
</style>
