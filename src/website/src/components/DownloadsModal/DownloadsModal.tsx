import { useState, useEffect } from 'react'
import { X, FolderOpen, Loader2, RefreshCw, Zap } from 'lucide-react'

const API = 'http://localhost:5001'

interface DownloadRun {
  id: string
  source: string   // job name or 'Manual'
  startedAt: string
  files: string[]
}

function fmtDate(iso: string) {
  return new Date(iso).toLocaleString()
}

function groupByFolder(files: string[]): Record<string, string[]> {
  return files.reduce<Record<string, string[]>>((acc, p) => {
    const lastSlash = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'))
    const folder = lastSlash >= 0 ? p.slice(0, lastSlash + 1) : ''
    const name = lastSlash >= 0 ? p.slice(lastSlash + 1) : p
    ;(acc[folder] ??= []).push(name)
    return acc
  }, {})
}

interface SourceGroup {
  source: string
  runs: DownloadRun[]
  totalFiles: number
}

interface DownloadsModalProps {
  onClose: () => void
}

export function DownloadsModal({ onClose }: DownloadsModalProps) {
  const [runs, setRuns] = useState<DownloadRun[]>([])
  const [loading, setLoading] = useState(true)
  const [expandedRuns, setExpandedRuns] = useState<Set<string>>(new Set())
  const [expandedJobs, setExpandedJobs] = useState<Set<string>>(new Set())

  const load = async () => {
    setLoading(true)
    try {
      const res = await fetch(`${API}/api/downloads`)
      if (res.ok) {
        const data: DownloadRun[] = await res.json()
        setRuns(data)
        // Auto-expand all sources on first load
        setExpandedJobs(new Set(data.map(r => r.source)))
      }
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  // Group runs by source (job name or 'Manual')
  const jobGroups: SourceGroup[] = []
  const seen = new Map<string, SourceGroup>()
  for (const run of runs) {
    let g = seen.get(run.source)
    if (!g) {
      g = { source: run.source, runs: [], totalFiles: 0 }
      jobGroups.push(g)
      seen.set(run.source, g)
    }
    g.runs.push(run)
    g.totalFiles += run.files.length
  }

  const totalFiles = runs.reduce((s, r) => s + r.files.length, 0)

  const toggleRun = (runId: string) =>
    setExpandedRuns(prev => {
      const next = new Set(prev)
      next.has(runId) ? next.delete(runId) : next.add(runId)
      return next
    })

  const toggleJob = (jobId: string) =>
    setExpandedJobs(prev => {
      const next = new Set(prev)
      next.has(jobId) ? next.delete(jobId) : next.add(jobId)
      return next
    })

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-6"
      onClick={e => { if (e.target === e.currentTarget) onClose() }}
    >
      <div className="bg-surface-1 border border-border rounded-lg flex flex-col w-full max-w-2xl" style={{ maxHeight: '88vh' }}>

        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-border shrink-0">
          <div className="flex items-center gap-2">
            <FolderOpen size={14} className="text-amber-400" />
            <span className="text-sm font-medium text-gray-200">Downloaded Files</span>
            {!loading && totalFiles > 0 && (
              <span className="text-xs text-gray-600">— {totalFiles} file{totalFiles !== 1 ? 's' : ''} across {runs.length} run{runs.length !== 1 ? 's' : ''}</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={load}
              disabled={loading}
              className="flex items-center gap-1 px-2 py-1 text-xs text-gray-500 hover:text-gray-300 transition-colors disabled:opacity-40"
              title="Refresh"
            >
              <RefreshCw size={11} className={loading ? 'animate-spin' : ''} />
            </button>
            <button onClick={onClose} className="text-gray-500 hover:text-gray-300 transition-colors">
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto min-h-0 p-4">
          {loading ? (
            <div className="flex items-center justify-center h-48 gap-2 text-gray-600">
              <Loader2 size={16} className="animate-spin" />
              <span className="text-sm">Loading…</span>
            </div>
          ) : jobGroups.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-48 gap-3 text-gray-700">
              <FolderOpen size={28} />
              <p className="text-sm text-gray-600">No downloads recorded yet</p>
              <p className="text-xs text-center text-gray-700 max-w-xs">
                Downloads are tracked when a pipeline with a <span className="font-mono text-gray-600">downloadImages</span> action runs as a scheduled job.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {jobGroups.map(group => (
                <div key={group.source} className="rounded border border-border overflow-hidden">
                  {/* Source header */}
                  <button
                    onClick={() => toggleJob(group.source)}
                    className="w-full flex items-center gap-2 px-3 py-2 bg-surface-2/60 hover:bg-surface-2 transition-colors text-left"
                  >
                    <Zap size={11} className="text-amber-400 shrink-0" />
                    <span className="text-xs font-medium text-gray-200 flex-1">{group.source}</span>
                    <span className="text-[10px] text-gray-600">{group.totalFiles} files · {group.runs.length} run{group.runs.length !== 1 ? 's' : ''}</span>
                    <span className="text-gray-700 text-xs">{expandedJobs.has(group.source) ? '▾' : '▸'}</span>
                  </button>

                  {/* Runs */}
                  {expandedJobs.has(group.source) && (
                    <div className="divide-y divide-border/50">
                      {group.runs.map(run => {
                        const isExpanded = expandedRuns.has(run.id)
                        const byFolder = groupByFolder(run.files)
                        return (
                          <div key={run.id}>
                            {/* Run row */}
                            <button
                              onClick={() => toggleRun(run.id)}
                              className="w-full flex items-center gap-2 px-4 py-1.5 hover:bg-surface-2/40 transition-colors text-left"
                            >
                              <FolderOpen size={10} className="text-amber-500/60 shrink-0" />
                              <span className="text-[11px] font-mono text-gray-500 flex-1">{fmtDate(run.startedAt)}</span>
                              <span className="text-[10px] text-gray-700">{run.files.length} file{run.files.length !== 1 ? 's' : ''}</span>
                              <span className="text-gray-700 text-[10px] ml-1">{isExpanded ? '▾' : '▸'}</span>
                            </button>

                            {/* File list */}
                            {isExpanded && (
                              <div className="px-4 pb-3 pt-1 space-y-2.5 bg-surface-0/30">
                                {Object.entries(byFolder).map(([folder, names]) => (
                                  <div key={folder}>
                                    <div className="flex items-center gap-1.5 mb-1">
                                      <FolderOpen size={9} className="text-amber-500 shrink-0" />
                                      <span className="text-[10px] font-mono text-gray-600 break-all">{folder || '(root)'}</span>
                                      <span className="text-[10px] text-gray-700 shrink-0">{names.length}</span>
                                    </div>
                                    <div className="rounded border border-border/60 bg-surface-2/30 divide-y divide-border/30 ml-3.5">
                                      {names.map((name, i) => (
                                        <div key={i} className="px-2.5 py-1">
                                          <span className="text-xs font-mono text-gray-300">{name}</span>
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
