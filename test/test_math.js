/**
 * 自动化测试：M3 v3.0 MAA+CPM双核紧密堆积、WFT/PFT流变、4大非线性陷阱、自收缩与NSGA-II多目标优化引擎
 */

import { DEFAULT_SIEVE_AXIS, PRESET_MATERIALS, BENCHMARK_PRESETS, PARTICLE_MORPHOLOGIES } from '../src/core/constants.js';
import { store } from '../src/core/store.js';
import {
  calcRosinRammlerCurve,
  calcMaterialPassingCurve,
  calcQuantileFromCurve,
  calcSauterD32FromCurve,
  calcMAATargetCurve,
  calcSyntheticGradation,
  calcCPMPackingDensity,
  calcAbsoluteVolumeStatus,
  calcAbsoluteVolumeCorrection,
  optimizeMixProportions,
  optimizeMultiObjectiveNSGA2,
  runFullPackingAnalysis
} from '../src/engine/maaPackingMath.js';

console.log('=== 开始测试 M3 v3.0 物理化学机理与多目标优化引擎 ===');

// 1. 测试扩展筛孔轴 (0.02 ~ 10000 μm) 与 Rosin-Rammler 曲线
const nSieves = DEFAULT_SIEVE_AXIS.length;
const cementPsd = PRESET_MATERIALS.cement.psd;
const cementCurve = calcRosinRammlerCurve(cementPsd);
console.log(`1. 筛孔轴点数: ${nSieves} (${DEFAULT_SIEVE_AXIS[0]} ~ ${DEFAULT_SIEVE_AXIS[nSieves - 1]} μm)`);
if (cementCurve.length !== nSieves || cementCurve[0] < 0 || cementCurve[nSieves - 1] > 100) {
  throw new Error('Rosin-Rammler 曲线异常');
}

// 2. 测试 MAA 理想目标曲线
const target = calcMAATargetCurve(0.23, 0.12, 1250);
console.log('2. MAA 曲线首尾校验:', target[0], '->', target[nSieves - 1]);
if (target.length !== nSieves || target[0] !== 0 || target[nSieves - 1] !== 100) {
  throw new Error('MAA 曲线边界不符合预期');
}

// 3. 测试 De Larrard CPM 可压缩堆积模型 (松动效应 a_ij、壁效应 b_ij 与压实指数 K)
const mats = JSON.parse(JSON.stringify(PRESET_MATERIALS));
const cpmSelf = calcCPMPackingDensity(mats, 'self_compacting'); // K = 6.55
const cpmVib = calcCPMPackingDensity(mats, 'vibration');        // K = 7.50
const cpmPress = calcCPMPackingDensity(mats, 'vibro_pressing'); // K = 9.00
console.log(`3. De Larrard CPM 实测堆积密实度 Φ: 自密实(K=6.55)=${cpmSelf.actualPackingPhi}, 振捣(K=7.5)=${cpmVib.actualPackingPhi}, 加压(K=9.0)=${cpmPress.actualPackingPhi}, 虚拟极限 γ=${cpmVib.virtualPackingGamma}`);
if (!(cpmSelf.actualPackingPhi < cpmVib.actualPackingPhi && cpmVib.actualPackingPhi < cpmPress.actualPackingPhi && cpmPress.actualPackingPhi < cpmVib.virtualPackingGamma)) {
  throw new Error('CPM 堆积密实度随压实指数 K 的单调性与虚拟极限 γ 约束不成立');
}

// 4. 遍历验证 6 组文献实证基准配比 (M10 / M07 / M22 / M27 / M30 / M33)
console.log('4. 验证 6 组多源文献实证基准配比 (M01-M36 代表作):');
const presetResults = {};
for (const preset of BENCHMARK_PRESETS) {
  store.applyPreset(preset);
  const st = store.getState();
  const res = runFullPackingAnalysis(
    st.materials,
    st.qModulus,
    st.waterBinderRatio,
    st.dMin,
    st.dMax,
    st.curingRegime,
    st.compactionRegime,
    st.specimenSize
  );
  presetResults[preset.id] = res;
  console.log(`   - [${preset.code}] ${preset.name}:`);
  console.log(`     f_c=${res.predictedStrengthMPa} MPa (${res.strengthGrade}), Flow=${res.predictedFlow} mm (ML=${res.strengthPrediction.mlSurrogate.mlSlumpFlowMm} mm), f_fl=${res.flexuralStrengthMPa} MPa, E_c=${res.elasticModulusGPa} GPa, 90d自收缩=${res.shrinkage90d} με, WFT=${res.waterFilmThickness} μm, PFT=${res.pasteFilmThickness} μm, CI=${res.clinkerIntensityCI} kg/m³·MPa`);
  if (res.predictedFlow < 600 || res.predictedFlow > 800) {
    throw new Error(`[${preset.code}] 扩展度超出常规 UHPC 600~800 mm 合理区间: ${res.predictedFlow}`);
  }
}

// 验证 M10 标准经典配比
if (presetResults['m10-wille-ambient'].predictedStrengthMPa < 130) {
  throw new Error(`M10 标养预测强度异常: ${presetResults['m10-wille-ambient'].predictedStrengthMPa}`);
}
// 验证 M07 90°C 蒸养达到超高强 (>150 MPa) 且低熟料指标 CI < 3.0
if (presetResults['m07-wft-pft-eco'].predictedStrengthMPa < 150 || presetResults['m07-wft-pft-eco'].clinkerIntensityCI >= 3.0) {
  throw new Error(`M07 蒸养预测强度(${presetResults['m07-wft-pft-eco'].predictedStrengthMPa})或 CI(${presetResults['m07-wft-pft-eco'].clinkerIntensityCI}) 不达预期`);
}
// 验证 M27 玄武岩粗骨料生态型配比骨料体积在最佳区间且体现骨架增益
if (presetResults['m27-maa-ca-gold'].strengthPrediction.breakdown.caBonusMPa <= 0) {
  throw new Error(`M27 粗骨料骨架正向贡献应当 > 0, 当前: ${presetResults['m27-maa-ca-gold'].strengthPrediction.breakdown.caBonusMPa}`);
}
// 验证 M22 熟料强度指标 CI < 4.8 kg/(m³·MPa)
if (presetResults['m22-lithium-eco'].clinkerIntensityCI >= 4.8) {
  throw new Error(`M22 低碳配比 CI 应当 < 4.8, 当前: ${presetResults['m22-lithium-eco'].clinkerIntensityCI}`);
}
// 验证 M30 膨胀剂+减缩剂协同 90d 自收缩 <= 100 με
if (presetResults['m30-cfst-low-shrink'].shrinkage90d > 100) {
  throw new Error(`M30 零收缩桥面配比 90d 自收缩应当 <= 100 με, 当前: ${presetResults['m30-cfst-low-shrink'].shrinkage90d}`);
}
// 验证 M33 高体积双钩端钢纤维满足 SH-UHPC 应变硬化判据
if (!presetResults['m33-sh-uhpc-hybrid'].isStrainHardening) {
  throw new Error('M33 应当触发应变硬化 (SH-UHPC)');
}

// 5. 测试报告 4 大非线性负面机理陷阱 (4 Non-linear Traps)
console.log('5. 验证报告 4 大非线性工程陷阱与实时预警:');
store.applyPreset(BENCHMARK_PRESETS[0]); // 重置为 M10
const trapMats = JSON.parse(JSON.stringify(store.getState().materials));

// 陷阱 A: 超低水胶比 w/b = 0.125 诱发粘度暴增与裹挟大气泡反降
const normalWb = runFullPackingAnalysis(trapMats, 0.23, 0.165);
const ultraLowWb = runFullPackingAnalysis(trapMats, 0.23, 0.125);
console.log(`   - [陷阱A 气泡反噬] w/b=0.165 含气率=${normalWb.entrappedAirPct}% vs w/b=0.125 含气率=${ultraLowWb.entrappedAirPct}%`);
if (ultraLowWb.entrappedAirPct <= normalWb.entrappedAirPct ||
    !ultraLowWb.strengthPrediction.engineeringWarnings.some(w => w.code === 'TRAP_1_AIR_VOID')) {
  throw new Error('超低水胶比气泡反噬陷阱未正常触发');
}

// 陷阱 B: 粗骨料过量 (>35% 替代率) 引发互锁空隙反降
store.applyPreset(BENCHMARK_PRESETS[3]); // M27 粗骨料配比
const overCaMats = JSON.parse(JSON.stringify(store.getState().materials));
overCaMats.preset_ca_m27.massKg = 1150; // 大幅超量粗骨料
const overCaRes = runFullPackingAnalysis(overCaMats, 0.25, 0.165, 0.12, 8000);
console.log(`   - [陷阱B 粗骨料过量互锁] 骨架修正=${overCaRes.strengthPrediction.breakdown.caBonusMPa} MPa`);
if (overCaRes.strengthPrediction.breakdown.caBonusMPa >= 0 ||
    !overCaRes.strengthPrediction.engineeringWarnings.some(w => w.code === 'TRAP_2_CA_OVERDOSE')) {
  throw new Error('粗骨料过量(>35%)骨架互锁劣化陷阱未正常触发');
}

// 陷阱 C: 钢纤维流变因子 χ_f = V_f * L_f / d_f > 2.0 结团架桥陷阱
store.applyPreset(BENCHMARK_PRESETS[0]);
const clumpMats = JSON.parse(JSON.stringify(store.getState().materials));
clumpMats.fiber.fiberProps.volumeFraction = 3.2; // 3.2% vol
clumpMats.fiber.fiberProps.length = 16;
clumpMats.fiber.fiberProps.diameter = 0.20; // L/d = 80 -> χ_f = 2.56 > 2.0
const clumpRes = runFullPackingAnalysis(clumpMats, 0.23, 0.165);
console.log(`   - [陷阱C 纤维结团架桥] χ_f=${clumpRes.fiberFactorChi}, 结团预警=${clumpRes.strengthPrediction.engineeringWarnings.some(w => w.code === 'TRAP_3_FIBER_JAMMING')}`);
if (clumpRes.fiberFactorChi <= 2.0 ||
    !clumpRes.strengthPrediction.engineeringWarnings.some(w => w.code === 'TRAP_3_FIBER_JAMMING')) {
  throw new Error('纤维因子 χ_f > 2.0 结团架桥陷阱未正常触发');
}

// 陷阱 D: 纳米 SiO2 > 3.74% 团聚劣化陷阱
const nanoMats = JSON.parse(JSON.stringify(store.getState().materials));
nanoMats.customNano = {
  id: 'customNano',
  name: '纳米二氧化硅 (Nano-SiO2)',
  category: 'powder',
  subType: 'nanoSilica',
  isBinder: true,
  isCustom: true,
  activityIndex: 2.6,
  density: 2.2,
  massKg: 55, // > 3.74% 胶材占比
  psd: { d10: 0.015, d50: 0.025, d90: 0.06 }
};
const nanoRes = runFullPackingAnalysis(nanoMats, 0.22, 0.165);
console.log(`   - [陷阱D 纳米团聚] Nano-SiO2 高掺量含气率=${nanoRes.entrappedAirPct}%`);
if (!nanoRes.strengthPrediction.engineeringWarnings.some(w => w.code === 'TRAP_2_NANO_OVERDOSE')) {
  throw new Error('纳米 SiO2 > 3.74% 团聚陷阱未正常触发');
}

// 6. 测试带箱式约束投影的 MAA 级配反算与 NSGA-II + TOPSIS 三模式多目标寻优
console.log('6. 测试箱式约束单纯形投影与 NSGA-II + TOPSIS 多目标反演寻优:');
store.applyPreset(BENCHMARK_PRESETS[0]);
const baseMats = JSON.parse(JSON.stringify(store.getState().materials));
const boxOpt = optimizeMixProportions(baseMats, 0.23);
console.log('   - [MAA箱式约束反算] 各材料质量(kg):', boxOpt.optimizedMasses);

for (const mode of ['os1_performance', 'os2_sustainable', 'os3_low_shrinkage']) {
  const nsgaRes = optimizeMultiObjectiveNSGA2(
    baseMats,
    mode,
    'standard_28d',
    'vibration',
    'cube_100'
  );
  console.log(`   - [NSGA-II ${mode}] Pareto前沿解数=${nsgaRes.paretoCount}, TOPSIS得分=${nsgaRes.bestCandidate.topsisScore}, 最优 w/b=${nsgaRes.bestCandidate.waterBinderRatio}, q=${nsgaRes.bestCandidate.qModulus}, 预测f_c=${nsgaRes.bestCandidate.metrics.strength} MPa, CI=${nsgaRes.bestCandidate.metrics.ci}`);
  if (!nsgaRes.bestCandidate.masses.cement || nsgaRes.paretoCount < 1) {
    throw new Error(`NSGA-II 模式 ${mode} 求解异常`);
  }
}

// 7. 测试 425 水泥与级配中河砂对配比性能的影响
console.log('7. 测试 P·O 42.5 水泥与级配中河砂体系:');
const mats425River = JSON.parse(JSON.stringify(PRESET_MATERIALS));
const res525Quartz = runFullPackingAnalysis(mats425River, 0.22, 0.175);
mats425River.cement425.massKg = mats425River.cement.massKg;
mats425River.cement.massKg = 0;
mats425River.riverSand.massKg = 600;
mats425River.fineSand.massKg = 160;
mats425River.coarseSand.massKg = 240;
const res425River = runFullPackingAnalysis(mats425River, 0.22, 0.175);
console.log(`   - 基准(52.5+石英砂): f_c=${res525Quartz.predictedStrengthMPa} MPa, Flow=${res525Quartz.predictedFlow} mm, 成本=¥${res525Quartz.totalCostRMB}, CO2=${res525Quartz.totalCarbonKg} kg`);
console.log(`   - 425水泥+60%河砂: f_c=${res425River.predictedStrengthMPa} MPa, Flow=${res425River.predictedFlow} mm, CI=${res425River.clinkerIntensityCI}, 成本=¥${res425River.totalCostRMB}, CO2=${res425River.totalCarbonKg} kg`);
if (res425River.predictedStrengthMPa >= res525Quartz.predictedStrengthMPa ||
    res425River.predictedFlow <= res525Quartz.predictedFlow ||
    res425River.clinkerIntensityCI <= 0 ||
    res425River.totalCostRMB >= res525Quartz.totalCostRMB) {
  throw new Error('425水泥与级配中河砂性能耦合趋势不符合预期');
}
const opt425 = optimizeMixProportions(mats425River, 0.22);
if (!opt425.optimizedMasses.cement425 || opt425.optimizedMasses.cement !== 0) {
  throw new Error('425水泥体系 MAA 反算约束异常');
}

// 8. 测试常驻材料：超细微珠粉 (microbeads) 对流动性、塑性粘度与强度的双阶段效应
console.log('8. 测试超细微珠粉 (microbeads) 配合比效应:');
if (!PRESET_MATERIALS.microbeads || PRESET_MATERIALS.microbeads.category !== 'powder' || PRESET_MATERIALS.microbeads.isCustom) {
  throw new Error('PRESET_MATERIALS 中缺少常驻粉体材料 microbeads');
}
const mbBaseMats = JSON.parse(JSON.stringify(PRESET_MATERIALS));
const mbBaseRes = runFullPackingAnalysis(mbBaseMats, 0.22, 0.175);

const mbOptMats = JSON.parse(JSON.stringify(PRESET_MATERIALS));
mbOptMats.cement.massKg = 640;
mbOptMats.silicaFume.massKg = 145;
mbOptMats.microbeads.massKg = 140; // ~15% 胶材占比（黄金滚珠区间）
const mbOptRes = runFullPackingAnalysis(mbOptMats, 0.22, 0.175);

const mbOverMats = JSON.parse(JSON.stringify(PRESET_MATERIALS));
mbOverMats.cement.massKg = 500;
mbOverMats.silicaFume.massKg = 115;
mbOverMats.microbeads.massKg = 310; // ~33.5% 过量替代
const mbOverRes = runFullPackingAnalysis(mbOverMats, 0.22, 0.175);

console.log(`   - 空白基准: f_c=${mbBaseRes.predictedStrengthMPa} MPa, Flow=${mbBaseRes.predictedFlow} mm, μ_p=${mbBaseRes.plasticViscosityMu} Pa·s`);
console.log(`   - 15%微珠粉: f_c=${mbOptRes.predictedStrengthMPa} MPa, Flow=${mbOptRes.predictedFlow} mm, μ_p=${mbOptRes.plasticViscosityMu} Pa·s`);
console.log(`   - 33%过量微珠粉: f_c=${mbOverRes.predictedStrengthMPa} MPa, Flow=${mbOverRes.predictedFlow} mm, 预警=${mbOverRes.strengthPrediction.engineeringWarnings.some(w => w.code === 'MICROBEADS_OVERDOSE')}`);

if (mbOptRes.predictedFlow <= mbBaseRes.predictedFlow || mbOptRes.plasticViscosityMu >= mbBaseRes.plasticViscosityMu) {
  throw new Error('15% 微珠粉未体现滚珠增流降粘效应');
}
if (mbOverRes.predictedStrengthMPa >= mbOptRes.predictedStrengthMPa ||
    !mbOverRes.strengthPrediction.engineeringWarnings.some(w => w.code === 'MICROBEADS_OVERDOSE')) {
  throw new Error('过量(>25%)微珠粉强度倒缩或预警未触发');
}

// 9. 测试水泥与胶凝材料用量同强度的正相关逻辑（杜绝最低水泥仍高强）
console.log('9. 测试水泥用量降低至最低时的强度正相关退化逻辑:');
const cementLevels = [750, 500, 300, 100, 0];
const cementStrengths = [];
for (const cMass of cementLevels) {
  const m = JSON.parse(JSON.stringify(PRESET_MATERIALS));
  m.cement.massKg = cMass;
  const binder = Math.max(1, cMass + m.silicaFume.massKg);
  m.water.massKg = Math.round(binder * 0.176);
  const res = runFullPackingAnalysis(m, 0.22, 0.176);
  cementStrengths.push(res.predictedStrengthMPa);
  console.log(`   - 水泥=${cMass} kg/m³ -> f_c=${res.predictedStrengthMPa} MPa, AI代理=${res.strengthPrediction.mlSurrogate.mlStrengthMPa} MPa`);
}
for (let i = 1; i < cementStrengths.length; i++) {
  if (cementStrengths[i] >= cementStrengths[i - 1]) {
    throw new Error(`水泥降低时强度未单调下降: ${cementLevels[i - 1]}kg(${cementStrengths[i - 1]}MPa) vs ${cementLevels[i]}kg(${cementStrengths[i]}MPa)`);
  }
}
if (cementStrengths[cementStrengths.length - 1] > 10 || cementStrengths[cementStrengths.length - 2] > 30) {
  throw new Error(`极低/零水泥下强度仍虚高: ${cementStrengths.join(', ')}`);
}

// 10. 测试常驻材料删除与恢复逻辑
console.log('10. 测试常驻材料删除与恢复:');
store.applyPreset(BENCHMARK_PRESETS[0]);
const removedOk = store.removeMaterial('microbeads');
if (!removedOk || store.getState().materials.microbeads) {
  throw new Error('常驻材料删除失败');
}
const restoredOk = store.restorePresetMaterials();
if (!restoredOk || !store.getState().materials.microbeads) {
  throw new Error('常驻材料恢复失败');
}

// 11. 测试抗折/抗拉标定 (120MPa 抗压对应抗折≈14MPa, 抗拉~5-6MPa) 与扩展度区间
console.log('11. 测试 120MPa 级抗折/抗拉标定与扩展度区间:');
const m120 = JSON.parse(JSON.stringify(PRESET_MATERIALS));
m120.cement.massKg = 520;
m120.silicaFume.massKg = 140;
m120.quartzPowder.massKg = 140;
m120.fineSand.massKg = 450;
m120.coarseSand.massKg = 680;
m120.water.massKg = Math.round((520 + 140) * 0.19);
const res120 = runFullPackingAnalysis(m120, 0.22, 0.19);
console.log(`   - 120MPa组: f_c=${res120.predictedStrengthMPa} MPa, 抗折f_f=${res120.flexuralStrengthMPa} MPa, 直接抗拉f_t=${res120.tensileUltimateMPa} MPa, 扩展度区间=${res120.predictedFlowRange.join('~')} mm`);
if (res120.flexuralStrengthMPa < 11.0 || res120.flexuralStrengthMPa > 17.5) {
  throw new Error(`120MPa 级抗折强度标定异常: ${res120.flexuralStrengthMPa} MPa (应约 14 MPa)`);
}
if (res120.tensileUltimateMPa < 3.5 || res120.tensileUltimateMPa > 7.5) {
  throw new Error(`120MPa 级直接抗拉强度标定异常: ${res120.tensileUltimateMPa} MPa`);
}
if (!Array.isArray(res120.predictedFlowRange) || res120.predictedFlowRange.length !== 2 ||
    res120.predictedFlowRange[0] > res120.predictedFlow || res120.predictedFlowRange[1] < res120.predictedFlow) {
  throw new Error(`扩展度区间异常: ${JSON.stringify(res120.predictedFlowRange)} vs ${res120.predictedFlow}`);
}

// 12. 测试自定义减水剂、自定义钢纤维、自定义材料单价与配合比保存/加载
console.log('12. 测试自定义减水剂、钢纤维、单价修改与配合比快照:');
store.applyPreset(BENCHMARK_PRESETS[0]);
const prevCost = runFullPackingAnalysis(store.getState().materials, 0.22, 0.176).totalCostRMB;
store.updateMaterialCost('cement', 1.25);
const nextCost = runFullPackingAnalysis(store.getState().materials, 0.22, 0.176).totalCostRMB;
if (nextCost <= prevCost) {
  throw new Error(`修改水泥单价后总成本未增加: ${prevCost} -> ${nextCost}`);
}

const customAdm = store.addCustomAdmixture({ name: '测试保坍PCE', dosagePercent: 0.6, waterReductionRate: 30, solidContent: 40 });
const customFib = store.addCustomFiber({ name: '测试端钩纤维', shape: 'hooked', length: 16, diameter: 0.22, volumeFraction: 0.5 });
if (!customAdm || !store.getState().materials[customAdm.id] || !customFib || !store.getState().materials[customFib.id]) {
  throw new Error('自定义减水剂或钢纤维添加失败');
}
const multiRes = runFullPackingAnalysis(store.getState().materials, 0.22, 0.176);
if (multiRes.fiberFactorChi <= 1.6) {
  throw new Error(`叠加自定义钢纤维后总 χ_f 应增大，当前: ${multiRes.fiberFactorChi}`);
}

const savedEntry = store.saveCurrentMix('测试配合比A', '单元测试快照');
store.applyPreset(BENCHMARK_PRESETS[2]);
const loadedOk = store.loadSavedMix(savedEntry.id);
if (!loadedOk || !store.getState().materials[customAdm.id] || !store.getState().materials[customFib.id]) {
  throw new Error('加载已保存配合比未能恢复自定义外加剂与纤维');
}
store.deleteSavedMix(savedEntry.id);
if (store.getState().savedMixes.some(m => m.id === savedEntry.id)) {
  throw new Error('删除已保存配合比失败');
}

// 13. 测试颗粒粒形参数对 CPM 堆积密实度、WFT 与扩展度的物理耦合响应
console.log('13. 测试颗粒粒形参数 (Ψ/AR/AI) 对堆积密实度、WFT 与流变的影响:');
const shapeSpherical = JSON.parse(JSON.stringify(PRESET_MATERIALS));
const shapeCrushed = JSON.parse(JSON.stringify(PRESET_MATERIALS));
for (const k of ['cement', 'fineSand', 'coarseSand', 'quartzPowder']) {
  shapeSpherical[k].particleShape = { morphology: 'spherical', ...PARTICLE_MORPHOLOGIES.spherical.defaults };
  shapeCrushed[k].particleShape = { morphology: 'crushed', ...PARTICLE_MORPHOLOGIES.crushed.defaults };
}
const resSph = runFullPackingAnalysis(shapeSpherical, 0.22, 0.175);
const resCru = runFullPackingAnalysis(shapeCrushed, 0.22, 0.175);
console.log(`   - 全圆球形: Φ=${resSph.packingDensity}, WFT=${resSph.waterFilmThickness} μm, Flow=${resSph.predictedFlow} mm, 平均Ψ=${resSph.meanSphericity}`);
console.log(`   - 全破碎棱角: Φ=${resCru.packingDensity}, WFT=${resCru.waterFilmThickness} μm, Flow=${resCru.predictedFlow} mm, 平均Ψ=${resCru.meanSphericity}`);
if (resSph.packingDensity <= resCru.packingDensity ||
    resSph.waterFilmThickness <= resCru.waterFilmThickness ||
    resSph.predictedFlow <= resCru.predictedFlow) {
  throw new Error('粒形参数对堆积密实度/WFT/流动度的物理单调性不符合预期');
}

// 14. 测试绝对体积法核算与一键 1 m³ 闭合修正 (store.correctMixByAbsoluteVolume)
console.log('14. 测试绝对体积法 1 m³ 实时校验与一键修正:');
store.applyPreset(BENCHMARK_PRESETS[0]); // M10
// 构造不足 1 m³ 的配比（等比缩小至 75%，约 ~780 L）
const underMasses = {};
for (const [k, m] of Object.entries(store.getState().materials)) {
  if (m && (m.category === 'powder' || m.category === 'aggregate')) {
    underMasses[k] = Math.round((m.massKg || 0) * 0.72);
  }
}
store.updateMultipleMaterialMasses(underMasses);
const stUnder = store.getState();
const beforeRes = runFullPackingAnalysis(
  stUnder.materials, stUnder.qModulus, stUnder.waterBinderRatio, stUnder.dMin, stUnder.dMax,
  stUnder.curingRegime, stUnder.compactionRegime, stUnder.specimenSize
);
console.log(`   - 修正前(不足1方): V=${beforeRes.volumeBalance.totalVolumeL} L (${beforeRes.volumeBalance.status}), f_c=${beforeRes.predictedStrengthMPa} MPa, 预警=${beforeRes.strengthPrediction.engineeringWarnings.some(w => w.code === 'ABS_VOLUME_UNDER')}`);
if (beforeRes.volumeBalance.status !== 'under' ||
    !beforeRes.strengthPrediction.engineeringWarnings.some(w => w.code === 'ABS_VOLUME_UNDER')) {
  throw new Error('不足 1 m³ 状态判定或偏低预警触发失败');
}

const wbBefore = stUnder.waterBinderRatio;
const vfBefore = stUnder.materials.fiber.fiberProps.volumeFraction;
const corrInfo = store.correctMixByAbsoluteVolume();
const stAfter = store.getState();
const afterRes = runFullPackingAnalysis(
  stAfter.materials, stAfter.qModulus, stAfter.waterBinderRatio, stAfter.dMin, stAfter.dMax,
  stAfter.curingRegime, stAfter.compactionRegime, stAfter.specimenSize
);
console.log(`   - 修正后(1m³闭合): V=${afterRes.volumeBalance.totalVolumeL} L (${afterRes.volumeBalance.status}), K=${corrInfo.scaleFactorK}, f_c=${afterRes.predictedStrengthMPa} MPa`);
if (afterRes.volumeBalance.totalVolumeL < 995 || afterRes.volumeBalance.totalVolumeL > 1005 ||
    afterRes.volumeBalance.status !== 'balanced') {
  throw new Error(`绝对体积修正后未精确闭合于 1000±5 L: ${afterRes.volumeBalance.totalVolumeL} L`);
}
if (Math.abs(stAfter.waterBinderRatio - wbBefore) > 1e-6 ||
    Math.abs(stAfter.materials.fiber.fiberProps.volumeFraction - vfBefore) > 1e-6) {
  throw new Error('绝对体积修正破坏了水胶比或钢纤维体积率不变性');
}
if (afterRes.predictedStrengthMPa <= beforeRes.predictedStrengthMPa) {
  throw new Error(`修正后预测强度未恢复提升: ${beforeRes.predictedStrengthMPa} -> ${afterRes.predictedStrengthMPa}`);
}

// 再测超方 (>1 m³) 归一致 1 m³
store.updateMaterialMass('coarseSand', 950);
const overRes = runFullPackingAnalysis(
  store.getState().materials, stAfter.qModulus, stAfter.waterBinderRatio, stAfter.dMin, stAfter.dMax,
  stAfter.curingRegime, stAfter.compactionRegime, stAfter.specimenSize
);
if (overRes.volumeBalance.status !== 'over') {
  throw new Error(`超方状态识别失败: ${overRes.volumeBalance.totalVolumeL} L`);
}
store.correctMixByAbsoluteVolume();
const normRes = runFullPackingAnalysis(
  store.getState().materials, stAfter.qModulus, stAfter.waterBinderRatio, stAfter.dMin, stAfter.dMax,
  stAfter.curingRegime, stAfter.compactionRegime, stAfter.specimenSize
);
if (normRes.volumeBalance.status !== 'balanced') {
  throw new Error(`超方归一至 1 m³ 失败: ${normRes.volumeBalance.totalVolumeL} L`);
}

// 15. 测试升级后的数学引擎：完整实测激光粒度曲线 (measuredCurve) 参与 MAA、CPM 多粒级离散与 Sauter D[3,2] 计算
console.log('15. 测试完整实测级配曲线 (双峰/粗尾 525水泥报告) 参与 MAA + CPM + 寻优计算:');
const measuredCementCurve = [
  { d: 0.100, pct: 0.00 }, { d: 0.523, pct: 0.00 }, { d: 0.594, pct: 0.13 },
  { d: 0.872, pct: 1.65 }, { d: 1.279, pct: 4.06 }, { d: 1.875, pct: 6.56 },
  { d: 2.750, pct: 10.27 }, { d: 4.034, pct: 15.98 }, { d: 5.916, pct: 23.52 },
  { d: 8.677, pct: 32.47 }, { d: 12.726, pct: 42.67 }, { d: 16.427, pct: 50.17 },
  { d: 24.093, pct: 62.49 }, { d: 35.335, pct: 75.61 }, { d: 51.824, pct: 87.67 },
  { d: 58.881, pct: 90.95 }, { d: 86.356, pct: 97.34 }, { d: 126.653, pct: 98.97 },
  { d: 351.671, pct: 98.97 }, { d: 453.960, pct: 99.12 }, { d: 665.792, pct: 99.71 },
  { d: 976.471, pct: 100.00 }, { d: 1109.430, pct: 100.00 }
];
const q50Measured = calcQuantileFromCurve(measuredCementCurve, 50);
const d32Measured = calcSauterD32FromCurve(measuredCementCurve);
const rrSample = calcRosinRammlerCurve({ d10: 2.685, d50: 16.334, d90: 56.743 });
const measSample = calcMaterialPassingCurve({
  d10: 2.685,
  d50: 16.334,
  d90: 56.743,
  measuredCurve: measuredCementCurve,
  useMeasuredCurve: true
});
// 在 300~500 μm 粗尾段实测曲线应保留 ~99% 平台（与单峰 Rosin-Rammler 100% 体现真实差异）
const coarseIdx = DEFAULT_SIEVE_AXIS.findIndex(d => d >= 300);
console.log(`   - 实测反算 D50=${q50Measured} μm, Sauter D[3,2]=${d32Measured} μm, 粗尾(${DEFAULT_SIEVE_AXIS[coarseIdx]}μm)通过率: 实测=${measSample[coarseIdx]}% vs RR=${rrSample[coarseIdx]}%`);
if (Math.abs(q50Measured - 16.33) > 0.3 || d32Measured < 5.0 || d32Measured > 8.5) {
  throw new Error(`实测曲线分位或 Sauter D[3,2] 计算异常: D50=${q50Measured}, D32=${d32Measured}`);
}
if (measSample[coarseIdx] >= rrSample[coarseIdx]) {
  throw new Error(`实测曲线未能保留粗尾未到100%特征: 实测=${measSample[coarseIdx]}% vs RR=${rrSample[coarseIdx]}%`);
}

store.applyPreset(BENCHMARK_PRESETS[0]);
const importedMat = store.addCustomMaterial({
  name: '实测525水泥(导入)',
  category: 'powder',
  subType: 'cement',
  isBinder: true,
  density: 3.15,
  massKg: 300,
  d10: 2.685,
  d50: 16.334,
  d90: 56.743,
  d32: 6.52,
  measuredCurve: measuredCementCurve,
  useMeasuredCurve: true,
  psdSource: 'vector_pdf'
});
const stMeas = store.getState();
const resMeasOn = runFullPackingAnalysis(stMeas.materials, stMeas.qModulus, stMeas.waterBinderRatio, stMeas.dMin, stMeas.dMax, stMeas.curingRegime, stMeas.compactionRegime, stMeas.specimenSize);
const optMeas = optimizeMixProportions(stMeas.materials, stMeas.qModulus);
if (!Number.isFinite(resMeasOn.packingDensity) || !Number.isFinite(resMeasOn.predictedStrengthMPa) || !optMeas?.optimizedMasses) {
  throw new Error('含实测级配曲线材料的 MAA+CPM 分析或优化失败');
}
// 手动修改 D50 时应自动切回三点 Rosin-Rammler 模式
store.updateMaterialPsd(importedMat.id, 'd50', 20.0);
if (store.getState().materials[importedMat.id].psd.useMeasuredCurve !== false) {
  throw new Error('手动修改 D50 后未自动关闭 useMeasuredCurve');
}
store.toggleMaterialMeasuredCurve(importedMat.id, true);
if (store.getState().materials[importedMat.id].psd.useMeasuredCurve !== true) {
  throw new Error('toggleMaterialMeasuredCurve 重新启用实测曲线失败');
}
store.removeMaterial(importedMat.id);

console.log('=== M3 v3.0 数学、物理化学与多目标优化引擎所有单元测试全部通过! ===\n');
