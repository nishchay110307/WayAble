// Vision analyzer for accessibility features.
//
// If GEMINI_API_KEY is set in the environment, this calls Google's Gemini
// vision model on each uploaded photo and asks it to detect accessibility
// features AND its own confidence in each detection. If no key is set (or
// the call fails for any reason — network, quota, bad response), scanning
// falls back to an honestly-labeled "demo mode": every feature is reported
// as "unable to determine" (0% confidence, not a random guess) so the rest
// of the app keeps working end-to-end without ever fabricating a result.
// Routes/scoreEngine never need to know which path ran — both return the
// same `{ features, featureConfidence, imagesAnalyzed, note, demoMode }`
// shape.

const fs = require('fs');
const path = require('path');

const FEATURE_KEYS = [
  'ramp', 'stairs', 'elevator', 'automaticDoors', 'doorWidthAdequate',
  'handrails', 'accessibleWashroom', 'brailleSignage', 'tactilePaving',
  'accessibleParking', 'seating', 'visualAlerts', 'hearingLoop', 'quietSpace',
];

const LIGHTING_OPTIONS = ['good', 'moderate', 'poor'];

// Confidence below this threshold is treated as "unable to determine"
// everywhere in the app (score engine, UI badges, reports) rather than
// as a confident yes/no.
const CONFIDENCE_THRESHOLD = 50;

const VISION_PROMPT = `You are an accessibility auditor. Look at this photo of a building entrance, interior, or facility and return ONLY a raw JSON object (no markdown, no code fences, no commentary) with exactly these keys. For every feature, give both a boolean detection AND a confidence percentage (0-100) reflecting how certain you are, based only on what is visibly present or absent in the image. If the image does not show enough to judge a feature, use a LOW confidence (below 50) rather than guessing — never fabricate a confident answer for something you can't actually see.

{
  "ramp": {"detected": boolean, "confidence": number},
  "stairs": {"detected": boolean, "confidence": number},
  "elevator": {"detected": boolean, "confidence": number},
  "automaticDoors": {"detected": boolean, "confidence": number},
  "doorWidthAdequate": {"detected": boolean, "confidence": number},
  "handrails": {"detected": boolean, "confidence": number},
  "accessibleWashroom": {"detected": boolean, "confidence": number},
  "brailleSignage": {"detected": boolean, "confidence": number},
  "tactilePaving": {"detected": boolean, "confidence": number},
  "accessibleParking": {"detected": boolean, "confidence": number},
  "seating": {"detected": boolean, "confidence": number},
  "visualAlerts": {"detected": boolean, "confidence": number},
  "hearingLoop": {"detected": boolean, "confidence": number},
  "quietSpace": {"detected": boolean, "confidence": number},
  "lightingQuality": "good" | "moderate" | "poor"
}`;

// Demo mode: NO random guessing. Every feature is explicitly "unable to
// determine" so the UI can show that honestly instead of inventing a score.
function demoAnalyzeImages(filePaths) {
  const features = {};
  const featureConfidence = {};
  FEATURE_KEYS.forEach((key) => {
    features[key] = false;
    featureConfidence[key] = 0;
  });

  return {
    features,
    featureConfidence,
    lightingQuality: 'moderate',
    imagesAnalyzed: filePaths.length,
    demoMode: true,
    note: 'Demo mode — no GEMINI_API_KEY configured, so no AI analysis was run. Every feature is marked "unable to determine" rather than guessed. Add a Gemini API key to enable real scans.',
  };
}

function mergeFeatureVotes(perImageResults) {
  // Confidence-weighted merge across all analyzed photos: average the
  // confidence, and the detected value follows whichever confidence-
  // weighted side (yes/no) is stronger.
  const features = {};
  const featureConfidence = {};

  FEATURE_KEYS.forEach((key) => {
    let yesWeight = 0;
    let noWeight = 0;
    let confSum = 0;
    perImageResults.forEach((r) => {
      const entry = r[key] || { detected: false, confidence: 0 };
      const c = Math.max(0, Math.min(100, Number(entry.confidence) || 0));
      confSum += c;
      if (entry.detected) yesWeight += c; else noWeight += c;
    });
    features[key] = yesWeight > noWeight;
    featureConfidence[key] = Math.round(confSum / perImageResults.length);
  });

  const lightingVotes = perImageResults.map((r) => r.lightingQuality).filter(Boolean);
  const counts = {};
  lightingVotes.forEach((v) => { counts[v] = (counts[v] || 0) + 1; });
  const lightingQuality = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0] || 'moderate';

  return { features, featureConfidence, lightingQuality };
}

function guessMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  return 'image/jpeg';
}

// Shared by both image sources below: a locally uploaded photo, and a
// Street View frame fetched from Google Maps. Either way we end up with
// base64 image bytes + a mime type, and the Gemini call/parsing is identical.
async function callGeminiOnImageData(imageData, mimeType, apiKey) {
  // @google/genai is the current official SDK (the old @google/generative-ai
  // package was deprecated by Google in Nov 2025).
  const { GoogleGenAI } = require('@google/genai');
  const ai = new GoogleGenAI({ apiKey });

  // gemini-2.5-flash-lite: the highest-throughput model still on the free
  // tier as of Aug 2026 (15 RPM / 1,000 req/day — the least "crowded" free
  // option). Google has flagged it for shutdown around Oct 2026 — check
  // https://ai.google.dev/gemini-api/docs/models for the current free
  // lineup if this model stops responding.
  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash-lite',
    contents: [
      { inlineData: { data: imageData, mimeType } },
      { text: VISION_PROMPT },
    ],
    config: { responseMimeType: 'application/json' },
  });

  const text = response.text.trim();
  const jsonText = text.replace(/^```json\s*|^```\s*|```$/g, '').trim();
  const parsed = JSON.parse(jsonText);

  const perFeature = {};
  FEATURE_KEYS.forEach((key) => {
    const entry = parsed[key] || {};
    perFeature[key] = {
      detected: !!entry.detected,
      confidence: Math.max(0, Math.min(100, Number(entry.confidence) || 0)),
    };
  });
  perFeature.lightingQuality = LIGHTING_OPTIONS.includes(parsed.lightingQuality)
    ? parsed.lightingQuality
    : 'moderate';
  return perFeature;
}

async function callGeminiForImage(absolutePath, apiKey) {
  const imageData = fs.readFileSync(absolutePath).toString('base64');
  const mimeType = guessMimeType(absolutePath);
  return callGeminiOnImageData(imageData, mimeType, apiKey);
}

async function analyzeImages(filePaths) {
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    return demoAnalyzeImages(filePaths);
  }

  try {
    const uploadsDir = path.join(__dirname, '..', 'uploads');
    const absolutePaths = filePaths.map((p) => path.join(uploadsDir, path.basename(p)));

    const perImageResults = await Promise.all(
      absolutePaths.map((absPath) => callGeminiForImage(absPath, apiKey))
    );

    const { features, featureConfidence, lightingQuality } = mergeFeatureVotes(perImageResults);

    return {
      features,
      featureConfidence,
      lightingQuality,
      imagesAnalyzed: filePaths.length,
      demoMode: false,
      note: 'Analyzed with Gemini vision (gemini-2.5-flash-lite). Low-confidence features are shown as "unable to determine" rather than guessed.',
    };
  } catch (err) {
    console.error('Gemini vision call failed, falling back to demo mode:', err.message);
    const fallback = demoAnalyzeImages(filePaths);
    fallback.note = `AI scan unavailable — Gemini call failed (${err.message}). Showing demo mode instead of a guessed result.`;
    return fallback;
  }
}

// Four compass headings around the point so the scan isn't relying on a
// single lucky angle to catch the entrance, ramp, or signage.
const STREETVIEW_HEADINGS = [0, 90, 180, 270];

function unavailableResult(note) {
  return {
    features: Object.fromEntries(FEATURE_KEYS.map((k) => [k, false])),
    featureConfidence: Object.fromEntries(FEATURE_KEYS.map((k) => [k, 0])),
    lightingQuality: 'moderate',
    imagesAnalyzed: 0,
    demoMode: true,
    unavailable: true,
    note,
  };
}

async function streetViewAvailable(lat, lng, mapsKey) {
  const url = `https://maps.googleapis.com/maps/api/streetview/metadata?location=${lat},${lng}&key=${mapsKey}`;
  const res = await fetch(url);
  if (!res.ok) return false;
  const data = await res.json();
  return data.status === 'OK';
}

async function fetchStreetViewFrame(lat, lng, heading, mapsKey) {
  const url = `https://maps.googleapis.com/maps/api/streetview?size=640x640&location=${lat},${lng}&heading=${heading}&fov=90&pitch=0&key=${mapsKey}`;
  const res = await fetch(url);
  if (!res.ok) return null;
  return Buffer.from(await res.arrayBuffer()).toString('base64');
}

// Lets the AI form its own read of a place directly from public Google
// Street View imagery — no photo upload required, just a location. This is
// deliberately never treated as the only word on a place: routes/places.js
// exposes manual add + a feature-level edit endpoint specifically so a
// person can confirm or correct whatever this function returns. Judgment
// here is one input, not a solo one.
async function analyzeLocationFromMaps(lat, lng, headings = STREETVIEW_HEADINGS) {
  const mapsKey = process.env.GOOGLE_MAPS_API_KEY;
  const geminiKey = process.env.GEMINI_API_KEY;

  if (!mapsKey || !geminiKey) {
    const missing = !mapsKey && !geminiKey ? 'GOOGLE_MAPS_API_KEY and GEMINI_API_KEY' : !mapsKey ? 'GOOGLE_MAPS_API_KEY' : 'GEMINI_API_KEY';
    return unavailableResult(`AI Maps Scan needs ${missing} configured on the server, and it isn't yet. Use AI Photo Scan or Manual Entry instead.`);
  }

  try {
    if (!(await streetViewAvailable(lat, lng, mapsKey))) {
      return unavailableResult('No Google Street View imagery exists at this location. Try AI Photo Scan or Manual Entry instead.');
    }

    const frames = await Promise.all(headings.map((h) => fetchStreetViewFrame(lat, lng, h, mapsKey)));
    const validFrames = frames.filter(Boolean);
    if (!validFrames.length) throw new Error('Street View images could not be retrieved');

    const perImageResults = await Promise.all(validFrames.map((b64) => callGeminiOnImageData(b64, 'image/jpeg', geminiKey)));
    const { features, featureConfidence, lightingQuality } = mergeFeatureVotes(perImageResults);

    return {
      features,
      featureConfidence,
      lightingQuality,
      imagesAnalyzed: validFrames.length,
      demoMode: false,
      unavailable: false,
      note: `Analyzed ${validFrames.length} public Google Street View image(s) around this location with Gemini vision — no photos uploaded. Low-confidence features are shown as "unable to determine" rather than guessed. This is one independent read, not a substitute for a human check — anyone can verify or correct it below.`,
    };
  } catch (err) {
    console.error('Maps vision failed, reporting unavailable:', err.message);
    return unavailableResult(`AI Maps Scan failed (${err.message}). Try AI Photo Scan or Manual Entry instead.`);
  }
}

module.exports = { analyzeImages, analyzeLocationFromMaps, FEATURE_KEYS, CONFIDENCE_THRESHOLD };
