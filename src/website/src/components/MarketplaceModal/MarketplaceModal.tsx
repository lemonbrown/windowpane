import { useState, useEffect, useCallback } from 'react'
import { X, Search, Download, Tag, User, Calendar, PackageOpen, Trash2, ThumbsUp, ThumbsDown, Clock } from 'lucide-react'
import { SharedPipeline } from '../../types'

const API = 'http://localhost:5001'

// Stable random token per browser — identifies this voter across sessions
function getVoterToken(): string {
  const key = 'windowpane_voter_token'
  let token = localStorage.getItem(key)
  if (!token) {
    token = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2)
    localStorage.setItem(key, token)
  }
  return token
}

// Persist the user's votes so buttons reflect their current choice after reload
function loadLocalVotes(): Record<string, 1 | -1> {
  try { return JSON.parse(localStorage.getItem('windowpane_pipeline_votes') ?? '{}') } catch { return {} }
}
function saveLocalVotes(votes: Record<string, 1 | -1>) {
  localStorage.setItem('windowpane_pipeline_votes', JSON.stringify(votes))
}

interface MarketplaceModalProps {
  onImport: (name: string, blueprintJson: string) => void
  onClose: () => void
}

export function MarketplaceModal({ onImport, onClose }: MarketplaceModalProps) {
  const [pipelines, setPipelines] = useState<SharedPipeline[]>([])
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [expanded, setExpanded] = useState<string | null>(null)
  const [importing, setImporting] = useState<string | null>(null)
  const [imported, setImported] = useState<Set<string>>(new Set())
  const [deleting, setDeleting] = useState<string | null>(null)
  const [voting, setVoting] = useState<string | null>(null)
  const [localVotes, setLocalVotes] = useState<Record<string, 1 | -1>>(loadLocalVotes)

  const fetchPipelines = useCallback(async (q: string) => {
    setLoading(true)
    setError('')
    try {
      const url = new URL(`${API}/api/shared-pipelines`)
      if (q.trim()) url.searchParams.set('search', q.trim())
      const res = await fetch(url.toString())
      if (!res.ok) throw new Error(`Server error ${res.status}`)
      setPipelines(await res.json())
    } catch (e) {
      setError(String(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { fetchPipelines('') }, [fetchPipelines])

  useEffect(() => {
    const t = setTimeout(() => fetchPipelines(search), 300)
    return () => clearTimeout(t)
  }, [search, fetchPipelines])

  const handleVote = async (pipeline: SharedPipeline, direction: 1 | -1) => {
    const current = localVotes[pipeline.id]
    // Toggle off if clicking the same direction again
    const newVote: 0 | 1 | -1 = current === direction ? 0 : direction
    setVoting(pipeline.id)
    try {
      const res = await fetch(`${API}/api/shared-pipelines/${pipeline.id}/vote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ vote: newVote, voterToken: getVoterToken() }),
      })
      if (!res.ok) throw new Error()
      const updated: SharedPipeline = await res.json()
      setPipelines(prev => prev.map(p => p.id === pipeline.id ? updated : p))
      const next = { ...localVotes }
      if (newVote === 0) delete next[pipeline.id]
      else next[pipeline.id] = newVote as 1 | -1
      setLocalVotes(next)
      saveLocalVotes(next)
    } finally {
      setVoting(null)
    }
  }

  const handleImport = async (pipeline: SharedPipeline) => {
    setImporting(pipeline.id)
    try {
      const res = await fetch(`${API}/api/shared-pipelines/${pipeline.id}/download`, { method: 'POST' })
      if (!res.ok) throw new Error(`Server error ${res.status}`)
      const updated: SharedPipeline = await res.json()
      setPipelines(prev => prev.map(p => p.id === pipeline.id ? updated : p))
      onImport(pipeline.name, pipeline.blueprintJson)
      setImported(prev => new Set(prev).add(pipeline.id))
    } finally {
      setImporting(null)
    }
  }

  const handleDelete = async (pipeline: SharedPipeline) => {
    if (!confirm(`Delete "${pipeline.name}" from the shared marketplace?`)) return
    setDeleting(pipeline.id)
    try {
      await fetch(`${API}/api/shared-pipelines/${pipeline.id}`, { method: 'DELETE' })
      setPipelines(prev => prev.filter(p => p.id !== pipeline.id))
    } finally {
      setDeleting(null)
    }
  }

  const getStartUrl = (blueprintJson: string): string | null => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const bp: any = JSON.parse(blueprintJson)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return bp.steps?.find((s: any) => s.type === 'page' && s.url)?.url ?? null
    } catch { return null }
  }

  const formatDate = (iso: string) => {
    try {
      const d = new Date(iso)
      const days = Math.floor((Date.now() - d.getTime()) / 86_400_000)
      if (days === 0) return 'today'
      if (days === 1) return 'yesterday'
      if (days < 30) return `${days}d ago`
      if (days < 365) return `${Math.floor(days / 30)}mo ago`
      return `${Math.floor(days / 365)}y ago`
    } catch { return iso }
  }

  const scoreColor = (score: number) => {
    if (score > 1) return 'text-green-400'
    if (score < -0.5) return 'text-red-400'
    return 'text-gray-500'
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className="bg-surface-1 border border-border rounded-xl shadow-2xl flex flex-col w-full max-w-2xl mx-4" style={{ maxHeight: '85vh' }}>
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-border shrink-0">
          <div className="flex items-center gap-2">
            <PackageOpen size={15} className="text-purple-400" />
            <span className="text-sm font-semibold text-gray-100">Browse Community Pipelines</span>
          </div>
          <button onClick={onClose} className="text-gray-600 hover:text-gray-300 transition-colors">
            <X size={15} />
          </button>
        </div>

        {/* Search */}
        <div className="px-5 py-3 border-b border-border shrink-0">
          <div className="flex items-center gap-2 bg-surface-3 border border-border rounded-lg px-3 py-1.5">
            <Search size={13} className="text-gray-600 shrink-0" />
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search by name, description, or tag…"
              className="flex-1 bg-transparent text-sm text-gray-200 placeholder-gray-700 outline-none"
              autoFocus
            />
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {loading ? (
            <div className="flex items-center justify-center py-16 text-gray-600 text-sm">Loading…</div>
          ) : error ? (
            <div className="flex flex-col items-center gap-2 py-16 text-center">
              <p className="text-sm text-red-400">{error}</p>
              <p className="text-xs text-gray-600">Make sure the Windowpane backend is running on port 5001.</p>
            </div>
          ) : pipelines.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-16 text-center text-gray-600">
              <PackageOpen size={32} className="text-gray-700" />
              <p className="text-sm">{search ? 'No pipelines match your search.' : 'No published pipelines yet.'}</p>
              <p className="text-xs text-gray-700">Be the first — publish a pipeline from the sidebar!</p>
            </div>
          ) : (
            <div className="space-y-2">
              {pipelines.map(pipeline => {
                const myVote = localVotes[pipeline.id] ?? null
                const isVoting = voting === pipeline.id
                const startUrl = getStartUrl(pipeline.blueprintJson)

                return (
                  <div key={pipeline.id} className="border border-border rounded-lg bg-surface-2 hover:border-border-light transition-colors">
                    <div className="flex items-start gap-3 px-4 py-3">
                      {/* Vote column */}
                      <div className="flex flex-col items-center gap-1 pt-0.5 shrink-0">
                        <button
                          onClick={() => handleVote(pipeline, 1)}
                          disabled={isVoting}
                          title="Works well"
                          className={`p-1 rounded transition-colors disabled:opacity-40 ${myVote === 1 ? 'text-green-400 bg-green-900/30' : 'text-gray-700 hover:text-green-400 hover:bg-green-900/20'}`}
                        >
                          <ThumbsUp size={13} />
                        </button>
                        <span className={`text-[11px] font-mono font-medium ${scoreColor(pipeline.score)}`} title={`Decayed score: ${pipeline.score}`}>
                          {pipeline.score >= 0 ? '+' : ''}{pipeline.score.toFixed(1)}
                        </span>
                        <button
                          onClick={() => handleVote(pipeline, -1)}
                          disabled={isVoting}
                          title="Broken or outdated"
                          className={`p-1 rounded transition-colors disabled:opacity-40 ${myVote === -1 ? 'text-red-400 bg-red-900/30' : 'text-gray-700 hover:text-red-400 hover:bg-red-900/20'}`}
                        >
                          <ThumbsDown size={13} />
                        </button>
                      </div>

                      {/* Card body */}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 mb-0.5">
                          <span className="text-sm font-medium text-gray-100 truncate">{pipeline.name}</span>
                          {imported.has(pipeline.id) && (
                            <span className="text-[10px] px-1.5 py-0 rounded-full bg-green-900/40 text-green-400 border border-green-800/40 shrink-0">added</span>
                          )}
                        </div>

                        {pipeline.description && (
                          <p className="text-xs text-gray-500 line-clamp-2 mb-1">{pipeline.description}</p>
                        )}

                        {startUrl && (
                          <p className="text-[11px] font-mono text-gray-600 truncate mb-1" title={startUrl}>{startUrl}</p>
                        )}

                        <div className="flex flex-wrap items-center gap-3 text-[10px] text-gray-600">
                          <span className="flex items-center gap-1">
                            <User size={9} /> {pipeline.author}
                          </span>
                          <span className="flex items-center gap-1">
                            <Calendar size={9} /> published {formatDate(pipeline.publishedAt)}
                          </span>
                          <span className="flex items-center gap-1" title="Last time someone voted — acts as a 'last verified' signal">
                            <Clock size={9} /> verified {formatDate(pipeline.updatedAt)}
                          </span>
                          <span className="flex items-center gap-1">
                            <Download size={9} /> {pipeline.downloads}
                          </span>
                          <span className="flex items-center gap-1 text-green-600/70">
                            <ThumbsUp size={9} /> {pipeline.upvotes}
                          </span>
                          <span className="flex items-center gap-1 text-red-600/70">
                            <ThumbsDown size={9} /> {pipeline.downvotes}
                          </span>
                        </div>

                        {pipeline.tags.length > 0 && (
                          <div className="flex flex-wrap gap-1 mt-1.5">
                            {pipeline.tags.map(t => (
                              <span key={t} className="flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded bg-surface-4 text-gray-500 border border-border">
                                <Tag size={8} />{t}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Actions */}
                      <div className="flex flex-col items-end gap-2 shrink-0">
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => handleImport(pipeline)}
                            disabled={importing === pipeline.id}
                            className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-purple-700 hover:bg-purple-600 disabled:opacity-50 disabled:cursor-not-allowed text-xs font-medium text-white transition-colors"
                          >
                            <Download size={11} />
                            {importing === pipeline.id ? 'Adding…' : 'Add to Projects'}
                          </button>
                          <button
                            onClick={() => handleDelete(pipeline)}
                            disabled={deleting === pipeline.id}
                            className="p-1.5 rounded text-gray-700 hover:text-red-400 hover:bg-red-950/30 disabled:opacity-50 transition-colors"
                            title="Delete this published pipeline"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                        <button
                          onClick={() => setExpanded(expanded === pipeline.id ? null : pipeline.id)}
                          className="text-[10px] text-gray-600 hover:text-gray-400 transition-colors"
                        >
                          {expanded === pipeline.id ? 'hide blueprint' : 'view blueprint'}
                        </button>
                      </div>
                    </div>

                    {expanded === pipeline.id && (
                      <div className="border-t border-border px-4 py-3">
                        <pre className="text-[10px] text-gray-500 font-mono overflow-x-auto whitespace-pre-wrap break-all leading-relaxed max-h-48">
                          {(() => {
                            try { return JSON.stringify(JSON.parse(pipeline.blueprintJson), null, 2) }
                            catch { return pipeline.blueprintJson }
                          })()}
                        </pre>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-border shrink-0 flex items-center justify-between">
          <span className="text-xs text-gray-700">
            {!loading && !error && `${pipelines.length} pipeline${pipelines.length !== 1 ? 's' : ''}`}
            <span className="ml-2 text-gray-800 italic">Score decays over 30 days — vote to verify a pipeline still works</span>
          </span>
          <button onClick={onClose} className="px-3 py-1.5 rounded text-xs text-gray-400 hover:text-gray-200 transition-colors">
            Close
          </button>
        </div>
      </div>
    </div>
  )
}
