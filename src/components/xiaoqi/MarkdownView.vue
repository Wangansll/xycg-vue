<script setup lang="ts">
import type { BlockToken } from '../../lib/markdown'
import MarkdownInline from './MarkdownInline.vue'

defineProps<{ blocks: BlockToken[] }>()
</script>

<template>
  <template v-for="(block, index) in blocks" :key="index">
    <p v-if="block.type === 'paragraph'"><MarkdownInline :tokens="block.tokens" /></p>
    <h5 v-else-if="block.type === 'heading'"><MarkdownInline :tokens="block.tokens" /></h5>
    <ul v-else-if="block.type === 'list' && !block.ordered">
      <li v-for="(item, itemIndex) in block.items" :key="itemIndex">
        <template v-for="(line, lineIndex) in item" :key="lineIndex">
          <br v-if="lineIndex > 0" />
          <MarkdownInline :tokens="line" />
        </template>
      </li>
    </ul>
    <ol v-else-if="block.type === 'list'">
      <li v-for="(item, itemIndex) in block.items" :key="itemIndex">
        <template v-for="(line, lineIndex) in item" :key="lineIndex">
          <br v-if="lineIndex > 0" />
          <MarkdownInline :tokens="line" />
        </template>
      </li>
    </ol>
    <blockquote v-else-if="block.type === 'blockquote'">
      <MarkdownInline :tokens="block.tokens" />
    </blockquote>
    <pre v-else-if="block.type === 'code'"><code>{{ block.text }}</code></pre>
    <hr v-else-if="block.type === 'hr'" />
  </template>
</template>
