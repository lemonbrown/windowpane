import { useState, useCallback, useEffect, useMemo } from 'react'
import { PipelineStep, StepType, Field, ListField, Project, ActionStep, ExtractType, WorkflowMeta } from '../types'

const makeStepId = () => `step_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
const makeWorkflowId = () => `wf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`

const blankStep = (type: StepType, label: string): PipelineStep => ({
  id: makeStepId(),
  type,
  label,
  url: '',
  fields: [],
  sourceStepId: '',
  sourceListField: '',
  sourceUrlField: '',
})

// Migrate any projects that have ungrouped steps (no workflowId) into a default "Workflow 1"
const migrateUngrouped = (projects: Project[]): Project[] =>
  projects.map(p => {
    if (p.steps.every(s => s.workflowId)) return p
    const wfId = makeWorkflowId()
    return {
      ...p,
      steps: p.steps.map(s => s.workflowId ? s : { ...s, workflowId: wfId, workflowLabel: 'Workflow 1' }),
    }
  })

export function usePipeline() {
  const [projects, setProjects] = useState<Project[]>(() => {
    try {
      const saved = localStorage.getItem('windowpane_projects')
      if (saved) return migrateUngrouped(JSON.parse(saved))
    } catch (_) {}

    // Migration from old version
    const oldStepsStr = localStorage.getItem('windowpane_steps')
    const oldActiveId = localStorage.getItem('windowpane_active_step')

    if (oldStepsStr) {
      try {
        const parsed = JSON.parse(oldStepsStr)
        if (parsed && Array.isArray(parsed) && parsed.length > 0) {
          return migrateUngrouped([{
            id: 'default',
            name: 'Default Pipeline',
            steps: parsed,
            actions: [],
            activeStepId: oldActiveId || parsed[0].id,
            updatedAt: Date.now()
          }])
        }
      } catch (_) {}
    }

    const wfId = makeWorkflowId()
    const first = { ...blankStep('page', 'Start'), id: 'step_start', workflowId: wfId, workflowLabel: 'Workflow 1' }
    return [{
      id: 'default',
      name: 'Default Pipeline',
      steps: [first],
      actions: [],
      activeStepId: 'step_start',
      updatedAt: Date.now()
    }]
  })
  
  const [activeProjectId, setActiveProjectId] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('windowpane_active_project')
      if (saved) return saved
    } catch (_) {}
    return 'default'
  })

  // Synchronize localStorage
  useEffect(() => {
    localStorage.setItem('windowpane_projects', JSON.stringify(projects))
  }, [projects])

  useEffect(() => {
    if (activeProjectId) localStorage.setItem('windowpane_active_project', activeProjectId)
  }, [activeProjectId])

  const activeProject = projects.find(p => p.id === activeProjectId) ?? projects[0]
  
  const activeStepId = activeProject.activeStepId
  const steps = activeProject.steps
  const activeStep = steps.find(s => s.id === activeStepId) ?? steps[0]

  // Project mutators
  const addProject = useCallback((name: string) => {
    const id = `proj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
    const wfId = makeWorkflowId()
    const first = { ...blankStep('page', 'Start'), workflowId: wfId, workflowLabel: 'Workflow 1' }
    setProjects(prev => [...prev, {
      id,
      name,
      steps: [first],
      actions: [],
      activeStepId: first.id,
      updatedAt: Date.now()
    }])
    setActiveProjectId(id)
  }, [])

  const removeProject = useCallback((id: string) => {
    setProjects(prev => {
      const next = prev.filter(p => p.id !== id)
      if (next.length === 0) {
        const wfId = makeWorkflowId()
        const first = { ...blankStep('page', 'Start'), id: 'step_start', workflowId: wfId, workflowLabel: 'Workflow 1' }
        next.push({
          id: 'default',
          name: 'Default Pipeline',
          steps: [first],
          actions: [],
          activeStepId: 'step_start',
          updatedAt: Date.now()
        })
      }
      if (activeProjectId === id) setTimeout(() => setActiveProjectId(next[0].id), 0)
      return next
    })
  }, [activeProjectId])

  const renameProject = useCallback((id: string, name: string) => {
    setProjects(prev => prev.map(p => p.id === id ? { ...p, name, updatedAt: Date.now() } : p))
  }, [])



  const _setSteps = useCallback((updater: PipelineStep[] | ((prev: PipelineStep[]) => PipelineStep[])) => {
    setProjects(prev => prev.map(p => {
      if (p.id === activeProjectId) {
        return {
          ...p,
          steps: typeof updater === 'function' ? updater(p.steps) : updater,
          updatedAt: Date.now()
        }
      }
      return p
    }))
  }, [activeProjectId])

  const _setActiveStepId = useCallback((idOrUpdater: string | ((prev: string) => string)) => {
    setProjects(prev => prev.map(p => {
      if (p.id === activeProjectId) {
        return {
          ...p,
          activeStepId: typeof idOrUpdater === 'function' ? idOrUpdater(p.activeStepId) : idOrUpdater,
          updatedAt: Date.now()
        }
      }
      return p
    }))
  }, [activeProjectId])

  const updateStep = useCallback((id: string, updates: Partial<PipelineStep>) => {
    _setSteps(prev => prev.map(s => s.id === id ? { ...s, ...updates } : s))
  }, [_setSteps])

  const addPageStep = useCallback((workflowId?: string) => {
    const targetWfId = workflowId ?? activeStep.workflowId
    const step = blankStep('page', 'Step')
    _setSteps(prev => {
      const wfLabel = targetWfId
        ? prev.find(s => s.workflowId === targetWfId)?.workflowLabel
        : undefined
      const newStep: PipelineStep = {
        ...step,
        label: `Step ${prev.length + 1}`,
        ...(targetWfId ? { workflowId: targetWfId, workflowLabel: wfLabel } : {}),
      }
      _setActiveStepId(newStep.id)
      if (targetWfId) {
        let lastIdx = -1
        for (let i = 0; i < prev.length; i++) {
          if (prev[i].workflowId === targetWfId) lastIdx = i
        }
        const next = [...prev]
        next.splice(lastIdx + 1, 0, newStep)
        return next
      }
      return [...prev, newStep]
    })
    return step.id
  }, [_setSteps, _setActiveStepId, activeStep.workflowId])

  const addFollowStep = useCallback((sourceStepId: string, sourceListField: string, sourceUrlField: string) => {
    const sourceStep = steps.find(s => s.id === sourceStepId)
    const step: PipelineStep = {
      ...blankStep('follow', `${sourceListField} pages`),
      sourceStepId,
      sourceListField,
      sourceUrlField,
      ...(sourceStep?.workflowId ? { workflowId: sourceStep.workflowId, workflowLabel: sourceStep.workflowLabel } : {}),
    }
    _setSteps(prev => {
      const idx = prev.findIndex(s => s.id === sourceStepId)
      const next = [...prev]
      next.splice(idx + 1, 0, step)
      return next
    })
    _setActiveStepId(step.id)
    return step.id
  }, [_setSteps, _setActiveStepId, steps])

  const removeStep = useCallback((id: string) => {
    _setSteps(prev => {
      const next = prev.filter(s => s.id !== id)
      if (next.length > 0) return next
      const wfId = makeWorkflowId()
      return [{ ...blankStep('page', 'Start'), id: 'step_start', workflowId: wfId, workflowLabel: 'Workflow 1' }]
    })
    _setActiveStepId(prev => prev === id ? 'step_start' : prev)
  }, [_setSteps, _setActiveStepId])

  // ── Action operations ──

  const actions: ActionStep[] = activeProject.actions ?? []

  const addAction = useCallback((actionType: ActionStep['actionType']) => {
    const id = `action_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
    const action: ActionStep = {
      id,
      label: 'Download Images',
      actionType,
      sourceField: '',
      urlField: '',
      outputField: 'localPaths',
      downloadPath: 'downloads',
      folderTemplate: '',
      fileNameMode: 'url',
      fileNamePadding: 3,
    }
    setProjects(prev => prev.map(p =>
      p.id === activeProjectId
        ? { ...p, actions: [...(p.actions ?? []), action], updatedAt: Date.now() }
        : p
    ))
    return id
  }, [activeProjectId])

  const removeAction = useCallback((id: string) => {
    setProjects(prev => prev.map(p =>
      p.id === activeProjectId
        ? { ...p, actions: (p.actions ?? []).filter(a => a.id !== id), updatedAt: Date.now() }
        : p
    ))
  }, [activeProjectId])

  const updateAction = useCallback((id: string, updates: Partial<ActionStep>) => {
    setProjects(prev => prev.map(p =>
      p.id === activeProjectId
        ? { ...p, actions: (p.actions ?? []).map(a => a.id === id ? { ...a, ...updates } : a), updatedAt: Date.now() }
        : p
    ))
  }, [activeProjectId])

  // ── Field operations (all scoped to a stepId) ──

  const addField = useCallback((stepId: string, field: Field) => {
    _setSteps(prev => prev.map(s =>
      s.id === stepId
        ? { ...s, fields: [...s.fields.filter(f => f.id !== field.id), field] }
        : s
    ))
  }, [_setSteps])

  const updateField = useCallback((stepId: string, fieldId: string, updates: Partial<Field>) => {
    _setSteps(prev => prev.map(s =>
      s.id === stepId
        ? { ...s, fields: s.fields.map(f => f.id === fieldId ? { ...f, ...updates } : f) }
        : s
    ))
  }, [_setSteps])

  const removeField = useCallback((stepId: string, fieldId: string) => {
    _setSteps(prev => prev.map(s =>
      s.id === stepId ? { ...s, fields: s.fields.filter(f => f.id !== fieldId) } : s
    ))
  }, [_setSteps])

  const addListField = useCallback((stepId: string, fieldId: string, listField: ListField) => {
    _setSteps(prev => prev.map(s =>
      s.id === stepId
        ? {
            ...s,
            fields: s.fields.map(f =>
              f.id === fieldId
                ? { ...f, listFields: [...(f.listFields || []).filter(lf => lf.id !== listField.id), listField] }
                : f
            ),
          }
        : s
    ))
  }, [_setSteps])

  const removeListField = useCallback((stepId: string, fieldId: string, listFieldId: string) => {
    _setSteps(prev => prev.map(s =>
      s.id === stepId
        ? {
            ...s,
            fields: s.fields.map(f =>
              f.id === fieldId
                ? { ...f, listFields: (f.listFields || []).filter(lf => lf.id !== listFieldId) }
                : f
            ),
          }
        : s
    ))
  }, [_setSteps])

  // ── Blueprint serialization ──

  const serializeFields = (fields: Field[]): Record<string, unknown> => {
    const result: Record<string, unknown> = {}
    for (const field of fields) {
      if (field.isList) {
        const listFields: Record<string, unknown> = {}
        for (const lf of field.listFields || []) {
          const lfDef: Record<string, unknown> = lf.extractType === 'attr'
            ? { selector: lf.selector, extract: 'attr', attribute: lf.attribute }
            : { selector: lf.selector, extract: lf.extractType }
          if (lf.parse) lfDef.parse = lf.parse
          listFields[lf.name] = lfDef
        }
        const fieldDef: Record<string, unknown> = {
          selector: field.selector, type: 'list', fields: listFields,
          extract: field.extractType, attribute: field.attribute,
        }
        if (field.transforms && field.transforms.length > 0) fieldDef.transforms = field.transforms
        result[field.name] = fieldDef
      } else {
        const scalarDef: Record<string, unknown> = field.extractType === 'attr'
          ? { selector: field.selector, extract: 'attr', attribute: field.attribute }
          : { selector: field.selector, extract: field.extractType }
        if (field.parse) scalarDef.parse = field.parse
        result[field.name] = scalarDef
      }
    }
    return result
  }

  const updateMetadata = useCallback((metadata: Record<string, string>) => {
    setProjects(prev => prev.map(p =>
      p.id === activeProjectId ? { ...p, metadata, updatedAt: Date.now() } : p
    ))
  }, [activeProjectId])

  const toBlueprint = useCallback((): Record<string, unknown> => ({
    ...(activeProject.metadata && Object.keys(activeProject.metadata).length > 0
      ? { metadata: activeProject.metadata }
      : {}),
    steps: steps.map(step => ({
      id: step.id,
      type: step.type,
      label: step.label,
      ...(step.type === 'page'
        ? { url: step.url }
        : {
            from: { step: step.sourceStepId, list: step.sourceListField, urlField: step.sourceUrlField },
            sampleUrl: step.url,
          }),
      ...(step.constants && Object.keys(step.constants).length > 0 ? { constants: step.constants } : {}),
      fields: serializeFields(step.fields),
    })),
    actions: (activeProject.actions ?? []).map(action => ({
      id: action.id,
      type: action.actionType,
      label: action.label,
      sourceField: action.sourceField,
      urlField: action.urlField,
      outputField: action.outputField,
      downloadPath: action.downloadPath,
      ...(action.folderTemplate ? { folderTemplate: action.folderTemplate } : {}),
      fileNameMode: action.fileNameMode ?? 'url',
      ...((action.fileNameMode ?? 'url') === 'sequential'
        ? { fileNamePadding: action.fileNamePadding ?? 3 }
        : {}),
      ...(action.uploadPlugin ? { uploadPlugin: action.uploadPlugin } : {}),
      ...(action.blobPathTemplate ? { blobPathTemplate: action.blobPathTemplate } : {}),
      ...(action.deleteAfterUpload ? { deleteAfterUpload: true } : {}),
      ...(action.cubari ? { cubari: true } : {}),
    })),
  }), [steps, activeProject.actions])
  const toWorkflowBlueprint = useCallback((workflowId: string | null): Record<string, unknown> => {
    const filteredSteps = workflowId
      ? steps.filter(s => s.workflowId === workflowId)
      : steps
    return {
      ...(activeProject.metadata && Object.keys(activeProject.metadata).length > 0
        ? { metadata: activeProject.metadata }
        : {}),
      steps: filteredSteps.map(step => ({
        id: step.id,
        type: step.type,
        label: step.label,
        ...(step.type === 'page'
          ? { url: step.url }
          : {
              from: { step: step.sourceStepId, list: step.sourceListField, urlField: step.sourceUrlField },
              sampleUrl: step.url,
            }),
        ...(step.constants && Object.keys(step.constants).length > 0 ? { constants: step.constants } : {}),
        fields: serializeFields(step.fields),
      })),
      actions: (activeProject.actions ?? []).map(action => ({
        id: action.id,
        type: action.actionType,
        label: action.label,
        sourceField: action.sourceField,
        urlField: action.urlField,
        outputField: action.outputField,
        downloadPath: action.downloadPath,
        ...(action.folderTemplate ? { folderTemplate: action.folderTemplate } : {}),
        fileNameMode: action.fileNameMode ?? 'url',
        ...((action.fileNameMode ?? 'url') === 'sequential'
          ? { fileNamePadding: action.fileNamePadding ?? 3 }
          : {}),
        ...(action.uploadPlugin ? { uploadPlugin: action.uploadPlugin } : {}),
        ...(action.blobPathTemplate ? { blobPathTemplate: action.blobPathTemplate } : {}),
        ...(action.deleteAfterUpload ? { deleteAfterUpload: true } : {}),
        ...(action.cubari ? { cubari: true } : {}),
      })),
    }
  }, [steps, activeProject.actions, activeProject.metadata])

  // ── Derive workflow list ──
  const workflows = useMemo((): WorkflowMeta[] => {
    const seen = new Map<string, { label: string; count: number }>()
    for (const s of steps) {
      if (!s.workflowId) continue
      const entry = seen.get(s.workflowId)
      if (entry) { entry.count++ }
      else seen.set(s.workflowId, { label: s.workflowLabel ?? s.workflowId.slice(0, 8), count: 1 })
    }
    return Array.from(seen.entries()).map(([id, { label, count }]) => ({ id, label, stepCount: count }))
  }, [steps])


  const importProject = useCallback((name: string, blueprintJson: string) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const deserializeFields = (fields: Record<string, any>): Field[] =>
      Object.entries(fields || {}).map(([fieldName, def]) => {
        const id = `field_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
        if (def.type === 'list') {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const listFields: ListField[] = Object.entries(def.fields || {}).map(([lfName, lfDef]: [string, any]) => ({
            id: `lf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            name: lfName,
            selector: lfDef.selector || '',
            extractType: (lfDef.extract as ExtractType) || 'text',
            attribute: lfDef.attribute || '',
            parse: lfDef.parse,
          }))
          return {
            id,
            name: fieldName,
            selector: def.selector || '',
            extractType: (def.extract as ExtractType) || 'text',
            attribute: def.attribute || '',
            isList: true,
            listFields,
            transforms: def.transforms,
          }
        }
        return {
          id,
          name: fieldName,
          selector: def.selector || '',
          extractType: (def.extract as ExtractType) || 'text',
          attribute: def.attribute || '',
          isList: false,
          listFields: [],
        }
      })

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bp: any = JSON.parse(blueprintJson)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const steps: PipelineStep[] = (bp.steps || []).map((step: any) => ({
      id: makeStepId(),
      type: (step.type as StepType) || 'page',
      label: step.label || 'Step',
      url: step.url || step.sampleUrl || '',
      fields: deserializeFields(step.fields || {}),
      sourceStepId: step.from?.step || '',
      sourceListField: step.from?.list || '',
      sourceUrlField: step.from?.urlField || '',
    }))
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const actions: ActionStep[] = (bp.actions || []).map((action: any) => ({
      id: `action_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label: action.label || 'Action',
      actionType: action.type || 'downloadImages',
      sourceField: action.sourceField || '',
      urlField: action.urlField || '',
      outputField: action.outputField || 'localPaths',
      downloadPath: action.downloadPath || 'downloads',
    }))

    const id = `proj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
    const activeStepId = steps[0]?.id || 'step_start'
    setProjects(prev => [...prev, { id, name, steps, actions, activeStepId, updatedAt: Date.now(), fromCommunity: true }])
    setActiveProjectId(id)
  }, [])

  // ── Manual JSON override ──

  const setManualJson = useCallback((blueprintJson: string, actionsJson: string) => {
    setProjects(prev => prev.map(p =>
      p.id === activeProjectId
        ? { ...p, manualJson: true, rawBlueprintJson: blueprintJson, rawActionsJson: actionsJson, updatedAt: Date.now() }
        : p
    ))
  }, [activeProjectId])

  const clearManualJson = useCallback(() => {
    setProjects(prev => prev.map(p =>
      p.id === activeProjectId
        ? { ...p, manualJson: false, rawBlueprintJson: undefined, rawActionsJson: undefined, updatedAt: Date.now() }
        : p
    ))
  }, [activeProjectId])

  // ── Workflow operations ──

  const addWorkflow = useCallback((label: string) => {
    const wfId = makeWorkflowId()
    const step = blankStep('page', 'Start')
    _setSteps(prev => {
      const newStep: PipelineStep = { ...step, workflowId: wfId, workflowLabel: label }
      _setActiveStepId(newStep.id)
      return [...prev, newStep]
    })
    return wfId
  }, [_setSteps, _setActiveStepId])

  const renameWorkflow = useCallback((workflowId: string, newLabel: string) => {
    _setSteps(prev => prev.map(s =>
      s.workflowId === workflowId ? { ...s, workflowLabel: newLabel } : s
    ))
  }, [_setSteps])

  const removeWorkflow = useCallback((workflowId: string) => {
    const removedIds = new Set(steps.filter(s => s.workflowId === workflowId).map(s => s.id))
    _setSteps(prev => {
      const next = prev.filter(s => s.workflowId !== workflowId)
      if (next.length === 0) {
        const wfId = makeWorkflowId()
        return [{ ...blankStep('page', 'Start'), id: 'step_start', workflowId: wfId, workflowLabel: 'Workflow 1' }]
      }
      return next
    })
    _setActiveStepId(prev => {
      if (removedIds.has(prev)) {
        return steps.find(s => s.workflowId !== workflowId)?.id ?? 'step_start'
      }
      return prev
    })
  }, [_setSteps, _setActiveStepId, steps])

  // Returns list fields that have a URL-like sub-field (candidates for "follow")
  const getFollowable = useCallback((stepId: string) => {
    const step = steps.find(s => s.id === stepId)
    if (!step) return []
    return step.fields
      .filter(f => f.isList)
      .flatMap(f => {
        if (!f.listFields || f.listFields.length === 0) {
          if (f.extractType === 'attr' && (f.attribute === 'href' || f.attribute === 'src')) {
            return [{ listFieldName: f.name, urlFieldName: f.attribute, listFieldId: f.id }]
          }
          return []
        }
        return f.listFields
          .filter(lf =>
            lf.name === 'url' || lf.name === 'href' || lf.name === 'link' ||
            (lf.extractType === 'attr' && (lf.attribute === 'href' || lf.attribute === 'src'))
          )
          .map(lf => ({ listFieldName: f.name, urlFieldName: lf.name, listFieldId: f.id }))
      })
  }, [steps])

  return {
    projects,
    activeProject,
    activeProjectId,
    addProject,
    removeProject,
    renameProject,
    setActiveProjectId,
    steps,
    activeStep,
    activeStepId,
    setActiveStepId: _setActiveStepId,
    updateStep,
    addPageStep,
    addFollowStep,
    removeStep,
    addField,
    updateField,
    removeField,
    addListField,
    removeListField,
    toBlueprint,
    toWorkflowBlueprint,
    workflows,
    updateMetadata,
    importProject,
    getFollowable,
    addWorkflow,
    renameWorkflow,
    removeWorkflow,
    actions,
    addAction,
    removeAction,
    updateAction,
    isManualJson: activeProject.manualJson === true,
    rawBlueprintJson: activeProject.rawBlueprintJson,
    rawActionsJson: activeProject.rawActionsJson,
    setManualJson,
    clearManualJson,
  }
}
