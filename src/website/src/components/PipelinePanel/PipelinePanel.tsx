import { useState, useMemo } from 'react'
import { Globe, Link2, Plus, Trash2, ChevronDown, ExternalLink, List, Download, Zap, Upload, PackageOpen, RotateCcw } from 'lucide-react'
import { PipelineStep, Field, ListField, ActionStep, WorkflowGroup } from '../../types'
import { RegisteredPlugin } from '../../hooks/usePlugins'

// Returns followable list fields from a step
function getFollowableFields(step: PipelineStep) {
  return step.fields
    .filter((f: Field) => f.isList)
    .flatMap((f: Field) => {
      // Flat list: no sub-fields, but directly extracts href/src attribute
      if ((!f.listFields || f.listFields.length === 0) &&
          f.extractType === 'attr' && (f.attribute === 'href' || f.attribute === 'src')) {
        return [{ field: f, urlField: { id: `${f.id}_attr`, name: f.attribute } as ListField }]
      }
      return (f.listFields || [])
        .filter(lf =>
          lf.name === 'url' || lf.name === 'href' || lf.name === 'link' ||
          (lf.extractType === 'attr' && (lf.attribute === 'href' || lf.attribute === 'src'))
        )
        .map(lf => ({ field: f, urlField: lf }))
    })
}

// Check if a follow step already exists for this source step
function hasFollowStep(steps: PipelineStep[], stepId: string) {
  return steps.some(s => s.type === 'follow' && s.sourceStepId === stepId)
}

function ConfigSelect({ label, value, onChange, options }: {
  label: string
  value: string
  onChange: (v: string) => void
  options: { value: string; label: string }[]
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[10px] text-gray-600 uppercase tracking-wider">{label}</span>
      <select
        value={value}
        onChange={e => { e.stopPropagation(); onChange(e.target.value) }}
        onClick={e => e.stopPropagation()}
        className="bg-surface-4 border border-border rounded px-1.5 py-0.5 text-xs text-gray-200 outline-none focus:border-amber-700/60 w-full cursor-pointer"
      >
        {options.map(o => (
          <option key={o.value} value={o.value} className="bg-surface-2 text-gray-200">{o.label}</option>
        ))}
      </select>
    </div>
  )
}

function ConfigInput({ label, value, onChange, placeholder, list, hint, badge, onBadgeClick }: {
  label: string
  value: string
  onChange: (v: string) => void
  placeholder?: string
  list?: string[]
  hint?: string
  badge?: string
  onBadgeClick?: () => void
}) {
  const listId = list ? `dl_${label.replace(/\s+/g, '_')}` : undefined
  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex items-center gap-1.5">
        <span className="text-[10px] text-gray-600 uppercase tracking-wider">{label}</span>
        {badge && (
          <button
            onClick={e => { e.stopPropagation(); onBadgeClick?.() }}
            className="text-[10px] px-1 py-0 rounded bg-amber-900/40 text-amber-400 hover:bg-amber-800/50 transition-colors leading-4"
          >
            {badge}
          </button>
        )}
      </div>
      <input
        type="text"
        value={value}
        onChange={e => onChange(e.target.value)}
        onClick={e => e.stopPropagation()}
        placeholder={placeholder}
        list={listId}
        className="bg-surface-4 border border-border rounded px-1.5 py-0.5 text-xs text-gray-200 placeholder-gray-700 outline-none focus:border-amber-700/60 w-full"
      />
      {listId && list && (
        <datalist id={listId}>
          {list.map(opt => <option key={opt} value={opt} />)}
        </datalist>
      )}
      {hint && <span className="text-[10px] text-amber-600/70 italic">{hint}</span>}
    </div>
  )
}

function ActionCard({ action, onRemove, onUpdate, steps, storagePlugins }: {
  action: ActionStep
  onRemove: () => void
  onUpdate: (updates: Partial<ActionStep>) => void
  steps: PipelineStep[]
  storagePlugins: RegisteredPlugin[]
}) {
  const [expanded, setExpanded] = useState(false)

  const listFieldNames = useMemo(
    () => steps.flatMap(s => s.fields.filter(f => f.isList).map(f => f.name)),
    [steps]
  )

  const scalarFieldNames = useMemo(
    () => steps.flatMap(s => s.fields.filter(f => !f.isList).map(f => f.name)),
    [steps]
  )

  // Look up the selected sourceField in the pipeline to infer urlField
  const matchedField = useMemo(
    () => steps.flatMap(s => s.fields).find(f => f.isList && f.name === action.sourceField),
    [steps, action.sourceField]
  )

  const fieldInfo = useMemo(() => {
    if (!matchedField) return null
    const subFields = matchedField.listFields ?? []
    if (subFields.length === 0) {
      // No explicit sub-fields — the backend still wraps each item as { [attribute]: value }
      // e.g. extract: attr, attribute: src → [{ "src": "https://..." }]
      if (matchedField.extractType === 'attr' && matchedField.attribute) {
        return { subFieldNames: [matchedField.attribute], suggested: matchedField.attribute }
      }
      // text extraction produces flat strings
      return { subFieldNames: [], suggested: '' }
    }
    // Explicit sub-fields — find the most URL-like one
    const urlLike = subFields.find(lf =>
      lf.extractType === 'attr' && (lf.attribute === 'href' || lf.attribute === 'src')
    ) ?? subFields[0]
    return { subFieldNames: subFields.map(lf => lf.name), suggested: urlLike.name }
  }, [matchedField])

  const urlFieldHint = fieldInfo
    ? fieldInfo.subFieldNames.length > 0
      ? `detected key: ${fieldInfo.subFieldNames.join(', ')}`
      : 'text extraction — items are plain strings, leave blank'
    : undefined

  const urlFieldBadge = fieldInfo && fieldInfo.suggested !== action.urlField
    ? fieldInfo.suggested === ''
      ? '↩ clear'
      : `↳ use "${fieldInfo.suggested}"`
    : undefined

  const handleSourceFieldChange = (v: string) => {
    onUpdate({ sourceField: v })
  }

  const applyUrlFieldSuggestion = () => {
    if (fieldInfo) onUpdate({ urlField: fieldInfo.suggested })
  }

  return (
    <div className={`rounded-lg border transition-colors ${expanded ? 'border-amber-700/40 bg-amber-950/25' : 'border-amber-800/25 bg-amber-950/15 hover:border-amber-700/35'}`}>
      <div
        className="flex items-center gap-1.5 px-2.5 py-2 cursor-pointer select-none"
        onClick={() => setExpanded(e => !e)}
      >
        <Download size={11} className="text-amber-400 shrink-0" />
        <span className="flex-1 text-xs font-medium text-gray-200 truncate">{action.label}</span>
        <span className="text-[10px] text-amber-600/80 font-mono shrink-0">downloadImages</span>
        <button
          onClick={e => { e.stopPropagation(); onRemove() }}
          className="text-gray-700 hover:text-red-400 transition-colors shrink-0 ml-1"
        >
          <Trash2 size={10} />
        </button>
        <ChevronDown size={10} className={`text-gray-600 transition-transform shrink-0 ${expanded ? 'rotate-180' : ''}`} />
      </div>

      {expanded && (
        <div className="px-2.5 pb-2.5 space-y-2 border-t border-amber-900/30 pt-2" onClick={e => e.stopPropagation()}>
          <ConfigInput
            label="Label"
            value={action.label}
            onChange={v => onUpdate({ label: v })}
            placeholder="Download Images"
          />
          <ConfigInput
            label="Source field"
            value={action.sourceField}
            onChange={handleSourceFieldChange}
            placeholder="e.g. pages"
            list={listFieldNames}
          />
          <ConfigInput
            label="URL sub-field"
            value={action.urlField}
            onChange={v => onUpdate({ urlField: v })}
            placeholder="blank = flat list of URLs"
            list={fieldInfo?.subFieldNames}
            hint={urlFieldHint}
            badge={urlFieldBadge}
            onBadgeClick={applyUrlFieldSuggestion}
          />
          <ConfigInput
            label="Output field"
            value={action.outputField}
            onChange={v => onUpdate({ outputField: v })}
            placeholder="localPaths"
          />
          <ConfigInput
            label="Save directory"
            value={action.downloadPath}
            onChange={v => onUpdate({ downloadPath: v })}
            placeholder="downloads"
          />
          <ConfigInput
            label="Folder template"
            value={action.folderTemplate ?? ''}
            onChange={v => onUpdate({ folderTemplate: v })}
            placeholder="e.g. {seriesName}/{chapterNumber}"
            hint={scalarFieldNames.length > 0 ? `available fields: ${scalarFieldNames.join(', ')}` : 'extract scalar fields to use as tokens'}
          />
          <ConfigSelect
            label="File naming"
            value={action.fileNameMode ?? 'url'}
            onChange={v => onUpdate({ fileNameMode: v as 'url' | 'sequential' })}
            options={[
              { value: 'url', label: 'From URL (default)' },
              { value: 'sequential', label: 'Sequential (1, 2, 3…)' },
            ]}
          />
          {(action.fileNameMode ?? 'url') === 'sequential' && (
            <ConfigInput
              label="Zero padding"
              value={String(action.fileNamePadding ?? 3)}
              onChange={v => onUpdate({ fileNamePadding: parseInt(v) || 0 })}
              placeholder="3"
              hint="digits to pad — 3 → 001, 002…  0 = no padding"
            />
          )}

          {/* ── Storage upload ─────────────────────────────────────────── */}
          <div className="border-t border-amber-900/20 pt-2 space-y-2">
            <div className="flex flex-col gap-0.5">
              <span className="text-[10px] text-gray-600 uppercase tracking-wider">Upload to storage plugin</span>
              <select
                value={action.uploadPlugin ?? ''}
                onChange={e => { e.stopPropagation(); onUpdate({ uploadPlugin: e.target.value || undefined }) }}
                onClick={e => e.stopPropagation()}
                className="bg-surface-4 border border-border rounded px-1.5 py-0.5 text-xs text-gray-200 outline-none focus:border-amber-700/60 w-full cursor-pointer"
              >
                <option value="" className="bg-surface-2 text-gray-500">None</option>
                {storagePlugins.map(p => (
                  <option key={p.id} value={p.baseUrl} className="bg-surface-2 text-gray-200">
                    {p.name}
                  </option>
                ))}
              </select>
              {storagePlugins.length === 0 && (
                <span className="text-[10px] text-gray-700 italic">No storage plugins registered — install and start a storage plugin to enable uploads</span>
              )}
            </div>

            {action.uploadPlugin && (() => {
              const selectedPlugin = storagePlugins.find(p => p.baseUrl === action.uploadPlugin);
              const isImageChest = selectedPlugin?.name.toLowerCase().includes('imagechest');
              const pathLabel = isImageChest ? "Album path template" : "Blob path template";
              const pathHint = isImageChest 
                ? "folder prefix for album title" 
                : "folder prefix in blob container";

              return (
                <>
                  <ConfigInput
                    label={pathLabel}
                    value={action.blobPathTemplate ?? ''}
                    onChange={v => onUpdate({ blobPathTemplate: v || undefined })}
                    placeholder="e.g. {title}"
                    hint={`${pathHint} — available fields: ${
                      steps.flatMap(s => s.fields.filter(f => !f.isList).map(f => f.name)).join(', ') || 'none yet'
                    }`}
                  />
                  <div className="flex items-center gap-2">
                    <input
                      id={`dau-${action.id}`}
                      type="checkbox"
                      checked={action.deleteAfterUpload ?? false}
                      onChange={e => { e.stopPropagation(); onUpdate({ deleteAfterUpload: e.target.checked || undefined }) }}
                      onClick={e => e.stopPropagation()}
                      className="accent-amber-500 cursor-pointer"
                    />
                    <label htmlFor={`dau-${action.id}`} className="text-xs text-gray-400 cursor-pointer select-none">
                      Delete local file after upload
                    </label>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      id={`cubari-${action.id}`}
                      type="checkbox"
                      checked={action.cubari ?? false}
                      onChange={e => { e.stopPropagation(); onUpdate({ cubari: e.target.checked || undefined }) }}
                      onClick={e => e.stopPropagation()}
                      className="accent-amber-500 cursor-pointer"
                    />
                    <label htmlFor={`cubari-${action.id}`} className="text-xs text-gray-400 cursor-pointer select-none">
                      Generate Cubari <span className="font-mono text-gray-600">index.json</span>
                    </label>
                  </div>
                  {action.cubari && (
                    <p className="text-[10px] text-amber-600/60 italic pl-4">
                      {isImageChest 
                        ? "After uploads complete, each chapter will have a direct Cubari URL pointing to its ImageChest album."
                        : `After uploads complete, generates/updates ${"{series}"}/index.json in the container.`
                      }
                      <br />
                      {isImageChest ? 'Album' : 'Blob'} path template must include at least one folder level (e.g. <span className="font-mono">{'{title}/{chapter}'}</span>).
                    </p>
                  )}
                </>
              );
            })()}
          </div>
        </div>
      )}
    </div>
  )
}

interface PipelinePanelProps {
  projects: { id: string, name: string, fromCommunity?: boolean }[]
  activeProjectId: string
  onAddProject: (name: string) => void
  onRemoveProject: (id: string) => void
  onRenameProject: (id: string, name: string) => void
  onSelectProject: (id: string) => void
  steps: PipelineStep[]
  activeStepId: string
  onSelectStep: (id: string) => void
  onAddPageStep: (workflowId?: string) => void
  onAddFollowStep: (sourceStepId: string, listField: string, urlField: string) => void
  onRemoveStep: (id: string) => void
  onUpdateStep: (id: string, updates: Partial<PipelineStep>) => void
  onAddWorkflow: (label: string) => void
  onRenameWorkflow: (workflowId: string, newLabel: string) => void
  onRemoveWorkflow: (workflowId: string) => void
  actions: ActionStep[]
  onAddAction: (actionType: ActionStep['actionType']) => void
  onRemoveAction: (id: string) => void
  onUpdateAction: (id: string, updates: Partial<ActionStep>) => void
  storagePlugins: RegisteredPlugin[]
  onPublish: () => void
  onBrowse: () => void
  seenCount: number
  onClearSeen: () => void
}

interface StepCardProps {
  step: PipelineStep
  index: number
  active: boolean
  sourceStep?: PipelineStep
  onSelect: () => void
  onRemove: () => void
  onUpdateUrl: (url: string) => void
  onUpdateLabel: (label: string) => void
  canRemove: boolean
}

function StepCard({ step, index, active, sourceStep, onSelect, onRemove, onUpdateUrl, onUpdateLabel, canRemove }: StepCardProps) {
  const [editingLabel, setEditingLabel] = useState(false)
  const [editingUrl, setEditingUrl] = useState(false)
  const [labelVal, setLabelVal] = useState(step.label)
  const [urlVal, setUrlVal] = useState(step.url)

  const listCount = step.fields.filter(f => f.isList).length
  const fieldCount = step.fields.length
  const hostname = step.url ? (() => { try { return new URL(step.url).hostname } catch { return step.url.slice(0, 20) } })() : null

  return (
    <div
      onClick={onSelect}
      className={`rounded-lg border cursor-pointer transition-all ${
        active
          ? 'bg-blue-600/15 border-blue-500/50 shadow-sm shadow-blue-900/20'
          : 'bg-surface-2 border-border hover:bg-surface-3 hover:border-border-light'
      }`}
    >
      <div className="px-2.5 pt-2 pb-1.5">
        {/* Header row */}
        <div className="flex items-center gap-1.5 mb-1">
          <span className={`text-xs font-mono shrink-0 ${active ? 'text-blue-400' : 'text-gray-600'}`}>
            {String(index + 1).padStart(2, '0')}
          </span>
          {step.type === 'page'
            ? <Globe size={11} className={active ? 'text-blue-400' : 'text-gray-500'} />
            : <Link2 size={11} className={active ? 'text-purple-400' : 'text-gray-500'} />
          }

          {/* Editable label */}
          {editingLabel ? (
            <input
              autoFocus
              value={labelVal}
              onChange={e => setLabelVal(e.target.value)}
              onBlur={() => { onUpdateLabel(labelVal); setEditingLabel(false) }}
              onKeyDown={e => { if (e.key === 'Enter') { onUpdateLabel(labelVal); setEditingLabel(false) } e.stopPropagation() }}
              onClick={e => e.stopPropagation()}
              className="flex-1 bg-surface-4 rounded px-1 py-0 text-xs text-white outline-none min-w-0"
            />
          ) : (
            <button
              onClick={e => { e.stopPropagation(); setEditingLabel(true); setLabelVal(step.label) }}
              className="flex-1 text-xs font-medium text-left text-gray-200 hover:text-white truncate"
            >
              {step.label}
            </button>
          )}

          {canRemove && (
            <button
              onClick={e => { e.stopPropagation(); onRemove() }}
              className="text-gray-700 hover:text-red-400 transition-colors shrink-0"
            >
              <Trash2 size={10} />
            </button>
          )}
        </div>

        {/* URL / source info */}
        {step.type === 'page' ? (
          editingUrl ? (
            <input
              autoFocus
              value={urlVal}
              onChange={e => setUrlVal(e.target.value)}
              onBlur={() => { onUpdateUrl(urlVal); setEditingUrl(false) }}
              onKeyDown={e => { if (e.key === 'Enter') { onUpdateUrl(urlVal); setEditingUrl(false) } e.stopPropagation() }}
              onClick={e => e.stopPropagation()}
              placeholder="https://..."
              className="w-full bg-surface-4 border border-border rounded px-1.5 py-0.5 text-xs font-mono text-gray-200 placeholder-gray-700 outline-none"
            />
          ) : (
            <button
              onClick={e => { e.stopPropagation(); setEditingUrl(true); setUrlVal(step.url) }}
              className={`text-xs truncate block w-full text-left ${hostname ? 'text-gray-500 hover:text-gray-300' : 'text-gray-700 hover:text-gray-500 italic'}`}
            >
              {hostname || 'click to set URL…'}
            </button>
          )
        ) : (
          <div className="text-xs text-gray-600">
            <span className="text-purple-400/70">{sourceStep?.label ?? step.sourceStepId}</span>
            <span className="text-gray-700"> → </span>
            <span className="text-amber-400/70">{step.sourceListField}.{step.sourceUrlField}</span>
          </div>
        )}

        {/* Sample URL for follow steps */}
        {step.type === 'follow' && active && (
          <div className="mt-1.5">
            {editingUrl ? (
              <input
                autoFocus
                value={urlVal}
                onChange={e => setUrlVal(e.target.value)}
                onBlur={() => { onUpdateUrl(urlVal); setEditingUrl(false) }}
                onKeyDown={e => { if (e.key === 'Enter') { onUpdateUrl(urlVal); setEditingUrl(false) } e.stopPropagation() }}
                onClick={e => e.stopPropagation()}
                placeholder="https://… (sample chapter URL)"
                className="w-full bg-surface-4 border border-border rounded px-1.5 py-0.5 text-xs font-mono text-gray-200 placeholder-gray-700 outline-none"
              />
            ) : (
              <button
                onClick={e => { e.stopPropagation(); setEditingUrl(true); setUrlVal(step.url) }}
                className={`text-xs truncate block w-full text-left ${step.url ? 'text-gray-500 hover:text-gray-300' : 'text-gray-700 hover:text-gray-500'}`}
              >
                {step.url ? `Preview: ${(() => { try { return new URL(step.url).hostname } catch { return step.url.slice(0, 20) } })()}` : '+ set sample URL to preview'}
              </button>
            )}
          </div>
        )}

        {/* Field summary */}
        {fieldCount > 0 && (
          <div className="flex items-center gap-2 mt-1.5">
            {fieldCount > 0 && (
              <span className="text-xs text-gray-600 flex items-center gap-1">
                <span className="text-gray-700">{fieldCount}</span> field{fieldCount !== 1 ? 's' : ''}
              </span>
            )}
            {listCount > 0 && (
              <span className="text-xs text-gray-600 flex items-center gap-1">
                <List size={9} className="text-purple-500" />
                {listCount} list{listCount !== 1 ? 's' : ''}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function WorkflowGroupHeader({ group, collapsed, onToggle, onRename, onRemove, onAddStep }: {
  group: WorkflowGroup
  collapsed: boolean
  onToggle: () => void
  onRename: () => void
  onRemove: () => void
  onAddStep: () => void
}) {
  return (
    <div className="flex items-center gap-1 px-2 py-1.5 bg-emerald-950/30 border border-emerald-900/40 rounded-lg">
      <button onClick={onToggle} className="text-emerald-700 hover:text-emerald-400 transition-colors shrink-0">
        <ChevronDown size={10} className={`transition-transform ${collapsed ? '-rotate-90' : ''}`} />
      </button>
      <button
        onClick={onRename}
        className="flex-1 text-xs font-medium text-left text-emerald-300 hover:text-emerald-100 truncate"
        title="Click to rename"
      >
        {group.label}
      </button>
      <span className="text-[10px] text-emerald-700/70 shrink-0">
        {group.steps.length} step{group.steps.length !== 1 ? 's' : ''}
      </span>
      <button
        onClick={onAddStep}
        className="text-emerald-700 hover:text-emerald-400 transition-colors shrink-0 ml-0.5"
        title="Add step to workflow"
      >
        <Plus size={10} />
      </button>
      <button
        onClick={onRemove}
        className="text-gray-700 hover:text-red-400 transition-colors shrink-0"
        title="Remove workflow"
      >
        <Trash2 size={10} />
      </button>
    </div>
  )
}

export function PipelinePanel({
  projects,
  activeProjectId,
  onAddProject,
  onRemoveProject,
  onRenameProject,
  onSelectProject,
  steps,
  activeStepId,
  onSelectStep,
  onAddPageStep,
  onAddFollowStep,
  onRemoveStep,
  onUpdateStep,
  onAddWorkflow,
  onRenameWorkflow,
  onRemoveWorkflow,
  actions,
  onAddAction,
  onRemoveAction,
  onUpdateAction,
  storagePlugins,
  onPublish,
  onBrowse,
  seenCount,
  onClearSeen,
}: PipelinePanelProps) {
  const [collapsedWorkflows, setCollapsedWorkflows] = useState<Set<string>>(new Set())

  const { ungrouped, groups } = useMemo(() => {
    const ungrouped: PipelineStep[] = []
    const groupMap = new Map<string, { label: string; steps: PipelineStep[] }>()
    for (const step of steps) {
      if (!step.workflowId) {
        ungrouped.push(step)
      } else {
        if (!groupMap.has(step.workflowId)) {
          groupMap.set(step.workflowId, {
            label: step.workflowLabel ?? step.workflowId.slice(0, 8),
            steps: [],
          })
        }
        groupMap.get(step.workflowId)!.steps.push(step)
      }
    }
    return {
      ungrouped,
      groups: Array.from(groupMap.entries()).map(([id, g]) => ({ id, label: g.label, steps: g.steps })),
    }
  }, [steps])

  const toggleWorkflow = (id: string) =>
    setCollapsedWorkflows(prev => {
      const next = new Set(prev)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <div className="flex flex-col border-b border-border shrink-0 bg-surface-1">
        <div className="flex items-center justify-between px-3 py-1.5 border-b border-border/50">
          <div className="flex items-center gap-1.5 min-w-0">
            <select
              value={activeProjectId}
              onChange={e => {
                if (e.target.value === '__new__') {
                  const name = prompt('Enter new project name:')
                  if (name?.trim()) onAddProject(name.trim())
                } else {
                  onSelectProject(e.target.value)
                }
              }}
              className="text-xs font-medium uppercase tracking-wider bg-transparent text-gray-200 outline-none hover:text-white transition-colors cursor-pointer max-w-[100px] truncate"
            >
              {projects.map(p => (
                <option key={p.id} value={p.id} className="bg-surface-2 text-gray-200 normal-case">
                  {p.fromCommunity ? '⬇ ' : ''}{p.name}
                </option>
              ))}
              <option value="__new__" className="bg-surface-2 text-purple-400 normal-case">+ New Project</option>
            </select>

            {projects.find(p => p.id === activeProjectId)?.fromCommunity && (
              <span className="flex items-center gap-0.5 text-[10px] px-1 py-0.5 rounded bg-purple-900/40 text-purple-400 border border-purple-700/40 shrink-0" title="Imported from the community marketplace">
                <PackageOpen size={9} />
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {seenCount > 0 && (
              <button
                onClick={onClearSeen}
                className="relative text-emerald-700 hover:text-emerald-400 transition-colors"
                title={`${seenCount} seen item${seenCount !== 1 ? 's' : ''} — click to clear and allow re-scraping`}
              >
                <RotateCcw size={11} />
                <span className="absolute -top-1 -right-1.5 text-[8px] leading-none font-mono text-emerald-600">{seenCount}</span>
              </button>
            )}
            <button
              onClick={onBrowse}
              className="text-gray-600 hover:text-purple-400 transition-colors"
              title="Browse community pipelines"
            >
              <PackageOpen size={11} />
            </button>
            <button
              onClick={onPublish}
              className="text-gray-600 hover:text-blue-400 transition-colors"
              title="Publish this pipeline"
            >
              <Upload size={11} />
            </button>
            <button
              onClick={() => {
                const name = prompt('Rename project:', projects.find(p => p.id === activeProjectId)?.name)
                if (name?.trim()) onRenameProject(activeProjectId, name.trim())
              }}
              className="text-gray-500 hover:text-gray-300 text-xs"
              title="Rename project"
            >
              ✎
            </button>
            {projects.length > 1 && (
              <button
                onClick={() => {
                  if (confirm('Are you sure you want to delete this project?')) onRemoveProject(activeProjectId)
                }}
                className="text-gray-500 hover:text-red-400 transition-colors"
                title="Delete project"
              >
                <Trash2 size={11} />
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between px-3 py-1 bg-surface-1/50">
          <span className="text-[10px] text-gray-600 font-medium uppercase tracking-wider">Steps</span>
          <span className="text-[10px] text-gray-600">{steps.length} step{steps.length !== 1 ? 's' : ''}</span>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-2 py-2 space-y-0.5">
        {/* Ungrouped steps (no workflowId) — renders exactly as before */}
        {ungrouped.map((step, i) => {
          const followable = getFollowableFields(step)
          const alreadyFollowed = hasFollowStep(steps, step.id)
          const sourceStep = step.type === 'follow' ? steps.find(s => s.id === step.sourceStepId) : undefined
          const globalIdx = steps.indexOf(step)

          return (
            <div key={step.id}>
              <StepCard
                step={step}
                index={globalIdx}
                active={step.id === activeStepId}
                sourceStep={sourceStep}
                onSelect={() => onSelectStep(step.id)}
                onRemove={() => onRemoveStep(step.id)}
                onUpdateUrl={url => onUpdateStep(step.id, { url })}
                onUpdateLabel={label => onUpdateStep(step.id, { label })}
                canRemove={steps.length > 1}
              />

              {/* Arrow between ungrouped steps */}
              {i < ungrouped.length - 1 && (
                <div className="flex items-center justify-center py-0.5">
                  <div className="flex flex-col items-center">
                    <div className="w-px h-2 bg-border" />
                    <ChevronDown size={10} className="text-gray-700" />
                  </div>
                </div>
              )}

              {/* "Follow URLs" suggestion */}
              {followable.length > 0 && !alreadyFollowed && (
                <div className="mt-0.5 mb-0.5">
                  <div className="flex flex-col items-center py-0.5">
                    <div className="w-px h-2 bg-border" />
                  </div>
                  <div className="bg-purple-950/40 border border-purple-800/30 rounded-lg px-2.5 py-2">
                    <p className="text-xs text-purple-300/80 font-medium mb-1.5">URLs found in results</p>
                    {followable.map(({ field, urlField }) => (
                      <button
                        key={`${field.id}-${urlField.id}`}
                        onClick={() => onAddFollowStep(step.id, field.name, urlField.name)}
                        className="w-full flex items-center gap-1.5 text-xs text-left bg-purple-900/30 hover:bg-purple-800/40 border border-purple-700/30 hover:border-purple-600/40 rounded px-2 py-1 text-purple-200 transition-colors"
                      >
                        <ExternalLink size={10} className="shrink-0 text-purple-400" />
                        Follow <span className="font-mono text-purple-100">{field.name}.{urlField.name}</span>
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-col items-center py-0.5">
                    <div className="w-px h-2 bg-border" />
                  </div>
                </div>
              )}
            </div>
          )
        })}

        {/* Workflow groups */}
        {groups.map(group => {
          const isCollapsed = collapsedWorkflows.has(group.id)
          return (
            <div key={group.id} className="mt-1.5">
              <WorkflowGroupHeader
                group={group}
                collapsed={isCollapsed}
                onToggle={() => toggleWorkflow(group.id)}
                onRename={() => {
                  const newName = prompt('Rename workflow:', group.label)
                  if (newName?.trim()) onRenameWorkflow(group.id, newName.trim())
                }}
                onRemove={() => {
                  if (confirm(`Delete workflow "${group.label}" and its ${group.steps.length} step${group.steps.length !== 1 ? 's' : ''}?`)) {
                    onRemoveWorkflow(group.id)
                  }
                }}
                onAddStep={() => onAddPageStep(group.id)}
              />

              {!isCollapsed && (
                <div className="mt-1 space-y-0.5 pl-2 border-l border-emerald-900/30 ml-1">
                  {group.steps.map((step, i) => {
                    const followable = getFollowableFields(step)
                    const alreadyFollowed = hasFollowStep(steps, step.id)
                    const sourceStep = step.type === 'follow' ? steps.find(s => s.id === step.sourceStepId) : undefined
                    const globalIdx = steps.indexOf(step)
                    const isLastInGroup = i === group.steps.length - 1

                    return (
                      <div key={step.id}>
                        <StepCard
                          step={step}
                          index={globalIdx}
                          active={step.id === activeStepId}
                          sourceStep={sourceStep}
                          onSelect={() => onSelectStep(step.id)}
                          onRemove={() => onRemoveStep(step.id)}
                          onUpdateUrl={url => onUpdateStep(step.id, { url })}
                          onUpdateLabel={label => onUpdateStep(step.id, { label })}
                          canRemove={steps.length > 1}
                        />

                        {/* Arrow between steps within the workflow */}
                        {!isLastInGroup && (
                          <div className="flex items-center justify-center py-0.5">
                            <div className="flex flex-col items-center">
                              <div className="w-px h-2 bg-border" />
                              <ChevronDown size={10} className="text-gray-700" />
                            </div>
                          </div>
                        )}

                        {/* "Follow URLs" suggestion within workflow */}
                        {followable.length > 0 && !alreadyFollowed && (
                          <div className="mt-0.5 mb-0.5">
                            <div className="flex flex-col items-center py-0.5">
                              <div className="w-px h-2 bg-border" />
                            </div>
                            <div className="bg-purple-950/40 border border-purple-800/30 rounded-lg px-2.5 py-2">
                              <p className="text-xs text-purple-300/80 font-medium mb-1.5">URLs found in results</p>
                              {followable.map(({ field, urlField }) => (
                                <button
                                  key={`${field.id}-${urlField.id}`}
                                  onClick={() => onAddFollowStep(step.id, field.name, urlField.name)}
                                  className="w-full flex items-center gap-1.5 text-xs text-left bg-purple-900/30 hover:bg-purple-800/40 border border-purple-700/30 hover:border-purple-600/40 rounded px-2 py-1 text-purple-200 transition-colors"
                                >
                                  <ExternalLink size={10} className="shrink-0 text-purple-400" />
                                  Follow <span className="font-mono text-purple-100">{field.name}.{urlField.name}</span>
                                </button>
                              ))}
                            </div>
                            <div className="flex flex-col items-center py-0.5">
                              <div className="w-px h-2 bg-border" />
                            </div>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )
        })}

        {/* Add workflow button */}
        <div className="pt-1">
          <button
            onClick={() => {
              const name = prompt('Workflow name:')
              if (name?.trim()) onAddWorkflow(name.trim())
            }}
            className="w-full flex items-center justify-center gap-1.5 py-1.5 text-xs text-emerald-700 hover:text-emerald-400 border border-dashed border-emerald-900/40 hover:border-emerald-700/40 rounded-lg transition-colors"
          >
            <Plus size={11} />
            Add workflow
          </button>
        </div>

        {/* Post-Processing tray */}
        <div className="mt-3 pt-3 border-t border-border/60">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-1.5">
              <Zap size={10} className="text-amber-500/70" />
              <span className="text-[10px] text-gray-600 font-medium uppercase tracking-wider">Post-Processing</span>
            </div>
            <button
              onClick={() => onAddAction('downloadImages')}
              className="flex items-center gap-1 text-[10px] text-amber-600/80 hover:text-amber-400 transition-colors"
              title="Add action"
            >
              <Plus size={10} />
              Add
            </button>
          </div>

          {actions.length === 0 ? (
            <p className="text-[10px] text-gray-700 italic text-center py-2">
              No actions — click Add to process extracted data
            </p>
          ) : (
            <div className="space-y-1">
              {actions.map(action => (
                <ActionCard
                  key={action.id}
                  action={action}
                  onRemove={() => onRemoveAction(action.id)}
                  onUpdate={updates => onUpdateAction(action.id, updates)}
                  steps={steps}
                  storagePlugins={storagePlugins}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
