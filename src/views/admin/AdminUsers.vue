<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ElButton, ElInput, ElMessage, ElMessageBox, ElTable, ElTableColumn, ElTag } from 'element-plus'
import { authApi } from '../../api/auth'
import type { AdminUserItem } from '../../api/types'
import { errorMessage } from '../../lib/errors'

const users = ref<AdminUserItem[]>([])
const q = ref('')
const loading = ref(false)

const filteredUsers = computed(() => {
  const keyword = q.value.trim().toLowerCase()
  if (!keyword) return users.value
  return users.value.filter(
    (item) => item.username.toLowerCase().includes(keyword) || item.name.toLowerCase().includes(keyword),
  )
})

function roleLabel(role: AdminUserItem['role']): string {
  return role === 'admin' ? '管理员' : role === 'editor' ? '编辑' : '普通用户'
}

function roleTag(role: AdminUserItem['role']): 'danger' | 'warning' | 'info' {
  return role === 'admin' ? 'danger' : role === 'editor' ? 'warning' : 'info'
}

async function load(): Promise<void> {
  if (loading.value) return
  loading.value = true
  try {
    users.value = await authApi.adminUsers()
  } catch (err) {
    ElMessage.error(errorMessage(err, '用户列表加载失败'))
  } finally {
    loading.value = false
  }
}

async function toggleStatus(row: unknown): Promise<void> {
  const user = row as AdminUserItem
  const next = user.status === 1 ? 0 : 1
  try {
    await ElMessageBox.confirm(
      next === 0
        ? `停用后「${user.username}」会被强制下线且无法登录，确定停用？`
        : `确定重新启用「${user.username}」？`,
      next === 0 ? '停用账号' : '启用账号',
      { type: 'warning', confirmButtonText: '确定', cancelButtonText: '取消' },
    )
    await authApi.setUserStatus(user.id, next)
    ElMessage.success(next === 0 ? '账号已停用' : '账号已启用')
    await load()
  } catch (err) {
    if (err !== 'cancel' && err !== 'close') ElMessage.error(errorMessage(err, '操作失败'))
  }
}

async function resetPassword(row: unknown): Promise<void> {
  const user = row as AdminUserItem
  try {
    await ElMessageBox.confirm(
      `将生成一个新的临时密码，并让「${user.username}」的所有登录设备下线。`,
      '重置密码',
      { type: 'warning', confirmButtonText: '生成新密码', cancelButtonText: '取消' },
    )
    const result = await authApi.resetUserPassword(user.id)
    await load()
    await ElMessageBox.alert(
      result.password
        ? `用户 ${user.username} 的新临时密码：\n${result.password}\n\n请把密码转交给用户，并提醒登录后尽快修改。`
        : '临时密码已重置。',
      '密码已重置',
      { type: 'success', confirmButtonText: '我已记录' },
    )
  } catch (err) {
    if (err !== 'cancel' && err !== 'close') ElMessage.error(errorMessage(err, '重置密码失败'))
  }
}

async function removeUser(row: unknown): Promise<void> {
  const user = row as AdminUserItem
  try {
    await ElMessageBox.confirm(
      `确定永久删除普通用户「${user.username}」？该操作不可恢复，账号会立即失效。`,
      '删除用户',
      { type: 'error', confirmButtonText: '删除', cancelButtonText: '取消' },
    )
    await authApi.deleteUser(user.id)
    ElMessage.success('用户已删除')
    await load()
  } catch (err) {
    if (err !== 'cancel' && err !== 'close') ElMessage.error(errorMessage(err, '删除失败'))
  }
}

onMounted(() => {
  void load()
})
</script>

<template>
  <div class="admin-users">
    <div class="users-head">
      <div>
        <h1>用户管理</h1>
        <p>查看注册用户、停用账号、重置密码或删除普通用户；管理员和编辑账号不在操作范围内。</p>
      </div>
      <div class="users-tools">
        <ElInput v-model="q" clearable placeholder="搜索用户名或昵称" style="width: 220px" />
        <ElButton :loading="loading" @click="load">刷新</ElButton>
      </div>
    </div>

    <div class="users-card">
      <ElTable v-loading="loading" :data="filteredUsers" style="width: 100%" empty-text="暂无用户">
        <ElTableColumn prop="username" label="用户名" min-width="130" />
        <ElTableColumn prop="name" label="昵称" min-width="130" />
        <ElTableColumn label="角色" width="100">
          <template #default="{ row }">
            <ElTag :type="roleTag(row.role)" effect="plain" size="small">
              {{ roleLabel(row.role) }}
            </ElTag>
          </template>
        </ElTableColumn>
        <ElTableColumn label="状态" width="90">
          <template #default="{ row }">
            <ElTag :type="row.status === 1 ? 'success' : 'info'" size="small">
              {{ row.status === 1 ? '正常' : '已停用' }}
            </ElTag>
          </template>
        </ElTableColumn>
        <ElTableColumn label="最近登录" min-width="170">
          <template #default="{ row }">{{ row.lastLoginAt || '—' }}</template>
        </ElTableColumn>
        <ElTableColumn label="注册时间" min-width="170">
          <template #default="{ row }">{{ row.createdAt || '—' }}</template>
        </ElTableColumn>
        <ElTableColumn label="操作" width="270" fixed="right">
          <template #default="{ row }">
            <template v-if="row.role === 'user'">
              <ElButton size="small" @click="toggleStatus(row)">
                {{ row.status === 1 ? '停用' : '启用' }}
              </ElButton>
              <ElButton size="small" @click="resetPassword(row)">重置密码</ElButton>
              <ElButton size="small" type="danger" text @click="removeUser(row)">删除</ElButton>
            </template>
            <span v-else class="tiny">—</span>
          </template>
        </ElTableColumn>
      </ElTable>
    </div>
  </div>
</template>

<style scoped>
.admin-users {
  display: grid;
  gap: 18px;
}

.users-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 18px;
  flex-wrap: wrap;
}

.users-head h1 {
  margin: 0 0 6px;
  color: #17263c;
  font-size: 24px;
  letter-spacing: -0.3px;
}

.users-head p {
  margin: 0;
  color: #7a8ba3;
  font-size: 13px;
  line-height: 1.7;
}

.users-tools {
  display: flex;
  align-items: center;
  gap: 10px;
}

.users-card {
  background: #fff;
  border: 1px solid #e6edf6;
  border-radius: 14px;
  padding: 10px 12px 16px;
  box-shadow: 0 12px 34px -24px rgba(23, 48, 79, 0.28);
  overflow: hidden;
}
</style>
