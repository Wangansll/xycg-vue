<script setup lang="ts">
import { computed, ref } from 'vue'
import { useSiteStore } from '../../stores/site'
import { useDetailStore } from '../../stores/detail'
import { controversialShops, leaderboardShops, recommendDishes, relaxHint } from '../../lib/foodRecommend'
import type { DistanceKey } from '../../lib/foodRecommend'
import type { Shop } from '../../types/site'

const site = useSiteStore()
const detail = useDetailStore()

const cat = ref('')
const distance = ref<DistanceKey>('all')
const wantSignature = ref(false)
const seed = ref(0)
const lockShop = ref<number | null>(null)

const shops = computed(() => site.shops)
const dishes = computed(() => site.dishes)
const cats = computed(() => (site.food?.cats || []).filter((item) => item.n > 0))

const options = computed(() => ({
  cat: cat.value,
  distance: distance.value,
  wantSignature: wantSignature.value,
  lockShop: lockShop.value,
  seed: seed.value,
  limit: 5,
}))

const picks = computed(() => recommendDishes(dishes.value, shops.value, options.value))
const emptyHint = computed(() => relaxHint(options.value))
const lockedShop = computed<Shop | null>(() =>
  lockShop.value === null ? null : (shops.value.find((shop) => Number(shop.i) === lockShop.value) ?? null),
)
const board = computed(() => leaderboardShops(shops.value, 8))
const debates = computed(() => controversialShops(shops.value, 5))

function pickCat(key: string): void {
  cat.value = cat.value === key ? '' : key
  seed.value += 1
}

function pickDistance(key: DistanceKey): void {
  distance.value = key
  seed.value += 1
}

function toggleSignature(): void {
  wantSignature.value = !wantSignature.value
  seed.value += 1
}

function shuffle(): void {
  seed.value += 1
}

function lock(shopId: number): void {
  lockShop.value = lockShop.value === shopId ? null : shopId
}

function reset(): void {
  cat.value = ''
  distance.value = 'all'
  wantSignature.value = false
  lockShop.value = null
  seed.value += 1
}

function shopOf(shopId: number): Shop | null {
  return shops.value.find((shop) => Number(shop.i) === shopId) ?? null
}
</script>

<template>
  <div>
    <div class="today-filters">
      <div class="filter-row">
        <span class="filter-label">距离</span>
        <span class="chip" :class="{ on: distance === 'inside' }" @click="pickDistance('inside')"
          >校内食堂</span
        >
        <span class="chip" :class="{ on: distance === 'outside' }" @click="pickDistance('outside')"
          >校外商家</span
        >
        <span class="chip" :class="{ on: distance === 'all' }" @click="pickDistance('all')">不限</span>
        <span class="chip" :class="{ on: wantSignature }" @click="toggleSignature">只看招牌菜</span>
      </div>
      <div class="filter-row">
        <span class="filter-label">品类</span>
        <span class="chip" :class="{ on: !cat }" @click="cat = ''">不限</span>
        <span
          v-for="item in cats"
          :key="item.k"
          class="chip"
          :class="{ on: cat === item.k }"
          @click="pickCat(item.k)"
          >{{ item.k }}</span
        >
      </div>
      <div class="filter-row today-actions">
        <button class="btn sm" @click="shuffle">换一批</button>
        <button class="btn ghost sm" @click="reset">重置条件</button>
        <span v-if="lockedShop" class="locked">
          已锁定「{{ lockedShop.name }}」
          <i class="locked-x" @click="lockShop = null">取消锁定</i>
        </span>
        <span v-else class="tiny">按距离、品类和招牌菜推荐，数据来自菜单快照。</span>
      </div>
    </div>

    <div v-if="picks.length" class="today-grid">
      <div
        v-for="pick in picks"
        :key="pick.dish.i"
        class="today-card"
        @click="detail.openDish(Number(pick.dish.i))"
      >
        <div class="today-ph">
          <img v-if="pick.dish.img" :src="pick.dish.img" :alt="pick.dish.n" loading="lazy" />
          <span v-else class="today-ch">{{ pick.dish.cat }}</span>
          <span v-if="pick.dish.sig" class="today-sig">招牌</span>
          <span v-if="pick.dish.ai" class="today-ai">AI 图</span>
        </div>
        <div class="today-bd">
          <div class="today-n">{{ pick.dish.n }}</div>
          <div class="today-s">{{ pick.dish.shopName }} · {{ pick.dish.zone }}</div>
          <div class="today-reasons">
            <span v-for="reason in pick.reasons" :key="reason" class="today-reason">{{ reason }}</span>
          </div>
          <div class="today-foot">
            <button class="today-lock" type="button" @click.stop="lock(Number(pick.dish.shop))">
              {{ lockShop === Number(pick.dish.shop) ? '已锁定' : '就吃这家' }}
            </button>
            <button
              v-if="pick.shop"
              class="today-more"
              type="button"
              @click.stop="pick.shop && detail.openShopReviews(pick.shop)"
            >
              看口碑
            </button>
          </div>
        </div>
      </div>
    </div>
    <div v-else class="empty" style="padding: 56px 24px">
      <div style="color: #2a3547; font-weight: 600">{{ emptyHint }}</div>
      <div class="tiny" style="margin-top: 8px">推荐只用菜单快照里的好评率、分类和距离，没有实时库存。</div>
    </div>

    <div class="today-panels">
      <div class="panel">
        <div class="panel-h">
          <h3>近期口碑榜</h3>
          <span class="tiny">按好评率与样本量折算，样本少的只作参考</span>
        </div>
        <div class="bd">
          <div v-for="(entry, index) in board" :key="entry.shop.i" class="board-row">
            <span class="board-rank">{{ index + 1 }}</span>
            <div class="board-main">
              <b>{{ entry.shop.name }}</b>
              <span class="tiny">
                {{ entry.shop.zone }} · {{ entry.shop.kind || '品类未标注' }} · 好评
                {{ entry.shop.goodPct ?? 0 }}%（{{ entry.shop.revN || 0 }} 条）
                <em v-if="entry.lowSample" class="board-warn">样本少，仅供参考</em>
              </span>
            </div>
            <button class="board-go" type="button" @click="detail.openShopReviews(entry.shop)">评价</button>
          </div>
          <div v-if="!board.length" class="tiny">暂无带评价的店铺数据</div>
        </div>
      </div>

      <div class="panel">
        <div class="panel-h">
          <h3>争议提示</h3>
          <span class="tiny">只陈述评价样本，不下口味结论</span>
        </div>
        <div class="bd">
          <div v-for="row in debates" :key="row.shop.i" class="debate-row">
            <b>{{ row.shop.name }}</b>
            <span class="tiny">{{ row.reason }}</span>
            <button class="board-go" type="button" @click="detail.openShopReviews(row.shop)">看原评价</button>
          </div>
          <div v-if="!debates.length" class="tiny">暂无明显分歧的店铺</div>
        </div>
      </div>
    </div>

    <div v-if="lockedShop" class="today-note">
      锁定「{{ lockedShop.name }}」（{{
        shopOf(Number(lockedShop.i))?.zone
      }}），上面的推荐和「换一批」都只在这家店里挑。
    </div>
  </div>
</template>

<style scoped>
.today-filters {
  padding: 16px 18px;
  margin-bottom: 20px;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: var(--r);
}

.filter-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.filter-row + .filter-row {
  margin-top: 10px;
}

.filter-label {
  flex: none;
  width: 40px;
  font-size: 12.5px;
  font-weight: 700;
  color: var(--blue);
}

.today-actions {
  padding-top: 12px;
  margin-top: 12px;
  border-top: 1px dashed var(--line);
}

.locked {
  font-size: 12.5px;
  color: var(--orange);
}

.locked-x {
  font-style: normal;
  margin-left: 8px;
  cursor: pointer;
  text-decoration: underline;
}

.today-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 16px;
  margin-bottom: 22px;
}

.today-card {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: var(--r);
  cursor: pointer;
  transition:
    transform 0.18s ease,
    box-shadow 0.18s ease;
}

.today-card:hover {
  transform: translateY(-2px);
  box-shadow: 0 12px 26px rgba(18, 60, 134, 0.1);
}

.today-ph {
  position: relative;
  flex: none;
  aspect-ratio: 4 / 3;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  background: linear-gradient(150deg, #eef3fb, #dce7f7);
}

.today-ph img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.today-ch {
  font-size: 15px;
  font-weight: 700;
  color: #6d7f9b;
}

.today-sig,
.today-ai {
  position: absolute;
  top: 8px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  line-height: 1.5;
}

.today-sig {
  left: 8px;
  background: var(--orange);
  color: #fff;
}

.today-ai {
  right: 8px;
  background: rgba(18, 60, 134, 0.72);
  color: #fff;
}

.today-bd {
  padding: 12px 14px 14px;
}

.today-n {
  font-size: 15px;
  font-weight: 700;
  color: var(--ink);
  line-height: 1.4;
}

.today-s {
  margin-top: 4px;
  font-size: 12px;
  color: var(--mute);
}

.today-reasons {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 10px;
}

.today-reason {
  padding: 2px 8px;
  border-radius: 999px;
  background: #f2f7ff;
  color: #2f6bff;
  font-size: 11.5px;
  line-height: 1.6;
}

.today-foot {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
}

.today-lock,
.today-more {
  padding: 5px 12px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--card);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.today-lock {
  color: var(--orange);
  border-color: #f0c9a3;
}

.today-more {
  color: var(--blue);
}

.today-panels {
  display: grid;
  grid-template-columns: 1.2fr 1fr;
  gap: 16px;
}

.board-row,
.debate-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 0;
  border-bottom: 1px dashed var(--line);
}

.board-row:last-child,
.debate-row:last-child {
  border-bottom: 0;
}

.board-rank {
  flex: none;
  width: 20px;
  height: 20px;
  border-radius: 6px;
  background: #eef3fb;
  color: var(--blue);
  font-size: 11.5px;
  font-weight: 700;
  text-align: center;
  line-height: 20px;
}

.board-main {
  min-width: 0;
  flex: 1;
}

.board-main b {
  display: block;
  font-size: 13.5px;
  color: var(--ink);
}

.board-main .tiny {
  display: block;
  margin-top: 2px;
}

.board-warn {
  margin-left: 6px;
  font-style: normal;
  color: var(--orange);
}

.board-go {
  flex: none;
  padding: 4px 10px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--card);
  color: var(--blue);
  font: inherit;
  font-size: 11.5px;
  cursor: pointer;
}

.debate-row {
  flex-wrap: wrap;
}

.debate-row b {
  width: 100%;
  font-size: 13.5px;
  color: var(--ink);
}

.today-note {
  margin-top: 16px;
  font-size: 12.5px;
  color: var(--mute);
}

@media (max-width: 900px) {
  .today-panels {
    grid-template-columns: 1fr;
  }
}
</style>
