import { useId, useState } from 'react'
import { Camera, X } from 'lucide-react'
import { compressImage } from '../../services/supabase/storage.js'

/** Camera/gallery picker with compression. value: File[]; onChange(files). */
export default function PhotoPicker({ value = [], onChange, max = 4, label = 'Add photo' }) {
  const id = useId()
  const [busy, setBusy] = useState(false)
  async function add(e) {
    const files = [...e.target.files]
    e.target.value = ''
    if (!files.length) return
    setBusy(true)
    try {
      const out = []
      for (const f of files.slice(0, max - value.length)) out.push(await compressImage(f))
      onChange([...value, ...out])
    } finally { setBusy(false) }
  }
  return (
    <div>
      <ul className="flex flex-wrap gap-2">
        {value.map((f, i) => (
          <li key={i} className="relative">
            <img src={URL.createObjectURL(f)} alt={`Attachment ${i + 1}`} className="h-20 w-20 rounded-sm border border-line object-cover" onLoad={(e) => URL.revokeObjectURL(e.currentTarget.src)} />
            <button type="button" aria-label={`Remove photo ${i + 1}`} onClick={() => onChange(value.filter((_, j) => j !== i))} className="absolute -right-2 -top-2 grid h-6 w-6 place-items-center rounded-full bg-navy text-white"><X size={12} /></button>
          </li>
        ))}
        {value.length < max && (
          <li>
            <label htmlFor={id} className="grid h-20 w-20 cursor-pointer place-items-center rounded-sm border-2 border-dashed border-slate-300 text-center text-xs font-medium text-slate hover:border-navy hover:text-navy">
              <span><Camera size={20} className="mx-auto" aria-hidden="true" />{busy ? 'Working…' : label}</span>
            </label>
            <input id={id} type="file" accept="image/*" capture="environment" multiple className="sr-only" onChange={add} />
          </li>
        )}
      </ul>
    </div>
  )
}
