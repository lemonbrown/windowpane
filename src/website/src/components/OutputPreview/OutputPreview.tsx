import { useState } from 'react'
import { Field, SelectorTestResult } from '../../types'
import { AlertTriangle, CheckCircle2, Code, Database, GitBranch, Plus, Trash2 } from 'lucide-react'

interface OutputPreviewProps {
  blueprint: Record<string, unknown>
  extractedData: Record<string, unknown> | null
  isExtracting: boolean
  fields: Field[]
  selectorResults: Map<string, SelectorTestResult>
  fullPipeline: Record<string, unknown>
  stepCount: number
  metadata: Record<string, string>
  onUpdateMetadata: (metadata: Record<string, string>) => void
}

function colorizeJSON(json: string): string {
  return json
    .replace(/("[\w-]+")\s*:/g, '<span class="json-key">$1</span>:')
    .replace(/:\s*(".*?")/g, ': <span class="json-string">$1</span>')
    .replace(/:\s*(\d+(\.\d+)?)/g, ': <span class="json-number">$1</span>')
    .replace(/:\s*(true|false)/g, ': <span class="json-bool">$1</span>')
    .replace(/:\s*(null)/g, ': <span class="json-null">$1</span>')
}

function JSONBlock({ data }: { data: unknown }) {
  const json = JSON.stringify(data, null, 2)
  const colored = colorizeJSON(json)
  return (
    <pre
      className="text-xs font-mono leading-relaxed p-3 overflow-auto"
      dangerouslySetInnerHTML={{ __html: colored }}
    />
  )
}

export function OutputPreview({
  blueprint,
  extractedData,
  isExtracting,
  fields,
  selectorResults,
  fullPipeline,
  stepCount,
  metadata,
  onUpdateMetadata,
}: OutputPreviewProps) {
  const [tab, setTab] = useState<'blueprint' | 'pipeline' | 'extracted'>('blueprint')

  const hasErrors = fields.some(f => {
    const r = selectorResults.get(f.id)
    return r && r.count === 0
  })

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      {/* Tab bar */}
      <div className="flex border-b border-border shrink-0">
        <button
          onClick={() => setTab('blueprint')}
          className={`flex items-center gap-1.5 px-3 py-1.5 text-xs transition-colors border-b-2 ${
            tab === 'blueprint'
              ? 'text-blue-400 border-blue-500'
              : 'text-gray-500 border-transparent hover:text-gray-300'
          }`}
        >
          <Code size={11} />
          Blueprint
        </button>
        <button
          onClick={() => setTab('pipeline')}
          className={`flex items-center gap-1.5 px-3 py-1.5 text-xs transition-colors border-b-2 ${
            tab === 'pipeline'
              ? 'text-purple-400 border-purple-500'
              : 'text-gray-500 border-transparent hover:text-gray-300'
          }`}
        >
          <GitBranch size={11} />
          Pipeline
          {stepCount > 1 && <span className="text-gray-600 text-xs">{stepCount}</span>}
        </button>
        <button
          onClick={() => setTab('extracted')}
          className={`flex items-center gap-1.5 px-3 py-1.5 text-xs transition-colors border-b-2 ${
            tab === 'extracted'
              ? 'text-emerald-400 border-emerald-500'
              : 'text-gray-500 border-transparent hover:text-gray-300'
          }`}
        >
          <Database size={11} />
          Extracted
          {extractedData && !isExtracting && (
            <span className="bg-emerald-900/40 text-emerald-400 rounded px-1">✓</span>
          )}
        </button>
      </div>

      {/* Field status badges */}
      {fields.length > 0 && selectorResults.size > 0 && (
        <div className="px-3 py-2 border-b border-border flex flex-wrap gap-1.5 shrink-0">
          {fields.map(f => {
            const r = selectorResults.get(f.id)
            if (!r) return null
            const ok = r.count > 0
            return (
              <span
                key={f.id}
                className={`flex items-center gap-1 text-xs px-1.5 py-0.5 rounded ${
                  ok ? 'bg-emerald-900/30 text-emerald-400' : 'bg-red-900/30 text-red-400'
                }`}
              >
                {ok ? <CheckCircle2 size={9} /> : <AlertTriangle size={9} />}
                {f.name}
                <span className="opacity-60">{r.count}×</span>
              </span>
            )
          })}
        </div>
      )}

      {/* Content */}
      <div className="flex-1 overflow-auto">
        {tab === 'blueprint' && (
          Object.keys(blueprint).length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-center px-4">
              <Code size={20} className="text-gray-700" />
              <p className="text-xs text-gray-600">Blueprint will appear here as you add fields</p>
            </div>
          ) : (
            <JSONBlock data={blueprint} />
          )
        )}

        {tab === 'pipeline' && (
          <div className="flex flex-col">
            <div className="flex flex-col gap-1.5 px-3 py-2.5 border-b border-border">
              <span className="text-[10px] text-amber-500/80 uppercase tracking-wider font-medium">Metadata</span>
              {Object.entries(metadata).map(([k, v]) => (
                <div key={k} className="flex items-center gap-1">
                  <input
                    type="text"
                    defaultValue={k}
                    onBlur={e => {
                      const newKey = e.target.value.trim()
                      if (!newKey || newKey === k) return
                      const next = Object.fromEntries(Object.entries(metadata).map(([ek, ev]) => ek === k ? [newKey, ev] : [ek, ev]))
                      onUpdateMetadata(next)
                    }}
                    className="w-24 bg-surface-3 border border-border rounded px-1.5 py-0.5 text-xs text-gray-300 font-mono outline-none focus:border-amber-700/60"
                    placeholder="key"
                  />
                  <span className="text-gray-700 text-xs">:</span>
                  <input
                    type="text"
                    value={v}
                    onChange={e => onUpdateMetadata({ ...metadata, [k]: e.target.value })}
                    className="flex-1 bg-surface-3 border border-border rounded px-1.5 py-0.5 text-xs text-gray-200 outline-none focus:border-amber-700/60"
                    placeholder="value"
                  />
                  <button
                    onClick={() => { const next = { ...metadata }; delete next[k]; onUpdateMetadata(next) }}
                    className="text-gray-600 hover:text-red-400 transition-colors shrink-0"
                  >
                    <Trash2 size={10} />
                  </button>
                </div>
              ))}
              <button
                onClick={() => onUpdateMetadata({ ...metadata, [`key${Object.keys(metadata).length + 1}`]: '' })}
                className="flex items-center gap-1 text-[10px] text-gray-600 hover:text-amber-400 transition-colors self-start"
              >
                <Plus size={10} /> Add field
              </button>
            </div>
            <JSONBlock data={fullPipeline} />
          </div>
        )}

        {tab === 'extracted' && (
          isExtracting ? (
            <div className="flex items-center justify-center gap-3 py-12">
              <div className="w-5 h-5 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
              <span className="text-xs text-gray-400">Extracting...</span>
            </div>
          ) : (
            <div className="flex flex-col">
              {Object.keys(metadata).length > 0 && (
                <div className="px-3 py-2 border-b border-border">
                  <span className="text-[10px] text-amber-500/80 uppercase tracking-wider font-medium block mb-1">Metadata</span>
                  <div className="flex flex-col gap-0.5">
                    {Object.entries(metadata).map(([k, v]) => (
                      <div key={k} className="flex gap-2 text-xs font-mono">
                        <span className="text-amber-400/70">{k}</span>
                        <span className="text-gray-600">:</span>
                        <span className="text-gray-300">{v || <span className="text-gray-700 italic">empty</span>}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {extractedData ? (
                <JSONBlock data={extractedData} />
              ) : (
                <div className="flex flex-col items-center justify-center gap-2 py-12 text-center px-4">
                  <Database size={20} className="text-gray-700" />
                  <p className="text-xs text-gray-600">Hit "Run" to extract data</p>
                </div>
              )}
            </div>
          )
        )}
      </div>

      {/* Error warnings */}
      {hasErrors && (
        <div className="shrink-0 border-t border-red-900/40 bg-red-950/20 px-3 py-2">
          <div className="flex items-start gap-2">
            <AlertTriangle size={12} className="text-red-400 mt-0.5 shrink-0" />
            <div>
              <p className="text-xs text-red-400 font-medium">Some selectors matched 0 elements</p>
              <p className="text-xs text-gray-500 mt-0.5">The page may have changed or the selector is too specific.</p>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
