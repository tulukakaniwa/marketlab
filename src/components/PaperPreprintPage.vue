<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import wittyHtml from '../../public/paper/index.html?raw'
import mathfinHtml from '../../public/paper/mathfin.html?raw'

const EDITIONS = {
  witty: {
    id: 'witty',
    src: '/paper/index.html',
    html: wittyHtml,
    title: 'arXiv:2611.0XFFv2 [q-fin.TR] · 实战冷幽默版 [Witty]',
    frameTitle: 'arXiv:2611.0XFFv2 — Market Lab Witty Practitioner Preprint',
  },
  mathfin: {
    id: 'mathfin',
    src: '/paper/mathfin.html',
    html: mathfinHtml,
    title: 'Mathematical Finance / SIAM v2.0 · 严谨数理金融版 [MathFin]',
    frameTitle: 'Market Lab v2.0 — Formal Mathematical Finance Edition',
  },
}

function resolveEditionFromLocation(loc = typeof window !== 'undefined' ? window.location : null) {
  if (!loc) return 'witty'
  const params = new URLSearchParams(loc.search || '')
  if (params.get('edition') === 'mathfin') return 'mathfin'
  if ((loc.pathname || '').endsWith('/mathfin.html')) return 'mathfin'
  return 'witty'
}

const emit = defineEmits(['back'])
const frameRef = ref(null)
const edition = ref(resolveEditionFromLocation())
const activeEdition = computed(() => EDITIONS[edition.value])

function setEdition(next) {
  if (!EDITIONS[next] || edition.value === next) return
  edition.value = next
  if (typeof window !== 'undefined') {
    const url = new URL(window.location.href)
    if (url.pathname.startsWith('/paper/')) {
      url.pathname = EDITIONS[next].src
    } else if (url.searchParams.get('view') === 'paper') {
      if (next === 'mathfin') url.searchParams.set('edition', 'mathfin')
      else url.searchParams.delete('edition')
    }
    window.history.replaceState({ surface: 'paper', edition: next }, '', `${url.pathname}${url.search}${url.hash}`)
  }
}

function bindFrameNavigation() {
  try {
    const doc = frameRef.value?.contentDocument
    if (!doc || doc.__paperBound) return
    doc.__paperBound = true
    doc.addEventListener('click', (event) => {
      const anchor = event.target?.closest?.('a[href]')
      if (!anchor) return
      const href = anchor.getAttribute('href') || ''
      if (href.includes('mathfin.html')) {
        event.preventDefault()
        setEdition('mathfin')
      } else if (href.includes('/paper/index.html') || href === './index.html') {
        event.preventDefault()
        setEdition('witty')
      } else if (href === '/' || href === '../') {
        event.preventDefault()
        emit('back')
      }
    })
  } catch {
    // Ignore cross-context inspection errors in restricted test environments.
  }
}

function onPopState() {
  edition.value = resolveEditionFromLocation()
}

onMounted(() => {
  if (typeof window !== 'undefined') {
    edition.value = resolveEditionFromLocation(window.location)
    window.addEventListener('popstate', onPopState)
  }
})

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('popstate', onPopState)
  }
})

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
      :srcdoc="activeEdition.html"
      :title="activeEdition.frameTitle"
      @load="bindFrameNavigation"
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
