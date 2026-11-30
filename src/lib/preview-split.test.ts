import { describe, expect, it } from 'vitest'
import { DEFAULT_SPLIT, fractionFor, loadSplit, MIN_BOTTOM_PX, MIN_PLAYER_PX, MIN_SIDE_PX, MIN_TOP_PX, nearestPreset, previewColumnPx, saveSplit, topHeightPx } from './preview-split'

describe('reparto entre vista previa y pistas', () => {
  it('respeta los mínimos de los dos lados', () => {
    expect(topHeightPx(0.5, 800)).toBe(400)
    expect(topHeightPx(0.05, 800)).toBe(MIN_TOP_PX)
    expect(topHeightPx(0.95, 800)).toBe(800 - MIN_BOTTOM_PX)
    // Si no caben los dos mínimos, a partes iguales.
    expect(topHeightPx(0.8, 300)).toBe(150)
  })

  it('la vista previa se ciñe al marco y lo que sobra es para la biblioteca', () => {
    const chrome = { width: 32, height: 90 }
    // Horizontal con 450 px de alto: marco de 360 × 640, más los márgenes.
    expect(previewColumnPx({ widthPx: 2000, heightPx: 450, aspect: 16 / 9, chrome })).toBe(672)
    // Más alto: más ancho, pero sin quitarle a la biblioteca su mínimo.
    expect(previewColumnPx({ widthPx: 2000, heightPx: 900, aspect: 16 / 9, chrome })).toBe(Math.ceil(810 * (16 / 9) + 32))
    expect(previewColumnPx({ widthPx: 1200, heightPx: 900, aspect: 16 / 9, chrome })).toBe(1200 - MIN_SIDE_PX)
    // Vertical: el marco es estrecho y se queda el mínimo de los controles (el marco, centrado dentro).
    expect(previewColumnPx({ widthPx: 1044, heightPx: 320, aspect: 9 / 16, chrome })).toBe(MIN_PLAYER_PX)
    // Si no caben los dos mínimos, en proporción.
    expect(previewColumnPx({ widthPx: 490, heightPx: 320, aspect: 1, chrome })).toBe(304)
  })

  it('arrastrar da una fracción dentro de los límites; los tamaños fijos se reconocen', () => {
    expect(fractionFor(300, 600)).toBe(0.5)
    expect(fractionFor(10, 600)).toBeCloseTo(MIN_TOP_PX / 600)
    expect(fractionFor(590, 600)).toBeCloseTo((600 - MIN_BOTTOM_PX) / 600)
    expect(fractionFor(100, 0)).toBe(DEFAULT_SPLIT)
    expect(nearestPreset(0.5)).toBe('medium')
    expect(nearestPreset(0.645)).toBe('large')
    expect(nearestPreset(0.43)).toBeNull()
  })

  it('se recuerda, y si no se puede leer o está dañado, el de serie', () => {
    const data = new Map<string, string>()
    const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) }
    expect(loadSplit(storage)).toBe(DEFAULT_SPLIT)
    saveSplit(0.4123, storage)
    expect(loadSplit(storage)).toBe(0.412)
    data.set('easy-cut.preview-split', 'basura')
    expect(loadSplit(storage)).toBe(DEFAULT_SPLIT)
    const broken = {
      getItem: () => {
        throw new Error('sin acceso')
      },
      setItem: () => {
        throw new Error('sin cuota')
      },
    }
    expect(loadSplit(broken)).toBe(DEFAULT_SPLIT)
    expect(() => saveSplit(0.3, broken)).not.toThrow()
    expect(loadSplit(null)).toBe(DEFAULT_SPLIT)
  })
})
