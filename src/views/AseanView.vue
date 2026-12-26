<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import CloudHero from '../components/CloudHero.vue'
import {
  ASEAN_CHECKLIST,
  ASEAN_COUNTRIES,
  ASEAN_DENOMS,
  ASEAN_GUIDE,
  ASEAN_NEWS,
  ASEAN_NEWS_AT,
  ASEAN_PHRASES,
  ASEAN_POLICY_CHECKED,
} from '../data/asean'
import type { AseanCountry } from '../data/asean'
import { personalScopeId, readScopedItem, writeScopedItem } from '../lib/personalScope'

const FX_URL = 'https://open.er-api.com/v6/latest/CNY'
const CHECK_KEY = 'xycg_asean_check_v1'

const now = ref(new Date())
let clockTimer = 0
let fxAbort: AbortController | null = null
let fxRequest = 0

const beijingTime = computed(() => timeText(now.value, 8))
const beijingDate = computed(() => dateText(zoned(now.value, 8)))
const search = ref('')
const selectedCountry = ref<AseanCountry | null>(null)
const closeButton = ref<HTMLButtonElement | null>(null)

const fxAmount = ref(100)
const fxMode = ref<'out' | 'in'>('out')
const fxCode = ref('THB')
const rates = ref<Record<string, number>>({})
const fxStatus = ref<'loading' | 'ok' | 'error'>('loading')
const fxError = ref('')
const fxUpdated = ref('')

const phraseGroup = ref(0)
const copied = ref('')
let copiedTimer = 0

const checked = ref<boolean[]>(ASEAN_CHECKLIST.map(() => false))
const checkedCount = computed(() => checked.value.filter(Boolean).length)
const checkedPercent = computed(() => Math.round((checkedCount.value / ASEAN_CHECKLIST.length) * 100))

const filteredCountries = computed(() => {
  const keyword = search.value.trim().toLowerCase()
  if (!keyword) return ASEAN_COUNTRIES
  return ASEAN_COUNTRIES.filter((country) =>
    [country.n, country.en, country.cap, country.cur, country.curName]
      .join(' ')
      .toLowerCase()
      .includes(keyword),
  )
})

const safeAmount = computed(() => {
  const value = Number(fxAmount.value)
  return Number.isFinite(value) && value > 0 ? value : 0
})
const selectedFxCountry = computed(
  () => ASEAN_COUNTRIES.find((country) => country.cur === fxCode.value) || ASEAN_COUNTRIES[0],
)
const fxInResult = computed(() => {
  const rate = rates.value[fxCode.value]
  if (!rate) return null
  return safeAmount.value / rate
})

const guideSections = computed(() => ASEAN_GUIDE.filter((section) => section.k !== 'news'))

const sectionLinks = [
  { id: 'asean-fx', label: '汇率' },
  { id: 'asean-phrases', label: '短语' },
  { id: 'asean-clocks', label: '时差' },
  { id: 'asean-countries', label: '十国' },
  { id: 'asean-checklist', label: '清单' },
  { id: 'asean-guide', label: '指南' },
  { id: 'asean-news', label: '动态' },
]

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

function zoned(date: Date, offset: number): Date {
  const utc = date.getTime() + date.getTimezoneOffset() * 60000
  return new Date(utc + offset * 3600000)
}

function timeText(date: Date, offset: number): string {
  const local = zoned(date, offset)
  return `${pad2(local.getHours())}:${pad2(local.getMinutes())}:${pad2(local.getSeconds())}`
}

function dateText(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

function clockText(country: AseanCountry): string {
  return timeText(now.value, country.tz)
}

function money(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—'
  const digits = Math.abs(value) >= 1000 ? 0 : Math.abs(value) >= 1 ? 2 : 4
  return value.toLocaleString('zh-CN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
}

function formatUpdated(raw?: string, unix?: number): string {
  const date = raw ? new Date(raw) : unix ? new Date(unix * 1000) : new Date()
  if (Number.isNaN(date.getTime())) return '刚刚'
  return date
    .toLocaleString('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
    .replace(/\//g, '-')
}

function scrollTo(id: string): void {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

function selectFxCode(code: string): void {
  fxCode.value = code
}

async function loadFx(): Promise<void> {
  const request = ++fxRequest
  fxAbort?.abort()
  fxAbort = new AbortController()
  const controller = fxAbort
  const timeout = window.setTimeout(() => controller.abort(), 9000)
  fxStatus.value = 'loading'
  fxError.value = ''

  try {
    const response = await fetch(FX_URL, { signal: controller.signal, cache: 'no-store' })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const data = (await response.json()) as {
      result?: string
      rates?: Record<string, number>
      time_last_update_utc?: string
      time_last_update_unix?: number
    }
    if (request !== fxRequest) return
    if (data.result !== 'success' || !data.rates) throw new Error('汇率数据格式异常')
    rates.value = data.rates
    fxUpdated.value = formatUpdated(data.time_last_update_utc, data.time_last_update_unix)
    fxStatus.value = 'ok'
  } catch (error) {
    if (request !== fxRequest) return
    fxStatus.value = 'error'
    fxError.value =
      error instanceof DOMException && error.name === 'AbortError'
        ? '汇率请求超时，请稍后重试。'
        : '汇率暂时取不到，可能被网络或浏览器拦截。'
  } finally {
    window.clearTimeout(timeout)
  }
}

async function copyPhrase(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    copied.value = `已复制：${text}`
  } catch {
    copied.value = '浏览器不允许自动复制，请手动选中文本。'
  }
  window.clearTimeout(copiedTimer)
  copiedTimer = window.setTimeout(() => {
    copied.value = ''
  }, 2600)
}

function resetChecklist(): void {
  checked.value = ASEAN_CHECKLIST.map(() => false)
}

function openCountry(country: AseanCountry): void {
  selectedCountry.value = country
}

function closeCountry(): void {
  selectedCountry.value = null
}

function handleKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') closeCountry()
}

watch(selectedCountry, async (value) => {
  document.body.classList.toggle('no-scroll', Boolean(value))
  if (value) {
    await nextTick()
    closeButton.value?.focus()
  }
})

watch(
  checked,
  (value) => {
    // 存储被禁用时 writeScopedItem 返回 false，勾选仍然只在当前页面有效。
    writeScopedItem(CHECK_KEY, JSON.stringify(value))
  },
  { deep: true },
)

function loadChecklist(): void {
  try {
    const raw = readScopedItem(CHECK_KEY)
    if (!raw) {
      checked.value = ASEAN_CHECKLIST.map(() => false)
      return
    }
    const saved = JSON.parse(raw) as unknown
    if (Array.isArray(saved)) {
      checked.value = ASEAN_CHECKLIST.map((_, index) => Boolean(saved[index]))
    }
  } catch {
    // 忽略损坏的本机清单。
  }
}

watch(personalScopeId, loadChecklist)

onMounted(() => {
  clockTimer = window.setInterval(() => {
    now.value = new Date()
  }, 1000)

  loadChecklist()

  window.addEventListener('keydown', handleKeydown)
  void loadFx()
})

onBeforeUnmount(() => {
  window.clearInterval(clockTimer)
  window.clearTimeout(copiedTimer)
  window.removeEventListener('keydown', handleKeydown)
  fxAbort?.abort()
  document.body.classList.remove('no-scroll')
})
</script>

<template>
  <CloudHero
    theme="forest"
    kicker="ASEAN · SOUTHEAST ASIA"
    title="中国 / 东盟"
    sub="从南宁出发，往南走。汇率、时差、十国国情、常用短语与出行清单，一页备齐；签证与口岸政策以官方公告为准。"
  >
    <template #actions>
      <button class="cloud-hero__action" type="button" @click="scrollTo('asean-fx')">汇率换算</button>
      <button class="cloud-hero__action is-ghost" type="button" @click="scrollTo('asean-countries')">
        十国速查
      </button>
      <button class="cloud-hero__action is-ghost" type="button" @click="scrollTo('asean-guide')">
        东盟指南
      </button>
    </template>
    <template #aside>
      <b>{{ beijingTime }}</b>
      <span>北京时间 · {{ beijingDate }}</span>
      <em>10 国 · 约 6.8 亿人</em>
    </template>
  </CloudHero>

  <nav class="asean-nav" aria-label="东盟页内导航">
    <div class="container asean-nav__in">
      <button
        v-for="link in sectionLinks"
        :key="link.id"
        type="button"
        class="asean-nav__link"
        @click="scrollTo(link.id)"
      >
        {{ link.label }}
      </button>
      <RouterLink class="asean-nav__news" to="/campus?tab=news&topic=asean">校内东盟新闻 →</RouterLink>
    </div>
  </nav>

  <main class="asean-main">
    <section id="asean-fx" class="container asean-section">
      <div class="asean-head">
        <span class="asean-head__kicker">01 / CURRENCY</span>
        <div>
          <h2>汇率换算</h2>
          <p>人民币兑东盟十国货币，数据来自 open.er-api.com，不用于交易或结算。</p>
        </div>
        <span v-if="fxStatus === 'ok'" class="asean-head__stamp">更新 {{ fxUpdated }}</span>
        <button v-else-if="fxStatus === 'error'" class="asean-head__retry" type="button" @click="loadFx">
          重新获取
        </button>
      </div>

      <div class="fx-layout">
        <article class="panel fx-card">
          <div class="fx-top">
            <div class="seg" role="group" aria-label="换算方向">
              <button type="button" :class="{ on: fxMode === 'out' }" @click="fxMode = 'out'">
                人民币 → 当地
              </button>
              <button type="button" :class="{ on: fxMode === 'in' }" @click="fxMode = 'in'">
                当地 → 人民币
              </button>
            </div>
            <label class="fx-amount">
              <span>{{ fxMode === 'out' ? 'CNY' : selectedFxCountry.cur }}</span>
              <input v-model.number="fxAmount" type="number" min="0" step="1" inputmode="decimal" />
            </label>
          </div>

          <div v-if="fxMode === 'in'" class="fx-currency">
            <button
              v-for="country in ASEAN_COUNTRIES"
              :key="country.id"
              type="button"
              class="fx-currency__chip"
              :class="{ on: fxCode === country.cur }"
              @click="selectFxCode(country.cur)"
            >
              {{ country.cur }}
            </button>
          </div>

          <div v-if="fxStatus === 'loading'" class="fx-state">正在获取实时汇率…</div>
          <div v-else-if="fxStatus === 'error'" class="fx-state fx-state--error">
            <b>汇率未加载</b>
            <span>{{ fxError }} 下方十国速查仍可正常使用。</span>
            <button type="button" @click="loadFx">重试</button>
          </div>

          <template v-else>
            <div v-if="fxMode === 'out'" class="fx-list">
              <div v-for="country in ASEAN_COUNTRIES" :key="country.id" class="fx-row">
                <span class="fx-row__flag">{{ country.abbr }}</span>
                <span class="fx-row__name">
                  {{ country.n }}
                  <em>{{ country.cur }}</em>
                </span>
                <strong>{{ country.sym }} {{ money(safeAmount * (rates[country.cur] || 0)) }}</strong>
              </div>
            </div>
            <div v-else class="fx-in">
              <span>{{ selectedFxCountry.sym }} {{ money(safeAmount) }}</span>
              <b>≈ ¥ {{ money(fxInResult) }}</b>
              <em
                >1 {{ selectedFxCountry.cur }} ≈ ¥
                {{ money(rates[selectedFxCountry.cur] ? 1 / rates[selectedFxCountry.cur] : null) }}</em
              >
            </div>
            <div class="fx-denoms">
              <span>快捷金额</span>
              <button v-for="amount in ASEAN_DENOMS" :key="amount" type="button" @click="fxAmount = amount">
                {{ amount }}
              </button>
            </div>
          </template>
        </article>

        <aside class="panel asean-facts">
          <span class="asean-facts__kicker">出发前，先记住</span>
          <h3>南宁往南，陆海都通</h3>
          <dl>
            <div>
              <dt>陆地接壤</dt>
              <dd>越南 · 老挝 · 缅甸</dd>
            </div>
            <div>
              <dt>最近口岸</dt>
              <dd>凭祥友谊关</dd>
            </div>
            <div>
              <dt>每年 9 月</dt>
              <dd>东博会 · 南宁</dd>
            </div>
            <div>
              <dt>应急热线</dt>
              <dd>12308</dd>
            </div>
          </dl>
          <RouterLink to="/campus?tab=news&topic=asean">看学校东盟相关新闻 →</RouterLink>
        </aside>
      </div>
    </section>

    <section id="asean-phrases" class="container asean-section">
      <div class="asean-head">
        <span class="asean-head__kicker">02 / PHRASES</span>
        <div>
          <h2>常用短语</h2>
          <p>先复制中文，再丢进翻译 App。这里不预置机翻，避免把错句带到现场。</p>
        </div>
        <span v-if="copied" class="copied-note" role="status">{{ copied }}</span>
      </div>

      <div class="phrase-panel panel">
        <div class="phrase-tabs" role="tablist" aria-label="短语场景">
          <button
            v-for="(group, index) in ASEAN_PHRASES"
            :key="group.g"
            type="button"
            role="tab"
            :aria-selected="phraseGroup === index"
            :class="{ on: phraseGroup === index }"
            @click="phraseGroup = index"
          >
            {{ group.g }}
          </button>
        </div>
        <div class="phrase-list">
          <button
            v-for="phrase in ASEAN_PHRASES[phraseGroup].list"
            :key="phrase"
            type="button"
            class="phrase-chip"
            @click="copyPhrase(phrase)"
          >
            <span>{{ phrase }}</span>
            <em>复制</em>
          </button>
        </div>
        <p class="phrase-note">小语种现场沟通，慢一点、给对方看文字，比大声重复有用。</p>
      </div>
    </section>

    <section id="asean-clocks" class="container asean-section">
      <div class="asean-head">
        <span class="asean-head__kicker">03 / TIME</span>
        <div>
          <h2>时差时钟</h2>
          <p>缅甸是 UTC+6:30，比北京时间慢 1.5 小时；其余九国在本页统一按首都时区。</p>
        </div>
        <span class="asean-head__stamp">北京时间 {{ beijingTime }}</span>
      </div>

      <div class="clock-grid">
        <article v-for="country in ASEAN_COUNTRIES" :key="country.id" class="clock-card panel">
          <div class="clock-card__top">
            <span class="clock-card__abbr">{{ country.abbr }}</span>
            <span class="clock-card__name"
              >{{ country.n }}<em>{{ country.en }}</em></span
            >
            <span class="clock-card__offset">UTC{{ country.tz > 0 ? '+' : '' }}{{ country.tz }}</span>
          </div>
          <b>{{ clockText(country) }}</b>
          <span>{{ country.cap }}当地时间</span>
        </article>
      </div>
    </section>

    <section id="asean-countries" class="container asean-section">
      <div class="asean-head">
        <span class="asean-head__kicker">04 / COUNTRIES</span>
        <div>
          <h2>十国速查</h2>
          <p>首都、语言、货币、插座、签证口径与最佳季节。点开一国看完整提示。</p>
        </div>
        <label class="country-search">
          <span>搜索</span>
          <input v-model="search" type="search" placeholder="国家 / 首都 / 货币" />
        </label>
      </div>

      <div class="country-grid">
        <button
          v-for="country in filteredCountries"
          :key="country.id"
          type="button"
          class="country-card"
          @click="openCountry(country)"
        >
          <span class="country-card__stripe" aria-hidden="true"></span>
          <span class="country-card__top">
            <span class="country-card__stamp">{{ country.abbr }}</span>
            <span class="country-card__visa">{{ country.visaShort }}</span>
          </span>
          <strong>{{ country.n }}</strong>
          <em>{{ country.en }}</em>
          <span class="country-card__meta">{{ country.cap }} · {{ country.cur }}</span>
          <span class="country-card__open">查看详情 →</span>
        </button>
        <p v-if="!filteredCountries.length" class="country-empty">没有匹配的国家，换个关键词。</p>
      </div>
    </section>

    <section id="asean-checklist" class="container asean-section">
      <div class="asean-head">
        <span class="asean-head__kicker">05 / CHECKLIST</span>
        <div>
          <h2>出行清单</h2>
          <p>勾选状态只保存在这台设备；出发前逐项过一遍，别把护照和转换头落在宿舍。</p>
        </div>
        <span class="check-count">{{ checkedCount }} / {{ ASEAN_CHECKLIST.length }}</span>
      </div>

      <div class="check-layout">
        <div class="panel check-card">
          <div class="check-progress" aria-hidden="true">
            <span :style="{ width: `${checkedPercent}%` }"></span>
          </div>
          <label v-for="(item, index) in ASEAN_CHECKLIST" :key="item" class="check-row">
            <input v-model="checked[index]" type="checkbox" />
            <span>{{ item }}</span>
          </label>
          <button class="check-reset" type="button" @click="resetChecklist">清空勾选</button>
        </div>

        <aside class="panel check-side">
          <span class="check-side__kicker">别只带手机</span>
          <ul>
            <li>护照有效期 6 个月以上，空白签证页留足。</li>
            <li>新马文用英标 G 型三脚，转换头别买错。</li>
            <li>重要证件拍照存云端，与原件分开放。</li>
            <li>把 12308 和中国领事服务网存进离线收藏。</li>
          </ul>
          <span class="check-side__policy">签证口径核对：{{ ASEAN_POLICY_CHECKED }}</span>
        </aside>
      </div>
    </section>

    <section id="asean-guide" class="container asean-section">
      <div class="asean-head">
        <span class="asean-head__kicker">06 / GUIDE</span>
        <div>
          <h2>东盟指南</h2>
          <p>是什么、在哪、有什么活动、注意什么、业务怎么办，六段说清。</p>
        </div>
      </div>

      <div class="guide-grid">
        <article
          v-for="(section, index) in guideSections"
          :id="`asean-${section.k}`"
          :key="section.k"
          class="panel guide-card"
        >
          <span class="guide-card__num">{{ pad2(index + 1) }}</span>
          <span class="guide-card__sub">{{ section.sub }}</span>
          <h3>{{ section.t }}</h3>
          <template v-for="(block, blockIndex) in section.blocks" :key="blockIndex">
            <div v-if="block.type === 'rows'" class="guide-rows">
              <div v-for="row in block.rows" :key="row.k">
                <span>{{ row.k }}</span>
                <p>{{ row.v }}</p>
              </div>
            </div>
            <ul v-else class="guide-list">
              <li v-for="item in block.list" :key="item.t">
                <b>{{ item.t }}</b>
                <span>{{ item.d }}</span>
              </li>
            </ul>
          </template>
          <p class="guide-note">{{ section.note }}</p>
        </article>
      </div>

      <p class="guide-source">
        政策与签证信息核对于
        {{ ASEAN_POLICY_CHECKED }}，仅供出行参考；请以中国领事服务网、目的国使领馆和口岸公告为准。
      </p>
    </section>

    <section id="asean-news" class="container asean-section asean-section--last">
      <div class="asean-head">
        <span class="asean-head__kicker">07 / NEWS</span>
        <div>
          <h2>东盟经贸动态</h2>
          <p>东博会官网抓取，只留经贸、展会与产业相关；抓取时间 {{ ASEAN_NEWS_AT }}。</p>
        </div>
        <RouterLink class="asean-head__more" to="/campus?tab=news&topic=asean">校内东盟新闻 →</RouterLink>
      </div>

      <div class="asean-news">
        <a
          v-for="item in ASEAN_NEWS"
          :key="item.u"
          class="panel asean-news__item"
          :href="item.u"
          target="_blank"
          rel="noopener noreferrer"
        >
          <span class="asean-news__date">{{ item.d }}</span>
          <span class="asean-news__title">{{ item.t }}</span>
          <span class="asean-news__source">{{ item.s }} ↗</span>
        </a>
      </div>
    </section>
  </main>

  <Teleport to="body">
    <div v-if="selectedCountry" class="country-mask" @click.self="closeCountry">
      <section class="country-sheet" role="dialog" aria-modal="true" :aria-label="`${selectedCountry.n}详情`">
        <header class="country-sheet__head">
          <span class="country-sheet__stamp">{{ selectedCountry.abbr }}</span>
          <div>
            <h2>{{ selectedCountry.n }}</h2>
            <p>{{ selectedCountry.en }} · {{ selectedCountry.cap }}</p>
          </div>
          <button ref="closeButton" type="button" class="country-sheet__close" @click="closeCountry">
            关闭 ×
          </button>
        </header>

        <div class="country-sheet__now">
          <span>{{ selectedCountry.cap }}现在</span>
          <b>{{ clockText(selectedCountry) }}</b>
          <em>UTC{{ selectedCountry.tz > 0 ? '+' : '' }}{{ selectedCountry.tz }}</em>
        </div>

        <dl class="country-sheet__grid">
          <div>
            <dt>首都</dt>
            <dd>{{ selectedCountry.cap }}</dd>
          </div>
          <div>
            <dt>语言</dt>
            <dd>{{ selectedCountry.lang }}</dd>
          </div>
          <div>
            <dt>货币</dt>
            <dd>{{ selectedCountry.curName }}（{{ selectedCountry.cur }}）</dd>
          </div>
          <div>
            <dt>电话区号</dt>
            <dd>{{ selectedCountry.code }}</dd>
          </div>
          <div>
            <dt>电压</dt>
            <dd>{{ selectedCountry.voltage }}</dd>
          </div>
          <div>
            <dt>插座</dt>
            <dd>{{ selectedCountry.plug }}</dd>
          </div>
          <div>
            <dt>最佳季节</dt>
            <dd>{{ selectedCountry.best }} · {{ selectedCountry.season }}</dd>
          </div>
          <div>
            <dt>签证</dt>
            <dd>{{ selectedCountry.visa }}</dd>
          </div>
        </dl>

        <div class="country-sheet__tip">
          <b>一句话提醒</b>
          <p>{{ selectedCountry.tip }}</p>
        </div>
        <p class="country-sheet__visa">{{ selectedCountry.visaNote }}；以官方公告为准。</p>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.asean-nav {
  position: sticky;
  top: 72px;
  z-index: 20;
  border-bottom: 1px solid rgba(16, 69, 58, 0.16);
  background: rgba(251, 245, 233, 0.92);
  backdrop-filter: blur(10px);
}
.asean-nav__in {
  display: flex;
  align-items: center;
  gap: 4px;
  overflow-x: auto;
  min-height: 48px;
}
.asean-nav__link,
.asean-nav__news {
  flex-shrink: 0;
  padding: 7px 13px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: #34524a;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  text-decoration: none;
}
.asean-nav__link:hover,
.asean-nav__news:hover {
  background: rgba(16, 69, 58, 0.08);
  color: #10453a;
}
.asean-nav__news {
  margin-left: auto;
  margin-right: 82px;
  color: #1a6b50;
}

.asean-main {
  padding: 34px 0 64px;
  background: radial-gradient(90% 40% at 100% 0%, rgba(232, 193, 122, 0.12), transparent 70%), #fbf5e9;
  color: #0a2c27;
}
.asean-section {
  padding-top: 40px;
  scroll-margin-top: 62px;
}
.asean-section:first-child {
  padding-top: 0;
}
.asean-section--last {
  padding-bottom: 18px;
}
.asean-head {
  display: grid;
  grid-template-columns: 96px minmax(0, 1fr) auto;
  gap: 20px;
  align-items: start;
  margin-bottom: 18px;
}
.asean-head__kicker {
  padding-top: 7px;
  color: #8a6a32;
  font-size: 10px;
  font-weight: 800;
  letter-spacing: 1.7px;
}
.asean-head h2 {
  margin: 0;
  color: #0a2c27;
  font-size: 25px;
  letter-spacing: -0.4px;
}
.asean-head p {
  margin: 5px 0 0;
  color: #60766d;
  font-size: 12.5px;
  line-height: 1.7;
}
.asean-head__stamp {
  color: #7c8f86;
  font-size: 11px;
  white-space: nowrap;
}
.asean-head__retry,
.asean-head__more {
  border: 1px solid rgba(26, 107, 80, 0.3);
  border-radius: 999px;
  background: transparent;
  color: #1a6b50;
  padding: 7px 13px;
  font-size: 11.5px;
  font-weight: 700;
  text-decoration: none;
  cursor: pointer;
}
.panel {
  border: 1px solid rgba(16, 69, 58, 0.13);
  border-radius: 16px;
  background: #fffdf6;
  box-shadow: 0 1px 0 rgba(16, 69, 58, 0.03);
}

.fx-layout {
  display: grid;
  grid-template-columns: minmax(0, 1.8fr) minmax(260px, 0.8fr);
  gap: 16px;
}
.fx-card {
  padding: 20px;
}
.fx-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
}
.seg {
  display: inline-flex;
  padding: 3px;
  border-radius: 10px;
  background: #eef3ed;
}
.seg button {
  border: 0;
  border-radius: 7px;
  background: transparent;
  padding: 7px 12px;
  color: #5b7067;
  font-size: 11.5px;
  font-weight: 700;
  cursor: pointer;
}
.seg button.on {
  background: #10453a;
  color: #fffdf6;
}
.fx-amount {
  display: flex;
  align-items: center;
  gap: 8px;
  border-bottom: 2px solid #10453a;
  padding: 4px 0;
}
.fx-amount span {
  color: #1a6b50;
  font-size: 11px;
  font-weight: 800;
}
.fx-amount input {
  width: 142px;
  border: 0;
  outline: 0;
  background: transparent;
  color: #0a2c27;
  font-size: 26px;
  font-weight: 700;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.fx-currency {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 14px;
}
.fx-currency__chip {
  border: 1px solid rgba(16, 69, 58, 0.16);
  border-radius: 999px;
  background: transparent;
  padding: 5px 10px;
  color: #4b655b;
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
}
.fx-currency__chip.on {
  background: #e8c17a;
  border-color: #d4a95e;
  color: #3b2c14;
}
.fx-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 22px;
  margin-top: 18px;
}
.fx-row {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 10px 0;
  border-bottom: 1px dashed rgba(16, 69, 58, 0.13);
  font-size: 12px;
}
.fx-row__flag {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  flex-shrink: 0;
  border-radius: 6px;
  background: #10453a;
  color: #e8c17a;
  font-size: 10px;
  font-weight: 700;
}
.fx-row__name {
  color: #34524a;
}
.fx-row__name em {
  margin-left: 5px;
  color: #8a9a91;
  font-style: normal;
  font-size: 10px;
}
.fx-row strong {
  margin-left: auto;
  color: #0a2c27;
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
}
.fx-in {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 8px 18px;
  padding: 26px 0 12px;
}
.fx-in span {
  color: #5b7067;
  font-size: 14px;
}
.fx-in b {
  color: #10453a;
  font-size: 32px;
  letter-spacing: -0.8px;
}
.fx-in em {
  color: #8a9a91;
  font-style: normal;
  font-size: 11px;
}
.fx-denoms {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 4px;
  color: #7c8f86;
  font-size: 10.5px;
}
.fx-denoms button {
  border: 1px solid rgba(16, 69, 58, 0.14);
  border-radius: 999px;
  background: transparent;
  padding: 4px 9px;
  color: #48645a;
  font-size: 10.5px;
  cursor: pointer;
}
.fx-state {
  display: grid;
  gap: 8px;
  margin-top: 24px;
  padding: 22px;
  border-radius: 12px;
  background: #f3f7f1;
  color: #5b7067;
  font-size: 12px;
  text-align: center;
}
.fx-state--error b {
  color: #0a2c27;
}
.fx-state--error button {
  justify-self: center;
  border: 1px solid #1a6b50;
  border-radius: 999px;
  background: transparent;
  padding: 6px 14px;
  color: #1a6b50;
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
}
.asean-facts {
  padding: 22px;
  background: #10453a;
  color: #fffdf6;
}
.asean-facts__kicker {
  color: #e8c17a;
  font-size: 10px;
  font-weight: 800;
  letter-spacing: 1.4px;
}
.asean-facts h3 {
  margin: 8px 0 15px;
  color: #fffdf6;
  font-size: 20px;
}
.asean-facts dl {
  margin: 0;
}
.asean-facts dl div {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 0;
  border-bottom: 1px solid rgba(232, 193, 122, 0.18);
  font-size: 11.5px;
}
.asean-facts dt {
  color: #b8cfc5;
}
.asean-facts dd {
  margin: 0;
  color: #fffdf6;
  text-align: right;
}
.asean-facts a {
  display: inline-block;
  margin-top: 16px;
  color: #e8c17a;
  font-size: 11.5px;
  text-decoration: none;
}

.phrase-panel {
  padding: 18px 20px 16px;
}
.phrase-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.phrase-tabs button {
  border: 1px solid rgba(16, 69, 58, 0.14);
  border-radius: 999px;
  background: transparent;
  padding: 6px 15px;
  color: #5b7067;
  font-size: 11.5px;
  cursor: pointer;
}
.phrase-tabs button.on {
  background: #10453a;
  color: #fffdf6;
  border-color: #10453a;
}
.phrase-list {
  display: flex;
  flex-wrap: wrap;
  gap: 9px;
  margin-top: 16px;
}
.phrase-chip {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  border: 1px solid rgba(16, 69, 58, 0.13);
  border-radius: 10px;
  background: #fbf7ec;
  padding: 10px 12px;
  color: #24483c;
  font-size: 12.5px;
  cursor: pointer;
  text-align: left;
}
.phrase-chip em {
  color: #a38755;
  font-style: normal;
  font-size: 10px;
}
.phrase-chip:hover {
  border-color: #c9a15e;
  background: #fff8e7;
}
.phrase-note {
  margin: 14px 0 0;
  color: #8a9a91;
  font-size: 10.5px;
}
.copied-note {
  max-width: 280px;
  overflow: hidden;
  color: #1a6b50;
  font-size: 11px;
  text-align: right;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.clock-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 10px;
}
.clock-card {
  padding: 14px;
}
.clock-card__top {
  display: flex;
  align-items: center;
  gap: 7px;
}
.clock-card__abbr {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border-radius: 7px;
  background: #10453a;
  color: #e8c17a;
  font-size: 11px;
  font-weight: 700;
}
.clock-card__name {
  min-width: 0;
  color: #24483c;
  font-size: 11.5px;
  font-weight: 700;
}
.clock-card__name em {
  display: block;
  overflow: hidden;
  color: #93a49a;
  font-size: 8.5px;
  font-style: normal;
  font-weight: 400;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.clock-card__offset {
  margin-left: auto;
  color: #a38755;
  font-size: 9px;
}
.clock-card > b {
  display: block;
  margin-top: 12px;
  color: #0a2c27;
  font-size: 24px;
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.5px;
}
.clock-card > span {
  color: #8a9a91;
  font-size: 10px;
}

.country-search {
  display: flex;
  align-items: center;
  gap: 8px;
  border-bottom: 1px solid rgba(16, 69, 58, 0.24);
  padding: 4px 0;
}
.country-search span {
  color: #8a9a91;
  font-size: 10px;
}
.country-search input {
  width: 170px;
  border: 0;
  outline: 0;
  background: transparent;
  color: #0a2c27;
  font-size: 12px;
}
.country-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 10px;
}
.country-card {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  overflow: hidden;
  min-height: 154px;
  border: 1px solid rgba(16, 69, 58, 0.13);
  border-radius: 13px;
  background: #fffdf6;
  padding: 14px;
  text-align: left;
  cursor: pointer;
}
.country-card__stripe {
  position: absolute;
  inset: 0 0 auto;
  height: 4px;
  background: linear-gradient(90deg, #10453a, #1a6b50 55%, #e8c17a);
}
.country-card__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  margin-top: 3px;
}
.country-card__stamp {
  display: grid;
  place-items: center;
  width: 29px;
  height: 29px;
  border: 1px solid rgba(232, 193, 122, 0.7);
  border-radius: 50%;
  background: #10453a;
  color: #e8c17a;
  font-size: 12px;
  font-weight: 700;
}
.country-card__visa {
  border-radius: 999px;
  background: #eef4e9;
  padding: 3px 7px;
  color: #477057;
  font-size: 9px;
}
.country-card strong {
  margin-top: 10px;
  color: #0a2c27;
  font-size: 15px;
}
.country-card > em {
  margin-top: 2px;
  color: #93a49a;
  font-size: 9.5px;
  font-style: normal;
}
.country-card__meta {
  margin-top: 8px;
  color: #5b7067;
  font-size: 10px;
}
.country-card__open {
  margin-top: auto;
  padding-top: 8px;
  color: #a38755;
  font-size: 10px;
  font-weight: 700;
}
.country-card:hover {
  border-color: #c9a15e;
  transform: translateY(-2px);
  transition: transform 0.16s ease;
}
.country-empty {
  grid-column: 1 / -1;
  margin: 0;
  padding: 26px;
  color: #8a9a91;
  font-size: 12px;
  text-align: center;
}

.check-layout {
  display: grid;
  grid-template-columns: minmax(0, 1.5fr) minmax(260px, 0.7fr);
  gap: 14px;
}
.check-card {
  padding: 18px 20px 13px;
}
.check-progress {
  height: 4px;
  overflow: hidden;
  margin-bottom: 11px;
  border-radius: 999px;
  background: #e9eee7;
}
.check-progress span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, #10453a, #e8c17a);
  transition: width 0.2s ease;
}
.check-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 8px 0;
  border-bottom: 1px dashed rgba(16, 69, 58, 0.1);
  color: #34524a;
  font-size: 12px;
  line-height: 1.55;
  cursor: pointer;
}
.check-row input {
  margin-top: 3px;
  accent-color: #10453a;
}
.check-row input:checked + span {
  color: #9aaa9f;
  text-decoration: line-through;
}
.check-reset {
  margin-top: 10px;
  border: 0;
  background: transparent;
  padding: 0;
  color: #a38755;
  font-size: 10.5px;
  cursor: pointer;
}
.check-side {
  padding: 20px;
  background: #f2ecd9;
}
.check-side__kicker {
  color: #8a6a32;
  font-size: 10px;
  font-weight: 800;
  letter-spacing: 1.3px;
}
.check-side ul {
  margin: 12px 0 0;
  padding: 0;
  list-style: none;
}
.check-side li {
  position: relative;
  padding-left: 14px;
  margin-top: 9px;
  color: #4f6258;
  font-size: 11.5px;
  line-height: 1.65;
}
.check-side li::before {
  content: '';
  position: absolute;
  left: 0;
  top: 7px;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: #c9a15e;
}
.check-side__policy {
  display: block;
  margin-top: 16px;
  color: #8a9a91;
  font-size: 9.5px;
}
.check-count {
  color: #1a6b50;
  font-size: 12px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}

.guide-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.guide-card {
  position: relative;
  padding: 20px;
  scroll-margin-top: 62px;
}
.guide-card__num {
  position: absolute;
  top: 18px;
  right: 20px;
  color: #d8c9a8;
  font-size: 22px;
  font-weight: 800;
  letter-spacing: -1px;
}
.guide-card__sub {
  color: #a38755;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 1px;
}
.guide-card h3 {
  margin: 5px 0 12px;
  color: #0a2c27;
  font-size: 19px;
}
.guide-rows > div {
  display: grid;
  grid-template-columns: 76px minmax(0, 1fr);
  gap: 10px;
  padding: 8px 0;
  border-bottom: 1px dashed rgba(16, 69, 58, 0.12);
  font-size: 11.5px;
  line-height: 1.65;
}
.guide-rows span {
  color: #a38755;
  font-weight: 700;
}
.guide-rows p {
  margin: 0;
  color: #486057;
}
.guide-list {
  margin: 0;
  padding: 0;
  list-style: none;
}
.guide-list li {
  padding: 8px 0;
  border-bottom: 1px dashed rgba(16, 69, 58, 0.12);
  font-size: 11.5px;
  line-height: 1.65;
}
.guide-list b {
  display: block;
  color: #a38755;
  font-size: 10px;
}
.guide-list span {
  color: #486057;
}
.guide-note {
  margin: 12px 0 0;
  color: #8a9a91;
  font-size: 10px;
  line-height: 1.7;
}
.guide-source {
  margin: 14px 0 0;
  color: #8a9a91;
  font-size: 10px;
  line-height: 1.7;
}

.asean-news {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 9px;
}
.asean-news__item {
  display: grid;
  grid-template-columns: 48px minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  padding: 14px 16px;
  text-decoration: none;
}
.asean-news__date {
  color: #a38755;
  font-size: 10px;
  font-weight: 700;
}
.asean-news__title {
  overflow: hidden;
  color: #24483c;
  font-size: 12px;
  line-height: 1.5;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.asean-news__source {
  color: #9aaa9f;
  font-size: 9.5px;
  white-space: nowrap;
}
.asean-news__item:hover .asean-news__title {
  color: #1a6b50;
}

.country-mask {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: grid;
  place-items: center;
  padding: 22px;
  background: rgba(6, 27, 23, 0.56);
}
.country-sheet {
  width: min(560px, 100%);
  max-height: min(760px, 88vh);
  overflow: auto;
  border: 1px solid rgba(232, 193, 122, 0.44);
  border-radius: 18px;
  background: #fbf5e9;
  padding: 22px;
  box-shadow: 0 24px 80px rgba(0, 0, 0, 0.28);
}
.country-sheet__head {
  display: flex;
  align-items: center;
  gap: 12px;
}
.country-sheet__stamp {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  background: #10453a;
  color: #e8c17a;
  font-size: 16px;
  font-weight: 800;
}
.country-sheet__head h2 {
  margin: 0;
  color: #0a2c27;
  font-size: 24px;
}
.country-sheet__head p {
  margin: 2px 0 0;
  color: #8a9a91;
  font-size: 11px;
}
.country-sheet__close {
  margin-left: auto;
  border: 1px solid rgba(16, 69, 58, 0.2);
  border-radius: 999px;
  background: transparent;
  padding: 6px 10px;
  color: #5b7067;
  font-size: 10.5px;
  cursor: pointer;
}
.country-sheet__now {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin-top: 18px;
  padding: 12px 14px;
  border-radius: 10px;
  background: #10453a;
  color: #fffdf6;
}
.country-sheet__now span {
  color: #b8cfc5;
  font-size: 10.5px;
}
.country-sheet__now b {
  font-size: 24px;
  font-variant-numeric: tabular-nums;
}
.country-sheet__now em {
  margin-left: auto;
  color: #e8c17a;
  font-size: 10px;
  font-style: normal;
}
.country-sheet__grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 18px;
  margin: 16px 0 0;
}
.country-sheet__grid div {
  padding: 8px 0;
  border-bottom: 1px dashed rgba(16, 69, 58, 0.14);
}
.country-sheet__grid dt {
  color: #a38755;
  font-size: 9.5px;
}
.country-sheet__grid dd {
  margin: 3px 0 0;
  color: #24483c;
  font-size: 12px;
  line-height: 1.5;
}
.country-sheet__tip {
  margin-top: 16px;
  padding: 13px 14px;
  border-left: 3px solid #e8c17a;
  background: #f2ecd9;
}
.country-sheet__tip b {
  color: #8a6a32;
  font-size: 10px;
}
.country-sheet__tip p {
  margin: 5px 0 0;
  color: #4f6258;
  font-size: 11.5px;
  line-height: 1.7;
}
.country-sheet__visa {
  margin: 13px 0 0;
  color: #8a9a91;
  font-size: 10px;
  line-height: 1.7;
}

@media (max-width: 980px) {
  .asean-nav {
    position: static;
  }
  .asean-nav__news {
    margin-right: 0;
  }
  .fx-layout,
  .check-layout {
    grid-template-columns: 1fr;
  }
  .clock-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .country-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
@media (max-width: 700px) {
  .asean-head {
    grid-template-columns: 1fr;
    gap: 5px;
  }
  .asean-head__kicker {
    font-size: 9px;
  }
  .asean-head__stamp,
  .asean-head__retry,
  .asean-head__more {
    justify-self: start;
  }
  .fx-list {
    grid-template-columns: 1fr;
  }
  .clock-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .country-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .guide-grid,
  .asean-news {
    grid-template-columns: 1fr;
  }
  .country-search {
    justify-self: start;
  }
  .country-search input {
    width: 150px;
  }
  .country-sheet__grid {
    grid-template-columns: 1fr;
  }
  .copied-note {
    max-width: 100%;
    text-align: left;
  }
}
</style>
