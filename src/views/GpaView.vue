<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import PageHead from '../components/PageHead.vue'
import { GPA_STORAGE_KEY, calcGpa } from '../lib/gpa'
import { personalScopeId, readScopedItem, removeScopedItem, writeScopedItem } from '../lib/personalScope'

interface Row {
  id: string
  name: string
  credit: string
  score: string
}

const STORAGE_KEY = GPA_STORAGE_KEY
const rows = ref<Row[]>([])

function makeId(): string {
  return Math.random().toString(36).slice(2, 10)
}

function makeRow(): Row {
  return { id: makeId(), name: '', credit: '', score: '' }
}

function loadRows(): void {
  try {
    const raw = readScopedItem(STORAGE_KEY)
    const parsed = raw ? (JSON.parse(raw) as unknown) : null
    if (Array.isArray(parsed)) {
      const valid = parsed
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
        .map((item) => ({
          id: String(item.id || makeId()),
          name: String(item.name || ''),
          credit: String(item.credit ?? ''),
          score: String(item.score ?? ''),
        }))
      if (valid.length) {
        rows.value = valid
        return
      }
    }
  } catch {
    /* 本机数据损坏时直接回到空白表 */
  }
  rows.value = [makeRow()]
}

const result = computed(() =>
  calcGpa(
    rows.value.map((row) => ({
      credit: String(row.credit).trim() ? Number(row.credit) : Number.NaN,
      score: String(row.score).trim() ? Number(row.score) : Number.NaN,
    })),
  ),
)
const invalidCount = computed(
  () =>
    rows.value.filter((row) => {
      if (!String(row.credit).trim() && !String(row.score).trim()) return false
      const credit = Number(row.credit)
      const score = Number(row.score)
      return !(Number.isFinite(credit) && credit > 0 && Number.isFinite(score) && score >= 0 && score <= 100)
    }).length,
)
const hasResult = computed(() => result.value.courses > 0)

function addRow(): void {
  rows.value.push(makeRow())
}

function removeRow(id: string): void {
  rows.value = rows.value.filter((row) => row.id !== id)
  if (!rows.value.length) rows.value = [makeRow()]
}

function resetRows(): void {
  if (!rows.value.some((row) => row.name || row.credit || row.score)) {
    rows.value = [makeRow()]
    return
  }
  if (!window.confirm('清空所有课程和成绩？本机保存的记录也会一起删掉。')) return
  rows.value = [makeRow()]
  removeScopedItem(STORAGE_KEY)
}

function fillSample(): void {
  rows.value = [
    { id: makeId(), name: '高等数学', credit: '4', score: '88' },
    { id: makeId(), name: '大学英语', credit: '3', score: '92' },
    { id: makeId(), name: '数据结构', credit: '3.5', score: '84' },
    { id: makeId(), name: '体育', credit: '1', score: '76' },
  ]
}

watch(
  rows,
  (value) => {
    try {
      writeScopedItem(STORAGE_KEY, JSON.stringify(value))
    } catch {
      /* 隐私模式下存不了就只在当前页计算 */
    }
  },
  { deep: true },
)

onMounted(loadRows)
watch(personalScopeId, () => loadRows())
</script>

<template>
  <PageHead
    crumb="校园工具"
    title="GPA 计算器"
    sub="按学分加权，算平均分和 4.0 制绩点；登录后自动云同步，未登录仅保存在本机。"
  >
    <template #meta><b>4.0</b>制估算</template>
  </PageHead>

  <div class="container">
    <div class="gpa-wrap">
      <section class="gpa-card">
        <div class="gpa-head">
          <div>
            <h2>课程与成绩</h2>
            <p>学分填数字，成绩填百分制；空行不会计入。</p>
          </div>
          <button type="button" class="ghost" @click="resetRows">清空</button>
        </div>

        <div class="gpa-row gpa-row-head" aria-hidden="true">
          <span>课程</span>
          <span>学分</span>
          <span>成绩</span>
          <span></span>
        </div>

        <div class="gpa-rows">
          <div v-for="(row, index) in rows" :key="row.id" class="gpa-row">
            <input
              v-model="row.name"
              type="text"
              :aria-label="`第 ${index + 1} 门课程名称`"
              placeholder="课程名（可选）"
              maxlength="40"
            />
            <input
              v-model="row.credit"
              type="number"
              :aria-label="`第 ${index + 1} 门课程学分`"
              placeholder="学分"
              min="0"
              max="30"
              step="0.5"
              inputmode="decimal"
            />
            <input
              v-model="row.score"
              type="number"
              :aria-label="`第 ${index + 1} 门课程成绩`"
              placeholder="成绩"
              min="0"
              max="100"
              step="1"
              inputmode="decimal"
            />
            <button
              type="button"
              class="del"
              :aria-label="`删除第 ${index + 1} 门课程`"
              title="删除这门课"
              @click="removeRow(row.id)"
            >
              ×
            </button>
          </div>
        </div>

        <div class="gpa-actions">
          <button type="button" class="add" @click="addRow">＋ 添加课程</button>
          <button v-if="!hasResult" type="button" class="sample" @click="fillSample">填入示例</button>
        </div>

        <p class="gpa-note">
          按常见 4.0
          分段估算（90–100=4.0，85–89=3.7，82–84=3.3，78–81=3.0，75–77=2.7，72–74=2.3，68–71=2.0，64–67=1.5，60–63=1.0，低于
          60=0）。各校、各学院细则可能不同，评奖评优请以教务处口径为准。
        </p>
      </section>

      <aside class="gpa-summary" aria-live="polite">
        <span class="k">WEIGHTED</span>
        <div class="big" :class="{ waiting: !hasResult }">
          <template v-if="hasResult">{{ result.weighted.toFixed(2) }}<small>分</small></template>
          <template v-else>待计算</template>
        </div>
        <div class="sum-row">
          <span>4.0 制绩点</span>
          <b>{{ hasResult ? result.gpa.toFixed(2) : '—' }}</b>
        </div>
        <div class="sum-row">
          <span>有效总学分</span>
          <b>{{ hasResult ? result.credits.toFixed(1) : '—' }}</b>
        </div>
        <div class="sum-row">
          <span>已计入课程</span>
          <b
            >{{ result.courses }}<em> / {{ rows.length }}</em></b
          >
        </div>
        <p v-if="invalidCount > 0" class="warn">
          有 {{ invalidCount }} 行学分或成绩不完整/超出 0–100，未计入结果。
        </p>
        <p v-else-if="!hasResult" class="hint">填入学分和成绩后，这里会实时出结果。</p>
        <p class="local">未登录时数据仅保存在这台设备；登录后会自动同步到账号，可在“我的”中管理云端数据。</p>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.gpa-wrap {
  display: grid;
  grid-template-columns: minmax(0, 1.55fr) minmax(280px, 0.65fr);
  gap: 20px;
  align-items: start;
  padding-bottom: 64px;
}
.gpa-card,
.gpa-summary {
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: 16px;
  box-shadow: var(--sh);
}
.gpa-card {
  padding: 22px;
  min-width: 0;
}
.gpa-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 16px;
}
.gpa-head h2 {
  margin: 0 0 5px;
  font-size: 18px;
}
.gpa-head p {
  margin: 0;
  font-size: 12.5px;
  color: var(--mute);
}
.ghost {
  flex-shrink: 0;
  height: 32px;
  padding: 0 12px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: #fff;
  color: var(--sub);
  font-size: 12px;
  cursor: pointer;
}
.ghost:hover {
  color: var(--blue);
  border-color: #b9c8de;
}
.gpa-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 92px 92px 34px;
  gap: 8px;
  align-items: center;
  padding: 7px 0;
  border-bottom: 1px dashed var(--line);
}
.gpa-row-head {
  padding: 0 0 7px;
  border-bottom: 1px solid var(--line);
  font-size: 11px;
  letter-spacing: 0.5px;
  color: var(--mute);
}
.gpa-row input {
  width: 100%;
  min-width: 0;
  height: 38px;
  padding: 0 10px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: #fff;
  color: var(--ink);
  font-size: 13.5px;
  transition: 0.15s;
}
.gpa-row input:focus {
  outline: none;
  border-color: #9fb6d4;
  box-shadow: 0 0 0 3px rgba(35, 77, 140, 0.08);
}
.gpa-row input::placeholder {
  color: #a7b2c1;
}
.del {
  width: 32px;
  height: 32px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #a3adba;
  font-size: 20px;
  line-height: 1;
  cursor: pointer;
}
.del:hover {
  background: #fdf0ee;
  color: #c4553f;
}
.gpa-actions {
  display: flex;
  gap: 10px;
  align-items: center;
  margin-top: 14px;
}
.add,
.sample {
  height: 36px;
  padding: 0 13px;
  border-radius: 8px;
  font-size: 12.5px;
  cursor: pointer;
}
.add {
  border: 1px dashed #b9a582;
  background: #fbf7ef;
  color: #7b6542;
}
.add:hover {
  border-color: var(--blue);
  color: var(--blue);
}
.sample {
  border: 0;
  background: transparent;
  color: var(--blue);
}
.gpa-note {
  margin: 18px 0 0;
  padding-top: 13px;
  border-top: 1px solid var(--line);
  font-size: 11.5px;
  line-height: 1.75;
  color: var(--mute);
}
.gpa-summary {
  position: sticky;
  top: 92px;
  padding: 22px;
  background: linear-gradient(160deg, #fff 0%, #fbf8f1 100%);
}
.gpa-summary .k {
  color: var(--blue);
  font-size: 11px;
  letter-spacing: 2px;
  font-weight: 700;
}
.big {
  margin: 8px 0 18px;
  font-size: 52px;
  line-height: 1;
  letter-spacing: -2px;
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}
.big.waiting {
  padding: 12px 0 14px;
  font-size: 26px;
  letter-spacing: 0;
  font-weight: 600;
  color: var(--mute);
}
.big small {
  margin-left: 4px;
  font-size: 14px;
  letter-spacing: 0;
  color: var(--mute);
  font-weight: 400;
}
.sum-row {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  padding: 10px 0;
  border-top: 1px dashed var(--line);
  font-size: 13px;
  color: var(--sub);
}
.sum-row b {
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}
.sum-row em {
  font-style: normal;
  font-weight: 400;
  color: var(--mute);
}
.warn,
.hint,
.local {
  margin: 14px 0 0;
  font-size: 11.5px;
  line-height: 1.7;
}
.warn {
  color: #b35a34;
}
.hint {
  color: var(--mute);
}
.local {
  padding-top: 12px;
  border-top: 1px solid var(--line);
  color: var(--mute);
}
@media (max-width: 900px) {
  .gpa-wrap {
    grid-template-columns: 1fr;
  }
  .gpa-summary {
    position: static;
    order: -1;
  }
  .big {
    font-size: 44px;
  }
}
@media (max-width: 560px) {
  .gpa-card,
  .gpa-summary {
    padding: 16px;
  }
  .gpa-row {
    grid-template-columns: minmax(0, 1fr) 64px 64px 30px;
    gap: 5px;
  }
  .gpa-row input {
    padding: 0 7px;
    font-size: 12.5px;
  }
  .gpa-head p {
    display: none;
  }
}
</style>
