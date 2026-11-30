// Pistas de sonidos y efectos en la interfaz: qué está elegido, la biblioteca abierta, crear pistas, y todas
// las acciones sobre los elementos (y recortar o partir un trozo desde la fila «Vídeo»). Cada acción es un paso de deshacer; los arrastres se ven
// al momento (preview) y entran en el historial al soltar (commitPreview), como el resto de la app.

import { computed, ref, shallowRef, watch } from 'vue'
import {
  clipStartTimes as clipStarts,
  cornerMoveAt,
  findClipVideoItem,
  moveToCornerAt,
  setCover,
  type CornerMove,
  addMark,
  boxAt,
  clearMotion as clearMotionOfLook,
  itemLocalMs,
  markIndexAt,
  moveMark as moveMarkOfLook,
  neighbourMark,
  removeMark,
  setBoxAt,
  setSegmentEasing,
  updateEffectLook,
  type EffectBox,
  type MotionEasing,
  addTrack as addTrackToProject,
  assetDefaults,
  baseName,
  clipOutputMs,
  clipStartTimes,
  createItem,
  createTrack,
  defaultTrackName,
  libraryFetchMessage,
  defaultIdFactory,
  displayName,
  duplicateItem,
  findItem,
  formatClock,
  insertItem,
  isImagePath,
  isTrackMediaPath,
  moveItem,
  removeItem,
  removeTrack as removeTrackFromProject,
  renameTrack as renameTrackInProject,
  resolveTracks,
  setEffectLook,
  setItemFade,
  setItemRepeat,
  setItemVolume,
  setMainMuted as setMainMutedInProject,
  setMainHidden as setMainHiddenInProject,
  setTrackHidden as setTrackHiddenInProject,
  setTrackMuted as setTrackMutedInProject,
  splitClip,
  inSharedJoin,
  splitItem,
  toggleSoloSound,
  trimClip,
  tracksOfKind,
  trimItemEnd,
  trimItemStart,
  type Easing,
  type EffectLook,
  type LibraryAsset,
  type MediaInfo,
  type MediaEntry,
  DEFAULT_STILL_MS,
  poolActions,
  type Project,
  type TrackItem,
  type SoundRow,
  type TrackKind,
  bestOrder,
  collagePieces,
  insertInNewEffectTracks,
  layoutById,
  MAX_COLLAGE_CELLS,
  MIN_COLLAGE_CELLS,
  needsEffectProxy,
  projectTiming,
  suggestLayout,
  type LayoutSuggestion,
} from '../domain'
import { askConfirm } from '../lib/confirm'
import type { EditorStore } from './editor'
import type { LibraryStore } from './library'

export type LibraryTab = 'sound' | 'effect' | 'computer'

/** Lo que se arrastra desde la biblioteca: algo del catálogo o un fichero de «De mi ordenador». */
export type LibraryDragSource = { type: 'asset'; asset: LibraryAsset } | { type: 'pool'; entry: MediaEntry }
/** Dónde caería: en una pista (en ese instante) o en la fila «Vídeo» (en esa junta). */
export type LibraryDropTarget = { type: 'track'; trackId: string; kind: TrackKind; atMs: number; guideMs: number | null } | { type: 'clips'; index: number }
export interface LibraryDrag {
  source: LibraryDragSource
  name: string
  x: number
  y: number
  /** Alt mantenida: sin imanes. */
  alt?: boolean
  /** null: ahí no vale. */
  target: LibraryDropTarget | null
}

export function createTracksStore(editor: EditorStore, library: LibraryStore) {
  const selectedItemId = ref<string | null>(null)
  const libraryTab = ref<LibraryTab>('sound')
  /** Efecto que se está probando sobre el vídeo (sin ponerlo): se ve en la vista previa. */
  const trying = shallowRef<{ asset: LibraryAsset; path: string } | null>(null)
  /** «Tamaño y sitio»: el efecto elegido se mueve y redimensiona sobre la vista previa. */
  const boxEditing = ref(false)
  /** Mientras se añade algo (descarga o lectura de ficheros). */
  const adding = ref<string | null>(null)
  /** Dónde está la línea (el cabezal de la vista previa): «Poner aquí», partir, soltar ficheros… */
  const playheadMs = ref(0)
  /**
   * La marca de sitio y tamaño «a mano» (la última a la que se ha ido con ← marca / marca →, o que se ha pulsado
   * en su pista): «Mover la marca aquí» la lleva a la línea.
   */
  const pickedMark = ref<{ itemId: string; atMs: number } | null>(null)

  const project = editor.project
  const hasTracks = computed(() => project.value.tracks.length > 0)
  const selectedItem = computed(() => (selectedItemId.value ? findItem(project.value, selectedItemId.value) : null))

  // Lo elegido que deja de existir (deshacer, quitar la pista…) deja de estar elegido.
  watch(project, (p) => {
    if (selectedItemId.value && !findItem(p, selectedItemId.value)) {
      selectedItemId.value = null
      boxEditing.value = false
    }
  })

  function newId(prefix: string): string {
    return `${prefix}-${defaultIdFactory()}`
  }

  function select(itemId: string | null) {
    selectedItemId.value = itemId
    if (!itemId) boxEditing.value = false
    if (pickedMark.value && pickedMark.value.itemId !== itemId) pickedMark.value = null
  }

  /** Lo que se hace con un proyecto nuevo que no cabe o no hay vídeo. */
  function reportInsertFailure(reason: 'no-room' | 'empty-video') {
    editor.showToast(reason === 'empty-video' ? 'Primero añade algún vídeo o sonido al montaje.' : 'Ahí no cabe: esa pista está llena en ese momento. Mueve o quita algo antes.')
  }

  /** «2 · Sonidos 2, a los 0:12». */
  function describePlace(trackId: string, startMs: number, p: Project): string {
    const t = p.tracks.find((x) => x.id === trackId)
    return `«${t?.name ?? ''}», a los ${formatClock(startMs)}`
  }

  // ---------------------------------------------------------------- añadir

  /** «Poner aquí» desde la biblioteca: lo descarga (si hace falta) y lo pone en `atMs`. */
  async function addAsset(asset: LibraryAsset, atMs: number, trackId?: string): Promise<string | null> {
    adding.value = asset.name
    try {
      await library.ensureAsset(asset)
    } catch (e) {
      adding.value = null
      editor.showError(libraryFetchMessage(asset.name, e), e)
      return null
    }
    adding.value = null
    const item = createItem({
      id: newId('item'),
      kind: asset.kind,
      source: { type: 'library', assetId: asset.id },
      name: asset.name,
      sourceDurationMs: asset.durationMs,
      still: asset.still,
      hasAudio: asset.hasAudio,
      defaults: assetDefaults(asset),
    })
    return place(item, asset.kind, atMs, trackId)
  }

  /** Lo pone en `atMs` (en la pista `trackId`, si se da: justo después de lo que haya si ahí no cabe). */
  function place(item: TrackItem, kind: TrackKind, atMs: number, trackId?: string): string | null {
    const p = editor.history.value.present
    const res = insertItem(p, item, kind, atMs, { id: newId('track') }, trackId ? { trackId } : {})
    if (!res.ok) {
      reportInsertFailure(res.reason)
      return null
    }
    editor.commit(res.project)
    selectedItemId.value = item.id
    const where = describePlace(res.trackId, res.startMs, res.project)
    editor.showToast(res.shifted ? `Puesto en ${where} (justo después de lo que había).` : `Puesto en ${where}.`, { label: 'Deshacer', run: editor.undo })
    return item.id
  }

  /** Qué es un fichero para las pistas: los sonidos van a una pista de sonido; vídeos e imágenes, a una de efectos. */
  async function probeForTracks(path: string): Promise<{ kind: TrackKind; info: MediaInfo }> {
    const still = isImagePath(path)
    const info = editor.media.value[path] ?? (await editor.bridge.probe(path, { still }))
    if (!still && !(info.durationMs > 0)) throw new Error('El fichero no dura nada.')
    const kind: TrackKind = still || info.hasVideo ? 'effect' : 'sound'
    return { kind, info }
  }

  /**
   * «De mi ordenador» (o soltar/pegar ficheros en la vista de pistas): sonidos, vídeos e imágenes en
   * `atMs`, uno detrás de otro. Un solo paso de deshacer. Devuelve cuántos se han puesto.
   */
  async function addFiles(paths: readonly string[], atMs: number, asKind?: TrackKind, trackId?: string): Promise<number> {
    const usable = paths.filter(isTrackMediaPath)
    if (usable.length === 0) {
      if (paths.length > 0) editor.showToast('Eso no es un sonido, un vídeo ni una imagen.')
      return 0
    }
    adding.value = usable.length === 1 ? baseName(usable[0]!) : `${usable.length} ficheros`
    let p = editor.history.value.present
    let at = atMs
    let added = 0
    let lastId: string | null = null
    const failed: string[] = []
    for (const path of usable) {
      try {
        const probed = await probeForTracks(path)
        const info = probed.info
        // «Ponerlo como sonido» un vídeo: se usa su sonido. Una imagen o algo sin sonido no puede ser un sonido.
        const kind: TrackKind = asKind === 'sound' && !info.isStill && info.hasAudio ? 'sound' : asKind === 'effect' && (info.isStill || info.hasVideo) ? 'effect' : probed.kind
        editor.setMedia(info)
        editor.setMissing(path, false)
        const item = createItem({
          id: newId('item'),
          kind,
          source: { type: 'file', path },
          name: displayName(path),
          sourceDurationMs: info.durationMs,
          still: info.isStill,
          hasAudio: info.hasAudio,
          // Un vídeo puesto como efecto trae su sonido, pero callado (se sube en «Volumen»); un sonido, a su volumen.
          defaults: kind === 'effect' ? { volume: 0, look: { mix: 'normal', fit: info.isStill ? 'contain' : 'cover' } } : { volume: 1 },
        })
        const res = insertItem(p, item, kind, at, { id: newId('track') }, trackId ? { trackId } : {})
        if (!res.ok) {
          failed.push(baseName(path))
          continue
        }
        p = res.project
        const r = resolveTracks(p).find((x) => x.item.id === item.id)
        at = r ? r.shownEndMs : at
        added++
        lastId = item.id
      } catch (e) {
        console.warn('[easy-cut] no se ha podido poner en las pistas', path, e)
        failed.push(baseName(path))
      }
    }
    adding.value = null
    if (added > 0) {
      editor.commit(p)
      selectedItemId.value = lastId
      const msg = added === 1 ? 'Puesto en las pistas.' : `${added} puestos en las pistas.`
      editor.showToast(failed.length ? `${msg} No he podido leer: ${failed.join(', ')}.` : msg, { label: 'Deshacer', run: editor.undo })
    } else if (failed.length) {
      editor.showToast(`No he podido leer: ${failed.join(', ')}.`)
    }
    return added
  }

  /** «De mi ordenador»: el diálogo de siempre, con sonidos, vídeos e imágenes. */
  async function pickFiles(atMs: number): Promise<number> {
    let paths: string[]
    try {
      paths = await editor.bridge.pickVideos({ multiple: true, sounds: true, forTracks: true })
    } catch (e) {
      editor.showError('No se ha podido abrir la ventana para elegir ficheros.', e)
      return 0
    }
    return paths.length ? addFiles(paths, atMs) : 0
  }

  // ---------------------------------------------------------------- «De mi ordenador»: lo ya traído

  /** Lo vuelve a poner como trozo, al final del vídeo (un vídeo o un sonido; una imagen todavía no). */
  async function addPoolClip(path: string): Promise<boolean> {
    if (isImagePath(path)) return false
    const before = new Set(editor.history.value.present.clips.map((c) => c.id))
    const res = await editor.addClipsFromPaths([path])
    const added = editor.history.value.present.clips.findIndex((c) => !before.has(c.id))
    if (res.added === 0 || added < 0) {
      editor.showToast(`No he podido leer «${baseName(path)}».`)
      return false
    }
    editor.select(editor.history.value.present.clips[added]!.id)
    editor.showToast(`Añadido al final: es el trozo ${added + 1}.`, { label: 'Deshacer', run: editor.undo })
    return true
  }

  /** Lo pone en una pista, donde está la línea: encima (como efecto) o como sonido. */
  function addPoolItem(path: string, kind: TrackKind): Promise<number> {
    return addFiles([path], playheadMs.value, kind)
  }

  // ---------------------------------------------------------------- mover, recortar, partir…

  /** Mientras se arrastra: se ve al momento, sin entrada de deshacer. Devuelve si cabe. */
  function previewMove(itemId: string, startMs: number, trackId?: string): boolean {
    const next = moveItem(editor.history.value.present, itemId, startMs, trackId)
    if (next) editor.preview(() => next)
    return next !== null
  }

  function previewTrim(itemId: string, edge: 'start' | 'end', ms: number) {
    editor.preview((p) => (edge === 'start' ? trimItemStart(p, itemId, ms) : trimItemEnd(p, itemId, ms)))
  }

  function previewLook(itemId: string, change: Partial<Omit<EffectLook, 'box'>> & { box?: Partial<EffectLook['box']> }) {
    editor.preview((p) => setEffectLook(p, itemId, change))
  }

  function previewVolume(itemId: string, volume: number) {
    editor.preview((p) => setItemVolume(p, itemId, volume))
  }

  /** Mueve con botón o tecla («Poner donde está la línea»). */
  function moveTo(itemId: string, startMs: number, trackId?: string): boolean {
    const next = moveItem(editor.history.value.present, itemId, startMs, trackId)
    if (!next) {
      editor.showToast('Ahí no cabe: hay otra cosa en esa pista hasta el final.')
      return false
    }
    editor.commit(next)
    return true
  }

  /** Sube o baja a la pista de al lado del mismo tipo (↑ / ↓). */
  function moveToNeighbourTrack(itemId: string, direction: -1 | 1): boolean {
    const p = editor.history.value.present
    const found = findItem(p, itemId)
    if (!found) return false
    const same = tracksOfKind(p, found.track.kind)
    const i = same.findIndex((t) => t.id === found.track.id)
    const target = same[i + direction]
    if (!target) return false
    const r = resolveTracks(p).find((x) => x.item.id === itemId)
    return moveTo(itemId, r?.startMs ?? 0, target.id)
  }

  function trimAt(itemId: string, edge: 'start' | 'end', atMs: number) {
    editor.apply((p) => (edge === 'start' ? trimItemStart(p, itemId, atMs) : trimItemEnd(p, itemId, atMs)))
  }

  function split(itemId: string, atMs: number): boolean {
    const p = editor.history.value.present
    const next = splitItem(p, itemId, atMs, newId('item'))
    if (next === p) {
      editor.showToast('Pon la línea dentro del elemento (no en su principio ni en su final) para partirlo.')
      return false
    }
    editor.commit(next)
    return true
  }

  function duplicate(itemId: string): boolean {
    const id = newId('item')
    const res = duplicateItem(editor.history.value.present, itemId, id, { id: newId('track') })
    if (!res.ok) {
      editor.showToast('No queda sitio para la copia detrás de este.')
      return false
    }
    editor.commit(res.project)
    selectedItemId.value = id
    return true
  }

  function remove(itemId: string) {
    const found = findItem(editor.history.value.present, itemId)
    if (!found) return
    editor.apply((p) => removeItem(p, itemId))
    selectedItemId.value = null
    editor.showToast(found.track.kind === 'sound' ? 'Sonido quitado.' : 'Efecto quitado.', { label: 'Deshacer', run: editor.undo })
  }

  function setVolume(itemId: string, volume: number) {
    editor.apply((p) => setItemVolume(p, itemId, volume))
  }

  /** Cómo aparece o desaparece: duración (0 = de golpe) y curva (o el interruptor de antes, con true/false). */
  function setFade(itemId: string, which: 'in' | 'out', fade: boolean | { ms: number; easing: Easing }) {
    editor.apply((p) => setItemFade(p, itemId, which, fade))
  }

  function setRepeat(itemId: string, on: boolean) {
    editor.apply((p) => setItemRepeat(p, itemId, on))
  }

  function setLook(itemId: string, change: Partial<Omit<EffectLook, 'box'>> & { box?: Partial<EffectLook['box']> }) {
    editor.apply((p) => setEffectLook(p, itemId, change))
  }

  // ---------------------------------------------------------------- tamaño y sitio con marcas

  /** El instante del elemento que corresponde a la línea (sujeto a su tramo). */
  function localAtLine(itemId: string): number {
    return itemLocalMs(editor.history.value.present, itemId, playheadMs.value) ?? 0
  }

  /** Lo que se ve del efecto en la línea (con marcas, el valor de ese instante). */
  function boxAtLine(itemId: string): EffectBox | null {
    const found = findItem(editor.project.value, itemId)
    if (!found?.item.look) return null
    return boxAt(found.item.look, itemLocalMs(editor.project.value, itemId, playheadMs.value) ?? 0)
  }

  /** Mientras se arrastra en «Tamaño y sitio»: el valor de ese instante (crea o actualiza su marca si las hay). */
  function previewBoxAt(itemId: string, localMs: number, change: Partial<EffectBox>) {
    editor.preview((p) => updateEffectLook(p, itemId, (l) => setBoxAt(l, localMs, change)))
  }

  /** Lo mismo con botón o tecla (un paso de deshacer): p. ej. «Pantalla completa». */
  function setBoxHere(itemId: string, change: Partial<EffectBox>) {
    const local = localAtLine(itemId)
    editor.apply((p) => updateEffectLook(p, itemId, (l) => setBoxAt(l, local, change)))
  }

  /** ¿Hay una marca en la línea? */
  function markAtLine(itemId: string): boolean {
    const found = findItem(editor.project.value, itemId)
    return !!found?.item.look && markIndexAt(found.item.look, itemLocalMs(editor.project.value, itemId, playheadMs.value) ?? 0) >= 0
  }

  /** «Marcar aquí» o, si ya hay una marca en la línea, «Quitar esta marca». */
  function toggleMarkHere(itemId: string) {
    const local = localAtLine(itemId)
    const found = findItem(editor.history.value.present, itemId)
    if (!found?.item.look) return
    const on = markIndexAt(found.item.look, local) >= 0
    const first = found.item.look.keyframes.length === 0
    editor.apply((p) => updateEffectLook(p, itemId, (l) => (on ? removeMark(l, local) : addMark(l, local))))
    pickedMark.value = on ? null : { itemId, atMs: local }
    if (on) editor.showToast('Marca quitada.', { label: 'Deshacer', run: editor.undo })
    else if (first) editor.showToast('Marcado. Ahora lleva la línea a otro momento y mueve o cambia el tamaño: viajará de una marca a otra.')
  }

  /** «Quitar el movimiento»: sin marcas, quieto como está en la línea. */
  function clearMotion(itemId: string) {
    const local = localAtLine(itemId)
    editor.apply((p) => updateEffectLook(p, itemId, (l) => clearMotionOfLook(l, local)))
    pickedMark.value = null
    editor.showToast('Ya no se mueve: se queda como estaba en la línea.', { label: 'Deshacer', run: editor.undo })
  }

  /** Instante del vídeo de la marca anterior o siguiente (y la deja «a mano»); null si no hay. */
  function neighbourMarkMs(itemId: string, dir: -1 | 1): number | null {
    const p = editor.history.value.present
    const r = resolveTracks(p).find((x) => x.item.id === itemId)
    if (!r?.item.look) return null
    const k = neighbourMark(r.item.look, playheadMs.value - r.startMs, dir, r.shownEndMs - r.startMs)
    if (!k) return null
    pickedMark.value = { itemId, atMs: k.atMs }
    return r.startMs + k.atMs
  }

  /** «Mover la marca aquí»: la marca «a mano» pasa a la línea. */
  function movePickedMarkHere(itemId: string): boolean {
    const picked = pickedMark.value
    if (!picked || picked.itemId !== itemId) return false
    const local = localAtLine(itemId)
    const before = editor.history.value.present
    editor.apply((p) => updateEffectLook(p, itemId, (l) => moveMarkOfLook(l, picked.atMs, local)))
    if (editor.history.value.present === before) {
      editor.showToast('Ahí no puede ir: hay otra marca muy cerca.')
      return false
    }
    pickedMark.value = { itemId, atMs: local }
    return true
  }

  /** Mientras se arrastra una marca en su pista; entra en el historial al soltar (commitPreview). */
  function previewMoveMark(itemId: string, fromMs: number, toMs: number) {
    editor.preview((p) => updateEffectLook(p, itemId, (l) => moveMarkOfLook(l, fromMs, toMs)))
  }

  // ---------------------------------------------------------------- el vídeo del trozo, a una esquina y de vuelta

  /** El instante del trozo (su tiempo de salida) que está en la línea, sujeto a su tramo. */
  function clipLocalAtLine(clipId: string): number {
    const p = editor.project.value
    const i = p.clips.findIndex((c) => c.id === clipId)
    if (i < 0) return 0
    return Math.max(0, Math.min(clipOutputMs(p.clips[i]!), playheadMs.value - clipStarts(p)[i]!))
  }

  /** Qué hará «Llevar a una esquina aquí» con la línea donde está: ir a la esquina o volver a pantalla completa. */
  function cornerMove(clipId: string): CornerMove {
    return cornerMoveAt(editor.project.value, clipId, clipLocalAtLine(clipId))
  }

  /**
   * «Llevar a una esquina aquí» / «Volver a pantalla completa aquí»: el vídeo del trozo se encoge hasta la esquina
   * (o vuelve) desde la línea, en menos de un segundo. Si el trozo aún no tiene nada detrás (otro vídeo de fondo),
   * primero se elige ese vídeo. Un solo paso de deshacer.
   */
  async function cornerHere(clipId: string): Promise<boolean> {
    let p = editor.history.value.present
    const clip = p.clips.find((c) => c.id === clipId)
    if (!clip) return false
    if (!clip.sourceHasVideo) {
      editor.showToast('Este trozo es un sonido: no tiene imagen que llevar a una esquina.')
      return false
    }
    const local = clipLocalAtLine(clipId)
    if (clip.picture.kind !== 'cover') {
      editor.showToast('Elige qué vídeo se verá detrás cuando te vayas a la esquina.')
      const info = await editor.chooseCoverVideo()
      if (!info) return false
      p = setCover(editor.history.value.present, clipId, info)
    }
    const res = moveToCornerAt(p, clipId, local, { itemId: newId('item'), trackId: newId('track'), trackName: 'Tu vídeo encima' })
    if (!res) {
      editor.showToast('Este trozo es demasiado corto para eso.')
      return false
    }
    editor.commit(res.project)
    selectedItemId.value = null
    editor.showToast(
      res.move === 'to-corner'
        ? 'Hecho: en ese momento te vas a la esquina. Para volver a pantalla completa, lleva la línea más adelante y pulsa otra vez.'
        : 'Hecho: en ese momento vuelves a pantalla completa.',
      { label: 'Deshacer', run: editor.undo },
    )
    return true
  }

  /** El elemento «vídeo de este trozo» de un trozo (si lo tiene). */
  function clipVideoItemId(clipId: string): string | null {
    return findClipVideoItem(editor.project.value, clipId)?.item.id ?? null
  }

  /** «Cómo viaja»: la curva del tramo de la línea. */
  function setTravelEasing(itemId: string, easing: MotionEasing) {
    const local = localAtLine(itemId)
    editor.apply((p) => updateEffectLook(p, itemId, (l) => setSegmentEasing(l, local, easing)))
  }

  // ---------------------------------------------------------------- pistas

  function setTrackMuted(trackId: string, muted: boolean) {
    editor.apply((p) => setTrackMutedInProject(p, trackId, muted))
  }

  function setTrackHidden(trackId: string, hidden: boolean) {
    editor.apply((p) => setTrackHiddenInProject(p, trackId, hidden))
  }

  function setMainMuted(muted: boolean) {
    editor.apply((p) => setMainMutedInProject(p, muted))
  }

  /** «Ocultar» la fila «Vídeo»: no se ve la imagen de los trozos (se siguen oyendo). */
  function setMainHidden(hidden: boolean) {
    editor.apply((p) => setMainHiddenInProject(p, hidden))
  }

  function renameTrack(trackId: string, name: string) {
    editor.apply((p) => renameTrackInProject(p, trackId, name))
  }

  /** «Escuchar solo esta» (la fila «Vídeo» o una pista de sonido); otra vez, vuelve a sonar todo. */
  function toggleSolo(row: SoundRow) {
    editor.apply((p) => toggleSoloSound(p, row))
  }

  /**
   * «Pista de sonido» / «Pista de efectos»: una pista vacía (la de efectos, encima de las demás; la de sonido,
   * debajo). No hay límite. Devuelve su id.
   */
  function addTrack(kind: TrackKind): string {
    const id = newId('track')
    const p = editor.history.value.present
    const name = defaultTrackName(p, kind)
    editor.commit(addTrackToProject(p, createTrack(kind, id, name)))
    editor.showToast(
      kind === 'sound' ? `Pista «${name}» añadida. Arrastra a ella un sonido de otra pista, o pon uno nuevo.` : `Pista «${name}» añadida: lo que pongas en ella se verá por encima.`,
      { label: 'Deshacer', run: editor.undo },
    )
    return id
  }

  /** «Quitar pista»: si tiene cosas, pregunta antes. Deshacer la recupera entera. */
  async function removeTrack(trackId: string): Promise<boolean> {
    const t = editor.history.value.present.tracks.find((x) => x.id === trackId)
    if (!t) return false
    if (t.items.length > 0) {
      const what = t.kind === 'sound' ? (t.items.length === 1 ? 'un sonido' : `${t.items.length} sonidos`) : t.items.length === 1 ? 'un efecto' : `${t.items.length} efectos`
      const ok = await askConfirm({
        title: `¿Quitar la pista «${t.name}»?`,
        message: `Tiene ${what}. Se puede deshacer.`,
        confirmLabel: 'Quitar la pista',
        cancelLabel: 'No, volver',
        danger: true,
      })
      if (!ok) return false
    }
    editor.apply((p) => removeTrackFromProject(p, trackId))
    editor.showToast(`Pista «${t.name}» quitada.`, { label: 'Deshacer', run: editor.undo })
    return true
  }

  // ---------------------------------------------------------------- trozos desde la fila «Vídeo»

  /** Mientras se tira del asa de un trozo: se ve al momento; entra en el historial al soltar. */
  function previewClipTrim(clipId: string, edge: 'start' | 'end', deltaMs: number, wrap: (p: Project) => Project = (p) => p) {
    editor.preview((p) => wrap(trimClip(p, clipId, edge, deltaMs)))
  }

  /** E / T con el trozo elegido: que empiece o termine en la línea (tiempo del vídeo). */
  function trimClipAt(clipId: string, edge: 'start' | 'end', atMs: number, wrap: (p: Project) => Project = (p) => p): boolean {
    const p = editor.history.value.present
    const i = p.clips.findIndex((c) => c.id === clipId)
    if (i < 0) return false
    const local = atMs - clipStartTimes(p)[i]!
    const len = clipOutputMs(p.clips[i]!)
    const inside = local > 0 && local < len
    const next = inside ? wrap(trimClip(p, clipId, edge, edge === 'start' ? local : local - len)) : p
    if (next === p) {
      editor.showToast(edge === 'start' ? 'Aquí no puede empezar: pon la línea dentro del trozo.' : 'Aquí no puede terminar: pon la línea dentro del trozo.')
      return false
    }
    editor.commit(next)
    return true
  }

  /** P con el trozo elegido: lo parte donde está la línea (lo pegado se queda con la parte donde cae). */
  function splitClipAt(clipId: string, atMs: number): string | null {
    const p = editor.history.value.present
    const i = p.clips.findIndex((c) => c.id === clipId)
    if (i < 0) return null
    const id = defaultIdFactory()
    const local = atMs - clipStartTimes(p)[i]!
    if (inSharedJoin(p, clipId, local)) {
      editor.showToast('Aquí no se puede partir: es el paso de un trozo a otro.')
      return null
    }
    const next = splitClip(p, clipId, local, id)
    if (next === p) {
      editor.showToast('Pon la línea dentro del trozo (no en su principio ni en su final) para partirlo.')
      return null
    }
    editor.commit(next)
    editor.showToast('Trozo partido en dos.', { label: 'Deshacer', run: editor.undo })
    return id
  }

  // ---------------------------------------------------------------- collage (la guía de «De mi ordenador»)

  /** Forma del marco (para repartir los huecos): la del vídeo. */
  function outputFrame(): { width: number; height: number } {
    const a = editor.project.value.aspect
    return a === '9:16' ? { width: 1080, height: 1920 } : a === '1:1' ? { width: 1080, height: 1080 } : { width: 1920, height: 1080 }
  }

  /** La forma (ancho y alto visibles) de un fichero ya leído; null si no se sabe. */
  function shapeOf(path: string): { width: number; height: number } | null {
    const m = editor.media.value[path]
    return m && m.width > 0 && m.height > 0 ? { width: m.width, height: m.height } : null
  }

  /** La distribución que mejor encaja con estos ficheros (de 2 a 4), y qué va en cada hueco. */
  function suggestCollage(paths: readonly string[]): LayoutSuggestion | null {
    const f = outputFrame()
    return suggestLayout(paths.length, paths.map(shapeOf), f.width, f.height)
  }

  /** Qué va en cada hueco de esa distribución (el reparto que menos recorta). */
  function collageOrder(paths: readonly string[], layoutId: string): number[] {
    const f = outputFrame()
    return bestOrder(layoutId, paths.map(shapeOf), f.width, f.height)?.order ?? paths.map((_, i) => i)
  }

  /**
   * «Hacer un collage con estos» (de 2 a 4 vídeos o fotos): cada uno en una pista de efectos nueva, en la línea,
   * con el sitio, el tamaño y la forma de su hueco de la distribución `layoutId` (llenándolo; entre los huecos,
   * una rendija fina por la que se ve lo de debajo). Los vídeos suenan (volumen 100 %) y cada uno dura lo suyo;
   * una foto, lo de serie. A partir de ahí son efectos corrientes. Un paso de deshacer. Devuelve cuántos ha puesto.
   */
  async function makeCollage(paths: readonly string[], layoutId: string, atMs: number): Promise<number> {
    const layout = layoutById(layoutId)
    const list = paths.slice(0, MAX_COLLAGE_CELLS)
    if (!layout || layout.count !== list.length || list.length < MIN_COLLAGE_CELLS) return 0
    if (projectTiming(editor.history.value.present).totalMs <= 0) {
      reportInsertFailure('empty-video')
      return 0
    }
    adding.value = `${list.length} ficheros`
    const infos: MediaInfo[] = []
    const bad: string[] = []
    for (const path of list) {
      try {
        const probed = await probeForTracks(path)
        if (probed.kind !== 'effect') throw new Error('Es un sonido.')
        editor.setMedia(probed.info)
        editor.setMissing(path, false)
        if (needsEffectProxy(probed.info)) void editor.ensureEffectProxy(path)
        infos.push(probed.info)
      } catch (e) {
        console.warn('[easy-cut] no se ha podido usar para el collage', path, e)
        bad.push(baseName(path))
      }
    }
    adding.value = null
    if (bad.length) {
      editor.showToast(`En un collage solo pueden ir vídeos o fotos: no he podido usar ${bad.map((b) => `«${b}»`).join(', ')}.`)
      return 0
    }
    const order = collageOrder(list, layoutId)
    const p = editor.history.value.present
    const pieces = collagePieces(
      p,
      layoutId,
      order.map((k) => infos[k]!),
      outputFrame(),
      (prefix) => newId(prefix),
    )
    if (!pieces) return 0
    const res = insertInNewEffectTracks(p, pieces, atMs)
    if (!res.ok) {
      reportInsertFailure(res.reason)
      return 0
    }
    editor.commit(res.project)
    selectedItemId.value = null
    boxEditing.value = false
    editor.showToast(`Collage de ${pieces.length} puesto a los ${formatClock(res.startMs)}: cada vídeo en su pista de efectos.`, { label: 'Deshacer', run: editor.undo })
    return pieces.length
  }

  // ---------------------------------------------------------------- arrastrar desde la biblioteca

  /**
   * Lo que se está arrastrando desde la biblioteca (con eventos de puntero, no el arrastre HTML5): qué es, dónde va
   * el puntero y dónde caería (lo calcula la vista de pistas: `target`). Al soltar, `dropLibraryDrag`.
   */
  const libraryDrag = shallowRef<LibraryDrag | null>(null)

  /** A qué filas puede ir lo arrastrado: pistas de sonido, de efectos o la fila «Vídeo» (como trozo). */
  function dragRows(source: LibraryDragSource): { sound: boolean; effect: boolean; clip: boolean } {
    if (source.type === 'asset') return { sound: source.asset.kind === 'sound', effect: source.asset.kind === 'effect', clip: false }
    return poolActions(source.entry)
  }

  /** Lo que dura en las pistas lo arrastrado (para los imanes y la sombra de dónde cae). */
  function dragLengthMs(source: LibraryDragSource): number {
    if (source.type === 'asset') {
      const a = source.asset
      const d = assetDefaults(a)
      if (a.still || d.repeat) return d.durationMs ?? Math.max(DEFAULT_STILL_MS, a.durationMs)
      return a.durationMs
    }
    return source.entry.kind === 'image' ? DEFAULT_STILL_MS : source.entry.durationMs
  }

  function startLibraryDrag(source: LibraryDragSource, x: number, y: number) {
    libraryDrag.value = { source, name: source.type === 'asset' ? source.asset.name : baseName(source.entry.path), x, y, target: null }
  }
  function moveLibraryDrag(x: number, y: number, alt: boolean) {
    const d = libraryDrag.value
    if (d) libraryDrag.value = { ...d, x, y, alt }
  }
  function cancelLibraryDrag() {
    libraryDrag.value = null
  }

  /** Suelta lo arrastrado donde dice `target` (si vale): un paso de deshacer, como «Poner aquí». */
  async function dropLibraryDrag(): Promise<boolean> {
    const d = libraryDrag.value
    libraryDrag.value = null
    const t = d?.target
    if (!d || !t) return false
    const src = d.source
    if (t.type === 'track') {
      if (src.type === 'asset') return (await addAsset(src.asset, t.atMs, t.trackId)) !== null
      return (await addFiles([src.entry.path], t.atMs, t.kind, t.trackId)) > 0
    }
    if (src.type !== 'pool') return false
    const before = new Set(editor.history.value.present.clips.map((c) => c.id))
    const res = await editor.addClipsFromPaths([src.entry.path], { at: t.index })
    const added = editor.history.value.present.clips.findIndex((c) => !before.has(c.id))
    if (res.added === 0 || added < 0) {
      editor.showToast(`No he podido leer «${baseName(src.entry.path)}».`)
      return false
    }
    selectedItemId.value = null
    editor.select(editor.history.value.present.clips[added]!.id)
    editor.showToast(`Puesto como trozo ${added + 1}.`, { label: 'Deshacer', run: editor.undo })
    return true
  }

  // ---------------------------------------------------------------- biblioteca

  /**
   * Soltar ficheros sobre la biblioteca: se traen a «De mi ordenador» sin ponerlos en el vídeo (se ve esa pestaña y
   * un aviso de cuántos). Devuelve cuántos se han podido leer.
   */
  async function bringToPool(paths: readonly string[]): Promise<number> {
    const usable = paths.filter(isTrackMediaPath)
    if (usable.length === 0) {
      if (paths.length > 0) editor.showToast('Eso no es un sonido, un vídeo ni una imagen.')
      return 0
    }
    adding.value = usable.length === 1 ? baseName(usable[0]!) : `${usable.length} ficheros`
    const infos: MediaInfo[] = []
    const failed: string[] = []
    for (const path of usable) {
      try {
        infos.push((await probeForTracks(path)).info)
      } catch (e) {
        console.warn('[easy-cut] no se ha podido leer para «De mi ordenador»', path, e)
        failed.push(baseName(path))
      }
    }
    adding.value = null
    editor.addToPool(infos)
    if (infos.length) libraryTab.value = 'computer'
    const n = infos.length
    const msg = n === 0 ? '' : n === 1 ? 'Traído a «De mi ordenador» (aún no está en el vídeo).' : `${n} ficheros traídos a «De mi ordenador» (aún no están en el vídeo).`
    const bad = failed.length ? `No he podido leer: ${failed.join(', ')}.` : ''
    editor.showToast([msg, bad].filter(Boolean).join(' '))
    return n
  }

  /** «Probar sobre mi vídeo»: el efecto se ve en la vista previa (sin ponerlo); otra vez lo quita. */
  async function tryEffect(asset: LibraryAsset | null) {
    if (!asset || trying.value?.asset.id === asset.id) {
      trying.value = null
      return
    }
    try {
      const path = await library.ensureAsset(asset)
      trying.value = { asset, path }
    } catch (e) {
      editor.showError(`No se ha podido traer «${asset.name}» de la biblioteca.`, e)
    }
  }

  return {
    selectedItemId,
    selectedItem,
    hasTracks,
    libraryTab,
    trying,
    boxEditing,
    suggestCollage,
    collageOrder,
    makeCollage,
    adding,
    playheadMs,
    select,
    addAsset,
    addFiles,
    pickFiles,
    addPoolClip,
    addPoolItem,
    previewMove,
    previewTrim,
    previewLook,
    previewVolume,
    moveTo,
    moveToNeighbourTrack,
    trimAt,
    split,
    duplicate,
    remove,
    setVolume,
    setFade,
    setRepeat,
    setLook,
    pickedMark,
    localAtLine,
    boxAtLine,
    previewBoxAt,
    setBoxHere,
    markAtLine,
    toggleMarkHere,
    clearMotion,
    neighbourMarkMs,
    movePickedMarkHere,
    previewMoveMark,
    setTravelEasing,
    cornerMove,
    cornerHere,
    clipVideoItemId,
    setTrackMuted,
    setTrackHidden,
    setMainMuted,
    setMainHidden,
    renameTrack,
    removeTrack,
    addTrack,
    toggleSolo,
    previewClipTrim,
    trimClipAt,
    splitClipAt,
    bringToPool,
    libraryDrag,
    dragRows,
    dragLengthMs,
    startLibraryDrag,
    moveLibraryDrag,
    cancelLibraryDrag,
    dropLibraryDrag,
    tryEffect,
  }
}

export type TracksStore = ReturnType<typeof createTracksStore>
