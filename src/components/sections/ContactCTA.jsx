import Container from '../layout/Container.jsx'
import Button from '../ui/Button.jsx'
import Reveal from '../ui/Reveal.jsx'
import { contactCta } from '../../data/content.js'

export default function ContactCTA() {
  return (
    <section aria-labelledby="cta-heading" className="bg-orange text-navy">
      <Container className="flex flex-col items-start justify-between gap-8 py-14 sm:py-16 md:flex-row md:items-center">
        <Reveal className="max-w-2xl">
          <h2 id="cta-heading" className="text-balance text-3xl font-extrabold leading-tight tracking-tight sm:text-4xl">
            {contactCta.title}
          </h2>
          <p className="mt-3 text-lg font-medium text-navy/85">{contactCta.text}</p>
        </Reveal>
        <Button href="#quote" variant="on-orange" arrow className="w-full shrink-0 md:w-auto">
          {contactCta.cta}
        </Button>
      </Container>
    </section>
  )
}
