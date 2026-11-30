import { describe, expect, it } from 'vitest'
import {
  bestOrder,
  cellPieces,
  cellRects,
  COLLAGE_LAYOUTS,
  gapPixels,
  layoutById,
  layoutHasChoice,
  layoutsFor,
  migrateCollageItem,
  suggestLayout,
  type CellRect,
} from './collage'
import { effectRect, fullFrameBox, shapeContent } from './layout'
import { addClip, createClip, createProject, normalizeShape, parseProject, PROJECT_VERSION, serializeProject, usedMediaPaths, type Project } from './project'
import { fakeMedia } from './test-helpers'
import { collagePieces, createItem, insertInNewEffectTracks, needsEffectProxy, resolveTracks } from './tracks'

function overlap(a: CellRect, b: CellRect): boolean {
  return a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height
}

describe('plantillas', () => {
  it('de 2 a 4 huecos; con 4, solo los cuatro cuadrantes', () => {
    expect(layoutsFor(2).map((l) => l.id)).toEqual(['side-by-side', 'stacked'])
    expect(layoutsFor(3)).toHaveLength(6)
    expect(layoutsFor(4).map((l) => l.id)).toEqual(['quadrants'])
    expect(layoutHasChoice(2)).toBe(true)
    expect(layoutHasChoice(4)).toBe(false)
    expect(layoutsFor(5)).toEqual([])
  })

  it('sin rendija, cada plantilla cubre el marco entero sin solapes', () => {
    for (const layout of COLLAGE_LAYOUTS) {
      expect(layout.cells).toHaveLength(layout.count)
      const rects = cellRects(layout, 1920, 1080, false)
      const area = rects.reduce((a, r) => a + r.width * r.height, 0)
      expect(area, layout.id).toBeCloseTo(1920 * 1080, 3)
      for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) expect(overlap(rects[i]!, rects[j]!), `${layout.id} ${i}-${j}`).toBe(false)
    }
  })

  it('con la rendija fina de serie: solo entre huecos, los bordes del marco llenos', () => {
    expect(gapPixels(true, 1920, 1080)).toBeCloseTo(8.64)
    expect(gapPixels(false, 1920, 1080)).toBe(0)
    for (const layout of COLLAGE_LAYOUTS) {
      const rects = cellRects(layout, 1920, 1080)
      expect(Math.min(...rects.map((r) => r.left))).toBe(0)
      expect(Math.min(...rects.map((r) => r.top))).toBe(0)
      expect(Math.max(...rects.map((r) => r.left + r.width))).toBeCloseTo(1920)
      expect(Math.max(...rects.map((r) => r.top + r.height))).toBeCloseTo(1080)
      for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) expect(overlap(rects[i]!, rects[j]!)).toBe(false)
    }
    const [a, b] = cellRects(layoutById('side-by-side')!, 1920, 1080)
    expect(b!.left - (a!.left + a!.width)).toBeCloseTo(8.64)
  })

  it('el recuadro de cada hueco: centro y forma relativos al marco, a tamaño 1', () => {
    const [left, right] = cellPieces(layoutById('side-by-side')!, 1920, 1080)
    expect(left!.box.scale).toBe(1)
    expect(left!.shape.height).toBe(1)
    expect(left!.shape.width).toBeCloseTo((960 - 4.32) / 1920)
    expect(left!.box.x).toBeCloseTo(left!.shape.width / 2)
    expect(right!.box.x).toBeCloseTo(1 - right!.shape.width / 2)
    // Como recuadro de un efecto, cae justo en su hueco.
    const r = effectRect({ box: right!.box, fit: 'cover', shape: { ...right!.shape, panX: 0, panY: 0 } }, 1080, 1920, 1920, 1080)
    const rect = cellRects(layoutById('side-by-side')!, 1920, 1080)[1]!
    expect(r.left).toBeCloseTo(rect.left)
    expect(r.width).toBeCloseTo(rect.width)
    expect(r.top).toBeCloseTo(0)
    expect(r.height).toBeCloseTo(1080)
  })
})

describe('sugerir la distribución', () => {
  it('un vertical va al hueco alto', () => {
    const s = suggestLayout(3, [{ width: 1920, height: 1080 }, { width: 1080, height: 1920 }, { width: 1920, height: 1080 }], 1920, 1080)!
    expect(['big-left', 'big-right']).toContain(s.layoutId)
    const tall = layoutById(s.layoutId)!.cells.findIndex((c) => c.h === 1)
    expect(s.order[tall]).toBe(1)
  })

  it('en un marco vertical, dos horizontales van uno encima del otro; en uno horizontal, dos verticales al lado', () => {
    expect(suggestLayout(2, [{ width: 1920, height: 1080 }, { width: 1280, height: 720 }], 1080, 1920)).toMatchObject({ layoutId: 'stacked', order: [0, 1] })
    expect(suggestLayout(2, [{ width: 1080, height: 1920 }, { width: 1080, height: 1920 }], 1920, 1080)!.layoutId).toBe('side-by-side')
  })

  it('sin tamaños conocidos, la primera del catálogo y en su orden', () => {
    expect(suggestLayout(3, [null, null, null], 1920, 1080)).toMatchObject({ layoutId: 'three-columns', order: [0, 1, 2] })
    expect(suggestLayout(4, [null, null, null, null], 1920, 1080)!.layoutId).toBe('quadrants')
    expect(suggestLayout(3, [null, null], 1920, 1080)).toBeNull()
  })

  it('en otra distribución elegida a mano, el reparto que menos recorta', () => {
    const shapes = [{ width: 1920, height: 1080 }, { width: 1920, height: 1080 }, { width: 1080, height: 1920 }]
    // «Uno grande arriba»: el vertical no va al de arriba (que es muy ancho).
    const o = bestOrder('big-top', shapes, 1920, 1080)!
    expect(o.order[0]).not.toBe(2)
    expect(bestOrder('quadrants', shapes, 1920, 1080)).toBeNull()
  })
})

describe('forma propia de un efecto', () => {
  it('el recuadro mide lo que dice la forma, sea cual sea el fichero, y la escala lo multiplica', () => {
    const shape = { width: 0.5, height: 1, panX: 0, panY: 0 }
    expect(effectRect({ box: { x: 0.25, y: 0.5, scale: 1 }, fit: 'cover', shape }, 1080, 1920, 1920, 1080)).toEqual({ left: 0, top: 0, width: 960, height: 1080 })
    expect(effectRect({ box: { x: 0.5, y: 0.5, scale: 0.5 }, fit: 'contain', shape }, 400, 400, 1920, 1080, true)).toEqual({ left: 720, top: 270, width: 480, height: 540 })
    // Sin forma, como siempre.
    expect(effectRect({ box: { x: 0.5, y: 0.5, scale: 1 }, fit: 'contain', shape: null }, 960, 1080, 1920, 1080)).toEqual({ left: 480, top: 0, width: 960, height: 1080 })
  })

  it('el fichero dentro: cover lo cubre con su encuadre; contain cabe entero y centrado', () => {
    const c = shapeContent('cover', { panX: 0, panY: 0 }, 1920, 1080, 960, 1080, true)
    expect(c).toEqual({ left: -480, top: 0, width: 1920, height: 1080 })
    expect(shapeContent('cover', { panX: -1, panY: 0 }, 1920, 1080, 960, 1080, true).left).toBe(0)
    expect(shapeContent('cover', { panX: 1, panY: 0 }, 1920, 1080, 960, 1080, true).left).toBe(-960)
    const w = shapeContent('contain', { panX: 1, panY: 1 }, 1920, 1080, 960, 1080, true)
    expect(w).toEqual({ left: 0, top: 270, width: 960, height: 540 })
  })

  it('«Pantalla completa» con forma: centrado y lo justo para cubrir el marco (con el tope de tamaño)', () => {
    expect(fullFrameBox(null)).toEqual({ x: 0.5, y: 0.5, scale: 1 })
    expect(fullFrameBox({ width: 0.5, height: 1 })).toEqual({ x: 0.5, y: 0.5, scale: 2 })
    expect(fullFrameBox({ width: 0.5, height: 0.4 })).toEqual({ x: 0.5, y: 0.5, scale: 2.5 })
    // Una columna de un tercio con rendija pide algo más de 3: se queda en 3.
    expect(fullFrameBox({ width: 0.33, height: 1 }).scale).toBe(3)
    const r = effectRect({ box: fullFrameBox({ width: 0.5, height: 0.4 }), fit: 'cover', shape: { width: 0.5, height: 0.4, panX: 0, panY: 0 } }, 0, 0, 1920, 1080)
    expect(r.left).toBeLessThanOrEqual(0)
    expect(r.top).toBeLessThanOrEqual(0)
    expect(r.left + r.width).toBeGreaterThanOrEqual(1920)
    expect(r.top + r.height).toBeGreaterThanOrEqual(1080)
  })

  it('al leerla: valores válidos o ninguna', () => {
    expect(normalizeShape(null)).toBeNull()
    expect(normalizeShape({ width: 0, height: 1 })).toBeNull()
    expect(normalizeShape({ width: 2, height: 0.001, panX: 5 })).toEqual({ width: 1, height: 0.02, panX: 1, panY: 0 })
  })

  it('la copia pequeña: vídeos de más de 1080p, HEVC o más de 30 fps', () => {
    expect(needsEffectProxy(fakeMedia({ path: 'a' }))).toBe(false)
    expect(needsEffectProxy(fakeMedia({ path: 'a', width: 3840, height: 2160 }))).toBe(true)
    expect(needsEffectProxy(fakeMedia({ path: 'a', videoCodec: 'hevc' }))).toBe(true)
    expect(needsEffectProxy(fakeMedia({ path: 'a', fps: 60 }))).toBe(true)
    expect(needsEffectProxy(fakeMedia({ path: 'a', fps: 60, isStill: true }))).toBe(false)
  })
})

describe('la guía: cada vídeo en una pista de efectos nueva', () => {
  const base = fakeMedia({ path: 'C:\\v\\base.mp4', durationMs: 12_000 })
  const piece = (id: string, path: string, durationMs: number) =>
    createItem({ id, kind: 'effect', source: { type: 'file', path }, name: id, sourceDurationMs: durationMs, hasAudio: true, defaults: { volume: 1 } })

  it('todos en la línea, la primera encima, sin tocar las pistas que había', () => {
    let p: Project = addClip(createProject(), createClip(base, 'a'))
    p = { ...p, tracks: [{ id: 'old', kind: 'effect', name: 'Efectos', muted: false, hidden: false, items: [] }] }
    const res = insertInNewEffectTracks(
      p,
      [
        { item: piece('i1', 'C:\\c\\1.mp4', 3000), trackId: 't1', trackName: 'Collage, vídeo 1' },
        { item: piece('i2', 'C:\\c\\2.mp4', 5000), trackId: 't2', trackName: 'Collage, vídeo 2' },
      ],
      2000,
    )
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.project.tracks.map((t) => t.id)).toEqual(['t1', 't2', 'old'])
    const r = resolveTracks(res.project)
    expect(r.map((x) => [x.item.id, x.startMs, x.endMs])).toEqual([
      ['i1', 2000, 5000],
      ['i2', 2000, 7000],
    ])
  })

  it('con el vídeo vacío, no', () => {
    expect(insertInNewEffectTracks(createProject(), [{ item: piece('i', 'x', 1000), trackId: 't', trackName: 'x' }], 0)).toEqual({ ok: false, reason: 'empty-video' })
  })

  it('collagePieces: cada fichero en su hueco, llenándolo, con nombre de pista sin repetir', () => {
    const files = [fakeMedia({ path: 'C:\\c\\uno.mp4', durationMs: 3000 }), fakeMedia({ path: 'C:\\c\\foto.png', durationMs: 0, isStill: true, hasAudio: false })]
    let n = 0
    const p = { ...createProject(), tracks: [{ id: 'a', kind: 'effect' as const, name: 'Collage, vídeo 1', muted: false, hidden: false, items: [] }] }
    const pieces = collagePieces(p, 'stacked', files, { width: 1920, height: 1080 }, (prefix) => `${prefix}${++n}`)!
    expect(pieces.map((x) => x.trackName)).toEqual(['Collage, vídeo 1 (2)', 'Collage, vídeo 2'])
    expect(pieces[0]!.item).toMatchObject({ name: 'uno', volume: 1, hasAudio: true, still: false, outMs: 3000 })
    expect(pieces[0]!.item.look).toMatchObject({ mix: 'normal', fit: 'cover', shape: { width: 1, panX: 0, panY: 0 } })
    expect(pieces[0]!.item.look!.box.y).toBeLessThan(0.25)
    expect(pieces[1]!.item).toMatchObject({ still: true, volume: 0, durationMs: 4000 })
    expect(collagePieces(p, 'quadrants', files, { width: 1920, height: 1080 }, () => 'x')).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// Migración 7 → 8

/** Un trozo de 12 s tal cual se guarda (el formato de los trozos no cambia de la 7 a la 8). */
const V7_CLIP = (JSON.parse(serializeProject(addClip(createProject(), createClip(fakeMedia({ path: 'C:\\v\\base.mp4', durationMs: 12_000 }), 'a')))) as { project: { clips: unknown[] } }).project.clips[0]

function v7Collage(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'col',
    source: { type: 'collage' },
    name: 'Collage de 3',
    anchor: { clipId: 'a', offsetMs: 2000 },
    phaseMs: 1000,
    durationMs: 6000,
    volume: 0,
    fadeInMs: 500,
    fadeOutMs: 0,
    fadeInEasing: 'smooth',
    fadeOutEasing: 'linear',
    look: { mix: 'normal', opacity: 0.8, fit: 'cover', box: { x: 0.5, y: 0.5, scale: 1 }, keyframes: [], rounded: false },
    collage: {
      layoutId: 'big-left',
      gap: 'dark',
      cells: [
        { source: { path: 'C:\\c\\alto.mp4', durationMs: 20_000, still: false, hasAudio: true, width: 1080, height: 1920 }, startMs: 500, fit: 'fill', zoom: 1, offsetX: -0.5, offsetY: 0.25, muted: false, volume: 0.7 },
        { source: { path: 'C:\\c\\corto.mp4', durationMs: 900, still: false, hasAudio: true, width: 1920, height: 1080 }, startMs: 0, fit: 'fill', zoom: 1, offsetX: 0, offsetY: 0, muted: false, volume: 1 },
        { source: { path: 'C:\\c\\foto.png', durationMs: 0, still: true, hasAudio: false, width: 800, height: 600 }, startMs: 0, fit: 'whole', zoom: 1, offsetX: 0.3, offsetY: 0, muted: true, volume: 1 },
      ],
    },
    ...over,
  }
}

function v7(items: unknown[], extraTracks: unknown[] = []): Project {
  const json = {
    app: 'easy-cut',
    version: 7,
    project: {
      aspect: '16:9',
      clips: [V7_CLIP],
      targetDurationMs: null,
      mainMuted: false,
      tracks: [
        { id: 'fx-top', kind: 'effect', name: 'Arriba', muted: false, hidden: false, items: [] },
        { id: 'fx', kind: 'effect', name: 'Efectos', muted: false, hidden: false, items },
        ...extraTracks,
      ],
      media: [],
    },
  }
  return parseProject(JSON.stringify(json))
}

describe('migración 7 → 8: cada collage pasa a efectos con su hueco', () => {
  it('una pista nueva por hueco con vídeo, en el sitio de la del collage (que, vacía, se va)', () => {
    const p = v7([v7Collage()])
    expect(p.version).toBe(PROJECT_VERSION)
    expect(PROJECT_VERSION).toBe(8)
    // El corto (0,9 s) ya había acabado (empezaba en 0 y el collage iba por el segundo 1): no da nada.
    expect(p.tracks.map((t) => [t.id, t.name])).toEqual([
      ['fx-top', 'Arriba'],
      ['fx-collage-1', 'Collage, vídeo 1'],
      ['fx-collage-2', 'Collage, vídeo 2'],
    ])
    const [tall, photo] = [p.tracks[1]!.items[0]!, p.tracks[2]!.items[0]!]
    // El vídeo: por donde iba (su comienzo + por dónde iba el collage), lo que dura el collage.
    expect(tall).toMatchObject({
      id: 'col-1',
      source: { type: 'file', path: 'C:\\c\\alto.mp4' },
      name: 'alto',
      anchor: { clipId: 'a', offsetMs: 2000 },
      inMs: 1500,
      outMs: 7500,
      repeat: false,
      volume: 0.7,
      hasAudio: true,
      fadeInMs: 500,
      fadeInEasing: 'smooth',
    })
    expect(tall.look).toMatchObject({ mix: 'normal', opacity: 0.8, fit: 'cover', rounded: false, shape: { panX: -0.5, panY: 0.25, height: 1 } })
    expect(tall.look!.shape!.width).toBeCloseTo((960 - 4.32) / 1920, 4)
    expect(tall.look!.box.x).toBeCloseTo(tall.look!.shape!.width / 2, 4)
    // La foto: «Entero» → contain, sin encuadre; silenciada (sin sonido de todas formas); dura lo del collage.
    expect(photo).toMatchObject({ id: 'col-3', still: true, durationMs: 6000, volume: 0 })
    expect(photo.look).toMatchObject({ fit: 'contain', shape: { panX: 0, panY: 0 } })
    expect(photo.look!.box.x).toBeGreaterThan(0.5)
    expect(photo.look!.box.y).toBeGreaterThan(0.5)
    // Lo que se ve, a la vez y donde estaba el collage.
    const r = resolveTracks(p).filter((x) => x.item.id.startsWith('col'))
    expect(r.map((x) => [x.startMs, x.endMs])).toEqual([
      [2000, 8000],
      [2000, 8000],
    ])
    // Los ficheros de los huecos pasan a la lista del proyecto.
    expect(usedMediaPaths(p)).toEqual(['C:\\v\\base.mp4', 'C:\\c\\alto.mp4', 'C:\\c\\foto.png'])
  })

  it('las marcas del collage, compuestas con el hueco (una por marca)', () => {
    const look = {
      mix: 'normal',
      opacity: 1,
      fit: 'cover',
      box: { x: 0.5, y: 0.5, scale: 1 },
      keyframes: [
        { atMs: 0, box: { x: 0.5, y: 0.5, scale: 1 }, easing: 'smooth' },
        { atMs: 2000, box: { x: 0.75, y: 0.75, scale: 0.5 }, easing: 'ease-in' },
      ],
    }
    const p = v7([v7Collage({ look, phaseMs: 0 })])
    const tall = p.tracks[1]!.items[0]!
    const k = tall.look!.keyframes
    expect(k.map((x) => [x.atMs, x.easing])).toEqual([
      [0, 'smooth'],
      [2000, 'ease-in'],
    ])
    const cx = tall.look!.shape!.width / 2
    expect(k[0]!.box.x).toBeCloseTo(cx)
    expect(k[0]!.box.scale).toBe(1)
    // Con el collage a la mitad y en el cuarto de abajo a la derecha, el hueco va con él.
    expect(k[1]!.box.x).toBeCloseTo(0.75 + (cx - 0.5) * 0.5)
    expect(k[1]!.box.y).toBeCloseTo(0.75)
    expect(k[1]!.box.scale).toBe(0.5)
  })

  it('el corto, si aún no se había acabado, dura lo que le queda (no más que el collage)', () => {
    const p = v7([v7Collage({ phaseMs: 0, durationMs: null })])
    const short = p.tracks.flatMap((t) => t.items).find((i) => i.id === 'col-2')!
    expect(short).toMatchObject({ inMs: 0, outMs: 900 })
    const tall = p.tracks.flatMap((t) => t.items).find((i) => i.id === 'col-1')!
    // Sin duración (hasta el final del vídeo): hasta el final del suyo.
    expect(tall).toMatchObject({ inMs: 500, outMs: 20_000 })
  })

  it('dos collages en una pista comparten las pistas nuevas; lo demás de la pista se queda debajo', () => {
    const second = v7Collage({ id: 'col2', anchor: { clipId: null, offsetMs: 9000 }, durationMs: 2000, phaseMs: 0 })
    const other = { id: 'logo', source: { type: 'file', path: 'C:\\fx\\logo.png' }, still: true, sourceDurationMs: 0, durationMs: 1000, anchor: { clipId: null, offsetMs: 0 }, look: {} }
    const p = v7([v7Collage(), second, other])
    expect(p.tracks.map((t) => t.id)).toEqual(['fx-top', 'fx-collage-1', 'fx-collage-2', 'fx-collage-3', 'fx'])
    expect(p.tracks[1]!.items.map((i) => i.id)).toEqual(['col-1', 'col2-1'])
    expect(p.tracks[2]!.items.map((i) => i.id)).toEqual(['col-3', 'col2-2'])
    expect(p.tracks[3]!.items.map((i) => i.id)).toEqual(['col2-3'])
    expect(p.tracks[4]!.items.map((i) => i.id)).toEqual(['logo'])
  })

  it('sin separación: los huecos llegan hasta el borde del de al lado', () => {
    const p = v7([v7Collage({ collage: { ...(v7Collage().collage as object), gap: 'none' } })])
    expect(p.tracks[1]!.items[0]!.look!.shape!.width).toBeCloseTo(0.5)
  })

  it('lo que no se entiende se pierde, pero nunca el proyecto; una pista oculta sigue oculta', () => {
    const bad = v7Collage({ collage: { layoutId: 'no-existe', gap: 'dark', cells: [] } })
    const empty = v7Collage({ id: 'vacío', collage: { layoutId: 'side-by-side', gap: 'dark', cells: [{ source: null }, { source: null }] } })
    const p = v7([bad, empty])
    expect(p.clips).toHaveLength(1)
    expect(p.tracks.map((t) => t.id)).toEqual(['fx-top'])
    const hidden = parseProject(
      JSON.stringify({ app: 'easy-cut', version: 7, project: { aspect: '9:16', clips: [V7_CLIP], tracks: [{ id: 'h', kind: 'effect', name: 'H', hidden: true, items: [v7Collage()] }], media: [] } }),
    )
    expect(hidden.tracks.every((t) => t.hidden)).toBe(true)
    // En un marco vertical, «Uno grande a la izquierda» sigue siendo la mitad de ancho.
    expect(hidden.tracks[0]!.items[0]!.look!.shape!.width).toBeCloseTo(0.5 - 0.004, 4)
  })

  it('lo migrado se guarda en la 8 y se vuelve a leer igual', () => {
    const p = v7([v7Collage()])
    expect(parseProject(serializeProject(p))).toEqual(p)
  })
})
