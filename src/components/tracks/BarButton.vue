<script setup lang="ts">
// Un botón de la barra de lo elegido (o su fila en el menú «Más»): icono (o el dibujito de una curva), texto, valor
// y la tecla dibujada. Con `measure`, una copia invisible para medir lo que ocupa (sin testid ni foco; `data-for` dice
// de cuál es, para las pruebas: así se lee un botón aunque esté en «Más»).
import AppIcon from '../AppIcon.vue'
import CurveIcon from '../CurveIcon.vue'
import KeyHint from '../KeyHint.vue'
import type { BarAction } from './bar-actions'

defineProps<{ action: BarAction; measure?: boolean; menu?: boolean; expanded?: boolean }>()
defineEmits<{ press: [el: HTMLElement] }>()
</script>

<template>
  <button
    class="btn bar-btn"
    :class="[action.kind ?? '', { selected: action.selected, 'menu-item': menu }]"
    type="button"
    :role="menu ? 'menuitem' : undefined"
    :disabled="action.disabled"
    :aria-pressed="!menu && action.pressed !== undefined ? action.pressed : undefined"
    :aria-expanded="action.pop && !menu ? expanded : undefined"
    :aria-haspopup="action.pop ? 'dialog' : undefined"
    :aria-label="action.aria ?? action.label"
    :title="action.title ?? action.label"
    :data-testid="measure ? undefined : action.testid"
    :data-for="measure ? action.testid : undefined"
    :data-common="action.common || undefined"
    :data-summary="action.summary"
    :tabindex="measure ? -1 : undefined"
    :aria-hidden="measure ? 'true' : undefined"
    @click="$emit('press', $event.currentTarget as HTMLElement)"
  >
    <CurveIcon v-if="action.curve" :easing="action.curve" :size="26" />
    <AppIcon v-else-if="action.icon" :name="action.icon" />
    <span class="txt" :class="{ 'common-txt': action.common && !menu }">{{ action.text ?? action.label }}</span>
    <span v-if="action.value" class="value">{{ action.value }}</span>
    <KeyHint v-if="action.key" :k="action.key" />
  </button>
</template>
