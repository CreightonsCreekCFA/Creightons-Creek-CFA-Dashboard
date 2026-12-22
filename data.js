// Data layer for the public web version.
// Talks straight to public services from the viewer's browser:
//   VicEmergency incidents & warnings, Open-Meteo weather, OSRM driving routes,
//   and fdr.json (CFA fire danger ratings, refreshed by the GitHub automation).
(() => {
  const FEED = 'https://emergency.vic.gov.au/public/osom-geojson.json';

  const haversine = (lat1, lon1, lat2, lon2) => {
    const R = 6371, r = Math.PI / 180, dp = (lat2 - lat1) * r, dl = (lon2 - lon1) * r;
    const a = Math.sin(dp / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dl / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(a));
  };
  const bearing = (lat1, lon1, lat2, lon2) => {
    const r = Math.PI / 180, p1 = lat1 * r, p2 = lat2 * r, dl = (lon2 - lon1) * r;
    const x = Math.sin(dl) * Math.cos(p2), y = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
    return (Math.atan2(x, y) / r + 360) % 360;
  };
  // Representative [lat, lon] for any GeoJSON geometry
  const repPoint = g => {
    if (!g) return null;
    if (g.type === 'Point') return [g.coordinates[1], g.coordinates[0]];
    if (g.type === 'GeometryCollection') {
      const gs = g.geometries || [];
      const pt = gs.find(x => x.type === 'Point');
      if (pt) return repPoint(pt);
      for (const x of gs) { const p = repPoint(x); if (p) return p; }
      return null;
    }
    const pts = [];
    const walk = c => {
      if (Array.isArray(c) && typeof c[0] === 'number') pts.push(c);
      else if (Array.isArray(c)) for (const x of c) { walk(x); if (pts.length > 4000) return; }
    };
    const c = g.coordinates;
    if (g.type === 'MultiPolygon' && c) walk(c[0][0]);
    else if (g.type === 'Polygon' && c) walk(c[0]);
    else walk(c);
    if (!pts.length) return null;
    return [pts.reduce((s, p) => s + p[1], 0) / pts.length, pts.reduce((s, p) => s + p[0], 0) / pts.length];
  };
  const hasArea = g => !!g && (g.type === 'Polygon' || g.type === 'MultiPolygon' ||
    (g.type === 'GeometryCollection' && (g.geometries || []).some(hasArea)));
  const first = (p, ...keys) => {
    for (const k of keys) { const v = p[k]; if (v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length)) return v; }
    return null;
  };

  let feedCache = {t: 0, data: null};
  window.apiEvents = async (lat, lon, radius) => {
    let feats;
    try {
      if (!feedCache.data || Date.now() - feedCache.t > 50000) {
        // A changing query stops a cached copy (without the cross-site header) being reused; VicEmergency's own site does the same.
        const r = await fetch(FEED + '?_=' + Date.now());
        if (!r.ok) throw new Error('VicEmergency answered ' + r.status);
        feedCache = {t: Date.now(), data: await r.json()};
      }
      feats = feedCache.data.features || [];
    } catch (e) {
      return {ok: false, error: String(e), events: []};
    }
    const out = [];
    for (const f of feats) {
      const p = f.properties || {}, g = f.geometry, pt = repPoint(g);
      if (!pt) continue;
      const d = haversine(lat, lon, pt[0], pt[1]);
      if (d > radius) continue;
      const fields = {};
      for (const [k, v] of Object.entries(p)) if (['string', 'number', 'boolean'].includes(typeof v) && v !== '') fields[k] = v;
      out.push({
        id: String(first(p, 'id', 'sourceId', 'eventId') || `${pt[0].toFixed(4)},${pt[1].toFixed(4)}-${first(p, 'created')}`),
        feedType: String(first(p, 'feedType') || 'incident').toLowerCase(),
        category: first(p, 'category1', 'category', 'eventType') || 'Other',
        subcategory: first(p, 'category2', 'subCategory') || '',
        title: first(p, 'name', 'sourceTitle', 'headline', 'category2', 'category1') || 'Event',
        status: first(p, 'status', 'action', 'statusDescription') || '',
        location: first(p, 'location', 'locality', 'area') || '',
        agency: first(p, 'sourceOrg', 'agency', 'source') || '',
        size: first(p, 'sizeFmt', 'size') || '',
        resources: first(p, 'resources') || '',
        created: first(p, 'created', 'originDateTime', 'sent') || '',
        updated: first(p, 'updated', 'lastUpdated') || '',
        url: first(p, 'url', 'webUrl', 'link') || '',
        lat: +pt[0].toFixed(5), lon: +pt[1].toFixed(5),
        dist_km: Math.round(d * 10) / 10, bearing: Math.round(bearing(lat, lon, pt[0], pt[1])),
        geometry: hasArea(g) ? g : null,
        fields,
      });
    }
    out.sort((a, b) => a.dist_km - b.dist_km);
    return {ok: true, error: null, demo: false, fetched_at: new Date(feedCache.t).toISOString(), events: out};
  };

  window.apiFdr = async () => {
    try {
      const r = await fetch('fdr.json?_=' + Math.floor(Date.now() / 300000));
      if (!r.ok) throw new Error('fdr.json ' + r.status);
      return await r.json();
    } catch (e) {
      return {ok: false, error: String(e), items: []};
    }
  };

  window.apiWeather = async (lat, lon) => {
    const q = new URLSearchParams({
      latitude: lat, longitude: lon, timezone: 'Australia/Sydney', wind_speed_unit: 'kmh', forecast_hours: 12,
      current: 'temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m',
      hourly: 'temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m', forecast_days: 5, daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,wind_speed_10m_max,wind_gusts_10m_max,wind_direction_10m_dominant',
    });
    try {
      const r = await fetch('https://api.open-meteo.com/v1/forecast?' + q);
      return await r.json();
    } catch (e) {
      return {error: String(e)};
    }
  };

  const DIR8 = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
  const stepText = st => {
    const m = st.maneuver || {}, t = m.type || '', mod = (m.modifier || '').trim();
    const road = st.name || st.ref || '', onto = road ? ` onto ${road}` : '';
    if (t === 'depart') return `Head ${DIR8[Math.round((m.bearing_after || 0) / 45) % 8]}` + (road ? ` on ${road}` : '');
    if (t === 'arrive') return 'Arrive near the incident' + (road ? ` (${road})` : '');
    if (['roundabout', 'rotary', 'roundabout turn'].includes(t)) return m.exit ? `At the roundabout take exit ${m.exit}${onto}` : `Go through the roundabout${onto}`;
    if (t === 'fork') return `Keep ${mod || 'ahead'} at the fork${onto}`;
    if (['merge', 'on ramp', 'off ramp'].includes(t)) return `${t[0].toUpperCase() + t.slice(1)} ${mod}${onto}`.replace(/\s+/g, ' ');
    if (t === 'end of road') return `At the end of the road turn ${mod}${onto}`;
    if (mod === 'straight' || mod === '' || t === 'new name' || t === 'continue') return (mod === 'straight' || mod === '') ? `Continue${onto}` : `Continue ${mod}${onto}`;
    return `Turn ${mod}${onto}`;
  };
  const routeCache = new Map();
  window.apiRoute = async (a, b) => {
    const key = [a, b].flat().map(x => (+x).toFixed(4)).join(',');
    if (routeCache.has(key)) return routeCache.get(key);
    const url = `https://router.project-osrm.org/route/v1/driving/${(+a[1]).toFixed(5)},${(+a[0]).toFixed(5)};${(+b[1]).toFixed(5)},${(+b[0]).toFixed(5)}?overview=full&geometries=geojson&steps=true`;
    try {
      const d = await (await fetch(url)).json();
      if (d.code !== 'Ok' || !d.routes || !d.routes.length) return {ok: false, error: d.message || d.code};
      const r = d.routes[0], steps = [];
      for (const leg of r.legs || []) for (const st of leg.steps || [])
        steps.push({text: stepText(st), dist_m: Math.round(st.distance || 0), loc: (st.maneuver || {}).location});
      const w = d.waypoints || [];
      const res = {ok: true, duration_s: Math.round(r.duration), distance_m: Math.round(r.distance), geometry: r.geometry, steps,
        start_snap_m: w.length ? Math.round(w[0].distance || 0) : 0, end_snap_m: w.length ? Math.round(w[w.length - 1].distance || 0) : 0};
      routeCache.set(key, res);
      return res;
    } catch (e) {
      return {ok: false, error: String(e)};
    }
  };
})();
