import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { authApi } from '../api/auth'
import type { AuthUser } from '../api/types'
import { useAuthStore } from './auth'

vi.mock('../api/auth', () => ({
  authApi: {
    login: vi.fn(),
    me: vi.fn(),
    logout: vi.fn(),
  },
}))

const user: AuthUser = {
  id: 'u-1',
  username: 'admin',
  name: '管理员',
  role: 'admin',
}

describe('auth store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('restores an existing cookie session once', async () => {
    vi.mocked(authApi.me).mockResolvedValue(user)
    const auth = useAuthStore()

    expect(await auth.restore()).toBe(true)
    expect(auth.user).toEqual(user)
    expect(auth.isAuthenticated).toBe(true)

    expect(await auth.restore()).toBe(true)
    expect(authApi.me).toHaveBeenCalledTimes(1)
  })

  it('falls back to unauthenticated when restore fails', async () => {
    vi.mocked(authApi.me).mockRejectedValue(new Error('401'))
    const auth = useAuthStore()

    expect(await auth.restore()).toBe(false)
    expect(auth.user).toBeNull()
    expect(auth.initialized).toBe(true)
  })

  it('sets the user after login', async () => {
    vi.mocked(authApi.login).mockResolvedValue(user)
    const auth = useAuthStore()

    await auth.login({ username: 'admin', password: 'secret' })

    expect(auth.user).toEqual(user)
    expect(authApi.login).toHaveBeenCalledWith({ username: 'admin', password: 'secret' })
  })

  it('clears local state even if logout request fails', async () => {
    vi.mocked(authApi.me).mockResolvedValue(user)
    vi.mocked(authApi.logout).mockRejectedValue(new Error('network'))
    const auth = useAuthStore()
    await auth.restore()

    await expect(auth.logout()).rejects.toThrow('network')
    expect(auth.user).toBeNull()
  })

  it('can be cleared after a 401 event', async () => {
    vi.mocked(authApi.me).mockResolvedValue(user)
    const auth = useAuthStore()
    await auth.restore()

    auth.clear()

    expect(auth.user).toBeNull()
    expect(auth.isAuthenticated).toBe(false)
  })
})
