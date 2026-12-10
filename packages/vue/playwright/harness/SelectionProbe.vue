<script setup lang="ts">
import { useTextSelection } from '../../src/composables/useTextSelection'

const { selection } = useTextSelection()
</script>

<template>
  <output data-testid="selection">{{ selection?.text ?? 'none' }}</output>
</template>
