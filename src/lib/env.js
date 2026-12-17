export const env = {
  tileUrl: import.meta.env.VITE_MAP_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  attribution: import.meta.env.VITE_MAP_ATTRIBUTION || '&copy; OpenStreetMap contributors',
  geocoderUrl: import.meta.env.VITE_GEOCODER_URL || '',
  // Demo tracking references are on only when asked for explicitly, or when no backend is configured at all.
  demoTracking: import.meta.env.VITE_ENABLE_DEMO_TRACKING === 'true' || !import.meta.env.VITE_SUPABASE_URL,
}
