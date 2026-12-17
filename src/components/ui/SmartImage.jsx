import { useState } from 'react'
import { Truck } from 'lucide-react'
import { imageWidths } from '../../data/images.js'

/**
 * Responsive image with srcSet, explicit dimensions (no layout shift) and a
 * graceful fallback panel if the photo fails to load, so layouts never break.
 * Fills its parent: give the parent a size/aspect-ratio and `relative`.
 */
export default function SmartImage({ image, sizes = '100vw', priority = false, className = '' }) {
  const [failed, setFailed] = useState(false)

  if (failed) {
    return (
      <div role="img" aria-label={image.alt} className="absolute inset-0 grid place-items-center bg-navy-2 text-white/25">
        <Truck size={56} strokeWidth={1.25} aria-hidden="true" />
      </div>
    )
  }

  const srcSet = imageWidths.map((w) => `${image.src}&w=${w} ${w}w`).join(', ')

  return (
    <img
      src={`${image.src}&w=1200`}
      srcSet={srcSet}
      sizes={sizes}
      alt={image.alt}
      width={image.width}
      height={image.height}
      loading={priority ? 'eager' : 'lazy'}
      fetchPriority={priority ? 'high' : 'auto'}
      decoding="async"
      onError={() => setFailed(true)}
      className={`absolute inset-0 h-full w-full object-cover ${className}`}
    />
  )
}
