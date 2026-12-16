/**
 * M1: 数据契约与响应式状态总线 (Store & EventBus v3.0)
 * 零外部业务依赖，支持：
 * 1. 6大文献基准配比流派一键切换（含特种自定义组分如粗骨料、锂渣等自动同步）
 * 2. 养护制度、CPM压实工艺指数 K、试件尺寸换算系数 k_sz 管理
 * 3. 减水剂 PCE、减缩剂 SRA、高活性 CaO-CSA 膨胀剂 EA 与混杂纤维全参数同步
 */

import {
  PRESET_MATERIALS,
  BENCHMARK_PRESETS,
  CURING_REGIMES,
  COMPACTION_REGIMES,
  SPECIMEN_SIZES,
  PARTICLE_MORPHOLOGIES,
  getDefaultParticleShape
} from './constants.js';
import {
  calcAbsoluteVolumeCorrection,
  normalizeMeasuredCurve,
  calcQuantileFromCurve
} from '../engine/maaPackingMath.js';

class EventBus {
  constructor() {
    this.listeners = new Map();
  }

  on(event, callback) {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set());
    }
    this.listeners.get(event).add(callback);
    return () => this.off(event, callback);
  }

  off(event, callback) {
    if (this.listeners.has(event)) {
      this.listeners.get(event).delete(callback);
    }
  }

  emit(event, payload) {
    if (this.listeners.has(event)) {
      for (const cb of this.listeners.get(event)) {
        try {
          cb(payload);
        } catch (err) {
          console.error(`Error in EventBus listener for event "${event}":`, err);
        }
      }
    }
  }
}

export class AppStore {
  constructor() {
    this.bus = new EventBus();

    // 深度复制预设材料库为当前可变状态
    this.state = {
      presetId: BENCHMARK_PRESETS[0].id,
      qModulus: 0.22,
      dMin: 0.05, // μm
      dMax: 2000, // μm
      waterBinderRatio: 0.176,
      curingRegime: 'standard_28d', // 'standard_28d' | 'steam_90c' | 'autoclave'
      compactionRegime: 'self_compacting', // 'self_compacting' | 'vibration' | 'vibro_pressing'
      specimenSize: 'cube_100', // 'cube_100' | 'cyl_100x200' | 'cyl_150x300' | 'prism_40'
      materials: JSON.parse(JSON.stringify(PRESET_MATERIALS)),
      // 三维剖切与交互视图状态
      viewSettings: {
        clippingEnabled: false,
        clipX: 65,
        clipY: 100,
        clipZ: 100,
        explodedView: 0,
        animProgress: 1.0,
        isPlayingAnim: false,
        showWaterFilm: true,
        showRVEBox: true,
        highlightVoids: false,
        materialsVisibility: {
          cement: true,
          cement425: true,
          silicaFume: true,
          flyAsh: true,
          microbeads: true,
          quartzPowder: true,
          fineSand: true,
          coarseSand: true,
          riverSand: true,
          fiber: true,
          waterFilm: true
        }
      },
      // 本地保存的配合比列表
      savedMixes: this._loadSavedMixes(),
      // 计算结果缓存
      analysisResult: null,
      // 3D 缓冲区数据缓存
      buffers3D: null
    };

    // 默认应用第一套基准预设
    this.applyPreset(this.state.presetId, false);
  }

  _loadSavedMixes() {
    try {
      if (typeof localStorage === 'undefined') return [];
      const raw = localStorage.getItem('uhpc_saved_mixes_v1');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      console.warn('读取本地保存配合比失败:', e);
      return [];
    }
  }

  _persistSavedMixes() {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem('uhpc_saved_mixes_v1', JSON.stringify(this.state.savedMixes));
    } catch (e) {
      console.warn('持久化保存配合比失败:', e);
    }
  }

  // 在本地保存当前配合比快照
  saveCurrentMix(name, note = '') {
    const res = this.state.analysisResult;
    const activePreset = BENCHMARK_PRESETS.find(p => p.id === this.state.presetId);
    const trimmedName = (name || '').trim() || `${activePreset?.code || 'UHPC'} 配合比 ${new Date().toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' })}`;
    const entry = {
      id: `mix_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      name: trimmedName,
      note: (note || '').trim(),
      savedAt: new Date().toISOString(),
      snapshot: {
        presetId: this.state.presetId,
        qModulus: this.state.qModulus,
        dMin: this.state.dMin,
        dMax: this.state.dMax,
        waterBinderRatio: this.state.waterBinderRatio,
        curingRegime: this.state.curingRegime,
        compactionRegime: this.state.compactionRegime,
        specimenSize: this.state.specimenSize,
        materials: JSON.parse(JSON.stringify(this.state.materials))
      },
      summary: {
        strengthMPa: res?.predictedStrengthMPa ?? 0,
        flexuralMPa: res?.flexuralStrengthMPa ?? 0,
        tensileMPa: res?.tensileUltimateMPa ?? 0,
        flowRange: res?.predictedFlowRange || [res?.predictedFlow ?? 0, res?.predictedFlow ?? 0],
        packingDensity: res?.packingDensity ?? 0,
        totalCostRMB: res?.totalCostRMB ?? 0,
        totalCarbonKg: res?.totalCarbonKg ?? 0
      }
    };

    this.state.savedMixes = [entry, ...this.state.savedMixes];
    this._persistSavedMixes();
    this.bus.emit('saved_mixes:updated', this.state.savedMixes);
    return entry;
  }

  // 加载本地保存的配合比快照
  loadSavedMix(mixId) {
    const entry = this.state.savedMixes.find(m => m.id === mixId);
    if (!entry || !entry.snapshot) return false;

    const snap = entry.snapshot;
    this.state.presetId = snap.presetId || this.state.presetId;
    this.state.qModulus = snap.qModulus ?? 0.22;
    this.state.dMin = snap.dMin ?? 0.05;
    this.state.dMax = snap.dMax ?? 2000;
    this.state.waterBinderRatio = snap.waterBinderRatio ?? 0.176;
    this.state.curingRegime = snap.curingRegime && CURING_REGIMES[snap.curingRegime] ? snap.curingRegime : 'standard_28d';
    this.state.compactionRegime = snap.compactionRegime && COMPACTION_REGIMES[snap.compactionRegime] ? snap.compactionRegime : 'self_compacting';
    this.state.specimenSize = snap.specimenSize && SPECIMEN_SIZES[snap.specimenSize] ? snap.specimenSize : 'cube_100';
    this.state.materials = JSON.parse(JSON.stringify(snap.materials));

    const prevVis = this.state.viewSettings.materialsVisibility || {};
    const nextVis = {
      fiber: prevVis.fiber !== false,
      waterFilm: prevVis.waterFilm !== false
    };
    for (const [k, mat] of Object.entries(this.state.materials)) {
      if (mat && (mat.category === 'powder' || mat.category === 'aggregate')) {
        mat.particleShape = getDefaultParticleShape(mat);
        nextVis[k] = prevVis[k] !== undefined ? prevVis[k] : true;
      }
    }
    this.state.viewSettings.materialsVisibility = nextVis;

    this.bus.emit('materials:structure_changed', { action: 'load_saved', state: this.state });
    this.bus.emit('state:changed', { type: 'load_saved', state: this.state });
    this.bus.emit('q:updated', this.state.qModulus);
    this.bus.emit('curing:updated', this.state.curingRegime);
    this.bus.emit('compaction:updated', this.state.compactionRegime);
    this.bus.emit('specimen:updated', this.state.specimenSize);
    this.bus.emit('materials:updated', this.state.materials);
    return true;
  }

  // 删除本地保存的配合比
  deleteSavedMix(mixId) {
    const prevLen = this.state.savedMixes.length;
    this.state.savedMixes = this.state.savedMixes.filter(m => m.id !== mixId);
    if (this.state.savedMixes.length === prevLen) return false;
    this._persistSavedMixes();
    this.bus.emit('saved_mixes:updated', this.state.savedMixes);
    return true;
  }

  getState() {
    return this.state;
  }

  subscribe(event, callback) {
    return this.bus.on(event, callback);
  }

  emit(event, data) {
    this.bus.emit(event, data);
  }

  // 获取所有当前计入活性胶凝材料总量的总质量 B_act (kg/m³)
  getTotalBinderMass() {
    let binder = 0;
    for (const mat of Object.values(this.state.materials)) {
      if (mat && (mat.category === 'powder' || mat.category === 'aggregate') && mat.isBinder) {
        binder += mat.massKg || 0;
      }
    }
    return Math.max(1, binder);
  }

  // 获取总粉体质量 P_tot = B_act + 石英粉 + 石灰石粉等惰性/微活性微粉 (kg/m³)
  getTotalPowderMass() {
    let powder = 0;
    for (const mat of Object.values(this.state.materials)) {
      if (mat && mat.category === 'powder') {
        powder += mat.massKg || 0;
      }
    }
    return Math.max(1, powder);
  }

  // 应用文献基准配比预设（自动同步预设绑定的粗骨料、锂渣等特种材料）
  applyPreset(presetOrId, notify = true) {
    const targetId = typeof presetOrId === 'object' && presetOrId !== null ? presetOrId.id : presetOrId;
    const preset = BENCHMARK_PRESETS.find(p => p.id === targetId || p.code === targetId) || BENCHMARK_PRESETS[0];
    if (!preset) return;

    this.state.presetId = preset.id;
    this.state.qModulus = preset.qModulus;
    this.state.waterBinderRatio = preset.waterBinderRatio;
    if (preset.curingRegime && CURING_REGIMES[preset.curingRegime]) {
      this.state.curingRegime = preset.curingRegime;
    }
    if (preset.compactionRegime && COMPACTION_REGIMES[preset.compactionRegime]) {
      this.state.compactionRegime = preset.compactionRegime;
    }

    // 清理之前由预设自动注入的 preset_* 自定义材料，保留用户手动创建的 custom_* 材料
    for (const key of Object.keys(this.state.materials)) {
      if (key.startsWith('preset_')) {
        delete this.state.materials[key];
        delete this.state.viewSettings.materialsVisibility[key];
      }
    }

    // 若基准预设所需的预设固相材料此前被用户移除，则自动恢复
    for (const key of ['cement', 'cement425', 'silicaFume', 'flyAsh', 'microbeads', 'quartzPowder', 'fineSand', 'coarseSand', 'riverSand']) {
      if (!this.state.materials[key] && PRESET_MATERIALS[key] && (preset.materials[key] || 0) > 0) {
        this.state.materials[key] = JSON.parse(JSON.stringify(PRESET_MATERIALS[key]));
        this.state.viewSettings.materialsVisibility[key] = true;
      }
    }

    const m = this.state.materials;
    if (m.cement) m.cement.massKg = preset.materials.cement ?? 0;
    if (m.cement425) m.cement425.massKg = preset.materials.cement425 ?? 0;
    if (m.silicaFume) m.silicaFume.massKg = preset.materials.silicaFume ?? 0;
    if (m.flyAsh) m.flyAsh.massKg = preset.materials.flyAsh || 0;
    if (m.microbeads) m.microbeads.massKg = preset.materials.microbeads || 0;
    if (m.quartzPowder) m.quartzPowder.massKg = preset.materials.quartzPowder || 0;
    if (m.fineSand) m.fineSand.massKg = preset.materials.fineSand ?? 0;
    if (m.coarseSand) m.coarseSand.massKg = preset.materials.coarseSand ?? 0;
    if (m.riverSand) m.riverSand.massKg = preset.materials.riverSand || 0;
    if (m.water) m.water.massKg = preset.materials.water;

    // 注入该文献预设包含的特种材料（如粗骨料、锂渣等）
    let maxD90 = 800;
    if (Array.isArray(preset.customMaterials)) {
      for (const cm of preset.customMaterials) {
        const id = cm.id || `preset_${Date.now()}`;
        this.state.materials[id] = {
          id,
          name: cm.name,
          category: cm.category || 'powder',
          subType: cm.subType || 'custom',
          isBinder: Boolean(cm.isBinder),
          isCustom: true,
          activityIndex: cm.activityIndex ?? 0,
          density: cm.density || 2.65,
          betSSA: cm.betSSA || 300,
          rockStrengthMPa: cm.rockStrengthMPa || 175,
          porosityAbsorption: cm.porosityAbsorption || 0,
          shrinkageReductionFactor: cm.shrinkageReductionFactor || 0,
          flowInterceptBoost: cm.flowInterceptBoost || 0,
          carbonFactor: cm.carbonFactor || 0.02,
          costPerKg: cm.costPerKg || 0.30,
          minRatio: cm.minRatio ?? 0.0,
          maxRatio: cm.maxRatio ?? 0.35,
          color: cm.color || '#10b981',
          massKg: cm.massKg || 0,
          visualRadiusScale: 1.0,
          psd: {
            d10: cm.d10,
            d50: cm.d50,
            d90: cm.d90
          },
          particleShape: getDefaultParticleShape(cm)
        };
        this.state.viewSettings.materialsVisibility[id] = true;
        if (cm.d90 > maxD90) maxD90 = cm.d90;
      }
    }

    this.state.dMax = Math.max(2000, Math.min(10000, Math.round(maxD90 * 1.1)));

    if (m.pce) {
      m.pce.massKg = preset.materials.pce;
      const totalBinder = this.getTotalBinderMass();
      m.pce.admixtureProps.dosagePercent = Number(((m.pce.massKg / totalBinder) * 100).toFixed(2));
      m.pce.admixtureProps.sraPercent = preset.materials.sraPercent || 0.0;
      m.pce.admixtureProps.eaPercent = preset.materials.eaPercent || 0.0;
    }

    if (m.fiber) {
      m.fiber.fiberProps.volumeFraction = preset.materials.fiberVolume;
      m.fiber.fiberProps.shape = preset.materials.fiberShape;
      m.fiber.fiberProps.length = preset.materials.fiberLength;
      m.fiber.fiberProps.diameter = preset.materials.fiberDiameter;
      m.fiber.massKg = Number((preset.materials.fiberVolume * 78.5).toFixed(1));
    }

    this._syncLiquidFromBinder();

    if (notify) {
      this.bus.emit('materials:structure_changed', { action: 'preset', state: this.state });
      this.bus.emit('state:changed', { type: 'preset', state: this.state });
      this.bus.emit('materials:updated', this.state.materials);
    }
  }

  // 添加用户自定义颗粒材料 (支持粉体或集料骨料，支持完整实测级配曲线)
  addCustomMaterial(customSpec) {
    const id = customSpec.id || `custom_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    const category = customSpec.category === 'aggregate' ? 'aggregate' : 'powder';
    const rawCurve = customSpec.measuredCurve || customSpec.psd?.measuredCurve;
    const measuredCurve = normalizeMeasuredCurve(rawCurve);
    const useMeasuredCurve = Boolean(measuredCurve && customSpec.useMeasuredCurve !== false);

    const inferredD10 = measuredCurve ? calcQuantileFromCurve(measuredCurve, 10) : null;
    const inferredD50 = measuredCurve ? calcQuantileFromCurve(measuredCurve, 50) : null;
    const inferredD90 = measuredCurve ? calcQuantileFromCurve(measuredCurve, 90) : null;

    const d10 = Math.max(0.01, Number(customSpec.d10 ?? customSpec.psd?.d10 ?? inferredD10) || 1.0);
    const d50 = Math.max(d10 + 0.02, Number(customSpec.d50 ?? customSpec.psd?.d50 ?? inferredD50) || d10 * 4);
    const d90 = Math.max(d50 + 0.05, Number(customSpec.d90 ?? customSpec.psd?.d90 ?? inferredD90) || d50 * 3);

    const psd = {
      d10: Number(d10.toFixed(3)),
      d50: Number(d50.toFixed(3)),
      d90: Number(d90.toFixed(3))
    };
    if (measuredCurve) {
      psd.measuredCurve = measuredCurve;
      psd.useMeasuredCurve = useMeasuredCurve;
      psd.source = customSpec.psdSource || customSpec.psd?.source || 'report_import';
    }
    const d32Val = Number(customSpec.d32 ?? customSpec.psd?.d32);
    if (Number.isFinite(d32Val) && d32Val > 0) {
      psd.d32 = Number(d32Val.toFixed(4));
    }
    const d43Val = Number(customSpec.d43 ?? customSpec.psd?.d43);
    if (Number.isFinite(d43Val) && d43Val > 0) {
      psd.d43 = Number(d43Val.toFixed(4));
    }

    const betSSAVal = Number(customSpec.betSSA);
    const newMaterial = {
      id,
      name: (customSpec.name || '自定义颗粒').trim(),
      category,
      subType: customSpec.subType || (d90 > 2000 ? 'coarseAggregate' : d50 < 0.1 ? 'nanoSilica' : 'custom'),
      isBinder: customSpec.isBinder !== undefined ? Boolean(customSpec.isBinder) : category === 'powder',
      isCustom: true,
      activityIndex: customSpec.activityIndex !== undefined
        ? Math.max(0, Number(customSpec.activityIndex))
        : (category === 'powder' ? 1.0 : 0.0),
      density: Math.max(0.5, Number(customSpec.density) || 2.65),
      betSSA: Number.isFinite(betSSAVal) && betSSAVal > 0 ? betSSAVal : undefined,
      rockStrengthMPa: customSpec.rockStrengthMPa !== undefined ? Number(customSpec.rockStrengthMPa) : 175,
      porosityAbsorption: customSpec.porosityAbsorption !== undefined ? Number(customSpec.porosityAbsorption) : 0,
      shrinkageReductionFactor: customSpec.shrinkageReductionFactor !== undefined ? Number(customSpec.shrinkageReductionFactor) : 0,
      flowInterceptBoost: customSpec.flowInterceptBoost !== undefined ? Number(customSpec.flowInterceptBoost) : 0,
      carbonFactor: customSpec.carbonFactor !== undefined ? Number(customSpec.carbonFactor) : 0.05,
      costPerKg: customSpec.costPerKg !== undefined ? Number(customSpec.costPerKg) : 0.50,
      minRatio: customSpec.minRatio !== undefined ? Number(customSpec.minRatio) : 0.0,
      maxRatio: customSpec.maxRatio !== undefined ? Number(customSpec.maxRatio) : 0.35,
      color: customSpec.color || '#10b981',
      massKg: Math.max(0, Number(customSpec.massKg) || 100),
      visualRadiusScale: Math.max(0.4, Math.min(2.5, Number(customSpec.visualRadiusScale) || 1.0)),
      psd,
      particleShape: getDefaultParticleShape({
        ...customSpec,
        category,
        psd
      })
    };

    this.state.materials[id] = newMaterial;
    this.state.viewSettings.materialsVisibility[id] = true;

    // 若新材料最大粒径超过当前 dMax，自动拓宽边界
    if (d90 > this.state.dMax) {
      this.state.dMax = Math.min(10000, Math.round(d90 * 1.15));
    }

    if (newMaterial.isBinder) {
      this._syncLiquidFromBinder();
    }

    this.bus.emit('materials:structure_changed', { action: 'add', material: newMaterial, state: this.state });
    this.bus.emit('materials:updated', this.state.materials);
    return newMaterial;
  }

  // 删除固相材料（同时支持常驻材料与自定义特种颗粒）
  removeMaterial(materialId) {
    const mat = this.state.materials[materialId];
    if (!mat || (mat.category !== 'powder' && mat.category !== 'aggregate')) return false;

    const wasBinder = mat.isBinder;
    delete this.state.materials[materialId];
    delete this.state.viewSettings.materialsVisibility[materialId];

    if (wasBinder) {
      this._syncLiquidFromBinder();
    }

    this.bus.emit('materials:structure_changed', { action: 'remove', materialId, state: this.state });
    this.bus.emit('materials:updated', this.state.materials);
    return true;
  }

  // 向后兼容别名：删除用户自定义颗粒材料
  removeCustomMaterial(materialId) {
    return this.removeMaterial(materialId);
  }

  // 一键恢复被删除的常驻预设材料（默认质量置 0，不覆盖现有其余材料配比）
  restorePresetMaterials() {
    let restored = false;
    for (const [key, presetMat] of Object.entries(PRESET_MATERIALS)) {
      if ((presetMat.category === 'powder' || presetMat.category === 'aggregate') && !this.state.materials[key]) {
        const clone = JSON.parse(JSON.stringify(presetMat));
        clone.massKg = 0;
        this.state.materials[key] = clone;
        this.state.viewSettings.materialsVisibility[key] = true;
        restored = true;
      }
    }
    if (restored) {
      this.bus.emit('materials:structure_changed', { action: 'restore', state: this.state });
      this.bus.emit('materials:updated', this.state.materials);
    }
    return restored;
  }

  // 更新单一材料质量参数
  updateMaterialMass(materialId, massKg) {
    const mat = this.state.materials[materialId];
    if (mat) {
      mat.massKg = Math.max(0, Number(massKg) || 0);

      if (mat.category === 'powder' || mat.isBinder) {
        this._syncLiquidFromBinder();
      }

      this.bus.emit('materials:updated', this.state.materials);
    }
  }

  // 批量更新多项材料质量与外加剂/水胶比参数（用于一键优化配比或 NSGA-II 逆向寻优，只触发一次全量重算）
  updateMultipleMaterialMasses(massMap, extraParams = null) {
    if (!massMap) return;
    let binderChanged = false;
    for (const [materialId, massKg] of Object.entries(massMap)) {
      const mat = this.state.materials[materialId];
      if (mat) {
        mat.massKg = Math.max(0, Number(massKg) || 0);
        if (mat.category === 'powder' || mat.isBinder) {
          binderChanged = true;
        }
      }
    }

    if (extraParams) {
      if (extraParams.waterBinderRatio !== undefined) {
        this.state.waterBinderRatio = Number(extraParams.waterBinderRatio);
        binderChanged = true;
      }
      if (extraParams.qModulus !== undefined) {
        this.state.qModulus = Number(extraParams.qModulus);
        this.bus.emit('q:updated', this.state.qModulus);
      }
      if (extraParams.pceDosage !== undefined && this.state.materials.pce) {
        this.state.materials.pce.admixtureProps.dosagePercent = Number(extraParams.pceDosage);
        binderChanged = true;
      }
      if (extraParams.fiberVolume !== undefined && this.state.materials.fiber) {
        this.state.materials.fiber.fiberProps.volumeFraction = Number(extraParams.fiberVolume);
        this.state.materials.fiber.massKg = Number((extraParams.fiberVolume * 78.5).toFixed(1));
      }
    }

    if (binderChanged) {
      this._syncLiquidFromBinder();
    }
    this.bus.emit('materials:updated', this.state.materials);
  }

  // 内部辅助：根据胶凝材料质量同步水和所有减水剂
  _syncLiquidFromBinder() {
    const m = this.state.materials;
    const binder = this.getTotalBinderMass();
    if (m.water) {
      m.water.massKg = Math.round(binder * this.state.waterBinderRatio);
    }
    for (const mat of Object.values(m)) {
      if (mat && mat.category === 'admixture' && mat.admixtureProps) {
        const dosage = (mat.admixtureProps.dosagePercent || 0) / 100;
        mat.massKg = Number((binder * dosage).toFixed(1));
      }
    }
  }

  // 更新任意材料单价 (RMB/kg) 仅重算成本而不触发3D重建
  updateMaterialCost(materialId, costPerKg) {
    const mat = this.state.materials[materialId];
    if (!mat) return false;
    mat.costPerKg = Math.max(0, Number(costPerKg) || 0);
    this.bus.emit('materials:cost_updated', { materialId, costPerKg: mat.costPerKg });
    return true;
  }

  // 添加自定义减水剂
  addCustomAdmixture(spec = {}) {
    const id = spec.id || `custom_pce_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    const binder = this.getTotalBinderMass();
    const dosagePercent = Math.max(0, Number(spec.dosagePercent ?? 0.8));
    const newAdmixture = {
      id,
      name: (spec.name || '自定义减水剂').trim(),
      category: 'admixture',
      isCustom: true,
      density: Math.max(0.4, Number(spec.density) || 1.08),
      carbonFactor: Math.max(0, Number(spec.carbonFactor ?? 1.85)),
      costPerKg: Math.max(0, Number(spec.costPerKg ?? 9.0)),
      color: spec.color || '#c084fc',
      massKg: Number((binder * (dosagePercent / 100)).toFixed(1)),
      admixtureProps: {
        solidContent: Math.max(5, Math.min(100, Number(spec.solidContent ?? 40))),
        waterReductionRate: Math.max(0, Math.min(60, Number(spec.waterReductionRate ?? 35))),
        dosagePercent,
        sraPercent: Math.max(0, Number(spec.sraPercent ?? 0)),
        eaPercent: Math.max(0, Number(spec.eaPercent ?? 0))
      }
    };
    this.state.materials[id] = newAdmixture;
    this._syncLiquidFromBinder();
    this.bus.emit('materials:structure_changed', { action: 'add_admixture', material: newAdmixture, state: this.state });
    this.bus.emit('materials:updated', this.state.materials);
    return newAdmixture;
  }

  // 删除自定义减水剂
  removeAdmixture(id) {
    const mat = this.state.materials[id];
    if (!mat || mat.category !== 'admixture' || !mat.isCustom) return false;
    delete this.state.materials[id];
    this.bus.emit('materials:structure_changed', { action: 'remove_admixture', materialId: id, state: this.state });
    this.bus.emit('materials:updated', this.state.materials);
    return true;
  }

  // 更新任意减水剂全部参数
  updateAdmixtureProps(id, props = {}) {
    const mat = this.state.materials[id];
    if (!mat || mat.category !== 'admixture' || !mat.admixtureProps) return false;
    let structureChanged = false;
    if (props.name !== undefined && props.name.trim()) {
      mat.name = props.name.trim();
      structureChanged = true;
    }
    if (props.density !== undefined) mat.density = Math.max(0.4, Number(props.density) || 1.08);
    if (props.costPerKg !== undefined) mat.costPerKg = Math.max(0, Number(props.costPerKg) || 0);
    if (props.carbonFactor !== undefined) mat.carbonFactor = Math.max(0, Number(props.carbonFactor) || 0);
    if (props.color !== undefined) {
      mat.color = props.color;
      structureChanged = true;
    }
    const ap = mat.admixtureProps;
    if (props.dosagePercent !== undefined) ap.dosagePercent = Math.max(0, Number(props.dosagePercent) || 0);
    if (props.solidContent !== undefined) ap.solidContent = Math.max(5, Math.min(100, Number(props.solidContent) || 40));
    if (props.waterReductionRate !== undefined) ap.waterReductionRate = Math.max(0, Math.min(60, Number(props.waterReductionRate) || 0));
    if (props.sraPercent !== undefined) ap.sraPercent = Math.max(0, Number(props.sraPercent) || 0);
    if (props.eaPercent !== undefined) ap.eaPercent = Math.max(0, Number(props.eaPercent) || 0);

    this._syncLiquidFromBinder();
    if (structureChanged) {
      this.bus.emit('materials:structure_changed', { action: 'update_admixture', material: mat, state: this.state });
    }
    this.bus.emit('materials:updated', this.state.materials);
    return true;
  }

  // 添加自定义钢纤维
  addCustomFiber(spec = {}) {
    const id = spec.id || `custom_fiber_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    const density = Math.max(0.8, Number(spec.density) || 7.85);
    const volumeFraction = Math.max(0, Number(spec.volumeFraction ?? 0.5));
    const newFiber = {
      id,
      name: (spec.name || '自定义钢纤维').trim(),
      category: 'fiber',
      isCustom: true,
      density,
      carbonFactor: Math.max(0, Number(spec.carbonFactor ?? 2.25)),
      costPerKg: Math.max(0, Number(spec.costPerKg ?? 12.0)),
      color: spec.color || '#f59e0b',
      massKg: Number((volumeFraction * density * 10).toFixed(1)),
      fiberProps: {
        length: Math.max(3, Number(spec.length ?? 16)),
        diameter: Math.max(0.05, Number(spec.diameter ?? 0.22)),
        shape: spec.shape || 'hooked',
        volumeFraction
      }
    };
    this.state.materials[id] = newFiber;
    this.bus.emit('materials:structure_changed', { action: 'add_fiber', material: newFiber, state: this.state });
    this.bus.emit('materials:updated', this.state.materials);
    return newFiber;
  }

  // 删除自定义钢纤维
  removeFiber(id) {
    const mat = this.state.materials[id];
    if (!mat || mat.category !== 'fiber' || !mat.isCustom) return false;
    delete this.state.materials[id];
    this.bus.emit('materials:structure_changed', { action: 'remove_fiber', materialId: id, state: this.state });
    this.bus.emit('materials:updated', this.state.materials);
    return true;
  }

  // 更新任意钢纤维全部参数
  updateFiberProps(id, props = {}) {
    const fiber = this.state.materials[id];
    if (!fiber || fiber.category !== 'fiber' || !fiber.fiberProps) return false;
    let structureChanged = false;
    if (props.name !== undefined && props.name.trim()) {
      fiber.name = props.name.trim();
      structureChanged = true;
    }
    if (props.density !== undefined) fiber.density = Math.max(0.8, Number(props.density) || 7.85);
    if (props.costPerKg !== undefined) fiber.costPerKg = Math.max(0, Number(props.costPerKg) || 0);
    if (props.carbonFactor !== undefined) fiber.carbonFactor = Math.max(0, Number(props.carbonFactor) || 0);
    if (props.color !== undefined) {
      fiber.color = props.color;
      structureChanged = true;
    }
    const fp = fiber.fiberProps;
    if (props.volumeFraction !== undefined) fp.volumeFraction = Math.max(0, Number(props.volumeFraction) || 0);
    if (props.shape !== undefined) fp.shape = props.shape;
    if (props.length !== undefined) fp.length = Math.max(3, Number(props.length) || 13);
    if (props.diameter !== undefined) fp.diameter = Math.max(0.05, Number(props.diameter) || 0.2);

    fiber.massKg = Number((fp.volumeFraction * (fiber.density || 7.85) * 10).toFixed(1));
    if (structureChanged) {
      this.bus.emit('materials:structure_changed', { action: 'update_fiber', material: fiber, state: this.state });
    }
    this.bus.emit('materials:updated', this.state.materials);
    return true;
  }

  // 更新水胶比
  updateWaterBinderRatio(wb) {
    this.state.waterBinderRatio = Number(wb);
    this._syncLiquidFromBinder();
    this.bus.emit('materials:updated', this.state.materials);
  }

  // 更新养护制度
  updateCuringRegime(regimeId) {
    if (CURING_REGIMES[regimeId]) {
      this.state.curingRegime = regimeId;
      this.bus.emit('curing:updated', regimeId);
      this.bus.emit('materials:updated', this.state.materials);
    }
  }

  // 更新 CPM 压实工艺指数 K
  updateCompactionRegime(compactionId) {
    if (COMPACTION_REGIMES[compactionId]) {
      this.state.compactionRegime = compactionId;
      this.bus.emit('compaction:updated', compactionId);
      this.bus.emit('materials:updated', this.state.materials);
    }
  }

  // 更新试件尺寸换算系数 k_sz
  updateSpecimenSize(specimenId) {
    if (SPECIMEN_SIZES[specimenId]) {
      this.state.specimenSize = specimenId;
      this.bus.emit('specimen:updated', specimenId);
      this.bus.emit('materials:updated', this.state.materials);
    }
  }

  // 更新减水剂 PCE、减缩剂 SRA 与膨胀剂 EA 参数 (向后兼容，委托给 updateAdmixtureProps)
  updatePce(dosagePercent, solidContent, waterReductionRate, sraPercent, eaPercent) {
    return this.updateAdmixtureProps('pce', {
      dosagePercent,
      solidContent,
      waterReductionRate,
      sraPercent,
      eaPercent
    });
  }

  // 更新钢纤维参数 (向后兼容，委托给 updateFiberProps)
  updateFiber(volumeFraction, shape, length, diameter) {
    return this.updateFiberProps('fiber', {
      volumeFraction,
      shape,
      length,
      diameter
    });
  }

  // 更新颗粒 PSD 参数 (d10, d50, d90)
  updateMaterialPsd(materialId, key, val) {
    const mat = this.state.materials[materialId];
    if (mat && mat.psd && mat.psd[key] !== undefined) {
      mat.psd[key] = Math.max(0.01, Number(val));
      if (key === 'd10' && mat.psd.d10 >= mat.psd.d50) {
        mat.psd.d50 = Number((mat.psd.d10 * 1.25).toFixed(2));
      }
      if (mat.psd.d50 >= mat.psd.d90) {
        mat.psd.d90 = Number((mat.psd.d50 * 1.3).toFixed(2));
      }
      // 手动修改特征粒径时自动切回 Rosin-Rammler 三点模式，确保滑块/输入框实时反映曲线变化
      if (mat.psd.useMeasuredCurve) {
        mat.psd.useMeasuredCurve = false;
      }
      this.bus.emit('materials:updated', this.state.materials);
    }
  }

  // 切换材料是否使用导入的完整实测级配曲线
  toggleMaterialMeasuredCurve(materialId, enabled) {
    const mat = this.state.materials[materialId];
    if (!mat || !mat.psd || !Array.isArray(mat.psd.measuredCurve) || mat.psd.measuredCurve.length < 4) {
      return false;
    }
    mat.psd.useMeasuredCurve = Boolean(enabled);
    this.bus.emit('materials:updated', this.state.materials);
    return true;
  }

  // 更新颗粒物理与外观属性 (名称、表观密度、颜色、活性指数、母岩强度、是否胶凝、3D视觉粒径倍率)
  updateMaterialProps(materialId, props = {}) {
    const mat = this.state.materials[materialId];
    if (!mat) return;

    let structureChanged = false;
    if (props.name !== undefined && props.name.trim()) {
      mat.name = props.name.trim();
      structureChanged = true;
    }
    if (props.density !== undefined) {
      mat.density = Math.max(0.4, Number(props.density) || 2.65);
    }
    if (props.color !== undefined) {
      mat.color = props.color;
      structureChanged = true;
    }
    if (props.activityIndex !== undefined) {
      mat.activityIndex = Math.max(0, Number(props.activityIndex) || 0);
    }
    if (props.rockStrengthMPa !== undefined) {
      mat.rockStrengthMPa = Math.max(30, Number(props.rockStrengthMPa) || 170);
    }
    if (props.isBinder !== undefined) {
      mat.isBinder = Boolean(props.isBinder);
      this._syncLiquidFromBinder();
    }
    if (props.visualRadiusScale !== undefined) {
      mat.visualRadiusScale = Math.max(0.4, Math.min(2.5, Number(props.visualRadiusScale) || 1.0));
    }

    if (structureChanged) {
      this.bus.emit('materials:structure_changed', { action: 'update', material: mat, state: this.state });
    }
    this.bus.emit('materials:updated', this.state.materials);
  }

  // 更新固相颗粒微观粒形参数 (morphology / sphericity / aspectRatio / angularity)
  updateMaterialShape(materialId, shapeUpdates = {}) {
    const mat = this.state.materials[materialId];
    if (!mat || (mat.category !== 'powder' && mat.category !== 'aggregate')) return false;

    const current = getDefaultParticleShape(mat);
    const nextMorph = shapeUpdates.morphology && PARTICLE_MORPHOLOGIES[shapeUpdates.morphology]
      ? shapeUpdates.morphology
      : current.morphology;
    const morphChanged = nextMorph !== current.morphology;
    const morphDefaults = PARTICLE_MORPHOLOGIES[nextMorph]?.defaults || current;

    const rawSphericity = shapeUpdates.sphericity !== undefined
      ? Number(shapeUpdates.sphericity)
      : (morphChanged ? morphDefaults.sphericity : current.sphericity);
    const rawAspectRatio = shapeUpdates.aspectRatio !== undefined
      ? Number(shapeUpdates.aspectRatio)
      : (morphChanged ? morphDefaults.aspectRatio : current.aspectRatio);
    const rawAngularity = shapeUpdates.angularity !== undefined
      ? Number(shapeUpdates.angularity)
      : (morphChanged ? morphDefaults.angularity : current.angularity);

    mat.particleShape = {
      morphology: nextMorph,
      sphericity: Number(Math.max(0.45, Math.min(1.0, Number.isFinite(rawSphericity) ? rawSphericity : current.sphericity)).toFixed(2)),
      aspectRatio: Number(Math.max(1.0, Math.min(2.6, Number.isFinite(rawAspectRatio) ? rawAspectRatio : current.aspectRatio)).toFixed(2)),
      angularity: Number(Math.max(0.0, Math.min(1.0, Number.isFinite(rawAngularity) ? rawAngularity : current.angularity)).toFixed(2))
    };

    this.bus.emit('materials:updated', this.state.materials);
    return true;
  }

  // 按绝对体积法一键将当前配合比修正为 1.000 m³ (1000 L) 闭合用量
  correctMixByAbsoluteVolume() {
    const st = this.state;
    const corr = calcAbsoluteVolumeCorrection(
      st.materials,
      st.qModulus,
      st.waterBinderRatio,
      st.dMin,
      st.dMax,
      st.curingRegime,
      st.compactionRegime,
      st.specimenSize
    );
    if (!corr || !corr.correctedMasses) return null;

    this.updateMultipleMaterialMasses(corr.correctedMasses);
    return corr;
  }

  // 更新 MAA 分布模数 q
  updateQModulus(q) {
    this.state.qModulus = Number(q);
    this.bus.emit('q:updated', this.state.qModulus);
  }

  // 设置分析计算结果缓存
  setAnalysisResult(result) {
    this.state.analysisResult = result;
    this.bus.emit('analysis:ready', result);
  }

  // 设置3D缓冲区数据
  setBuffers3D(buffers) {
    this.state.buffers3D = buffers;
    this.bus.emit('buffers3d:ready', buffers);
  }

  // 更新剖切与视图交互状态
  updateViewSetting(key, value) {
    this.state.viewSettings[key] = value;
    this.bus.emit('view:updated', { key, value, settings: this.state.viewSettings });
  }

  // 材料显隐切换
  toggleMaterialVisibility(materialKey, isVisible) {
    if (this.state.viewSettings.materialsVisibility[materialKey] !== undefined) {
      this.state.viewSettings.materialsVisibility[materialKey] = isVisible;
      this.bus.emit('view:visibility_changed', {
        materialKey,
        isVisible,
        visibility: this.state.viewSettings.materialsVisibility
      });
    }
  }
}

// 导出单例 Store
export const store = new AppStore();
