<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useSiteStore } from '../stores/site'
import { useDetailStore } from '../stores/detail'
import { newsApi } from '../api/news'
import type { NewsItem } from '../api/types'
import CloudHero from '../components/CloudHero.vue'
import JobCard from '../components/JobCard.vue'
import CareerFilterBar from '../components/career/CareerFilterBar.vue'
import CareerOrgs from '../components/career/CareerOrgs.vue'
import {
  aggregateByOrg,
  dirOptions,
  EMPTY_FILTERS,
  filterOpportunities,
  kindOptions,
  sortOpportunities,
  targetOptions,
  type CareerFilters,
  type CareerSortMode,
} from '../lib/career'

const site = useSiteStore()
const detail = useDetailStore()

const opportunities = computed(() => site.opportunities)

const filters = reactive<CareerFilters>({ ...EMPTY_FILTERS })
const sort = ref<CareerSortMode>('deadline')

const kindList = computed(() => kindOptions(opportunities.value))
const dirList = computed(() => dirOptions(opportunities.value))
const targetList = computed(() => targetOptions(opportunities.value))
const groups = computed(() => aggregateByOrg(opportunities.value))

const filtered = computed(() => filterOpportunities(opportunities.value, filters))
const visible = computed(() => sortOpportunities(filtered.value, sort.value))

const total = computed(() => opportunities.value.length)
const matched = computed(() => filtered.value.length)

const hasActiveFilter = computed(() =>
  Boolean(
    filters.kind ||
    filters.dir ||
    filters.target ||
    filters.deadline ||
    filters.keyword.trim() ||
    filters.org,
  ),
)

const sub = computed(() =>
  site.opportunityCount === null
    ? '浙江吉利控股集团 · 校招、实习、定向班与集团动态，数据暂不可用。'
    : `浙江吉利控股集团 · 校招、实习、定向班与集团动态，${site.opportunityCount} 个机会，附流程与准备清单。`,
)

const HERO_STATS = [
  { n: '12 万+', l: '员工总数' },
  { n: '5100 亿+', l: '资产总值' },
  { n: '11 年', l: '世界 500 强' },
  { n: '1.4 万项', l: '有效专利' },
]

const BRANDS = [
  '吉利',
  '领克',
  '极氪',
  '几何',
  '沃尔沃',
  '极星',
  '路特斯',
  '英伦电动汽车',
  '远程新能源商用车',
  '雷达新能源汽车',
  '曹操出行',
]

const TIMELINE = [
  { d: '2020.06', t: '与吉利人才发展集团签订合作办学框架协议' },
  { d: '2023.10', t: '教育部同意举办者变更为「吉利人才发展集团、广西民族大学」' },
]

const OFFICIAL_LINKS = [
  {
    n: '吉利校园招聘',
    u: 'campus.geely.com',
    url: 'https://campus.geely.com/',
    d: '应届生与在校实习生入口，批次与网申在官网推进。',
  },
  {
    n: '吉利控股社招',
    u: 'job.geely.com',
    url: 'https://job.geely.com/',
    d: '控股集团层面社招，覆盖汽车、科技、商用车等业务。',
  },
  {
    n: '吉利汽车集团社招',
    u: 'autojob.geely.com',
    url: 'https://autojob.geely.com/',
    d: '汽车集团单独发布，投递前先确认岗位归属。',
  },
]

const geelyNews = ref<NewsItem[]>([])
const newsFailed = ref(false)

function updateFilters(next: CareerFilters): void {
  Object.assign(filters, next)
}

function resetFilters(): void {
  Object.assign(filters, EMPTY_FILTERS)
}

function toggleOrg(org: string): void {
  filters.org = filters.org === org ? '' : org
}

function newsDate(value: string): string {
  return value ? value.slice(0, 10) : '—'
}

onMounted(async () => {
  try {
    const result = await newsApi.list({
      status: 'published',
      topic: 'geely',
      page: 1,
      pageSize: 30,
      sort: 'new',
    })
    const related = /吉利|领克|极氪|沃尔沃|路特斯|极星|曹操|商用车|汽车/
    geelyNews.value = result.items.filter((item) => related.test(item.title)).slice(0, 4)
  } catch {
    newsFailed.value = true
  }
})
</script>

<template>
  <CloudHero theme="blue" kicker="GEELY · TALENT & CAMPUS" title="吉利专区" :sub="sub">
    <template #actions>
      <a class="cloud-hero__action" href="#geely-jobs">看校招机会</a>
      <a
        class="cloud-hero__action is-ghost"
        href="https://campus.geely.com/"
        target="_blank"
        rel="noopener noreferrer"
        >校招官网 ↗</a
      >
    </template>
    <template #aside>
      <b>{{ total }}</b>
      <span>个机会</span>
      <em>校招 · 实习 · 定向班</em>
    </template>
  </CloudHero>

  <div class="container geely-body">
    <section class="geely-stats" aria-label="吉利集团概况数字">
      <div v-for="stat in HERO_STATS" :key="stat.l">
        <b>{{ stat.n }}</b>
        <span>{{ stat.l }}</span>
      </div>
    </section>
    <p class="geely-stats__note">
      数字取自吉利招聘官网「集团概况」，抓取于 2026-11-17，仅作专区介绍；招聘岗位与批次以官网为准。
    </p>

    <div class="geely-cols">
      <article class="panel geely-intro">
        <header class="geely-card-head">
          <h2>集团定位</h2>
          <span>1986 始创 · 总部杭州</span>
        </header>
        <p>
          业务涵盖汽车及上下游产业链、智能出行服务、绿色运力、数字科技，定位是智能电动出行和能源服务科技公司。在中国、美国、英国、瑞典、比利时、马来西亚建有整车与动力总成工厂，各类销售网点超
          4000 家。
        </p>
        <div class="geely-brands">
          <span v-for="brand in BRANDS" :key="brand">{{ brand }}</span>
        </div>
      </article>

      <article class="panel geely-rel">
        <header class="geely-card-head">
          <h2>与学校的关系</h2>
          <span class="geely-tag">办学举办者</span>
        </header>
        <ol class="geely-timeline">
          <li v-for="(item, index) in TIMELINE" :key="item.d" :class="{ on: index === TIMELINE.length - 1 }">
            <span class="geely-timeline__dot"></span>
            <b>{{ item.d }}</b>
            <p>{{ item.t }}</p>
          </li>
        </ol>
      </article>
    </div>

    <div class="geely-links">
      <a
        v-for="link in OFFICIAL_LINKS"
        :key="link.u"
        class="geely-link"
        :href="link.url"
        target="_blank"
        rel="noopener noreferrer"
      >
        <span>
          <b>{{ link.n }}</b>
          <em>{{ link.u }}</em>
        </span>
        <p>{{ link.d }}</p>
        <i>↗</i>
      </a>
    </div>

    <div class="coach-banner">
      <div class="coach-banner-tx">
        <span class="coach-banner-kicker">CAREER COACH / 求职助手</span>
        <h2>简历先诊断，面试再模拟</h2>
        <p>贴简历看匹配点和改法；按目标岗位做五问模拟面试，答完就有反馈。</p>
      </div>
      <RouterLink class="btn orange coach-banner-go" to="/career/coach">
        打开求职助手 <span>→</span>
      </RouterLink>
    </div>

    <section id="geely-jobs" class="geely-jobs">
      <div class="geely-jobs__head">
        <div>
          <span class="geely-kicker">CAMPUS RECRUITING</span>
          <h2>校园招聘</h2>
          <p>学校官网发过的吉利校招、实习与培养项目；点开岗位看流程、面向对象与原文日期。</p>
        </div>
        <span class="geely-jobs__count">{{ matched }} / {{ total }} 条机会</span>
      </div>

      <template v-if="total > 0">
        <CareerFilterBar
          :filters="filters"
          :sort="sort"
          :total="total"
          :matched="matched"
          :kind-list="kindList"
          :dir-list="dirList"
          :target-list="targetList"
          @update:filters="updateFilters"
          @update:sort="sort = $event"
          @reset="resetFilters"
        />

        <CareerOrgs :groups="groups" :active-org="filters.org" @select="toggleOrg" />

        <div v-if="visible.length" class="jobs">
          <JobCard
            v-for="item in visible"
            :key="item.id"
            mode="career"
            :item="item"
            @open="detail.openOpportunity(item)"
          />
        </div>
        <div v-else class="empty">
          {{ hasActiveFilter ? '当前筛选条件下暂无岗位，可调整筛选条件或一键重置。' : '暂无在招岗位。' }}
        </div>
      </template>

      <div v-else class="empty">吉利岗位数据暂不可用，请稍后再来看看。</div>
    </section>

    <section v-if="geelyNews.length" class="geely-news">
      <div class="geely-jobs__head">
        <div>
          <span class="geely-kicker">GEELY NEWS</span>
          <h2>吉利动态</h2>
          <p>学校官网与公开来源里的吉利相关内容，只取标题、日期和原文链接，不改写摘要。</p>
        </div>
        <RouterLink class="geely-news__more" to="/campus?tab=news">全部新闻 →</RouterLink>
      </div>
      <div class="geely-news__grid">
        <RouterLink
          v-for="item in geelyNews"
          :key="item.id"
          class="panel geely-news__item"
          :to="`/news/${item.id}`"
        >
          <span class="geely-news__date">{{ newsDate(item.publishedAt) }}</span>
          <b>{{ item.title }}</b>
          <p>{{ item.summary }}</p>
          <em>看详情 →</em>
        </RouterLink>
      </div>
    </section>
    <p v-else-if="newsFailed" class="geely-news__fail">吉利动态暂时取不到，岗位内容不受影响。</p>
  </div>
</template>

<style scoped>
.geely-body {
  padding-top: 24px;
  padding-bottom: 42px;
}
.geely-stats {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}
.geely-stats > div {
  border: 1px solid var(--line, #dfe7f2);
  border-radius: 13px;
  background: var(--card, #fffcf4);
  padding: 15px 17px;
}
.geely-stats b {
  display: block;
  color: #123a73;
  font-size: 25px;
  letter-spacing: -0.6px;
  font-variant-numeric: tabular-nums;
}
.geely-stats span {
  display: block;
  margin-top: 3px;
  color: #7c8da4;
  font-size: 10.5px;
}
.geely-stats__note {
  margin: 7px 0 0;
  color: #9aa6b5;
  font-size: 9.5px;
}
.geely-cols {
  display: grid;
  grid-template-columns: minmax(0, 1.45fr) minmax(300px, 0.85fr);
  gap: 12px;
  margin-top: 14px;
}
.panel {
  border: 1px solid var(--line, #dfe7f2);
  border-radius: 15px;
  background: var(--card, #fffcf4);
}
.geely-intro,
.geely-rel {
  padding: 20px;
}
.geely-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.geely-card-head h2 {
  margin: 0;
  color: #173f7a;
  font-size: 18px;
}
.geely-card-head > span {
  color: #8a97a8;
  font-size: 10px;
}
.geely-tag {
  border-radius: 999px;
  background: #eaf4ee;
  padding: 4px 8px;
  color: #337255 !important;
}
.geely-intro > p {
  margin: 12px 0 0;
  color: #53657b;
  font-size: 12.5px;
  line-height: 1.9;
}
.geely-brands {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 14px;
}
.geely-brands span {
  border: 1px solid #e3e9f2;
  border-radius: 999px;
  background: #f7f9fc;
  padding: 4px 8px;
  color: #5b6d84;
  font-size: 10px;
}
.geely-timeline {
  margin: 15px 0 0;
  padding: 0;
  list-style: none;
}
.geely-timeline li {
  position: relative;
  padding: 0 0 16px 18px;
  border-left: 1px solid #dce5f0;
}
.geely-timeline li:last-child {
  padding-bottom: 0;
  border-left-color: #9bb8db;
}
.geely-timeline__dot {
  position: absolute;
  top: 3px;
  left: -4px;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #fff;
  border: 2px solid #b9cbe0;
}
.geely-timeline li.on .geely-timeline__dot {
  border-color: #1f62b8;
  background: #1f62b8;
}
.geely-timeline b {
  color: #1f62b8;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.geely-timeline p {
  margin: 3px 0 0;
  color: #53657b;
  font-size: 11.5px;
  line-height: 1.65;
}
.geely-links {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 9px;
  margin-top: 12px;
}
.geely-link {
  position: relative;
  display: block;
  border: 1px solid #dce7f4;
  border-radius: 12px;
  background: #f7faff;
  padding: 12px 14px;
  text-decoration: none;
}
.geely-link b {
  display: block;
  color: #1d4d8b;
  font-size: 12px;
}
.geely-link em {
  display: block;
  margin-top: 2px;
  color: #8ba0b8;
  font-size: 9.5px;
  font-style: normal;
}
.geely-link p {
  margin: 8px 24px 0 0;
  color: #6d7f94;
  font-size: 10.5px;
  line-height: 1.6;
}
.geely-link i {
  position: absolute;
  top: 12px;
  right: 12px;
  color: #5a8bc7;
  font-size: 14px;
  font-style: normal;
}
.geely-link:hover {
  border-color: #9dbde4;
  background: #f0f6ff;
}

.coach-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 22px;
  background:
    radial-gradient(circle at 88% 0%, rgba(255, 255, 255, 0.13), transparent 34%),
    linear-gradient(112deg, #0a2049, #16438b);
  color: #f4f7fb;
  border-radius: 15px;
  padding: 20px 24px;
  margin-top: 14px;
  box-shadow: 0 14px 30px rgba(20, 50, 95, 0.14);
}
.coach-banner-kicker {
  color: #f0c892;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.12em;
}
.coach-banner-tx h2 {
  margin: 5px 0 0;
  font-size: 20px;
  letter-spacing: 0.02em;
}
.coach-banner-tx p {
  margin: 6px 0 0;
  color: rgba(241, 247, 253, 0.72);
  font-size: 12.5px;
  line-height: 1.7;
}
.coach-banner-go {
  flex: none;
  text-decoration: none;
  background: #e8874e;
  border-radius: 9px;
}
.coach-banner-go span {
  font-size: 16px;
  line-height: 1;
}
.coach-banner-go:hover {
  background: #d9763d;
  color: #fff;
}

.geely-jobs {
  padding-top: 30px;
  scroll-margin-top: 72px;
}
.geely-jobs__head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 20px;
  margin-bottom: 14px;
}
.geely-kicker {
  color: #7f91a7;
  font-size: 9px;
  font-weight: 800;
  letter-spacing: 2px;
}
.geely-jobs__head h2 {
  margin: 5px 0 0;
  color: #173f7a;
  font-size: 24px;
  letter-spacing: -0.4px;
}
.geely-jobs__head p {
  margin: 5px 0 0;
  color: #7c8da4;
  font-size: 11.5px;
  line-height: 1.7;
}
.geely-jobs__count {
  flex: none;
  color: #2f6ba8;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.geely-news {
  padding-top: 30px;
}
.geely-news__more {
  flex: none;
  color: #2f6ba8;
  font-size: 11.5px;
  font-weight: 700;
  text-decoration: none;
}
.geely-news__grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 9px;
}
.geely-news__item {
  display: block;
  padding: 14px 16px;
  text-decoration: none;
}
.geely-news__date {
  color: #8ba0b8;
  font-size: 9.5px;
  font-variant-numeric: tabular-nums;
}
.geely-news__item b {
  display: block;
  margin-top: 5px;
  color: #24466f;
  font-size: 12.5px;
  line-height: 1.55;
}
.geely-news__item p {
  display: -webkit-box;
  overflow: hidden;
  margin: 5px 0 0;
  color: #7b8da2;
  font-size: 10.5px;
  line-height: 1.6;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.geely-news__item em {
  display: inline-block;
  margin-top: 8px;
  color: #3e78b5;
  font-size: 10px;
  font-style: normal;
}
.geely-news__item:hover {
  border-color: #b7cee7;
}
.geely-news__fail {
  margin: 20px 0 0;
  color: #9aa6b5;
  font-size: 10.5px;
}
.empty {
  padding: 72px 24px;
}

@media (max-width: 860px) {
  .geely-cols {
    grid-template-columns: 1fr;
  }
  .geely-links {
    grid-template-columns: 1fr;
  }
}
@media (max-width: 700px) {
  .geely-stats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .coach-banner {
    align-items: flex-start;
    flex-direction: column;
    gap: 16px;
    border-radius: 13px;
    padding: 18px;
  }
  .coach-banner-go {
    width: 100%;
    box-sizing: border-box;
  }
  .geely-jobs__head {
    align-items: flex-start;
    flex-direction: column;
    gap: 6px;
  }
  .geely-news__grid {
    grid-template-columns: 1fr;
  }
}
</style>
