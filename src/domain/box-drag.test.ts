import { describe, expect, it } from 'vitest'
import { boxSnapLines, dragMoveBox, dragResizeBox, type BoxCorner } from './box-drag'
import { MAX_EFFECT_SCALE, MIN_EFFECT_SCALE, type EffectBox } from './project'

// Marco de 1000 × 500 px y un efecto que a tamaño 1 mide 400 × 200.
const frame = { width: 1000, height: 500 }
const size1 = { width: 400, height: 200 }

function corners(box: EffectBox) {
  const w = size1.width * box.scale
  const h = size1.height * box.scale
  const cx = box.x * frame.width
  const cy = box.y * frame.height
  return {
    tl: { x: cx - w / 2, y: cy - h / 2 },
    tr: { x: cx + w / 2, y: cy - h / 2 },
    bl: { x: cx - w / 2, y: cy + h / 2 },
    br: { x: cx + w / 2, y: cy + h / 2 },
  }
}

const opposite: Record<BoxCorner, BoxCorner> = { tl: 'br', tr: 'bl', bl: 'tr', br: 'tl' }

describe('dragResizeBox: la esquina contraria se queda quieta', () => {
  const box: EffectBox = { x: 0.5, y: 0.5, scale: 1 }
  for (const corner of ['tl', 'tr', 'bl', 'br'] as const) {
    it(`tirando de ${corner}`, () => {
      // Hacia dentro 40 px en los dos ejes.
      const sx = corner === 'tl' || corner === 'bl' ? 1 : -1
      const sy = corner === 'tl' || corner === 'tr' ? 1 : -1
      const { box: next } = dragResizeBox(box, size1, frame, corner, 40 * sx, 20 * sy, null)
      expect(next.scale).toBeCloseTo(0.9, 6)
      const before = corners(box)[opposite[corner]]
      const after = corners(next)[opposite[corner]]
      expect(after.x).toBeCloseTo(before.x, 6)
      expect(after.y).toBeCloseTo(before.y, 6)
    })
  }

  it('mantiene la proporción aunque el puntero no vaya por la diagonal', () => {
    const { box: next } = dragResizeBox(box, size1, frame, 'br', 100, 0, null)
    // Proyección de (100, 0) sobre la diagonal (400, 200): 100·400 / (400² + 200²) = 0,2.
    expect(next.scale).toBeCloseTo(1.2, 6)
    expect(corners(next).tl.x).toBeCloseTo(corners(box).tl.x, 6)
    expect(corners(next).tl.y).toBeCloseTo(corners(box).tl.y, 6)
  })

  it('no baja del tamaño mínimo ni pasa del máximo, y la esquina contraria sigue quieta', () => {
    const small = dragResizeBox(box, size1, frame, 'br', -5000, -5000, null).box
    expect(small.scale).toBe(MIN_EFFECT_SCALE)
    expect(corners(small).tl.x).toBeCloseTo(corners(box).tl.x, 6)
    const start: EffectBox = { x: 0.1, y: 0.1, scale: 0.2 }
    const big = dragResizeBox(start, size1, frame, 'br', 50_000, 50_000, null).box
    expect(big.scale).toBeLessThanOrEqual(MAX_EFFECT_SCALE)
    expect(corners(big).tl.x).toBeCloseTo(corners(start).tl.x, 6)
    expect(corners(big).tl.y).toBeCloseTo(corners(start).tl.y, 6)
  })

  it('el centro no sale del marco: el tamaño se queda en el límite, la esquina contraria quieta', () => {
    // Esquina fija arriba a la izquierda en (880, 390): crecer hacia abajo a la derecha sacaría el centro.
    const start: EffectBox = { x: 0.92, y: 0.82, scale: 0.2 }
    const before = corners(start).tl
    const { box: next } = dragResizeBox(start, size1, frame, 'br', 2000, 1000, null)
    expect(next.x).toBeLessThanOrEqual(1)
    expect(next.y).toBeLessThanOrEqual(1)
    // Lo que corta es el centro en el borde derecho: (1000 − 880) · 2 / 400 = 0,6.
    expect(next.x).toBeCloseTo(1, 6)
    expect(next.scale).toBeCloseTo(0.6, 6)
    expect(corners(next).tl.x).toBeCloseTo(before.x, 6)
    expect(corners(next).tl.y).toBeCloseTo(before.y, 6)
  })

  it('con la esquina contraria fuera del marco, encoger tampoco saca el centro', () => {
    // Centro en x 0,05 con 400 px de ancho: la esquina de la izquierda queda en −150.
    const start: EffectBox = { x: 0.05, y: 0.5, scale: 1 }
    const { box: next } = dragResizeBox(start, size1, frame, 'tr', -1000, 1000, null)
    expect(next.x).toBeGreaterThanOrEqual(0)
    expect(corners(next).bl.x).toBeCloseTo(corners(start).bl.x, 6)
    expect(corners(next).bl.y).toBeCloseTo(corners(start).bl.y, 6)
  })
})

describe('boxSnapLines', () => {
  it('el marco y los bordes y el centro de lo demás', () => {
    const lines = boxSnapLines(frame, [{ left: 100, top: 50, width: 200, height: 100 }])
    expect(lines.xs).toEqual([0, 100, 200, 300, 500, 1000])
    expect(lines.ys).toEqual([0, 50, 100, 150, 250, 500])
  })
})

describe('dragMoveBox con imanes', () => {
  const snap = { lines: boxSnapLines(frame, []), threshold: 7 }
  const box: EffectBox = { x: 0.3, y: 0.3, scale: 0.5 } // 200 × 100, centro en (300, 150)

  it('cerca del centro queda exactamente centrado, con las dos guías', () => {
    const r = dragMoveBox(box, size1, frame, 196, 104, snap)
    expect(r.box.x).toBe(0.5)
    expect(r.box.y).toBe(0.5)
    expect(r.guides).toEqual({ xs: [500], ys: [250] })
  })

  it('pega el borde al del marco (también las esquinas)', () => {
    // Borde izquierdo en 300 − 100 − 195 = 5 → 0; borde de arriba en 150 − 50 − 96 = 4 → 0.
    const r = dragMoveBox(box, size1, frame, -195, -96, snap)
    expect(r.box.x * frame.width).toBeCloseTo(100, 9)
    expect(r.box.y * frame.height).toBeCloseTo(50, 9)
    expect(r.guides).toEqual({ xs: [0], ys: [0] })
  })

  it('lejos de todo, ni se pega ni hay guías', () => {
    const r = dragMoveBox(box, size1, frame, 20, 20, snap)
    expect(r.box.x * frame.width).toBeCloseTo(320, 9)
    expect(r.guides).toEqual({ xs: [], ys: [] })
  })

  it('sin imán (Alt), va con el puntero', () => {
    const r = dragMoveBox(box, size1, frame, 196, 104, null)
    expect(r.box.x * frame.width).toBeCloseTo(496, 9)
    expect(r.box.y * frame.height).toBeCloseTo(254, 9)
    expect(r.guides).toEqual({ xs: [], ys: [] })
  })

  it('se pega a los bordes y al centro de otro efecto, al más cercano por eje', () => {
    const lines = boxSnapLines(frame, [{ left: 600, top: 300, width: 200, height: 100 }])
    // Borde izquierdo (200 + 403 = 603) cerca del 600 del otro; arriba (100 + 198 = 298) cerca de su 300.
    const r = dragMoveBox(box, size1, frame, 403, 198, { lines, threshold: 7 })
    expect(r.box.x * frame.width).toBeCloseTo(700, 9)
    expect(r.box.y * frame.height).toBeCloseTo(350, 9)
    // Coincide entero con el otro: sus tres líneas por eje.
    expect(r.guides).toEqual({ xs: [600, 700, 800], ys: [300, 350, 400] })
  })

  it('el centro no sale del marco aunque el imán quiera', () => {
    const r = dragMoveBox(box, size1, frame, 5000, 0, snap)
    expect(r.box.x).toBe(1)
  })
})

describe('dragResizeBox con imanes', () => {
  const snap = { lines: boxSnapLines(frame, []), threshold: 7 }

  it('pega el borde que se mueve y mantiene la proporción y la esquina contraria', () => {
    // 200 × 100 con la esquina de arriba a la izquierda en (100, 100); el borde derecho cerca del centro (500).
    const box: EffectBox = { x: 0.2, y: 0.3, scale: 0.5 }
    const r = dragResizeBox(box, size1, frame, 'br', 195, 97.5, snap)
    const c = corners(r.box)
    expect(c.br.x).toBeCloseTo(500, 9)
    expect(c.tl.x).toBeCloseTo(100, 9)
    expect(c.tl.y).toBeCloseTo(100, 9)
    expect(r.box.scale).toBeCloseTo(1, 9)
    expect(r.guides.xs).toEqual([500])
  })

  it('manda el eje que queda más cerca', () => {
    const box: EffectBox = { x: 0.2, y: 0.3, scale: 0.5 }
    // Esquina a (494, 297): x a 6 px del 500, y a 3 px del 300 (no es una línea) … el 250 queda lejos: manda x.
    const r = dragResizeBox(box, size1, frame, 'br', 194, 97, snap)
    expect(corners(r.box).br.x).toBeCloseTo(500, 9)
    expect(r.guides.ys).toEqual([])
  })

  it('sin imán, el tamaño que sale del puntero', () => {
    const box: EffectBox = { x: 0.2, y: 0.3, scale: 0.5 }
    const r = dragResizeBox(box, size1, frame, 'br', 195, 97.5, null)
    expect(corners(r.box).br.x).toBeCloseTo(495, 9)
    expect(r.guides).toEqual({ xs: [], ys: [] })
  })

  it('un imán que pide un tamaño fuera de los límites no se usa', () => {
    // Esquina fija en (0, 0): a tamaño máximo (3) el borde derecho llega a 1200; el de otro en 1205 pediría más.
    const box: EffectBox = { x: 0.1, y: 0.1, scale: 0.5 }
    const lines = boxSnapLines(frame, [{ left: 1205, top: 600, width: 100, height: 100 }])
    const r = dragResizeBox(box, size1, frame, 'br', 3000, 1500, { lines, threshold: 7 })
    expect(r.box.scale).toBe(MAX_EFFECT_SCALE)
    expect(corners(r.box).tl.x).toBeCloseTo(0, 9)
    expect(r.guides.xs).toEqual([])
  })
})
