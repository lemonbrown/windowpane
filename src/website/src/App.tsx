import { useState, useCallback, useRef, useEffect, useReducer } from 'react'
import { URLBar } from './components/URLBar/URLBar'
import { PagePreview } from './components/PagePreview/PagePreview'
import { SelectorBuilder } from './components/SelectorBuilder/SelectorBuilder'
import { OutputPreview } from './components/OutputPreview/OutputPreview'
import { PipelinePanel } from './components/PipelinePanel/PipelinePanel'
import { PipelineRunner } from './components/PipelineRunner/PipelineRunner'
import { JobsModal } from './components/Jobs/JobsModal'
import { DownloadsModal } from './components/DownloadsModal/DownloadsModal'
import { PublishModal } from './components/PublishModal/PublishModal'
import { MarketplaceModal } from './components/MarketplaceModal/MarketplaceModal'
import { JsonEditorModal } from './components/JsonEditor/JsonEditor'
import { usePipeline } from './hooks/usePipeline'
import { usePlugins } from './hooks/usePlugins'
import { ElementInfo, PickMode, SelectorTestResult, Field, ListField } from './types'

export default function App() {
  const pipeline = usePipeline()
  const { plugins } = usePlugins()
  const storagePlugins = plugins.filter(p => p.category === 'storage')

  // URL bar local state (mirrors active step url while typing)
  const [urlInput, setUrlInput] = useState('')

  // Iframe interaction state
  const [pickMode, setPickMode] = useState<PickMode>('pick')
  const [pendingElement, setPendingElement] = useState<ElementInfo | null>(null)
  const [highlightSelector, setHighlightSelector] = useState('')
  const [selectorResults, setSelectorResults] = useState<Map<string, SelectorTestResult>>(new Map())
  const [selectedFieldId, setSelectedFieldId] = useState<string | null>(null)
  const [extractedData, setExtractedData] = useState<Record<string, unknown> | null>(null)
  const [isExtracting, setIsExtracting] = useState(false)

  const [showRunner, setShowRunner] = useState(false)
  const [showJobs, setShowJobs] = useState(false)
  const [showDownloads, setShowDownloads] = useState(false)
  const [showPublish, setShowPublish] = useState(false)
  const [showMarketplace, setShowMarketplace] = useState(false)
  const [showJsonEditor, setShowJsonEditor] = useState(false)
  const [seenCount, setSeenCount] = useState(0)
  // bump to trigger a seen-count re-fetch
  const [seenRefresh, bumpSeenRefresh] = useReducer((n: number) => n + 1, 0)

  // Fetch seen count whenever project changes or after a run
  useEffect(() => {
    fetch(`http://localhost:5001/api/seen/${pipeline.activeProject.id}/count`)
      .then(r => r.ok ? r.json() : 0)
      .then(setSeenCount)
      .catch(() => setSeenCount(0))
  }, [pipeline.activeProject.id, seenRefresh])

  const handleClearSeen = useCallback(async () => {
    if (!confirm(`Clear ${seenCount} seen item${seenCount !== 1 ? 's' : ''} for "${pipeline.activeProject.name}"?\n\nThis will allow previously scraped items to be re-scraped.`)) return
    await fetch(`http://localhost:5001/api/seen/${pipeline.activeProject.id}`, { method: 'DELETE' })
    setSeenCount(0)
  }, [pipeline.activeProject.id, pipeline.activeProject.name, seenCount])

  const iframeRef = useRef<HTMLIFrameElement>(null)
  const activeStep = pipeline.activeStep

  // Suppress unused variable warning
  void highlightSelector

  // Keep URL bar in sync with active step
  useEffect(() => {
    setUrlInput(activeStep.url)
    setPendingElement(null)
    setSelectedFieldId(null)
    setExtractedData(null)
    setSelectorResults(new Map())
  }, [activeStep.id, activeStep.url])

  const proxyUrl = activeStep.url
    ? `/api/proxy?url=${encodeURIComponent(activeStep.url)}`
    : ''

  const sendToIframe = useCallback((msg: unknown) => {
    iframeRef.current?.contentWindow?.postMessage(msg, '*')
  }, [])

  const handleLoad = useCallback(() => {
    if (!urlInput.trim()) return
    pipeline.updateStep(activeStep.id, { url: urlInput.trim() })
  }, [urlInput, activeStep.id, pipeline])

  const handleNavigate = useCallback((url: string) => {
    pipeline.updateStep(activeStep.id, { url })
  }, [activeStep.id, pipeline])

  const handleElementClicked = useCallback((info: ElementInfo) => {
    setPendingElement(info)
    setSelectedFieldId(null)
  }, [])

  const handleSelectorChange = useCallback((selector: string) => {
    setHighlightSelector(selector)
    sendToIframe({ type: 'highlight-selector', selector })
  }, [sendToIframe])

  const handleAddField = useCallback((field: Field) => {
    pipeline.addField(activeStep.id, field)
    setPendingElement(null)
    setSelectedFieldId(field.id)
  }, [pipeline, activeStep.id])

  const handleAddListField = useCallback((fieldId: string, listField: ListField) => {
    pipeline.addListField(activeStep.id, fieldId, listField)
  }, [pipeline, activeStep.id])

  const handleTestExtract = useCallback(async () => {
    if (!activeStep.url || activeStep.fields.length === 0) return
    setIsExtracting(true)
    // Use the canonical serialization so transforms + parse fns are included
    const fullBp = pipeline.toBlueprint()
    const activeStepBp = (fullBp.steps as Array<{ id: string; fields: Record<string, unknown> }>)
      .find(s => s.id === activeStep.id)
    const blueprint = activeStepBp?.fields ?? {}
    try {
      const res = await fetch('/api/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: activeStep.url, blueprint }),
      })
      const data = await res.json()
      setExtractedData(data)
    } catch (e) {
      setExtractedData({ error: String(e) })
    } finally {
      setIsExtracting(false)
    }
  }, [activeStep, pipeline])

  const handleSelectorTest = useCallback((result: SelectorTestResult) => {
    setSelectorResults(prev => new Map(prev).set(result.fieldId, result))
  }, [])

  // Highlight active field's selector in iframe
  useEffect(() => {
    if (selectedFieldId) {
      const field = activeStep.fields.find(f => f.id === selectedFieldId)
      if (field) sendToIframe({ type: 'highlight-selector', selector: field.selector })
    }
  }, [selectedFieldId, activeStep.fields, sendToIframe])

  const handleStepSelect = useCallback((stepId: string) => {
    pipeline.setActiveStepId(stepId)
    setPickMode('pick')
    sendToIframe({ type: 'set-mode', mode: 'pick' })
  }, [pipeline, sendToIframe])

  const stepFieldCount = activeStep.fields.length

  // Use canonical serialization so Blueprint tab reflects transforms + parse fns
  const _fullBp = pipeline.toBlueprint()
  const _activeStepBp = (_fullBp.steps as Array<{ id: string; fields: Record<string, unknown> }>)
    .find(s => s.id === activeStep.id)
  const activeBlueprint: Record<string, unknown> = _activeStepBp?.fields ?? {}

  // Returns the blueprint JSON string and actions JSON string that are authoritative
  // (raw override when in manual mode, serialized visual state otherwise).
  const getEffectiveJson = useCallback(() => {
    if (pipeline.isManualJson && pipeline.rawBlueprintJson != null) {
      return {
        blueprintJson: pipeline.rawBlueprintJson,
        actionsJson: pipeline.rawActionsJson ?? '[]',
      }
    }
    const bp = pipeline.toBlueprint() as Record<string, unknown>
    const { actions: _actions, ...bpNoActions } = bp
    return {
      blueprintJson: JSON.stringify(bpNoActions),
      actionsJson: JSON.stringify(_actions ?? []),
    }
  }, [pipeline])

  const handleExport = () => {
    const { blueprintJson, actionsJson } = getEffectiveJson()
    const combined = { ...JSON.parse(blueprintJson), actions: JSON.parse(actionsJson) }
    const blob = new Blob([JSON.stringify(combined, null, 2)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = 'pipeline.json'
    a.click()
  }

  return (
    <div className="flex flex-col h-screen bg-surface-0 text-gray-200 overflow-hidden">
      {showRunner && (() => {
        const { blueprintJson, actionsJson } = getEffectiveJson()
        const combinedPipeline = { ...JSON.parse(blueprintJson), actions: JSON.parse(actionsJson) }
        return (
          <PipelineRunner
            pipeline={combinedPipeline}
            pipelineId={pipeline.activeProject.id}
            workflows={pipeline.workflows}
            toWorkflowBlueprint={pipeline.toWorkflowBlueprint}
            onClose={() => { setShowRunner(false); bumpSeenRefresh() }}
          />
        )
      })()}
      {showDownloads && (
        <DownloadsModal onClose={() => setShowDownloads(false)} />
      )}
      {showJobs && (() => {
        const { blueprintJson, actionsJson } = getEffectiveJson()
        return (
          <JobsModal
            currentBlueprintJson={blueprintJson}
            currentActionsJson={actionsJson}
            workflows={pipeline.workflows}
            toWorkflowBlueprint={pipeline.toWorkflowBlueprint}
            onClose={() => setShowJobs(false)}
          />
        )
      })()}
      {showPublish && (() => {
        const { blueprintJson, actionsJson } = getEffectiveJson()
        const combined = { ...JSON.parse(blueprintJson), actions: JSON.parse(actionsJson) }
        return (
          <PublishModal
            projectName={pipeline.activeProject.name}
            blueprintJson={JSON.stringify(combined)}
            onClose={() => setShowPublish(false)}
          />
        )
      })()}
      {showMarketplace && (
        <MarketplaceModal
          onImport={(name, blueprintJson) => {
            pipeline.importProject(name, blueprintJson)
            setShowMarketplace(false)
          }}
          onClose={() => setShowMarketplace(false)}
        />
      )}
      {showJsonEditor && (() => {
        const { blueprintJson, actionsJson } = getEffectiveJson()
        return (
          <JsonEditorModal
            blueprintJson={blueprintJson}
            actionsJson={actionsJson}
            onApply={(bp, act) => { pipeline.setManualJson(bp, act); setShowJsonEditor(false) }}
            onClose={() => setShowJsonEditor(false)}
          />
        )
      })()}
      <URLBar
        url={urlInput}
        loadedUrl={activeStep.url}
        stepType={activeStep.type}
        stepLabel={activeStep.label}
        pickMode={pickMode}
        fieldCount={stepFieldCount}
        isExtracting={isExtracting}
        isManualJson={pipeline.isManualJson}
        onUrlChange={setUrlInput}
        onLoad={handleLoad}
        onPickModeChange={(mode) => {
          setPickMode(mode)
          sendToIframe({ type: 'set-mode', mode })
        }}
        onTestExtract={handleTestExtract}
        onExport={handleExport}
        onRunPipeline={() => setShowRunner(true)}
        onOpenJobs={() => setShowJobs(true)}
        onOpenDownloads={() => setShowDownloads(true)}
        onOpenJsonEditor={() => setShowJsonEditor(true)}
        pipelineStepCount={pipeline.steps.length}
      />

      {pipeline.isManualJson && (
        <div className="flex items-center gap-2 px-4 py-1.5 bg-amber-950/50 border-b border-amber-800/40 shrink-0">
          <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" />
          <span className="text-xs text-amber-400 font-medium">Manual JSON active</span>
          <span className="text-xs text-amber-800">— visual editor changes won't affect runs, jobs or exports</span>
          <div className="flex-1" />
          <button
            onClick={pipeline.clearManualJson}
            className="text-xs text-amber-700 hover:text-amber-500 transition-colors"
          >
            Discard and re-enable visual editor
          </button>
        </div>
      )}

      <div className="flex flex-1 overflow-hidden">
        {/* Pipeline sidebar */}
        <div className="border-r border-border flex flex-col overflow-hidden shrink-0" style={{ width: '210px' }}>
          <PipelinePanel
            projects={pipeline.projects}
            activeProjectId={pipeline.activeProjectId}
            onAddProject={pipeline.addProject}
            onRemoveProject={pipeline.removeProject}
            onRenameProject={pipeline.renameProject}
            onSelectProject={pipeline.setActiveProjectId}
            steps={pipeline.steps}
            activeStepId={pipeline.activeStepId}
            onSelectStep={handleStepSelect}
            onAddPageStep={pipeline.addPageStep}
            onAddFollowStep={pipeline.addFollowStep}
            onRemoveStep={pipeline.removeStep}
            onUpdateStep={pipeline.updateStep}
            onAddWorkflow={pipeline.addWorkflow}
            onRenameWorkflow={pipeline.renameWorkflow}
            onRemoveWorkflow={pipeline.removeWorkflow}
            actions={pipeline.actions}
            onAddAction={pipeline.addAction}
            onRemoveAction={pipeline.removeAction}
            onUpdateAction={pipeline.updateAction}
            storagePlugins={storagePlugins}
            onPublish={() => setShowPublish(true)}
            onBrowse={() => setShowMarketplace(true)}
            seenCount={seenCount}
            onClearSeen={handleClearSeen}
          />
        </div>

        {/* Page Preview */}
        <div className="flex-1 min-w-0 border-r border-border flex flex-col">
          <div className="flex items-center justify-between px-3 py-1.5 bg-surface-1 border-b border-border shrink-0">
            <span className="text-xs text-gray-500 font-mono">PAGE PREVIEW</span>
            {activeStep.type === 'follow' && !activeStep.url && (
              <span className="text-xs text-gray-600 italic">Set a sample URL in the pipeline panel</span>
            )}
            {activeStep.url && (
              <span className="text-xs text-gray-600 truncate max-w-xs">
                {(() => { try { return new URL(activeStep.url).pathname } catch { return activeStep.url.slice(0, 40) } })()}
              </span>
            )}
          </div>
          <PagePreview
            ref={iframeRef}
            proxyUrl={proxyUrl}
            pickMode={pickMode}
            onElementClicked={handleElementClicked}
            onSelectorTestResult={handleSelectorTest}
            onNavigate={handleNavigate}
          />
        </div>

        {/* Selector Builder */}
        <div className="border-r border-border flex flex-col overflow-hidden shrink-0" style={{ width: '320px' }}>
          <div className="flex items-center px-3 py-1.5 bg-surface-1 border-b border-border shrink-0">
            <span className="text-xs text-gray-500 font-mono">SELECTOR BUILDER</span>
            <span className="ml-2 text-xs text-gray-700">— {activeStep.label}</span>
          </div>
          <SelectorBuilder
            pendingElement={pendingElement}
            fields={activeStep.fields}
            selectedFieldId={selectedFieldId}
            activeListField={null}
            selectorResults={selectorResults}
            onAddField={handleAddField}
            onUpdateField={(id, updates) => pipeline.updateField(activeStep.id, id, updates)}
            onRemoveField={(id) => pipeline.removeField(activeStep.id, id)}
            onAddListField={handleAddListField}
            onRemoveListField={(fieldId, lfId) => pipeline.removeListField(activeStep.id, fieldId, lfId)}
            onSelectField={setSelectedFieldId}
            onActiveListField={() => {}}
            onHighlightSelector={handleSelectorChange}
            onRequestPick={() => {
              setPickMode('pick')
              sendToIframe({ type: 'set-mode', mode: 'pick' })
            }}
            sendToIframe={sendToIframe}
            constants={activeStep.constants ?? {}}
            onUpdateConstants={(c) => pipeline.updateStep(activeStep.id, { constants: c })}
          />
        </div>

        {/* Output Preview */}
        <div className="flex flex-col overflow-hidden shrink-0" style={{ width: '300px' }}>
          <div className="flex items-center px-3 py-1.5 bg-surface-1 border-b border-border shrink-0">
            <span className="text-xs text-gray-500 font-mono">OUTPUT PREVIEW</span>
          </div>
          <OutputPreview
            blueprint={activeBlueprint}
            extractedData={extractedData}
            isExtracting={isExtracting}
            fields={activeStep.fields}
            selectorResults={selectorResults}
            fullPipeline={pipeline.toBlueprint()}
            stepCount={pipeline.steps.length}
            metadata={pipeline.activeProject.metadata ?? {}}
            onUpdateMetadata={pipeline.updateMetadata}
          />
        </div>
      </div>
    </div>
  )
}
