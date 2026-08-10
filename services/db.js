// Tiny JSON-file "database" so the base project runs with zero setup.
// Swap this for MongoDB/Postgres/whatever later — every function here
// is the only thing the rest of the app touches, so nothing else changes.

const fs = require('fs');
const path = require('path');
const scoreEngine = require('./scoreEngine');

const DB_PATH = path.join(__dirname, '..', 'data', 'places.json');

function readAll() {
  const raw = fs.readFileSync(DB_PATH, 'utf-8');
  return JSON.parse(raw);
}

function writeAll(places) {
  fs.writeFileSync(DB_PATH, JSON.stringify(places, null, 2));
}

function getPlaces() {
  return readAll();
}

function getPlaceById(id) {
  return readAll().find((p) => p.id === id);
}

// Appends one accessibility-history event to a place's timeline. Every
// AI scan, verification, and barrier report writes one of these so the
// place detail page can show "what's happened here" over time.
function pushHistoryEvent(place, type, detail) {
  if (!place.history) place.history = [];
  place.history.push({ type, detail, date: new Date().toISOString() });
}

const SOURCE_META = {
  manual: { type: 'manual_entry', detail: 'Added manually by a community contributor.' },
  ai_maps_scan: { type: 'ai_maps_scan', detail: 'AI accessibility scan completed using Google Street View imagery.' },
  ai_area_scan: { type: 'ai_area_scan', detail: 'Auto-discovered nearby and AI-scanned as part of an area scan.' },
  ai_scan: { type: 'ai_scan', detail: 'AI accessibility scan completed.' },
};

function addPlace(place) {
  const places = readAll();
  if (!place.history) place.history = [];
  // Every place enters through one of three doors: an AI photo scan, an AI
  // Street View scan, or a person typing in what they know by hand. The
  // history event records which one honestly instead of always saying "AI
  // scan."
  const meta = SOURCE_META[place.source] || SOURCE_META.ai_scan;
  pushHistoryEvent(place, meta.type, place.analysisNote || meta.detail);
  places.push(place);
  writeAll(places);
  return place;
}

function addReport(placeId, report) {
  const places = readAll();
  const place = places.find((p) => p.id === placeId);
  if (!place) return null;
  if (!place.reports) place.reports = [];
  place.reports.push(report);
  pushHistoryEvent(place, 'barrier_report', report.text);
  writeAll(places);
  return place;
}

// Marks a single report on a place as community-verified. Returns the
// updated place, or null if the place/report couldn't be found.
function verifyReport(placeId, reportIndex) {
  const places = readAll();
  const place = places.find((p) => p.id === placeId);
  if (!place || !place.reports || !place.reports[reportIndex]) return null;
  place.reports[reportIndex].verified = true;
  place.reports[reportIndex].verifiedCount = (place.reports[reportIndex].verifiedCount || 0) + 1;
  pushHistoryEvent(place, 'verification', `Report confirmed by another visitor: "${place.reports[reportIndex].text}"`);
  writeAll(places);
  return place;
}

// Applies a person's direct, hand-entered corrections to a place's
// accessibility features — used both when someone fills in a few details an
// AI scan missed, and when they correct something that's changed since the
// last scan. Only the keys actually submitted are touched; everything else
// on the place (photos, reports, verification) is left alone. Edited keys
// are recorded at full confidence, the same way a human-submitted report is
// trusted elsewhere in this app — this is a direct assertion, not a guess.
function updateFeatures(placeId, updates, lightingQuality) {
  const places = readAll();
  const place = places.find((p) => p.id === placeId);
  if (!place) return null;
  if (!place.features) place.features = {};
  if (!place.featureConfidence) place.featureConfidence = {};

  const changedLabels = Object.keys(updates);
  changedLabels.forEach((key) => {
    place.features[key] = updates[key];
    place.featureConfidence[key] = 100;
  });
  if (lightingQuality) {
    place.features.lightingQuality = lightingQuality;
    changedLabels.push('lightingQuality');
  }

  // A person has now directly confirmed at least one feature, so this place
  // is no longer "unable to determine" as a whole. Fields nobody has touched
  // yet keep whatever confidence they already had (0 if this place started
  // in demo mode), so the UI still shows those honestly as unconfirmed.
  place.demoMode = false;
  place.score = scoreEngine.calculateScore(place.features);
  pushHistoryEvent(place, 'manual_edit', `Community member updated: ${changedLabels.join(', ')}`);
  writeAll(places);
  return place;
}

// Marks a place itself as community/AI-verified (e.g. after enough
// corroborating reports or a manual scan review).
function verifyPlace(placeId) {
  const places = readAll();
  const place = places.find((p) => p.id === placeId);
  if (!place) return null;
  place.verified = true;
  place.verifiedCount = (place.verifiedCount || 0) + 1;
  pushHistoryEvent(place, 'verification', 'Place accessibility confirmed by a visitor.');
  writeAll(places);
  return place;
}

// Aggregates real numbers across the current dataset for the analytics
// dashboard — no fabricated data, everything here is derived from
// places.json as it exists right now.
function getAnalytics() {
  const places = readAll();
  const count = places.length;

  const avg = (key) => {
    if (!count) return 0;
    const sum = places.reduce((s, p) => s + (p.score?.[key] || 0), 0);
    return Math.round(sum / count);
  };

  const scoreByCategory = {
    overall: avg('overall'),
    wheelchairAccessibility: avg('wheelchairAccessibility'),
    visionAccessibility: avg('visionAccessibility'),
    hearingAccessibility: avg('hearingAccessibility'),
    neurodivergentAccessibility: avg('neurodivergentAccessibility'),
    elderlyAccessibility: avg('elderlyAccessibility'),
  };

  const needsWork = places.filter((p) => (p.score?.overall || 0) < 70).length;
  const verifiedCount = places.filter((p) => p.verified).length;

  const allReports = places.flatMap((p) => (p.reports || []).map((r) => ({ ...r, placeId: p.id, placeName: p.name })));

  // Frequently reported issue keywords, counted from real report text.
  const ISSUE_KEYWORDS = [
    { label: 'Broken automatic door', match: /automatic door/i },
    { label: 'Elevator out of service', match: /elevator/i },
    { label: 'Blocked ramp access', match: /ramp/i },
    { label: 'Missing braille signage', match: /braille/i },
    { label: 'No accessible parking', match: /parking/i },
  ];
  const issueCounts = ISSUE_KEYWORDS.map(({ label, match }) => ({
    label,
    count: allReports.filter((r) => match.test(r.text || '')).length,
  })).filter((i) => i.count > 0);

  // Simple heatmap cells: one per place, colored by overall score bucket.
  const heatmap = places.map((p) => ({
    id: p.id,
    name: p.name,
    score: p.score?.overall || 0,
  }));

  const categoryCounts = {};
  places.forEach((p) => {
    categoryCounts[p.category] = (categoryCounts[p.category] || 0) + 1;
  });

  return {
    placeCount: count,
    verifiedCount,
    needsWork,
    totalReports: allReports.length,
    scoreByCategory,
    issueCounts,
    heatmap,
    categoryCounts,
    recentReports: allReports
      .sort((a, b) => new Date(b.date) - new Date(a.date))
      .slice(0, 5),
  };
}

module.exports = {
  getPlaces,
  getPlaceById,
  addPlace,
  addReport,
  verifyReport,
  verifyPlace,
  updateFeatures,
  getAnalytics,
};
