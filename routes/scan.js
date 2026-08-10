const express = require('express');
const multer = require('multer');
const path = require('path');
const router = express.Router();

const aiVision = require('../services/aiVision');
const scoreEngine = require('../services/scoreEngine');
const db = require('../services/db');

const storage = multer.diskStorage({
  destination: path.join(__dirname, '..', 'uploads'),
  filename: (req, file, cb) => cb(null, `${Date.now()}-${file.originalname}`),
});

const upload = multer({
  storage,
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/')) return cb(null, true);
    cb(new Error('Only image files are allowed'));
  },
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB per photo
});

// POST /api/scan   multipart form: name, address, photos[] (up to 5)
router.post('/', upload.array('photos', 5), async (req, res, next) => {
  try {
    const { name, address } = req.body;
    if (!name || !address) {
      return res.status(400).json({ error: 'name and address are required' });
    }
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ error: 'At least one photo is required' });
    }

    const filePaths = req.files.map((f) => `/uploads/${f.filename}`);
    const analysis = await aiVision.analyzeImages(filePaths);
    const score = scoreEngine.calculateScore(analysis.features);

    const place = {
      id: `p${Date.now()}`,
      name,
      address,
      category: 'User Submitted',
      lat: req.body.lat ? parseFloat(req.body.lat) : null,
      lng: req.body.lng ? parseFloat(req.body.lng) : null,
      features: analysis.features,
      featureConfidence: analysis.featureConfidence,
      demoMode: !!analysis.demoMode,
      score,
      photos: filePaths,
      verified: false,
      verifiedCount: 0,
      source: 'ai_scan',
      analysisNote: analysis.note,
      imagesAnalyzed: analysis.imagesAnalyzed,
      reports: [],
      history: [],
    };

    db.addPlace(place);
    res.json(place);
  } catch (err) {
    next(err);
  }
});

// POST /api/scan/maps   JSON: { name, address, lat, lng }
// The AI forms its own read of the place from public Google Street View
// imagery — no photo upload. Requires GOOGLE_MAPS_API_KEY + GEMINI_API_KEY
// on the server; degrades to a clear, honest error otherwise so the person
// can fall back to AI Photo Scan or Manual Entry. This is one of two
// independent ways to judge a place (see routes/places.js for the manual
// path) — never the only one.
router.post('/maps', async (req, res, next) => {
  try {
    const { name, address } = req.body;
    if (!name || !address) {
      return res.status(400).json({ error: 'name and address are required' });
    }
    const lat = parseFloat(req.body.lat);
    const lng = parseFloat(req.body.lng);
    if (Number.isNaN(lat) || Number.isNaN(lng)) {
      return res.status(400).json({ error: 'lat and lng are required' });
    }

    const analysis = await aiVision.analyzeLocationFromMaps(lat, lng);
    if (analysis.unavailable) {
      return res.status(503).json({ error: analysis.note });
    }

    const score = scoreEngine.calculateScore(analysis.features);
    const place = {
      id: `p${Date.now()}`,
      name,
      address,
      category: 'User Submitted',
      lat,
      lng,
      features: analysis.features,
      featureConfidence: analysis.featureConfidence,
      demoMode: false,
      score,
      photos: [],
      verified: false,
      verifiedCount: 0,
      source: 'ai_maps_scan',
      analysisNote: analysis.note,
      imagesAnalyzed: analysis.imagesAnalyzed,
      reports: [],
      history: [],
    };

    db.addPlace(place);
    res.json(place);
  } catch (err) {
    next(err);
  }
});

function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000, toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad, dLng = (lng2 - lng1) * toRad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

const AREA_SCAN_HEADINGS = [0, 180]; // lighter pass per place so a whole area finishes in reasonable time
const AREA_SCAN_MAX_PLACES = 8;

// POST /api/scan/area   JSON: { lat, lng, radius? }
// Finds real nearby places via Google Places — not from WayAble's own
// crowd data, so it works even where nobody has mapped anything yet — then
// runs the same Street View AI read on each one automatically. "AI gives
// the result by itself" for every place it finds, one at a time, the same
// analyzeLocationFromMaps() call /api/scan/maps uses for a single spot.
// Every place this creates is exactly as editable/verifiable afterward as
// any other place — bulk discovery doesn't skip that check.
router.post('/area', async (req, res, next) => {
  try {
    const lat = parseFloat(req.body.lat);
    const lng = parseFloat(req.body.lng);
    if (Number.isNaN(lat) || Number.isNaN(lng)) {
      return res.status(400).json({ error: 'lat and lng are required' });
    }
    const radius = Math.min(3000, Math.max(300, parseInt(req.body.radius, 10) || 1500));

    const mapsKey = process.env.GOOGLE_MAPS_API_KEY;
    const geminiKey = process.env.GEMINI_API_KEY;
    if (!mapsKey || !geminiKey) {
      const missing = !mapsKey && !geminiKey ? 'GOOGLE_MAPS_API_KEY and GEMINI_API_KEY' : !mapsKey ? 'GOOGLE_MAPS_API_KEY' : 'GEMINI_API_KEY';
      return res.status(503).json({ error: `AI-discover needs ${missing} configured on the server, and it isn't yet. Add places with AI Photo Scan or Manual Entry instead.` });
    }

    const nearbyUrl = `https://maps.googleapis.com/maps/api/place/nearbysearch/json?location=${lat},${lng}&radius=${radius}&key=${mapsKey}`;
    const nearbyRes = await fetch(nearbyUrl);
    const nearbyData = await nearbyRes.json();
    if (nearbyData.status !== 'OK' && nearbyData.status !== 'ZERO_RESULTS') {
      return res.status(502).json({ error: `Google Places lookup failed (${nearbyData.status}).` });
    }
    const candidates = (nearbyData.results || []).slice(0, AREA_SCAN_MAX_PLACES);

    const existing = db.getPlaces();
    const isDuplicate = (plat, plng) => existing.some((p) => p.lat != null && p.lng != null && haversineMeters(p.lat, p.lng, plat, plng) < 20);

    const outcomes = await Promise.allSettled(candidates.map(async (c) => {
      const plat = c.geometry.location.lat, plng = c.geometry.location.lng;
      if (isDuplicate(plat, plng)) return { status: 'duplicate', name: c.name };

      const analysis = await aiVision.analyzeLocationFromMaps(plat, plng, AREA_SCAN_HEADINGS);
      if (analysis.unavailable) return { status: 'failed', name: c.name, reason: analysis.note };

      const score = scoreEngine.calculateScore(analysis.features);
      const place = {
        id: `p${Date.now()}${Math.floor(Math.random() * 1000)}`,
        name: c.name,
        address: c.vicinity || c.formatted_address || '',
        category: 'User Submitted',
        lat: plat,
        lng: plng,
        features: analysis.features,
        featureConfidence: analysis.featureConfidence,
        demoMode: false,
        score,
        photos: [],
        verified: false,
        verifiedCount: 0,
        source: 'ai_area_scan',
        analysisNote: analysis.note,
        imagesAnalyzed: analysis.imagesAnalyzed,
        reports: [],
        history: [],
      };
      db.addPlace(place);
      return { status: 'added', place };
    }));

    const results = outcomes.map((o) => (o.status === 'fulfilled' ? o.value : { status: 'failed', reason: o.reason && o.reason.message }));
    res.json({
      discovered: candidates.length,
      added: results.filter((r) => r.status === 'added').length,
      duplicates: results.filter((r) => r.status === 'duplicate').length,
      failed: results.filter((r) => r.status === 'failed').length,
      places: results.filter((r) => r.status === 'added').map((r) => r.place),
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
