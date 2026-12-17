import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Tiny data-fetching hook: { data, error, loading, reload, setData }.
 * `fn` is re-run when `deps` change. Stale responses are ignored. Keeps previous data while reloading (no flicker).
 */
export function useQuery(fn, deps = [], { enabled = true, initial = null } = {}) {
  const [state, setState] = useState({ data: initial, error: null, loading: enabled })
  const run = useRef(0)
  const fnRef = useRef(fn)
  fnRef.current = fn

  const load = useCallback(async () => {
    const id = ++run.current
    setState((s) => ({ ...s, loading: true, error: null }))
    try {
      const data = await fnRef.current()
      if (id === run.current) setState({ data, error: null, loading: false })
    } catch (error) {
      if (id === run.current) setState((s) => ({ ...s, error, loading: false }))
    }
  }, [])

  useEffect(() => {
    if (enabled) load()
    else setState((s) => ({ ...s, loading: false }))
    return () => { run.current += 1 }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, ...deps])

  const setData = useCallback((updater) => setState((s) => ({ ...s, data: typeof updater === 'function' ? updater(s.data) : updater })), [])
  return { ...state, reload: load, setData }
}
