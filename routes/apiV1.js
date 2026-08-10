const express = require('express');
const router = express.Router();
const db = require('../services/db');

function featureStatus(place, key) {
  // Maps our internal boolean + confidence detection into the public
  // API's verified / detected / uncertain / not_found vocabulary. A
  // feature counts as "verified" once the place itself has been
  // community/manually verified, "uncertain" if the AI scan's confidence
  // was too low to trust, "detected" if the AI scan found it but it's
  // unconfirmed, and "not_found" otherwise.
  const confidence = place.featureConfidence ? place.featureConfidence[key] : undefined;
  if (typeof confidence === 'number' && confidence < 50) return 'uncertain';
  const value = !!place.features[key];
  if (!value) return 'not_found';
  return place.verified ? 'verified' : 'detected';
}

// GET /api/v1/locations/:id/score
// Mirrors the documented "Accessibility Intelligence API" response shape,
// backed by the same data used everywhere else in the app.
router.get('/locations/:id/score', (req, res) => {
  const place = db.getPlaceById(req.params.id);
  if (!place) return res.status(404).json({ error: 'Location not found' });

  const lastReport = (place.reports || [])
    .slice()
    .sort((a, b) => new Date(b.date) - new Date(a.date))[0];

  res.json({
    location: place.name,
    location_id: place.id,
    accessibility_score: place.score.overall,
    confidence: place.verified ? 'high' : (place.reports?.length ? 'medium' : 'low'),
    features: {
      ramp: featureStatus(place, 'ramp'),
      elevator: featureStatus(place, 'elevator'),
      automatic_doors: featureStatus(place, 'automaticDoors'),
      accessible_washroom: featureStatus(place, 'accessibleWashroom'),
      braille_signage: featureStatus(place, 'brailleSignage'),
      tactile_paving: featureStatus(place, 'tactilePaving'),
    },
    demo_mode: !!place.demoMode,
    last_verified: lastReport ? lastReport.date : null,
  });
});

module.exports = router;
