<script setup lang="ts">
/** A title in pieces that stay whole. Chinese has no spaces, so a browser would break it inside a word. */
defineProps<{ text: string }>()
</script>

<template><template v-for="(part, i) in text.split('|')" :key="i"><span>{{ part.trimEnd() }}</span>{{ part.endsWith(' ') ? ' ' : '' }}</template></template>

<style scoped>
span { display: inline-block; max-width: 100%; }
</style>
