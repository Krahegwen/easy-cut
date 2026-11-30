// Guardar efectos con forma propia (los vídeos de un collage): el recuadro con su forma, el fichero dentro con
// «cover» (recortado con su encuadre) o «contain» (lo que sobra, transparente), quietos o moviéndose, en «Normal»
// y en «Como luz»; y que un vídeo de una pista de efectos suena con su volumen.
import { describe, expect, it } from 'vitest'
import { cellPieces, layoutById } from './collage'
import { buildExportCommand, buildSoundExportCommand } from './ffmpeg-args'
import { addMark, setBoxAt } from './keyframes'
import { addClip, createClip, createProject, type EffectLook, type MediaInfo, type Project } from './project'
import { fakeMedia } from './test-helpers'
import { createItem, insertInNewEffectTracks, updateEffectLook } from './tracks'

const base = fakeMedia({ path: 'C:\\v\\base.mp4', durationMs: 12_000 })
const tall = fakeMedia({ path: 'C:\\c\\alto.mp4', durationMs: 8000, width: 1080, height: 1920, hasAudio: true })
const wide = fakeMedia({ path: 'C:\\c\\ancho.mp4', durationMs: 6000, hasAudio: false })
const media: Record<string, MediaInfo> = Object.fromEntries([base, tall, wide].map((m) => [m.path, m]))

/** Un trozo de 12 s y «Uno al lado del otro» a los 2 s: a la izquierda el vertical, a la derecha el horizontal. */
function collage(look: Partial<EffectLook>[] = [{}, {}], volumes = [1, 0]): Project {
  const pieces = cellPieces(layoutById('side-by-side')!, 1920, 1080)
  const files = [tall, wide]
  const p = addClip(createProject(), createClip(base, 'a'))
  const res = insertInNewEffectTracks(
    p,
    pieces.map((piece, k) => ({
      item: createItem({
        id: `c${k + 1}`,
        kind: 'effect',
        source: { type: 'file', path: files[k]!.path },
        name: `c${k + 1}`,
        sourceDurationMs: files[k]!.durationMs,
        hasAudio: files[k]!.hasAudio,
        defaults: { volume: volumes[k], look: { fit: 'cover', box: piece.box, shape: { ...piece.shape, panX: 0, panY: 0 }, ...look[k] } },
      }),
      trackId: `t${k + 1}`,
      trackName: `t${k + 1}`,
    })),
    2000,
  )
  if (!res.ok) throw new Error('no cabe')
  return res.project
}

describe('guardar un efecto con forma propia', () => {
  it('«cover»: escalado para cubrir su recuadro y recortado con su encuadre, puesto en su hueco', () => {
    const f = buildExportCommand(collage(), media, 'youtube', 'libx264', 'o.mp4').filterComplex
    // El hueco de la izquierda: 956×1080 (pares). El vertical (1080×1920) lo cubre a lo ancho: 956×1700, recortado
    // al centro.
    expect(f).toContain('scale=956:1700:flags=bicubic,crop=956:1080:0:310,format=gbrap')
    expect(f).toMatch(/overlay=x=0:y=0:format=gbrp:eof_action=pass/)
    // El de la derecha, a 964 px (la rendija de 8 px en medio no se pinta: se ve el vídeo de debajo).
    expect(f).toContain('scale=1920:1080:flags=bicubic,crop=956:1080:482:0,format=gbrap')
    expect(f).toMatch(/overlay=x=964:y=0:format=gbrp/)
    // Ni xstack ni colores de relleno.
    expect(f).not.toContain('xstack')
  })

  it('el encuadre elige qué parte se ve', () => {
    const f = buildExportCommand(collage([{}, { shape: { width: 0.4977, height: 1, panX: -1, panY: 0 } }]), media, 'youtube', 'libx264', 'o.mp4').filterComplex
    expect(f).toContain('scale=1920:1080:flags=bicubic,crop=956:1080:0:0')
  })

  it('«contain»: entero y centrado; lo que sobra, transparente (se ve lo de debajo)', () => {
    const f = buildExportCommand(collage([{}, { fit: 'contain' }]), media, 'youtube', 'libx264', 'o.mp4').filterComplex
    expect(f).toContain('scale=956:538:flags=bicubic,format=gbrap,pad=956:1080:0:272:color=black@0')
  })

  it('«Como luz» con «contain»: alrededor, negro (que en modo screen no cambia nada)', () => {
    const f = buildExportCommand(collage([{}, { fit: 'contain', mix: 'light' }]), media, 'youtube', 'libx264', 'o.mp4').filterComplex
    expect(f).toContain('scale=956:538:flags=bicubic,pad=956:1080:0:272:black')
    expect(f).toContain('blend=all_mode=screen')
  })

  it('moviéndose: primero el recuadro con su forma (al tamaño más grande) y luego el escalado de cada fotograma', () => {
    let p = collage()
    p = updateEffectLook(p, 'c1', (l) => setBoxAt(addMark(l, 0), 2000, { scale: 0.5 }))
    const f = buildExportCommand(p, media, 'youtube', 'libx264', 'o.mp4').filterComplex
    expect(f).toMatch(/scale=956:1700:flags=bicubic,crop=956:1080:0:310,format=gbrap,.*scale=w='max\(2,955\.\d+\*\(/)
    expect(f).toMatch(/overlay=x='main_w\*\(/)
  })

  it('sin forma, exactamente lo de antes (un efecto a pantalla completa)', () => {
    const f = buildExportCommand(collage([{ shape: null, box: { x: 0.5, y: 0.5, scale: 1 } }, { shape: null }]), media, 'youtube', 'libx264', 'o.mp4').filterComplex
    expect(f).not.toContain('crop=956')
    expect(f).toContain('scale=1920:3414:flags=bicubic,format=gbrap')
  })

  it('un vídeo de una pista de efectos suena con su volumen (también en «Solo el sonido»); uno a 0, no', () => {
    const cmd = buildExportCommand(collage(), media, 'youtube', 'libx264', 'o.mp4')
    expect(cmd.filterComplex).toContain('[amain][t0]amix=inputs=2:normalize=0')
    expect(cmd.filterComplex).toContain('adelay=delays=96000S:all=1[t0]')
    const at = cmd.args.lastIndexOf(tall.path)
    expect(cmd.args[at - 1]).toBe('-i')
    const sound = buildSoundExportCommand(collage([{}, {}], [0.5, 0]), media, 'o.m4a')
    expect(sound.filterComplex).toContain('volume=0.5')
    expect(sound.args).not.toContain(wide.path)
  })
})
