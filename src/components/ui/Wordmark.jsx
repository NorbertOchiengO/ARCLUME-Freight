/**
 * ARCLUME Freight logo. The artwork has dark lettering, so `tone="dark"` (used on navy
 * backgrounds) places it on a white rounded plate to keep it legible.
 */
export default function Wordmark({ tone = 'light', className = '', height = 40 }) {
  const img = <img src="/logo.png" alt="ARCLUME Freight" height={height} style={{ height, width: 'auto' }} className="block" />
  return tone === 'dark'
    ? <span className={`inline-flex rounded-md bg-white px-3 py-1.5 ${className}`}>{img}</span>
    : <span className={`inline-flex ${className}`}>{img}</span>
}
