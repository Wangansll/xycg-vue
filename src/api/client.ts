import axios from 'axios'

export const http = axios.create({
  baseURL: import.meta.env.VITE_API_BASE || '/api',
  timeout: 15000,
  withCredentials: true,
  headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
})

http.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error?.response?.status
    if (status === 401 && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('xycg:unauthorized'))
    }
    const message = error?.response?.data?.message || error?.message || '请求失败，请稍后再试'
    return Promise.reject(Object.assign(error, { userMessage: message, status }))
  },
)

// 生产构建永远不使用 Mock。开发环境必须显式开启，避免漏配后把演示数据写进用户浏览器。
export const USE_MOCK = import.meta.env.DEV && import.meta.env.VITE_USE_MOCK === 'true'
export const DATA_SOURCE_LABEL = USE_MOCK ? '本地数据' : '实时接口数据'
// 新闻正文来自学校官网公开页面；与登录/后台的「本地数据」提示分开，避免被误认为演示新闻。
export const NEWS_DATA_SOURCE_LABEL = '学校官网公开新闻'
