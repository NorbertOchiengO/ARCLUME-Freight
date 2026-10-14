import Section from '../layout/Section.jsx'
import SectionHeading from '../ui/SectionHeading.jsx'
import Reveal from '../ui/Reveal.jsx'
import SmartImage from '../ui/SmartImage.jsx'
import { industries } from '../../data/industries.js'
import { images } from '../../data/images.js'
import { industriesIntro } from '../../data/content.js'

// Asymmetric editorial grid: wide/narrow panels alternate by row (12-col grid).
const spans = ['md:col-span-7', 'md:col-span-5', 'md:col-span-5', 'md:col-span-7']

export default function Industries() {
  return (
    <Section id="industries" labelledBy="industries-heading" tone="navy">
      <SectionHeading id="industries-heading" tone="dark" {...industriesIntro} />

      <ul className="mt-12 grid gap-4 md:grid-cols-12">
        {industries.map((industry, index) => (
          <li key={industry.id} className={spans[index]}>
            <Reveal delay={(index % 2) * 0.08} className="h-full">
              <article className="relative h-72 overflow-hidden rounded-sm bg-navy-2 sm:h-80">
                <SmartImage
                  image={images[industry.image]}
                  sizes="(min-width: 768px) 58vw, 100vw"
                />
                <div className="absolute inset-0 bg-linear-to-t from-navy via-navy/55 to-navy/10" aria-hidden="true" />
                <div className="absolute inset-x-0 bottom-0 p-6">
                  <h3 className="text-xl font-bold text-white">{industry.title}</h3>
                  <p className="mt-2 max-w-md text-sm leading-relaxed text-slate-200">{industry.text}</p>
                </div>
              </article>
            </Reveal>
          </li>
        ))}
      </ul>
    </Section>
  )
}
