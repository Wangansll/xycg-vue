<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useRoute, useRouter } from 'vue-router'
import {
  ElButton,
  ElCard,
  ElDatePicker,
  ElForm,
  ElFormItem,
  ElInput,
  ElMessage,
  ElOption,
  ElSelect,
  ElSwitch,
} from 'element-plus'
import type { FormInstance, FormRules } from 'element-plus'
import { useNewsStore } from '../../stores/news'
import { USE_MOCK } from '../../api/client'
import { errorMessage } from '../../lib/errors'
import { localDateString } from '../../lib/date'
import type { NewsPayload, NewsStatus } from '../../api/types'

const route = useRoute()
const router = useRouter()
const news = useNewsStore()
const { flatCategories } = storeToRefs(news)

const formRef = ref<FormInstance>()
const loading = ref(false)
const saving = ref(false)
const isNew = computed(() => !route.params.id)
const title = computed(() => (isNew.value ? '新建新闻' : '编辑新闻'))
const tagsText = ref('')

const form = reactive<NewsPayload>({
  title: '',
  summary: '',
  content: '',
  categoryId: '',
  author: '学校官网',
  cover: '',
  tags: [],
  publishedAt: localDateString(),
  status: 'draft' as NewsStatus,
  featured: false,
})

const rules: FormRules = {
  title: [{ required: true, message: '请填写标题', trigger: 'blur' }],
  summary: [{ required: true, message: '请填写摘要', trigger: 'blur' }],
  content: [{ required: true, message: '请填写正文', trigger: 'blur' }],
  categoryId: [{ required: true, message: '请选择分类', trigger: 'change' }],
}

onMounted(async () => {
  await news.fetchCategories()
  if (isNew.value) return
  loading.value = true
  try {
    const item = await news.fetchItem(String(route.params.id))
    if (!item) {
      ElMessage.error('新闻不存在')
      router.replace('/admin/news')
      return
    }
    Object.assign(form, {
      title: item.title,
      summary: item.summary,
      content: item.content,
      categoryId: item.categoryId,
      author: item.author,
      cover: item.cover || '',
      tags: item.tags,
      publishedAt: item.publishedAt,
      status: item.status,
      featured: item.featured || false,
    })
    tagsText.value = item.tags.join(', ')
  } finally {
    loading.value = false
  }
})

async function submit() {
  const valid = await formRef.value?.validate().catch(() => false)
  if (!valid || saving.value) return
  saving.value = true
  try {
    const payload: NewsPayload = {
      ...form,
      tags: tagsText.value
        .split(/[,，]/)
        .map((tag) => tag.trim())
        .filter(Boolean)
        .slice(0, 8),
    }
    const saved = await news.save(payload, isNew.value ? undefined : String(route.params.id))
    ElMessage.success(isNew.value ? (form.status === 'published' ? '已创建并发布' : '已创建草稿') : '已保存')
    router.replace(`/admin/news/${saved.id}/edit`)
  } catch (err) {
    ElMessage.error(errorMessage(err, '保存失败'))
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div v-loading="loading" class="admin-page">
    <div class="admin-page-head">
      <div>
        <h1>{{ title }}</h1>
        <p>
          {{
            USE_MOCK
              ? '前台展示字段与后台表单共用同一套类型；保存后写入本机 Mock 仓库。'
              : '前台展示字段与后台表单共用同一套类型；保存后写入服务端。'
          }}
        </p>
      </div>
      <div class="edit-actions">
        <ElButton @click="router.push('/admin/news')">取消</ElButton>
        <ElButton type="primary" :loading="saving" @click="submit">保存新闻</ElButton>
      </div>
    </div>

    <ElForm ref="formRef" :model="form" :rules="rules" label-position="top" class="edit-form">
      <ElCard shadow="never" class="edit-card">
        <ElFormItem label="标题" prop="title">
          <ElInput v-model="form.title" maxlength="80" show-word-limit placeholder="一句话说清这条新闻" />
        </ElFormItem>
        <ElFormItem label="摘要" prop="summary">
          <ElInput
            v-model="form.summary"
            type="textarea"
            :rows="2"
            maxlength="180"
            show-word-limit
            placeholder="列表和详情头部会显示这段摘要"
          />
        </ElFormItem>
        <div class="form-grid">
          <ElFormItem label="分类" prop="categoryId">
            <ElSelect v-model="form.categoryId" placeholder="选择分类">
              <ElOption
                v-for="category in flatCategories"
                :key="category.id"
                :label="'\u3000'.repeat(category.depth) + category.name"
                :value="category.id"
              />
            </ElSelect>
          </ElFormItem>
          <ElFormItem label="作者">
            <ElInput v-model="form.author" maxlength="30" />
          </ElFormItem>
          <ElFormItem label="发布日期">
            <ElDatePicker
              v-model="form.publishedAt"
              type="date"
              value-format="YYYY-MM-DD"
              placeholder="选择日期"
            />
          </ElFormItem>
          <ElFormItem label="状态">
            <ElSelect v-model="form.status">
              <ElOption label="草稿" value="draft" />
              <ElOption label="已发布" value="published" />
            </ElSelect>
          </ElFormItem>
        </div>
        <ElFormItem label="标签">
          <ElInput v-model="tagsText" placeholder="用逗号分隔，例如：教务, 选课, 通知" />
        </ElFormItem>
        <ElFormItem label="封面图地址（可选）">
          <ElInput v-model="form.cover" placeholder="/img/...；为空时前台使用渐变封面" />
        </ElFormItem>
        <ElFormItem label="置顶">
          <ElSwitch v-model="form.featured" />
          <span class="form-hint">置顶新闻会出现在前台第一张卡片。</span>
        </ElFormItem>
      </ElCard>

      <ElCard shadow="never" class="edit-card">
        <ElFormItem label="正文" prop="content">
          <ElInput
            v-model="form.content"
            type="textarea"
            :rows="16"
            maxlength="20000"
            show-word-limit
            placeholder="用空行分段，前台会拆成段落展示。"
          />
        </ElFormItem>
      </ElCard>
    </ElForm>
  </div>
</template>

<style scoped>
.admin-page {
  max-width: 1020px;
}

.admin-page-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 20px;
  margin-bottom: 18px;
}

.admin-page-head h1 {
  margin: 0;
  font-size: 26px;
  letter-spacing: -0.5px;
  color: #17263c;
}

.admin-page-head p {
  margin: 7px 0 0;
  color: #7a8ba3;
  font-size: 12px;
  line-height: 1.7;
}

.edit-actions {
  display: flex;
  gap: 8px;
}

.edit-form {
  display: grid;
  gap: 16px;
}

.edit-card {
  border: 1px solid #e8eef7;
  border-radius: 12px;
}

.form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 18px;
}

.form-hint {
  margin-left: 10px;
  color: #91a0b4;
  font-size: 12px;
}

@media (max-width: 700px) {
  .admin-page-head {
    align-items: flex-start;
    flex-direction: column;
  }

  .form-grid {
    grid-template-columns: 1fr;
  }
}
</style>
