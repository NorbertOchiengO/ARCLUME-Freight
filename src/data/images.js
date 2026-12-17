// All photography lives here so it can be swapped in one place.
//
// The demo uses Unsplash-hosted photos (free to use under the Unsplash
// licence). Before showing this to a client, check each photo visually and,
// ideally, replace them with licensed or client-supplied files saved in
// src/assets/images/ — then point `src` at the imported file instead.
// Every entry keeps width/height (prevents layout shift) and meaningful alt text.
const unsplash = (id) => `https://images.unsplash.com/${id}?auto=format&fit=crop&fm=webp&q=70`

export const images = {
  hero: {
    src: unsplash('photo-1519003722824-194d4455a60c'),
    alt: 'Freight truck travelling along an open road at dawn',
    width: 1600,
    height: 1067,
  },
  retail: {
    src: unsplash('photo-1553413077-190dd305871c'),
    alt: 'Stacked cartons and pallets in a retail distribution warehouse',
    width: 1200,
    height: 800,
  },
  manufacturing: {
    src: unsplash('photo-1565610222536-ef125c59da2e'),
    alt: 'Industrial manufacturing floor with machinery and finished goods',
    width: 1200,
    height: 800,
  },
  ecommerce: {
    src: unsplash('photo-1586528116493-da8b8b9e5c8b'),
    alt: 'Parcels packed and ready for dispatch in a fulfilment area',
    width: 1200,
    height: 800,
  },
  distribution: {
    src: unsplash('photo-1601584115197-04ecc0da31d8'),
    alt: 'Delivery vehicles loading at a distribution depot',
    width: 1200,
    height: 800,
  },
  about: {
    src: unsplash('photo-1586528116311-ad8dd3c8310d'),
    alt: 'Warehouse operative checking goods against a shipment list',
    width: 1200,
    height: 1500,
  },
}

// Widths requested for responsive srcSet (Unsplash resizes via the `w` param).
export const imageWidths = [480, 800, 1200, 1600]
