// Form processing lives here, separate from the presentation components.
//
// There is NO backend in this project. `submitQuoteRequest` only simulates a
// network round-trip so the UI can show loading and success states.
//
// To connect a real API or CRM later, replace the body of this function with
// a fetch() call and keep the same return shape:
//
//   const res = await fetch(import.meta.env.VITE_QUOTE_ENDPOINT, {
//     method: 'POST',
//     headers: { 'Content-Type': 'application/json' },
//     body: JSON.stringify(values),
//   })
//   if (!res.ok) throw new Error('Request failed')
//   return { ok: true, demo: false, reference: (await res.json()).reference }

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export async function submitQuoteRequest(values) {
  await wait(900)
  const reference = `DEMO-${Math.random().toString(36).slice(2, 8).toUpperCase()}`
  return { ok: true, demo: true, reference, submitted: values }
}
