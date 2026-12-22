import { useState } from 'react'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { useToast } from '../../contexts/ToastContext.jsx'
import { useQuery } from '../../hooks/useQuery.js'
import { useDriverBundle } from '../../hooks/useDriverBundle.js'
import { listIncidents } from '../../services/incidents/incidentsService.js'
import { perform, newId } from '../../services/offline/driverActions.js'
import { currentPosition } from '../../services/tracking/gpsTracker.js'
import { fmtDateTime, titleCase } from '../../lib/format.js'
import { INCIDENT_STATUS } from '../../lib/status.js'
import { Alert, Btn, Card, EmptyState, Field, PhotoPicker, StatusBadge } from '../../components/app/index.js'
import { Big, Section } from './ui.jsx'
import { ownPath } from '../../services/supabase/helpers.js'

const TYPES = ['accident', 'breakdown', 'cargo_damage', 'road_closure', 'failed_delivery', 'customer_unavailable', 'unexpected_expense', 'other']

export default function Incidents() {
  const { profile } = useAuth()
  const toast = useToast()
  const b = useDriverBundle()
  const list = useQuery(() => listIncidents().catch(() => []), [])
  const [f, setF] = useState({ type: 'breakdown', severity: 'medium', description: '' })
  const [photos, setPhotos] = useState([])
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const activeRun = b.data?.assignments.find((a) => a.trip?.status === 'in_progress')

  async function submit(e) {
    e.preventDefault(); setBusy(true)
    try {
      const cid = newId()
      const pos = await currentPosition(4000)
      const uploads = photos.map((p, i) => ({ bucket: 'incident-photos', path: ownPath(profile.id, `inc-${cid}-${i}.jpg`), blob: p }))
      const r = await perform('report_incident', { p_type: f.type, p_severity: f.severity, p_description: f.description, p_trip: activeRun?.trip?.id || null, p_shipment: null, p_lat: pos?.lat ?? null, p_lng: pos?.lng ?? null,
        p_photo_paths: uploads.map((u) => u.path), p_client_id: cid, p_occurred_at: new Date().toISOString() }, { label: `Incident: ${titleCase(f.type)}`, uploads })
      toast[r.queued ? 'warning' : 'success'](r.queued ? 'Saved on this device — dispatch has NOT been told yet. Call them if it is urgent.' : 'Dispatch has been notified')
      setF({ type: 'breakdown', severity: 'medium', description: '' }); setPhotos([]); list.reload()
    } catch (x) { toast.error(x) } finally { setBusy(false) }
  }
  return (
    <>
      <Big>Report a problem</Big>
      <Alert tone="warning" className="mb-4" title="In an emergency">Call emergency services first. This form informs dispatch; it is not an emergency line.</Alert>
      <Card><form onSubmit={submit} className="space-y-4">
        <Field as="select" label="What happened?" value={f.type} onChange={set('type')} options={TYPES.map((t) => ({ value: t, label: titleCase(t) }))} />
        <Field as="select" label="How serious?" value={f.severity} onChange={set('severity')} options={['low', 'medium', 'high', 'critical'].map((t) => ({ value: t, label: titleCase(t) }))} />
        <Field as="textarea" label="Describe it" required value={f.description} onChange={set('description')} />
        <div><p className="mb-2 text-sm font-semibold text-navy">Photos</p><PhotoPicker value={photos} onChange={setPhotos} /></div>
        {activeRun && <p className="text-xs text-slate">This will be linked to your current journey ({activeRun.reference}).</p>}
        <Btn type="submit" size="xl" variant="primary" className="w-full" loading={busy} disabled={f.description.trim().length < 3}>Send report</Btn>
      </form></Card>
      <Section title="My reports">
        {!list.data?.length ? <EmptyState title="No reports yet" /> : <ul className="space-y-2">{list.data.map((i) => (
          <li key={i.id} className="rounded-sm border border-line bg-white p-3 text-sm"><div className="flex items-center justify-between gap-2"><strong className="text-navy">{titleCase(i.incident_type)}</strong><StatusBadge status={i.status} map={INCIDENT_STATUS} /></div>
            <p className="text-slate">{fmtDateTime(i.occurred_at)}</p><p className="mt-1">{i.description}</p></li>))}</ul>}
      </Section>
    </>
  )
}
