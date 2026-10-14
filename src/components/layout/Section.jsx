import Container from './Container.jsx'

const tones = {
  white: 'bg-white text-ink',
  warm: 'bg-warm text-ink',
  navy: 'bg-navy text-white',
}

/** Section wrapper: consistent vertical rhythm, tone and landmark labelling. */
export default function Section({ id, labelledBy, tone = 'white', className = '', containerClassName = '', children }) {
  return (
    <section id={id} aria-labelledby={labelledBy} className={`${tones[tone]} py-16 sm:py-20 lg:py-24 ${className}`}>
      <Container className={containerClassName}>{children}</Container>
    </section>
  )
}
