<script setup lang="ts">
// «Biblioteca», siempre a la derecha de la vista previa en «Tu vídeo»: Sonidos / Efectos (por categorías y con
// buscador, al que lleva la B) y «De mi ordenador». Se prueba antes de poner: los sonidos suenan con su botón o dejando el ratón un momento encima
// (src/lib/hover-preview.ts); los efectos se mueven en su tarjeta con el ratón encima o el foco (quietos si no)
// y, con «Probar sobre mi vídeo», en la vista previa. «Poner aquí» lo pone donde está la línea.
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import {
  baseName,
  countByCategory,
  describeMediaEntry,
  describeUsage,
  formatDuration,
  libraryFetchMessage,
  mediaUsage,
  NO_USAGE,
  poolActions,
  ASPECT_VALUES,
  layoutsFor,
  MAX_COLLAGE_CELLS,
  MIN_COLLAGE_CELLS,
  poolForDisplay,
  searchLibrary,
  usageTotal,
  type LibraryAsset,
  type LibraryCategory,
  type LibraryIcon,
  type MediaEntry,
} from '../../domain'
import { createHoverPreview, hoverSoundPlan } from '../../lib/hover-preview'
import { LAYER_PRIORITY } from '../../lib/shortcuts'
import { CancelledError } from '../../native/bridge'
import { useShortcuts } from '../../lib/use-shortcuts'
import { library, store, tracks } from '../../store'
import type { LibraryDragSource } from '../../store/tracks'
import AppIcon from '../AppIcon.vue'
import type { IconName } from '../icons'
import KeyHint from '../KeyHint.vue'
import CreditsDialog from './CreditsDialog.vue'
import LibraryWhere from './LibraryWhere.vue'
import LayoutIcon from '../LayoutIcon.vue'

/**
 * Con el vídeo reproduciéndose en la vista previa, pasar el ratón no hace sonar nada (se mezclaría con el vídeo
 * y no se oiría bien ninguno de los dos); el botón sí. Los efectos y los vídeos de «De mi ordenador» no suenan,
 * así que sí se mueven.
 */
const props = defineProps<{ previewPlaying?: boolean }>()

const tab = computed(() => tracks.libraryTab.value)
const query = ref('')
const category = ref<string | null>(null)
const creditsOpen = ref(false)

const kind = computed(() => (tab.value === 'effect' ? 'effect' : 'sound'))
const categories = computed<LibraryCategory[]>(() => library.categories.value.filter((c) => c.kind === kind.value))
const results = computed(() => (tab.value === 'computer' ? [] : searchLibrary(library.catalog.value, kind.value, query.value, category.value)))
/** Cuántos hay en cada categoría con lo que se está buscando (el contador de cada botón). */
const counts = computed(() => countByCategory(library.catalog.value, kind.value, query.value))
const total = computed(() => Object.values(counts.value).reduce((s, n) => s + n, 0))
const categoryName = computed(() => categories.value.find((c) => c.id === category.value)?.name ?? '')

watch(tab, () => {
  category.value = null
  hover.release()
  focusFx.value = null
  stopSound()
})

// Al buscar o cambiar de categoría, la lista vuelve arriba (si no, se queda a media lista de lo anterior).
const grid = ref<HTMLElement | null>(null)
watch([query, category, tab], () => {
  if (grid.value) grid.value.scrollTop = 0
})

const ICONS: Record<LibraryIcon, IconName> = {
  party: 'party',
  clap: 'clap',
  bell: 'bell',
  music: 'music',
  fire: 'fire',
  light: 'light',
  snow: 'snow',
  heart: 'heart',
  star: 'star',
  frame: 'frame',
  whoosh: 'whoosh',
  laugh: 'laugh',
  check: 'check',
  // Una «×» junto al desplegable parecería «quitar el filtro».
  cross: 'warning',
  drum: 'drum',
  voice: 'mic',
  countdown: 'clock',
  objects: 'library',
}
function iconOf(id: string): IconName {
  const c = library.catalog.value.categories.find((x) => x.id === id)
  return c ? ICONS[c.icon] : 'star'
}

// ------------------------------------------------------------------ probar un sonido (botón o pasando el ratón)

// Lo que suena se identifica con una clave: «a:<id>» (biblioteca) o «p:<ruta>» («De mi ordenador»).
const assetKey = (a: LibraryAsset) => `a:${a.id}`
const poolKey = (m: MediaEntry) => `p:${m.path}`

const audio = ref<HTMLAudioElement | null>(null)
const playingKey = ref<string | null>(null)
/** Vídeo de «De mi ordenador» que se está viendo en su miniatura (sin sonido si es por pasar el ratón). */
const poolVideo = ref<{ path: string; muted: boolean } | null>(null)

async function playSrc(key: string, src: string) {
  stopSound()
  const el = audio.value
  if (!el) return
  el.src = src
  playingKey.value = key
  await el.play()
}

async function toggleSound(a: LibraryAsset) {
  const key = assetKey(a)
  hover.claim(key)
  if (playingKey.value === key) {
    stopSound()
    return
  }
  stopSound()
  try {
    const path = await library.ensureAsset(a)
    await playSrc(key, store.mediaSrc(path))
  } catch (e) {
    playingKey.value = null
    if (!(e instanceof CancelledError)) store.showError(libraryFetchMessage(a.name, e), e)
  }
}
function stopSound() {
  const el = audio.value
  if (el && !el.paused) el.pause()
  playingKey.value = null
  poolVideo.value = null
}

/** Botón de una tarjeta de «De mi ordenador»: un sonido suena; un vídeo se ve (con su sonido) en la miniatura. */
async function togglePool(m: MediaEntry) {
  const key = poolKey(m)
  hover.claim(key)
  if (playingKey.value === key) {
    stopSound()
    return
  }
  stopSound()
  if (m.kind === 'video') {
    playingKey.value = key
    poolVideo.value = { path: m.path, muted: false }
    return
  }
  try {
    await playSrc(key, store.mediaSrc(m.path))
  } catch (e) {
    playingKey.value = null
    console.warn('[easy-cut] no se ha podido escuchar', m.path, e)
  }
}

// ------------------------------------------------------------------ vistas previas de los efectos

// Quietas en un fotograma, pintado en un <canvas>; se mueve (con su <video>) la que tiene el ratón encima (tras
// el retardo) o el foco del teclado. Medido con scripts/library-perf.mjs: todas moviéndose, el renderer gastaba
// la mitad más y la página pintaba a la mitad de fotogramas; y un <video> en pausa a la vista seguía costando en
// cada fotograma (con 14 tarjetas, el hilo principal del 16 % al 47 % mientras se reproduce el vídeo).
const POSTER_AT = 0.45
const previews = ref<Record<string, string>>({})
const previewEls = new Map<string, HTMLVideoElement>()
const hoverFx = ref<string | null>(null)
const focusFx = ref<string | null>(null)
watch(
  [tab, results],
  () => {
    if (tab.value !== 'effect') return
    for (const a of results.value) {
      if (previews.value[a.id]) continue
      void library.ensurePreview(a).then((p) => {
        if (p) previews.value = { ...previews.value, [a.id]: store.mediaSrc(p) }
      })
    }
  },
  { immediate: true },
)
function registerPreview(id: string, el: unknown) {
  if (el instanceof HTMLVideoElement) previewEls.set(id, el)
  else previewEls.delete(id)
}
const posterEls = new Map<string, HTMLCanvasElement>()
function registerPoster(id: string, el: unknown) {
  if (el instanceof HTMLCanvasElement) posterEls.set(id, el)
  else posterEls.delete(id)
}
/** Copia al canvas el fotograma de la vista previa (solo si está quieta: se ve el canvas, no el vídeo). */
function drawPoster(id: string, v: HTMLVideoElement) {
  const c = posterEls.get(id)
  if (!c || isMoving(id) || !v.videoWidth) return
  if (c.width !== v.videoWidth || c.height !== v.videoHeight) {
    c.width = v.videoWidth
    c.height = v.videoHeight
  }
  const ctx = c.getContext('2d')
  if (!ctx) return
  ctx.clearRect(0, 0, c.width, c.height)
  ctx.drawImage(v, 0, 0)
}
function toPoster(v: HTMLVideoElement) {
  if (Number.isFinite(v.duration) && v.duration > 0) v.currentTime = v.duration * POSTER_AT
}
function isMoving(id: string): boolean {
  return hoverFx.value === id || focusFx.value === id
}
function syncPreview(id: string) {
  const v = previewEls.get(id)
  if (!v) return
  if (isMoving(id)) {
    v.currentTime = 0
    void v.play().catch(() => {})
  } else {
    v.pause()
    toPoster(v)
  }
}
watch([hoverFx, focusFx], ([h, f], [oh, of]) => {
  for (const id of new Set([h, f, oh, of])) if (id) syncPreview(id)
})

// ------------------------------------------------------------------ pasar el ratón por encima

const hover = createHoverPreview<string>({
  allowed: (key) => !(props.previewPlaying && soundKey(key)),
  async start(key, signal) {
    if (key.startsWith('fx:')) {
      hoverFx.value = key.slice(3)
      return
    }
    if (key.startsWith('p:')) {
      const m = pool.value.find((x) => x.path === key.slice(2))
      if (!m || isLost(m.path) || m.kind === 'image') return
      stopSound()
      if (m.kind === 'video') {
        playingKey.value = key
        poolVideo.value = { path: m.path, muted: true }
      } else if (m.kind === 'sound') await playSrc(key, store.mediaSrc(m.path))
      return
    }
    const a = library.asset(key.slice(2))
    if (!a) return
    const plan = hoverSoundPlan(a, library.isDownloaded(a))
    if (plan === 'skip') return
    // Si lo trae esta prueba (y no otra cosa que ya lo estuviera trayendo), al salir antes de que suene se cancela.
    const ownFetch = plan === 'fetch' && library.downloadProgress(a) === null
    if (ownFetch) signal.addEventListener('abort', () => signal.reason !== 'claimed' && library.cancel(a.file))
    try {
      const path = await library.ensureAsset(a)
      if (signal.aborted) return
      await playSrc(key, store.mediaSrc(path))
    } catch (e) {
      if (!(e instanceof CancelledError)) console.warn(`[easy-cut] no se ha podido probar ${a.id}`, e)
    }
  },
  stop(key) {
    if (key.startsWith('fx:')) {
      if (hoverFx.value === key.slice(3)) hoverFx.value = null
    } else if (playingKey.value === key) stopSound()
  },
})

/** ¿Suena? (los efectos no; un vídeo de «De mi ordenador» se ve sin sonido). */
function soundKey(key: string): boolean {
  if (key.startsWith('a:')) return true
  if (key.startsWith('p:')) return pool.value.find((m) => m.path === key.slice(2))?.kind === 'sound'
  return false
}

/** Solo el ratón (o el lápiz): un toque en una pantalla táctil no es «pasar por encima». */
function onEnter(e: PointerEvent, key: string) {
  if (e.pointerType === 'mouse' || e.pointerType === 'pen') hover.enter(key)
}
function onLeave(e: PointerEvent, key: string) {
  if (e.pointerType === 'mouse' || e.pointerType === 'pen') hover.leave(key)
}
/** El foco del teclado en una tarjeta de efecto la mueve (no suena nada); en un sonido, nada. */
function onFocusIn(a: LibraryAsset) {
  if (a.kind === 'effect') focusFx.value = a.id
}
function onFocusOut(a: LibraryAsset, e: FocusEvent) {
  const card = e.currentTarget as HTMLElement
  if (focusFx.value === a.id && !card.contains(e.relatedTarget as Node | null)) focusFx.value = null
}

watch(
  () => props.previewPlaying,
  (p) => {
    if (p && hover.active !== null && soundKey(hover.active)) hover.release()
  },
)

async function put(a: LibraryAsset) {
  hover.release()
  stopSound()
  if (tracks.trying.value?.asset.id === a.id) tracks.trying.value = null
  await tracks.addAsset(a, tracks.playheadMs.value)
}

const searchInput = ref<HTMLInputElement | null>(null)

/** B (o /): al buscador. En «De mi ordenador» no hay buscador: se pasa a «Sonidos». */
async function focusSearch() {
  if (tab.value === 'computer') {
    tracks.libraryTab.value = 'sound'
    await nextTick()
  }
  searchInput.value?.focus()
  searchInput.value?.select()
}

useShortcuts({
  id: 'library',
  title: 'Biblioteca',
  priority: LAYER_PRIORITY.overlay,
  active: () => !creditsOpen.value,
  shortcuts: () => [{ id: 'library-search', keys: ['/'], label: '/', description: 'buscar en la biblioteca', run: () => void focusSearch() }],
})

onBeforeUnmount(() => {
  hover.release()
  stopSound()
  stopCardDrag()
  guideObserver?.disconnect()
})

function progressOf(a: LibraryAsset): number | null {
  return library.downloadProgress(a)
}

// ------------------------------------------------------------------ «De mi ordenador»: lo ya traído

const pool = computed(() => (tab.value === 'computer' ? poolForDisplay(store.project.value) : []))

// La guía «Hacer un collage»: se marcan de 2 a 4 vídeos o fotos (las tarjetas solo enseñan su casilla), debajo
// salen las distribuciones de ese número con la que mejor encaja ya elegida («Te propongo esta») y «Hacer un collage
// con estos» pone cada uno en una pista de efectos nueva, en la línea, con el sitio y la forma de su hueco.
const collagePick = ref<string[] | null>(null)
const collageable = (m: MediaEntry) => m.kind !== 'sound' && !isLost(m.path)
const canCollage = computed(() => store.project.value.clips.length > 0 && pool.value.filter(collageable).length >= MIN_COLLAGE_CELLS)
const frameAspect = computed(() => ASPECT_VALUES[store.project.value.aspect])
/** La distribución que propone la guía para lo marcado (null con menos de 2). */
const suggested = computed(() => {
  const list = collagePick.value
  return list && list.length >= MIN_COLLAGE_CELLS ? tracks.suggestCollage(list) : null
})
const layoutChoices = computed(() => (collagePick.value && collagePick.value.length >= MIN_COLLAGE_CELLS ? layoutsFor(collagePick.value.length) : []))
/** La elegida a mano (si no, la propuesta). Vuelve a la propuesta al cambiar lo marcado. */
const chosenLayout = ref<string | null>(null)
watch(collagePick, () => (chosenLayout.value = null), { deep: true })
const layoutId = computed(() => {
  const c = chosenLayout.value
  return c && layoutChoices.value.some((l) => l.id === c) ? c : (suggested.value?.layoutId ?? layoutChoices.value[0]?.id ?? null)
})
function toggleCollagePick(path: string) {
  const list = collagePick.value
  if (!list) return
  collagePick.value = list.includes(path) ? list.filter((p) => p !== path) : list.length >= MAX_COLLAGE_CELLS ? list : [...list, path]
}
/**
 * Alto de la barra de la guía (fija arriba al bajar por la lista): lo que se lleva a la vista con el teclado (o con
 * scrollIntoView) queda debajo de ella, no tapado.
 */
const guideHeight = ref(0)
let guideObserver: ResizeObserver | null = null
let guideEl: HTMLElement | null = null
function observeGuide(el: unknown) {
  if (el === guideEl) return
  guideEl = el instanceof HTMLElement ? el : null
  guideObserver?.disconnect()
  guideObserver = null
  if (!(el instanceof HTMLElement)) {
    guideHeight.value = 0
    return
  }
  guideObserver = new ResizeObserver(() => (guideHeight.value = el.offsetHeight))
  guideObserver.observe(el)
}
async function makeCollage() {
  const list = collagePick.value
  const id = layoutId.value
  if (!list || list.length < MIN_COLLAGE_CELLS || !id) return
  const added = await tracks.makeCollage(list, id, tracks.playheadMs.value)
  if (added > 0) collagePick.value = null
}
const usage = computed(() => mediaUsage(store.project.value))
function usesOf(path: string): number {
  return usageTotal(usage.value.get(path) ?? NO_USAGE)
}
function usageText(path: string): string {
  return describeUsage(usage.value.get(path) ?? NO_USAGE)
}
function isLost(path: string): boolean {
  return !!store.missing.value[path]
}
const poolThumbs = ref<Record<string, string | null>>({})
watch(
  pool,
  (list) => {
    for (const m of list) {
      if (m.path in poolThumbs.value || m.kind === 'sound' || isLost(m.path)) continue
      if (m.kind === 'image') {
        poolThumbs.value = { ...poolThumbs.value, [m.path]: store.mediaSrc(m.path) }
        continue
      }
      poolThumbs.value = { ...poolThumbs.value, [m.path]: null }
      void store.thumbnail(m.path, Math.min(1000, Math.round(m.durationMs / 2)), 96).then((t) => {
        poolThumbs.value = { ...poolThumbs.value, [m.path]: t?.url ?? null }
      })
    }
  },
  { immediate: true },
)
function poolThumb(m: MediaEntry): string | null {
  return isLost(m.path) ? null : (poolThumbs.value[m.path] ?? null)
}

// ------------------------------------------------------------------ arrastrar a las pistas

/**
 * Coger una tarjeta y soltarla en una pista (o en la fila «Vídeo», si puede ser un trozo): con eventos de puntero
 * (con `dragDropEnabled` de Tauri el arrastre HTML5 no es fiable). Unos píxeles de margen para que un clic no sea
 * un arrastre; tras soltar, el clic que llega después no pulsa nada. «Poner aquí» y los botones siguen.
 */
const DRAG_PX = 6
let pending: { source: LibraryDragSource; x: number; y: number } | null = null
function cardDown(source: LibraryDragSource, e: PointerEvent) {
  if (e.button !== 0 || collagePick.value) return
  if ((e.target as HTMLElement).closest('input, select, textarea')) return
  pending = { source, x: e.clientX, y: e.clientY }
  window.addEventListener('pointermove', cardMove)
  window.addEventListener('pointerup', cardUp)
  window.addEventListener('pointercancel', cardCancel)
}
function cardMove(e: PointerEvent) {
  const p = pending
  if (!p) return
  if (!tracks.libraryDrag.value) {
    if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < DRAG_PX) return
    hover.release()
    stopSound()
    tracks.startLibraryDrag(p.source, e.clientX, e.clientY)
    document.body.classList.add('library-dragging')
  }
  e.preventDefault()
  tracks.moveLibraryDrag(e.clientX, e.clientY, e.altKey)
}
function stopCardDrag() {
  pending = null
  document.body.classList.remove('library-dragging')
  window.removeEventListener('pointermove', cardMove)
  window.removeEventListener('pointerup', cardUp)
  window.removeEventListener('pointercancel', cardCancel)
}
function swallowClick(e: MouseEvent) {
  e.stopPropagation()
  e.preventDefault()
}
function cardUp() {
  const dragging = !!tracks.libraryDrag.value
  stopCardDrag()
  if (!dragging) return
  // El clic que el navegador manda al soltar sobre la misma tarjeta no debe pulsar su botón.
  window.addEventListener('click', swallowClick, { capture: true, once: true })
  window.setTimeout(() => window.removeEventListener('click', swallowClick, { capture: true }), 0)
  void tracks.dropLibraryDrag()
}
function cardCancel() {
  stopCardDrag()
  tracks.cancelLibraryDrag()
}

defineExpose({ focusSearch })
</script>

<template>
  <aside class="library" data-testid="library-panel" aria-label="Biblioteca">
    <div class="tabs" role="tablist" aria-label="Biblioteca">
      <h2 class="lib-title"><AppIcon name="library" :size="20" /> Biblioteca</h2>
      <button role="tab" :aria-selected="tab === 'sound'" class="tab" :class="{ on: tab === 'sound' }" type="button" data-testid="library-tab-sounds" @click="tracks.libraryTab.value = 'sound'">
        <AppIcon name="sound" :size="20" /> Sonidos
      </button>
      <button role="tab" :aria-selected="tab === 'effect'" class="tab" :class="{ on: tab === 'effect' }" type="button" data-testid="library-tab-effects" @click="tracks.libraryTab.value = 'effect'">
        <AppIcon name="light" :size="20" /> Efectos
      </button>
      <button role="tab" :aria-selected="tab === 'computer'" class="tab" :class="{ on: tab === 'computer' }" type="button" data-testid="library-tab-computer" @click="tracks.libraryTab.value = 'computer'">
        <AppIcon name="folder" :size="20" /> De mi ordenador
      </button>
    </div>

    <template v-if="tab !== 'computer'">
      <div class="filters">
        <label class="search">
          <AppIcon name="search" :size="20" />
          <input ref="searchInput" v-model="query" type="search" spellcheck="false" autocomplete="off" :placeholder="tab === 'sound' ? 'Buscar: aplausos, campana…' : 'Buscar: luz, nieve, confeti…'" aria-label="Buscar en la biblioteca" data-testid="library-search" />
          <KeyHint k="B" />
        </label>
        <!-- Con una docena de categorías, unos botones ocuparían media biblioteca: un desplegable con su contador. -->
        <label class="category" :class="{ on: category !== null }">
          <AppIcon :name="category ? iconOf(category) : 'library'" :size="20" />
          <select v-model="category" aria-label="Categoría" data-testid="library-category">
            <option :value="null" data-category="">Todo ({{ total }})</option>
            <template v-for="c in categories" :key="c.id">
              <!-- Buscando, solo las categorías donde hay algo (y la elegida, aunque se quede vacía). -->
              <option v-if="!query.trim() || counts[c.id] || category === c.id" :value="c.id" :data-category="c.id" :data-count="counts[c.id] ?? 0">
                {{ c.name }} ({{ counts[c.id] ?? 0 }})
              </option>
            </template>
          </select>
        </label>
      </div>
      <div ref="grid" class="grid" :class="tab" data-testid="library-grid">
        <p v-if="results.length === 0" class="empty muted">
          No hay nada con «{{ query }}»<template v-if="category"> en «{{ categoryName }}»</template>. Prueba con otra palabra<template v-if="category"> o mira en «Todo»</template>.
        </p>
        <article
          v-for="a in results"
          :key="a.id"
          class="asset"
          :class="{ playing: playingKey === assetKey(a) || isMoving(a.id), trying: tracks.trying.value?.asset.id === a.id }"
          :data-asset-id="a.id"
          :data-moving="isMoving(a.id) ? '1' : '0'"
          data-testid="library-asset"
          @pointerdown="cardDown({ type: 'asset', asset: a }, $event)"
          @pointerenter="onEnter($event, a.kind === 'sound' ? assetKey(a) : `fx:${a.id}`)"
          @pointerleave="onLeave($event, a.kind === 'sound' ? assetKey(a) : `fx:${a.id}`)"
          @focusin="onFocusIn(a)"
          @focusout="onFocusOut(a, $event)"
        >
          <button v-if="a.kind === 'sound'" class="listen" type="button" :aria-label="playingKey === assetKey(a) ? `Parar «${a.name}»` : `Escuchar «${a.name}»`" :data-testid="`library-listen-${a.id}`" @click="toggleSound(a)">
            <AppIcon :name="playingKey === assetKey(a) ? 'stop' : 'play'" :size="22" />
          </button>
          <div v-else class="preview">
            <img v-if="a.still && previews[a.id]" :src="previews[a.id]" alt="" draggable="false" />
            <template v-else-if="previews[a.id]">
              <!-- Quieta, un fotograma pintado en un canvas: un <video> en pausa a la vista seguía costando cada fotograma. -->
              <canvas v-show="!isMoving(a.id)" :ref="(el) => registerPoster(a.id, el)" class="poster" data-testid="library-poster" />
              <video
                v-show="isMoving(a.id)"
                :ref="(el) => registerPreview(a.id, el)"
                :src="previews[a.id]"
                muted
                loop
                playsinline
                preload="auto"
                disablepictureinpicture
                @loadedmetadata="isMoving(a.id) ? syncPreview(a.id) : toPoster($event.target as HTMLVideoElement)"
                @seeked="drawPoster(a.id, $event.target as HTMLVideoElement)"
              />
            </template>
            <span v-else class="spinner" />
          </div>
          <div class="info">
            <!-- Si no cabe, se corta con «…» y el nombre entero queda en el título (y en el botón de escuchar). -->
            <strong class="asset-name" :title="a.name">{{ a.name }}</strong>
            <span class="meta muted" :title="a.description">
              <AppIcon :name="iconOf(a.category)" :size="15" class="meta-icon" />
              <span class="meta-text">
                {{ a.still ? 'Imagen' : formatDuration(a.durationMs) }}<template v-if="a.defaults.repeat"> · se repite</template><template v-if="a.defaults.look?.mix === 'light'"> · como luz</template><template v-if="a.description"> · {{ a.description }}</template>
              </span>
            </span>
          </div>
          <div class="buttons">
            <button
              v-if="a.kind === 'effect'"
              class="btn small"
              :class="{ selected: tracks.trying.value?.asset.id === a.id }"
              type="button"
              :data-testid="`library-try-${a.id}`"
              :aria-pressed="tracks.trying.value?.asset.id === a.id"
              @click="tracks.tryEffect(a)"
            >
              <AppIcon name="eye" />
              {{ tracks.trying.value?.asset.id === a.id ? 'Dejar de probar' : 'Probar sobre mi vídeo' }}
            </button>
            <button class="btn small primary" type="button" :data-testid="`library-put-${a.id}`" @click="put(a)">
              <AppIcon name="plus" />
              Poner aquí
            </button>
          </div>
          <div v-if="progressOf(a) !== null" class="progress" :style="{ width: `${Math.round((progressOf(a) ?? 0) * 100)}%` }" />
        </article>
      </div>
    </template>

    <div v-else class="computer" :class="{ picking: !!collagePick }" :style="{ scrollPaddingTop: `${guideHeight + 8}px` }" data-testid="library-computer">
      <!-- Haciendo un collage, sin «Elegir del ordenador»: así cabe la guía y se ve la lista. -->
      <div v-if="!collagePick" class="computer-head">
        <button class="btn primary" type="button" data-testid="library-pick-files" @click="tracks.pickFiles(tracks.playheadMs.value)">
          <AppIcon name="folder" />
          Elegir del ordenador
        </button>
        <p class="muted small-text">
          Sonidos, vídeos o imágenes (un logo, una pegatina…). También puedes soltarlos aquí o pegarlos con <KeyHint k="Ctrl V" />
        </p>
      </div>
      <div v-if="pool.length" class="pool-title-row">
        <h3 class="pool-title">Ya traídos a este vídeo</h3>
        <button v-if="!collagePick" class="btn small" type="button" :disabled="!canCollage" title="Marca de 2 a 4 vídeos o fotos y se ponen a la vez, cada uno en su hueco" data-testid="pool-collage-start" @click="collagePick = []">
          <AppIcon name="collage" />
          Hacer un collage
        </button>
      </div>
      <div v-if="collagePick" :ref="observeGuide" class="collage-pick card" data-testid="pool-collage-bar" :data-count="collagePick.length" :data-layout="layoutId ?? ''">
        <span class="collage-text" data-testid="pool-collage-text" :title="`Marca de 2 a 4 vídeos o fotos: cada uno irá en su hueco y en su pista de efectos (${collagePick.length === 1 ? '1 marcado' : `${collagePick.length} marcados`}).`">
          Marca de 2 a 4 vídeos o fotos: cada uno irá en su hueco y en su pista de efectos ({{ collagePick.length === 1 ? '1 marcado' : `${collagePick.length} marcados` }}).
        </span>
        <div v-if="layoutChoices.length" class="collage-layouts" role="radiogroup" aria-label="Cómo se reparten" data-testid="pool-collage-layouts">
          <button
            v-for="l in layoutChoices"
            :key="l.id"
            class="layout-choice"
            :class="{ on: layoutId === l.id }"
            type="button"
            role="radio"
            :aria-checked="layoutId === l.id"
            :aria-label="suggested?.layoutId === l.id ? `${l.name} (te propongo esta)` : l.name"
            :title="l.name"
            :data-testid="`pool-layout-${l.id}`"
            @click="chosenLayout = l.id"
          >
            <LayoutIcon :layout-id="l.id" :aspect="frameAspect" :width="40" />
            <span v-if="suggested?.layoutId === l.id && layoutChoices.length > 1" class="suggest" data-testid="pool-layout-suggested">Te propongo esta</span>
          </button>
        </div>
        <span class="collage-actions">
          <button class="btn small primary" type="button" :disabled="collagePick.length < MIN_COLLAGE_CELLS || !layoutId" data-testid="pool-collage-make" @click="makeCollage">
            <AppIcon name="collage" />
            Hacer un collage con estos
          </button>
          <button class="btn small quiet" type="button" data-testid="pool-collage-cancel" @click="collagePick = null">Cancelar</button>
        </span>
      </div>
      <p v-if="!pool.length" class="muted pool-empty" data-testid="pool-empty">Aquí saldrán los vídeos, sonidos e imágenes que traigas a este vídeo, para volver a usarlos.</p>
      <ul v-if="pool.length" class="pool" data-testid="pool-list">
        <li
          v-for="m in pool"
          :key="m.path"
          class="pool-item"
          :class="{ lost: isLost(m.path), playing: playingKey === poolKey(m) }"
          :data-path="m.path"
          :data-kind="m.kind"
          :data-uses="usesOf(m.path)"
          data-testid="pool-item"
          @pointerdown="!isLost(m.path) && cardDown({ type: 'pool', entry: m }, $event)"
          @pointerenter="onEnter($event, poolKey(m))"
          @pointerleave="onLeave($event, poolKey(m))"
        >
          <!-- Un sonido o un vídeo se prueban con su botón (o dejando el ratón encima); una imagen ya se ve. -->
          <button
            v-if="m.kind !== 'image' && !isLost(m.path)"
            class="pool-pic playable"
            :class="m.kind"
            type="button"
            :aria-label="playingKey === poolKey(m) ? `Parar «${baseName(m.path)}»` : m.kind === 'sound' ? `Escuchar «${baseName(m.path)}»` : `Ver «${baseName(m.path)}»`"
            data-testid="pool-listen"
            @click="togglePool(m)"
          >
            <video
              v-if="poolVideo?.path === m.path"
              :src="store.mediaSrc(m.path)"
              :muted="poolVideo.muted"
              autoplay
              playsinline
              disablepictureinpicture
              data-testid="pool-video"
              @ended="stopSound"
            />
            <img v-else-if="poolThumb(m)" :src="poolThumb(m)!" alt="" draggable="false" />
            <AppIcon v-else :name="m.kind === 'sound' ? 'music' : 'film'" :size="24" />
            <span class="pool-play" aria-hidden="true"><AppIcon :name="playingKey === poolKey(m) ? 'stop' : 'play'" :size="16" /></span>
          </button>
          <span v-else class="pool-pic" :class="m.kind" aria-hidden="true">
            <img v-if="poolThumb(m)" :src="poolThumb(m)!" alt="" draggable="false" />
            <AppIcon v-else :name="isLost(m.path) ? 'warning' : m.kind === 'sound' ? 'music' : m.kind === 'image' ? 'image' : 'film'" :size="24" />
          </span>
          <span class="pool-info">
            <strong class="asset-name" :title="m.path">{{ baseName(m.path) }}</strong>
            <span class="meta muted">
              <span class="meta-text">{{ describeMediaEntry(m) }} · <span data-testid="pool-uses">{{ usageText(m.path) }}</span></span>
            </span>
            <span v-if="isLost(m.path)" class="pool-lost" data-testid="pool-lost">No lo encuentro: puede que se haya movido o borrado.</span>
          </span>
          <span class="pool-buttons">
            <!-- Haciendo un collage, solo la casilla (lo demás se esconde para no confundir). -->
            <!-- Un botón (y no una casilla del navegador): así también se marca con Tab e Intro. -->
            <button
              v-if="collagePick && collageable(m)"
              class="btn small pool-check"
              :class="{ on: collagePick.includes(m.path) }"
              type="button"
              role="checkbox"
              :aria-checked="collagePick.includes(m.path)"
              :disabled="!collagePick.includes(m.path) && collagePick.length >= MAX_COLLAGE_CELLS"
              :aria-label="`Para el collage: «${baseName(m.path)}»`"
              data-testid="pool-collage-check"
              @click="toggleCollagePick(m.path)"
            >
              <span class="box" aria-hidden="true"><AppIcon v-if="collagePick.includes(m.path)" name="check" :size="16" /></span>
              Para el collage
            </button>
            <template v-else-if="collagePick" />
            <button v-else-if="isLost(m.path)" class="btn small primary" type="button" data-testid="pool-relink" @click="store.relink(m.path)">
              <AppIcon name="relink" />
              Buscarlo
            </button>
            <template v-else>
              <button v-if="poolActions(m).clip" class="btn small" type="button" :title="`Añadir «${baseName(m.path)}» al final del vídeo, como un trozo`" data-testid="pool-as-clip" @click="tracks.addPoolClip(m.path)">
                <AppIcon name="plus" />
                Trozo
              </button>
              <button v-if="poolActions(m).effect" class="btn small" type="button" :title="`Poner «${baseName(m.path)}» encima del vídeo, donde está la línea`" data-testid="pool-as-effect" @click="tracks.addPoolItem(m.path, 'effect')">
                <AppIcon name="light" />
                Encima
              </button>
              <button v-if="poolActions(m).sound" class="btn small" type="button" :title="`Poner el sonido de «${baseName(m.path)}» en una pista, donde está la línea`" data-testid="pool-as-sound" @click="tracks.addPoolItem(m.path, 'sound')">
                <AppIcon name="sound" />
                Sonido
              </button>
            </template>
          </span>
        </li>
      </ul>
    </div>

    <footer class="foot">
      <span v-if="tracks.adding.value" class="adding"><span class="spinner" /> Trayendo «{{ tracks.adding.value }}»…</span>
      <LibraryWhere v-else />
      <button class="link" type="button" data-testid="library-credits" @click="creditsOpen = true">Créditos de la biblioteca</button>
    </footer>
    <audio ref="audio" :data-playing="playingKey ?? ''" data-testid="library-audio" @ended="playingKey = null" />
    <CreditsDialog v-if="creditsOpen" @close="creditsOpen = false" />
  </aside>
</template>

<style scoped>
.library {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  overflow: hidden;
}
.lib-title {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-right: auto;
  padding: 0 8px 0 4px;
  font-size: 17px;
  white-space: nowrap;
  color: var(--text);
}
.btn.small {
  min-height: 40px;
  padding: 0 12px;
  gap: 6px;
  font-size: 15px;
}
.tabs {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 10px 0;
  border-bottom: 1px solid var(--border);
}
.tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 42px;
  padding: 0 12px;
  border: none;
  border-bottom: 3px solid transparent;
  background: none;
  font-weight: 600;
  font-size: 16px;
  color: var(--text-muted);
  cursor: pointer;
  white-space: nowrap;
}
.tab.on {
  color: var(--accent-hover);
  border-bottom-color: var(--accent);
}
.filters {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 10px 12px 6px;
}
.search,
.category {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 10px;
  min-height: 42px;
  border: 1.5px solid var(--border-strong);
  border-radius: 10px;
  color: var(--text-muted);
}
.search {
  flex: 1 1 200px;
}
.category {
  flex: 1 1 190px;
  cursor: pointer;
}
.category.on {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent-hover);
}
.category select {
  flex: 1;
  min-width: 0;
  border: none;
  outline: none;
  background: none;
  font: inherit;
  font-size: 16px;
  font-weight: 600;
  color: var(--text);
  cursor: pointer;
}
.category:focus-within,
.search:focus-within {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.search input {
  flex: 1;
  border: none;
  outline: none;
  font: inherit;
  font-size: 16px;
  background: none;
  min-width: 0;
}
.grid {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 6px 12px 12px;
  display: grid;
  grid-template-columns: 1fr;
  gap: 8px;
  align-content: start;
  /* Las tarjetas recortan su contenido (overflow): sin esto, sus filas se encogerían hasta cero. */
  grid-auto-rows: max-content;
}
.grid.effect {
  grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
}
.empty {
  padding: 20px 4px;
}
.asset {
  position: relative;
  display: grid;
  grid-template-columns: auto 1fr;
  grid-template-areas:
    'pic info'
    'buttons buttons';
  align-items: center;
  gap: 8px 10px;
  padding: 8px;
  border: 1.5px solid var(--border);
  border-radius: 12px;
  background: var(--surface);
  overflow: hidden;
}
.grid.sound .asset {
  grid-template-columns: auto 1fr auto;
  grid-template-areas: 'pic info buttons';
}
.grid.effect .asset {
  grid-template-columns: 1fr;
  grid-template-areas:
    'pic'
    'info'
    'buttons';
}
.asset.playing,
.asset.trying {
  border-color: var(--accent);
  background: var(--accent-soft);
}
.listen {
  grid-area: pic;
  width: 48px;
  height: 48px;
  border-radius: 50%;
  border: none;
  background: var(--accent);
  color: #fff;
  display: grid;
  place-items: center;
  cursor: pointer;
}
.preview {
  grid-area: pic;
  aspect-ratio: 16 / 9;
  border-radius: 8px;
  overflow: hidden;
  background: #111;
  display: grid;
  place-items: center;
  color: #fff;
  /* Las de mezcla normal con transparencia se ven sobre un gris (como sobre un vídeo). */
  background-image: linear-gradient(45deg, #2a2f36 25%, transparent 25%), linear-gradient(-45deg, #2a2f36 25%, transparent 25%);
  background-size: 16px 16px;
}
.preview video,
.preview canvas,
.preview img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.info {
  grid-area: info;
  display: flex;
  flex-direction: column;
  min-width: 0;
}
/* Hasta dos líneas; si aun así no cabe, «…» (y el nombre entero en el título). */
.asset-name {
  font-size: 16px;
  line-height: 1.25;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  overflow: hidden;
  overflow-wrap: anywhere;
}
.meta {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 14px;
  min-width: 0;
}
.meta-icon {
  flex: none;
}
.meta-text {
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.buttons {
  grid-area: buttons;
  display: flex;
  gap: 6px;
  justify-content: flex-end;
  flex-wrap: wrap;
}
.grid.effect .buttons .btn {
  flex: 1;
}
.progress {
  position: absolute;
  left: 0;
  bottom: 0;
  height: 4px;
  background: var(--accent);
  transition: width 0.15s;
}
.computer {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px 0;
  font-size: 16px;
}
.computer.picking {
  /* Con la guía, el panel entero se desplaza (la lista no tiene un alto propio): todo se alcanza. */
  overflow-y: auto;
}
.computer.picking .pool {
  flex: none;
  overflow: visible;
}
.computer-head {
  display: flex;
  align-items: center;
  gap: 12px;
}
.computer-head .btn {
  flex: none;
}
.small-text {
  font-size: 14px;
  line-height: 1.3;
}
.pool-title {
  font-size: 15px;
  margin-top: 2px;
}
.pool-empty {
  font-size: 15px;
}
.pool {
  list-style: none;
  margin: 0;
  padding: 0 0 12px;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.pool-item {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  grid-template-areas:
    'pic info'
    'buttons buttons';
  align-items: center;
  gap: 6px 10px;
  padding: 6px 8px;
  border: 1.5px solid var(--border);
  border-radius: 12px;
}
.pool-item.lost {
  border-color: color-mix(in srgb, var(--warn) 50%, var(--border));
  background: var(--warn-soft);
}
.pool-pic {
  grid-area: pic;
  width: 72px;
  height: 40px;
  border-radius: 6px;
  overflow: hidden;
  background: #1c2229;
  color: #c7d3de;
  display: grid;
  place-items: center;
}
.pool-pic.sound {
  background: var(--accent-soft);
  color: var(--accent);
}
.pool-pic img,
.pool-pic video {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.pool-pic.playable {
  position: relative;
  border: none;
  padding: 0;
  cursor: pointer;
}
.pool-pic.playable:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
/* El botón de reproducir se ve siempre (no hace falta pasar el ratón para saber que se puede escuchar). */
.pool-play {
  position: absolute;
  right: 3px;
  bottom: 3px;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: var(--accent);
  color: #fff;
  display: grid;
  place-items: center;
  box-shadow: 0 1px 3px rgb(0 0 0 / 0.35);
}
.pool-item.playing {
  border-color: var(--accent);
  background: var(--accent-soft);
}
.pool-pic.image img {
  object-fit: contain;
}
.pool-info {
  grid-area: info;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.pool-info .asset-name {
  -webkit-line-clamp: 1;
  line-clamp: 1;
  font-size: 15px;
}
.pool-lost {
  font-size: 14px;
  color: var(--warn);
  font-weight: 600;
}
.pool-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
/* La barra de la guía (distribuciones y «Hacer un collage con estos») se queda a la vista al bajar por la lista. */
.collage-pick {
  position: sticky;
  top: 0;
  z-index: 2;
  background: var(--surface);
  box-shadow: var(--shadow-sm, 0 1px 3px rgb(0 0 0 / 0.12));
  flex: none;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  font-size: 14px;
}
.collage-text {
  /* Una línea: la barra fija no debe comerse la lista en ventanas bajas (el texto entero, en el título). */
  width: 100%;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.collage-layouts {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  width: 100%;
}
.layout-choice {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 6px;
  border-radius: 10px;
  border: 1.5px solid var(--border);
  background: var(--surface);
  cursor: pointer;
}
.layout-choice.on {
  border-color: var(--accent);
  background: var(--accent-soft);
  box-shadow: inset 0 0 0 1px var(--accent);
}
.layout-choice .suggest {
  font-size: 12px;
  font-weight: 600;
  color: var(--accent);
}
.collage-actions {
  display: flex;
  gap: 8px;
}
.pool-check {
  gap: 6px;
  font-size: 14px;
  font-weight: 600;
}
.pool-check .box {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 4px;
  border: 2px solid var(--border);
  background: var(--surface);
}
.pool-check.on {
  border-color: var(--accent);
  background: var(--accent-soft);
}
.pool-check.on .box {
  border-color: var(--accent);
  background: var(--accent);
  color: #fff;
}
.pool-buttons {
  grid-area: buttons;
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  flex-wrap: wrap;
}
.pool-buttons .btn.small {
  min-height: 36px;
}
.foot {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 14px;
  border-top: 1px solid var(--border);
  font-size: 14px;
}
.where,
.adding {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 8px;
}
.link {
  border: none;
  background: none;
  color: var(--accent-hover);
  text-decoration: underline;
  font: inherit;
  font-size: 14px;
  cursor: pointer;
  white-space: nowrap;
}
/* Panel estrecho (ventana de 1100 px): todo un poco más compacto para que quepa en una línea. */
@container (max-width: 520px) {
  .lib-title {
    font-size: 0;
    gap: 0;
    padding: 0 4px 0 2px;
  }
}
@container (max-width: 440px) {
  .tabs {
    gap: 0;
    padding: 4px 6px 0;
  }
  .tab {
    padding: 0 8px;
    gap: 5px;
    font-size: 15px;
  }
  .grid.sound .buttons .btn {
    padding: 0 10px;
  }
  .grid.effect {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .grid.effect .buttons {
    flex-direction: column;
  }
  .grid.effect .buttons .btn {
    white-space: normal;
    line-height: 1.15;
    padding: 4px 8px;
  }
}
/*
 * Ventana baja: la biblioteca comparte alto con las pistas (va junto a la vista previa), así que lo de arriba
 * se aprieta para dejar sitio a la lista: buscador y categoría en una sola fila, y menos aire.
 */
@media (max-height: 860px) {
  .btn.small {
    min-height: 36px;
  }
  .tab {
    min-height: 36px;
  }
  .filters {
    flex-wrap: nowrap;
    padding: 6px 12px 4px;
  }
  .search {
    flex: 1 1 0;
    min-width: 0;
  }
  .category {
    flex: 0 1 168px;
    min-width: 0;
  }
  .search,
  .category {
    min-height: 38px;
  }
  .foot {
    padding: 4px 14px;
  }
}
</style>
