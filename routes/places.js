const express = require('express');
const multer = require('multer');
const path = require('path');
const router = express.Router();
const db = require('../services/db');
const scoreEngine = require('../services/scoreEngine');
const { FEATURE_KEYS } = require('../services/aiVision');

const BARRIER_TYPES = [
  'Broken elevator',
  'Blocked ramp',
  'Stairs only',
  'Inaccessible washroom',
  'Missing signage',
  'Other',
];

const LIGHTING_OPTIONS = ['good', 'moderate', 'poor'];

function parseCoord(value) {
  if (value === undefined || value === null || value === '') return null;
  const n = parseFloat(value);
  return Number.isNaN(n) ? undefined : n; // undefined signals "was given but invalid"
}

const storage = multer.diskStorage({
  destination: path.join(__dirname, '..', 'uploads'),
  filename: (req, file, cb) => cb(null, `report-${Date.now()}-${file.originalname}`),
});
const uploadReportPhoto = multer({
  storage,
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/')) return cb(null, true);
    cb(new Error('Only image files are allowed'));
  },
  limits: { fileSize: 5 * 1024 * 1024 },
});

// Adds derived, non-persisted fields every read of a place should carry:
// a personalized score/suitability is request-specific (depends on the
// caller's ?needs= query), plus a simple "community confidence" number
// computed from verification activity so far.
function withDerived(place, needs) {
  if (!place) return place;
  const reportCount = (place.reports || []).length;
  const verifiedReportCount = (place.reports || []).filter((r) => r.verified).length;
  const placeVerifications = place.verifiedCount || 0;

  // Community confidence: starts low with no activity, rises with each
  // verification, is dampened by unresolved/unverified barrier reports.
  let communityConfidence = 0;
  if (reportCount || placeVerifications) {
    const positive = placeVerifications * 20 + verifiedReportCount * 10;
    const unverifiedReports = reportCount - verifiedReportCount;
    communityConfidence = Math.max(0, Math.min(100, positive - unverifiedReports * 5));
  }

  const result = { ...place, communityConfidence, barrierTypes: BARRIER_TYPES };

  if (needs && needs.length && place.score) {
    const personalizedScore = scoreEngine.calcPersonalizedScore(place.score, needs);
    result.personalizedScore = personalizedScore;
    result.suitability = scoreEngine.suitabilityStatus(personalizedScore);
  } else if (place.score) {
    result.suitability = scoreEngine.suitabilityStatus(place.score.overall);
  }

  return result;
}

function parseNeeds(req) {
  if (!req.query.needs) return [];
  return String(req.query.needs).split(',').map((s) => s.trim()).filter(Boolean);
}

// GET /api/places?search=xyz&needs=wheelchair,vision
router.get('/', (req, res) => {
  const { search } = req.query;
  const needs = parseNeeds(req);
  let places = db.getPlaces();
  if (search) {
    const q = search.toLowerCase();
    places = places.filter(
      (p) => p.name.toLowerCase().includes(q) || p.address.toLowerCase().includes(q)
    );
  }
  res.json(places.map((p) => withDerived(p, needs)));
});

// GET /api/places/:id?needs=wheelchair,vision
router.get('/:id', (req, res) => {
  const place = db.getPlaceById(req.params.id);
  if (!place) return res.status(404).json({ error: 'Place not found' });
  res.json(withDerived(place, parseNeeds(req)));
});

// POST /api/places   JSON: { name, address, lat?, lng?, features?: {key: boolean}, lightingQuality? }
// Adds a place purely from direct community input — no photos, no AI vision
// call. Every feature the form submits is a person's explicit yes/no, so it's
// recorded at full confidence, the same way a verified report is trusted
// elsewhere in this app. This is the "purely crowd information" path,
// alongside the AI-scan path in scan.js.
router.post('/', (req, res) => {
  const name = (req.body.name || '').toString().trim();
  const address = (req.body.address || '').toString().trim();
  if (!name || !address) {
    return res.status(400).json({ error: 'name and address are required' });
  }

  const lat = parseCoord(req.body.lat);
  const lng = parseCoord(req.body.lng);
  if (lat === undefined || lng === undefined) {
    return res.status(400).json({ error: 'lat and lng must be valid numbers if provided' });
  }

  const submitted = (req.body.features && typeof req.body.features === 'object') ? req.body.features : {};
  const features = {};
  const featureConfidence = {};
  FEATURE_KEYS.forEach((key) => {
    features[key] = !!submitted[key];
    featureConfidence[key] = 100;
  });
  features.lightingQuality = LIGHTING_OPTIONS.includes(req.body.lightingQuality) ? req.body.lightingQuality : 'moderate';

  const place = {
    id: `p${Date.now()}`,
    name,
    address,
    category: 'Community Submitted',
    lat: lat ?? null,
    lng: lng ?? null,
    features,
    featureConfidence,
    demoMode: false,
    score: scoreEngine.calculateScore(features),
    photos: [],
    verified: false,
    verifiedCount: 0,
    source: 'manual',
    analysisNote: 'Added manually by a community contributor — no AI photo scan performed.',
    imagesAnalyzed: 0,
    reports: [],
    history: [],
  };

  db.addPlace(place);
  res.json(withDerived(place));
});

// PATCH /api/places/:id/features   JSON: { features?: {key: boolean}, lightingQuality? }
// Lets anyone directly correct or fill in specific accessibility features on
// a place that already exists, whether it arrived via AI scan or manual
// entry — e.g. "the elevator's back in service" or "there's braille signage
// the scan missed." Only the submitted keys are touched.
router.patch('/:id/features', (req, res) => {
  const submitted = (req.body.features && typeof req.body.features === 'object') ? req.body.features : {};
  const updates = {};
  Object.keys(submitted).forEach((key) => {
    if (FEATURE_KEYS.includes(key)) updates[key] = !!submitted[key];
  });
  const lightingQuality = LIGHTING_OPTIONS.includes(req.body.lightingQuality) ? req.body.lightingQuality : undefined;

  if (!Object.keys(updates).length && !lightingQuality) {
    return res.status(400).json({ error: 'No recognized feature changes were provided' });
  }

  const updated = db.updateFeatures(req.params.id, updates, lightingQuality);
  if (!updated) return res.status(404).json({ error: 'Place not found' });
  res.json(withDerived(updated));
});

// POST /api/places/:id/report   multipart or JSON: { text, type, photo? }
router.post('/:id/report', uploadReportPhoto.single('photo'), (req, res) => {
  const { text, type } = req.body;
  if (!text || !text.trim()) {
    return res.status(400).json({ error: 'Report text is required' });
  }
  const report = {
    text: text.trim(),
    type: BARRIER_TYPES.includes(type) ? type : 'Other',
    photo: req.file ? `/uploads/${req.file.filename}` : null,
    date: new Date().toISOString(),
    verified: false,
    verifiedCount: 0,
  };
  const updated = db.addReport(req.params.id, report);
  if (!updated) return res.status(404).json({ error: 'Place not found' });
  res.json(withDerived(updated));
});

// POST /api/places/:id/report/:index/verify — community verification of a
// single report (e.g. a second visitor confirms it's still accurate).
router.post('/:id/report/:index/verify', (req, res) => {
  const index = parseInt(req.params.index, 10);
  if (Number.isNaN(index)) {
    return res.status(400).json({ error: 'Invalid report index' });
  }
  const updated = db.verifyReport(req.params.id, index);
  if (!updated) return res.status(404).json({ error: 'Place or report not found' });
  res.json(withDerived(updated));
});

// POST /api/places/:id/verify — mark the place itself as verified.
router.post('/:id/verify', (req, res) => {
  const updated = db.verifyPlace(req.params.id);
  if (!updated) return res.status(404).json({ error: 'Place not found' });
  res.json(withDerived(updated));
});

module.exports = router;
