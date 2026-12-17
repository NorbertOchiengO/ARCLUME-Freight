import { useEffect, useImperativeHandle, useRef, useState, forwardRef } from 'react'
import { Eraser } from 'lucide-react'
import Btn from './Btn.jsx'

/** Canvas signature capture (pointer events: mouse, touch, pen). `ref.current.toBlob()` -> PNG Blob | null if blank. */
const SignaturePad = forwardRef(function SignaturePad({ height = 180, onChange, label = 'Sign here' }, ref) {
  const canvas = useRef(null)
  const drawing = useRef(false)
  const [empty, setEmpty] = useState(true)

  useEffect(() => {
    const c = canvas.current
    const ratio = Math.max(window.devicePixelRatio || 1, 1)
    const w = c.offsetWidth
    c.width = w * ratio; c.height = height * ratio
    const ctx = c.getContext('2d')
    ctx.scale(ratio, ratio)
    ctx.lineWidth = 2.2; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#14263d'
  }, [height])

  const pos = (e) => { const r = canvas.current.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] }
  const down = (e) => { e.preventDefault(); canvas.current.setPointerCapture(e.pointerId); drawing.current = true; const ctx = canvas.current.getContext('2d'); const [x, y] = pos(e); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 0.01, y); ctx.stroke() }
  const move = (e) => { if (!drawing.current) return; const ctx = canvas.current.getContext('2d'); const [x, y] = pos(e); ctx.lineTo(x, y); ctx.stroke(); if (empty) { setEmpty(false); onChange?.(false) } }
  const up = () => { drawing.current = false }
  const clear = () => { const c = canvas.current; c.getContext('2d').clearRect(0, 0, c.width, c.height); setEmpty(true); onChange?.(true) }

  useImperativeHandle(ref, () => ({
    clear,
    isEmpty: () => empty,
    toBlob: () => new Promise((resolve) => { if (empty) return resolve(null); canvas.current.toBlob((b) => resolve(b), 'image/png') }),
  }))

  return (
    <div>
      <div className="relative rounded-sm border-2 border-dashed border-slate-300 bg-white">
        <canvas ref={canvas} role="img" aria-label={label} style={{ height, touchAction: 'none' }} className="block w-full cursor-crosshair"
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
        {empty && <span className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-slate/70">{label}</span>}
      </div>
      <div className="mt-2 flex justify-end"><Btn size="sm" icon={Eraser} onClick={clear} disabled={empty}>Clear</Btn></div>
    </div>
  )
})
export default SignaturePad
