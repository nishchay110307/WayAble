const express = require('express');
const router = express.Router();

// Nominatim (OpenStreetMap's free, keyless geocoder) — same "no paid API key
// required" approach already used for the map tiles and OSRM walking routes
// elsewhere in this app. Proxied server-side (rather than called straight
// from the browser) so we can send a proper identifying User-Agent, which
// Nominatim's usage policy asks for and which browsers won't let client-side
// JavaScript set on its own.
const NOMINATIM_BASE = 'https://nominatim.openstreetmap.org';
const USER_AGENT = 'WayAble-Hackathon-MVP/1.0 (crowdsourced accessibility mapping project)';

// GET /api/geocode/search?q=123 Main Street
// Turns a typed address/place name into one or more { displayName, lat, lng }
// candidates, so a person can type a location by hand instead of using
// device location services.
router.get('/search', async (req, res, next) => {
  try {
    const q = (req.query.q || '').toString().trim();
    if (!q) return res.status(400).json({ error: 'q is required' });

    const url = `${NOMINATIM_BASE}/search?format=jsonv2&addressdetails=0&limit=5&q=${encodeURIComponent(q)}`;
    const upstream = await fetch(url, { headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'en' } });
    if (!upstream.ok) return res.status(502).json({ error: 'Geocoding service unavailable' });

    const data = await upstream.json();
    const results = (Array.isArray(data) ? data : [])
      .map((d) => ({ displayName: d.display_name, lat: parseFloat(d.lat), lng: parseFloat(d.lon) }))
      .filter((d) => d.displayName && !Number.isNaN(d.lat) && !Number.isNaN(d.lng));

    res.json({ results });
  } catch (err) {
    next(err);
  }
});

// GET /api/geocode/reverse?lat=..&lng=..
// Turns coordinates (e.g. from the browser's location services) into a
// readable address, so a detected location can prefill a form instead of
// showing the person raw numbers.
router.get('/reverse', async (req, res, next) => {
  try {
    const lat = parseFloat(req.query.lat);
    const lng = parseFloat(req.query.lng);
    if (Number.isNaN(lat) || Number.isNaN(lng)) {
      return res.status(400).json({ error: 'Valid lat and lng are required' });
    }

    const url = `${NOMINATIM_BASE}/reverse?format=jsonv2&lat=${lat}&lon=${lng}`;
    const upstream = await fetch(url, { headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'en' } });
    if (!upstream.ok) return res.status(502).json({ error: 'Geocoding service unavailable' });

    const data = await upstream.json();
    res.json({ displayName: data.display_name || null });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
