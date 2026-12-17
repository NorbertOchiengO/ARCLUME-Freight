import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { CircleAlert, CircleCheck, LoaderCircle } from 'lucide-react'
import Section from '../layout/Section.jsx'
import SectionHeading from '../ui/SectionHeading.jsx'
import FormField from '../ui/FormField.jsx'
import Button from '../ui/Button.jsx'
import { serviceOptions } from '../../data/services.js'
import { quoteIntro } from '../../data/content.js'
import { quoteDefaultValues, quoteSchema } from '../../lib/validation.js'
import { quotesAreLive, submitQuoteRequest } from '../../lib/formHandlers.js'

const fade = { initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0 }, transition: { duration: 0.2 } }

/**
 * `requestedService` is `{ value }` set by the service cards' enquiry links;
 * a fresh object each click lets the same service be chosen repeatedly.
 */
export default function QuoteSection({ requestedService }) {
  const [view, setView] = useState('form') // form | success
  const [submitError, setSubmitError] = useState('')
  const [receipt, setReceipt] = useState(null)
  const successHeadingRef = useRef(null)
  const honeypotRef = useRef(null) // bots fill hidden fields; people never see it

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    formState: { errors, isSubmitting, submitCount },
  } = useForm({
    resolver: zodResolver(quoteSchema),
    defaultValues: quoteDefaultValues,
    mode: 'onTouched', // validate after a field is left, then live as it is corrected
  })

  // Pre-select the service chosen from a service card.
  useEffect(() => {
    if (!requestedService) return
    setView('form')
    setValue('service', requestedService.value, { shouldDirty: true, shouldValidate: true })
  }, [requestedService, setValue])

  // Move focus to the confirmation so keyboard and screen-reader users land on it.
  useEffect(() => {
    if (view === 'success') successHeadingRef.current?.focus()
  }, [view])

  async function onSubmit(values) {
    setSubmitError('')
    try {
      const result = await submitQuoteRequest(values, honeypotRef.current?.value)
      setReceipt(result)
      setView('success')
    } catch (err) {
      // Entered values are kept so the visitor can simply try again.
      setSubmitError(err?.friendly ? err.message : 'Something went wrong while sending your enquiry. Your details are still here — please try again.')
    }
  }

  const errorCount = Object.keys(errors).length

  return (
    <Section id="quote" labelledBy="quote-heading" tone="warm">
      <div className="grid gap-10 lg:grid-cols-12 lg:gap-14">
        <div className="lg:col-span-5">
          <SectionHeading id="quote-heading" eyebrow={quoteIntro.eyebrow} title={quoteIntro.title} text={quoteIntro.text} />
          <div className="mt-8 border-l-2 border-orange pl-5">
            <h3 className="text-sm font-bold text-navy">{quoteIntro.helpfulTitle}</h3>
            <ul className="mt-3 space-y-2 text-[0.9375rem] text-slate">
              {quoteIntro.helpful.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
          <p className="mt-6 text-sm text-slate">
            {quotesAreLive
              ? 'Your request is stored securely and reviewed by our operations team, who will reply by email or phone.'
              : 'This is a portfolio demonstration. Submitting the form validates your input and shows a confirmation — nothing is sent to a real logistics company.'}
          </p>
        </div>

        <div className="lg:col-span-7">
          <div className="rounded-sm border border-line bg-white p-5 shadow-card sm:p-8">
            <AnimatePresence mode="wait" initial={false}>
              {view === 'success' ? (
                <motion.div key="success" {...fade} role="status">
                  <CircleCheck size={40} strokeWidth={1.75} className="text-orange-dark" aria-hidden="true" />
                  <h3 ref={successHeadingRef} tabIndex={-1} className="mt-4 text-2xl font-extrabold text-navy focus:outline-none">
                    {receipt?.demo ? 'Demo enquiry received' : 'Request received'}
                  </h3>
                  {receipt?.demo ? (
                    <p className="mt-3 max-w-lg text-slate">
                      Thanks — your details passed validation. <strong className="text-ink">This was a demonstration:</strong>{' '}
                      nothing was sent to a real logistics team, and no one will contact you.
                    </p>
                  ) : (
                    <p className="mt-3 max-w-lg text-slate">Thank you. Our team will review your request and get back to you shortly. Keep the reference below if you contact us.</p>
                  )}
                  {receipt && (
                    <p className="mt-4 text-sm text-slate">
                      {receipt.demo ? 'Demo reference' : 'Your reference'}: <span className="font-semibold text-navy">{receipt.reference}</span>
                    </p>
                  )}
                  <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                    <Button variant="secondary" onClick={() => setView('form')}>
                      Edit my enquiry
                    </Button>
                    <Button
                      variant="outline-dark"
                      onClick={() => {
                        reset(quoteDefaultValues)
                        setReceipt(null)
                        setView('form')
                      }}
                    >
                      Start a new enquiry
                    </Button>
                  </div>
                </motion.div>
              ) : (
                <motion.form key="form" {...fade} onSubmit={handleSubmit(onSubmit)} noValidate aria-label="Quote request form">
                  <p className="mb-6 text-sm text-slate">
                    Fields marked <span className="font-semibold text-red-700">*</span> are required. No sensitive
                    information is needed.
                  </p>

                  {submitCount > 0 && errorCount > 0 && (
                    <p role="alert" className="mb-6 flex items-start gap-3 rounded-sm border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800">
                      <CircleAlert size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
                      Please check {errorCount === 1 ? '1 field' : `${errorCount} fields`} highlighted below.
                    </p>
                  )}
                  {submitError && (
                    <p role="alert" className="mb-6 flex items-start gap-3 rounded-sm border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800">
                      <CircleAlert size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
                      {submitError}
                    </p>
                  )}

                  <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
                    <label>Website<input ref={honeypotRef} type="text" name="website" tabIndex={-1} autoComplete="off" defaultValue="" /></label>
                  </div>
                  <div className="grid gap-5 sm:grid-cols-2">
                    <FormField label="Full name" autoComplete="name" error={errors.name?.message} {...register('name')} />
                    <FormField label="Business name" optional autoComplete="organization" error={errors.business?.message} {...register('business')} />
                    <FormField label="Email address" type="email" inputMode="email" autoComplete="email" placeholder="you@company.com" error={errors.email?.message} {...register('email')} />
                    <FormField label="Phone number" type="tel" inputMode="tel" autoComplete="tel" placeholder="+00 000 000 0000" error={errors.phone?.message} {...register('phone')} />
                    <FormField label="Origin location" placeholder="e.g. Manchester" error={errors.origin?.message} {...register('origin')} />
                    <FormField label="Destination location" placeholder="e.g. Birmingham" error={errors.destination?.message} {...register('destination')} />
                    <FormField as="select" label="Shipment or service type" placeholder="Choose a service" options={serviceOptions} error={errors.service?.message} {...register('service')} />
                    <FormField label="Estimated shipment date" type="date" optional error={errors.date?.message} {...register('date')} />
                    <FormField as="textarea" label="Cargo description" placeholder="e.g. 8 pallets of packaged retail stock" hint="What is being moved, and roughly how much." error={errors.cargo?.message} className="sm:col-span-2" {...register('cargo')} />
                    <FormField as="textarea" label="Additional requirements" optional placeholder="Anything else we should know — access, timing, handling." error={errors.requirements?.message} className="sm:col-span-2" {...register('requirements')} />
                  </div>

                  <Button type="submit" disabled={isSubmitting} className="mt-8 w-full sm:w-auto">
                    {isSubmitting && <LoaderCircle size={18} className="animate-spin" aria-hidden="true" />}
                    {isSubmitting ? 'Sending…' : quotesAreLive ? 'Request a Quote' : 'Submit Demo Enquiry'}
                  </Button>
                </motion.form>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </Section>
  )
}
