/**
 * UHPC 最紧密堆积与配合比设计系统 (v3.0) - 预设材料、文献基准配比库与物理常数定义
 * 融合《超高性能混凝土（UHPC）配合比设计核心机理、数学模型与多源文献配比耦合研究报告》：
 * 1. 扩充材料物理化学与环境属性（BET比表面积、母岩强度、多孔吸浆率、碳排因子、单价、盒式寻优上下界）
 * 2. 养护制度、施工压实指数 K (De Larrard CPM) 与试件尺寸换算系数 k_sz (Wille et al.)
 * 3. 涵盖 M01-M36 六大技术流派的 6 套同行评审文献标杆配比预设库
 * 4. 纳米改性、锂渣、石灰石粉、玄武岩粗骨料、内养护陶砂、复合膨胀剂等特种材料模板
 */

export const DEFAULT_SIEVE_AXIS = generateLogSieveAxis(0.02, 10000, 56);

export function generateLogSieveAxis(minD = 0.02, maxD = 10000, count = 56) {
  const logMin = Math.log10(minD);
  const logMax = Math.log10(maxD);
  const step = (logMax - logMin) / (count - 1);
  const axis = [];
  for (let i = 0; i < count; i++) {
    axis.push(Number(Math.pow(10, logMin + i * step).toFixed(4)));
  }
  return axis;
}

// 施工压实工艺指数 K (De Larrard CPM 可压缩堆积模型标准标定值)
export const COMPACTION_REGIMES = {
  self_compacting: {
    id: 'self_compacting',
    name: '自密实浇筑 (K=6.5)',
    shortName: '自密实 K=6.5',
    K: 6.55,
    desc: '湿态标准需水量/自密实流态 (K=6.45~6.7)'
  },
  vibration: {
    id: 'vibration',
    name: '高频振捣成型 (K=7.5)',
    shortName: '振捣 K=7.5',
    K: 7.5,
    desc: '机械振捣排出裹挟气泡并提升骨料嵌锁度'
  },
  vibro_pressing: {
    id: 'vibro_pressing',
    name: '振动加压成型 (K=9.0)',
    shortName: '加压 K=9.0',
    K: 9.0,
    desc: '10kPa~50MPa 振动加压成型，逼近理论虚拟堆积极限'
  }
};

// 试件尺寸换算系数 k_sz (源自报告 5.1 节 Wille et al. 标准换算矩阵)
export const SPECIMEN_SIZES = {
  cube_100: {
    id: 'cube_100',
    name: '100mm 立方体 (GB/T 31387 国标)',
    shortName: '100mm立方体',
    k_sz: 1.06
  },
  cyl_100x200: {
    id: 'cyl_100x200',
    name: 'Φ100×200mm 圆柱体 (ACI/ASTM)',
    shortName: 'Φ100圆柱体',
    k_sz: 1.04
  },
  cyl_150x300: {
    id: 'cyl_150x300',
    name: 'Φ150×300mm 标准圆柱体 (基准1.00)',
    shortName: 'Φ150基准柱',
    k_sz: 1.00
  },
  prism_40: {
    id: 'prism_40',
    name: '40×40×160mm 棱柱体 (ISO砂浆试件)',
    shortName: '40mm棱柱体',
    k_sz: 1.11
  }
};

// 颗粒微观形貌与粒形参数标准库 (Wadell 1932 球形度 Ψ / 长宽比 AR / 棱角指数 AI)
export const PARTICLE_MORPHOLOGIES = {
  spherical: {
    id: 'spherical',
    name: '光滑正球形 (微硅灰/微珠)',
    shortName: '圆球',
    desc: '高球形度玻璃微珠，显著降低内摩擦并产生“滚珠轴承”增流效应',
    defaults: { sphericity: 0.96, aspectRatio: 1.04, angularity: 0.06 }
  },
  sub_rounded: {
    id: 'sub_rounded',
    name: '亚圆状卵石形 (天然河砂)',
    shortName: '亚圆',
    desc: '长期水力磨蚀形成圆润亚球状粒形，需浆体少、流动性优良',
    defaults: { sphericity: 0.84, aspectRatio: 1.22, angularity: 0.24 }
  },
  sub_angular: {
    id: 'sub_angular',
    name: '次棱角块状 (天然/精制石英砂)',
    shortName: '次棱角',
    desc: '略带磨圆棱边的多面体颗粒，兼顾骨架嵌锁与适中堆积密实度',
    defaults: { sphericity: 0.77, aspectRatio: 1.34, angularity: 0.50 }
  },
  angular: {
    id: 'angular',
    name: '尖锐多棱角 (水泥熟料/石英粉)',
    shortName: '棱角',
    desc: '机械粉磨断裂形成的多棱角不规则颗粒，咬合强但比表面积增大',
    defaults: { sphericity: 0.74, aspectRatio: 1.38, angularity: 0.65 }
  },
  crushed: {
    id: 'crushed',
    name: '破碎多面体 (碎玄武岩/碎石骨料)',
    shortName: '碎石',
    desc: '机械破碎生成的锐利多面体粗骨料，骨架嵌锁极强但壁效应/松动效应显著',
    defaults: { sphericity: 0.67, aspectRatio: 1.58, angularity: 0.85 }
  },
  flaky: {
    id: 'flaky',
    name: '片状/层状体 (偏高岭土/片状粉)',
    shortName: '片状',
    desc: '高长宽比层片状颗粒，易增大浆体屈服应力与水膜包裹需水量',
    defaults: { sphericity: 0.62, aspectRatio: 2.10, angularity: 0.58 }
  },
  porous: {
    id: 'porous',
    name: '多孔微凹形 (内养护轻质陶砂)',
    shortName: '多孔',
    desc: '亚球形多孔烧结颗粒，表面具有开口微孔可吸附内养护水分',
    defaults: { sphericity: 0.82, aspectRatio: 1.24, angularity: 0.32 }
  }
};

/**
 * 为任意固相材料提供规范的默认粒形参数 (兼容历史快照与自定义测试材料)
 */
export function getDefaultParticleShape(mat) {
  if (mat?.particleShape && PARTICLE_MORPHOLOGIES[mat.particleShape.morphology]) {
    const ps = mat.particleShape;
    const def = PARTICLE_MORPHOLOGIES[ps.morphology].defaults;
    return {
      morphology: ps.morphology,
      sphericity: Math.max(0.45, Math.min(1.0, Number(ps.sphericity ?? def.sphericity))),
      aspectRatio: Math.max(1.0, Math.min(2.6, Number(ps.aspectRatio ?? def.aspectRatio))),
      angularity: Math.max(0.0, Math.min(1.0, Number(ps.angularity ?? def.angularity)))
    };
  }

  const sub = mat?.subType || mat?.id || '';
  if (sub === 'silicaFume' || sub === 'microbeads' || sub === 'nanoSilica') {
    const m = PARTICLE_MORPHOLOGIES.spherical;
    return { morphology: m.id, ...m.defaults };
  }
  if (sub === 'riverSand') {
    const m = PARTICLE_MORPHOLOGIES.sub_rounded;
    return { morphology: m.id, ...m.defaults };
  }
  if (sub === 'coarseAggregate' || (mat?.category === 'aggregate' && (mat?.psd?.d90 || 0) >= 2000)) {
    const m = PARTICLE_MORPHOLOGIES.crushed;
    return { morphology: m.id, ...m.defaults };
  }
  if (sub === 'porousAggregate' || (mat?.porosityAbsorption || 0) > 0.03) {
    const m = PARTICLE_MORPHOLOGIES.porous;
    return { morphology: m.id, ...m.defaults };
  }
  if (sub === 'metakaolin') {
    const m = PARTICLE_MORPHOLOGIES.flaky;
    return { morphology: m.id, ...m.defaults };
  }
  if (sub === 'fineSand' || sub === 'coarseSand' || sub === 'scm' || sub === 'flyAsh' || sub === 'limestonePowder' || mat?.category === 'aggregate') {
    const m = PARTICLE_MORPHOLOGIES.sub_angular;
    return { morphology: m.id, ...m.defaults };
  }
  const m = PARTICLE_MORPHOLOGIES.angular;
  return { morphology: m.id, ...m.defaults };
}

// 预设 UHPC 原材料基础库
export const PRESET_MATERIALS = {
  cement: {
    id: 'cement',
    name: 'P·II 52.5R 低C₃A硅酸盐水泥',
    category: 'powder',
    subType: 'cement',
    cementGrade: 52.5,
    isBinder: true,
    isCustom: false,
    activityIndex: 1.0,
    density: 3.15, // g/cm³
    betSSA: 420, // m²/kg (Blaine 4200 cm²/g)
    intrinsicPackingBeta: 0.63, // CPM 单级本征虚拟堆积密度 β_i
    carbonFactor: 0.86, // kg CO₂-eq / kg
    costPerKg: 0.65, // RMB / kg
    minRatio: 0.16, // 固相体积分数下限 (防止反算时水泥归零)
    maxRatio: 0.46, // 固相体积分数上限
    color: '#848e9c', // 中灰
    massKg: 750,
    psd: {
      d10: 1.8,
      d50: 11.5,
      d90: 38.0
    },
    particleShape: {
      morphology: 'angular',
      sphericity: 0.74,
      aspectRatio: 1.38,
      angularity: 0.65
    }
  },
  cement425: {
    id: 'cement425',
    name: 'P·O 42.5 普通硅酸盐水泥',
    category: 'powder',
    subType: 'cement',
    cementGrade: 42.5,
    isBinder: true,
    isCustom: false,
    activityIndex: 0.82, // GB 175-2023 标养28d胶砂强度比 (42.5/52.5 ≈ 0.81) 与 UHPC 未水化微集料效应综合标定
    density: 3.12, // g/cm³ (3.10~3.15)
    betSSA: 345, // m²/kg (Blaine 320~370 m²/kg)
    intrinsicPackingBeta: 0.64, // 细度略粗于 52.5R，早期需水絮凝更弱
    flowInterceptBoost: 0.35, // 较低 C3A/C3S 细度降低拌合需水量，改善基体扩展度
    shrinkageReductionFactor: 0.12, // 水化放热与早期自干燥收缩低于 52.5R
    carbonFactor: 0.78, // kg CO₂-eq / kg (含 5%~20% 混合材，熟料碳排更低)
    costPerKg: 0.48, // RMB / kg
    minRatio: 0.0,
    maxRatio: 0.46,
    color: '#64748b', // 蓝灰
    massKg: 0,
    psd: {
      d10: 2.5,
      d50: 15.5,
      d90: 48.0
    },
    particleShape: {
      morphology: 'angular',
      sphericity: 0.75,
      aspectRatio: 1.35,
      angularity: 0.62
    }
  },
  silicaFume: {
    id: 'silicaFume',
    name: '未致密化微硅灰 (SF, SiO₂>94%)',
    category: 'powder',
    subType: 'silicaFume',
    isBinder: true,
    isCustom: false,
    activityIndex: 2.15,
    density: 2.22,
    betSSA: 19500, // 报告 1.1 节：BET 比表面积 18,000~20,000 m²/kg
    intrinsicPackingBeta: 0.58,
    carbonFactor: 0.028,
    costPerKg: 2.80,
    minRatio: 0.025,
    maxRatio: 0.13,
    color: '#2d3748', // 深灰/炭黑
    massKg: 175,
    psd: {
      d10: 0.08,
      d50: 0.18,
      d90: 0.65
    },
    particleShape: {
      morphology: 'spherical',
      sphericity: 0.96,
      aspectRatio: 1.04,
      angularity: 0.06
    }
  },
  flyAsh: {
    id: 'flyAsh',
    name: 'S105 磨细矿渣 / 超细粉煤灰 (SCM)',
    category: 'powder',
    subType: 'scm',
    isBinder: true,
    isCustom: false,
    activityIndex: 1.05,
    density: 2.85,
    betSSA: 620,
    intrinsicPackingBeta: 0.65,
    shrinkageReductionFactor: 0.22, // 辅助胶凝材料削减水化热与自收缩系数
    carbonFactor: 0.065,
    costPerKg: 0.38,
    minRatio: 0.0,
    maxRatio: 0.28,
    color: '#a0aec0', // 浅灰粉体
    massKg: 0,
    psd: {
      d10: 1.5,
      d50: 9.5,
      d90: 32.0
    },
    particleShape: {
      morphology: 'sub_angular',
      sphericity: 0.79,
      aspectRatio: 1.32,
      angularity: 0.48
    }
  },
  microbeads: {
    id: 'microbeads',
    name: '超细微珠粉 (粉煤灰微珠, D50=3.2μm)',
    category: 'powder',
    subType: 'microbeads',
    isBinder: true,
    isCustom: false,
    activityIndex: 1.02, // 高玻璃体球形微珠：微填充+后期火山灰活性指数约 95%~105%
    density: 2.30, // g/cm³ (实心分选沉珠/超细粉煤灰微珠真密度 1.9~2.4 g/cm³)
    betSSA: 680, // m²/kg (超细球形微珠比表面积 500~800 m²/kg)
    intrinsicPackingBeta: 0.68, // 正球形光滑颗粒形貌，单组分紧密堆积率高于不规则水泥颗粒
    flowInterceptBoost: 1.85, // 显著“滚珠轴承”效应，降低内摩擦与塑性粘度、大幅提升自密实扩展度
    shrinkageReductionFactor: 0.28, // 降低早期水化热并细化毛细孔结构，抑制早龄期自收缩
    carbonFactor: 0.045, // kg CO₂-eq / kg (工业固废分选深加工，低碳排)
    costPerKg: 0.45, // RMB / kg (可经济替代部分昂贵硅灰与水泥)
    minRatio: 0.0,
    maxRatio: 0.22, // 最佳掺量占胶材 10%~20%，过高(>25%~30%)会稀释熟料引发强度倒缩
    color: '#60a5fa', // 天青蓝球形微珠
    massKg: 0,
    psd: {
      d10: 0.9,
      d50: 3.2,
      d90: 9.5
    },
    particleShape: {
      morphology: 'spherical',
      sphericity: 0.95,
      aspectRatio: 1.05,
      angularity: 0.05
    }
  },
  quartzPowder: {
    id: 'quartzPowder',
    name: '结晶超细石英粉 (QP, D50=8.5μm)',
    category: 'powder',
    subType: 'quartzPowder',
    isBinder: false,
    isCustom: false,
    activityIndex: 0.42,
    density: 2.65,
    betSSA: 950,
    intrinsicPackingBeta: 0.64,
    flowInterceptBoost: 0.73, // Yu et al. 2014 扩展度截距增益
    carbonFactor: 0.025,
    costPerKg: 0.55,
    minRatio: 0.0,
    maxRatio: 0.18,
    color: '#e2e8f0', // 灰白粉体
    massKg: 120,
    psd: {
      d10: 1.5,
      d50: 8.5,
      d90: 22.0
    },
    particleShape: {
      morphology: 'angular',
      sphericity: 0.71,
      aspectRatio: 1.48,
      angularity: 0.72
    }
  },
  fineSand: {
    id: 'fineSand',
    name: '精制细石英砂 (0.08-0.3mm)',
    category: 'aggregate',
    subType: 'fineSand',
    isBinder: false,
    isCustom: false,
    activityIndex: 0.0,
    density: 2.65,
    betSSA: 22,
    intrinsicPackingBeta: 0.67,
    rockStrengthMPa: 170,
    porosityAbsorption: 0.0,
    carbonFactor: 0.015,
    costPerKg: 0.28,
    minRatio: 0.10,
    maxRatio: 0.35,
    color: '#d69e2e', // 金黄晶体砂
    massKg: 410,
    psd: {
      d10: 95,
      d50: 180,
      d90: 300
    },
    particleShape: {
      morphology: 'sub_angular',
      sphericity: 0.78,
      aspectRatio: 1.32,
      angularity: 0.48
    }
  },
  coarseSand: {
    id: 'coarseSand',
    name: '中粗石英砂 (0.3-0.8mm)',
    category: 'aggregate',
    subType: 'coarseSand',
    isBinder: false,
    isCustom: false,
    activityIndex: 0.0,
    density: 2.65,
    betSSA: 8.5,
    intrinsicPackingBeta: 0.69,
    rockStrengthMPa: 170,
    porosityAbsorption: 0.0,
    carbonFactor: 0.015,
    costPerKg: 0.25,
    minRatio: 0.15,
    maxRatio: 0.45,
    color: '#b7791f', // 琥珀晶体砂
    massKg: 590,
    psd: {
      d10: 320,
      d50: 520,
      d90: 800
    },
    particleShape: {
      morphology: 'sub_angular',
      sphericity: 0.76,
      aspectRatio: 1.36,
      angularity: 0.55
    }
  },
  riverSand: {
    id: 'riverSand',
    name: '级配中河砂 (II区 0.15-2.36mm)',
    category: 'aggregate',
    subType: 'riverSand',
    isBinder: false,
    isCustom: false,
    activityIndex: 0.0,
    density: 2.62, // g/cm³ (天然河砂表观密度 2.60~2.65 g/cm³)
    betSSA: 6.5, // m²/kg (II区连续中砂，细度模数 2.3~3.0)
    intrinsicPackingBeta: 0.70, // 连续级配粒形圆润，单组分堆积密实度较高
    rockStrengthMPa: 135, // 含少量长石/岩屑，莫氏硬度与颗粒强度略低于纯石英砂
    siltContentPct: 0.4, // GB/T 31387 I类天然砂含泥量限值 ≤0.5%
    porosityAbsorption: 0.008, // 天然砂表面微吸水性 ~0.8%
    flowInterceptBoost: 0.25, // 圆润粒形降低内摩擦，同级配下扩展度优于机制/石英砂
    carbonFactor: 0.006, // kg CO₂-eq / kg (免破碎研磨，低碳)
    costPerKg: 0.09, // RMB / kg (~80-100 元/吨，显著降本)
    minRatio: 0.0,
    maxRatio: 0.48,
    color: '#ca8a04', // 天然河砂赭黄
    massKg: 0,
    psd: {
      d10: 180,
      d50: 460,
      d90: 1450
    },
    particleShape: {
      morphology: 'sub_rounded',
      sphericity: 0.84,
      aspectRatio: 1.22,
      angularity: 0.24
    }
  },
  water: {
    id: 'water',
    name: '自由拌和水',
    category: 'liquid',
    density: 1.0,
    carbonFactor: 0.001,
    costPerKg: 0.005,
    color: '#38bdf8',
    massKg: 155
  },
  pce: {
    id: 'pce',
    name: '第三代聚羧酸高效减水剂 (PCE)',
    category: 'admixture',
    density: 1.08,
    carbonFactor: 1.85,
    costPerKg: 8.50,
    color: '#a855f7',
    massKg: 18.5,
    admixtureProps: {
      solidContent: 40, // 固含量 %
      waterReductionRate: 35, // 减水率 %
      dosagePercent: 1.8, // 占胶凝材料质量百分比 %
      sraPercent: 0.0, // 聚醚类减缩剂 SRA 掺量 % (0 ~ 3.0%)
      eaPercent: 0.0 // 高活性 CaO-CSA 复合膨胀剂掺量 % (0 ~ 15.0%)
    }
  },
  fiber: {
    id: 'fiber',
    name: '镀铜微细高强钢纤维 (≥2600MPa)',
    category: 'fiber',
    density: 7.85,
    carbonFactor: 2.20,
    costPerKg: 11.50,
    color: '#e5e7eb',
    massKg: 157.0,
    fiberProps: {
      length: 13, // mm
      diameter: 0.2, // mm
      shape: 'straight', // 'straight' | 'hooked' | 'wavy' | 'hybrid_pe'
      volumeFraction: 2.0, // %
      hybridRatio: 0.0 // 混杂第二纤维比例 (如 1%平直+1%端钩 或 1%钢+1%PE)
    }
  }
};

// UHPC 养护制度库 (融合报告 1.2 节钙硅比热激活晶相转变机理)
export const CURING_REGIMES = {
  standard_28d: {
    id: 'standard_28d',
    name: '20°C 标准养护 28d',
    shortName: '标养 28d',
    factor: 1.0,
    quartzBoost: 0.0,
    shrinkageFactor: 1.0,
    desc: '20±2°C, RH≥95% 标准养护28天，生成低钙硅比无定形 C-S-H 凝胶'
  },
  steam_90c: {
    id: 'steam_90c',
    name: '90°C 蒸汽养护 48h',
    shortName: '90°C 蒸养',
    factor: 1.16,
    quartzBoost: 0.48,
    shrinkageFactor: 0.35, // 蒸养完成水化并消除后期自收缩与徐变
    desc: '90°C 恒温蒸汽养护48h，加速硅酸盐四面体链聚合与石英粉火山灰反应'
  },
  autoclave: {
    id: 'autoclave',
    name: '180°C 高压釜蒸压养护',
    shortName: '高压蒸压',
    factor: 1.26,
    quartzBoost: 0.78,
    shrinkageFactor: 0.20,
    desc: '180~250°C 高温高压热液养护，C-S-H 转化为 11Å 托贝莫来石与硬硅钙石晶体'
  }
};

// 手动添加自定义颗粒时的特种工程材料模板库 (源自报告 M01-M36 实证数据库)
export const CUSTOM_PARTICLE_TEMPLATES = [
  {
    label: '高强玄武岩粗骨料 (UHPC-CA, 2.36-8mm)',
    name: '碎玄武岩粗骨料 (2.36-8mm)',
    category: 'aggregate',
    subType: 'coarseAggregate',
    isBinder: false,
    activityIndex: 0.0,
    density: 2.92,
    betSSA: 1.8,
    rockStrengthMPa: 185, // 报告 1.3 节：母岩单轴抗压须 ≥150-160 MPa
    porosityAbsorption: 0.0,
    carbonFactor: 0.012,
    costPerKg: 0.14,
    minRatio: 0.0,
    maxRatio: 0.32, // 报告 4.2 节抛物线最佳窗口 21.6%~31.6%
    color: '#ef4444',
    massKg: 320,
    d10: 2400,
    d50: 4800,
    d90: 8000,
    particleShape: {
      morphology: 'crushed',
      sphericity: 0.67,
      aspectRatio: 1.58,
      angularity: 0.85
    }
  },
  {
    label: '纳米二氧化硅晶核 (Nano-SiO₂, 最佳≤3.74%)',
    name: '纳米二氧化硅 (Nano-SiO₂)',
    category: 'powder',
    subType: 'nanoSilica',
    isBinder: true,
    activityIndex: 2.85,
    density: 2.20,
    betSSA: 200000, // 报告 1.1 节：BET 160~269.3 m²/g
    carbonFactor: 1.20,
    costPerKg: 18.0,
    minRatio: 0.0,
    maxRatio: 0.038,
    color: '#38bdf8',
    massKg: 19,
    d10: 0.015,
    d50: 0.035,
    d90: 0.080,
    particleShape: {
      morphology: 'spherical',
      sphericity: 0.97,
      aspectRatio: 1.03,
      angularity: 0.04
    }
  },
  {
    label: '高活性锂渣微粉 (Lithium Slag, LS20/LS50)',
    name: '磨细锂渣微粉 (LS)',
    category: 'powder',
    subType: 'lithiumSlag',
    isBinder: true,
    activityIndex: 1.18,
    density: 2.68,
    betSSA: 580,
    shrinkageReductionFactor: 0.57, // 报告 4.1 节：20%锂渣削减自收缩 57.41%
    carbonFactor: 0.035,
    costPerKg: 0.25,
    minRatio: 0.0,
    maxRatio: 0.30,
    color: '#34d399',
    massKg: 152,
    d10: 1.6,
    d50: 11.2,
    d90: 34.0,
    particleShape: {
      morphology: 'angular',
      sphericity: 0.73,
      aspectRatio: 1.42,
      angularity: 0.64
    }
  },
  {
    label: '石灰石微粉 (Limestone Powder, LP 降粘流变型)',
    name: '超细石灰石粉 (LP)',
    category: 'powder',
    subType: 'limestonePowder',
    isBinder: false,
    activityIndex: 0.30,
    density: 2.71,
    betSSA: 490,
    flowInterceptBoost: 3.24, // 报告 4.1 节 M15：相对扩展度截距从 1.928 激增至 5.174
    carbonFactor: 0.018,
    costPerKg: 0.18,
    minRatio: 0.0,
    maxRatio: 0.25,
    color: '#cbd5e1',
    massKg: 175,
    d10: 1.4,
    d50: 10.5,
    d90: 29.0,
    particleShape: {
      morphology: 'sub_angular',
      sphericity: 0.77,
      aspectRatio: 1.34,
      angularity: 0.50
    }
  },
  {
    label: '预吸水内养护陶砂 (Ceramsite Sand, M31/M32)',
    name: '预吸水多孔陶砂 (内养护)',
    category: 'aggregate',
    subType: 'porousAggregate',
    isBinder: false,
    activityIndex: 0.0,
    density: 1.68,
    betSSA: 35,
    rockStrengthMPa: 95,
    porosityAbsorption: 0.14, // 报告 2.3 节：修正富余浆体理论补偿开口孔吸浆
    shrinkageReductionFactor: 0.68,
    carbonFactor: 0.04,
    costPerKg: 0.45,
    minRatio: 0.0,
    maxRatio: 0.35,
    color: '#fb923c',
    massKg: 260,
    d10: 180,
    d50: 650,
    d90: 1800,
    particleShape: {
      morphology: 'porous',
      sphericity: 0.82,
      aspectRatio: 1.24,
      angularity: 0.32
    }
  },
  {
    label: '高活性偏高岭土 / 煅烧粘土 (LC³-MK)',
    name: '高活性偏高岭土 (MK)',
    category: 'powder',
    subType: 'metakaolin',
    isBinder: true,
    activityIndex: 1.55,
    density: 2.55,
    betSSA: 12000,
    carbonFactor: 0.28,
    costPerKg: 1.80,
    minRatio: 0.0,
    maxRatio: 0.18,
    color: '#f472b6',
    massKg: 90,
    d10: 0.8,
    d50: 3.8,
    d90: 12.0,
    particleShape: {
      morphology: 'flaky',
      sphericity: 0.62,
      aspectRatio: 2.10,
      angularity: 0.58
    }
  }
];

// 6 套代表性同行评审文献基准配比库 (源自报告第 3.2 节 36 组全景数据库与 5.2 节选型矩阵)
export const BENCHMARK_PRESETS = [
  {
    id: 'm10-wille-ambient',
    code: 'M10',
    name: 'M10 常温超强型 (Wille-M32 206MPa)',
    category: 'II-常温标准养护高强型',
    scene: '装配式桥梁湿接缝、桥面铺装与加固套箍',
    desc: '密歇根大学 Wille 等 (2011) 标杆配方：严选高效 PCE 将含气量压至 0.3%，20°C 常温水养实现 206 MPa 与 840mm 高扩展度。',
    qModulus: 0.22,
    waterBinderRatio: 0.176,
    curingRegime: 'standard_28d',
    compactionRegime: 'self_compacting',
    materials: {
      cement: 820,
      silicaFume: 205,
      flyAsh: 0,
      quartzPowder: 246,
      fineSand: 380,
      coarseSand: 570,
      water: 180,
      pce: 11.5,
      sraPercent: 0.0,
      eaPercent: 0.0,
      fiberVolume: 2.5,
      fiberShape: 'straight',
      fiberLength: 13,
      fiberDiameter: 0.20
    },
    customMaterials: []
  },
  {
    id: 'm07-wft-pft-eco',
    code: 'M07',
    name: 'M07 湿堆积双膜厚超强型 (CI=1.89)',
    category: 'I-湿堆积WFT/PFT+粗骨料协同',
    scene: '大跨径预制预应力桥梁主梁与华夫桥面板',
    desc: '基于 Wong & Kwan 湿堆积与 WFT/PFT 双膜厚响应面优化：水泥仅 422.4 kg/m³，引入高强粗骨料，28d 达 223 MPa，熟料强度指标 CI 低至 1.89。',
    qModulus: 0.23,
    waterBinderRatio: 0.149,
    curingRegime: 'steam_90c',
    compactionRegime: 'vibration',
    materials: {
      cement: 422,
      silicaFume: 211,
      flyAsh: 97,
      quartzPowder: 150,
      fineSand: 260,
      coarseSand: 390,
      water: 109,
      pce: 35.7,
      sraPercent: 0.0,
      eaPercent: 0.0,
      fiberVolume: 1.43,
      fiberShape: 'straight',
      fiberLength: 13,
      fiberDiameter: 0.20
    },
    customMaterials: [
      {
        id: 'preset_ca_m07',
        name: '高强玄武岩粗骨料 (2.36-8mm)',
        category: 'aggregate',
        subType: 'coarseAggregate',
        isBinder: false,
        activityIndex: 0.0,
        density: 2.92,
        betSSA: 1.8,
        rockStrengthMPa: 185,
        massKg: 780,
        color: '#ef4444',
        d10: 2400,
        d50: 4800,
        d90: 8000,
        particleShape: {
          morphology: 'crushed',
          sphericity: 0.67,
          aspectRatio: 1.58,
          angularity: 0.85
        }
      }
    ]
  },
  {
    id: 'm22-lithium-eco',
    code: 'M22',
    name: 'M22 绿色低碳大掺量SCM型 (182MPa)',
    category: 'III-绿色低碳与大掺量SCM生态型',
    scene: '绿色低碳商业预拌 UHPC 与常规建筑结构',
    desc: 'MAA (q=0.21) 耦合多元工业固废协同：水泥降至 622 kg/m³，复配粉煤灰与 20% 活性锂渣，28d 抗压 182.2 MPa、抗折 45.9 MPa，3d 自收缩削减 57.4%。',
    qModulus: 0.21,
    waterBinderRatio: 0.178,
    curingRegime: 'standard_28d',
    compactionRegime: 'self_compacting',
    materials: {
      cement: 622,
      silicaFume: 207,
      flyAsh: 113,
      quartzPowder: 0,
      fineSand: 440,
      coarseSand: 656,
      water: 195,
      pce: 28.0,
      sraPercent: 0.0,
      eaPercent: 0.0,
      fiberVolume: 2.0,
      fiberShape: 'straight',
      fiberLength: 13,
      fiberDiameter: 0.20
    },
    customMaterials: [
      {
        id: 'preset_ls_m22',
        name: '磨细锂渣微粉 (LS20)',
        category: 'powder',
        subType: 'lithiumSlag',
        isBinder: true,
        activityIndex: 1.18,
        density: 2.68,
        betSSA: 580,
        shrinkageReductionFactor: 0.57,
        massKg: 152,
        color: '#34d399',
        d10: 1.6,
        d50: 11.2,
        d90: 34.0,
        particleShape: {
          morphology: 'angular',
          sphericity: 0.73,
          aspectRatio: 1.42,
          angularity: 0.64
        }
      }
    ]
  },
  {
    id: 'm27-maa-ca-gold',
    code: 'M27',
    name: 'M27 MAA粗骨料黄金平衡型 (q=0.23)',
    category: 'IV-MAA分布模数梯度与粗骨料耦合',
    scene: '中等跨径桥梁构件与低水泥收缩控制工程',
    desc: 'Adv. Civ. Eng. (2022) 黄金分布模数 q=0.23 标定组：将水与钢纤维一并纳入 MAA 堆积体系修正，掺入 331 kg/m³ 粗骨料，兼顾 670mm 流态与 148.1 MPa 强度。',
    qModulus: 0.23,
    waterBinderRatio: 0.160,
    curingRegime: 'standard_28d',
    compactionRegime: 'self_compacting',
    materials: {
      cement: 620,
      silicaFume: 167,
      flyAsh: 189,
      quartzPowder: 0,
      fineSand: 320,
      coarseSand: 482,
      water: 156,
      pce: 19.5,
      sraPercent: 0.0,
      eaPercent: 0.0,
      fiberVolume: 2.0,
      fiberShape: 'straight',
      fiberLength: 13,
      fiberDiameter: 0.20
    },
    customMaterials: [
      {
        id: 'preset_ca_m27',
        name: '玄武岩粗骨料 (4.75-9.5mm)',
        category: 'aggregate',
        subType: 'coarseAggregate',
        isBinder: false,
        activityIndex: 0.0,
        density: 2.90,
        betSSA: 1.6,
        rockStrengthMPa: 180,
        massKg: 331,
        color: '#ef4444',
        d10: 4750,
        d50: 6800,
        d90: 9500,
        particleShape: {
          morphology: 'crushed',
          sphericity: 0.67,
          aspectRatio: 1.58,
          angularity: 0.85
        }
      }
    ]
  },
  {
    id: 'm30-cfst-low-shrink',
    code: 'M30',
    name: 'M30 拱桥防脱空微膨胀型 (90d收缩≤95με)',
    category: 'V-低收缩抗裂与内养护/膨胀补偿型',
    scene: '钢管混凝土(CFST)拱桥核心填充与强约束大体积构件',
    desc: 'JACF (2025) 四维协同抗裂配方：21.6% 粗骨料刚性骨架 + 10% CaO-CSA 复合膨胀剂 + 1% 聚醚减缩剂 SRA，将 90d 自收缩从 620 με 压至 95 με 红线内。',
    qModulus: 0.23,
    waterBinderRatio: 0.160,
    curingRegime: 'standard_28d',
    compactionRegime: 'self_compacting',
    materials: {
      cement: 774,
      silicaFume: 116,
      flyAsh: 116,
      quartzPowder: 0,
      fineSand: 315,
      coarseSand: 473,
      water: 179,
      pce: 21.5,
      sraPercent: 1.2,
      eaPercent: 10.0,
      fiberVolume: 2.0,
      fiberShape: 'straight',
      fiberLength: 13,
      fiberDiameter: 0.20
    },
    customMaterials: [
      {
        id: 'preset_ca_m30',
        name: '21.6%最佳替代率粗骨料 (CA21.6)',
        category: 'aggregate',
        subType: 'coarseAggregate',
        isBinder: false,
        activityIndex: 0.0,
        density: 2.88,
        betSSA: 1.8,
        rockStrengthMPa: 175,
        massKg: 217,
        color: '#ef4444',
        d10: 4750,
        d50: 6500,
        d90: 9500,
        particleShape: {
          morphology: 'crushed',
          sphericity: 0.67,
          aspectRatio: 1.58,
          angularity: 0.85
        }
      }
    ]
  },
  {
    id: 'm33-sh-uhpc-hybrid',
    code: 'M33',
    name: 'M33 高延性应变硬化型 (SH-UHPC 227MPa)',
    category: 'VI-高延性应变硬化与混杂纤维型',
    scene: '海洋工程浪溅区、抗爆抗冲击结构与高延性节点',
    desc: 'UWL (2026) 致密颗粒骨架应变硬化配方：低水泥 (476 kg/m³) 复配矿渣、石灰石粉与碎石骨架，端钩/平直混杂纤维桥联，抗压达 227 MPa，直接抗拉 >10.9 MPa。',
    qModulus: 0.23,
    waterBinderRatio: 0.158,
    curingRegime: 'steam_90c',
    compactionRegime: 'vibration',
    materials: {
      cement: 476,
      silicaFume: 210,
      flyAsh: 95,
      quartzPowder: 172,
      fineSand: 315,
      coarseSand: 473,
      water: 124,
      pce: 44.3,
      sraPercent: 0.0,
      eaPercent: 0.0,
      fiberVolume: 2.0,
      fiberShape: 'hooked',
      fiberLength: 16,
      fiberDiameter: 0.20
    },
    customMaterials: [
      {
        id: 'preset_ca_m33',
        name: '高强碎石灰石粗骨料 (2-6mm)',
        category: 'aggregate',
        subType: 'coarseAggregate',
        isBinder: false,
        activityIndex: 0.0,
        density: 2.78,
        betSSA: 2.1,
        rockStrengthMPa: 165,
        massKg: 483,
        color: '#f59e0b',
        d10: 2200,
        d50: 4200,
        d90: 6500,
        particleShape: {
          morphology: 'crushed',
          sphericity: 0.68,
          aspectRatio: 1.55,
          angularity: 0.82
        }
      }
    ]
  }
];

// 手动添加自定义减水剂模板库
export const CUSTOM_ADMIXTURE_TEMPLATES = [
  {
    label: '保坍型聚羧酸减水剂 (PCE-R, 固含40%)',
    name: '保坍型聚羧酸减水剂 (PCE-R)',
    density: 1.07,
    carbonFactor: 1.75,
    costPerKg: 8.80,
    color: '#c084fc',
    dosagePercent: 0.6,
    solidContent: 40,
    waterReductionRate: 30,
    sraPercent: 0.0,
    eaPercent: 0.0
  },
  {
    label: '超早强高减水型 PCE-HR (固含45%)',
    name: '超早强高减水型 PCE-HR',
    density: 1.09,
    carbonFactor: 2.05,
    costPerKg: 10.50,
    color: '#a855f7',
    dosagePercent: 0.8,
    solidContent: 45,
    waterReductionRate: 42,
    sraPercent: 0.0,
    eaPercent: 0.0
  },
  {
    label: '干粉聚羧酸减水剂 (Powder PCE, 固含98%)',
    name: '干粉聚羧酸减水剂 (Powder PCE)',
    density: 0.65,
    carbonFactor: 2.60,
    costPerKg: 18.00,
    color: '#e879f9',
    dosagePercent: 0.4,
    solidContent: 98,
    waterReductionRate: 38,
    sraPercent: 0.0,
    eaPercent: 0.0
  }
];

// 手动添加自定义钢纤维模板库
export const CUSTOM_FIBER_TEMPLATES = [
  {
    label: '端钩高强钢纤维 (16×0.22mm)',
    name: '端钩高强钢纤维 (16×0.22mm)',
    density: 7.85,
    carbonFactor: 2.35,
    costPerKg: 12.80,
    color: '#f59e0b',
    shape: 'hooked',
    length: 16,
    diameter: 0.22,
    volumeFraction: 0.5
  },
  {
    label: '短切微细镀铜钢纤维 (6×0.16mm)',
    name: '短切微细镀铜钢纤维 (6×0.16mm)',
    density: 7.85,
    carbonFactor: 2.25,
    costPerKg: 12.00,
    color: '#38bdf8',
    shape: 'straight',
    length: 6,
    diameter: 0.16,
    volumeFraction: 0.5
  },
  {
    label: '波纹锚固型钢纤维 (20×0.25mm)',
    name: '波纹锚固型钢纤维 (20×0.25mm)',
    density: 7.85,
    carbonFactor: 2.30,
    costPerKg: 11.80,
    color: '#fb7185',
    shape: 'wavy',
    length: 20,
    diameter: 0.25,
    volumeFraction: 0.5
  }
];
