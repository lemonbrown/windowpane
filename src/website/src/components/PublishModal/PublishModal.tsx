import { useState, useMemo } from 'react'
import { X, Upload, Tag, CheckCircle, Globe } from 'lucide-react'

const API = 'http://localhost:5001'

interface PublishModalProps {
  projectName: string
  blueprintJson: string
  onClose: () => void
}

function extractUrls(blueprintJson: string): string[] {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bp: any = JSON.parse(blueprintJson)
    return (bp.steps ?? [])
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .filter((s: any) => s.type === 'page' && s.url)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .map((s: any) => s.url as string)
  } catch {
    return []
  }
}

export function PublishModal({ projectName, blueprintJson, onClose }: PublishModalProps) {
  const [name, setName] = useState(projectName)
  const [description, setDescription] = useState('')
  const [tagsInput, setTagsInput] = useState('')
  const [author, setAuthor] = useState('')
  const [status, setStatus] = useState<'idle' | 'publishing' | 'done' | 'error'>('idle')
  const [error, setError] = useState('')
  const urls = useMemo(() => extractUrls(blueprintJson), [blueprintJson])

  const handlePublish = async () => {
    if (!name.trim()) return
    setStatus('publishing')
    setError('')
    const tags = tagsInput
      .split(',')
      .map(t => t.trim())
      .filter(Boolean)
    try {
      const res = await fetch(`${API}/api/shared-pipelines`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), description: description.trim(), tags, author: author.trim(), blueprintJson }),
      })
      if (!res.ok) throw new Error(await res.text())
      setStatus('done')
    } catch (e) {
      setError(String(e))
      setStatus('error')
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className="bg-surface-1 border border-border rounded-xl shadow-2xl w-full max-w-md mx-4">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-border">
          <div className="flex items-center gap-2">
            <Upload size={15} className="text-blue-400" />
            <span className="text-sm font-semibold text-gray-100">Publish Pipeline</span>
          </div>
          <button onClick={onClose} className="text-gray-600 hover:text-gray-300 transition-colors">
            <X size={15} />
          </button>
        </div>

        {status === 'done' ? (
          <div className="px-5 py-8 flex flex-col items-center gap-3 text-center">
            <CheckCircle size={36} className="text-green-400" />
            <p className="text-sm font-medium text-gray-200">Pipeline published!</p>
            <p className="text-xs text-gray-500">Others can now find and download it from Browse Community.</p>
            <button
              onClick={onClose}
              className="mt-2 px-4 py-1.5 rounded bg-surface-3 hover:bg-surface-4 text-xs text-gray-200 transition-colors"
            >
              Close
            </button>
          </div>
        ) : (
          <div className="px-5 py-4 space-y-4">
            {/* Name */}
            <div className="flex flex-col gap-1">
              <label className="text-[10px] text-gray-600 uppercase tracking-wider">Name</label>
              <input
                type="text"
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="My Pipeline"
                className="bg-surface-3 border border-border rounded px-2.5 py-1.5 text-sm text-gray-200 placeholder-gray-700 outline-none focus:border-blue-600/60"
              />
            </div>

            {/* Scraped URLs */}
            {urls.length > 0 && (
              <div className="flex flex-col gap-1">
                <label className="text-[10px] text-gray-600 uppercase tracking-wider flex items-center gap-1">
                  <Globe size={9} /> Scrapes
                </label>
                <div className="flex flex-col gap-1">
                  {urls.map(url => (
                    <div key={url} className="flex items-center gap-1.5 bg-surface-3 border border-border rounded px-2.5 py-1.5">
                      <Globe size={10} className="text-gray-600 shrink-0" />
                      <span className="text-xs font-mono text-gray-400 truncate">{url}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Description */}
            <div className="flex flex-col gap-1">
              <label className="text-[10px] text-gray-600 uppercase tracking-wider">Description</label>
              <textarea
                value={description}
                onChange={e => setDescription(e.target.value)}
                placeholder="What does this pipeline scrape?"
                rows={3}
                className="bg-surface-3 border border-border rounded px-2.5 py-1.5 text-sm text-gray-200 placeholder-gray-700 outline-none focus:border-blue-600/60 resize-none"
              />
            </div>

            {/* Tags */}
            <div className="flex flex-col gap-1">
              <label className="text-[10px] text-gray-600 uppercase tracking-wider flex items-center gap-1">
                <Tag size={9} /> Tags <span className="normal-case text-gray-700">(comma-separated)</span>
              </label>
              <input
                type="text"
                value={tagsInput}
                onChange={e => setTagsInput(e.target.value)}
                placeholder="manga, chapters, one-piece"
                className="bg-surface-3 border border-border rounded px-2.5 py-1.5 text-sm text-gray-200 placeholder-gray-700 outline-none focus:border-blue-600/60"
              />
            </div>

            {/* Author */}
            <div className="flex flex-col gap-1">
              <label className="text-[10px] text-gray-600 uppercase tracking-wider">Author <span className="normal-case text-gray-700">(optional)</span></label>
              <input
                type="text"
                value={author}
                onChange={e => setAuthor(e.target.value)}
                placeholder="anonymous"
                className="bg-surface-3 border border-border rounded px-2.5 py-1.5 text-sm text-gray-200 placeholder-gray-700 outline-none focus:border-blue-600/60"
              />
            </div>

            {status === 'error' && (
              <p className="text-xs text-red-400 bg-red-950/30 border border-red-800/40 rounded px-2.5 py-1.5">{error}</p>
            )}

            {/* Actions */}
            <div className="flex justify-end gap-2 pt-1">
              <button
                onClick={onClose}
                className="px-3 py-1.5 rounded text-xs text-gray-400 hover:text-gray-200 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handlePublish}
                disabled={!name.trim() || status === 'publishing'}
                className="flex items-center gap-1.5 px-4 py-1.5 rounded bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed text-xs font-medium text-white transition-colors"
              >
                <Upload size={11} />
                {status === 'publishing' ? 'Publishing…' : 'Publish'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
