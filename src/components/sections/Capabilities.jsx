import Container from '../layout/Container.jsx'
import { capabilities } from '../../data/services.js'
import { iconMap } from '../ui/icons.js'

export default function Capabilities() {
  return (
    <section aria-label="Core capabilities" className="border-b border-line bg-white">
      <Container>
        <ul className="grid grid-cols-2 lg:grid-cols-4">
          {capabilities.map(({ icon, label }, index) => {
            const Icon = iconMap[icon]
            return (
              <li
                key={label}
                className={`flex items-center gap-3 px-1 py-5 sm:px-4 lg:justify-center lg:py-6 ${
                  index % 2 === 1 ? 'border-l border-line pl-4 sm:pl-4' : ''
                } ${index >= 2 ? 'border-t border-line lg:border-t-0' : ''} ${index > 0 ? 'lg:border-l lg:border-line' : ''}`}
              >
                <Icon size={22} strokeWidth={1.75} className="shrink-0 text-orange" aria-hidden="true" />
                <span className="text-sm font-semibold text-navy sm:text-[0.9375rem]">{label}</span>
              </li>
            )
          })}
        </ul>
      </Container>
    </section>
  )
}
