import { RefreshCw, Circle, CheckCircle2 } from 'lucide-react'
import { RegisteredPlugin } from '../../hooks/usePlugins'

interface PluginsPanelProps {
  plugins: RegisteredPlugin[]
  refreshing: boolean
  onRefresh: () => void
}

function lastSeenLabel(lastSeenAt: string | null): { label: string; online: boolean } {
  if (!lastSeenAt) return { label: 'never seen', online: false }
  const diffMs = Date.now() - new Date(lastSeenAt).getTime()
  const diffMin = Math.floor(diffMs / 60000)
  if (diffMin < 2) return { label: 'just now', online: true }
  if (diffMin < 60) return { label: `${diffMin}m ago`, online: true }
  const diffH = Math.floor(diffMin / 60)
  if (diffH < 24) return { label: `${diffH}h ago`, online: false }
  return { label: `${Math.floor(diffH / 24)}d ago`, online: false }
}

export function PluginsPanel({ plugins, refreshing, onRefresh }: PluginsPanelProps) {
  const webhookPlugins = plugins.filter(p => !p.category || p.category === 'webhook')

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-border shrink-0">
        <span className="text-xs font-medium text-gray-300">Plugins</span>
        <button
          onClick={onRefresh}
          disabled={refreshing}
          className="flex items-center gap-1.5 px-2 py-1 text-xs text-gray-500 hover:text-gray-200 border border-border rounded transition-colors disabled:opacity-40"
        >
          <RefreshCw size={10} className={refreshing ? 'animate-spin' : ''} />
          Refresh
        </button>
      </div>

      <div className="flex-1 overflow-y-auto min-h-0 p-3">
        {webhookPlugins.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-32 gap-2 text-gray-700">
            <p className="text-xs text-gray-600">No plugins registered yet</p>
            <p className="text-[10px] text-gray-700 text-center max-w-48">
              Plugins register automatically on startup when <span className="font-mono text-gray-600">WindowpaneUrl</span> is configured
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {webhookPlugins.map(plugin => {
              const { label, online } = lastSeenLabel(plugin.lastSeenAt)
              return (
                <div key={plugin.id} className="bg-surface-3 border border-border rounded px-3 py-2">
                  <div className="flex items-center gap-2">
                    {online
                      ? <CheckCircle2 size={10} className="text-emerald-400 shrink-0" />
                      : <Circle size={10} className="text-gray-700 shrink-0" />
                    }
                    <span className="text-xs font-medium text-gray-200">{plugin.name}</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-900/40 text-purple-300 font-mono">{plugin.id}</span>
                    <span className="text-[10px] text-gray-600 ml-auto shrink-0">{label}</span>
                  </div>
                  {plugin.description && (
                    <p className="text-[10px] text-gray-600 mt-1 ml-4">{plugin.description}</p>
                  )}
                  {plugin.settings.length > 0 && (
                    <div className="mt-1.5 ml-4 flex flex-wrap gap-1">
                      {plugin.settings.map(s => (
                        <span key={s.key} className="text-[10px] px-1.5 py-0.5 rounded bg-surface-2 border border-border text-gray-500 font-mono">
                          {s.key}
                          {s.type === 'select' && s.options && (
                            <span className="text-gray-700"> ({s.options.join('|')})</span>
                          )}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
