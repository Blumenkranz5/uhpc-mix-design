/**
 * 原材料报告与骨料级配一键导入弹窗
 * 支持三大入口：
 * 1. PDF / 图片 / CSV 粒度报告解析（矢量 PDF 本地精准坐标解析 + 本地 Tesseract OCR 兜底）
 * 2. 骨料国标筛分表录入（支持筛余克重 g / 分计筛余 % / 累计筛余 % / 通过率 %，自动计算细度模数 Mx 与 I/II/III 级配区）
 * 3. 石英砂目数 / 粒径区间一键换算（内置常用目数与毫米胶囊 + 对数正态筛分曲线生成）
 */

import { PARTICLE_MORPHOLOGIES, generateLogSieveAxis } from '../core/constants.js';
import {
  calcRosinRammlerCurve,
  interpolateMeasuredCurve
} from '../engine/maaPackingMath.js';
import {
  parseVectorPdfItems,
  parseReportText
} from '../engine/materialReportParser.js';
import {
  STANDARD_SIEVE_ROWS_MM,
  COARSE_EXTRA_SIEVE_ROWS_MM,
  AGGREGATE_TYPE_PRESETS,
  SIEVE_SAMPLE_PRESETS,
  COMMON_MESH_RANGE_PRESETS,
  meshToMicrons,
  computeSieveAnalysis,
  computeMeshOrRangeGradation
} from '../engine/aggregateGradationHelper.js';

const PREVIEW_SIEVE_AXIS = generateLogSieveAxis(0.02, 10000, 80);

export class MaterialImportModal {
  constructor(store, onCreatedCallback = null) {
    this.store = store;
    this.onCreated = onCreatedCallback;
    this.isOpen = false;
    this.activeMode = 'file'; // 'file' | 'sieve' | 'mesh'
    this.isProcessing = false;
    this.progressPct = 0;
    this.statusText = '';
    this.errorMsg = '';
    this.fileName = '';
    this.imagePreviewUrl = null;
    this.parsedResult = null;
    this.formState = null;

    this._sieveState = {
      sampleId: 'river_zone2',
      aggregateType: SIEVE_SAMPLE_PRESETS.river_zone2.aggregateType,
      inputMode: SIEVE_SAMPLE_PRESETS.river_zone2.inputMode,
      includeCoarseSieves: false,
      panValue: SIEVE_SAMPLE_PRESETS.river_zone2.panValue,
      values: { ...SIEVE_SAMPLE_PRESETS.river_zone2.values }
    };

    this._meshState = {
      presetId: 'm_40_70',
      mode: 'mesh',
      minVal: 40,
      maxVal: 70,
      tightness: 'standard',
      aggregateType: 'quartz_sand'
    };

    this._root = null;
    this._pdfjsPromise = null;
    this._tesseractPromise = null;
  }

  _ensureRoot() {
    if (this._root) return this._root;
    let el = document.getElementById('material-import-modal-root');
    if (!el) {
      el = document.createElement('div');
      el.id = 'material-import-modal-root';
      document.body.appendChild(el);
    }
    this._root = el;
    return el;
  }

  open(initialMode = 'file') {
    this.isOpen = true;
    this.errorMsg = '';
    this.activeMode = ['file', 'sieve', 'mesh'].includes(initialMode) ? initialMode : 'file';
    if (this.activeMode === 'sieve') {
      this._applySieveCalculation(false);
    } else if (this.activeMode === 'mesh') {
      this._applyMeshCalculation(false);
    }
    this.render();
  }

  close() {
    this.isOpen = false;
    if (this.imagePreviewUrl) {
      URL.revokeObjectURL(this.imagePreviewUrl);
      this.imagePreviewUrl = null;
    }
    if (this._root) {
      this._root.innerHTML = '';
    }
  }

  _getSieveSizes() {
    return this._sieveState.includeCoarseSieves
      ? [...COARSE_EXTRA_SIEVE_ROWS_MM, ...STANDARD_SIEVE_ROWS_MM]
      : [...STANDARD_SIEVE_ROWS_MM];
  }

  _applySieveCalculation(shouldRender = true) {
    const sizes = this._getSieveSizes();
    const rows = sizes.map(sieveMm => ({
      sieveMm,
      value: this._sieveState.values[sieveMm] ?? 0
    }));
    const res = computeSieveAnalysis({
      rows,
      inputMode: this._sieveState.inputMode,
      panValue: this._sieveState.panValue,
      aggregateType: this._sieveState.aggregateType
    });
    this.parsedResult = res;
    this.formState = { ...res.materialSpec };
    if (shouldRender) {
      this.render();
    }
    return res;
  }

  _applyMeshCalculation(shouldRender = true) {
    const res = computeMeshOrRangeGradation({
      mode: this._meshState.mode,
      minVal: this._meshState.minVal,
      maxVal: this._meshState.maxVal,
      tightness: this._meshState.tightness,
      aggregateType: this._meshState.aggregateType
    });
    this.parsedResult = res;
    this.formState = { ...res.materialSpec };
    if (shouldRender) {
      this.render();
    }
    return res;
  }

  async _loadPdfJs() {
    if (!this._pdfjsPromise) {
      this._pdfjsPromise = import('../../vendor/pdfjs/pdf.min.mjs').then(mod => {
        if (mod.GlobalWorkerOptions) {
          mod.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdfjs/pdf.worker.min.mjs', window.location.href).href;
        }
        return mod;
      });
    }
    return this._pdfjsPromise;
  }

  async _loadTesseract() {
    if (!this._tesseractPromise) {
      this._tesseractPromise = import('../../vendor/tesseract/tesseract.esm.min.js').then(mod => mod.default || mod);
    }
    return this._tesseractPromise;
  }

  async _resolveTessLangPath() {
    try {
      const localCheck = await fetch('./vendor/tesseract/tessdata/eng.traineddata.gz', { method: 'HEAD' });
      if (localCheck.ok) {
        return new URL('./vendor/tesseract/tessdata', window.location.href).href;
      }
    } catch {
      // 忽略本地字库探测异常，回退至标准公共镜像
    }
    return 'https://tessdata.projectnaptha.com/4.0.0_fast';
  }

  async _runLocalOcr(imageSource, sourceType = 'ocr_image') {
    const Tesseract = await this._loadTesseract();
    const langPath = await this._resolveTessLangPath();
    const workerPath = new URL('./vendor/tesseract/worker.min.js', window.location.href).href;
    const corePath = new URL('./vendor/tesseract', window.location.href).href;

    let worker = null;
    try {
      worker = await Tesseract.createWorker('chi_sim+eng', 1, {
        workerPath,
        corePath,
        langPath,
        logger: m => {
          if (m && typeof m.progress === 'number') {
            this.progressPct = Math.max(10, Math.min(96, Math.round(m.progress * 100)));
            const statusLabel = m.status === 'recognizing text'
              ? '正在本地 OCR 识别文字与数字'
              : m.status === 'loading language traineddata'
                ? '正在加载中英文 OCR 字库 (首次需缓存)'
                : '正在初始化本地 OCR 引擎';
            this._updateProgressUI(this.progressPct, `${statusLabel}... ${this.progressPct}%`);
          }
        }
      });

      const ret = await worker.recognize(imageSource);
      const rawText = ret?.data?.text || '';
      return parseReportText(rawText, this.fileName, { sourceType });
    } finally {
      if (worker) {
        try {
          await worker.terminate();
        } catch {
          // 忽略销毁异常
        }
      }
    }
  }

  async handleFile(file) {
    if (!file) return;
    const lowerName = file.name.toLowerCase();
    this.fileName = file.name;
    this.errorMsg = '';
    this.isProcessing = true;
    this.progressPct = 10;
    this.statusText = '正在读取文件...';
    if (this.imagePreviewUrl) {
      URL.revokeObjectURL(this.imagePreviewUrl);
      this.imagePreviewUrl = null;
    }
    this.render();

    try {
      let result = null;

      if (lowerName.endsWith('.pdf')) {
        this._updateProgressUI(25, '正在加载本地矢量 PDF 解析器...');
        const pdfjsLib = await this._loadPdfJs();
        const buf = await file.arrayBuffer();
        const cMapUrl = new URL('./vendor/pdfjs/cmaps/', window.location.href).href;
        const pdfDoc = await pdfjsLib.getDocument({
          data: new Uint8Array(buf),
          cMapUrl,
          cMapPacked: true
        }).promise;

        this._updateProgressUI(55, `正在提取矢量 PDF 文本与表格坐标 (共 ${pdfDoc.numPages} 页)...`);
        const maxPages = Math.min(3, pdfDoc.numPages);
        const textItems = [];

        for (let p = 1; p <= maxPages; p++) {
          const page = await pdfDoc.getPage(p);
          const viewport = page.getViewport({ scale: 1.0 });
          const content = await page.getTextContent();
          for (const item of content.items) {
            if (!item.str || !item.str.trim()) continue;
            const tx = item.transform || [1, 0, 0, 1, 0, 0];
            textItems.push({
              str: item.str,
              x: tx[4],
              y: viewport.height - tx[5],
              width: item.width || 0,
              height: Math.max(4, Math.hypot(tx[2], tx[3]) || item.height || 10),
              page: p
            });
          }
        }

        result = parseVectorPdfItems(textItems, file.name);

        if (result.isScannedPdf) {
          this._updateProgressUI(20, '未检测到 PDF 矢量文本层，正渲染高清图像并切换本地 OCR...');
          const firstPage = await pdfDoc.getPage(1);
          const ocrViewport = firstPage.getViewport({ scale: 2.2 });
          const offCanvas = document.createElement('canvas');
          offCanvas.width = Math.round(ocrViewport.width);
          offCanvas.height = Math.round(ocrViewport.height);
          const ctx = offCanvas.getContext('2d');
          await firstPage.render({ canvasContext: ctx, viewport: ocrViewport }).promise;
          this.imagePreviewUrl = offCanvas.toDataURL('image/png');
          try {
            result = await this._runLocalOcr(offCanvas, 'ocr_pdf');
            result.warnings.unshift('该 PDF 无矢量文本层，已自动使用本地 OCR 识别。建议优先导入粒度仪直接导出的矢量 PDF。');
          } catch (ocrErr) {
            result = this._buildEmptyFallbackResult(file.name, 'ocr_pdf', `扫描件 PDF 本地 OCR 初始化失败：${ocrErr.message || '离线无法下载语言包'}。您可直接在左侧手动填写 D10/D50/D90 或粘贴两列级配数据创建材料。`);
          }
        }
      } else if (/\.(png|jpe?g|webp|bmp)$/i.test(lowerName)) {
        this.imagePreviewUrl = URL.createObjectURL(file);
        this._updateProgressUI(15, '正在启动本地 Tesseract OCR 引擎...');
        try {
          result = await this._runLocalOcr(file, 'ocr_image');
        } catch (ocrErr) {
          result = this._buildEmptyFallbackResult(file.name, 'ocr_image', `图片 OCR 引擎加载失败：${ocrErr.message || '离线环境下缺少本地语言包'}。您可在左侧直接填写 D10/D50/D90 或在右侧粘贴粒度数据，也可导出矢量 PDF 后导入。`);
        }
      } else if (/\.(csv|txt|tsv)$/i.test(lowerName)) {
        this._updateProgressUI(60, '正在解析文本级配数据...');
        const text = await file.text();
        result = parseReportText(text, file.name, { sourceType: 'text_csv' });
      } else {
        throw new Error('不支持的文件格式，请选择 PDF、PNG/JPG/WebP 图片或 CSV/TXT 级配文件');
      }

      this.parsedResult = result;
      this.formState = { ...result.materialSpec };
      this.isProcessing = false;
      this.progressPct = 100;
      this.statusText = '解析完成';
      this.render();
      const meshRangeEl = this._root.querySelector('#mesh-um-range-label');
    if (meshRangeEl && res.rangeSummary) {
      meshRangeEl.textContent = `当前换算范围: ${res.rangeSummary.dLowUm.toFixed(0)} ~ ${res.rangeSummary.dHighUm.toFixed(0)} μm`;
    }
    this._drawPreviewChart();
    } catch (err) {
      console.error('[MaterialImportModal] 解析失败:', err);
      this.isProcessing = false;
      this.errorMsg = err?.message || '文件读取或解析失败，请确认文件未损坏';
      this.render();
    }
  }

  _buildEmptyFallbackResult(fileName, sourceType, warnText) {
    const base = parseReportText('', fileName, { sourceType });
    base.warnings = [warnText];
    base.confidence = 'low';
    base.confidenceReason = 'OCR 不可用，请手动核对填写或粘贴两列粒度数据';
    return base;
  }

  _updateProgressUI(pct, text) {
    this.progressPct = pct;
    this.statusText = text;
    if (!this._root) return;
    const bar = this._root.querySelector('#import-progress-bar');
    const lbl = this._root.querySelector('#import-progress-text');
    if (bar) bar.style.width = `${pct}%`;
    if (lbl) lbl.textContent = text;
  }

  _syncFormFromInputs() {
    if (!this._root || !this.formState) return;
    const q = sel => this._root.querySelector(sel);
    this.formState.name = (q('#imp-name')?.value || '导入原材料').trim();
    this.formState.category = q('#imp-category')?.value || 'powder';
    this.formState.massKg = Math.max(0, Number(q('#imp-mass')?.value) || 0);
    this.formState.density = Math.max(0.4, Number(q('#imp-density')?.value) || 2.65);

    if (this.formState.category === 'aggregate') {
      const rockEl = q('#imp-rock-strength');
      if (rockEl) {
        this.formState.rockStrengthMPa = Math.max(30, Number(rockEl.value) || 170);
      }
      this.formState.activityIndex = 0;
    } else {
      const actEl = q('#imp-activity');
      if (actEl) {
        this.formState.activityIndex = Math.max(0, Number(actEl.value) || 0);
      }
    }

    this.formState.color = q('#imp-color')?.value || '#10b981';
    this.formState.d10 = Math.max(0.01, Number(q('#imp-d10')?.value) || 1);
    this.formState.d50 = Math.max(this.formState.d10 + 0.01, Number(q('#imp-d50')?.value) || 10);
    this.formState.d90 = Math.max(this.formState.d50 + 0.02, Number(q('#imp-d90')?.value) || 30);
    const betVal = Number(q('#imp-bet')?.value);
    this.formState.betSSA = Number.isFinite(betVal) && betVal > 0 ? betVal : undefined;
    this.formState.isBinder = Boolean(q('#imp-isbinder')?.checked);
    const useMeas = q('#imp-use-measured');
    if (useMeas) {
      this.formState.useMeasuredCurve = Boolean(useMeas.checked);
    }

    const morph = q('#imp-morph')?.value || 'sub_angular';
    const sph = Number(q('#imp-sphericity')?.value);
    const ar = Number(q('#imp-aspect')?.value);
    const ang = Number(q('#imp-angularity')?.value);
    this.formState.particleShape = {
      morphology: morph,
      sphericity: Number.isFinite(sph) ? sph : 0.77,
      aspectRatio: Number.isFinite(ar) ? ar : 1.34,
      angularity: Number.isFinite(ang) ? ang : 0.50
    };
  }

  _syncPreviewDomAfterCalc() {
    if (!this._root || !this.formState || !this.parsedResult) return;
    const f = this.formState;
    const res = this.parsedResult;
    const setVal = (sel, v) => {
      const el = this._root.querySelector(sel);
      if (el && document.activeElement !== el) el.value = v;
    };
    setVal('#imp-name', f.name);
    setVal('#imp-d10', f.d10);
    setVal('#imp-d50', f.d50);
    setVal('#imp-d90', f.d90);
    setVal('#imp-density', f.density);
    setVal('#imp-mass', f.massKg);
    setVal('#imp-rock-strength', f.rockStrengthMPa ?? 170);

    const confEl = this._root.querySelector('#imp-confidence-badge');
    if (confEl) {
      confEl.textContent = res.confidenceReason || '已计算';
    }
    const curveCountEl = this._root.querySelector('#imp-curve-count-label');
    if (curveCountEl) {
      curveCountEl.textContent = `实测曲线 (${f.measuredCurve?.length || 0}点)`;
    }
    const useMeasText = this._root.querySelector('#imp-use-measured-label');
    if (useMeasText) {
      useMeasText.textContent = `启用完整实测级配曲线 (${f.measuredCurve?.length || 0} 点) 参与 MAA/CPM 数学计算`;
    }
    const notesEl = this._root.querySelector('#imp-notes-container');
    if (notesEl) {
      notesEl.innerHTML = `
        ${(res.warnings || []).map(w => `<div class="import-warn-box">⚠ ${w}</div>`).join('')}
        ${(res.notes || []).map(n => `<div class="import-note-box">✓ ${n}</div>`).join('')}
      `;
    }
    const meshRangeEl = this._root.querySelector('#mesh-um-range-label');
    if (meshRangeEl && res.rangeSummary) {
      meshRangeEl.textContent = `当前换算范围: ${res.rangeSummary.dLowUm.toFixed(0)} ~ ${res.rangeSummary.dHighUm.toFixed(0)} μm`;
    }
    this._drawPreviewChart();
  }

  _drawPreviewChart() {
    if (!this._root || !this.formState) return;
    const canvas = this._root.querySelector('#import-psd-preview-canvas');
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const cssW = canvas.clientWidth || 380;
    const cssH = canvas.clientHeight || 175;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);

    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    const pad = { top: 14, right: 14, bottom: 26, left: 36 };
    const w = cssW - pad.left - pad.right;
    const h = cssH - pad.top - pad.bottom;

    ctx.fillStyle = '#020617';
    ctx.fillRect(0, 0, cssW, cssH);

    const minLog = Math.log10(0.02);
    const maxLog = Math.log10(10000);
    const xOf = d => pad.left + ((Math.log10(Math.max(0.02, Math.min(10000, d))) - minLog) / (maxLog - minLog)) * w;
    const yOf = pct => pad.top + h - (Math.max(0, Math.min(100, pct)) / 100) * h;

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.lineWidth = 1;
    for (const pct of [0, 25, 50, 75, 100]) {
      const y = yOf(pct);
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + w, y);
      ctx.stroke();
      ctx.fillStyle = '#64748b';
      ctx.font = '10px ui-monospace, monospace';
      ctx.textAlign = 'right';
      ctx.fillText(`${pct}%`, pad.left - 5, y + 3);
    }

    for (const dTick of [0.1, 1, 10, 100, 1000, 10000]) {
      const x = xOf(dTick);
      ctx.beginPath();
      ctx.moveTo(x, pad.top);
      ctx.lineTo(x, pad.top + h);
      ctx.stroke();
      ctx.fillStyle = '#64748b';
      ctx.font = '10px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(dTick >= 1000 ? `${dTick / 1000}mm` : `${dTick}`, x, pad.top + h + 14);
    }

    const { d10, d50, d90, measuredCurve, useMeasuredCurve } = this.formState;
    for (const [label, val, col] of [['D10', d10, 'rgba(56,189,248,0.4)'], ['D50', d50, 'rgba(16,185,129,0.55)'], ['D90', d90, 'rgba(251,191,36,0.4)']]) {
      if (!val || val <= 0) continue;
      const x = xOf(val);
      ctx.save();
      ctx.strokeStyle = col;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(x, pad.top);
      ctx.lineTo(x, pad.top + h);
      ctx.stroke();
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '10px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(label, x, pad.top + 10);
      ctx.restore();
    }

    const rrCurve = calcRosinRammlerCurve({ d10, d50, d90 }, PREVIEW_SIEVE_AXIS);
    ctx.save();
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    PREVIEW_SIEVE_AXIS.forEach((d, idx) => {
      const x = xOf(d);
      const y = yOf(rrCurve[idx]);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.restore();

    if (Array.isArray(measuredCurve) && measuredCurve.length >= 4) {
      const interp = interpolateMeasuredCurve(measuredCurve, PREVIEW_SIEVE_AXIS);
      ctx.save();
      ctx.strokeStyle = useMeasuredCurve ? '#22d3ee' : 'rgba(34, 211, 238, 0.35)';
      ctx.lineWidth = useMeasuredCurve ? 2.4 : 1.5;
      ctx.beginPath();
      PREVIEW_SIEVE_AXIS.forEach((d, idx) => {
        const x = xOf(d);
        const y = yOf(interp[idx]);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();

      if (useMeasuredCurve && measuredCurve.length <= 120) {
        ctx.fillStyle = '#67e8f9';
        for (const pt of measuredCurve) {
          ctx.beginPath();
          ctx.arc(xOf(pt.d), yOf(pt.pct), 2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }
  }

  _renderFileTab() {
    return `
      <!-- 矢量 PDF 醒目提醒横幅 -->
      <div class="import-vector-tip flex-shrink-0">
        <div class="flex items-start gap-2.5 text-xs">
          <span class="text-cyan-400 font-bold text-sm leading-none mt-0.5">ⓘ</span>
          <div class="space-y-1 text-slate-200 leading-relaxed">
            <div>
              <strong class="text-cyan-300">强烈建议优先上传矢量 PDF：</strong>
              马尔文 (Mastersizer)、丹东百特、欧美克、堀场等粒度仪直接导出的原生 PDF 含精确文本坐标，可<strong class="text-emerald-300">完全离线毫秒级 99%+ 精准解析</strong> D10/D50/D90、比表面积及多栏完整实测级配表。
            </div>
            <div class="text-slate-400 text-[11px]">
              支持格式：<code class="text-cyan-300">.pdf</code> (矢量PDF / 扫描件)、<code class="text-amber-300">.png / .jpg / .webp</code> (调用本地 OCR，密集小字表格请预览核对)、<code class="text-emerald-300">.csv / .txt</code> (两列粒度表)。
            </div>
          </div>
        </div>
      </div>

      <!-- 拖拽上传区 -->
      <div id="import-dropzone" class="import-dropzone">
        <input type="file" id="import-file-input" accept=".pdf,.png,.jpg,.jpeg,.webp,.bmp,.csv,.txt,.tsv" class="hidden" />
        <div class="flex items-center justify-between gap-3 flex-wrap">
          <div class="flex items-center gap-3 min-w-0">
            <div class="w-10 h-10 rounded-xl bg-cyan-950/70 border border-cyan-500/40 flex items-center justify-center text-cyan-300 flex-shrink-0 font-bold">
              PDF
            </div>
            <div class="min-w-0">
              <div class="text-xs font-bold text-slate-100 truncate">
                ${this.fileName ? `当前文件：${this.fileName}` : '点击选择或将粒度检测报告拖放到此处'}
              </div>
              <div class="text-[11px] text-slate-400">
                ${this.isProcessing ? this.statusText : '解析全程在本地浏览器完成，不上传任何实验数据'}
              </div>
            </div>
          </div>
          <div class="flex items-center gap-2 flex-shrink-0">
            <button type="button" id="btn-pick-import-file" class="h-8 px-3 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold transition cursor-pointer">
              ${this.fileName ? '重新选择文件' : '选择 PDF / 图片'}
            </button>
            ${!this.formState ? `
              <button type="button" id="btn-manual-blank-import" class="h-8 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-medium transition cursor-pointer">
                直接粘贴/手动输入
              </button>
            ` : ''}
          </div>
        </div>

        ${this.isProcessing ? `
          <div class="mt-2.5 space-y-1">
            <div class="w-full h-2 bg-slate-900 rounded-full overflow-hidden border border-slate-800">
              <div id="import-progress-bar" class="h-full bg-gradient-to-r from-cyan-500 to-emerald-400 transition-all" style="width: ${this.progressPct}%"></div>
            </div>
            <div id="import-progress-text" class="text-[11px] font-mono text-cyan-300">${this.statusText}</div>
          </div>
        ` : ''}
      </div>
    `;
  }

  _renderSieveTab() {
    const s = this._sieveState;
    const summary = this.parsedResult?.sieveSummary || { rows: [], finenessModulus: null, finenessLabel: '--', gradationZone: '待输入' };
    const modeLabels = {
      mass_g: '筛余质量 (g)',
      individual_pct: '分计筛余 (%)',
      cum_retained_pct: '累计筛余 (%)',
      cum_passing_pct: '累计通过 (%)'
    };
    const showPan = s.inputMode === 'mass_g' || s.inputMode === 'individual_pct';
    const sizes = this._getSieveSizes();
    const rowMap = new Map((summary.rows || []).map(r => [r.sieveMm, r]));

    return `
      <div class="bg-slate-900/80 p-3 rounded-xl border border-slate-800 space-y-2.5 text-xs">
        <!-- 顶部控制行：骨料类型 + 快捷示例 + 输入模式 -->
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2 flex-wrap">
            <label class="text-slate-400">骨料类型:</label>
            <select id="sieve-agg-type" class="h-7 px-2 bg-slate-950 border border-slate-700 rounded-md text-slate-100 text-xs">
              ${Object.values(AGGREGATE_TYPE_PRESETS).map(p => `
                <option value="${p.id}" ${p.id === s.aggregateType ? 'selected' : ''}>${p.label}</option>
              `).join('')}
            </select>
            <label class="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer ml-1">
              <input type="checkbox" id="sieve-include-coarse" class="accent-cyan-500 w-3.5 h-3.5" ${s.includeCoarseSieves ? 'checked' : ''} />
              <span>含粗骨料筛档(16/13.2mm)</span>
            </label>
          </div>
          <div class="flex items-center gap-1.5 flex-wrap">
            <span class="text-[11px] text-slate-400">示例填充:</span>
            ${Object.values(SIEVE_SAMPLE_PRESETS).map(sp => `
              <button type="button" data-sieve-sample="${sp.id}" class="preset-chip ${s.sampleId === sp.id ? 'active' : ''}">${sp.label}</button>
            `).join('')}
          </div>
        </div>

        <!-- 输入模式切换胶囊 -->
        <div class="flex items-center justify-between gap-2 flex-wrap border-t border-slate-800 pt-2">
          <div class="flex items-center gap-1 bg-slate-950 p-1 rounded-lg border border-slate-800">
            ${Object.entries(modeLabels).map(([mKey, mLabel]) => `
              <button type="button" data-sieve-mode="${mKey}" class="px-2 py-1 rounded text-[11px] font-medium transition cursor-pointer ${
                s.inputMode === mKey ? 'bg-cyan-500 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'
              }">${mLabel}</button>
            `).join('')}
          </div>
          <div class="flex items-center gap-2 font-mono text-[11px]">
            <span class="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-cyan-300">
              细度模数 M<sub>x</sub>: <strong id="sieve-mx-val">${summary.finenessModulus !== null ? summary.finenessModulus.toFixed(2) : '--'}</strong> (${summary.finenessLabel})
            </span>
            <span id="sieve-zone-val" class="px-2 py-0.5 rounded bg-emerald-950/60 border border-emerald-800 text-emerald-300">
              ${summary.gradationZone}
            </span>
          </div>
        </div>

        <!-- 紧凑型标准方孔筛数据表 -->
        <div class="overflow-x-auto">
          <table class="sieve-table">
            <thead>
              <tr>
                <th>标准方孔筛 (mm)</th>
                <th>${modeLabels[s.inputMode]}</th>
                <th>分计筛余 a<sub>i</sub> (%)</th>
                <th>累计筛余 A<sub>i</sub> (%)</th>
                <th>累计通过率 P<sub>i</sub> (%)</th>
              </tr>
            </thead>
            <tbody>
              ${sizes.map(sz => {
                const r = rowMap.get(sz) || { individualPct: 0, cumRetainedPct: 0, cumPassingPct: 100 };
                const val = s.values[sz] ?? 0;
                return `
                  <tr>
                    <td class="font-mono font-bold text-slate-200">${sz >= 1 ? sz.toFixed(2).replace(/\.00$/, '') : sz} mm</td>
                    <td>
                      <input type="number" step="any" min="0" data-sieve-input="${sz}" value="${val}" class="sieve-input" />
                    </td>
                    <td class="font-mono text-slate-400" data-sieve-ind="${sz}">${r.individualPct.toFixed(1)}%</td>
                    <td class="font-mono text-amber-300" data-sieve-cumret="${sz}">${r.cumRetainedPct.toFixed(1)}%</td>
                    <td class="font-mono font-bold text-cyan-300" data-sieve-pass="${sz}">${r.cumPassingPct.toFixed(1)}%</td>
                  </tr>
                `;
              }).join('')}
              ${showPan ? `
                <tr>
                  <td class="font-mono text-slate-400">筛底 (&lt;0.075 mm)</td>
                  <td>
                    <input type="number" step="any" min="0" id="sieve-pan-input" value="${s.panValue}" class="sieve-input" />
                  </td>
                  <td colspan="3" class="text-[11px] text-slate-400 text-left pl-2">
                    ${s.inputMode === 'mass_g' ? '称重法建议填入筛底细粉质量 (g)，以保证总质量与通过率精确闭合' : '可选填筛底细粉比例 (%)，未填满 100% 时剩余部分自动计入筛底'}
                  </td>
                </tr>
              ` : ''}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  _renderMeshTab() {
    const m = this._meshState;
    const d1Preview = m.mode === 'mesh' ? meshToMicrons(Math.max(m.minVal, m.maxVal)) : Math.min(m.minVal, m.maxVal) * 1000;
    const d2Preview = m.mode === 'mesh' ? meshToMicrons(Math.min(m.minVal, m.maxVal)) : Math.max(m.minVal, m.maxVal) * 1000;

    return `
      <div class="bg-slate-900/80 p-3 rounded-xl border border-slate-800 space-y-3 text-xs">
        <!-- 常用商品石英砂目数 & 粒径档位一键胶囊 -->
        <div class="space-y-1.5">
          <div class="flex items-center justify-between text-[11px] text-slate-400">
            <span class="font-semibold text-slate-200">常用石英砂目数 / 骨料粒径档一键选择</span>
            <span id="mesh-um-range-label" class="font-mono text-cyan-300">当前换算范围: ${d1Preview.toFixed(0)} ~ ${d2Preview.toFixed(0)} μm</span>
          </div>
          <div class="flex flex-wrap gap-1.5">
            ${COMMON_MESH_RANGE_PRESETS.map(p => `
              <button type="button" data-mesh-preset="${p.id}" class="preset-chip ${m.presetId === p.id ? 'active' : ''}">${p.label}</button>
            `).join('')}
          </div>
        </div>

        <!-- 自定义区间与筛分严密度控制 -->
        <div class="mesh-controls-grid pt-2 border-t border-slate-800 items-end">
          <div>
            <label class="text-slate-400 block mb-0.5">区间模式</label>
            <select id="mesh-mode-select" class="w-full h-8 px-2 bg-slate-950 border border-slate-700 rounded-md text-slate-100 text-xs">
              <option value="mesh" ${m.mode === 'mesh' ? 'selected' : ''}>目数 (Mesh)</option>
              <option value="mm" ${m.mode === 'mm' ? 'selected' : ''}>粒径 (mm)</option>
            </select>
          </div>
          <div>
            <label class="text-slate-400 block mb-0.5">${m.mode === 'mesh' ? '起始目数 (粗端)' : '下限粒径 (mm)'}</label>
            <input type="number" step="any" min="0.01" id="mesh-min-val" value="${m.minVal}"
              class="w-full h-8 px-2 bg-slate-950 border border-slate-700 rounded-md text-cyan-300 font-mono" />
          </div>
          <div>
            <label class="text-slate-400 block mb-0.5">${m.mode === 'mesh' ? '截止目数 (细端)' : '上限粒径 (mm)'}</label>
            <input type="number" step="any" min="0.01" id="mesh-max-val" value="${m.maxVal}"
              class="w-full h-8 px-2 bg-slate-950 border border-slate-700 rounded-md text-cyan-300 font-mono" />
          </div>
          <div>
            <label class="text-slate-400 block mb-0.5">骨料类型</label>
            <select id="mesh-agg-type" class="w-full h-8 px-1.5 bg-slate-950 border border-slate-700 rounded-md text-slate-100 text-xs">
              ${Object.values(AGGREGATE_TYPE_PRESETS).map(p => `
                <option value="${p.id}" ${p.id === m.aggregateType ? 'selected' : ''}>${p.label}</option>
              `).join('')}
            </select>
          </div>
          <div>
            <label class="text-slate-400 block mb-0.5">筛分严密度</label>
            <select id="mesh-tightness" class="w-full h-8 px-1.5 bg-slate-950 border border-slate-700 rounded-md text-slate-100 text-xs">
              <option value="strict" ${m.tightness === 'strict' ? 'selected' : ''}>精筛窄级配 (5~95%)</option>
              <option value="standard" ${m.tightness === 'standard' ? 'selected' : ''}>常规商用 (8~92%)</option>
              <option value="wide" ${m.tightness === 'wide' ? 'selected' : ''}>宽级配 (12~88%)</option>
            </select>
          </div>
        </div>
      </div>
    `;
  }

  render() {
    if (!this.isOpen) return;
    const root = this._ensureRoot();
    const res = this.parsedResult;
    const f = this.formState;

    const confBadgeClass = res?.confidence === 'high'
      ? 'import-conf-high'
      : res?.confidence === 'medium'
        ? 'import-conf-medium'
        : 'import-conf-low';

    root.innerHTML = `
      <div class="import-modal-backdrop" id="import-modal-backdrop">
        <div class="import-modal-card" role="dialog" aria-modal="true" aria-label="导入原材料报告或骨料级配">
          <!-- 头部 -->
          <div class="flex items-center justify-between border-b border-slate-800 pb-2.5 flex-shrink-0 gap-2 flex-wrap">
            <div class="flex items-center gap-2.5">
              <span class="w-2.5 h-2.5 rounded-full bg-cyan-400"></span>
              <h2 class="text-sm font-bold text-slate-100">原材料导入与骨料级配快速创建</h2>
              <span class="px-2 py-0.5 text-[11px] rounded-full bg-emerald-950/70 text-emerald-300 border border-emerald-500/40 font-semibold">
                ✨ 推荐矢量 PDF / 国标筛分
              </span>
            </div>
            <button id="btn-close-import-modal" class="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white flex items-center justify-center text-xs transition cursor-pointer">✕</button>
          </div>

          <!-- 顶部 3 模式切换导航 -->
          <div class="import-mode-tabs flex-shrink-0">
            <button type="button" data-import-mode="file" class="import-mode-tab ${this.activeMode === 'file' ? 'active' : ''}">
              📄 PDF / 图片报告
            </button>
            <button type="button" data-import-mode="sieve" class="import-mode-tab ${this.activeMode === 'sieve' ? 'active' : ''}">
              📊 骨料国标筛分表
            </button>
            <button type="button" data-import-mode="mesh" class="import-mode-tab ${this.activeMode === 'mesh' ? 'active' : ''}">
              ⚡ 目数 / 粒径速算
            </button>
          </div>

          <!-- 主体内容滚动区 -->
          <div class="flex-1 overflow-y-auto custom-scroll space-y-3 pr-1">
            ${this.activeMode === 'file' ? this._renderFileTab() : ''}
            ${this.activeMode === 'sieve' ? this._renderSieveTab() : ''}
            ${this.activeMode === 'mesh' ? this._renderMeshTab() : ''}

            ${this.errorMsg ? `
              <div class="import-error-box">
                ⚠️ ${this.errorMsg}
              </div>
            ` : ''}

            ${f ? `
              <!-- 共享双栏：左编辑参数 + 右级配预览与校验 -->
              <div class="import-two-col">
                <!-- 左栏：材料属性表单 -->
                <div class="bg-slate-900/80 p-3.5 rounded-xl border border-slate-800 space-y-2.5 text-xs">
                  <div class="flex items-center justify-between border-b border-slate-800 pb-2">
                    <span class="font-bold text-slate-100">1. 提取属性与智能推断</span>
                    <span class="px-2 py-0.5 rounded bg-cyan-950 text-cyan-300 border border-cyan-800 text-[11px] font-medium">
                      匹配: ${f.matchedLabel || '自定义材料'}
                    </span>
                  </div>

                  <div class="grid grid-cols-2 gap-2">
                    <div>
                      <label class="text-slate-400 block mb-0.5">材料名称</label>
                      <input type="text" id="imp-name" value="${String(f.name || '').replace(/"/g, '&quot;')}"
                        class="w-full h-8 px-2 bg-slate-950 border border-slate-700 rounded-md text-slate-100 outline-none focus:border-cyan-500" />
                    </div>
                    <div>
                      <label class="text-slate-400 block mb-0.5">材料类别</label>
                      <select id="imp-category" class="w-full h-8 px-2 bg-slate-950 border border-slate-700 rounded-md text-slate-100 outline-none">
                        <option value="powder" ${f.category === 'powder' ? 'selected' : ''}>粉体 / 胶凝 / 微粉</option>
                        <option value="aggregate" ${f.category === 'aggregate' ? 'selected' : ''}>骨料 / 砂 / 粗骨料</option>
                      </select>
                    </div>
                  </div>

                  <div class="grid grid-cols-3 gap-2">
                    <div>
                      <label class="text-slate-400 block mb-0.5">D10 (μm)</label>
                      <input type="number" id="imp-d10" step="0.01" min="0.01" value="${f.d10}"
                        class="w-full h-7 px-2 bg-slate-950 border border-slate-700 rounded-md text-cyan-300 font-mono" />
                    </div>
                    <div>
                      <label class="text-slate-400 block mb-0.5">D50 中位径(μm)</label>
                      <input type="number" id="imp-d50" step="0.01" min="0.02" value="${f.d50}"
                        class="w-full h-7 px-2 bg-slate-950 border border-slate-700 rounded-md text-emerald-300 font-mono font-bold" />
                    </div>
                    <div>
                      <label class="text-slate-400 block mb-0.5">D90 (μm)</label>
                      <input type="number" id="imp-d90" step="0.01" min="0.05" value="${f.d90}"
                        class="w-full h-7 px-2 bg-slate-950 border border-slate-700 rounded-md text-amber-300 font-mono" />
                    </div>
                  </div>

                  <div class="grid grid-cols-4 gap-2">
                    <div>
                      <label class="text-slate-400 block mb-0.5">密度(g/cm³)</label>
                      <input type="number" id="imp-density" step="0.01" min="0.5" max="8.0" value="${f.density}"
                        class="w-full h-7 px-1.5 bg-slate-950 border border-slate-700 rounded-md text-cyan-300 font-mono" />
                    </div>
                    <div>
                      <label class="text-slate-400 block mb-0.5">掺量(kg/m³)</label>
                      <input type="number" id="imp-mass" step="5" min="0" max="1500" value="${f.massKg}"
                        class="w-full h-7 px-1.5 bg-slate-950 border border-slate-700 rounded-md text-cyan-300 font-mono" />
                    </div>
                    ${f.category === 'aggregate' ? `
                      <div>
                        <label class="text-slate-400 block mb-0.5" title="骨料母岩单轴抗压强度 (MPa)">母岩(MPa)</label>
                        <input type="number" id="imp-rock-strength" step="5" min="40" max="300" value="${f.rockStrengthMPa ?? 170}"
                          class="w-full h-7 px-1.5 bg-slate-950 border border-slate-700 rounded-md text-amber-300 font-mono" />
                      </div>
                    ` : `
                      <div>
                        <label class="text-slate-400 block mb-0.5">活性指数 γ</label>
                        <input type="number" id="imp-activity" step="0.05" min="0" max="3.5" value="${f.activityIndex ?? 0}"
                          class="w-full h-7 px-1.5 bg-slate-950 border border-slate-700 rounded-md text-amber-300 font-mono" />
                      </div>
                    `}
                    <div>
                      <label class="text-slate-400 block mb-0.5">渲染颜色</label>
                      <input type="color" id="imp-color" value="${f.color || '#10b981'}"
                        class="w-full h-7 bg-slate-950 border border-slate-700 rounded-md cursor-pointer" />
                    </div>
                  </div>

                  <div class="grid grid-cols-2 gap-2 items-end">
                    <div>
                      <label class="text-slate-400 block mb-0.5">比表面积 (m²/kg，可选)</label>
                      <input type="number" id="imp-bet" step="1" min="0" value="${f.betSSA || ''}" placeholder="自动按粒度计算"
                        class="w-full h-7 px-2 bg-slate-950 border border-slate-700 rounded-md text-slate-200 font-mono" />
                    </div>
                    <label class="flex items-center gap-1.5 h-7 text-slate-200 cursor-pointer">
                      <input type="checkbox" id="imp-isbinder" class="accent-cyan-500 w-4 h-4" ${f.isBinder ? 'checked' : ''} />
                      <span>计入活性胶材体系 B<sub>act</sub></span>
                    </label>
                  </div>

                  <div class="grid grid-cols-4 gap-2 pt-1.5 border-t border-slate-800">
                    <div>
                      <label class="text-slate-400 block mb-0.5">粒形</label>
                      <select id="imp-morph" class="w-full h-7 px-1 bg-slate-950 border border-slate-700 rounded-md text-slate-200 text-xs">
                        ${Object.values(PARTICLE_MORPHOLOGIES).map(m => `
                          <option value="${m.id}" ${m.id === f.particleShape?.morphology ? 'selected' : ''}>${m.shortName}</option>
                        `).join('')}
                      </select>
                    </div>
                    <div>
                      <label class="text-slate-400 block mb-0.5">球形度 Ψ</label>
                      <input type="number" id="imp-sphericity" step="0.02" min="0.45" max="1.0" value="${f.particleShape?.sphericity ?? 0.77}"
                        class="w-full h-7 px-1.5 bg-slate-950 border border-slate-700 rounded-md text-cyan-300 font-mono" />
                    </div>
                    <div>
                      <label class="text-slate-400 block mb-0.5">长宽比 AR</label>
                      <input type="number" id="imp-aspect" step="0.05" min="1.0" max="2.6" value="${f.particleShape?.aspectRatio ?? 1.34}"
                        class="w-full h-7 px-1.5 bg-slate-950 border border-slate-700 rounded-md text-amber-300 font-mono" />
                    </div>
                    <div>
                      <label class="text-slate-400 block mb-0.5">棱角 AI</label>
                      <input type="number" id="imp-angularity" step="0.05" min="0.0" max="1.0" value="${f.particleShape?.angularity ?? 0.50}"
                        class="w-full h-7 px-1.5 bg-slate-950 border border-slate-700 rounded-md text-rose-300 font-mono" />
                    </div>
                  </div>
                </div>

                <!-- 右栏：实测曲线预览与校验报告 -->
                <div class="bg-slate-900/80 p-3.5 rounded-xl border border-slate-800 space-y-2.5 text-xs flex flex-col">
                  <div class="flex items-center justify-between gap-2 border-b border-slate-800 pb-2">
                    <span class="font-bold text-slate-100">2. 实测级配曲线与交叉校验</span>
                    <span id="imp-confidence-badge" class="px-2 py-0.5 rounded border text-[11px] font-semibold ${confBadgeClass}">
                      ${res?.confidenceReason || '待确认'}
                    </span>
                  </div>

                  <!-- 曲线对比 Canvas -->
                  <div class="relative rounded-lg overflow-hidden border border-slate-800 bg-slate-950">
                    <canvas id="import-psd-preview-canvas" class="w-full" style="height: 175px;"></canvas>
                    <div class="flex items-center justify-between px-2.5 py-1 bg-slate-900/90 border-t border-slate-800 text-[11px] text-slate-300 font-mono">
                      <span class="flex items-center gap-3">
                        <span><span style="color:#22d3ee;">━━</span> <span id="imp-curve-count-label">实测曲线 (${f.measuredCurve?.length || 0}点)</span></span>
                        <span><span style="color:#f59e0b;">┄┄</span> Rosin-Rammler</span>
                      </span>
                      ${f.d32 ? `<span>D[3,2]=${f.d32}μm</span>` : ''}
                    </div>
                  </div>

                  ${Array.isArray(f.measuredCurve) && f.measuredCurve.length >= 4 ? `
                    <label class="import-toggle-banner cursor-pointer">
                      <input type="checkbox" id="imp-use-measured" class="accent-cyan-500 w-4 h-4" ${f.useMeasuredCurve ? 'checked' : ''} />
                      <span id="imp-use-measured-label">启用完整实测级配曲线 (${f.measuredCurve.length} 点) 参与 MAA/CPM 数学计算</span>
                    </label>
                  ` : ''}

                  <!-- 解析提示与警告 -->
                  <div id="imp-notes-container" class="import-notes-list text-[11px] custom-scroll">
                    ${(res?.warnings || []).map(w => `
                      <div class="import-warn-box">⚠ ${w}</div>
                    `).join('')}
                    ${(res?.notes || []).map(n => `
                      <div class="import-note-box">✓ ${n}</div>
                    `).join('')}
                  </div>

                  ${this.activeMode === 'file' && this.imagePreviewUrl ? `
                    <details class="text-[11px] text-slate-400">
                      <summary class="cursor-pointer hover:text-slate-200">查看待识别图像缩略图</summary>
                      <img src="${this.imagePreviewUrl}" alt="预览图" class="import-preview-img" />
                    </details>
                  ` : ''}

                  ${this.activeMode === 'file' ? `
                    <details class="text-[11px] text-slate-400">
                      <summary class="cursor-pointer hover:text-slate-200">查看识别原始文本 / 粘贴两列粒度表补充</summary>
                      <div class="mt-1.5 space-y-1.5">
                        <textarea id="imp-raw-text" rows="4" class="w-full p-2 bg-slate-950 border border-slate-700 rounded text-[11px] font-mono text-slate-200 outline-none" placeholder="可粘贴报告原文或两列数据，例如：&#10;0.594 0.13&#10;1.651 5.66&#10;16.427 50.17&#10;98.114 98.30">${(res?.rawText || '').replace(/</g, '&lt;')}</textarea>
                        <button type="button" id="btn-reparse-raw-text" class="h-7 px-2.5 rounded bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-slate-700 text-xs cursor-pointer">
                          ↻ 重新解析上述文本/级配表
                        </button>
                      </div>
                    </details>
                  ` : ''}
                </div>
              </div>
            ` : ''}
          </div>

          <!-- 底部操作栏 -->
          <div class="flex items-center justify-end gap-2.5 border-t border-slate-800 pt-2.5 flex-shrink-0">
            <button type="button" id="btn-cancel-import-modal" class="h-8 px-4 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium transition cursor-pointer">
              取消
            </button>
            <button type="button" id="btn-confirm-import-material" ${!f ? 'disabled' : ''} class="h-8 px-4 rounded-lg text-xs font-bold transition ${f ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950 cursor-pointer shadow' : 'bg-slate-800 text-slate-500 cursor-not-allowed'}">
              ✓ 确认创建原材料并加入体系
            </button>
          </div>
        </div>
      </div>
    `;

    this._bindEvents();
    if (f) {
      const meshRangeEl = this._root.querySelector('#mesh-um-range-label');
    if (meshRangeEl && res.rangeSummary) {
      meshRangeEl.textContent = `当前换算范围: ${res.rangeSummary.dLowUm.toFixed(0)} ~ ${res.rangeSummary.dHighUm.toFixed(0)} μm`;
    }
    this._drawPreviewChart();
    }
  }

  _bindEvents() {
    if (!this._root) return;
    const closeBtn = this._root.querySelector('#btn-close-import-modal');
    const cancelBtn = this._root.querySelector('#btn-cancel-import-modal');
    const backdrop = this._root.querySelector('#import-modal-backdrop');
    if (closeBtn) closeBtn.addEventListener('click', () => this.close());
    if (cancelBtn) cancelBtn.addEventListener('click', () => this.close());
    if (backdrop) {
      backdrop.addEventListener('click', e => {
        if (e.target === backdrop) this.close();
      });
    }

    // 顶部 3 模式切换
    this._root.querySelectorAll('[data-import-mode]').forEach(btn => {
      btn.addEventListener('click', e => {
        const mode = e.currentTarget.dataset.importMode;
        if (mode === this.activeMode) return;
        this.activeMode = mode;
        this.errorMsg = '';
        if (mode === 'sieve') {
          this._applySieveCalculation(false);
        } else if (mode === 'mesh') {
          this._applyMeshCalculation(false);
        }
        this.render();
      });
    });

    // === 模式 1：PDF/图片文件 ===
    const fileInput = this._root.querySelector('#import-file-input');
    const pickBtn = this._root.querySelector('#btn-pick-import-file');
    const dropzone = this._root.querySelector('#import-dropzone');
    if (pickBtn && fileInput) {
      pickBtn.addEventListener('click', () => fileInput.click());
    }
    if (fileInput) {
      fileInput.addEventListener('change', e => {
        const file = e.target.files?.[0];
        if (file) this.handleFile(file);
      });
    }
    if (dropzone) {
      dropzone.addEventListener('dragover', e => {
        e.preventDefault();
        dropzone.classList.add('dragover');
      });
      dropzone.addEventListener('dragleave', () => {
        dropzone.classList.remove('dragover');
      });
      dropzone.addEventListener('drop', e => {
        e.preventDefault();
        dropzone.classList.remove('dragover');
        const file = e.dataTransfer?.files?.[0];
        if (file) this.handleFile(file);
      });
    }

    const manualBtn = this._root.querySelector('#btn-manual-blank-import');
    if (manualBtn) {
      manualBtn.addEventListener('click', () => {
        const fallback = parseReportText('', '手动输入材料', { sourceType: 'text_csv' });
        fallback.warnings = ['请在右侧展开“粘贴两列粒度表补充”或直接在左侧输入 D10/D50/D90'];
        fallback.confidenceReason = '手动输入模式';
        this.parsedResult = fallback;
        this.formState = { ...fallback.materialSpec };
        this.render();
      });
    }

    // === 模式 2：骨料国标筛分表事件 ===
    const sieveAggSel = this._root.querySelector('#sieve-agg-type');
    if (sieveAggSel) {
      sieveAggSel.addEventListener('change', e => {
        this._sieveState.aggregateType = e.target.value;
        this._applySieveCalculation(true);
      });
    }
    const chkCoarse = this._root.querySelector('#sieve-include-coarse');
    if (chkCoarse) {
      chkCoarse.addEventListener('change', e => {
        this._sieveState.includeCoarseSieves = Boolean(e.target.checked);
        this._applySieveCalculation(true);
      });
    }
    this._root.querySelectorAll('[data-sieve-sample]').forEach(btn => {
      btn.addEventListener('click', e => {
        const sp = SIEVE_SAMPLE_PRESETS[e.currentTarget.dataset.sieveSample];
        if (!sp) return;
        this._sieveState = {
          sampleId: sp.id,
          aggregateType: sp.aggregateType,
          inputMode: sp.inputMode,
          includeCoarseSieves: Boolean(sp.includeCoarseSieves),
          panValue: sp.panValue,
          values: { ...sp.values }
        };
        this._applySieveCalculation(true);
      });
    });
    this._root.querySelectorAll('[data-sieve-mode]').forEach(btn => {
      btn.addEventListener('click', e => {
        const nextMode = e.currentTarget.dataset.sieveMode;
        if (nextMode === this._sieveState.inputMode) return;
        // 切换模式时顺带把当前算出的对应值填入，方便直观对照切换
        const currentRows = this.parsedResult?.sieveSummary?.rows || [];
        for (const r of currentRows) {
          if (nextMode === 'individual_pct') this._sieveState.values[r.sieveMm] = r.individualPct;
          else if (nextMode === 'cum_retained_pct') this._sieveState.values[r.sieveMm] = r.cumRetainedPct;
          else if (nextMode === 'cum_passing_pct') this._sieveState.values[r.sieveMm] = r.cumPassingPct;
        }
        this._sieveState.inputMode = nextMode;
        this._applySieveCalculation(true);
      });
    });

    const handleSieveNumberEdit = () => {
      this._sieveState.sampleId = '';
      const res = this._applySieveCalculation(false);
      // 仅就地刷新表格衍生列与下方预览，不重绘整个弹窗以保持输入框焦点
      const summary = res.sieveSummary;
      for (const r of summary.rows || []) {
        const elInd = this._root.querySelector(`[data-sieve-ind="${r.sieveMm}"]`);
        const elRet = this._root.querySelector(`[data-sieve-cumret="${r.sieveMm}"]`);
        const elPass = this._root.querySelector(`[data-sieve-pass="${r.sieveMm}"]`);
        if (elInd) elInd.textContent = `${r.individualPct.toFixed(1)}%`;
        if (elRet) elRet.textContent = `${r.cumRetainedPct.toFixed(1)}%`;
        if (elPass) elPass.textContent = `${r.cumPassingPct.toFixed(1)}%`;
      }
      const mxEl = this._root.querySelector('#sieve-mx-val');
      const zoneEl = this._root.querySelector('#sieve-zone-val');
      if (mxEl) mxEl.textContent = summary.finenessModulus !== null ? summary.finenessModulus.toFixed(2) : '--';
      if (zoneEl) zoneEl.textContent = summary.gradationZone;
      this._syncPreviewDomAfterCalc();
    };

    this._root.querySelectorAll('[data-sieve-input]').forEach(inp => {
      inp.addEventListener('input', e => {
        const sz = Number(e.target.dataset.sieveInput);
        this._sieveState.values[sz] = Math.max(0, Number(e.target.value) || 0);
        handleSieveNumberEdit();
      });
    });
    const panInput = this._root.querySelector('#sieve-pan-input');
    if (panInput) {
      panInput.addEventListener('input', e => {
        this._sieveState.panValue = Math.max(0, Number(e.target.value) || 0);
        handleSieveNumberEdit();
      });
    }

    // === 模式 3：目数 / 粒径速算事件 ===
    this._root.querySelectorAll('[data-mesh-preset]').forEach(btn => {
      btn.addEventListener('click', e => {
        const preset = COMMON_MESH_RANGE_PRESETS.find(p => p.id === e.currentTarget.dataset.meshPreset);
        if (!preset) return;
        this._meshState.presetId = preset.id;
        this._meshState.mode = preset.mode;
        this._meshState.minVal = preset.minVal;
        this._meshState.maxVal = preset.maxVal;
        this._meshState.aggregateType = preset.aggregateType;
        this._applyMeshCalculation(true);
      });
    });

    const meshModeSel = this._root.querySelector('#mesh-mode-select');
    if (meshModeSel) {
      meshModeSel.addEventListener('change', e => {
        const nextMode = e.target.value;
        this._meshState.presetId = '';
        this._meshState.mode = nextMode;
        if (nextMode === 'mesh') {
          this._meshState.minVal = 40;
          this._meshState.maxVal = 70;
        } else {
          this._meshState.minVal = 0.30;
          this._meshState.maxVal = 0.80;
        }
        this._applyMeshCalculation(true);
      });
    }

    ['#mesh-min-val', '#mesh-max-val'].forEach(sel => {
      const el = this._root.querySelector(sel);
      if (el) {
        el.addEventListener('input', () => {
          this._meshState.presetId = '';
          this._meshState.minVal = Number(this._root.querySelector('#mesh-min-val')?.value) || 1;
          this._meshState.maxVal = Number(this._root.querySelector('#mesh-max-val')?.value) || 2;
          this._applyMeshCalculation(false);
          this._syncPreviewDomAfterCalc();
        });
      }
    });

    const meshAggSel = this._root.querySelector('#mesh-agg-type');
    if (meshAggSel) {
      meshAggSel.addEventListener('change', e => {
        this._meshState.aggregateType = e.target.value;
        this._applyMeshCalculation(true);
      });
    }
    const meshTightSel = this._root.querySelector('#mesh-tightness');
    if (meshTightSel) {
      meshTightSel.addEventListener('change', e => {
        this._meshState.tightness = e.target.value;
        this._applyMeshCalculation(true);
      });
    }

    // === 共享预览区事件 ===
    const catSel = this._root.querySelector('#imp-category');
    if (catSel) {
      catSel.addEventListener('change', () => {
        this._syncFormFromInputs();
        this.render();
      });
    }

    ['#imp-d10', '#imp-d50', '#imp-d90', '#imp-use-measured'].forEach(sel => {
      const el = this._root.querySelector(sel);
      if (el) {
        el.addEventListener('input', () => {
          this._syncFormFromInputs();
          const meshRangeEl = this._root.querySelector('#mesh-um-range-label');
    if (meshRangeEl && res.rangeSummary) {
      meshRangeEl.textContent = `当前换算范围: ${res.rangeSummary.dLowUm.toFixed(0)} ~ ${res.rangeSummary.dHighUm.toFixed(0)} μm`;
    }
    this._drawPreviewChart();
        });
        el.addEventListener('change', () => {
          this._syncFormFromInputs();
          const meshRangeEl = this._root.querySelector('#mesh-um-range-label');
    if (meshRangeEl && res.rangeSummary) {
      meshRangeEl.textContent = `当前换算范围: ${res.rangeSummary.dLowUm.toFixed(0)} ~ ${res.rangeSummary.dHighUm.toFixed(0)} μm`;
    }
    this._drawPreviewChart();
        });
      }
    });

    const morphSel = this._root.querySelector('#imp-morph');
    if (morphSel) {
      morphSel.addEventListener('change', e => {
        const m = PARTICLE_MORPHOLOGIES[e.target.value];
        if (!m) return;
        const elSph = this._root.querySelector('#imp-sphericity');
        const elAr = this._root.querySelector('#imp-aspect');
        const elAng = this._root.querySelector('#imp-angularity');
        if (elSph) elSph.value = m.defaults.sphericity;
        if (elAr) elAr.value = m.defaults.aspectRatio;
        if (elAng) elAng.value = m.defaults.angularity;
      });
    }

    const reparseBtn = this._root.querySelector('#btn-reparse-raw-text');
    if (reparseBtn) {
      reparseBtn.addEventListener('click', () => {
        const rawText = this._root.querySelector('#imp-raw-text')?.value || '';
        const reparsed = parseReportText(rawText, this.fileName || '粘贴数据', { sourceType: 'text_csv' });
        this.parsedResult = reparsed;
        this.formState = { ...reparsed.materialSpec };
        this.render();
      });
    }

    const confirmBtn = this._root.querySelector('#btn-confirm-import-material');
    if (confirmBtn) {
      confirmBtn.addEventListener('click', () => {
        if (!this.formState) return;
        this._syncFormFromInputs();
        const created = this.store.addCustomMaterial(this.formState);
        this.close();
        if (this.onCreated && created) {
          this.onCreated(created);
        }
      });
    }
  }
}
