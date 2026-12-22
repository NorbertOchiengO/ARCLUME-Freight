import { useRef, useState } from 'react'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { useToast } from '../../contexts/ToastContext.jsx'
import { perform, newId } from '../../services/offline/driverActions.js'
import { currentPosition } from '../../services/tracking/gpsTracker.js'
import { Btn, Modal, SignaturePad } from '../../components/app/index.js'
import { Checkbox } from '../../components/app/Field.jsx'
import { ownPath } from '../../services/supabase/helpers.js'

/** Driver signs a document issued by dispatch. Drivers can sign — never create, issue or approve. */
export default function SignDocument({ doc, onClose, onDone }) {
  const { profile } = useAuth()
  const toast = useToast()
  const pad = useRef(null)
  const [empty, setEmpty] = useState(true)
  const [agree, setAgree] = useState(false)
  const [busy, setBusy] = useState(false)
  async function submit() {
    setBusy(true)
    try {
      const blob = await pad.current.toBlob()
      if (!blob) return
      const clientId = newId()
      const path = ownPath(profile.id, `sig-${clientId}.png`)
      const pos = await currentPosition(4000)
      const r = await perform('driver_sign_document', { p_document: doc.id, p_signer_name: profile.full_name, p_signature_path: path, p_lat: pos?.lat ?? null, p_lng: pos?.lng ?? null, p_client_id: clientId },
        { label: `Sign ${doc.reference}`, uploads: [{ bucket: 'signatures', path, blob }] })
      toast[r.queued ? 'warning' : 'success'](r.queued ? 'Signature saved on this device. It will upload when you are back online.' : 'Document signed')
      onDone(r); onClose()
    } catch (e) { toast.error(e) } finally { setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} title={`Sign ${doc.reference}`} size="sm" footer={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" loading={busy} disabled={empty || !agree} onClick={submit}>Sign document</Btn></>}>
      <p className="mb-3 text-sm text-slate">{doc.title} · version {doc.current_version}. Your signature is tied to this exact version; if it is revised you will be asked to sign again.</p>
      <SignaturePad ref={pad} onChange={setEmpty} />
      <Checkbox className="mt-4" checked={agree} onChange={(e) => setAgree(e.target.checked)} label={`I, ${profile.full_name}, have reviewed this document and confirm it.`} />
    </Modal>
  )
}
