import { useState, useEffect, useCallback, useRef } from 'react'
import * as signalR from '@microsoft/signalr'

const API = 'http://localhost:5001'

export interface WebhookConfig {
  url: string
  /** Identifier for this plugin slot. Plugins report results back using this id. */
  id?: string
  /** If set, this webhook fires only after the named plugin id has reported its result. */
  dependsOn?: string
  /** Per-job settings passed in every webhook payload. Plugins use these to override their base config. */
  settings?: Record<string, string>
}

export interface SchedulePhase {
  intervalMinutes: number
  /** TimeOnly as "HH:mm:ss" */
  windowStart: string
  /** TimeOnly as "HH:mm:ss" */
  windowEnd: string
  /** Full day names, e.g. ["Thursday"]. Empty = every day. */
  daysOfWeek: string[]
}

export interface WatchSchedule {
  phases: SchedulePhase[]
  stopOnSuccess: boolean
  /** TimeSpan string, e.g. "7.00:00:00" */
  resetAfter: string
}

export interface ScheduledJob {
  id: string
  name: string
  blueprintJson: string
  actionsJson: string
  cronExpression: string | null
  watchSchedule: WatchSchedule | null
  enabled: boolean
  createdAt: string
  updatedAt: string
  lastRunAt: string | null
  lastRunStatus: string | null   // 'running' | 'done' | 'error' | null
  webhooks: WebhookConfig[]
  runOptionsJson: string         // JSON-serialised RunOptions
}

export interface JobRun {
  id: string
  jobId: string
  startedAt: string
  completedAt: string | null
  status: string                 // 'running' | 'done' | 'error'
  error: string | null
  itemCount: number
  downloadsJson: string | null
}

export interface LiveRunState {
  jobId: string
  runId: string
  startedAt: string
  events: LiveRunEvent[]
  completedAt?: string
  status?: string
  error?: string
  itemCount?: number
  // follow-step progress keyed by stepId
  followProgress: Record<string, { total: number; completed: number; errors: number }>
}

export interface LiveRunEvent {
  event: string
  data: Record<string, unknown>
}

export interface CreateJobRequest {
  name: string
  blueprintJson: string
  actionsJson: string
  cronExpression: string | null
  watchSchedule: WatchSchedule | null
  enabled: boolean
  webhooks: WebhookConfig[]
  runOptionsJson: string
}

export function useJobsSignalR() {
  const [jobs, setJobs] = useState<ScheduledJob[]>([])
  const [liveRuns, setLiveRuns] = useState<Record<string, LiveRunState>>({})  // keyed by jobId
  const [connected, setConnected] = useState(false)
  const connRef = useRef<signalR.HubConnection | null>(null)

  // ── Fetch jobs from REST ─────────────────────────────────────────────────
  const refreshJobs = useCallback(async () => {
    try {
      const res = await fetch(`${API}/api/jobs`)
      if (res.ok) setJobs(await res.json())
    } catch { /* server not running yet */ }
  }, [])

  // ── SignalR connection ───────────────────────────────────────────────────
  useEffect(() => {
    const conn = new signalR.HubConnectionBuilder()
      .withUrl(`${API}/pipeline-hub`)
      .withAutomaticReconnect()
      .build()

    connRef.current = conn

    conn.on('jobsUpdated', (updatedJobs: ScheduledJob[]) => {
      setJobs(updatedJobs)
    })

    conn.on('jobRunStarted', ({ jobId, runId, startedAt }: { jobId: string; runId: string; startedAt: string }) => {
      setLiveRuns(prev => ({
        ...prev,
        [jobId]: { jobId, runId, startedAt, events: [], followProgress: {} },
      }))
      // Optimistically mark the job as running
      setJobs(prev => prev.map(j => j.id === jobId ? { ...j, lastRunStatus: 'running' } : j))
    })

    conn.on('jobRunEvent', ({ jobId, runId, event, data }: { jobId: string; runId: string; event: string; data: Record<string, unknown> }) => {
      setLiveRuns(prev => {
        const run = prev[jobId]
        if (!run || run.runId !== runId) return prev

        const next = { ...run, events: [...run.events, { event, data }] }

        if (event === 'follow-start') {
          next.followProgress = {
            ...run.followProgress,
            [data.stepId as string]: { total: data.total as number, completed: 0, errors: 0 },
          }
        }
        if (event === 'follow-item-done') {
          const sid = data.stepId as string
          const fp = run.followProgress[sid]
          if (fp) next.followProgress = { ...run.followProgress, [sid]: { ...fp, completed: data.completed as number } }
        }
        if (event === 'follow-item-error') {
          const sid = data.stepId as string
          const fp = run.followProgress[sid]
          if (fp) next.followProgress = { ...run.followProgress, [sid]: { ...fp, completed: data.completed as number, errors: fp.errors + 1 } }
        }
        return { ...prev, [jobId]: next }
      })
    })

    conn.on('jobRunCompleted', ({ jobId, runId, status, error, itemCount, completedAt }: {
      jobId: string; runId: string; status: string; error?: string; itemCount: number; completedAt: string
    }) => {
      setLiveRuns(prev => {
        const run = prev[jobId]
        if (!run || run.runId !== runId) return prev
        return { ...prev, [jobId]: { ...run, status, error, itemCount, completedAt } }
      })
      setJobs(prev => prev.map(j => j.id === jobId ? { ...j, lastRunStatus: status, lastRunAt: completedAt } : j))
    })

    conn.onreconnected(() => { setConnected(true); refreshJobs() })
    conn.onclose(() => setConnected(false))

    const start = async () => {
      try {
        await conn.start()
        setConnected(true)
        await refreshJobs()
      } catch { /* server may not be running */ }
    }
    start()

    return () => { conn.stop() }
  }, [refreshJobs])

  // ── CRUD helpers ─────────────────────────────────────────────────────────
  const createJob = useCallback(async (req: CreateJobRequest): Promise<ScheduledJob | null> => {
    const res = await fetch(`${API}/api/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
    })
    if (!res.ok) return null
    const job: ScheduledJob = await res.json()
    setJobs(prev => [job, ...prev])
    return job
  }, [])

  const updateJob = useCallback(async (id: string, req: Partial<CreateJobRequest>): Promise<ScheduledJob | null> => {
    const res = await fetch(`${API}/api/jobs/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
    })
    if (!res.ok) return null
    const job: ScheduledJob = await res.json()
    setJobs(prev => prev.map(j => j.id === id ? job : j))
    return job
  }, [])

  const deleteJob = useCallback(async (id: string) => {
    await fetch(`${API}/api/jobs/${id}`, { method: 'DELETE' })
    setJobs(prev => prev.filter(j => j.id !== id))
    setLiveRuns(prev => { const next = { ...prev }; delete next[id]; return next })
  }, [])

  const triggerJob = useCallback(async (id: string) => {
    await fetch(`${API}/api/jobs/${id}/run`, { method: 'POST' })
  }, [])

  const fetchRuns = useCallback(async (jobId: string): Promise<JobRun[]> => {
    const res = await fetch(`${API}/api/jobs/${jobId}/runs`)
    return res.ok ? res.json() : []
  }, [])

  return { jobs, liveRuns, connected, createJob, updateJob, deleteJob, triggerJob, fetchRuns, refreshJobs }
}
