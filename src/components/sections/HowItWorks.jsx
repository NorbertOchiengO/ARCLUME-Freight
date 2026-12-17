import Section from '../layout/Section.jsx'
import SectionHeading from '../ui/SectionHeading.jsx'
import Reveal from '../ui/Reveal.jsx'
import { processIntro, processSteps } from '../../data/content.js'

export default function HowItWorks() {
  return (
    <Section id="how-it-works" labelledBy="process-heading" tone="white">
      <SectionHeading id="process-heading" {...processIntro} />

      <ol className="mt-12 grid gap-10 md:grid-cols-3 md:gap-8">
        {processSteps.map((step, index) => (
          <li key={step.number}>
            <Reveal delay={index * 0.08}>
              {/* Mobile: vertical rule on the left. Desktop: horizontal rule on top. */}
              <div className="border-l-2 border-line pl-5 md:border-l-0 md:border-t-2 md:pl-0 md:pt-6">
                <span className="text-4xl font-extrabold leading-none text-orange">{step.number}</span>
                <h3 className="mt-4 text-xl font-bold text-navy">{step.title}</h3>
                <p className="mt-2 max-w-sm text-base leading-relaxed text-slate">{step.text}</p>
              </div>
            </Reveal>
          </li>
        ))}
      </ol>
    </Section>
  )
}
