// Reparto de «Tu vídeo» entre la vista previa (arriba, con la biblioteca a su derecha) y las pistas (abajo), y,
// arriba, entre la vista previa y la biblioteca. El alto se cambia con el divisor arrastrable o con tres tamaños
// fijos (nada depende solo de arrastrar) y se recuerda en localStorage. El ancho de la vista previa sale del alto:
// se ciñe al marco del vídeo (sin franjas a los lados) y lo que sobra es para la biblioteca. La cuenta es pura (con
// tests); leer y guardar, a prueba de fallos.

/**
 * Alto mínimo de la parte de arriba (vista previa con sus controles y la biblioteca, que tiene que ser usable) y de
 * la de abajo (la barra de lo elegido, la regla, la fila «Vídeo» y el pie de las pistas).
 */
export const MIN_TOP_PX = 290
export const MIN_BOTTOM_PX = 220

/** Ancho mínimo del reproductor: lo que piden sus controles (reproducir, posición, «Repasar más rápido», pantalla completa). */
export const MIN_PLAYER_PX = 620
/** Ancho mínimo de la biblioteca, a la derecha. */
export const MIN_SIDE_PX = 380

/**
 * Ancho de la columna de la vista previa: el del marco del vídeo (con la forma `aspect` = ancho / alto y el alto que
 * le deja el divisor) más lo que ocupan los márgenes y controles del reproductor (`chrome`), sin bajar del mínimo de
 * los controles ni quitarle a la biblioteca su mínimo. Si el marco es más estrecho que el mínimo, se centra dentro.
 */
export function previewColumnPx(input: {
  /** Ancho disponible para las dos columnas (sin el hueco entre ellas). */
  widthPx: number
  /** Alto de la parte de arriba. */
  heightPx: number
  aspect: number
  chrome: { width: number; height: number }
  minPlayerPx?: number
  minSidePx?: number
}): number {
  const minPlayer = input.minPlayerPx ?? MIN_PLAYER_PX
  const minSide = input.minSidePx ?? MIN_SIDE_PX
  const width = Math.max(0, input.widthPx)
  const frameW = Math.max(0, input.heightPx - input.chrome.height) * input.aspect
  const want = Math.ceil(frameW + input.chrome.width)
  const max = width - minSide
  // Si no caben los dos mínimos, se reparte en proporción a ellos.
  if (max < minPlayer) return Math.max(0, Math.round((width * minPlayer) / (minPlayer + minSide)))
  return Math.min(max, Math.max(minPlayer, want))
}

export type SplitPreset = 'small' | 'medium' | 'large'
/** Fracción del alto disponible que se lleva la vista previa en cada tamaño fijo. */
export const SPLIT_PRESETS: Record<SplitPreset, number> = { small: 0.36, medium: 0.5, large: 0.64 }
export const DEFAULT_SPLIT = SPLIT_PRESETS.medium

const STORAGE_KEY = 'easy-cut.preview-split'

/** Alto en píxeles de la parte de arriba para una fracción, con los mínimos de los dos lados. */
export function topHeightPx(fraction: number, availablePx: number): number {
  const avail = Math.max(0, availablePx)
  const max = Math.max(0, avail - MIN_BOTTOM_PX)
  // Si la ventana no da para los dos mínimos, se reparte lo que hay a partes iguales.
  if (max < MIN_TOP_PX) return Math.round(avail / 2)
  const px = clampFraction(fraction) * avail
  return Math.round(Math.min(max, Math.max(MIN_TOP_PX, px)))
}

/** Fracción que corresponde a dejar el divisor a `topPx` píxeles (al arrastrar). */
export function fractionFor(topPx: number, availablePx: number): number {
  if (!(availablePx > 0)) return DEFAULT_SPLIT
  const px = Math.min(Math.max(topPx, MIN_TOP_PX), Math.max(MIN_TOP_PX, availablePx - MIN_BOTTOM_PX))
  return clampFraction(px / availablePx)
}

/** El tamaño fijo más cercano a una fracción (para marcar el botón que corresponde). */
export function nearestPreset(fraction: number): SplitPreset | null {
  for (const [id, f] of Object.entries(SPLIT_PRESETS) as [SplitPreset, number][]) if (Math.abs(f - fraction) < 0.02) return id
  return null
}

function clampFraction(f: number): number {
  return Number.isFinite(f) ? Math.min(0.9, Math.max(0.1, f)) : DEFAULT_SPLIT
}

/** Lo guardado (o el de serie si no hay, está dañado o no se puede leer). */
export function loadSplit(storage: Pick<Storage, 'getItem'> | null = safeStorage()): number {
  try {
    const raw = storage?.getItem(STORAGE_KEY)
    const n = raw === null || raw === undefined ? NaN : Number(raw)
    return Number.isFinite(n) ? clampFraction(n) : DEFAULT_SPLIT
  } catch {
    return DEFAULT_SPLIT
  }
}

export function saveSplit(fraction: number, storage: Pick<Storage, 'setItem'> | null = safeStorage()) {
  try {
    storage?.setItem(STORAGE_KEY, String(Math.round(clampFraction(fraction) * 1000) / 1000))
  } catch {
    // Sin almacenamiento (modo privado, cuota…): se queda solo para esta sesión.
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}
