import { useState, useEffect } from 'react'
import { Plus, Trash2, ChevronDown, ChevronRight, List, Type, Code, CornerDownRight, Loader2 } from 'lucide-react'
import { ElementInfo, Field, ListField, SelectorCandidate, ExtractType, SelectorTestResult, ActiveListField, DOMNode, ListTransform, ParseFn } from '../../types'

let fieldIdCounter = 0
const newId = () => `field_${++fieldIdCounter}_${Date.now()}`

// Classes that are generated/dynamic and not useful as selectors
const isStableClass = (cls: string) =>
  cls.length > 1 &&
  !cls.match(/^(css-|sc-|chakra-|wp-|js-|_)/i) &&
  !/[a-f0-9]{6,}/.test(cls)

// Given a DOMNode, suggest a CSS selector and extract config
function suggestFromNode(node: DOMNode): { selector: string; extractType: ExtractType; attribute: string; name: string } {
  const stableClasses = node.classes.filter(isStableClass)

  let selector = node.tag
  if (node.id) selector = `#${node.id}`
  else if (stableClasses.length > 0) selector = `.${stableClasses[0]}`

  // Detect the most useful attribute to extract
  const attrKeys = Object.keys(node.attrs)
  let extractType: ExtractType = 'text'
  let attribute = ''
  if (attrKeys.includes('href')) { extractType = 'attr'; attribute = 'href' }
  else if (attrKeys.includes('src')) { extractType = 'attr'; attribute = 'src' }
  else if (attrKeys.includes('data-src')) { extractType = 'attr'; attribute = 'data-src' }
  else if (attrKeys.includes('content')) { extractType = 'attr'; attribute = 'content' }

  // Suggest a name from the first stable class or tag
  const name = stableClasses[0]?.replace(/[-_]/g, '') || node.id || node.tag

  return { selector, extractType, attribute, name }
}

// ── DOM Tree Inspector ──────────────────────────────────────────────────────

function DomTreeNode({
  node,
  depth,
  parentSelector,
  onUse,
  sendToIframe,
}: {
  node: DOMNode
  depth: number
  parentSelector: string
  onUse: (node: DOMNode, suggestion: ReturnType<typeof suggestFromNode>) => void
  sendToIframe: (msg: unknown) => void
}) {
  const [expanded, setExpanded] = useState(depth < 2)
  const stableClasses = node.classes.filter(isStableClass)
  const suggestion = suggestFromNode(node)

  const keyAttrs = Object.entries(node.attrs).filter(([k]) =>
    k === 'href' || k === 'src' || k === 'alt' || k === 'title' || k.startsWith('data-')
  ).slice(0, 3)

  const handleHover = () => {
    sendToIframe({ type: 'highlight-selector', selector: `${parentSelector} ${suggestion.selector}` })
  }

  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation()
    onUse(node, suggestion)
  }

  return (
    <div>
      <div
        className="flex items-center gap-0.5 py-0.5 rounded hover:bg-blue-900/20 group cursor-pointer border border-transparent hover:border-blue-800/40 transition-colors"
        onMouseEnter={handleHover}
        onClick={handleClick}
        style={{ paddingLeft: `${4 + depth * 14}px`, paddingRight: '6px' }}
        title={`Use selector: ${suggestion.selector}`}
      >
        {/* Expand toggle — stops propagation so it doesn't trigger "Use" */}
        <button
          onClick={e => { e.stopPropagation(); node.children.length > 0 && setExpanded(!expanded) }}
          className={`w-3 h-3 shrink-0 flex items-center justify-center text-gray-600 hover:text-gray-300 ${node.children.length === 0 ? 'opacity-0 pointer-events-none' : ''}`}
        >
          {expanded ? <ChevronDown size={9} /> : <ChevronRight size={9} />}
        </button>

        {/* Node label */}
        <div className="flex items-center gap-1 flex-1 min-w-0 font-mono text-xs">
          <span className="text-blue-300">{node.tag}</span>
          {node.id && <span className="text-emerald-400">#{node.id}</span>}
          {stableClasses.slice(0, 3).map(c => (
            <span key={c} className="text-amber-300/80">.{c}</span>
          ))}
          {keyAttrs.map(([k, v]) => (
            <span key={k} className="text-purple-300/70">
              [{k}=<span className="text-purple-200/60">"{v.slice(0, 25)}"</span>]
            </span>
          ))}
          {node.text && (
            <span className="text-gray-500 truncate max-w-[70px]">"{node.text}"</span>
          )}
        </div>

        {/* Always-visible "use" indicator */}
        <span className="shrink-0 text-xs text-gray-700 group-hover:text-blue-400 transition-colors ml-1 font-mono">
          ←use
        </span>
      </div>

      {expanded && node.children.map((child, i) => (
        <DomTreeNode
          key={i}
          node={child}
          depth={depth + 1}
          parentSelector={parentSelector}
          onUse={onUse}
          sendToIframe={sendToIframe}
        />
      ))}
    </div>
  )
}

// ── Transform helpers ────────────────────────────────────────────────────────

function describeTransform(t: ListTransform): string {
  switch (t.type) {
    case 'limit':        return `first ${t.n}`
    case 'limitFromEnd': return `last ${t.n}`
    case 'sort':         return `sort by ${t.by ?? 'value'} (${t.direction})`
    case 'novelOnly':    return `novel — track: ${t.trackBy}`
    default:             return (t as ListTransform).type
  }
}

function AddTransformForm({
  subFieldNames,
  onAdd,
  onCancel,
}: {
  subFieldNames: string[]
  onAdd: (t: ListTransform) => void
  onCancel: () => void
}) {
  const [type, setType] = useState('limit')
  const [n, setN] = useState(5)
  const [by, setBy] = useState(subFieldNames[0] ?? '')
  const [direction, setDirection] = useState<'asc' | 'desc'>('desc')
  const [trackBy, setTrackBy] = useState(subFieldNames[0] ?? '')

  const handleAdd = () => {
    if (type === 'limit' || type === 'limitFromEnd') {
      onAdd({ type: type as 'limit' | 'limitFromEnd', n })
    } else if (type === 'sort') {
      onAdd({ type: 'sort', by: by || undefined, direction })
    } else if (type === 'novelOnly') {
      onAdd({ type: 'novelOnly', trackBy })
    }
  }

  return (
    <div className="px-2 py-1.5 border-t border-border/30 space-y-1.5 bg-surface-0/40">
      <select
        value={type}
        onChange={e => setType(e.target.value)}
        className="w-full bg-surface-3 border border-border rounded px-1.5 py-0.5 text-xs text-gray-200 outline-none"
      >
        <option value="limit">Limit — first N items</option>
        <option value="limitFromEnd">Limit — last N items</option>
        <option value="sort">Sort by field</option>
        <option value="novelOnly">Novel only (unseen items)</option>
      </select>

      {(type === 'limit' || type === 'limitFromEnd') && (
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-gray-500">N:</span>
          <input
            type="number"
            value={n}
            min={1}
            onChange={e => setN(Math.max(1, parseInt(e.target.value) || 1))}
            className="w-16 bg-surface-3 border border-border rounded px-1.5 py-0.5 text-xs text-gray-200 outline-none"
          />
        </div>
      )}

      {type === 'sort' && (
        <div className="space-y-1">
          {subFieldNames.length > 0 && (
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-gray-500 shrink-0">By:</span>
              <select
                value={by}
                onChange={e => setBy(e.target.value)}
                className="flex-1 bg-surface-3 border border-border rounded px-1.5 py-0.5 text-xs text-gray-200 outline-none"
              >
                {subFieldNames.map(n => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>
          )}
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-gray-500 shrink-0">Dir:</span>
            <select
              value={direction}
              onChange={e => setDirection(e.target.value as 'asc' | 'desc')}
              className="flex-1 bg-surface-3 border border-border rounded px-1.5 py-0.5 text-xs text-gray-200 outline-none"
            >
              <option value="desc">Descending</option>
              <option value="asc">Ascending</option>
            </select>
          </div>
          {by && (
            <p className="text-xs text-gray-600">
              Tip: set a parse fn on the <span className="text-amber-300/70 font-mono">{by}</span> sub-field to sort numerically
            </p>
          )}
        </div>
      )}

      {type === 'novelOnly' && (
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-gray-500 shrink-0">Track by:</span>
          {subFieldNames.length > 0 ? (
            <select
              value={trackBy}
              onChange={e => setTrackBy(e.target.value)}
              className="flex-1 bg-surface-3 border border-border rounded px-1.5 py-0.5 text-xs text-gray-200 outline-none"
            >
              {subFieldNames.map(n => <option key={n} value={n}>{n}</option>)}
            </select>
          ) : (
            <input
              value={trackBy}
              onChange={e => setTrackBy(e.target.value)}
              placeholder="sub-field name"
              className="flex-1 bg-surface-3 border border-border rounded px-1.5 py-0.5 text-xs font-mono text-gray-200 outline-none"
            />
          )}
        </div>
      )}

      <div className="flex gap-1.5">
        <button
          onClick={handleAdd}
          className="flex-1 py-0.5 text-xs bg-blue-600 hover:bg-blue-500 text-white rounded transition-colors"
        >
          Add
        </button>
        <button
          onClick={onCancel}
          className="px-2 py-0.5 text-xs bg-surface-3 text-gray-400 hover:text-gray-200 rounded transition-colors"
        >
          Cancel
        </button>
      </div>
    </div>
  )
}

// ── List Field Adder ────────────────────────────────────────────────────────
// Shown when the user clicks "+ Add sub-field" on a list field.
// Automatically requests inspection data for the parent selector so the user
// can see what's inside each list item and click to fill in the form.

function ListFieldAdder({
  field,
  sendToIframe,
  onAdd,
  onCancel,
}: {
  field: Field
  sendToIframe: (msg: unknown) => void
  onAdd: (lf: ListField) => void
  onCancel: () => void
}) {
  const [inspectionItems, setInspectionItems] = useState<DOMNode[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [shownItem, setShownItem] = useState(0) // which of the 2 sample items to show

  // Form state
  const [lfName, setLfName] = useState('')
  const [lfSelector, setLfSelector] = useState('')
  const [lfExtract, setLfExtract] = useState<ExtractType>('text')
  const [lfAttr, setLfAttr] = useState('')

  // Request inspection when the panel mounts
  useEffect(() => {
    setLoading(true)
    sendToIframe({ type: 'inspect-selector', selector: field.selector })

    const handler = (e: MessageEvent) => {
      if (e.data?.type === 'selector-inspection' && e.data.selector === field.selector) {
        setInspectionItems(e.data.items)
        setLoading(false)
      }
    }
    window.addEventListener('message', handler)
    return () => window.removeEventListener('message', handler)
  }, [field.selector, sendToIframe])

  // When user hovers back out of the tree, clear highlights
  const clearHighlight = () => sendToIframe({ type: 'highlight-selector', selector: '' })

  const handleUse = (_node: DOMNode, suggestion: ReturnType<typeof suggestFromNode>) => {
    setLfSelector(suggestion.selector)
    setLfExtract(suggestion.extractType)
    setLfAttr(suggestion.attribute)
    if (!lfName) setLfName(suggestion.name)
    // Highlight the chosen selector scoped to the list parent
    sendToIframe({ type: 'highlight-selector', selector: `${field.selector} ${suggestion.selector}` })
  }

  const handleAdd = () => {
    if (!lfName.trim() || !lfSelector.trim()) return
    onAdd({
      id: newId(),
      name: lfName.trim(),
      selector: lfSelector.trim(),
      extractType: lfExtract,
      attribute: lfAttr,
    })
  }

  const currentItem = inspectionItems?.[shownItem]

  return (
    <div className="border-t border-border/40 bg-surface-0/60" onMouseLeave={clearHighlight}>
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-border/40">
        <span className="text-xs text-gray-500">
          Inspector —{' '}
          <code className="text-amber-300/80 font-mono">{field.selector}</code>
          <span className="text-gray-600"> item structure</span>
        </span>
        {inspectionItems && inspectionItems.length > 1 && (
          <div className="flex items-center gap-1">
            {inspectionItems.map((_, i) => (
              <button
                key={i}
                onClick={() => setShownItem(i)}
                className={`text-xs px-1.5 py-0.5 rounded transition-colors ${
                  shownItem === i ? 'bg-surface-3 text-gray-200' : 'text-gray-600 hover:text-gray-400'
                }`}
              >
                item {i + 1}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* DOM Tree */}
      <div className="overflow-y-auto" style={{ maxHeight: '220px' }}>
        {loading && (
          <div className="flex items-center justify-center gap-2 py-6 text-gray-600">
            <Loader2 size={12} className="animate-spin" />
            <span className="text-xs">Inspecting elements…</span>
          </div>
        )}
        {!loading && !currentItem && (
          <div className="py-4 text-center text-xs text-gray-600">No elements matched</div>
        )}
        {!loading && currentItem && (
          <div className="py-1">
            {/* Show the item's own row at depth 0 (grayed out — it's the list item itself) */}
            <div className="flex items-center gap-1 px-2 py-0.5 font-mono text-xs text-gray-600 border-b border-border/30 mb-1">
              <span className="text-gray-600">{currentItem.tag}</span>
              {currentItem.classes.filter(isStableClass).slice(0, 2).map(c => (
                <span key={c} className="text-gray-600">.{c}</span>
              ))}
              <span className="text-gray-700 ml-1">← list item root</span>
            </div>
            {currentItem.children.map((child, i) => (
              <DomTreeNode
                key={i}
                node={child}
                depth={0}
                parentSelector={field.selector}
                onUse={handleUse}
                sendToIframe={sendToIframe}
              />
            ))}
          </div>
        )}
      </div>

      {/* Form */}
      <div className="border-t border-border/40 px-3 py-2 space-y-1.5">
        <div className="text-xs text-gray-600 mb-1">
          {lfSelector ? (
            <span>Selected: <code className="text-amber-300/80 font-mono">{lfSelector}</code> — edit if needed</span>
          ) : (
            <span className="text-gray-600">Click a node above, or type a selector manually</span>
          )}
        </div>
        <div className="flex gap-1.5">
          <input
            value={lfName}
            onChange={e => setLfName(e.target.value)}
            placeholder="field name"
            className="flex-1 bg-surface-3 border border-border rounded px-2 py-1 text-xs text-gray-200 placeholder-gray-600 outline-none focus:border-blue-500/50"
          />
          <select
            value={lfExtract}
            onChange={e => setLfExtract(e.target.value as ExtractType)}
            className="bg-surface-3 border border-border rounded px-1.5 py-1 text-xs text-gray-200 outline-none"
          >
            <option value="text">text</option>
            <option value="html">html</option>
            <option value="attr">attr</option>
          </select>
        </div>
        {lfExtract === 'attr' && (
          <input
            value={lfAttr}
            onChange={e => setLfAttr(e.target.value)}
            placeholder="attribute name (e.g. href, src)"
            className="w-full bg-surface-3 border border-border rounded px-2 py-1 text-xs font-mono text-gray-200 placeholder-gray-600 outline-none"
          />
        )}
        <input
          value={lfSelector}
          onChange={e => setLfSelector(e.target.value)}
          placeholder="CSS selector within list item"
          className="w-full bg-surface-3 border border-border rounded px-2 py-1 text-xs font-mono text-gray-200 placeholder-gray-600 outline-none focus:border-blue-500/50"
        />
        <div className="flex gap-1.5">
          <button
            onClick={handleAdd}
            disabled={!lfName.trim() || !lfSelector.trim()}
            className="flex-1 py-1 text-xs font-medium bg-blue-600 hover:bg-blue-500 disabled:bg-surface-3 disabled:text-gray-600 text-white rounded transition-colors"
          >
            Add sub-field
          </button>
          <button
            onClick={onCancel}
            className="px-3 py-1 text-xs bg-surface-3 text-gray-400 hover:text-gray-200 rounded transition-colors"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Existing components (unchanged) ────────────────────────────────────────

interface SelectorBuilderProps {
  pendingElement: ElementInfo | null
  fields: Field[]
  selectedFieldId: string | null
  activeListField: ActiveListField
  selectorResults: Map<string, SelectorTestResult>
  onAddField: (field: Field) => void
  onUpdateField: (id: string, updates: Partial<Field>) => void
  onRemoveField: (id: string) => void
  onAddListField: (fieldId: string, listField: ListField) => void
  onRemoveListField: (fieldId: string, listFieldId: string) => void
  onSelectField: (id: string | null) => void
  onActiveListField: (active: ActiveListField) => void
  onHighlightSelector: (selector: string) => void
  onRequestPick: () => void
  sendToIframe: (msg: unknown) => void
  constants: Record<string, string>
  onUpdateConstants: (constants: Record<string, string>) => void
}

function PendingElementPanel({
  element,
  onAddField,
  onHighlightSelector,
}: {
  element: ElementInfo
  onAddField: (field: Field) => void
  onHighlightSelector: (selector: string) => void
}) {
  const [selectedSelector, setSelectedSelector] = useState(
    element.candidates[0]?.selector || ''
  )
  const [fieldName, setFieldName] = useState(
    element.attrs['class']?.split(' ')[0]?.replace(/[-_]/g, '') ||
    element.tag ||
    'field'
  )
  const [extractType, setExtractType] = useState<ExtractType>('text')
  const [attribute, setAttribute] = useState(element.tag === 'a' ? 'href' : element.tag === 'img' ? 'src' : '')
  const [isList, setIsList] = useState(
    (element.candidates[0]?.count ?? 0) > 1
  )

  useEffect(() => {
    if (selectedSelector) onHighlightSelector(selectedSelector)
  }, [selectedSelector, onHighlightSelector])

  const handleAdd = () => {
    if (!fieldName.trim() || !selectedSelector) return
    onAddField({
      id: newId(),
      name: fieldName.trim(),
      selector: selectedSelector,
      extractType,
      attribute,
      isList,
      listFields: [],
    })
  }

  const selectedCandidate = element.candidates.find(c => c.selector === selectedSelector)

  return (
    <div className="border-b border-border bg-surface-2/40">
      <div className="px-3 py-2 border-b border-border">
        <div className="text-xs text-gray-500 mb-1">Selected Element</div>
        <div className="font-mono text-xs text-blue-300 bg-surface-3 rounded px-2 py-1 truncate">
          {'<'}{element.tag}
          {element.id && ` id="${element.id}"`}
          {element.classes.length > 0 && ` class="${element.classes.slice(0, 3).join(' ')}"`}
          {'>'}
        </div>
        {element.text && (
          <div className="text-xs text-gray-500 mt-1 truncate">"{element.text}"</div>
        )}
      </div>

      <div className="px-3 py-2 border-b border-border">
        <div className="text-xs text-gray-500 mb-1.5">Suggested Selectors</div>
        <div className="space-y-1">
          {element.candidates.map((c) => (
            <SelectorOption
              key={c.selector}
              candidate={c}
              selected={selectedSelector === c.selector}
              onSelect={() => setSelectedSelector(c.selector)}
            />
          ))}
        </div>
        <div className="mt-2">
          <input
            type="text"
            value={selectedSelector}
            onChange={e => setSelectedSelector(e.target.value)}
            placeholder="Or type custom selector..."
            className="w-full bg-surface-3 border border-border rounded px-2 py-1 text-xs font-mono text-gray-200 placeholder-gray-600 outline-none focus:border-blue-500/50"
          />
        </div>
      </div>

      <div className="px-3 py-2 space-y-2">
        <div>
          <label className="text-xs text-gray-500 block mb-1">Field Name</label>
          <input
            type="text"
            value={fieldName}
            onChange={e => setFieldName(e.target.value)}
            className="w-full bg-surface-3 border border-border rounded px-2 py-1 text-xs text-gray-200 outline-none focus:border-blue-500/50"
          />
        </div>

        <div className="flex gap-2 items-end">
          <div className="flex-1">
            <label className="text-xs text-gray-500 block mb-1">Extract</label>
            <select
              value={extractType}
              onChange={e => setExtractType(e.target.value as ExtractType)}
              className="w-full bg-surface-3 border border-border rounded px-2 py-1 text-xs text-gray-200 outline-none"
            >
              <option value="text">Text content</option>
              <option value="html">Inner HTML</option>
              <option value="attr">Attribute</option>
            </select>
          </div>
          {extractType === 'attr' && (
            <div className="flex-1">
              <label className="text-xs text-gray-500 block mb-1">Attribute</label>
              <input
                type="text"
                value={attribute}
                onChange={e => setAttribute(e.target.value)}
                placeholder="href, src, data-..."
                className="w-full bg-surface-3 border border-border rounded px-2 py-1 text-xs font-mono text-gray-200 outline-none"
              />
            </div>
          )}
        </div>

        <label className="flex items-center gap-2 cursor-pointer mt-2">
          <div
            onClick={() => setIsList(!isList)}
            className={`w-8 h-4 rounded-full transition-colors relative ${isList ? 'bg-blue-600' : 'bg-surface-4'}`}
          >
            <div className={`w-3 h-3 bg-white rounded-full absolute top-0.5 transition-transform ${isList ? 'translate-x-4' : 'translate-x-0.5'}`} />
          </div>
          <span className="text-xs text-gray-400">
            {selectedCandidate 
              ? (selectedCandidate.count > 1 ? `List (${selectedCandidate.count} elements found)` : `Contains sub-fields (${selectedCandidate.count} element found)`) 
              : `List / Contains sub-fields`}
          </span>
        </label>

        <button
          onClick={handleAdd}
          disabled={!fieldName.trim() || !selectedSelector}
          className="w-full py-1.5 text-xs font-medium bg-blue-600 hover:bg-blue-500 disabled:bg-surface-3 disabled:text-gray-600 text-white rounded transition-colors flex items-center justify-center gap-1.5"
        >
          <Plus size={12} />
          Add Field
        </button>
      </div>
    </div>
  )
}

function SelectorOption({ candidate, selected, onSelect }: {
  candidate: SelectorCandidate
  selected: boolean
  onSelect: () => void
}) {
  const stabilityColor = candidate.score >= 90 ? 'text-emerald-400' : candidate.score >= 70 ? 'text-yellow-400' : 'text-red-400'

  return (
    <button
      onClick={onSelect}
      className={`w-full flex items-center gap-2 px-2 py-1.5 rounded text-left transition-colors ${
        selected ? 'bg-blue-600/20 border border-blue-500/40' : 'hover:bg-surface-3 border border-transparent'
      }`}
    >
      <div className={`w-3 h-3 rounded-full border-2 shrink-0 ${selected ? 'border-blue-400 bg-blue-400' : 'border-gray-600'}`} />
      <code className="text-xs text-gray-200 flex-1 truncate">{candidate.selector}</code>
      <span className={`text-xs shrink-0 ${stabilityColor}`}>{candidate.count}×</span>
    </button>
  )
}

function FieldItem({
  field,
  selected,
  result,
  onSelect,
  onRemove,
  onUpdate,
  onAddListField,
  onRemoveListField,
  onHighlightSelector,
  sendToIframe,
}: {
  field: Field
  selected: boolean
  result?: SelectorTestResult
  onSelect: () => void
  onRemove: () => void
  onUpdate: (updates: Partial<Field>) => void
  onAddListField: (lf: ListField) => void
  onRemoveListField: (id: string) => void
  activeListField: ActiveListField
  onActiveListField: (a: ActiveListField) => void
  pendingElement: ElementInfo | null
  onHighlightSelector: (s: string) => void
  sendToIframe: (msg: unknown) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const [editingSelector, setEditingSelector] = useState(false)
  const [selectorValue, setSelectorValue] = useState(field.selector)
  const [addingListField, setAddingListField] = useState(false)
  const [addingTransform, setAddingTransform] = useState(false)
  const [parseExpandedIds, setParseExpandedIds] = useState<Set<string>>(new Set())

  const toggleParseExpanded = (id: string) => {
    setParseExpandedIds(prev => {
      const next = new Set(prev)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
  }

  const updateSubFieldParse = (lfId: string, fn: string, pattern?: string) => {
    const newListFields = field.listFields.map(lf => {
      if (lf.id !== lfId) return lf
      if (!fn) return { ...lf, parse: undefined }
      const parse = { fn: fn as ParseFn, ...(pattern !== undefined ? { pattern } : lf.parse?.fn === fn ? { pattern: lf.parse.pattern } : {}) }
      return { ...lf, parse }
    })
    onUpdate({ listFields: newListFields })
  }

  const [scalarParseExpanded, setScalarParseExpanded] = useState(false)

  const updateScalarParse = (fn: string, pattern?: string) => {
    if (!fn) { onUpdate({ parse: undefined }); return }
    const parse = { fn: fn as ParseFn, ...(pattern !== undefined ? { pattern } : field.parse?.fn === fn ? { pattern: field.parse.pattern } : {}) }
    onUpdate({ parse })
  }

  const statusColor = result
    ? result.count === 0 ? 'text-red-400' : 'text-emerald-400'
    : 'text-gray-600'

  const handleSelectorSave = () => {
    onUpdate({ selector: selectorValue })
    onHighlightSelector(selectorValue)
    setEditingSelector(false)
  }

  return (
    <div className={`border-b border-border transition-colors ${selected ? 'bg-surface-2' : 'hover:bg-surface-1/50'}`}>
      <div className="flex items-center gap-2 px-3 py-2 cursor-pointer" onClick={onSelect}>
        {field.isList && (
          <button
            onClick={e => { e.stopPropagation(); setExpanded(!expanded) }}
            className="text-gray-500 hover:text-gray-300"
          >
            {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          </button>
        )}
        {!field.isList && <div className="w-3" />}

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5">
            {field.isList
              ? <List size={11} className="text-purple-400 shrink-0" />
              : <Type size={11} className="text-blue-400 shrink-0" />}
            <span className="text-xs font-medium text-gray-200 truncate">{field.name}</span>
          </div>
          {editingSelector ? (
            <div className="flex gap-1 mt-1" onClick={e => e.stopPropagation()}>
              <input
                autoFocus
                value={selectorValue}
                onChange={e => setSelectorValue(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && handleSelectorSave()}
                className="flex-1 bg-surface-3 border border-border rounded px-1.5 py-0.5 text-xs font-mono text-gray-200 outline-none"
              />
              <button onClick={handleSelectorSave} className="text-xs text-blue-400 px-1">✓</button>
              <button onClick={() => setEditingSelector(false)} className="text-xs text-gray-500 px-1">✕</button>
            </div>
          ) : (
            <button
              className="text-xs font-mono text-gray-500 hover:text-gray-300 mt-0.5 truncate max-w-full block text-left"
              onClick={e => { e.stopPropagation(); setEditingSelector(true) }}
              title="Click to edit selector"
            >
              {field.selector}
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {result && (
            <span className={`text-xs ${statusColor}`}>{result.count}×</span>
          )}
          {!field.isList && (
            <button
              onClick={e => { e.stopPropagation(); setScalarParseExpanded(v => !v) }}
              className={`text-xs px-1 rounded border transition-colors ${
                field.parse
                  ? 'border-amber-500/40 text-amber-400'
                  : 'border-border/40 text-gray-600 hover:text-gray-400'
              }`}
              title="Parse function"
            >
              {field.parse ? field.parse.fn.replace('extract', '').replace('parse', '') : 'fn'}
            </button>
          )}
          <button
            onClick={e => { e.stopPropagation(); onRemove() }}
            className="text-gray-600 hover:text-red-400 transition-colors"
          >
            <Trash2 size={12} />
          </button>
        </div>
      </div>

      {/* Scalar parse function */}
      {!field.isList && scalarParseExpanded && (
        <div className="px-3 pb-2 space-y-1 border-t border-border/30 pt-1.5">
          <select
            value={field.parse?.fn ?? ''}
            onChange={e => updateScalarParse(e.target.value)}
            className="w-full bg-surface-3 border border-border rounded px-1.5 py-0.5 text-xs text-gray-200 outline-none"
          >
            <option value="">— no parse —</option>
            <option value="extractNumber">extractNumber — first number in string</option>
            <option value="regex">regex — custom pattern</option>
            <option value="parseDate">parseDate — date → timestamp</option>
          </select>
          {field.parse?.fn === 'regex' && (
            <input
              value={field.parse.pattern ?? ''}
              onChange={e => updateScalarParse('regex', e.target.value)}
              placeholder={`pattern, e.g. chapter-([\\d.]+)`}
              className="w-full bg-surface-3 border border-border rounded px-1.5 py-0.5 text-xs font-mono text-gray-200 placeholder-gray-600 outline-none"
            />
          )}
        </div>
      )}

      {/* List sub-fields + transforms */}
      {field.isList && expanded && (
        <div className="ml-6 border-l border-border/50 pl-2 pb-2">
          {field.listFields.map(lf => (
            <div key={lf.id}>
              <div className="flex items-center gap-2 px-2 py-1">
                <CornerDownRight size={10} className="text-gray-600 shrink-0" />
                <span className="text-xs text-gray-400 font-medium">{lf.name}</span>
                <code className="text-xs text-gray-600 font-mono truncate flex-1">{lf.selector}</code>
                <span className="text-xs text-gray-700">{lf.extractType === 'attr' ? `@${lf.attribute}` : lf.extractType}</span>
                <button
                  onClick={() => toggleParseExpanded(lf.id)}
                  className={`text-xs px-1 rounded border transition-colors ${
                    lf.parse
                      ? 'border-amber-500/40 text-amber-400'
                      : 'border-border/40 text-gray-600 hover:text-gray-400'
                  }`}
                  title="Parse function (for sorting)"
                >
                  {lf.parse ? lf.parse.fn.replace('extract', '').replace('parse', '') : 'fn'}
                </button>
                <button
                  onClick={() => onRemoveListField(lf.id)}
                  className="text-gray-700 hover:text-red-400 shrink-0"
                >
                  <Trash2 size={10} />
                </button>
              </div>
              {parseExpandedIds.has(lf.id) && (
                <div className="ml-4 px-2 pb-1.5 space-y-1">
                  <select
                    value={lf.parse?.fn ?? ''}
                    onChange={e => updateSubFieldParse(lf.id, e.target.value)}
                    className="w-full bg-surface-3 border border-border rounded px-1.5 py-0.5 text-xs text-gray-200 outline-none"
                  >
                    <option value="">— no parse —</option>
                    <option value="extractNumber">extractNumber — first number in string</option>
                    <option value="regex">regex — custom pattern</option>
                    <option value="parseDate">parseDate — date → timestamp</option>
                  </select>
                  {lf.parse?.fn === 'regex' && (
                    <input
                      value={lf.parse.pattern ?? ''}
                      onChange={e => updateSubFieldParse(lf.id, 'regex', e.target.value)}
                      placeholder={`pattern, e.g. chapter-([\\d.]+)`}
                      className="w-full bg-surface-3 border border-border rounded px-1.5 py-0.5 text-xs font-mono text-gray-200 placeholder-gray-600 outline-none"
                    />
                  )}
                </div>
              )}
            </div>
          ))}

          {addingListField ? (
            <ListFieldAdder
              field={field}
              sendToIframe={sendToIframe}
              onAdd={lf => { onAddListField(lf); setAddingListField(false) }}
              onCancel={() => setAddingListField(false)}
            />
          ) : (
            <button
              onClick={() => { setAddingListField(true) }}
              className="flex items-center gap-1 px-2 py-1 text-xs text-gray-600 hover:text-gray-300 transition-colors"
            >
              <Plus size={10} />
              Add sub-field
            </button>
          )}

          {/* Transforms */}
          <div className="border-t border-border/30 mt-1 pt-1">
            <div className="px-2 py-0.5 text-gray-600 uppercase tracking-wider" style={{ fontSize: '9px' }}>
              Transforms {field.transforms && field.transforms.length > 0 && `(${field.transforms.length})`}
            </div>
            {(field.transforms ?? []).map((t, i) => (
              <div key={i} className="flex items-center gap-1.5 px-2 py-0.5">
                <span className="text-xs font-mono text-purple-400">{describeTransform(t)}</span>
                <button
                  onClick={() => onUpdate({ transforms: (field.transforms ?? []).filter((_, j) => j !== i) })}
                  className="ml-auto text-gray-700 hover:text-red-400"
                >
                  <Trash2 size={9} />
                </button>
              </div>
            ))}
            {addingTransform ? (
              <AddTransformForm
                subFieldNames={field.listFields.map(lf => lf.name)}
                onAdd={t => {
                  onUpdate({ transforms: [...(field.transforms ?? []), t] })
                  setAddingTransform(false)
                }}
                onCancel={() => setAddingTransform(false)}
              />
            ) : (
              <button
                onClick={() => setAddingTransform(true)}
                className="flex items-center gap-1 px-2 py-1 text-xs text-gray-600 hover:text-gray-300 transition-colors"
              >
                <Plus size={9} />
                Add transform
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export function SelectorBuilder({
  pendingElement,
  fields,
  selectedFieldId,
  activeListField,
  selectorResults,
  onAddField,
  onUpdateField,
  onRemoveField,
  onAddListField,
  onRemoveListField,
  onSelectField,
  onActiveListField,
  onHighlightSelector,
  onRequestPick,
  sendToIframe,
  constants,
  onUpdateConstants,
}: SelectorBuilderProps) {
  return (
    <div className="flex-1 overflow-y-auto">
      {pendingElement && (
        <PendingElementPanel
          element={pendingElement}
          onAddField={onAddField}
          onHighlightSelector={onHighlightSelector}
        />
      )}

      {fields.length > 0 && (
        <div>
          <div className="px-3 py-1.5 text-xs text-gray-600 font-medium uppercase tracking-wider border-b border-border">
            Fields ({fields.length})
          </div>
          {fields.map(field => (
            <FieldItem
              key={field.id}
              field={field}
              selected={selectedFieldId === field.id}
              result={selectorResults.get(field.id)}
              onSelect={() => onSelectField(field.id)}
              onRemove={() => onRemoveField(field.id)}
              onUpdate={updates => onUpdateField(field.id, updates)}
              onAddListField={lf => onAddListField(field.id, lf)}
              onRemoveListField={lfId => onRemoveListField(field.id, lfId)}
              activeListField={activeListField}
              onActiveListField={onActiveListField}
              pendingElement={pendingElement}
              onHighlightSelector={onHighlightSelector}
              sendToIframe={sendToIframe}
            />
          ))}
        </div>
      )}

      <div className="border-t border-border">
        <div className="px-3 py-1.5 text-xs text-gray-600 font-medium uppercase tracking-wider flex items-center justify-between">
          <span>Constants {Object.keys(constants).length > 0 && `(${Object.keys(constants).length})`}</span>
          <button
            onClick={() => onUpdateConstants({ ...constants, [`key${Object.keys(constants).length + 1}`]: '' })}
            className="text-gray-600 hover:text-amber-400 transition-colors"
            title="Add constant"
          >
            <Plus size={11} />
          </button>
        </div>
        {Object.keys(constants).length > 0 && (
          <div className="flex flex-col gap-1 px-3 pb-2">
            {Object.entries(constants).map(([k, v]) => (
              <div key={k} className="flex items-center gap-1">
                <input
                  type="text"
                  defaultValue={k}
                  onBlur={e => {
                    const newKey = e.target.value.trim()
                    if (!newKey || newKey === k) return
                    const next = Object.fromEntries(Object.entries(constants).map(([ek, ev]) => ek === k ? [newKey, ev] : [ek, ev]))
                    onUpdateConstants(next)
                  }}
                  className="w-24 bg-surface-3 border border-border rounded px-1.5 py-0.5 text-xs text-amber-300/80 font-mono outline-none focus:border-amber-700/60"
                  placeholder="key"
                />
                <span className="text-gray-700 text-xs shrink-0">=</span>
                <input
                  type="text"
                  value={v}
                  onChange={e => onUpdateConstants({ ...constants, [k]: e.target.value })}
                  className="flex-1 bg-surface-3 border border-border rounded px-1.5 py-0.5 text-xs text-gray-200 outline-none focus:border-amber-700/60 min-w-0"
                  placeholder="value"
                />
                <button
                  onClick={() => { const next = { ...constants }; delete next[k]; onUpdateConstants(next) }}
                  className="text-gray-600 hover:text-red-400 transition-colors shrink-0"
                >
                  <Trash2 size={10} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {!pendingElement && fields.length === 0 && (
        <div className="flex flex-col items-center justify-center gap-3 py-12 px-4 text-center">
          <div className="w-10 h-10 rounded-xl bg-surface-2 flex items-center justify-center">
            <Code size={18} className="text-gray-600" />
          </div>
          <div>
            <p className="text-xs text-gray-500 font-medium">No fields yet</p>
            <p className="text-xs text-gray-600 mt-0.5">Load a page and click an element to start</p>
          </div>
          <button
            onClick={onRequestPick}
            className="text-xs text-blue-400 hover:text-blue-300 transition-colors"
          >
            Enable pick mode →
          </button>
        </div>
      )}
    </div>
  )
}
