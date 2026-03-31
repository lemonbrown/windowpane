import { useState, useCallback, useRef, useMemo } from 'react'
import { X, Play, Download, CheckCircle2, XCircle, Loader2, GitBranch, Globe, Link2, Zap, FolderOpen, Shield, Layers } from 'lucide-react'
import { WorkflowMeta } from '../../types'

type RunStatus = 'idle' | 'running' | 'done' | 'error'
type StepStatus = 'pending' | 'running' | 'done' | 'error'

interface ItemInfo {
  index: number
  url: string
  status: 'running' | 'done' | 'error'
  error?: string
}

interface ItemError {
  index: number
  url: string
  error: string
}

interface StepState {
  status: StepStatus
  result?: Record<string, unknown>
  error?: string
  total?: number
  completed?: number
  errors?: number
  recentItems: ItemInfo[]
  itemErrors?: ItemError[]
}

interface PipelineStep {
  id: string
  type: 'page' | 'follow'
  label: string
  url?: string
  from?: { step: string; list: string; urlField: string }
  fields?: Record<string, unknown>
}

interface ActionStep {
  id: string
  type: string
  label?: string
}

interface PipelineRunnerProps {
  pipeline: Record<string, unknown>
  pipelineId: string
  workflows: WorkflowMeta[]
  toWorkflowBlueprint: (workflowId: string | null) => Record<string, unknown>
  onClose: () => void
}

function StatusIcon({ status }: { status: StepStatus }) {
  if (status === 'running') return <Loader2 size={13} className="text-blue-400 animate-spin shrink-0" />
  if (status === 'done') return <CheckCircle2 size={13} className="text-emerald-400 shrink-0" />
  if (status === 'error') return <XCircle size={13} className="text-red-400 shrink-0" />
  return <div className="w-3 h-3 rounded-full border border-gray-600 shrink-0" />
}

function StepCard({ step, state }: { step: PipelineStep; state?: StepState }) {
  const status = state?.status ?? 'pending'
  const isFollow = step.type === 'follow'

  const progressPct = (state?.total && state.total > 0)
    ? Math.round(((state.completed ?? 0) / state.total) * 100)
    : 0

  const previewFields = state?.result
    ? Object.entries(state.result).slice(0, 4)
    : []

  return (
    <div className={`rounded border px-3 py-2.5 transition-colors ${status === 'running' ? 'border-blue-700/60 bg-blue-950/20' : status === 'done' ? 'border-emerald-800/40 bg-emerald-950/10' : status === 'error' ? 'border-red-800/40 bg-red-950/10' : 'border-border bg-surface-2/50'}`}>
      {/* Step header */}
      <div className="flex items-center gap-2 mb-1.5">
        <StatusIcon status={status} />
        {isFollow
          ? <Link2 size={11} className="text-purple-400 shrink-0" />
          : <Globe size={11} className="text-blue-400 shrink-0" />}
        <span className="text-xs font-medium text-gray-200">{step.label}</span>
        <span className="text-xs text-gray-600">{isFollow ? 'follow' : 'page'}</span>
        {status === 'pending' && <span className="text-xs text-gray-700 ml-auto">waiting…</span>}
      </div>

      {/* Page step result preview */}
      {!isFollow && previewFields.length > 0 && (
        <div className="mt-1.5 space-y-0.5">
          {previewFields.map(([key, val]) => (
            <div key={key} className="flex gap-2 text-xs">
              <span className="text-gray-500 shrink-0 w-20 truncate">{key}</span>
              <span className="text-gray-300 truncate">
                {Array.isArray(val)
                  ? <span className="text-purple-400">[{val.length} items]</span>
                  : String(val ?? '').slice(0, 80)}
              </span>
            </div>
          ))}
          {Object.keys(state!.result!).length > 4 && (
            <span className="text-xs text-gray-600">+{Object.keys(state!.result!).length - 4} more fields</span>
          )}
        </div>
      )}

      {/* Page step error */}
      {!isFollow && state?.error && (
        <p className="text-xs text-red-400 mt-1">{state.error}</p>
      )}

      {/* Follow step progress */}
      {isFollow && state?.total !== undefined && (
        <div className="mt-1.5 space-y-1.5">
          <div className="flex items-center gap-2">
            <div className="flex-1 h-1.5 bg-surface-3 rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${status === 'done' ? 'bg-emerald-500' : 'bg-blue-500'}`}
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <span className="text-xs text-gray-400 shrink-0 font-mono">
              {state.completed ?? 0}/{state.total}
            </span>
            {(state.errors ?? 0) > 0 && (
              <span className="text-xs text-red-400 shrink-0">{state.errors} err</span>
            )}
          </div>

          {/* Recent items */}
          {state.recentItems.length > 0 && (
            <div className="space-y-0.5 max-h-32 overflow-y-auto">
              {state.recentItems.slice(0, 8).map(item => (
                <div key={item.index} className="text-xs">
                  <div className="flex items-center gap-1.5">
                    {item.status === 'running' && <Loader2 size={9} className="text-blue-400 animate-spin shrink-0" />}
                    {item.status === 'done' && <CheckCircle2 size={9} className="text-emerald-400 shrink-0" />}
                    {item.status === 'error' && <XCircle size={9} className="text-red-400 shrink-0" />}
                    <span className={`font-mono truncate ${item.status === 'error' ? 'text-red-400' : 'text-gray-500'}`}>
                      {(() => { try { return new URL(item.url).pathname } catch { return item.url.slice(0, 60) } })()}
                    </span>
                  </div>
                  {item.status === 'error' && item.error && (
                    <p className="text-[10px] text-red-400/70 pl-3.5 truncate">{item.error}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function ActionCard({ action, state }: { action: ActionStep; state?: StepState }) {
  const status = state?.status ?? 'pending'
  const hasProgress = state?.total !== undefined && state.total > 0
  const progressPct = hasProgress
    ? Math.round(((state!.completed ?? 0) / state!.total!) * 100)
    : 0

  return (
    <div className={`rounded border px-3 py-2.5 transition-colors ${status === 'running' ? 'border-amber-700/60 bg-amber-950/20' : status === 'done' ? 'border-emerald-800/40 bg-emerald-950/10' : status === 'error' ? 'border-red-800/40 bg-red-950/10' : 'border-border bg-surface-2/50'}`}>
      <div className="flex items-center gap-2 mb-1.5">
        <StatusIcon status={status} />
        <Zap size={11} className="text-amber-400 shrink-0" />
        <span className="text-xs font-medium text-gray-200">{action.label ?? action.type}</span>
        <span className="text-xs text-gray-600">{action.type}</span>
        {status === 'pending' && <span className="text-xs text-gray-700 ml-auto">waiting…</span>}
        {state?.error && <span className="text-xs text-red-400 ml-auto">{state.error}</span>}
      </div>
      {hasProgress && (
        <div className="flex items-center gap-2">
          <div className="flex-1 h-1.5 bg-surface-3 rounded-full overflow-hidden">
            <div
              className={`h-full rounded-full transition-all ${status === 'done' ? 'bg-emerald-500' : 'bg-amber-500'}`}
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <span className="text-xs text-gray-400 shrink-0 font-mono">
            {state!.completed ?? 0}/{state!.total}
          </span>
          {(state!.errors ?? 0) > 0 && (
            <span className="text-xs text-red-400 shrink-0">{state!.errors} err</span>
          )}
        </div>
      )}
    </div>
  )
}

export function PipelineRunner({ pipeline, pipelineId, workflows, toWorkflowBlueprint, onClose }: PipelineRunnerProps) {
  // ── scope ──
  const [scopeWorkflowId, setScopeWorkflowId] = useState<string | null>(null)

  // Derive the effective pipeline object for the chosen scope
  const effectivePipeline = useMemo(() => {
    if (scopeWorkflowId === null) return pipeline
    const scoped = toWorkflowBlueprint(scopeWorkflowId)
    // preserve top-level keys from original but replace steps/actions
    return { ...pipeline, steps: scoped.steps, actions: scoped.actions }
  }, [pipeline, scopeWorkflowId, toWorkflowBlueprint])

  const [runStatus, setRunStatus] = useState<RunStatus>('idle')
  const [limit, setLimit] = useState(10)
  const [concurrency, setConcurrency] = useState<Record<string, number>>(() => {
    const init: Record<string, number> = {}
    for (const step of (pipeline.steps as PipelineStep[]) ?? [])
      if (step.type === 'follow') init[step.id] = 1
    for (const action of (pipeline.actions as ActionStep[]) ?? [])
      if (action.type === 'downloadImages') init[action.id] = 1
    return init
  })
  const [delay, setDelay] = useState<Record<string, number>>(() => {
    const init: Record<string, number> = {}
    for (const step of (pipeline.steps as PipelineStep[]) ?? [])
      if (step.type === 'follow') init[step.id] = 0
    for (const action of (pipeline.actions as ActionStep[]) ?? [])
      if (action.type === 'downloadImages') init[action.id] = 0
    return init
  })
  const [jitter, setJitter] = useState<Record<string, number>>(() => {
    const init: Record<string, number> = {}
    for (const step of (pipeline.steps as PipelineStep[]) ?? [])
      if (step.type === 'follow') init[step.id] = 0
    for (const action of (pipeline.actions as ActionStep[]) ?? [])
      if (action.type === 'downloadImages') init[action.id] = 0
    return init
  })
  const [adaptive, setAdaptive] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {}
    for (const step of (pipeline.steps as PipelineStep[]) ?? [])
      if (step.type === 'follow') init[step.id] = false
    return init
  })
  const [policy, setPolicy] = useState({
    timeoutSeconds: 10,
    maxRetries: 3,
    honorRetryAfter: true,
    circuitBreaker: { enabled: false, samplingWindow: 10, failureThreshold: 50, breakDuration: 30 },
  })
  const [dedup, setDedup] = useState({ inRun: false, crossRun: false })
  const [stepStates, setStepStates] = useState<Record<string, StepState>>({})
  const [finalResults, setFinalResults] = useState<Record<string, unknown> | null>(null)
  const [globalError, setGlobalError] = useState<string | null>(null)
  const [tab, setTab] = useState<'threads' | 'policy' | 'progress' | 'results' | 'downloads' | 'errors'>('threads')

  const abortRef = useRef<AbortController | null>(null)

  const steps = (effectivePipeline.steps as PipelineStep[]) ?? []
  const actions = (effectivePipeline.actions as ActionStep[]) ?? []

  // Fields written by downloadImages actions
  const downloadOutputFields = ((pipeline.actions as Array<Record<string, unknown>>) ?? [])
    .filter(a => a['type'] === 'downloadImages')
    .map(a => a['outputField'] as string)
    .filter(Boolean)

  // Extract { folder, fileName, fullPath } entries from finalResults
  const downloadEntries = (() => {
    if (!finalResults || downloadOutputFields.length === 0) return []
    const out: { folder: string; fileName: string; fullPath: string }[] = []
    for (const item of Object.values(finalResults)) {
      if (!item || typeof item !== 'object') continue
      for (const field of downloadOutputFields) {
        const val = (item as Record<string, unknown>)[field]
        if (!Array.isArray(val)) continue
        for (const p of val) {
          if (typeof p !== 'string') continue
          const lastSlash = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'))
          out.push({
            fullPath: p,
            folder: lastSlash >= 0 ? p.slice(0, lastSlash + 1) : '',
            fileName: lastSlash >= 0 ? p.slice(lastSlash + 1) : p,
          })
        }
      }
    }
    return out
  })()

  const handleRun = useCallback(async () => {
    setRunStatus('running')
    setStepStates({})
    setFinalResults(null)
    setGlobalError(null)
    setTab('progress')

    const ac = new AbortController()
    abortRef.current = ac

    try {
      // Call the C# ASP.NET Core API on port 5001
      const apiBase = 'http://localhost:5001'
      const res = await fetch(`${apiBase}/api/run-pipeline`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pipeline: { steps: steps }, actions, options: { limit }, runOptions: { concurrency, delay, jitter, adaptive, policy, dedup }, pipelineId }),
        signal: ac.signal,
      })

      if (!res.ok || !res.body) throw new Error(`Server error ${res.status}`)

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const parts = buffer.split('\n')
        buffer = parts.pop() ?? ''

        for (const part of parts) {
          const line = part.trim()
          if (!line) continue
          
          let parsed;
          try {
            parsed = JSON.parse(line)
          } catch { continue; }
          
          const { event, data } = parsed

          setStepStates(prev => {
            const blank = (): StepState => ({ status: 'pending', recentItems: [] })
            const cur = (id: string) => prev[id] ?? blank()

            if (event === 'step-start') {
              return { ...prev, [data.stepId]: { ...cur(data.stepId), status: 'running' } }
            }
            if (event === 'step-done') {
              return { ...prev, [data.stepId]: { ...cur(data.stepId), status: 'done', result: data.result } }
            }
            if (event === 'step-error') {
              return { ...prev, [data.stepId]: { ...cur(data.stepId), status: 'error', error: data.error } }
            }
            if (event === 'follow-start') {
              return { ...prev, [data.stepId]: { ...cur(data.stepId), status: 'running', total: data.total, completed: 0, errors: 0 } }
            }
            if (event === 'follow-item-start') {
              const c = cur(data.stepId)
              const items = [{ index: data.index, url: data.url, status: 'running' as const }, ...c.recentItems].slice(0, 10)
              return { ...prev, [data.stepId]: { ...c, recentItems: items } }
            }
            if (event === 'follow-item-done') {
              const c = cur(data.stepId)
              const items = c.recentItems.map(i => i.index === data.index ? { ...i, status: 'done' as const } : i)
              return { ...prev, [data.stepId]: { ...c, completed: data.completed, recentItems: items } }
            }
            if (event === 'follow-item-error') {
              const c = cur(data.stepId)
              const errMsg = (data.error as string) || 'Unknown error'
              const existingItem = c.recentItems.find(i => i.index === data.index)
              const itemUrl = existingItem?.url ?? (data.url as string) ?? ''
              const items = c.recentItems.map(i => i.index === data.index ? { ...i, status: 'error' as const, error: errMsg } : i)
              const newItemError: ItemError = { index: data.index as number, url: itemUrl, error: errMsg }
              return { ...prev, [data.stepId]: { ...c, completed: data.completed, errors: (c.errors ?? 0) + 1, recentItems: items, itemErrors: [...(c.itemErrors ?? []), newItemError] } }
            }
            if (event === 'follow-done') {
              return { ...prev, [data.stepId]: { ...cur(data.stepId), status: 'done', completed: data.completed, errors: data.errors } }
            }
            if (event === 'download-start') {
              return { ...prev, [data.actionId]: { ...cur(data.actionId), status: 'running', total: data.total, completed: 0, errors: 0 } }
            }
            if (event === 'download-item-done') {
              return { ...prev, [data.actionId]: { ...cur(data.actionId), completed: data.completed } }
            }
            if (event === 'download-done') {
              return { ...prev, [data.actionId]: { ...cur(data.actionId), status: 'done', completed: data.completed, errors: data.errors } }
            }
            return prev
          })

          if (event === 'done') {
            setFinalResults(data.stepResults)
            setRunStatus('done')
            setTab('results')
          } else if (event === 'error') {
            setGlobalError(data.message)
            setRunStatus('error')
          }
        }
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name !== 'AbortError') {
        setGlobalError(String(err))
        setRunStatus('error')
      } else if (!(err instanceof Error)) {
        setGlobalError(String(err))
        setRunStatus('error')
      }
    }
  }, [steps, actions, limit, concurrency, delay, jitter, adaptive, policy, dedup])

  const handleStop = useCallback(() => {
    abortRef.current?.abort()
    setRunStatus('idle')
  }, [])

  const handleExport = useCallback(() => {
    const blob = new Blob([JSON.stringify(finalResults, null, 2)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = 'pipeline-results.json'
    a.click()
  }, [finalResults])

  const hasRun = runStatus !== 'idle'

  // Collect all errors for the Errors tab
  const allErrors: Array<{ stepId: string; stepLabel: string; type: 'step' | 'item'; url?: string; error: string }> = []
  for (const step of steps) {
    const state = stepStates[step.id]
    if (!state) continue
    if (state.error) allErrors.push({ stepId: step.id, stepLabel: step.label, type: 'step', error: state.error })
    for (const ie of state.itemErrors ?? []) {
      allErrors.push({ stepId: step.id, stepLabel: step.label, type: 'item', url: ie.url, error: ie.error })
    }
  }
  for (const action of actions) {
    const state = stepStates[action.id]
    if (state?.error) allErrors.push({ stepId: action.id, stepLabel: action.label ?? action.type, type: 'step', error: state.error })
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-6" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="bg-surface-1 border border-border rounded-lg flex flex-col w-full max-w-3xl" style={{ maxHeight: '88vh' }}>

        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-border shrink-0">
          <div className="flex items-center gap-2">
            <GitBranch size={14} className="text-purple-400" />
            <span className="text-sm font-medium text-gray-200">Run Pipeline</span>
            <span className="text-xs text-gray-600">— {steps.length} step{steps.length !== 1 ? 's' : ''}</span>
            {scopeWorkflowId !== null && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-900/30 text-emerald-300 border border-emerald-800/30">
                {workflows.find(w => w.id === scopeWorkflowId)?.label ?? scopeWorkflowId}
              </span>
            )}
          </div>
          <button onClick={onClose} className="text-gray-500 hover:text-gray-300 transition-colors">
            <X size={16} />
          </button>
        </div>

        {/* Scope selector — only when project has workflows */}
        {workflows.length > 0 && (
          <div className="flex items-center gap-2 px-4 py-2 border-b border-border bg-surface-0/20 shrink-0 flex-wrap">
            <Layers size={10} className="text-gray-600 shrink-0" />
            <span className="text-[10px] text-gray-600 uppercase tracking-wider shrink-0">Scope</span>
            <button
              onClick={() => setScopeWorkflowId(null)}
              disabled={runStatus === 'running'}
              className={`px-2 py-0.5 rounded text-[11px] font-medium border transition-colors disabled:opacity-50 ${
                scopeWorkflowId === null
                  ? 'bg-purple-600/30 border-purple-500/60 text-purple-200'
                  : 'bg-surface-3 border-border text-gray-500 hover:text-gray-300'
              }`}
            >
              All workflows
            </button>
            {workflows.map(wf => (
              <button
                key={wf.id}
                onClick={() => setScopeWorkflowId(wf.id)}
                disabled={runStatus === 'running'}
                className={`px-2 py-0.5 rounded text-[11px] font-medium border transition-colors disabled:opacity-50 ${
                  scopeWorkflowId === wf.id
                    ? 'bg-emerald-600/30 border-emerald-500/60 text-emerald-200'
                    : 'bg-surface-3 border-border text-gray-500 hover:text-gray-300'
                }`}
              >
                {wf.label}
                <span className="text-[9px] ml-1 opacity-60">{wf.stepCount}s</span>
              </button>
            ))}
          </div>
        )}

        {/* Controls */}
        <div className="flex items-center gap-4 px-4 py-2.5 border-b border-border bg-surface-0/40 shrink-0">
          <label className="flex items-center gap-1.5 text-xs text-gray-400">
            Limit
            <input
              type="number" min={0} value={limit}
              onChange={e => setLimit(Number(e.target.value))}
              disabled={runStatus === 'running'}
              className="w-16 bg-surface-3 border border-border rounded px-2 py-0.5 text-gray-200 text-xs outline-none disabled:opacity-50 text-center"
            />
            <span className="text-gray-600">per list (0 = all)</span>
          </label>

          <div className="flex-1" />

          {finalResults && (
            <button
              onClick={handleExport}
              className="flex items-center gap-1.5 px-2.5 py-1 text-xs text-gray-400 hover:text-gray-200 border border-border rounded transition-colors"
            >
              <Download size={11} />
              Export
            </button>
          )}

          {runStatus === 'running' ? (
            <button
              onClick={handleStop}
              className="flex items-center gap-1.5 px-3 py-1 text-xs font-medium bg-red-700 hover:bg-red-600 text-white rounded transition-colors"
            >
              Stop
            </button>
          ) : (
            <button
              onClick={handleRun}
              disabled={steps.length === 0}
              className="flex items-center gap-1.5 px-3 py-1 text-xs font-medium bg-purple-600 hover:bg-purple-500 disabled:bg-surface-3 disabled:text-gray-600 text-white rounded transition-colors"
            >
              <Play size={11} />
              {runStatus === 'done' ? 'Run Again' : 'Run Pipeline'}
            </button>
          )}
        </div>

        {/* Tabs — Threads always visible; Progress/Results/Downloads after first run */}
        <div className="flex border-b border-border shrink-0">
          <button
            onClick={() => setTab('threads')}
            className={`flex items-center gap-1.5 px-4 py-2 text-xs font-medium transition-colors border-b-2 -mb-px ${tab === 'threads' ? 'text-gray-200 border-purple-500' : 'text-gray-500 border-transparent hover:text-gray-300'}`}
          >
            <Zap size={11} />
            Threads
          </button>
          <button
            onClick={() => setTab('policy')}
            className={`flex items-center gap-1.5 px-4 py-2 text-xs font-medium transition-colors border-b-2 -mb-px ${tab === 'policy' ? 'text-gray-200 border-purple-500' : 'text-gray-500 border-transparent hover:text-gray-300'}`}
          >
            <Shield size={11} />
            Policy
          </button>
          {hasRun && (
            <>
              <button
                onClick={() => setTab('progress')}
                className={`px-4 py-2 text-xs font-medium transition-colors border-b-2 -mb-px ${tab === 'progress' ? 'text-gray-200 border-purple-500' : 'text-gray-500 border-transparent hover:text-gray-300'}`}
              >
                Progress
              </button>
              <button
                onClick={() => setTab('results')}
                disabled={!finalResults}
                className={`px-4 py-2 text-xs font-medium transition-colors border-b-2 -mb-px disabled:opacity-40 disabled:cursor-default ${tab === 'results' ? 'text-gray-200 border-purple-500' : 'text-gray-500 border-transparent hover:text-gray-300'}`}
              >
                Results
              </button>
              {downloadOutputFields.length > 0 && (
                <button
                  onClick={() => setTab('downloads')}
                  disabled={!finalResults}
                  className={`px-4 py-2 text-xs font-medium transition-colors border-b-2 -mb-px disabled:opacity-40 disabled:cursor-default flex items-center gap-1.5 ${tab === 'downloads' ? 'text-gray-200 border-purple-500' : 'text-gray-500 border-transparent hover:text-gray-300'}`}
                >
                  <FolderOpen size={11} />
                  Downloads
                  {downloadEntries.length > 0 && (
                    <span className="text-[10px] px-1 rounded bg-surface-3 text-gray-500">{downloadEntries.length}</span>
                  )}
                </button>
              )}
              <button
                onClick={() => setTab('errors')}
                className={`px-4 py-2 text-xs font-medium transition-colors border-b-2 -mb-px flex items-center gap-1.5 ${tab === 'errors' ? 'text-red-300 border-red-500' : allErrors.length > 0 ? 'text-red-500 border-transparent hover:text-red-400' : 'text-gray-500 border-transparent hover:text-gray-300'}`}
              >
                <XCircle size={11} />
                Errors
                {allErrors.length > 0 && (
                  <span className="text-[10px] px-1 rounded bg-red-900/40 text-red-400">{allErrors.length}</span>
                )}
              </button>
            </>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 min-h-0">

          {/* Threads tab */}
          {tab === 'threads' && (
            <div className="flex flex-col gap-3">
              {steps.filter(s => s.type === 'follow').length === 0 && actions.filter(a => a.type === 'downloadImages').length === 0 ? (
                <div className="flex flex-col items-center justify-center h-48 gap-2 text-gray-600">
                  <Zap size={24} className="text-gray-700" />
                  <p className="text-sm">No parallelizable steps in this pipeline</p>
                </div>
              ) : (
                <>
                  {steps.filter(s => s.type === 'follow').length > 0 && (
                    <>
                      <p className="text-[10px] text-gray-600 uppercase tracking-wider">Scraping</p>
                      {steps.filter(s => s.type === 'follow').map(s => (
                        <div key={s.id} className="rounded border border-border bg-surface-2/50 px-3 py-2.5 space-y-2.5">
                          <div className="flex items-center gap-2">
                            <Link2 size={13} className="text-purple-400 shrink-0" />
                            <div>
                              <p className="text-xs font-medium text-gray-200">{s.label}</p>
                              <p className="text-[11px] text-gray-600">follow step — scrapes each URL</p>
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pl-1">
                            <label className="flex items-center gap-1.5 text-xs text-gray-400">
                              Workers
                              <input type="number" min={1} max={20} value={concurrency[s.id] ?? 1}
                                onChange={e => setConcurrency(prev => ({ ...prev, [s.id]: Number(e.target.value) }))}
                                disabled={runStatus === 'running'}
                                className="w-12 bg-surface-3 border border-border rounded px-2 py-0.5 text-gray-200 text-xs outline-none disabled:opacity-50 text-center"
                              />
                            </label>
                            <label className="flex items-center gap-1.5 text-xs text-gray-400">
                              Delay
                              <input type="number" min={0} value={delay[s.id] ?? 0}
                                onChange={e => setDelay(prev => ({ ...prev, [s.id]: Number(e.target.value) }))}
                                disabled={runStatus === 'running'}
                                className="w-16 bg-surface-3 border border-border rounded px-2 py-0.5 text-gray-200 text-xs outline-none disabled:opacity-50 text-center"
                              />
                              ms
                            </label>
                            <label className="flex items-center gap-1.5 text-xs text-gray-400">
                              Jitter
                              <input type="number" min={0} max={100} value={jitter[s.id] ?? 0}
                                onChange={e => setJitter(prev => ({ ...prev, [s.id]: Number(e.target.value) }))}
                                disabled={runStatus === 'running'}
                                className="w-12 bg-surface-3 border border-border rounded px-2 py-0.5 text-gray-200 text-xs outline-none disabled:opacity-50 text-center"
                              />
                              %
                            </label>
                            <label className="flex items-center gap-1.5 text-xs text-gray-400 select-none">
                              <input type="checkbox" checked={adaptive[s.id] ?? false}
                                onChange={e => setAdaptive(prev => ({ ...prev, [s.id]: e.target.checked }))}
                                disabled={runStatus === 'running'}
                                className="accent-purple-500"
                              />
                              Adaptive
                            </label>
                          </div>
                        </div>
                      ))}
                    </>
                  )}
                  {actions.filter(a => a.type === 'downloadImages').length > 0 && (
                    <>
                      <p className="text-[10px] text-gray-600 uppercase tracking-wider mt-1">Post-Processing</p>
                      {actions.filter(a => a.type === 'downloadImages').map(a => (
                        <div key={a.id} className="rounded border border-border bg-surface-2/50 px-3 py-2.5 space-y-2.5">
                          <div className="flex items-center gap-2">
                            <Zap size={13} className="text-amber-400 shrink-0" />
                            <div>
                              <p className="text-xs font-medium text-gray-200">{a.label ?? a.type}</p>
                              <p className="text-[11px] text-gray-600">download action — fetches images in parallel</p>
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pl-1">
                            <label className="flex items-center gap-1.5 text-xs text-gray-400">
                              Workers
                              <input type="number" min={1} max={20} value={concurrency[a.id] ?? 1}
                                onChange={e => setConcurrency(prev => ({ ...prev, [a.id]: Number(e.target.value) }))}
                                disabled={runStatus === 'running'}
                                className="w-12 bg-surface-3 border border-border rounded px-2 py-0.5 text-gray-200 text-xs outline-none disabled:opacity-50 text-center"
                              />
                            </label>
                            <label className="flex items-center gap-1.5 text-xs text-gray-400">
                              Delay
                              <input type="number" min={0} value={delay[a.id] ?? 0}
                                onChange={e => setDelay(prev => ({ ...prev, [a.id]: Number(e.target.value) }))}
                                disabled={runStatus === 'running'}
                                className="w-16 bg-surface-3 border border-border rounded px-2 py-0.5 text-gray-200 text-xs outline-none disabled:opacity-50 text-center"
                              />
                              ms
                            </label>
                            <label className="flex items-center gap-1.5 text-xs text-gray-400">
                              Jitter
                              <input type="number" min={0} max={100} value={jitter[a.id] ?? 0}
                                onChange={e => setJitter(prev => ({ ...prev, [a.id]: Number(e.target.value) }))}
                                disabled={runStatus === 'running'}
                                className="w-12 bg-surface-3 border border-border rounded px-2 py-0.5 text-gray-200 text-xs outline-none disabled:opacity-50 text-center"
                              />
                              %
                            </label>
                          </div>
                        </div>
                      ))}
                    </>
                  )}
                </>
              )}
            </div>
          )}

          {/* Policy tab */}
          {tab === 'policy' && (
            <div className="flex flex-col gap-4">

              {/* Timeouts & Retries */}
              <div>
                <p className="text-[10px] text-gray-600 uppercase tracking-wider mb-2">Timeouts &amp; Retries</p>
                <div className="rounded border border-border bg-surface-2/50 px-3 py-3 flex flex-wrap gap-x-5 gap-y-2.5 items-center">
                  <label className="flex items-center gap-1.5 text-xs text-gray-400">
                    Request timeout
                    <input type="number" min={1} max={120} value={policy.timeoutSeconds}
                      onChange={e => setPolicy(p => ({ ...p, timeoutSeconds: Number(e.target.value) }))}
                      disabled={runStatus === 'running'}
                      className="w-14 bg-surface-3 border border-border rounded px-2 py-0.5 text-gray-200 text-xs outline-none disabled:opacity-50 text-center"
                    />
                    seconds
                  </label>
                  <label className="flex items-center gap-1.5 text-xs text-gray-400">
                    Max retries
                    <input type="number" min={0} max={8} value={policy.maxRetries}
                      onChange={e => setPolicy(p => ({ ...p, maxRetries: Number(e.target.value) }))}
                      disabled={runStatus === 'running'}
                      className="w-12 bg-surface-3 border border-border rounded px-2 py-0.5 text-gray-200 text-xs outline-none disabled:opacity-50 text-center"
                    />
                    <span className="text-gray-600">(0 = off)</span>
                  </label>
                  <label className="flex items-center gap-1.5 text-xs text-gray-400 select-none">
                    <input type="checkbox" checked={policy.honorRetryAfter}
                      onChange={e => setPolicy(p => ({ ...p, honorRetryAfter: e.target.checked }))}
                      disabled={runStatus === 'running'}
                      className="accent-purple-500"
                    />
                    Honor Retry-After
                  </label>
                </div>
                <p className="text-[10px] text-gray-700 mt-1 px-1">Retries on timeout, 5xx, and 429 with exponential backoff. 403/404 are not retried.</p>
              </div>

              {/* Circuit Breaker */}
              <div>
                <p className="text-[10px] text-gray-600 uppercase tracking-wider mb-2">Circuit Breaker</p>
                <div className="rounded border border-border bg-surface-2/50 px-3 py-3 space-y-2.5">
                  <label className="flex items-center gap-1.5 text-xs text-gray-400 select-none">
                    <input type="checkbox" checked={policy.circuitBreaker.enabled}
                      onChange={e => setPolicy(p => ({ ...p, circuitBreaker: { ...p.circuitBreaker, enabled: e.target.checked } }))}
                      disabled={runStatus === 'running'}
                      className="accent-purple-500"
                    />
                    Enable circuit breaker
                  </label>
                  {policy.circuitBreaker.enabled && (
                    <div className="flex flex-wrap gap-x-5 gap-y-2 pl-5">
                      <label className="flex items-center gap-1.5 text-xs text-gray-400">
                        Sampling window
                        <input type="number" min={2} max={100} value={policy.circuitBreaker.samplingWindow}
                          onChange={e => setPolicy(p => ({ ...p, circuitBreaker: { ...p.circuitBreaker, samplingWindow: Number(e.target.value) } }))}
                          disabled={runStatus === 'running'}
                          className="w-14 bg-surface-3 border border-border rounded px-2 py-0.5 text-gray-200 text-xs outline-none disabled:opacity-50 text-center"
                        />
                        requests
                      </label>
                      <label className="flex items-center gap-1.5 text-xs text-gray-400">
                        Failure threshold
                        <input type="number" min={1} max={100} value={policy.circuitBreaker.failureThreshold}
                          onChange={e => setPolicy(p => ({ ...p, circuitBreaker: { ...p.circuitBreaker, failureThreshold: Number(e.target.value) } }))}
                          disabled={runStatus === 'running'}
                          className="w-14 bg-surface-3 border border-border rounded px-2 py-0.5 text-gray-200 text-xs outline-none disabled:opacity-50 text-center"
                        />
                        %
                      </label>
                      <label className="flex items-center gap-1.5 text-xs text-gray-400">
                        Break duration
                        <input type="number" min={5} max={300} value={policy.circuitBreaker.breakDuration}
                          onChange={e => setPolicy(p => ({ ...p, circuitBreaker: { ...p.circuitBreaker, breakDuration: Number(e.target.value) } }))}
                          disabled={runStatus === 'running'}
                          className="w-14 bg-surface-3 border border-border rounded px-2 py-0.5 text-gray-200 text-xs outline-none disabled:opacity-50 text-center"
                        />
                        seconds
                      </label>
                    </div>
                  )}
                </div>
                <p className="text-[10px] text-gray-700 mt-1 px-1">Trips when failure rate exceeds threshold. Stops all requests for break duration to avoid IP bans.</p>
              </div>

              {/* Deduplication */}
              <div>
                <p className="text-[10px] text-gray-600 uppercase tracking-wider mb-2">Deduplication</p>
                <div className="rounded border border-border bg-surface-2/50 px-3 py-3 space-y-2">
                  <label className="flex items-center gap-1.5 text-xs text-gray-400 select-none">
                    <input type="checkbox" checked={dedup.inRun}
                      onChange={e => setDedup(d => ({ ...d, inRun: e.target.checked }))}
                      disabled={runStatus === 'running'}
                      className="accent-purple-500"
                    />
                    Skip URLs already visited this run
                  </label>
                  <label className={`flex items-center gap-1.5 text-xs select-none ${!pipelineId ? 'text-gray-600' : 'text-gray-400'}`}>
                    <input type="checkbox" checked={dedup.crossRun}
                      onChange={e => setDedup(d => ({ ...d, crossRun: e.target.checked }))}
                      disabled={runStatus === 'running' || !pipelineId}
                      className="accent-purple-500"
                    />
                    Skip URLs scraped in previous runs
                    {!pipelineId && <span className="text-gray-700 text-[10px] ml-1">(save as job first)</span>}
                  </label>
                </div>
              </div>

            </div>
          )}

          {/* Progress tab */}
          {hasRun && tab === 'progress' && (
            <div className="flex flex-col gap-2.5">
              {globalError && (
                <div className="bg-red-900/30 border border-red-700/50 rounded p-3 text-red-400 text-xs">{globalError}</div>
              )}
              {steps.map(step => (
                <StepCard key={step.id} step={step} state={stepStates[step.id]} />
              ))}
              {actions.length > 0 && (
                <>
                  <div className="flex items-center gap-2 pt-1">
                    <div className="flex-1 h-px bg-border" />
                    <span className="text-[10px] text-gray-700 uppercase tracking-wider">Post-Processing</span>
                    <div className="flex-1 h-px bg-border" />
                  </div>
                  {actions.map(action => (
                    <ActionCard key={action.id} action={action} state={stepStates[action.id]} />
                  ))}
                </>
              )}
            </div>
          )}

          {/* Results tab */}
          {hasRun && tab === 'results' && finalResults && (
            <pre className="text-xs font-mono text-gray-300 whitespace-pre-wrap leading-relaxed">
              {JSON.stringify(finalResults, null, 2)}
            </pre>
          )}

          {/* Errors tab */}
          {hasRun && tab === 'errors' && (
            allErrors.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-48 gap-2 text-gray-600">
                <CheckCircle2 size={24} className="text-gray-700" />
                <p className="text-sm">No errors</p>
              </div>
            ) : (
              <div className="space-y-1">
                <p className="text-[10px] text-gray-600 uppercase tracking-wider mb-2">{allErrors.length} error{allErrors.length !== 1 ? 's' : ''}</p>
                {allErrors.map((e, i) => (
                  <div key={i} className="rounded border border-red-900/40 bg-red-950/20 px-3 py-2 space-y-0.5">
                    <div className="flex items-center gap-2">
                      <XCircle size={10} className="text-red-500 shrink-0" />
                      <span className="text-[11px] font-medium text-gray-400">{e.stepLabel}</span>
                      {e.type === 'item' && e.url && (
                        <span className="text-[10px] font-mono text-gray-600 truncate">
                          {(() => { try { return new URL(e.url).pathname } catch { return e.url.slice(0, 80) } })()}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-red-400 pl-4 break-all">{e.error}</p>
                  </div>
                ))}
              </div>
            )
          )}

          {/* Downloads tab */}
          {hasRun && tab === 'downloads' && (
            downloadEntries.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-48 gap-2 text-gray-600">
                <FolderOpen size={24} className="text-gray-700" />
                <p className="text-sm">No files downloaded</p>
              </div>
            ) : (
              <div className="space-y-0">
                {/* Group by folder */}
                {Object.entries(
                  downloadEntries.reduce<Record<string, string[]>>((acc, e) => {
                    ;(acc[e.folder] ??= []).push(e.fileName)
                    return acc
                  }, {})
                ).map(([folder, files]) => (
                  <div key={folder} className="mb-3">
                    <div className="flex items-center gap-1.5 mb-1 px-1">
                      <FolderOpen size={11} className="text-amber-400 shrink-0" />
                      <span className="text-[11px] font-mono text-gray-500 break-all">{folder || '(root)'}</span>
                      <span className="text-[10px] text-gray-700 shrink-0 ml-auto">{files.length} file{files.length !== 1 ? 's' : ''}</span>
                    </div>
                    <div className="rounded border border-border bg-surface-2/40 divide-y divide-border/50">
                      {files.map((name, i) => (
                        <div key={i} className="flex items-center gap-2 px-3 py-1.5">
                          <span className="text-xs font-mono text-gray-300 truncate">{name}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
                <p className="text-[10px] text-gray-700 text-right pt-1">{downloadEntries.length} total files</p>
              </div>
            )
          )}
        </div>
      </div>
    </div>
  )
}
