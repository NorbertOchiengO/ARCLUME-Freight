// Every driver write goes through here. Online -> executed immediately. Offline (or network drops mid-call) -> queued with its
// idempotency key and replayed later. Some actions are deliberately ONLINE-ONLY because the server timestamp is the evidence
// (clock in/out) or because they need a live answer (verification codes are checked by the server at submission).
import { requireSupabase } from '../supabase/client.js'
import { friendlyError } from '../../lib/errors.js'
import { queue } from './queue.js'
import { isNetworkError } from './queueCore.js'

const online = () => navigator.onLine !== false

async function uploadAll(uploads) {
  for (const u of uploads) {
    const { error } = await requireSupabase().storage.from(u.bucket).upload(u.path, u.blob, { upsert: true, contentType: u.blob.type || undefined })
    if (error) throw friendlyError(error)
  }
}

/**
 * @returns {{queued:boolean, data?:any, queueId?:string}}
 *  queued:true means "saved on this device, NOT yet on the server".
 */
export async function perform(name, args, { label, uploads = [], queueable = true } = {}) {
  const needQueue = !online()
  if (!needQueue) {
    try {
      await uploadAll(uploads)
      const { data, error } = await requireSupabase().rpc(name, args)
      if (error) throw friendlyError(error)
      return { queued: false, data }
    } catch (e) {
      if (!(isNetworkError(e) && queueable)) throw e
    }
  }
  if (!queueable) throw Object.assign(new Error('This action needs a connection. Please try again when you are online.'), { friendly: true })
  const item = await queue.enqueue({ name, args, label, uploads })
  return { queued: true, queueId: item.id }
}

export const newId = () => crypto.randomUUID()
