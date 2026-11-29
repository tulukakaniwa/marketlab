<script setup>
defineProps({
  activeFrame: { type: Object, default: null },
  activeBarIndex: { type: Number, default: 0 },
  totalBars: { type: Number, default: 0 },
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

function modeText(lpMode) {
  if (lpMode === 'lp-carry') return 'LP对冲收租'
  if (lpMode === 'breakout-trend') return '压缩突破右尾'
  if (lpMode === 'pin-sniper') return '插针狙击'
  return '观望等待'
}
</script>

<template>
  <section class="fs-playback" aria-label="K线逐帧回放与算法拆解">
    <div class="fs-transport">
      <button type="button" @click="emit('toggle-play')">{{ playing ? '暂停' : '播放' }}</button>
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

    <div class="fs-stories">
      <article class="fs-story">
        <h3>1. AR(1) 有限分位恢复定理</h3>
        <div class="fs-story-line">
          <span>自回归系数 ρ / 半衰期 HL</span>
          <strong>
            {{ fmtNum(activeFrame?.arCoefficient, 3) }} / {{ fmtNum(activeFrame?.halfLifeBars, 1) }} bars
          </strong>
        </div>
        <div class="fs-story-line">
          <span>有限分位 q=0.68 vs q=0.99 / q→1</span>
          <strong>
            {{ activeFrame?.horizonComparison?.q68Bars ?? '—' }} bars vs
            {{ activeFrame?.horizonComparison?.q99Bars ?? '—' }} bars (+∞)
          </strong>
        </div>
        <div class="fs-story-line">
          <span>当前 q={{ fmtNum(activeFrame?.targetQuantile, 2) }} · 标准化 Z</span>
          <strong>{{ activeFrame?.horizonBars ?? '—' }} bars · Z={{ fmtNum(activeFrame?.zScore, 2) }}</strong>
        </div>
      </article>

      <article class="fs-story">
        <h3>2. √P 等曲率梯队 & FirstPassage 首次穿越</h3>
        <div class="fs-story-line">
          <span>三档限价梯队 [0.25, 0.35, 0.40]</span>
          <strong>
            {{
              activeFrame?.ladder?.rungs?.length
                ? activeFrame.ladder.rungs.map((r) => fmtNum(r.limitPrice, 1)).join(' / ')
                : '—'
            }}
          </strong>
        </div>
        <div class="fs-story-line">
          <span>首次穿越先成交概率 (solveFirstPassage)</span>
          <strong>
            {{
              activeFrame?.ladder?.rungs?.length
                ? activeFrame.ladder.rungs.map((r) => fmtPct(r.fillBeforeTargetProb, 0)).join(' / ')
                : '—'
            }}
          </strong>
        </div>
        <div class="fs-story-line">
          <span>恒定风险预算仓位 / 费用屏障</span>
          <strong>
            {{ fmtPct(activeFrame?.ladder?.constantRiskWeight, 1) }} ·
            {{ activeFrame?.ladder?.feeBarrier?.passed ? '通过 ≥6f' : '未达屏障' }}
          </strong>
        </div>
      </article>

      <article class="fs-story">
        <h3>3. UTC 时段 & 双重置 Session VWAP 状态机</h3>
        <div class="fs-story-line">
          <span>UTC 交易时段 / 归一化量比</span>
          <strong>
            {{ activeFrame?.displaySessionLabel ?? '—' }} · {{ fmtNum(activeFrame?.slotVolumeRatio, 2) }}x
          </strong>
        </div>
        <div class="fs-story-line">
          <span>UTC 24h VWAP / 8h 资金费率锚</span>
          <strong>{{ fmtNum(activeFrame?.utc24hVwap, 2) }} / {{ fmtNum(activeFrame?.funding8hVwap, 2) }}</strong>
        </div>
        <div class="fs-story-line">
          <span>当前状态机动作</span>
          <strong>{{ modeText(activeFrame?.lpMode) }}</strong>
        </div>
      </article>
    </div>
  </section>
</template>
