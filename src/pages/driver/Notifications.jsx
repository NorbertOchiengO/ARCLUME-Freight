import { Link } from 'react-router-dom'
import { useNotifications } from '../../contexts/NotificationsContext.jsx'
import { fmtRelative } from '../../lib/format.js'
import { Btn, EmptyState } from '../../components/app/index.js'
import { Big } from './ui.jsx'

export default function Notifications() {
  const { items, unread, markRead, markAllRead } = useNotifications()
  return (
    <>
      <div className="flex items-start justify-between gap-3"><Big>Notifications</Big>{unread > 0 && <Btn size="sm" onClick={markAllRead}>Mark all read</Btn>}</div>
      {items.length === 0 ? <EmptyState title="Nothing new" /> : <ul className="space-y-2">{items.map((n) => {
        const inner = <><p className={n.read_at ? 'text-ink' : 'font-bold text-navy'}>{n.title}</p>{n.body && <p className="text-sm text-slate">{n.body}</p>}<p className="mt-1 text-xs text-slate/80">{fmtRelative(n.created_at)}</p></>
        const cls = `block w-full rounded-sm border p-3 text-left ${n.read_at ? 'border-line bg-white' : 'border-orange/40 bg-orange/5'}`
        const link = n.link?.startsWith('/driver') ? n.link : null
        return <li key={n.id}>{link ? <Link to={link} onClick={() => markRead([n.id])} className={cls}>{inner}</Link> : <button type="button" onClick={() => markRead([n.id])} className={cls}>{inner}</button>}</li>
      })}</ul>}
    </>
  )
}
