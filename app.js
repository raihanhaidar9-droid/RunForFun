const $ = id => document.getElementById(id)
let db, act = null, points = [], watch = null, timer = null, lock = null, review = false, map, layer

// ---------- IndexedDB ----------
const openDB = () => new Promise((res, rej) => {
  const r = indexedDB.open('runforfun-web', 1)
  r.onupgradeneeded = () => {
    r.result.createObjectStore('activities', { keyPath: 'id' })
    r.result.createObjectStore('points', { autoIncrement: true }).createIndex('aid', 'aid')
  }
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error)
})
const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
const store = (name, mode = 'readonly') => db.transaction(name, mode).objectStore(name)
const saveAct = () => req(store('activities', 'readwrite').put(act))
const getPoints = id => req(store('points').index('aid').getAll(id))
async function removeAct(id) {
  const s = store('points', 'readwrite')
  for (const key of await req(s.index('aid').getAllKeys(id))) store('points', 'readwrite').delete(key)
  await req(store('activities', 'readwrite').delete(id))
}

// ---------- Perhitungan ----------
function meters(a, b) {
  const r = Math.PI / 180
  const h = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lon - a.lon) * r / 2) ** 2
  return 12742000 * Math.asin(Math.sqrt(h))
}
const two = n => String(Math.floor(n)).padStart(2, '0')
const clock = ms => `${two(ms / 3600000)}:${two(ms / 60000 % 60)}:${two(ms / 1000 % 60)}`
const pace = (ms, m) => { if (m < 20) return '-'; const s = Math.round(ms / m); return `${Math.floor(s / 60)}:${two(s % 60)}` }
const km = m => (m / 1000).toFixed(2)
const elapsed = () => act ? act.activeMs + (act.resumedAt ? Date.now() - act.resumedAt : 0) : 0
const card = (t, v) => `<div><dt>${t}</dt><dd>${v}</dd></div>`

// ---------- Jenis aktivitas ----------
const TYPES = { lari: { n: 'Lari', kcal: 1.036, max: 10 }, trail: { n: 'Lari trail', kcal: 1.15, max: 10 }, jalan: { n: 'Jalan kaki', kcal: 0.75, max: 4 }, daki: { n: 'Mendaki', kcal: 0.9, max: 4 }, renang: { n: 'Renang (perairan terbuka)', kcal: 3.5, max: 3 } }
const T = (a = act) => TYPES[a?.type || $('type').value] || TYPES.lari
const paceOf = (a, ms, m) => pace(ms, a?.type === 'renang' ? m * 10 : m)
const unit = a => a?.type === 'renang' ? '/100 m' : '/km'
$('type').innerHTML = Object.entries(TYPES).map(([k, v]) => `<option value="${k}">${v.n}</option>`).join('')

// ---------- Tampilan ----------
function render() {
  const d = act?.distance || 0, running = !!act?.resumedAt
  $('dist').textContent = km(d)
  $('time').textContent = clock(elapsed())
  $('avg').textContent = paceOf(act, elapsed(), d) + ' ' + unit(act || { type: $('type').value })
  $('cal').textContent = Math.round($('weight').value * d / 1000 * T().kcal)
  const recent = points.filter(p => p.seg === act?.seg && p.t > Date.now() - 30000)
  const rm = recent.slice(1).reduce((s, p, i) => s + meters(recent[i], p), 0)
  $('now').textContent = running && recent.length > 1 ? paceOf(act, recent.at(-1).t - recent[0].t, rm) : '-'
  $('main').textContent = !act ? 'GO!' : review ? 'Kembali' : running ? 'Pause' : 'Resume'
  $('main').classList.toggle('small', !!act)
  $('type').disabled = !!act
  if (act) $('type').value = act.type || 'lari'
  $('finish').hidden = !act || review
  $('save').hidden = $('discard').hidden = !review
}
function draw() {
  if (!map) return
  layer.clearLayers()
  if (!points.length) return
  for (const s of new Set(points.map(p => p.seg)))
    L.polyline(points.filter(p => p.seg === s).map(p => [p.lat, p.lon]), { color: '#111', weight: 5 }).addTo(layer)
  for (const p of [points[0], points.at(-1)])
    L.circleMarker([p.lat, p.lon], { color: '#111', fillColor: '#FFD400', fillOpacity: 1, radius: 7 }).addTo(layer)
  map.setView([points.at(-1).lat, points.at(-1).lon], 17)
}
function initMap() {
  if (!window.L) return $('map').textContent = 'Peta tidak tersedia offline.'
  if (map) return map.invalidateSize()
  map = L.map('map').setView([-2.5, 118], 4)
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '© OpenStreetMap' }).addTo(map)
  layer = L.layerGroup().addTo(map); draw()
}

// ---------- GPS ----------
async function onPosition({ coords: c, timestamp }) {
  if (!act?.resumedAt) return
  const acc = Math.round(c.accuracy)
  if (acc > 30) return $('gps').textContent = `Sinyal lemah (±${acc} m)`
  $('gps').textContent = `GPS aktif (±${acc} m)`
  const p = { aid: act.id, lat: c.latitude, lon: c.longitude, alt: c.altitude, t: timestamp, seg: act.seg }
  const prev = points.at(-1)
  if (prev && prev.seg === p.seg) {
    const d = meters(prev, p)
    if (d < 4 || d / Math.max(1, (p.t - prev.t) / 1000) > T().max) return // getaran atau lompatan GPS
    act.distance += d
  }
  points.push(p)
  const tx = db.transaction(['points', 'activities'], 'readwrite')
  tx.objectStore('points').add(p); tx.objectStore('activities').put(act)
  draw(); render()
}
const wake = async () => { try { if (act?.resumedAt) lock = await navigator.wakeLock?.request('screen') } catch {} }
function track(on) {
  if (watch !== null) navigator.geolocation.clearWatch(watch)
  clearInterval(timer); lock?.release(); watch = lock = null
  if (!on) return
  timer = setInterval(render, 1000); wake()
  watch = navigator.geolocation.watchPosition(onPosition,
    e => $('gps').textContent = e.code === 1 ? 'Izin lokasi ditolak. Aktifkan di pengaturan browser.' : 'Sinyal GPS hilang',
    { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 })
}

// ---------- Kontrol ----------
async function pause() {
  if (act.resumedAt) { act.activeMs = elapsed(); act.resumedAt = null; track(false); await saveAct() }
  render()
}
$('main').onclick = async () => {
  if (review) review = false
  else if (act?.resumedAt) return pause()
  else {
    if (act) { act.resumedAt = Date.now(); act.seg++ }
    else {
      points = []; draw()
      act = { type: $('type').value, id: Date.now().toString(36) + Math.random().toString(36).slice(2), start: Date.now(), activeMs: 0, resumedAt: Date.now(), distance: 0, seg: 0, status: 'recording' }
    }
    await saveAct(); track(true)
  }
  render()
}
$('finish').onclick = () => { review = true; pause() }
async function reset() { act = null; points = []; review = false; draw(); render(); await show('history') }
$('save').onclick = async () => { if (act.type === 'renang') { const m = Number(prompt('Jarak renang (meter), koreksi jika GPS kurang akurat:', Math.round(act.distance))); if (m > 0) act.distance = m }
  act.status = 'done'; await saveAct(); const a = act; await reset(); await openDetail(a) }
$('discard').onclick = async () => {
  if (!confirm('Buang aktivitas ini? Rekaman GPS dihapus permanen.')) return
  await removeAct(act.id); await reset()
}

// ---------- Analisis ----------
function track2(pts) { // jarak dan waktu aktif kumulatif
  let d = 0, t = 0
  return pts.map((p, i) => { const q = pts[i - 1]; if (q && q.seg === p.seg) { d += meters(q, p); t += p.t - q.t } return { d, t } })
}
function best(tr, target) {
  let min = Infinity, i = 0
  for (const e of tr) {
    while (i + 1 < tr.length && e.d - tr[i + 1].d >= target) i++
    if (e.d - tr[i].d >= target) min = Math.min(min, (e.t - tr[i].t) * target / (e.d - tr[i].d))
  }
  return min
}
function xy(pts, x, y, w, h) { // proyeksi rute ke kotak
  const k = Math.cos((pts[0]?.lat || 0) * Math.PI / 180)
  const q = pts.map(p => [p.lon * k, -p.lat])
  const xs = q.map(v => v[0]), ys = q.map(v => v[1])
  const x0 = Math.min(...xs), y0 = Math.min(...ys), W = Math.max(...xs) - x0, H = Math.max(...ys) - y0
  const s = Math.min(w / (W || 1e-6), h / (H || 1e-6))
  return q.map((v, i) => [x + (w - W * s) / 2 + (v[0] - x0) * s, y + (h - H * s) / 2 + (v[1] - y0) * s, pts[i].seg])
}
const thumb = pts => `<svg viewBox="0 0 100 60">${[...new Set(pts.map(p => p.seg))].map(s => `<polyline points="${xy(pts, 6, 6, 88, 48).filter(v => v[2] === s).map(v => v[0] + ',' + v[1]).join(' ')}"/>`).join('')}</svg>`

// ---------- Detail dan poster ----------
let cur, curPts = [], photo = null
function gain(pts) { // tanjakan, abaikan naik turun di bawah 3 m
  let ref = null, up = 0
  for (const { alt } of pts) { if (alt == null) continue; if (ref == null) ref = alt; else if (Math.abs(alt - ref) >= 3) { up += Math.max(0, alt - ref); ref = alt } }
  return ref == null ? null : Math.round(up)
}
const FIELDS = { jarak: 'Jarak', durasi: 'Durasi', pace: 'Pace', kalori: 'Kalori', hr: 'Heart rate', elevasi: 'Tanjakan', peta: 'Rute', quote: 'Quote' }
$('fields').insertAdjacentHTML('beforeend', Object.entries(FIELDS).map(([k, v]) => `<label><input type="checkbox" value="${k}" ${['hr', 'elevasi'].includes(k) ? '' : 'checked'}> ${v}</label>`).join(''))
const BACKUP = ['Satu langkah hari ini tetap berarti.', 'Pelan tidak apa-apa, asal terus bergerak.', 'Kalahkan dirimu yang kemarin.']
async function getQuote() {
  try {
    const r = await fetch('https://dummyjson.com/quotes/random/10', { signal: AbortSignal.timeout(5000) })
    const q = (await r.json()).find(x => x.quote.length <= 80)
    if (q) return `“${q.quote}” (${q.author})`
  } catch {}
  return BACKUP[Math.floor(Math.random() * BACKUP.length)]
}
function poster() {
  const c = $('poster'), g = c.getContext('2d'), theme = $('theme').value, design = $('design').value
  const on = k => $('fields').querySelector(`[value=${k}]`).checked
  g.clearRect(0, 0, 1080, 1350)
  if (theme === 'yellow' || theme === 'dark') { g.fillStyle = theme === 'yellow' ? '#FFD400' : '#151515'; g.fillRect(0, 0, 1080, 1350) }
  if (theme === 'photo') {
    g.fillStyle = '#333'; g.fillRect(0, 0, 1080, 1350)
    if (photo) { const s = Math.max(1080 / photo.width, 1350 / photo.height); g.drawImage(photo, (1080 - photo.width * s) / 2, (1350 - photo.height * s) / 2, photo.width * s, photo.height * s) }
    g.fillStyle = '#0006'; g.fillRect(0, 0, 1080, 1350)
  }
  if (design === 'kartu') { g.fillStyle = '#111e'; g.fillRect(40, 750, 1000, 560) }
  const ink = theme === 'yellow' && design !== 'kartu' ? '#111' : '#fff'
  const text = (t, x, y, size, color = ink) => { g.fillStyle = color; g.font = `600 ${size}px Oswald, sans-serif`; g.fillText(t, x, y, 980) }
  g.textAlign = 'center'
  text('RUN FOR FUN · ' + T(cur).n.toUpperCase(), 540, 80, 40, theme === 'yellow' ? '#111' : '#fff')
  if (on('peta')) {
    const box = { klasik: [100, 130, 880, 620], stiker: [560, 140, 440, 440], kartu: [100, 130, 880, 560], fokus: [290, 130, 500, 360] }[design]
    g.strokeStyle = theme === 'yellow' ? '#111' : '#FFD400'; g.lineWidth = 14; g.lineCap = g.lineJoin = 'round'
    let seg; g.beginPath()
    for (const [x, y, s] of xy(curPts, ...box)) { s === seg ? g.lineTo(x, y) : g.moveTo(x, y); seg = s }
    g.stroke()
  }
  const up = gain(curPts), weight = Number($('weight').value)
  const data = [
    on('jarak') && ['Jarak', km(cur.distance) + ' km'], on('durasi') && ['Durasi', clock(cur.activeMs)],
    on('pace') && ['Pace ' + unit(cur), paceOf(cur, cur.activeMs, cur.distance)],
    on('kalori') && ['Kalori', Math.round(weight * cur.distance / 1000 * T(cur).kcal) + ' kkal'],
    on('hr') && cur.hrN && ['Rata-rata HR', Math.round(cur.hrSum / cur.hrN) + ' bpm'],
    on('elevasi') && up != null && ['Tanjakan', up + ' m']].filter(Boolean)
  if (design === 'stiker') {
    g.textAlign = 'left'
    data.forEach(([l, v], i) => { text(l, 80, 180 + i * 170, 34); text(v, 80, 265 + i * 170, 80) })
  } else {
    let y = design === 'fokus' ? 720 : 860
    if (design === 'fokus' && data.length) { const [l, v] = data.shift(); text(v, 540, y, 210); text(l, 540, y + 60, 34); y += 200 }
    data.forEach(([l, v], i) => { const x = i % 2 ? 780 : 300, yy = y + Math.floor(i / 2) * 140; text(v, x, yy, 76); text(l, x, yy + 45, 30) })
  }
  g.textAlign = 'center'
  if (on('quote') && cur.quote) text(cur.quote, 540, 1262, 30)
  text(new Date(cur.start).toLocaleDateString('id-ID', { dateStyle: 'long' }), 540, 1330, 28)
}
$('design').onchange = $('fields').onchange = poster
$('newq').onclick = async () => { cur.quote = await getQuote(); await req(store('activities', 'readwrite').put(cur)); poster() }

async function openDetail(a) {
  cur = a; curPts = await getPoints(a.id)
  $('title').textContent = T(a).n + ' ' + new Date(a.start).toLocaleString('id-ID')
  const tr = track2(curPts); let last = 0, n = 1, html = ''
  for (const e of tr) if (e.d >= n * 1000) { html += `<p>Km ${n}<b>${clock(e.t - last)}</b></p>`; last = e.t; n++ }
  $('splits').innerHTML = html || '<p>Belum mencapai 1 km.</p>'
  await show('detail'); await document.fonts.load('600 40px Oswald').catch(() => {}); poster()
  if (!a.quote) { a.quote = await getQuote(); await req(store('activities', 'readwrite').put(a)); if (cur === a) poster() }
}
function download(blob, name) {
  const l = document.createElement('a'); l.href = URL.createObjectURL(blob); l.download = name; l.click()
  setTimeout(() => URL.revokeObjectURL(l.href), 1000)
}
$('theme').onchange = poster
$('photo').onchange = e => { const img = new Image(); img.onload = () => { photo = img; $('theme').value = 'photo'; poster() }; img.src = URL.createObjectURL(e.target.files[0]) }
$('png').onclick = () => $('poster').toBlob(b => download(b, `lari-${cur.id}.png`))
$('gpx').onclick = () => {
  const segs = [...new Set(curPts.map(p => p.seg))].map(s => '<trkseg>' + curPts.filter(p => p.seg === s).map(p =>
    `<trkpt lat="${p.lat}" lon="${p.lon}">${p.alt != null ? `<ele>${p.alt}</ele>` : ''}<time>${new Date(p.t).toISOString()}</time></trkpt>`).join('') + '</trkseg>').join('')
  download(new Blob([`<?xml version="1.0"?><gpx version="1.1" creator="Run For Fun" xmlns="http://www.topografix.com/GPX/1/1"><trk>${segs}</trk></gpx>`], { type: 'application/gpx+xml' }), `lari-${cur.id}.gpx`)
}
$('del').onclick = async () => { if (confirm('Hapus aktivitas ini?')) { await removeAct(cur.id); show('history') } }
$('import').onchange = async e => {
  const xml = new DOMParser().parseFromString(await e.target.files[0].text(), 'text/xml')
  const id = 'gpx' + Date.now(), pts = []
  xml.querySelectorAll('trkseg').forEach((s, seg) => s.querySelectorAll('trkpt').forEach(p => {
    const t = Date.parse(p.querySelector('time')?.textContent), ele = p.querySelector('ele')
    if (t) pts.push({ aid: id, lat: +p.getAttribute('lat'), lon: +p.getAttribute('lon'), alt: ele ? +ele.textContent : null, t, seg })
  }))
  e.target.value = ''
  if (pts.length < 2) return alert('File GPX tidak berisi rute dengan waktu.')
  const tr = track2(pts).at(-1)
  for (const p of pts) await req(store('points', 'readwrite').add(p))
  await req(store('activities', 'readwrite').put({ id, start: pts[0].t, activeMs: tr.t, distance: tr.d, status: 'done' }))
  refresh()
}

// ---------- Dashboard dan riwayat ----------
async function refresh() {
  const list = (await req(store('activities').getAll())).filter(a => a.status === 'done').sort((a, b) => b.start - a.start)
  const sum = (l, k) => l.reduce((s, a) => s + a[k], 0)
  const days = [...Array(7)].map((_, i) => { const d = new Date(); d.setDate(d.getDate() - 6 + i); const m = sum(list.filter(a => new Date(a.start).toDateString() === d.toDateString()), 'distance'); return { d, m } })
  const max = Math.max(1000, ...days.map(x => x.m))
  $('bars').innerHTML = days.map(x => `<div><small>${x.m ? km(x.m) : ''}</small><i style="height:${x.m / max * 100}px"></i>${x.d.toLocaleDateString('id-ID', { weekday: 'short' })}</div>`).join('')
  const week = new Date(); week.setHours(0, 0, 0, 0); week.setDate(week.getDate() - (week.getDay() + 6) % 7)
  const wm = sum(list.filter(a => a.start >= +week), 'distance'), goal = $('goal').value * 1000
  $('ring').style.setProperty('--p', Math.min(100, wm / goal * 100) || 0)
  $('ring').firstElementChild.textContent = km(wm) + ' km'
  const all = await Promise.all(list.map(a => getPoints(a.id)))
  const rec = m => { const v = Math.min(Infinity, ...all.filter((_, i) => (list[i].type || 'lari') === 'lari').map(p => best(track2(p), m))); return v < Infinity ? clock(v) : '-' }
  $('records').innerHTML = card('1 km', rec(1000)) + card('5 km', rec(5000)) + card('10 km', rec(10000)) + card('Terjauh', list.length ? km(Math.max(...list.map(a => a.distance))) + ' km' : '-')
  $('stats').innerHTML = card('Jarak', km(sum(list, 'distance')) + ' km') + card('Durasi', clock(sum(list, 'activeMs'))) + card('Pace', pace(sum(list, 'activeMs'), sum(list, 'distance'))) + card('Aktivitas', list.length)
  $('list').replaceChildren(...list.map((a, i) => {
    const el = document.createElement('button'); el.className = 'card item'
    el.innerHTML = `${thumb(all[i])}<b>${km(a.distance)} km</b><span>${T(a).n}, ${new Date(a.start).toLocaleDateString('id-ID', { dateStyle: 'medium' })}, ${clock(a.activeMs)}</span>`
    el.onclick = () => openDetail(a); return el
  }))
  if (!list.length) $('list').textContent = 'Belum ada aktivitas. Tekan Start Run untuk memulai.'
}
async function show(page) {
  for (const s of document.querySelectorAll('section')) s.hidden = s.id !== page
  for (const b of document.querySelectorAll('nav button')) b.setAttribute('aria-current', b.dataset.page === page)
  scrollTo(0, 0)
  if (page === 'run') initMap(); else if (page !== 'detail') await refresh()
}
$('today').textContent = new Date().toLocaleDateString('id-ID', { dateStyle: 'full' })
$('goal').value = localStorage.getItem('goal') || 15
$('goal').onchange = () => { localStorage.setItem('goal', $('goal').value); refresh() }
const icon = () => $('mode').textContent = (document.documentElement.classList.contains('light') ? '☀️' : '🌙') + ' Tema'
if (localStorage.getItem('light')) document.documentElement.classList.add('light')
icon()
$('mode').onclick = () => { localStorage.setItem('light', document.documentElement.classList.toggle('light') ? '1' : ''); icon() }
$('type').onchange = render

// ---------- Heart rate Bluetooth ----------
$('hrbtn').onclick = async () => {
  if (!navigator.bluetooth) return alert('Browser ini tidak mendukung Bluetooth. Coba Chrome di Android.')
  try {
    const dev = await navigator.bluetooth.requestDevice({ filters: [{ services: ['heart_rate'] }] })
    const ch = await (await (await dev.gatt.connect()).getPrimaryService('heart_rate')).getCharacteristic('heart_rate_measurement')
    dev.addEventListener('gattserverdisconnected', () => $('hr').textContent = '-')
    ch.addEventListener('characteristicvaluechanged', e => {
      const v = e.target.value, bpm = v.getUint8(0) & 1 ? v.getUint16(1, true) : v.getUint8(1)
      $('hr').textContent = bpm
      if (act?.resumedAt && bpm) { act.hrSum = (act.hrSum || 0) + bpm; act.hrN = (act.hrN || 0) + 1; saveAct() }
    })
    await ch.startNotifications()
  } catch (e) { if (e.name !== 'NotFoundError') alert('Gagal menyambung sensor detak jantung.') }
}
// ---------- Mode saku ----------
$('pocket').onclick = () => { $('black').hidden = false; wake(); document.documentElement.requestFullscreen?.().catch(() => {}) }
let lastTap = 0
$('black').onclick = () => { // ketukan ganda dihitung sendiri karena dblclick tidak andal di HP
  const now = Date.now()
  if (now - lastTap > 600) { lastTap = now; return }
  lastTap = 0; $('black').hidden = true
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
}

// ---------- Mulai ----------
const net = () => $('net').textContent = navigator.onLine ? 'Online' : 'Offline'
addEventListener('online', net); addEventListener('offline', net); net()
document.addEventListener('visibilitychange', () => { if (!document.hidden && act?.resumedAt) track(true) })
$('weight').value = localStorage.getItem('weight') || 60
$('weight').oninput = () => { localStorage.setItem('weight', $('weight').value); render() }
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js')
;(async () => {
  db = await openDB()
  act = (await req(store('activities').getAll())).find(a => a.status === 'recording') || null
  if (act) { // pulihkan sesi yang terputus dalam keadaan pause
    points = await getPoints(act.id)
    if (act.resumedAt) act.activeMs += Math.max(0, (points.at(-1)?.t || 0) - act.resumedAt)
    act.resumedAt = null; await saveAct()
  }
  document.querySelectorAll('[data-page]').forEach(b => b.onclick = () => show(b.dataset.page))
  navigator.storage?.persist?.()
  render(); await show(act ? 'run' : 'home')
})()
