import Section from '../layout/Section.jsx'
import SectionHeading from '../ui/SectionHeading.jsx'
import Reveal from '../ui/Reveal.jsx'
import SmartImage from '../ui/SmartImage.jsx'
import { images } from '../../data/images.js'
import { valueProps, whyIntro } from '../../data/content.js'

export default function WhyChooseUs() {
  return (
    <Section id="about" labelledBy="why-heading" tone="white">
      <div className="grid items-start gap-10 lg:grid-cols-12 lg:gap-16">
        <div className="lg:sticky lg:top-28 lg:col-span-5">
          <div className="relative aspect-[4/3] overflow-hidden rounded-sm bg-navy-2 lg:aspect-[4/5]">
            <SmartImage image={images.about} sizes="(min-width: 1024px) 480px, 100vw" />
          </div>
        </div>

        <div className="lg:col-span-7">
          <SectionHeading id="why-heading" {...whyIntro} />
          <ol className="mt-10 divide-y divide-line border-y border-line">
            {valueProps.map((item, index) => (
              <li key={item.title}>
                <Reveal delay={index * 0.05} className="flex gap-5 py-6">
                  <span aria-hidden="true" className="w-8 shrink-0 text-lg font-extrabold text-orange">
                    0{index + 1}
                  </span>
                  <div>
                    <h3 className="text-lg font-bold text-navy">{item.title}</h3>
                    <p className="mt-1.5 max-w-lg text-base leading-relaxed text-slate">{item.text}</p>
                  </div>
                </Reveal>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </Section>
  )
}
