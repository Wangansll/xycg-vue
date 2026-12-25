import { ref } from 'vue'
import { defineStore } from 'pinia'

let timer: number | null = null

export const useUiStore = defineStore('ui', () => {
  const message = ref('')
  const visible = ref(false)

  function showToast(text: string): void {
    message.value = String(text || '')
    visible.value = true
    if (timer) window.clearTimeout(timer)
    timer = window.setTimeout(() => {
      visible.value = false
      timer = null
    }, 1900)
  }

  function hideToast(): void {
    visible.value = false
    if (timer) {
      window.clearTimeout(timer)
      timer = null
    }
  }

  return { message, visible, showToast, hideToast }
})
