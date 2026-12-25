<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PageHead from '../components/PageHead.vue'
import { http } from '../api/client'
import { errorMessage } from '../lib/errors'
import { useAuthStore } from '../stores/auth'

interface FeedbackKindOption {
  value: 'bug' | 'content' | 'suggestion' | 'other'
  label: string
  hint: string
}

const CONTENT_MIN = 5
const CONTENT_MAX = 2000
const CONTACT_MAX = 190
const PAGE_URL_MAX = 500

const kinds: FeedbackKindOption[] = [
  { value: 'bug', label: '功能问题', hint: '页面打不开、按钮没反应、数据不对' },
  { value: 'content', label: '内容纠错', hint: '新闻、攻略或资料有误 / 已过时' },
  { value: 'suggestion', label: '功能建议', hint: '希望新增或改进的功能' },
  { value: 'other', label: '其他', hint: '其他想告诉我们的事' },
]

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()

const kind = ref<FeedbackKindOption['value']>('bug')
const content = ref('')
const contact = ref('')
const pageUrl = ref('')
const submitting = ref(false)
const submitted = ref(false)
const successId = ref('')
const error = ref('')
const textareaRef = ref<HTMLTextAreaElement | null>(null)

const trimmedContent = computed(() => content.value.trim())
const contentLength = computed(() => trimmedContent.value.length)
const loggedInName = computed(() => {
  const user = auth.user
  if (!user) return ''
  if (user.name && user.username && user.name !== user.username) {
    return `${user.name}（${user.username}）`
  }
  return user.name || user.username || '已登录用户'
})

/** 当前页面地址：优先 ?from=，其次上一个站内页面（history.state.back），最后是当前路由 fullPath。 */
function resolvePageUrl(): string {
  const from = route.query.from
  if (typeof from === 'string' && from.startsWith('/') && !from.startsWith('//')) {
    return from.slice(0, PAGE_URL_MAX)
  }
  if (typeof window !== 'undefined') {
    const back = (window.history.state as { back?: unknown } | null)?.back
    if (
      typeof back === 'string' &&
      back.startsWith('/') &&
      !back.startsWith('//') &&
      !back.startsWith('/feedback')
    ) {
      return back.slice(0, PAGE_URL_MAX)
    }
  }
  const current = router.currentRoute.value
  return (current.fullPath || current.path || '').slice(0, PAGE_URL_MAX)
}

function validate(): string {
  if (!kinds.some((item) => item.value === kind.value)) return '请选择反馈类型'
  const length = trimmedContent.value.length
  if (length === 0) return '请填写反馈内容'
  if (length < CONTENT_MIN) return `反馈内容至少需要 ${CONTENT_MIN} 个字，请再补充一些细节`
  if (length > CONTENT_MAX) return `反馈内容不能超过 ${CONTENT_MAX} 个字`
  if (contact.value.trim().length > CONTACT_MAX) return `联系方式不能超过 ${CONTACT_MAX} 个字符`
  return ''
}

async function submit(): Promise<void> {
  if (submitting.value) return
  error.value = ''
  const problem = validate()
  if (problem) {
    error.value = problem
    return
  }
  submitting.value = true
  try {
    const { data } = await http.post<{ ok: boolean; id?: string }>('/feedback', {
      kind: kind.value,
      content: trimmedContent.value,
      contact: contact.value.trim() || undefined,
      pageUrl: pageUrl.value.slice(0, PAGE_URL_MAX) || undefined,
    })
    successId.value = typeof data?.id === 'string' ? data.id : ''
    content.value = ''
    contact.value = ''
    submitted.value = true
    await nextTick()
  } catch (err) {
    error.value = errorMessage(err, '提交失败，请稍后再试')
  } finally {
    submitting.value = false
  }
}

async function writeAnother(): Promise<void> {
  submitted.value = false
  successId.value = ''
  error.value = ''
  await nextTick()
  textareaRef.value?.focus()
}

watch([kind, content, contact], () => {
  if (error.value) error.value = ''
})

onMounted(async () => {
  pageUrl.value = resolvePageUrl()
  // 只用于在表单顶部显示当前登录用户名；未登录或账号服务不可用时仍可匿名提交。
  try {
    await auth.restore()
  } catch {
    /* 匿名提交不受影响 */
  }
})
</script>

<template>
  <PageHead
    crumb="意见反馈"
    title="意见反馈"
    sub="功能故障、内容纠错、功能建议，都可以在这里告诉我们。本站是个人整理的校园信息站，非学校官方渠道。"
  />

  <div class="container fb-page">
    <div class="fb-grid">
      <aside class="fb-aside">
        <span class="eyebrow">帮助我们做得更好</span>
        <h2>发现的问题，<br /><span>欢迎告诉我们。</span></h2>
        <p class="fb-lead">
          每一条反馈都会进入后台人工查看。描述越具体（在哪个页面、做了什么、看到了什么），越容易定位和修复。
        </p>
        <ul class="fb-points">
          <li><b>01</b><span>功能问题：页面报错、按钮无响应、数据展示异常</span></li>
          <li><b>02</b><span>内容纠错：新闻、攻略、资料有误或已过时，请附上页面地址</span></li>
          <li><b>03</b><span>功能建议与其他想法，同样欢迎</span></li>
        </ul>
        <p class="fb-note">联系方式仅用于回复本次反馈，请勿填写密码、验证码等敏感信息。</p>
      </aside>

      <section v-if="submitted" class="fb-card fb-success" role="status" aria-live="polite">
        <div class="fb-success-icon" aria-hidden="true">✓</div>
        <h2>反馈已提交</h2>
        <p>感谢你的反馈，我们已收到并会尽快查看处理。</p>
        <p v-if="successId" class="fb-success-id">
          反馈编号：<code>{{ successId }}</code>
        </p>
        <div class="fb-success-actions">
          <RouterLink class="fb-btn fb-btn-ghost" to="/home">返回首页</RouterLink>
          <button type="button" class="fb-btn" @click="writeAnother">继续反馈</button>
        </div>
      </section>

      <section v-else class="fb-card" :aria-busy="submitting">
        <div class="fb-account">
          <template v-if="auth.user">
            <span class="fb-account-dot" aria-hidden="true"></span>
            <span
              >当前已登录：<b>{{ loggedInName }}</b
              >，反馈会关联到你的账号。</span
            >
          </template>
          <template v-else>
            <span>
              未登录也可以提交；
              <RouterLink :to="{ path: '/login', query: { redirect: '/feedback' } }">登录</RouterLink>
              后反馈会关联到你的账号。
            </span>
          </template>
        </div>

        <form class="fb-form" novalidate @submit.prevent="submit">
          <fieldset class="fb-fieldset">
            <legend>反馈类型 <em>必选</em></legend>
            <div class="fb-kinds">
              <button
                v-for="item in kinds"
                :key="item.value"
                type="button"
                class="fb-kind"
                :class="{ on: kind === item.value }"
                :aria-pressed="kind === item.value"
                :disabled="submitting"
                @click="kind = item.value"
              >
                <b>{{ item.label }}</b>
                <span>{{ item.hint }}</span>
              </button>
            </div>
          </fieldset>

          <label class="fb-field" for="fb-content">
            <span class="fb-label">反馈内容 <em>5-2000 字</em></span>
            <textarea
              id="fb-content"
              ref="textareaRef"
              v-model="content"
              name="content"
              rows="7"
              :maxlength="CONTENT_MAX"
              placeholder="请描述遇到的问题或建议：在哪个页面？做了什么操作？期望的结果是什么？"
              :disabled="submitting"
              aria-describedby="fb-content-count"
              required
            ></textarea>
            <span
              id="fb-content-count"
              class="fb-count"
              :class="{ warn: contentLength > 0 && contentLength < CONTENT_MIN }"
            >
              {{ contentLength }} / {{ CONTENT_MAX }}
              <template v-if="contentLength > 0 && contentLength < CONTENT_MIN">
                · 至少 {{ CONTENT_MIN }} 字
              </template>
            </span>
          </label>

          <label class="fb-field" for="fb-contact">
            <span class="fb-label">联系方式 <em>可选</em></span>
            <input
              id="fb-contact"
              v-model="contact"
              name="contact"
              type="text"
              autocomplete="email"
              :maxlength="CONTACT_MAX"
              placeholder="邮箱 / QQ / 微信等，方便我们回复你"
              :disabled="submitting"
            />
          </label>

          <div class="fb-pageurl">
            <span class="fb-pageurl-label">附带页面</span>
            <code v-if="pageUrl">{{ pageUrl }}</code>
            <span v-else class="fb-muted">未识别到来源页面</span>
            <span class="fb-pageurl-hint">提交时会自动带上，便于定位问题</span>
          </div>

          <p v-if="error" class="fb-error" role="alert">{{ error }}</p>

          <div class="fb-actions">
            <button class="fb-submit" type="submit" :disabled="submitting">
              {{ submitting ? '提交中…' : '提交反馈' }}
            </button>
            <span class="fb-privacy">反馈内容仅用于排查问题与改进本站功能。</span>
          </div>
        </form>
      </section>
    </div>
  </div>
</template>

<style scoped>
.fb-page {
  padding-top: 8px;
  padding-bottom: 44px;
}

.fb-grid {
  max-width: 1020px;
  margin: 26px auto 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(340px, 470px);
  gap: 48px;
  align-items: start;
}

.fb-aside {
  padding-top: 22px;
}

.fb-aside .eyebrow {
  display: inline-block;
  color: var(--blue);
  font-size: 11.5px;
  font-weight: 700;
  letter-spacing: 2px;
}

.fb-aside h2 {
  margin: 16px 0 14px;
  color: var(--ink);
  font-size: 38px;
  line-height: 1.2;
  letter-spacing: -1px;
}

.fb-aside h2 span {
  color: var(--blue);
}

.fb-lead {
  max-width: 460px;
  margin: 0;
  color: var(--sub);
  font-size: 14px;
  line-height: 1.9;
}

.fb-points {
  list-style: none;
  margin: 24px 0 0;
  padding: 0;
  display: grid;
  gap: 10px;
}

.fb-points li {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  color: var(--ink-2);
  font-size: 12.5px;
  line-height: 1.75;
}

.fb-points b {
  flex: 0 0 auto;
  padding-top: 2px;
  color: var(--orange);
  font-size: 10.5px;
  letter-spacing: 1.5px;
}

.fb-note {
  margin: 24px 0 0;
  padding: 10px 12px;
  border-left: 3px solid var(--orange);
  border-radius: 0 10px 10px 0;
  background: var(--orange-soft);
  color: #82501b;
  font-size: 12px;
  line-height: 1.7;
}

.fb-card {
  min-width: 0;
  padding: 26px 30px;
  border: 1px solid rgba(186, 165, 122, 0.42);
  border-radius: 20px;
  background: rgba(255, 252, 244, 0.94);
  box-shadow: 0 26px 60px -34px rgba(45, 35, 20, 0.38);
}

.fb-account {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-bottom: 18px;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--blue-soft);
  color: var(--ink-2);
  font-size: 12.5px;
  line-height: 1.7;
}

.fb-account-dot {
  flex: 0 0 auto;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #3c9a62;
}

.fb-account b {
  color: var(--blue);
}

.fb-account a {
  color: var(--blue);
  font-weight: 700;
  text-decoration: underline;
  text-underline-offset: 2px;
}

.fb-form {
  display: grid;
  gap: 16px;
}

.fb-fieldset {
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

.fb-fieldset legend {
  margin-bottom: 8px;
  padding: 0;
  color: var(--ink-2);
  font-size: 12.5px;
  font-weight: 700;
}

.fb-fieldset legend em,
.fb-label em {
  margin-left: 5px;
  color: var(--mute);
  font-size: 11px;
  font-style: normal;
  font-weight: 400;
}

.fb-kinds {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.fb-kind {
  display: grid;
  gap: 2px;
  padding: 10px 12px;
  border: 1px solid #d8cdbb;
  border-radius: 11px;
  background: #fffefb;
  color: var(--ink-2);
  text-align: left;
  transition:
    border-color 0.15s ease,
    background 0.15s ease,
    box-shadow 0.15s ease;
}

.fb-kind b {
  font-size: 13px;
}

.fb-kind span {
  color: var(--mute);
  font-size: 11px;
  line-height: 1.5;
}

.fb-kind:hover:not(:disabled) {
  border-color: #bbb09c;
}

.fb-kind.on {
  border-color: var(--blue);
  background: var(--blue-soft);
  box-shadow: inset 0 0 0 1px var(--blue);
}

.fb-kind.on b {
  color: var(--blue);
}

.fb-kind.on span {
  color: #52698c;
}

.fb-kind:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

.fb-field {
  display: grid;
  gap: 7px;
  color: var(--ink-2);
  font-size: 12.5px;
  font-weight: 700;
}

.fb-field textarea,
.fb-field input {
  width: 100%;
  border: 1px solid #d8cdbb;
  border-radius: 10px;
  outline: 0;
  background: #fffefb;
  color: var(--ink);
  font: inherit;
  font-size: 13.5px;
  font-weight: 400;
  transition:
    border-color 0.15s ease,
    box-shadow 0.15s ease;
}

.fb-field textarea {
  min-height: 164px;
  padding: 11px 12px;
  line-height: 1.75;
  resize: vertical;
}

.fb-field input {
  height: 42px;
  padding: 0 12px;
}

.fb-field textarea::placeholder,
.fb-field input::placeholder {
  color: #a39b8c;
}

.fb-field textarea:focus,
.fb-field input:focus {
  border-color: #9fb5d6;
  box-shadow: 0 0 0 3px rgba(23, 63, 122, 0.1);
}

.fb-field textarea:disabled,
.fb-field input:disabled {
  opacity: 0.7;
}

.fb-count {
  color: var(--mute);
  font-size: 11.5px;
  font-weight: 400;
  line-height: 1.6;
  text-align: right;
}

.fb-count.warn {
  color: #a8691f;
}

.fb-pageurl {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  padding: 9px 12px;
  border: 1px dashed rgba(186, 165, 122, 0.6);
  border-radius: 10px;
  background: rgba(255, 253, 247, 0.8);
  color: var(--sub);
  font-size: 12px;
  line-height: 1.6;
}

.fb-pageurl-label {
  color: var(--ink-2);
  font-weight: 700;
}

.fb-pageurl code {
  padding: 1px 6px;
  border-radius: 5px;
  background: var(--blue-soft);
  color: var(--blue);
  font-size: 11.5px;
  overflow-wrap: anywhere;
}

.fb-pageurl-hint {
  margin-left: auto;
  color: var(--mute);
  font-size: 11px;
}

.fb-muted {
  color: var(--mute);
}

.fb-error {
  margin: 0;
  padding: 9px 11px;
  border: 1px solid rgba(180, 60, 40, 0.24);
  border-radius: 8px;
  background: rgba(251, 233, 227, 0.72);
  color: #a33a24;
  font-size: 12.5px;
  line-height: 1.65;
}

.fb-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 14px;
}

.fb-submit {
  height: 44px;
  padding: 0 30px;
  border-radius: 10px;
  background: var(--blue);
  color: #fff;
  font-size: 14px;
  font-weight: 700;
  transition: background 0.15s ease;
}

.fb-submit:hover:not(:disabled) {
  background: var(--blue-2);
}

.fb-submit:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

.fb-privacy {
  color: var(--mute);
  font-size: 11.5px;
  line-height: 1.6;
}

.fb-success {
  display: grid;
  justify-items: center;
  gap: 10px;
  padding: 42px 30px;
  text-align: center;
}

.fb-success-icon {
  display: inline-grid;
  place-items: center;
  width: 56px;
  height: 56px;
  border-radius: 50%;
  background: var(--blue-soft);
  color: var(--blue);
  font-size: 26px;
  font-weight: 700;
}

.fb-success h2 {
  margin: 6px 0 0;
  color: var(--ink);
  font-size: 22px;
  letter-spacing: -0.3px;
}

.fb-success p {
  margin: 0;
  color: var(--sub);
  font-size: 13px;
  line-height: 1.8;
}

.fb-success-id code {
  padding: 1px 6px;
  border-radius: 5px;
  background: var(--blue-soft);
  color: var(--blue);
  font-size: 12px;
  overflow-wrap: anywhere;
}

.fb-success-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
  margin-top: 12px;
}

.fb-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 42px;
  padding: 0 24px;
  border-radius: 10px;
  background: var(--blue);
  color: #fff;
  font-size: 13.5px;
  font-weight: 700;
  transition:
    background 0.15s ease,
    border-color 0.15s ease,
    color 0.15s ease;
}

.fb-btn:hover {
  background: var(--blue-2);
}

.fb-btn-ghost {
  border: 1px solid #d8cdbb;
  background: #fffefb;
  color: var(--ink-2);
}

.fb-btn-ghost:hover {
  border-color: var(--blue);
  background: #fffefb;
  color: var(--blue);
}

.fb-kind:focus-visible,
.fb-submit:focus-visible,
.fb-btn:focus-visible,
.fb-account a:focus-visible {
  outline: 2px solid var(--blue);
  outline-offset: 2px;
  border-radius: 6px;
}

@media (max-width: 900px) {
  .fb-grid {
    grid-template-columns: minmax(0, 1fr);
    gap: 22px;
    margin-top: 18px;
  }

  .fb-aside {
    padding-top: 6px;
  }

  .fb-aside h2 {
    font-size: 30px;
  }

  .fb-points,
  .fb-note {
    margin-top: 16px;
  }
}

@media (max-width: 560px) {
  .fb-page {
    padding-bottom: 18px;
  }

  .fb-card {
    padding: 20px 16px;
    border-radius: 16px;
  }

  .fb-kinds {
    grid-template-columns: minmax(0, 1fr);
  }

  .fb-pageurl-hint {
    margin-left: 0;
    width: 100%;
  }

  .fb-actions {
    flex-direction: column;
    align-items: stretch;
  }

  .fb-submit {
    width: 100%;
  }

  .fb-privacy {
    text-align: center;
  }

  .fb-success {
    padding: 32px 18px;
  }
}
</style>
