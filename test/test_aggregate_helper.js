/**
 * 自动化测试：骨料国标筛分表计算与目数/粒径区间一键换算引擎 (aggregateGradationHelper.js)
 */

import { store } from '../src/core/store.js';
import { BENCHMARK_PRESETS } from '../src/core/constants.js';
import { runFullPackingAnalysis, optimizeMixProportions } from '../src/engine/maaPackingMath.js';
import {
  STANDARD_SIEVE_ROWS_MM,
  SIEVE_SAMPLE_PRESETS,
  meshToMicrons,
  computeSieveAnalysis,
  computeMeshOrRangeGradation
} from '../src/engine/aggregateGradationHelper.js';

console.log('=== 开始测试骨料国标筛分表与目数/粒径换算引擎 ===');

// 1. 测试目数-微米查表与插值
if (meshToMicrons(40) !== 425 || meshToMicrons(70) !== 212 || meshToMicrons(200) !== 75) {
  throw new Error('标准目数查表异常');
}
const m55 = meshToMicrons(55);
if (m55 <= 250 || m55 >= 300) {
  throw new Error(`目数插值异常: 55目=${m55}μm`);
}
console.log(`1. 目数对照校验: 40目=${meshToMicrons(40)}μm, 55目=${m55}μm, 70目=${meshToMicrons(70)}μm, 200目=${meshToMicrons(200)}μm`);

// 2. 测试 GB/T 14684 II区天然中河砂在 4 种输入模式下的完全一致性
const sample = SIEVE_SAMPLE_PRESETS.river_zone2;
const massRows = STANDARD_SIEVE_ROWS_MM.map(sz => ({ sieveMm: sz, value: sample.values[sz] }));
const resMass = computeSieveAnalysis({
  rows: massRows,
  inputMode: 'mass_g',
  panValue: sample.panValue,
  aggregateType: sample.aggregateType,
  name: sample.name
});
console.log('2. 国标筛分(mass_g II区河砂):', {
  totalMass: resMass.sieveSummary.totalMass,
  finenessModulus: resMass.sieveSummary.finenessModulus,
  finenessLabel: resMass.sieveSummary.finenessLabel,
  gradationZone: resMass.sieveSummary.gradationZone,
  d10: resMass.materialSpec.d10,
  d50: resMass.materialSpec.d50,
  d90: resMass.materialSpec.d90,
  points: resMass.materialSpec.measuredCurve.length
});

if (!resMass.valid || resMass.sieveSummary.totalMass !== 500) {
  throw new Error('mass_g 总质量核算错误');
}
if (!resMass.sieveSummary.gradationZone.includes('II区')) {
  throw new Error(`II区河砂级配区判定异常: ${resMass.sieveSummary.gradationZone}`);
}
if (resMass.sieveSummary.finenessModulus < 2.3 || resMass.sieveSummary.finenessModulus > 3.0) {
  throw new Error(`II区中砂细度模数应在 2.3~3.0，实际: ${resMass.sieveSummary.finenessModulus}`);
}

// 用同一组数据切换为分计筛余、累计筛余、累计通过率输入，验证结果完全一致
const indRows = resMass.sieveSummary.rows.map(r => ({ sieveMm: r.sieveMm, value: r.individualPct }));
const retRows = resMass.sieveSummary.rows.map(r => ({ sieveMm: r.sieveMm, value: r.cumRetainedPct }));
const passRows = resMass.sieveSummary.rows.map(r => ({ sieveMm: r.sieveMm, value: r.cumPassingPct }));

const resInd = computeSieveAnalysis({ rows: indRows, inputMode: 'individual_pct', panValue: 1.2, aggregateType: 'river_sand' });
const resRet = computeSieveAnalysis({ rows: retRows, inputMode: 'cum_retained_pct', aggregateType: 'river_sand' });
const resPass = computeSieveAnalysis({ rows: passRows, inputMode: 'cum_passing_pct', aggregateType: 'river_sand' });

for (const [label, r] of [['individual_pct', resInd], ['cum_retained_pct', resRet], ['cum_passing_pct', resPass]]) {
  if (Math.abs(r.sieveSummary.finenessModulus - resMass.sieveSummary.finenessModulus) > 0.02 ||
      Math.abs(r.materialSpec.d50 - resMass.materialSpec.d50) > 2) {
    throw new Error(`${label} 模式换算与 mass_g 不一致`);
  }
}
console.log('3. 四种筛分输入模式 (mass_g / individual_pct / cum_retained_pct / cum_passing_pct) 校验完全一致');

// 4. 测试 5-8mm 粗骨料筛分识别
const caSample = SIEVE_SAMPLE_PRESETS.basalt_ca_5_8;
const caRows = Object.entries(caSample.values).map(([k, v]) => ({ sieveMm: Number(k), value: v }));
const resCa = computeSieveAnalysis({
  rows: caRows,
  inputMode: 'mass_g',
  panValue: 0,
  aggregateType: 'basalt_ca',
  name: caSample.name
});
console.log('4. 粗骨料筛分校验:', {
  subType: resCa.materialSpec.subType,
  finenessModulus: resCa.sieveSummary.finenessModulus,
  d50: resCa.materialSpec.d50
});
if (resCa.materialSpec.subType !== 'coarseAggregate' || resCa.sieveSummary.finenessModulus !== null) {
  throw new Error('粗骨料筛分判定异常');
}

// 5. 测试目数/粒径区间一键换算（含倒序输入与筛分严密度单调性）
const mesh40_70 = computeMeshOrRangeGradation({ mode: 'mesh', minVal: 40, maxVal: 70, tightness: 'standard', aggregateType: 'quartz_sand' });
const mesh70_40 = computeMeshOrRangeGradation({ mode: 'mesh', minVal: 70, maxVal: 40, tightness: 'standard', aggregateType: 'quartz_sand' });
const meshStrict = computeMeshOrRangeGradation({ mode: 'mesh', minVal: 40, maxVal: 70, tightness: 'strict', aggregateType: 'quartz_sand' });
const meshWide = computeMeshOrRangeGradation({ mode: 'mesh', minVal: 40, maxVal: 70, tightness: 'wide', aggregateType: 'quartz_sand' });
const mm5_8 = computeMeshOrRangeGradation({ mode: 'mm', minVal: 5.0, maxVal: 8.0, tightness: 'standard', aggregateType: 'basalt_ca' });

console.log('5. 目数/毫米区间换算校验:', {
  mesh40_70_d50: mesh40_70.materialSpec.d50,
  strict_ratio: Number((meshStrict.materialSpec.d90 / meshStrict.materialSpec.d10).toFixed(2)),
  wide_ratio: Number((meshWide.materialSpec.d90 / meshWide.materialSpec.d10).toFixed(2)),
  mm5_8_d50: mm5_8.materialSpec.d50
});

if (mesh40_70.materialSpec.d50 !== mesh70_40.materialSpec.d50) {
  throw new Error('目数倒序输入结果不一致');
}
if (mesh40_70.materialSpec.d50 < 250 || mesh40_70.materialSpec.d50 > 350) {
  throw new Error(`40-70目 D50 异常: ${mesh40_70.materialSpec.d50}`);
}
if ((meshStrict.materialSpec.d90 / meshStrict.materialSpec.d10) >= (meshWide.materialSpec.d90 / meshWide.materialSpec.d10)) {
  throw new Error('精筛窄级配跨度应当小于宽级配');
}
if (mm5_8.materialSpec.subType !== 'coarseAggregate' || mm5_8.materialSpec.d50 < 5500 || mm5_8.materialSpec.d50 > 7000) {
  throw new Error(`5-8mm 粗骨料换算异常: ${mm5_8.materialSpec.d50}`);
}

// 6. 测试生成的骨料材料直接接入 Store 与 MAA+CPM 引擎
store.applyPreset(BENCHMARK_PRESETS[0]);
const addedSieve = store.addCustomMaterial(resMass.materialSpec);
const addedMesh = store.addCustomMaterial(mesh40_70.materialSpec);
const st = store.getState();
const analysis = runFullPackingAnalysis(st.materials, st.qModulus, st.waterBinderRatio, st.dMin, st.dMax, st.curingRegime, st.compactionRegime, st.specimenSize);
const opt = optimizeMixProportions(st.materials, st.qModulus);
if (!Number.isFinite(analysis.packingDensity) || !Number.isFinite(analysis.predictedStrengthMPa) || !opt?.optimizedMasses) {
  throw new Error('导入筛分/目数骨料后 MAA+CPM 分析或寻优异常');
}
store.removeMaterial(addedSieve.id);
store.removeMaterial(addedMesh.id);
console.log('6. Store 与 MAA+CPM 引擎集成计算正常: Φ=' + analysis.packingDensity + ', f_c=' + analysis.predictedStrengthMPa + ' MPa');

console.log('=== 骨料国标筛分表与目数/粒径换算引擎所有单元测试全部通过! ===\n');
