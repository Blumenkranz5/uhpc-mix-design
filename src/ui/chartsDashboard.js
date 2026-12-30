/**
 * M6: 级配拟合曲线、双核堆积流变、四大非线性陷阱诊断与多维力学看板 (v3.0 - 抽屉式分栏极简版)
 * 采用 3 分段抽屉胶囊控制：
 * 1. 综合力学与指标 (4大核心堆积流变指标、28d强度与多维力学、五维强度贡献拆解、四大工程边界预警)
 * 2. 连续级配曲线 (高精对数坐标 Canvas 图表 0.02 μm ~ 10 mm，交互十字准星探针)
 * 3. 单方配比与碳本 (1m³ 单方配合比、体积分数堆叠条、隐含碳与成本清单、CSV/JSON/Markdown导出)
 */

import { CURING_REGIMES, COMPACTION_REGIMES, SPECIMEN_SIZES } from '../core/constants.js';
import { MixMarkdownModal } from './mixMarkdownModal.js';

export class ChartsDashboard {
  constructor(containerElement, store) {
    this.container = containerElement;
    this.store = store;

    this.canvas = null;
    this.ctx = null;
    this.canvasWidth = 0;
    this.canvasHeight = 0;
    this._activeTab = 'perf'; // 'perf' | 'grad' | 'mix'
    this._mdModal = typeof document !== 'undefined' ? new MixMarkdownModal(this.store) : null;

    this.render();
    this._bindStoreEvents();
    this._initCanvas();
  }

  _bindStoreEvents() {
    this.store.subscribe('analysis:ready', result => {
      this.updateVolumeWarning(result);
      this.updateMetrics(result);
      this.updateStrengthPanel(result);
      this.updateWarningsPanel(result);
      this.drawGradationChart(result);
      this.updateMixTable(result);
    });
  }

  render() {
    const state = this.store.getState();
    const currentRegime = state.curingRegime || 'standard_28d';
    const currentCompaction = state.compactionRegime || 'self_compacting';
    const currentSpecimen = state.specimenSize || 'cube_100';

    this.container.innerHTML = `
      <div class="space-y-3 text-slate-200">
        <!-- 顶部 3 段式分栏胶囊导航 -->
        <div class="flex items-center gap-1.5 p-1 bg-slate-900/90 rounded-xl border border-slate-750 text-xs">
          <button data-chart-tab="perf" class="tab-pill flex-1 py-1.5 px-2 rounded-lg font-semibold text-center cursor-pointer transition ${this._activeTab === 'perf' ? 'active' : ''}">
            综合力学与指标
          </button>
          <button data-chart-tab="grad" class="tab-pill flex-1 py-1.5 px-2 rounded-lg font-semibold text-center cursor-pointer transition ${this._activeTab === 'grad' ? 'active' : ''}">
            连续级配曲线
          </button>
          <button data-chart-tab="mix" class="tab-pill flex-1 py-1.5 px-2 rounded-lg font-semibold text-center cursor-pointer transition ${this._activeTab === 'mix' ? 'active' : ''}">
            单方配比与碳本
          </button>
        </div>

        <!-- 绝对体积法 1 m³ 未闭合偏低提醒横幅（全右栏常驻提醒） -->
        <div id="abs-vol-warning-banner" class="hidden"></div>

        <!-- 窗格 1：综合力学与工程指标 -->
        <div id="chart-tab-pane-perf" class="space-y-3 ${this._activeTab === 'perf' ? '' : 'hidden'}">
          <!-- 核心堆积与双膜厚流变指标看板 (2行2列 4宫格) -->
          <div class="grid grid-cols-2 gap-3">
            <!-- 固相密实度 Φ (CPM + MAA) -->
            <div data-perf-card class="bg-slate-900/80 p-3.5 rounded-xl border border-slate-750 space-y-2 relative overflow-hidden min-h-[108px]">
              <div class="flex justify-between items-center gap-2 text-xs text-slate-400">
                <span class="font-medium flex items-center gap-1">实际密实度 (Φ)<span data-uncorrected-badge class="uncorrected-pill hidden">未修正</span></span>
                <span id="badge-cpm-k" class="text-xs px-1.5 py-0.2 rounded bg-cyan-950 text-cyan-400 border border-cyan-800 font-mono">K=6.55</span>
              </div>
              <div id="metric-packing-density" class="text-2xl font-bold font-mono text-cyan-400">0.000</div>
              <div class="text-xs text-slate-400 flex justify-between">
                <span>虚拟γ: <strong id="metric-virtual-gamma" class="text-slate-300 font-mono">0.00</strong></span>
                <span>孔隙: <strong id="metric-void-ratio" class="text-slate-300 font-mono">0%</strong></span>
              </div>
              <div class="w-full h-1.5 bg-slate-800 rounded-full mt-1 overflow-hidden">
                <div id="bar-packing-density" class="h-full bg-gradient-to-r from-cyan-500 to-emerald-400" style="width: 0%"></div>
              </div>
            </div>

            <!-- MAA 拟合优度 R² -->
            <div class="bg-slate-900/80 p-3.5 rounded-xl border border-slate-750 space-y-2 relative overflow-hidden min-h-[108px]">
              <div class="flex justify-between items-center gap-2 text-xs text-slate-400">
                <span class="font-medium">MAA拟合度 (R²)</span>
                <span id="badge-r2-quality" class="text-xs px-1.5 py-0.2 rounded bg-emerald-950 text-emerald-400 border border-emerald-800 font-medium">优异</span>
              </div>
              <div id="metric-r-squared" class="text-2xl font-bold font-mono text-emerald-400">0.0000</div>
              <div class="text-xs text-slate-400 flex justify-between">
                <span>残差平方和 RSS:</span>
                <strong id="metric-rss" class="text-slate-300 font-mono">0.0</strong>
              </div>
              <div class="w-full h-1.5 bg-slate-800 rounded-full mt-1 overflow-hidden">
                <div id="bar-r-squared" class="h-full bg-emerald-500" style="width: 0%"></div>
              </div>
            </div>

            <!-- 双膜厚理论: WFT & PFT -->
            <div class="bg-slate-900/80 p-3.5 rounded-xl border border-slate-750 space-y-2 relative overflow-hidden min-h-[108px]">
              <div class="flex justify-between items-center gap-2 text-xs text-slate-400">
                <span class="font-medium">水膜厚 (WFT)</span>
                <span class="text-xs text-blue-400 font-mono" title="Kwan & Li 黄金窗口: WFT=0.058~0.070μm, PFT=220~280μm">双膜厚</span>
              </div>
              <div id="metric-wft" class="text-2xl font-bold font-mono text-blue-400">0.000 <span class="text-xs font-normal">μm</span></div>
              <div class="text-xs text-slate-400 flex justify-between">
                <span>浆体膜PFT:</span>
                <strong id="metric-pft" class="text-slate-300 font-mono">245 μm</strong>
              </div>
              <div class="w-full h-1.5 bg-slate-800 rounded-full mt-1 overflow-hidden">
                <div id="bar-wft" class="h-full bg-blue-500" style="width: 0%"></div>
              </div>
            </div>

            <!-- 扩展度与 Bingham 屈服应力 τ₀ -->
            <div data-perf-card class="bg-slate-900/80 p-3.5 rounded-xl border border-slate-750 space-y-2 relative overflow-hidden min-h-[108px]">
              <div class="flex justify-between items-center gap-2 text-xs text-slate-400">
                <span class="font-medium flex items-center gap-1">扩展度 (Flow)<span data-uncorrected-badge class="uncorrected-pill hidden">未修正</span></span>
                <span id="badge-flow-rating" class="text-xs px-1.5 py-0.2 rounded bg-amber-950 text-amber-300 border border-amber-800 font-medium">自密实</span>
              </div>
              <div id="metric-flow" class="text-xl font-bold font-mono text-amber-400 whitespace-nowrap">0~0 <span class="text-xs font-normal">mm</span></div>
              <div class="text-xs text-slate-400 flex justify-between">
                <span>τ₀: <strong id="metric-tau0" class="text-slate-300 font-mono">0Pa</strong></span>
                <span>χ<sub>f</sub>: <strong id="metric-chif" class="text-slate-300 font-mono">1.30</strong></span>
              </div>
              <div class="w-full h-1.5 bg-slate-800 rounded-full mt-1 overflow-hidden">
                <div id="bar-flow" class="h-full bg-amber-500" style="width: 0%"></div>
              </div>
            </div>
          </div>

          <!-- UHPC 多维力学、自收缩与熟料强度指标 CI 预测看板 -->
          <div class="bg-slate-900/90 p-3.5 rounded-xl border border-amber-500/30 space-y-3 shadow-lg">
            <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
              <div class="flex items-center gap-2">
                <span class="w-2.5 h-2.5 rounded-full bg-amber-400 animate-pulse"></span>
                <span class="text-sm font-bold text-white">多尺度力学 · 自收缩 · 低碳 CI 引擎</span>
                <span id="badge-strength-grade" class="text-xs px-2 py-0.5 rounded bg-amber-950 text-amber-300 border border-amber-800 font-mono font-bold">
                  UHPC-150
                </span>
              </div>

              <!-- 养护制度切换胶囊 -->
              <div class="flex items-center gap-1 bg-slate-950 p-1 rounded-lg border border-slate-800">
                ${Object.values(CURING_REGIMES).map(reg => `
                  <button data-curing-regime="${reg.id}" class="btn-curing px-2 py-1 text-xs rounded-md transition cursor-pointer ${
                    reg.id === currentRegime
                      ? 'bg-amber-500 text-slate-950 font-bold'
                      : 'text-slate-400 hover:text-slate-200'
                  }" title="${reg.desc}">
                    ${reg.shortName}
                  </button>
                `).join('')}
              </div>
            </div>

            <!-- 压实工艺与试件尺寸选择行 -->
            <div class="flex items-center justify-between gap-3 text-xs bg-slate-950/80 px-3 py-1.5 rounded-lg border border-slate-800">
              <div class="flex items-center gap-2">
                <span class="text-slate-400">压实工艺 (CPM):</span>
                <select id="select-compaction-regime" class="bg-slate-900 border border-slate-700 rounded-md px-2 py-0.5 text-cyan-300 outline-none font-mono text-xs">
                  ${Object.values(COMPACTION_REGIMES).map(c => `
                    <option value="${c.id}" ${c.id === currentCompaction ? 'selected' : ''}>${c.shortName}</option>
                  `).join('')}
                </select>
              </div>
              <div class="flex items-center gap-2">
                <span class="text-slate-400">试件换算 (k<sub>sz</sub>):</span>
                <select id="select-specimen-size" class="bg-slate-900 border border-slate-700 rounded-md px-2 py-0.5 text-amber-300 outline-none font-mono text-xs">
                  ${Object.values(SPECIMEN_SIZES).map(s => `
                    <option value="${s.id}" ${s.id === currentSpecimen ? 'selected' : ''}>${s.shortName} (×${s.k_sz})</option>
                  `).join('')}
                </select>
              </div>
            </div>

            <!-- 核心力学指标 3 宫格 -->
            <div class="grid grid-cols-3 gap-2.5 pt-1">
              <!-- 28d 抗压强度 -->
              <div data-perf-card class="bg-slate-950/80 p-3 rounded-xl border border-slate-800 space-y-1">
                <div class="text-xs text-slate-400 flex justify-between items-center gap-1">
                  <span class="flex items-center gap-1">28d抗压<span data-uncorrected-badge class="uncorrected-pill hidden">偏低</span></span>
                  <span id="metric-air-pct" class="text-xs text-cyan-400 font-mono" title="新拌裹挟含气量 (理想≤1.0%)">含气0.6%</span>
                </div>
                <div class="flex items-baseline gap-1 mt-1">
                  <span id="metric-compressive-strength" class="text-2xl font-bold font-mono text-amber-400">150.0</span>
                  <span class="text-xs text-amber-300 font-mono font-bold">MPa</span>
                </div>
                <div id="metric-strength-ci" class="text-[11px] text-slate-400 font-mono whitespace-nowrap">[143 ~ 157 MPa]</div>
                <div class="text-[11px] text-slate-400 font-mono flex items-center justify-between border-t border-slate-800/80 pt-1 mt-1" title="基于 180 组文献基准训练的机器学习代理模型预测">
                  <span class="text-slate-500">AI代理:</span>
                  <span id="metric-comp-ml" class="text-cyan-400 font-bold">-- MPa</span>
                </div>
              </div>

              <!-- 抗折与单轴直接抗拉 -->
              <div data-perf-card class="bg-slate-950/80 p-3 rounded-xl border border-slate-800 space-y-1">
                <div class="text-xs text-slate-400 flex justify-between items-center gap-1">
                  <span class="flex items-center gap-1">抗折/抗拉<span data-uncorrected-badge class="uncorrected-pill hidden">偏低</span></span>
                  <span id="badge-sh-uhpc" class="text-xs px-1.5 rounded bg-emerald-950 text-emerald-400 border border-emerald-800">应变硬化</span>
                </div>
                <div class="flex items-baseline gap-1.5 mt-1">
                  <span id="metric-flexural-strength" class="text-xl font-bold font-mono text-cyan-300">28.5</span>
                  <span class="text-xs text-slate-500">/</span>
                  <span id="metric-tensile-strength" class="text-lg font-bold font-mono text-emerald-300">9.2</span>
                  <span class="text-xs text-slate-400 font-mono">MPa</span>
                </div>
                <div class="text-xs text-slate-400 font-mono">弹模 E<sub>c</sub>: <strong id="metric-elastic-modulus" class="text-slate-200">52.4 GPa</strong></div>
              </div>

              <!-- 90d 自收缩与熟料强度指标 CI -->
              <div data-perf-card class="bg-slate-950/80 p-3 rounded-xl border border-slate-800 space-y-1">
                <div class="text-xs text-slate-400 flex justify-between items-center gap-1">
                  <span class="flex items-center gap-1">熟料 CI<span data-uncorrected-badge class="uncorrected-pill hidden">失真</span></span>
                  <span id="badge-ci-eco" class="text-xs px-1.5 rounded bg-emerald-950 text-emerald-400 border border-emerald-800">低碳</span>
                </div>
                <div class="flex items-baseline gap-1 mt-1">
                  <span id="metric-clinker-ci" class="text-xl font-bold font-mono text-emerald-400">3.85</span>
                  <span class="text-xs text-slate-400 font-mono">kg/(m³·MPa)</span>
                </div>
                <div class="text-xs text-slate-400 font-mono">
                  90d自收缩: <strong id="metric-shrinkage-90d" class="text-amber-300">320 με</strong>
                </div>
              </div>
            </div>

            <!-- 五维强度贡献形成机理拆解堆叠条 -->
            <div class="space-y-1.5 pt-1">
              <div class="w-full h-2.5 rounded-full bg-slate-950 border border-slate-800 overflow-hidden flex" id="strength-breakdown-bar"></div>
              <div class="flex flex-wrap items-center justify-between gap-x-2.5 gap-y-1 text-xs text-slate-400 font-mono pt-1">
                <div class="flex items-center gap-1.5 truncate">
                  <span class="w-2 h-2 rounded-full bg-cyan-500 flex-shrink-0"></span>
                  <span>基质:<strong id="val-str-matrix" class="text-slate-200 ml-0.5">0</strong></span>
                </div>
                <div class="flex items-center gap-1.5 truncate">
                  <span class="w-2 h-2 rounded-full bg-emerald-500 flex-shrink-0"></span>
                  <span>堆积:<strong id="val-str-pack" class="text-emerald-300 ml-0.5">+0</strong></span>
                </div>
                <div class="flex items-center gap-1.5 truncate">
                  <span class="w-2 h-2 rounded-full bg-blue-400 flex-shrink-0"></span>
                  <span>骨料:<strong id="val-str-ca" class="text-blue-300 ml-0.5">+0</strong></span>
                </div>
                <div class="flex items-center gap-1.5 truncate">
                  <span class="w-2 h-2 rounded-full bg-amber-500 flex-shrink-0"></span>
                  <span>纤维:<strong id="val-str-fiber" class="text-amber-300 ml-0.5">+0</strong></span>
                </div>
                <div class="flex items-center gap-1.5 truncate">
                  <span class="w-2 h-2 rounded-full bg-purple-300 flex-shrink-0"></span>
                  <span>养护:<strong id="val-str-curing" class="text-purple-300 ml-0.5">+0</strong></span>
                </div>
              </div>
            </div>

            <!-- 四大工程边界约束与非线性陷阱实时诊断栏 -->
            <div id="engineering-warnings-container" class="space-y-1.5 pt-1"></div>
          </div>
        </div>

        <!-- 窗格 2：跨尺度连续颗粒级配对数曲线 -->
        <div id="chart-tab-pane-grad" class="space-y-3 ${this._activeTab === 'grad' ? '' : 'hidden'}">
          <div class="bg-slate-900/90 p-3.5 rounded-xl border border-slate-750 space-y-2.5">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800 pb-2">
              <div class="flex items-center gap-2">
                <span class="text-sm font-bold text-slate-100">跨尺度连续颗粒级配曲线 (对数坐标)</span>
                <span id="label-d-range" class="text-xs text-slate-400 font-mono">0.02 μm ~ 10 mm</span>
              </div>
              <div class="flex items-center gap-4 text-xs font-medium">
                <span class="flex items-center gap-1.5">
                  <span class="w-3.5 h-0.5 border-t-2 border-dashed border-cyan-400"></span>
                  <span class="text-cyan-300">MAA 目标曲线</span>
                </span>
                <span class="flex items-center gap-1.5">
                  <span class="w-3.5 h-0.5 bg-emerald-400"></span>
                  <span class="text-emerald-300">实际合成级配</span>
                </span>
              </div>
            </div>

            <!-- 高度扩展至 340px 的全景级配 Canvas 图表 -->
            <div class="relative w-full h-[340px] bg-slate-950 rounded-xl border border-slate-800 overflow-hidden" id="canvas-wrapper">
              <canvas id="gradation-chart-canvas" class="w-full h-full block cursor-crosshair"></canvas>
              <div id="chart-tooltip" class="absolute pointer-events-none hidden bg-slate-900/95 border border-cyan-500/50 p-2.5 rounded-lg shadow-xl text-xs font-mono z-20 space-y-1"></div>
            </div>

            <div class="text-xs text-slate-400 flex items-center justify-between px-1">
              <span>对数横坐标：颗粒等效粒径 (0.02 μm 至 10,000 μm)</span>
              <span>纵坐标：累计筛下体积分数 (0% ~ 100%)</span>
            </div>
          </div>
        </div>

        <!-- 窗格 3：单方配合比与碳排成本核算 -->
        <div id="chart-tab-pane-mix" class="space-y-3 ${this._activeTab === 'mix' ? '' : 'hidden'}">
          <div class="bg-slate-900/90 p-3.5 rounded-xl border border-slate-750 space-y-3">
            <div class="flex items-center justify-between flex-wrap gap-2">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="text-sm font-bold text-slate-100">1 m³ UHPC 单方配比与碳本核算</span>
                <span class="text-xs text-slate-300 font-mono bg-slate-950 px-2 py-0.5 rounded border border-slate-800">
                  容重: <strong id="val-total-mass" class="text-cyan-300 font-bold">0</strong> kg/m³
                </span>
                <span id="val-mix-abs-vol" class="text-xs font-mono bg-slate-950 px-2 py-0.5 rounded border border-slate-800 text-emerald-400">
                  绝对体积: 1000.0 L
                </span>
              </div>
              <div class="flex items-center gap-2">
                <button id="btn-export-md" class="btn-export-md" title="直观表格预览并导出 Markdown 格式配合比（自动隐藏掺量为 0 的材料）">
                  <span>导出 MD</span>
                </button>
                <button id="btn-export-csv" class="h-7 px-3 text-xs rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 hover:text-white transition flex items-center gap-1 cursor-pointer font-semibold">
                  <span>导出 CSV</span>
                </button>
                <button id="btn-export-json" class="h-7 px-3 text-xs rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 hover:text-white transition flex items-center gap-1 cursor-pointer font-semibold">
                  <span>导出 JSON</span>
                </button>
              </div>
            </div>

            <!-- 汇总统计 2 宫格 -->
            <div class="grid grid-cols-2 gap-3">
              <div class="bg-slate-950/80 p-2.5 rounded-lg border border-slate-800 flex items-center justify-between text-xs">
                <span class="text-slate-400">隐含碳排放清单:</span>
                <span class="text-sm font-mono text-emerald-400 font-bold"><strong id="val-total-carbon">0</strong> kgCO₂/m³</span>
              </div>
              <div class="bg-slate-950/80 p-2.5 rounded-lg border border-slate-800 flex items-center justify-between text-xs">
                <span class="text-slate-400">综合原材料成本:</span>
                <span class="text-sm font-mono text-amber-300 font-bold"><strong id="val-total-cost">¥0</strong> /m³</span>
              </div>
            </div>

            <!-- 材料体积堆叠条 -->
            <div class="w-full h-3 rounded-full bg-slate-950 border border-slate-800 overflow-hidden flex" id="mix-stacked-bar"></div>

            <div class="overflow-x-auto rounded-lg border border-slate-800">
              <table class="w-full text-left text-xs">
                <thead>
                  <tr class="bg-slate-950/80 border-b border-slate-800 text-slate-400 text-[11px] whitespace-nowrap">
                    <th class="py-2 px-1.5 font-semibold">原材料</th>
                    <th class="py-2 px-1 font-semibold text-right">质量(kg)</th>
                    <th class="py-2 px-1 font-semibold text-right">体积(L)</th>
                    <th class="py-2 px-1 font-semibold text-right">单价(¥/kg)</th>
                    <th class="py-2 px-1 font-semibold text-right">小计(¥)</th>
                    <th class="py-2 px-1.5 font-semibold text-right">碳排</th>
                  </tr>
                </thead>
                <tbody id="mix-table-body" class="divide-y divide-slate-850"></tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    `;

    this._bindTabControls();
    this._bindExportButtons();
    this._bindRegimeControls();
    this._bindMixPriceEvents();
  }

  _bindMixPriceEvents() {
    const tbody = this.container.querySelector('#mix-table-body');
    if (!tbody) return;
    tbody.addEventListener('input', e => {
      const input = e.target.closest('[data-cost-key]');
      if (!input) return;
      const key = input.dataset.costKey;
      const val = Math.max(0, Number(input.value) || 0);
      this.store.updateMaterialCost(key, val);
    });
  }

  _bindTabControls() {
    this.container.querySelectorAll('[data-chart-tab]').forEach(tabBtn => {
      tabBtn.addEventListener('click', e => {
        const tab = e.currentTarget.dataset.chartTab;
        this._activeTab = tab;

        this.container.querySelectorAll('[data-chart-tab]').forEach(b => {
          b.classList.toggle('active', b.dataset.chartTab === tab);
        });

        const panePerf = this.container.querySelector('#chart-tab-pane-perf');
        const paneGrad = this.container.querySelector('#chart-tab-pane-grad');
        const paneMix = this.container.querySelector('#chart-tab-pane-mix');

        if (panePerf) panePerf.classList.toggle('hidden', tab !== 'perf');
        if (paneGrad) paneGrad.classList.toggle('hidden', tab !== 'grad');
        if (paneMix) paneMix.classList.toggle('hidden', tab !== 'mix');

        if (tab === 'grad') {
          setTimeout(() => {
            this._resizeCanvas();
            const res = this.store.getState().analysisResult;
            if (res) this.drawGradationChart(res);
          }, 30);
        }
      });
    });
  }

  _bindRegimeControls() {
    this.container.querySelectorAll('.btn-curing').forEach(btn => {
      btn.addEventListener('click', e => {
        const regimeId = e.currentTarget.dataset.curingRegime;
        this.store.updateCuringRegime(regimeId);
        this.container.querySelectorAll('.btn-curing').forEach(b => {
          const active = b.dataset.curingRegime === regimeId;
          b.className = `btn-curing px-2 py-1 text-xs rounded-md transition cursor-pointer ${
            active ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-slate-200'
          }`;
        });
      });
    });

    const selComp = this.container.querySelector('#select-compaction-regime');
    if (selComp) {
      selComp.addEventListener('change', e => {
        this.store.updateCompactionRegime(e.target.value);
      });
    }

    const selSpec = this.container.querySelector('#select-specimen-size');
    if (selSpec) {
      selSpec.addEventListener('change', e => {
        this.store.updateSpecimenSize(e.target.value);
      });
    }
  }

  _initCanvas() {
    this.canvas = this.container.querySelector('#gradation-chart-canvas');
    if (!this.canvas) return;

    this.ctx = this.canvas.getContext('2d');
    this._resizeCanvas();

    const redraw = () => {
      this._resizeCanvas();
      const res = this.store.getState().analysisResult;
      if (res) this.drawGradationChart(res);
    };

    window.addEventListener('resize', redraw);

    const wrapper = this.container.querySelector('#canvas-wrapper');
    if (wrapper && typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(redraw);
      ro.observe(wrapper);
    }

    this.canvas.addEventListener('mousemove', e => {
      const res = this.store.getState().analysisResult;
      if (!res) return;
      this._handleMouseMove(e, res);
    });

    this.canvas.addEventListener('mouseleave', () => {
      const tip = this.container.querySelector('#chart-tooltip');
      if (tip) tip.classList.add('hidden');
    });
  }

  _resizeCanvas() {
    if (!this.canvas) return;
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const dpr = window.devicePixelRatio || 1;
    this.canvasWidth = rect.width;
    this.canvasHeight = rect.height;
    this.canvas.width = rect.width * dpr;
    this.canvas.height = rect.height * dpr;
    this.ctx.scale(dpr, dpr);
  }

  /**
   * 实时渲染右栏顶部绝对体积未闭合提醒横幅，并同步各性能卡片的「未修正·偏低」视觉标记
   */
  updateVolumeWarning(result) {
    const vb = result?.volumeBalance;
    const banner = this.container.querySelector('#abs-vol-warning-banner');
    const perfCards = this.container.querySelectorAll('[data-perf-card]');
    const uncorrectedBadges = this.container.querySelectorAll('[data-uncorrected-badge]');
    const mixAbsVolEl = this.container.querySelector('#val-mix-abs-vol');

    if (!vb) return;

    const isUnder = vb.status === 'under';
    const isOver = vb.status === 'over';

    perfCards.forEach(card => {
      card.classList.toggle('metric-uncorrected', isUnder);
    });
    uncorrectedBadges.forEach(badge => {
      badge.classList.toggle('hidden', !isUnder);
    });

    if (mixAbsVolEl) {
      mixAbsVolEl.textContent = `绝对体积: ${vb.totalVolumeL.toFixed(1)} L (含气${vb.airVolumeL}L)`;
      mixAbsVolEl.className = `text-xs font-mono bg-slate-950 px-2 py-0.5 rounded border ${
        isUnder
          ? 'border-amber-500/60 text-amber-300 font-bold'
          : isOver
            ? 'border-cyan-500/50 text-cyan-300'
            : 'border-emerald-800 text-emerald-400'
      }`;
    }

    if (!banner) return;
    if (vb.status === 'balanced') {
      banner.className = 'hidden';
      banner.innerHTML = '';
      return;
    }

    if (isUnder) {
      banner.className = 'vol-warning-banner space-y-2 text-xs';
      banner.innerHTML = `
        <div class="flex items-start justify-between gap-2">
          <div class="font-bold text-amber-200 flex items-center gap-1.5">
            <span>⚠️</span>
            <span>当前配比未修正至 1 m³ (仅 ${vb.totalVolumeM3.toFixed(3)} m³ / ${vb.totalVolumeL.toFixed(1)} L，缺口 ${Math.abs(vb.deltaVolumeL).toFixed(1)} L)</span>
          </div>
          <button id="btn-quick-vol-correct" class="px-2.5 py-1 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-[11px] flex-shrink-0 cursor-pointer transition">
            一键修正至 1m³ →
          </button>
        </div>
        <div class="text-[11px] text-amber-100/90 leading-relaxed">
          提示：未按绝对体积法修正至 1 立方前，下方 <strong>28d 抗压/抗折/抗拉强度、弹性模量、容重及造价</strong> 等性能参数将明显<strong>偏低失真</strong>。请点击左栏下方「配合比修正」或右侧快捷按钮补齐。
        </div>
      `;
    } else {
      banner.className = 'vol-warning-banner is-over space-y-1.5 text-xs';
      banner.innerHTML = `
        <div class="flex items-center justify-between gap-2">
          <div class="font-bold text-cyan-200 flex items-center gap-1.5">
            <span>ℹ️</span>
            <span>当前配比总绝对体积超 1 m³ (${vb.totalVolumeM3.toFixed(3)} m³ / ${vb.totalVolumeL.toFixed(1)} L，超方 +${vb.deltaVolumeL.toFixed(1)} L)</span>
          </div>
          <button id="btn-quick-vol-correct" class="px-2.5 py-1 rounded-md bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-[11px] flex-shrink-0 cursor-pointer transition">
            归一至 1m³ →
          </button>
        </div>
      `;
    }

    const quickBtn = banner.querySelector('#btn-quick-vol-correct');
    if (quickBtn) {
      quickBtn.addEventListener('click', () => {
        this.store.correctMixByAbsoluteVolume();
      });
    }
  }

  updateMetrics(result) {
    if (!result) return;
    const {
      packingDensity,
      virtualPackingGamma,
      compactionK,
      voidRatio,
      rSquared,
      rssError,
      waterFilmThickness,
      pasteFilmThickness,
      predictedFlow,
      predictedFlowRange,
      flowRating,
      yieldStressTau0,
      fiberFactorChi
    } = result;

    const elDensity = this.container.querySelector('#metric-packing-density');
    const elGamma = this.container.querySelector('#metric-virtual-gamma');
    const elK = this.container.querySelector('#badge-cpm-k');
    const elVoid = this.container.querySelector('#metric-void-ratio');
    const elBarDensity = this.container.querySelector('#bar-packing-density');
    if (elDensity) elDensity.textContent = packingDensity.toFixed(3);
    if (elGamma && virtualPackingGamma) elGamma.textContent = virtualPackingGamma.toFixed(3);
    if (elK && compactionK) elK.textContent = `K=${compactionK}`;
    if (elVoid) elVoid.textContent = `${(voidRatio * 100).toFixed(1)}%`;
    if (elBarDensity) elBarDensity.style.width = `${Math.min(100, packingDensity * 112)}%`;

    const elR2 = this.container.querySelector('#metric-r-squared');
    const elRss = this.container.querySelector('#metric-rss');
    const elBarR2 = this.container.querySelector('#bar-r-squared');
    const elBadgeR2 = this.container.querySelector('#badge-r2-quality');
    if (elR2) elR2.textContent = rSquared.toFixed(4);
    if (elRss) elRss.textContent = rssError.toFixed(1);
    if (elBarR2) elBarR2.style.width = `${rSquared * 100}%`;
    if (elBadgeR2) {
      if (rSquared >= 0.96) {
        elBadgeR2.textContent = '优异';
        elBadgeR2.className = 'text-xs px-1.5 py-0.2 rounded bg-emerald-950 text-emerald-400 border border-emerald-800';
      } else if (rSquared >= 0.90) {
        elBadgeR2.textContent = '良好';
        elBadgeR2.className = 'text-xs px-1.5 py-0.2 rounded bg-cyan-950 text-cyan-400 border border-cyan-800';
      } else {
        elBadgeR2.textContent = '待优化';
        elBadgeR2.className = 'text-xs px-1.5 py-0.2 rounded bg-amber-950 text-amber-400 border border-amber-800';
      }
    }

    const elWft = this.container.querySelector('#metric-wft');
    const elPft = this.container.querySelector('#metric-pft');
    const elBarWft = this.container.querySelector('#bar-wft');
    if (elWft) elWft.innerHTML = `${waterFilmThickness.toFixed(3)} <span class="text-xs font-normal">μm</span>`;
    if (elPft && pasteFilmThickness !== undefined) elPft.textContent = `${pasteFilmThickness} μm`;
    if (elBarWft) elBarWft.style.width = `${Math.min(100, (waterFilmThickness / 0.09) * 100)}%`;

    const elFlow = this.container.querySelector('#metric-flow');
    const elTau0 = this.container.querySelector('#metric-tau0');
    const elChiF = this.container.querySelector('#metric-chif');
    const elBadgeFlow = this.container.querySelector('#badge-flow-rating');
    const elBarFlow = this.container.querySelector('#bar-flow');
    if (elFlow) {
      const flowRange = Array.isArray(predictedFlowRange)
        ? predictedFlowRange
        : [Math.max(180, predictedFlow - 25), Math.min(860, predictedFlow + 25)];
      elFlow.innerHTML = `${flowRange[0]}~${flowRange[1]} <span class="text-xs font-normal">mm</span>`;
    }
    if (elTau0 && yieldStressTau0 !== undefined) elTau0.textContent = `${yieldStressTau0}Pa`;
    if (elChiF && fiberFactorChi !== undefined) elChiF.textContent = fiberFactorChi.toFixed(2);
    if (elBadgeFlow) elBadgeFlow.textContent = flowRating.split(' ')[0];
    if (elBarFlow) elBarFlow.style.width = `${Math.min(100, ((predictedFlow - 350) / 500) * 100)}%`;
  }

  updateStrengthPanel(result) {
    if (!result || !result.strengthPrediction) return;
    const sp = result.strengthPrediction;
    const {
      predictedStrengthMPa,
      confidenceInterval,
      strengthGrade,
      flexuralStrengthMPa,
      tensileUltimateMPa,
      isStrainHardening,
      elasticModulusGPa,
      entrappedAirPct,
      clinkerIntensityCI,
      shrinkage,
      breakdown
    } = sp;

    const elComp = this.container.querySelector('#metric-compressive-strength');
    const elCompMl = this.container.querySelector('#metric-comp-ml');
    const elCi = this.container.querySelector('#metric-strength-ci');
    const elGrade = this.container.querySelector('#badge-strength-grade');
    const elAir = this.container.querySelector('#metric-air-pct');
    const elFlex = this.container.querySelector('#metric-flexural-strength');
    const elTens = this.container.querySelector('#metric-tensile-strength');
    const elBadgeSh = this.container.querySelector('#badge-sh-uhpc');
    const elEc = this.container.querySelector('#metric-elastic-modulus');
    const elClinker = this.container.querySelector('#metric-clinker-ci');
    const elBadgeCi = this.container.querySelector('#badge-ci-eco');
    const elShrink = this.container.querySelector('#metric-shrinkage-90d');

    if (elComp) elComp.textContent = predictedStrengthMPa.toFixed(1);
    if (elCompMl && sp.mlSurrogate) {
      elCompMl.textContent = `${sp.mlSurrogate.mlStrengthMPa.toFixed(1)} MPa`;
    }
    if (elCi && confidenceInterval) {
      elCi.textContent = `[${confidenceInterval[0]} ~ ${confidenceInterval[1]} MPa]`;
    }
    if (elGrade) elGrade.textContent = strengthGrade.split(' ')[0];
    if (elAir && entrappedAirPct !== undefined) {
      elAir.textContent = `含气${entrappedAirPct}%`;
      elAir.className = `text-xs font-mono ${entrappedAirPct <= 1.2 ? 'text-emerald-400' : entrappedAirPct <= 2.5 ? 'text-amber-300' : 'text-red-400 font-bold'}`;
    }

    if (elFlex) elFlex.textContent = flexuralStrengthMPa.toFixed(1);
    if (elTens && tensileUltimateMPa !== undefined) elTens.textContent = tensileUltimateMPa.toFixed(1);
    if (elBadgeSh) {
      elBadgeSh.textContent = isStrainHardening ? 'SH应变硬化' : '软化型';
      elBadgeSh.className = `text-xs px-1.5 py-0.2 rounded border ${
        isStrainHardening ? 'bg-emerald-950 text-emerald-400 border-emerald-800' : 'bg-slate-800 text-slate-400 border-slate-700'
      }`;
    }
    if (elEc && elasticModulusGPa !== undefined) elEc.textContent = `${elasticModulusGPa} GPa`;

    if (elClinker && clinkerIntensityCI !== undefined) {
      elClinker.textContent = clinkerIntensityCI.toFixed(2);
      const isLowCarbon = clinkerIntensityCI < 4.0;
      elClinker.className = `text-xl font-bold font-mono ${isLowCarbon ? 'text-emerald-400' : 'text-amber-300'}`;
      if (elBadgeCi) {
        elBadgeCi.textContent = clinkerIntensityCI < 3.0 ? '极低碳' : isLowCarbon ? '低碳CI<4' : '常规CI';
        elBadgeCi.className = `text-xs px-1.5 py-0.2 rounded border ${
          isLowCarbon ? 'bg-emerald-950 text-emerald-400 border-emerald-800' : 'bg-amber-950 text-amber-300 border-amber-800'
        }`;
      }
    }

    if (elShrink && shrinkage) {
      const s90 = shrinkage.shrinkage90dMicrostrain;
      elShrink.textContent = `${s90} με`;
      elShrink.className = s90 <= 100 ? 'text-emerald-400 font-bold' : s90 <= 450 ? 'text-cyan-300' : 'text-amber-400';
    }

    if (breakdown) {
      const { baseMatrixMPa, packingBonusMPa, caBonusMPa = 0, fiberBonusMPa, curingBonusMPa } = breakdown;
      const posCa = Math.max(0, caBonusMPa);
      const total = Math.max(1, baseMatrixMPa + packingBonusMPa + posCa + fiberBonusMPa + curingBonusMPa);

      const elMat = this.container.querySelector('#val-str-matrix');
      const elPack = this.container.querySelector('#val-str-pack');
      const elCa = this.container.querySelector('#val-str-ca');
      const elFib = this.container.querySelector('#val-str-fiber');
      const elCur = this.container.querySelector('#val-str-curing');

      if (elMat) elMat.textContent = `${baseMatrixMPa}`;
      if (elPack) elPack.textContent = `+${packingBonusMPa}`;
      if (elCa) elCa.textContent = `${caBonusMPa >= 0 ? '+' : ''}${caBonusMPa}`;
      if (elFib) elFib.textContent = `+${fiberBonusMPa}`;
      if (elCur) elCur.textContent = `+${curingBonusMPa}`;

      const bar = this.container.querySelector('#strength-breakdown-bar');
      if (bar) {
        const pMat = ((baseMatrixMPa / total) * 100).toFixed(1);
        const pPack = ((packingBonusMPa / total) * 100).toFixed(1);
        const pCa = ((posCa / total) * 100).toFixed(1);
        const pFib = ((fiberBonusMPa / total) * 100).toFixed(1);
        const pCur = ((curingBonusMPa / total) * 100).toFixed(1);

        bar.innerHTML = `
          <div class="h-full bg-cyan-500 transition-all duration-300" style="width:${pMat}%" title="基质胶空比本征强度: ${baseMatrixMPa} MPa"></div>
          <div class="h-full bg-emerald-500 transition-all duration-300" style="width:${pPack}%" title="CPM+MAA最紧密堆积骨架增益: +${packingBonusMPa} MPa"></div>
          <div class="h-full bg-blue-400 transition-all duration-300" style="width:${pCa}%" title="粗骨料(UHPC-CA)刚性骨架抛物线效应: ${caBonusMPa} MPa"></div>
          <div class="h-full bg-amber-500 transition-all duration-300" style="width:${pFib}%" title="钢纤维环向约束阻裂增益: +${fiberBonusMPa} MPa"></div>
          <div class="h-full bg-purple-300 transition-all duration-300" style="width:${pCur}%" title="热养护火山灰激发与试件尺寸效应: +${curingBonusMPa} MPa"></div>
        `;
      }
    }
  }

  updateWarningsPanel(result) {
    const container = this.container.querySelector('#engineering-warnings-container');
    if (!container || !result?.strengthPrediction) return;

    const warnings = result.strengthPrediction.engineeringWarnings || [];
    if (warnings.length === 0) {
      container.innerHTML = `
        <div class="px-3 py-2 rounded-lg bg-emerald-950/40 border border-emerald-800/60 text-xs text-emerald-300 flex items-center justify-between">
          <span>✓ 四大工程边界校核通过：未触发高粘引气、粗骨料/纳米过掺或纤维拥塞陷阱</span>
          <span class="font-mono text-emerald-400 font-semibold">${result.rheologyWindowStatus?.split(' ')[0] || '优良'}</span>
        </div>
      `;
      return;
    }

    container.innerHTML = warnings.map(w => {
      const style = w.level === 'danger'
        ? 'bg-amber-950/70 border-amber-500/60 text-amber-200'
        : w.level === 'warn'
          ? 'bg-yellow-950/60 border-yellow-600/50 text-yellow-200'
          : 'bg-slate-950 border-slate-750 text-slate-300';
      const icon = w.level === 'danger' ? '⚠️' : w.level === 'warn' ? '⚡' : 'ℹ️';
      return `
        <div class="px-3 py-2 rounded-lg border ${style} text-xs leading-relaxed">
          <div class="font-bold flex items-center gap-1.5">${icon} <span>${w.title}</span></div>
          <div class="text-xs opacity-90 mt-1">${w.detail}</div>
        </div>
      `;
    }).join('');
  }

  drawGradationChart(result) {
    if (!this.ctx || !result || !result.curves) return;
    const { sieveSizes, targetMAA, actualMix, components } = result.curves;
    const materials = this.store.getState().materials || {};
    const w = this.canvasWidth;
    const h = this.canvasHeight;
    const ctx = this.ctx;

    if (w === 0 || h === 0) return;

    const elRange = this.container.querySelector('#label-d-range');
    if (elRange && result.dMin !== undefined && result.dMax !== undefined) {
      elRange.textContent = `D_min=${result.dMin}μm ~ D_max=${(result.dMax / 1000).toFixed(1)}mm`;
    }

    ctx.clearRect(0, 0, w, h);

    const padLeft = 48;
    const padRight = 24;
    const padTop = 18;
    const padBottom = 32;

    const plotW = w - padLeft - padRight;
    const plotH = h - padTop - padBottom;

    const logMin = Math.log10(sieveSizes[0]);
    const logMax = Math.log10(sieveSizes[sieveSizes.length - 1]);

    const toX = d => {
      const logVal = Math.log10(Math.max(0.01, d));
      return padLeft + ((logVal - logMin) / (logMax - logMin)) * plotW;
    };

    const toY = passing => {
      return padTop + plotH - (passing / 100) * plotH;
    };

    // 1. 绘制网格线与坐标刻度
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1;
    ctx.fillStyle = '#94a3b8';
    ctx.font = '11px monospace';

    for (let p = 0; p <= 100; p += 20) {
      const y = toY(p);
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(padLeft + plotW, y);
      ctx.stroke();

      ctx.textAlign = 'right';
      ctx.fillText(`${p}%`, padLeft - 8, y + 4);
    }

    const majorTicks = [0.05, 0.5, 5, 50, 500, 5000];
    majorTicks.forEach(tick => {
      const x = toX(tick);
      if (x < padLeft || x > padLeft + plotW) return;
      ctx.beginPath();
      ctx.moveTo(x, padTop);
      ctx.lineTo(x, padTop + plotH);
      ctx.stroke();

      ctx.textAlign = 'center';
      const label = tick < 1 ? `${tick}μm` : tick >= 1000 ? `${tick / 1000}mm` : `${tick}μm`;
      ctx.fillText(label, x, padTop + plotH + 18);
    });

    // 2. 绘制残差阴影区
    ctx.beginPath();
    for (let i = 0; i < sieveSizes.length; i++) {
      const x = toX(sieveSizes[i]);
      const y = toY(targetMAA[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    for (let i = sieveSizes.length - 1; i >= 0; i--) {
      const x = toX(sieveSizes[i]);
      const y = toY(actualMix[i]);
      ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(56, 189, 248, 0.08)';
    ctx.fill();

    // 3. 绘制各原材料独立 Rosin-Rammler 曲线
    if (components) {
      for (const [key, curve] of Object.entries(components)) {
        if (!curve) continue;
        ctx.strokeStyle = materials[key]?.color || '#64748b';
        ctx.lineWidth = materials[key]?.isCustom ? 1.4 : 1.0;
        ctx.setLineDash([2, 4]);
        ctx.beginPath();
        for (let i = 0; i < sieveSizes.length; i++) {
          const x = toX(sieveSizes[i]);
          const y = toY(curve[i]);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    }

    // 4. 绘制 MAA 理想目标曲线 (虚线青色)
    ctx.setLineDash([6, 5]);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    for (let i = 0; i < sieveSizes.length; i++) {
      const x = toX(sieveSizes[i]);
      const y = toY(targetMAA[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // 5. 绘制实际合成级配曲线 (实线翡翠绿)
    ctx.setLineDash([]);
    ctx.strokeStyle = '#34d399';
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    for (let i = 0; i < sieveSizes.length; i++) {
      const x = toX(sieveSizes[i]);
      const y = toY(actualMix[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  _handleMouseMove(e, result) {
    const rect = this.canvas.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;

    const { sieveSizes, targetMAA, actualMix } = result.curves;
    const padLeft = 48;
    const padRight = 24;
    const plotW = this.canvasWidth - padLeft - padRight;

    if (mouseX < padLeft || mouseX > padLeft + plotW) return;

    const logMin = Math.log10(sieveSizes[0]);
    const logMax = Math.log10(sieveSizes[sieveSizes.length - 1]);
    const targetLog = logMin + ((mouseX - padLeft) / plotW) * (logMax - logMin);

    let bestIdx = 0;
    let minDiff = Infinity;
    for (let i = 0; i < sieveSizes.length; i++) {
      const diff = Math.abs(Math.log10(sieveSizes[i]) - targetLog);
      if (diff < minDiff) {
        minDiff = diff;
        bestIdx = i;
      }
    }

    const tip = this.container.querySelector('#chart-tooltip');
    if (!tip) return;

    const dVal = sieveSizes[bestIdx];
    const dStr = dVal < 1 ? `${dVal.toFixed(3)} μm` : dVal >= 1000 ? `${(dVal / 1000).toFixed(2)} mm` : `${dVal.toFixed(1)} μm`;

    tip.innerHTML = `
      <div class="text-slate-200 font-bold border-b border-slate-750 pb-1 mb-1">颗粒粒径 D: ${dStr}</div>
      <div class="text-cyan-400">MAA 目标: ${targetMAA[bestIdx]}%</div>
      <div class="text-emerald-400">实际合成: ${actualMix[bestIdx]}%</div>
      <div class="text-slate-400">拟合残差: ${(actualMix[bestIdx] - targetMAA[bestIdx]).toFixed(2)}%</div>
    `;

    tip.style.left = `${Math.min(rect.width - 160, Math.max(10, mouseX + 15))}px`;
    tip.style.top = `${Math.min(rect.height - 90, Math.max(10, mouseY - 20))}px`;
    tip.classList.remove('hidden');
  }

  updateMixTable(result) {
    if (!result || !result.unitWeightMix) return;
    const { unitWeightMix, totalConcreteMass, totalCarbonKg, totalCostRMB } = result;

    const elTotalMass = this.container.querySelector('#val-total-mass');
    const elCarbon = this.container.querySelector('#val-total-carbon');
    const elCost = this.container.querySelector('#val-total-cost');
    if (elTotalMass) elTotalMass.textContent = totalConcreteMass;
    if (elCarbon && totalCarbonKg !== undefined) elCarbon.textContent = totalCarbonKg;
    if (elCost && totalCostRMB !== undefined) elCost.textContent = `¥${totalCostRMB}`;

    const stackedBar = this.container.querySelector('#mix-stacked-bar');
    if (stackedBar) {
      stackedBar.innerHTML = Object.entries(unitWeightMix)
        .filter(([_, item]) => item.massKg > 0)
        .map(([_, item]) => {
          const pct = ((item.massKg / totalConcreteMass) * 100).toFixed(1);
          return `
            <div class="h-full transition-all duration-300" style="width: ${pct}%; background-color: ${item.color || '#38bdf8'}"
              title="${item.name}: ${item.massKg} kg (${pct}%)"></div>
          `;
        }).join('');
    }

    const tbody = this.container.querySelector('#mix-table-body');
    if (tbody) {
      const activeCostInput = document.activeElement?.closest?.('[data-cost-key]');
      const isEditingCost = Boolean(activeCostInput && tbody.contains(activeCostInput));

      if (isEditingCost) {
        for (const [key, item] of Object.entries(unitWeightMix)) {
          const subCell = tbody.querySelector(`[data-subtotal-key="${key}"]`);
          if (subCell) subCell.textContent = `¥${item.costRMB}`;
        }
        return;
      }

      tbody.innerHTML = Object.entries(unitWeightMix)
        .filter(([_, item]) => item.massKg > 0)
        .map(([key, item]) => {
          return `
            <tr class="hover:bg-slate-800/40 transition">
              <td class="py-1.5 px-1.5 flex items-center gap-1.5">
                <span class="w-2 h-2 rounded-full flex-shrink-0" style="background-color: ${item.color || '#38bdf8'}"></span>
                <span class="truncate max-w-[92px] font-medium text-[11px]" title="${item.name}">${item.name}</span>
              </td>
              <td class="py-1.5 px-1 text-right font-mono text-cyan-300 font-bold text-[11px]">${item.massKg}</td>
              <td class="py-1.5 px-1 text-right font-mono text-slate-300 text-[11px]">${item.volumeL}</td>
              <td class="py-1 px-1 text-right">
                <input type="number" step="0.01" min="0" data-cost-key="${key}" value="${item.costPerKg ?? 0}"
                  class="price-input" title="修改 ${item.name} 单价 (元/kg)" />
              </td>
              <td data-subtotal-key="${key}" class="py-1.5 px-1 text-right font-mono text-amber-300 text-[11px]">¥${item.costRMB}</td>
              <td class="py-1.5 px-1.5 text-right font-mono text-emerald-400 text-[11px]">${item.carbonKg ?? '-'}</td>
            </tr>
          `;
        }).join('');
    }
  }

  _bindExportButtons() {
    const btnMd = this.container.querySelector('#btn-export-md');
    const btnCsv = this.container.querySelector('#btn-export-csv');
    const btnJson = this.container.querySelector('#btn-export-json');

    if (btnMd) {
      btnMd.addEventListener('click', () => {
        if (!this._mdModal) return;
        this._mdModal.open('current');
      });
    }

    if (btnCsv) {
      btnCsv.addEventListener('click', () => {
        const state = this.store.getState();
        const res = state.analysisResult;
        if (!res) return;

        const flowStr = Array.isArray(res.predictedFlowRange)
          ? `${res.predictedFlowRange[0]}~${res.predictedFlowRange[1]}`
          : `${res.predictedFlow}`;

        let csv = '\uFEFF原材料名称,单方质量(kg),单方体积(L),单价(RMB/kg),成本小计(RMB),隐含碳排(kgCO2),实际密实度(Phi),水胶比(w/b),扩展度区间(mm),水膜厚WFT(um),浆体膜厚PFT(um),预测28d抗压(MPa),预测抗折(MPa),直接抗拉(MPa),弹性模量(GPa),熟料指标CI,90d自收缩(ue)\n';
        for (const [_, item] of Object.entries(res.unitWeightMix)) {
          csv += `"${item.name}",${item.massKg},${item.volumeL},${item.costPerKg ?? 0},${item.costRMB ?? 0},${item.carbonKg || 0},${res.packingDensity},${res.waterBinderRatio},"${flowStr}",${res.waterFilmThickness},${res.pasteFilmThickness},${res.predictedStrengthMPa},${res.flexuralStrengthMPa},${res.tensileUltimateMPa},${res.elasticModulusGPa},${res.clinkerIntensityCI},${res.shrinkage90d}\n`;
        }

        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `UHPC_Mix_Design_v3_${new Date().toISOString().slice(0, 10)}.csv`;
        a.click();
        URL.revokeObjectURL(url);
      });
    }

    if (btnJson) {
      btnJson.addEventListener('click', () => {
        const state = this.store.getState();
        const json = JSON.stringify(state.analysisResult, null, 2);
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `UHPC_Mix_Analysis_v3_${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(url);
      });
    }
  }
}
