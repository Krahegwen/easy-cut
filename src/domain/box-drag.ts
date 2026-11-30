// «Tamaño y sitio» en la pantalla: mover un efecto y cambiarle el tamaño tirando de una esquina, con imanes.
// Puro: trabaja en píxeles del marco (el de la vista previa) y devuelve el tamaño y sitio del modelo
// (`box = { x, y, scale }`: centro relativo al marco y tamaño; el recuadro a tamaño 1 mide `size1`).
//
// - Al tirar de una esquina, la contraria se queda quieta: el centro se recalcula. La proporción no cambia (el
//   tamaño sale de proyectar la esquina arrastrada sobre la diagonal del recuadro). Los límites de siempre
//   (tamaño entre MIN_EFFECT_SCALE y MAX_EFFECT_SCALE, centro dentro del marco) cortan el tamaño, nunca mueven
//   la esquina contraria.
// - Imanes: el centro y los bordes del marco y los bordes y el centro de lo demás que se ve. Al mover, cuenta lo
//   más cercano por eje (borde izquierdo, centro o borde derecho del que se mueve); al cambiar el tamaño, los dos
//   bordes que se mueven (el que quede más cerca manda, porque la proporción no cambia). Las guías son las
//   líneas con las que coincide el resultado.

import type { EffectRect } from './layout'
import { MAX_EFFECT_SCALE, MIN_EFFECT_SCALE, type EffectBox } from './project'

export type BoxCorner = 'tl' | 'tr' | 'bl' | 'br'

export interface BoxSize {
  width: number
  height: number
}

/** Líneas a las que se pega (px del marco): verticales (`xs`) y horizontales (`ys`). */
export interface BoxSnapLines {
  xs: number[]
  ys: number[]
}

export interface BoxSnap {
  lines: BoxSnapLines
  /** Distancia del imán, en píxeles del marco. */
  threshold: number
}

export interface BoxDragResult {
  box: EffectBox
  /** Las guías que dibujar (px del marco): líneas con las que coincide lo que se mueve. */
  guides: BoxSnapLines
}

/** Distancia del imán en píxeles de pantalla. */
export const BOX_SNAP_PX = 7

/** A menos de esto (px) una línea cuenta como coincidente para dibujar su guía. */
const GUIDE_EPSILON = 0.5

const NO_GUIDES: BoxSnapLines = { xs: [], ys: [] }

/** Líneas del imán: centro y bordes del marco, y bordes y centro de cada uno de `others` (px del marco). */
export function boxSnapLines(frame: BoxSize, others: readonly EffectRect[]): BoxSnapLines {
  const xs = new Set<number>([0, frame.width / 2, frame.width])
  const ys = new Set<number>([0, frame.height / 2, frame.height])
  for (const r of others) {
    xs.add(r.left)
    xs.add(r.left + r.width / 2)
    xs.add(r.left + r.width)
    ys.add(r.top)
    ys.add(r.top + r.height / 2)
    ys.add(r.top + r.height)
  }
  const sorted = (s: Set<number>) => [...s].filter(Number.isFinite).sort((a, b) => a - b)
  return { xs: sorted(xs), ys: sorted(ys) }
}

/** La línea más cercana a alguno de `edges` (a menos de `threshold`): cuál y desde qué borde (su índice). */
function nearest(edges: readonly number[], lines: readonly number[], threshold: number): { line: number; edge: number; dist: number } | null {
  let best: { line: number; edge: number; dist: number } | null = null
  edges.forEach((e, i) => {
    for (const l of lines) {
      const dist = Math.abs(l - e)
      if (dist <= threshold && (best === null || dist < best.dist)) best = { line: l, edge: i, dist }
    }
  })
  return best
}

function matching(edges: readonly number[], lines: readonly number[]): number[] {
  return lines.filter((l) => edges.some((e) => Math.abs(l - e) <= GUIDE_EPSILON))
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/**
 * Mover: el centro va con el puntero (dx/dy px) y, con `snap`, se pega por eje a la línea más cercana con su borde
 * izquierdo / de arriba, su centro o su borde derecho / de abajo. El centro no sale del marco.
 */
export function dragMoveBox(box: EffectBox, size1: BoxSize, frame: BoxSize, dx: number, dy: number, snap: BoxSnap | null): BoxDragResult {
  const W = Math.max(1, frame.width)
  const H = Math.max(1, frame.height)
  const w = size1.width * box.scale
  const h = size1.height * box.scale
  let cx = box.x * W + dx
  let cy = box.y * H + dy
  if (snap) {
    const rel = [-w / 2, 0, w / 2]
    const relY = [-h / 2, 0, h / 2]
    const nx = nearest(rel.map((r) => cx + r), snap.lines.xs, snap.threshold)
    // El centro sale de la línea misma (sin sumar desplazamientos): así, pegado al centro, queda exacto.
    if (nx) cx = nx.line - rel[nx.edge]!
    const ny = nearest(relY.map((r) => cy + r), snap.lines.ys, snap.threshold)
    if (ny) cy = ny.line - relY[ny.edge]!
  }
  cx = clamp(cx, 0, W)
  cy = clamp(cy, 0, H)
  const next = { ...box, x: cx / W, y: cy / H }
  if (!snap) return { box: next, guides: NO_GUIDES }
  return {
    box: next,
    guides: { xs: matching([cx - w / 2, cx, cx + w / 2], snap.lines.xs), ys: matching([cy - h / 2, cy, cy + h / 2], snap.lines.ys) },
  }
}

/** Hacia dónde crece cada esquina: −1 a la izquierda / arriba, +1 a la derecha / abajo. */
function cornerSigns(corner: BoxCorner): { sx: -1 | 1; sy: -1 | 1 } {
  return { sx: corner === 'tl' || corner === 'bl' ? -1 : 1, sy: corner === 'tl' || corner === 'tr' ? -1 : 1 }
}

/**
 * Cambiar el tamaño tirando de la esquina `corner` dx/dy px: la esquina contraria se queda quieta y la proporción
 * no cambia. Con `snap`, el borde vertical o el horizontal que se mueven (el que quede más cerca de una línea) se
 * pegan. Si un límite (tamaño o centro dentro del marco) corta el arrastre, el tamaño se queda en el límite y la
 * esquina contraria sigue quieta.
 */
export function dragResizeBox(
  box: EffectBox,
  size1: BoxSize,
  frame: BoxSize,
  corner: BoxCorner,
  dx: number,
  dy: number,
  snap: BoxSnap | null,
): BoxDragResult {
  const W = Math.max(1, frame.width)
  const H = Math.max(1, frame.height)
  const w1 = size1.width
  const h1 = size1.height
  if (!(w1 > 0) || !(h1 > 0)) return { box, guides: NO_GUIDES }
  const { sx, sy } = cornerSigns(corner)
  const s0 = box.scale
  // La esquina contraria (fija) y la que se arrastra, ya movida.
  const ax = box.x * W - (sx * w1 * s0) / 2
  const ay = box.y * H - (sy * h1 * s0) / 2
  const px = box.x * W + (sx * w1 * s0) / 2 + dx
  const py = box.y * H + (sy * h1 * s0) / 2 + dy
  // Lo que cabe: tamaño entre los límites y el centro (a medio camino de la esquina fija) dentro del marco.
  const [lo, hi] = scaleRange(ax, sx, w1, W, ay, sy, h1, H, s0)
  // La esquina arrastrada, proyectada sobre la diagonal (así la proporción no cambia).
  let s = clamp(((px - ax) * sx * w1 + (py - ay) * sy * h1) / (w1 * w1 + h1 * h1), lo, hi)
  if (snap) {
    const byX = nearest([ax + sx * w1 * s], snap.lines.xs, snap.threshold)
    const byY = nearest([ay + sy * h1 * s], snap.lines.ys, snap.threshold)
    const options = [
      byX && { s: ((byX.line - ax) * sx) / w1, dist: byX.dist },
      byY && { s: ((byY.line - ay) * sy) / h1, dist: byY.dist },
    ]
      .filter((o): o is { s: number; dist: number } => !!o && o.s >= lo - 1e-9 && o.s <= hi + 1e-9)
      .sort((a, b) => a.dist - b.dist)
    if (options.length > 0) s = clamp(options[0]!.s, lo, hi)
  }
  const next: EffectBox = { x: clamp((ax + (sx * w1 * s) / 2) / W, 0, 1), y: clamp((ay + (sy * h1 * s) / 2) / H, 0, 1), scale: s }
  if (!snap) return { box: next, guides: NO_GUIDES }
  return { box: next, guides: { xs: matching([ax + sx * w1 * s], snap.lines.xs), ys: matching([ay + sy * h1 * s], snap.lines.ys) } }
}

/** Los tamaños que caben con la esquina fija en (ax, ay): límites de tamaño y centro dentro del marco. */
function scaleRange(ax: number, sx: number, w1: number, W: number, ay: number, sy: number, h1: number, H: number, current: number): [number, number] {
  // Centro = a + signo · lado · s / 2, entre 0 y el lado del marco: un intervalo de s por eje.
  const axis = (a: number, sign: number, side: number, frame: number): [number, number] => {
    const b1 = ((0 - a) * 2 * sign) / side
    const b2 = ((frame - a) * 2 * sign) / side
    return [Math.min(b1, b2), Math.max(b1, b2)]
  }
  const [xLo, xHi] = axis(ax, sx, w1, W)
  const [yLo, yHi] = axis(ay, sy, h1, H)
  const lo = Math.max(MIN_EFFECT_SCALE, xLo, yLo)
  const hi = Math.min(MAX_EFFECT_SCALE, xHi, yHi)
  // El tamaño de ahora siempre cabe (por si el redondeo dice otra cosa).
  return lo <= hi ? [Math.min(lo, current), Math.max(hi, current)] : [current, current]
}
