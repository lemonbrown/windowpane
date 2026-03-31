import { Globe, MousePointer2, Eye, Play, Download, Link2, GitBranch, Zap, FolderOpen, FileJson } from 'lucide-react'
import { PickMode, StepType } from '../../types'

interface URLBarProps {
  url: string
  loadedUrl: string
  stepType: StepType
  stepLabel: string
  pickMode: PickMode
  fieldCount: number
  isExtracting: boolean
  pipelineStepCount: number
  isManualJson: boolean
  onUrlChange: (url: string) => void
  onLoad: () => void
  onPickModeChange: (mode: PickMode) => void
  onTestExtract: () => void
  onExport: () => void
  onRunPipeline: () => void
  onOpenJobs: () => void
  onOpenDownloads: () => void
  onOpenJsonEditor: () => void
}

export function URLBar({
  url,
  loadedUrl,
  stepType,
  stepLabel,
  pickMode,
  fieldCount,
  isExtracting,
  pipelineStepCount,
  isManualJson,
  onUrlChange,
  onLoad,
  onPickModeChange,
  onTestExtract,
  onExport,
  onRunPipeline,
  onOpenJobs,
  onOpenDownloads,
  onOpenJsonEditor,
}: URLBarProps) {
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') onLoad()
  }

  return (
    <div className="flex items-center gap-2 px-3 py-2 bg-surface-1 border-b border-border shrink-0">
      {/* Step type indicator */}
      <div className="flex items-center gap-1.5 shrink-0">
        {stepType === 'page'
          ? <Globe size={13} className="text-blue-400" />
          : <Link2 size={13} className="text-purple-400" />}
        <span className="text-xs text-gray-500 font-medium truncate max-w-[100px]">{stepLabel}</span>
      </div>

      <div className="w-px h-4 bg-border" />

      {/* URL input — for page steps: the actual URL; for follow steps: sample URL */}
      <div className="flex flex-1 items-center gap-1.5 bg-surface-3 border border-border rounded px-2 py-1 min-w-0">
        <input
          type="text"
          value={url}
          onChange={e => onUrlChange(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={
            stepType === 'follow'
              ? 'Sample URL for preview (e.g. one chapter page)…'
              : 'https://…'
          }
          className="flex-1 bg-transparent text-gray-200 placeholder-gray-600 outline-none text-xs font-mono min-w-0"
        />
        {url && (
          <button onClick={() => onUrlChange('')} className="text-gray-600 hover:text-gray-400 text-xs shrink-0">×</button>
        )}
      </div>

      <button
        onClick={onLoad}
        disabled={!url.trim()}
        className="px-3 py-1 text-xs font-medium bg-blue-600 hover:bg-blue-500 disabled:bg-surface-3 disabled:text-gray-600 text-white rounded transition-colors shrink-0"
      >
        Load
      </button>

      <div className="w-px h-5 bg-border" />

      {/* Pick mode toggle — only shown when a page is loaded */}
      {loadedUrl && (
        <div className="flex items-center rounded border border-border overflow-hidden shrink-0">
          <button
            onClick={() => onPickModeChange('pick')}
            className={`flex items-center gap-1 px-2 py-1 text-xs transition-colors ${pickMode === 'pick' ? 'bg-blue-600 text-white' : 'bg-surface-2 text-gray-400 hover:text-gray-200'}`}
            title="Click elements to select"
          >
            <MousePointer2 size={11} />
            Pick
          </button>
          <button
            onClick={() => onPickModeChange('browse')}
            className={`flex items-center gap-1 px-2 py-1 text-xs transition-colors ${pickMode === 'browse' ? 'bg-surface-4 text-white' : 'bg-surface-2 text-gray-400 hover:text-gray-200'}`}
            title="Browse freely"
          >
            <Eye size={11} />
            Browse
          </button>
        </div>
      )}

      <div className="w-px h-5 bg-border" />

      <button
        onClick={onTestExtract}
        disabled={!loadedUrl || fieldCount === 0 || isExtracting}
        className="flex items-center gap-1.5 px-3 py-1 text-xs font-medium bg-emerald-700 hover:bg-emerald-600 disabled:bg-surface-3 disabled:text-gray-600 text-white rounded transition-colors shrink-0"
      >
        <Play size={11} />
        {isExtracting ? 'Running…' : 'Run'}
        {fieldCount > 0 && !isExtracting && (
          <span className="bg-emerald-900/60 text-emerald-300 rounded px-1 text-xs">{fieldCount}</span>
        )}
      </button>

      {pipelineStepCount > 0 && (
        <>
          <button
            onClick={onOpenJsonEditor}
            className={`flex items-center gap-1 px-2 py-1 text-xs border rounded transition-colors shrink-0 ${isManualJson ? 'text-amber-400 border-amber-700/50 hover:text-amber-300' : 'text-gray-400 border-border hover:text-gray-200'}`}
            title={isManualJson ? 'Manual JSON active — click to edit' : 'Edit pipeline JSON'}
          >
            <FileJson size={11} />
            {isManualJson && <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" />}
          </button>

          <button
            onClick={onExport}
            className="flex items-center gap-1 px-2 py-1 text-xs text-gray-400 hover:text-gray-200 transition-colors shrink-0"
            title="Export full pipeline as JSON"
          >
            <Download size={11} />
          </button>

          <button
            onClick={onRunPipeline}
            className="flex items-center gap-1.5 px-3 py-1 text-xs font-medium bg-purple-700 hover:bg-purple-600 text-white rounded transition-colors shrink-0"
            title="Run the full pipeline"
          >
            <GitBranch size={11} />
            Run All
          </button>
        </>
      )}

      <div className="w-px h-5 bg-border" />

      <button
        onClick={onOpenJobs}
        className="flex items-center gap-1.5 px-2.5 py-1 text-xs text-amber-500/80 hover:text-amber-400 border border-amber-800/30 hover:border-amber-700/50 rounded transition-colors shrink-0"
        title="Scheduled jobs"
      >
        <Zap size={11} />
        Jobs
      </button>

      <button
        onClick={onOpenDownloads}
        className="flex items-center gap-1.5 px-2.5 py-1 text-xs text-amber-600/70 hover:text-amber-500 border border-amber-900/30 hover:border-amber-800/50 rounded transition-colors shrink-0"
        title="View downloaded files"
      >
        <FolderOpen size={11} />
        Downloads
      </button>
    </div>
  )
}
