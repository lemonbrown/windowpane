import { forwardRef, useEffect, useRef, useState } from 'react'
import { ElementInfo, PickMode, SelectorTestResult } from '../../types'
import { MousePointer2 } from 'lucide-react'

interface PagePreviewProps {
  proxyUrl: string
  pickMode: PickMode
  onElementClicked: (info: ElementInfo) => void
  onSelectorTestResult: (result: SelectorTestResult) => void
  onNavigate?: (url: string) => void
}

export const PagePreview = forwardRef<HTMLIFrameElement, PagePreviewProps>(
  ({ proxyUrl, pickMode, onElementClicked, onSelectorTestResult, onNavigate }, ref) => {
    const [isLoading, setIsLoading] = useState(false)
    const [pageReady, setPageReady] = useState(false)
    const [error, setError] = useState<string | null>(null)

    // Local ref so we can validate postMessage source inside the handler
    const localRef = useRef<HTMLIFrameElement | null>(null)

    // Sync both refs to the same iframe element
    const setRef = (el: HTMLIFrameElement | null) => {
      localRef.current = el
      if (typeof ref === 'function') ref(el)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      else if (ref) (ref as any).current = el
    }

    // Listen for postMessage from iframe only — drop anything from other sources
    useEffect(() => {
      const handler = (e: MessageEvent) => {
        // Only trust messages originating from our iframe
        if (e.source !== localRef.current?.contentWindow) return

        const msg = e.data
        if (!msg?.type) return

        if (msg.type === 'page-ready') {
          setIsLoading(false)
          setPageReady(true)
          setError(null)
        }

        if (msg.type === 'element-clicked') {
          onElementClicked(msg.element as ElementInfo)
        }

        if (msg.type === 'test-selector-result' || msg.type === 'selector-result') {
          onSelectorTestResult(msg as SelectorTestResult)
        }

        if (msg.type === 'navigate' && onNavigate) {
          onNavigate(msg.url)
        }

        if (msg.type === 'iframe-error') {
          setError(msg.message)
          setIsLoading(false)
        }
      }

      window.addEventListener('message', handler)
      return () => window.removeEventListener('message', handler)
    }, [onElementClicked, onSelectorTestResult])

    // Reset state when URL changes
    useEffect(() => {
      if (proxyUrl) {
        setIsLoading(true)
        setPageReady(false)
        setError(null)
      }
    }, [proxyUrl])

    if (!proxyUrl) {
      return (
        <div className="flex-1 flex flex-col items-center justify-center gap-4 text-gray-600">
          <div className="w-16 h-16 rounded-2xl bg-surface-2 flex items-center justify-center">
            <MousePointer2 size={28} className="text-gray-600" />
          </div>
          <div className="text-center">
            <p className="text-sm font-medium text-gray-500">Enter a URL to begin</p>
            <p className="text-xs text-gray-600 mt-1">Load a manga page, then click elements to build your scraper</p>
          </div>
        </div>
      )
    }

    return (
      <div className="flex-1 relative overflow-hidden">
        {isLoading && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-surface-0/80 backdrop-blur-sm">
            <div className="flex flex-col items-center gap-3">
              <div className="w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
              <span className="text-xs text-gray-400">Loading page...</span>
            </div>
          </div>
        )}

        {error && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-surface-0/90">
            <div className="max-w-sm text-center p-6">
              <p className="text-red-400 text-sm font-medium mb-2">Failed to load page</p>
              <p className="text-gray-500 text-xs">{error}</p>
              <p className="text-gray-600 text-xs mt-3">Some sites may block proxying. Try a different URL.</p>
            </div>
          </div>
        )}

        {pickMode === 'pick' && pageReady && (
          <div className="absolute top-2 right-2 z-10 bg-blue-600/90 text-white text-xs px-2 py-1 rounded backdrop-blur-sm flex items-center gap-1.5 pointer-events-none">
            <MousePointer2 size={10} />
            <span>Pick mode — click any element</span>
          </div>
        )}

        <iframe
          ref={setRef}
          src={proxyUrl}
          className="w-full h-full border-0"
          style={{ cursor: pickMode === 'pick' ? 'crosshair' : 'default' }}
          sandbox="allow-same-origin allow-scripts allow-forms"
          title="Page preview"
        />
      </div>
    )
  }
)

PagePreview.displayName = 'PagePreview'
