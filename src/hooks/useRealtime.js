import { useEffect, useRef } from 'react'
import { supabase } from '../services/supabase/client.js'
import { getActiveOrgId } from '../services/supabase/activeOrg.js'

/** Re-run `onChange` whenever rows in `table` change (debounced). RLS decides which rows each user receives. */
export function useRealtimeTable(table, onChange, { filter, delay = 600, enabled = true } = {}) {
  const cb = useRef(onChange)
  cb.current = onChange
  useEffect(() => {
    if (!supabase || !enabled) return undefined
    let t
    const org = getActiveOrgId()
    const flt = filter || (org ? `org_id=eq.${org}` : undefined)
    const ch = supabase.channel(`rt-${table}-${crypto.randomUUID()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table, ...(flt ? { filter: flt } : {}) }, () => { clearTimeout(t); t = setTimeout(() => cb.current?.(), delay) })
      .subscribe()
    return () => { clearTimeout(t); supabase.removeChannel(ch) }
  }, [table, filter, delay, enabled])
}
