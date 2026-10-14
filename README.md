# ARCLUME Freight

A premium, single-page marketing website for a **fictional** logistics company, built as a portfolio project by
**ARCLUME LABS — Where Ideas Become Infrastructure.**

> **Tagline:** Moving Business Forward.

This is a frontend demonstration. There is no backend, database, authentication or paid service. Shipment tracking
and quote submission are clearly labelled simulations.

## Tech stack

- React 19 (functional components + hooks), JavaScript/JSX
- Vite
- Tailwind CSS v4 (`@tailwindcss/vite`, design tokens in `src/index.css`)
- Motion for React (`motion`)
- Lucide React icons
- React Hook Form + Zod for the quote form
- Inter (self-hosted via `@fontsource-variable/inter`)

## Getting started

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # production build into dist/
npm run preview    # serve the production build locally
```

Requires Node 20.19+ (or 22+).

## Features

- Announcement bar, sticky navigation with scroll state, accessible mobile menu (closes on navigation and on Escape)
- Hero, capability strip, services, how it works, industries, tracking demo, why choose us, quote form, final CTA, footer
- **Tracking demo** — enter `ARF-2048` (in transit), `ARF-7312` (received) or `ARF-5190` (delivered).
  Includes input validation, loading, empty, result and unknown-reference states. Records are fictional and live in
  `src/data/demoShipments.js`.
- **Quote form** — React Hook Form + Zod: required/optional fields, email and phone validation, past-date check,
  inline errors, error summary, loading/disabled submit, success confirmation, and "Edit my enquiry" which keeps
  entered values. Service cards' "Enquire" links pre-select the matching service.
- Motion used sparingly (hero entrance, in-view reveals, card hover, tracking/form state transitions) and fully
  disabled for visitors with *reduce motion* enabled.
- Semantic landmarks, one `h1`, labelled controls, visible focus rings, skip link, descriptive alt text.

## Project structure

```
src/
  assets/            images/ and icons/ for local assets (see "Photography")
  components/
    layout/          Navbar, Footer, Container, Section
    sections/        Hero, Capabilities, Services, HowItWorks, Industries,
                     TrackingDemo, WhyChooseUs, QuoteSection, ContactCTA
    ui/              Button, SectionHeading, FormField, Reveal, SmartImage, Wordmark, icons
  data/              services, industries, demoShipments, navigation, content, images
  lib/               validation (Zod), formHandlers (submit), tracking (lookup)
  pages/Home.jsx     page composition
  App.jsx, main.jsx, index.css
```

## Customising

- **Copy:** `src/data/content.js`, `services.js`, `industries.js`.
- **Contact details:** placeholders in `src/data/content.js` (`contactDetails`) — replace before any real use.
- **Brand colours / font:** tokens at the top of `src/index.css`.
- **Photography:** `src/data/images.js`.

### Photography

The demo references Unsplash-hosted photos (Unsplash licence). If a photo fails to load, a neutral navy panel is shown so
layouts never break. **Before presenting to a client, check each photo and ideally replace them** with licensed or
client-supplied files: save them in `src/assets/images/`, import them in `images.js`, and set `src` to the import
(Vite will hash and optimise the asset filename). Keep `width`, `height` and meaningful `alt` text.

### Connecting the quote form to a real service

Form processing is isolated in `src/lib/formHandlers.js`. Replace the body of `submitQuoteRequest` with a `fetch()` to
your API/CRM (a commented example is included) and keep the same return shape. Never put secrets in frontend code.

## Deploying to Vercel

1. Push the project to a GitHub repository.
2. In Vercel choose **Add New → Project** and import the repository.
3. Vercel detects **Vite** automatically. Confirm: build command `npm run build`, output directory `dist`.
4. Click **Deploy**. No environment variables are required.

Or from the CLI: `npx vercel` (preview) and `npx vercel --prod` (production).

The site is a static single page, so no rewrites are needed.

## Disclaimer

ARCLUME Freight is a fictional company. No real logistics services are offered, no shipment is tracked, and no form data
is transmitted or stored.
