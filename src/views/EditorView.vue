<script setup lang="ts">
// «Tu vídeo»: arriba, la vista previa del montaje (ceñida al marco del vídeo, sin franjas a los lados) y, a su
// derecha, la biblioteca, siempre; un divisor (arrastrable o con tres tamaños fijos, que se recuerda) y, abajo, a
// todo el ancho, la barra de lo elegido (siempre, con el mismo alto) y la vista de pistas, con la fila «Vídeo» de
// los trozos. La forma del vídeo, la duración máxima y «Guardar el vídeo», arriba del todo.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AppIcon from '../components/AppIcon.vue'
import type { IconName } from '../components/icons'
import DurationBar from '../components/DurationBar.vue'
import PreviewPlayer from '../components/PreviewPlayer.vue'
import TargetPicker from '../components/TargetPicker.vue'
import UndoRedo from '../components/UndoRedo.vue'
import UpdateNotice from '../components/UpdateNotice.vue'
import SelectionBar from '../components/tracks/SelectionBar.vue'
import LibraryPanel from '../components/tracks/LibraryPanel.vue'
import TracksView from '../components/tracks/TracksView.vue'
import type { PlayerTime } from '../components/player-types'
import { ASPECT_VALUES, clipDurationMs, clipStartTimes, formatClock, formatDuration, neighbourMark, resolveTracks, setAspect, type AspectRatio } from '../domain'
import TransitionPicker from '../components/TransitionPicker.vue'
import KeyHint from '../components/KeyHint.vue'
import KeysButton from '../components/KeysButton.vue'
import { pickAndAddVideos } from '../lib/add-videos'
import { useClipActions } from '../lib/clip-actions'
import { fractionFor, loadSplit, nearestPreset, previewColumnPx, saveSplit, SPLIT_PRESETS, topHeightPx, type SplitPreset } from '../lib/preview-split'
import { useShortcuts } from '../lib/use-shortcuts'
import { library, store, tracks } from '../store'

const player = ref<InstanceType<typeof PreviewPlayer> | null>(null)
const transitionPicker = ref<InstanceType<typeof TransitionPicker> | null>(null)
const tracksView = ref<InstanceType<typeof TracksView> | null>(null)
const libraryPanel = ref<InstanceType<typeof LibraryPanel> | null>(null)
const item = computed(() => tracks.selectedItem.value)

function onTime(t: PlayerTime) {
  tracks.playheadMs.value = t.projectMs
}

function seek(ms: number) {
  player.value?.seek(ms)
}

/** B: al buscador de la biblioteca (siempre a la vista, a la derecha). */
function focusLibrarySearch() {
  libraryPanel.value?.focusSearch()
}

/** Elemento elegido con su tiempo (para las teclas que dependen de dónde está la línea). */
const itemTimes = computed(() => (item.value ? resolveTracks(store.project.value).find((r) => r.item.id === item.value!.item.id) ?? null : null))

const shapes: { id: AspectRatio; icon: IconName; label: string; hint: string }[] = [
  { id: '16:9', icon: 'horizontal', label: 'Horizontal', hint: 'Para la tele y el ordenador' },
  { id: '9:16', icon: 'vertical', label: 'Vertical', hint: 'Para el móvil' },
  { id: '1:1', icon: 'square', label: 'Cuadrado', hint: 'Para redes sociales' },
]

const clipActions = useClipActions({ seek, pause: () => player.value?.pause() })
const { clip, index, count, clipMissing, lineInClip, canCorner, canFix, fix, cornerHere } = clipActions
const missingCount = computed(() => store.project.value.clips.filter((c) => store.missing.value[c.sourcePath]).length)

function setShape(a: AspectRatio) {
  store.apply((p) => setAspect(p, a))
}

function save() {
  if (store.hasMissing.value) {
    store.showToast('Antes de guardar, busca («Buscarlo») o quita los trozos, vídeos de encima o sonidos que no encuentro.')
    return
  }
  player.value?.pause()
  store.go('save')
}

const offerClip = computed(() => {
  const id = store.recordingOffer.value
  return id ? store.project.value.clips.find((c) => c.id === id) ?? null : null
})
const offerIndex = computed(() => (offerClip.value ? store.project.value.clips.indexOf(offerClip.value) : -1))

function removeRecordingPauses() {
  const c = offerClip.value
  if (!c) return
  player.value?.pause()
  store.openClipEditor(c.id, { tab: 'pauses', findPauses: true })
}

function record() {
  player.value?.pause()
  store.go('teleprompter')
}

function addMore() {
  player.value?.pause()
  void pickAndAddVideos()
}

// Al elegir un trozo, la vista previa salta a su principio (si no está sonando).
watch(
  () => store.selectedClipId.value,
  (id) => {
    if (!id || !player.value || player.value.playing) return
    const playable = store.playableProject.value
    const i = playable.clips.findIndex((c) => c.id === id)
    if (i >= 0) player.value.seek(clipStartTimes(playable)[i] ?? 0)
  },
)

// ------------------------------------------------------------------ cómo se pasa de un trozo a otro

/** El trozo cuya entrada se está eligiendo (el desplegable de la junta), y dónde se pone el desplegable. */
const transitionFor = ref<string | null>(null)
const transitionPos = ref({ left: 16, bottom: 80, width: 620, maxHeight: 600 })
function openTransition(clipId: string) {
  player.value?.pause()
  const btn = document.querySelector(`[data-testid^="join-btn-"][data-clip-id="${clipId}"]`)
  const r = btn?.getBoundingClientRect()
  const width = Math.min(620, window.innerWidth - 32)
  const center = r ? r.left + r.width / 2 : window.innerWidth / 2
  const bottom = r ? Math.max(16, window.innerHeight - r.top + 8) : 80
  transitionPos.value = { left: Math.min(Math.max(16, center - width / 2), window.innerWidth - width - 16), bottom, width, maxHeight: Math.max(240, window.innerHeight - bottom - 16) }
  transitionFor.value = clipId
}
function closeTransition() {
  transitionFor.value = null
}
function tryTransition(fromMs: number, toMs: number) {
  player.value?.playRange(fromMs, toMs)
}
/** El trozo que entra desde el elegido (U). */
const nextClip = computed(() => {
  const clips = store.project.value.clips
  return index.value >= 0 && index.value + 1 < clips.length ? clips[index.value + 1]! : null
})

// ------------------------------------------------------------------ marcas de tamaño y sitio

function goMark(itemId: string, dir: -1 | 1) {
  const ms = tracks.neighbourMarkMs(itemId, dir)
  if (ms !== null) seek(ms)
}
/** ¿Hay una marca antes (−1) o después (+1) de la línea en el efecto elegido? */
function hasMarks(dir: -1 | 1): boolean {
  const r = itemTimes.value
  const look = r?.item.look
  if (!r || !look) return false
  return !!neighbourMark(look, tracks.playheadMs.value - r.startMs, dir, r.shownEndMs - r.startMs)
}

/** Trozo anterior o siguiente (RePág / AvPág). */
function selectBy(delta: number) {
  const clips = store.project.value.clips
  if (clips.length === 0) return
  const i = index.value < 0 ? 0 : Math.min(clips.length - 1, Math.max(0, index.value + delta))
  store.select(clips[i]!.id)
}

// El portapapeles del sistema puede cambiar en cualquier momento (se copia algo en el Explorador): se mira
// al volver a la ventana y cada poco (es barato: solo el número de secuencia), para activar «Pegar».
let clipboardTimer = 0
const onWindowFocus = () => void store.refreshSystemClipboard()

// ------------------------------------------------------------------ divisor entre vista previa y pistas

const work = ref<HTMLElement | null>(null)
const workHeight = ref(600)
const SPLITTER_PX = 26
const split = ref(loadSplit())
const available = computed(() => Math.max(0, workHeight.value - SPLITTER_PX))
const topPx = computed(() => topHeightPx(split.value, available.value))
const preset = computed(() => nearestPreset(split.value))
const presets: { id: SplitPreset; label: string }[] = [
  { id: 'small', label: 'Pequeña' },
  { id: 'medium', label: 'Mediana' },
  { id: 'large', label: 'Grande' },
]

function setPreset(id: SplitPreset) {
  split.value = SPLIT_PRESETS[id]
  saveSplit(split.value)
}

let splitDrag: { offset: number } | null = null
function splitterDown(e: PointerEvent) {
  if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return
  e.preventDefault()
  const host = work.value
  if (!host) return
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  // Lo que hay entre el puntero y el borde de arriba del divisor (para que no salte al agarrarlo).
  splitDrag = { offset: e.clientY - (host.getBoundingClientRect().top + topPx.value) }
}
function splitterMove(e: PointerEvent) {
  const host = work.value
  if (!splitDrag || !host) return
  split.value = fractionFor(e.clientY - host.getBoundingClientRect().top - splitDrag.offset, available.value)
}
function splitterUp() {
  if (!splitDrag) return
  splitDrag = null
  saveSplit(split.value)
}

let workObserver: ResizeObserver | null = null

// ------------------------------------------------------------------ ancho de la vista previa y de la biblioteca

/** La parte de arriba: su ancho útil (sin márgenes) y su margen de arriba. */
const upper = ref<HTMLElement | null>(null)
const upperWidth = ref(1000)
const upperPadTop = ref(14)
const UPPER_GAP = 16
/** La vista previa se ciñe al marco (según la forma y el alto); lo que sobra, para la biblioteca. */
const previewPx = computed(() =>
  previewColumnPx({
    widthPx: upperWidth.value - UPPER_GAP,
    heightPx: topPx.value - upperPadTop.value,
    aspect: ASPECT_VALUES[store.project.value.aspect],
    chrome: player.value?.chrome ?? { width: 32, height: 92 },
  }),
)
function measureUpper() {
  const u = upper.value
  if (!u) return
  const cs = getComputedStyle(u)
  upperWidth.value = u.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
  upperPadTop.value = parseFloat(cs.paddingTop) || 0
}

// ------------------------------------------------------------------ arrastrar desde la biblioteca

/** El «fantasma» que sigue al puntero: qué se arrastra y dónde caería (o por qué ahí no vale). */
const dragGhost = computed(() => {
  const d = tracks.libraryDrag.value
  if (!d) return null
  const t = d.target
  const rows = tracks.dragRows(d.source)
  const icon: IconName = d.source.type === 'asset' ? (d.source.asset.kind === 'sound' ? 'audio' : 'light') : d.source.entry.kind === 'sound' ? 'audio' : d.source.entry.kind === 'image' ? 'image' : 'video'
  let text: string
  if (t?.type === 'track') text = `En «${store.project.value.tracks.find((x) => x.id === t.trackId)?.name ?? ''}», a los ${formatClock(t.atMs)}`
  else if (t?.type === 'clips') text = `Como trozo ${t.index + 1}`
  else {
    const where = [rows.sound ? 'una pista de sonido' : '', rows.effect ? 'una pista de efectos' : '', rows.clip ? 'la fila «Vídeo»' : ''].filter(Boolean)
    text = count.value === 0 && !rows.clip ? 'Primero añade algún vídeo o sonido' : `Aquí no: llévalo a ${where.join(', ').replace(/, ([^,]*)$/, ' o $1')}`
  }
  return { name: d.name, icon, text, ok: !!t, x: d.x, y: d.y }
})

// ------------------------------------------------------------------ teclas

const playing = computed(() => !!player.value?.playing)

useShortcuts({
  id: 'editor',
  title: 'Tu vídeo',
  shortcuts: () => {
    const p = player.value
    const has = count.value > 0
    const it = item.value
    const at = tracks.playheadMs.value
    const r = itemTimes.value
    const inside = !!r && at > r.startMs + 300 && at < r.shownEndMs - 300
    const tv = tracksView.value
    // Con un sonido o un efecto elegido, sus teclas van antes que las del trozo. «El vídeo de este trozo» va con su
    // trozo: ni se mueve, ni se recorta, ni se parte, ni se duplica, ni repite por su cuenta.
    const own = !!it && it.item.source.type === 'clip'
    const ownClipId = it && it.item.source.type === 'clip' ? it.item.source.clipId : null
    const itemKeys = it
      ? [
          { id: 'item-deselect', keys: ['Escape'], label: 'Esc', description: 'dejar de elegir el sonido o efecto', run: () => tracks.select(null), enabled: !playing.value },
          { id: 'item-remove', keys: ['Delete'], label: 'Supr', description: 'quitar el sonido o efecto elegido (se puede deshacer)', run: () => tracks.remove(it.item.id) },
          { id: 'item-split', keys: ['p'], label: 'P', description: 'partir el elegido donde está la línea', run: () => tracks.split(it.item.id, at), enabled: inside && !own },
          { id: 'item-duplicate', keys: ['d'], label: 'D', description: 'duplicar el elegido (justo detrás)', run: () => tracks.duplicate(it.item.id), enabled: !own },
          { id: 'item-move-here', keys: ['m'], label: 'M', description: 'que el elegido empiece donde está la línea', run: () => tracks.moveTo(it.item.id, at), enabled: !own },
          { id: 'item-trim-start', keys: ['e'], label: 'E', description: 'que el elegido empiece en la línea (recorta o alarga por delante)', run: () => tracks.trimAt(it.item.id, 'start', at), enabled: !!r && at < r.endMs - 300 && !own },
          { id: 'item-trim-end', keys: ['t'], label: 'T', description: 'que el elegido termine en la línea', run: () => tracks.trimAt(it.item.id, 'end', at), enabled: !!r && at > r.startMs + 300 && !own },
          { id: 'item-repeat', keys: ['r'], label: 'R', description: 'repetir el elegido (o dejar de repetirlo)', run: () => tracks.setRepeat(it.item.id, !it.item.repeat), enabled: !it.item.still && !own },
          ...(ownClipId
            ? [{ id: 'item-corner', keys: ['q'], label: 'Q', description: 'llevar tu vídeo a una esquina en la línea (o volver a pantalla completa)', run: () => void tracks.cornerHere(ownClipId) }]
            : []),
          { id: 'item-up', keys: ['ArrowUp'], label: '↑', description: 'pasar el elegido a la pista de arriba', run: () => tracks.moveToNeighbourTrack(it.item.id, -1) },
          { id: 'item-down', keys: ['ArrowDown'], label: '↓', description: 'pasar el elegido a la pista de abajo', run: () => tracks.moveToNeighbourTrack(it.item.id, 1) },
          // Marcas de tamaño y sitio (solo en los efectos).
          ...(it.track.kind === 'effect'
            ? [
                { id: 'mark-toggle', keys: ['k'], label: 'K', description: 'marcar el tamaño y sitio en la línea (o quitar la marca que hay ahí)', run: () => tracks.toggleMarkHere(it.item.id) },
                { id: 'mark-prev', keys: ['j'], label: 'J', description: 'ir a la marca anterior del elegido', run: () => goMark(it.item.id, -1), enabled: hasMarks(-1) },
                { id: 'mark-next', keys: ['l'], label: 'L', description: 'ir a la marca siguiente del elegido', run: () => goMark(it.item.id, 1), enabled: hasMarks(1) },
                { id: 'mark-move', keys: ['n'], label: 'N', description: 'llevar la marca elegida (en amarillo) a la línea', run: () => tracks.movePickedMarkHere(it.item.id), enabled: tracks.pickedMark.value?.itemId === it.item.id },
              ]
            : []),
        ]
      : []
    // Sin sonido ni efecto elegido, E, T y P actúan sobre el trozo elegido (la barra de abajo dice cuál).
    const c = clip.value
    const clipKeys =
      !it && c && !clipMissing.value
        ? [
            { id: 'clip-trim-start', keys: ['e'], label: 'E', description: 'que el trozo elegido empiece en la línea', run: clipActions.startHere, enabled: lineInClip.value },
            { id: 'clip-trim-end', keys: ['t'], label: 'T', description: 'que el trozo elegido termine en la línea', run: clipActions.endHere, enabled: lineInClip.value },
            { id: 'clip-split', keys: ['p'], label: 'P', description: 'partir el trozo elegido en la línea', run: clipActions.splitHere, enabled: lineInClip.value },
            { id: 'clip-corner', keys: ['q'], label: 'Q', description: 'llevar el vídeo del trozo a una esquina en la línea (o volver a pantalla completa)', run: cornerHere, enabled: canCorner.value },
            { id: 'clip-transition', keys: ['u'], label: 'U', description: 'cómo se pasa del trozo elegido al siguiente', run: () => nextClip.value && openTransition(nextClip.value.id), enabled: !!nextClip.value },
          ]
        : []
    return [
      { id: 'play', keys: ['Space'], label: 'Espacio', description: 'reproducir o parar', run: () => p?.toggle(), enabled: has },
      { id: 'stop', keys: ['Escape'], label: 'Esc', description: 'parar y volver al principio', run: () => (p?.pause(), p?.seek(0)), enabled: playing.value },
      ...itemKeys,
      ...clipKeys,
      { id: 'back', keys: ['Escape'], label: 'Esc', description: 'volver a Inicio (tu vídeo no se pierde)', run: () => store.go('home') },
      // Pantalla completa de la vista previa (en «Tamaño y sitio» la F es suya: esa capa va antes).
      { id: 'fullscreen', keys: ['f'], label: 'F', description: 'ver la vista previa a pantalla completa', run: () => p?.toggleFullscreen(), enabled: has },
      { id: 'library', keys: ['b'], label: 'B', description: 'buscar en la biblioteca', run: focusLibrarySearch },
      { id: 'zoom-in', keys: ['+'], label: '+', description: 'acercar las pistas', run: () => tv?.zoomBy(1), enabled: has, repeat: true },
      { id: 'zoom-out', keys: ['-'], label: '-', description: 'alejar las pistas', run: () => tv?.zoomBy(-1), enabled: has, repeat: true },
      { id: 'go-start', keys: ['Home'], label: 'Inicio', description: 'ir al principio', run: () => p?.seek(0), enabled: has },
      { id: 'go-end', keys: ['End'], label: 'Fin', description: 'ir al final', run: () => p?.seek(p.durationMs), enabled: has },
      { id: 'back-1s', keys: ['ArrowLeft'], label: '←', description: '1 segundo atrás', run: () => p?.seek(p.currentMs - 1000), enabled: has, repeat: true },
      { id: 'forward-1s', keys: ['ArrowRight'], label: '→', description: '1 segundo adelante', run: () => p?.seek(p.currentMs + 1000), enabled: has, repeat: true },
      { id: 'prev-clip', keys: ['PageUp'], label: 'RePág', description: 'elegir el trozo anterior', run: () => selectBy(-1), enabled: has, repeat: true },
      { id: 'next-clip', keys: ['PageDown'], label: 'AvPág', description: 'elegir el trozo siguiente', run: () => selectBy(1), enabled: has, repeat: true },
      { id: 'fix', keys: ['a'], label: 'A', description: 'arreglar el trozo elegido', run: fix, enabled: canFix.value },
      { id: 'remove', keys: ['Delete'], label: 'Supr', description: 'quitar el trozo elegido (se puede deshacer)', run: clipActions.remove, enabled: !!clip.value },
      { id: 'copy', keys: ['Ctrl+c'], label: 'Ctrl C', description: 'copiar el trozo elegido', run: clipActions.copy, enabled: !!clip.value },
      { id: 'paste', keys: ['Ctrl+v'], label: 'Ctrl V', description: 'pegar (un trozo copiado, o vídeos copiados en el Explorador)', run: () => void clipActions.paste() },
      { id: 'save', keys: ['g'], label: 'G', description: 'guardar el vídeo', run: save, enabled: has },
    ]
  },
})

onMounted(() => {
  void library.refreshStatus()
  void library.refreshCatalog()
  void store.refreshSystemClipboard()
  clipboardTimer = window.setInterval(() => void store.refreshSystemClipboard(), 1500)
  window.addEventListener('focus', onWindowFocus)
  workObserver = new ResizeObserver(() => {
    if (work.value) workHeight.value = work.value.clientHeight
    measureUpper()
  })
  if (work.value) {
    workObserver.observe(work.value)
    workHeight.value = work.value.clientHeight
  }
  if (upper.value) workObserver.observe(upper.value)
  measureUpper()
})
onBeforeUnmount(() => {
  window.clearInterval(clipboardTimer)
  window.removeEventListener('focus', onWindowFocus)
  workObserver?.disconnect()
})
</script>

<template>
  <main class="screen editor" data-testid="editor">
    <header class="topbar">
      <button class="btn quiet" type="button" data-testid="go-home" @click="store.go('home')">
        <AppIcon name="home" />
        Inicio
        <KeyHint k="Esc" />
      </button>
      <h1>Tu vídeo</h1>
      <span class="spacer" />
      <div class="shapes" role="group" aria-label="Forma del vídeo" data-testid="shapes">
        <button
          v-for="s in shapes"
          :key="s.id"
          class="shape"
          :class="{ selected: store.project.value.aspect === s.id }"
          type="button"
          :aria-pressed="store.project.value.aspect === s.id"
          :aria-label="`Forma del vídeo: ${s.label}`"
          :title="`${s.label}: ${s.hint.toLowerCase()}`"
          :data-testid="`shape-${s.label.toLowerCase()}`"
          @click="setShape(s.id)"
        >
          <AppIcon :name="s.icon" :size="22" />
          <span class="shape-text">{{ s.label }}</span>
        </button>
      </div>
      <KeysButton />
      <UndoRedo />
      <button class="btn primary large save" type="button" data-testid="save-video" :disabled="count === 0" @click="save">
        <AppIcon name="save" />
        Guardar el vídeo
        <KeyHint k="G" />
      </button>
    </header>

    <DurationBar :total-ms="store.durationMs.value" :target-ms="store.project.value.targetDurationMs">
      <TargetPicker />
    </DurationBar>

    <div ref="work" class="work" :data-top-px="topPx" data-testid="editor-work">
      <div
        ref="upper"
        class="upper"
        :style="{ height: `${topPx}px`, gridTemplateColumns: `${previewPx}px minmax(0, 1fr)` }"
        :data-preview-px="previewPx"
        data-testid="editor-upper"
      >
        <section class="preview" data-testid="editor-preview">
          <PreviewPlayer ref="player" :project="store.playableProject.value" tracks fullscreenable reviewable @time="onTime">
            <template #overlay>
              <div v-if="missingCount > 0" class="missing-banner">
                <AppIcon name="warning" />
                {{ missingCount === 1 ? 'Hay un trozo cuyo vídeo no encuentro: no sale aquí.' : `Hay ${missingCount} trozos cuyo vídeo no encuentro: no salen aquí.` }}
              </div>
            </template>
          </PreviewPlayer>
        </section>

        <aside class="side" data-testid="editor-side">
          <UpdateNotice compact />
          <section v-if="offerClip" class="offer" data-testid="recording-offer">
            <p class="offer-text">
              <AppIcon name="check" :size="20" />
              <span><strong>Grabación añadida</strong> (trozo {{ offerIndex + 1 }}, {{ formatDuration(clipDurationMs(offerClip)) }}). ¿Quito los silencios entre frase y frase?</span>
            </p>
            <div class="offer-actions">
              <button class="btn primary small" type="button" data-testid="offer-remove-pauses" @click="removeRecordingPauses">
                <AppIcon name="pauses" />
                Quitar las pausas
              </button>
              <button class="btn quiet small" type="button" data-testid="offer-dismiss" @click="store.dismissRecordingOffer()">Ahora no</button>
            </div>
          </section>
          <LibraryPanel ref="libraryPanel" class="side-library" :preview-playing="playing" />
        </aside>
      </div>

      <!-- Divisor: se arrastra, o se elige uno de los tres tamaños (nada depende solo de arrastrar). -->
      <div
        class="splitter"
        role="separator"
        aria-orientation="horizontal"
        aria-label="Tamaño de la vista previa"
        data-testid="splitter"
        @pointerdown="splitterDown"
        @pointermove="splitterMove"
        @pointerup="splitterUp"
        @pointercancel="splitterUp"
      >
        <span class="grip" aria-hidden="true" />
        <div class="sizes" role="radiogroup" aria-label="Tamaño de la vista previa">
          <span class="sizes-label">Vista previa:</span>
          <button
            v-for="s in presets"
            :key="s.id"
            class="size"
            :class="{ on: preset === s.id }"
            type="button"
            role="radio"
            :aria-checked="preset === s.id"
            :data-testid="`split-${s.id}`"
            @click="setPreset(s.id)"
          >
            {{ s.label }}
          </button>
        </div>
      </div>

      <footer class="strip-area">
        <SelectionBar :playhead-ms="tracks.playheadMs.value" :clip-actions="clipActions" @seek="seek" />
        <TracksView
          ref="tracksView"
          :playhead-ms="tracks.playheadMs.value"
          :playing="playing"
          :transition-open-for="transitionFor"
          @seek="seek"
          @add="addMore"
          @record="record"
          @transition="openTransition"
        />
      </footer>
    </div>
    <!-- Lo que se arrastra desde la biblioteca, siguiendo al puntero. -->
    <div
      v-if="dragGhost"
      class="drag-ghost"
      :class="{ bad: !dragGhost.ok }"
      :style="{ left: `${dragGhost.x + 14}px`, top: `${dragGhost.y + 14}px` }"
      :data-ok="dragGhost.ok ? '1' : '0'"
      data-testid="library-drag-ghost"
      aria-hidden="true"
    >
      <AppIcon :name="dragGhost.icon" :size="20" />
      <span class="ghost-name">{{ dragGhost.name }}</span>
      <span class="ghost-where">{{ dragGhost.text }}</span>
    </div>
    <!-- «Cómo se pasa al trozo N»: encima de su junta; pulsar fuera lo cierra sin cambiar nada (como Esc). -->
    <template v-if="transitionFor">
      <div class="transition-backdrop" data-testid="transition-backdrop" @pointerdown="transitionPicker?.close()" />
      <TransitionPicker
        ref="transitionPicker"
        :key="transitionFor"
        class="transition-pop"
        :clip-id="transitionFor"
        :style="{ left: `${transitionPos.left}px`, bottom: `${transitionPos.bottom}px`, width: `${transitionPos.width}px`, maxHeight: `${transitionPos.maxHeight}px` }"
        @close="closeTransition"
        @try="tryTransition"
      />
    </template>
  </main>
</template>

<style scoped>
.drag-ghost {
  position: fixed;
  z-index: 60;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 0 8px;
  max-width: 320px;
  padding: 8px 12px;
  border: 2px solid var(--accent);
  border-radius: 12px;
  background: var(--surface);
  box-shadow: var(--shadow-lg);
  color: var(--accent-hover);
  pointer-events: none;
}
.drag-ghost.bad {
  border-color: var(--bad);
  color: var(--bad);
}
.drag-ghost :deep(svg) {
  grid-row: span 2;
}
.ghost-name {
  font-weight: 650;
  color: var(--text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ghost-where {
  font-size: 14px;
}
.transition-backdrop {
  position: fixed;
  inset: 0;
  z-index: 40;
}
.transition-pop {
  position: fixed;
  z-index: 41;
  overflow: auto;
}
.save {
  margin-left: 8px;
}
/* La forma del vídeo, en la barra de arriba: tres botones con su dibujito (el texto, si cabe). */
.shapes {
  display: flex;
  gap: 2px;
  padding: 3px;
  margin-right: 6px;
  border-radius: 12px;
  background: var(--surface-sunken);
}
.shape {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 40px;
  padding: 0 10px;
  border-radius: 9px;
  border: 1.5px solid transparent;
  background: none;
  color: var(--text-muted);
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
}
.shape:hover {
  color: var(--text);
}
.shape.selected {
  border-color: var(--accent);
  background: var(--surface);
  color: var(--accent-hover);
}
.shape-text {
  display: none;
}
@media (min-width: 1700px) {
  .shape-text {
    display: inline;
  }
}
/* Todo lo que queda bajo la barra de duración: arriba, abajo y el divisor entre los dos. */
.work {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.upper {
  flex: none;
  min-height: 0;
  display: grid;
  gap: 16px;
  padding: 14px 20px 0;
}
.preview {
  min-height: 0;
  min-width: 0;
  /* La vista previa sabe su alto (para encoger sus controles cuando es baja). */
  container-type: size;
  container-name: preview;
}
.side {
  min-height: 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.side-library {
  flex: 1 1 auto;
  min-height: 0;
}
/* La oferta de quitar las pausas, compacta encima de la biblioteca. */
.offer {
  flex: none;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  padding: 8px 10px;
  border: 1px solid var(--accent);
  border-radius: var(--radius-lg);
  background: var(--accent-soft);
}
.offer-text {
  flex: 1 1 220px;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  font-size: 14.5px;
  line-height: 1.3;
}
.offer-actions {
  display: flex;
  gap: 6px;
}
.btn.small {
  min-height: 36px;
  padding: 0 12px;
  gap: 6px;
  font-size: 15px;
}

/* El divisor: se arrastra en cualquier parte de la barra (salvo los botones). */
.splitter {
  flex: none;
  position: relative;
  height: 26px;
  margin-top: 6px;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: row-resize;
  touch-action: none;
  user-select: none;
}
.grip {
  width: 64px;
  height: 6px;
  border-radius: 3px;
  background: var(--border-strong);
}
.splitter:hover .grip {
  background: var(--text-muted);
}
.sizes {
  position: absolute;
  right: 20px;
  top: 1px;
  display: flex;
  align-items: center;
  gap: 2px;
  cursor: default;
}
.sizes-label {
  margin-right: 4px;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--text-muted);
}
.size {
  height: 24px;
  padding: 0 9px;
  border-radius: 7px;
  border: 1px solid var(--border-strong);
  background: var(--surface);
  font-size: 13.5px;
  font-weight: 600;
  cursor: pointer;
}
.size:hover {
  border-color: var(--text-muted);
}
.size.on {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent-hover);
}
.strip-area {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--surface);
  border-top: 1px solid var(--border);
}
.missing-banner {
  position: absolute;
  left: 12px;
  right: 12px;
  top: 12px;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  border-radius: 10px;
  background: var(--warn-soft);
  color: var(--warn);
  font-weight: 600;
}
.topbar h1 {
  white-space: nowrap;
}
/* Con la forma del vídeo arriba, el título no cabe en ventanas estrechas: se queda para los lectores de pantalla. */
@media (max-width: 1400px) {
  .topbar h1 {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
  }
  .shape {
    padding: 0 8px;
  }
}
@media (max-width: 1250px) {
  .topbar {
    gap: 8px;
  }
  .topbar .save {
    padding: 0 18px;
  }
  .shapes {
    margin-right: 0;
  }
}
@media (max-height: 760px) {
  .upper {
    padding-top: 10px;
  }
}
</style>
