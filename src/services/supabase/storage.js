import { requireSupabase } from './client.js'
import { friendlyError } from '../../lib/errors.js'
import { requireActiveOrg } from './activeOrg.js'

const MAX_BYTES = 8 * 1024 * 1024

/** Upload under <org-id>/<user-id>/… (avatars: <user-id>/…). The Storage policy allows drivers to write only into their own folder of their own organisation. */
export async function uploadOwn(bucket, userId, file, { prefix = '', name } = {}) {
  if (file.size > MAX_BYTES) throw Object.assign(new Error('That file is larger than 8 MB.'), { friendly: true })
  const ext = (file.name?.split('.').pop() || (file.type?.split('/')[1] ?? 'bin')).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5)
  const base = bucket === 'avatars' ? userId : `${requireActiveOrg()}/${userId}`
  const path = `${base}/${prefix}${name || crypto.randomUUID()}.${ext}`
  const { error } = await requireSupabase().storage.from(bucket).upload(path, file, { contentType: file.type || undefined, upsert: true })
  if (error) throw friendlyError(error)
  return path
}

/** Staff upload (admin-only buckets such as vehicle-documents). */
export async function uploadTo(bucket, path, file) {
  if (file.size > MAX_BYTES * 2) throw Object.assign(new Error('That file is larger than 16 MB.'), { friendly: true })
  const { error } = await requireSupabase().storage.from(bucket).upload(path, file, { contentType: file.type || undefined, upsert: true })
  if (error) throw friendlyError(error)
  return path
}

const urlCache = new Map()
/** Short-lived signed URL for a private object. */
export async function signedUrl(bucket, path, seconds = 600) {
  if (!path) return null
  const key = `${bucket}/${path}`
  const hit = urlCache.get(key)
  if (hit && hit.exp > Date.now() + 15000) return hit.url
  const { data, error } = await requireSupabase().storage.from(bucket).createSignedUrl(path, seconds)
  if (error) return null
  urlCache.set(key, { url: data.signedUrl, exp: Date.now() + seconds * 1000 })
  return data.signedUrl
}

export function dataUrlToBlob(dataUrl) {
  const [meta, b64] = dataUrl.split(',')
  const mime = /data:(.*?);/.exec(meta)?.[1] || 'image/png'
  const bin = atob(b64)
  const arr = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i)
  return new Blob([arr], { type: mime })
}

/** Shrink phone photos before upload (receipts, damage photos) — keeps mobile data use sensible. */
export async function compressImage(file, maxDim = 1600, quality = 0.8) {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') return file
  try {
    const bmp = await createImageBitmap(file)
    const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bmp.width * scale)
    canvas.height = Math.round(bmp.height * scale)
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', quality))
    return blob ? new File([blob], (file.name || 'photo').replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file
  } catch {
    return file
  }
}
