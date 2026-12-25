<script setup lang="ts">
import type { NewsComment } from '../../api/types'

defineOptions({ name: 'CommentNode' })

withDefaults(
  defineProps<{
    comment: NewsComment
    depth?: number
  }>(),
  { depth: 0 },
)

const emit = defineEmits<{
  reply: [id: string]
}>()
</script>

<template>
  <article class="comment-node" :class="`comment-depth-${Math.min(depth, 4)}`">
    <div class="comment-avatar">{{ comment.author.slice(0, 1) }}</div>
    <div class="comment-main">
      <div class="comment-head">
        <b>{{ comment.author }}</b>
        <span>{{ comment.createdAt }}</span>
        <button type="button" @click="emit('reply', comment.id)">回复</button>
      </div>
      <p class="comment-body">{{ comment.content }}</p>

      <div v-if="comment.replies?.length" class="comment-children">
        <CommentNode
          v-for="child in comment.replies"
          :key="child.id"
          :comment="child"
          :depth="depth + 1"
          @reply="emit('reply', $event)"
        />
      </div>
    </div>
  </article>
</template>
