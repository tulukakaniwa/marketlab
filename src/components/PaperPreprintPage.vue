<script setup>
import { ref } from 'vue'

const emit = defineEmits(['back'])
const frameRef = ref(null)

function printPaper() {
  const win = frameRef.value?.contentWindow
  if (win && typeof win.print === 'function') {
    win.focus()
    win.print()
  } else if (typeof window !== 'undefined') {
    window.open('/paper/index.html', '_blank', 'noopener')
  }
}
</script>

<template>
  <main class="paper-surface">
    <header class="paper-surface-bar">
      <a href="./" class="paper-surface-back" @click.prevent="emit('back')">← Market Lab 工作台</a>
      <span class="paper-surface-title">arXiv:2611.0XFFv1 [q-fin.TR] · 二阶跨市场量化状态机预印本</span>
      <div class="paper-surface-actions">
        <button type="button" class="paper-surface-btn" @click="printPaper">打印 / 导出 PDF</button>
        <a href="/paper/index.html" target="_blank" rel="noopener" class="paper-surface-ext">独立页面打开 →</a>
      </div>
    </header>
    <iframe
      ref="frameRef"
      class="paper-surface-frame"
      src="/paper/index.html"
      title="arXiv:2611.0XFFv1 — Market Lab Quantitative Preprint"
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
.paper-surface-title {
  font-family: var(--mono);
  font-size: 0.74rem;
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
@media (max-width: 640px) {
  .paper-surface-title {
    display: none;
  }
}
</style>
