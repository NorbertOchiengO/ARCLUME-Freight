/** Dependency-free SVG charts. All values come from real query results; empty data renders an honest empty message. */
const PALETTE = ['#14263d', '#f28c28', '#2f7d6d', '#6b7fa3', '#b45309', '#7c3aed']

function Empty({ text = 'No data for this period' }) { return <p className="grid h-40 place-items-center text-sm text-slate">{text}</p> }

export function BarChart({ data, height = 200, format = (v) => v, color = '#14263d', ariaLabel = 'Bar chart' }) {
  if (!data?.length || data.every((d) => !d.value)) return <Empty />
  const max = Math.max(...data.map((d) => d.value), 1)
  const w = 100 / data.length
  return (
    <div>
      <svg role="img" aria-label={ariaLabel} viewBox={`0 0 100 ${height / 4}`} preserveAspectRatio="none" className="w-full" style={{ height }}>
        {data.map((d, i) => {
          const h = (d.value / max) * (height / 4 - 4)
          return <rect key={d.label + i} x={i * w + w * 0.15} y={height / 4 - h} width={w * 0.7} height={h} fill={d.color || color} rx="0.6"><title>{`${d.label}: ${format(d.value)}`}</title></rect>
        })}
      </svg>
      <ul className="mt-1 flex text-[0.6875rem] text-slate">{data.map((d, i) => <li key={d.label + i} className="min-w-0 flex-1 truncate text-center" title={`${d.label}: ${format(d.value)}`}>{d.label}</li>)}</ul>
    </div>
  )
}

export function LineChart({ data, height = 200, format = (v) => v, color = '#f28c28', ariaLabel = 'Line chart' }) {
  if (!data?.length) return <Empty />
  const max = Math.max(...data.map((d) => d.value), 1)
  const H = height / 4
  const step = data.length > 1 ? 100 / (data.length - 1) : 0
  const pts = data.map((d, i) => [data.length > 1 ? i * step : 50, H - 3 - (d.value / max) * (H - 8)])
  const path = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(2)},${y.toFixed(2)}`).join(' ')
  return (
    <div>
      <svg role="img" aria-label={ariaLabel} viewBox={`0 0 100 ${H}`} preserveAspectRatio="none" className="w-full" style={{ height }}>
        <path d={`${path} L${pts.at(-1)[0]},${H} L${pts[0][0]},${H} Z`} fill={color} opacity="0.12" />
        <path d={path} fill="none" stroke={color} strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
        {pts.map(([x, y], i) => <circle key={i} cx={x} cy={y} r="1.1" fill={color}><title>{`${data[i].label}: ${format(data[i].value)}`}</title></circle>)}
      </svg>
      <div className="mt-1 flex justify-between text-[0.6875rem] text-slate"><span>{data[0].label}</span><span>{data.at(-1).label}</span></div>
    </div>
  )
}

export function Donut({ data, size = 160, centre, ariaLabel = 'Breakdown' }) {
  const total = data?.reduce((a, d) => a + d.value, 0) || 0
  if (!total) return <Empty />
  let acc = 0
  const r = 15.9155
  return (
    <div className="flex flex-wrap items-center gap-6">
      <svg role="img" aria-label={ariaLabel} viewBox="0 0 42 42" width={size} height={size}>
        <circle cx="21" cy="21" r={r} fill="none" stroke="#e2e8f0" strokeWidth="6" />
        {data.map((d, i) => {
          const pct = (d.value / total) * 100
          const el = <circle key={d.label} cx="21" cy="21" r={r} fill="none" stroke={d.color || PALETTE[i % PALETTE.length]} strokeWidth="6" strokeDasharray={`${pct} ${100 - pct}`} strokeDashoffset={25 - acc} transform="rotate(0 21 21)"><title>{`${d.label}: ${d.value}`}</title></circle>
          acc += pct
          return el
        })}
        {centre !== undefined && <text x="21" y="22.5" textAnchor="middle" fontSize="6" fontWeight="800" fill="#14263d">{centre}</text>}
      </svg>
      <ul className="space-y-1.5 text-sm">
        {data.map((d, i) => <li key={d.label} className="flex items-center gap-2"><span aria-hidden="true" className="h-3 w-3 rounded-sm" style={{ background: d.color || PALETTE[i % PALETTE.length] }} /><span className="text-ink">{d.label}</span><span className="font-semibold tabular-nums text-navy">{d.value}</span></li>)}
      </ul>
    </div>
  )
}
