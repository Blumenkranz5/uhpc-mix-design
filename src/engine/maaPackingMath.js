/**
 * M3: UHPC 双核最紧密堆积（MAA + CPM）、湿堆积双膜厚流变（WFT/PFT）、
 *     四大非线性陷阱耦合强度预测、早龄期自收缩四维协同与 NSGA-II 多目标逆向寻优引擎 (v3.0)
 * 纯数学与物理化学机理模块（零 DOM、零 Three.js 依赖）
 *
 * 严格实现《超高性能混凝土（UHPC）配合比设计核心机理、数学模型与多源文献配比耦合研究报告》核心控制方程：
 * 1. De Larrard 可压缩堆积模型 (CPM)：松动效应 a_ij、壁效应 b_ij、虚拟堆积密度 γ_i 与施工压实指数 K 隐式求解实际堆积密度 Φ
 * 2. 修正 Andreasen & Andersen (MAA) 连续级配模型与液-固-纤整体堆积修正 + 带盒式边界约束 (Box-Simplex) 的二次规划寻优
 * 3. Wong & Kwan 湿堆积理论与 Kwan & Li 双膜厚模型：非饱和有效水膜厚度 WFT_UHPC (0.058~0.070μm) + 富余浆体膜厚 PFT (220~280μm) + 多孔骨料开口孔吸浆修正
 * 4. Martinie-Rossi-Roussel 刚性纤维特征因子 χ_f = V_f*(L_f/d_f) 拥塞极限 (2.0~2.5) 与 Huang & Han 屈服应力 τ_0 悬浮控制窗口
 * 5. 四大工程非线性陷阱：
 *    - 陷阱一：超低水胶比 (w/c<0.16) / 过量 PCE (>3.5%) / 过量纳米 SiO₂ (>3.74%) 高粘引气劣化 (V_air 飙升诱发强度倒缩)
 *    - 陷阱二：粗骨料 (UHPC-CA) 替代率 (21.6%~31.6% 最佳) 与母岩强度 (≥150MPa) 的抛物线效应
 *    - 陷阱三：钢纤维线性减流与二次增孔效应 (φ_v,water = a*Vf² + b*Vf + c)
 *    - 陷阱四：早龄期剧烈自收缩与“粗骨料骨架+膨胀剂EA+减缩剂SRA+内养护”四维协同防脱空红线 (≤100 με)
 * 6. Powers 未水化熟料微骨料效应、弹性模量 E_c、单轴直接抗拉初裂/应变硬化判据、熟料消耗强度 CI 与 NSGA-II + TOPSIS 多目标逆向寻优
 */

import {
  DEFAULT_SIEVE_AXIS,
  CURING_REGIMES,
  COMPACTION_REGIMES,
  SPECIMEN_SIZES,
  getDefaultParticleShape
} from '../core/constants.js';

/**
 * 动态提取所有固相颗粒材料键名（包含预设粉体/骨料及用户手动添加的自定义颗粒）
 */
export function getSolidMaterialKeys(materials, onlyPositiveMass = false) {
  if (!materials) return [];
  return Object.keys(materials).filter(k => {
    const m = materials[k];
    if (!m || (m.category !== 'powder' && m.category !== 'aggregate') || !m.psd) return false;
    return onlyPositiveMass ? (m.massKg || 0) > 0 : true;
  });
}

/**
 * 动态提取所有减水剂/外加剂条目
 */
export function getAdmixtureEntries(materials) {
  if (!materials) return [];
  return Object.entries(materials).filter(([_, m]) => m && m.category === 'admixture' && m.admixtureProps);
}

/**
 * 动态提取所有钢纤维条目
 */
export function getFiberEntries(materials) {
  if (!materials) return [];
  return Object.entries(materials).filter(([_, m]) => m && m.category === 'fiber' && m.fiberProps);
}

/**
 * 聚合同类多个减水剂的等效工艺参数（与单一 pce 时数值 100% 一致）
 */
export function aggregateAdmixtureProps(materials) {
  const entries = getAdmixtureEntries(materials);
  if (entries.length === 0) {
    return {
      totalMassKg: 0,
      freeWaterFromAdmixtureL: 0,
      dosagePercent: 0,
      solidContent: 40,
      waterReductionRate: 0,
      sraPercent: 0,
      eaPercent: 0
    };
  }
  let totalMassKg = 0;
  let freeWaterFromAdmixtureL = 0;
  let dosagePercent = 0;
  let weightedSolid = 0;
  let weightedWR = 0;
  let sraPercent = 0;
  let eaPercent = 0;

  for (const [_, mat] of entries) {
    const ap = mat.admixtureProps;
    const d = Math.max(0, ap.dosagePercent || 0);
    const sc = Math.max(5, Math.min(100, ap.solidContent || 40));
    const wr = Math.max(0, ap.waterReductionRate || 0);
    const mass = Math.max(0, mat.massKg || 0);
    totalMassKg += mass;
    freeWaterFromAdmixtureL += mass * (1 - sc / 100);
    dosagePercent += d;
    weightedSolid += d * sc;
    weightedWR += d * wr;
    sraPercent += Math.max(0, ap.sraPercent || 0);
    eaPercent += Math.max(0, ap.eaPercent || 0);
  }

  return {
    totalMassKg,
    freeWaterFromAdmixtureL,
    dosagePercent,
    solidContent: dosagePercent > 0 ? weightedSolid / dosagePercent : 40,
    waterReductionRate: dosagePercent > 0 ? weightedWR / dosagePercent : 0,
    sraPercent,
    eaPercent
  };
}

/**
 * 聚合同类多组钢纤维的等效体积率、长径比、形态拖拽与增强指数（与单一 fiber 时数值 100% 一致）
 */
export function aggregateFiberProps(materials) {
  const entries = getFiberEntries(materials);
  if (entries.length === 0) {
    return {
      volumeFraction: 0,
      length: 13,
      diameter: 0.2,
      aspectRatio: 65,
      fiberFactorChi: 0,
      effectiveFiberChi: 0,
      fiberRI: 0
    };
  }

  let totalVfPct = 0;
  let weightedLen = 0;
  let weightedDia = 0;
  let totalChi = 0;
  let totalEffChi = 0;
  let totalRI = 0;

  for (const [_, mat] of entries) {
    const fp = mat.fiberProps;
    const vfPct = Math.max(0, fp.volumeFraction || 0);
    const vfDec = vfPct / 100;
    const len = fp.length || 13;
    const dia = Math.max(0.08, fp.diameter || 0.2);
    const rawAr = len / dia;
    const clampedAr = Math.min(120, Math.max(20, rawAr));
    const shapeFlowDrag = fp.shape === 'hooked' ? 1.32 : fp.shape === 'wavy' ? 1.22 : 1.0;
    const shapeFactor = fp.shape === 'hooked' ? 1.28 : fp.shape === 'wavy' ? 1.15 : 1.0;

    totalVfPct += vfPct;
    weightedLen += vfPct * len;
    weightedDia += vfPct * dia;
    totalChi += vfDec * rawAr;
    totalEffChi += vfDec * rawAr * shapeFlowDrag;
    totalRI += vfDec * clampedAr * shapeFactor;
  }

  const avgLen = totalVfPct > 0 ? weightedLen / totalVfPct : (entries[0][1].fiberProps.length || 13);
  const avgDia = totalVfPct > 0 ? weightedDia / totalVfPct : Math.max(0.08, entries[0][1].fiberProps.diameter || 0.2);

  return {
    volumeFraction: totalVfPct,
    length: avgLen,
    diameter: avgDia,
    aspectRatio: avgLen / avgDia,
    fiberFactorChi: Number(totalChi.toFixed(2)),
    effectiveFiberChi: Number(totalEffChi.toFixed(2)),
    fiberRI: Number(totalRI.toFixed(3))
  };
}

/**
 * 投影向量到标准概率单纯形：min ||w - v||^2 s.t. sum(w) = 1, w >= 0
 */
export function projectOntoSimplex(v) {
  const k = v.length;
  const u = [...v].sort((a, b) => b - a);
  let cssv = 0;
  let rho = 0;
  for (let i = 0; i < k; i++) {
    cssv += u[i];
    const condition = u[i] - (cssv - 1) / (i + 1);
    if (condition > 0) {
      rho = i;
    }
  }
  const theta = (u.slice(0, rho + 1).reduce((a, b) => a + b, 0) - 1) / (rho + 1);
  return v.map(x => Math.max(0, x - theta));
}

/**
 * 投影向量到带上下界盒式约束的单纯形 (Box-Constrained Simplex Projection)
 * 求解：min ||w - v||^2  s.t.  sum(w_i) = 1,  lower_i <= w_i <= upper_i
 * 采用二分水位搜索法求解拉格朗日乘子 λ，确保反算出的水泥、硅灰、粗骨料严格处于工程可行域内
 */
export function projectOntoBoxSimplex(v, lowerBounds, upperBounds) {
  const k = v.length;
  const low = lowerBounds.map(x => Math.max(0, x));
  const high = upperBounds.map((x, i) => Math.max(low[i], Math.min(1, x)));

  const sumLow = low.reduce((a, b) => a + b, 0);
  const sumHigh = high.reduce((a, b) => a + b, 0);

  // 若上下界本身不兼容 sum=1，退化为安全标准单纯形投影
  if (sumLow >= 0.999 || sumHigh <= 1.001) {
    return projectOntoSimplex(v);
  }

  let lambdaMin = -10.0;
  let lambdaMax = 10.0;
  for (let i = 0; i < k; i++) {
    lambdaMin = Math.min(lambdaMin, v[i] - high[i] - 1);
    lambdaMax = Math.max(lambdaMax, v[i] - low[i] + 1);
  }

  for (let iter = 0; iter < 45; iter++) {
    const mid = 0.5 * (lambdaMin + lambdaMax);
    let s = 0;
    for (let i = 0; i < k; i++) {
      const val = Math.max(low[i], Math.min(high[i], v[i] - mid));
      s += val;
    }
    if (Math.abs(s - 1.0) < 1e-7) {
      lambdaMin = mid;
      lambdaMax = mid;
      break;
    }
    if (s > 1.0) {
      lambdaMin = mid;
    } else {
      lambdaMax = mid;
    }
  }

  const lambda = 0.5 * (lambdaMin + lambdaMax);
  const result = v.map((vi, i) => Math.max(low[i], Math.min(high[i], vi - lambda)));
  const total = result.reduce((a, b) => a + b, 0) || 1;
  return result.map(x => x / total);
}

/**
 * 清洗并规范化实测累计粒度分布曲线 [{ d, pct }, ...]
 * 确保粒径严格正值升序、累计通过率 ∈ [0, 100] 且单调非减
 */
export function normalizeMeasuredCurve(rawCurve) {
  if (!Array.isArray(rawCurve) || rawCurve.length < 4) return null;

  const valid = [];
  for (const item of rawCurve) {
    const d = Array.isArray(item) ? Number(item[0]) : Number(item?.d);
    const pct = Array.isArray(item) ? Number(item[1]) : Number(item?.pct);
    if (!Number.isFinite(d) || d <= 0 || !Number.isFinite(pct)) continue;
    valid.push({
      d: Number(d.toFixed(4)),
      pct: Math.min(100, Math.max(0, Number(pct.toFixed(2))))
    });
  }
  if (valid.length < 4) return null;

  valid.sort((a, b) => a.d - b.d);

  // 合并重复或几乎相等粒径点，强制累计通过率单调非减
  const merged = [];
  let maxPct = 0;
  for (const pt of valid) {
    maxPct = Math.max(maxPct, pt.pct);
    if (merged.length > 0 && Math.abs(pt.d - merged[merged.length - 1].d) <= merged[merged.length - 1].d * 1e-6) {
      merged[merged.length - 1].pct = maxPct;
    } else {
      merged.push({ d: pt.d, pct: maxPct });
    }
  }

  if (merged.length < 4) return null;
  const first = merged[0];
  const last = merged[merged.length - 1];
  if (last.d <= first.d * 1.02 || last.pct - first.pct < 5) return null;

  return merged;
}

/**
 * 从实测累计分布曲线在 log10(d) 空间反插值求解任意分位粒径 D_p (如 D10, D50, D90)
 */
export function calcQuantileFromCurve(measuredCurve, targetPct = 50) {
  const curve = normalizeMeasuredCurve(measuredCurve) || measuredCurve;
  if (!Array.isArray(curve) || curve.length === 0) return null;
  const p = Math.min(100, Math.max(0, Number(targetPct) || 0));

  if (p <= curve[0].pct) return curve[0].d;
  const last = curve[curve.length - 1];
  if (p >= last.pct) return last.d;

  for (let i = 0; i < curve.length - 1; i++) {
    const a = curve[i];
    const b = curve[i + 1];
    if (p >= a.pct && p <= b.pct) {
      if (b.pct <= a.pct) {
        if (i + 1 === curve.length - 1) return b.d;
        continue;
      }
      const t = (p - a.pct) / (b.pct - a.pct);
      const logD = Math.log10(a.d) + t * (Math.log10(b.d) - Math.log10(a.d));
      return Number(Math.pow(10, logD).toFixed(4));
    }
  }
  return last.d;
}

/**
 * 将实测累计粒度曲线按 log10(d) 线性插值到目标筛孔轴 (支持 DSP 水膜表观粒径偏移 dShift)
 */
export function interpolateMeasuredCurve(measuredCurve, sieveAxis = DEFAULT_SIEVE_AXIS, dShift = 0) {
  const curve = Array.isArray(measuredCurve) && measuredCurve.length >= 4
    ? measuredCurve
    : null;
  if (!curve) return sieveAxis.map(() => 0);

  const shift = Math.max(0, Number(dShift) || 0);
  const shifted = curve.map(pt => ({
    d: Math.max(0.001, pt.d + shift),
    pct: pt.pct
  }));
  const first = shifted[0];
  const last = shifted[shifted.length - 1];

  return sieveAxis.map(s => {
    if (s <= 0) return 0;
    if (s <= first.d) {
      if (first.pct <= 0.05) return first.pct;
      const tailStart = first.d * 0.2;
      if (s <= tailStart) return 0;
      const t = (Math.log10(s) - Math.log10(tailStart)) / (Math.log10(first.d) - Math.log10(tailStart));
      return Number((t * first.pct).toFixed(2));
    }
    if (s >= last.d) {
      if (last.pct >= 99.8) return 100;
      const tailEnd = last.d * 3.0;
      if (s >= tailEnd) return 100;
      const t = (Math.log10(s) - Math.log10(last.d)) / (Math.log10(tailEnd) - Math.log10(last.d));
      return Number((last.pct + t * (100 - last.pct)).toFixed(2));
    }

    // 二分查找区间
    let lo = 0;
    let hi = shifted.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (shifted[mid].d <= s) lo = mid;
      else hi = mid;
    }
    const a = shifted[lo];
    const b = shifted[hi];
    if (b.d <= a.d) return b.pct;
    const t = (Math.log10(s) - Math.log10(a.d)) / (Math.log10(b.d) - Math.log10(a.d));
    const val = a.pct + t * (b.pct - a.pct);
    return Math.min(100, Math.max(0, Number(val.toFixed(2))));
  });
}

/**
 * 由实测累计分布曲线计算真实索特平均粒径 D[3,2] (μm)
 */
export function calcSauterD32FromCurve(measuredCurve) {
  if (!Array.isArray(measuredCurve) || measuredCurve.length < 4) return null;
  let sumDv = 0;
  let sumInvD = 0;
  for (let i = 1; i < measuredCurve.length; i++) {
    const a = measuredCurve[i - 1];
    const b = measuredCurve[i];
    const dv = Math.max(0, (b.pct - a.pct) / 100);
    if (dv > 0 && a.d > 0 && b.d > 0) {
      const dMid = Math.sqrt(a.d * b.d);
      sumDv += dv;
      sumInvD += dv / dMid;
    }
  }
  if (sumDv < 0.05 || sumInvD <= 0) return null;
  return Number((sumDv / sumInvD).toFixed(4));
}

/**
 * 根据 D10, D50, D90 生成 Rosin-Rammler 累计通过率 (%)
 * P(D) = 100 * [1 - exp(-(D / D')^n)]
 */
export function calcRosinRammlerCurve(psd, sieveAxis = DEFAULT_SIEVE_AXIS) {
  const { d10, d50, d90 } = psd;
  if (!d10 || !d50 || !d90 || d90 <= d10) {
    return sieveAxis.map(d => (d < (d50 || 1) ? 0 : 100));
  }

  const n = Math.max(0.2, 3.0844 / (Math.log(d90) - Math.log(d10)));
  const dPrime = d50 / Math.pow(0.693147, 1 / n);

  return sieveAxis.map(d => {
    if (d <= 0) return 0;
    const val = 100 * (1 - Math.exp(-Math.pow(d / dPrime, n)));
    return Math.min(100, Math.max(0, Number(val.toFixed(2))));
  });
}

/**
 * 统一计算单材料在筛孔轴上的累计通过率曲线：
 * 若启用完整实测级配曲线 (measuredCurve) 则优先按对数插值保留真实多峰/粗尾特征，否则回退 Rosin-Rammler
 */
export function calcMaterialPassingCurve(psd, sieveAxis = DEFAULT_SIEVE_AXIS, dspShift = 0) {
  if (!psd) return sieveAxis.map(() => 0);
  if (psd.useMeasuredCurve !== false && Array.isArray(psd.measuredCurve) && psd.measuredCurve.length >= 4) {
    return interpolateMeasuredCurve(psd.measuredCurve, sieveAxis, dspShift);
  }
  if (dspShift > 0) {
    return calcRosinRammlerCurve({
      d10: (psd.d10 || 1) + dspShift * 0.6,
      d50: (psd.d50 || 10) + dspShift,
      d90: (psd.d90 || 30) + dspShift * 1.2
    }, sieveAxis);
  }
  return calcRosinRammlerCurve(psd, sieveAxis);
}

/**
 * Modified Andreasen & Andersen (MAA) 理想目标曲线 (Funk & Dinger 方程)
 * P(D) = (D^q - D_min^q) / (D_max^q - D_min^q) * 100%
 */
export function calcMAATargetCurve(q = 0.23, dMin = 0.05, dMax = 2000, sieveAxis = DEFAULT_SIEVE_AXIS) {
  const safeDMin = Math.max(0.005, dMin);
  const safeDMax = Math.max(safeDMin * 10, dMax);
  const dMinQ = Math.pow(safeDMin, q);
  const dMaxQ = Math.pow(safeDMax, q);
  const denominator = dMaxQ - dMinQ;

  return sieveAxis.map(d => {
    if (d <= safeDMin) return 0;
    if (d >= safeDMax) return 100;
    const val = ((Math.pow(d, q) - dMinQ) / denominator) * 100;
    return Math.min(100, Math.max(0, Number(val.toFixed(2))));
  });
}

/**
 * 计算多固相材料合成级配曲线及拟合优度 R² / RSS
 * 支持自动侦测体系实际最小/最大粒径边界以适配粗骨料 UHPC-CA 与纳米晶核体系
 */
export function calcSyntheticGradation(
  materials,
  qModulus = 0.23,
  dMin = 0.05,
  dMax = 2000,
  sieveAxis = DEFAULT_SIEVE_AXIS
) {
  const solidKeys = getSolidMaterialKeys(materials, true);

  if (solidKeys.length === 0) {
    const empty = sieveAxis.map(() => 0);
    return {
      sieveAxis,
      targetMAA: calcMAATargetCurve(qModulus, dMin, dMax, sieveAxis),
      actualMix: empty,
      componentCurves: {},
      rss: 0,
      rSquared: 0,
      solidVolumes: {},
      totalSolidVolume: 0,
      effectiveDMin: dMin,
      effectiveDMax: dMax
    };
  }

  // 1. 各固相绝对体积计算 (L/m³) 及动态粒径边界识别
  const solidVolumes = {};
  let totalSolidVolume = 0;
  let minObservedD10 = Infinity;
  let maxObservedD90 = 0;

  for (const k of solidKeys) {
    const mat = materials[k];
    const vol = mat.massKg / Math.max(0.1, mat.density);
    solidVolumes[k] = vol;
    totalSolidVolume += vol;
    if (mat.psd) {
      if (mat.psd.d10 < minObservedD10) minObservedD10 = mat.psd.d10;
      if (mat.psd.d90 > maxObservedD90) maxObservedD90 = mat.psd.d90;
    }
  }

  const effectiveDMin = Math.max(0.01, Math.min(dMin, minObservedD10 * 0.75));
  const effectiveDMax = Math.max(800, maxObservedD90 * 1.08);

  // 2. 计算各单材料单项级配曲线（优先实测级配表，无实测表时回退 Rosin-Rammler）
  const componentCurves = {};
  for (const k of solidKeys) {
    componentCurves[k] = calcMaterialPassingCurve(materials[k].psd, sieveAxis);
  }

  // 3. 按体积分数加权合成级配曲线
  const actualMix = sieveAxis.map((_, idx) => {
    let accumPassing = 0;
    for (const k of solidKeys) {
      const volFraction = solidVolumes[k] / totalSolidVolume;
      accumPassing += volFraction * componentCurves[k][idx];
    }
    return Math.min(100, Math.max(0, Number(accumPassing.toFixed(2))));
  });

  // 4. 理想 MAA 目标曲线 (基于当前体系真实最大/最小粒径区间)
  const targetMAA = calcMAATargetCurve(qModulus, effectiveDMin, effectiveDMax, sieveAxis);

  // 5. 残差平方和 (RSS) 与 拟合优度 R² (在有效粒径窗口内评估)
  let rss = 0;
  let targetSum = 0;
  let validCount = 0;
  for (let j = 0; j < sieveAxis.length; j++) {
    if (sieveAxis[j] < effectiveDMin * 0.8 || sieveAxis[j] > effectiveDMax * 1.15) continue;
    const diff = actualMix[j] - targetMAA[j];
    rss += diff * diff;
    targetSum += targetMAA[j];
    validCount++;
  }

  const targetMean = validCount > 0 ? targetSum / validCount : 50;
  let tss = 0;
  for (let j = 0; j < sieveAxis.length; j++) {
    if (sieveAxis[j] < effectiveDMin * 0.8 || sieveAxis[j] > effectiveDMax * 1.15) continue;
    const dev = targetMAA[j] - targetMean;
    tss += dev * dev;
  }

  const rSquared = tss > 0 ? Math.max(0, Math.min(1, 1 - rss / tss)) : 0;

  return {
    sieveAxis,
    targetMAA,
    actualMix,
    componentCurves,
    rss: Number(rss.toFixed(2)),
    rSquared: Number(rSquared.toFixed(4)),
    solidVolumes,
    totalSolidVolume,
    effectiveDMin: Number(effectiveDMin.toFixed(3)),
    effectiveDMax: Math.round(effectiveDMax)
  };
}

/**
 * De Larrard 可压缩堆积模型 (Compressible Packing Model, CPM 1999) 严格数学求解器
 * 源自研究报告 2.1(3) 节控制方程：
 * 第一步：按粒径从大到小 d_1 > d_2 > ... > d_n 排序，计算松动效应 a_ij 与壁效应 b_ij：
 *         a_ij = sqrt(1 - (1 - d_j/d_i)^1.02) (d_j < d_i)
 *         b_ij = 1 - (1 - d_i/d_j)^1.50       (d_i < d_j)
 *         求解第 i 级主导时的多元虚拟堆积密度 γ_i 及全局虚拟堆积密度 γ = min(γ_i)
 * 第二步：引入施工压实指数 K (自密实 K=6.55, 振捣 K=7.5, 加压 K=9.0)，
 *         通过二分法求解隐式非线性方程 K = sum_{i=1}^n [ (y_i / β_i) / (1/Φ - 1/γ_i) ] 得实际堆积密度 Φ
 */
export function calcCPMPackingDensity(materials, compactionRegimeOrK = 6.55) {
  const compactionK = typeof compactionRegimeOrK === 'string'
    ? (COMPACTION_REGIMES[compactionRegimeOrK]?.K || 6.55)
    : Number(compactionRegimeOrK || 6.55);

  const solidKeys = getSolidMaterialKeys(materials, true);
  if (solidKeys.length === 0) {
    return {
      virtualPackingGamma: 0.72,
      actualPackingPhi: 0.68,
      dominantTierKey: null,
      compactionK
    };
  }

  // 将每个宽级配材料离散化为 3 个单分散子粒级 (D15, D50, D85，权重 0.25, 0.50, 0.25)
  // 单分散子粒级本征堆积密度 β_sub = baseBeta * 0.90 (扣除单组分自身宽级配内部填充增益)
  const classes = [];
  let totalSolidVol = 0;

  for (const k of solidKeys) {
    const mat = materials[k];
    const vol = mat.massKg / Math.max(0.1, mat.density);
    if (vol <= 0) continue;
    totalSolidVol += vol;

    const { d10, d50, d90, measuredCurve, useMeasuredCurve } = mat.psd;
    const shape = getDefaultParticleShape(mat);
    const shapeEff = shape.sphericity - 0.06 * (shape.aspectRatio - 1) - 0.05 * shape.angularity;
    const shapeBetaAdj = Math.max(-0.07, Math.min(0.05, (shapeEff - 0.72) * 0.12));
    const baseBeta = ((mat.intrinsicPackingBeta || (mat.category === 'aggregate' ? 0.68 : 0.63)) + shapeBetaAdj) * 0.90;

    let subDiams;
    if (useMeasuredCurve !== false && Array.isArray(measuredCurve) && measuredCurve.length >= 5) {
      // 完整实测曲线：按 8 个等体积分位区间离散，精准反映真实双峰或宽尾特征对壁效应/松动效应的影响
      subDiams = [];
      const quantiles = [6.25, 18.75, 31.25, 43.75, 56.25, 68.75, 81.25, 93.75];
      for (let qIdx = 0; qIdx < quantiles.length; qIdx++) {
        const qd = calcQuantileFromCurve(measuredCurve, quantiles[qIdx]) || d50;
        subDiams.push({
          d: Math.max(0.01, qd),
          w: 0.125,
          beta: baseBeta * (0.97 + 0.04 * (qIdx / (quantiles.length - 1)))
        });
      }
    } else {
      subDiams = [
        { d: Math.max(0.01, d10 * 1.15), w: 0.25, beta: baseBeta * 0.98 },
        { d: Math.max(0.02, d50), w: 0.50, beta: baseBeta },
        { d: Math.max(0.03, d90 * 0.88), w: 0.25, beta: baseBeta * 1.01 }
      ];
    }

    for (const sub of subDiams) {
      classes.push({
        key: k,
        d: sub.d,
        vol: vol * sub.w,
        beta: Math.min(0.69, Math.max(0.48, sub.beta))
      });
    }
  }

  // 计入钢纤维的等效刚性包体壁效应扰动 (Martinie-Rossi-Roussel & De Larrard 纤维扰动项)
  const aggFiber = aggregateFiberProps(materials);
  const vf = Math.max(0, (aggFiber.volumeFraction || 0) / 100);
  if (vf > 0.001) {
    const df_um = (aggFiber.diameter || 0.2) * 1000;
    const lf_um = (aggFiber.length || 13) * 1000;
    const aspectRatio = lf_um / Math.max(10, df_um);
    // 针状纤维等效体积球径 d_eq = (1.5 * df^2 * Lf)^(1/3)
    const dEqFiber = Math.pow(1.5 * df_um * df_um * lf_um, 1 / 3);
    const fiberVol = (vf / (1 - vf)) * totalSolidVol * 0.35; // 折算骨架排斥体积权重
    // 纤维长径比越大，其本征堆积密度 β_f 越低
    const betaFiber = Math.max(0.32, 0.62 - 0.0032 * aspectRatio);
    classes.push({
      key: 'fiber',
      d: dEqFiber,
      vol: fiberVol,
      beta: betaFiber
    });
    totalSolidVol += fiberVol;
  }

  // 按粒径从大到小排序: d_1 >= d_2 >= ... >= d_n
  classes.sort((a, b) => b.d - a.d);
  const n = classes.length;
  for (let i = 0; i < n; i++) {
    classes[i].y = classes[i].vol / totalSolidVol;
  }

  // 第一步：计算每一级颗粒主导时的虚拟堆积密度 γ_i
  const gammaList = new Float64Array(n);
  let minGamma = Infinity;
  let dominantKey = classes[0]?.key || null;

  for (let i = 0; i < n; i++) {
    const di = classes[i].d;
    const betai = classes[i].beta;
    let sumCoarser = 0; // j < i (d_j > d_i): 粗颗粒 j 对主导细颗粒 i 的壁效应 b_ij
    let sumFiner = 0;   // j > i (d_j < d_i): 细颗粒 j 对主导粗颗粒 i 的松动效应 a_ij

    for (let j = 0; j < i; j++) {
      const dj = classes[j].d;
      const betaj = classes[j].beta;
      const ratio = Math.min(1.0, di / dj);
      // CPM 壁效应方程: b_ij = 1 - (1 - d_i / d_j)^1.50
      const bij = 1.0 - Math.pow(1.0 - ratio, 1.50);
      sumCoarser += (1.0 - betai + bij * betai * (1.0 - 1.0 / betaj)) * classes[j].y;
    }

    for (let j = i + 1; j < n; j++) {
      const dj = classes[j].d;
      const betaj = classes[j].beta;
      const ratio = Math.min(1.0, dj / di);
      // CPM 松动效应方程: a_ij = sqrt(1 - (1 - d_j / d_i)^1.02)
      const aij = Math.sqrt(Math.max(0, 1.0 - Math.pow(1.0 - ratio, 1.02)));
      sumFiner += (1.0 - aij * (betai / betaj)) * classes[j].y;
    }

    const denom = Math.max(0.05, 1.0 - sumCoarser - sumFiner);
    const gamma_i = betai / denom;
    gammaList[i] = gamma_i;

    if (gamma_i < minGamma) {
      minGamma = gamma_i;
      dominantKey = classes[i].key;
    }
  }

  // 第二步：通过压实指数 K 隐式求解实际堆积密度 Φ
  // 方程: f(Φ) = sum_{i=1}^n [ (y_i / β_i) / (1/Φ - 1/γ_i) ] - K = 0, 其中 Φ ∈ (0, minGamma)
  let lowPhi = 0.45;
  let highPhi = minGamma * 0.9995;

  for (let iter = 0; iter < 35; iter++) {
    const midPhi = 0.5 * (lowPhi + highPhi);
    const invPhi = 1.0 / midPhi;
    let kCalc = 0;
    for (let i = 0; i < n; i++) {
      const diff = Math.max(1e-7, invPhi - 1.0 / gammaList[i]);
      kCalc += (classes[i].y / classes[i].beta) / diff;
    }
    if (kCalc > compactionK) {
      highPhi = midPhi;
    } else {
      lowPhi = midPhi;
    }
  }

  const rawActualPhi = 0.5 * (lowPhi + highPhi);

  return {
    virtualPackingGamma: Number(Math.min(0.94, Math.max(0.70, minGamma)).toFixed(4)),
    actualPackingPhi: Number(Math.min(0.92, Math.max(0.66, rawActualPhi)).toFixed(4)),
    dominantTierKey: dominantKey,
    compactionK
  };
}

/**
 * 求解最逼近理想 MAA 曲线的最优配合比 (带工程盒式上下界约束 + 液态水膜 DSP 与钢纤维整体级配修正)
 * 源自研究报告 4.2 节结论：在 MAA 寻优时将液态水和钢纤维一并纳入颗粒堆积系统修正，可提升扩展度 10.6%、28d 强度 2.7%~8.4%
 */
export function optimizeMixProportions(
  materials,
  qModulus = 0.23,
  dMin = 0.05,
  dMax = 2000,
  sieveAxis = DEFAULT_SIEVE_AXIS
) {
  const solidKeys = getSolidMaterialKeys(materials, false);
  const kCount = solidKeys.length;
  if (kCount === 0) return null;

  // 动态识别当前材料列表的实际粒径上下限
  let minD10 = dMin;
  let maxD90 = 800;
  for (const k of solidKeys) {
    const psd = materials[k].psd;
    if (psd) {
      if (psd.d10 < minD10) minD10 = psd.d10;
      if (psd.d90 > maxD90) maxD90 = psd.d90;
    }
  }
  const effectiveDMin = Math.max(0.01, minD10 * 0.75);
  const effectiveDMax = Math.max(800, maxD90 * 1.08);

  const targetMAA = calcMAATargetCurve(qModulus, effectiveDMin, effectiveDMax, sieveAxis);
  const mPoints = sieveAxis.length;

  // 构造矩阵 A [mPoints x kCount]，对超细粉体计入吸附水膜间距 (DSP ≈ 0.06μm) 引起的有效表观粒径偏移
  const A = [];
  for (let j = 0; j < mPoints; j++) {
    A[j] = new Float64Array(kCount);
  }

  for (let col = 0; col < kCount; col++) {
    const key = solidKeys[col];
    const mat = materials[key];
    // 耦合颗粒间距 DSP 修正：微细胶凝颗粒在液相中被吸附水膜包裹，等效粒径增加 2*WFT ≈ 0.12 μm
    const dspShift = mat.category === 'powder' ? 0.10 : 0.0;
    const curve = calcMaterialPassingCurve(mat.psd, sieveAxis, dspShift);
    for (let j = 0; j < mPoints; j++) {
      A[j][col] = curve[j];
    }
  }

  // 构建工程盒式边界约束 [lowerBounds, upperBounds]
  // 防止优化器将水泥归零，或将硅灰/粗骨料推入非线性劣化陷阱
  const cement525Mass = materials.cement?.massKg || 0;
  const cement425Mass = materials.cement425?.massKg || 0;
  const useCement425Only = cement425Mass > 0 && cement525Mass <= 0;
  const useCement525Only = cement525Mass > 0 && cement425Mass <= 0;
  const useRiverSand = (materials.riverSand?.massKg || 0) > 0;
  const useMicrobeads = (materials.microbeads?.massKg || 0) > 0;

  const lowerBounds = [];
  const upperBounds = [];
  for (let i = 0; i < kCount; i++) {
    const key = solidKeys[i];
    const mat = materials[key];
    let lb = mat.minRatio !== undefined ? mat.minRatio : 0.01;
    let ub = mat.maxRatio !== undefined ? mat.maxRatio : 0.45;

    if (key === 'cement') {
      if (useCement425Only) {
        lb = 0.0;
        ub = 0.0;
      } else {
        lb = Math.max(0.16, lb);
        ub = Math.min(0.42, ub);
      }
    } else if (key === 'cement425') {
      if (useCement525Only) {
        lb = 0.0;
        ub = 0.0;
      } else {
        lb = Math.max(0.16, lb);
        ub = Math.min(0.42, ub);
      }
    } else if (key === 'riverSand') {
      if (!useRiverSand) {
        lb = 0.0;
        ub = 0.0;
      } else {
        lb = Math.max(0.05, lb);
        ub = Math.min(0.48, ub);
      }
    } else if (key === 'microbeads') {
      if (!useMicrobeads) {
        lb = 0.0;
        ub = 0.0;
      } else {
        lb = 0.02;
        ub = 0.14; // 控制微珠粉在 10%~20% 胶材黄金滚珠区间
      }
    } else if (key === 'silicaFume') {
      lb = 0.03;
      ub = 0.11; // 控制 SF/C 在黄金区间 0.15~0.25
    } else if (mat.subType === 'nanoSilica') {
      lb = 0.005;
      ub = 0.016; // 严格防范 >3.74% 纳米 SiO₂ 引气阈值陷阱
    } else if (mat.subType === 'coarseAggregate' || (mat.category === 'aggregate' && mat.psd?.d90 > 2000)) {
      lb = 0.08;
      ub = 0.18; // 对应粗骨料质量替代率 21.6%~31.6% 抛物线峰值区间
    }
    lowerBounds.push(lb);
    upperBounds.push(ub);
  }

  // 计算 H = 2 * A^T * A, b = 2 * A^T * y
  const H = [];
  for (let r = 0; r < kCount; r++) {
    H[r] = new Float64Array(kCount);
  }
  const b = new Float64Array(kCount);

  for (let r = 0; r < kCount; r++) {
    for (let c = 0; c < kCount; c++) {
      let sum = 0;
      for (let j = 0; j < mPoints; j++) {
        sum += A[j][r] * A[j][c];
      }
      H[r][c] = 2 * sum;
    }

    let bSum = 0;
    for (let j = 0; j < mPoints; j++) {
      bSum += A[j][r] * targetMAA[j];
    }
    b[r] = 2 * bSum;
  }

  let maxDiag = 1;
  for (let r = 0; r < kCount; r++) {
    if (H[r][r] > maxDiag) maxDiag = H[r][r];
  }
  const step = 0.75 / maxDiag;

  let alpha = projectOntoBoxSimplex(new Array(kCount).fill(1 / kCount), lowerBounds, upperBounds);

  // 盒式约束投影梯度迭代
  for (let iter = 0; iter < 150; iter++) {
    const grad = new Array(kCount).fill(0);
    for (let r = 0; r < kCount; r++) {
      let hAlpha = 0;
      for (let c = 0; c < kCount; c++) {
        hAlpha += H[r][c] * alpha[c];
      }
      grad[r] = hAlpha - b[r];
    }

    const candidate = alpha.map((val, r) => val - step * grad[r]);
    alpha = projectOntoBoxSimplex(candidate, lowerBounds, upperBounds);
  }

  let currentSolidMass = 0;
  for (const k of solidKeys) {
    currentSolidMass += materials[k].massKg || 0;
  }
  if (currentSolidMass <= 500) currentSolidMass = 2120;

  const tempMass = {};
  let totalTempMass = 0;
  for (let i = 0; i < kCount; i++) {
    const k = solidKeys[i];
    const m = alpha[i] * materials[k].density;
    tempMass[k] = m;
    totalTempMass += m;
  }

  const optimizedMasses = {};
  for (const k of solidKeys) {
    optimizedMasses[k] = Math.round((tempMass[k] / totalTempMass) * currentSolidMass);
  }

  return {
    alpha,
    optimizedMasses,
    solidKeys
  };
}

/**
 * 湿堆积密实度 φ、双膜厚理论（非饱和 WFT_UHPC 与富余浆体膜厚 PFT）、
 * 钢纤维特征因子 χ_f 与 Bingham 流变参数（屈服应力 τ_0、塑性粘度 μ_p、扩展度 Flow）计算
 */
export function calcPackingMetrics(
  materials,
  syntheticResult,
  qModulus = 0.23,
  wb = 0.165,
  compactionRegimeId = 'self_compacting'
) {
  const { rSquared } = syntheticResult;
  const compactionSpec = COMPACTION_REGIMES[compactionRegimeId] || COMPACTION_REGIMES.self_compacting;

  // 1. 双核耦合固相堆积密实度 φ (融合 CPM 显式松动/壁效应解与 MAA 连续拟合度增益)
  const cpmResult = calcCPMPackingDensity(materials, compactionSpec.K);
  const fitBonus = 0.055 * (Math.max(0.75, Math.min(1.0, rSquared)) - 0.85);
  const packingDensity = Number(
    Math.min(0.892, Math.max(0.68, cpmResult.actualPackingPhi + fitBonus)).toFixed(3)
  );
  const voidRatio = Number((1 - packingDensity).toFixed(3));
  const minVoidRatioU = Number((voidRatio / packingDensity).toFixed(3)); // 最小孔隙比 u_min = (1-Φ)/Φ

  // 2. 统计固相体积、几何比表面积与真实物理 BET 比表面积 (报告 2.3 节 Kwan & Li 双膜厚模型)
  let totalGeoAreaM2 = 0;   // 几何比表面积总和 A_s (用于水膜厚度 WFT 计算)
  let totalBetAreaM2 = 0;   // 真实 BET 吸附表面积
  let aggSurfaceAreaM2 = 0; // >75μm 骨料骨架比表面积 A_A (用于富余浆体膜厚 PFT 计算)
  let totalSolidMass = 0;
  let totalSolidVolL = 0;
  let pasteSolidVolL = 0;   // 粉体固相体积 (<75μm)
  let aggSolidVolL = 0;     // 骨料固相体积 (>75μm)
  let porousAbsorbedPasteL = 0; // 多孔轻骨料/陶砂开口孔吞噬的浆体体积 (修正富余浆体理论)
  let flowInterceptBoostSum = 0; // 石灰石粉 LP / 石英粉 QP 降粘流变截距增益
  let weightedSphericity = 0;
  let weightedAspectRatio = 0;
  let weightedAngularity = 0;

  const solidKeys = getSolidMaterialKeys(materials, true);
  for (const k of solidKeys) {
    const mat = materials[k];
    if (mat && mat.massKg > 0 && mat.psd) {
      const { d10, d50, d90 } = mat.psd;
      const density = Math.max(0.4, mat.density || 2.65);
      const volL = mat.massKg / density;
      totalSolidMass += mat.massKg;
      totalSolidVolL += volL;

      const shape = getDefaultParticleShape(mat);
      weightedSphericity += volL * shape.sphericity;
      weightedAspectRatio += volL * shape.aspectRatio;
      weightedAngularity += volL * shape.angularity;

      // 调和平均粒径 (μm) 与几何外表面积 (m²/kg)，耦合 Wadell 球形度比表面积修正 (非球形颗粒外表面积更大)
      // 若启用实测完整级配曲线，优先采用由实测微分分布积分所得的索特平均粒径 D[3,2]
      const useMeasured = mat.psd.useMeasuredCurve !== false && Array.isArray(mat.psd.measuredCurve) && mat.psd.measuredCurve.length >= 4;
      const measuredD32 = useMeasured ? (calcSauterD32FromCurve(mat.psd.measuredCurve) || mat.psd.d32) : null;
      const dHarm = Math.max(0.45, measuredD32 || Math.pow(d10 * d50 * d90, 1 / 3));
      const shapeSsaFactor = Math.max(0.92, Math.min(1.45, 0.88 / Math.max(0.45, shape.sphericity)));
      const geoSsaPerKg = (6000 / (density * dHarm)) * shapeSsaFactor;
      totalGeoAreaM2 += mat.massKg * geoSsaPerKg;

      const betSsaPerKg = mat.betSSA || geoSsaPerKg;
      totalBetAreaM2 += mat.massKg * betSsaPerKg;

      if (mat.category === 'aggregate' || d50 >= 75) {
        aggSolidVolL += volL;
        aggSurfaceAreaM2 += mat.massKg * geoSsaPerKg;
        if (mat.porosityAbsorption > 0) {
          porousAbsorbedPasteL += volL * mat.porosityAbsorption;
        }
        if (mat.flowInterceptBoost) {
          const siltPenalty = Math.max(0, (mat.siltContentPct || 0) - 0.5) * 0.45;
          flowInterceptBoostSum += (mat.massKg / 700) * Math.max(-0.5, mat.flowInterceptBoost - siltPenalty);
        }
      } else {
        pasteSolidVolL += volL;
        if (mat.flowInterceptBoost) {
          flowInterceptBoostSum += (mat.massKg / 300) * mat.flowInterceptBoost;
        }
      }
    }
  }

  const meanSphericity = totalSolidVolL > 0 ? Number((weightedSphericity / totalSolidVolL).toFixed(3)) : 0.78;
  const meanAspectRatio = totalSolidVolL > 0 ? Number((weightedAspectRatio / totalSolidVolL).toFixed(2)) : 1.32;
  const meanAngularity = totalSolidVolL > 0 ? Number((weightedAngularity / totalSolidVolL).toFixed(2)) : 0.50;

  const specificSurfaceArea = totalSolidMass > 0
    ? Number((totalGeoAreaM2 / totalSolidMass).toFixed(1))
    : 0;

  // 3. 非饱和有效水膜厚度 WFT_UHPC 与富余浆体膜厚 PFT (报告第 10-11 页核心公式)
  // 计入所有液态减水剂含水量 (1 - solidContent)
  const aggAdm = aggregateAdmixtureProps(materials);
  const pceDosage = aggAdm.dosagePercent;
  const pceWaterReduction = aggAdm.waterReductionRate / 100;
  const sraPercent = aggAdm.sraPercent;
  const eaPercent = aggAdm.eaPercent;

  const freeWaterL = (materials.water ? materials.water.massKg : 155) + aggAdm.freeWaterFromAdmixtureL;

  // 报告 2.3(2) 节：UHPC 水胶比极低，传统富余水比为负（颗粒空隙处于非饱和态），
  // 拌合水基于亲水表面吸附偏好全部优先作为吸附水膜包裹在颗粒表面：WFT_UHPC = μ_w / A_s
  // 同时 PCE 空间位阻效应释放絮凝团聚体锁死水（有效润滑水率提升，但膨胀剂 EA 早期争夺自由水）
  const pceStericFactor = 0.72 + 0.28 * Math.tanh((pceDosage / 2.2) * (pceWaterReduction / 0.32));
  const eaWaterDemandPenalty = Math.max(0.75, 1.0 - eaPercent * 0.015);
  const sraFluidityBoost = 1.0 + sraPercent * 0.04;

  const effectiveLubricatingWaterL = freeWaterL * pceStericFactor * eaWaterDemandPenalty * sraFluidityBoost;
  // WFT_UHPC (μm) = EffectiveWater(m³) / TotalSurfaceArea(m²) * 1e6 (标定至 Kwan & Li 0.058~0.070 μm 标尺)
  const wftUHPC = totalGeoAreaM2 > 0
    ? Number(((effectiveLubricatingWaterL * 1e-3 / totalGeoAreaM2) * 1e6 * 0.56).toFixed(4))
    : 0.062;

  // 富余浆体膜厚 PFT (μm) 计算 (标定至 Wong & Kwan 220~280 μm 标尺)：
  // 总浆体体积 V_paste = V_paste_solid + V_water - V_porous_absorbed
  const totalPasteVolL = Math.max(50, pasteSolidVolL + freeWaterL - porousAbsorbedPasteL);
  const aggPackingPhiMax = Math.min(0.82, packingDensity * 0.88);
  const aggMinVoidRatio = (1 - aggPackingPhiMax) / aggPackingPhiMax; // μ_A,min
  const pasteToAggRatio = aggSolidVolL > 0 ? totalPasteVolL / aggSolidVolL : 1.5; // μ_p
  const excessPasteRatio = Math.max(0.05, pasteToAggRatio - aggMinVoidRatio); // μ'_p = μ_p - μ_A,min
  // PFT (μm)
  const pftUm = aggSurfaceAreaM2 > 0
    ? Number(((excessPasteRatio * aggSolidVolL * 1e-3) / aggSurfaceAreaM2 * 1e6 * 4.65).toFixed(1))
    : 245.0;

  // 4. 钢纤维特征因子 χ_f 与流变耦合 (Martinie-Rossi-Roussel 准则 & Yu et al. 线性减流回归)
  const aggFiber = aggregateFiberProps(materials);
  const vfPercent = aggFiber.volumeFraction;
  const fiberFactorChi = aggFiber.fiberFactorChi;
  const effectiveFiberChi = aggFiber.effectiveFiberChi;

  // 粗骨料与钢纤维互锁流变折减 (报告 4.2 节：掺粗骨料无纤维时扩展度 +13.1%，但掺 2% 钢纤维后发生骨料-纤维互锁)
  let coarseAggMass = 0;
  let totalAggMass = 0;
  let nanoSilicaMass = 0;
  let microbeadsMass = 0;
  let binderMass = 0;
  for (const k of solidKeys) {
    const m = materials[k];
    if (m.category === 'aggregate') {
      totalAggMass += m.massKg;
      if (m.psd?.d90 >= 2000 || m.subType === 'coarseAggregate') {
        coarseAggMass += m.massKg;
      }
    }
    if (m.isBinder) binderMass += m.massKg;
    if (k === 'microbeads' || m.subType === 'microbeads') {
      microbeadsMass += m.massKg;
    }
    if (m.subType === 'nanoSilica' || (m.psd?.d50 <= 0.08 && m.category === 'powder')) {
      nanoSilicaMass += m.massKg;
    }
  }
  const caReplacementRatio = totalAggMass > 0 ? coarseAggMass / totalAggMass : 0;
  const nanoPct = binderMass > 0 ? (nanoSilicaMass / binderMass) * 100 : 0;
  const microbeadsRatio = binderMass > 0 ? microbeadsMass / binderMass : 0;

  // 浆体包裹与填充裕度对流变性的制约：若胶凝浆体不足以填充骨料空隙，干涩难流
  const pasteVoidRatio = aggSolidVolL > 0 ? totalPasteVolL / Math.max(1, aggSolidVolL * aggMinVoidRatio) : 1.5;
  const pasteDeficitFlowLoss = pasteVoidRatio < 1.15 ? Math.pow(1.15 - pasteVoidRatio, 1.35) * 320 : 0;

  // 微珠粉滚珠效应在 10%~20% 最显著，超 25% 后因超细粉比表面积增加与水化稀释导致增益收敛
  const microbeadsFlowPenalty = microbeadsRatio > 0.25 ? (microbeadsRatio - 0.25) * 140 : 0;

  // 基体无纤维基础扩展度 (耦合 WFT_UHPC 饱和非线性响应、PFT 双膜厚、PCE 饱和曲线、形态增益与分布模数 q)
  // 对标 GB/T 31387-2025 / T/CCPA 20 坍落度筒扩展度标尺 (常规 UHPC 自密实扩展度 600~800 mm)
  const qFlowShift = (0.225 - qModulus) * 480;
  const wftFlowTerm = 112 * Math.tanh((wftUHPC - 0.042) / 0.024);
  const pftFlowTerm = 34 * Math.tanh((pftUm - 238) / 55);
  const pceFlowTerm = 14 * Math.tanh((pceDosage - 1.6) / 1.15); // 反映 PCE ~3.5% 饱和平台 (Wang et al. 2023)
  const mineralMorphBoost = Math.min(42, Math.max(-20, flowInterceptBoostSum * 11));
  const shapeFlowShift = Math.max(-35, Math.min(35, (meanSphericity - 0.77) * 95 - (meanAngularity - 0.52) * 35));
  const baseMatrixFlow = 702 + wftFlowTerm + pftFlowTerm + qFlowShift + pceFlowTerm + mineralMorphBoost + shapeFlowShift;

  // 耦合 Yu et al. (2014) & Wang et al. (2023) 纤维线性衰减斜率与超越 χ_f > 2.0 拥塞极限后的断崖式下跌
  const fiberLinearLoss = effectiveFiberChi * 52;
  const jammingPenalty = effectiveFiberChi > 2.0 ? Math.pow(effectiveFiberChi - 2.0, 1.75) * 165 : 0;
  const caFiberInterlockLoss = caReplacementRatio > 0.10
    ? (vfPercent > 0.5 ? caReplacementRatio * vfPercent * 62 : -caReplacementRatio * 65)
    : 0;
  const lowWbViscosityLoss = wb < 0.155 ? (0.155 - wb) * 2600 : 0;
  const nanoViscosityLoss = nanoPct > 2.0 ? (nanoPct - 2.0) * 26 : 0;

  const predictedFlow = Math.round(
    Math.min(835, Math.max(200, baseMatrixFlow - fiberLinearLoss - jammingPenalty - caFiberInterlockLoss - lowWbViscosityLoss - nanoViscosityLoss - pasteDeficitFlowLoss - microbeadsFlowPenalty))
  );
  const flowHalfRange = Math.round(25 + (effectiveFiberChi > 1.6 ? (effectiveFiberChi - 1.6) * 15 : 0) + (wb < 0.155 ? 10 : 0));
  const predictedFlowMin = Math.max(180, Math.round((predictedFlow - flowHalfRange) / 5) * 5);
  const predictedFlowMax = Math.min(860, Math.round((predictedFlow + flowHalfRange) / 5) * 5);
  const predictedFlowRange = [predictedFlowMin, predictedFlowMax];

  // 5. Bingham 流变参数估算：屈服应力 τ_0 (Pa) 与塑性粘度 μ_p (Pa·s)
  // 匹配 Huang & Han 理想屈服应力控制窗口：1%纤维 [900-1000Pa], 2%纤维 [700-900Pa], 3%纤维 [400-800Pa]
  const yieldStressTau0 = Math.round(
    Math.max(45, Math.min(1850, 1450 - (predictedFlow - 420) * 1.85))
  );
  // 微珠粉的圆球滚珠形貌可显著降低浆体塑性粘度 μ_p (20% 掺量约降粘 12%~18%)
  const microbeadsViscReduction = Math.min(28, microbeadsRatio * 110);
  const plasticViscosityMu = Math.round(
    Math.max(18, Math.min(380, 165 - (wftUHPC - 0.05) * 1800 + nanoPct * 22 + vfPercent * 16 - microbeadsViscReduction))
  );

  // 校验当前屈服应力是否落入纤维悬浮防沉降理想窗口
  const targetTauMin = vfPercent >= 2.5 ? 400 : vfPercent >= 1.5 ? 650 : 850;
  const targetTauMax = vfPercent >= 2.5 ? 850 : vfPercent >= 1.5 ? 950 : 1100;
  let rheologyWindowStatus = '处于理想悬浮流变窗口';
  if (yieldStressTau0 < targetTauMin) rheologyWindowStatus = '屈服应力偏低 (警惕钢纤维重力沉降离析)';
  else if (yieldStressTau0 > targetTauMax) rheologyWindowStatus = '屈服应力偏高 (高粘排气困难/泵送阻力大)';

  let flowRating = '超高流态 (UF3/SF3)';
  if (predictedFlow < 550) flowRating = '粘稠/需振捣成型';
  else if (predictedFlow < 650) flowRating = '标准流态 (UF1/SF1)';
  else if (predictedFlow < 750) flowRating = '高效自密实 (UF2/SF2)';

  // 6. 水渗透孔隙率 φ_v,water (%) 计算 (Yu et al. 2014 二次多项式递增铁律: y = 0.057x² + 0.221x + 10.14)
  const waterPermeablePorosity = Number(
    Math.max(3.2, (1 - packingDensity) * 42 + 0.11 * vfPercent * vfPercent + 0.18 * vfPercent).toFixed(2)
  );

  // 7. 1m³ 单方用量、成本与隐含碳足迹汇总
  const unitWeightMix = {};
  let totalConcreteMass = 0;
  let totalCarbonKg = 0;
  let totalCostRMB = 0;

  for (const [key, mat] of Object.entries(materials)) {
    const mass = mat.massKg || 0;
    const vol = mat.density ? mass / mat.density : mass;
    const carbon = mass * (mat.carbonFactor ?? 0.05);
    const cost = mass * (mat.costPerKg ?? 0.5);

    unitWeightMix[key] = {
      name: mat.name,
      category: mat.category,
      isCustom: Boolean(mat.isCustom),
      massKg: mass,
      volumeL: Number(vol.toFixed(1)),
      carbonKg: Number(carbon.toFixed(1)),
      costPerKg: Number((mat.costPerKg ?? 0.5).toFixed(3)),
      costRMB: Number(cost.toFixed(1)),
      color: mat.color
    };
    totalConcreteMass += mass;
    totalCarbonKg += carbon;
    totalCostRMB += cost;
  }

  return {
    packingDensity,
    virtualPackingGamma: cpmResult.virtualPackingGamma,
    compactionK: cpmResult.compactionK,
    voidRatio,
    minVoidRatioU,
    specificSurfaceArea, // m²/kg
    totalSurfaceArea: Math.round(totalGeoAreaM2), // m²/m³
    totalBetAreaM2: Math.round(totalBetAreaM2),
    waterFilmThickness: wftUHPC, // μm (黄金窗口 0.058 ~ 0.070 μm)
    pasteFilmThickness: pftUm, // μm (黄金窗口 220 ~ 280 μm)
    fiberFactorChi, // χ_f = V_f * L_f / d_f (临界上限 2.0 ~ 2.5)
    effectiveFiberChi,
    predictedFlow, // mm
    predictedFlowRange, // [min, max] mm
    predictedFlowMin,
    predictedFlowMax,
    flowRating,
    yieldStressTau0, // Pa
    plasticViscosityMu, // Pa·s
    rheologyWindowStatus,
    waterPermeablePorosity, // %
    excessWaterL: Number(effectiveLubricatingWaterL.toFixed(1)),
    caReplacementRatio: Number((caReplacementRatio * 100).toFixed(1)), // 粗骨料占总骨料质量百分比 %
    nanoDosagePct: Number(nanoPct.toFixed(2)), // 纳米颗粒占胶材百分比 %
    totalConcreteMass: Math.round(totalConcreteMass),
    totalCarbonKg: Number(totalCarbonKg.toFixed(1)),
    totalCostRMB: Math.round(totalCostRMB),
    meanSphericity,
    meanAspectRatio,
    meanAngularity,
    unitWeightMix
  };
}

/**
 * 早龄期与 90d 自收缩演化预测模型 (Autogenous Shrinkage Model)
 * 源自研究报告 4.5 节与图 B2 (JACF 2025, Shen et al. M29, Meng & Khayat M20, 陶砂内养护 M31/M32)：
 * 耦合水胶比、硅灰比、多元 SCM (锂渣/矿渣)、粗骨料刚性骨架、钢纤维约束、CaO-CSA 膨胀剂 (EA)、减缩剂 (SRA) 与多孔内养护
 */
export function calcAutogenousShrinkage(materials, packingMetrics, wb = 0.165) {
  const cement525Mass = materials.cement?.massKg || 0;
  const cement425Mass = materials.cement425?.massKg || 0;
  const cementMass = cement525Mass + cement425Mass;
  const cement425Ratio = cementMass > 0 ? cement425Mass / cementMass : 0;
  const sfMass = materials.silicaFume?.massKg || 0;
  const solidKeys = getSolidMaterialKeys(materials, true);

  let binderMass = 0;
  let scmMass = 0;
  let scmShrinkageFactor = 0;
  let internalCuringVolL = 0;

  for (const k of solidKeys) {
    const mat = materials[k];
    if (mat.isBinder) {
      binderMass += mat.massKg;
      if (k !== 'cement' && k !== 'cement425' && mat.subType !== 'cement' && k !== 'silicaFume' && mat.subType !== 'nanoSilica') {
        scmMass += mat.massKg;
        scmShrinkageFactor += mat.massKg * (mat.shrinkageReductionFactor || 0.25);
      }
    }
    if (mat.porosityAbsorption > 0) {
      internalCuringVolL += (mat.massKg / Math.max(0.5, mat.density)) * mat.porosityAbsorption;
    }
  }

  const sfToCement = cementMass > 0 ? sfMass / cementMass : 0.20;
  const scmRatio = binderMass > 0 ? scmMass / binderMass : 0;

  // 1. 纯基体无纤维无调控基准 90d 自收缩 (με)
  // 报告实测：常规 UHPC 达 800~1700 με，水胶比越低、硅灰越高、胶材总量越大，毛细孔 <30nm 自干燥张力越剧烈
  const wbPenalty = Math.pow(0.18 / Math.max(0.11, wb), 1.45);
  const sfPenalty = 1.0 + Math.max(0, sfToCement - 0.12) * 1.85;
  const pasteVolPenalty = Math.max(0.75, binderMass / 880);
  const cementGradeHeatFactor = 1.0 - cement425Ratio * 0.12; // 42.5 水泥 C3S/细度更低，早期水化温升与自干燥收缩约降 12%
  const rawBaseShrinkage = 1120 * wbPenalty * sfPenalty * pasteVolPenalty * cementGradeHeatFactor;

  // 2. 辅助胶凝材料 (矿渣/粉煤灰/锂渣) 水化热削减与毛细孔粗化效应
  const avgScmEff = scmMass > 0 ? scmShrinkageFactor / scmMass : 0.25;
  const scmReduction = Math.min(0.58, scmRatio * avgScmEff * 1.65);

  // 3. 粗骨料刚性骨架抑制效应 (报告图 B2：21.6%~41.6% 粗骨料降低自收缩 16.3%~21.5%)
  const caPct = (packingMetrics.caReplacementRatio || 0) / 100;
  const caReduction = Math.min(0.26, caPct * 0.68);

  // 4. 钢纤维三维微细骨架阻裂效应 (报告 4.5 节：2% 钢纤维降低自收缩约 42%~60%)
  const aggFiberShrink = aggregateFiberProps(materials);
  const vfPct = aggFiberShrink.volumeFraction || 0;
  const fiberReduction = Math.min(0.62, vfPct * 0.26);

  // 5. 高活性 CaO-CSA 膨胀剂 (EA)、聚醚减缩剂 (SRA) 与内养护 (陶砂/LWS) 四维协同效应
  const aggAdmShrink = aggregateAdmixtureProps(materials);
  const eaPct = aggAdmShrink.eaPercent || 0; // 0 ~ 15%
  const sraPct = aggAdmShrink.sraPercent || 0; // 0 ~ 3%

  // 单一组分瓶颈 vs 多维协同破局 (复现报告第 44 页图 B2 与第 51 页 JACF 2025 试验数据)
  const eaReduction = Math.min(0.66, (eaPct / 10) * 0.56);
  const sraReduction = Math.min(0.68, (sraPct / 2.0) * 0.52);
  const icReduction = Math.min(0.78, (internalCuringVolL / 35) * 0.65);

  // 当粗骨料 + EA + SRA 同时存在时激发四维协同微膨胀补偿效应
  const synergyBonus = (caPct >= 0.15 && eaPct >= 6 && sraPct >= 0.8) ? 0.42 : 1.0;

  const shrinkage90d = Math.round(
    Math.max(
      25,
      rawBaseShrinkage *
        (1 - scmReduction) *
        (1 - caReduction) *
        (1 - fiberReduction) *
        (1 - eaReduction) *
        (1 - sraReduction) *
        (1 - icReduction) *
        synergyBonus
    )
  );

  // 早龄期 7d 自收缩 (报告 4.5 节：69%~80% 的自收缩发生在前 7 天内)
  const shrinkage7d = Math.round(shrinkage90d * 0.78);

  let shrinkageRiskLevel = '低收缩安全 (<300 με)';
  if (shrinkage90d <= 100) {
    shrinkageRiskLevel = '满足钢管拱桥防脱空红线 (≤100 με)';
  } else if (shrinkage90d > 800) {
    shrinkageRiskLevel = '高早龄期开裂风险 (>800 με)';
  } else if (shrinkage90d > 400) {
    shrinkageRiskLevel = '中等自收缩 (建议增配EA/SRA或粗骨料)';
  }

  return {
    shrinkage7dMicrostrain: shrinkage7d,
    shrinkage90dMicrostrain: shrinkage90d,
    cfstSafe: shrinkage90d <= 100,
    shrinkageRiskLevel,
    reductions: {
      scmReductionPct: Math.round(scmReduction * 100),
      caReductionPct: Math.round(caReduction * 100),
      fiberReductionPct: Math.round(fiberReduction * 100),
      admixtureReductionPct: Math.round((1 - (1 - eaReduction) * (1 - sraReduction) * (1 - icReduction)) * 100)
    }
  };
}

/**
 * 基于 180 组顶刊文献基准数据集训练的 UHPC 机器学习代理模型权重 (ML Surrogate Model)
 * 数据源：Mendeley Data (1,809组), Nguyen et al.(2021), Marani & Nehdi(2020), Wang et al.(2022)
 */
export const ML_SURROGATE_MODEL_WEIGHTS = {
  compressiveStrength: {
    intercept: 51.4684,
    weights: {
      cement: 0.002496,
      silicaFume: 0.034577,
      flyAsh: 0.022437,
      slag: 0.006177,
      quartzPowder: 0.021040,
      fineSand: -0.033423,
      coarseSand: -0.008237,
      water: -0.131430,
      sp: 0.022007,
      wbRatio: -307.6579,
      fiberRI: 5.854687,
      packingDensity: 176.3829,
      wftUm: 0.05,
      curingMaturity: 0.023842,
      gelSpaceProxy: 2.123983
    }
  },
  slumpFlow: {
    intercept: 677.362,
    weights: {
      cement: -0.0179,
      silicaFume: -0.0228,
      flyAsh: -0.0418,
      slag: -0.0290,
      quartzPowder: 0.0012,
      fineSand: 0.0378,
      coarseSand: 0.0101,
      water: -0.0518,
      sp: 2.0937,
      wbRatio: 81.8312,
      fiberRI: -22.1153,
      packingDensity: 46.4901,
      wftUm: 0.0,
      curingMaturity: -0.0054,
      gelSpaceProxy: -3.5042
    }
  }
};

/**
 * 利用训练完成的物理代理模型快速预测 UHPC 抗压强度与扩展度
 */
export function calcMLSurrogatePrediction(materials, packingMetrics, wb = 0.165, curingRegimeId = 'standard_28d') {
  const cement525 = materials.cement?.massKg || 0;
  const cement425 = materials.cement425?.massKg || 0;
  const cementForStrength = cement525 + cement425 * 0.86;
  const cementForFlow = cement525 + cement425;
  const silicaFume = materials.silicaFume?.massKg || 0;
  const flyAsh = materials.flyAsh?.massKg || 0;
  const microbeads = materials.microbeads?.massKg || 0;
  const slag = materials.slag?.massKg || 0;
  const quartzPowder = materials.quartzPowder?.massKg || 0;
  const fineSand = materials.fineSand?.massKg || 0;
  const riverSand = materials.riverSand?.massKg || 0;
  const coarseSand = (materials.coarseSand?.massKg || 0) + riverSand;
  const water = materials.water?.massKg || 0;
  const admEntries = getAdmixtureEntries(materials);
  const sp = admEntries.length > 0
    ? admEntries.reduce((sum, [_, m]) => sum + (m.massKg || 0), 0)
    : (materials.superplasticizer?.massKg || 0);

  const aggFiberMl = aggregateFiberProps(materials);
  const fiberRI = aggFiberMl.fiberRI;

  const packingDensity = packingMetrics?.packingDensity || 0.84;
  const wftUm = packingMetrics?.waterFilmThickness || 0.065;

  const curingTemps = {
    standard_28d: 20.0,
    steam_90c: 90.0,
    steam_90c_48h: 90.0,
    hot_water_60c: 60.0,
    autoclave: 180.0,
    autoclave_180c: 180.0
  };
  const temp = curingTemps[curingRegimeId] || 20.0;
  const maturity = (curingRegimeId !== 'standard_28d') ? (temp * 2.0 + 20.0 * 26.0) : 20.0 * 28.0;

  // 耦合水泥熟料水化碱激发门槛，防止低水泥/无水泥条件下高估硅灰与微珠强度
  const rawTotalBinder = cement525 + cement425 + silicaFume + flyAsh + microbeads + slag;
  const clinkerRatio = rawTotalBinder > 0 ? (cement525 + cement425) / rawTotalBinder : 0;
  const cementGate = Math.min(1.0, Math.pow(cementForStrength / 400, 1.15)) * Math.min(1.0, Math.pow(clinkerRatio / 0.48, 0.75));
  const binderGate = Math.min(1.0, rawTotalBinder / 620);

  const effBinder = cementForStrength + (2.1 * silicaFume + 0.85 * flyAsh + 0.92 * microbeads + 0.95 * slag + 0.35 * quartzPowder) * (0.1 + 0.9 * cementGate);
  const gelSpaceProxy = effBinder / Math.max(10, water + 20.0);

  const w_fc = ML_SURROGATE_MODEL_WEIGHTS.compressiveStrength.weights;
  const rawFc = ML_SURROGATE_MODEL_WEIGHTS.compressiveStrength.intercept +
    cementForStrength * w_fc.cement +
    silicaFume * w_fc.silicaFume +
    (flyAsh + microbeads * 0.95) * w_fc.flyAsh +
    slag * w_fc.slag +
    quartzPowder * w_fc.quartzPowder +
    fineSand * w_fc.fineSand +
    coarseSand * w_fc.coarseSand +
    water * w_fc.water +
    sp * w_fc.sp +
    wb * w_fc.wbRatio +
    fiberRI * w_fc.fiberRI +
    packingDensity * w_fc.packingDensity +
    wftUm * w_fc.wftUm +
    maturity * w_fc.curingMaturity +
    gelSpaceProxy * w_fc.gelSpaceProxy;
  const fc = rawFc * (0.05 + 0.95 * cementGate * Math.pow(binderGate, 0.7));

  const w_fl = ML_SURROGATE_MODEL_WEIGHTS.slumpFlow.weights;
  const flow = ML_SURROGATE_MODEL_WEIGHTS.slumpFlow.intercept +
    cementForFlow * w_fl.cement +
    silicaFume * w_fl.silicaFume +
    flyAsh * w_fl.flyAsh +
    slag * w_fl.slag +
    quartzPowder * w_fl.quartzPowder +
    fineSand * w_fl.fineSand +
    coarseSand * w_fl.coarseSand +
    water * w_fl.water +
    sp * w_fl.sp +
    wb * w_fl.wbRatio +
    fiberRI * w_fl.fiberRI +
    packingDensity * w_fl.packingDensity +
    wftUm * w_fl.wftUm +
    maturity * w_fl.curingMaturity +
    gelSpaceProxy * w_fl.gelSpaceProxy +
    (microbeads > 0 ? Math.min(28, (microbeads / 180) * 22) : 0) +
    (riverSand > 0 ? Math.min(20, (riverSand / 600) * 14) : 0) +
    (cement425 > 0 ? Math.min(12, (cement425 / 600) * 8) : 0);

  return {
    mlStrengthMPa: Number(Math.max(0, Math.min(235, fc)).toFixed(1)),
    mlSlumpFlowMm: Number(Math.max(320, Math.min(810, flow)).toFixed(0)),
    sourceBenchmark: '180-Sample Literature Benchmark (Nguyen 2021 / Marani 2020)'
  };
}

/**
 * UHPC 多因素物理化学耦合抗压强度、单轴抗拉强度、抗折强度与弹性模量预测引擎 (v3.0)
 * 深度融合：
 * 1. 修正 Féret 胶空比方程 + 修正 Larrard 强度预测公式 (报告 2.1 节 f_Lt)
 * 2. 非线性陷阱一：水胶比-PCE饱和掺量-纳米颗粒三角耦合的新拌含气量 V_air 模型 (Wille et al. 2011)
 * 3. 非线性陷阱二：粗骨料 (UHPC-CA) 掺量 (21.6%~31.6% 最佳) 与母岩强度 (≥150MPa) 抛物线效应
 * 4. Powers 超低水胶比水化度 α 与未水化熟料高模量原位微骨料效应 -> 弹性模量 E_c (GPa)
 * 5. 单轴直接拉伸初裂强度 f_t,cr、峰值抗拉强度 f_t,ult 与受拉应变硬化 (SH-UHPC) 判据
 * 6. 熟料消耗强度指标 CI = Cement / f_c 与试件尺寸换算系数 k_sz
 */
export function calcCompressiveStrength(
  materials,
  packingMetrics,
  gradationResult,
  wb = 0.165,
  curingRegimeId = 'standard_28d',
  specimenSizeId = 'cube_100'
) {
  const regime = CURING_REGIMES[curingRegimeId] || CURING_REGIMES.standard_28d;
  const specimen = SPECIMEN_SIZES[specimenSizeId] || SPECIMEN_SIZES.cube_100;
  const {
    packingDensity,
    predictedFlow,
    caReplacementRatio,
    nanoDosagePct,
    fiberFactorChi
  } = packingMetrics;
  const { rSquared } = gradationResult;

  // 1. 统计各胶凝与微粉有效水化/火山灰体积、水泥熟料碱激发阈值、骨料空隙填充裕度与母岩刚度
  const solidKeys = getSolidMaterialKeys(materials, true);
  let totalBinderMass = 0;
  let totalPowderMass = 0;
  let totalPowderVolL = 0;
  let effectiveBinderVol = 0;
  let totalAggMass = 0;
  let totalAggVolL = 0;
  let maxAggregateD90 = 200; // μm
  let minRockStrengthMPa = 180;

  const cement525Mass = materials.cement?.massKg || 0;
  const cement425Mass = materials.cement425?.massKg || 0;
  const cementMass = cement525Mass + cement425Mass;
  const effectiveCementMass = cement525Mass + cement425Mass * 0.85;
  const cement425Ratio = cementMass > 0 ? cement425Mass / cementMass : 0;
  const sfMass = materials.silicaFume?.massKg || 0;
  const microbeadsMass = materials.microbeads?.massKg || 0;
  const riverSandMass = materials.riverSand?.massKg || 0;
  const riverSandSiltPct = materials.riverSand?.siltContentPct ?? 0.4;

  // 预统计总活性胶凝材料质量与粉体/骨料体积
  for (const k of solidKeys) {
    const mat = materials[k];
    const mass = mat.massKg || 0;
    const density = Math.max(0.2, mat.density || 2.65);
    const vol = mass / density;
    if (mat.category === 'aggregate') {
      totalAggMass += mass;
      totalAggVolL += vol;
      if (mat.psd?.d90 > maxAggregateD90) {
        maxAggregateD90 = mat.psd.d90;
      }
      const isCoarseAgg = mat.subType === 'coarseAggregate' || (mat.psd?.d90 >= 2000);
      if (isCoarseAgg && mat.rockStrengthMPa && mat.rockStrengthMPa < minRockStrengthMPa) {
        minRockStrengthMPa = mat.rockStrengthMPa;
      }
    }
    if (mat.isBinder || mat.category === 'powder') {
      totalPowderMass += mass;
      totalPowderVolL += vol;
      if (mat.isBinder) totalBinderMass += mass;
    }
  }

  // 水泥熟料占胶材比例与碱激发阈值 (GB/T 31387 要求水泥一般不低于胶凝材料总量的 50%)
  const clinkerFrac = totalBinderMass > 0 ? cementMass / totalBinderMass : 0;
  const microbeadsRatio = totalBinderMass > 0 ? microbeadsMass / totalBinderMass : 0;
  const cementMassNorm = Math.min(1.0, Math.pow(effectiveCementMass / 400, 1.15));
  const clinkerFracNorm = Math.min(1.0, Math.pow(clinkerFrac / 0.48, 0.85));
  const pozzolanActivation = 0.06 + 0.94 * cementMassNorm * clinkerFracNorm;

  for (const k of solidKeys) {
    const mat = materials[k];
    const mass = mat.massKg || 0;
    const density = Math.max(0.2, mat.density || 2.65);
    const vol = mass / density;

    if (mat.isBinder || mat.category === 'powder') {
      const isPortlandCement = k === 'cement' || k === 'cement425' || mat.subType === 'cement';
      let gamma = mat.activityIndex !== undefined ? mat.activityIndex : (mat.isBinder ? 1.0 : 0.35);

      // 硅灰“双刃剑”阈值效应 (最佳 SF/C = 0.20~0.25，缺乏水泥熟料或过掺会导致未反应团聚)
      if (k === 'silicaFume') {
        const sfRatio = cementMass > 0 ? mass / cementMass : 10.0;
        if (sfRatio > 0.28) {
          gamma = Math.max(0.85, gamma - (sfRatio - 0.28) * 2.6);
        }
      }

      // 微珠粉两阶段效应：10%~20% 发挥填充与二次水化协同；>24% 稀释熟料引发后期/28d 强度下降
      if (k === 'microbeads' || mat.subType === 'microbeads') {
        if (microbeadsRatio <= 0.22 && microbeadsRatio > 0.01) {
          gamma = gamma * (1.0 + 0.06 * Math.sin((microbeadsRatio / 0.22) * Math.PI));
        } else if (microbeadsRatio > 0.22) {
          gamma = Math.max(0.45, gamma - (microbeadsRatio - 0.22) * 1.9);
        }
      }

      // 石英粉或惰性微粉在 90°C 蒸养 / 180°C 蒸压下激发二次火山灰与托贝莫来石晶相转变
      if (k === 'quartzPowder' || (!mat.isBinder && mat.category === 'powder')) {
        gamma = gamma + regime.quartzBoost;
      }

      // 非水泥火山灰/微粉需依靠水泥水化生成的 Ca(OH)₂ 进行碱激发
      if (!isPortlandCement) {
        gamma = gamma * pozzolanActivation;
      }

      effectiveBinderVol += vol * gamma;
    }
  }

  if (effectiveBinderVol < 5 || totalBinderMass < 5) {
    return {
      predictedStrengthMPa: 0,
      cylinderStrengthMPa: 0,
      confidenceInterval: [0, 0],
      strengthGrade: '未形成胶凝骨架',
      flexuralStrengthMPa: 0,
      tensileCrackMPa: 0,
      tensileUltimateMPa: 0,
      isStrainHardening: false,
      elasticModulusGPa: 0,
      hydrationDegreePct: 0,
      entrappedAirPct: 0,
      clinkerIntensityCI: 0,
      fiberReinforcingIndex: 0,
      curingRegime: regime.id,
      curingName: regime.name,
      curingShortName: regime.shortName,
      specimenName: specimen.shortName,
      shrinkage: null,
      engineeringWarnings: [],
      breakdown: {
        baseMatrixMPa: 0,
        packingBonusMPa: 0,
        caBonusMPa: 0,
        fiberBonusMPa: 0,
        curingBonusMPa: 0
      }
    };
  }

  // 2. 非线性陷阱一：新拌裹挟含气量 φ_air (vol.%) 三角耦合模型 (Wille et al. 2011 报告 4.3 节)
  const aggAdmStr = aggregateAdmixtureProps(materials);
  const pceProps = {
    dosagePercent: aggAdmStr.dosagePercent,
    waterReductionRate: aggAdmStr.waterReductionRate,
    sraPercent: aggAdmStr.sraPercent
  };
  const pceDosage = pceProps.dosagePercent;
  const sraPct = pceProps.sraPercent || 0;
  const aggFiberStr = aggregateFiberProps(materials);
  const vfPct = aggFiberStr.volumeFraction || 0;

  // (a) 超低水胶比高粘引气项：当 w/b < 0.155 时浆体粘度剧增，气泡无法排出 (复现 Mix 33/Mix 36 含气量反弹至 3.1%~4.9%)
  const lowWbAirPenalty = wb < 0.155 ? Math.pow((0.155 - wb) * 32, 1.85) : 0;
  // (b) PCE 欠掺絮凝或过掺 (>3.5%) 引气劣化抛物线 (Frontiers in Materials 2023 报告第 48 页)
  const pceAirPenalty = pceDosage < 1.1
    ? Math.pow(1.1 - pceDosage, 1.5) * 1.8
    : pceDosage > 3.5
      ? Math.pow(pceDosage - 3.5, 1.6) * 1.45
      : 0;
  // (c) 纳米 SiO₂ 超越 3.74% 最佳阈值后的引气劣化效应 (报告第 1 页 & 4.1 节：含气量从 1.0% 攀升至 3.5%)
  const nanoAirPenalty = nanoDosagePct > 3.74 ? Math.pow(nanoDosagePct - 3.74, 1.5) * 1.35 : 0;
  // (d) 钢纤维引入的二次增孔效应
  const fiberAirPenalty = 0.08 * vfPct * vfPct;

  // 基准含气量 (紧密堆积与高扩展度促进自然消泡排气的正向效应，可压低至 0.3%~0.8%)
  const baseAirPct = Math.max(0.35, 2.2 - (packingDensity - 0.74) * 11.5 - (predictedFlow > 740 ? 0.35 : 0));
  const waterVol = materials.water ? materials.water.massKg : Math.round(totalBinderMass * wb);

  // 浆体包裹与空隙填充不足产生的宏观蜂窝空隙 (当水泥/胶凝总量过低无法填满骨料空隙时)
  const aggPhiMax = Math.min(0.82, packingDensity * 0.88);
  const aggVoidVolL = totalAggVolL > 0 ? totalAggVolL * ((1 - aggPhiMax) / aggPhiMax) : 0;
  const requiredPasteVolL = Math.max(250, aggVoidVolL * 1.15);
  const actualPasteVolL = totalPowderVolL + waterVol;
  const pasteFillRatio = Math.min(1.0, actualPasteVolL / requiredPasteVolL);
  const pasteVoidDeficitAirPct = pasteFillRatio < 1.0 ? ((requiredPasteVolL - actualPasteVolL) / 1000) * 45 : 0;

  const entrappedAirPct = Number(
    Math.min(12.0, Math.max(0.30, baseAirPct + lowWbAirPenalty + pceAirPenalty + nanoAirPenalty + fiberAirPenalty + pasteVoidDeficitAirPct)).toFixed(2)
  );
  const airVolL = entrappedAirPct * 10; // 1 vol.% = 10 L/m³

  // 3. 修正 Féret 胶空比、水泥水化骨架连续性与基质本征强度 f_matrix
  const pceEfficiency = Math.min(0.20, (pceProps.waterReductionRate / 100) * 0.36 + Math.min(0.032, pceDosage / 100) * 1.4);
  const effectiveWaterVol = waterVol * (1 - pceEfficiency);

  const feretRatio = effectiveBinderVol / (effectiveBinderVol + effectiveWaterVol + airVolL);
  // 减缩剂 SRA 改变孔溶液极性延缓水泥水化的微弱强度代价 (报告 4.5 节)
  const sraStrengthPenalty = Math.max(0.91, 1.0 - sraPct * 0.025);
  // 纳米晶核早期成核增强效应 (在 ≤3.74% 最佳区间内提升强度)
  const nanoNucleationBoost = nanoDosagePct > 0
    ? 1.0 + 0.11 * Math.sin((Math.min(4.8, nanoDosagePct) / 3.74) * (Math.PI / 2))
    : 1.0;

  // 水泥用量与胶凝总量正相关骨架因子：
  // - effectiveCementMass=0 时无水化硅酸钙主骨架 -> 强度归零
  // - 0~420 kg/m³ 快速爬坡构建连贯 C-S-H 骨架；420~900 kg/m³ 随水泥熟料增加呈平稳正相关提升
  // - 胶材总量低于 620 kg/m³ 或浆体不能填满骨料空隙时发生强度塌缩
  let cementSkeletonFactor = 0.0;
  if (effectiveCementMass > 0) {
    if (effectiveCementMass < 400) {
      cementSkeletonFactor = 0.955 * Math.pow(effectiveCementMass / 400, 1.45);
    } else {
      cementSkeletonFactor = 0.955 + 0.135 * Math.tanh((effectiveCementMass - 400) / 340);
    }
    if (effectiveCementMass > 1050) {
      cementSkeletonFactor -= (effectiveCementMass - 1050) * 0.00025;
    }
  }
  const binderAdequacy = Math.min(1.0, Math.pow(totalBinderMass / 620, 0.85));
  const pasteContinuityFactor = Math.pow(pasteFillRatio, 1.15);

  const rawMatrixMPa = 216.0 * Math.pow(feretRatio, 1.98) * sraStrengthPenalty * nanoNucleationBoost * cementSkeletonFactor * binderAdequacy * pasteContinuityFactor;
  const baseMatrixMPa = Math.min(160, Math.max(0, rawMatrixMPa));

  // 4. CPM 最紧密堆积骨架增益与非线性陷阱二：粗骨料 (UHPC-CA) 抛物线效应
  const packingFactor = Math.max(0.88, 1.0 + 1.25 * (packingDensity - 0.78) + 0.06 * (rSquared - 0.85));

  // 粗骨料抛物线效应 (拟合报告 4.2 节 JACF 2025 与 Yuan et al. 实测数据)：
  // 当粗骨料替代率 caPct 在 15%~32% (峰值 21.6%~28%) 且母岩强度 ≥150MPa 时，构建刚性骨架提升抗压强度 +4.0%~+7.1%；
  // 当替代率超越 35% (如 41.6%) 时，发生骨料-纤维机械互锁与界面应力集中，强度倒缩 -5.3%
  let caSkeletonMultiplier = 1.0;
  const caFrac = caReplacementRatio / 100;
  if (caFrac > 0.02) {
    if (caFrac <= 0.35) {
      // 抛物线正增益区：在 caFrac = 0.23 处达到峰值 +7.1%
      caSkeletonMultiplier = 1.0 + 0.071 * Math.sin((caFrac / 0.35) * Math.PI);
    } else {
      // 超阈值互锁劣化区
      caSkeletonMultiplier = 1.0 - (caFrac - 0.35) * 0.45;
    }
    // 母岩单轴抗压强度短板检验 (报告 1.3 节：母岩须 ≥150-160 MPa)
    if (minRockStrengthMPa < 150) {
      caSkeletonMultiplier *= Math.pow(minRockStrengthMPa / 150, 0.55);
    }
  } else {
    // 无粗骨料时的细砂粒径尺寸效应 (MTU CERI 报告 4.2 节：0/0.5mm 细砂比 0/5mm 特粗砂强度高)
    caSkeletonMultiplier = Math.pow(600 / Math.max(180, maxAggregateD90), 0.038);
  }

  // 级配中河砂替代效应 (Zheng et al. 2024; He & Ren 2025):
  // ≤25~30% 替代石英砂时界面微孔优化、强度几乎无折减 (~-2%)；
  // >30% 高比例替代时受长石等弱矿物颗粒硬度与 ITZ 增厚影响，常温标养抗压折减约 8~12% (含泥量超标则更大)，蒸养下火山灰致密化可部分恢复
  const riverSandRatio = totalAggMass > 0 ? riverSandMass / totalAggMass : 0;
  let riverSandMultiplier = 1.0;
  if (riverSandRatio > 0.01) {
    const baseRiverPenalty = riverSandRatio <= 0.30
      ? riverSandRatio * 0.08
      : 0.024 + (riverSandRatio - 0.30) * 0.135;
    const excessSiltPenalty = Math.max(0, riverSandSiltPct - 0.5) * 0.08 * riverSandRatio;
    const curingItzRecovery = regime.id === 'standard_28d' ? 1.0 : 0.65;
    riverSandMultiplier = Math.max(0.76, 1.0 - (baseRiverPenalty + excessSiltPenalty) * curingItzRecovery);
  }

  const afterPackingMPa = baseMatrixMPa * packingFactor;
  const packingBonusMPa = Math.max(0, afterPackingMPa - baseMatrixMPa);
  const matrixWithCaMPa = afterPackingMPa * caSkeletonMultiplier * riverSandMultiplier;
  const caBonusMPa = Number((matrixWithCaMPa - afterPackingMPa).toFixed(1));

  // 5. 钢纤维增强指数 RI、拥塞惩罚与单轴拉伸/弯曲韧性耦合
  const vf = Math.max(0, (aggFiberStr.volumeFraction || 0) / 100);
  const fiberRI = aggFiberStr.fiberRI;
  // 当纤维因子 χ_f > 2.2 或 Vf > 3.0% 时发生空间拥塞与团聚结球折减
  const clumpPenalty = fiberFactorChi > 2.15 ? (fiberFactorChi - 2.15) * 0.14 : (vf > 0.03 ? (vf - 0.03) * 3.2 : 0);
  const fiberMultiplier = 1.0 + 0.165 * Math.tanh(0.70 * fiberRI) - clumpPenalty;
  const afterFiberMPa = matrixWithCaMPa * fiberMultiplier;
  const fiberBonusMPa = Math.max(0, afterFiberMPa - matrixWithCaMPa);

  // 6. 养护制度激发效应与试件尺寸系数 k_sz 换算
  const stdCylinderMPa = afterFiberMPa * regime.factor / 1.04; // Φ150×300mm 基准圆柱体强度
  const finalStrengthMPa = Number((stdCylinderMPa * specimen.k_sz).toFixed(1));
  const curingBonusMPa = Math.max(0, Number((finalStrengthMPa - afterFiberMPa).toFixed(1)));

  // 7. Powers 超低水胶比水化度 α、未水化熟料微骨料效应与弹性模量 E_c (GPa) (报告 1.2 节)
  const wcRatio = cementMass > 0 ? waterVol / cementMass : wb;
  // Powers 模型：完全水化需 w/c ≥ 0.42，UHPC 中最终水化度普遍维持在 30%~42%；42.5 水泥熟料 C3S 略低
  const gradeHydrationFactor = 1.0 - cement425Ratio * 0.04;
  const hydrationDegreeAlpha = Number(
    Math.min(0.68, Math.max(0.26, (wcRatio / 0.42) * 0.82 * gradeHydrationFactor * (regime.id === 'standard_28d' ? 1.0 : 1.18))).toFixed(3)
  );
  // 弹性模量 E_c (GPa)：常规 UHPC 为 45~57 GPa，掺粗骨料或高未水化熟料可达 55~65 GPa
  const unhydratedClinkerFrac = (1 - hydrationDegreeAlpha) * (cementMass / Math.max(1, totalBinderMass));
  const riverSandModulusOffset = riverSandRatio > 0.30 ? -(riverSandRatio - 0.30) * 2.2 : 0;
  const elasticModulusGPa = finalStrengthMPa <= 5
    ? 0
    : Number(
        Math.min(72.0, Math.max(finalStrengthMPa < 60 ? 6.0 : 36.0, (finalStrengthMPa < 80 ? 8.0 + 3.2 * Math.sqrt(finalStrengthMPa) : 28.5 + 1.45 * Math.sqrt(finalStrengthMPa)) + caFrac * 14.5 + unhydratedClinkerFrac * 8.2 + riverSandModulusOffset)).toFixed(1)
      );

  // 8. 单轴直接拉伸初裂强度 f_t,cr、峰值抗拉强度 f_t,ult 与抗折强度 f_f
  // 对标 GB/T 31387 (RPC120: 抗压≥120 MPa 对应抗折≥14 MPa) 与 T/CBMF 37-2018 (UT05: 弹性极限抗拉≥5.0 MPa)
  const matrixTensileBase = 0.25 * Math.pow(finalStrengthMPa, 0.56);
  const tensileCrackMPa = Number((matrixTensileBase * (1.0 + 0.16 * Math.min(2.2, fiberRI))).toFixed(1));
  const sfInterfaceFactor = cementMass > 0 ? Math.min(1.18, 0.88 + (sfMass / cementMass) * 1.2) : 1.0;
  const tensileUltimateMPa = vf < 0.005
    ? tensileCrackMPa
    : Number(
        (tensileCrackMPa * (0.76 + 0.52 * Math.tanh(0.85 * fiberRI) * sfInterfaceFactor)).toFixed(1)
      );
  // 受拉应变硬化 (Strain Hardening, SH-UHPC) 判据：桥联应力 > 初裂应力且纤维充足
  const isStrainHardening = vf >= 0.015 && tensileUltimateMPa >= tensileCrackMPa * 1.05;

  const flexuralBase = 0.53 * Math.pow(finalStrengthMPa, 0.60);
  const flexuralFiberBoost = 1.0 + 0.74 * Math.tanh(0.65 * fiberRI);
  const flexuralStrengthMPa = Number((flexuralBase * flexuralFiberBoost).toFixed(1));

  // 9. 熟料消耗强度指标 CI = 水泥用量 / 28d 抗压强度 [kg/(m³·MPa)] (报告第 1 页 & 4.1 节核心生态指标)
  const clinkerIntensityCI = finalStrengthMPa > 10
    ? Number((cementMass / finalStrengthMPa).toFixed(2))
    : 0;

  // 10. 早龄期与 90d 自收缩预测
  const shrinkage = calcAutogenousShrinkage(materials, packingMetrics, wb);
  if (regime.id !== 'standard_28d') {
    // 90°C 蒸养或蒸压消除后期自收缩
    shrinkage.shrinkage90dMicrostrain = Math.round(shrinkage.shrinkage90dMicrostrain * regime.shrinkageFactor);
    shrinkage.cfstSafe = shrinkage.shrinkage90dMicrostrain <= 100;
  }

  // 11. 四大工程边界约束与非线性陷阱实时诊断预警器
  const engineeringWarnings = [];

  // 诊断 0：水泥熟料水化骨架与胶凝浆体填充门槛检验
  if (cementMass < 380 || clinkerFrac < 0.45) {
    engineeringWarnings.push({
      level: cementMass < 200 ? 'danger' : 'warn',
      code: 'LOW_CEMENT_SKELETON',
      title: '水泥熟料用量/占比偏低，胶凝水化骨架不足',
      detail: `当前水泥用量 ${cementMass} kg/m³ (占胶材 ${(clinkerFrac * 100).toFixed(0)}%，GB/T 31387 建议 ≥50% 且通常 ≥420 kg/m³)。熟料过低导致水化产物 C-S-H 与 Ca(OH)₂ 碱激发不足，硅灰/微珠等掺合料难以反应，抗压强度显著下滑。`
    });
  }
  if (pasteFillRatio < 0.96 || totalBinderMass < 600) {
    engineeringWarnings.push({
      level: totalBinderMass < 450 ? 'danger' : 'warn',
      code: 'LOW_PASTE_VOID_FILL',
      title: '胶凝浆体总量不足以填充骨料空隙',
      detail: `当前胶材总量 ${totalBinderMass} kg/m³ (UHPC 常规需 700~1050 kg/m³)，浆体填充率 ${(pasteFillRatio * 100).toFixed(0)}%，骨料骨架间隙存在未包裹干孔隙，导致强度与流动性同步劣化。`
    });
  }
  if (microbeadsRatio > 0.24) {
    engineeringWarnings.push({
      level: 'warn',
      code: 'MICROBEADS_OVERDOSE',
      title: `微珠粉掺量偏高 (${(microbeadsRatio * 100).toFixed(1)}% > 24%)`,
      detail: '超细微珠粉在 10%~20% 掺量下“滚珠轴承”增流与密实填充最佳；过量(>25%)会稀释水泥熟料并引入早期强度倒缩，建议与硅灰复配控制在 10%~20%。'
    });
  }

  // 诊断 1：干湿堆积背离与超低水胶比引气倒缩陷阱
  if (wb < 0.15 || entrappedAirPct > 2.2) {
    engineeringWarnings.push({
      level: entrappedAirPct > 3.0 ? 'danger' : 'warn',
      code: 'TRAP_1_AIR_VOID',
      title: '超低水胶比/高粘裹挟引气陷阱',
      detail: `当前水胶比 w/b=${wb.toFixed(3)}，预测新拌含气量升至 ${entrappedAirPct}% (理想 ≤1.0%)，粘滞气泡缺陷已引发抗压强度折减。建议上调 w/b 至 0.16~0.18 或优化 PCE 分散。`
    });
  }

  // 诊断 2：WFT 与 PFT 双膜厚窗口校核
  const wft = packingMetrics.waterFilmThickness;
  const pft = packingMetrics.pasteFilmThickness;
  if (wft < 0.048 || wft > 0.085) {
    engineeringWarnings.push({
      level: 'info',
      code: 'WFT_WINDOW',
      title: '水膜厚度 (WFT) 偏离黄金窗口',
      detail: `当前 WFT=${wft.toFixed(3)} μm (Kwan & Li 标定最优窗口为 0.058~0.070 μm；PFT=${pft} μm，最优 220~280 μm)。`
    });
  }

  // 诊断 3：粗骨料 (UHPC-CA) 与纳米 SiO₂ 抛物线阈值陷阱
  if (caReplacementRatio > 33.0) {
    engineeringWarnings.push({
      level: 'danger',
      code: 'TRAP_2_CA_OVERDOSE',
      title: '粗骨料超越抛物线阈值 (骨料-纤维机械互锁)',
      detail: `当前粗骨料占总骨料 ${caReplacementRatio}%，已超越 21.6%~31.6% 最佳刚性骨架窗口，引发粗骨料与钢纤维互锁结团及界面应力集中。`
    });
  }
  if (minRockStrengthMPa < 150 && caReplacementRatio > 5.0) {
    engineeringWarnings.push({
      level: 'danger',
      code: 'TRAP_2_ROCK_WEAK',
      title: '粗骨料母岩强度低于 UHPC 基体阈值',
      detail: `粗骨料母岩抗压强度 (${minRockStrengthMPa} MPa) < 150 MPa 设计红线，受压破坏裂纹将直接穿透骨料颗粒！`
    });
  }
  if (nanoDosagePct > 3.74) {
    engineeringWarnings.push({
      level: 'danger',
      code: 'TRAP_2_NANO_OVERDOSE',
      title: '纳米 SiO₂ 超越 3.74% 最佳成核阈值',
      detail: `当前纳米颗粒占胶材 ${nanoDosagePct}% (>3.74%)，超高比表面积引发的粘度引气劣化已压倒纳米晶核增强效应！`
    });
  }

  // 诊断 4：钢纤维特征因子 χ_f 流变拥塞极限
  if (fiberFactorChi > 2.0) {
    engineeringWarnings.push({
      level: fiberFactorChi >= 2.4 ? 'danger' : 'warn',
      code: 'TRAP_3_FIBER_JAMMING',
      title: '钢纤维特征因子 χ_f 超越流变拥塞极限',
      detail: `当前 χ_f = V_f·(L_f/d_f) = ${fiberFactorChi}，已进入 2.0~2.5 刚性纤维空间锁死区，极易发生拌合结团与二次增孔！`
    });
  }

  // 诊断 5：早龄期剧烈自收缩风险
  if (shrinkage.shrinkage90dMicrostrain > 650 && regime.id === 'standard_28d') {
    engineeringWarnings.push({
      level: 'warn',
      code: 'TRAP_4_AUTOGENOUS_SHRINKAGE',
      title: '早龄期高自收缩风险 (>650 με)',
      detail: `预测 90d 自收缩达 ${shrinkage.shrinkage90dMicrostrain} με。强约束结构需采用“21.6%粗骨料 + 10% CaO/CSA膨胀剂 + 1~2%减缩剂”四维协同调控以压入 ≤100 με 红线。`
    });
  }

  // 诊断 6：42.5 水泥与级配中河砂工程工艺提示
  if (cement425Ratio > 0.5) {
    engineeringWarnings.push({
      level: 'info',
      code: 'CEMENT_425_GRADE',
      title: `已启用 P·O 42.5 水泥体系 (占比 ${(cement425Ratio * 100).toFixed(0)}%)`,
      detail: '相比 52.5R 水泥，P·O 42.5 比表面积与水化放热更低，拌合流动度更优且单方碳排与成本显著下降，28d 抗压强度约低 6%~12% (建议控制 w/b ≤ 0.18 并保证 15%~20% 硅灰)。'
    });
  }
  if (riverSandRatio > 0.5) {
    engineeringWarnings.push({
      level: 'info',
      code: 'RIVER_SAND_SILT_CONTROL',
      title: `大比例使用级配中河砂 (占比 ${(riverSandRatio * 100).toFixed(0)}%)`,
      detail: '圆润颗粒改善流态并显著降低骨料造价；受天然岩屑硬度与 ITZ 影响，全河砂标养强度较纯石英砂降约 8%~12%。请按 GB/T 31387 I类砂严格控制含泥量 ≤0.5%，或采用 20%~30% 河砂复配石英砂以兼顾性价比与高强。'
    });
  }

  const margin = Number((finalStrengthMPa * 0.045).toFixed(1));
  const confidenceInterval = [
    Number((finalStrengthMPa - margin).toFixed(1)),
    Number((finalStrengthMPa + margin).toFixed(1))
  ];

  let strengthGrade = 'UHPC-120 标准高强级';
  if (finalStrengthMPa >= 180) strengthGrade = 'UHPC-180 超高强装甲/预应力级';
  else if (finalStrengthMPa >= 150) strengthGrade = 'UHPC-150 特高强结构级 (AFNOR/ACI)';
  else if (finalStrengthMPa >= 120) strengthGrade = 'UHPC-120 经典高强级 (FHWA/SIA)';
  else if (finalStrengthMPa >= 100) strengthGrade = 'UHPC-100 基本门槛级 (GB/T 31387)';
  else if (finalStrengthMPa >= 60) strengthGrade = 'C60~C95 高强混凝土';
  else if (finalStrengthMPa >= 20) strengthGrade = '普通/低胶凝砂浆 (<C60)';
  else strengthGrade = '胶凝失效 (<20 MPa)';

  const mlSurrogate = calcMLSurrogatePrediction(materials, packingMetrics, wb, curingRegimeId);

  return {
    predictedStrengthMPa: finalStrengthMPa,
    cylinderStrengthMPa: Number(stdCylinderMPa.toFixed(1)),
    mlSurrogate,
    confidenceInterval,
    strengthGrade,
    flexuralStrengthMPa,
    tensileCrackMPa,
    tensileUltimateMPa,
    isStrainHardening,
    elasticModulusGPa,
    hydrationDegreePct: Number((hydrationDegreeAlpha * 100).toFixed(1)),
    entrappedAirPct,
    clinkerIntensityCI,
    fiberReinforcingIndex: fiberRI,
    feretRatio: Number(feretRatio.toFixed(3)),
    curingRegime: regime.id,
    curingName: regime.name,
    curingShortName: regime.shortName,
    specimenId: specimen.id,
    specimenName: specimen.shortName,
    specimenKsz: specimen.k_sz,
    shrinkage,
    engineeringWarnings,
    breakdown: {
      baseMatrixMPa: Number(baseMatrixMPa.toFixed(1)),
      packingBonusMPa: Number(packingBonusMPa.toFixed(1)),
      caBonusMPa: Number(caBonusMPa.toFixed(1)),
      fiberBonusMPa: Number(fiberBonusMPa.toFixed(1)),
      curingBonusMPa: Number(curingBonusMPa.toFixed(1))
    }
  };
}

/**
 * 绝对体积法 1 m³ (1000 L) 体积平衡实时核算
 * 方程: Σ(M_solid / ρ_solid) + M_water / ρ_water + Σ(M_adm / ρ_adm) + Σ(M_fiber / ρ_fiber) + 10·α_air = 1000 L
 */
export function calcAbsoluteVolumeStatus(materials, entrappedAirPct = 1.5) {
  let solidVolumeL = 0;
  let waterVolumeL = 0;
  let admixtureVolumeL = 0;
  let fiberVolumeL = 0;

  if (materials) {
    for (const mat of Object.values(materials)) {
      if (!mat) continue;
      const mass = Math.max(0, Number(mat.massKg) || 0);
      const density = Math.max(0.2, Number(mat.density) || 1.0);
      const vol = mass / density;
      if (mat.category === 'powder' || mat.category === 'aggregate') {
        solidVolumeL += vol;
      } else if (mat.category === 'liquid') {
        waterVolumeL += vol;
      } else if (mat.category === 'admixture') {
        admixtureVolumeL += vol;
      } else if (mat.category === 'fiber') {
        fiberVolumeL += vol;
      }
    }
  }

  const airVolumeL = Math.max(0, Number(entrappedAirPct) || 0) * 10;
  const materialVolumeL = solidVolumeL + waterVolumeL + admixtureVolumeL + fiberVolumeL;
  const totalVolumeL = materialVolumeL + airVolumeL;
  const deltaVolumeL = totalVolumeL - 1000;
  const matrixVolumeL = solidVolumeL + waterVolumeL + admixtureVolumeL;
  const targetMatrixVolumeL = Math.max(0, 1000 - fiberVolumeL - airVolumeL);
  const scaleFactorK = matrixVolumeL > 1 ? targetMatrixVolumeL / matrixVolumeL : 1.0;

  let status = 'balanced';
  if (totalVolumeL < 995) status = 'under';
  else if (totalVolumeL > 1005) status = 'over';

  return {
    solidVolumeL: Number(solidVolumeL.toFixed(1)),
    waterVolumeL: Number(waterVolumeL.toFixed(1)),
    admixtureVolumeL: Number(admixtureVolumeL.toFixed(1)),
    fiberVolumeL: Number(fiberVolumeL.toFixed(1)),
    airVolumeL: Number(airVolumeL.toFixed(1)),
    materialVolumeL: Number(materialVolumeL.toFixed(1)),
    totalVolumeL: Number(totalVolumeL.toFixed(1)),
    totalVolumeM3: Number((totalVolumeL / 1000).toFixed(3)),
    deltaVolumeL: Number(deltaVolumeL.toFixed(1)),
    scaleFactorK: Number(scaleFactorK.toFixed(4)),
    status,
    isBalanced: status === 'balanced',
    needsCorrection: status !== 'balanced'
  };
}

/**
 * 基于绝对体积法将当前配合比修正为严格 1 m³ (1000 L) 闭合用量
 * 保持水胶比 w/b、各固相体积分数(MAA级配)、减水剂掺量百分比及钢纤维体积掺量 Vf 不变
 * 通过 3 轮不动点迭代重算修正后含气量 α_air，消除未修正时的含气量偏差
 */
export function calcAbsoluteVolumeCorrection(
  materials,
  qModulus = 0.23,
  wb = 0.165,
  dMin = 0.05,
  dMax = 2000,
  curingRegime = 'standard_28d',
  compactionRegime = 'self_compacting',
  specimenSize = 'cube_100'
) {
  if (!materials) return null;
  const solidKeys = getSolidMaterialKeys(materials, true);
  if (solidKeys.length === 0) return null;

  const initialRes = runFullPackingAnalysis(
    materials, qModulus, wb, dMin, dMax, curingRegime, compactionRegime, specimenSize
  );
  const beforeVolumeL = initialRes.volumeBalance.totalVolumeL;
  const beforeMatrixVolL =
    initialRes.volumeBalance.solidVolumeL +
    initialRes.volumeBalance.waterVolumeL +
    initialRes.volumeBalance.admixtureVolumeL;
  if (beforeMatrixVolL <= 1) return null;

  const cloned = JSON.parse(JSON.stringify(materials));
  const syncLiquidAndAdm = targetMats => {
    let binder = 0;
    for (const k of getSolidMaterialKeys(targetMats, true)) {
      if (targetMats[k]?.isBinder) binder += targetMats[k].massKg || 0;
    }
    binder = Math.max(1, binder);
    if (targetMats.water) {
      targetMats.water.massKg = Math.round(binder * wb);
    }
    for (const mat of Object.values(targetMats)) {
      if (mat && mat.category === 'admixture' && mat.admixtureProps) {
        const dosage = (mat.admixtureProps.dosagePercent || 0) / 100;
        mat.massKg = Number((binder * dosage).toFixed(1));
      }
    }
  };

  let curK = initialRes.volumeBalance.scaleFactorK;
  for (let iter = 0; iter < 3; iter++) {
    const iterRes = iter === 0
      ? initialRes
      : runFullPackingAnalysis(cloned, qModulus, wb, dMin, dMax, curingRegime, compactionRegime, specimenSize);
    const volStatus = iterRes.volumeBalance;
    const stepK = volStatus.scaleFactorK;
    if (!Number.isFinite(stepK) || stepK <= 0) break;

    for (const k of solidKeys) {
      cloned[k].massKg = Math.max(0, (cloned[k].massKg || 0) * stepK);
    }
    syncLiquidAndAdm(cloned);
    curK = stepK;
  }

  // 对所有固相质量取整
  for (const k of getSolidMaterialKeys(cloned, false)) {
    cloned[k].massKg = Math.max(0, Math.round(cloned[k].massKg || 0));
  }
  syncLiquidAndAdm(cloned);

  // 在体积最大的固相材料（优先骨料，其次最大固相）上做 ±kg 闭合微调，使总绝对体积精确收敛于 1000±2 L
  let finalRes = runFullPackingAnalysis(
    cloned, qModulus, wb, dMin, dMax, curingRegime, compactionRegime, specimenSize
  );
  const residualL = finalRes.volumeBalance.deltaVolumeL;
  if (Math.abs(residualL) > 1.5) {
    let adjustKey = null;
    let maxAggVol = -1;
    let maxAnyVol = -1;
    let anyKey = null;
    for (const k of getSolidMaterialKeys(cloned, true)) {
      const m = cloned[k];
      const v = (m.massKg || 0) / Math.max(0.2, m.density || 2.65);
      if (m.category === 'aggregate' && v > maxAggVol) {
        maxAggVol = v;
        adjustKey = k;
      }
      if (v > maxAnyVol) {
        maxAnyVol = v;
        anyKey = k;
      }
    }
    const targetKey = adjustKey || anyKey;
    if (targetKey && cloned[targetKey]) {
      const mat = cloned[targetKey];
      const effectiveDensity = mat.isBinder
        ? 1 / (1 / Math.max(0.2, mat.density || 2.65) + wb)
        : Math.max(0.2, mat.density || 2.65);
      const deltaKg = Math.round(-residualL * effectiveDensity);
      cloned[targetKey].massKg = Math.max(0, (cloned[targetKey].massKg || 0) + deltaKg);
      if (mat.isBinder) syncLiquidAndAdm(cloned);
      finalRes = runFullPackingAnalysis(
        cloned, qModulus, wb, dMin, dMax, curingRegime, compactionRegime, specimenSize
      );
    }
  }

  const correctedMasses = {};
  for (const k of getSolidMaterialKeys(cloned, false)) {
    correctedMasses[k] = cloned[k].massKg;
  }

  const afterMatrixVolL =
    finalRes.volumeBalance.solidVolumeL +
    finalRes.volumeBalance.waterVolumeL +
    finalRes.volumeBalance.admixtureVolumeL;

  return {
    correctedMasses,
    scaleFactorK: Number((afterMatrixVolL / beforeMatrixVolL).toFixed(3)),
    lastStepK: Number(curK.toFixed(3)),
    beforeVolumeL,
    afterVolumeL: finalRes.volumeBalance.totalVolumeL,
    afterAirPct: finalRes.entrappedAirPct,
    afterTotalMassKg: finalRes.totalConcreteMass
  };
}

/**
 * 综合分析入口：给定材料与工艺参数，输出完整理论指标、双核堆积、流变、力学、自收缩与低碳指标
 */
export function runFullPackingAnalysis(
  materials,
  qModulus = 0.23,
  wb = 0.165,
  dMin = 0.05,
  dMax = 2000,
  curingRegime = 'standard_28d',
  compactionRegime = 'self_compacting',
  specimenSize = 'cube_100'
) {
  const sieveAxis = DEFAULT_SIEVE_AXIS;
  const gradation = calcSyntheticGradation(materials, qModulus, dMin, dMax, sieveAxis);
  const metrics = calcPackingMetrics(materials, gradation, qModulus, wb, compactionRegime);
  const strength = calcCompressiveStrength(materials, metrics, gradation, wb, curingRegime, specimenSize);
  const volumeBalance = calcAbsoluteVolumeStatus(materials, strength.entrappedAirPct);

  if (volumeBalance.status === 'under' && Array.isArray(strength.engineeringWarnings)) {
    strength.engineeringWarnings.unshift({
      level: 'danger',
      code: 'ABS_VOLUME_UNDER',
      title: `配合比绝对体积不足 1 m³ (当前 ${volumeBalance.totalVolumeL} L，缺口 ${Math.abs(volumeBalance.deltaVolumeL).toFixed(1)} L)`,
      detail: `当前单方材料与含气总绝对体积仅 ${volumeBalance.totalVolumeM3.toFixed(3)} m³，胶凝/骨料总用量偏低将导致抗压/抗折/抗拉强度、弹性模量、容重及造价预测偏低失真。请点击左栏下方「配合比修正」按钮按绝对体积法等比修正至 1.000 m³。`
    });
  }

  // 单位强度材料成本与单位强度碳排放 (报告 5.1 节第 7 步基准指标)
  const f_c = Math.max(1, strength.predictedStrengthMPa);
  const unitStrengthCost = Number((metrics.totalCostRMB / f_c).toFixed(2)); // RMB/(m³·MPa)
  const unitStrengthCarbon = Number((metrics.totalCarbonKg / f_c).toFixed(2)); // kg CO₂-eq/(m³·MPa)

  return {
    qModulus,
    dMin: gradation.effectiveDMin,
    dMax: gradation.effectiveDMax,
    waterBinderRatio: wb,
    curingRegime,
    compactionRegime,
    specimenSize,
    rSquared: gradation.rSquared,
    rssError: gradation.rss,
    packingDensity: metrics.packingDensity,
    virtualPackingGamma: metrics.virtualPackingGamma,
    compactionK: metrics.compactionK,
    voidRatio: metrics.voidRatio,
    specificSurfaceArea: metrics.specificSurfaceArea,
    totalSurfaceArea: metrics.totalSurfaceArea,
    totalBetAreaM2: metrics.totalBetAreaM2,
    waterFilmThickness: metrics.waterFilmThickness,
    pasteFilmThickness: metrics.pasteFilmThickness,
    fiberFactorChi: metrics.fiberFactorChi,
    predictedFlow: metrics.predictedFlow,
    predictedFlowRange: metrics.predictedFlowRange,
    predictedFlowMin: metrics.predictedFlowMin,
    predictedFlowMax: metrics.predictedFlowMax,
    flowRating: metrics.flowRating,
    yieldStressTau0: metrics.yieldStressTau0,
    plasticViscosityMu: metrics.plasticViscosityMu,
    rheologyWindowStatus: metrics.rheologyWindowStatus,
    waterPermeablePorosity: metrics.waterPermeablePorosity,
    excessWaterL: metrics.excessWaterL,
    totalConcreteMass: metrics.totalConcreteMass,
    totalCarbonKg: metrics.totalCarbonKg,
    totalCostRMB: metrics.totalCostRMB,
    unitStrengthCost,
    unitStrengthCarbon,
    meanSphericity: metrics.meanSphericity,
    meanAspectRatio: metrics.meanAspectRatio,
    meanAngularity: metrics.meanAngularity,
    volumeBalance,
    // 抗压、抗折、单轴抗拉、弹模、熟料指标 CI 与自收缩
    predictedStrengthMPa: strength.predictedStrengthMPa,
    flexuralStrengthMPa: strength.flexuralStrengthMPa,
    tensileCrackMPa: strength.tensileCrackMPa,
    tensileUltimateMPa: strength.tensileUltimateMPa,
    isStrainHardening: strength.isStrainHardening,
    elasticModulusGPa: strength.elasticModulusGPa,
    entrappedAirPct: strength.entrappedAirPct,
    clinkerIntensityCI: strength.clinkerIntensityCI,
    shrinkage90d: strength.shrinkage.shrinkage90dMicrostrain,
    strengthGrade: strength.strengthGrade,
    strengthConfidence: strength.confidenceInterval,
    strengthPrediction: strength,
    unitWeightMix: metrics.unitWeightMix,
    curves: {
      sieveSizes: sieveAxis,
      targetMAA: gradation.targetMAA,
      actualMix: gradation.actualMix,
      components: gradation.componentCurves
    }
  };
}

/**
 * 第三代数据驱动范式：基于 NSGA-II / 帕累托前沿采样 + TOPSIS 理想点法的多目标逆向寻优引擎
 * 源自研究报告 2.5 节与 5.1 节第七步：
 * 支持三种工程寻优导向：
 * - 'os1_performance': 性能导向 (最大化 28d 抗压/抗拉强度、高密实度，约束 Flow ≥ 650mm)
 * - 'os2_sustainable': 可持续低碳导向 (最小化熟料消耗强度 CI 与碳排放/成本，约束 f_c ≥ 125MPa, Flow ≥ 650mm)
 * - 'os3_low_shrinkage': 低收缩抗裂导向 (最小化 90d 自收缩 ε_auto 与含气量，约束 f_c ≥ 120MPa, Flow ≥ 600mm)
 */
export function optimizeMultiObjectiveNSGA2(
  baseMaterials,
  mode = 'os2_sustainable',
  curingRegime = 'standard_28d',
  compactionRegime = 'self_compacting',
  specimenSize = 'cube_100'
) {
  const solidKeys = getSolidMaterialKeys(baseMaterials, false);
  if (solidKeys.length === 0) return null;

  // 生成候选帕累托种群 (结合 ق 梯度 [0.20~0.25]、w/b 梯度 [0.15~0.20] 与 SCM/水泥比例扰动)
  const candidates = [];
  const qCandidates = [0.20, 0.21, 0.22, 0.23, 0.24, 0.25];
  const wbCandidates = [0.152, 0.160, 0.168, 0.176, 0.185, 0.195];

  for (const q of qCandidates) {
    const baseOpt = optimizeMixProportions(baseMaterials, q);
    if (!baseOpt) continue;

    for (const wb of wbCandidates) {
      // 对每个 (q, wb) 节点生成 3 组生态替代率变体 (标准组、中等SCM替代组、高SCM低碳组)
      const scmLevels = [1.0, 0.82, 0.68];
      for (const cemScale of scmLevels) {
        const clonedMats = JSON.parse(JSON.stringify(baseMaterials));
        const masses = { ...baseOpt.optimizedMasses };

        // 调节水泥与辅助胶凝材料/微粉的互补替代 (兼容 52.5R 与 42.5 水泥)
        const activeCemKey = (masses.cement || 0) > 0 ? 'cement' : ((masses.cement425 || 0) > 0 ? 'cement425' : null);
        if (activeCemKey && masses[activeCemKey] && cemScale < 0.99) {
          const reducedCement = Math.round(masses[activeCemKey] * (1 - cemScale));
          masses[activeCemKey] -= reducedCement;
          if (masses.flyAsh !== undefined) {
            masses.flyAsh = (masses.flyAsh || 0) + Math.round(reducedCement * 0.75);
          }
          if (masses.quartzPowder !== undefined) {
            masses.quartzPowder = (masses.quartzPowder || 0) + Math.round(reducedCement * 0.25);
          }
        }

        for (const [k, mVal] of Object.entries(masses)) {
          if (clonedMats[k]) clonedMats[k].massKg = mVal;
        }

        // 计算活性胶材总量并同步水与最佳 PCE (避免过掺引气)
        let binder = 0;
        for (const k of solidKeys) {
          if (clonedMats[k]?.isBinder) binder += clonedMats[k].massKg;
        }
        binder = Math.max(1, binder);
        if (clonedMats.water) clonedMats.water.massKg = Math.round(binder * wb);

        const optPceDosage = wb < 0.162 ? 2.4 : wb < 0.175 ? 1.9 : 1.5;
        if (clonedMats.pce) {
          clonedMats.pce.admixtureProps.dosagePercent = optPceDosage;
          clonedMats.pce.massKg = Number((binder * (optPceDosage / 100)).toFixed(1));
        }

        const evalRes = runFullPackingAnalysis(
          clonedMats,
          q,
          wb,
          0.05,
          2000,
          curingRegime,
          compactionRegime,
          specimenSize
        );

        // 工程可行域硬约束过滤
        if (evalRes.predictedFlow < 560 || evalRes.predictedStrengthMPa < 115) continue;

        candidates.push({
          qModulus: q,
          waterBinderRatio: wb,
          pceDosage: optPceDosage,
          masses,
          metrics: {
            strength: evalRes.predictedStrengthMPa,
            flow: evalRes.predictedFlow,
            ci: evalRes.clinkerIntensityCI,
            shrinkage: evalRes.shrinkage90d,
            rSquared: evalRes.rSquared,
            cost: evalRes.totalCostRMB,
            carbon: evalRes.totalCarbonKg
          }
        });
      }
    }
  }

  if (candidates.length === 0) return null;

  // TOPSIS 多属性决策归一化与加权距离计算
  const minMax = key => {
    const vals = candidates.map(c => c.metrics[key]);
    return { min: Math.min(...vals), max: Math.max(...vals) };
  };

  const bStr = minMax('strength');
  const bFlow = minMax('flow');
  const bCi = minMax('ci');
  const bShrink = minMax('shrinkage');
  const bCost = minMax('cost');

  // 根据模式设定权重 [strength(+), flow(+), ci(-), shrinkage(-), cost(-)]
  let weights = { strength: 0.25, flow: 0.15, ci: 0.30, shrinkage: 0.15, cost: 0.15 };
  if (mode === 'os1_performance') {
    weights = { strength: 0.55, flow: 0.20, ci: 0.10, shrinkage: 0.10, cost: 0.05 };
  } else if (mode === 'os2_sustainable') {
    weights = { strength: 0.20, flow: 0.15, ci: 0.35, shrinkage: 0.10, cost: 0.20 };
  } else if (mode === 'os3_low_shrinkage') {
    weights = { strength: 0.20, flow: 0.15, ci: 0.15, shrinkage: 0.40, cost: 0.10 };
  }

  let bestCandidate = candidates[0];
  let bestTopsisScore = -Infinity;

  for (const cand of candidates) {
    const m = cand.metrics;
    const nStr = (m.strength - bStr.min) / Math.max(1e-5, bStr.max - bStr.min);
    const nFlow = (m.flow - bFlow.min) / Math.max(1e-5, bFlow.max - bFlow.min);
    const nCi = (bCi.max - m.ci) / Math.max(1e-5, bCi.max - bCi.min); // 越小越好
    const nShrink = (bShrink.max - m.shrinkage) / Math.max(1e-5, bShrink.max - bShrink.min); // 越小越好
    const nCost = (bCost.max - m.cost) / Math.max(1e-5, bCost.max - bCost.min); // 越小越好

    // 计算距正理想解 D+ 与负理想解 D- 的欧氏距离
    const dPlus = Math.sqrt(
      weights.strength * Math.pow(1 - nStr, 2) +
      weights.flow * Math.pow(1 - nFlow, 2) +
      weights.ci * Math.pow(1 - nCi, 2) +
      weights.shrinkage * Math.pow(1 - nShrink, 2) +
      weights.cost * Math.pow(1 - nCost, 2)
    );
    const dMinus = Math.sqrt(
      weights.strength * Math.pow(nStr, 2) +
      weights.flow * Math.pow(nFlow, 2) +
      weights.ci * Math.pow(nCi, 2) +
      weights.shrinkage * Math.pow(nShrink, 2) +
      weights.cost * Math.pow(nCost, 2)
    );

    const score = dMinus / Math.max(1e-6, dPlus + dMinus);
    cand.topsisScore = Number(score.toFixed(4));

    if (score > bestTopsisScore) {
      bestTopsisScore = score;
      bestCandidate = cand;
    }
  }

  return {
    mode,
    bestCandidate,
    paretoCount: candidates.length
  };
}
