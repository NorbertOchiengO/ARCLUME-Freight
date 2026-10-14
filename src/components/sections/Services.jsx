import { motion } from 'motion/react'
import { ArrowRight } from 'lucide-react'
import Section from '../layout/Section.jsx'
import SectionHeading from '../ui/SectionHeading.jsx'
import Reveal from '../ui/Reveal.jsx'
import { iconMap } from '../ui/icons.js'
import { services } from '../../data/services.js'
import { servicesIntro } from '../../data/content.js'

/** `onEnquire(formValue)` pre-selects the service in the quote form. */
export default function Services({ onEnquire }) {
  return (
    <Section id="services" labelledBy="services-heading" tone="warm">
      <SectionHeading id="services-heading" {...servicesIntro} />

      <ul className="mt-12 grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
        {services.map((service, index) => {
          const Icon = iconMap[service.icon]
          return (
            <li key={service.id} className="flex">
              <Reveal delay={index * 0.06} className="flex w-full">
                <motion.article
                  whileHover={{ y: -4 }}
                  transition={{ duration: 0.2 }}
                  className="group flex w-full flex-col rounded-sm border border-line border-t-2 border-t-transparent bg-white p-6 shadow-card transition-colors duration-200 hover:border-t-orange"
                >
                  <span className="grid h-11 w-11 place-items-center rounded-sm bg-navy text-white">
                    <Icon size={22} strokeWidth={1.75} aria-hidden="true" />
                  </span>
                  <h3 className="mt-5 text-lg font-bold leading-snug text-navy">{service.title}</h3>
                  <p className="mt-3 flex-1 text-[0.9375rem] leading-relaxed text-slate">{service.description}</p>
                  <a
                    href="#quote"
                    onClick={() => onEnquire(service.formValue)}
                    className="mt-6 inline-flex min-h-11 items-center gap-2 rounded-sm text-sm font-semibold text-navy underline-offset-4 hover:underline"
                  >
                    {service.enquiryLabel}
                    <ArrowRight
                      size={16}
                      aria-hidden="true"
                      className="text-orange transition-transform group-hover:translate-x-1"
                    />
                  </a>
                </motion.article>
              </Reveal>
            </li>
          )
        })}
      </ul>
    </Section>
  )
}
