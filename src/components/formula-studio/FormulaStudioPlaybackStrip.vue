<script setup>
defineProps({
  activeFrame: { type: Object, default: null },
  activeBarIndex: { type: Number, default: 0 },
  totalBars: { type: Number, default: 0 },
  bookmarks: { type: Array, default: () => [] },
  playing: { type: Boolean, default: false },
  speed: { type: Number, default: 4 },
})

const emit = defineEmits(['toggle-play', 'step', 'seek', 'jump-latest', 'set-speed'])

function fmtNum(v, digits = 2) {
  return Number.isFinite(v) ? v.toFixed(digits) : '—'
}

function fmtPct(v, digits = 1) {
  return Number.isFinite(v) ? `${(v * 100).toFixed(digits)}%` : '—'
}

function modeText(lpMode, side) {
  const dir = side === 'sell' ? '空头' : '多头'
  if (lpMode === 'lp-carry') return '双边做市'
  if (lpMode === 'breakout-trend') return `压缩突破 (${dir})`
  if (lpMode === 'pin-sniper') return `偏离承接 (${dir})`
  return '观望等待'
}
</script>

<template>
  <section class="fs-playback" aria-label="K线逐帧回放与关键事件导航">
    <div class="fs-transport">
      <button type="button" @click="emit('toggle-play')">{{ playing ? '暂停' : '播放' }}</button>
      <button type="button" @click="emit('step', -1)">上一帧</button>
      <button type="button" @click="emit('step', 1)">单步 Step</button>
      <button type="button" @click="emit('jump-latest')">回到最新 Bar</button>
      <select aria-label="回放速度" :value="speed" @change="emit('set-speed', Number($event.target.value))">
        <option :value="1">1 bar/s</option>
        <option :value="4">4 bar/s</option>
        <option :value="10">10 bar/s</option>
      </select>
      <input
        class="fs-scrubber"
        type="range"
        aria-label="K线时间轴位置"
        :min="0"
        :max="Math.max(0, totalBars - 1)"
        :value="activeBarIndex"
        @input="emit('seek', Number($event.target.value))"
      />
      <span class="fs-badge">
        Bar {{ totalBars ? activeBarIndex + 1 : 0 }} / {{ totalBars }} · {{ activeFrame?.date ?? '—' }}
      </span>
    </div>

    <div v-if="bookmarks.length" class="fs-bookmarks" role="group" aria-label="历史关键事件书签">
      <span class="fs-bookmark-label">战术关键帧：</span>
      <button
        v-for="bm in bookmarks"
        :key="`${bm.kind}-${bm.index}`"
        type="button"
        class="fs-bookmark-btn"
        :class="{ active: bm.index === activeBarIndex }"
        @click="emit('seek', bm.index)"
      >
        {{ bm.label }} (#{{ bm.index + 1 }})
      </button>
    </div>

    <div class="fs-stories">
      <article class="fs-story">
        <h3>1. 正交漂移分解 κ_{P,adj} & 有限分位</h3>
        <div class="fs-story-line">
          <span>正交 κ_P / ρ_P / 半衰 HL_P</span>
          <strong>
            {{ fmtNum(activeFrame?.kappaPAdj, 3) }} / {{ fmtNum(activeFrame?.rhoPAdj, 3) }} /
            {{ fmtNum(activeFrame?.halfLifeBars, 1) }}b
          </strong>
        </div>
        <div class="fs-story-line">
          <span>有限分位 q=0.68 vs q=0.99 / 锚同漂</span>
          <strong>
            {{ activeFrame?.horizonComparison?.q68Bars ?? '—' }}b vs
            {{ activeFrame?.horizonComparison?.q99Bars ?? '—' }}b ·
            {{ activeFrame?.anchorCollapseDetected ? '拦截' : '正常' }}
          </strong>
        </div>
        <div class="fs-story-line">
          <span>当前 q={{ fmtNum(activeFrame?.targetQuantile, 2) }} · 标准化 Z</span>
          <strong>{{ activeFrame?.horizonBars ?? '—' }} bars · Z={{ fmtNum(activeFrame?.zScore, 2) }}</strong>
        </div>
      </article>

      <article class="fs-story">
        <h3>2. 条件最优 √P 梯队 w* & OU 双吸收壁</h3>
        <div class="fs-story-line">
          <span>动态最优权重 w* ({{ activeFrame?.side === 'sell' ? '卖方' : '买方' }})</span>
          <strong>
            {{
              activeFrame?.ladder?.rungs?.length
                ? activeFrame.ladder.rungs.map((r) => fmtPct(r.weight, 0)).join(' / ')
                : '—'
            }}
          </strong>
        </div>
        <div class="fs-story-line">
          <span>OU 吸收壁先盈 u(P) / 触档率</span>
          <strong>
            {{ fmtPct(activeFrame?.ouPassage?.uTargetProb, 1) }} ·
            {{
              activeFrame?.ladder?.rungs?.length
                ? activeFrame.ladder.rungs.map((r) => fmtPct(r.fillProb, 0)).join('/')
                : '—'
            }}
          </strong>
        </div>
        <div class="fs-story-line">
          <span>YZ 跳空底垫仓位 / 费用屏障</span>
          <strong>
            {{ fmtPct(activeFrame?.ladder?.constantRiskWeight, 1) }} ·
            {{ activeFrame?.ladder?.feeBarrier?.passed ? '通过 ≥6f' : '未达屏障' }}
          </strong>
        </div>
      </article>

      <article class="fs-story">
        <h3>3. UTC 时段 & 双账本状态机</h3>
        <div class="fs-story-line">
          <span>UTC 交易时段 / Kish N_eff</span>
          <strong> {{ activeFrame?.displaySessionLabel ?? '—' }} · N_eff={{ fmtNum(activeFrame?.nEff, 1) }} </strong>
        </div>
        <div class="fs-story-line">
          <span>账本 {{ activeFrame?.ledgerMode ?? 'cex-perp-mm' }} 净收益</span>
          <strong>{{ fmtNum((activeFrame?.netCarryPerBar ?? 0) * 1e4, 2) }} bps/bar</strong>
        </div>
        <div class="fs-story-line">
          <span>当前状态机动作</span>
          <strong>{{ modeText(activeFrame?.lpMode, activeFrame?.side) }}</strong>
        </div>
      </article>
    </div>
  </section>
</template>
