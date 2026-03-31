import { useState, useEffect, useCallback, useRef } from 'react'
import {
  X, Plus, Play, Trash2, CheckCircle2, XCircle, Loader2,
  Clock, Calendar, Wifi, WifiOff, ChevronRight, Zap, FolderOpen, Webhook, ArrowRight, Puzzle, Timer, Layers
} from 'lucide-react'
import { useJobsSignalR, ScheduledJob, JobRun, WebhookConfig, WatchSchedule, SchedulePhase } from '../../hooks/useJobsSignalR'
import { JsonEditorModal } from '../JsonEditor/JsonEditor'
import { usePlugins, RegisteredPlugin, PluginSettingSchema } from '../../hooks/usePlugins'
import { PluginsPanel } from './PluginsPanel'
import { WorkflowMeta } from '../../types'

interface JobsModalProps {
  currentBlueprintJson: string
  currentActionsJson: string
  workflows: WorkflowMeta[]
  toWorkflowBlueprint: (workflowId: string | null) => Record<string, unknown>
  onClose: () => void
}

// ── Helpers ──────────────────────────────────────────────────────────────────

/** Convert backend TimeOnly "HH:mm:ss" to HTML time input "HH:mm" */
function fromTimeOnly(t: string): string { return t?.slice(0, 5) ?? '' }
/** Convert HTML time input "HH:mm" to backend TimeOnly "HH:mm:ss" */
function toTimeOnly(hhmm: string): string { return hhmm.length === 5 ? `${hhmm}:00` : hhmm }

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const DAY_ABBREV = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']

const RESET_OPTIONS = [
  { label: '1 day',   value: '1.00:00:00' },
  { label: '3 days',  value: '3.00:00:00' },
  { label: '7 days',  value: '7.00:00:00' },
  { label: '14 days', value: '14.00:00:00' },
  { label: '30 days', value: '30.00:00:00' },
]

function fmtDate(iso: string | null) {
  if (!iso) return '—'
  return new Date(iso).toLocaleString()
}

function StatusDot({ status }: { status: string | null }) {
  if (status === 'running') return <Loader2 size={10} className="text-blue-400 animate-spin shrink-0" />
  if (status === 'done') return <div className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
  if (status === 'error') return <div className="w-2 h-2 rounded-full bg-red-500 shrink-0" />
  return <div className="w-2 h-2 rounded-full bg-gray-700 shrink-0" />
}

function RunRow({ run }: { run: JobRun }) {
  const fileCount = (() => {
    if (!run.downloadsJson) return 0
    try { return (JSON.parse(run.downloadsJson) as string[]).length } catch { return 0 }
  })()

  return (
    <div className="flex items-center gap-2 px-2.5 py-1.5 text-xs rounded hover:bg-surface-2/50">
      {run.status === 'running' && <Loader2 size={10} className="text-blue-400 animate-spin shrink-0" />}
      {run.status === 'done' && <CheckCircle2 size={10} className="text-emerald-400 shrink-0" />}
      {run.status === 'error' && <XCircle size={10} className="text-red-400 shrink-0" />}
      <span className="text-gray-500 shrink-0 font-mono">{fmtDate(run.startedAt)}</span>
      {run.status === 'done' && <span className="text-gray-600">{run.itemCount} items</span>}
      {run.status === 'error' && <span className="text-red-400 truncate">{run.error}</span>}
      {fileCount > 0 && (
        <span className="flex items-center gap-0.5 text-amber-600 shrink-0">
          <FolderOpen size={9} />
          {fileCount}
        </span>
      )}
      {run.completedAt && (
        <span className="text-gray-700 ml-auto shrink-0">
          {Math.round((new Date(run.completedAt).getTime() - new Date(run.startedAt).getTime()) / 1000)}s
        </span>
      )}
    </div>
  )
}

// ── Create / Edit form ───────────────────────────────────────────────────────

type ScheduleMode = 'manual' | 'cron' | 'watch'
type PhaseEdit = { intervalMinutes: number; windowStart: string; windowEnd: string; daysOfWeek: string[] }

type JobSaveData = { name: string; cronExpression: string | null; watchSchedule: WatchSchedule | null; enabled: boolean; blueprintJson: string; actionsJson: string; webhooks: WebhookConfig[]; runOptionsJson: string }

interface JobFormProps {
  initial?: ScheduledJob | null
  currentBlueprintJson: string
  currentActionsJson: string
  plugins: RegisteredPlugin[]
  workflows: WorkflowMeta[]
  toWorkflowBlueprint: (workflowId: string | null) => Record<string, unknown>
  onSave: (data: JobSaveData) => void
  onCancel: () => void
}

// Renders a single typed setting field based on its schema
function SettingField({ schema, value, onChange }: { schema: PluginSettingSchema; value: string; onChange: (v: string) => void }) {
  if (schema.type === 'select' && schema.options) {
    return (
      <select
        value={value}
        onChange={e => onChange(e.target.value)}
        className="flex-1 bg-surface-3 border border-border rounded px-2 py-1 text-xs text-gray-200 outline-none focus:border-purple-700/60"
        title={schema.description}
      >
        {!value && <option value="">— default —</option>}
        {schema.options.map(opt => <option key={opt} value={opt}>{opt}</option>)}
      </select>
    )
  }
  if (schema.type === 'bool') {
    return (
      <label className="flex items-center gap-1.5 text-xs text-gray-400 cursor-pointer" title={schema.description}>
        <input
          type="checkbox"
          checked={value === 'true'}
          onChange={e => onChange(e.target.checked ? 'true' : 'false')}
          className="accent-purple-500"
        />
        {value === 'true' ? 'enabled' : 'disabled'}
      </label>
    )
  }
  return (
    <input
      type="text"
      value={value}
      onChange={e => onChange(e.target.value)}
      placeholder={schema.default ?? ''}
      className="flex-1 bg-surface-3 border border-border rounded px-2 py-1 text-xs text-gray-200 placeholder-gray-700 font-mono outline-none focus:border-purple-700/60"
      title={schema.description}
    />
  )
}

// ── Helpers for Run Options ─────────────────────────────────────────────────

/** Parse follow-step IDs from a blueprint JSON string. Returns [] on any error. */
function parseFollowStepIds(blueprintJson: string): string[] {
  try {
    const bp = JSON.parse(blueprintJson) as { steps?: Array<{ id: string; type: string }> }
    return (bp.steps ?? []).filter(s => s.type === 'follow').map(s => s.id)
  } catch {
    return []
  }
}

interface PerStepOptions {
  concurrency: number
  delay: number
  jitter: number
  adaptive: boolean
}

const DEFAULT_STEP_OPTS: PerStepOptions = { concurrency: 1, delay: 0, jitter: 0, adaptive: false }

function buildRunOptionsJson(
  stepIds: string[],
  stepOpts: Record<string, PerStepOptions>,
  maxRetries: number,
  timeoutSeconds: number,
  inRunDedup: boolean,
  crossRunDedup: boolean,
): string {
  const concurrency: Record<string, number> = {}
  const delay: Record<string, number> = {}
  const jitter: Record<string, number> = {}
  const adaptive: Record<string, boolean> = {}
  for (const id of stepIds) {
    const o = stepOpts[id] ?? DEFAULT_STEP_OPTS
    if (o.concurrency !== 1)   concurrency[id] = o.concurrency
    if (o.delay > 0)           delay[id] = o.delay
    if (o.jitter > 0)          jitter[id] = o.jitter
    if (o.adaptive)            adaptive[id] = true
  }
  return JSON.stringify({
    concurrency,
    delay,
    jitter,
    adaptive,
    policy: { maxRetries, timeoutSeconds },
    dedup: { inRun: inRunDedup, crossRun: crossRunDedup },
  })
}

function parseRunOptionsJson(json: string, stepIds: string[]): {
  stepOpts: Record<string, PerStepOptions>
  maxRetries: number
  timeoutSeconds: number
  inRunDedup: boolean
  crossRunDedup: boolean
} {
  try {
    const ro = JSON.parse(json) as {
      concurrency?: Record<string, number>
      delay?: Record<string, number>
      jitter?: Record<string, number>
      adaptive?: Record<string, boolean>
      policy?: { maxRetries?: number; timeoutSeconds?: number }
      dedup?: { inRun?: boolean; crossRun?: boolean }
    }
    const stepOpts: Record<string, PerStepOptions> = {}
    for (const id of stepIds) {
      stepOpts[id] = {
        concurrency:  ro.concurrency?.[id]  ?? 1,
        delay:        ro.delay?.[id]        ?? 0,
        jitter:       ro.jitter?.[id]       ?? 0,
        adaptive:     ro.adaptive?.[id]     ?? false,
      }
    }
    return {
      stepOpts,
      maxRetries:    ro.policy?.maxRetries    ?? 3,
      timeoutSeconds: ro.policy?.timeoutSeconds ?? 10,
      inRunDedup:    ro.dedup?.inRun   ?? false,
      crossRunDedup: ro.dedup?.crossRun ?? false,
    }
  } catch {
    return {
      stepOpts: Object.fromEntries(stepIds.map(id => [id, { ...DEFAULT_STEP_OPTS }])),
      maxRetries: 3,
      timeoutSeconds: 10,
      inRunDedup: false,
      crossRunDedup: false,
    }
  }
}

function JobForm({ initial, currentBlueprintJson, currentActionsJson, plugins, workflows, toWorkflowBlueprint, onSave, onCancel }: JobFormProps) {
  const [name, setName] = useState(initial?.name ?? '')
  const [cron, setCron] = useState(initial?.cronExpression ?? '')
  const [enabled, setEnabled] = useState(initial?.enabled ?? true)
  const [useCurrentBlueprint, setUseCurrentBlueprint] = useState(!initial)
  const [webhooks, setWebhooks] = useState<WebhookConfig[]>(initial?.webhooks ?? [])

  // Schedule mode
  const [scheduleMode, setScheduleMode] = useState<ScheduleMode>(() => {
    if (initial?.watchSchedule?.phases?.length) return 'watch'
    if (initial?.cronExpression) return 'cron'
    return 'manual'
  })

  // Watch window state
  const [phases, setPhases] = useState<PhaseEdit[]>(() => {
    const ws = initial?.watchSchedule
    if (!ws?.phases?.length) return []
    return ws.phases.map(p => ({
      intervalMinutes: p.intervalMinutes,
      windowStart: fromTimeOnly(p.windowStart),
      windowEnd: fromTimeOnly(p.windowEnd),
      daysOfWeek: p.daysOfWeek,
    }))
  })
  const [stopOnSuccess, setStopOnSuccess] = useState(initial?.watchSchedule?.stopOnSuccess ?? true)
  const [resetAfter, setResetAfter] = useState(initial?.watchSchedule?.resetAfter ?? '7.00:00:00')

  const addPhase = () => setPhases(prev => [...prev, { intervalMinutes: 15, windowStart: '10:00', windowEnd: '17:00', daysOfWeek: [] }])
  const removePhase = (i: number) => setPhases(prev => prev.filter((_, j) => j !== i))
  const updatePhase = (i: number, patch: Partial<PhaseEdit>) => setPhases(prev => prev.map((p, j) => j === i ? { ...p, ...patch } : p))
  const toggleDay = (phaseIdx: number, day: string) => {
    const p = phases[phaseIdx]
    const next = p.daysOfWeek.includes(day) ? p.daysOfWeek.filter(d => d !== day) : [...p.daysOfWeek, day]
    updatePhase(phaseIdx, { daysOfWeek: next })
  }

  // Pending webhook state
  const [pendingPluginId, setPendingPluginId] = useState<string>('')  // '' = manual entry
  const [pendingUrl, setPendingUrl] = useState('')
  const [pendingId, setPendingId] = useState('')
  const [pendingDependsOn, setPendingDependsOn] = useState('')
  const [pendingSettings, setPendingSettings] = useState<Record<string, string>>({})
  const webhookInputRef = useRef<HTMLInputElement>(null)

  const [editedBlueprintJson, setEditedBlueprintJson] = useState(initial?.blueprintJson ?? currentBlueprintJson)
  const [editedActionsJson, setEditedActionsJson] = useState(initial?.actionsJson ?? currentActionsJson)
  const [showBlueprintEditor, setShowBlueprintEditor] = useState(false)

  // ── Workflow scope ───────────────────────────────────────────────────────
  // On edit: try to match stored _workflowId against live workflows; fall back to null (all)
  const [scopeWorkflowId, setScopeWorkflowId] = useState<string | null>(() => {
    if (!initial?.blueprintJson) return null
    try {
      const bp = JSON.parse(initial.blueprintJson) as { metadata?: Record<string, string> }
      const storedId = bp.metadata?.['_workflowId'] ?? null
      if (!storedId) return null
      // Match live — if the workflow still exists use it; otherwise fall back to null
      return workflows.some(w => w.id === storedId) ? storedId : null
    } catch { return null }
  })

  // Derive blueprint/actions JSON for the chosen scope
  const scopedBlueprint = useCallback(() => {
    if (!useCurrentBlueprint) return null  // use editedBlueprintJson
    const raw = toWorkflowBlueprint(scopeWorkflowId)
    // strip actions out of blueprintJson (actions go separately)
    const { actions: _a, ...bpOnly } = raw
    return {
      blueprintJson: JSON.stringify(bpOnly),
      actionsJson: JSON.stringify(_a ?? []),
    }
  }, [useCurrentBlueprint, toWorkflowBlueprint, scopeWorkflowId])

  const blueprintJson = (() => {
    const scoped = scopedBlueprint()
    if (scoped) return scoped.blueprintJson
    return useCurrentBlueprint ? currentBlueprintJson : editedBlueprintJson
  })()
  const actionsJson = (() => {
    const scoped = scopedBlueprint()
    if (scoped) return scoped.actionsJson
    return useCurrentBlueprint ? currentActionsJson : editedActionsJson
  })()

  // ── Run Options ──────────────────────────────────────────────────────────
  const followStepIds = parseFollowStepIds(blueprintJson)
  const isWatchMode = scheduleMode === 'watch'

  const initialRunOpts = parseRunOptionsJson(initial?.runOptionsJson ?? '{}', followStepIds)
  const [stepOpts, setStepOpts] = useState<Record<string, PerStepOptions>>(initialRunOpts.stepOpts)
  const [maxRetries, setMaxRetries] = useState(initialRunOpts.maxRetries)
  const [timeoutSeconds, setTimeoutSeconds] = useState(initialRunOpts.timeoutSeconds)
  const [inRunDedup, setInRunDedup] = useState(initialRunOpts.inRunDedup)
  const [crossRunDedup, setCrossRunDedup] = useState(initialRunOpts.crossRunDedup)

  const updateStepOpt = (id: string, patch: Partial<PerStepOptions>) =>
    setStepOpts(prev => ({ ...prev, [id]: { ...(prev[id] ?? DEFAULT_STEP_OPTS), ...patch } }))

  // When blueprint changes (e.g. toggle useCurrentBlueprint), re-parse step IDs
  // and merge any new steps in with defaults
  const prevFollowIds = followStepIds
  void prevFollowIds // used below via closure

  const selectedPlugin = plugins.find(p => p.id === pendingPluginId) ?? null

  const handlePickPlugin = (pluginId: string) => {
    setPendingPluginId(pluginId)
    if (!pluginId) {
      // Switched to manual — keep existing URL/ID if they were typed
      return
    }
    const plugin = plugins.find(p => p.id === pluginId)
    if (!plugin) return
    setPendingUrl(`${plugin.baseUrl}/webhook`)
    setPendingId(plugin.id)
    // Pre-fill defaults from the plugin schema
    const defaults: Record<string, string> = {}
    for (const s of plugin.settings) {
      if (s.default != null) defaults[s.key] = s.default
    }
    setPendingSettings(defaults)
  }

  const resetPending = () => {
    setPendingPluginId('')
    setPendingUrl('')
    setPendingId('')
    setPendingDependsOn('')
    setPendingSettings({})
  }

  const buildWebhook = (url: string): WebhookConfig => ({
    url,
    id: pendingId.trim() || undefined,
    dependsOn: pendingDependsOn || undefined,
    settings: Object.keys(pendingSettings).length > 0 ? { ...pendingSettings } : undefined,
  })

  const addWebhook = () => {
    const url = pendingUrl.trim()
    if (!url || webhooks.some(w => w.url === url)) return
    try {
      const parsed = new URL(url)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return
    } catch { return }
    setWebhooks(prev => [...prev, buildWebhook(url)])
    resetPending()
    webhookInputRef.current?.focus()
  }

  const handleSave = () => {
    if (!name.trim()) return
    let finalWebhooks = [...webhooks]
    const urlTrim = pendingUrl.trim()
    if (urlTrim && !webhooks.some(w => w.url === urlTrim)) {
      try {
        const parsed = new URL(urlTrim)
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:')
          finalWebhooks = [...webhooks, buildWebhook(urlTrim)]
      } catch { /* invalid, discard */ }
    }

    const watchSchedule: WatchSchedule | null = scheduleMode === 'watch' && phases.length > 0
      ? {
          phases: phases.map(p => ({
            intervalMinutes: p.intervalMinutes,
            windowStart: toTimeOnly(p.windowStart),
            windowEnd: toTimeOnly(p.windowEnd),
            daysOfWeek: p.daysOfWeek,
          } satisfies SchedulePhase)),
          stopOnSuccess,
          resetAfter,
        }
      : null

    // Inject workflow scope into blueprint metadata
    let finalBlueprintJson = blueprintJson
    if (scopeWorkflowId !== null) {
      try {
        const bpObj = JSON.parse(blueprintJson) as { metadata?: Record<string, string> }
        const liveLabel = workflows.find(w => w.id === scopeWorkflowId)?.label
        bpObj.metadata = {
          ...(bpObj.metadata ?? {}),
          _workflowId: scopeWorkflowId,
          _workflowLabel: liveLabel ?? scopeWorkflowId,
        }
        finalBlueprintJson = JSON.stringify(bpObj)
      } catch { /* leave as-is */ }
    } else {
      // Clear any stale scope keys when saving as "all workflows"
      try {
        const bpObj = JSON.parse(blueprintJson) as { metadata?: Record<string, string> }
        if (bpObj.metadata) {
          const { _workflowId: _wid, _workflowLabel: _wl, ...rest } = bpObj.metadata
          void _wid; void _wl
          bpObj.metadata = rest
        }
        finalBlueprintJson = JSON.stringify(bpObj)
      } catch { /* leave as-is */ }
    }

    const runOptionsJson = buildRunOptionsJson(
      followStepIds,
      stepOpts,
      maxRetries,
      timeoutSeconds,
      inRunDedup,
      crossRunDedup,
    )

    onSave({
      name: name.trim(),
      cronExpression: scheduleMode === 'cron' ? (cron.trim() || null) : null,
      watchSchedule,
      enabled,
      blueprintJson: finalBlueprintJson,
      actionsJson,
      webhooks: finalWebhooks,
      runOptionsJson,
    })
  }

  return (
    <div className="flex flex-col gap-3 p-4">
      <div className="flex flex-col gap-0.5">
        <label className="text-[10px] text-gray-600 uppercase tracking-wider">Job Name</label>
        <input
          autoFocus
          type="text"
          value={name}
          onChange={e => setName(e.target.value)}
          placeholder="e.g. TCB Scans daily"
          className="bg-surface-3 border border-border rounded px-2 py-1 text-xs text-gray-200 placeholder-gray-700 outline-none focus:border-purple-700/60"
        />
      </div>

      {/* Schedule mode toggle */}
      <div className="flex flex-col gap-1.5">
        <label className="text-[10px] text-gray-600 uppercase tracking-wider flex items-center gap-1.5">
          <Calendar size={9} />
          Schedule
        </label>
        <div className="flex rounded border border-border overflow-hidden text-[10px] font-medium">
          {(['manual', 'cron', 'watch'] as ScheduleMode[]).map(mode => (
            <button
              key={mode}
              type="button"
              onClick={() => setScheduleMode(mode)}
              className={`flex-1 py-1 transition-colors capitalize ${scheduleMode === mode ? 'bg-purple-700/60 text-gray-100' : 'text-gray-600 hover:text-gray-300 hover:bg-surface-2'}`}
            >
              {mode === 'watch' ? 'Watch Window' : mode}
            </button>
          ))}
        </div>

        {scheduleMode === 'cron' && (
          <div className="flex flex-col gap-0.5">
            <input
              type="text"
              value={cron}
              onChange={e => setCron(e.target.value)}
              placeholder="0 9 * * *"
              className="bg-surface-3 border border-border rounded px-2 py-1 text-xs text-gray-200 placeholder-gray-700 font-mono outline-none focus:border-purple-700/60"
            />
            <span className="text-[10px] text-gray-700 italic">
              5-field cron: minute hour day month weekday — e.g. <span className="font-mono text-gray-600">0 9 * * *</span> = daily at 09:00
            </span>
          </div>
        )}

        {scheduleMode === 'watch' && (
          <div className="flex flex-col gap-2">
            {phases.length === 0 && (
              <p className="text-[10px] text-gray-700 italic">No phases yet. Add one to define your polling window.</p>
            )}
            {phases.map((phase, i) => (
              <div key={i} className="flex flex-col gap-1.5 bg-surface-3/60 border border-border/70 rounded p-2">
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] text-gray-600 uppercase tracking-wider">Phase {i + 1}</span>
                  <div className="flex-1" />
                  <button type="button" onClick={() => removePhase(i)} className="text-gray-700 hover:text-red-400 transition-colors">
                    <X size={11} />
                  </button>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[10px] text-gray-600">Every</span>
                  <input
                    type="number"
                    min={1}
                    value={phase.intervalMinutes}
                    onChange={e => updatePhase(i, { intervalMinutes: Math.max(1, parseInt(e.target.value) || 1) })}
                    className="w-14 bg-surface-3 border border-border rounded px-2 py-0.5 text-xs text-gray-200 font-mono outline-none focus:border-purple-700/60"
                  />
                  <span className="text-[10px] text-gray-600">min  from</span>
                  <input
                    type="time"
                    value={phase.windowStart}
                    onChange={e => updatePhase(i, { windowStart: e.target.value })}
                    className="bg-surface-3 border border-border rounded px-2 py-0.5 text-xs text-gray-200 font-mono outline-none focus:border-purple-700/60"
                  />
                  <span className="text-[10px] text-gray-600">to</span>
                  <input
                    type="time"
                    value={phase.windowEnd}
                    onChange={e => updatePhase(i, { windowEnd: e.target.value })}
                    className="bg-surface-3 border border-border rounded px-2 py-0.5 text-xs text-gray-200 font-mono outline-none focus:border-purple-700/60"
                  />
                </div>
                <div className="flex items-center gap-1 flex-wrap">
                  <span className="text-[10px] text-gray-600 mr-0.5">Days:</span>
                  {DAYS.map((day, di) => (
                    <button
                      key={day}
                      type="button"
                      onClick={() => toggleDay(i, day)}
                      className={`text-[10px] px-1.5 py-0.5 rounded transition-colors ${phase.daysOfWeek.includes(day) ? 'bg-purple-700/60 text-gray-100' : 'bg-surface-3 text-gray-600 hover:text-gray-300'}`}
                    >
                      {DAY_ABBREV[di]}
                    </button>
                  ))}
                  {phase.daysOfWeek.length === 0 && (
                    <span className="text-[10px] text-gray-700 italic ml-1">every day</span>
                  )}
                </div>
              </div>
            ))}
            <button
              type="button"
              onClick={addPhase}
              className="flex items-center gap-1 text-[10px] text-gray-600 hover:text-gray-300 transition-colors self-start"
            >
              <Plus size={10} /> Add Phase
            </button>
            <div className="flex items-center gap-3 pt-0.5 flex-wrap">
              <label className="flex items-center gap-1.5 text-[10px] text-gray-500 cursor-pointer">
                <input
                  type="checkbox"
                  checked={stopOnSuccess}
                  onChange={e => setStopOnSuccess(e.target.checked)}
                  className="accent-purple-500"
                />
                Stop on success
              </label>
              {stopOnSuccess && (
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] text-gray-600">Reset after</span>
                  <select
                    value={resetAfter}
                    onChange={e => setResetAfter(e.target.value)}
                    className="bg-surface-3 border border-border rounded px-1.5 py-0.5 text-[10px] text-gray-300 outline-none focus:border-purple-700/60"
                  >
                    {RESET_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ── Workflow Scope ─────────────────────────────────────────────── */}
      {workflows.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <label className="text-[10px] text-gray-600 uppercase tracking-wider flex items-center gap-1.5">
            <Layers size={9} />
            Workflow Scope
          </label>
          <div className="flex flex-wrap gap-1">
            <button
              onClick={() => setScopeWorkflowId(null)}
              className={`px-2 py-0.5 rounded text-[11px] font-medium border transition-colors ${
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
                className={`px-2 py-0.5 rounded text-[11px] font-medium border transition-colors ${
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
          {scopeWorkflowId !== null && scheduleMode === 'watch' && (
            <div className="flex items-center gap-1.5 bg-emerald-950/30 border border-emerald-800/30 rounded px-2 py-1">
              <span className="text-[10px] text-emerald-500">✓ Scoped to a single workflow — ideal for watch-window jobs</span>
            </div>
          )}
        </div>
      )}

      {initial && (
        <div className="flex flex-col gap-1">
          <label className="text-[10px] text-gray-600 uppercase tracking-wider">Blueprint</label>
          <div className="flex items-center gap-2 flex-wrap">
            <label className="flex items-center gap-1.5 text-xs text-gray-400 cursor-pointer">
              <input
                type="checkbox"
                checked={useCurrentBlueprint}
                onChange={e => setUseCurrentBlueprint(e.target.checked)}
                className="accent-purple-500"
              />
              Replace with current editor blueprint
            </label>
            {!useCurrentBlueprint && (
              <button
                type="button"
                onClick={() => setShowBlueprintEditor(true)}
                className="text-xs text-purple-400 hover:text-purple-300 transition-colors ml-auto"
              >
                Edit JSON
              </button>
            )}
          </div>
          {!useCurrentBlueprint && (
            <p className="text-[10px] text-gray-700 italic">Using stored blueprint — click Edit JSON to modify it directly.</p>
          )}
        </div>
      )}

      {showBlueprintEditor && (
        <JsonEditorModal
          blueprintJson={editedBlueprintJson}
          actionsJson={editedActionsJson}
          onApply={(bp, act) => { setEditedBlueprintJson(bp); setEditedActionsJson(act); setShowBlueprintEditor(false) }}
          onClose={() => setShowBlueprintEditor(false)}
        />
      )}

      <div className="flex items-center gap-2">
        <label className="flex items-center gap-1.5 text-xs text-gray-400 cursor-pointer">
          <input
            type="checkbox"
            checked={enabled}
            onChange={e => setEnabled(e.target.checked)}
            className="accent-purple-500"
          />
          Enabled (run on schedule)
        </label>
      </div>

      <div className="flex flex-col gap-1.5">
        <label className="text-[10px] text-gray-600 uppercase tracking-wider flex items-center gap-1.5">
          <Webhook size={9} />
          Webhooks
          <span className="text-gray-700 normal-case font-normal">(optional — called on each run)</span>
        </label>

        {/* Existing webhook rows */}
        {webhooks.length > 0 && (
          <div className="flex flex-col gap-1">
            {webhooks.map((wh, i) => (
              <div key={wh.url} className="flex items-start gap-1.5 bg-surface-3 border border-border rounded px-2 py-1.5">
                <div className="flex-1 min-w-0">
                  <span className="text-xs font-mono text-gray-300 truncate block">{wh.url}</span>
                  {(wh.id || wh.dependsOn) && (
                    <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                      {wh.id && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-900/40 text-purple-300 font-mono">{wh.id}</span>
                      )}
                      {wh.dependsOn && (
                        <span className="flex items-center gap-0.5 text-[10px] text-gray-500">
                          <ArrowRight size={8} />after {wh.dependsOn}
                        </span>
                      )}
                    </div>
                  )}
                  {wh.settings && Object.keys(wh.settings).length > 0 && (
                    <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                      {Object.entries(wh.settings).map(([k, v]) => (
                        <span key={k} className="text-[10px] text-gray-600 font-mono">
                          <span className="text-gray-700">{k}:</span> {v}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <button
                  onClick={() => setWebhooks(prev => prev.filter((_, j) => j !== i))}
                  className="text-gray-700 hover:text-red-400 transition-colors shrink-0 mt-0.5"
                >
                  <X size={11} />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Add form */}
        <div className="flex flex-col gap-1.5 bg-surface-3/50 border border-border/60 rounded p-2">
          {/* Plugin picker or manual toggle */}
          {plugins.length > 0 && (
            <div className="flex gap-1.5">
              <select
                value={pendingPluginId}
                onChange={e => handlePickPlugin(e.target.value)}
                className="flex-1 bg-surface-3 border border-border rounded px-2 py-1 text-xs text-gray-300 outline-none focus:border-purple-700/60"
              >
                <option value="">— enter URL manually —</option>
                {plugins.map(p => (
                  <option key={p.id} value={p.id}>{p.name} ({p.id})</option>
                ))}
              </select>
            </div>
          )}

          {/* URL + ID row */}
          <div className="flex gap-1.5">
            <input
              ref={webhookInputRef}
              type="url"
              value={pendingUrl}
              onChange={e => { setPendingUrl(e.target.value); if (pendingPluginId) setPendingPluginId('') }}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addWebhook() } }}
              placeholder="http://plugin-host/webhook"
              className="flex-1 bg-surface-3 border border-border rounded px-2 py-1 text-xs text-gray-200 placeholder-gray-700 font-mono outline-none focus:border-purple-700/60"
            />
            <input
              type="text"
              value={pendingId}
              onChange={e => setPendingId(e.target.value)}
              placeholder="id (opt)"
              className="w-24 bg-surface-3 border border-border rounded px-2 py-1 text-xs text-gray-200 placeholder-gray-700 font-mono outline-none focus:border-purple-700/60"
            />
            <button
              onClick={addWebhook}
              disabled={!pendingUrl.trim()}
              className="px-2 py-1 text-xs text-gray-500 hover:text-gray-200 border border-border rounded transition-colors disabled:opacity-40"
            >
              <Plus size={11} />
            </button>
          </div>

          {/* Typed settings from plugin schema */}
          {selectedPlugin && selectedPlugin.settings.length > 0 && (
            <div className="flex flex-col gap-1 pt-0.5">
              <span className="text-[10px] text-gray-600 uppercase tracking-wider">Plugin Settings</span>
              {selectedPlugin.settings.map(schema => (
                <div key={schema.key} className="flex items-center gap-2">
                  <span className="text-[10px] text-gray-500 font-mono w-28 shrink-0" title={schema.description ?? ''}>{schema.label}</span>
                  <SettingField
                    schema={schema}
                    value={pendingSettings[schema.key] ?? ''}
                    onChange={v => setPendingSettings(prev => ({ ...prev, [schema.key]: v }))}
                  />
                </div>
              ))}
            </div>
          )}

          {/* Dependency */}
          {webhooks.some(w => w.id) && (
            <select
              value={pendingDependsOn}
              onChange={e => setPendingDependsOn(e.target.value)}
              className="bg-surface-3 border border-border rounded px-2 py-1 text-xs text-gray-400 outline-none focus:border-purple-700/60"
            >
              <option value="">fires immediately (no dependency)</option>
              {webhooks.filter(w => w.id).map(w => (
                <option key={w.id} value={w.id!}>fires after: {w.id}</option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* ── Run Options ─────────────────────────────────────────────────── */}
      <div className="flex flex-col gap-1.5">
        <label className="text-[10px] text-gray-600 uppercase tracking-wider flex items-center gap-1.5">
          <Zap size={9} />
          Run Options
          <span className="text-gray-700 normal-case font-normal">(concurrency, retries, dedup)</span>
        </label>

        {isWatchMode && (
          <div className="flex items-start gap-1.5 bg-amber-950/30 border border-amber-800/30 rounded px-2 py-1.5">
            <Timer size={10} className="text-amber-500 shrink-0 mt-0.5" />
            <span className="text-[10px] text-amber-600">
              Watch-window jobs fire frequently to detect new content — keeping concurrency at <strong className="text-amber-500">1</strong> avoids overloading the source.
            </span>
          </div>
        )}

        {followStepIds.length === 0 && (
          <p className="text-[10px] text-gray-700 italic">No follow steps detected in this blueprint — concurrency controls will appear when a follow step is present.</p>
        )}

        {followStepIds.map(id => {
          const opts = stepOpts[id] ?? DEFAULT_STEP_OPTS
          return (
            <div key={id} className="flex flex-col gap-1.5 bg-surface-3/50 border border-border/60 rounded p-2">
              <span className="text-[10px] text-purple-400 font-mono truncate">{id}</span>

              {/* Concurrency */}
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[10px] text-gray-600 w-20 shrink-0">Concurrency</span>
                <input
                  type="number"
                  min={1}
                  max={32}
                  value={isWatchMode ? 1 : opts.concurrency}
                  disabled={isWatchMode}
                  onChange={e => updateStepOpt(id, { concurrency: Math.max(1, parseInt(e.target.value) || 1) })}
                  className="w-16 bg-surface-3 border border-border rounded px-2 py-0.5 text-xs text-gray-200 font-mono outline-none focus:border-purple-700/60 disabled:opacity-40"
                />
                <span className="text-[10px] text-gray-700">parallel requests</span>
              </div>

              {/* Delay */}
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[10px] text-gray-600 w-20 shrink-0">Delay</span>
                <input
                  type="number"
                  min={0}
                  value={opts.delay}
                  onChange={e => updateStepOpt(id, { delay: Math.max(0, parseInt(e.target.value) || 0) })}
                  className="w-20 bg-surface-3 border border-border rounded px-2 py-0.5 text-xs text-gray-200 font-mono outline-none focus:border-purple-700/60"
                />
                <span className="text-[10px] text-gray-700">ms between requests</span>
              </div>

              {/* Jitter */}
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[10px] text-gray-600 w-20 shrink-0">Jitter</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={opts.jitter}
                  onChange={e => updateStepOpt(id, { jitter: parseInt(e.target.value) })}
                  className="w-24 accent-purple-500"
                />
                <span className="text-[10px] text-gray-500 font-mono w-8">{opts.jitter}%</span>
                <span className="text-[10px] text-gray-700">random ± on delay</span>
              </div>

              {/* Adaptive */}
              <label className="flex items-center gap-1.5 text-[10px] text-gray-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={opts.adaptive}
                  onChange={e => updateStepOpt(id, { adaptive: e.target.checked })}
                  className="accent-purple-500"
                />
                Adaptive concurrency (auto-tune based on error rate)
              </label>
            </div>
          )
        })}

        {/* ── Policy ── */}
        <div className="flex flex-col gap-1.5 bg-surface-3/50 border border-border/60 rounded p-2">
          <span className="text-[10px] text-gray-600 uppercase tracking-wider">Polly Policy</span>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[10px] text-gray-600 w-20 shrink-0">Max Retries</span>
            <input
              type="number"
              min={0}
              max={10}
              value={maxRetries}
              onChange={e => setMaxRetries(Math.max(0, parseInt(e.target.value) || 0))}
              className="w-16 bg-surface-3 border border-border rounded px-2 py-0.5 text-xs text-gray-200 font-mono outline-none focus:border-purple-700/60"
            />
            <span className="text-[10px] text-gray-700">on timeout / 429 / 5xx</span>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[10px] text-gray-600 w-20 shrink-0">Timeout</span>
            <input
              type="number"
              min={1}
              max={120}
              value={timeoutSeconds}
              onChange={e => setTimeoutSeconds(Math.max(1, parseInt(e.target.value) || 10))}
              className="w-16 bg-surface-3 border border-border rounded px-2 py-0.5 text-xs text-gray-200 font-mono outline-none focus:border-purple-700/60"
            />
            <span className="text-[10px] text-gray-700">seconds per request</span>
          </div>
        </div>

        {/* ── Dedup ── */}
        <div className="flex flex-col gap-1 bg-surface-3/50 border border-border/60 rounded p-2">
          <span className="text-[10px] text-gray-600 uppercase tracking-wider">Deduplication</span>
          <label className="flex items-center gap-1.5 text-[10px] text-gray-400 cursor-pointer">
            <input type="checkbox" checked={inRunDedup} onChange={e => setInRunDedup(e.target.checked)} className="accent-purple-500" />
            Skip URLs already visited within this run
          </label>
          <label className="flex items-center gap-1.5 text-[10px] text-gray-400 cursor-pointer">
            <input type="checkbox" checked={crossRunDedup} onChange={e => setCrossRunDedup(e.target.checked)} className="accent-purple-500" />
            Skip URLs scraped in previous runs
            <span className="text-gray-700">(stored in DB)</span>
          </label>
        </div>
      </div>

      <div className="flex items-center gap-2 pt-1">
        <button
          onClick={handleSave}
          disabled={!name.trim()}
          className="px-3 py-1 text-xs font-medium bg-purple-600 hover:bg-purple-500 disabled:bg-surface-3 disabled:text-gray-600 text-white rounded transition-colors"
        >
          {initial ? 'Save Changes' : 'Create Job'}
        </button>
        <button onClick={onCancel} className="px-3 py-1 text-xs text-gray-500 hover:text-gray-300 transition-colors">
          Cancel
        </button>
      </div>
    </div>
  )
}

// ── Job detail panel ─────────────────────────────────────────────────────────

interface JobDetailProps {
  job: ScheduledJob
  currentBlueprintJson: string
  currentActionsJson: string
  liveRun?: import('../../hooks/useJobsSignalR').LiveRunState
  plugins: RegisteredPlugin[]
  workflows: WorkflowMeta[]
  toWorkflowBlueprint: (workflowId: string | null) => Record<string, unknown>
  onUpdate: (data: JobSaveData) => void
  onDelete: () => void
  onRun: () => void
  runs: JobRun[]
}

function JobDetail({ job, currentBlueprintJson, currentActionsJson, liveRun, plugins, workflows, toWorkflowBlueprint, onUpdate, onDelete, onRun, runs }: JobDetailProps) {
  const [editing, setEditing] = useState(false)
  const [detailTab, setDetailTab] = useState<'history' | 'downloads' | 'webhooks'>('history')
  const isRunning = job.lastRunStatus === 'running'

  // Aggregate all downloads across runs, grouped by run
  const allDownloadRuns = runs
    .filter(r => r.downloadsJson)
    .map(r => {
      let files: string[] = []
      try { files = JSON.parse(r.downloadsJson!) } catch { /* ignore */ }
      return { run: r, files }
    })
    .filter(x => x.files.length > 0)

  const totalFiles = allDownloadRuns.reduce((sum, x) => sum + x.files.length, 0)

  if (editing) {
    return (
      <JobForm
        initial={job}
        currentBlueprintJson={currentBlueprintJson}
        currentActionsJson={currentActionsJson}
        plugins={plugins}
        workflows={workflows}
        toWorkflowBlueprint={toWorkflowBlueprint}
        onSave={data => { onUpdate(data); setEditing(false) }}
        onCancel={() => setEditing(false)}
      />
    )
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Job header */}
      <div className="px-4 py-3 border-b border-border shrink-0 space-y-2">
        <div className="flex items-center gap-2">
          <StatusDot status={job.lastRunStatus} />
          <span className="text-sm font-medium text-gray-200">{job.name}</span>
          {!job.enabled && <span className="text-[10px] px-1.5 py-0.5 rounded bg-surface-3 text-gray-600">disabled</span>}
          <div className="flex-1" />
          <button
            onClick={onRun}
            disabled={isRunning}
            className="flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-purple-600 hover:bg-purple-500 disabled:bg-surface-3 disabled:text-gray-600 text-white rounded transition-colors"
          >
            {isRunning ? <Loader2 size={10} className="animate-spin" /> : <Play size={10} />}
            {isRunning ? 'Running…' : 'Run Now'}
          </button>
          <button
            onClick={() => setEditing(true)}
            className="px-2.5 py-1 text-xs text-gray-500 hover:text-gray-200 border border-border rounded transition-colors"
          >
            Edit
          </button>
          <button
            onClick={() => { if (confirm('Delete this job?')) onDelete() }}
            className="px-2 py-1 text-xs text-gray-700 hover:text-red-400 border border-border rounded transition-colors"
          >
            <Trash2 size={11} />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
          <div className="flex items-start gap-1.5 text-gray-600">
            {job.watchSchedule?.phases?.length ? <Timer size={9} className="mt-0.5 shrink-0" /> : <Calendar size={9} className="mt-0.5 shrink-0" />}
            <div className="flex flex-col gap-0.5 min-w-0">
              <span className="text-gray-700">Schedule:</span>
              {job.watchSchedule?.phases?.length
                ? job.watchSchedule.phases.map((p, i) => (
                    <span key={i} className="text-gray-500 text-[10px]">
                      Phase {i + 1}: every {p.intervalMinutes}min &middot; {fromTimeOnly(p.windowStart)}&ndash;{fromTimeOnly(p.windowEnd)}
                      {p.daysOfWeek.length > 0 && ` · ${p.daysOfWeek.map(d => d.slice(0, 2)).join(' ')}`}
                    </span>
                  ))
                : <span className="font-mono text-gray-400">{job.cronExpression ?? 'manual only'}</span>
              }
              {job.watchSchedule?.stopOnSuccess && (
                <span className="text-[10px] text-gray-600 italic">stops on success &middot; resets after {RESET_OPTIONS.find(o => o.value === job.watchSchedule!.resetAfter)?.label ?? job.watchSchedule.resetAfter}</span>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1.5 text-gray-600">
            <Clock size={9} />
            <span className="text-gray-700">Last run:</span>
            <span className="text-gray-400">{fmtDate(job.lastRunAt)}</span>
          </div>
          {(() => {
            try {
              const bp = JSON.parse(job.blueprintJson) as { metadata?: Record<string, string> }
              const wfLabel = bp.metadata?.['_workflowLabel']
              if (!wfLabel) return null
              return (
                <div className="flex items-center gap-1.5 text-gray-600 col-span-2">
                  <Layers size={9} className="shrink-0" />
                  <span className="text-gray-700">Workflow:</span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-900/30 text-emerald-300 font-medium">{wfLabel}</span>
                </div>
              )
            } catch { return null }
          })()}
        </div>
      </div>

      {/* Live run progress */}
      {liveRun && !liveRun.completedAt && (
        <div className="mx-4 mt-3 mb-1 rounded border border-blue-700/40 bg-blue-950/20 px-3 py-2.5 shrink-0">
          <div className="flex items-center gap-1.5 mb-2">
            <Loader2 size={11} className="text-blue-400 animate-spin" />
            <span className="text-xs text-blue-300 font-medium">Running…</span>
            <span className="text-xs text-blue-700 ml-auto font-mono">{liveRun.runId.slice(0, 8)}</span>
          </div>
          {Object.entries(liveRun.followProgress).map(([stepId, fp]) => (
            <div key={stepId} className="mt-1.5">
              <div className="flex items-center gap-2 text-xs mb-0.5">
                <span className="text-gray-600 truncate font-mono">{stepId}</span>
                <span className="text-gray-500 shrink-0">{fp.completed}/{fp.total}</span>
                {fp.errors > 0 && <span className="text-red-400 shrink-0">{fp.errors} err</span>}
              </div>
              <div className="h-1 bg-surface-3 rounded-full overflow-hidden">
                <div
                  className="h-full bg-blue-500 rounded-full transition-all"
                  style={{ width: fp.total > 0 ? `${Math.round((fp.completed / fp.total) * 100)}%` : '0%' }}
                />
              </div>
            </div>
          ))}
        </div>
      )}

      {liveRun?.completedAt && (
        <div className={`mx-4 mt-3 mb-1 rounded border px-3 py-2 shrink-0 text-xs flex items-center gap-2 ${liveRun.status === 'done' ? 'border-emerald-800/40 bg-emerald-950/10 text-emerald-400' : 'border-red-800/40 bg-red-950/10 text-red-400'}`}>
          {liveRun.status === 'done'
            ? <><CheckCircle2 size={11} /> Completed — {liveRun.itemCount} items in {Math.round((new Date(liveRun.completedAt).getTime() - new Date(liveRun.startedAt).getTime()) / 1000)}s</>
            : <><XCircle size={11} /> Failed: {liveRun.error}</>
          }
        </div>
      )}

      {/* History / Downloads tabs */}
      <div className="flex border-b border-border shrink-0 mt-2">
        <button
          onClick={() => setDetailTab('history')}
          className={`px-4 py-1.5 text-xs font-medium transition-colors border-b-2 -mb-px ${detailTab === 'history' ? 'text-gray-200 border-purple-500' : 'text-gray-600 border-transparent hover:text-gray-300'}`}
        >
          History
        </button>
        <button
          onClick={() => setDetailTab('downloads')}
          className={`px-4 py-1.5 text-xs font-medium transition-colors border-b-2 -mb-px flex items-center gap-1.5 ${detailTab === 'downloads' ? 'text-gray-200 border-purple-500' : 'text-gray-600 border-transparent hover:text-gray-300'}`}
        >
          <FolderOpen size={10} />
          Downloads
          {totalFiles > 0 && (
            <span className="text-[10px] px-1 rounded bg-surface-3 text-gray-500">{totalFiles}</span>
          )}
        </button>
        <button
          onClick={() => setDetailTab('webhooks')}
          className={`px-4 py-1.5 text-xs font-medium transition-colors border-b-2 -mb-px flex items-center gap-1.5 ${detailTab === 'webhooks' ? 'text-gray-200 border-purple-500' : 'text-gray-600 border-transparent hover:text-gray-300'}`}
        >
          <Webhook size={10} />
          Webhooks
          {job.webhooks.length > 0 && (
            <span className="text-[10px] px-1 rounded bg-surface-3 text-gray-500">{job.webhooks.length}</span>
          )}
        </button>
      </div>

      {/* Run history tab */}
      {detailTab === 'history' && (
        <div className="flex-1 overflow-y-auto min-h-0">
          {runs.length === 0 ? (
            <p className="text-xs text-gray-700 italic px-4 py-4">No runs yet</p>
          ) : (
            <div className="px-2 py-1">
              {runs.map(run => <RunRow key={run.id} run={run} />)}
            </div>
          )}
        </div>
      )}

      {/* Webhooks tab */}
      {detailTab === 'webhooks' && (
        <div className="flex-1 overflow-y-auto min-h-0 p-3">
          {job.webhooks.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-32 gap-2 text-gray-700">
              <Webhook size={22} />
              <p className="text-xs text-gray-600">No webhooks configured</p>
              <p className="text-[10px] text-gray-700">Edit this job to add webhooks</p>
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              <p className="text-[10px] text-gray-600 mb-1">
                POSTed on every event during a run. Edit job to add or remove.
              </p>
              {job.webhooks.map(wh => (
                <div key={wh.url} className="flex items-start gap-2 bg-surface-3 border border-border rounded px-2.5 py-1.5">
                  <Webhook size={10} className="text-gray-600 shrink-0 mt-0.5" />
                  <div className="flex-1 min-w-0">
                    <span className="text-xs font-mono text-gray-300 truncate block">{wh.url}</span>
                    {(wh.id || wh.dependsOn) && (
                      <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                        {wh.id && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-900/40 text-purple-300 font-mono">{wh.id}</span>
                        )}
                        {wh.dependsOn && (
                          <span className="flex items-center gap-0.5 text-[10px] text-gray-500">
                            <ArrowRight size={8} />after {wh.dependsOn}
                          </span>
                        )}
                      </div>
                    )}
                    {wh.settings && Object.keys(wh.settings).length > 0 && (
                      <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                        {Object.entries(wh.settings).map(([k, v]) => (
                          <span key={k} className="text-[10px] font-mono text-gray-600">
                            <span className="text-gray-700">{k}:</span> {v}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Downloads tab */}
      {detailTab === 'downloads' && (
        <div className="flex-1 overflow-y-auto min-h-0 p-3">
          {allDownloadRuns.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-32 gap-2 text-gray-700">
              <FolderOpen size={22} />
              <p className="text-xs text-gray-600">No downloads recorded yet</p>
              <p className="text-[10px] text-gray-700">Downloads are tracked from new runs going forward</p>
            </div>
          ) : (
            <div className="space-y-4">
              {allDownloadRuns.map(({ run, files }) => {
                // Group files by folder
                const byFolder = files.reduce<Record<string, string[]>>((acc, p) => {
                  const lastSlash = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'))
                  const folder = lastSlash >= 0 ? p.slice(0, lastSlash + 1) : ''
                  const name = lastSlash >= 0 ? p.slice(lastSlash + 1) : p
                  ;(acc[folder] ??= []).push(name)
                  return acc
                }, {})

                return (
                  <div key={run.id}>
                    <div className="flex items-center gap-2 mb-1.5">
                      <CheckCircle2 size={10} className="text-emerald-400 shrink-0" />
                      <span className="text-[11px] font-mono text-gray-500">{fmtDate(run.startedAt)}</span>
                      <span className="text-[10px] text-gray-700">{files.length} file{files.length !== 1 ? 's' : ''}</span>
                    </div>
                    <div className="space-y-2 pl-3.5">
                      {Object.entries(byFolder).map(([folder, names]) => (
                        <div key={folder}>
                          <div className="flex items-center gap-1.5 mb-1">
                            <FolderOpen size={10} className="text-amber-500 shrink-0" />
                            <span className="text-[10px] font-mono text-gray-600 break-all">{folder || '(root)'}</span>
                            <span className="text-[10px] text-gray-700 shrink-0">{names.length}</span>
                          </div>
                          <div className="rounded border border-border bg-surface-2/40 divide-y divide-border/50 ml-3.5">
                            {names.map((name, i) => (
                              <div key={i} className="px-2.5 py-1">
                                <span className="text-xs font-mono text-gray-300">{name}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )
              })}
              <p className="text-[10px] text-gray-700 text-right">{totalFiles} total files across {allDownloadRuns.length} run{allDownloadRuns.length !== 1 ? 's' : ''}</p>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ── Main modal ────────────────────────────────────────────────────────────────

export function JobsModal({ currentBlueprintJson, currentActionsJson, workflows, toWorkflowBlueprint, onClose }: JobsModalProps) {
  const { jobs, liveRuns, connected, createJob, updateJob, deleteJob, triggerJob, fetchRuns } = useJobsSignalR()
  const { plugins, refreshing, refresh: refreshPlugins } = usePlugins()
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null)
  const [sidebarView, setSidebarView] = useState<'jobs' | 'plugins'>('jobs')
  const [creating, setCreating] = useState(false)
  const [runs, setRuns] = useState<JobRun[]>([])

  const selectedJob = jobs.find(j => j.id === selectedJobId) ?? null

  // Load run history when job is selected
  useEffect(() => {
    if (!selectedJobId) { setRuns([]); return }
    fetchRuns(selectedJobId).then(setRuns)
  }, [selectedJobId, fetchRuns])

  // Refresh run history when a live run for this job completes
  const liveRun = selectedJobId ? liveRuns[selectedJobId] : undefined
  useEffect(() => {
    if (liveRun?.completedAt && selectedJobId) {
      fetchRuns(selectedJobId).then(setRuns)
    }
  }, [liveRun?.completedAt, selectedJobId, fetchRuns])

  const handleCreate = useCallback(async (data: Parameters<typeof createJob>[0]) => {
    const job = await createJob(data)
    if (job) { setCreating(false); setSelectedJobId(job.id) }
  }, [createJob])

  const handleUpdate = useCallback(async (id: string, data: Parameters<typeof updateJob>[1]) => {
    await updateJob(id, data)
  }, [updateJob])

  const handleDelete = useCallback(async (id: string) => {
    await deleteJob(id)
    setSelectedJobId(null)
  }, [deleteJob])

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-6"
      onClick={e => { if (e.target === e.currentTarget) onClose() }}
    >
      <div className="bg-surface-1 border border-border rounded-lg flex flex-col w-full max-w-4xl" style={{ maxHeight: '88vh' }}>

        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-border shrink-0">
          <div className="flex items-center gap-2">
            <Zap size={14} className="text-amber-400" />
            <span className="text-sm font-medium text-gray-200">Scheduled Jobs</span>
            <span className="text-xs text-gray-600">— {jobs.length} job{jobs.length !== 1 ? 's' : ''}</span>
            <div className={`flex items-center gap-1 text-xs ml-2 ${connected ? 'text-emerald-500' : 'text-gray-700'}`}>
              {connected ? <Wifi size={10} /> : <WifiOff size={10} />}
              {connected ? 'live' : 'offline'}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => { setCreating(true); setSelectedJobId(null) }}
              className="flex items-center gap-1.5 px-2.5 py-1 text-xs text-gray-400 hover:text-gray-200 border border-border rounded transition-colors"
            >
              <Plus size={11} />
              New Job
            </button>
            <button onClick={onClose} className="text-gray-500 hover:text-gray-300 transition-colors">
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex flex-1 overflow-hidden min-h-0">

          {/* Sidebar */}
          <div className="w-56 border-r border-border flex flex-col overflow-hidden shrink-0">
            {/* Sidebar nav tabs */}
            <div className="flex border-b border-border shrink-0">
              <button
                onClick={() => setSidebarView('jobs')}
                className={`flex-1 flex items-center justify-center gap-1 py-1.5 text-[10px] font-medium transition-colors border-b-2 -mb-px ${sidebarView === 'jobs' ? 'text-gray-200 border-purple-500' : 'text-gray-600 border-transparent hover:text-gray-400'}`}
              >
                <Zap size={9} />
                Jobs
              </button>
              <button
                onClick={() => setSidebarView('plugins')}
                className={`flex-1 flex items-center justify-center gap-1 py-1.5 text-[10px] font-medium transition-colors border-b-2 -mb-px ${sidebarView === 'plugins' ? 'text-gray-200 border-purple-500' : 'text-gray-600 border-transparent hover:text-gray-400'}`}
              >
                <Puzzle size={9} />
                Plugins
                {plugins.filter(p => !p.category || p.category === 'webhook').length > 0 && <span className="text-[9px] px-1 rounded bg-surface-3 text-gray-600">{plugins.filter(p => !p.category || p.category === 'webhook').length}</span>}
              </button>
            </div>

            {sidebarView === 'jobs' && (
              <div className="flex-1 overflow-y-auto py-1">
                {jobs.length === 0 && !creating && (
                  <p className="text-xs text-gray-700 italic text-center py-6">
                    No jobs yet.
                    <br />
                    <button onClick={() => setCreating(true)} className="text-purple-400 hover:text-purple-300 transition-colors mt-1">
                      Create one →
                    </button>
                  </p>
                )}
                {jobs.map(job => (
                  <button
                    key={job.id}
                    onClick={() => { setSelectedJobId(job.id); setCreating(false) }}
                    className={`w-full flex items-center gap-2 px-3 py-2 text-left text-xs transition-colors ${selectedJobId === job.id ? 'bg-purple-900/30 text-gray-200' : 'text-gray-400 hover:bg-surface-2 hover:text-gray-200'}`}
                  >
                    <StatusDot status={liveRuns[job.id]?.completedAt ? null : (liveRuns[job.id] ? 'running' : job.lastRunStatus)} />
                    <span className="flex-1 truncate font-medium">{job.name}</span>
                    {!job.enabled && <span className="text-gray-700 text-[10px]">off</span>}
                    {job.watchSchedule?.phases?.length ? <Timer size={9} className="text-gray-700 shrink-0" /> : job.cronExpression ? <Calendar size={9} className="text-gray-700 shrink-0" /> : null}
                    {selectedJobId === job.id && <ChevronRight size={9} className="text-gray-600 shrink-0" />}
                  </button>
                ))}
              </div>
            )}

            {sidebarView === 'plugins' && (
              <PluginsPanel plugins={plugins} refreshing={refreshing} onRefresh={refreshPlugins} />
            )}
          </div>

          {/* Right panel */}
          <div className="flex-1 overflow-hidden min-w-0">
            {creating && (
              <div className="flex flex-col h-full overflow-y-auto">
                <div className="px-4 pt-3 pb-1 border-b border-border shrink-0">
                  <span className="text-xs font-medium text-gray-300">New Job</span>
                  <p className="text-[10px] text-gray-600 mt-0.5">Saves the current editor blueprint + actions</p>
                </div>
                <JobForm
                  currentBlueprintJson={currentBlueprintJson}
                  currentActionsJson={currentActionsJson}
                  plugins={plugins}
                  workflows={workflows}
                  toWorkflowBlueprint={toWorkflowBlueprint}
                  onSave={handleCreate}
                  onCancel={() => setCreating(false)}
                />
              </div>
            )}

            {!creating && selectedJob && (
              <JobDetail
                job={selectedJob}
                currentBlueprintJson={currentBlueprintJson}
                currentActionsJson={currentActionsJson}
                liveRun={liveRuns[selectedJob.id]}
                plugins={plugins}
                workflows={workflows}
                toWorkflowBlueprint={toWorkflowBlueprint}
                onUpdate={data => handleUpdate(selectedJob.id, data)}
                onDelete={() => handleDelete(selectedJob.id)}
                onRun={() => triggerJob(selectedJob.id)}
                runs={runs}
              />
            )}

            {!creating && !selectedJob && (
              <div className="flex flex-col items-center justify-center h-full gap-3 text-gray-700">
                <Zap size={28} />
                <p className="text-sm text-gray-600">Select a job or create a new one</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
