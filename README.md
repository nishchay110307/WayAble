# WayAble

Crowdsourced accessibility mapping — every place is scored for wheelchair,
vision, hearing, neurodivergent, and elderly accessibility from an AI scan
or direct community entry. No seeded or invented data, and AI judgment is
never the only word on a place — a second, human-checkable option always
sits next to it.

## Quick start

```bash
npm install
cp .env.example .env   # add GEMINI_API_KEY / GOOGLE_MAPS_API_KEY to enable AI scans (optional)
npm start
```

Open **http://localhost:3000**.

## Adding a place — three independent ways, on purpose

Accessibility judgment isn't a solo call, so "Add a place" offers three
modes, each producing the same kind of real, scored data:

1. **📷 AI Photo Scan** — upload photos; Gemini vision detects features
   with its own confidence per feature.
2. **🌐 AI Maps Scan** — give it a location and the AI reads public Google
   Street View imagery by itself, no photos to upload. Needs
   `GOOGLE_MAPS_API_KEY` + `GEMINI_API_KEY`; without them it explains that
   clearly and points you at the other two modes instead of failing silently.
3. **✍️ Manual Entry** — a person fills in what they've seen in person,
   no AI involved, recorded at full confidence.

There's also **🔎 AI-discover places here**, next to the location bar: finds
real nearby places via Google Places (not from WayAble's own data, so it
works anywhere, mapped or not) and runs the same AI Maps Scan on each one
automatically — up to 8 per click, skipping anything already mapped nearby.
Same rule applies: every result it creates is exactly as editable/verifiable
afterward as a place added one at a time.

Whichever mode created a place, anyone can still open **Edit details** to
confirm or correct specific features afterward — the AI's read is always
checkable, never final.

## What it does

- **Set location three ways** — device location services, typed address
  (geocoded via OpenStreetMap Nominatim), or click directly on the map to
  drop a pin.
- **Score transparently** — 5 accessibility categories, every feature
  shown with its confidence; low-confidence detections read "unclear,"
  never a guessed yes/no.
- **Verify & report** — the community can verify a place, confirm a
  report, or flag a new barrier.
- **Map & route** — Leaflet + OpenStreetMap (keyless), live walking
  directions via OSRM.
- **Live analytics** — dashboard is computed from the current dataset;
  starts at zero, grows with real contributions.
- **Public API** — `GET /api/v1/locations/:id/score`.

## Project structure

```
mvp/
├── server.js
├── routes/
│   ├── places.js       # search, detail, manual add, feature edits, reports, verification
│   ├── scan.js           # POST /api/scan (photo upload) + POST /api/scan/maps (Street View)
│   ├── geocode.js         # Nominatim search/reverse proxy (location by typing)
│   ├── analytics.js        # GET /api/analytics — real aggregates
│   ├── apiV1.js              # GET /api/v1/locations/:id/score
│   └── route.js                # GET /api/route — live OSRM walking directions
├── services/
│   ├── db.js            # JSON-file database (data/places.json)
│   ├── scoreEngine.js    # pure scoring functions (5 categories)
│   └── aiVision.js        # Gemini vision — uploaded photos AND Street View frames
├── data/places.json     # starts empty — populated only by real usage
├── public/               # single-page frontend, one design system
│   ├── index.html
│   ├── style.css
│   └── app.js
├── uploads/               # scanned photos land here
├── .env.example
└── package.json
```

## Environment variables

- `PORT` — defaults to `3000`.
- `GEMINI_API_KEY` — optional. Powers both AI Photo Scan and AI Maps Scan
  via Gemini vision (`gemini-2.5-flash-lite`). If unset, or a call fails,
  scanning falls back to an explicitly labeled demo mode — every feature
  marked "unable to determine," never guessed.
- `GOOGLE_MAPS_API_KEY` — optional, needed for AI Maps Scan and AI-discover.
  Requires the Street View Static API + Places API enabled in Google Cloud
  Console. Without it, both return a clear "not configured" message; the
  other add-a-place modes are unaffected.

## API reference

- `GET /api/places?search=&needs=wheelchair,vision` — list/search places
- `GET /api/places/:id?needs=` — place detail
- `POST /api/places` `{name,address,lat,lng,features,lightingQuality}` — add a place manually, no photos
- `PATCH /api/places/:id/features` `{features,lightingQuality}` — correct specific features on an existing place
- `POST /api/places/:id/report` `{text,type}` — add a community report
- `POST /api/places/:id/report/:index/verify` — verify a report
- `POST /api/places/:id/verify` — verify a place
- `POST /api/scan` — multipart (`name`,`address`,`lat`,`lng`,`photos[]` up to 5) → AI vision scan of uploaded photos
- `POST /api/scan/maps` `{name,address,lat,lng}` — AI vision scan of public Google Street View imagery, no upload
- `POST /api/scan/area` `{lat,lng,radius?}` — discovers real nearby places via Google Places and AI-scans each one automatically
- `GET /api/geocode/search?q=` / `GET /api/geocode/reverse?lat=&lng=` — Nominatim proxy
- `GET /api/analytics` — real aggregated stats
- `GET /api/route?fromId=&toId=` — live walking route (OSRM)
- `GET /api/v1/locations/:id/score` — public Accessibility Intelligence API
- `GET /api/health` — `{status, geminiEnabled}`

## Notes

- Storage is a JSON file (`data/places.json`) — zero external setup.
  Swap `services/db.js` for a real database later; every other file only
  calls its exported functions.
- Map tiles, geocoding, and routing all use free, keyless OpenStreetMap
  services. Gemini and Google Maps are the only optional paid integrations,
  and both degrade gracefully when not configured.
