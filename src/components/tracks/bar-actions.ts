// Qué es un botón de la barra de lo elegido (ver SelectionBar.vue): se describe con datos para pintarlo en la barra o,
// si no cabe, en el menú «Más», y para medirlo.
import type { MotionEasing } from '../../domain'
import type { IconName } from '../icons'

/** Desplegables de la barra. */
export type BarPop = 'volume' | 'mix' | 'opacity' | 'fades' | 'travel' | 'clip-fades'

export interface BarAction {
  id: string
  testid: string
  /** Nombre del botón (accesible, título y fila del menú). */
  label: string
  /** Lo que se lee en el botón, si no es `label`. */
  text?: string
  icon?: IconName
  /** En vez del icono, el dibujito de una curva. */
  curve?: MotionEasing | null
  /** Tecla dibujada. */
  key?: string
  title?: string
  aria?: string
  /** Un valor que se ve junto al texto («80 %»). */
  value?: string
  disabled?: boolean
  pressed?: boolean
  selected?: boolean
  kind?: 'primary' | 'danger'
  /** Uno de los botones comunes a todos los tipos (siempre en el mismo sitio): aparecer, empieza / termina, partir, quitar. */
  common?: 'fades' | 'start' | 'end' | 'split' | 'remove'
  /** Abre un desplegable en vez de hacer algo. */
  pop?: BarPop
  /** Para las pruebas: lo que dice el botón de aparecer. */
  summary?: string
  run?: () => void
}
