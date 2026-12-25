<script setup lang="ts">
withDefaults(defineProps<{ kbCount: number | null; docCount?: number | null; mode?: 'chat' | 'guide' }>(), {
  docCount: null,
  mode: 'chat',
})

const emit = defineEmits<{ ask: [text: string] }>()

const guidePresets = ['请假怎么办理', '补考与缓考怎么申请', '重修怎么报名', '成绩单与在读证明怎么开']
</script>

<template>
  <div class="xq-welcome">
    <div class="xq-welcome-top">
      <span class="xq-kicker">{{ mode === 'guide' ? 'XIAOQI / 办事模式' : 'XIAOQI / 学姐在线' }}</span>
      <span class="xq-stamp"
        >{{ mode === 'guide' ? '指南' : '校情' }}<br /><b>{{
          (mode === 'guide' ? docCount : kbCount) ?? '—'
        }}</b>
        条</span
      >
    </div>

    <template v-if="mode === 'guide'">
      <h2>要办什么事？</h2>
      <div class="xq-hello">
        我只查办事指南：流程、材料、地点、截止时间，资料里没写就直接说没写。不代办、不提交、不查审批进度。
      </div>
      <div class="xq-guide-presets">
        <button v-for="item in guidePresets" :key="item" type="button" @click="emit('ask', item)">
          {{ item }}
        </button>
      </div>
      <p class="xq-tip">下面的回答只依据校内公开文件，末尾会标出处。</p>
    </template>

    <template v-else>
      <h2>今天想聊点什么？</h2>
      <div class="xq-hello">
        我是小栖，在这所学校待了几年。学校的事先查收录，找不到就直说；闲话、翻译、看图也能接两句——嘴有点毒，正事不糊弄。
      </div>
      <p class="xq-tip">左边挑一句，或直接在下面写。学校的事有出处，没有的我会直说。</p>
    </template>

    <div class="xq-disclaimer">AI 生成 · 校园事实以出处为准</div>
  </div>
</template>

<style scoped>
.xq-guide-presets {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 14px 0 4px;
}
.xq-guide-presets button {
  border: 1px solid var(--line, #e4ddcf);
  background: #fff;
  color: var(--ink-2, #4b453d);
  border-radius: 999px;
  padding: 7px 12px;
  font-size: 12.5px;
  cursor: pointer;
}
.xq-guide-presets button:hover {
  border-color: var(--orange, #e86a33);
  color: var(--orange, #e86a33);
}
</style>
