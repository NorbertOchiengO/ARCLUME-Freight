import { useCallback, useState } from 'react'
import { useToast } from '../contexts/ToastContext.jsx'

/** Wrap an async mutation: tracks `busy`, shows a toast on success/failure, returns the result (or undefined on error). */
export function useAction() {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const run = useCallback(async (fn, { success, onError } = {}) => {
    setBusy(true)
    try {
      const res = await fn()
      if (success) toast.success(typeof success === 'function' ? success(res) : success)
      return res === undefined ? true : res
    } catch (e) {
      if (onError && onError(e) === false) return undefined
      toast.error(e)
      return undefined
    } finally {
      setBusy(false)
    }
  }, [toast])
  return { busy, run }
}
