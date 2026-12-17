import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Btn, Chips, DataTable, Dl, Drawer, Field, PageHeader, StatusBadge, Badge, SearchInput, Alert } from '../../components/app/index.js'
import { useQuery } from '../../hooks/useQuery.js'
import { useRealtimeTable } from '../../hooks/useRealtime.js'
import { useAction } from '../../hooks/useAction.js'
import { incidentPhotoUrl, listIncidents, updateIncident } from '../../services/incidents/incidentsService.js'
import { INCIDENT_STATUS } from '../../lib/status.js'
import { fmtDateTime, titleCase } from '../../lib/format.js'

const SEV = { low: 'slate', medium: 'amber', high: 'orange', critical: 'red' }
const FILTERS = [{ value: 'open', label: 'Open' }, { value: 'reported', label: 'New' }, { value: 'investigating', label: 'Investigating' }, { value: 'resolved', label: 'Resolved' }, { value: '', label: 'All' }]

function IncidentDrawer({ incident, onClose, onChanged }) {
  const { busy, run } = useAction()
  const [note, setNote] = useState('')
  const [photos, setPhotos] = useState([])
  useEffect(() => { setNote(incident?.resolution_note || '') }, [incident])
  useEffect(() => {
    let live = true
    setPhotos([])
    if (incident?.photo_paths?.length) Promise.all(incident.photo_paths.map(incidentPhotoUrl)).then((u) => live && setPhotos(u.filter(Boolean)))
    return () => { live = false }
  }, [incident])
  if (!incident) return null
  const i = incident
  const resolved = i.status === 'resolved'
  const go = async (status) => {
    const ok = await run(() => updateIncident(i.id, status, note), { success: `Incident marked ${status}` })
    if (ok) { onChanged(); if (status === 'resolved') onClose() }
  }
  return (
    <Drawer open onClose={onClose} title={i.reference} subtitle={titleCase(i.incident_type)}>
      <div className="mb-4 flex flex-wrap gap-2"><StatusBadge status={i.status} map={INCIDENT_STATUS} /><Badge tone={SEV[i.severity]}>{titleCase(i.severity)} severity</Badge></div>
      <Dl items={[
        ['Occurred', fmtDateTime(i.occurred_at)],
        ['Driver', i.drivers?.profiles?.full_name], ['Vehicle', i.vehicles?.registration_number],
        ['Shipment', i.shipments?.reference ? <Link className="underline" to={`/admin/shipments/${i.shipment_id}`}>{i.shipments.reference}</Link> : null],
        ['Location', i.lat != null ? <a className="underline" target="_blank" rel="noreferrer" href={`https://www.openstreetmap.org/?mlat=${i.lat}&mlon=${i.lng}#map=15/${i.lat}/${i.lng}`}>{i.lat.toFixed(5)}, {i.lng.toFixed(5)}</a> : 'Not captured'],
        ['Resolved', resolved ? fmtDateTime(i.resolved_at) : null],
      ]} />
      <h3 className="mt-5 text-sm font-bold text-navy">Description</h3>
      <p className="mt-1 whitespace-pre-wrap text-sm">{i.description}</p>
      {photos.length > 0 && <ul className="mt-4 flex flex-wrap gap-2">{photos.map((u) => <li key={u}><a href={u} target="_blank" rel="noreferrer"><img src={u} alt="Incident evidence" className="h-24 w-24 rounded-sm border border-line object-cover" /></a></li>)}</ul>}
      <div className="mt-5">
        {resolved ? <Alert tone="success" title="Resolution">{i.resolution_note}</Alert> : (
          <>
            <Field as="textarea" label="Note to driver / resolution" hint="Required to resolve. The driver is notified of every status change." value={note} onChange={(e) => setNote(e.target.value)} />
            <div className="mt-3 flex flex-wrap gap-2">
              {i.status === 'reported' && <Btn loading={busy} onClick={() => go('acknowledged')}>Acknowledge</Btn>}
              {i.status !== 'investigating' && <Btn loading={busy} onClick={() => go('investigating')}>Mark investigating</Btn>}
              <Btn variant="primary" loading={busy} disabled={note.trim().length < 3} onClick={() => go('resolved')}>Resolve</Btn>
            </div>
          </>
        )}
      </div>
    </Drawer>
  )
}

export default function Incidents() {
  const [status, setStatus] = useState('open')
  const [search, setSearch] = useState('')
  const [selectedId, setSelectedId] = useState(null)
  const { data, loading, error, reload } = useQuery(() => listIncidents({ status }), [status])
  useRealtimeTable('incidents', reload)
  const rows = useMemo(() => {
    const t = search.trim().toLowerCase()
    return (data || []).filter((r) => !t || [r.reference, r.description, r.drivers?.profiles?.full_name, r.vehicles?.registration_number, r.incident_type].some((x) => String(x || '').toLowerCase().includes(t)))
  }, [data, search])
  const selected = (data || []).find((r) => r.id === selectedId)

  return (
    <>
      <PageHeader title="Incidents" subtitle="Reports raised by drivers on the road. New reports notify operations immediately." />
      <DataTable
        rows={rows} loading={loading} error={error} onRetry={reload} onRowClick={(r) => setSelectedId(r.id)} mobileTitle="reference"
        toolbar={<><SearchInput value={search} onChange={setSearch} placeholder="Search incidents…" className="w-full sm:w-72" /><Chips label="Status filter" options={FILTERS} value={status} onChange={setStatus} /></>}
        columns={[
          { key: 'reference', header: 'Reference' },
          { key: 'incident_type', header: 'Type', render: (r) => titleCase(r.incident_type) },
          { key: 'severity', header: 'Severity', render: (r) => <Badge tone={SEV[r.severity]}>{titleCase(r.severity)}</Badge> },
          { key: 'driver', header: 'Driver', render: (r) => r.drivers?.profiles?.full_name || '—' },
          { key: 'vehicle', header: 'Vehicle', render: (r) => r.vehicles?.registration_number || '—', hideOnMobile: true },
          { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} map={INCIDENT_STATUS} /> },
          { key: 'occurred_at', header: 'When', render: (r) => fmtDateTime(r.occurred_at) },
        ]}
      />
      <IncidentDrawer incident={selected} onClose={() => setSelectedId(null)} onChanged={reload} />
    </>
  )
}
