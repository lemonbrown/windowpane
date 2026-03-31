import { useState } from 'react'
import { X, Copy, WrapText, Check } from 'lucide-react'

interface JsonEditorModalProps {
  blueprintJson: string
  actionsJson: string
  onApply: (blueprintJson: string, actionsJson: string) => void
  onClose: () => void
}

function tryFormat(json: string): string {
  try { return JSON.stringify(JSON.parse(json), null, 2) } catch { return json }
}

function validateJson(text: string): string | null {
  try { JSON.parse(text); return null } catch (e) { return (e as Error).message }
}

export function JsonEditorModal({ blueprintJson, actionsJson, onApply, onClose }: JsonEditorModalProps) {
  const [tab, setTab] = useState<'blueprint' | 'actions'>('blueprint')
  const [bpText, setBpText] = useState(() => tryFormat(blueprintJson))
  const [actText, setActText] = useState(() => tryFormat(actionsJson))
  const [copied, setCopied] = useState(false)

  const current = tab === 'blueprint' ? bpText : actText
  const setCurrent = tab === 'blueprint' ? setBpText : setActText

  const bpError = validateJson(bpText)
  const actError = validateJson(actText)
  const currentError = tab === 'blueprint' ? bpError : actError
  const canApply = !bpError && !actError

  const handleFormat = () => setCurrent(tryFormat(current))

  const handleCopy = async () => {
    await navigator.clipboard.writeText(current)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  const handleApply = () => {
    if (!canApply) return
    onApply(bpText, actText)
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-6"
      onClick={e => { if (e.target === e.currentTarget) onClose() }}
    >
      <div className="bg-surface-1 border border-border rounded-lg flex flex-col w-full max-w-4xl" style={{ height: '82vh' }}>

        {/* Header */}
        <div className="flex items-center gap-3 px-4 py-3 border-b border-border shrink-0">
          <span className="text-sm font-medium text-gray-200">Edit Pipeline JSON</span>
          <div className="text-xs text-gray-600">— changes are authoritative for runs, jobs and exports</div>
          <div className="flex-1" />

          {/* Tab toggle */}
          <div className="flex rounded border border-border overflow-hidden text-xs">
            <button
              onClick={() => setTab('blueprint')}
              className={`flex items-center gap-1.5 px-3 py-1 transition-colors ${tab === 'blueprint' ? 'bg-purple-700/60 text-gray-100' : 'text-gray-500 hover:text-gray-300'}`}
            >
              Blueprint
              {bpError && <span className="w-1.5 h-1.5 rounded-full bg-red-500 shrink-0" />}
            </button>
            <button
              onClick={() => setTab('actions')}
              className={`flex items-center gap-1.5 px-3 py-1 transition-colors ${tab === 'actions' ? 'bg-purple-700/60 text-gray-100' : 'text-gray-500 hover:text-gray-300'}`}
            >
              Actions
              {actError && <span className="w-1.5 h-1.5 rounded-full bg-red-500 shrink-0" />}
            </button>
          </div>

          <button
            onClick={handleFormat}
            className="p-1.5 text-gray-500 hover:text-gray-300 border border-border rounded transition-colors"
            title="Format JSON"
          >
            <WrapText size={12} />
          </button>
          <button
            onClick={handleCopy}
            className="p-1.5 text-gray-500 hover:text-gray-300 border border-border rounded transition-colors"
            title="Copy to clipboard"
          >
            {copied ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
          </button>
          <button onClick={onClose} className="text-gray-500 hover:text-gray-300 transition-colors ml-1">
            <X size={16} />
          </button>
        </div>

        {/* Editor textarea */}
        <textarea
          className={`flex-1 min-h-0 bg-surface-0 text-gray-200 font-mono text-xs p-4 resize-none outline-none border-b transition-colors ${currentError ? 'border-red-700/50' : 'border-border'}`}
          value={current}
          onChange={e => setCurrent(e.target.value)}
          spellCheck={false}
          autoComplete="off"
        />

        {/* Footer */}
        <div className="flex items-center gap-3 px-4 py-3 shrink-0">
          {currentError
            ? <span className="text-xs text-red-400 flex-1 truncate font-mono">⚠ {currentError}</span>
            : <span className="text-xs text-gray-700 flex-1">Valid JSON</span>
          }
          <button onClick={onClose} className="px-3 py-1 text-xs text-gray-500 hover:text-gray-300 transition-colors">
            Cancel
          </button>
          <button
            onClick={handleApply}
            disabled={!canApply}
            className="px-3 py-1 text-xs font-medium bg-purple-600 hover:bg-purple-500 disabled:bg-surface-3 disabled:text-gray-600 text-white rounded transition-colors"
          >
            Apply Changes
          </button>
        </div>

      </div>
    </div>
  )
}
