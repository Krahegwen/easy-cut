// Prueba de extremo a extremo del collage (la guía de «De mi ordenador»), en la app Tauri real por CDP y con los
// botones y las teclas de verdad (en el modo de pruebas: sin sonido y sin quitar el foco):
//
// - Con el vídeo vacío, «Hacer un collage» no se puede pulsar.
// - «Hacer un collage»: las tarjetas solo enseñan su casilla «Para el collage» (ni «Trozo» ni «Encima» ni «Sonido»);
//   se marcan con el ratón y con Tab e Intro; con 2 salen las dos distribuciones dibujadas con la propuesta ya elegida
//   («Te propongo esta»), y se elige otra con Tab e Intro; con 3, las seis; con 4, los cuatro cuadrantes.
// - «Hacer un collage con estos»: cada vídeo en una pista de efectos nueva, en la línea, con el sitio, el tamaño y la
//   forma de su hueco; cada uno dura lo suyo; un solo paso de deshacer (y rehacer).
// - En la vista previa, cada vídeo en su hueco (getBoundingClientRect frente a los huecos de la plantilla), sin
//   solaparse y con la rendija entre ellos; «Volumen» en la barra de un vídeo con sonido; reproducir a 1× midiendo la
//   deriva de cada uno (data-sync) y los fotogramas perdidos, y que el que tiene sonido suena (no está callado).
// - «Pantalla completa» (F en «Tamaño y sitio») con forma propia: lo justo para cubrir el marco.
// - Guardar «Para WhatsApp» y medir en el fichero el color de cada hueco, el gris de debajo por la rendija, y que
//   suenan los vídeos con sonido.
// - Las teclas dibujadas valen y nada se sale, a 1280×800 y 1100×700; capturas collage-*.png.
//
// PowerShell (con Rust/cargo en el PATH y la app cerrada):
//   node scripts/collage-e2e.mjs
// Con la app ya abierta a mano: --no-launch. Empieza y acaba con resetProjects() y borra lo que guarda. Sale con 1 si
// algo falla.

import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { appTestEnv, APP_LAUNCH_OPTIONS, connectToApp, sleep } from './cdp.mjs'

const { values: opts } = parseArgs({
  options: {
    port: { type: 'string', default: '4853' },
    media: { type: 'string', default: resolve('test-output') },
    shots: { type: 'string', default: resolve('test-output', 'screenshots') },
    'no-launch': { type: 'boolean', default: false },
    'keep-open': { type: 'boolean', default: false },
    ...APP_LAUNCH_OPTIONS,
  },
})
const port = Number(opts.port)
const launch = !opts['no-launch']
mkdirSync(opts.shots, { recursive: true })

const results = []
function check(name, ok, detail = '') {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'OK   ' : 'FALLO'} ${name}${detail ? ` — ${detail}` : ''}`)
  return ok
}

// Ficheros «del ordenador»: un trozo gris con su voz (440 Hz), un rojo con 1 kHz (6 s), un verde con 1,7 kHz (5 s) y un
// vertical corto (2 s, azul) sin sonido.
const own = resolve(opts.media, 'collage-e2e')
mkdirSync(own, { recursive: true })
const f = {
  base: join(own, 'Gris con voz.mp4'),
  red: join(own, 'Rojo con tono.mp4'),
  green: join(own, 'Verde con tono.mp4'),
  tall: join(own, 'Vertical azul.mp4'),
}
const ff = (args) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args])
const enc = ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '30']
const aac = ['-c:a', 'aac', '-b:a', '192k', '-shortest']
if (!existsSync(f.base)) ff(['-f', 'lavfi', '-i', 'color=c=0x787878:size=1920x1080:rate=30:duration=12', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=12', ...enc, ...aac, f.base])
if (!existsSync(f.red)) ff(['-f', 'lavfi', '-i', 'color=c=0xc83232:size=1920x1080:rate=30:duration=6', '-f', 'lavfi', '-i', 'sine=frequency=1000:sample_rate=48000:duration=6', ...enc, ...aac, f.red])
if (!existsSync(f.green)) ff(['-f', 'lavfi', '-i', 'color=c=0x28be46:size=1920x1080:rate=30:duration=5', '-f', 'lavfi', '-i', 'sine=frequency=1700:sample_rate=48000:duration=5', ...enc, ...aac, f.green])
if (!existsSync(f.tall)) ff(['-f', 'lavfi', '-i', 'color=c=0x3232c8:size=1080x1920:rate=30:duration=2', ...enc, f.tall])

const outputFolder = join(homedir(), 'Videos', 'Mis montajes (pruebas)')
const filesBefore = new Set(existsSync(outputFolder) ? readdirSync(outputFolder) : [])

// ------------------------------------------------------------------ arrancar y cerrar la app

let devProcess = null

async function cdpReachable() {
  try {
    await fetch(`http://127.0.0.1:${port}/json/version`)
    return true
  } catch {
    return false
  }
}

async function startApp() {
  if (!launch) return
  if (await cdpReachable()) throw new Error(`Ya hay algo escuchando en el ${port}: cierra la app o usa --no-launch`)
  const env = {
    ...process.env,
    ...appTestEnv(port, { withSound: opts['with-sound'], foreground: opts.foreground }),
    PATH: `${join(homedir(), '.cargo', 'bin')};${process.env.PATH}`,
  }
  devProcess = spawn('cmd.exe', ['/d', '/s', '/c', 'pnpm tauri dev'], { env, stdio: 'ignore', windowsHide: true })
}

async function stopApp() {
  if (!launch) return
  try {
    execFileSync('taskkill', ['/IM', 'easy-cut.exe', '/F'], { stdio: 'ignore' })
  } catch {
    // Ya estaba cerrada.
  }
  if (devProcess?.pid) {
    try {
      execFileSync('taskkill', ['/PID', String(devProcess.pid), '/T', '/F'], { stdio: 'ignore' })
    } catch {
      // Ya había terminado.
    }
  }
  devProcess = null
  for (let i = 0; i < 40 && (await cdpReachable()); i++) await sleep(250)
}

// ------------------------------------------------------------------ utilidades

let app

async function shot(name) {
  await sleep(450)
  await app.screenshot(join(opts.shots, name))
}

async function noErrorDialog(where) {
  const msg = await app.text('[data-testid=error-message]')
  if (msg) {
    const details = await app.evaluate('return window.__easyCut.store.error.value?.details ?? ""')
    throw new Error(`Error en pantalla (${where}): ${msg}\n${details}`)
  }
}

async function waitScreen(testid, timeoutMs = 20_000) {
  await app.waitFor(`return !!document.querySelector('[data-testid=${testid}]')`, { timeoutMs, what: `pantalla ${testid}` })
  await sleep(200)
}

const S = (expr, args = {}) =>
  app.evaluate(`const store = window.__easyCut.store; const tracks = window.__easyCut.tracks; const domain = window.__easyCut.domain; ${expr}`, args)
const queuePick = (paths) => app.evaluate('window.__easyCut.queuePickedVideos(args.p); return true', { p: paths })
const fileName = (p) => p.split(/[\\/]/).pop()
/** Los elementos de las pistas de efectos (los del collage), con su pista, tiempo y aspecto. */
const effects = () =>
  S(`return domain.resolveTracks(store.project.value).filter((r) => r.track.kind === 'effect').map((r) => ({ id: r.item.id, track: r.track.name, file: r.item.source.path?.split(/[\\\\/]/).pop() ?? null, start: r.startMs, end: r.shownEndMs, volume: r.item.volume, look: r.item.look }))`)

/** Lleva la línea a `ms` pulsando en la regla de las pistas (como con el ratón). */
async function seekTo(ms) {
  await app.evaluate(`const s = document.querySelector('[data-testid=tracks-scroller]'); const px = Number(document.querySelector('[data-testid=tracks-view]').dataset.pxPerSec);
    const header = document.querySelector('.corner').getBoundingClientRect().width; const want = args.ms / 1000 * px;
    if (want < s.scrollLeft || want > s.scrollLeft + s.clientWidth - header - 30) s.scrollLeft = Math.max(0, want - 100); return true`, { ms })
  const r = await app.evaluate('const r = document.querySelector("[data-testid=tracks-ruler]").getBoundingClientRect(); return { l: r.left, y: r.top + r.height / 2 }')
  const px = await app.evaluate('return Number(document.querySelector("[data-testid=tracks-view]")?.dataset.pxPerSec ?? 0)')
  await app.clickAt(r.l + (ms / 1000) * px, r.y)
  await sleep(450)
}

/** Pulsa un elemento que puede estar fuera de la vista de su lista (la lleva antes a la vista). */
async function clickIn(selector) {
  await app.evaluate('document.querySelector(args.s).scrollIntoView({ block: "center" }); return true', { s: selector })
  await sleep(150)
  await app.click(selector)
}

async function selectItem(itemId) {
  const c = await app.center(`[data-testid=track-item][data-item-id="${itemId}"]`)
  await app.clickAt(c.x, c.y)
  await sleep(250)
}

/** «Tab e Intro» sobre un botón: se le da el foco desde el anterior con Tab (como con el teclado) y se pulsa Intro. */
async function tabEnter(selector) {
  await app.evaluate(`const el = document.querySelector(args.s); el.scrollIntoView({ block: 'center' }); el.focus(); return true`, { s: selector })
  await app.key('Tab', { shift: true })
  await app.key('Tab')
  const focused = await app.evaluate('return document.activeElement?.matches(args.s) ?? false', { s: selector })
  await app.key('Enter')
  await sleep(150)
  return focused
}

async function visibleKeyHintsAreShortcuts(where) {
  const res = await app.evaluate(`const active = window.__easyCut.shortcuts().filter((s) => s.enabled).map((s) => s.label);
    const drawn = [...document.querySelectorAll('[data-key-hint]')].filter((k) => { const r = k.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(k).visibility !== 'hidden' && !k.closest('button:disabled') }).map((k) => k.dataset.key);
    const missing = [...new Set(drawn.filter((d) => !active.includes(d)))];
    return { drawn: [...new Set(drawn)], missing }`)
  check(`Cada tecla dibujada vale (${where})`, res.missing.length === 0, res.missing.length ? `sin atajo: ${res.missing.join(', ')}` : res.drawn.join(' '))
}

/** Nada de la guía se sale de su panel ni de la ventana. */
async function guideFits(where) {
  const r = await app.evaluate(`const bar = document.querySelector('[data-testid=pool-collage-bar]'); if (!bar) return null; const panel = bar.closest('[data-testid=library-computer]').getBoundingClientRect();
    const out = [...bar.querySelectorAll('button')].map((b) => b.getBoundingClientRect()).filter((b) => b.width > 0 && (b.right > Math.min(innerWidth, panel.right) + 1 || b.left < panel.left - 1));
    return { out: out.length, width: Math.round(bar.getBoundingClientRect().width) }`)
  check(`La guía cabe en su panel (${where})`, !!r && r.out === 0, JSON.stringify(r))
}

function ffprobe(path) {
  return JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,codec_name,width,height', '-of', 'json', path], { encoding: 'utf8' }))
}
/** Color medio de un cuadrado de `size` px en (fx, fy) (fracciones del marco) del fotograma de `sec`. */
function color(path, sec, fx, fy, size = 8) {
  const v = ffprobe(path).streams.find((s) => s.codec_type === 'video')
  const x = Math.round(fx * v.width - size / 2)
  const y = Math.round(fy * v.height - size / 2)
  const buf = execFileSync('ffmpeg', ['-v', 'error', '-ss', sec.toFixed(3), '-i', path, '-frames:v', '1', '-vf', `crop=${size}:${size}:${x}:${y},scale=1:1:flags=area,format=rgb24`, '-f', 'rawvideo', '-'])
  return [...buf.subarray(0, 3)]
}
function toneRms(path, hz, fromMs, toMs) {
  const band = `bandpass=f=${hz}:width_type=h:width=80`
  const buf = execFileSync('ffmpeg', ['-v', 'error', '-i', path, '-vn', '-af', `${band},${band},aformat=sample_fmts=flt:channel_layouts=mono`, '-ar', '48000', '-f', 'f32le', '-'], { maxBuffer: 512 * 1024 * 1024 })
  const s = new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4))
  const a = Math.round(fromMs * 48)
  const b = Math.min(s.length, Math.round(toMs * 48))
  let sum = 0
  for (let i = a; i < b; i++) sum += s[i] * s[i]
  return Math.sqrt(sum / Math.max(1, b - a))
}
const near = (a, b, tol) => a.every((v, i) => Math.abs(v - b[i]) <= tol)
const RED = [200, 50, 50]
const GREEN = [40, 190, 70]
const BLUE = [50, 50, 200]
const GREY = [120, 120, 120]

/** Reproduce `ms` desde donde está y mide cada poco la deriva de los efectos (data-sync) y los fotogramas perdidos. */
async function measurePlayback(ids, ms) {
  await app.evaluate(`window.__q0 = [...document.querySelectorAll('[data-testid=player] video')].map((v) => { const q = v.getVideoPlaybackQuality(); return [q.totalVideoFrames, q.droppedVideoFrames] }); return true`)
  await app.key(' ')
  const samples = []
  const t0 = Date.now()
  await sleep(500)
  while (Date.now() - t0 < ms) {
    const s = await app.evaluate(`const sync = JSON.parse(document.querySelector('[data-testid=track-layers]').dataset.sync || '{}');
      return args.ids.map((k) => { const v = sync[k]; const el = document.querySelector('[data-testid=track-effect][data-item-id="' + k + '"]'); return v ? { k, d: v.actual === null ? null : v.actual - v.expected, playing: !!el && !el.paused, active: v.active, muted: el ? el.muted : null, volume: el ? el.volume : null } : { k, d: null } })`, { ids })
    samples.push(s)
    await sleep(120)
  }
  await app.key(' ')
  const quality = await app.evaluate(`const now = [...document.querySelectorAll('[data-testid=player] video')].map((v) => { const q = v.getVideoPlaybackQuality(); return [q.totalVideoFrames, q.droppedVideoFrames] });
    let total = 0, dropped = 0; now.forEach((q, i) => { const b = window.__q0[i] ?? [0, 0]; total += Math.max(0, q[0] - b[0]); dropped += Math.max(0, q[1] - b[1]) }); return { total, dropped }`)
  return { samples, quality }
}

// ================================================================== prueba

try {
  await startApp()
  app = await connectToApp(port, { timeoutMs: 240_000 })
  console.log(`Conectado a ${app.url}`)
  await app.waitFor('return !!window.__easyCut?.store', { timeoutMs: 60_000, what: 'store de la app (modo desarrollo)' })
  await app.evaluate('await window.__easyCut.resetProjects(); location.reload(); return true')
  await sleep(1500)
  app.close()
  app = await connectToApp(port)
  await app.waitFor('return !!window.__easyCut?.store')
  await app.setViewport(1280, 800)
  await waitScreen('new-video')

  // --- Montaje: un trozo gris de 12 s; los otros tres, traídos a «De mi ordenador» (y quitados de las pistas).
  await app.click('[data-testid=new-video]')
  await waitScreen('pick-videos')
  await queuePick([f.base])
  await app.click('[data-testid=pick-videos]')
  await waitScreen('editor', 30_000)
  await app.waitFor('return !document.querySelector("[data-testid=preparing]") && window.__easyCut.store.project.value.clips.length === 1', { timeoutMs: 30_000 })
  await app.key('b')
  await app.waitFor('return !!document.querySelector("[data-testid=library-tab-computer]")', { timeoutMs: 5000, what: 'biblioteca' })
  await app.click('[data-testid=library-tab-computer]')
  await queuePick([f.red, f.green, f.tall])
  await app.click('[data-testid=library-pick-files]')
  await app.waitFor('return window.__easyCut.domain.resolveTracks(window.__easyCut.store.project.value).length === 3', { timeoutMs: 20_000, what: 'los tres en las pistas' })
  await S('store.undo(); tracks.select(null); return true')
  await app.waitFor('return document.querySelectorAll("[data-testid=pool-item]").length === 4', { timeoutMs: 5000, what: 'los cuatro en «De mi ordenador»' })

  // --- Con el vídeo vacío, «Hacer un collage» no se puede pulsar.
  {
    await S('store.removeClip(store.project.value.clips[0].id); return true')
    await sleep(200)
    const disabled = await app.evaluate('return document.querySelector("[data-testid=pool-collage-start]")?.disabled ?? null')
    check('Con el vídeo vacío, «Hacer un collage» está desactivado', disabled === true, `disabled=${disabled}`)
    await S('store.undo(); return true')
    await app.waitFor('return window.__easyCut.store.project.value.clips.length === 1 && !document.querySelector("[data-testid=pool-collage-start]").disabled', { timeoutMs: 5000, what: 'el trozo de vuelta' })
  }
  await seekTo(1000)

  // --- La guía: solo las casillas; marcar con el ratón y con Tab e Intro; las distribuciones de 2.
  {
    await clickIn('[data-testid=pool-collage-start]')
    await app.waitFor('return !!document.querySelector("[data-testid=pool-collage-bar]")', { timeoutMs: 3000, what: 'la guía' })
    const cards = await app.evaluate(`return { checks: document.querySelectorAll('[data-testid=pool-collage-check]').length,
      others: document.querySelectorAll('[data-testid=pool-as-clip], [data-testid=pool-as-effect], [data-testid=pool-as-sound], [data-testid=pool-relink]').length }`)
    check('En la guía, las tarjetas solo enseñan su casilla (ni «Trozo», ni «Encima», ni «Sonido»)', cards.checks === 4 && cards.others === 0, JSON.stringify(cards))
    const check1 = (name) => `[data-testid=pool-item][data-path$="${name}"] [data-testid=pool-collage-check]`
    await clickIn(check1('Rojo con tono.mp4'))
    const viaKeys = await tabEnter(check1('Vertical azul.mp4'))
    const marked = await app.evaluate(`return [...document.querySelectorAll('[data-testid=pool-collage-check][aria-checked=true]')].map((b) => b.closest('[data-testid=pool-item]').dataset.path.split(/[\\\\/]/).pop())`)
    check('Se marca con el ratón y con Tab e Intro', viaKeys && marked.length === 2 && marked.includes('Vertical azul.mp4') && marked.includes('Rojo con tono.mp4'), `${viaKeys} ${marked.join(', ')}`)
    const layouts = await app.evaluate(`return { ids: [...document.querySelectorAll('[data-testid^=pool-layout-]')].filter((b) => b.getAttribute('role') === 'radio').map((b) => b.dataset.testid.replace('pool-layout-', '')),
      drawn: [...document.querySelectorAll('[data-testid=pool-collage-layouts] svg.layout-icon')].length,
      chosen: document.querySelector('[data-testid=pool-collage-bar]').dataset.layout,
      checked: document.querySelector('[data-testid=pool-collage-layouts] [aria-checked=true]')?.dataset.testid,
      suggested: document.querySelector('[data-testid=pool-layout-suggested]')?.closest('button')?.dataset.testid }`)
    check(
      'Con 2: las dos distribuciones dibujadas y la propuesta ya elegida («Te propongo esta»: uno al lado del otro)',
      layouts.ids.join('|') === 'side-by-side|stacked' && layouts.drawn === 2 && layouts.chosen === 'side-by-side' && layouts.checked === 'pool-layout-side-by-side' && layouts.suggested === 'pool-layout-side-by-side',
      JSON.stringify(layouts),
    )
    await shot('collage-01-guia-dos.png')
    const keyed = await tabEnter('[data-testid=pool-layout-stacked]')
    const now = await app.evaluate('return document.querySelector("[data-testid=pool-collage-bar]").dataset.layout')
    check('Otra distribución se elige con Tab e Intro', keyed && now === 'stacked', `${keyed} ${now}`)
    // Con 4: solo los cuatro cuadrantes. Luego se vuelve a 3.
    await clickIn(check1('Verde con tono.mp4'))
    await clickIn(check1('Gris con voz.mp4'))
    const four = await app.evaluate(`return { ids: [...document.querySelectorAll('[data-testid=pool-collage-layouts] [role=radio]')].map((b) => b.dataset.testid), full: [...document.querySelectorAll('[data-testid=pool-collage-check]:disabled')].length }`)
    check('Con 4: los cuatro cuadrantes, y no se puede marcar más', four.ids.join('|') === 'pool-layout-quadrants', JSON.stringify(four))
    await clickIn(check1('Gris con voz.mp4'))
    const three = await app.evaluate(`return { n: document.querySelectorAll('[data-testid=pool-collage-layouts] [role=radio]').length, chosen: document.querySelector('[data-testid=pool-collage-bar]').dataset.layout }`)
    check('Con 3: las seis, y vuelve a la propuesta (el vertical, en el hueco alto)', three.n === 6 && ['big-left', 'big-right'].includes(three.chosen), JSON.stringify(three))
    await shot('collage-02-guia-tres.png')
    for (const [w, h] of [[1280, 800], [1100, 700]]) {
      await app.setViewport(w, h)
      await sleep(300)
      await guideFits(`${w}×${h}`)
      await visibleKeyHintsAreShortcuts(`la guía, ${w}×${h}`)
      // Al bajar por la lista, la barra con las distribuciones y «Hacer un collage con estos» se queda a la vista.
      const sticky = await app.evaluate(`const c = document.querySelector('[data-testid=library-computer]'); c.scrollTop = c.scrollHeight;
        const cr = c.getBoundingClientRect(), bar = document.querySelector('[data-testid=pool-collage-bar]').getBoundingClientRect(), mk = document.querySelector('[data-testid=pool-collage-make]').getBoundingClientRect();
        const hit = document.elementFromPoint(mk.left + mk.width / 2, mk.top + mk.height / 2);
        const out = { scrolled: c.scrollTop, barTop: Math.round(bar.top - cr.top), makeIn: mk.top >= cr.top - 0.5 && mk.bottom <= cr.bottom + 0.5 && mk.right <= cr.right + 0.5, makeOnTop: !!hit?.closest('[data-testid=pool-collage-make]') };
        c.scrollTop = 0; return out`)
      check(`La barra de la guía se queda fija al bajar por la lista y «Hacer un collage con estos» cabe (${w}×${h})`, sticky.makeIn && sticky.makeOnTop && sticky.barTop >= -1 && sticky.barTop <= 12, JSON.stringify(sticky))
      await shot(`collage-03-guia-${w}x${h}.png`)
    }
    await app.setViewport(1280, 800)
  }

  // --- «Hacer un collage con estos»: cada vídeo en una pista de efectos nueva, en la línea; un paso de deshacer.
  let ids = []
  let chosen
  {
    chosen = await app.evaluate('return document.querySelector("[data-testid=pool-collage-bar]").dataset.layout')
    const before = (await S('return store.project.value.tracks.length'))
    await clickIn('[data-testid=pool-collage-make]')
    await app.waitFor('return window.__easyCut.domain.resolveTracks(window.__easyCut.store.project.value).length === 3', { timeoutMs: 15_000, what: 'el collage puesto' })
    const list = await effects()
    ids = list.map((x) => x.id)
    const tracksNow = await S('return store.project.value.tracks.map((t) => [t.kind, t.name])')
    check('Tres pistas de efectos nuevas, una por vídeo', tracksNow.length === before + 3 && new Set(list.map((x) => x.track)).size === 3 && list.every((x) => /^Collage, vídeo \d$/.test(x.track)), JSON.stringify(tracksNow))
    const durations = Object.fromEntries(list.map((x) => [x.file, x.end - x.start]))
    check('Todos en la línea; cada uno dura lo suyo (rojo 6 s, verde 5 s, vertical 2 s)', list.every((x) => Math.abs(x.start - 1000) < 120) && Math.abs(durations['Rojo con tono.mp4'] - 6000) < 40 && Math.abs(durations['Verde con tono.mp4'] - 5000) < 40 && Math.abs(durations['Vertical azul.mp4'] - 2000) < 40, JSON.stringify(list.map((x) => [x.file, x.start, x.end])))
    check('Con la forma de su hueco, llenándolo, «Normal»', list.every((x) => x.look.shape && x.look.fit === 'cover' && x.look.mix === 'normal' && x.look.box.scale === 1), JSON.stringify(list.map((x) => x.look.shape)))
    check('Los que tienen sonido suenan (volumen 100 %); el vertical, sin sonido', list.every((x) => (x.file === 'Vertical azul.mp4' ? x.volume === 0 : x.volume === 1)), JSON.stringify(list.map((x) => [x.file, x.volume])))
    const toast = await app.evaluate('return document.querySelector("[data-testid=toast]")?.textContent ?? ""')
    check('Lo dice, con «Deshacer»', /Collage de 3/.test(toast) && /Deshacer/.test(toast), toast)
    const guideGone = await app.evaluate('return !document.querySelector("[data-testid=pool-collage-bar]") && document.querySelectorAll("[data-testid=pool-as-effect]").length > 0')
    check('La guía se cierra y las tarjetas vuelven a tener sus botones', guideGone)
    await S('store.hideToast(); return true')
    await app.key('z', { ctrl: true })
    const afterUndo = await S('return [domain.resolveTracks(store.project.value).length, store.project.value.tracks.length]')
    await app.key('y', { ctrl: true })
    const afterRedo = await S('return domain.resolveTracks(store.project.value).length')
    check('Un solo paso de deshacer (y rehacer)', afterUndo[0] === 0 && afterUndo[1] === before && afterRedo === 3, `${afterUndo} → ${afterRedo}`)
    await shot('collage-04-puesto.png')
  }

  // --- En la vista previa: cada vídeo en su hueco, sin solaparse, con la rendija.
  {
    await seekTo(1500)
    await app.waitFor(`return args.ids.every((id) => { const v = document.querySelector('[data-testid=track-effect][data-item-id="' + id + '"]'); return v && v.readyState >= 2 })`, { args: { ids }, timeoutMs: 15_000, what: 'los tres vídeos en la vista previa' })
    const geo = await app.evaluate(`const host = document.querySelector('[data-testid=track-layers]').getBoundingClientRect();
      return { W: host.width, H: host.height, items: args.ids.map((id) => { const v = document.querySelector('[data-testid=track-effect][data-item-id="' + id + '"]'); const r = v.getBoundingClientRect();
        return { id, x: (r.left - host.left) / host.width, y: (r.top - host.top) / host.height, w: r.width / host.width, h: r.height / host.height, fit: getComputedStyle(v).objectFit } }) }`, { ids })
    const want = await S(`const layout = domain.layoutById(args.l); return domain.cellRects(layout, 1, 1).map((r) => [r.left, r.top, r.width, r.height])`, { l: chosen })
    const list = await effects()
    // Cada elemento con el rectángulo de alguno de los huecos (el orden lo decide la guía).
    const matched = geo.items.map((g) => want.findIndex((r) => Math.abs(r[0] - g.x) < 0.01 && Math.abs(r[1] - g.y) < 0.01 && Math.abs(r[2] - g.w) < 0.01 && Math.abs(r[3] - g.h) < 0.01))
    check('Cada vídeo en su hueco de la plantilla (y en uno distinto)', matched.every((m) => m >= 0) && new Set(matched).size === 3 && geo.items.every((g) => g.fit === 'cover'), JSON.stringify({ geo, want, matched }))
    const tallId = list.find((x) => x.file === 'Vertical azul.mp4').id
    const tallCell = want[matched[geo.items.findIndex((g) => g.id === tallId)]]
    check('El vertical va en el hueco alto', !!tallCell && tallCell[3] > 0.9, JSON.stringify(tallCell))
    const gapOk = geo.items.every((a, i) => geo.items.every((b, j) => i === j || a.x + a.w <= b.x + 1e-3 || b.x + b.w <= a.x + 1e-3 || a.y + a.h <= b.y + 1e-3 || b.y + b.h <= a.y + 1e-3))
    const minGap = Math.min(...geo.items.flatMap((a) => geo.items.filter((b) => b !== a && b.x > a.x + a.w - 0.01).map((b) => (b.x - (a.x + a.w)) * geo.W)))
    check('Sin solaparse y con la rendija entre ellos (por la que se ve lo de debajo)', gapOk && minGap > 0.5, `rendija ${minGap.toFixed(1)} px`)
    await shot('collage-05-vista-previa.png')
  }

  // --- La barra de un vídeo con sonido lleva «Volumen»; el vertical (sin sonido), no.
  {
    const list = await effects()
    const red = list.find((x) => x.file === 'Rojo con tono.mp4')
    const tall = list.find((x) => x.file === 'Vertical azul.mp4')
    // Lo de la barra que no cabe va al menú «Más»: se mira en los dos sitios.
    const barText = async (testid) => {
      const read = () => app.evaluate(`return document.querySelector('[data-testid=${testid}]')?.textContent.trim() ?? null`)
      let t = await read()
      if (t === null && (await app.evaluate('return Number(document.querySelector("[data-testid=bar-more]")?.dataset.count ?? 0)')) > 0) {
        await app.click('[data-testid=bar-more]')
        t = await read()
        await app.key('Escape')
      }
      return t
    }
    await selectItem(red.id)
    const vol = await barText('item-volume')
    await selectItem(tall.id)
    const noVol = (await barText('item-volume')) === null
    check('«Volumen» en la barra del rojo (100 %); el vertical no tiene', !!vol && /100\s*%/.test(vol) && noVol, `${vol} · ${noVol}`)
    for (const [w, h] of [[1280, 800], [1100, 700]]) {
      await app.setViewport(w, h)
      await selectItem(red.id)
      await visibleKeyHintsAreShortcuts(`vídeo del collage elegido, ${w}×${h}`)
    }
    await app.setViewport(1280, 800)
    // «Pantalla completa» en «Tamaño y sitio» (F): lo justo para cubrir el marco con su forma.
    await selectItem(red.id)
    await seekTo(2000)
    await app.click('[data-testid=item-box]')
    await app.key('f')
    const box = await S('return domain.findItem(store.project.value, args.id).item.look', { id: red.id })
    const k = box.keyframes.length ? box.keyframes[0].box : box.box
    const expected = Math.min(3, Math.max(1 / box.shape.width, 1 / box.shape.height))
    check('F en «Tamaño y sitio» con forma propia: centrado y lo justo para cubrir el marco', Math.abs(k.x - 0.5) < 1e-6 && Math.abs(k.scale - Math.round(expected * 1000) / 1000) < 1e-6, JSON.stringify(k))
    await shot('collage-06-pantalla-completa.png')
    await app.key('Escape')
    await app.key('z', { ctrl: true })
    await S('tracks.select(null); return true')
  }

  // --- Reproducir a 1×: la deriva de cada vídeo, los fotogramas perdidos y que el que tiene sonido suena.
  {
    await seekTo(1100)
    const list = await effects()
    const m = await measurePlayback(ids, 3500)
    const drifts = m.samples.flat().filter((s) => s.playing && s.d !== null).map((s) => Math.abs(s.d))
    drifts.sort((x, y) => x - y)
    const max = drifts.length ? drifts[drifts.length - 1] : null
    const median = drifts.length ? drifts[Math.floor(drifts.length / 2)] : null
    check('A 1×: cada vídeo va sincronizado (mediana ≤ 60 ms, máximo < 150 ms)', drifts.length > 5 && median <= 60 && max < 150, `mediana ${median} ms, máximo ${max} ms, ${drifts.length} medidas`)
    const lostPct = m.quality.total ? (100 * m.quality.dropped) / m.quality.total : 0
    check('A 1×: fotogramas perdidos ≤ 5 % (o ≤ 3)', m.quality.dropped <= 3 || lostPct <= 5, `${m.quality.dropped} de ${m.quality.total} (${lostPct.toFixed(1)} %)`)
    const redId = list.find((x) => x.file === 'Rojo con tono.mp4').id
    const heard = m.samples.flat().filter((s) => s.k === redId && s.playing)
    check('En la vista previa suena el rojo (su <video> no está callado y tiene volumen)', heard.length > 3 && heard.every((s) => s.muted === false && s.volume > 0.9), JSON.stringify(heard.slice(0, 2)))
  }

  // --- Guardar «Para WhatsApp» y medir en el fichero.
  {
    await app.click('[data-testid=save-video]')
    await waitScreen('save-view')
    await app.click('[data-testid=preset-whatsapp]')
    await app.waitFor('return !!document.querySelector("[data-testid=done-view]")', { timeoutMs: 180_000, what: 'vídeo guardado' })
    await noErrorDialog('guardar el collage')
    const out = await S('return store.lastExport.value.path')
    const probe = ffprobe(out)
    check('Guardado: 12 s, con imagen y sonido', Math.abs(Number(probe.format.duration) - 12) < 0.1 && !!probe.streams.find((s) => s.codec_type === 'audio'), `${probe.format.duration} s`)
    const want = { 'Rojo con tono.mp4': RED, 'Verde con tono.mp4': GREEN, 'Vertical azul.mp4': BLUE }
    const list = await effects()
    const rows = []
    let ok = true
    for (const x of list) {
      const got = color(out, 2, x.look.box.x, x.look.box.y)
      rows.push(`${x.file}: ${got}`)
      if (!near(got, want[x.file], 14)) ok = false
    }
    check('En el fichero, cada hueco su vídeo', ok, rows.join(' · '))
    // La rendija vertical entre el hueco alto y los otros dos (2 px en medio de ella) y, a los 4 s, donde estaba el
    // vertical (ya acabado), el gris de debajo.
    const tall = list.find((x) => x.file === 'Vertical azul.mp4')
    const slitX = tall.look.box.x < 0.5 ? tall.look.box.x + tall.look.shape.width / 2 + 0.0025 : tall.look.box.x - tall.look.shape.width / 2 - 0.0025
    const slit = color(out, 2, slitX, 0.5, 2)
    const after = color(out, 4, tall.look.box.x, tall.look.box.y)
    check('Por la rendija se ve el gris de debajo; y donde estaba el vertical, al acabarse, también', near(slit, GREY, 16) && near(after, GREY, 10), `rendija ${slit} · después ${after}`)
    const redTone = toneRms(out, 1000, 2500, 6000) / toneRms(f.red, 1000, 1000, 5000)
    const greenTone = toneRms(out, 1700, 2500, 5500) / toneRms(f.green, 1700, 1000, 4000)
    check('En el fichero suenan el rojo y el verde', redTone > 0.8 && greenTone > 0.8, `rojo ${redTone.toFixed(3)} · verde ${greenTone.toFixed(3)}`)
    await app.click('[data-testid=back-to-editor]')
    await waitScreen('editor')
  }
} catch (e) {
  check('La prueba ha llegado al final', false, e instanceof Error ? e.stack ?? e.message : String(e))
  try {
    await app?.screenshot(join(opts.shots, 'collage-zz-fallo.png'))
  } catch {
    // Sin captura.
  }
} finally {
  try {
    await app?.evaluate('await window.__easyCut.resetProjects(); return true')
  } catch {
    // La app ya no responde.
  }
  app?.close()
  if (!opts['keep-open']) await stopApp()
  if (existsSync(outputFolder)) {
    for (const name of readdirSync(outputFolder)) {
      if (!filesBefore.has(name) && (name.endsWith('.mp4') || name.endsWith('.m4a'))) {
        try {
          unlinkSync(join(outputFolder, name))
          console.log(`      borrado ${name}`)
        } catch (err) {
          console.log(`      no se ha podido borrar ${name}: ${err}`)
        }
      }
    }
  }
}

const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} comprobaciones correctas`)
process.exit(failed.length ? 1 : 0)
