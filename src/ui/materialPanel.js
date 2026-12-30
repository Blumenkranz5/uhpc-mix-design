/**
 * M2: 原材料参数与级配交互面板 (v3.0 - 抽屉式分栏极简版)
 * 采用 3 分段抽屉胶囊控制：
 * 1. 固相材料体系 (胶凝粉体与多尺度骨料)
 * 2. 基准与寻优 (6大文献预设、MAA分布模数q与NSGA-II逆向多目标寻优)
 * 3. 液相与纤维 (水胶比、PCE减水剂、EA膨胀剂、SRA减缩剂与钢纤维)
 */

import {
  BENCHMARK_PRESETS,
  CUSTOM_PARTICLE_TEMPLATES,
  CUSTOM_ADMIXTURE_TEMPLATES,
  CUSTOM_FIBER_TEMPLATES,
  PRESET_MATERIALS,
  PARTICLE_MORPHOLOGIES,
  getDefaultParticleShape
} from '../core/constants.js';
import {
  optimizeMixProportions,
  optimizeMultiObjectiveNSGA2,
  aggregateFiberProps
} from '../engine/maaPackingMath.js';
import { MaterialImportModal } from './materialImportModal.js';
import { MixMarkdownModal } from './mixMarkdownModal.js';

export class MaterialPanel {
  constructor(containerElement, store) {
    this.container = containerElement;
    this.store = store;
    this._expandedCards = new Set();
    this._showAddModal = false;
    this._selectedTemplateIdx = 0;
    this._showAddAdmixture = false;
    this._selectedAdmTplIdx = 0;
    this._showAddFiber = false;
    this._selectedFiberTplIdx = 0;
    this._lastNsgaMsg = '';
    this._saveToastMsg = '';
    this._absVolToastMsg = '';
    this._absVolToastTimer = null;
    this._absVolFooter = typeof document !== 'undefined' ? document.getElementById('abs-vol-footer') : null;
    this._activeTab = 'mat'; // 'mat' | 'opt' | 'liq' | 'saved'
    this._importModal = typeof document !== 'undefined'
      ? new MaterialImportModal(this.store, created => {
          if (created?.id) {
            this._expandedCards.add(created.id);
          }
          this.render();
        })
      : null;
    this._mdModal = typeof document !== 'undefined' ? new MixMarkdownModal(this.store) : null;

    this.render();
    this._bindStoreEvents();
  }

  _bindStoreEvents() {
    this.store.subscribe('materials:updated', () => {
      this.syncInputsFromState();
    });

    this.store.subscribe('analysis:ready', result => {
      this.updateAbsVolFooter(result);
    });

    this.store.subscribe('materials:cost_updated', ({ materialId, costPerKg }) => {
      const admCost = this.container.querySelector(`[data-adm-param-key="${materialId}"][data-adm-param="costPerKg"]`);
      const fibCost = this.container.querySelector(`[data-fiber-param-key="${materialId}"][data-fiber-param="costPerKg"]`);
      if (admCost && document.activeElement !== admCost) admCost.value = costPerKg;
      if (fibCost && document.activeElement !== fibCost) fibCost.value = costPerKg;
    });

    this.store.subscribe('materials:structure_changed', () => {
      this.render();
    });

    this.store.subscribe('state:changed', () => {
      this.render();
    });

    this.store.subscribe('saved_mixes:updated', () => {
      this.render();
    });

    this.store.subscribe('q:updated', q => {
      const qInput = this.container.querySelector('#input-q-modulus');
      const qVal = this.container.querySelector('#val-q-modulus');
      if (qInput) qInput.value = q;
      if (qVal) qVal.textContent = q.toFixed(2);
    });
  }

  render() {
    const state = this.store.getState();
    const { materials, presetId, qModulus, waterBinderRatio, savedMixes = [] } = state;

    const powderEntries = Object.entries(materials).filter(
      ([_, mat]) => mat && mat.category === 'powder'
    );
    const aggregateEntries = Object.entries(materials).filter(
      ([_, mat]) => mat && mat.category === 'aggregate'
    );
    const admixtureEntries = Object.entries(materials).filter(
      ([_, mat]) => mat && mat.category === 'admixture' && mat.admixtureProps
    );
    const fiberEntries = Object.entries(materials).filter(
      ([_, mat]) => mat && mat.category === 'fiber' && mat.fiberProps
    );

    const activePreset = BENCHMARK_PRESETS.find(p => p.id === presetId) || BENCHMARK_PRESETS[0];
    const tpl = CUSTOM_PARTICLE_TEMPLATES[this._selectedTemplateIdx] || CUSTOM_PARTICLE_TEMPLATES[0];
    const tplShape = getDefaultParticleShape(tpl);
    const admTpl = CUSTOM_ADMIXTURE_TEMPLATES[this._selectedAdmTplIdx] || CUSTOM_ADMIXTURE_TEMPLATES[0];
    const fibTpl = CUSTOM_FIBER_TEMPLATES[this._selectedFiberTplIdx] || CUSTOM_FIBER_TEMPLATES[0];

    const aggFiber = aggregateFiberProps(materials);
    const chiF = aggFiber.fiberFactorChi.toFixed(2);
    const totalBinder = this.store.getTotalBinderMass();
    const hasMissingPreset = Object.entries(PRESET_MATERIALS).some(
      ([k, m]) => (m.category === 'powder' || m.category === 'aggregate') && !materials[k]
    );

    this.container.innerHTML = `
      <div class="space-y-3">
        <!-- 顶部 4 段式分栏胶囊导航 -->
        <div class="flex items-center gap-1 p-1 bg-slate-900/90 rounded-xl border border-slate-750 text-xs">
          <button data-mat-tab="mat" class="tab-pill flex-1 py-1.5 px-1.5 rounded-lg font-semibold text-center cursor-pointer transition ${this._activeTab === 'mat' ? 'active' : ''}">
            固相材料
          </button>
          <button data-mat-tab="opt" class="tab-pill flex-1 py-1.5 px-1.5 rounded-lg font-semibold text-center cursor-pointer transition ${this._activeTab === 'opt' ? 'active' : ''}">
            基准寻优
          </button>
          <button data-mat-tab="liq" class="tab-pill flex-1 py-1.5 px-1.5 rounded-lg font-semibold text-center cursor-pointer transition ${this._activeTab === 'liq' ? 'active' : ''}">
            液相纤维
          </button>
          <button data-mat-tab="saved" class="tab-pill flex-1 py-1.5 px-1.5 rounded-lg font-semibold text-center cursor-pointer transition ${this._activeTab === 'saved' ? 'active' : ''}">
            已存配比${savedMixes.length > 0 ? `<span class="ml-1 px-1 rounded bg-cyan-950 text-cyan-300 font-mono text-[11px]">${savedMixes.length}</span>` : ''}
          </button>
        </div>

        <!-- 窗格 1：固相材料体系 (粉体 + 骨料 + 添加特种颗粒) -->
        <div id="mat-tab-pane-mat" class="space-y-3 ${this._activeTab === 'mat' ? '' : 'hidden'}">
          <!-- 胶材总量与添加颗粒入口 -->
          <div class="flex flex-wrap items-center justify-between gap-2 p-2.5 bg-slate-900/80 rounded-xl border border-slate-750">
            <div class="flex items-center gap-2">
              <span class="w-2 h-2 rounded-full bg-cyan-400 animate-pulse"></span>
              <span class="text-xs font-semibold text-slate-200">固相材料 (${powderEntries.length + aggregateEntries.length}种)</span>
              <span class="text-xs font-mono text-cyan-300 font-bold px-2 py-0.5 rounded bg-cyan-950 border border-cyan-850">
                B<sub>act</sub>: ${totalBinder} kg/m³
              </span>
            </div>
            <div class="flex flex-wrap items-center gap-1.5">
              ${hasMissingPreset ? `
                <button id="btn-restore-presets" class="h-7 px-2 rounded-lg border border-amber-500/40 bg-amber-950/40 text-amber-300 hover:border-amber-400 text-xs font-medium transition cursor-pointer" title="恢复已删除的常驻预设材料">
                  ↺ 恢复预设
                </button>
              ` : ''}
              <button id="btn-open-import-modal" class="h-7 px-2 rounded-lg border border-emerald-500/40 bg-emerald-950/40 text-emerald-300 hover:border-emerald-400 hover:bg-emerald-900/40 text-xs font-semibold transition flex items-center gap-1 cursor-pointer" title="一键导入粒度检测报告（强烈推荐矢量 PDF，亦支持图片与 CSV）">
                <span>📄 导入PDF/图片</span>
              </button>
              <button id="btn-open-agg-modal" class="h-7 px-2 rounded-lg border border-amber-500/40 bg-amber-950/40 text-amber-300 hover:border-amber-400 hover:bg-amber-900/40 text-xs font-semibold transition flex items-center gap-1 cursor-pointer" title="骨料国标筛分表录入或石英砂目数/粒径区间一键换算">
                <span>🪨 骨料筛分/目数</span>
              </button>
              <button id="btn-toggle-add-particle" class="h-7 px-2 rounded-lg border border-cyan-500/40 bg-cyan-950/40 text-cyan-300 hover:border-cyan-400 hover:bg-cyan-900/40 text-xs font-semibold transition flex items-center gap-1 cursor-pointer">
                <span>${this._showAddModal ? '− 收起' : '+ 添加颗粒'}</span>
              </button>
            </div>
          </div>

          <!-- 手动添加特种颗粒折叠抽屉 -->
          ${this._showAddModal ? `
            <div class="p-3.5 bg-slate-900/95 rounded-xl border border-emerald-500/40 space-y-3 shadow-xl">
              <div class="flex items-center justify-between border-b border-slate-800 pb-2">
                <span class="text-xs font-bold text-emerald-400">特种颗粒快速模板导入</span>
                <select id="select-custom-template" class="h-7 text-xs bg-slate-950 border border-slate-700 rounded-md px-2 text-slate-200 outline-none max-w-[200px]">
                  ${CUSTOM_PARTICLE_TEMPLATES.map((t, idx) => `
                    <option value="${idx}" ${idx === this._selectedTemplateIdx ? 'selected' : ''}>${t.label}</option>
                  `).join('')}
                </select>
              </div>

              <div class="grid grid-cols-2 gap-2 text-xs">
                <div>
                  <label class="text-slate-400 block mb-1">颗粒名称</label>
                  <input type="text" id="new-mat-name" value="${tpl.name}"
                    class="w-full h-8 px-2.5 bg-slate-950 border border-slate-700 rounded-md text-slate-100 text-xs focus:border-cyan-500 outline-none" />
                </div>
                <div>
                  <label class="text-slate-400 block mb-1">颗粒类别</label>
                  <select id="new-mat-category" class="w-full h-8 px-2 bg-slate-950 border border-slate-700 rounded-md text-slate-100 text-xs focus:border-cyan-500 outline-none">
                    <option value="powder" ${tpl.category === 'powder' ? 'selected' : ''}>粉体/胶凝/纳米微粒</option>
                    <option value="aggregate" ${tpl.category === 'aggregate' ? 'selected' : ''}>骨料/粗骨料/内养护砂</option>
                  </select>
                </div>
              </div>

              <div class="grid grid-cols-4 gap-2 text-xs">
                <div>
                  <label class="text-slate-400 block mb-0.5">密度(g/cm³)</label>
                  <input type="number" id="new-mat-density" step="0.02" min="0.5" max="8.0" value="${tpl.density}"
                    class="w-full h-7 px-2 bg-slate-950 border border-slate-700 rounded-md text-cyan-300 font-mono" />
                </div>
                <div>
                  <label class="text-slate-400 block mb-0.5">掺量(kg/m³)</label>
                  <input type="number" id="new-mat-mass" step="5" min="0" max="1200" value="${tpl.massKg}"
                    class="w-full h-7 px-2 bg-slate-950 border border-slate-700 rounded-md text-cyan-300 font-mono" />
                </div>
                <div>
                  <label class="text-slate-400 block mb-0.5">活性指数(γ)</label>
                  <input type="number" id="new-mat-activity" step="0.05" min="0" max="3.5" value="${tpl.activityIndex}"
                    class="w-full h-7 px-2 bg-slate-950 border border-slate-700 rounded-md text-amber-300 font-mono" />
                </div>
                <div>
                  <label class="text-slate-400 block mb-0.5">渲染颜色</label>
                  <input type="color" id="new-mat-color" value="${tpl.color}"
                    class="w-full h-7 bg-slate-950 border border-slate-700 rounded-md cursor-pointer" />
                </div>
              </div>

              <div class="grid grid-cols-3 gap-2 text-xs pt-1.5 border-t border-slate-800">
                <div>
                  <label class="text-slate-400 block mb-0.5">D10 (μm)</label>
                  <input type="number" id="new-mat-d10" step="0.05" min="0.01" max="6000" value="${tpl.d10}"
                    class="w-full h-7 px-2 bg-slate-950 border border-slate-700 rounded-md text-emerald-300 font-mono" />
                </div>
                <div>
                  <label class="text-slate-400 block mb-0.5">D50 中位径(μm)</label>
                  <input type="number" id="new-mat-d50" step="0.1" min="0.02" max="8000" value="${tpl.d50}"
                    class="w-full h-7 px-2 bg-slate-950 border border-slate-700 rounded-md text-emerald-300 font-mono font-bold" />
                </div>
                <div>
                  <label class="text-slate-400 block mb-0.5">D90 (μm)</label>
                  <input type="number" id="new-mat-d90" step="0.5" min="0.05" max="10000" value="${tpl.d90}"
                    class="w-full h-7 px-2 bg-slate-950 border border-slate-700 rounded-md text-emerald-300 font-mono" />
                </div>
              </div>

              <div class="grid grid-cols-4 gap-2 text-xs pt-1.5 border-t border-slate-800">
                <div>
                  <label class="text-slate-400 block mb-0.5">粒形形态</label>
                  <select id="new-mat-morph" class="w-full h-7 px-1 bg-slate-950 border border-slate-700 rounded-md text-slate-200 text-xs">
                    ${Object.values(PARTICLE_MORPHOLOGIES).map(m => `
                      <option value="${m.id}" ${m.id === tplShape.morphology ? 'selected' : ''}>${m.shortName}</option>
                    `).join('')}
                  </select>
                </div>
                <div>
                  <label class="text-slate-400 block mb-0.5">球形度 Ψ</label>
                  <input type="number" id="new-mat-sphericity" step="0.02" min="0.45" max="1.0" value="${tplShape.sphericity}"
                    class="w-full h-7 px-2 bg-slate-950 border border-slate-700 rounded-md text-cyan-300 font-mono" />
                </div>
                <div>
                  <label class="text-slate-400 block mb-0.5">长宽比 AR</label>
                  <input type="number" id="new-mat-aspect" step="0.05" min="1.0" max="2.6" value="${tplShape.aspectRatio}"
                    class="w-full h-7 px-2 bg-slate-950 border border-slate-700 rounded-md text-amber-300 font-mono" />
                </div>
                <div>
                  <label class="text-slate-400 block mb-0.5">棱角 AI</label>
                  <input type="number" id="new-mat-angularity" step="0.05" min="0.0" max="1.0" value="${tplShape.angularity}"
                    class="w-full h-7 px-2 bg-slate-950 border border-slate-700 rounded-md text-rose-300 font-mono" />
                </div>
              </div>

              <div class="flex items-center justify-between pt-1">
                <label class="text-xs text-slate-300 flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" id="new-mat-isbinder" class="accent-cyan-500 w-4 h-4" ${tpl.isBinder ? 'checked' : ''} />
                  <span>计入活性胶材体系 B<sub>act</sub></span>
                </label>
                <div class="flex items-center gap-2">
                  <button id="btn-cancel-add-mat" class="h-7 px-3 text-xs rounded-md bg-slate-800 text-slate-300 hover:text-white cursor-pointer">取消</button>
                  <button id="btn-confirm-add-mat" class="h-7 px-3.5 text-xs font-bold rounded-md bg-emerald-500 text-slate-950 hover:bg-emerald-400 shadow cursor-pointer">确认导入</button>
                </div>
              </div>
            </div>
          ` : ''}

          <!-- 胶凝与微纳粉体体系 -->
          <div class="space-y-2">
            <div class="flex items-center justify-between text-xs font-bold text-slate-200 border-b border-slate-750 pb-1 px-1">
              <span>胶凝与超细微粉 (${powderEntries.length})</span>
              <span class="text-xs text-slate-400 font-mono font-normal">调配质量 (kg/m³)</span>
            </div>
            <div class="space-y-2">
              ${powderEntries.map(([key, mat]) => this._renderMaterialCard(key, mat)).join('')}
            </div>
          </div>

          <!-- 多尺度骨料骨架体系 -->
          <div class="space-y-2 pt-1">
            <div class="flex items-center justify-between text-xs font-bold text-slate-200 border-b border-slate-750 pb-1 px-1">
              <span>多尺度骨料骨架体系 (${aggregateEntries.length})</span>
              <span class="text-xs text-slate-400 font-mono font-normal">分档质量 (kg/m³)</span>
            </div>
            <div class="space-y-2">
              ${aggregateEntries.map(([key, mat]) => this._renderMaterialCard(key, mat)).join('')}
            </div>
          </div>
        </div>

        <!-- 窗格 2：基准文献与智能寻优 -->
        <div id="mat-tab-pane-opt" class="space-y-3.5 ${this._activeTab === 'opt' ? '' : 'hidden'}">
          <!-- 6大同行评审基准配比库 -->
          <div class="p-3 bg-slate-900/80 rounded-xl border border-slate-750 space-y-2">
            <div class="flex items-center justify-between">
              <label class="text-xs font-bold text-slate-200">文献权威基准配比库 (M01–M36)</label>
              <span class="text-xs text-cyan-400 font-mono font-semibold">6大技术路线</span>
            </div>

            <div class="grid grid-cols-3 gap-2">
              ${BENCHMARK_PRESETS.map(p => `
                <button data-preset="${p.id}" class="btn-preset py-2 px-2 rounded-lg transition font-medium text-center truncate cursor-pointer text-xs border ${
                  p.id === presetId
                    ? 'bg-cyan-500 text-slate-950 font-bold border-cyan-400 shadow'
                    : 'bg-slate-950 text-slate-300 border-slate-800 hover:text-white hover:border-slate-700'
                }" title="${p.name}\n应用场景: ${p.scene}\n${p.desc}">
                  ${p.code} ${p.name.split(' ')[1]?.slice(0, 5) || p.code}
                </button>
              `).join('')}
            </div>

            <div class="p-2.5 rounded-lg bg-slate-950/70 border border-slate-800 text-xs text-slate-300 leading-relaxed space-y-1">
              <div class="text-cyan-300 font-bold">${activePreset.name}</div>
              <div class="text-slate-400 leading-normal">${activePreset.desc}</div>
            </div>
          </div>

          <!-- MAA 分布模数与反算 -->
          <div class="p-3.5 bg-slate-900/90 rounded-xl border border-cyan-500/25 space-y-3 shadow-inner">
            <div class="flex items-center justify-between">
              <div class="flex items-center gap-2">
                <span class="w-2.5 h-2.5 rounded-full bg-cyan-400"></span>
                <span class="text-sm font-bold text-slate-100">MAA 级配分布模数 (q)</span>
              </div>
              <span id="val-q-modulus" class="text-sm font-bold font-mono px-2.5 py-0.5 rounded bg-cyan-950 text-cyan-300 border border-cyan-800">
                ${qModulus.toFixed(2)}
              </span>
            </div>

            <div class="space-y-1.5">
              <input type="range" id="input-q-modulus" min="0.19" max="0.26" step="0.01" value="${qModulus}"
                class="slider-accent w-full cursor-pointer h-2" />
              <div class="flex justify-between text-xs text-slate-400 font-mono">
                <span>0.19 (富浆体)</span>
                <span class="text-cyan-300 font-bold">0.21–0.23 (黄金区间)</span>
                <span>0.25 (粗集料)</span>
              </div>
            </div>

            <button id="btn-optimize-mix" class="w-full h-9 rounded-lg bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-white text-xs font-bold shadow-md transition flex items-center justify-center gap-2 cursor-pointer">
              <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              <span>一键 MAA+DSP 最紧密堆积反算 (带盒式边界约束)</span>
            </button>
          </div>

          <!-- NSGA-II + TOPSIS 多目标逆向寻优 -->
          <div class="p-3.5 bg-slate-900/90 rounded-xl border border-slate-750 space-y-2.5">
            <div class="flex items-center justify-between text-xs">
              <span class="font-bold text-slate-200">NSGA-II + TOPSIS 逆向智能寻优</span>
              <span class="text-emerald-400 font-mono font-medium">帕累托前沿优选</span>
            </div>

            <div class="grid grid-cols-3 gap-2">
              <button data-nsga-mode="os1_performance" class="btn-nsga py-2 px-2 rounded-lg bg-slate-950 hover:bg-amber-500/20 hover:border-amber-500 text-amber-300 border border-slate-800 text-xs font-semibold transition cursor-pointer text-center" title="OS1 性能导向：最大化28d抗压强度与密实度">
                ⚡ OS1 极限超强
              </button>
              <button data-nsga-mode="os2_sustainable" class="btn-nsga py-2 px-2 rounded-lg bg-slate-950 hover:bg-emerald-500/20 hover:border-emerald-500 text-emerald-300 border border-slate-800 text-xs font-semibold transition cursor-pointer text-center" title="OS2 可持续导向：最小化熟料强度指标 CI、碳足迹与成本">
                🌿 OS2 低碳低CI
              </button>
              <button data-nsga-mode="os3_low_shrinkage" class="btn-nsga py-2 px-2 rounded-lg bg-slate-950 hover:bg-cyan-500/20 hover:border-cyan-500 text-cyan-300 border border-slate-800 text-xs font-semibold transition cursor-pointer text-center" title="OS3 抗裂导向：最小化早龄期自收缩与裹挟含气量">
                🛡️ OS3 防裂低缩
              </button>
            </div>

            ${this._lastNsgaMsg ? `<div class="text-xs text-emerald-300 font-mono bg-emerald-950/60 p-2.5 rounded-lg border border-emerald-800/70">${this._lastNsgaMsg}</div>` : ''}
          </div>
        </div>

        <!-- 窗格 3：液相、减水剂与钢纤维 -->
        <div id="mat-tab-pane-liq" class="space-y-3 ${this._activeTab === 'liq' ? '' : 'hidden'}">
          <!-- 水胶比 W/B 控制卡 -->
          <div class="bg-slate-900/80 p-3 rounded-xl border border-slate-750 space-y-2">
            <div class="flex justify-between items-center text-xs">
              <span class="font-bold text-slate-200">水胶比 (w/b) 控制</span>
              <div class="flex items-center gap-2">
                <span id="val-wb" class="font-mono font-bold text-sm text-cyan-300">${waterBinderRatio.toFixed(3)}</span>
                <span class="text-xs text-slate-400">拌合水: <strong id="val-water-mass" class="text-slate-100 font-mono">${materials.water.massKg}</strong> kg</span>
              </div>
            </div>
            <input type="range" id="input-wb" min="0.12" max="0.24" step="0.004" value="${waterBinderRatio}" class="slider-accent w-full cursor-pointer h-2" />
            <div class="flex justify-between text-xs text-slate-400 font-mono">
              <span>0.12 (高粘风险)</span>
              <span class="text-cyan-300 font-bold">0.16–0.18 (推荐窗口)</span>
              <span>0.24</span>
            </div>
          </div>

          <!-- 减水剂与化学外加剂体系 (支持自定义添加与全参数微调) -->
          <div class="space-y-2">
            <div class="flex items-center justify-between gap-2 p-2 bg-slate-900/80 rounded-xl border border-slate-750">
              <div class="flex items-center gap-2 text-xs">
                <span class="w-2 h-2 rounded-full bg-purple-400"></span>
                <span class="font-bold text-slate-200">减水剂与外加剂 (${admixtureEntries.length})</span>
              </div>
              <button id="btn-toggle-add-adm" class="h-7 px-2.5 rounded-lg border border-purple-500/40 bg-purple-950/40 text-purple-300 hover:border-purple-400 hover:bg-purple-900/40 text-xs font-semibold transition cursor-pointer">
                ${this._showAddAdmixture ? '− 收起' : '+ 添加减水剂'}
              </button>
            </div>

            ${this._showAddAdmixture ? `
              <div id="add-admixture-modal" class="p-3 bg-slate-900/95 rounded-xl border border-purple-500/40 space-y-2.5 shadow-xl text-xs">
                <div class="flex items-center justify-between border-b border-slate-800 pb-2">
                  <span class="font-bold text-purple-300">自定义减水剂模板</span>
                  <select id="select-adm-template" class="h-7 text-xs bg-slate-950 border border-slate-700 rounded-md px-2 text-slate-200 outline-none max-w-[205px]">
                    ${CUSTOM_ADMIXTURE_TEMPLATES.map((t, idx) => `
                      <option value="${idx}" ${idx === this._selectedAdmTplIdx ? 'selected' : ''}>${t.label}</option>
                    `).join('')}
                  </select>
                </div>
                <div class="grid grid-cols-2 gap-2">
                  <div class="col-span-2">
                    <label class="text-slate-400 block mb-0.5">减水剂名称</label>
                    <input type="text" id="new-adm-name" value="${admTpl.name}" class="w-full h-7 px-2 bg-slate-950 border border-slate-700 rounded text-slate-100" />
                  </div>
                  <div>
                    <label class="text-slate-400 block mb-0.5">掺量 (%胶材)</label>
                    <input type="number" id="new-adm-dosage" step="0.1" min="0" max="5" value="${admTpl.dosagePercent}" class="w-full h-7 px-2 bg-slate-950 border border-slate-700 rounded text-purple-300 font-mono" />
                  </div>
                  <div>
                    <label class="text-slate-400 block mb-0.5">固含量 (%)</label>
                    <input type="number" id="new-adm-solid" step="1" min="10" max="100" value="${admTpl.solidContent}" class="w-full h-7 px-2 bg-slate-950 border border-slate-700 rounded text-cyan-300 font-mono" />
                  </div>
                  <div>
                    <label class="text-slate-400 block mb-0.5">减水率 (%)</label>
                    <input type="number" id="new-adm-wr" step="1" min="5" max="55" value="${admTpl.waterReductionRate}" class="w-full h-7 px-2 bg-slate-950 border border-slate-700 rounded text-emerald-300 font-mono" />
                  </div>
                  <div>
                    <label class="text-slate-400 block mb-0.5">密度 / 单价(¥)</label>
                    <div class="flex gap-1">
                      <input type="number" id="new-adm-density" step="0.01" min="0.4" max="2.0" value="${admTpl.density}" class="w-1/2 h-7 px-1.5 bg-slate-950 border border-slate-700 rounded text-slate-200 font-mono" title="密度 g/cm³" />
                      <input type="number" id="new-adm-cost" step="0.5" min="0" value="${admTpl.costPerKg}" class="w-1/2 h-7 px-1.5 bg-slate-950 border border-slate-700 rounded text-amber-300 font-mono" title="单价 ¥/kg" />
                    </div>
                  </div>
                </div>
                <div class="flex justify-end gap-2 pt-1">
                  <button id="btn-cancel-add-adm" class="h-7 px-3 rounded bg-slate-800 text-slate-300 hover:text-white cursor-pointer">取消</button>
                  <button id="btn-confirm-add-adm" class="h-7 px-3 rounded bg-purple-500 text-white font-bold hover:bg-purple-400 cursor-pointer">确认添加</button>
                </div>
              </div>
            ` : ''}

            <div class="space-y-2.5">
              ${admixtureEntries.map(([admKey, admMat]) => this._renderAdmixtureCard(admKey, admMat)).join('')}
            </div>
          </div>

          <!-- 钢纤维桥联相体系 (支持自定义添加多种钢纤维与全参数调整) -->
          <div class="space-y-2 pt-1">
            <div class="flex items-center justify-between gap-2 p-2 bg-slate-900/80 rounded-xl border border-slate-750">
              <div class="flex items-center gap-2 text-xs">
                <span class="w-2 h-2 rounded-full bg-amber-400"></span>
                <span class="font-bold text-slate-200">钢纤维桥联相 (${fiberEntries.length})</span>
                <span class="font-mono text-xs ${Number(chiF) > 2.0 ? 'text-amber-400 font-bold' : 'text-emerald-400'}">
                  总χ<sub>f</sub>=<span id="val-fiber-chi">${chiF}</span>
                </span>
              </div>
              <button id="btn-toggle-add-fiber" class="h-7 px-2.5 rounded-lg border border-amber-500/40 bg-amber-950 text-amber-300 hover:border-amber-400 text-xs font-semibold transition cursor-pointer">
                ${this._showAddFiber ? '− 收起' : '+ 添加钢纤维'}
              </button>
            </div>

            ${this._showAddFiber ? `
              <div id="add-fiber-modal" class="p-3 bg-slate-900/95 rounded-xl border border-amber-500/40 space-y-2.5 shadow-xl text-xs">
                <div class="flex items-center justify-between border-b border-slate-800 pb-2">
                  <span class="font-bold text-amber-300">自定义钢纤维模板</span>
                  <select id="select-fiber-template" class="h-7 text-xs bg-slate-950 border border-slate-700 rounded-md px-2 text-slate-200 outline-none max-w-[205px]">
                    ${CUSTOM_FIBER_TEMPLATES.map((t, idx) => `
                      <option value="${idx}" ${idx === this._selectedFiberTplIdx ? 'selected' : ''}>${t.label}</option>
                    `).join('')}
                  </select>
                </div>
                <div class="grid grid-cols-2 gap-2">
                  <div>
                    <label class="text-slate-400 block mb-0.5">纤维名称</label>
                    <input type="text" id="new-fiber-name" value="${fibTpl.name}" class="w-full h-7 px-2 bg-slate-950 border border-slate-700 rounded text-slate-100" />
                  </div>
                  <div>
                    <label class="text-slate-400 block mb-0.5">纤维形态</label>
                    <select id="new-fiber-shape" class="w-full h-7 px-2 bg-slate-950 border border-slate-700 rounded text-slate-100">
                      <option value="straight" ${fibTpl.shape === 'straight' ? 'selected' : ''}>平直微细</option>
                      <option value="hooked" ${fibTpl.shape === 'hooked' ? 'selected' : ''}>端钩高韧</option>
                      <option value="wavy" ${fibTpl.shape === 'wavy' ? 'selected' : ''}>波纹锚固</option>
                    </select>
                  </div>
                  <div>
                    <label class="text-slate-400 block mb-0.5">体积掺量 V<sub>f</sub> (%)</label>
                    <input type="number" id="new-fiber-vol" step="0.1" min="0" max="4.0" value="${fibTpl.volumeFraction}" class="w-full h-7 px-2 bg-slate-950 border border-slate-700 rounded text-amber-300 font-mono" />
                  </div>
                  <div>
                    <label class="text-slate-400 block mb-0.5">长度 L<sub>f</sub> / 直径 d<sub>f</sub> (mm)</label>
                    <div class="flex gap-1">
                      <input type="number" id="new-fiber-len" step="1" min="4" max="35" value="${fibTpl.length}" class="w-1/2 h-7 px-1.5 bg-slate-950 border border-slate-700 rounded text-slate-200 font-mono" title="长度 Lf (mm)" />
                      <input type="number" id="new-fiber-dia" step="0.02" min="0.08" max="0.8" value="${fibTpl.diameter}" class="w-1/2 h-7 px-1.5 bg-slate-950 border border-slate-700 rounded text-slate-200 font-mono" title="直径 df (mm)" />
                    </div>
                  </div>
                  <div>
                    <label class="text-slate-400 block mb-0.5">密度 (g/cm³) / 单价(¥)</label>
                    <div class="flex gap-1">
                      <input type="number" id="new-fiber-density" step="0.05" min="0.9" max="9.0" value="${fibTpl.density}" class="w-1/2 h-7 px-1.5 bg-slate-950 border border-slate-700 rounded text-cyan-300 font-mono" />
                      <input type="number" id="new-fiber-cost" step="0.5" min="0" value="${fibTpl.costPerKg}" class="w-1/2 h-7 px-1.5 bg-slate-950 border border-slate-700 rounded text-amber-300 font-mono" />
                    </div>
                  </div>
                  <div>
                    <label class="text-slate-400 block mb-0.5">3D渲染颜色</label>
                    <input type="color" id="new-fiber-color" value="${fibTpl.color}" class="w-full h-7 bg-slate-950 border border-slate-700 rounded cursor-pointer" />
                  </div>
                </div>
                <div class="flex justify-end gap-2 pt-1">
                  <button id="btn-cancel-add-fiber" class="h-7 px-3 rounded bg-slate-800 text-slate-300 hover:text-white cursor-pointer">取消</button>
                  <button id="btn-confirm-add-fiber" class="h-7 px-3 rounded bg-amber-500 text-slate-950 font-bold hover:bg-amber-400 cursor-pointer">确认添加</button>
                </div>
              </div>
            ` : ''}

            <div class="space-y-2.5">
              ${fiberEntries.map(([fiberKey, fiberMat]) => this._renderFiberCard(fiberKey, fiberMat)).join('')}
            </div>
          </div>
        </div>

        <!-- 窗格 4：本地保存配合比管理 -->
        <div id="mat-tab-pane-saved" class="space-y-3 ${this._activeTab === 'saved' ? '' : 'hidden'}">
          <div class="p-3 bg-slate-900/90 rounded-xl border border-cyan-500/30 space-y-2.5 text-xs">
            <div class="flex items-center justify-between">
              <span class="font-bold text-slate-100 flex items-center gap-1.5">
                <span class="w-2 h-2 rounded-full bg-emerald-400"></span>
                <span>保存当前配合比到本地</span>
              </span>
              <span class="text-slate-400 font-mono">LocalStorage 持久化</span>
            </div>
            <input type="text" id="input-save-mix-name" placeholder="输入配合比名称 (如: 120MPa基准试配)"
              class="w-full h-8 px-2.5 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 text-xs focus:border-cyan-500 outline-none" />
            <input type="text" id="input-save-mix-note" placeholder="备注信息 (可选：工程部位/养护条件)"
              class="w-full h-7 px-2.5 bg-slate-950 border border-slate-750 rounded-lg text-slate-300 text-xs focus:border-cyan-500 outline-none" />
            <button id="btn-save-current-mix" class="w-full h-8 rounded-lg bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-white font-bold transition shadow cursor-pointer">
              💾 保存当前配合比
            </button>
            ${this._saveToastMsg ? `<div class="text-xs text-emerald-300 bg-emerald-950/60 border border-emerald-800 rounded-md px-2.5 py-1.5 font-mono">${this._saveToastMsg}</div>` : ''}
          </div>

          <div class="space-y-2">
            <div class="flex items-center justify-between text-xs font-bold text-slate-200 border-b border-slate-750 pb-1 px-1 gap-2">
              <span>已保存配合比列表 (${savedMixes.length})</span>
              ${savedMixes.length > 0 ? `
                <button id="btn-export-saved-md" class="btn-saved-md-sm" title="导出已保存配合比横向对比 Markdown 表">导出汇总 MD</button>
              ` : '<span class="text-slate-400 font-normal">点击一键恢复配比</span>'}
            </div>
            ${savedMixes.length === 0 ? `
              <div class="p-4 rounded-xl bg-slate-900/60 border border-slate-800 text-center text-xs text-slate-400">
                暂无本地保存的配合比。调整配比后可在上方输入名称并保存。
              </div>
            ` : `
              <div class="space-y-2">
                ${savedMixes.map(mix => this._renderSavedMixCard(mix)).join('')}
              </div>
            `}
          </div>
        </div>
      </div>
    `;

    this._bindDOMEvents();
  }

  _renderAdmixtureCard(key, mat) {
    const ap = mat.admixtureProps || { dosagePercent: 1.8, solidContent: 40, waterReductionRate: 35, eaPercent: 0, sraPercent: 0 };
    return `
      <div class="bg-slate-900/80 p-3 rounded-xl border ${mat.isCustom ? 'border-purple-500/40' : 'border-slate-750'} space-y-2.5 text-xs" data-adm-card="${key}">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0 flex-1">
            <input type="text" data-adm-name-key="${key}" value="${mat.name}"
              class="w-full font-bold text-slate-100 bg-transparent border-b border-transparent focus:border-purple-400 outline-none truncate" title="点击可编辑减水剂名称" />
          </div>
          <div class="flex items-center gap-1.5 flex-shrink-0">
            <span class="font-mono font-bold text-purple-300" data-adm-dosage-val="${key}">${(ap.dosagePercent || 0).toFixed(1)}%</span>
            <span class="text-slate-400 font-mono">(<span data-adm-mass-val="${key}">${mat.massKg}</span>kg)</span>
            ${mat.isCustom ? `
              <button data-remove-adm="${key}" class="h-6 px-1.5 rounded bg-slate-800 text-slate-300 hover:text-red-400 hover:bg-red-950/60 border border-slate-700 cursor-pointer" title="删除该减水剂">✕</button>
            ` : ''}
          </div>
        </div>

        <input type="range" data-adm-dosage-slider="${key}" min="0" max="4.5" step="0.1" value="${ap.dosagePercent || 0}" class="slider-accent w-full cursor-pointer h-2" />

        <div class="grid grid-cols-3 gap-2 pt-1 border-t border-slate-800">
          <div>
            <span class="text-slate-400 block mb-0.5">掺量 (%胶材)</span>
            <input type="number" step="0.1" min="0" max="6" data-adm-param-key="${key}" data-adm-param="dosagePercent" value="${ap.dosagePercent}"
              class="w-full h-7 px-1.5 bg-slate-950 border border-slate-700 rounded text-purple-300 font-mono" />
          </div>
          <div>
            <span class="text-slate-400 block mb-0.5">固含量 (%)</span>
            <input type="number" step="1" min="5" max="100" data-adm-param-key="${key}" data-adm-param="solidContent" value="${ap.solidContent}"
              class="w-full h-7 px-1.5 bg-slate-950 border border-slate-700 rounded text-cyan-300 font-mono" />
          </div>
          <div>
            <span class="text-slate-400 block mb-0.5">减水率 (%)</span>
            <input type="number" step="1" min="0" max="60" data-adm-param-key="${key}" data-adm-param="waterReductionRate" value="${ap.waterReductionRate}"
              class="w-full h-7 px-1.5 bg-slate-950 border border-slate-700 rounded text-emerald-300 font-mono" />
          </div>
          <div>
            <span class="text-slate-400 block mb-0.5">密度 (g/cm³)</span>
            <input type="number" step="0.01" min="0.4" max="2.5" data-adm-param-key="${key}" data-adm-param="density" value="${mat.density}"
              class="w-full h-7 px-1.5 bg-slate-950 border border-slate-700 rounded text-slate-200 font-mono" />
          </div>
          <div>
            <span class="text-slate-400 block mb-0.5">单价 (¥/kg)</span>
            <input type="number" step="0.5" min="0" data-adm-param-key="${key}" data-adm-param="costPerKg" value="${mat.costPerKg ?? 8.5}"
              class="w-full h-7 px-1.5 bg-slate-950 border border-slate-700 rounded text-amber-300 font-mono" />
          </div>
          <div>
            <span class="text-slate-400 block mb-0.5">碳排因子</span>
            <input type="number" step="0.05" min="0" data-adm-param-key="${key}" data-adm-param="carbonFactor" value="${mat.carbonFactor ?? 1.85}"
              class="w-full h-7 px-1.5 bg-slate-950 border border-slate-700 rounded text-emerald-400 font-mono" />
          </div>
        </div>

        <div class="grid grid-cols-2 gap-3 pt-1 border-t border-slate-800">
          <div>
            <div class="flex justify-between text-slate-300 mb-1">
              <span>CaO/CSA膨胀剂 (EA):</span>
              <strong data-adm-ea-val="${key}" class="text-emerald-300 font-mono">${(ap.eaPercent || 0).toFixed(1)}%</strong>
            </div>
            <input type="range" data-adm-ea-slider="${key}" min="0" max="15" step="0.5" value="${ap.eaPercent || 0}" class="slider-accent w-full cursor-pointer h-1.5" />
          </div>
          <div>
            <div class="flex justify-between text-slate-300 mb-1">
              <span>聚醚减缩剂 (SRA):</span>
              <strong data-adm-sra-val="${key}" class="text-cyan-300 font-mono">${(ap.sraPercent || 0).toFixed(1)}%</strong>
            </div>
            <input type="range" data-adm-sra-slider="${key}" min="0" max="3.0" step="0.2" value="${ap.sraPercent || 0}" class="slider-accent w-full cursor-pointer h-1.5" />
          </div>
        </div>
      </div>
    `;
  }

  _renderFiberCard(key, mat) {
    const fp = mat.fiberProps || { volumeFraction: 2.0, length: 13, diameter: 0.2, shape: 'straight' };
    const localChi = ((fp.volumeFraction / 100) * (fp.length / Math.max(0.08, fp.diameter))).toFixed(2);
    return `
      <div class="bg-slate-900/80 p-3 rounded-xl border ${mat.isCustom ? 'border-amber-500/40' : 'border-slate-750'} space-y-2.5 text-xs" data-fiber-card="${key}">
        <div class="flex items-start justify-between gap-2">
          <div class="flex items-center gap-1.5 min-w-0 flex-1">
            <span class="w-2.5 h-2.5 rounded-full flex-shrink-0" style="background-color: ${mat.color || '#e5e7eb'}"></span>
            <input type="text" data-fiber-name-key="${key}" value="${mat.name}"
              class="w-full font-bold text-slate-100 bg-transparent border-b border-transparent focus:border-amber-400 outline-none truncate" title="点击可编辑钢纤维名称" />
          </div>
          <div class="flex items-center gap-1.5 flex-shrink-0">
            <span class="font-mono text-emerald-400">χ=<span data-fiber-chi-val="${key}">${localChi}</span></span>
            ${mat.isCustom ? `
              <button data-remove-fiber="${key}" class="h-6 px-1.5 rounded bg-slate-800 text-slate-300 hover:text-red-400 hover:bg-red-950/60 border border-slate-700 cursor-pointer" title="删除该钢纤维">✕</button>
            ` : ''}
          </div>
        </div>

        <div class="space-y-1">
          <div class="flex justify-between items-center">
            <span class="text-slate-300">体积掺量 (V<sub>f</sub>)</span>
            <div class="flex items-center gap-1.5">
              <span data-fiber-vol-val="${key}" class="font-mono font-bold text-sm text-amber-300">${fp.volumeFraction.toFixed(1)}%</span>
              <span class="text-slate-400">(<span data-fiber-mass-val="${key}" class="font-mono text-slate-200">${mat.massKg}</span> kg/m³)</span>
            </div>
          </div>
          <input type="range" data-fiber-vol-slider="${key}" min="0.0" max="3.8" step="0.1" value="${fp.volumeFraction}" class="slider-accent w-full cursor-pointer h-2" />
        </div>

        <div class="grid grid-cols-3 gap-1.5">
          ${['straight', 'hooked', 'wavy'].map(type => `
            <button data-fiber-shape-key="${key}" data-fibertype="${type}" class="btn-fibertype h-7 px-2 text-xs rounded-lg border transition text-center cursor-pointer font-semibold ${
              fp.shape === type
                ? 'bg-amber-500/20 text-amber-300 border-amber-500'
                : 'bg-slate-950 text-slate-400 border-slate-800 hover:text-slate-200'
            }">
              ${type === 'straight' ? '平直微细' : type === 'hooked' ? '端钩高韧' : '波纹锚固'}
            </button>
          `).join('')}
        </div>

        <div class="grid grid-cols-3 gap-2 pt-1 border-t border-slate-800">
          <div>
            <span class="text-slate-400 block mb-0.5">体积掺量(%)</span>
            <input type="number" step="0.1" min="0" max="4.5" data-fiber-param-key="${key}" data-fiber-param="volumeFraction" value="${fp.volumeFraction}"
              class="w-full h-7 px-1.5 bg-slate-950 border border-slate-700 rounded text-amber-300 font-mono" />
          </div>
          <div>
            <span class="text-slate-400 block mb-0.5">长度 L<sub>f</sub> (mm)</span>
            <input type="number" step="1" min="3" max="35" data-fiber-param-key="${key}" data-fiber-param="length" value="${fp.length}"
              class="w-full h-7 px-1.5 bg-slate-950 border border-slate-700 rounded text-slate-100 font-mono" />
          </div>
          <div>
            <span class="text-slate-400 block mb-0.5">直径 d<sub>f</sub> (mm)</span>
            <input type="number" step="0.02" min="0.08" max="0.8" data-fiber-param-key="${key}" data-fiber-param="diameter" value="${fp.diameter}"
              class="w-full h-7 px-1.5 bg-slate-950 border border-slate-700 rounded text-slate-100 font-mono" />
          </div>
          <div>
            <span class="text-slate-400 block mb-0.5">密度 (g/cm³)</span>
            <input type="number" step="0.05" min="0.8" max="9.0" data-fiber-param-key="${key}" data-fiber-param="density" value="${mat.density}"
              class="w-full h-7 px-1.5 bg-slate-950 border border-slate-700 rounded text-cyan-300 font-mono" />
          </div>
          <div>
            <span class="text-slate-400 block mb-0.5">单价 (¥/kg)</span>
            <input type="number" step="0.5" min="0" data-fiber-param-key="${key}" data-fiber-param="costPerKg" value="${mat.costPerKg ?? 11.5}"
              class="w-full h-7 px-1.5 bg-slate-950 border border-slate-700 rounded text-amber-300 font-mono" />
          </div>
          <div>
            <span class="text-slate-400 block mb-0.5">纤维颜色</span>
            <input type="color" data-fiber-param-key="${key}" data-fiber-param="color" value="${mat.color || '#e5e7eb'}"
              class="w-full h-7 bg-slate-950 border border-slate-700 rounded cursor-pointer" />
          </div>
        </div>
      </div>
    `;
  }

  _renderSavedMixCard(mix) {
    const s = mix.summary || {};
    const timeStr = mix.savedAt ? new Date(mix.savedAt).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }) : '';
    const flowStr = Array.isArray(s.flowRange) ? `${s.flowRange[0]}~${s.flowRange[1]}mm` : '--';
    return `
      <div class="bg-slate-900/80 p-3 rounded-xl border border-slate-750 hover:border-cyan-500/40 transition space-y-2 text-xs" data-saved-mix-id="${mix.id}">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0 flex-1">
            <div class="font-bold text-slate-100 truncate" title="${mix.name}">${mix.name}</div>
            <div class="text-[11px] text-slate-400 font-mono">${timeStr}${mix.note ? ` · ${mix.note}` : ''}</div>
          </div>
          <div class="flex items-center gap-1.5 flex-shrink-0">
            <button data-export-mix-md="${mix.id}" class="btn-saved-md-sm" title="导出此配合比的 Markdown 表格">
              MD
            </button>
            <button data-load-mix="${mix.id}" class="h-7 px-2.5 rounded-md bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 hover:bg-cyan-500 hover:text-slate-950 font-semibold transition cursor-pointer">
              加载
            </button>
            <button data-delete-mix="${mix.id}" class="h-7 px-2 rounded-md bg-slate-800 text-slate-300 hover:text-red-400 hover:bg-red-950/60 border border-slate-700 cursor-pointer" title="删除记录">
              ✕
            </button>
          </div>
        </div>
        <div class="grid grid-cols-3 gap-1.5 text-[11px] font-mono bg-slate-950/70 p-2 rounded-lg border border-slate-800">
          <div>抗压: <strong class="text-amber-300">${s.strengthMPa ?? '--'}MPa</strong></div>
          <div>折/拉: <strong class="text-cyan-300">${s.flexuralMPa ?? '--'}/${s.tensileMPa ?? '--'}</strong></div>
          <div>扩展: <strong class="text-emerald-300">${flowStr}</strong></div>
          <div>密实Φ: <strong class="text-slate-200">${s.packingDensity ?? '--'}</strong></div>
          <div>单价: <strong class="text-amber-300">¥${s.totalCostRMB ?? '--'}</strong></div>
          <div>碳排: <strong class="text-emerald-400">${s.totalCarbonKg ?? '--'}kg</strong></div>
        </div>
      </div>
    `;
  }

  _renderMaterialCard(key, mat) {
    if (!mat) return '';
    const isExpanded = this._expandedCards.has(key);
    const baseMaxRange = (key === 'cement' || key === 'cement425' || mat.subType === 'cement') ? 1100 : mat.category === 'aggregate' ? 1200 : 600;
    const maxRange = Math.max(baseMaxRange, Math.ceil((mat.massKg || 0) / 100) * 100);
    const d50Label = mat.psd ? (mat.psd.d50 >= 1000 ? `${(mat.psd.d50 / 1000).toFixed(2)}mm` : `${mat.psd.d50}μm`) : '';
    const shape = getDefaultParticleShape(mat);
    const morphInfo = PARTICLE_MORPHOLOGIES[shape.morphology] || PARTICLE_MORPHOLOGIES.angular;

    return `
      <div class="bg-slate-900/80 rounded-xl border ${mat.isCustom ? 'border-emerald-500/40' : 'border-slate-750'} p-3 transition hover:border-slate-650 space-y-2" data-matkey="${key}">
        <!-- 第一行：完整材料名称展示（不截断）+ 粒径标签 + 粒形徽标 + 删除按键 -->
        <div class="flex items-start justify-between gap-2">
          <div class="flex items-start gap-2 min-w-0 flex-1">
            <span class="w-3 h-3 rounded-full flex-shrink-0 mt-1" style="background-color: ${mat.color}"></span>
            <div class="min-w-0 flex-1">
              <span class="text-sm font-semibold text-slate-100 leading-snug break-words whitespace-normal" title="${mat.name}">${mat.name}</span>
              <span class="text-xs text-slate-400 font-mono ml-1.5 whitespace-nowrap">D50:${d50Label}</span>
              <span class="shape-badge ml-1" title="${morphInfo.name} · 球形度 Ψ=${shape.sphericity} · 长宽比 AR=${shape.aspectRatio} · 棱角 AI=${shape.angularity}">${morphInfo.shortName} Ψ${shape.sphericity.toFixed(2)}</span>
              ${Array.isArray(mat.psd?.measuredCurve) && mat.psd.measuredCurve.length >= 4 ? `
                <span class="measured-badge ml-1" title="已导入 ${mat.psd.measuredCurve.length} 点实测累计粒度分布曲线 (${mat.psd.useMeasuredCurve !== false ? '已启用实测曲线计算' : '当前使用三点拟合'})">
                  ${mat.psd.useMeasuredCurve !== false ? `实测${mat.psd.measuredCurve.length}点` : `三点拟合`}
                </span>
              ` : ''}
            </div>
          </div>

          <button data-remove-mat="${key}" class="h-6 px-2 rounded-md bg-slate-800/90 text-slate-300 hover:text-red-400 hover:bg-red-950/60 border border-slate-700 hover:border-red-500/50 transition text-xs flex-shrink-0 cursor-pointer flex items-center gap-1" title="删除该材料">
            <span>✕</span>
            <span>删除</span>
          </button>
        </div>

        <!-- 第二行：滑块 + 掺量输入 + 物性设置 -->
        <div class="flex items-center gap-2.5">
          <div class="flex-1 min-w-0">
            <input type="range" data-mass-slider="${key}" min="0" max="${maxRange}" step="5" value="${mat.massKg}"
              class="slider-accent w-full cursor-pointer h-2" />
          </div>
          <div class="flex items-center gap-1.5 flex-shrink-0">
            <input type="number" data-mass-key="${key}" value="${mat.massKg}" min="0" max="${maxRange}"
              class="w-20 h-8 px-2 text-sm text-right bg-slate-950 border border-slate-700 rounded-md text-cyan-300 font-mono font-bold focus:border-cyan-400 outline-none" />
            <span class="text-xs text-slate-400">kg</span>
            <button data-toggle-psd="${key}" class="h-8 px-2.5 rounded-md bg-slate-800 text-slate-300 hover:text-white transition text-xs font-medium cursor-pointer" title="设置粒径与物性">
              ${isExpanded ? '收起▲' : '物性⚙'}
            </button>
          </div>
        </div>

        ${isExpanded && mat.psd ? `
          <div class="mt-3 pt-2.5 border-t border-slate-800 space-y-2 text-xs">
            ${Array.isArray(mat.psd.measuredCurve) && mat.psd.measuredCurve.length >= 4 ? `
              <label class="import-toggle-banner text-[11px] cursor-pointer">
                <input type="checkbox" data-toggle-measured-curve="${key}" class="accent-cyan-500 w-3.5 h-3.5" ${mat.psd.useMeasuredCurve !== false ? 'checked' : ''} />
                <span>使用实测级配曲线 (${mat.psd.measuredCurve.length} 点) 参与 MAA/CPM 堆积计算</span>
              </label>
            ` : ''}
            <div class="grid grid-cols-3 gap-2">
              <div>
                <span class="text-slate-400 block mb-0.5">D10 (μm)</span>
                <input type="number" step="0.1" data-psd-key="${key}" data-psd-param="d10" value="${mat.psd.d10}"
                  class="w-full h-7 px-2 bg-slate-950 border border-slate-750 rounded text-emerald-300 font-mono" />
              </div>
              <div>
                <span class="text-slate-400 block mb-0.5">D50 中位径(μm)</span>
                <input type="number" step="0.1" data-psd-key="${key}" data-psd-param="d50" value="${mat.psd.d50}"
                  class="w-full h-7 px-2 bg-slate-950 border border-slate-750 rounded text-emerald-300 font-mono font-bold" />
              </div>
              <div>
                <span class="text-slate-400 block mb-0.5">D90 (μm)</span>
                <input type="number" step="0.1" data-psd-key="${key}" data-psd-param="d90" value="${mat.psd.d90}"
                  class="w-full h-7 px-2 bg-slate-950 border border-slate-750 rounded text-emerald-300 font-mono" />
              </div>
            </div>

            <div class="grid grid-cols-4 gap-2 pt-1">
              <div>
                <span class="text-slate-400 block mb-0.5">密度(g/cm³)</span>
                <input type="number" step="0.02" min="0.5" max="8.0" data-prop-key="${key}" data-prop-name="density" value="${mat.density}"
                  class="w-full h-7 px-2 bg-slate-950 border border-slate-750 rounded text-cyan-300 font-mono" />
              </div>
              ${mat.category === 'aggregate' ? `
                <div>
                  <span class="text-slate-400 block mb-0.5" title="粗骨料母岩单轴抗压强度 (要求≥150MPa)">母岩(MPa)</span>
                  <input type="number" step="5" min="40" max="300" data-prop-key="${key}" data-prop-name="rockStrengthMPa" value="${mat.rockStrengthMPa || 170}"
                    class="w-full h-7 px-2 bg-slate-950 border border-slate-750 rounded text-amber-300 font-mono" />
                </div>
              ` : `
                <div>
                  <span class="text-slate-400 block mb-0.5">活性指数(γ)</span>
                  <input type="number" step="0.05" min="0" max="3.5" data-prop-key="${key}" data-prop-name="activityIndex" value="${mat.activityIndex ?? 0}"
                    class="w-full h-7 px-2 bg-slate-950 border border-slate-750 rounded text-amber-300 font-mono" />
                </div>
              `}
              <div>
                <span class="text-slate-400 block mb-0.5">3D粒径倍率</span>
                <input type="number" step="0.1" min="0.5" max="2.0" data-prop-key="${key}" data-prop-name="visualRadiusScale" value="${mat.visualRadiusScale || 1.0}"
                  class="w-full h-7 px-2 bg-slate-950 border border-slate-750 rounded text-slate-200 font-mono" />
              </div>
              <div>
                <span class="text-slate-400 block mb-0.5">颗粒颜色</span>
                <input type="color" data-prop-key="${key}" data-prop-name="color" value="${mat.color}"
                  class="w-full h-7 bg-slate-950 border border-slate-750 rounded cursor-pointer" />
              </div>
            </div>

            <!-- 粒形参数 (Morphology & Wadell Sphericity) -->
            <div class="pt-2 border-t border-slate-800 space-y-1.5">
              <div class="flex items-center justify-between text-[11px] text-slate-400">
                <span class="font-semibold text-slate-300">微观粒形参数 (3D形貌与堆积阻力)</span>
                <span class="font-mono text-cyan-400">${morphInfo.shortName}</span>
              </div>
              <div class="grid grid-cols-4 gap-2">
                <div>
                  <span class="text-slate-400 block mb-0.5">颗粒形态</span>
                  <select data-shape-morph-key="${key}" class="w-full h-7 px-1 bg-slate-950 border border-slate-750 rounded text-slate-200 text-xs">
                    ${Object.values(PARTICLE_MORPHOLOGIES).map(m => `
                      <option value="${m.id}" ${m.id === shape.morphology ? 'selected' : ''}>${m.shortName}</option>
                    `).join('')}
                  </select>
                </div>
                <div>
                  <span class="text-slate-400 block mb-0.5" title="Wadell 球形度 Ψ (0.45~1.00)">球形度 Ψ</span>
                  <input type="number" step="0.02" min="0.45" max="1.0" data-shape-param-key="${key}" data-shape-param="sphericity" value="${shape.sphericity}"
                    class="w-full h-7 px-1.5 bg-slate-950 border border-slate-750 rounded text-cyan-300 font-mono" />
                </div>
                <div>
                  <span class="text-slate-400 block mb-0.5" title="长宽比 AR = L/W (1.00~2.60)">长宽比 AR</span>
                  <input type="number" step="0.05" min="1.0" max="2.6" data-shape-param-key="${key}" data-shape-param="aspectRatio" value="${shape.aspectRatio}"
                    class="w-full h-7 px-1.5 bg-slate-950 border border-slate-750 rounded text-amber-300 font-mono" />
                </div>
                <div>
                  <span class="text-slate-400 block mb-0.5" title="棱角指数 AI (0.0光滑 ~ 1.0锐利)">棱角指数</span>
                  <input type="number" step="0.05" min="0.0" max="1.0" data-shape-param-key="${key}" data-shape-param="angularity" value="${shape.angularity}"
                    class="w-full h-7 px-1.5 bg-slate-950 border border-slate-750 rounded text-rose-300 font-mono" />
                </div>
              </div>
            </div>
          </div>
        ` : ''}
      </div>
    `;
  }

  _bindDOMEvents() {
    // 0. 顶部分栏胶囊切换
    this.container.querySelectorAll('[data-mat-tab]').forEach(tabBtn => {
      tabBtn.addEventListener('click', e => {
        const tab = e.currentTarget.dataset.matTab;
        this._activeTab = tab;

        this.container.querySelectorAll('[data-mat-tab]').forEach(b => {
          b.classList.toggle('active', b.dataset.matTab === tab);
        });

        const paneMat = this.container.querySelector('#mat-tab-pane-mat');
        const paneOpt = this.container.querySelector('#mat-tab-pane-opt');
        const paneLiq = this.container.querySelector('#mat-tab-pane-liq');
        const paneSaved = this.container.querySelector('#mat-tab-pane-saved');

        if (paneMat) paneMat.classList.toggle('hidden', tab !== 'mat');
        if (paneOpt) paneOpt.classList.toggle('hidden', tab !== 'opt');
        if (paneLiq) paneLiq.classList.toggle('hidden', tab !== 'liq');
        if (paneSaved) paneSaved.classList.toggle('hidden', tab !== 'saved');
      });
    });

    // 1. 文献基准预设切换
    this.container.querySelectorAll('.btn-preset').forEach(btn => {
      btn.addEventListener('click', e => {
        const presetId = e.currentTarget.dataset.preset;
        this._lastNsgaMsg = '';
        this.store.applyPreset(presetId);
      });
    });

    // 2. MAA 模数 q 滑块
    const qInput = this.container.querySelector('#input-q-modulus');
    if (qInput) {
      qInput.addEventListener('input', e => {
        const val = Number(e.target.value);
        const qVal = this.container.querySelector('#val-q-modulus');
        if (qVal) qVal.textContent = val.toFixed(2);
        this.store.updateQModulus(val);
      });
    }

    // 3. 一键 MAA+DSP 带盒式约束反算
    const btnOpt = this.container.querySelector('#btn-optimize-mix');
    if (btnOpt) {
      btnOpt.addEventListener('click', () => {
        const state = this.store.getState();
        const opt = optimizeMixProportions(state.materials, state.qModulus, state.dMin, state.dMax);
        if (opt && opt.optimizedMasses) {
          this._lastNsgaMsg = `✓ 已完成 MAA(q=${state.qModulus.toFixed(2)}) 盒式约束反算`;
          this.store.updateMultipleMaterialMasses(opt.optimizedMasses);
          this.render();
        }
      });
    }

    // 4. NSGA-II + TOPSIS 多目标逆向寻优按钮
    this.container.querySelectorAll('.btn-nsga').forEach(btn => {
      btn.addEventListener('click', e => {
        const mode = e.currentTarget.dataset.nsgaMode;
        const state = this.store.getState();
        const res = optimizeMultiObjectiveNSGA2(
          state.materials,
          mode,
          state.curingRegime,
          state.compactionRegime,
          state.specimenSize
        );
        if (res && res.bestCandidate) {
          const best = res.bestCandidate;
          const modeLabel = mode === 'os1_performance' ? 'OS1性能导向' : mode === 'os2_sustainable' ? 'OS2低碳导向' : 'OS3防脱空导向';
          this._lastNsgaMsg = `✓ ${modeLabel} TOPSIS寻优: q=${best.qModulus}, w/b=${best.waterBinderRatio}, CI=${best.metrics.ci}`;
          this.store.updateMultipleMaterialMasses(best.masses, {
            qModulus: best.qModulus,
            waterBinderRatio: best.waterBinderRatio,
            pceDosage: best.pceDosage
          });
          this.render();
        }
      });
    });

    // 5. 一键导入 PDF/图片弹窗、骨料筛分/目数入口 & 手动添加自定义颗粒折叠面板
    const btnOpenImport = this.container.querySelector('#btn-open-import-modal');
    if (btnOpenImport && this._importModal) {
      btnOpenImport.addEventListener('click', () => {
        this._importModal.open('file');
      });
    }

    const btnOpenAgg = this.container.querySelector('#btn-open-agg-modal');
    if (btnOpenAgg && this._importModal) {
      btnOpenAgg.addEventListener('click', () => {
        this._importModal.open('sieve');
      });
    }

    const btnToggleAdd = this.container.querySelector('#btn-toggle-add-particle');
    if (btnToggleAdd) {
      btnToggleAdd.addEventListener('click', () => {
        this._showAddModal = !this._showAddModal;
        this.render();
      });
    }

    const selectTpl = this.container.querySelector('#select-custom-template');
    if (selectTpl) {
      selectTpl.addEventListener('change', e => {
        this._selectedTemplateIdx = Number(e.target.value) || 0;
        this.render();
      });
    }

    const selNewMorph = this.container.querySelector('#new-mat-morph');
    if (selNewMorph) {
      selNewMorph.addEventListener('change', e => {
        const m = PARTICLE_MORPHOLOGIES[e.target.value];
        if (!m) return;
        const elSph = this.container.querySelector('#new-mat-sphericity');
        const elAr = this.container.querySelector('#new-mat-aspect');
        const elAng = this.container.querySelector('#new-mat-angularity');
        if (elSph) elSph.value = m.defaults.sphericity;
        if (elAr) elAr.value = m.defaults.aspectRatio;
        if (elAng) elAng.value = m.defaults.angularity;
      });
    }

    const btnCancelAdd = this.container.querySelector('#btn-cancel-add-mat');
    if (btnCancelAdd) {
      btnCancelAdd.addEventListener('click', () => {
        this._showAddModal = false;
        this.render();
      });
    }

    const btnConfirmAdd = this.container.querySelector('#btn-confirm-add-mat');
    if (btnConfirmAdd) {
      btnConfirmAdd.addEventListener('click', () => {
        const tpl = CUSTOM_PARTICLE_TEMPLATES[this._selectedTemplateIdx] || {};
        const name = this.container.querySelector('#new-mat-name')?.value || '自定义颗粒';
        const category = this.container.querySelector('#new-mat-category')?.value || 'powder';
        const density = Number(this.container.querySelector('#new-mat-density')?.value) || 2.65;
        const massKg = Number(this.container.querySelector('#new-mat-mass')?.value) || 80;
        const activityIndex = Number(this.container.querySelector('#new-mat-activity')?.value) || 0;
        const color = this.container.querySelector('#new-mat-color')?.value || '#10b981';
        const d10 = Number(this.container.querySelector('#new-mat-d10')?.value) || 1.0;
        const d50 = Number(this.container.querySelector('#new-mat-d50')?.value) || 5.0;
        const d90 = Number(this.container.querySelector('#new-mat-d90')?.value) || 15.0;
        const isBinder = Boolean(this.container.querySelector('#new-mat-isbinder')?.checked);
        const morph = this.container.querySelector('#new-mat-morph')?.value || tpl.particleShape?.morphology || 'angular';
        const sphericity = Number(this.container.querySelector('#new-mat-sphericity')?.value);
        const aspectRatio = Number(this.container.querySelector('#new-mat-aspect')?.value);
        const angularity = Number(this.container.querySelector('#new-mat-angularity')?.value);

        const created = this.store.addCustomMaterial({
          ...tpl,
          name,
          category,
          density,
          massKg,
          activityIndex,
          color,
          d10,
          d50,
          d90,
          isBinder,
          particleShape: {
            morphology: morph,
            sphericity: Number.isFinite(sphericity) ? sphericity : undefined,
            aspectRatio: Number.isFinite(aspectRatio) ? aspectRatio : undefined,
            angularity: Number.isFinite(angularity) ? angularity : undefined
          }
        });

        this._showAddModal = false;
        if (created && created.id) {
          this._expandedCards.add(created.id);
        }
        this.render();
      });
    }

    // 6. 删除固相颗粒（支持所有常驻与自定义材料）及恢复预设入口
    const btnRestore = this.container.querySelector('#btn-restore-presets');
    if (btnRestore) {
      btnRestore.addEventListener('click', () => {
        this.store.restorePresetMaterials();
      });
    }

    this.container.querySelectorAll('[data-remove-mat]').forEach(btn => {
      btn.addEventListener('click', e => {
        const key = e.currentTarget.dataset.removeMat;
        this._expandedCards.delete(key);
        this.store.removeMaterial(key);
      });
    });

    // 7. 材料质量滑块与数字框双向联动
    this.container.querySelectorAll('[data-mass-slider]').forEach(slider => {
      slider.addEventListener('input', e => {
        const key = e.target.dataset.massSlider;
        const val = Number(e.target.value);
        const inputNum = this.container.querySelector(`[data-mass-key="${key}"]`);
        if (inputNum) inputNum.value = val;
        this.store.updateMaterialMass(key, val);
      });
    });

    this.container.querySelectorAll('[data-mass-key]').forEach(input => {
      input.addEventListener('change', e => {
        const key = e.target.dataset.massKey;
        const val = Number(e.target.value) || 0;
        const slider = this.container.querySelector(`[data-mass-slider="${key}"]`);
        if (slider) slider.value = val;
        this.store.updateMaterialMass(key, val);
      });
    });

    // 8. PSD 折叠展开
    this.container.querySelectorAll('[data-toggle-psd]').forEach(btn => {
      btn.addEventListener('click', e => {
        const key = e.currentTarget.dataset.togglePsd;
        if (this._expandedCards.has(key)) {
          this._expandedCards.delete(key);
        } else {
          this._expandedCards.add(key);
        }
        this.render();
      });
    });

    // 9. PSD 输入参数更改 & 实测曲线切换开关
    this.container.querySelectorAll('[data-toggle-measured-curve]').forEach(chk => {
      chk.addEventListener('change', e => {
        const key = e.target.dataset.toggleMeasuredCurve;
        this.store.toggleMaterialMeasuredCurve(key, Boolean(e.target.checked));
        this.render();
      });
    });

    this.container.querySelectorAll('[data-psd-key]').forEach(input => {
      input.addEventListener('change', e => {
        const key = e.target.dataset.psdKey;
        const param = e.target.dataset.psdParam;
        const val = Number(e.target.value);
        this.store.updateMaterialPsd(key, param, val);
        this.render();
      });
    });

    // 10. 颗粒物理与渲染属性更改
    this.container.querySelectorAll('[data-prop-key]').forEach(input => {
      input.addEventListener('change', e => {
        const key = e.target.dataset.propKey;
        const propName = e.target.dataset.propName;
        const rawVal = e.target.value;
        const val = propName === 'color' ? rawVal : Number(rawVal);
        this.store.updateMaterialProps(key, { [propName]: val });
      });
    });

    // 10b. 颗粒粒形参数更改（形态切换自动联动默认 Ψ/AR/AI，数值微调实时同步）
    this.container.querySelectorAll('[data-shape-morph-key]').forEach(sel => {
      sel.addEventListener('change', e => {
        const key = e.target.dataset.shapeMorphKey;
        this.store.updateMaterialShape(key, { morphology: e.target.value });
        this.render();
      });
    });

    this.container.querySelectorAll('[data-shape-param-key]').forEach(input => {
      input.addEventListener('change', e => {
        const key = e.target.dataset.shapeParamKey;
        const param = e.target.dataset.shapeParam;
        const val = Number(e.target.value);
        this.store.updateMaterialShape(key, { [param]: val });
        this.render();
      });
    });

    // 11. 水胶比 W/B
    const wbInput = this.container.querySelector('#input-wb');
    if (wbInput) {
      wbInput.addEventListener('input', e => {
        const val = Number(e.target.value);
        const valWb = this.container.querySelector('#val-wb');
        if (valWb) valWb.textContent = val.toFixed(3);
        this.store.updateWaterBinderRatio(val);
      });
    }

    // 12. 自定义减水剂添加/删除与全参数调节
    const btnToggleAdm = this.container.querySelector('#btn-toggle-add-adm');
    if (btnToggleAdm) {
      btnToggleAdm.addEventListener('click', () => {
        this._showAddAdmixture = !this._showAddAdmixture;
        this.render();
      });
    }
    const selAdmTpl = this.container.querySelector('#select-adm-template');
    if (selAdmTpl) {
      selAdmTpl.addEventListener('change', e => {
        this._selectedAdmTplIdx = Number(e.target.value) || 0;
        this.render();
      });
    }
    const btnCancelAdm = this.container.querySelector('#btn-cancel-add-adm');
    if (btnCancelAdm) {
      btnCancelAdm.addEventListener('click', () => {
        this._showAddAdmixture = false;
        this.render();
      });
    }
    const btnConfirmAdm = this.container.querySelector('#btn-confirm-add-adm');
    if (btnConfirmAdm) {
      btnConfirmAdm.addEventListener('click', () => {
        const tpl = CUSTOM_ADMIXTURE_TEMPLATES[this._selectedAdmTplIdx] || {};
        this.store.addCustomAdmixture({
          ...tpl,
          name: this.container.querySelector('#new-adm-name')?.value || tpl.name || '自定义减水剂',
          dosagePercent: Number(this.container.querySelector('#new-adm-dosage')?.value ?? tpl.dosagePercent ?? 0.6),
          solidContent: Number(this.container.querySelector('#new-adm-solid')?.value ?? tpl.solidContent ?? 40),
          waterReductionRate: Number(this.container.querySelector('#new-adm-wr')?.value ?? tpl.waterReductionRate ?? 35),
          density: Number(this.container.querySelector('#new-adm-density')?.value ?? tpl.density ?? 1.08),
          costPerKg: Number(this.container.querySelector('#new-adm-cost')?.value ?? tpl.costPerKg ?? 9.0)
        });
        this._showAddAdmixture = false;
        this.render();
      });
    }

    this.container.querySelectorAll('[data-remove-adm]').forEach(btn => {
      btn.addEventListener('click', e => {
        this.store.removeAdmixture(e.currentTarget.dataset.removeAdm);
      });
    });

    this.container.querySelectorAll('[data-adm-name-key]').forEach(input => {
      input.addEventListener('change', e => {
        this.store.updateAdmixtureProps(e.target.dataset.admNameKey, { name: e.target.value });
      });
    });

    this.container.querySelectorAll('[data-adm-dosage-slider]').forEach(slider => {
      slider.addEventListener('input', e => {
        const key = e.target.dataset.admDosageSlider;
        const val = Number(e.target.value);
        const valEl = this.container.querySelector(`[data-adm-dosage-val="${key}"]`);
        const numEl = this.container.querySelector(`[data-adm-param-key="${key}"][data-adm-param="dosagePercent"]`);
        if (valEl) valEl.textContent = `${val.toFixed(1)}%`;
        if (numEl) numEl.value = val;
        this.store.updateAdmixtureProps(key, { dosagePercent: val });
      });
    });

    this.container.querySelectorAll('[data-adm-ea-slider]').forEach(slider => {
      slider.addEventListener('input', e => {
        const key = e.target.dataset.admEaSlider;
        const val = Number(e.target.value);
        const el = this.container.querySelector(`[data-adm-ea-val="${key}"]`);
        if (el) el.textContent = `${val.toFixed(1)}%`;
        this.store.updateAdmixtureProps(key, { eaPercent: val });
      });
    });

    this.container.querySelectorAll('[data-adm-sra-slider]').forEach(slider => {
      slider.addEventListener('input', e => {
        const key = e.target.dataset.admSraSlider;
        const val = Number(e.target.value);
        const el = this.container.querySelector(`[data-adm-sra-val="${key}"]`);
        if (el) el.textContent = `${val.toFixed(1)}%`;
        this.store.updateAdmixtureProps(key, { sraPercent: val });
      });
    });

    this.container.querySelectorAll('[data-adm-param-key]').forEach(input => {
      input.addEventListener('change', e => {
        const key = e.target.dataset.admParamKey;
        const param = e.target.dataset.admParam;
        const val = Number(e.target.value);
        this.store.updateAdmixtureProps(key, { [param]: val });
      });
    });

    // 13. 自定义钢纤维添加/删除与全参数调节
    const btnToggleFib = this.container.querySelector('#btn-toggle-add-fiber');
    if (btnToggleFib) {
      btnToggleFib.addEventListener('click', () => {
        this._showAddFiber = !this._showAddFiber;
        this.render();
      });
    }
    const selFibTpl = this.container.querySelector('#select-fiber-template');
    if (selFibTpl) {
      selFibTpl.addEventListener('change', e => {
        this._selectedFiberTplIdx = Number(e.target.value) || 0;
        this.render();
      });
    }
    const btnCancelFib = this.container.querySelector('#btn-cancel-add-fiber');
    if (btnCancelFib) {
      btnCancelFib.addEventListener('click', () => {
        this._showAddFiber = false;
        this.render();
      });
    }
    const btnConfirmFib = this.container.querySelector('#btn-confirm-add-fiber');
    if (btnConfirmFib) {
      btnConfirmFib.addEventListener('click', () => {
        const tpl = CUSTOM_FIBER_TEMPLATES[this._selectedFiberTplIdx] || {};
        this.store.addCustomFiber({
          ...tpl,
          name: this.container.querySelector('#new-fiber-name')?.value || tpl.name || '自定义钢纤维',
          shape: this.container.querySelector('#new-fiber-shape')?.value || tpl.shape || 'hooked',
          volumeFraction: Number(this.container.querySelector('#new-fiber-vol')?.value ?? tpl.volumeFraction ?? 0.5),
          length: Number(this.container.querySelector('#new-fiber-len')?.value ?? tpl.length ?? 16),
          diameter: Number(this.container.querySelector('#new-fiber-dia')?.value ?? tpl.diameter ?? 0.22),
          density: Number(this.container.querySelector('#new-fiber-density')?.value ?? tpl.density ?? 7.85),
          costPerKg: Number(this.container.querySelector('#new-fiber-cost')?.value ?? tpl.costPerKg ?? 12.0),
          color: this.container.querySelector('#new-fiber-color')?.value || tpl.color || '#f59e0b'
        });
        this._showAddFiber = false;
        this.render();
      });
    }

    this.container.querySelectorAll('[data-remove-fiber]').forEach(btn => {
      btn.addEventListener('click', e => {
        this.store.removeFiber(e.currentTarget.dataset.removeFiber);
      });
    });

    this.container.querySelectorAll('[data-fiber-name-key]').forEach(input => {
      input.addEventListener('change', e => {
        this.store.updateFiberProps(e.target.dataset.fiberNameKey, { name: e.target.value });
      });
    });

    this.container.querySelectorAll('[data-fiber-vol-slider]').forEach(slider => {
      slider.addEventListener('input', e => {
        const key = e.target.dataset.fiberVolSlider;
        const val = Number(e.target.value);
        const valEl = this.container.querySelector(`[data-fiber-vol-val="${key}"]`);
        const numEl = this.container.querySelector(`[data-fiber-param-key="${key}"][data-fiber-param="volumeFraction"]`);
        if (valEl) valEl.textContent = `${val.toFixed(1)}%`;
        if (numEl) numEl.value = val;
        this.store.updateFiberProps(key, { volumeFraction: val });
      });
    });

    this.container.querySelectorAll('.btn-fibertype').forEach(btn => {
      btn.addEventListener('click', e => {
        const key = e.currentTarget.dataset.fiberShapeKey || 'fiber';
        const shape = e.currentTarget.dataset.fibertype;
        this.store.updateFiberProps(key, { shape });
        this.render();
      });
    });

    this.container.querySelectorAll('[data-fiber-param-key]').forEach(input => {
      input.addEventListener('change', e => {
        const key = e.target.dataset.fiberParamKey;
        const param = e.target.dataset.fiberParam;
        const val = param === 'color' ? e.target.value : Number(e.target.value);
        this.store.updateFiberProps(key, { [param]: val });
      });
    });

    // 14. 本地配合比保存、加载与删除
    const btnSaveMix = this.container.querySelector('#btn-save-current-mix');
    if (btnSaveMix) {
      btnSaveMix.addEventListener('click', () => {
        const nameInput = this.container.querySelector('#input-save-mix-name');
        const noteInput = this.container.querySelector('#input-save-mix-note');
        const saved = this.store.saveCurrentMix(nameInput?.value || '', noteInput?.value || '');
        if (saved) {
          this._saveToastMsg = `✓ 已保存「${saved.name}」`;
          this.render();
        }
      });
    }

    this.container.querySelectorAll('[data-load-mix]').forEach(btn => {
      btn.addEventListener('click', e => {
        const id = e.currentTarget.dataset.loadMix;
        const ok = this.store.loadSavedMix(id);
        if (ok) {
          this._saveToastMsg = '✓ 已加载该配合比全部参数';
          this.render();
        }
      });
    });

    this.container.querySelectorAll('[data-delete-mix]').forEach(btn => {
      btn.addEventListener('click', e => {
        const id = e.currentTarget.dataset.deleteMix;
        this.store.deleteSavedMix(id);
      });
    });

    const btnExportSavedMd = this.container.querySelector('#btn-export-saved-md');
    if (btnExportSavedMd) {
      btnExportSavedMd.addEventListener('click', () => {
        if (this._mdModal) this._mdModal.open('compare');
      });
    }

    this.container.querySelectorAll('[data-export-mix-md]').forEach(btn => {
      btn.addEventListener('click', e => {
        const id = e.currentTarget.dataset.exportMixMd;
        if (this._mdModal) this._mdModal.open('saved', id);
      });
    });
  }

  syncInputsFromState() {
    const state = this.store.getState();
    const { materials, waterBinderRatio } = state;

    for (const [key, mat] of Object.entries(materials)) {
      const numInput = this.container.querySelector(`[data-mass-key="${key}"]`);
      const slider = this.container.querySelector(`[data-mass-slider="${key}"]`);
      if (numInput) {
        if (mat.massKg > Number(numInput.max || 1200)) {
          numInput.max = Math.ceil(mat.massKg / 100) * 100;
        }
        if (document.activeElement !== numInput) numInput.value = mat.massKg;
      }
      if (slider) {
        if (mat.massKg > Number(slider.max || 1200)) {
          slider.max = Math.ceil(mat.massKg / 100) * 100;
        }
        if (document.activeElement !== slider) slider.value = mat.massKg;
      }

      if (mat && mat.category === 'admixture' && mat.admixtureProps) {
        const ap = mat.admixtureProps;
        const dVal = this.container.querySelector(`[data-adm-dosage-val="${key}"]`);
        const mVal = this.container.querySelector(`[data-adm-mass-val="${key}"]`);
        const dSlider = this.container.querySelector(`[data-adm-dosage-slider="${key}"]`);
        const dNum = this.container.querySelector(`[data-adm-param-key="${key}"][data-adm-param="dosagePercent"]`);
        if (dVal) dVal.textContent = `${(ap.dosagePercent || 0).toFixed(1)}%`;
        if (mVal) mVal.textContent = mat.massKg;
        if (dSlider && document.activeElement !== dSlider) dSlider.value = ap.dosagePercent || 0;
        if (dNum && document.activeElement !== dNum) dNum.value = ap.dosagePercent || 0;
      }

      if (mat && mat.category === 'fiber' && mat.fiberProps) {
        const fp = mat.fiberProps;
        const vVal = this.container.querySelector(`[data-fiber-vol-val="${key}"]`);
        const mVal = this.container.querySelector(`[data-fiber-mass-val="${key}"]`);
        const cVal = this.container.querySelector(`[data-fiber-chi-val="${key}"]`);
        const vSlider = this.container.querySelector(`[data-fiber-vol-slider="${key}"]`);
        const vNum = this.container.querySelector(`[data-fiber-param-key="${key}"][data-fiber-param="volumeFraction"]`);
        if (vVal) vVal.textContent = `${(fp.volumeFraction || 0).toFixed(1)}%`;
        if (mVal) mVal.textContent = mat.massKg;
        if (cVal) cVal.textContent = ((fp.volumeFraction / 100) * (fp.length / Math.max(0.08, fp.diameter))).toFixed(2);
        if (vSlider && document.activeElement !== vSlider) vSlider.value = fp.volumeFraction || 0;
        if (vNum && document.activeElement !== vNum) vNum.value = fp.volumeFraction || 0;
      }
    }

    const valWb = this.container.querySelector('#val-wb');
    const valWaterMass = this.container.querySelector('#val-water-mass');
    if (valWb) valWb.textContent = waterBinderRatio.toFixed(3);
    if (valWaterMass) valWaterMass.textContent = materials.water.massKg;

    const valFiberChi = this.container.querySelector('#val-fiber-chi');
    if (valFiberChi) {
      valFiberChi.textContent = aggregateFiberProps(materials).fiberFactorChi.toFixed(2);
    }
  }

  /**
   * 渲染并更新左栏底部常驻“绝对体积法 1m³ 实时校验与配合比修正”停靠栏
   */
  updateAbsVolFooter(result) {
    if (!this._absVolFooter || !result?.volumeBalance) return;
    const vb = result.volumeBalance;
    const isUnder = vb.status === 'under';
    const isOver = vb.status === 'over';
    const fillPct = Math.min(100, Math.max(2, (vb.totalVolumeL / 1000) * 100));

    const statusColor = isUnder
      ? 'text-amber-300'
      : isOver
        ? 'text-cyan-300'
        : 'text-emerald-400';
    const barColor = isUnder
      ? 'background: linear-gradient(90deg, #f59e0b, #fbbf24);'
      : isOver
        ? 'background: linear-gradient(90deg, #06b6d4, #3b82f6);'
        : 'background: linear-gradient(90deg, #10b981, #34d399);';

    const deltaStr = vb.deltaVolumeL >= 0 ? `+${vb.deltaVolumeL.toFixed(1)}` : `${vb.deltaVolumeL.toFixed(1)}`;
    const btnClass = isUnder
      ? 'abs-vol-btn-under'
      : isOver
        ? 'abs-vol-btn-over'
        : 'abs-vol-btn-balanced';
    const btnLabel = isUnder
      ? `⚖️ 配合比修正：按绝对体积法补齐至 1 m³ (×${vb.scaleFactorK.toFixed(3)})`
      : isOver
        ? `⚖️ 配合比修正：按绝对体积法归一至 1 m³ (×${vb.scaleFactorK.toFixed(3)})`
        : `✓ 已闭合 1.000 m³ 绝对体积 (${vb.totalVolumeL.toFixed(1)} L)`;

    this._absVolFooter.innerHTML = `
      <div class="space-y-2 text-xs">
        <div class="flex items-center justify-between gap-2">
          <span class="font-bold text-slate-200 flex items-center gap-1.5">
            <span class="w-2 h-2 rounded-full ${isUnder ? 'bg-amber-400 animate-pulse' : isOver ? 'bg-cyan-400' : 'bg-emerald-400'}"></span>
            <span>绝对体积法校验 (1 m³)</span>
          </span>
          <span class="font-mono font-bold ${statusColor}">
            ${vb.totalVolumeM3.toFixed(3)} m³ (${vb.totalVolumeL.toFixed(1)} L)
          </span>
        </div>

        <div class="abs-vol-progress-track" title="当前总绝对体积占 1000 L 比例">
          <div class="abs-vol-progress-fill" style="width: ${fillPct}%; ${barColor}"></div>
        </div>

        <div class="flex items-center justify-between text-[11px] text-slate-400 font-mono">
          <span>固:${vb.solidVolumeL}L · 水/剂:${(vb.waterVolumeL + vb.admixtureVolumeL).toFixed(1)}L · 纤:${vb.fiberVolumeL}L · 气:${vb.airVolumeL}L</span>
          <span class="${statusColor} font-bold">${deltaStr} L</span>
        </div>

        <button id="btn-abs-vol-correct" class="w-full h-9 px-3 rounded-lg text-xs transition cursor-pointer flex items-center justify-center gap-1.5 ${btnClass}">
          ${btnLabel}
        </button>

        ${this._absVolToastMsg ? `
          <div class="text-[11px] text-emerald-300 bg-emerald-950/60 border border-emerald-800/80 rounded-md px-2 py-1 font-mono text-center">
            ${this._absVolToastMsg}
          </div>
        ` : ''}
      </div>
    `;

    const btnCorrect = this._absVolFooter.querySelector('#btn-abs-vol-correct');
    if (btnCorrect) {
      btnCorrect.addEventListener('click', () => {
        const corr = this.store.correctMixByAbsoluteVolume();
        if (corr) {
          this._absVolToastMsg = `✓ 已按绝对体积修正：${corr.beforeVolumeL.toFixed(1)} L → ${corr.afterVolumeL.toFixed(1)} L (×${corr.scaleFactorK.toFixed(3)})`;
          if (this._absVolToastTimer) clearTimeout(this._absVolToastTimer);
          this._absVolToastTimer = setTimeout(() => {
            this._absVolToastMsg = '';
            const latestRes = this.store.getState().analysisResult;
            if (latestRes) this.updateAbsVolFooter(latestRes);
          }, 4000);
          const latestRes = this.store.getState().analysisResult;
          if (latestRes) this.updateAbsVolFooter(latestRes);
        }
      });
    }
  }
}
