import { defineStore } from 'pinia'
import { usePlanning } from '../composables/usePlanning.js'
import { createLabMarketSlice } from './labMarketSlice.js'
import { createLabStrategySlice } from './labStrategySlice.js'
import { createLabRotationSlice } from './labRotationSlice.js'

export const useLabStore = defineStore('lab', () => {
  const planning = usePlanning()
  const marketSlice = createLabMarketSlice(planning)
  let rotationSlice = null
  const strategySlice = createLabStrategySlice(planning, marketSlice, {
    getWoodburyDiagnostics: () => rotationSlice?.rotationResult?.value?.woodburyDiagnostics ?? null,
  })
  rotationSlice = createLabRotationSlice(marketSlice, strategySlice)

  return {
    ...marketSlice,
    ...strategySlice,
    ...rotationSlice,

    setTdpyOverride: planning.setTdpyOverride,
    clearTdpyOverride: planning.clearTdpyOverride,
    setPathUsesScenarioInputs: planning.setPathUsesScenarioInputs,
    setInputField: planning.setInputField,
    patchInput: planning.patchInput,
    setFeatureFlag: planning.setFeatureFlag,
    tdpyOverride: planning.tdpyOverride,

    input: planning.input,
    featureFlags: planning.featureFlags,
    activeFormula: planning.activeFormula,
    activeFormulaId: planning.activeFormulaId,
    activeCapability: planning.activeCapability,
    activeCapabilityId: planning.activeCapabilityId,
    activeCapabilityStages: planning.activeCapabilityStages,
    formulaCapabilities: planning.formulaCapabilities,
    strategyProfileList: planning.strategyProfileList,
    chartStrategyCatalog: planning.chartStrategyCatalog,
    selectCapability: planning.selectCapability,
    selectFormula: planning.selectFormula,

    leftPanelOpen: planning.leftPanelOpen,
    rightPanelOpen: planning.rightPanelOpen,
    activeLeftTab: planning.activeLeftTab,
    toggleLeftPanel: planning.toggleLeftPanel,
    toggleRightPanel: planning.toggleRightPanel,
    leftPanelW: planning.leftPanelW,
    rightPanelW: planning.rightPanelW,
    setLeftPanelW: planning.setLeftPanelW,
    setRightPanelW: planning.setRightPanelW,
    resetLeftPanelW: planning.resetLeftPanelW,
    resetRightPanelW: planning.resetRightPanelW,
  }
})
