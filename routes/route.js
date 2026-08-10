const express = require('express');
const router = express.Router();
const db = require('../services/db');

// GET /api/route?fromId=p1&toId=p2
// Looks up two places' coordinates and asks the free OSRM public routing
// server for a real walking route between them. Returns distance,
// duration, and a lat/lng line the frontend can draw on the map.
//
// Note: OSRM's demo server plans the shortest walkable path — it does not
// yet know how to avoid stairs or prefer ramps/elevators. Building a true
// accessibility-aware routing profile is a larger project; this endpoint
// gives real, live distance/time data between accessibility-scored places
// today, while that smarter profile is a roadmap item.
router.get('/', async (req, res, next) => {
  try {
    const { fromId, toId } = req.query;
    if (!fromId || !toId) {
      return res.status(400).json({ error: 'fromId and toId are required' });
    }

    const from = db.getPlaceById(fromId);
    const to = db.getPlaceById(toId);
    if (!from || !to) {
      return res.status(404).json({ error: 'One or both places were not found' });
    }
    if (from.lat == null || from.lng == null || to.lat == null || to.lng == null) {
      return res.status(400).json({ error: 'Both places need coordinates to route between them' });
    }

    const url = `https://router.project-osrm.org/route/v1/foot/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson`;

    const osrmRes = await fetch(url);
    if (!osrmRes.ok) {
      return res.status(502).json({ error: 'Routing service unavailable' });
    }
    const data = await osrmRes.json();
    const route = data.routes && data.routes[0];
    if (!route) {
      return res.status(404).json({ error: 'No route found between these places' });
    }

    // Honest, endpoint-level accessibility context. OSRM's public walking
    // profile doesn't know about stairs/slopes along the path, so we never
    // claim the ROUTE itself avoids barriers — we only report what's known
    // about the two endpoints, clearly labeled as endpoint data.
    const endpointWarnings = [];
    [from, to].forEach((place) => {
      if (!place.features) return;
      if (place.features.stairs && !place.features.ramp && !place.features.elevator) {
        endpointWarnings.push(`${place.name} appears to be stairs-only at the entrance (no ramp/elevator detected).`);
      }
    });
    const bothStepFree = [from, to].every((p) => p.features && (p.features.ramp || p.features.elevator) && !p.features.stairs);

    res.json({
      from: { id: from.id, name: from.name, lat: from.lat, lng: from.lng },
      to: { id: to.id, name: to.name, lat: to.lat, lng: to.lng },
      distanceMeters: Math.round(route.distance),
      durationSeconds: Math.round(route.duration),
      geometry: route.geometry.coordinates.map(([lng, lat]) => [lat, lng]),
      stepFreeEndpoints: bothStepFree,
      endpointWarnings,
      note: 'Live walking distance/time from OSRM. This is the shortest walkable path, not a barrier-aware route — OSRM\u2019s public profile can\u2019t yet detect or avoid stairs/slopes along the way. Never assume the path itself is fully accessible just because the endpoints are.',
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
