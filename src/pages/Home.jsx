import { useCallback, useState } from 'react'
import Navbar from '../components/layout/Navbar.jsx'
import Footer from '../components/layout/Footer.jsx'
import Hero from '../components/sections/Hero.jsx'
import Capabilities from '../components/sections/Capabilities.jsx'
import Services from '../components/sections/Services.jsx'
import HowItWorks from '../components/sections/HowItWorks.jsx'
import Industries from '../components/sections/Industries.jsx'
import TrackingDemo from '../components/sections/TrackingDemo.jsx'
import WhyChooseUs from '../components/sections/WhyChooseUs.jsx'
import QuoteSection from '../components/sections/QuoteSection.jsx'
import ContactCTA from '../components/sections/ContactCTA.jsx'

export default function Home() {
  // Lets a service card's "Enquire" link pre-select that service in the quote form.
  const [requestedService, setRequestedService] = useState(null)
  const handleEnquire = useCallback((value) => setRequestedService({ value }), [])

  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-sm focus:bg-orange focus:px-4 focus:py-3 focus:font-semibold focus:text-navy"
      >
        Skip to main content
      </a>
      <Navbar />
      <main id="main">
        <Hero />
        <Capabilities />
        <Services onEnquire={handleEnquire} />
        <HowItWorks />
        <Industries />
        <TrackingDemo />
        <WhyChooseUs />
        <QuoteSection requestedService={requestedService} />
        <ContactCTA />
      </main>
      <Footer />
    </>
  )
}
