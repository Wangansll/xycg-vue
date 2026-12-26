<script setup lang="ts">
import { computed } from 'vue'
import { useSiteStore } from '../stores/site'
import { GUIDE_FLOW_TOTAL } from '../data/guideCatalog'
import PageHead from '../components/PageHead.vue'
import ToolIcon from '../components/ToolIcon.vue'

const site = useSiteStore()
const tools = computed(() => [
  {
    key: 'book',
    title: '校园百科',
    desc: `校园导览、${site.kbCount ?? '—'} 条校内资料、${GUIDE_FLOW_TOTAL} 条办事流程，每条带出处。`,
    to: '/campus?tab=wiki',
  },
  {
    key: 'file',
    title: '办事流程',
    desc: `${GUIDE_FLOW_TOTAL} 条请假、缓考、重修、证明等流程，按公开通知整理。`,
    to: '/campus?tab=guide',
  },
  {
    key: 'calendar',
    title: '课表',
    desc: '按周查看、点格添加，文本、文件、截图都能导入。',
    to: '/timetable',
  },
  { key: 'gpa', title: 'GPA 计算器', desc: '按学分加权，算平均分和 4.0 制绩点。', to: '/gpa' },
  {
    key: 'globe',
    title: '常用网站',
    desc: '教务、智圩、官网、学院、招生、就业、图书馆，站内打开。',
    to: '/web',
  },
  {
    key: 'food',
    title: '美食鉴赏',
    desc: `${site.dishCount ?? '—'} 条菜单、${site.shopCount ?? '—'} 家店、${site.reviewCount ?? '—'} 条口碑，带图。`,
    to: '/food',
  },
  { key: 'globe', title: '东盟专区', desc: '汇率、时差、十国速查、签证口径与出行清单。', to: '/asean' },
  { key: 'case', title: '吉利专区', desc: '集团概况、校招实习、岗位筛选与求职助手。', to: '/geely' },
])
const snapshot = computed(() => site.snapshotDate || '日期未知')
</script>

<template>
  <PageHead
    crumb="校园工具"
    title="校园工具"
    :sub="`${tools.length} 个常用入口，打开即用；未登录时收藏、足迹和课表只存本机，登录后随账号云同步。`"
  >
    <template #meta
      ><b>{{ tools.length }}</b
      >个入口</template
    >
  </PageHead>

  <div class="container">
    <div class="tools cols3">
      <RouterLink v-for="tool in tools" :key="tool.key" class="tool" :to="tool.to">
        <div class="ic"><ToolIcon :name="tool.key" /></div>
        <h3>{{ tool.title }}</h3>
        <p>{{ tool.desc }}</p>
        <div class="arrow">打开 →</div>
      </RouterLink>
    </div>

    <div class="panel" style="margin-top: 24px">
      <div class="panel-h"><h3>站点说明</h3></div>
      <div class="bd" style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 24px">
        <div>
          <div style="font-size: 13px; font-weight: 700; margin-bottom: 6px">完整功能</div>
          <div class="muted">搜索、筛选、详情、收藏、足迹、课表解析、GPA 计算，桌面端一次给全。</div>
        </div>
        <div>
          <div style="font-size: 13px; font-weight: 700; margin-bottom: 6px">数据更新</div>
          <div class="muted">菜单快照 {{ snapshot }}；百科与办事流程随公开通知更新，以最新通知为准。</div>
        </div>
        <div>
          <div style="font-size: 13px; font-weight: 700; margin-bottom: 6px">本机数据</div>
          <div class="muted">
            未登录时，姓名、班级、课表、收藏、足迹、GPA
            与指南进度只存在浏览器里；登录后随账号自动云同步。东盟清单、小栖会话等仅存本机；可在“我的”清空本机或管理云端。
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
