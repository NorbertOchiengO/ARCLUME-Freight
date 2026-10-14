import { Mail, MapPin, Phone } from 'lucide-react'
import Container from './Container.jsx'
import Wordmark from '../ui/Wordmark.jsx'
import { services } from '../../data/services.js'
import { navigation, quoteCta } from '../../data/navigation.js'
import { contactDetails, footer } from '../../data/content.js'

const headingClass = 'text-xs font-semibold uppercase tracking-[0.16em] text-orange'
const linkClass = 'rounded-sm text-sm text-slate-300 transition-colors hover:text-white'

export default function Footer() {
  return (
    <footer id="contact" className="bg-navy text-white">
      <Container className="grid gap-12 py-14 sm:py-16 md:grid-cols-2 lg:grid-cols-12">
        <div className="lg:col-span-4">
          <a href="#top" aria-label="ARCLUME Freight — back to top" className="inline-block rounded-sm">
            <Wordmark tone="dark" />
          </a>
          <p className="mt-5 text-base font-semibold text-white">{footer.tagline}</p>
          <p className="mt-2 max-w-sm text-sm leading-relaxed text-slate-300">{footer.description}</p>
        </div>

        <nav aria-label="Services" className="lg:col-span-2 lg:col-start-6">
          <p className={headingClass}>Services</p>
          <ul className="mt-4 space-y-3">
            {services.map((service) => (
              <li key={service.id}>
                <a href="#services" className={linkClass}>
                  {service.title}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <nav aria-label="Explore" className="lg:col-span-2">
          <p className={headingClass}>Explore</p>
          <ul className="mt-4 space-y-3">
            {navigation
              .filter((item) => item.href !== '#contact')
              .map((item) => (
                <li key={item.href}>
                  <a href={item.href} className={linkClass}>
                    {item.label}
                  </a>
                </li>
              ))}
            <li>
              <a href={quoteCta.href} className={linkClass}>
                {quoteCta.label}
              </a>
            </li>
          </ul>
        </nav>

        <div className="lg:col-span-3">
          <p className={headingClass}>Contact</p>
          <ul className="mt-4 space-y-3 text-sm text-slate-300">
            <li className="flex items-start gap-3">
              <Mail size={16} className="mt-0.5 shrink-0 text-orange" aria-hidden="true" />
              <a href={`mailto:${contactDetails.email}`} className="break-all hover:text-white">
                {contactDetails.email}
              </a>
            </li>
            <li className="flex items-start gap-3">
              <Phone size={16} className="mt-0.5 shrink-0 text-orange" aria-hidden="true" />
              <a href={`tel:${contactDetails.phone.replace(/[^\d+]/g, '')}`} className="hover:text-white">
                {contactDetails.phone}
              </a>
            </li>
            <li className="flex items-start gap-3">
              <MapPin size={16} className="mt-0.5 shrink-0 text-orange" aria-hidden="true" />
              <span>{contactDetails.address}</span>
            </li>
          </ul>
          <p className="mt-4 text-xs text-slate-400">Placeholder contact details — replace before launch.</p>
        </div>
      </Container>

      <div className="border-t border-white/10">
        <Container className="space-y-3 py-6 text-xs leading-relaxed text-slate-400">
          <p>{footer.disclaimer}</p>
          <p className="flex flex-col gap-1 sm:flex-row sm:justify-between">
            <span>© {new Date().getFullYear()} ARCLUME Freight. Portfolio demonstration.</span>
            <span>{footer.labsLine}</span>
          </p>
        </Container>
      </div>
    </footer>
  )
}
