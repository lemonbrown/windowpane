import { useState, useEffect, useCallback } from 'react'

const API = 'http://localhost:5001'

export interface PluginSettingSchema {
  key: string
  label: string
  /** 'string' | 'select' | 'bool' */
  type: 'string' | 'select' | 'bool'
  options?: string[]
  default?: string
  description?: string
}

export interface RegisteredPlugin {
  id: string
  name: string
  baseUrl: string
  description: string
  /** "webhook" (default) | "storage" */
  category: string
  settings: PluginSettingSchema[]
  lastSeenAt: string | null
  registeredAt: string
}

export function usePlugins() {
  const [plugins, setPlugins] = useState<RegisteredPlugin[]>([])
  const [refreshing, setRefreshing] = useState(false)

  const fetchPlugins = useCallback(async () => {
    try {
      const res = await fetch(`${API}/api/plugins`)
      if (res.ok) setPlugins(await res.json())
    } catch { /* server not running */ }
  }, [])

  const refresh = useCallback(async () => {
    setRefreshing(true)
    try {
      const res = await fetch(`${API}/api/plugins/refresh`, { method: 'POST' })
      if (res.ok) setPlugins(await res.json())
    } catch { /* server not running */ }
    finally { setRefreshing(false) }
  }, [])

  useEffect(() => {
    fetchPlugins()
    const id = setInterval(fetchPlugins, 10_000)
    return () => clearInterval(id)
  }, [fetchPlugins])

  return { plugins, refreshing, refresh, fetchPlugins }
}
