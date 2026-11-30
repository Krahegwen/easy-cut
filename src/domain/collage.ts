// El collage, como guía: varios vídeos a la vez, cada uno en su hueco de una plantilla. No es un elemento propio
// (desde la versión 8 del proyecto): «Hacer un collage con estos» pone cada vídeo en una pista de efectos nueva,
// como un efecto corriente con el sitio, el tamaño y la forma de su hueco (`EffectLook.shape`). Aquí: las
// plantillas, los rectángulos de cada hueco (con una rendija fina entre ellos, por la que se ve lo de debajo), la
// distribución que mejor encaja con la forma de los vídeos, el recuadro de cada hueco y la migración de los
// collages de la versión 7 a efectos. Puro e inmutable; tiempos en milisegundos enteros.

import { baseName } from './file-name'
import type { EffectBox, EffectShape } from './project'

/** Un hueco de una plantilla, en coordenadas relativas al collage (0..1). */
export interface LayoutCell {
  x: number
  y: number
  w: number
  h: number
}

export interface CollageLayout {
  id: string
  /** Cuántos vídeos lleva. */
  count: number
  /** Nombre llano («Uno grande a la izquierda y dos a la derecha»). */
  name: string
  /** Los huecos, en el orden de «Vídeo 1», «Vídeo 2»… */
  cells: LayoutCell[]
}

const H = 1 / 2
const T = 1 / 3

/**
 * Las plantillas. Con 4, siempre los cuatro cuadrantes. El orden de los huecos: por columnas en las que se parten
 * a lo ancho (el grande primero si va a la izquierda) y por filas en las que se parten a lo alto.
 */
export const COLLAGE_LAYOUTS: readonly CollageLayout[] = [
  { id: 'side-by-side', count: 2, name: 'Uno al lado del otro', cells: [{ x: 0, y: 0, w: H, h: 1 }, { x: H, y: 0, w: H, h: 1 }] },
  { id: 'stacked', count: 2, name: 'Uno encima del otro', cells: [{ x: 0, y: 0, w: 1, h: H }, { x: 0, y: H, w: 1, h: H }] },
  {
    id: 'three-columns',
    count: 3,
    name: 'En tres columnas',
    cells: [{ x: 0, y: 0, w: T, h: 1 }, { x: T, y: 0, w: T, h: 1 }, { x: 2 * T, y: 0, w: T, h: 1 }],
  },
  {
    id: 'three-rows',
    count: 3,
    name: 'En tres filas',
    cells: [{ x: 0, y: 0, w: 1, h: T }, { x: 0, y: T, w: 1, h: T }, { x: 0, y: 2 * T, w: 1, h: T }],
  },
  {
    id: 'big-left',
    count: 3,
    name: 'Uno grande a la izquierda y dos a la derecha',
    cells: [{ x: 0, y: 0, w: H, h: 1 }, { x: H, y: 0, w: H, h: H }, { x: H, y: H, w: H, h: H }],
  },
  {
    id: 'big-right',
    count: 3,
    name: 'Dos a la izquierda y uno a la derecha',
    cells: [{ x: 0, y: 0, w: H, h: H }, { x: 0, y: H, w: H, h: H }, { x: H, y: 0, w: H, h: 1 }],
  },
  {
    id: 'big-top',
    count: 3,
    name: 'Uno grande arriba y dos abajo',
    cells: [{ x: 0, y: 0, w: 1, h: H }, { x: 0, y: H, w: H, h: H }, { x: H, y: H, w: H, h: H }],
  },
  {
    id: 'big-bottom',
    count: 3,
    name: 'Dos arriba y uno abajo',
    cells: [{ x: 0, y: 0, w: H, h: H }, { x: H, y: 0, w: H, h: H }, { x: 0, y: H, w: 1, h: H }],
  },
  {
    id: 'quadrants',
    count: 4,
    name: 'Cuatro cuadrantes',
    cells: [{ x: 0, y: 0, w: H, h: H }, { x: H, y: 0, w: H, h: H }, { x: 0, y: H, w: H, h: H }, { x: H, y: H, w: H, h: H }],
  },
]

export const COLLAGE_COUNTS: readonly number[] = [2, 3, 4]
export const MIN_COLLAGE_CELLS = 2
export const MAX_COLLAGE_CELLS = 4

/** La rendija entre huecos: esta fracción del lado corto del marco (no se pinta: se ve lo de debajo). */
export const COLLAGE_GAP_FRACTION = 0.008

export function layoutById(id: string): CollageLayout | null {
  return COLLAGE_LAYOUTS.find((l) => l.id === id) ?? null
}

export function layoutsFor(count: number): CollageLayout[] {
  return COLLAGE_LAYOUTS.filter((l) => l.count === count)
}

/** ¿Hay que elegir cómo se reparten? (con 4 no: siempre los cuatro cuadrantes). */
export function layoutHasChoice(count: number): boolean {
  return layoutsFor(count).length > 1
}

// ---------------------------------------------------------------------------
// Rectángulos

export interface CellRect {
  left: number
  top: number
  width: number
  height: number
}

/** Píxeles de la rendija en un marco de W × H (0 sin ella). */
export function gapPixels(gap: boolean, W: number, Hh: number): number {
  return gap ? Math.min(W, Hh) * COLLAGE_GAP_FRACTION : 0
}

/**
 * Rectángulos de cada hueco en un marco de W × H (px). La rendija va solo entre huecos, no en el borde: los huecos
 * llenan el marco entero menos las rendijas.
 */
export function cellRects(layout: CollageLayout, W: number, Hh: number, gap = true): CellRect[] {
  const g = gapPixels(gap, W, Hh)
  return layout.cells.map((c) => {
    const x0 = c.x * W + (c.x > 1e-6 ? g / 2 : 0)
    const x1 = (c.x + c.w) * W - (c.x + c.w < 1 - 1e-6 ? g / 2 : 0)
    const y0 = c.y * Hh + (c.y > 1e-6 ? g / 2 : 0)
    const y1 = (c.y + c.h) * Hh - (c.y + c.h < 1 - 1e-6 ? g / 2 : 0)
    return { left: x0, top: y0, width: Math.max(0, x1 - x0), height: Math.max(0, y1 - y0) }
  })
}

/** El sitio y la forma de un hueco como recuadro de un efecto: centro y tamaño 1 con su forma (relativos al marco). */
export interface CellPiece {
  box: EffectBox
  shape: Pick<EffectShape, 'width' | 'height'>
}

/** Los recuadros de los huecos de una plantilla en un marco de W × H (con la rendija fina de serie). */
export function cellPieces(layout: CollageLayout, W: number, Hh: number, gap = true): CellPiece[] {
  return cellRects(layout, W, Hh, gap).map((r) => ({
    box: { x: (r.left + r.width / 2) / W, y: (r.top + r.height / 2) / Hh, scale: 1 },
    shape: { width: r.width / W, height: r.height / Hh },
  }))
}

// ---------------------------------------------------------------------------
// Sugerencia de distribución

export interface Shape {
  width: number
  height: number
}

export interface LayoutSuggestion {
  layoutId: string
  /** order[hueco] = índice del vídeo (en el orden en que se dieron) que va en ese hueco. */
  order: number[]
  /** Lo que se pierde recortando (0 = encaja perfecto). */
  loss: number
}

function permutations(n: number): number[][] {
  if (n <= 1) return [[0]]
  const out: number[][] = []
  const rec = (prefix: number[], rest: number[]) => {
    if (rest.length === 0) {
      out.push(prefix)
      return
    }
    rest.forEach((v, i) => rec([...prefix, v], [...rest.slice(0, i), ...rest.slice(i + 1)]))
  }
  rec([], Array.from({ length: n }, (_, i) => i))
  return out
}

/** Lo que se pierde poniendo un vídeo de esa forma en un hueco (área × lo que no encaja de su forma). */
function cellLoss(shape: Shape | null, cell: CellRect): number {
  if (!shape || shape.width <= 0 || shape.height <= 0) return 0
  const rv = shape.width / shape.height
  const rc = cell.width / cell.height
  return cell.width * cell.height * (1 - Math.min(rv / rc, rc / rv))
}

/**
 * Qué vídeo va en cada hueco de esa plantilla para que se pierda lo menos posible con «Llenar» (en empate, los
 * vídeos en su orden). null si la plantilla no es de ese número de vídeos.
 */
export function bestOrder(layoutId: string, shapes: readonly (Shape | null)[], frameWidth: number, frameHeight: number): LayoutSuggestion | null {
  const layout = layoutById(layoutId)
  if (!layout || layout.count !== shapes.length) return null
  const rects = cellRects(layout, frameWidth, frameHeight, false)
  const area = frameWidth * frameHeight || 1
  let best: LayoutSuggestion | null = null
  for (const order of permutations(layout.count)) {
    const loss = order.reduce((sum, shapeIndex, cellIndex) => sum + cellLoss(shapes[shapeIndex] ?? null, rects[cellIndex]!), 0) / area
    if (!best || loss < best.loss - 1e-9) best = { layoutId: layout.id, order, loss }
  }
  return best
}

/**
 * La distribución (de ese número de vídeos) que mejor encaja con la forma de los vídeos, y qué vídeo va en cada
 * hueco: la que menos imagen deja fuera de sus huecos con «Llenar». En empate, la primera del catálogo y los vídeos
 * en su orden. Lo que no tiene tamaño conocido (null) no cuenta.
 */
export function suggestLayout(count: number, shapes: readonly (Shape | null)[], frameWidth: number, frameHeight: number): LayoutSuggestion | null {
  if (shapes.length !== count) return null
  let best: LayoutSuggestion | null = null
  for (const layout of layoutsFor(count)) {
    const s = bestOrder(layout.id, shapes, frameWidth, frameHeight)
    if (s && (!best || s.loss < best.loss - 1e-9)) best = s
  }
  return best
}

// ---------------------------------------------------------------------------
// Migración de la versión 7 (el elemento collage) a efectos con forma propia

/** Lo que valía una ventana de su vídeo «quieto» en la 7: si ya no queda más que esto, el hueco había acabado. */
const LEGACY_LAST_FRAME_MS = 40
/** Lo mínimo de vídeo para que un hueco migrado sea un elemento (como MIN_SEGMENT_MS de project.ts). */
const LEGACY_MIN_SEGMENT_MS = 50

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function finite(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback
}

/** Un hueco de un collage de la 7, leído en valores válidos (solo los que tienen fichero). */
interface LegacyCell {
  index: number
  path: string
  durationMs: number
  still: boolean
  hasAudio: boolean
  startMs: number
  whole: boolean
  offsetX: number
  offsetY: number
  muted: boolean
  volume: number
}

function legacyCells(raw: unknown, count: number): LegacyCell[] | null {
  if (!Array.isArray(raw) || raw.length !== count) return null
  const out: LegacyCell[] = []
  raw.forEach((c, index) => {
    const r = isObject(c) ? c : {}
    const s = r.source
    if (!isObject(s) || typeof s.path !== 'string' || s.path === '') return
    const still = s.still === true
    const durationMs = still ? 0 : Math.round(finite(s.durationMs, 0))
    if (!still && durationMs <= 0) return
    const clamp = (v: unknown) => Math.min(1, Math.max(-1, finite(v, 0)))
    out.push({
      index,
      path: s.path,
      durationMs,
      still,
      hasAudio: !still && s.hasAudio === true,
      startMs: still ? 0 : Math.max(0, Math.round(finite(r.startMs, 0))),
      whole: r.fit === 'whole',
      offsetX: clamp(r.offsetX),
      offsetY: clamp(r.offsetY),
      muted: r.muted === true,
      volume: Math.min(1.5, Math.max(0, finite(r.volume, 1))),
    })
  })
  return out
}

/** El recuadro de un hueco dentro del collage puesto en `box` (centro y tamaño del collage entero en el marco). */
function composeBox(collageBox: EffectBox, cell: CellPiece): EffectBox {
  const s = collageBox.scale
  return { x: collageBox.x + (cell.box.x - 0.5) * s, y: collageBox.y + (cell.box.y - 0.5) * s, scale: s }
}

function rawBox(v: unknown): EffectBox {
  const b = isObject(v) ? v : {}
  return { x: finite(b.x, 0.5), y: finite(b.y, 0.5), scale: finite(b.scale, 1) }
}

/**
 * Un elemento collage de la versión 7 (tal cual se leyó del JSON) convertido en un elemento de efecto por hueco con
 * fichero, en el formato de la versión 8 (sin normalizar: lo normaliza la lectura de las pistas). Cada uno con el
 * mismo anclaje, por dónde iba su vídeo (su comienzo + por dónde iba el collage), lo que dura (no más que lo que le
 * queda a su vídeo ni que el collage), las suaves y la transparencia del collage, y su sitio, tamaño y forma: los del
 * hueco dentro del recuadro del collage, también en cada marca. «Entero» → `contain`; el encuadre del hueco → `pan`;
 * silenciado → volumen 0. Un hueco vacío no da nada; uno cuyo vídeo ya había acabado, tampoco. `frameAspect` es el
 * ancho entre el alto del marco. Lo que no se entiende da [] (se pierde el collage, nunca el proyecto).
 */
export function migrateCollageItem(raw: Record<string, unknown>, frameAspect: number): Record<string, unknown>[] {
  if (typeof raw.id !== 'string' || raw.id === '') return []
  const c = raw.collage
  if (!isObject(c) || typeof c.layoutId !== 'string') return []
  const layout = layoutById(c.layoutId)
  if (!layout) return []
  const cells = legacyCells(c.cells, layout.count)
  if (!cells) return []
  const W = 1000 * frameAspect
  const Hh = 1000
  const pieces = cellPieces(layout, W, Hh, c.gap !== 'none')
  const phaseMs = Math.max(0, Math.round(finite(raw.phaseMs, 0)))
  const duration = raw.durationMs === null ? null : Math.round(finite(raw.durationMs, NaN))
  const collageMs = duration !== null && Number.isFinite(duration) ? Math.max(LEGACY_MIN_SEGMENT_MS, duration) : null
  const look = isObject(raw.look) ? raw.look : {}
  const collageBox = rawBox(look.box)
  const keyframes = Array.isArray(look.keyframes) ? look.keyframes.filter(isObject) : []
  const out: Record<string, unknown>[] = []
  for (const cell of cells) {
    const piece = pieces[cell.index]!
    const common = {
      id: `${raw.id}-${cell.index + 1}`,
      source: { type: 'file', path: cell.path },
      name: baseName(cell.path).replace(/\.[^.]+$/, ''),
      anchor: raw.anchor,
      fadeInMs: raw.fadeInMs,
      fadeOutMs: raw.fadeOutMs,
      fadeInEasing: raw.fadeInEasing,
      fadeOutEasing: raw.fadeOutEasing,
      volume: cell.muted ? 0 : cell.volume,
      look: {
        mix: 'normal',
        opacity: look.opacity,
        fit: cell.whole ? 'contain' : 'cover',
        rounded: false,
        box: composeBox(collageBox, piece),
        keyframes: keyframes.map((k) => ({ atMs: k.atMs, easing: k.easing, box: composeBox(rawBox(k.box), piece) })),
        shape: { ...piece.shape, panX: cell.whole ? 0 : cell.offsetX, panY: cell.whole ? 0 : cell.offsetY },
      },
    }
    if (cell.still) {
      out.push({ ...common, still: true, sourceDurationMs: 0, hasAudio: false, durationMs: collageMs, repeat: false })
      continue
    }
    const inMs = cell.startMs + phaseMs
    const outMs = collageMs === null ? cell.durationMs : Math.min(cell.durationMs, inMs + collageMs)
    if (inMs >= cell.durationMs - LEGACY_LAST_FRAME_MS || outMs - inMs < LEGACY_MIN_SEGMENT_MS) continue
    out.push({ ...common, still: false, sourceDurationMs: cell.durationMs, hasAudio: cell.hasAudio, inMs, outMs, repeat: false, durationMs: null, phaseMs: 0 })
  }
  return out
}
