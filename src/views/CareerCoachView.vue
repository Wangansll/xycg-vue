<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref } from 'vue'
import PageHead from '../components/PageHead.vue'
import MarkdownView from '../components/xiaoqi/MarkdownView.vue'
import ResumeDiagnosis from '../components/career/ResumeDiagnosis.vue'
import MockInterview from '../components/career/MockInterview.vue'

const tab = ref<'resume' | 'interview'>('resume')
const copied = ref('')
const outputCard = ref<HTMLElement | null>(null)
const interviewCard = ref<HTMLElement | null>(null)
const thread = ref<HTMLElement | null>(null)
let copyTimer: number | null = null

async function copyText(text: string, key: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    copied.value = key
    if (copyTimer) window.clearTimeout(copyTimer)
    copyTimer = window.setTimeout(() => {
      copied.value = ''
    }, 1600)
  } catch {
    copied.value = ''
  }
}

async function scrollThread(): Promise<void> {
  await nextTick()
  if (thread.value) thread.value.scrollTop = thread.value.scrollHeight
}

async function runDiagnose(diagnose: () => Promise<boolean>): Promise<void> {
  await nextTick()
  outputCard.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  await diagnose()
  await nextTick()
  outputCard.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

async function runStart(start: () => Promise<boolean>): Promise<void> {
  await nextTick()
  interviewCard.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  await start()
  await scrollThread()
}

async function runSend(sendAnswer: () => Promise<boolean>): Promise<void> {
  await sendAnswer()
  await scrollThread()
}

onBeforeUnmount(() => {
  if (copyTimer) window.clearTimeout(copyTimer)
})
</script>

<template>
  <PageHead
    crumb="求职准备"
    title="求职助手"
    sub="简历诊断和模拟面试都在这里；AI 只做训练反馈，不接招聘系统、不代投递。"
  >
    <template #meta><b>2</b>项训练</template>
  </PageHead>

  <div class="container coach-wrap">
    <div class="coach-tabs" role="tablist" aria-label="求职助手功能">
      <button
        type="button"
        role="tab"
        :aria-selected="tab === 'resume'"
        :class="{ on: tab === 'resume' }"
        @click="tab = 'resume'"
      >
        简历诊断
      </button>
      <button
        type="button"
        role="tab"
        :aria-selected="tab === 'interview'"
        :class="{ on: tab === 'interview' }"
        @click="tab = 'interview'"
      >
        模拟面试
      </button>
    </div>

    <ResumeDiagnosis v-slot="{ coach, diagnose, clear }">
      <section v-show="tab === 'resume'" class="coach-grid">
        <div class="coach-card">
          <div class="coach-card-h">
            <span class="coach-no">01</span>
            <div>
              <h2>贴简历，选岗位</h2>
              <p>先把岗位写准，诊断才有意义。</p>
            </div>
          </div>

          <label class="coach-field">
            <span>目标岗位</span>
            <input v-model="coach.role" type="text" maxlength="40" placeholder="例：前端开发实习生" />
          </label>

          <label class="coach-field">
            <span>简历正文</span>
            <textarea
              v-model="coach.resumeText"
              rows="13"
              maxlength="12000"
              placeholder="教育经历、项目、实习、技能、获奖……直接粘贴文字即可。"
            ></textarea>
          </label>

          <div class="coach-actions">
            <span class="coach-hint">{{ coach.chars }} 字 · 别放身份证号、手机号</span>
            <button type="button" class="btn" :disabled="coach.busy" @click="runDiagnose(diagnose)">
              {{ coach.busy ? '诊断中…' : '开始诊断' }}
            </button>
          </div>
          <p class="coach-privacy">内容只用于本次 AI 诊断，不会提交到招聘网站；请不要贴敏感个人信息。</p>
        </div>

        <div ref="outputCard" class="coach-card coach-output">
          <div class="coach-card-h">
            <span class="coach-no">02</span>
            <div>
              <h2>诊断结果</h2>
              <p>先改最影响投递的三处，不要整篇重写。</p>
            </div>
            <button
              v-if="coach.result"
              type="button"
              class="coach-mini"
              @click="copyText(coach.result, 'resume')"
            >
              {{ copied === 'resume' ? '已复制' : '复制' }}
            </button>
          </div>

          <div v-if="coach.error" class="coach-error">{{ coach.error }}</div>
          <div v-else-if="coach.busy" class="coach-loading">
            <i></i><i></i><i></i>
            <span>正在按岗位拆简历…</span>
          </div>
          <div v-else-if="coach.result" class="coach-md">
            <MarkdownView :blocks="coach.blocks" />
          </div>
          <div v-else class="coach-empty">
            <b>还没诊断</b>
            <p>贴一段真实简历，我会标出匹配点、优先修改和可以直接替换的写法。</p>
            <button v-if="coach.resumeText" type="button" class="coach-link" @click="clear">清空结果</button>
          </div>
        </div>
      </section>
    </ResumeDiagnosis>

    <MockInterview v-slot="{ coach, start, sendAnswer, reset, blocksOf }">
      <section v-show="tab === 'interview'" class="coach-grid">
        <div class="coach-card">
          <div class="coach-card-h">
            <span class="coach-no">01</span>
            <div>
              <h2>定岗位和轮次</h2>
              <p>五问一轮，按你的回答追问。</p>
            </div>
          </div>

          <label class="coach-field">
            <span>目标岗位</span>
            <input v-model="coach.role" type="text" maxlength="40" placeholder="例：前端开发实习生" />
          </label>

          <label class="coach-field">
            <span>面试轮次</span>
            <select v-model="coach.round">
              <option>技术面</option>
              <option>项目面</option>
              <option>HR 面</option>
            </select>
          </label>

          <div class="coach-pills" aria-label="面试提示">
            <span>一次一问</span>
            <span>答完即评</span>
            <span>共 {{ coach.maxQuestions }} 问</span>
          </div>

          <button type="button" class="btn coach-full" :disabled="coach.busy" @click="runStart(start)">
            {{ coach.started ? '重新开始' : '开始模拟面试' }}
          </button>
          <p class="coach-privacy">AI 面试官不会保存记录；刷新页面即清空。</p>
        </div>

        <div ref="interviewCard" class="coach-card coach-interview">
          <div class="coach-card-h">
            <span class="coach-no">02</span>
            <div>
              <h2>面试记录</h2>
              <p v-if="coach.started">已答 {{ coach.answered }} / {{ coach.maxQuestions }} 题</p>
              <p v-else>开始后，面试官会先让你做自我介绍。</p>
            </div>
            <button v-if="coach.started" type="button" class="coach-mini" @click="reset">清空</button>
          </div>

          <div v-if="coach.error" class="coach-error">{{ coach.error }}</div>

          <div v-if="!coach.started" class="coach-empty coach-empty-interview">
            <b>还没开始</b>
            <p>左边选好岗位和轮次，点“开始模拟面试”。每答完一题，面试官会先点评，再问下一题。</p>
          </div>

          <template v-else>
            <div ref="thread" class="coach-thread" aria-live="polite">
              <div
                v-for="(message, index) in coach.messages"
                :key="index"
                class="coach-msg"
                :class="message.role"
              >
                <div class="coach-msg-h">{{ message.role === 'assistant' ? '面试官' : '我' }}</div>
                <div class="coach-bubble">
                  <MarkdownView :blocks="blocksOf(message.text)" />
                </div>
              </div>
              <div v-if="coach.busy" class="coach-thinking">
                <i></i><i></i><i></i>
                <span>
                  {{ coach.answered >= coach.maxQuestions ? '正在整理面试总评…' : '面试官正在想下一题…' }}
                </span>
              </div>
            </div>

            <form v-if="!coach.finished" class="coach-answer" @submit.prevent="runSend(sendAnswer)">
              <textarea
                v-model="coach.answer"
                rows="3"
                maxlength="2000"
                placeholder="先想 30 秒，再答；可以写具体项目、你的动作和结果。"
              ></textarea>
              <button type="submit" class="btn" :disabled="coach.busy || !coach.answer.trim()">
                {{ coach.busy ? '等待面试官…' : '提交回答' }}
              </button>
            </form>
            <div v-else class="coach-finished">
              这轮面试结束了。把“面试总评”里的三条改进拿去改简历或练下一轮，别只看分数。
              <button type="button" class="coach-link" @click="reset">再来一轮</button>
            </div>
          </template>
        </div>
      </section>
    </MockInterview>

    <p class="coach-footnote">
      AI 训练建议仅供参考，不代表真实面试结果；求职信息以学校就业网和企业官方公告为准。
    </p>
  </div>
</template>

<style scoped>
.coach-wrap {
  padding-top: 26px;
  padding-bottom: 58px;
}
.coach-tabs {
  display: flex;
  gap: 8px;
  border-bottom: 1px solid var(--line);
  margin-bottom: 18px;
}
.coach-tabs button {
  position: relative;
  border: 0;
  background: transparent;
  color: var(--mute);
  font: inherit;
  font-size: 14px;
  padding: 10px 4px 12px;
  margin-right: 22px;
  cursor: pointer;
}
.coach-tabs button::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: -1px;
  height: 2px;
  background: transparent;
  border-radius: 2px;
}
.coach-tabs button.on {
  color: var(--ink);
  font-weight: 700;
}
.coach-tabs button.on::after {
  background: var(--orange);
}
.coach-grid {
  display: grid;
  grid-template-columns: minmax(0, 0.95fr) minmax(0, 1.05fr);
  gap: 18px;
  align-items: start;
}
.coach-card {
  min-width: 0;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: 16px;
  padding: 22px;
  box-shadow: 0 12px 28px rgba(35, 45, 65, 0.04);
}
.coach-card-h {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin-bottom: 18px;
}
.coach-no {
  flex: none;
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: 9px;
  background: var(--blue-soft);
  color: var(--blue);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.04em;
}
.coach-card-h h2 {
  margin: 0;
  font-size: 17px;
  line-height: 1.35;
}
.coach-card-h p {
  margin: 4px 0 0;
  color: var(--mute);
  font-size: 12.5px;
  line-height: 1.5;
}
.coach-mini {
  margin-left: auto;
  flex: none;
  border: 1px solid var(--line);
  background: #fff;
  color: var(--mute);
  border-radius: 7px;
  padding: 5px 9px;
  font-size: 12px;
  cursor: pointer;
}
.coach-mini:hover {
  color: var(--blue);
  border-color: #cfdcf2;
}
.coach-field {
  display: block;
  margin-bottom: 14px;
}
.coach-field > span {
  display: block;
  margin-bottom: 6px;
  color: var(--ink-2);
  font-size: 12.5px;
  font-weight: 600;
}
.coach-field input,
.coach-field textarea,
.coach-field select,
.coach-answer textarea {
  width: 100%;
  box-sizing: border-box;
  border: 1px solid var(--line);
  border-radius: 9px;
  background: #fff;
  color: var(--ink);
  font: inherit;
  font-size: 13px;
  line-height: 1.7;
  padding: 9px 11px;
  outline: none;
}
.coach-field textarea {
  resize: vertical;
  min-height: 190px;
}
.coach-field input:focus,
.coach-field textarea:focus,
.coach-field select:focus,
.coach-answer textarea:focus {
  border-color: #9fbce8;
  box-shadow: 0 0 0 3px rgba(44, 95, 168, 0.08);
}
.coach-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.coach-hint {
  color: var(--mute);
  font-size: 11.5px;
}
.coach-actions .btn {
  flex: none;
}
.coach-privacy {
  margin: 12px 0 0;
  color: var(--mute);
  font-size: 11.5px;
  line-height: 1.6;
}
.coach-output {
  min-height: 548px;
}
.coach-empty {
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: flex-start;
  min-height: 360px;
  padding: 12px 4px;
  color: var(--mute);
}
.coach-empty b {
  color: var(--ink);
  font-size: 16px;
}
.coach-empty p {
  max-width: 330px;
  margin: 8px 0 0;
  font-size: 13px;
  line-height: 1.8;
}
.coach-link {
  border: 0;
  background: transparent;
  color: var(--blue);
  font: inherit;
  font-size: 12.5px;
  padding: 7px 0;
  cursor: pointer;
}
.coach-loading {
  display: flex;
  align-items: center;
  gap: 5px;
  min-height: 360px;
  color: var(--mute);
  font-size: 12.5px;
}
.coach-loading i,
.coach-thinking i {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--orange);
  animation: coach-dot 0.9s ease-in-out infinite;
}
.coach-loading i:nth-child(2),
.coach-thinking i:nth-child(2) {
  animation-delay: 0.12s;
}
.coach-loading i:nth-child(3),
.coach-thinking i:nth-child(3) {
  animation-delay: 0.24s;
}
.coach-loading span {
  margin-left: 5px;
}
@keyframes coach-dot {
  0%,
  100% {
    opacity: 0.35;
    transform: translateY(0);
  }
  50% {
    opacity: 1;
    transform: translateY(-2px);
  }
}
.coach-error {
  margin: 8px 0 0;
  border: 1px solid #f0c9bd;
  background: #fff8f5;
  color: #a14a31;
  border-radius: 9px;
  padding: 9px 11px;
  font-size: 12.5px;
  line-height: 1.7;
}
.coach-md {
  color: var(--ink-2);
  font-size: 13.5px;
  line-height: 1.85;
}
.coach-md :deep(h2),
.coach-md :deep(h3),
.coach-md :deep(h5) {
  color: var(--ink);
  font-size: 15px;
  margin: 18px 0 7px;
}
.coach-md :deep(h2:first-child),
.coach-md :deep(h3:first-child),
.coach-md :deep(h5:first-child) {
  margin-top: 0;
}
.coach-md :deep(p) {
  margin: 7px 0;
}
.coach-md :deep(ul),
.coach-md :deep(ol) {
  margin: 7px 0;
  padding-left: 21px;
}
.coach-md :deep(li) {
  margin: 4px 0;
}
.coach-md :deep(strong) {
  color: var(--ink);
}
.coach-md :deep(blockquote) {
  margin: 10px 0;
  padding: 8px 12px;
  border-left: 3px solid #d7e2f1;
  background: #f7f9fc;
  color: var(--mute);
}
.coach-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
  margin: 8px 0 20px;
}
.coach-pills span {
  border: 1px solid #eadfce;
  border-radius: 999px;
  color: var(--mute);
  background: #fdfaf5;
  font-size: 11.5px;
  padding: 5px 9px;
}
.coach-full {
  width: 100%;
}
.coach-interview {
  min-height: 548px;
  display: flex;
  flex-direction: column;
}
.coach-empty-interview {
  flex: 1;
  min-height: 300px;
}
.coach-thread {
  flex: 1;
  min-height: 260px;
  max-height: 470px;
  overflow: auto;
  padding: 2px 3px 8px;
  scroll-behavior: smooth;
}
.coach-msg {
  margin-bottom: 14px;
}
.coach-msg-h {
  margin-bottom: 5px;
  color: var(--mute);
  font-size: 11.5px;
}
.coach-msg.user .coach-msg-h {
  text-align: right;
}
.coach-bubble {
  width: fit-content;
  max-width: 100%;
  border-radius: 13px;
  padding: 10px 12px;
  background: #f6f8fb;
  border: 1px solid #edf0f4;
  color: var(--ink-2);
  font-size: 13px;
  line-height: 1.8;
}
.coach-msg.user .coach-bubble {
  margin-left: auto;
  background: var(--blue);
  border-color: var(--blue);
  color: #fff;
}
.coach-bubble :deep(p) {
  margin: 0 0 5px;
}
.coach-bubble :deep(p:last-child) {
  margin-bottom: 0;
}
.coach-bubble :deep(strong) {
  color: inherit;
}
.coach-bubble :deep(h2),
.coach-bubble :deep(h3),
.coach-bubble :deep(h5) {
  margin: 8px 0 4px;
  font-size: 13.5px;
  line-height: 1.5;
}
.coach-bubble :deep(h2:first-child),
.coach-bubble :deep(h3:first-child),
.coach-bubble :deep(h5:first-child) {
  margin-top: 0;
}
.coach-bubble :deep(ul),
.coach-bubble :deep(ol) {
  margin: 4px 0;
  padding-left: 18px;
}
.coach-thinking {
  display: flex;
  align-items: center;
  gap: 5px;
  color: var(--mute);
  font-size: 12px;
  padding: 8px 2px;
}
.coach-thinking span {
  margin-left: 5px;
}
.coach-answer {
  border-top: 1px solid var(--line);
  margin-top: 8px;
  padding-top: 13px;
}
.coach-answer textarea {
  resize: vertical;
  min-height: 76px;
}
.coach-answer .btn {
  margin-top: 9px;
}
.coach-finished {
  border-top: 1px solid var(--line);
  margin-top: 8px;
  padding-top: 13px;
  color: var(--mute);
  font-size: 12.5px;
  line-height: 1.75;
}
.coach-finished .coach-link {
  padding-left: 0;
}
.coach-footnote {
  margin: 20px 0 0;
  color: var(--mute);
  font-size: 11.5px;
  line-height: 1.7;
}

@media (max-width: 900px) {
  .coach-grid {
    grid-template-columns: 1fr;
  }
  .coach-output,
  .coach-interview {
    min-height: 0;
  }
  .coach-empty,
  .coach-loading,
  .coach-empty-interview {
    min-height: 220px;
  }
}

@media (max-width: 560px) {
  .coach-wrap {
    padding-top: 19px;
  }
  .coach-card {
    border-radius: 13px;
    padding: 17px;
  }
  .coach-card-h h2 {
    font-size: 16px;
  }
  .coach-actions {
    align-items: flex-start;
    flex-direction: column;
  }
  .coach-actions .btn {
    width: 100%;
  }
}
</style>
