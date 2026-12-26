<script setup lang="ts">
import { computed } from 'vue'
import { useSiteStore } from '../../stores/site'

const site = useSiteStore()
const snapshot = computed(() => site.snapshotDate || '日期未知')
const aiImages = computed(() => site.foodStats.aiImg ?? 0)
</script>

<template>
  <div class="detail about-detail">
    <div class="body">
      数科云栖校园网页版：校园资料、办事流程、食堂菜单、课表工具与校招岗位，打开即用。本站为个人整理，非学校官方站点。
    </div>
    <h4>数据来源</h4>
    <p v-if="site.sourceReady.food">
      ① 校内美团门店菜单快照（{{ snapshot }}，{{ site.shopCount ?? '—' }} 家店 /
      {{ site.dishCount ?? '—' }} 条菜单）；② 公开网页与公众号内容；③ 公开通知与办事文件。每条百科都标了出处。
    </p>
    <p v-else>
      ① 校内美团门店菜单快照暂未加载；② 公开网页与公众号内容；③ 公开通知与办事文件。每条百科都标了出处。
    </p>
    <h4>AI 标注</h4>
    <p v-if="site.sourceReady.food">
      菜品图中 {{ aiImages }} 张为 AI 生成示意图，卡片与详情均标「AI 图」，不作为门店实物。
    </p>
    <p v-else>菜品图的 AI 标注数据暂不可用。</p>
    <h4>免责</h4>
    <p>菜品月售、评分为平台快照原值，会变；办事流程以辅导员与学院最新通知为准。</p>
    <h4>隐私</h4>
    <p>
      未登录时，姓名、班级、课表、收藏与足迹只存本机；登录后随账号自动云同步。小栖会话、东盟清单等仅存本机；可在“我的”清空本机或管理云端。
    </p>
  </div>
</template>

<style scoped>
.about-detail h4 {
  margin: 16px 0 6px;
  font-size: 13px;
  font-weight: 700;
}
.about-detail p {
  margin: 0;
  color: #2d3a52;
  font-size: 14px;
  line-height: 1.9;
}
</style>
