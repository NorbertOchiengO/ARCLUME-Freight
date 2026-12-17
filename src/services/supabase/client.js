import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

/** True when the public Supabase variables are present. The public website still works without them (demo mode). */
export const isSupabaseConfigured = Boolean(url && anonKey && !url.includes('YOUR-PROJECT-REF'))

// Only the public anon key is ever used in the browser; RLS protects the data.
export const supabase = isSupabaseConfigured
  ? createClient(url, anonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'arclume-auth' },
      realtime: { params: { eventsPerSecond: 10 } },
    })
  : null

export function requireSupabase() {
  if (!supabase) {
    throw new Error('The backend is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to your .env file.')
  }
  return supabase
}
