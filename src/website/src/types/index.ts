export interface SelectorCandidate {
  selector: string
  count: number
  score: number
}

export interface ElementInfo {
  tag: string
  id: string
  classes: string[]
  attrs: Record<string, string>
  text: string
  candidates: SelectorCandidate[]
}

export type ExtractType = 'text' | 'html' | 'attr'

export type ParseFn = 'extractNumber' | 'regex' | 'parseDate'

export interface ParseFunction {
  fn: ParseFn
  pattern?: string  // regex: the pattern string
  group?: number    // regex: capture group index (default 1)
  format?: string   // parseDate: date format hint
}

export interface LimitTransform {
  type: 'limit' | 'limitFromEnd'
  n: number
}

export interface SortTransform {
  type: 'sort'
  by?: string
  direction: 'asc' | 'desc'
}

export interface NovelOnlyTransform {
  type: 'novelOnly'
  trackBy: string
}

export type ListTransform = LimitTransform | SortTransform | NovelOnlyTransform

export interface Field {
  id: string
  name: string
  selector: string
  extractType: ExtractType
  attribute: string
  isList: boolean
  listFields: ListField[]
  transforms?: ListTransform[]
  parse?: ParseFunction
}

export interface ListField {
  id: string
  name: string
  selector: string
  extractType: ExtractType
  attribute: string
  parse?: ParseFunction
}

export interface Blueprint {
  url: string
  name: string
  fields: Field[]
}

export type PickMode = 'pick' | 'browse'

export type StepType = 'page' | 'follow'

export interface ActionStep {
  id: string
  label: string
  actionType: 'downloadImages'
  sourceField: string
  urlField: string
  outputField: string
  downloadPath: string
  folderTemplate?: string
  fileNameMode?: 'url' | 'sequential'
  fileNamePadding?: number
  /** Base URL of the storage plugin to upload to inline (e.g. "http://localhost:5006"). */
  uploadPlugin?: string
  /** Blob name prefix template, e.g. "{title}". Resolved against item fields. */
  blobPathTemplate?: string
  /** When true, local file is deleted after a successful upload to the storage plugin. */
  deleteAfterUpload?: boolean
  /** When true, generates/updates a Cubari-compatible index.json in the series root after all uploads complete. */
  cubari?: boolean
}

export interface Project {
  id: string
  name: string
  steps: PipelineStep[]
  actions: ActionStep[]
  activeStepId: string
  updatedAt: number
  fromCommunity?: boolean
  metadata?: Record<string, string>
  /** When true, rawBlueprintJson/rawActionsJson are authoritative for runs, jobs, and exports. Visual editor still works but is disconnected. */
  manualJson?: boolean
  rawBlueprintJson?: string
  rawActionsJson?: string
}

export interface PipelineStep {
  id: string
  type: StepType
  label: string
  // 'page' steps: the URL to load in iframe
  // 'follow' steps: a sample URL to preview (set manually by user)
  url: string
  // Fields extracted from this page (uses existing Field type, isList supported)
  fields: Field[]
  // Static key-value pairs merged into every item this step produces
  constants?: Record<string, string>
  // Only for 'follow' steps — which step+list+urlField to follow
  sourceStepId: string
  sourceListField: string  // name of the list Field in the source step
  sourceUrlField: string   // name of the URL sub-field within that list
  // Optional workflow grouping — steps sharing a workflowId form a named workflow
  workflowId?: string
  workflowLabel?: string
}

export interface WorkflowGroup {
  id: string
  label: string
  steps: PipelineStep[]
}

export interface WorkflowMeta {
  id: string
  label: string
  stepCount: number
}

export interface SelectorTestResult {
  selector: string
  fieldId: string
  count: number
  results: Array<{
    text: string
    html: string
    attrs: Record<string, string>
  }>
}

export type ActiveListField = {
  fieldId: string
  listFieldId: string | null // null = adding new
} | null

export interface DOMNode {
  tag: string
  id: string
  classes: string[]
  attrs: Record<string, string>
  text: string
  children: DOMNode[]
}

export interface SharedPipeline {
  id: string
  name: string
  description: string
  tags: string[]
  author: string
  blueprintJson: string
  publishedAt: string
  updatedAt: string
  downloads: number
  upvotes: number
  downvotes: number
  score: number
}

export interface PublishPipelineRequest {
  name: string
  description: string
  tags: string[]
  author: string
  blueprintJson: string
}
