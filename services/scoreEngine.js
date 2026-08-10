// Pure scoring logic: features in, score out. No side effects, no I/O —
// safe to unit test and easy to retune without touching routes/AI code.
//
// Extended from the original wheelchair/vision-only engine to also score
// hearing, neurodivergent, and elderly accessibility, using the same
// feature-flag inputs produced by services/aiVision.js.

function calcWheelchairScore(f) {
  let score = 0;
  if (f.ramp) score += 25;
  if (f.elevator) score += 20;
  if (f.doorWidthAdequate) score += 15;
  if (f.accessibleWashroom) score += 20;
  if (f.accessibleParking) score += 10;
  if (f.handrails) score += 5;
  if (f.automaticDoors) score += 5;
  return Math.min(score, 100);
}

function calcVisionScore(f) {
  let score = 0;
  if (f.brailleSignage) score += 35;
  if (f.tactilePaving) score += 35;
  if (f.lightingQuality === 'good') score += 30;
  else if (f.lightingQuality === 'moderate') score += 15;
  return Math.min(score, 100);
}

function calcHearingScore(f) {
  let score = 0;
  if (f.hearingLoop) score += 40;
  if (f.visualAlerts) score += 40;
  if (f.brailleSignage || f.tactilePaving) score += 10; // general multi-sensory signage
  if (f.seating) score += 10;
  return Math.min(score, 100);
}

function calcNeurodivergentScore(f) {
  let score = 0;
  if (f.quietSpace) score += 40;
  if (f.lightingQuality === 'good') score += 25;
  else if (f.lightingQuality === 'moderate') score += 12;
  if (f.seating) score += 15;
  if (!f.stairs) score += 10;
  if (f.automaticDoors) score += 10;
  return Math.min(score, 100);
}

function calcElderlyScore(f) {
  let score = 0;
  if (f.elevator) score += 25;
  if (f.handrails) score += 20;
  if (f.seating) score += 20;
  if (f.ramp) score += 15;
  if (f.accessibleWashroom) score += 10;
  if (f.lightingQuality === 'good') score += 10;
  else if (f.lightingQuality === 'moderate') score += 5;
  return Math.min(score, 100);
}

function calculateScore(features) {
  const wheelchairAccessibility = calcWheelchairScore(features);
  const visionAccessibility = calcVisionScore(features);
  const hearingAccessibility = calcHearingScore(features);
  const neurodivergentAccessibility = calcNeurodivergentScore(features);
  const elderlyAccessibility = calcElderlyScore(features);

  const overall = Math.round(
    0.3 * wheelchairAccessibility +
    0.2 * visionAccessibility +
    0.2 * hearingAccessibility +
    0.15 * neurodivergentAccessibility +
    0.15 * elderlyAccessibility
  );

  return {
    overall,
    wheelchairAccessibility,
    visionAccessibility,
    hearingAccessibility,
    neurodivergentAccessibility,
    elderlyAccessibility,
  };
}

// Maps onboarding profile need -> the score category it corresponds to.
const NEED_TO_CATEGORY = {
  wheelchair: 'wheelchairAccessibility',
  vision: 'visionAccessibility',
  hearing: 'hearingAccessibility',
  neurodivergent: 'neurodivergentAccessibility',
  elderly: 'elderlyAccessibility',
};

// Combines a place's category scores into a single personalized score for
// a person with one or more selected accessibility needs. Uses the LOWEST
// relevant category score (not an average) — a place that's great for
// vision but has no ramp is not "personalized-friendly" for a wheelchair
// user just because the average looks fine. Falls back to the overall
// score when no needs are selected.
function calcPersonalizedScore(score, needs) {
  if (!score) return 0;
  if (!needs || !needs.length) return score.overall;
  const categories = needs
    .map((n) => NEED_TO_CATEGORY[n])
    .filter(Boolean)
    .map((cat) => score[cat])
    .filter((v) => typeof v === 'number');
  if (!categories.length) return score.overall;
  return Math.min(...categories);
}

// Turns a personalized score into a plain-language suitability verdict.
function suitabilityStatus(personalizedScore) {
  if (personalizedScore >= 70) return 'suitable';
  if (personalizedScore >= 40) return 'partial';
  return 'not_recommended';
}

module.exports = {
  calculateScore,
  calcWheelchairScore,
  calcVisionScore,
  calcHearingScore,
  calcNeurodivergentScore,
  calcElderlyScore,
  calcPersonalizedScore,
  suitabilityStatus,
  NEED_TO_CATEGORY,
};
