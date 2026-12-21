<template>
  <span class="rotating-label" :aria-label="translatedText">
    <span v-if="language !== 'zh-TW'" class="rotating-label__plain" aria-hidden="true">{{ translatedText }}</span>
    <span class="rotating-label__cells" :class="{ 'rotating-label__cells--translated': language !== 'zh-TW' }" aria-hidden="true">
      <span v-for="(character, index) in Array.from(translatedText)" :key="index" class="rotating-label__cell">
        <span class="rotating-label__character">{{ character === ' ' ? '\u00a0' : character }}</span>
      </span>
    </span>
  </span>
</template>

<script setup>
import { computed } from 'vue'
import { language, translate } from '../../services/displayPreferences.js'

const props = defineProps({ text: { type: String, required: true } })
const translatedText = computed(() => translate(props.text))
</script>

<style>
.rotating-label { display: inline-flex; align-items: center; white-space: nowrap; }
.rotating-label__cells { display: contents; }
.rotating-label__cells--translated { display: none; }
@media (orientation: landscape) and (pointer: coarse) and (max-height: 600px) {
  .app-shell--inspection .rotating-label__plain { display: none; }
  .app-shell--inspection .rotating-label__cells--translated { display: contents; }
}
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
