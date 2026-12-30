/**
 * 配合比 Markdown 预览与导出弹窗
 * 提供类似工程报告配合比表的直观网格预览、掺量为 0 组分自动隐藏、一键复制与下载 .md 文件。
 */

import { BENCHMARK_PRESETS } from '../core/constants.js';
import { buildMixTableData, generateMixTableMarkdown } from '../engine/mixMarkdownExporter.js';

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class MixMarkdownModal {
  constructor(store) {
    this.store = store;
    this.isOpen = false;
    this.mode = 'current'; // 'current' | 'saved' | 'compare'
    this.savedMixId = null;
    this.options = {
      useFullNames: false,
      includeMeta: true,
      includeMaterialNotes: true,
      includeMetrics: true,
      includeCurrentInCompare: true
    };
    this._copyFeedback = '';
    this._copyTimer = null;
    this._root = null;
    this._onKeyDown = e => {
      if (e.key === 'Escape' && this.isOpen) this.close();
    };
  }

  _ensureRoot() {
    if (this._root) return this._root;
    let el = document.getElementById('mix-markdown-modal-root');
    if (!el) {
      el = document.createElement('div');
      el.id = 'mix-markdown-modal-root';
      document.body.appendChild(el);
    }
    this._root = el;
    return el;
  }

  open(mode = 'current', savedMixId = null) {
    this.mode = ['current', 'saved', 'compare'].includes(mode) ? mode : 'current';
    this.savedMixId = savedMixId;
    this._copyFeedback = '';
    this.isOpen = true;
    document.addEventListener('keydown', this._onKeyDown);
    this.render();
  }

  close() {
    this.isOpen = false;
    clearTimeout(this._copyTimer);
    document.removeEventListener('keydown', this._onKeyDown);
    if (this._root) {
      this._root.innerHTML = '';
    }
  }

  _buildCurrentEntry(indexLabel = '1') {
    const state = this.store.getState();
    const activePreset = BENCHMARK_PRESETS.find(p => p.id === state.presetId);
    return {
      indexLabel,
      name: activePreset?.name || '当前配合比',
      materials: state.materials,
      analysisResult: state.analysisResult,
      waterBinderRatio: state.waterBinderRatio,
      qModulus: state.qModulus,
      curingRegime: state.curingRegime,
      compactionRegime: state.compactionRegime,
      specimenSize: state.specimenSize
    };
  }

  _buildSavedEntry(mix, indexLabel = '1') {
    const snap = mix.snapshot || {};
    return {
      indexLabel,
      name: mix.name || '已保存配合比',
      note: mix.note || '',
      materials: snap.materials || {},
      analysisResult: null,
      summary: mix.summary || null,
      waterBinderRatio: snap.waterBinderRatio,
      qModulus: snap.qModulus,
      curingRegime: snap.curingRegime,
      compactionRegime: snap.compactionRegime,
      specimenSize: snap.specimenSize
    };
  }

  _getEntries() {
    const state = this.store.getState();
    const savedMixes = state.savedMixes || [];

    if (this.mode === 'saved' && this.savedMixId) {
      const target = savedMixes.find(m => m.id === this.savedMixId);
      if (target) return [this._buildSavedEntry(target, '1')];
    }

    if (this.mode === 'compare') {
      const entries = [];
      if (this.options.includeCurrentInCompare) {
        entries.push(this._buildCurrentEntry('1'));
      }
      savedMixes.forEach(mix => {
        entries.push(this._buildSavedEntry(mix, String(entries.length + 1)));
      });
      if (entries.length > 0) return entries;
    }

    return [this._buildCurrentEntry('1')];
  }

  _getDownloadFileName() {
    const dateStr = new Date().toISOString().slice(0, 10);
    if (this.mode === 'compare') {
      return `UHPC_Mix_Compare_${dateStr}.md`;
    }
    if (this.mode === 'saved' && this.savedMixId) {
      const mix = (this.store.getState().savedMixes || []).find(m => m.id === this.savedMixId);
      const safeName = (mix?.name || 'Saved_Mix').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 32);
      return `UHPC_${safeName}_${dateStr}.md`;
    }
    return `UHPC_Mix_Ratio_${dateStr}.md`;
  }

  render() {
    if (!this.isOpen) return;
    const root = this._ensureRoot();
    const savedMixes = this.store.getState().savedMixes || [];
    const entries = this._getEntries();
    const tableData = buildMixTableData(entries, { useFullNames: this.options.useFullNames });
    const markdownText = generateMixTableMarkdown(entries, {
      title: '配合比',
      useFullNames: this.options.useFullNames,
      includeMeta: this.options.includeMeta,
      includeMaterialNotes: this.options.includeMaterialNotes,
      includeMetrics: this.options.includeMetrics
    });

    const zeroFilteredHint = entries.length === 1
      ? '已自动隐藏掺量为 0 的材料列'
      : '已自动隐藏所有方案中掺量均为 0 的材料列（单项为 0 显示 -）';

    root.innerHTML = `
      <div class="import-modal-backdrop" id="md-modal-backdrop">
        <div class="import-modal-card md-modal-card" role="dialog" aria-modal="true" aria-label="导出 Markdown 格式配合比">
          <!-- 标题栏 -->
          <div class="md-modal-header">
            <div class="md-modal-title-wrap">
              <span class="md-title-dot"></span>
              <span class="md-modal-title">导出 Markdown 格式配合比</span>
              <span class="md-zero-badge">${zeroFilteredHint}</span>
            </div>
            <button id="btn-md-close" class="md-close-btn" title="关闭 (Esc)">✕</button>
          </div>

          <!-- 选项工具栏 -->
          <div class="md-options-bar">
            ${savedMixes.length > 0 ? `
              <div class="md-scope-switch">
                <button data-md-mode="current" class="md-scope-btn ${this.mode === 'current' ? 'active' : ''}">当前配比</button>
                <button data-md-mode="compare" class="md-scope-btn ${this.mode === 'compare' ? 'active' : ''}">对比汇总 (${savedMixes.length + (this.options.includeCurrentInCompare ? 1 : 0)})</button>
              </div>
            ` : ''}

            <label class="md-check-label">
              <input type="checkbox" id="chk-md-full-names" ${this.options.useFullNames ? 'checked' : ''} />
              <span>完整材料名</span>
            </label>
            <label class="md-check-label">
              <input type="checkbox" id="chk-md-notes" ${this.options.includeMaterialNotes ? 'checked' : ''} />
              <span>材料规格说明</span>
            </label>
            <label class="md-check-label">
              <input type="checkbox" id="chk-md-metrics" ${this.options.includeMetrics ? 'checked' : ''} />
              <span>核心性能指标</span>
            </label>
            ${this.mode === 'compare' ? `
              <label class="md-check-label">
                <input type="checkbox" id="chk-md-include-current" ${this.options.includeCurrentInCompare ? 'checked' : ''} />
                <span>含当前配比</span>
              </label>
            ` : ''}
          </div>

          <!-- 直观配合比表格预览（仿报告表格样式） -->
          <div class="md-modal-body custom-scroll">
            <div class="md-preview-section">
              <div class="md-section-label">直观效果预览（配合比）</div>
              ${tableData.columns.length === 0 ? `
                <div class="md-empty-hint">当前配合比暂无大于 0 的有效材料用量。</div>
              ` : `
                <div class="md-preview-paper">
                  <div class="md-paper-title">配合比</div>
                  <div class="md-table-scroll">
                    <table class="md-preview-table">
                      <thead>
                        <tr>
                          <th class="md-col-idx">编号</th>
                          ${tableData.isMulti ? '<th class="md-col-name">方案</th>' : ''}
                          ${tableData.columns.map(col => `
                            <th title="${escapeHtml(col.fullName)}">
                              <span class="md-th-name">${escapeHtml(col.label)}</span>
                              <span class="md-th-unit">(${escapeHtml(col.unit)})</span>
                            </th>
                          `).join('')}
                        </tr>
                      </thead>
                      <tbody>
                        ${tableData.rows.map(row => `
                          <tr>
                            <td class="md-col-idx">${escapeHtml(row.indexLabel)}</td>
                            ${tableData.isMulti ? `<td class="md-col-name">${escapeHtml(row.name || '-')}</td>` : ''}
                            ${row.values.map(val => `<td>${escapeHtml(val)}</td>`).join('')}
                          </tr>
                        `).join('')}
                      </tbody>
                    </table>
                  </div>
                </div>
              `}
            </div>

            <!-- Markdown 源码 -->
            <div class="md-preview-section">
              <div class="md-section-label">
                <span>Markdown 源码</span>
                <span class="md-section-sub">可直接粘贴至 Typora / Obsidian / Notion / GitHub / 语雀</span>
              </div>
              <textarea id="md-source-textarea" class="md-code-box custom-scroll" readonly spellcheck="false">${escapeHtml(markdownText)}</textarea>
            </div>
          </div>

          <!-- 底部操作栏 -->
          <div class="md-modal-footer">
            <span class="md-file-hint">共 <strong>${tableData.columns.length}</strong> 种有效材料 · ${entries.length} 组配比</span>
            <div class="md-footer-actions">
              <button id="btn-md-copy" class="md-btn-secondary">
                ${this._copyFeedback || '复制 Markdown'}
              </button>
              <button id="btn-md-download" class="md-btn-primary">
                下载 .md 文件
              </button>
            </div>
          </div>
        </div>
      </div>
    `;

    this._bindEvents(markdownText);
  }

  _bindEvents(markdownText) {
    const root = this._root;
    if (!root) return;

    const backdrop = root.querySelector('#md-modal-backdrop');
    if (backdrop) {
      backdrop.addEventListener('click', e => {
        if (e.target === backdrop) this.close();
      });
    }

    const btnClose = root.querySelector('#btn-md-close');
    if (btnClose) btnClose.addEventListener('click', () => this.close());

    root.querySelectorAll('[data-md-mode]').forEach(btn => {
      btn.addEventListener('click', e => {
        this.mode = e.currentTarget.dataset.mdMode;
        this.render();
      });
    });

    const bindCheck = (id, key) => {
      const el = root.querySelector(id);
      if (!el) return;
      el.addEventListener('change', e => {
        this.options[key] = e.target.checked;
        this.render();
      });
    };
    bindCheck('#chk-md-full-names', 'useFullNames');
    bindCheck('#chk-md-notes', 'includeMaterialNotes');
    bindCheck('#chk-md-metrics', 'includeMetrics');
    bindCheck('#chk-md-include-current', 'includeCurrentInCompare');

    const btnCopy = root.querySelector('#btn-md-copy');
    if (btnCopy) {
      btnCopy.addEventListener('click', async () => {
        let copied = false;
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(markdownText);
            copied = true;
          }
        } catch {
          copied = false;
        }
        if (!copied) {
          const ta = root.querySelector('#md-source-textarea');
          if (ta) {
            ta.focus();
            ta.select();
            try {
              copied = document.execCommand('copy');
            } catch {
              copied = false;
            }
          }
        }
        this._copyFeedback = copied ? '✓ 已复制到剪贴板' : '请全选文本框复制';
        btnCopy.textContent = this._copyFeedback;
        btnCopy.classList.toggle('is-copied', copied);
        clearTimeout(this._copyTimer);
        this._copyTimer = setTimeout(() => {
          this._copyFeedback = '';
          if (this.isOpen) {
            const b = this._root?.querySelector('#btn-md-copy');
            if (b) {
              b.textContent = '复制 Markdown';
              b.classList.remove('is-copied');
            }
          }
        }, 2000);
      });
    }

    const btnDownload = root.querySelector('#btn-md-download');
    if (btnDownload) {
      btnDownload.addEventListener('click', () => {
        const blob = new Blob([markdownText], { type: 'text/markdown;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = this._getDownloadFileName();
        a.click();
        URL.revokeObjectURL(url);
      });
    }
  }
}
