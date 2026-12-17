import { useId, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ArrowRight, Check, CircleAlert, LoaderCircle, PackageSearch, Search } from 'lucide-react'
import Section from '../layout/Section.jsx'
import SectionHeading from '../ui/SectionHeading.jsx'
import { demoReferences } from '../../data/demoShipments.js'
import { trackingIntro } from '../../data/content.js'
import { lookupShipment } from '../../lib/tracking.js'
import { validateTrackingReference } from '../../lib/validation.js'
import { env } from '../../lib/env.js'
import { isSupabaseConfigured } from '../../services/supabase/client.js'

const fade = { initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0 }, transition: { duration: 0.2 } }

function Milestone({ item, last }) {
  const done = item.state === 'done' || item.state === 'current'
  return (
    <li className="relative flex gap-4 pb-6 last:pb-0">
      {!last && (
        <span aria-hidden="true" className={`absolute left-[0.6875rem] top-6 h-full w-0.5 ${done && item.state === 'done' ? 'bg-orange' : 'bg-line'}`} />
      )}
      <span
        aria-hidden="true"
        className={`relative z-10 mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full border-2 ${
          item.state === 'pending' ? 'border-line bg-white' : 'border-orange bg-orange text-navy'
        } ${item.state === 'current' ? 'ring-4 ring-orange/25' : ''}`}
      >
        {done && <Check size={13} strokeWidth={3} />}
      </span>
      <div>
        <p className="font-semibold text-navy">
          {item.label}
          {item.state === 'current' && <span className="ml-2 text-xs font-semibold uppercase tracking-wide text-orange-dark">Current</span>}
        </p>
        <p className="text-sm text-slate">{item.detail}</p>
        <p className="mt-0.5 text-sm font-medium text-ink">
          {item.state === 'pending' && item.time !== 'Not yet started' ? `Estimated: ${item.time}` : item.time}
        </p>
      </div>
    </li>
  )
}

function ResultPanel({ shipment }) {
  return (
    <motion.div key={shipment.reference} {...fade}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-slate">{shipment.demo ? 'Demo tracking number' : 'Tracking number'}</p>
          <h3 className="mt-1 text-2xl font-extrabold text-navy">{shipment.reference}</h3>
        </div>
        <p className="rounded-sm bg-navy px-3 py-1.5 text-sm font-semibold text-white">
          <span className="sr-only">Current status: </span>
          {shipment.status}
        </p>
      </div>

      <dl className="mt-6 grid gap-4 border-y border-line py-5 sm:grid-cols-2">
        <div>
          <dt className="text-xs font-semibold uppercase tracking-[0.14em] text-slate">Origin</dt>
          <dd className="mt-1 font-semibold text-navy">{shipment.origin}</dd>
        </div>
        <div>
          <dt className="text-xs font-semibold uppercase tracking-[0.14em] text-slate">Destination</dt>
          <dd className="mt-1 font-semibold text-navy">{shipment.destination}</dd>
        </div>
      </dl>

      <h4 className="mt-6 text-sm font-bold text-navy">Shipment timeline</h4>
      <ol className="mt-4">
        {shipment.milestones.map((item, index) => (
          <Milestone key={item.label} item={item} last={index === shipment.milestones.length - 1} />
        ))}
      </ol>
      {shipment.note && <p className="mt-5 text-sm text-ink">{shipment.note}</p>}
      <p className="mt-5 text-xs text-slate">{shipment.demo ? 'Last demo update' : 'Last updated'}: {shipment.updated}</p>
    </motion.div>
  )
}

export default function TrackingDemo() {
  const inputId = useId()
  const errorId = `${inputId}-error`
  const [reference, setReference] = useState('')
  const [fieldError, setFieldError] = useState('')
  const [status, setStatus] = useState('idle') // idle | loading | found | notfound | code | error
  const [code, setCode] = useState('')
  const [errorMsg, setErrorMsg] = useState('')
  const [shipment, setShipment] = useState(null)
  const requestId = useRef(0)

  async function runLookup(value) {
    const error = validateTrackingReference(value)
    if (error) {
      requestId.current += 1 // cancel any in-flight lookup
      setFieldError(error)
      setStatus('idle')
      setShipment(null)
      return
    }
    setFieldError('')
    setStatus('loading')
    const current = ++requestId.current
    const result = await lookupShipment(value, code)
    if (current !== requestId.current) return // a newer lookup superseded this one
    setShipment(result.outcome === 'found' ? result.shipment : null)
    setErrorMsg(result.message || '')
    setStatus({ found: 'found', not_found: 'notfound', code_required: 'code', error: 'error' }[result.outcome])
  }

  function handleSubmit(event) {
    event.preventDefault()
    runLookup(reference)
  }

  function pickExample(ref) {
    setReference(ref)
    runLookup(ref)
  }

  return (
    <Section id="tracking" labelledBy="tracking-heading" tone="warm">
      <div className="grid gap-10 lg:grid-cols-12 lg:gap-14">
        <div className="lg:col-span-5">
          <SectionHeading id="tracking-heading" {...trackingIntro} />
          <p className="mt-6 inline-flex items-start gap-3 border-l-2 border-orange bg-white px-4 py-3 text-sm text-ink shadow-card">
            <CircleAlert size={18} className="mt-0.5 shrink-0 text-orange-dark" aria-hidden="true" />
            <span>
              {isSupabaseConfigured
                ? <><strong>Status updates, not live GPS.</strong> You see milestones our operations team has recorded; exact vehicle positions are never shown.</>
                : <><strong>Demonstration only.</strong> Not real-time tracking and not connected to any carrier or live network.</>}
            </span>
          </p>
        </div>

        <div className="lg:col-span-7">
          <div className="rounded-sm border border-line bg-white p-5 shadow-card sm:p-8">
            <form onSubmit={handleSubmit} noValidate>
              <label htmlFor={inputId} className="text-sm font-semibold text-navy">
                Tracking reference
              </label>
              <div className="mt-2 flex flex-col gap-3 sm:flex-row">
                <input
                  id={inputId}
                  type="text"
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                  placeholder={isSupabaseConfigured ? 'e.g. ARF-SHP-2026-0001' : 'e.g. ARF-2048'}
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  aria-invalid={fieldError ? 'true' : 'false'}
                  aria-describedby={fieldError ? errorId : undefined}
                  className={`block min-h-12 w-full flex-1 rounded-sm border bg-white px-3.5 text-base uppercase text-ink placeholder:normal-case placeholder:text-slate/70 focus:border-navy-2 focus-visible:outline-offset-0 ${
                    fieldError ? 'border-red-600' : 'border-slate-300'
                  }`}
                />
                <button
                  type="submit"
                  disabled={status === 'loading'}
                  className="inline-flex min-h-12 items-center justify-center gap-2 rounded-sm bg-navy px-6 font-semibold text-white transition-colors hover:bg-navy-2 disabled:cursor-not-allowed disabled:opacity-70"
                >
                  {status === 'loading' ? (
                    <LoaderCircle size={18} className="animate-spin" aria-hidden="true" />
                  ) : (
                    <Search size={18} aria-hidden="true" />
                  )}
                  {status === 'loading' ? 'Checking…' : 'Track Shipment'}
                </button>
              </div>
              {fieldError && (
                <p id={errorId} className="mt-2 text-sm font-medium text-red-700">
                  {fieldError}
                </p>
              )}
              {status === 'code' && (
                <div className="mt-4">
                  <label htmlFor={`${inputId}-code`} className="text-sm font-semibold text-navy">Access code</label>
                  <input id={`${inputId}-code`} type="text" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" autoCapitalize="characters"
                    className="mt-2 block min-h-12 w-full rounded-sm border border-slate-300 bg-white px-3.5 text-base uppercase focus:border-navy-2 focus-visible:outline-offset-0 sm:w-64" />
                  <p className="mt-1 text-xs text-slate">This shipment needs the access code from your booking confirmation. Then choose Track Shipment again.</p>
                </div>
              )}
              {env.demoTracking && (
              <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate">
                Try a demo reference:
                {demoReferences.map((ref) => (
                  <button
                    key={ref}
                    type="button"
                    onClick={() => pickExample(ref)}
                    disabled={status === 'loading'}
                    className="rounded-sm border border-line bg-warm px-2.5 py-1 font-semibold text-navy hover:border-navy-2 disabled:opacity-60"
                  >
                    {ref}
                  </button>
                ))}
              </p>
              )}
            </form>

            {/* Always-mounted live region so state changes are announced. */}
            <div aria-live="polite" className="mt-6 min-h-40 border-t border-line pt-6">
              <AnimatePresence mode="wait">
                {status === 'idle' && (
                  <motion.div key="idle" {...fade} className="flex items-center gap-4 text-slate">
                    <PackageSearch size={32} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />
                    <p>{isSupabaseConfigured ? 'Enter your tracking reference above to see your shipment’s status and timeline.' : 'Enter a demo reference above to see an example shipment status and timeline.'}</p>
                  </motion.div>
                )}
                {status === 'loading' && (
                  <motion.p key="loading" {...fade} className="flex items-center gap-3 text-slate">
                    <LoaderCircle size={20} className="animate-spin" aria-hidden="true" />
                    Checking…
                  </motion.p>
                )}
                {status === 'notfound' && (
                  <motion.div key="notfound" {...fade} role="alert" className="flex items-start gap-4">
                    <CircleAlert size={28} className="shrink-0 text-red-700" aria-hidden="true" />
                    <div>
                      <p className="font-semibold text-navy">We couldn’t find that reference.</p>
                      <p className="mt-1 text-slate">
                        “{reference.trim().toUpperCase()}” didn’t match a shipment. Check for typos, or contact us with your booking details.
                      </p>
                    </div>
                  </motion.div>
                )}
                {status === 'code' && (
                  <motion.p key="code" {...fade} className="text-slate">An access code is required for this shipment — enter it above and track again.</motion.p>
                )}
                {status === 'error' && (
                  <motion.div key="error" {...fade} role="alert" className="flex items-start gap-4">
                    <CircleAlert size={28} className="shrink-0 text-red-700" aria-hidden="true" />
                    <p className="text-slate">{errorMsg || 'We could not check that reference right now. Please try again shortly.'}</p>
                  </motion.div>
                )}
                {status === 'found' && shipment && <ResultPanel key={shipment.reference} shipment={shipment} />}
              </AnimatePresence>
            </div>
          </div>
          <p className="mt-3 flex items-center gap-2 text-xs text-slate">
            <ArrowRight size={13} aria-hidden="true" /> {isSupabaseConfigured ? 'Only customer-safe milestones are shown here.' : 'All records above are fictional and stored locally in this demo.'}
          </p>
        </div>
      </div>
    </Section>
  )
}
