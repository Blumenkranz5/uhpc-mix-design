/**
 * UHPC 最紧密堆积与配合比设计系统 (v3.0) - 应用总线主调度器
 * 编排 M1 ~ M7 模块，保证解耦数据流动与毫秒级响应
 */

import { store } from './store.js';
import { runFullPackingAnalysis, getSolidMaterialKeys } from '../engine/maaPackingMath.js';
import { generatePackingRVE } from '../engine/spatialPacker.js';
import { MaterialPanel } from '../ui/materialPanel.js';
import { ChartsDashboard } from '../ui/chartsDashboard.js';
import { ThreeSceneManager } from '../render/threeScene.js';
import { InteractionController } from '../render/interactionController.js';

class UHPCApp {
  constructor() {
    this.threeScene = null;
    this.interaction = null;
    this.materialPanel = null;
    this.chartsDashboard = null;

    this.recomputeDebounceTimer = null;
    this.packerDebounceTimer = null;
  }

  init() {
    console.log('[UHPC App v3.0] 正在初始化多模块系统...');

    // 1. 初始化 3D 渲染器 (M5) 与交互控制器 (M7)
    const viewportContainer = document.getElementById('three-viewport');
    if (viewportContainer) {
      this.threeScene = new ThreeSceneManager(viewportContainer);
      this.interaction = new InteractionController(this.threeScene, store);
    }

    // 2. 初始化原材料输入面板 (M2)
    const materialContainer = document.getElementById('material-panel-container');
    if (materialContainer) {
      this.materialPanel = new MaterialPanel(materialContainer, store);
    }

    // 3. 初始化级配图表与理论看板 (M6)
    const chartsContainer = document.getElementById('charts-dashboard-container');
    if (chartsContainer) {
      this.chartsDashboard = new ChartsDashboard(chartsContainer, store);
    }

    // 4. 绑定三维视窗浮动交互组件、可拖拽边栏/悬浮窗与动态图层过滤按钮
    this._bindViewportControls();
    this._initResizableLayout();
    this._renderLayerTogglePills();

    // 5. 监听原材料、养护制度、压实工艺、试件尺寸与理论计算参数变更
    store.subscribe('materials:updated', () => this.handleDataChanged());
    store.subscribe('materials:cost_updated', () => this.handleDataChanged(false));
    store.subscribe('q:updated', () => this.handleDataChanged());
    store.subscribe('curing:updated', () => this.handleDataChanged(false));
    store.subscribe('compaction:updated', () => this.handleDataChanged(false));
    store.subscribe('specimen:updated', () => this.handleDataChanged(false));
    store.subscribe('materials:structure_changed', () => {
      this._renderLayerTogglePills();
    });
    store.subscribe('analysis:ready', result => {
      this._updateVoidHudBadges(result);
    });

    // 6. 初始全量运算并生成 3D 场景
    this.recalculateAll(true);

    console.log('[UHPC App v3.0] 系统就绪，已完成首帧全尺度渲染');
  }

  /**
   * 数据发生变更时的调度逻辑：
   * - 2D理论图表与抗压强度瞬时重绘 (0ms 延迟)
   * - 3D空间粒子重排防抖执行 (120ms 防抖，保障滑块拖动极度流畅)
   */
  handleDataChanged(rebuild3D = true) {
    const state = store.getState();
    const result = runFullPackingAnalysis(
      state.materials,
      state.qModulus,
      state.waterBinderRatio,
      state.dMin,
      state.dMax,
      state.curingRegime,
      state.compactionRegime,
      state.specimenSize
    );
    store.setAnalysisResult(result);

    if (rebuild3D) {
      clearTimeout(this.packerDebounceTimer);
      this.packerDebounceTimer = setTimeout(() => {
        this._update3DSpace(result);
      }, 120);
    }
  }

  recalculateAll(immediate = false) {
    const state = store.getState();
    const result = runFullPackingAnalysis(
      state.materials,
      state.qModulus,
      state.waterBinderRatio,
      state.dMin,
      state.dMax,
      state.curingRegime,
      state.compactionRegime,
      state.specimenSize
    );
    store.setAnalysisResult(result);

    if (immediate) {
      this._update3DSpace(result);
    } else {
      this.handleDataChanged();
    }
  }

  _update3DSpace(analysisResult) {
    const state = store.getState();
    const buffers = generatePackingRVE(state.materials, analysisResult, {
      containerSize: [100, 100, 100],
      targetCount: 15500
    });
    store.setBuffers3D(buffers);
  }

  /**
   * 根据当前 Store 材料列表动态生成右上角工具箱的“材料分层独立过滤”胶囊按钮
   */
  _renderLayerTogglePills() {
    const container = document.getElementById('layer-toggles-container');
    if (!container) return;

    const state = store.getState();
    const { materials, viewSettings } = state;
    const vis = viewSettings.materialsVisibility;

    const solidKeys = getSolidMaterialKeys(materials, false);
    const items = solidKeys.map(k => ({
      key: k,
      name: materials[k].name,
      color: materials[k].color,
      visible: vis[k] !== false
    }));

    items.push(
      { key: 'fiber', name: '高强钢纤维', color: '#e5e7eb', visible: vis.fiber !== false },
      { key: 'waterFilm', name: '外层润滑水膜', color: '#38bdf8', visible: vis.waterFilm !== false }
    );

    container.innerHTML = items.map(item => `
      <button data-layer-toggle="${item.key}"
        class="px-2 py-0.5 text-[11px] rounded bg-slate-900 text-slate-200 border border-slate-700 hover:border-cyan-500 transition flex items-center gap-1 ${
          item.visible ? '' : 'opacity-40 line-through'
        }">
        <span class="w-2 h-2 rounded-full flex-shrink-0" style="background-color: ${item.color}"></span>
        <span>${item.name}</span>
      </button>
    `).join('');

    container.querySelectorAll('[data-layer-toggle]').forEach(pill => {
      pill.addEventListener('click', e => {
        const key = e.currentTarget.dataset.layerToggle;
        const currentVisible = store.getState().viewSettings.materialsVisibility[key] !== false;
        const next = !currentVisible;
        store.toggleMaterialVisibility(key, next);

        e.currentTarget.classList.toggle('opacity-40', !next);
        e.currentTarget.classList.toggle('line-through', !next);
      });
    });
  }

  _bindViewportControls() {
    const btnResetCam = document.getElementById('btn-reset-camera');
    if (btnResetCam) {
      btnResetCam.addEventListener('click', () => this.interaction.resetCamera());
    }

    const btnCameraMode = document.getElementById('btn-camera-mode');
    let isOrtho = false;
    if (btnCameraMode) {
      btnCameraMode.addEventListener('click', () => {
        isOrtho = !isOrtho;
        this.interaction.toggleOrthoCamera(isOrtho);
        btnCameraMode.textContent = isOrtho ? '正交工程' : '透视三维';
        btnCameraMode.classList.toggle('text-cyan-400', isOrtho);
      });
    }

    const btnToggleToolbox = document.getElementById('btn-toggle-toolbox');
    const btnCloseToolbox = document.getElementById('btn-close-toolbox');
    const toolboxPanel = document.getElementById('viewport-toolbox');
    if (btnToggleToolbox && toolboxPanel) {
      btnToggleToolbox.addEventListener('click', () => {
        toolboxPanel.classList.toggle('drawer-open');
        toolboxPanel.classList.toggle('drawer-closed');
      });
    }
    if (btnCloseToolbox && toolboxPanel) {
      btnCloseToolbox.addEventListener('click', () => {
        toolboxPanel.classList.remove('drawer-open');
        toolboxPanel.classList.add('drawer-closed');
      });
    }

    const btnVoidHighlight = document.getElementById('btn-toggle-void-highlight');
    const chkVoidHighlight = document.getElementById('chk-void-highlight');
    const voidHudLegend = document.getElementById('void-hud-legend');
    const syncVoidHighlightUI = enabled => {
      if (btnVoidHighlight) btnVoidHighlight.classList.toggle('active', enabled);
      if (chkVoidHighlight) chkVoidHighlight.checked = enabled;
      if (voidHudLegend) voidHudLegend.classList.toggle('hidden', !enabled);
    };
    if (btnVoidHighlight) {
      btnVoidHighlight.addEventListener('click', () => {
        const next = !store.getState().viewSettings.highlightVoids;
        this.interaction.setVoidHighlight(next);
        syncVoidHighlightUI(next);
      });
    }
    if (chkVoidHighlight) {
      chkVoidHighlight.addEventListener('change', e => {
        const next = Boolean(e.target.checked);
        this.interaction.setVoidHighlight(next);
        syncVoidHighlightUI(next);
      });
    }

    const chkClipping = document.getElementById('chk-clipping-enable');
    const clipSlidersContainer = document.getElementById('clipping-sliders');
    const sliderClipX = document.getElementById('slider-clip-x');
    const sliderClipY = document.getElementById('slider-clip-y');
    const sliderClipZ = document.getElementById('slider-clip-z');
    const valClipX = document.getElementById('val-clip-x');
    const valClipY = document.getElementById('val-clip-y');
    const valClipZ = document.getElementById('val-clip-z');

    const updateClippingState = () => {
      const enabled = chkClipping.checked;
      clipSlidersContainer.classList.toggle('opacity-40', !enabled);
      clipSlidersContainer.classList.toggle('pointer-events-none', !enabled);
      if (valClipX) valClipX.textContent = `${sliderClipX.value}%`;
      if (valClipY) valClipY.textContent = `${sliderClipY.value}%`;
      if (valClipZ) valClipZ.textContent = `${sliderClipZ.value}%`;
      this.interaction.setClipping(
        enabled,
        Number(sliderClipX.value),
        Number(sliderClipY.value),
        Number(sliderClipZ.value)
      );
    };

    if (chkClipping) chkClipping.addEventListener('change', updateClippingState);
    if (sliderClipX) sliderClipX.addEventListener('input', updateClippingState);
    if (sliderClipY) sliderClipY.addEventListener('input', updateClippingState);
    if (sliderClipZ) sliderClipZ.addEventListener('input', updateClippingState);

    const sliderExploded = document.getElementById('slider-exploded-view');
    const valExploded = document.getElementById('val-exploded-view');
    if (sliderExploded) {
      sliderExploded.addEventListener('input', e => {
        const val = Number(e.target.value);
        if (valExploded) valExploded.textContent = `${Math.round(val * 100)}%`;
        this.interaction.setExplodedView(val);
      });
    }

    const btnPlayAnim = document.getElementById('btn-play-packing-anim');
    const iconPlay = document.getElementById('icon-anim-play');
    const iconPause = document.getElementById('icon-anim-pause');
    const sliderAnimScrub = document.getElementById('slider-anim-scrub');
    const labelAnimState = document.getElementById('label-anim-state');

    const updatePlayButtonUI = isPlaying => {
      if (iconPlay) iconPlay.classList.toggle('hidden', isPlaying);
      if (iconPause) iconPause.classList.toggle('hidden', !isPlaying);
    };

    if (btnPlayAnim) {
      btnPlayAnim.addEventListener('click', () => {
        const isPlaying = this.interaction.togglePlayAnimation((progress, playing) => {
          if (sliderAnimScrub) sliderAnimScrub.value = progress;
          if (labelAnimState) {
            if (progress < 0.2) labelAnimState.textContent = '松散悬浮投放中';
            else if (progress < 0.85) labelAnimState.textContent = '高频振捣紧密填充';
            else labelAnimState.textContent = '最紧密致密骨架';
          }
          updatePlayButtonUI(playing);
        });
        updatePlayButtonUI(isPlaying);
      });
    }

    if (sliderAnimScrub) {
      sliderAnimScrub.addEventListener('input', e => {
        const progress = Number(e.target.value);
        this.interaction.seekAnimation(progress);
        updatePlayButtonUI(false);
        if (labelAnimState) {
          if (progress < 0.2) labelAnimState.textContent = '松散悬浮投放中';
          else if (progress < 0.85) labelAnimState.textContent = '高频振捣紧密填充';
          else labelAnimState.textContent = '最紧密致密骨架';
        }
      });
    }
  }

  _updateVoidHudBadges(result) {
    if (!result) return;
    const voidPctStr = `${(result.voidRatio * 100).toFixed(1)}%`;
    const badge = document.getElementById('badge-void-pct');
    const hudPct = document.getElementById('hud-void-pct');
    const hudPhi = document.getElementById('hud-packing-phi');
    const drawerPct = document.getElementById('drawer-void-pct');
    if (badge) badge.textContent = voidPctStr;
    if (hudPct) hudPct.textContent = voidPctStr;
    if (hudPhi) hudPhi.textContent = result.packingDensity.toFixed(3);
    if (drawerPct) drawerPct.textContent = voidPctStr;
  }

  /**
   * 绑定左栏、右栏自由拖动宽度，以及剖切与图层抽屉窗口自由调整尺寸与移动位置
   */
  _initResizableLayout() {
    const leftSidebar = document.getElementById('left-sidebar');
    const rightSidebar = document.getElementById('right-sidebar');
    const resizerLeft = document.getElementById('resizer-left');
    const resizerRight = document.getElementById('resizer-right');
    const mainEl = document.querySelector('main');

    const attachSidebarResize = (resizer, sidebar, side) => {
      if (!resizer || !sidebar || !mainEl) return;
      resizer.addEventListener('pointerdown', e => {
        e.preventDefault();
        const startX = e.clientX;
        const startWidth = sidebar.getBoundingClientRect().width;
        const totalWidth = mainEl.getBoundingClientRect().width;
        const otherWidth = (side === 'left' ? rightSidebar : leftSidebar)?.getBoundingClientRect().width || 0;
        const minCenterWidth = 220;
        const minSidebarW = side === 'left' ? 320 : 340;
        const maxSidebarW = Math.max(minSidebarW, Math.min(780, totalWidth - otherWidth - minCenterWidth));

        resizer.classList.add('resizing');
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';

        const onMove = ev => {
          const dx = ev.clientX - startX;
          const rawNext = side === 'left' ? startWidth + dx : startWidth - dx;
          const clamped = Math.max(minSidebarW, Math.min(maxSidebarW, rawNext));
          sidebar.style.width = `${Math.round(clamped)}px`;
        };

        const onUp = () => {
          resizer.classList.remove('resizing');
          document.body.style.cursor = '';
          document.body.style.userSelect = '';
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      });
    };

    attachSidebarResize(resizerLeft, leftSidebar, 'left');
    attachSidebarResize(resizerRight, rightSidebar, 'right');

    // 剖切与图层悬浮窗自由调整宽高与拖拽位置
    const toolbox = document.getElementById('viewport-toolbox');
    const viewport = document.getElementById('three-viewport');
    const handleLeft = document.getElementById('toolbox-resize-left');
    const handleBottom = document.getElementById('toolbox-resize-bottom');
    const handleSW = document.getElementById('toolbox-resize-sw');
    const headerDrag = document.getElementById('viewport-toolbox-header');

    if (toolbox && viewport) {
      const startResize = (e, mode) => {
        e.preventDefault();
        e.stopPropagation();
        const startX = e.clientX;
        const startY = e.clientY;
        const boxRect = toolbox.getBoundingClientRect();
        const vpRect = viewport.getBoundingClientRect();
        const startW = boxRect.width;
        const startH = boxRect.height;
        const currentRight = Math.max(8, vpRect.right - boxRect.right);
        const currentTop = Math.max(8, boxRect.top - vpRect.top);

        document.body.style.userSelect = 'none';
        document.body.style.cursor = mode === 'w' ? 'ew-resize' : mode === 's' ? 'ns-resize' : 'nesw-resize';

        const onMove = ev => {
          const dx = ev.clientX - startX;
          const dy = ev.clientY - startY;

          if (mode === 'w' || mode === 'sw') {
            const maxW = Math.max(260, vpRect.width - currentRight - 12);
            const nextW = Math.max(260, Math.min(maxW, startW - dx));
            toolbox.style.width = `${Math.round(nextW)}px`;
          }
          if (mode === 's' || mode === 'sw') {
            const maxH = Math.max(240, vpRect.height - currentTop - 12);
            const nextH = Math.max(240, Math.min(maxH, startH + dy));
            toolbox.style.height = `${Math.round(nextH)}px`;
          }
        };

        const onUp = () => {
          document.body.style.userSelect = '';
          document.body.style.cursor = '';
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      };

      if (handleLeft) handleLeft.addEventListener('pointerdown', e => startResize(e, 'w'));
      if (handleBottom) handleBottom.addEventListener('pointerdown', e => startResize(e, 's'));
      if (handleSW) handleSW.addEventListener('pointerdown', e => startResize(e, 'sw'));

      if (headerDrag) {
        headerDrag.addEventListener('pointerdown', e => {
          if (e.target.closest('#btn-close-toolbox')) return;
          e.preventDefault();
          const startX = e.clientX;
          const startY = e.clientY;
          const boxRect = toolbox.getBoundingClientRect();
          const vpRect = viewport.getBoundingClientRect();
          const startRight = vpRect.right - boxRect.right;
          const startTop = boxRect.top - vpRect.top;

          document.body.style.userSelect = 'none';

          const onMove = ev => {
            const dx = ev.clientX - startX;
            const dy = ev.clientY - startY;
            const maxRight = Math.max(8, vpRect.width - boxRect.width - 8);
            const maxTop = Math.max(8, vpRect.height - boxRect.height - 8);
            const nextRight = Math.max(8, Math.min(maxRight, startRight - dx));
            const nextTop = Math.max(8, Math.min(maxTop, startTop + dy));
            toolbox.style.right = `${Math.round(nextRight)}px`;
            toolbox.style.top = `${Math.round(nextTop)}px`;
          };

          const onUp = () => {
            document.body.style.userSelect = '';
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
          };

          window.addEventListener('pointermove', onMove);
          window.addEventListener('pointerup', onUp);
        });
      }
    }
  }
}

window.addEventListener('DOMContentLoaded', () => {
  const app = new UHPCApp();
  app.init();
});
