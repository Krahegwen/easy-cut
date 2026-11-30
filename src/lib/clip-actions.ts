// Lo que se hace con el trozo elegido en «Tu vídeo» (la barra de lo elegido y los atajos de la pantalla comparten
// esto): empezar, terminar y partir en la línea, a una esquina, arreglarlo, copiar y pegar, buscar su vídeo.
import { computed } from 'vue'
import { clipDurationMs, clipStartTimes, isTrackMediaPath, removeCover } from '../domain'
import { store, tracks } from '../store'
import { pasteFromClipboard } from './add-videos'
import { reapplyPauses } from './pauses'

export interface ClipActionsHost {
  /** Mueve la línea (la vista previa) a ese instante del vídeo. */
  seek: (ms: number) => void
  /** Para la vista previa (antes de cambiar de pantalla o de abrir un diálogo). */
  pause: () => void
}

export function useClipActions(host: ClipActionsHost) {
  const clip = computed(() => store.selectedClip.value)
  const index = computed(() => store.selectedIndex.value)
  const count = computed(() => store.project.value.clips.length)
  const clipMissing = computed(() => !!clip.value && !!store.missing.value[clip.value.sourcePath])
  const clipCoverMissing = computed(() => !!clip.value && !clipMissing.value && store.coverMissing(clip.value))

  /** Dónde empieza y acaba en el vídeo el trozo elegido. */
  const clipTimes = computed(() => {
    const i = index.value
    if (i < 0) return null
    const start = clipStartTimes(store.project.value)[i] ?? 0
    return { start, end: start + clipDurationMs(store.project.value.clips[i]!) }
  })
  /** ¿La línea está dentro del trozo elegido (no en sus bordes)? E, T y P solo valen entonces. */
  const lineInClip = computed(() => {
    const t = clipTimes.value
    const at = tracks.playheadMs.value
    return !!t && at > t.start + 200 && at < t.end - 200
  })
  const lineHint = computed(() => (lineInClip.value ? '' : ` (pon la línea dentro del trozo ${index.value + 1})`))

  function startHere() {
    const c = clip.value
    if (!c) return
    const start = clipTimes.value?.start ?? 0
    if (tracks.trimClipAt(c.id, 'start', tracks.playheadMs.value, (p) => reapplyPauses(p, c.id))) host.seek(start)
  }
  function endHere() {
    const c = clip.value
    if (c) tracks.trimClipAt(c.id, 'end', tracks.playheadMs.value, (p) => reapplyPauses(p, c.id))
  }
  function splitHere() {
    const c = clip.value
    if (c) tracks.splitClipAt(c.id, tracks.playheadMs.value)
  }

  /** Solo con imagen propia y la línea en el trozo. */
  const canCorner = computed(
    () =>
      !!clip.value &&
      clip.value.sourceHasVideo &&
      !clipMissing.value &&
      !!clipTimes.value &&
      tracks.playheadMs.value >= clipTimes.value.start &&
      tracks.playheadMs.value <= clipTimes.value.end,
  )
  const cornerLabel = computed(() => (clip.value && tracks.cornerMove(clip.value.id) === 'to-full' ? 'Volver a pantalla completa aquí' : 'Llevar a una esquina aquí'))
  function cornerHere() {
    const c = clip.value
    if (!c) return
    host.pause()
    void tracks.cornerHere(c.id)
  }

  const canFix = computed(() => !!clip.value && !clipMissing.value)
  function fix() {
    if (!clip.value) return
    host.pause()
    store.openClipEditor(clip.value.id)
  }

  function copy() {
    if (clip.value) void store.copyClip(clip.value.id)
  }

  /**
   * Ctrl+V: con un sonido o efecto elegido, los ficheros copiados en el Explorador van a las pistas, donde está la
   * línea; si no, como siempre (al final, como trozos, o el trozo copiado).
   */
  async function paste() {
    host.pause()
    if (tracks.selectedItem.value) {
      const source = await store.pasteSource()
      if (source.kind === 'files' || source.kind === 'not-media') {
        const sys = store.systemClipboard.value
        const paths = sys ? sys.paths.filter(isTrackMediaPath) : []
        if (paths.length) {
          await tracks.addFiles(paths, tracks.playheadMs.value)
          return
        }
      }
    }
    void pasteFromClipboard()
  }

  /** Quita el vídeo de encima que no se encuentra, sin perder el trozo. */
  function dropLostCover() {
    const c = clip.value
    if (c) store.apply((p) => removeCover(p, c.id))
  }

  function remove() {
    if (clip.value) store.removeClip(clip.value.id)
  }

  return {
    clip,
    index,
    count,
    clipMissing,
    clipCoverMissing,
    clipTimes,
    lineInClip,
    lineHint,
    startHere,
    endHere,
    splitHere,
    canCorner,
    cornerLabel,
    cornerHere,
    canFix,
    fix,
    copy,
    paste,
    dropLostCover,
    remove,
  }
}

export type ClipActions = ReturnType<typeof useClipActions>
