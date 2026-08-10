// WayAble — frontend. Every number and place on this page comes from
// the backend's live JSON store; nothing here is hardcoded sample data.

const FEATURE_KEYS = ['ramp','stairs','elevator','automaticDoors','doorWidthAdequate','handrails','accessibleWashroom','brailleSignage','tactilePaving','accessibleParking','seating','visualAlerts','hearingLoop','quietSpace'];

const FEATURE_LABELS = {
  ramp:'Ramp access', stairs:'Stairs present', elevator:'Elevator', automaticDoors:'Automatic doors',
  doorWidthAdequate:'Wide doorways', handrails:'Handrails', accessibleWashroom:'Accessible washroom',
  brailleSignage:'Braille signage', tactilePaving:'Tactile paving', accessibleParking:'Accessible parking',
  seating:'Seating available', visualAlerts:'Visual alerts', hearingLoop:'Hearing loop', quietSpace:'Quiet space',
};
const FEATURE_ICONS = {
  ramp:'♿', stairs:'🪜', elevator:'🛗', automaticDoors:'🚪', doorWidthAdequate:'↔️', handrails:'🤚',
  accessibleWashroom:'🚻', brailleSignage:'⠃', tactilePaving:'🟡', accessibleParking:'🅿️', seating:'🪑',
  visualAlerts:'💡', hearingLoop:'🔊', quietSpace:'🤫',
};
const CATEGORY_META = {
  overall:'Overall', wheelchairAccessibility:'Wheelchair', visionAccessibility:'Vision',
  hearingAccessibility:'Hearing', neurodivergentAccessibility:'Neurodivergent', elderlyAccessibility:'Elderly',
};
const NEED_META = {
  wheelchair:{label:'Wheelchair', icon:'♿', category:'wheelchairAccessibility'},
  vision:{label:'Vision', icon:'👁️', category:'visionAccessibility'},
  hearing:{label:'Hearing', icon:'👂', category:'hearingAccessibility'},
  neurodivergent:{label:'Neurodivergent', icon:'🧠', category:'neurodivergentAccessibility'},
  elderly:{label:'Elderly', icon:'🧓', category:'elderlyAccessibility'},
};
const HISTORY_META = {
  ai_scan:{icon:'🤖', label:'AI scan'}, ai_maps_scan:{icon:'🌐', label:'AI scan (Google Maps)'},
  ai_area_scan:{icon:'🔎', label:'Discovered via area scan'},
  manual_entry:{icon:'✍️', label:'Added manually'},
  manual_edit:{icon:'✏️', label:'Details updated'}, barrier_report:{icon:'⚠️', label:'Barrier reported'},
  verification:{icon:'✓', label:'Verified'},
};

const state = {
  places: [], searchQuery: '', needs: loadNeeds(),
  userLocation: null, mapFilterNeed: 'all', maxDistanceKm: 20,
  selectedPlaceId: null, addMode: 'scan', placingPin: false, pendingLocation: null,
  markers: {}, pinMarker: null, routeLine: null, analytics: null,
};
let map;

// ---------- helpers ----------
function escapeHTML(s){ const d=document.createElement('div'); d.textContent=s==null?'':String(s); return d.innerHTML; }
function debounce(fn,wait=350){ let t; return (...a)=>{ clearTimeout(t); t=setTimeout(()=>fn(...a),wait); }; }
function scoreBucket(v){ return v>=70?'good':v>=40?'mid':'bad'; }
function scoreColor(v){ return v>=70?'var(--good)':v>=40?'var(--mid)':'var(--bad)'; }
function haversineKm(lat1,lng1,lat2,lng2){
  const R=6371, dLat=(lat2-lat1)*Math.PI/180, dLng=(lng2-lng1)*Math.PI/180;
  const a=Math.sin(dLat/2)**2+Math.cos(lat1*Math.PI/180)*Math.cos(lat2*Math.PI/180)*Math.sin(dLng/2)**2;
  return R*2*Math.atan2(Math.sqrt(a),Math.sqrt(1-a));
}
function toast(msg,type=''){
  const el=document.createElement('div');
  el.className=`toast ${type}`.trim();
  el.textContent=msg;
  document.getElementById('toastStack').appendChild(el);
  setTimeout(()=>el.remove(),3800);
}
function loadNeeds(){ try{ return JSON.parse(localStorage.getItem('wayable_needs')||'[]'); }catch{ return []; } }
function saveNeeds(needs){ localStorage.setItem('wayable_needs', JSON.stringify(needs)); localStorage.setItem('wayable_needs_set','1'); }
function featureStatus(place,key){
  const c = place.featureConfidence ? place.featureConfidence[key] : undefined;
  if (typeof c === 'number' && c < 50) return 'unknown';
  return place.features && place.features[key] ? 'yes' : 'no';
}
function scoreRingHTML(score,size=52){
  const bucket=scoreBucket(score), r=21, c=2*Math.PI*r, offset=c-(Math.max(0,Math.min(100,score))/100)*c;
  return `<div class="score-ring score-${bucket}" style="width:${size}px;height:${size}px">
    <svg viewBox="0 0 52 52"><circle class="track" cx="26" cy="26" r="${r}"/><circle class="fill" cx="26" cy="26" r="${r}" stroke-dasharray="${c}" stroke-dashoffset="${offset}"/></svg>
    <b>${Math.round(score)}</b></div>`;
}
function featureGridHTML(f={}){
  const items = FEATURE_KEYS.map(key => `<label class="feature-toggle"><input type="checkbox" data-key="${key}" ${f[key]?'checked':''}><span class="ft-icon">${FEATURE_ICONS[key]}</span><span class="ft-label">${FEATURE_LABELS[key]}</span></label>`).join('');
  const lighting = f.lightingQuality || 'moderate';
  const lightingSelect = `<div class="feature-toggle lighting-select"><span class="ft-icon">💡</span><span class="ft-label">Lighting</span>
    <select data-key="lightingQuality">
      <option value="good" ${lighting==='good'?'selected':''}>Good</option>
      <option value="moderate" ${lighting==='moderate'?'selected':''}>Moderate</option>
      <option value="poor" ${lighting==='poor'?'selected':''}>Poor</option>
    </select></div>`;
  return items + lightingSelect;
}
function readFeatureGrid(containerEl){
  const features={}; let lightingQuality;
  containerEl.querySelectorAll('input[type=checkbox]').forEach(cb=>{ features[cb.dataset.key]=cb.checked; });
  const sel = containerEl.querySelector('select[data-key=lightingQuality]');
  if (sel) lightingQuality = sel.value;
  return { features, lightingQuality };
}

// ---------- geocode search dropdown (shared) ----------
function wireGeocodeSearch(inputEl, resultsEl, onSelect){
  const run = debounce(async () => {
    const q = inputEl.value.trim();
    if (q.length < 3) { resultsEl.classList.remove('show'); resultsEl.innerHTML=''; return; }
    try {
      const res = await fetch(`/api/geocode/search?q=${encodeURIComponent(q)}`);
      const data = await res.json();
      if (!data.results || !data.results.length) {
        resultsEl.innerHTML = '<div class="locate-result-item">No matches found</div>';
        resultsEl.classList.add('show');
        return;
      }
      resultsEl.innerHTML = data.results.map((r,i)=>`<div class="locate-result-item" data-i="${i}">${escapeHTML(r.displayName)}</div>`).join('');
      resultsEl.classList.add('show');
      resultsEl.querySelectorAll('.locate-result-item').forEach((el,i)=>{
        el.addEventListener('click', () => { onSelect(data.results[i]); resultsEl.classList.remove('show'); });
      });
    } catch { /* silent — geocoding is best-effort */ }
  }, 400);
  inputEl.addEventListener('input', run);
  document.addEventListener('click', (e) => { if (!resultsEl.contains(e.target) && e.target!==inputEl) resultsEl.classList.remove('show'); });
}

// ---------- location bar ----------
async function setUserLocation(lat,lng,label){
  state.userLocation = { lat, lng, label: label || `${lat.toFixed(3)}, ${lng.toFixed(3)}` };
  if (!label) {
    try {
      const res = await fetch(`/api/geocode/reverse?lat=${lat}&lng=${lng}`);
      const data = await res.json();
      if (data.displayName) state.userLocation.label = data.displayName;
    } catch { /* keep coordinate fallback */ }
  }
  document.getElementById('locateStatusText').textContent = `Showing places near ${state.userLocation.label}`;
  document.getElementById('locateStatus').hidden = false;
  document.getElementById('distanceRow').hidden = false;
  if (map) map.flyTo([lat,lng], 13);
  applyMapFilters();
}

function wireLocateBar(){
  document.getElementById('useLocationBtn').addEventListener('click', () => {
    if (!navigator.geolocation) { toast('Location services are not available in this browser','error'); return; }
    toast('Requesting your location…');
    navigator.geolocation.getCurrentPosition(
      (pos) => setUserLocation(pos.coords.latitude, pos.coords.longitude),
      () => toast('Could not get your location — try typing it instead','error'),
      { enableHighAccuracy:true, timeout:8000 }
    );
  });
  document.getElementById('locateGoBtn').addEventListener('click', async () => {
    const q = document.getElementById('locateInput').value.trim();
    if (!q) { toast('Type a location first','error'); return; }
    try {
      const res = await fetch(`/api/geocode/search?q=${encodeURIComponent(q)}`);
      const data = await res.json();
      if (!data.results || !data.results.length) { toast('Location not found','error'); return; }
      const r = data.results[0];
      await setUserLocation(r.lat, r.lng, r.displayName);
    } catch { toast('Could not look up that location','error'); }
  });
  document.getElementById('locateClearBtn').addEventListener('click', () => {
    state.userLocation = null;
    document.getElementById('locateStatus').hidden = true;
    document.getElementById('distanceRow').hidden = true;
    document.getElementById('locateInput').value='';
    state.maxDistanceKm = 20;
    document.getElementById('distanceSlider').value = 20;
    document.getElementById('distanceValue').textContent = 20;
    applyMapFilters();
  });
  document.getElementById('distanceSlider').addEventListener('input', (e) => {
    state.maxDistanceKm = parseInt(e.target.value,10);
    document.getElementById('distanceValue').textContent = state.maxDistanceKm;
    applyMapFilters();
  });
  wireGeocodeSearch(document.getElementById('locateInput'), document.getElementById('locateResults'), (r) => {
    document.getElementById('locateInput').value = r.displayName;
    setUserLocation(r.lat, r.lng, r.displayName);
  });
}

// ---------- AI area discovery ----------
function wireDiscoverArea(){
  document.getElementById('discoverAreaBtn').addEventListener('click', async () => {
    const btn = document.getElementById('discoverAreaBtn');
    const center = state.userLocation || (map ? map.getCenter() : null);
    if (!center) { toast('Set a location first, or move the map to the area you mean','error'); return; }
    const lat = center.lat, lng = center.lng;

    btn.disabled = true;
    const original = btn.textContent;
    btn.textContent = '🔎 Discovering & scanning…';
    toast('Looking for nearby places and letting the AI read each one — this can take up to a minute…');
    try {
      const res = await fetch('/api/scan/area', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ lat, lng }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'AI-discover unavailable');
      if (!data.discovered) { toast('No nearby places found by Google in this area','error'); return; }
      const parts = [];
      if (data.added) parts.push(`${data.added} added`);
      if (data.duplicates) parts.push(`${data.duplicates} already mapped`);
      if (data.failed) parts.push(`${data.failed} couldn't be read`);
      toast(`Found ${data.discovered} nearby places — ${parts.join(', ')}.`, data.added ? 'success' : '');
      if (data.added) { await fetchPlaces(); await refreshAnalytics(); }
    } catch (err) {
      toast(err.message,'error');
    } finally {
      btn.disabled = false;
      btn.textContent = original;
    }
  });
}

// ---------- expandable map ----------
function wireMapExpand(){
  const card = document.querySelector('.map-card');
  const backdrop = document.getElementById('mapExpandBackdrop');
  const btn = document.getElementById('expandMapBtn');
  function setExpanded(expand){
    card.classList.toggle('expanded', expand);
    backdrop.classList.toggle('show', expand);
    document.body.classList.toggle('map-locked', expand);
    btn.textContent = expand ? '✕ Close' : '⛶ Expand';
    if (map) {
      expand ? map.scrollWheelZoom.enable() : map.scrollWheelZoom.disable();
      setTimeout(() => map.invalidateSize(), 260);
    }
  }
  btn.addEventListener('click', () => setExpanded(!card.classList.contains('expanded')));
  backdrop.addEventListener('click', () => setExpanded(false));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && card.classList.contains('expanded')) setExpanded(false); });
}

// ---------- profile (accessibility lens) ----------
function renderProfileChips(){
  const el = document.getElementById('profileChips');
  el.innerHTML = Object.entries(NEED_META).map(([key,meta]) =>
    `<button class="chip ${state.needs.includes(key)?'active':''}" data-key="${key}">${meta.icon} ${meta.label}</button>`).join('');
  el.querySelectorAll('.chip').forEach(chip => chip.addEventListener('click', () => {
    const key = chip.dataset.key;
    state.needs = state.needs.includes(key) ? state.needs.filter(n=>n!==key) : [...state.needs, key];
    saveNeeds(state.needs);
    renderProfileChips();
    fetchPlaces();
  }));
}
function openProfileModal(){
  document.getElementById('modalProfileChips').innerHTML = Object.entries(NEED_META).map(([key,meta]) =>
    `<label class="feature-toggle"><input type="checkbox" data-key="${key}" ${state.needs.includes(key)?'checked':''}><span class="ft-icon">${meta.icon}</span><span class="ft-label">${meta.label}</span></label>`).join('');
  document.getElementById('profileModal').hidden = false;
}
function wireProfileModal(){
  document.getElementById('editProfileBtn').addEventListener('click', openProfileModal);
  document.getElementById('profileSkipBtn').addEventListener('click', () => { document.getElementById('profileModal').hidden = true; saveNeeds(state.needs); });
  document.getElementById('profileSaveBtn').addEventListener('click', () => {
    state.needs = Array.from(document.querySelectorAll('#modalProfileChips input:checked')).map(i=>i.dataset.key);
    saveNeeds(state.needs);
    renderProfileChips();
    document.getElementById('profileModal').hidden = true;
    fetchPlaces();
    toast('Profile updated','success');
  });
}

// ---------- map ----------
function scoreIcon(score){
  const bucket=scoreBucket(score);
  const color = bucket==='good' ? '#16A34A' : bucket==='mid' ? '#D97706' : '#DC2626';
  return L.divIcon({ className:'', html:`<div style="width:26px;height:26px;background:${color};border:3px solid #fff;border-radius:50% 50% 50% 0;transform:rotate(-45deg);box-shadow:0 2px 6px rgba(0,0,0,.35)"></div>`, iconSize:[26,26], iconAnchor:[13,26], popupAnchor:[0,-26] });
}
function initMap(){
  map = L.map('map', { scrollWheelZoom:false }).setView([20.5937,78.9629], 5);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution:'&copy; OpenStreetMap contributors', maxZoom:19 }).addTo(map);
  map.on('focus', () => map.scrollWheelZoom.enable());
  map.on('blur', () => map.scrollWheelZoom.disable());
  map.on('click', (e) => { if (state.placingPin) setPendingLocation(e.latlng.lat, e.latlng.lng); });
}
function applyMapFilters(){
  if (!map) return;
  Object.values(state.markers).forEach(m => map.removeLayer(m));
  state.markers = {};
  state.places.forEach(p => {
    if (p.lat==null || p.lng==null) return;
    if (state.mapFilterNeed !== 'all') {
      const cat = NEED_META[state.mapFilterNeed]?.category;
      if (cat && p.score[cat] < 40) return;
    }
    if (state.userLocation && state.maxDistanceKm < 20) {
      if (haversineKm(state.userLocation.lat, state.userLocation.lng, p.lat, p.lng) > state.maxDistanceKm) return;
    }
    const marker = L.marker([p.lat,p.lng], { icon: scoreIcon(p.score.overall) }).addTo(map);
    marker.bindPopup(`<b>${escapeHTML(p.name)}</b><br>Score: ${p.score.overall}/100<br><a href="#explore" data-open-id="${p.id}">View details →</a>`);
    marker.on('popupopen', () => {
      const link = document.querySelector(`[data-open-id="${p.id}"]`);
      if (link) link.addEventListener('click', (e)=>{ e.preventDefault(); openDetail(p.id); });
    });
    state.markers[p.id] = marker;
  });
}
function renderMapFilters(){
  const el = document.getElementById('mapFilters');
  const items = [{key:'all',label:'All',icon:'🗺️'}, ...Object.entries(NEED_META).map(([k,v])=>({key:k,label:v.label,icon:v.icon}))];
  el.innerHTML = items.map(i => `<button class="filter-chip ${state.mapFilterNeed===i.key?'active':''}" data-key="${i.key}">${i.icon} ${i.label}</button>`).join('');
  el.querySelectorAll('.filter-chip').forEach(btn => btn.addEventListener('click', () => { state.mapFilterNeed = btn.dataset.key; renderMapFilters(); applyMapFilters(); }));
}
function setPendingLocation(lat,lng){
  state.pendingLocation = { lat, lng };
  document.getElementById('apCoordsReadout').textContent = `📍 Location set — ${lat.toFixed(4)}, ${lng.toFixed(4)}`;
  if (state.pinMarker) map.removeLayer(state.pinMarker);
  state.pinMarker = L.marker([lat,lng], { icon: L.divIcon({ className:'pin-marker', iconSize:[22,22], iconAnchor:[11,22] }) }).addTo(map);
  map.flyTo([lat,lng], Math.max(map.getZoom(),14));
  const addrInput = document.getElementById('apAddress');
  if (!addrInput.value.trim()) {
    fetch(`/api/geocode/reverse?lat=${lat}&lng=${lng}`).then(r=>r.json()).then(d=>{ if (d.displayName) addrInput.value = d.displayName; }).catch(()=>{});
  }
}

// ---------- places: fetch + render grid ----------
async function fetchPlaces(){
  const params = new URLSearchParams();
  if (state.searchQuery) params.set('search', state.searchQuery);
  if (state.needs.length) params.set('needs', state.needs.join(','));
  try {
    const res = await fetch(`/api/places?${params.toString()}`);
    state.places = await res.json();
  } catch { toast('Could not load places — check the server is running','error'); state.places = []; }
  renderPlacesGrid();
  renderStatsStrip();
  applyMapFilters();
  populateSelects();
}
function renderPlacesGrid(){
  const grid = document.getElementById('placesGrid');
  const empty = document.getElementById('placesEmpty');
  if (!state.places.length) { grid.innerHTML=''; empty.hidden=false; return; }
  empty.hidden = true;
  grid.innerHTML = state.places.map(p => {
    const score = state.needs.length ? p.personalizedScore : p.score.overall;
    return `<div class="place-card" data-id="${p.id}">
      <div class="place-card-top">
        <div><h4>${escapeHTML(p.name)}</h4><div class="place-card-addr">${escapeHTML(p.address)}</div></div>
        ${scoreRingHTML(score)}
      </div>
      <div class="place-card-meta">
        ${p.verified?'<span class="tag verified">✓ Verified</span>':''}
        ${p.demoMode?'<span class="tag demo">Unscanned</span>':''}
        ${p.source==='manual'?'<span class="tag manual">Community entry</span>':''}
        ${p.source==='ai_maps_scan'?'<span class="tag maps">AI scan · Maps</span>':''}
        ${p.source==='ai_area_scan'?'<span class="tag maps">🔎 AI-discovered</span>':''}
      </div>
    </div>`;
  }).join('');
  grid.querySelectorAll('.place-card').forEach(card => card.addEventListener('click', () => openDetail(card.dataset.id)));
}
function renderStatsStrip(){
  const el = document.getElementById('statsStrip');
  const list = state.places;
  if (!list.length) { el.innerHTML=''; return; }
  const avg = Math.round(list.reduce((s,p)=>s+p.score.overall,0)/list.length);
  const needsWork = list.filter(p=>p.score.overall<70).length;
  const reports = list.reduce((s,p)=>s+(p.reports?.length||0),0);
  el.innerHTML = `
    <div class="stat-box"><b>${list.length}</b><span>Places found</span></div>
    <div class="stat-box"><b>${avg}</b><span>Avg. score</span></div>
    <div class="stat-box"><b>${needsWork}</b><span>Need improvement</span></div>
    <div class="stat-box"><b>${reports}</b><span>Community reports</span></div>`;
}
function populateSelects(){
  const withCoords = state.places.filter(p=>p.lat!=null&&p.lng!=null);
  const opts = withCoords.map(p=>`<option value="${p.id}">${escapeHTML(p.name)}</option>`).join('');
  const from = document.getElementById('routeFromSelect'), to = document.getElementById('routeToSelect'), apiSel = document.getElementById('apiTrySelect');
  const fromVal=from.value, toVal=to.value, apiVal=apiSel.value;
  from.innerHTML = '<option value="">From…</option>' + opts;
  to.innerHTML = '<option value="">To…</option>' + opts;
  apiSel.innerHTML = '<option value="">Choose a place…</option>' + state.places.map(p=>`<option value="${p.id}">${escapeHTML(p.name)}</option>`).join('');
  from.value=fromVal; to.value=toVal; apiSel.value=apiVal;
}

// ---------- add-place panel ----------
function openAddPanel(){
  document.getElementById('explore').scrollIntoView({behavior:'smooth'});
  document.getElementById('addPlacePanel').hidden = false;
  state.placingPin = true;
  document.getElementById('map').classList.add('pin-mode');
  setTimeout(()=>document.getElementById('addPlacePanel').scrollIntoView({behavior:'smooth', block:'center'}), 350);
}
function closeAddPanel(){
  document.getElementById('addPlacePanel').hidden = true;
  state.placingPin = false;
  document.getElementById('map').classList.remove('pin-mode');
  if (state.pinMarker) { map.removeLayer(state.pinMarker); state.pinMarker=null; }
  state.pendingLocation = null;
  document.getElementById('apName').value='';
  document.getElementById('apAddress').value='';
  document.getElementById('apLocateInput').value='';
  document.getElementById('apCoordsReadout').textContent='No location set yet';
  document.getElementById('apPhotos').value='';
  document.getElementById('apPhotoPreview').innerHTML='';
  document.getElementById('apStatus').textContent='';
  document.getElementById('apStatus').className='ap-status';
  document.getElementById('apFeatureGrid').innerHTML = featureGridHTML({});
  setAddMode('scan');
}
function setAddMode(mode){
  state.addMode = mode;
  document.getElementById('tabScan').classList.toggle('active', mode==='scan');
  document.getElementById('tabMaps').classList.toggle('active', mode==='maps');
  document.getElementById('tabManual').classList.toggle('active', mode==='manual');
  document.getElementById('scanModeFields').hidden = mode!=='scan';
  document.getElementById('mapsModeFields').hidden = mode!=='maps';
  document.getElementById('manualModeFields').hidden = mode!=='manual';
}
function wireAddPanel(){
  document.getElementById('addPlaceBtn').addEventListener('click', openAddPanel);
  document.getElementById('apCloseBtn').addEventListener('click', closeAddPanel);
  document.getElementById('apCancelBtn').addEventListener('click', closeAddPanel);
  document.getElementById('tabScan').addEventListener('click', ()=>setAddMode('scan'));
  document.getElementById('tabMaps').addEventListener('click', ()=>setAddMode('maps'));
  document.getElementById('tabManual').addEventListener('click', ()=>setAddMode('manual'));
  document.getElementById('apPhotos').addEventListener('change', (e) => {
    const prev = document.getElementById('apPhotoPreview');
    prev.innerHTML='';
    Array.from(e.target.files).slice(0,5).forEach(f => { const img=document.createElement('img'); img.src=URL.createObjectURL(f); prev.appendChild(img); });
  });
  wireGeocodeSearch(document.getElementById('apLocateInput'), document.getElementById('apLocateResults'), (r) => {
    document.getElementById('apLocateInput').value = r.displayName;
    document.getElementById('apAddress').value = r.displayName;
    setPendingLocation(r.lat, r.lng);
  });
  document.getElementById('apSubmitBtn').addEventListener('click', submitAddPlace);
  document.querySelectorAll('[data-action="open-add-place"]').forEach(btn => btn.addEventListener('click', (e) => {
    e.preventDefault();
    document.getElementById('navMobile').classList.remove('open');
    openAddPanel();
  }));
}
async function submitAddPlace(){
  const name = document.getElementById('apName').value.trim();
  const address = document.getElementById('apAddress').value.trim();
  const statusEl = document.getElementById('apStatus');
  statusEl.className='ap-status'; statusEl.textContent='';
  if (!name || !address) { statusEl.textContent='Name and address are required.'; statusEl.className='ap-status error'; return; }
  if (!state.pendingLocation) { statusEl.textContent='Set a location by clicking the map or searching an address.'; statusEl.className='ap-status error'; return; }

  const btn = document.getElementById('apSubmitBtn');
  btn.disabled = true; statusEl.textContent='Submitting…';
  try {
    let created;
    if (state.addMode === 'scan') {
      const filesInput = document.getElementById('apPhotos');
      if (!filesInput.files.length) throw new Error('Add at least one photo, or switch to Manual Entry.');
      const fd = new FormData();
      fd.append('name', name); fd.append('address', address);
      fd.append('lat', state.pendingLocation.lat); fd.append('lng', state.pendingLocation.lng);
      Array.from(filesInput.files).slice(0,5).forEach(f => fd.append('photos', f));
      const res = await fetch('/api/scan', { method:'POST', body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Scan failed');
      created = data;
    } else if (state.addMode === 'maps') {
      const res = await fetch('/api/scan/maps', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ name, address, lat: state.pendingLocation.lat, lng: state.pendingLocation.lng }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'AI Maps Scan unavailable');
      created = data;
    } else {
      const { features, lightingQuality } = readFeatureGrid(document.getElementById('apFeatureGrid'));
      const res = await fetch('/api/places', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ name, address, lat: state.pendingLocation.lat, lng: state.pendingLocation.lng, features, lightingQuality }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not add place');
      created = data;
    }
    toast('Place added — thank you!','success');
    closeAddPanel();
    await fetchPlaces();
    await refreshAnalytics();
    openDetail(created.id);
  } catch (err) {
    statusEl.textContent = err.message;
    statusEl.className = 'ap-status error';
  } finally {
    btn.disabled = false;
  }
}

// ---------- place detail ----------
async function openDetail(id){
  const params = new URLSearchParams();
  if (state.needs.length) params.set('needs', state.needs.join(','));
  try {
    const res = await fetch(`/api/places/${id}?${params.toString()}`);
    if (!res.ok) { toast('Could not load that place','error'); return; }
    const place = await res.json();
    state.selectedPlaceId = id;
    renderDetail(place);
    const panel = document.getElementById('detailPanel');
    panel.hidden = false;
    panel.scrollIntoView({behavior:'smooth', block:'start'});
  } catch { toast('Could not load that place','error'); }
}
function renderDetail(place){
  const el = document.getElementById('detailPanel');
  const score = state.needs.length ? place.personalizedScore : place.score.overall;
  const suitLabel = {suitable:'Suitable', partial:'Partially suitable', not_recommended:'Not recommended'}[place.suitability] || '';

  const featureListHTML = FEATURE_KEYS.map(key => {
    const status = featureStatus(place,key);
    const cls = status==='yes'?'fi-yes':status==='no'?'fi-no':'fi-unknown';
    const label = status==='yes'?'Yes':status==='no'?'No':'Unclear';
    return `<div class="feature-item"><span class="ft-icon">${FEATURE_ICONS[key]}</span>${FEATURE_LABELS[key]}<span class="fi-status ${cls}">${label}</span></div>`;
  }).join('');

  const scoreBarsHTML = Object.entries(CATEGORY_META).map(([key,label]) => {
    const val = place.score[key];
    return `<div class="score-bar-row"><span>${label}</span><div class="score-bar-track"><div class="score-bar-fill" style="width:${val}%;background:${scoreColor(val)}"></div></div><span>${val}</span></div>`;
  }).join('');

  const photosHTML = (place.photos&&place.photos.length) ? `<div class="detail-section"><h4>Photos</h4><div class="photo-strip">${place.photos.map(p=>`<img src="${p}" loading="lazy">`).join('')}</div></div>` : '';

  const reportsHTML = (place.reports&&place.reports.length) ? place.reports.map((r,idx) => `
    <div class="report-item">
      <div class="report-item-top"><span>${escapeHTML(r.type)} · ${new Date(r.date).toLocaleDateString()}</span>${r.verified?'<span class="tag verified">✓ Confirmed</span>':''}</div>
      <p>${escapeHTML(r.text)}</p>
      ${!r.verified?`<button class="report-verify-btn" data-idx="${idx}">Confirm this is still accurate</button>`:''}
    </div>`).reverse().join('') : '<p style="font-size:13px;color:var(--gray-500)">No reports yet.</p>';

  const historyHTML = (place.history||[]).slice().reverse().map(h => {
    const meta = HISTORY_META[h.type] || {icon:'•',label:h.type};
    return `<div class="history-item"><span class="history-icon">${meta.icon}</span><div><div>${meta.label}</div><div class="history-detail">${escapeHTML(h.detail||'')} · ${new Date(h.date).toLocaleDateString()}</div></div></div>`;
  }).join('');

  const barrierOptions = (place.barrierTypes||[]).map(t=>`<option value="${escapeHTML(t)}">${escapeHTML(t)}</option>`).join('');

  el.innerHTML = `
    <div class="detail-head">
      <div class="detail-title">${scoreRingHTML(score,60)}<div><h3>${escapeHTML(place.name)}</h3><div class="detail-addr">${escapeHTML(place.address)}</div></div></div>
      <button class="panel-close" id="detailCloseBtn" aria-label="Close">✕</button>
    </div>
    <div class="place-card-meta">
      ${place.verified?'<span class="tag verified">✓ Verified</span>':''}
      ${place.demoMode?'<span class="tag demo">Unscanned — demo mode</span>':''}
      ${place.source==='manual'?'<span class="tag manual">Community entry</span>':''}
      ${place.source==='ai_maps_scan'?'<span class="tag maps">AI scan · Google Maps</span>':''}
      ${place.source==='ai_area_scan'?'<span class="tag maps">🔎 AI-discovered</span>':''}
      ${suitLabel?`<span class="tag">${suitLabel}${state.needs.length?' for your profile':''}</span>`:''}
    </div>
    ${place.analysisNote?`<div class="detail-note">${escapeHTML(place.analysisNote)}</div>`:''}
    <div class="detail-actions">
      ${!place.verified?'<button class="btn btn-outline btn-sm" id="detailVerifyBtn">✓ Verify this place</button>':''}
      <button class="btn btn-outline btn-sm" id="detailEditBtn">✏️ Edit details</button>
      <button class="btn btn-outline btn-sm" id="detailReportBtn">⚠ Report a barrier</button>
      <button class="btn btn-outline btn-sm" id="detailFromBtn">Set as route "From"</button>
      <button class="btn btn-outline btn-sm" id="detailToBtn">Set as route "To"</button>
    </div>
    <div class="detail-section"><h4>Accessibility scores</h4><div class="score-bars">${scoreBarsHTML}</div></div>
    <div class="detail-section" id="editFeaturesSection" hidden>
      <h4>Edit details</h4>
      <div class="feature-grid" id="editFeatureGrid">${featureGridHTML(place.features)}</div>
      <div class="ap-actions" style="margin-top:12px"><button class="btn btn-outline" id="editCancelBtn">Cancel</button><button class="btn btn-primary" id="editSaveBtn">Save changes</button></div>
    </div>
    <div class="detail-section"><h4>Features detected</h4><div class="feature-list">${featureListHTML}</div></div>
    ${photosHTML}
    <div class="detail-section" id="reportFormSection" hidden>
      <h4>Report a barrier</h4>
      <div class="report-form">
        <select id="reportType">${barrierOptions}</select>
        <textarea id="reportText" placeholder="What did you notice?"></textarea>
        <div class="ap-actions"><button class="btn btn-outline" id="reportCancelBtn">Cancel</button><button class="btn btn-primary" id="reportSubmitBtn">Submit report</button></div>
      </div>
    </div>
    <div class="detail-section"><h4>Community reports (${(place.reports||[]).length})</h4>${reportsHTML}</div>
    <div class="detail-section"><h4>History</h4>${historyHTML || '<p style="font-size:13px;color:var(--gray-500)">No activity yet.</p>'}</div>
  `;
  wireDetailActions(place);
}
function wireDetailActions(place){
  document.getElementById('detailCloseBtn').addEventListener('click', () => { document.getElementById('detailPanel').hidden = true; });

  const verifyBtn = document.getElementById('detailVerifyBtn');
  if (verifyBtn) verifyBtn.addEventListener('click', async () => {
    const res = await fetch(`/api/places/${place.id}/verify`, { method:'POST' });
    if (res.ok) { toast('Marked as verified — thank you!','success'); openDetail(place.id); fetchPlaces(); refreshAnalytics(); }
  });

  document.getElementById('detailEditBtn').addEventListener('click', () => {
    const sec = document.getElementById('editFeaturesSection');
    sec.hidden = false; sec.scrollIntoView({behavior:'smooth', block:'center'});
  });
  document.getElementById('editCancelBtn').addEventListener('click', () => { document.getElementById('editFeaturesSection').hidden = true; });
  document.getElementById('editSaveBtn').addEventListener('click', async () => {
    const { features, lightingQuality } = readFeatureGrid(document.getElementById('editFeatureGrid'));
    const res = await fetch(`/api/places/${place.id}/features`, { method:'PATCH', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ features, lightingQuality }) });
    const data = await res.json();
    if (res.ok) { toast('Details updated','success'); openDetail(place.id); fetchPlaces(); refreshAnalytics(); }
    else toast(data.error||'Could not save changes','error');
  });

  document.getElementById('detailReportBtn').addEventListener('click', () => {
    const sec = document.getElementById('reportFormSection');
    sec.hidden = false; sec.scrollIntoView({behavior:'smooth', block:'center'});
  });
  document.getElementById('reportCancelBtn').addEventListener('click', () => { document.getElementById('reportFormSection').hidden = true; });
  document.getElementById('reportSubmitBtn').addEventListener('click', async () => {
    const text = document.getElementById('reportText').value.trim();
    const type = document.getElementById('reportType').value;
    if (!text) { toast('Describe the issue first','error'); return; }
    const res = await fetch(`/api/places/${place.id}/report`, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ text, type }) });
    const data = await res.json();
    if (res.ok) { toast('Report submitted','success'); openDetail(place.id); fetchPlaces(); refreshAnalytics(); }
    else toast(data.error||'Could not submit report','error');
  });

  document.querySelectorAll('.report-verify-btn').forEach(btn => btn.addEventListener('click', async () => {
    const res = await fetch(`/api/places/${place.id}/report/${btn.dataset.idx}/verify`, { method:'POST' });
    if (res.ok) { toast('Thanks for confirming','success'); openDetail(place.id); }
  }));

  document.getElementById('detailFromBtn').addEventListener('click', () => { document.getElementById('routeFromSelect').value = place.id; toast(`Set "${place.name}" as route start`); });
  document.getElementById('detailToBtn').addEventListener('click', () => { document.getElementById('routeToSelect').value = place.id; toast(`Set "${place.name}" as route end`); });
}

// ---------- route + API try ----------
function wireRouteAndApi(){
  document.getElementById('routeGoBtn').addEventListener('click', async () => {
    const fromId = document.getElementById('routeFromSelect').value;
    const toId = document.getElementById('routeToSelect').value;
    const resultEl = document.getElementById('routeResult');
    if (!fromId || !toId) { resultEl.innerHTML = '<p style="color:var(--bad);font-size:12.5px">Pick both a start and an end.</p>'; return; }
    resultEl.innerHTML = '<p style="font-size:12.5px;color:var(--gray-500)">Finding route…</p>';
    try {
      const res = await fetch(`/api/route?fromId=${fromId}&toId=${toId}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Route unavailable');
      const km = (data.distanceMeters/1000).toFixed(1);
      const mins = Math.round(data.durationSeconds/60);
      resultEl.innerHTML = `<div class="rr-stat"><span>Distance</span><b>${km} km</b></div><div class="rr-stat"><span>Walking time</span><b>${mins} min</b></div>${(data.endpointWarnings||[]).map(w=>`<div class="rr-warn">⚠ ${escapeHTML(w)}</div>`).join('')}`;
      if (state.routeLine) map.removeLayer(state.routeLine);
      state.routeLine = L.polyline(data.geometry, { color:'#2563EB', weight:4, opacity:.8 }).addTo(map);
      map.fitBounds(state.routeLine.getBounds(), { padding:[30,30] });
      document.getElementById('clearRouteBtn').hidden = false;
    } catch (err) {
      resultEl.innerHTML = `<p style="color:var(--bad);font-size:12.5px">${escapeHTML(err.message)}</p>`;
    }
  });
  document.getElementById('clearRouteBtn').addEventListener('click', () => {
    if (state.routeLine) { map.removeLayer(state.routeLine); state.routeLine=null; }
    document.getElementById('clearRouteBtn').hidden = true;
    document.getElementById('routeResult').innerHTML='';
  });
  document.getElementById('apiTryBtn').addEventListener('click', async () => {
    const id = document.getElementById('apiTrySelect').value;
    const out = document.getElementById('apiResponse');
    if (!id) { out.textContent = '// choose a place first'; return; }
    out.textContent = 'Loading…';
    try {
      const res = await fetch(`/api/v1/locations/${id}/score`);
      out.textContent = JSON.stringify(await res.json(), null, 2);
    } catch { out.textContent = '// request failed'; }
  });
}

// ---------- analytics: hero + dashboard ----------
async function refreshAnalytics(){
  try {
    const res = await fetch('/api/analytics');
    const data = await res.json();
    state.analytics = data;
    renderHeroStats(data);
    renderDashboard(data);
  } catch { /* dashboard stays in its last-known state */ }
}
function renderHeroStats(data){
  const el = document.getElementById('heroStats');
  if (!data.placeCount) { el.innerHTML = `<div class="hero-empty-cta">🌱 No places mapped yet — be the first.</div>`; return; }
  el.innerHTML = `
    <div class="hero-stat"><b>${data.placeCount}</b><span>Places mapped</span></div>
    <div class="hero-stat"><b>${data.verifiedCount}</b><span>Community-verified</span></div>
    <div class="hero-stat"><b>${data.scoreByCategory.overall}</b><span>Avg. accessibility score</span></div>
    <div class="hero-stat"><b>${data.totalReports}</b><span>Reports submitted</span></div>`;
}
function renderDashboard(data){
  const bars = document.getElementById('dashCategoryBars');
  bars.innerHTML = data.placeCount ? Object.entries(CATEGORY_META).map(([key,label]) => {
    const val = data.scoreByCategory[key];
    return `<div class="cat-bar-row"><span>${label}</span><div class="score-bar-track"><div class="score-bar-fill" style="width:${val}%;background:${scoreColor(val)}"></div></div><span>${val}</span></div>`;
  }).join('') : '<p class="dash-empty">No data yet — scores will appear once places are added.</p>';

  const heat = document.getElementById('dashHeatmap');
  heat.innerHTML = data.heatmap.length
    ? '<div class="heatmap-grid">' + data.heatmap.map(h => `<div class="heat-cell" title="${escapeHTML(h.name)}: ${h.score}" style="background:${scoreColor(h.score)}"></div>`).join('') + '</div>'
    : '<div class="heatmap-grid">' + Array.from({length:24}).map(()=>'<div class="heat-cell skeleton"></div>').join('') + '</div><p class="dash-empty" style="margin-top:10px">Cells fill in as places are added.</p>';

  document.getElementById('dashIssues').innerHTML = data.issueCounts.length
    ? data.issueCounts.map(i => `<div class="issue-row"><span>${escapeHTML(i.label)}</span><b>${i.count}</b></div>`).join('')
    : '<p class="dash-empty">No barrier reports yet.</p>';

  document.getElementById('dashRecent').innerHTML = data.recentReports.length
    ? data.recentReports.map(r => `<div class="activity-row"><b>${escapeHTML(r.placeName)}</b> — ${escapeHTML(r.text)} <span style="color:var(--gray-400)">· ${new Date(r.date).toLocaleDateString()}</span></div>`).join('')
    : '<p class="dash-empty">No community activity yet.</p>';
}

// ---------- FAQ ----------
const FAQ_ITEMS = [
  { q:'Where does the accessibility data come from?', a:'Every place is either scanned from uploaded photos using Gemini vision, or entered directly by a community member who has visited in person. Nothing is pre-loaded or invented.' },
  { q:'What does "unable to determine" mean?', a:'When the AI scan is not confident about a feature, it is shown as unclear instead of guessing. You can fill that in yourself using "Edit details" if you know the answer.' },
  { q:'Can I correct information that is wrong or outdated?', a:'Yes — open any place and use "Edit details" to update specific features, or "Report a barrier" to flag something that has changed, like an elevator going out of service.' },
  { q:'Does the walking route avoid stairs?', a:'Not yet. Routes come from OSRM\u2019s public walking profile, which finds the shortest path but does not know about stairs or slopes along the way. We only show what is known about the two endpoints.' },
];
function renderFAQ(){ document.getElementById('faqList').innerHTML = FAQ_ITEMS.map(f => `<details class="faq-item"><summary>${f.q}</summary><p>${f.a}</p></details>`).join(''); }

// ---------- page chrome ----------
function wireChrome(){
  document.getElementById('navBurger').addEventListener('click', () => document.getElementById('navMobile').classList.toggle('open'));
  document.querySelectorAll('.nav-mobile a').forEach(a => a.addEventListener('click', () => document.getElementById('navMobile').classList.remove('open')));
  document.getElementById('searchInput').addEventListener('input', debounce((e) => { state.searchQuery = e.target.value.trim(); fetchPlaces(); }, 400));

  const revealObserver = new IntersectionObserver((entries) => entries.forEach(e => { if (e.isIntersecting) e.target.classList.add('in-view'); }), { threshold:.12 });
  document.querySelectorAll('[data-reveal]').forEach(el => revealObserver.observe(el));

  window.addEventListener('scroll', () => document.getElementById('backToTop').classList.toggle('show', window.scrollY > 500));
  document.getElementById('backToTop').addEventListener('click', () => window.scrollTo({top:0, behavior:'smooth'}));
}

// ---------- init ----------
async function init(){
  initMap();
  renderMapFilters();
  renderProfileChips();
  renderFAQ();
  document.getElementById('apFeatureGrid').innerHTML = featureGridHTML({});
  wireChrome();
  wireLocateBar();
  wireDiscoverArea();
  wireMapExpand();
  wireProfileModal();
  wireAddPanel();
  wireRouteAndApi();
  if (!localStorage.getItem('wayable_needs_set')) openProfileModal();
  await fetchPlaces();
  await refreshAnalytics();
}
document.addEventListener('DOMContentLoaded', init);
