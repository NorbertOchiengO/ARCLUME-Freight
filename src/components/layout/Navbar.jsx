import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ArrowRight, Menu, X } from 'lucide-react'
import Container from './Container.jsx'
import Wordmark from '../ui/Wordmark.jsx'
import Button from '../ui/Button.jsx'
import { navigation, quoteCta } from '../../data/navigation.js'
import { announcement } from '../../data/content.js'

function AnnouncementBar() {
  return (
    <div className="bg-navy-2 text-white">
      <Container className="flex min-h-9 items-center justify-between gap-4 py-1.5 text-xs sm:text-[0.8125rem]">
        <p className="font-medium">
          {announcement.message}
          <span className="hidden sm:inline">{announcement.messageExtra}</span>
        </p>
        <a
          href={announcement.href}
          className="inline-flex shrink-0 items-center gap-1.5 font-semibold text-orange underline-offset-4 hover:underline"
        >
          <span className="sm:hidden">{announcement.linkLabelShort}</span>
          <span className="hidden sm:inline">{announcement.linkLabel}</span>
          <ArrowRight size={13} aria-hidden="true" />
        </a>
      </Container>
    </div>
  )
}

export default function Navbar() {
  const [open, setOpen] = useState(false)
  const [scrolled, setScrolled] = useState(false)
  const toggleRef = useRef(null)

  // Restrained border/shadow once the page has scrolled.
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  // Escape closes the menu and returns focus to the toggle; the menu also
  // closes if the viewport grows to the desktop layout.
  useEffect(() => {
    if (!open) return undefined
    const onKey = (event) => {
      if (event.key === 'Escape') {
        setOpen(false)
        toggleRef.current?.focus()
      }
    }
    const media = window.matchMedia('(min-width: 1024px)')
    const onChange = (event) => event.matches && setOpen(false)
    document.addEventListener('keydown', onKey)
    media.addEventListener('change', onChange)
    return () => {
      document.removeEventListener('keydown', onKey)
      media.removeEventListener('change', onChange)
    }
  }, [open])

  const closeMenu = () => setOpen(false)

  return (
    <>
      <AnnouncementBar />
      <header
        className={`sticky top-0 z-40 border-b bg-white transition-shadow duration-200 ${
          scrolled ? 'border-line shadow-[0_6px_18px_-12px_rgb(20_38_61/0.35)]' : 'border-transparent'
        }`}
      >
        <Container className="flex h-[4.25rem] items-center justify-between gap-3">
          <a href="#top" aria-label="ARCLUME Freight — back to top" onClick={closeMenu} className="rounded-sm">
            <Wordmark />
          </a>

          <nav aria-label="Primary" className="hidden items-center gap-8 lg:flex">
            {navigation.map((item) => (
              <a
                key={item.href}
                href={item.href}
                className="rounded-sm text-[0.9375rem] font-medium text-navy-2 transition-colors hover:text-navy hover:underline hover:decoration-orange hover:decoration-2 hover:underline-offset-8"
              >
                {item.label}
              </a>
            ))}
            <Button href={quoteCta.href} className="min-h-11 px-5">
              {quoteCta.label}
            </Button>
          </nav>

          <div className="flex items-center gap-2 lg:hidden">
            <Button href={quoteCta.href} className="hidden min-h-11 px-4 min-[400px]:inline-flex">
              Get a Quote
            </Button>
            <button
              ref={toggleRef}
              type="button"
              aria-expanded={open}
              aria-controls="mobile-menu"
              aria-label={open ? 'Close navigation menu' : 'Open navigation menu'}
              onClick={() => setOpen((v) => !v)}
              className="grid h-11 w-11 place-items-center rounded-sm text-navy hover:bg-warm"
            >
              {open ? <X size={24} aria-hidden="true" /> : <Menu size={24} aria-hidden="true" />}
            </button>
          </div>
        </Container>

        <AnimatePresence>
          {open && (
            <motion.nav
              id="mobile-menu"
              aria-label="Mobile"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18 }}
              className="absolute inset-x-0 top-full border-b border-line bg-white shadow-[0_18px_24px_-18px_rgb(20_38_61/0.4)] lg:hidden"
            >
              <Container className="py-3">
                <ul>
                  {navigation.map((item) => (
                    <li key={item.href} className="border-b border-line last:border-b-0">
                      <a
                        href={item.href}
                        onClick={closeMenu}
                        className="flex min-h-12 items-center text-lg font-semibold text-navy"
                      >
                        {item.label}
                      </a>
                    </li>
                  ))}
                </ul>
                <Button href={quoteCta.href} onClick={closeMenu} className="my-4 w-full" arrow>
                  {quoteCta.label}
                </Button>
              </Container>
            </motion.nav>
          )}
        </AnimatePresence>
      </header>
    </>
  )
}
