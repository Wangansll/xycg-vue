<script setup lang="ts">
import type { InlineToken } from '../../lib/markdown'

defineOptions({ name: 'MarkdownInline' })
defineProps<{ tokens: InlineToken[] }>()
</script>

<template>
  <template v-for="(token, index) in tokens" :key="index">
    <code v-if="token.type === 'code'">{{ token.text }}</code>
    <strong v-else-if="token.type === 'strong'">
      <MarkdownInline :tokens="token.tokens" />
    </strong>
    <em v-else-if="token.type === 'em'">
      <MarkdownInline :tokens="token.tokens" />
    </em>
    <a v-else-if="token.type === 'link'" :href="token.href" target="_blank" rel="noopener noreferrer">
      <MarkdownInline :tokens="token.tokens" />
    </a>
    <template v-else>{{ token.text }}</template>
  </template>
</template>
