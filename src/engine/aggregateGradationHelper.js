/**
 * 骨料国标筛分表计算与目数/粒径区间一键换算引擎 (零 DOM 依赖)
 * 1. 支持 GB/T 14684 / 14685 标准方孔筛分数据录入（筛余质量 g / 分计筛余 % / 累计筛余 % / 累计通过率 %）
 * 2. 自动计算细度模数 Mx、国标 I/II/III 级配区判定、D10/D50/D90、D[3,2] 及完整实测级配曲线
 * 3. 支持石英砂目数 (Mesh) 与毫米粒径区间 (mm) 一键对数正态分布换算
 */

import { PARTICLE_MORPHOLOGIES, getDefaultParticleShape } from '../core/constants.js';
import {
  normalizeMeasuredCurve,
  calcQuantileFromCurve,
  calcSauterD32FromCurve
} from './maaPackingMath.js';

export const STANDARD_SIEVE_ROWS_MM = [9.5, 4.75, 2.36, 1.18, 0.60, 0.30, 0.15, 0.075];
export const COARSE_EXTRA_SIEVE_ROWS_MM = [16.0, 13.2];

// ASTM E11 / GB/T 6003.1 标准筛网目数 -> 孔径 (μm) 对照表
export const MESH_TO_UM_TABLE = [
  [4, 4750],
  [5, 4000],
  [6, 3350],
  [7, 2800],
  [8, 2360],
  [10, 2000],
  [12, 1700],
  [14, 1400],
  [16, 1180],
  [18, 1000],
  [20, 850],
  [25, 710],
  [30, 600],
  [35, 500],
  [40, 425],
  [45, 355],
  [50, 300],
  [60, 250],
  [70, 212],
  [80, 180],
  [100, 150],
  [120, 125],
  [140, 106],
  [160, 96],
  [170, 90],
  [180, 80],
  [200, 75],
  [230, 63],
  [270, 53],
  [325, 45],
  [400, 38]
];

export const AGGREGATE_TYPE_PRESETS = {
  quartz_sand: {
    id: 'quartz_sand',
    label: '精制石英砂',
    subType: 'coarseSand',
    density: 2.65,
    rockStrengthMPa: 175,
    porosityAbsorption: 0.0,
    siltContentPct: 0.1,
    flowInterceptBoost: 0.0,
    carbonFactor: 0.015,
    costPerKg: 0.26,
    color: '#d69e2e',
    massKg: 450,
    morphology: 'sub_angular'
  },
  river_sand: {
    id: 'river_sand',
    label: '天然河砂',
    subType: 'riverSand',
    density: 2.62,
    rockStrengthMPa: 135,
    porosityAbsorption: 0.008,
    siltContentPct: 0.4,
    flowInterceptBoost: 0.25,
    carbonFactor: 0.006,
    costPerKg: 0.09,
    color: '#ca8a04',
    massKg: 450,
    morphology: 'sub_rounded'
  },
  manufactured_sand: {
    id: 'manufactured_sand',
    label: '机制砂 (花岗岩/石灰岩)',
    subType: 'coarseSand',
    density: 2.68,
    rockStrengthMPa: 155,
    porosityAbsorption: 0.006,
    siltContentPct: 0.8,
    flowInterceptBoost: -0.1,
    carbonFactor: 0.012,
    costPerKg: 0.11,
    color: '#a16207',
    massKg: 450,
    morphology: 'angular'
  },
  basalt_ca: {
    id: 'basalt_ca',
    label: '玄武岩粗骨料 (UHPC-CA)',
    subType: 'coarseAggregate',
    density: 2.90,
    rockStrengthMPa: 185,
    porosityAbsorption: 0.0,
    siltContentPct: 0.2,
    flowInterceptBoost: 0.0,
    carbonFactor: 0.012,
    costPerKg: 0.14,
    color: '#ef4444',
    massKg: 320,
    morphology: 'crushed'
  },
  ceramsite: {
    id: 'ceramsite',
    label: '内养护多孔陶砂',
    subType: 'porousAggregate',
    density: 1.68,
    rockStrengthMPa: 95,
    porosityAbsorption: 0.14,
    siltContentPct: 0.2,
    flowInterceptBoost: 0.0,
    carbonFactor: 0.04,
    costPerKg: 0.45,
    color: '#fb923c',
    massKg: 240,
    morphology: 'porous'
  }
};

// 国标筛分快捷示例数据
export const SIEVE_SAMPLE_PRESETS = {
  river_zone2: {
    id: 'river_zone2',
    label: 'II区河砂',
    name: 'II区天然中河砂 (筛分实测)',
    aggregateType: 'river_sand',
    inputMode: 'mass_g',
    includeCoarseSieves: false,
    panValue: 6,
    values: {
      9.5: 0,
      4.75: 12,
      2.36: 58,
      1.18: 95,
      0.60: 130,
      0.30: 125,
      0.15: 62,
      0.075: 12
    }
  },
  quartz_medium: {
    id: 'quartz_medium',
    label: '中粗石英砂',
    name: '精制中粗石英砂 (0.3-0.8mm)',
    aggregateType: 'quartz_sand',
    inputMode: 'mass_g',
    includeCoarseSieves: false,
    panValue: 2,
    values: {
      9.5: 0,
      4.75: 0,
      2.36: 0,
      1.18: 15,
      0.60: 185,
      0.30: 255,
      0.15: 40,
      0.075: 3
    }
  },
  basalt_ca_5_8: {
    id: 'basalt_ca_5_8',
    label: '5-8mm粗骨料',
    name: '玄武岩粗骨料 (2.36-8mm)',
    aggregateType: 'basalt_ca',
    inputMode: 'mass_g',
    includeCoarseSieves: true,
    panValue: 0,
    values: {
      16.0: 0,
      13.2: 0,
      9.5: 12,
      4.75: 378,
      2.36: 105,
      1.18: 5,
      0.60: 0,
      0.30: 0,
      0.15: 0,
      0.075: 0
    }
  }
};

export const COMMON_MESH_RANGE_PRESETS = [
  { id: 'm_10_20', mode: 'mesh', minVal: 10, maxVal: 20, label: '10-20目', aggregateType: 'quartz_sand' },
  { id: 'm_20_40', mode: 'mesh', minVal: 20, maxVal: 40, label: '20-40目', aggregateType: 'quartz_sand' },
  { id: 'm_40_70', mode: 'mesh', minVal: 40, maxVal: 70, label: '40-70目', aggregateType: 'quartz_sand' },
  { id: 'm_70_120', mode: 'mesh', minVal: 70, maxVal: 120, label: '70-120目', aggregateType: 'quartz_sand' },
  { id: 'm_70_140', mode: 'mesh', minVal: 70, maxVal: 140, label: '70-140目', aggregateType: 'quartz_sand' },
  { id: 'm_100_200', mode: 'mesh', minVal: 100, maxVal: 200, label: '100-200目', aggregateType: 'quartz_sand' },
  { id: 'mm_015_030', mode: 'mm', minVal: 0.15, maxVal: 0.30, label: '0.15-0.30mm', aggregateType: 'quartz_sand' },
  { id: 'mm_030_080', mode: 'mm', minVal: 0.30, maxVal: 0.80, label: '0.30-0.80mm', aggregateType: 'quartz_sand' },
  { id: 'mm_015_236', mode: 'mm', minVal: 0.15, maxVal: 2.36, label: '0.15-2.36mm', aggregateType: 'river_sand' },
  { id: 'mm_236_475', mode: 'mm', minVal: 2.36, maxVal: 4.75, label: '2.36-4.75mm', aggregateType: 'basalt_ca' },
  { id: 'mm_50_80', mode: 'mm', minVal: 5.0, maxVal: 8.0, label: '5.0-8.0mm', aggregateType: 'basalt_ca' },
  { id: 'mm_50_100', mode: 'mm', minVal: 5.0, maxVal: 10.0, label: '5.0-10.0mm', aggregateType: 'basalt_ca' }
];

/**
 * 将目数换算为筛孔孔径 (μm)，表内直接查表，表间按 log-log 线性插值
 */
export function meshToMicrons(mesh) {
  const m = Math.max(1, Number(mesh) || 40);
  if (m <= MESH_TO_UM_TABLE[0][0]) {
    return Number((MESH_TO_UM_TABLE[0][1] * (MESH_TO_UM_TABLE[0][0] / m)).toFixed(1));
  }
  const last = MESH_TO_UM_TABLE[MESH_TO_UM_TABLE.length - 1];
  if (m >= last[0]) {
    return Number((last[1] * (last[0] / m)).toFixed(1));
  }
  for (let i = 0; i < MESH_TO_UM_TABLE.length - 1; i++) {
    const [m0, um0] = MESH_TO_UM_TABLE[i];
    const [m1, um1] = MESH_TO_UM_TABLE[i + 1];
    if (m === m0) return um0;
    if (m === m1) return um1;
    if (m > m0 && m < m1) {
      const t = (Math.log(m) - Math.log(m0)) / (Math.log(m1) - Math.log(m0));
      const um = Math.exp(Math.log(um0) + t * (Math.log(um1) - Math.log(um0)));
      return Number(um.toFixed(1));
    }
  }
  return 250;
}

// 误差函数 erf(x) 近似（Abramowitz & Stegun 7.1.26，最大误差 < 1.5e-7）
function erfApprox(x) {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax);
  return sign * y;
}

function normalCdf(z) {
  return 0.5 * (1 + erfApprox(z / Math.SQRT2));
}

function buildAggregateMaterialSpec({ aggregateType, name, d10, d50, d90, d32, measuredCurve, psdSource }) {
  const preset = AGGREGATE_TYPE_PRESETS[aggregateType] || AGGREGATE_TYPE_PRESETS.quartz_sand;
  const isCoarseAgg = aggregateType === 'basalt_ca' || d90 >= 2000;
  const subType = isCoarseAgg ? 'coarseAggregate' : preset.subType;
  const morphObj = PARTICLE_MORPHOLOGIES[preset.morphology] || PARTICLE_MORPHOLOGIES.sub_angular;
  const particleShape = getDefaultParticleShape({
    subType,
    category: 'aggregate',
    psd: { d90 },
    particleShape: { morphology: morphObj.id, ...morphObj.defaults }
  });

  return {
    name: (name || preset.label).trim(),
    matchedLabel: preset.label,
    category: 'aggregate',
    subType,
    isBinder: false,
    activityIndex: 0.0,
    density: preset.density,
    rockStrengthMPa: preset.rockStrengthMPa,
    porosityAbsorption: preset.porosityAbsorption,
    siltContentPct: preset.siltContentPct,
    flowInterceptBoost: preset.flowInterceptBoost,
    carbonFactor: preset.carbonFactor,
    costPerKg: preset.costPerKg,
    color: preset.color,
    massKg: preset.massKg,
    d10: Number(d10.toFixed(2)),
    d50: Number(d50.toFixed(2)),
    d90: Number(d90.toFixed(2)),
    d32: d32 ? Number(d32.toFixed(2)) : undefined,
    measuredCurve,
    useMeasuredCurve: true,
    psdSource,
    particleShape
  };
}

function classifyGradationZone(cumRetainedMap) {
  const a475 = cumRetainedMap[4.75] ?? 0;
  const a236 = cumRetainedMap[2.36] ?? 0;
  const a118 = cumRetainedMap[1.18] ?? 0;
  const a060 = cumRetainedMap[0.60] ?? 0;
  const a030 = cumRetainedMap[0.30] ?? 0;
  const a015 = cumRetainedMap[0.15] ?? 0;

  if (a475 >= 75 || (cumRetainedMap[9.5] ?? 0) >= 5 || a236 >= 90) {
    return {
      isCoarseAggregate: true,
      finenessModulus: null,
      finenessLabel: '粗骨料',
      gradationZone: '粗骨料连续/单粒级配'
    };
  }

  const denom = 100 - a475;
  const mx = denom > 1
    ? Number((((a236 + a118 + a060 + a030 + a015) - 5 * a475) / denom).toFixed(2))
    : 0;

  let finenessLabel = '特细砂';
  if (mx >= 3.1) finenessLabel = '粗砂';
  else if (mx >= 2.3) finenessLabel = '中砂';
  else if (mx >= 1.6) finenessLabel = '细砂';

  // GB/T 14684 I/II/III 级配区范围判定（0.60mm 筛孔为基准区界）
  const zones = [
    { name: 'I区砂', limits: { 4.75: [0, 10], 2.36: [5, 35], 1.18: [35, 65], 0.60: [71, 85], 0.30: [80, 95], 0.15: [90, 100] } },
    { name: 'II区砂', limits: { 4.75: [0, 10], 2.36: [0, 25], 1.18: [10, 50], 0.60: [41, 70], 0.30: [70, 92], 0.15: [90, 100] } },
    { name: 'III区砂', limits: { 4.75: [0, 10], 2.36: [0, 15], 1.18: [0, 25], 0.60: [16, 40], 0.30: [55, 85], 0.15: [90, 100] } }
  ];

  let matchedZone = null;
  for (const z of zones) {
    const ok = Object.entries(z.limits).every(([sieveStr, [lo, hi]]) => {
      const v = cumRetainedMap[Number(sieveStr)] ?? 0;
      return v >= lo - 0.5 && v <= hi + 0.5;
    });
    if (ok) {
      matchedZone = `${z.name} (符合 GB/T 14684)`;
      break;
    }
  }

  if (!matchedZone) {
    if (a060 >= 71 && a060 <= 85) matchedZone = '偏 I区级配 (局部超界)';
    else if (a060 >= 41 && a060 <= 70) matchedZone = '偏 II区级配 (局部超界)';
    else if (a060 >= 16 && a060 <= 40) matchedZone = '偏 III区级配 (局部超界)';
    else matchedZone = '窄级配 / 特种分档砂';
  }

  return {
    isCoarseAggregate: false,
    finenessModulus: mx,
    finenessLabel,
    gradationZone: matchedZone
  };
}

/**
 * 国标标准方孔筛筛分计算与实测级配曲线生成
 * @param {object} params
 * @param {Array<{sieveMm:number, value:number}>} params.rows - 从大到小排列的筛孔及输入数值
 * @param {'mass_g'|'individual_pct'|'cum_retained_pct'|'cum_passing_pct'} params.inputMode
 * @param {number} [params.panValue=0] - 筛底(<最小筛孔)质量或百分比
 * @param {string} [params.aggregateType='quartz_sand']
 * @param {string} [params.name]
 */
export function computeSieveAnalysis({
  rows = [],
  inputMode = 'mass_g',
  panValue = 0,
  aggregateType = 'quartz_sand',
  name = ''
} = {}) {
  const sorted = [...rows]
    .filter(r => Number(r?.sieveMm) > 0)
    .map(r => ({
      sieveMm: Number(r.sieveMm),
      value: Math.max(0, Number(r.value) || 0)
    }))
    .sort((a, b) => b.sieveMm - a.sieveMm);

  const safePan = Math.max(0, Number(panValue) || 0);
  const warnings = [];
  const notes = [];

  const computedRows = [];
  let totalMass = 0;

  if (inputMode === 'mass_g') {
    const sieveSum = sorted.reduce((acc, r) => acc + r.value, 0);
    totalMass = sieveSum + safePan;
    if (totalMass <= 0) {
      return {
        valid: false,
        confidence: 'low',
        confidenceReason: '请输入至少一项大于 0 的筛余质量',
        warnings: ['当前各筛孔质量之和为 0 g，无法生成级配曲线'],
        notes: [],
        sieveSummary: { totalMass: 0, finenessModulus: null, finenessLabel: '--', gradationZone: '待输入', rows: [] },
        materialSpec: buildAggregateMaterialSpec({
          aggregateType,
          name,
          d10: 150,
          d50: 450,
          d90: 1200,
          measuredCurve: null,
          psdSource: 'gb_sieve'
        })
      };
    }

    let cumRet = 0;
    for (const r of sorted) {
      const indPct = (r.value / totalMass) * 100;
      cumRet = Math.min(100, cumRet + indPct);
      const passPct = Math.max(0, 100 - cumRet);
      computedRows.push({
        sieveMm: r.sieveMm,
        inputVal: r.value,
        individualPct: Number(indPct.toFixed(2)),
        cumRetainedPct: Number(cumRet.toFixed(2)),
        cumPassingPct: Number(passPct.toFixed(2))
      });
    }
    notes.push(`试样总质量 ${totalMass.toFixed(1)} g（筛底占 ${((safePan / totalMass) * 100).toFixed(1)}%）`);
  } else if (inputMode === 'individual_pct') {
    const sumPct = sorted.reduce((acc, r) => acc + r.value, 0);
    const totalPct = sumPct + safePan;
    if (sumPct <= 0 && safePan <= 0) {
      return computeSieveAnalysis({ rows: sorted, inputMode: 'mass_g', panValue: 0, aggregateType, name });
    }
    const denom = totalPct > 100.5 ? totalPct : 100;
    if (Math.abs(totalPct - 100) > 2 && safePan === 0 && totalPct < 100) {
      notes.push(`已将剩余 ${(100 - sumPct).toFixed(1)}% 自动计入筛底细粉`);
    } else if (totalPct > 101) {
      warnings.push(`分计筛余总和为 ${totalPct.toFixed(1)}% (>100%)，已自动按比例归一化`);
    }
    let cumRet = 0;
    for (const r of sorted) {
      const indPct = (r.value / denom) * 100;
      cumRet = Math.min(100, cumRet + indPct);
      computedRows.push({
        sieveMm: r.sieveMm,
        inputVal: r.value,
        individualPct: Number(indPct.toFixed(2)),
        cumRetainedPct: Number(cumRet.toFixed(2)),
        cumPassingPct: Number(Math.max(0, 100 - cumRet).toFixed(2))
      });
    }
  } else if (inputMode === 'cum_retained_pct') {
    let prevCum = 0;
    let nonMonotonic = false;
    for (const r of sorted) {
      const clamped = Math.min(100, Math.max(0, r.value));
      if (clamped < prevCum - 0.1) nonMonotonic = true;
      const cumRet = Math.max(prevCum, clamped);
      const indPct = cumRet - prevCum;
      prevCum = cumRet;
      computedRows.push({
        sieveMm: r.sieveMm,
        inputVal: r.value,
        individualPct: Number(indPct.toFixed(2)),
        cumRetainedPct: Number(cumRet.toFixed(2)),
        cumPassingPct: Number(Math.max(0, 100 - cumRet).toFixed(2))
      });
    }
    if (nonMonotonic) {
      warnings.push('累计筛余应当从大筛孔到小筛孔单调非减，已自动按单调约束校正');
    }
  } else {
    // cum_passing_pct：从大筛孔到小筛孔单调非增
    let prevPass = 100;
    let nonMonotonic = false;
    for (const r of sorted) {
      const clamped = Math.min(100, Math.max(0, r.value));
      if (clamped > prevPass + 0.1) nonMonotonic = true;
      const passPct = Math.min(prevPass, clamped);
      const cumRet = 100 - passPct;
      const indPct = prevPass - passPct;
      prevPass = passPct;
      computedRows.push({
        sieveMm: r.sieveMm,
        inputVal: r.value,
        individualPct: Number(indPct.toFixed(2)),
        cumRetainedPct: Number(cumRet.toFixed(2)),
        cumPassingPct: Number(passPct.toFixed(2))
      });
    }
    if (nonMonotonic) {
      warnings.push('累计通过率应当随筛孔减小单调非增，已自动校正');
    }
  }

  // 构建以微米为单位的实测曲线（升序排列）
  const rawPts = computedRows.map(r => ({
    d: Number((r.sieveMm * 1000).toFixed(2)),
    pct: r.cumPassingPct
  })).sort((a, b) => a.d - b.d);

  if (rawPts.length > 0 && rawPts[0].pct > 0.2) {
    rawPts.unshift({ d: Number((rawPts[0].d * 0.25).toFixed(2)), pct: 0 });
  }
  if (rawPts.length > 0 && rawPts[rawPts.length - 1].pct < 99.8) {
    rawPts.push({ d: Number((rawPts[rawPts.length - 1].d * 1.45).toFixed(2)), pct: 100 });
  }

  const measuredCurve = normalizeMeasuredCurve(rawPts);
  const d10 = measuredCurve ? calcQuantileFromCurve(measuredCurve, 10) : 150;
  const d50 = measuredCurve ? calcQuantileFromCurve(measuredCurve, 50) : 450;
  const d90 = measuredCurve ? calcQuantileFromCurve(measuredCurve, 90) : 1200;
  const d32 = measuredCurve ? calcSauterD32FromCurve(measuredCurve) : null;

  const cumRetainedMap = {};
  for (const r of computedRows) {
    cumRetainedMap[r.sieveMm] = r.cumRetainedPct;
  }
  const zoneInfo = classifyGradationZone(cumRetainedMap);

  const effectiveType = zoneInfo.isCoarseAggregate && aggregateType !== 'ceramsite'
    ? 'basalt_ca'
    : aggregateType;

  const defaultName = name?.trim() || `${AGGREGATE_TYPE_PRESETS[effectiveType]?.label || '骨料'} (${zoneInfo.isCoarseAggregate ? '粗骨料' : `${zoneInfo.finenessLabel} Mx=${zoneInfo.finenessModulus}`})`;

  if (zoneInfo.finenessModulus !== null) {
    notes.push(`细度模数 Mx = ${zoneInfo.finenessModulus.toFixed(2)}（${zoneInfo.finenessLabel}）· 判定：${zoneInfo.gradationZone}`);
  } else {
    notes.push(`判定为粗骨料体系：${zoneInfo.gradationZone}`);
  }
  if (measuredCurve) {
    notes.push(`已生成 ${measuredCurve.length} 点国标实测级配曲线 (D10=${d10.toFixed(0)} / D50=${d50.toFixed(0)} / D90=${d90.toFixed(0)} μm)`);
  }

  const materialSpec = buildAggregateMaterialSpec({
    aggregateType: effectiveType,
    name: defaultName,
    d10,
    d50,
    d90,
    d32,
    measuredCurve,
    psdSource: 'gb_sieve'
  });

  return {
    valid: Boolean(measuredCurve),
    confidence: 'high',
    confidenceReason: zoneInfo.finenessModulus !== null
      ? `国标筛分换算 · Mx=${zoneInfo.finenessModulus.toFixed(2)} (${zoneInfo.finenessLabel})`
      : '国标粗骨料筛分换算',
    warnings,
    notes,
    sieveSummary: {
      totalMass: Number(totalMass.toFixed(1)),
      ...zoneInfo,
      rows: computedRows
    },
    materialSpec
  };
}

/**
 * 石英砂目数 (Mesh) 或 粒径区间 (mm) 一键对数正态级配换算器
 */
export function computeMeshOrRangeGradation({
  mode = 'mesh',
  minVal = 40,
  maxVal = 70,
  tightness = 'standard',
  aggregateType = 'quartz_sand',
  name = ''
} = {}) {
  const v1 = Math.max(0.01, Number(minVal) || (mode === 'mesh' ? 40 : 0.3));
  const v2 = Math.max(0.01, Number(maxVal) || (mode === 'mesh' ? 70 : 0.8));

  let dLowUm;
  let dHighUm;
  let rangeTag;

  if (mode === 'mesh') {
    const lowMesh = Math.min(v1, v2);
    const highMesh = Math.max(v1, v2);
    // 目数越大孔径越小
    dHighUm = meshToMicrons(lowMesh);
    dLowUm = meshToMicrons(highMesh);
    if (dHighUm <= dLowUm * 1.05) {
      dHighUm = Number((dLowUm * 1.35).toFixed(1));
    }
    rangeTag = `${lowMesh}-${highMesh}目`;
  } else {
    const lowMm = Math.min(v1, v2);
    const highMm = Math.max(v1, v2);
    dLowUm = Number((lowMm * 1000).toFixed(1));
    dHighUm = Number((highMm * 1000).toFixed(1));
    if (dHighUm <= dLowUm * 1.05) {
      dHighUm = Number((dLowUm * 1.35).toFixed(1));
    }
    rangeTag = `${lowMm}-${highMm}mm`;
  }

  // 根据工业筛分严密度设置 dLow / dHigh 对应的分布分位 z 值
  const zBoundary = tightness === 'strict' ? 1.6449 : tightness === 'wide' ? 1.1750 : 1.4051; // 5%/95%, 12%/88%, 8%/92%
  const mu = 0.5 * (Math.log(dLowUm) + Math.log(dHighUm));
  const sigma = Math.max(0.08, (Math.log(dHighUm) - Math.log(dLowUm)) / (2 * zBoundary));

  const nPts = 19;
  const zMin = -3.1;
  const zMax = 3.1;
  const rawPts = [];
  for (let i = 0; i < nPts; i++) {
    const z = zMin + (i / (nPts - 1)) * (zMax - zMin);
    const d = Math.exp(mu + z * sigma);
    const pct = i === 0 ? 0 : i === nPts - 1 ? 100 : normalCdf(z) * 100;
    rawPts.push({
      d: Number(d.toFixed(2)),
      pct: Number(pct.toFixed(2))
    });
  }

  const measuredCurve = normalizeMeasuredCurve(rawPts);
  const d10 = calcQuantileFromCurve(measuredCurve, 10);
  const d50 = calcQuantileFromCurve(measuredCurve, 50);
  const d90 = calcQuantileFromCurve(measuredCurve, 90);
  const d32 = calcSauterD32FromCurve(measuredCurve);

  const effectiveType = dHighUm >= 2000 && aggregateType === 'quartz_sand'
    ? 'basalt_ca'
    : aggregateType;
  const presetLabel = AGGREGATE_TYPE_PRESETS[effectiveType]?.label || '骨料';
  const defaultName = name?.trim() || `${presetLabel} (${rangeTag})`;

  const tightnessLabel = tightness === 'strict' ? '精筛窄级配 (5%~95%)' : tightness === 'wide' ? '宽级配 (12%~88%)' : '常规商用筛分 (8%~92%)';
  const notes = [
    `筛孔范围：${dLowUm.toFixed(0)} ~ ${dHighUm.toFixed(0)} μm（${(dLowUm / 1000).toFixed(2)} ~ ${(dHighUm / 1000).toFixed(2)} mm）`,
    `分布模型：${tightnessLabel}，生成 ${measuredCurve.length} 点光滑级配曲线`,
    `换算粒径：D10=${d10.toFixed(1)} μm · D50=${d50.toFixed(1)} μm · D90=${d90.toFixed(1)} μm`
  ];

  const materialSpec = buildAggregateMaterialSpec({
    aggregateType: effectiveType,
    name: defaultName,
    d10,
    d50,
    d90,
    d32,
    measuredCurve,
    psdSource: mode === 'mesh' ? 'mesh_calc' : 'range_calc'
  });

  return {
    valid: true,
    confidence: 'high',
    confidenceReason: `${rangeTag} 快速换算 · ${measuredCurve.length} 点曲线`,
    warnings: [],
    notes,
    rangeSummary: {
      mode,
      rangeTag,
      dLowUm,
      dHighUm,
      tightness
    },
    materialSpec
  };
}
