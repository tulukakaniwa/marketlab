import { mount } from '@vue/test-utils'
import { defineComponent, h, markRaw, onBeforeUnmount, reactive, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ChartWorkspace from '../ChartWorkspace.vue'

const state = vi.hoisted(() => ({
  workspaces: [],
  lab: null,
  fallback: vi.fn(),
  confirmReady: vi.fn(),
}))

vi.mock('../../stores/labStore.js', () => ({
  useLabStore: () => state.lab,
}))

vi.mock('../../composables/useChartWorkspace.js', () => ({
  useChartWorkspace() {
    const engine = markRaw(
      defineComponent({
        name: 'TestNativeChart',
        props: {
          impactMap: { type: Object, default: null },
          theme: { type: String, default: 'light' },
        },
        emits: ['ready', 'loading-change', 'fatal-error', 'open-market-impact', 'open-portfolio-rotation'],
        setup(_props, { emit }) {
          const history = ref(0)
          const session = { scope: state.lab.sourceKey, disposed: false }
          state.workspaces.push(session)
          onBeforeUnmount(() => {
            session.disposed = true
          })
          return () =>
            h(
              'button',
              {
                onClick: () => {
                  history.value++
                  emit('open-portfolio-rotation')
                },
              },
              `history:${history.value}`,
            )
        },
      }),
    )
    return {
      activeComponent: ref(engine),
      displayEngine: ref('vela'),
      engine: ref('vela'),
      requestedEngine: ref(null),
      loading: ref(false),
      fallbackError: ref(''),
      confirmReady: state.confirmReady,
      fallback: state.fallback,
      selectEngine: vi.fn(),
      retry: vi.fn(),
    }
  },
}))

beforeEach(() => {
  state.workspaces.length = 0
  state.fallback.mockClear()
  state.confirmReady.mockClear()
  state.lab = reactive({
    sourceKey: 'BTC',
    activeRows: [],
  })
})

describe('ChartWorkspace Pinia-backed lifecycle', () => {
  it('routes lifecycle events to useChartWorkspace and forwards modal actions without 26-prop pass-through', async () => {
    const wrapper = mount(ChartWorkspace, {
      props: { theme: 'dark', impactMap: null },
    })
    const engine = wrapper.getComponent({ name: 'TestNativeChart' })
    expect(engine.props('theme')).toBe('dark')
    engine.vm.$emit('ready')
    expect(state.confirmReady).toHaveBeenCalledOnce()
    engine.vm.$emit('loading-change', true)
    engine.vm.$emit('fatal-error', new Error('unavailable'))
    expect(state.fallback).toHaveBeenCalledOnce()
    await wrapper.get('button').trigger('click')
    expect(wrapper.emitted('open-portfolio-rotation')).toHaveLength(1)
    wrapper.unmount()
  })

  it('keeps chart session for data updates and creates a fresh native session for another sourceKey', async () => {
    const wrapper = mount(ChartWorkspace)
    await wrapper.get('button').trigger('click')
    expect(wrapper.text()).toBe('history:1')
    state.lab.activeRows = [{ date: '2026-10-08', close: 10 }]
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toBe('history:1')
    expect(state.workspaces).toHaveLength(1)
    state.lab.sourceKey = '600519'
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toBe('history:0')
    expect(state.workspaces[0]).toEqual({ scope: 'BTC', disposed: true })
    expect(state.workspaces[1]).toEqual({ scope: '600519', disposed: false })
    wrapper.unmount()
    expect(state.workspaces[1].disposed).toBe(true)
  })
})
