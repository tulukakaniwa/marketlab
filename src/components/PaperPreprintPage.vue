<script setup>
import { computed, ref } from 'vue'

const EDITIONS = {
  witty: {
    id: 'witty',
    src: '/paper/index.html',
    title: 'arXiv:2611.0XFFv2 [q-fin.TR] · 实战冷幽默版 [Witty]',
    frameTitle: 'arXiv:2611.0XFFv2 — Market Lab Witty Practitioner Preprint',
  },
  mathfin: {
    id: 'mathfin',
    src: '/paper/mathfin.html',
    title: 'Mathematical Finance / SIAM v2.0 · 严谨数理金融版 [MathFin]',
    frameTitle: 'Market Lab v2.0 — Formal Mathematical Finance Edition',
  },
}

const emit = defineEmits(['back'])
const frameRef = ref(null)
const edition = ref('witty')
const activeEdition = computed(() => EDITIONS[edition.value])

function setEdition(next) {
  if (EDITIONS[next] && edition.value !== next) {
    edition.value = next
  }
}

function syncEditionFromFrame() {
  try {
    const pathname = frameRef.value?.contentWindow?.location?.pathname || ''
    if (pathname.endsWith('/paper/mathfin.html')) {
      edition.value = 'mathfin'
    } else if (pathname.endsWith('/paper/index.html') || pathname.endsWith('/paper/')) {
      edition.value = 'witty'
    }
  } catch {
    // Ignore cross-context inspection errors in test/sandboxed environments.
  }
}

function printPaper() {
  const win = frameRef.value?.contentWindow
  if (win && typeof win.print === 'function') {
    win.focus()
    win.print()
  } else if (typeof window !== 'undefined') {
    window.open(activeEdition.value.src, '_blank', 'noopener')
  }
}
</script>

<template>
  <main class="paper-surface">
    <header class="paper-surface-bar">
      <a href="./" class="paper-surface-back" @click.prevent="emit('back')">← Market Lab 工作台</a>
      <div class="paper-edition-switch" role="group" aria-label="论文版本切换">
        <button
          type="button"
          class="paper-edition-btn"
          :class="{ active: edition === 'witty' }"
          :aria-pressed="edition === 'witty'"
          @click="setEdition('witty')"
        >
          实战冷幽默版 [Witty]
        </button>
        <button
          type="button"
          class="paper-edition-btn"
          :class="{ active: edition === 'mathfin' }"
          :aria-pressed="edition === 'mathfin'"
          @click="setEdition('mathfin')"
        >
          严谨数理金融版 [MathFin]
        </button>
      </div>
      <span class="paper-surface-title">{{ activeEdition.title }}</span>
      <div class="paper-surface-actions">
        <button type="button" class="paper-surface-btn" @click="printPaper">打印 / 导出 PDF</button>
        <a :href="activeEdition.src" target="_blank" rel="noopener" class="paper-surface-ext">独立页面打开 →</a>
      </div>
    </header>
    <iframe
      ref="frameRef"
      class="paper-surface-frame"
      :src="activeEdition.src"
      :title="activeEdition.frameTitle"
      @load="syncEditionFromFrame"
    />
  </main>
</template>

<style scoped>
.paper-surface {
  display: flex;
  flex-direction: column;
  height: 100vh;
  width: 100%;
  background: var(--bg);
  color: var(--ink);
}
.paper-surface-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 16px;
  border-bottom: 1px solid var(--line);
  background: var(--panel);
  font-size: 0.78rem;
  flex-shrink: 0;
}
.paper-surface-back {
  color: var(--green);
  font-weight: 600;
  text-decoration: none;
  white-space: nowrap;
}
.paper-edition-switch {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px;
  border-radius: var(--r-sm);
  border: 1px solid var(--line);
  background: var(--surface);
  flex-shrink: 0;
}
.paper-edition-btn {
  padding: 3px 9px;
  border: none;
  border-radius: 3px;
  background: transparent;
  color: var(--muted);
  font-size: 0.72rem;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}
.paper-edition-btn.active {
  background: var(--blue);
  color: #fff;
}
.paper-surface-title {
  font-family: var(--mono);
  font-size: 0.73rem;
  color: var(--muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.paper-surface-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}
.paper-surface-btn {
  padding: 4px 10px;
  border-radius: var(--r-sm);
  border: 1px solid var(--line);
  background: var(--surface);
  color: var(--ink);
  font-size: 0.74rem;
  cursor: pointer;
}
.paper-surface-btn:hover {
  border-color: var(--blue);
}
.paper-surface-ext {
  color: var(--blue);
  font-weight: 600;
  text-decoration: none;
  white-space: nowrap;
}
.paper-surface-frame {
  flex: 1;
  width: 100%;
  border: none;
  background: #ecebe6;
}
@media (max-width: 820px) {
  .paper-surface-title {
    display: none;
  }
}
</style>
