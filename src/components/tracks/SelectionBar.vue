<script setup lang="ts">
// La barra de lo elegido, entre el divisor y las pistas de «Tu vídeo». Sale siempre y tiene siempre el mismo alto
// (para que las pistas no salten): con un trozo, un sonido, un efecto o «Tu vídeo» elegido, lo que se puede hacer
// con él; en «Tamaño y sitio», las marcas; con nada elegido, una frase. Siempre en una sola línea: a la izquierda,
// el nombre con un ancho fijo (si no cabe, «…» y entero en el título); luego los botones comunes a todos los tipos
// (aparecer, empieza aquí, termina aquí, partir) y, al final, «Quitar», siempre en el mismo sitio; en medio, lo
// propio de cada tipo, y lo que no quepa va al menú «Más» (sus teclas siguen valiendo y salen en «Teclas»).
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  EASING_LABELS,
  fullFrameBox,
  formatClock,
  formatDuration,
  clipDurationMs,
  hasMotion,
  markIndexAt,
  MAX_ITEM_VOLUME,
  MOTION_EASINGS,
  resolveTracks,
  segmentMarkIndex,
  setClipFade,
  visibleMarks,
  type Easing,
  type EffectMix,
  type MotionEasing,
} from '../../domain'
import type { ClipActions } from '../../lib/clip-actions'
import { LAYER_PRIORITY } from '../../lib/shortcuts'
import { useShortcuts } from '../../lib/use-shortcuts'
import { store, tracks } from '../../store'
import AppIcon from '../AppIcon.vue'
import CurveIcon from '../CurveIcon.vue'
import FadePicker from '../FadePicker.vue'
import type { IconName } from '../icons'
import BarButton from './BarButton.vue'
import type { BarAction, BarPop } from './bar-actions'

const props = defineProps<{ playheadMs: number; clipActions: ClipActions }>()
const emit = defineEmits<{ seek: [ms: number] }>()

const ca = computed(() => props.clipActions)

// ------------------------------------------------------------------ el sonido o efecto elegido

const found = computed(() => tracks.selectedItem.value)
const item = computed(() => found.value?.item ?? null)
/** «El vídeo de este trozo»: va con su trozo (solo tamaño y sitio, a una esquina, pista y quitarlo). */
const ownClipId = computed(() => (item.value?.source.type === 'clip' ? item.value.source.clipId : null))
const ownClipNumber = computed(() => (ownClipId.value ? store.project.value.clips.findIndex((c) => c.id === ownClipId.value) + 1 : 0))
const itemCornerLabel = computed(() => (ownClipId.value && tracks.cornerMove(ownClipId.value) === 'to-full' ? 'Volver a pantalla completa aquí' : 'Llevar a una esquina aquí'))
const isEffect = computed(() => found.value?.track.kind === 'effect')
/** Ruta del fichero del elemento si no se encuentra (para «Buscarlo»). */
const lostPath = computed(() => {
  const s = item.value?.source
  return s?.type === 'file' && store.missingItems.value.some((i) => i.id === item.value!.id) ? s.path : null
})
const resolved = computed(() => (item.value ? resolveTracks(store.project.value).find((r) => r.item.id === item.value!.id) ?? null : null))
const playheadInside = computed(() => {
  const r = resolved.value
  return !!r && props.playheadMs > r.startMs + 300 && props.playheadMs < r.shownEndMs - 300
})

const volumePercent = computed(() => Math.round((item.value?.volume ?? 0) * 100))
const opacityPercent = computed(() => Math.round((item.value?.look?.opacity ?? 1) * 100))
function onVolume(e: Event) {
  const v = Number((e.target as HTMLInputElement).value) / 100
  if (item.value) tracks.previewVolume(item.value.id, v)
}
function onOpacity(e: Event) {
  const v = Number((e.target as HTMLInputElement).value) / 100
  if (item.value) tracks.previewLook(item.value.id, { opacity: v })
}
function commitSlider() {
  store.commitPreview()
}
function stepVolume(delta: number) {
  if (item.value) tracks.setVolume(item.value.id, Math.round((item.value.volume + delta) * 10) / 10)
}
function stepOpacity(delta: number) {
  if (item.value?.look) tracks.setLook(item.value.id, { opacity: Math.round((item.value.look.opacity + delta) * 10) / 10 })
}
function setMix(mix: EffectMix) {
  if (item.value) tracks.setLook(item.value.id, { mix })
  closePop()
}
function setFade(which: 'in' | 'out', fade: { ms: number; easing: Easing }) {
  const i = item.value
  if (i) tracks.setFade(i.id, which, fade)
}
/** Lo que se dice en el botón: «Aparece y desaparece» si hace las dos cosas poco a poco, si no, lo que haga. */
const fadeSummary = computed(() => {
  const i = item.value
  if (!i) return ''
  if (i.fadeInMs > 0 && i.fadeOutMs > 0) return 'Aparece y desaparece'
  if (i.fadeInMs > 0) return 'Aparece poco a poco'
  if (i.fadeOutMs > 0) return 'Desaparece poco a poco'
  return 'De golpe'
})
const fadeSubject = computed(() => (!isEffect.value ? 'sound' : item.value?.look?.mix === 'light' ? 'light' : 'effect'))
function fullScreen() {
  // En el instante de la línea (con marcas, en su marca). Con forma propia, lo justo para cubrir el marco.
  if (item.value) tracks.setBoxHere(item.value.id, fullFrameBox(item.value.look?.shape ?? null))
}
function boxEdit() {
  closePop()
  tracks.boxEditing.value = !tracks.boxEditing.value
}

// ------------------------------------------------------------------ marcas de tamaño y sitio

/** Instante del elemento en la línea. */
const local = computed(() => {
  const r = resolved.value
  return r ? Math.min(Math.max(0, props.playheadMs - r.startMs), r.shownEndMs - r.startMs) : 0
})
const marks = computed(() => (item.value?.look && resolved.value ? visibleMarks(item.value.look, resolved.value.shownEndMs - resolved.value.startMs) : []))
const onMark = computed(() => !!item.value?.look && markIndexAt(item.value.look, local.value) >= 0)
const moving = computed(() => !!item.value?.look && hasMotion(item.value.look))
const prevMark = computed(() => marks.value.filter((k) => k.atMs < local.value - 60).pop() ?? null)
const nextMark = computed(() => marks.value.find((k) => k.atMs > local.value + 60) ?? null)
const canMovePicked = computed(() => {
  const p = tracks.pickedMark.value
  return !!p && p.itemId === item.value?.id && Math.abs(p.atMs - local.value) > 120 && marks.value.some((k) => k.atMs === p.atMs)
})
/** La curva del tramo de la línea. */
const travelEasing = computed<MotionEasing | null>(() => {
  const look = item.value?.look
  if (!look || !moving.value) return null
  const i = segmentMarkIndex(look, local.value)
  return i >= 0 ? look.keyframes[i]!.easing : null
})
function goMark(dir: -1 | 1) {
  if (!item.value) return
  const ms = tracks.neighbourMarkMs(item.value.id, dir)
  if (ms !== null) emit('seek', ms)
}
function setTravel(e: MotionEasing) {
  if (item.value) tracks.setTravelEasing(item.value.id, e)
  closePop()
}
const boxHint = computed(() => {
  const at = formatClock(props.playheadMs)
  if (marks.value.length === 0) return 'Arrastra el recuadro para moverlo y tira de una esquina para el tamaño. Para que viaje: «Marcar aquí», lleva la línea a otro momento y cámbialo.'
  const n = marks.value.length === 1 ? '1 marca' : `${marks.value.length} marcas`
  return onMark.value ? `${n}. Lo que cambies se guarda en esta marca (${at}).` : `${n}. Si lo cambias, se pone una marca en la línea (${at}).`
})

// ------------------------------------------------------------------ el trozo elegido

const clip = computed(() => ca.value.clip.value)
const clipFadeOn = computed(() => !!clip.value && (clip.value.fadeInMs > 0 || clip.value.fadeOutMs > 0))
function setFadeOfClip(which: 'in' | 'out', fade: { ms: number; easing: Easing }) {
  const c = clip.value
  if (c) store.apply((p) => setClipFade(p, c.id, which, fade))
}
/** Un trozo que es solo sonido (o «Solo se oye») lleva el icono de sonido; si no, el de vídeo. */
function clipIcon(): IconName {
  const c = clip.value
  return !c || !c.sourceHasVideo || c.picture.kind === 'none' ? 'audio' : 'video'
}

// ------------------------------------------------------------------ qué se enseña

type Mode = 'empty' | 'clip' | 'clip-lost' | 'cover-lost' | 'item' | 'item-lost' | 'box'
const mode = computed<Mode>(() => {
  if (item.value && found.value) {
    if (tracks.boxEditing.value) return 'box'
    return lostPath.value ? 'item-lost' : 'item'
  }
  if (clip.value) return ca.value.clipMissing.value ? 'clip-lost' : ca.value.clipCoverMissing.value ? 'cover-lost' : 'clip'
  return 'empty'
})
const testid = computed(() => {
  switch (mode.value) {
    case 'box':
      return 'box-hint'
    case 'item':
      return 'item-bar'
    case 'item-lost':
      return 'item-lost'
    case 'empty':
      return 'selection-empty'
    default:
      return 'clip-panel'
  }
})

/** El texto de la izquierda (ancho fijo) y su icono. */
const head = computed<{ icon: IconName; text: string; full: string; extra?: string; tone?: 'warn' | 'box' }>(() => {
  const m = mode.value
  const c = clip.value
  const i = item.value
  if ((m === 'item' || m === 'item-lost' || m === 'box') && i && found.value) {
    const name = ownClipId.value ? `Tu vídeo (trozo ${ownClipNumber.value})` : i.name
    const icon: IconName = ownClipId.value ? 'video' : isEffect.value ? 'light' : 'audio'
    if (m === 'box') return { icon: 'resize', text: `Tamaño y sitio de «${name}»`, full: `Tamaño y sitio de «${name}»: ${boxHint.value}`, tone: 'box' }
    if (m === 'item-lost') return { icon: 'warning', text: `No encuentro «${i.name}»`, full: `No encuentro «${i.name}». Puede que se haya movido o borrado.`, tone: 'warn' }
    const own = ownClipId.value ? ' Va con su trozo: se recorta, se parte y se mueve con él.' : ''
    return { icon, text: name, full: `${name} (en «${found.value.track.name}»).${own}` }
  }
  if (c) {
    const n = ca.value.index.value + 1
    const text = `Trozo ${n} de ${ca.value.count.value}`
    const len = formatDuration(clipDurationMs(c))
    if (m === 'clip-lost') return { icon: 'warning', text, full: `${text}: no encuentro este vídeo. Puede que se haya movido o borrado.`, extra: len, tone: 'warn' }
    if (m === 'cover-lost') return { icon: 'warning', text, full: `${text}: no encuentro el vídeo de encima de este trozo.`, extra: len, tone: 'warn' }
    return { icon: clipIcon(), text, full: `${text}, dura ${len}`, extra: len }
  }
  return { icon: 'info', text: 'Elige un trozo, un sonido o un efecto para cambiarlo.', full: 'Elige un trozo, un sonido o un efecto para cambiarlo.' }
})

/** Los cuatro comunes (aparecer, empieza aquí, termina aquí, partir): siempre los mismos, en el mismo sitio. */
const common = computed<BarAction[]>(() => {
  const m = mode.value
  if (m === 'item' || m === 'item-lost') {
    const i = item.value!
    const r = resolved.value
    const own = !!ownClipId.value
    return [
      {
        id: 'fades',
        testid: 'item-fades',
        common: 'fades',
        label: 'Aparecer y desaparecer',
        text: 'Aparecer',
        icon: 'fade-in',
        title: own ? 'Aparece y desaparece con su trozo' : `Aparecer y desaparecer (ahora: ${fadeSummary.value})`,
        summary: fadeSummary.value,
        selected: i.fadeInMs > 0 || i.fadeOutMs > 0,
        disabled: own,
        pop: 'fades',
      },
      { id: 'start', testid: 'item-start-here', common: 'start', label: 'Empieza aquí', icon: 'start-here', key: 'E', title: 'Que empiece donde está la línea (recorta o alarga por delante)', disabled: own || !r || props.playheadMs >= r.endMs - 300, run: () => tracks.trimAt(i.id, 'start', props.playheadMs) },
      { id: 'end', testid: 'item-end-here', common: 'end', label: 'Termina aquí', icon: 'end-here', key: 'T', title: 'Que termine donde está la línea', disabled: own || !r || props.playheadMs <= r.startMs + 300, run: () => tracks.trimAt(i.id, 'end', props.playheadMs) },
      { id: 'split', testid: 'item-split', common: 'split', label: 'Partir', icon: 'split', key: 'P', title: 'Partir donde está la línea', disabled: own || !playheadInside.value, run: () => tracks.split(i.id, props.playheadMs) },
    ]
  }
  if (m === 'clip' || m === 'clip-lost' || m === 'cover-lost') {
    const n = ca.value.index.value + 1
    const off = m === 'clip-lost' || !ca.value.lineInClip.value
    const hint = ca.value.lineHint.value
    return [
      {
        id: 'fades',
        testid: 'clip-fades',
        common: 'fades',
        label: 'Aparecer y desaparecer',
        text: 'Aparecer',
        icon: 'fade-in',
        title: `Cómo aparece y desaparece el trozo ${n} (desde negro y desde silencio)`,
        selected: clipFadeOn.value,
        disabled: m === 'clip-lost',
        pop: 'clip-fades',
      },
      { id: 'start', testid: 'clip-start-here', common: 'start', label: 'Empieza aquí', icon: 'start-here', key: 'E', title: `Que el trozo ${n} empiece donde está la línea${hint}`, disabled: off, run: ca.value.startHere },
      { id: 'end', testid: 'clip-end-here', common: 'end', label: 'Termina aquí', icon: 'end-here', key: 'T', title: `Que el trozo ${n} termine donde está la línea${hint}`, disabled: off, run: ca.value.endHere },
      { id: 'split', testid: 'clip-split-here', common: 'split', label: 'Partir aquí', text: 'Partir', icon: 'split', key: 'P', title: `Partir el trozo ${n} donde está la línea${hint}`, disabled: off, run: ca.value.splitHere },
    ]
  }
  return []
})

/** Lo propio de cada tipo, por orden de importancia: lo que no quepa, al menú «Más» (empezando por el final). */
const extras = computed<BarAction[]>(() => {
  const m = mode.value
  const i = item.value
  if (m === 'box' && i) {
    return [
      { id: 'mark', testid: 'mark-toggle', label: onMark.value ? 'Quitar esta marca' : 'Marcar aquí', icon: onMark.value ? 'mark-off' : 'mark', key: 'K', title: onMark.value ? 'Quitar la marca de la línea' : 'Poner una marca en la línea', run: () => tracks.toggleMarkHere(i.id) },
      { id: 'prev', testid: 'mark-prev', label: 'Marca anterior', text: '', icon: 'step-back', key: 'J', title: 'Ir a la marca anterior', disabled: !prevMark.value, run: () => goMark(-1) },
      { id: 'next', testid: 'mark-next', label: 'Marca siguiente', text: '', icon: 'step-forward', key: 'L', title: 'Ir a la marca siguiente', disabled: !nextMark.value, run: () => goMark(1) },
      ...(canMovePicked.value
        ? [{ id: 'move-mark', testid: 'mark-move-here', label: 'Mover la marca aquí', icon: 'move-here' as IconName, key: 'N', title: 'Llevar la marca elegida (en amarillo en su pista) a la línea', run: () => tracks.movePickedMarkHere(i.id) }]
        : []),
      ...(moving.value ? [{ id: 'travel', testid: 'mark-travel', label: 'Cómo viaja', curve: travelEasing.value, title: 'Cómo viaja hasta la marca siguiente', pop: 'travel' as BarPop }] : []),
      ...(marks.value.length ? [{ id: 'clear', testid: 'mark-clear', label: 'Quitar el movimiento', icon: 'reset' as IconName, title: 'Quitar todas las marcas: se queda quieto como está en la línea', run: () => tracks.clearMotion(i.id) }] : []),
      { id: 'full', testid: 'box-fullscreen', label: 'Pantalla completa', icon: 'fullscreen', key: 'F', run: fullScreen },
    ]
  }
  if (m === 'item-lost' && i) {
    return [{ id: 'relink', testid: 'relink-item', label: 'Buscarlo', icon: 'relink', kind: 'primary', run: () => store.relink(lostPath.value!) }, deselect()]
  }
  if (m === 'item' && i) {
    const own = ownClipId.value
    const out: BarAction[] = []
    if (isEffect.value) {
      out.push({ id: 'box', testid: 'item-box', label: 'Tamaño y sitio', icon: moving.value ? 'motion' : 'resize', title: moving.value ? 'Tamaño y sitio (se mueve con marcas)' : 'Tamaño y sitio', run: boxEdit })
      if (own) out.push({ id: 'corner', testid: 'item-corner', label: itemCornerLabel.value, text: itemCornerLabel.value.startsWith('Volver') ? 'Pantalla completa' : 'A una esquina', icon: itemCornerLabel.value.startsWith('Volver') ? 'fullscreen' : 'corner', key: 'Q', run: () => void tracks.cornerHere(own) })
      else {
        out.push({ id: 'mix', testid: 'item-mix', label: 'Cómo se mezcla', text: i.look?.mix === 'light' ? 'Como luz' : 'Normal', icon: 'blend', pop: 'mix' })
        out.push({ id: 'opacity', testid: 'item-opacity', label: 'Transparencia', text: `${opacityPercent.value} %`, icon: 'eye', pop: 'opacity' })
      }
    }
    if (!isEffect.value || i.hasAudio) out.push({ id: 'volume', testid: 'item-volume', label: 'Volumen', icon: i.volume === 0 ? 'mute' : 'sound', value: `${volumePercent.value} %`, pop: 'volume' })
    if (!own) {
      if (!i.still) out.push({ id: 'repeat', testid: 'item-repeat', label: 'Repetir', icon: 'repeat', key: 'R', pressed: i.repeat, selected: i.repeat, run: () => tracks.setRepeat(i.id, !i.repeat) })
      out.push({ id: 'move', testid: 'item-move-here', label: 'A la línea', icon: 'move-here', key: 'M', title: 'Que empiece donde está la línea', run: () => tracks.moveTo(i.id, props.playheadMs) })
      out.push({ id: 'duplicate', testid: 'item-duplicate', label: 'Duplicar', icon: 'copy', key: 'D', run: () => tracks.duplicate(i.id) })
    }
    out.push(deselect())
    return out
  }
  const c = clip.value
  if (!c) return []
  if (m === 'clip-lost') return [{ id: 'relink', testid: 'relink-clip', label: 'Buscarlo', icon: 'relink', kind: 'primary', run: () => store.relink(c.sourcePath) }]
  const fixBtn: BarAction = { id: 'fix', testid: 'fix-clip', label: 'Arreglar este trozo', icon: 'wrench', key: 'A', kind: undefined, run: ca.value.fix }
  if (m === 'cover-lost') {
    return [
      ...(c.picture.kind === 'cover' ? [{ id: 'relink-cover', testid: 'relink-cover', label: 'Buscarlo', icon: 'relink' as IconName, kind: 'primary' as const, title: 'Buscar el vídeo de encima', run: () => c.picture.kind === 'cover' && store.relink(c.picture.sourcePath) }] : []),
      { id: 'drop-cover', testid: 'remove-lost-cover', label: 'Quitar el vídeo de encima', icon: 'close', run: ca.value.dropLostCover },
      fixBtn,
    ]
  }
  const index = ca.value.index.value
  const count = ca.value.count.value
  const corner = ca.value.cornerLabel.value
  return [
    fixBtn,
    { id: 'before', testid: 'move-before', label: 'Mover antes', text: '', icon: 'arrow-left', disabled: index <= 0, run: () => store.moveBy(c.id, -1) },
    { id: 'after', testid: 'move-after', label: 'Mover después', text: '', icon: 'arrow-right', disabled: index >= count - 1, run: () => store.moveBy(c.id, 1) },
    ...(c.sourceHasVideo
      ? [
          {
            id: 'corner',
            testid: 'clip-corner',
            label: corner,
            text: corner.startsWith('Volver') ? 'Pantalla completa' : 'A una esquina',
            icon: (corner.startsWith('Volver') ? 'fullscreen' : 'corner') as IconName,
            key: 'Q',
            title: `${corner}: tu vídeo se encoge hasta la esquina (o vuelve a llenar la pantalla) desde donde está la línea, dejando ver el vídeo de detrás`,
            disabled: !ca.value.canCorner.value,
            run: ca.value.cornerHere,
          },
        ]
      : []),
    { id: 'copy', testid: 'copy-clip', label: 'Copiar este trozo', text: 'Copiar', icon: 'copy', key: 'Ctrl C', run: ca.value.copy },
    { id: 'paste', testid: 'paste-clip', label: 'Pegar', icon: 'paste', key: 'Ctrl V', disabled: !store.pasteAvailable.value, run: () => void ca.value.paste() },
  ]
})

function deselect(): BarAction {
  return { id: 'deselect', testid: 'item-deselect', label: 'Dejar de elegirlo', icon: 'close', key: 'Esc', run: () => tracks.select(null) }
}

/** El de la derecha del todo: «Quitar» (o «Listo» en «Tamaño y sitio»). */
const tail = computed<BarAction | null>(() => {
  const m = mode.value
  if (m === 'box') return { id: 'done', testid: 'box-done', label: 'Listo', icon: 'check', key: 'Esc', kind: 'primary', run: () => (tracks.boxEditing.value = false) }
  if (m === 'item' || m === 'item-lost') {
    const i = item.value!
    return { id: 'remove', testid: m === 'item-lost' ? 'item-lost-remove' : 'item-remove', common: 'remove', label: 'Quitar', icon: 'trash', key: 'Supr', kind: 'danger', run: () => tracks.remove(i.id) }
  }
  if (clip.value) return { id: 'remove', testid: 'remove-clip', common: 'remove', label: 'Quitar del vídeo', text: 'Quitar', icon: 'trash', key: 'Supr', kind: 'danger', run: ca.value.remove }
  return null
})

// ------------------------------------------------------------------ lo que cabe y el menú «Más»

const bar = ref<HTMLElement | null>(null)
const extrasEl = ref<HTMLElement | null>(null)
const measureEl = ref<HTMLElement | null>(null)
/** Cuántos de `extras` caben en la barra (los demás, en «Más»). */
const fitCount = ref(99)
const shown = computed(() => extras.value.slice(0, fitCount.value))
const overflow = computed(() => extras.value.slice(fitCount.value))
const GAP = 8

function measure() {
  const host = extrasEl.value
  const ruler = measureEl.value
  if (!host || !ruler) return
  const avail = host.clientWidth
  const widths = [...ruler.children].map((el) => (el as HTMLElement).offsetWidth)
  let used = 0
  let n = 0
  for (const w of widths) {
    const next = used + (n > 0 ? GAP : 0) + w
    if (next > avail + 0.5) break
    used = next
    n++
  }
  fitCount.value = n
}
let observer: ResizeObserver | null = null
onMounted(() => {
  observer = new ResizeObserver(() => measure())
  if (extrasEl.value) observer.observe(extrasEl.value)
  measure()
  document.addEventListener('pointerdown', onDocPointer, true)
})
onBeforeUnmount(() => {
  observer?.disconnect()
  document.removeEventListener('pointerdown', onDocPointer, true)
})
watch(
  () => extras.value.map((a) => `${a.id}:${a.text ?? a.label}:${a.value ?? ''}:${a.key ?? ''}:${!!a.curve}`).join('|'),
  () => void nextTick(measure),
  { flush: 'post' },
)

const moreOpen = ref(false)
const moreBtn = ref<HTMLElement | null>(null)
const menuEl = ref<HTMLElement | null>(null)
watch(mode, () => {
  moreOpen.value = false
  closePop()
})
watch(() => item.value?.id ?? clip.value?.id, () => {
  moreOpen.value = false
  closePop()
})
watch(overflow, (o) => {
  if (o.length === 0) moreOpen.value = false
})
async function toggleMore() {
  closePop()
  moreOpen.value = !moreOpen.value
  if (moreOpen.value) {
    await nextTick()
    ;(menuEl.value?.querySelector('button:not(:disabled)') as HTMLElement | null)?.focus()
  }
}
function focusMenu(delta: 1 | -1) {
  const items = [...(menuEl.value?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])]
  if (!items.length) return
  const at = items.indexOf(document.activeElement as HTMLElement)
  items[(at + delta + items.length) % items.length]!.focus()
}

// ------------------------------------------------------------------ desplegables

const pop = ref<{ which: BarPop; left: number } | null>(null)
function closePop() {
  pop.value = null
}
/** Abre (o cierra) el desplegable de un botón, encima de él (o del botón «Más», si venía del menú). */
function openPop(which: BarPop, anchor: HTMLElement) {
  if (pop.value?.which === which) {
    closePop()
    return
  }
  const b = bar.value?.getBoundingClientRect()
  const r = anchor.getBoundingClientRect()
  pop.value = { which, left: b ? r.left - b.left : 0 }
}
function press(a: BarAction, el: HTMLElement, fromMenu = false) {
  if (fromMenu) moreOpen.value = false
  if (a.pop) {
    openPop(a.pop, fromMenu && moreBtn.value ? moreBtn.value : el)
    return
  }
  closePop()
  a.run?.()
}
function onDocPointer(e: PointerEvent) {
  const t = e.target as Node | null
  if (moreOpen.value && t && !menuEl.value?.contains(t) && !moreBtn.value?.contains(t)) moreOpen.value = false
}
const popWidth: Record<BarPop, string> = {
  volume: '360px',
  opacity: '360px',
  mix: '380px',
  travel: '340px',
  fades: 'min(600px, calc(100vw - 48px))',
  'clip-fades': 'min(600px, calc(100vw - 48px))',
}
const popStyle = computed(() => {
  const p = pop.value
  if (!p) return {}
  return { '--pop-w': popWidth[p.which], left: `clamp(0px, ${Math.round(p.left)}px, calc(100% - var(--pop-w)))` }
})

// Los desplegables y el menú: Esc los cierra (antes que el Esc de la pantalla); las flechas, en el volumen y la
// transparencia, y para moverse por el menú.
useShortcuts({
  id: 'item-popover',
  title: 'Este ajuste',
  priority: LAYER_PRIORITY.popover,
  active: () => pop.value !== null || moreOpen.value,
  shortcuts: () => [
    {
      id: 'popover-close',
      keys: ['Escape'],
      label: 'Esc',
      description: 'cerrar',
      run: () => {
        if (moreOpen.value) {
          moreOpen.value = false
          moreBtn.value?.focus()
        } else closePop()
      },
    },
    ...(moreOpen.value
      ? [
          { id: 'more-down', keys: ['ArrowDown'], label: '↓', description: 'siguiente del menú', run: () => focusMenu(1), repeat: true },
          { id: 'more-up', keys: ['ArrowUp'], label: '↑', description: 'anterior del menú', run: () => focusMenu(-1), repeat: true },
        ]
      : pop.value?.which === 'volume'
        ? [
            { id: 'volume-down', keys: ['ArrowLeft', 'ArrowDown'], label: '←', description: 'más bajo', run: () => stepVolume(-0.1), repeat: true },
            { id: 'volume-up', keys: ['ArrowRight', 'ArrowUp'], label: '→', description: 'más alto', run: () => stepVolume(0.1), repeat: true },
          ]
        : pop.value?.which === 'opacity'
          ? [
              { id: 'opacity-down', keys: ['ArrowLeft', 'ArrowDown'], label: '←', description: 'más transparente', run: () => stepOpacity(-0.1), repeat: true },
              { id: 'opacity-up', keys: ['ArrowRight', 'ArrowUp'], label: '→', description: 'menos transparente', run: () => stepOpacity(0.1), repeat: true },
            ]
          : []),
  ],
})

// «Tamaño y sitio»: Esc o Intro lo dejan.
useShortcuts({
  id: 'box-editing',
  title: 'Tamaño y sitio',
  priority: LAYER_PRIORITY.overlay,
  active: () => tracks.boxEditing.value,
  shortcuts: () => [
    { id: 'box-done', keys: ['Escape', 'Enter'], label: 'Esc', description: 'dejar «Tamaño y sitio»', run: () => (tracks.boxEditing.value = false) },
    { id: 'box-full', keys: ['f'], label: 'F', description: 'pantalla completa', run: fullScreen },
  ],
})
</script>

<template>
  <div ref="bar" class="selection-bar" :class="[`mode-${mode}`, head.tone ? `tone-${head.tone}` : '']" data-testid="selection-bar" :data-mode="mode">
    <div class="bar-row" :data-testid="testid">
      <div class="head" :title="head.full" data-testid="selection-head">
        <AppIcon :name="head.icon" :size="22" class="head-icon" :data-icon="head.icon" />
        <h2 v-if="mode === 'clip' || mode === 'clip-lost' || mode === 'cover-lost'" class="head-text" :data-testid="mode === 'cover-lost' ? 'cover-lost-panel' : undefined">
          {{ head.text }}<span v-if="head.extra" class="clip-len" data-testid="clip-panel-duration">{{ head.extra }}</span>
        </h2>
        <span v-else-if="mode === 'box'" class="head-text">
          <strong>{{ head.text }}:</strong> <span data-testid="box-hint-text">{{ boxHint }}</span>
        </span>
        <span v-else class="head-text" :class="{ empty: mode === 'empty' }">{{ head.text }}</span>
      </div>
      <p v-if="mode === 'item' && ownClipId" class="sr-only" data-testid="item-own-note">Va con su trozo: se recorta, se parte y se mueve con él.</p>

      <div v-if="common.length" class="common" role="group" aria-label="En la línea">
        <BarButton v-for="a in common" :key="a.id" :action="a" :expanded="pop?.which === a.pop" @press="press(a, $event)" />
      </div>

      <div ref="extrasEl" class="extras">
        <BarButton v-for="a in shown" :key="a.id" :action="a" :expanded="pop?.which === a.pop" @press="press(a, $event)" />
      </div>
      <!-- Copia invisible para medir lo que ocupa cada botón. -->
      <div ref="measureEl" class="measure" aria-hidden="true">
        <BarButton v-for="a in extras" :key="a.id" :action="a" measure />
      </div>

      <div v-if="mode !== 'empty'" class="tail">
        <div class="more-wrap" :class="{ unused: overflow.length === 0 }">
          <button
            ref="moreBtn"
            class="btn bar-btn more"
            type="button"
            aria-haspopup="menu"
            :aria-expanded="moreOpen"
            :tabindex="overflow.length === 0 ? -1 : undefined"
            :aria-hidden="overflow.length === 0 ? 'true' : undefined"
            title="Más cosas que se pueden hacer con lo elegido"
            data-testid="bar-more"
            :data-count="overflow.length"
            @click="toggleMore"
          >
            <AppIcon name="more" />
            <span class="txt">Más</span>
          </button>
          <div v-if="moreOpen" ref="menuEl" class="more-menu card" role="menu" aria-label="Más" data-testid="bar-more-menu">
            <BarButton v-for="a in overflow" :key="a.id" :action="a" menu @press="press(a, $event, true)" />
          </div>
        </div>
        <BarButton v-if="tail" :action="tail" @press="press(tail, $event)" />
      </div>
    </div>

    <!-- Los desplegables, encima del botón que los abre. -->
    <div v-if="pop" class="popover card" :class="`pop-${pop.which}`" :style="popStyle" :data-testid="`${pop.which}-popover`">
      <template v-if="pop.which === 'clip-fades' && clip">
        <FadePicker :fades="clip" subject="clip" @change="setFadeOfClip" />
      </template>
      <template v-else-if="pop.which === 'fades' && item">
        <FadePicker :fades="item" :subject="fadeSubject" @change="setFade" />
      </template>
      <template v-else-if="pop.which === 'volume' && item">
        <h3>Volumen</h3>
        <div class="slider">
          <span>Más bajo</span>
          <input type="range" min="0" :max="MAX_ITEM_VOLUME * 100" step="5" :value="volumePercent" aria-label="Volumen" data-testid="volume-slider" @input="onVolume" @change="commitSlider" />
          <span>Más alto</span>
        </div>
        <p class="muted note">{{ volumePercent }} % · 100 % es como viene. <template v-if="volumePercent > 100">En la vista previa se oye al 100 %; al guardar, más fuerte.</template></p>
      </template>
      <template v-else-if="pop.which === 'opacity' && item">
        <h3>Transparencia</h3>
        <div class="slider">
          <span>Más transparente</span>
          <input type="range" min="0" max="100" step="5" :value="opacityPercent" aria-label="Transparencia" data-testid="opacity-slider" @input="onOpacity" @change="commitSlider" />
          <span>Se ve entero</span>
        </div>
      </template>
      <template v-else-if="pop.which === 'mix' && item">
        <h3>Cómo se mezcla</h3>
        <button class="choice" :class="{ on: item.look?.mix !== 'light' }" type="button" data-testid="mix-normal" @click="setMix('normal')">
          <strong>Normal</strong>
          <span>Se pone encima, tal cual (con su transparencia, si la trae).</span>
        </button>
        <button class="choice" :class="{ on: item.look?.mix === 'light' }" type="button" data-testid="mix-light" @click="setMix('light')">
          <strong>Como luz</strong>
          <span>El negro desaparece y solo queda la luz: para chispas, luces, nieve…</span>
        </button>
      </template>
      <template v-else-if="pop.which === 'travel' && item">
        <h3>Cómo viaja hasta la marca</h3>
        <p class="muted note">El tramo donde está la línea.</p>
        <button v-for="e in MOTION_EASINGS" :key="e" class="choice row" :class="{ on: travelEasing === e }" type="button" :data-testid="`travel-${e}`" @click="setTravel(e)">
          <CurveIcon :easing="e" />
          <span class="choice-text">
            <strong>{{ EASING_LABELS[e].label }}</strong>
            <span>{{ EASING_LABELS[e].hint }}</span>
          </span>
        </button>
      </template>
    </div>
  </div>
</template>

<style scoped>
.selection-bar {
  --bar-h: 62px;
  position: relative;
  flex: none;
  height: var(--bar-h);
  padding: 0 20px;
  container-type: inline-size;
  container-name: selbar;
}
.bar-row {
  height: 100%;
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.head {
  flex: none;
  width: var(--head-w, 240px);
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--accent);
}
.head-icon {
  flex: none;
}
.mode-item .head {
  color: #3c8f9b;
}
.tone-warn .head {
  color: var(--warn);
}
.tone-box .head {
  color: var(--accent-hover);
}
.head-text {
  min-width: 0;
  flex: 1;
  font-family: var(--font-display);
  font-size: 18px;
  font-weight: 650;
  color: var(--text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.mode-box .head-text {
  font-family: var(--font);
  font-size: 15px;
  font-weight: 400;
}
.head-text.empty {
  font-family: var(--font);
  font-size: 16px;
  font-weight: 500;
  color: var(--text-muted);
  white-space: normal;
}
.mode-empty .head {
  width: auto;
  flex: 1;
}
.clip-len {
  margin-left: 8px;
  padding: 1px 7px;
  border-radius: 7px;
  background: var(--surface-sunken);
  font-size: 15px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.common {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  padding-right: 10px;
  border-right: 1px solid var(--border);
}
.extras {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  overflow: hidden;
}
.measure {
  position: absolute;
  left: 0;
  top: 0;
  display: flex;
  gap: 8px;
  visibility: hidden;
  pointer-events: none;
  white-space: nowrap;
}
.tail {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
}
.more-wrap {
  position: relative;
}
.more-wrap.unused .more {
  visibility: hidden;
}
:deep(.bar-btn) {
  flex: none;
  min-height: 44px;
  padding: 0 12px;
  gap: 7px;
  font-size: 16px;
  white-space: nowrap;
}
/* Encendido (repetir, aparecer…): color y fondo, sin cambiar el ancho (los comunes no se mueven). */
:deep(.bar-btn.selected) {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent-hover);
}
:deep(.bar-btn .txt:empty) {
  display: none;
}
:deep(.bar-btn .value) {
  font-variant-numeric: tabular-nums;
}
.more-menu {
  position: absolute;
  bottom: calc(100% + 8px);
  right: 0;
  z-index: 31;
  min-width: 240px;
  max-height: min(420px, calc(100vh - 160px));
  overflow: auto;
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  box-shadow: var(--shadow-lg);
}
:deep(.bar-btn.menu-item) {
  justify-content: flex-start;
  width: 100%;
  border-color: transparent;
}
:deep(.bar-btn.menu-item .txt:empty) {
  display: none;
}
:deep(.bar-btn.menu-item .key-hint) {
  margin-left: auto;
}
.popover {
  position: absolute;
  bottom: calc(100% + 8px);
  z-index: 30;
  width: var(--pop-w);
  max-height: calc(100vh - 140px);
  overflow: auto;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  box-shadow: var(--shadow-lg);
}
.popover h3 {
  font-size: 17px;
}
.slider {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 15px;
  color: var(--text-muted);
  white-space: nowrap;
}
.slider input {
  flex: 1;
  accent-color: var(--accent);
  height: 32px;
}
.note {
  font-size: 14px;
}
.choice {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1.5px solid var(--border);
  background: var(--surface);
  text-align: left;
  cursor: pointer;
}
.choice strong {
  font-size: 17px;
}
.choice span {
  font-size: 15px;
  color: var(--text-muted);
}
.choice.on {
  border-color: var(--accent);
  background: var(--accent-soft);
  box-shadow: inset 0 0 0 1px var(--accent);
}
.choice.row {
  flex-direction: row;
  align-items: center;
  gap: 10px;
  padding: 6px 10px;
}
.choice-text {
  display: flex;
  flex-direction: column;
}
.choice .choice-text span {
  font-size: 13px;
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}
.mode-box {
  background: var(--accent-soft);
}
/* Los comunes, en icono y tecla salvo con mucho sitio (su nombre sale al pasar el ratón y es el nombre accesible). */
:deep(.common-txt) {
  display: none;
}
@container selbar (min-width: 1700px) {
  :deep(.common-txt) {
    display: inline;
  }
}
@container selbar (max-width: 1300px) {
  .bar-row {
    --head-w: 190px;
    gap: 8px;
  }
  :deep(.bar-btn) {
    padding: 0 10px;
    gap: 6px;
  }
}
@media (max-height: 860px) {
  .selection-bar {
    --bar-h: 56px;
  }
}
</style>
