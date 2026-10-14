import { motion } from 'motion/react'
import { Check } from 'lucide-react'
import Container from '../layout/Container.jsx'
import Button from '../ui/Button.jsx'
import SmartImage from '../ui/SmartImage.jsx'
import { hero } from '../../data/content.js'
import { images } from '../../data/images.js'

export default function Hero() {
  return (
    <section id="top" aria-labelledby="hero-heading" className="bg-navy text-white">
      <Container className="grid items-center gap-10 py-12 sm:py-16 lg:grid-cols-12 lg:gap-14 lg:py-24">
        <motion.div
          className="lg:col-span-6"
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
        >
          <p className="flex items-center gap-3 text-xs font-semibold uppercase tracking-[0.16em] text-orange">
            <span aria-hidden="true" className="h-0.5 w-6 bg-orange" />
            {hero.eyebrow}
          </p>
          <h1
            id="hero-heading"
            className="mt-5 text-balance text-4xl font-extrabold leading-[1.06] tracking-tight sm:text-5xl lg:text-[3.5rem]"
          >
            {hero.headingStart} <span className="text-orange">{hero.headingAccent}</span>
          </h1>
          <p className="mt-6 max-w-xl text-base leading-relaxed text-slate-300 sm:text-lg">{hero.text}</p>

          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Button href="#quote" arrow>
              {hero.primaryCta}
            </Button>
            <Button href="#services" variant="outline-light">
              {hero.secondaryCta}
            </Button>
          </div>

          <p className="mt-8 flex max-w-md items-start gap-3 border-t border-white/15 pt-5 text-sm text-slate-300">
            <Check size={18} className="mt-0.5 shrink-0 text-orange" aria-hidden="true" />
            {hero.detail}
          </p>
        </motion.div>

        <motion.div
          className="lg:col-span-6"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.6, delay: 0.1 }}
        >
          <div className="relative aspect-[4/3] overflow-hidden rounded-sm bg-navy-2 lg:aspect-[5/4]">
            <SmartImage image={images.hero} priority sizes="(min-width: 1024px) 560px, 100vw" />
          </div>
        </motion.div>
      </Container>
    </section>
  )
}
