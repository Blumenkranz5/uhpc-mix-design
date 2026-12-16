/**
 * 原材料粒度检测报告纯算法解析引擎 (零 DOM 依赖)
 * 支持：
 * 1. 原生矢量 PDF 文本坐标项 (PDF.js textContent) 多栏表格精确重建（兼容马尔文 Mastersizer 7 栏并排、丹东百特、欧美克、堀场等）
 * 2. OCR 识别文本 / CSV / TXT 级配表解析
 * 3. 汇总特征粒径 (D10/D50/D90/D[3,2]/D[4,3]) 与实测完整级配曲线交叉一致性校验
 * 4. 基于材料名称与粒径谱的智能分类与默认工程物性推断（密度、活性指数、碳排、单价、粒形 Ψ/AR/AI）
 */

import {
  PARTICLE_MORPHOLOGIES,
  getDefaultParticleShape
} from '../core/constants.js';
import {
  normalizeMeasuredCurve,
  calcQuantileFromCurve
} from './maaPackingMath.js';

const UNIT_FACTORS_TO_UM = {
  nm: 0.001,
  'μm': 1,
  'µm': 1,
  um: 1,
  micron: 1,
  microns: 1,
  mm: 1000
};

function normalizeUnitToUm(unitStr) {
  if (!unitStr) return 1;
  const u = String(unitStr).trim().toLowerCase();
  return UNIT_FACTORS_TO_UM[u] || 1;
}

function parseNumberToken(str) {
  if (typeof str === 'number') return Number.isFinite(str) ? str : null;
  if (!str) return null;
  let cleaned = String(str).trim().replace(/[，,](?=\d{3}\b)/g, '');
  // 兼容欧洲/OCR 偶发逗号小数点（如 "16,334" 当非千分位且只有单个逗号时不做暴力替换以免误伤，仅清理空格）
  cleaned = cleaned.replace(/\s+/g, '');
  if (!/^[-+]?\d+(?:\.\d+)?$/.test(cleaned)) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function cleanSampleName(raw, fallbackFileName = '') {
  let s = String(raw || '').trim();
  s = s.replace(/^["'“”‘’「」]+|["'“”‘’「」]+$/g, '').trim();
  s = s.replace(/["'“”‘’]/g, '');
  s = s.replace(/\s*的\s*平均值\s*$/i, '').trim();
  s = s.replace(/\s*[-–—]?\s*(average|mean)\s*$/i, '').trim();
  s = s.replace(/^\[\d+\]\s*/, '').trim();
  if (!s && fallbackFileName) {
    s = fallbackFileName.replace(/\.[^/.]+$/, '').trim();
  }
  return s || '导入测试材料';
}

/**
 * 将 PDF.js 提取的带坐标文本项按页聚合成自顶向下的行结构
 */
export function buildLinesFromPdfItems(textItems = []) {
  if (!Array.isArray(textItems) || textItems.length === 0) {
    return { pageRows: [], rawText: '', visibleCharCount: 0 };
  }

  const byPage = new Map();
  let visibleCharCount = 0;
  const heights = [];

  for (const raw of textItems) {
    const str = String(raw?.str ?? '');
    const trimmed = str.trim();
    if (!trimmed) continue;
    visibleCharCount += trimmed.replace(/\s+/g, '').length;

    const page = Number(raw.page) || 1;
    const x = Number(raw.x) || 0;
    const y = Number(raw.y) || 0;
    const width = Math.max(0, Number(raw.width) || trimmed.length * 4);
    const height = Math.max(4, Number(raw.height) || 10);
    heights.push(height);

    if (!byPage.has(page)) byPage.set(page, []);
    byPage.get(page).push({ str: trimmed, x, y, width, height, xCenter: x + width * 0.5 });
  }

  heights.sort((a, b) => a - b);
  const medianHeight = heights.length > 0 ? heights[Math.floor(heights.length / 2)] : 10;
  const rowTol = Math.max(2.5, medianHeight * 0.48);

  const pageRows = [];
  const allLineTexts = [];
  const sortedPages = [...byPage.keys()].sort((a, b) => a - b);

  for (const page of sortedPages) {
    const items = byPage.get(page).sort((a, b) => a.y - b.y || a.x - b.x);
    const rows = [];

    for (const item of items) {
      let targetRow = null;
      let bestDiff = Infinity;
      for (let i = rows.length - 1; i >= Math.max(0, rows.length - 6); i--) {
        const diff = Math.abs(item.y - rows[i].y);
        if (diff <= rowTol && diff < bestDiff) {
          bestDiff = diff;
          targetRow = rows[i];
        }
      }
      if (!targetRow) {
        rows.push({ page, y: item.y, items: [item] });
      } else {
        targetRow.items.push(item);
        targetRow.y = (targetRow.y * (targetRow.items.length - 1) + item.y) / targetRow.items.length;
      }
    }

    rows.sort((a, b) => a.y - b.y);
    for (const row of rows) {
      row.items.sort((a, b) => a.x - b.x);
      let line = '';
      let prevEnd = null;
      for (const it of row.items) {
        if (prevEnd !== null) {
          const gap = it.x - prevEnd;
          line += gap > it.height * 0.22 ? ' ' : '';
        }
        line += it.str;
        prevEnd = Math.max(prevEnd ?? 0, it.x + it.width);
      }
      row.text = line.trim();
      if (row.text) allLineTexts.push(row.text);
    }
    pageRows.push({ page, rows });
  }

  return {
    pageRows,
    rawText: allLineTexts.join('\n'),
    visibleCharCount
  };
}

/**
 * 合并同一行中距离很近的表头碎片，例如 "粒度" + "(μm)" 或 "% 体积" + "以下"
 */
function mergeAdjacentHeaderTokens(items) {
  if (!items || items.length === 0) return [];
  const sorted = [...items].sort((a, b) => a.x - b.x);
  const merged = [];
  for (const it of sorted) {
    const prev = merged[merged.length - 1];
    if (prev && (it.x - (prev.x + prev.width)) <= Math.max(10, it.height * 1.1)) {
      // 若前一个已经是完整百分列头而当前是新的粒径列头，不合并
      const prevIsPct = /(以下|小于|passing|under|cum|通过率)/i.test(prev.str);
      const currIsSize = /^(粒度|粒径|size|diameter|筛孔)/i.test(it.str);
      if (!(prevIsPct && currIsSize)) {
        prev.str = `${prev.str} ${it.str}`.trim();
        prev.width = Math.max(prev.width, it.x + it.width - prev.x);
        prev.xCenter = prev.x + prev.width * 0.5;
        continue;
      }
    }
    merged.push({ ...it });
  }
  return merged;
}

const SIZE_HEADER_RE = /^(?:粒度|粒径|颗粒尺寸|粒子尺寸|筛孔(?:尺寸|直径)?|size|diameter|particle\s*size|d\s*\()/i;
const PCT_HEADER_RE = /(?:体积\s*以下|体积\s*小于|%\s*体积|累积|累计|通过率|体积分数|under|passing|cum\.?\s*%|volume\s*under|below|in\s*%)/i;
const FREQ_HEADER_RE = /(?:频率|区间|微分|density|differential|in\s*range|volume\s*in)/i;
const FOOTER_ROW_RE = /(?:page\s+\d+\s+of\s+\d+|www\.|malvern\s*panalytical|instrument\s+serial|created:|printed:|21cfr|mastersizer\s*-\s*v|\.mmes\b)/i;

/**
 * 基于 PDF.js 精确 (x, y) 坐标提取多栏并行粒度表（完美还原如马尔文 7 栏并排结构）
 */
export function extractTableFromPdfItems(pageRows = []) {
  const candidates = [];

  for (const { rows } of pageRows) {
    for (let rIdx = 0; rIdx < rows.length; rIdx++) {
      const row = rows[rIdx];
      const mergedItems = mergeAdjacentHeaderTokens(row.items);

      // 识别成对出现的 (粒径列头, 累计通过率列头)
      const pairs = [];
      let pendingSize = null;
      for (const item of mergedItems) {
        const text = item.str;
        const isSize = SIZE_HEADER_RE.test(text) && !/粒度分级|result|结果/i.test(text);
        const isPct = PCT_HEADER_RE.test(text) && !FREQ_HEADER_RE.test(text);

        if (isSize && !isPct) {
          pendingSize = item;
        } else if (isPct && pendingSize) {
          const unitMatch = `${pendingSize.str} ${text}`.match(/\((nm|μm|µm|um|mm)\)/i);
          pairs.push({
            sizeHeader: pendingSize,
            pctHeader: item,
            sizeX: pendingSize.xCenter,
            pctX: item.xCenter,
            unitFactor: normalizeUnitToUm(unitMatch?.[1] || 'μm'),
            points: []
          });
          pendingSize = null;
        }
      }

      if (pairs.length === 0) continue;

      // 计算每对列的水平边界与列内中分线
      pairs.sort((a, b) => a.sizeX - b.sizeX);
      for (let p = 0; p < pairs.length; p++) {
        const cur = pairs[p];
        const prev = pairs[p - 1];
        const next = pairs[p + 1];
        cur.splitX = (cur.sizeX + cur.pctX) * 0.5;
        cur.xMin = prev ? (prev.pctX + cur.sizeX) * 0.5 : -Infinity;
        cur.xMax = next ? (cur.pctX + next.sizeX) * 0.5 : Infinity;
      }

      // 从表头下一行起逐行读取各栏数值
      let emptyStreak = 0;
      for (let k = rIdx + 1; k < rows.length; k++) {
        const dataRow = rows[k];
        if (FOOTER_ROW_RE.test(dataRow.text)) break;

        let matchedInRow = 0;
        for (const pair of pairs) {
          let dVal = null;
          let pVal = null;
          for (const item of dataRow.items) {
            if (item.xCenter < pair.xMin || item.xCenter > pair.xMax) continue;
            const num = parseNumberToken(item.str);
            if (num === null) continue;
            if (item.xCenter < pair.splitX) {
              if (dVal === null) dVal = num;
            } else {
              pVal = num;
            }
          }
          if (dVal !== null && pVal !== null && dVal > 0 && pVal >= 0 && pVal <= 100.5) {
            pair.points.push({
              d: Number((dVal * pair.unitFactor).toFixed(4)),
              pct: Math.min(100, Math.max(0, pVal))
            });
            matchedInRow++;
          }
        }

        if (matchedInRow === 0) {
          // 跳过偶发的纯单位子表头行，连续多行无数据则结束当前表格
          emptyStreak++;
          if (emptyStreak >= 3) break;
        } else {
          emptyStreak = 0;
        }
      }

      const rawCurve = [];
      for (const pair of pairs) {
        rawCurve.push(...pair.points);
      }

      const normalized = normalizeMeasuredCurve(rawCurve);
      if (normalized && normalized.length >= 4) {
        const lastPct = normalized[normalized.length - 1].pct;
        const firstPct = normalized[0].pct;
        if (lastPct >= 80 && firstPct <= 35) {
          candidates.push({
            curve: normalized,
            columnCount: pairs.length,
            rawPointCount: rawCurve.length
          });
        }
      }
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.curve.length - a.curve.length);
  return candidates[0];
}

/**
 * 从纯文本 / OCR 文本 / CSV 中提取实测累计粒度曲线
 */
export function extractCurveFromText(rawText = '') {
  if (!rawText) return null;
  const lines = String(rawText).split(/\r?\n/).map(l => l.trim()).filter(Boolean);

  // 策略 A：分块列配对（例如马尔文报告 OCR 输出：粒度 (μm) + N 个粒径 + % 体积 以下 + N 个百分比）
  const blockPoints = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^(?:粒度|粒径|size|diameter)\s*(?:\((nm|μm|µm|um|mm)\))?$/i.test(line)) {
      const unitMatch = line.match(/\((nm|μm|µm|um|mm)\)/i);
      const factor = normalizeUnitToUm(unitMatch?.[1] || 'μm');
      const dList = [];
      let j = i + 1;
      while (j < lines.length) {
        const num = parseNumberToken(lines[j]);
        if (num === null) break;
        dList.push(num * factor);
        j++;
      }
      if (dList.length >= 3 && j < lines.length && /(?:%\s*体积\s*以下|体积\s*以下|%\s*under|cum|passing|通过率)/i.test(lines[j])) {
        const pList = [];
        let k = j + 1;
        while (k < lines.length && pList.length < dList.length) {
          const num = parseNumberToken(lines[k]);
          if (num === null) break;
          pList.push(num);
          k++;
        }
        if (pList.length === dList.length) {
          for (let idx = 0; idx < dList.length; idx++) {
            if (dList[idx] > 0 && pList[idx] >= 0 && pList[idx] <= 100.5) {
              blockPoints.push({ d: dList[idx], pct: Math.min(100, pList[idx]) });
            }
          }
          i = k - 1;
        }
      }
    }
  }

  const blockNorm = normalizeMeasuredCurve(blockPoints);
  if (blockNorm && blockNorm.length >= 4 && blockNorm[blockNorm.length - 1].pct >= 80) {
    return blockNorm;
  }

  // 策略 B：逐行成对（CSV / TSV / 单栏或多栏同行配对）
  const pairPoints = [];
  let globalUnitFactor = 1;
  for (const line of lines) {
    if (/(?:粒度|粒径|size|diameter).*\((mm)\)/i.test(line)) globalUnitFactor = 1000;
    else if (/(?:粒度|粒径|size|diameter).*\((nm)\)/i.test(line)) globalUnitFactor = 0.001;
    else if (/(?:粒度|粒径|size|diameter).*\((μm|µm|um)\)/i.test(line)) globalUnitFactor = 1;

    if (FOOTER_ROW_RE.test(line)) continue;
    // 跳过明显的汇总参数行
    if (/(?:Dv|Dx|D\s*\(|D\s*\[|比表面积|折射率|遮光度|残差|一致|径距|浓度|日期|时间|操作者|Serial|Record)/i.test(line)) {
      continue;
    }

    // 匹配同行中的数对（支持逗号、分号、Tab、空格分隔）
    const tokens = line.split(/[\s,;\t|]+/).filter(Boolean);
    if (tokens.length >= 2 && tokens.length % 2 === 0) {
      const rowPairs = [];
      let allNumeric = true;
      for (let t = 0; t < tokens.length; t += 2) {
        const d = parseNumberToken(tokens[t]);
        const pct = parseNumberToken(tokens[t + 1]);
        if (d === null || pct === null || d <= 0 || pct < 0 || pct > 100.5) {
          allNumeric = false;
          break;
        }
        rowPairs.push({ d: d * globalUnitFactor, pct: Math.min(100, pct) });
      }
      if (allNumeric) {
        pairPoints.push(...rowPairs);
      }
    }
  }

  const pairNorm = normalizeMeasuredCurve(pairPoints);
  if (pairNorm && pairNorm.length >= 4 && pairNorm[pairNorm.length - 1].pct >= 80) {
    return pairNorm;
  }

  return null;
}

/**
 * 提取特征粒径、比表面积、密度与样品名称等汇总指标
 */
export function extractSummaryMetrics(rawText = '', fileName = '') {
  const text = String(rawText || '');

  // 1. 样品名称与颗粒名称
  const sampleMatch = text.match(/(?:样品名称|Sample\s*Name|样品编号|材料名称|试样名称)\s*[:：]?\s*([^\r\n]+)/i);
  const particleMatch = text.match(/(?:颗粒名称|Particle\s*Name|Material\s*Name|介质名称)\s*[:：]?\s*([^\r\n]+)/i);

  let sampleName = sampleMatch ? sampleMatch[1].trim() : '';
  // 若同行把下一标签一起粘连进来（如 "525水泥 SOP名称..."），截断常见标签前缀
  sampleName = sampleName.replace(/\s+(?:SOP|分析日期|测量日期|操作者|Operator|Result|Analysis).*$/i, '').trim();
  const particleName = particleMatch
    ? particleMatch[1].replace(/\s+(?:颗粒折射率|分散剂|Refractive).*$/i, '').trim()
    : '';

  const displayName = cleanSampleName(sampleName || particleName, fileName);

  // 2. 提取特征粒径 D10 / D50 / D90 / D95 / D[3,2] / D[4,3]
  const extractDiameter = (patterns) => {
    for (const re of patterns) {
      const m = text.match(re);
      if (m) {
        const val = parseNumberToken(m[1]);
        if (val !== null && val > 0) {
          const factor = normalizeUnitToUm(m[2] || 'μm');
          return Number((val * factor).toFixed(4));
        }
      }
    }
    return null;
  };

  const d10 = extractDiameter([
    /D\s*[vx]?\s*\(\s*(?:10|0\.1)\s*\)\s*[:：=]?\s*([\d.,]+)\s*(nm|μm|µm|um|mm)?/i,
    /\bD\s*10\b\s*[:：=]?\s*([\d.,]+)\s*(nm|μm|µm|um|mm)?/i
  ]);
  const d50 = extractDiameter([
    /D\s*[vx]?\s*\(\s*(?:50|0\.5)\s*\)\s*[:：=]?\s*([\d.,]+)\s*(nm|μm|µm|um|mm)?/i,
    /(?:\bD\s*50\b|中位径|中值粒径)\s*[:：=]?\s*([\d.,]+)\s*(nm|μm|µm|um|mm)?/i
  ]);
  const d90 = extractDiameter([
    /D\s*[vx]?\s*\(\s*(?:90|0\.9)\s*\)\s*[:：=]?\s*([\d.,]+)\s*(nm|μm|µm|um|mm)?/i,
    /\bD\s*90\b\s*[:：=]?\s*([\d.,]+)\s*(nm|μm|µm|um|mm)?/i
  ]);
  const d95 = extractDiameter([
    /D\s*[vx]?\s*\(\s*(?:95|0\.95)\s*\)\s*[:：=]?\s*([\d.,]+)\s*(nm|μm|µm|um|mm)?/i,
    /\bD\s*95\b\s*[:：=]?\s*([\d.,]+)\s*(nm|μm|µm|um|mm)?/i
  ]);
  const d32 = extractDiameter([
    /D\s*\[\s*3\s*[,，]\s*2\s*\]\s*[:：=]?\s*([\d.,]+)\s*(nm|μm|µm|um|mm)?/i
  ]);
  const d43 = extractDiameter([
    /D\s*\[\s*4\s*[,，]\s*3\s*\]\s*[:：=]?\s*([\d.,]+)\s*(nm|μm|µm|um|mm)?/i
  ]);

  // 3. 比表面积 (换算至 m²/kg)
  let rawSSA = null;
  let rawSSAUnit = null;
  const ssaMatch = text.match(/(?:比表面积|Specific\s*Surface\s*Area|BET\s*SSA|\bSSA\b)\s*[:：=]?\s*([\d.,]+)\s*(m²\/kg|m2\/kg|m²\/g|m2\/g|cm²\/g|cm2\/g)?/i);
  if (ssaMatch) {
    const val = parseNumberToken(ssaMatch[1]);
    if (val !== null && val > 0) {
      rawSSAUnit = (ssaMatch[2] || 'm²/kg').toLowerCase();
      if (rawSSAUnit === 'm²/g' || rawSSAUnit === 'm2/g') {
        rawSSA = Number((val * 1000).toFixed(1));
      } else if (rawSSAUnit === 'cm²/g' || rawSSAUnit === 'cm2/g') {
        rawSSA = Number((val * 0.1).toFixed(1));
      } else {
        rawSSA = Number(val.toFixed(1));
      }
    }
  }

  // 4. 密度 (若报告中有明确密度)
  let explicitDensity = null;
  const densityMatch = text.match(/(?:颗粒密度|表观密度|真密度|材料密度|Density|Specific\s*Gravity)\s*[:：=]?\s*([\d.,]+)\s*(g\/cm³|g\/cm3|kg\/m³|kg\/m3)?/i);
  if (densityMatch) {
    let val = parseNumberToken(densityMatch[1]);
    if (val !== null && val > 0) {
      const unit = (densityMatch[2] || '').toLowerCase();
      if (unit.includes('kg/m') || val > 50) val /= 1000;
      if (val >= 0.4 && val <= 8.5) {
        explicitDensity = Number(val.toFixed(3));
      }
    }
  }

  return {
    sampleName,
    particleName,
    displayName,
    d10,
    d50,
    d90,
    d95,
    d32,
    d43,
    rawSSA,
    rawSSAUnit,
    explicitDensity
  };
}

/**
 * 基于样品名称、颗粒名称及粒径范围智能推断材料类别、物理参数与默认粒形
 */
export function inferMaterialProfile({ sampleName = '', particleName = '', fileName = '', d50 = null, d90 = null, explicitDensity = null }) {
  const hint = `${sampleName} ${particleName} ${fileName}`.toLowerCase();

  let profile = {
    matchedLabel: '通用粉体材料',
    category: 'powder',
    subType: 'custom',
    isBinder: true,
    activityIndex: 1.0,
    density: 2.75,
    carbonFactor: 0.10,
    costPerKg: 0.55,
    color: '#10b981',
    massKg: 100,
    morphology: 'sub_angular'
  };

  if (/纳米.*硅|nano[\s\-_]*sio2|nanosilica|气相二氧化硅|白炭黑/i.test(hint) || (d50 !== null && d50 < 0.08)) {
    profile = {
      matchedLabel: '纳米二氧化硅 (Nano-SiO₂)',
      category: 'powder',
      subType: 'nanoSilica',
      isBinder: true,
      activityIndex: 2.85,
      density: 2.20,
      carbonFactor: 1.20,
      costPerKg: 18.0,
      color: '#38bdf8',
      massKg: 15,
      morphology: 'spherical'
    };
  } else if (/硅灰|微硅粉|silica\s*fume|\bsf\b/i.test(hint) || (d50 !== null && d50 < 0.6)) {
    profile = {
      matchedLabel: '微硅灰 (SF)',
      category: 'powder',
      subType: 'silicaFume',
      isBinder: true,
      activityIndex: 2.15,
      density: 2.22,
      carbonFactor: 0.028,
      costPerKg: 2.80,
      color: '#475569',
      massKg: 150,
      morphology: 'spherical'
    };
  } else if (/偏高岭土|煅烧粘土|metakaolin|\bmk\b/i.test(hint)) {
    profile = {
      matchedLabel: '偏高岭土 (MK)',
      category: 'powder',
      subType: 'metakaolin',
      isBinder: true,
      activityIndex: 1.55,
      density: 2.55,
      carbonFactor: 0.28,
      costPerKg: 1.80,
      color: '#f472b6',
      massKg: 80,
      morphology: 'flaky'
    };
  } else if (/微珠|漂珠|microbead|cenosphere/i.test(hint)) {
    profile = {
      matchedLabel: '超细粉煤灰微珠',
      category: 'powder',
      subType: 'microbeads',
      isBinder: true,
      activityIndex: 1.28,
      density: 2.48,
      carbonFactor: 0.045,
      costPerKg: 0.95,
      color: '#38bdf8',
      massKg: 100,
      morphology: 'spherical'
    };
  } else if (/42\.?5|p\.?o\s*42/i.test(hint)) {
    profile = {
      matchedLabel: 'P·O 42.5 硅酸盐水泥',
      category: 'powder',
      subType: 'cement',
      isBinder: true,
      activityIndex: 0.82,
      density: 3.12,
      carbonFactor: 0.78,
      costPerKg: 0.48,
      color: '#64748b',
      massKg: 650,
      morphology: 'angular'
    };
  } else if (/水泥|cement|熟料|clinker|52\.?5|525/i.test(hint)) {
    profile = {
      matchedLabel: 'P·II 52.5 硅酸盐水泥',
      category: 'powder',
      subType: 'cement',
      isBinder: true,
      activityIndex: 1.0,
      density: 3.15,
      carbonFactor: 0.86,
      costPerKg: 0.65,
      color: '#94a3b8',
      massKg: 700,
      morphology: 'angular'
    };
  } else if (/锂渣|lithium\s*slag/i.test(hint)) {
    profile = {
      matchedLabel: '磨细锂渣微粉',
      category: 'powder',
      subType: 'lithiumSlag',
      isBinder: true,
      activityIndex: 1.18,
      density: 2.68,
      carbonFactor: 0.035,
      costPerKg: 0.25,
      color: '#34d399',
      massKg: 120,
      morphology: 'angular'
    };
  } else if (/矿渣|矿粉|粉煤灰|slag|fly\s*ash|ggbs|scm/i.test(hint)) {
    profile = {
      matchedLabel: '矿渣/粉煤灰辅助胶材 (SCM)',
      category: 'powder',
      subType: 'scm',
      isBinder: true,
      activityIndex: 1.05,
      density: 2.85,
      carbonFactor: 0.065,
      costPerKg: 0.38,
      color: '#a0aec0',
      massKg: 150,
      morphology: 'sub_angular'
    };
  } else if (/石灰石粉|碳酸钙|limestone|caco3/i.test(hint)) {
    profile = {
      matchedLabel: '超细石灰石粉 (LP)',
      category: 'powder',
      subType: 'limestonePowder',
      isBinder: false,
      activityIndex: 0.30,
      density: 2.71,
      carbonFactor: 0.018,
      costPerKg: 0.18,
      color: '#cbd5e1',
      massKg: 120,
      morphology: 'sub_angular'
    };
  } else if (/石英粉|硅微粉|quartz\s*powder/i.test(hint)) {
    profile = {
      matchedLabel: '超细石英粉 (QP)',
      category: 'powder',
      subType: 'quartzPowder',
      isBinder: false,
      activityIndex: 0.15,
      density: 2.65,
      carbonFactor: 0.024,
      costPerKg: 0.52,
      color: '#e2e8f0',
      massKg: 150,
      morphology: 'angular'
    };
  } else if (/陶砂|轻骨料|ceramsite|lightweight/i.test(hint)) {
    profile = {
      matchedLabel: '内养护多孔陶砂',
      category: 'aggregate',
      subType: 'porousAggregate',
      isBinder: false,
      activityIndex: 0.0,
      density: 1.68,
      carbonFactor: 0.04,
      costPerKg: 0.45,
      color: '#fb923c',
      massKg: 240,
      morphology: 'porous'
    };
  } else if (/玄武岩|碎石|粗骨料|basalt|coarse\s*agg|gravel/i.test(hint) || (d90 !== null && d90 >= 2000)) {
    profile = {
      matchedLabel: '玄武岩粗骨料',
      category: 'aggregate',
      subType: 'coarseAggregate',
      isBinder: false,
      activityIndex: 0.0,
      density: 2.90,
      carbonFactor: 0.012,
      costPerKg: 0.14,
      color: '#ef4444',
      massKg: 320,
      morphology: 'crushed'
    };
  } else if (/河砂|river\s*sand/i.test(hint)) {
    profile = {
      matchedLabel: '天然级配河砂',
      category: 'aggregate',
      subType: 'riverSand',
      isBinder: false,
      activityIndex: 0.0,
      density: 2.62,
      carbonFactor: 0.008,
      costPerKg: 0.11,
      color: '#d97706',
      massKg: 450,
      morphology: 'sub_rounded'
    };
  } else if (/砂|sand|quartz|骨料|aggregate/i.test(hint) || (d50 !== null && d50 >= 75)) {
    const isCoarseSand = d50 !== null && d50 >= 320;
    profile = {
      matchedLabel: isCoarseSand ? '中粗石英砂' : '精制细石英砂',
      category: 'aggregate',
      subType: isCoarseSand ? 'coarseSand' : 'fineSand',
      isBinder: false,
      activityIndex: 0.0,
      density: 2.65,
      carbonFactor: 0.015,
      costPerKg: 0.22,
      color: isCoarseSand ? '#b7791f' : '#eab308',
      massKg: 400,
      morphology: 'sub_angular'
    };
  }

  if (explicitDensity !== null) {
    profile.density = explicitDensity;
  }

  const morphObj = PARTICLE_MORPHOLOGIES[profile.morphology] || PARTICLE_MORPHOLOGIES.sub_angular;
  const particleShape = getDefaultParticleShape({
    subType: profile.subType,
    category: profile.category,
    psd: { d90: d90 || 30 },
    particleShape: { morphology: morphObj.id, ...morphObj.defaults }
  });

  return { ...profile, particleShape };
}

/**
 * 汇总解析结果、执行光学比表面积密度校正与实测曲线交叉一致性检验
 */
function finalizeParsedReport({ summary, curve, rawText, fileName, sourceType, tableMeta = null }) {
  const warnings = [];
  const notes = [];

  const curveD10 = curve ? calcQuantileFromCurve(curve, 10) : null;
  const curveD50 = curve ? calcQuantileFromCurve(curve, 50) : null;
  const curveD90 = curve ? calcQuantileFromCurve(curve, 90) : null;

  let d10 = summary.d10;
  let d50 = summary.d50;
  let d90 = summary.d90;

  if (d10 === null && curveD10 !== null) {
    d10 = curveD10;
    notes.push(`D10 由实测级配曲线反插值补齐 (${d10} μm)`);
  }
  if (d50 === null && curveD50 !== null) {
    d50 = curveD50;
    notes.push(`D50 由实测级配曲线反插值补齐 (${d50} μm)`);
  }
  if (d90 === null && curveD90 !== null) {
    d90 = curveD90;
    notes.push(`D90 由实测级配曲线反插值补齐 (${d90} μm)`);
  }

  // 交叉检验
  let crossCheckOk = null;
  if (curve && summary.d50 !== null && curveD50 !== null) {
    const relD50 = Math.abs(curveD50 - summary.d50) / Math.max(1e-6, summary.d50);
    const relD10 = summary.d10 !== null && curveD10 !== null
      ? Math.abs(curveD10 - summary.d10) / Math.max(1e-6, summary.d10)
      : 0;
    const relD90 = summary.d90 !== null && curveD90 !== null
      ? Math.abs(curveD90 - summary.d90) / Math.max(1e-6, summary.d90)
      : 0;

    if (relD50 <= 0.08 && relD10 <= 0.18 && relD90 <= 0.18) {
      crossCheckOk = true;
      notes.push(`实测曲线与汇总指标交叉校验通过 (D50 偏差 ${(relD50 * 100).toFixed(1)}%)`);
    } else {
      crossCheckOk = false;
      warnings.push(`实测表反算 D50=${curveD50.toFixed(2)}μm 与报告汇总 Dv(50)=${summary.d50}μm 存在差异，请核对曲线或特征粒径`);
    }
  }

  // 默认保底粒径（仅当文本和表格都未能提取任何粒径时）
  if (d10 === null && d50 === null && d90 === null) {
    d10 = 1.5;
    d50 = 12.0;
    d90 = 40.0;
    warnings.push('未能从文件中自动识别 D10/D50/D90，已填入默认参考值，请手动核对修改');
  } else {
    if (d50 === null) d50 = d10 !== null && d90 !== null ? Number(Math.sqrt(d10 * d90).toFixed(3)) : (d10 ? d10 * 4 : d90 / 3);
    if (d10 === null) d10 = Number((d50 * 0.25).toFixed(3));
    if (d90 === null) d90 = Number((d50 * 3.0).toFixed(3));
  }

  // 保证单调性
  d10 = Math.max(0.01, d10);
  d50 = Math.max(d10 + 0.01, d50);
  d90 = Math.max(d50 + 0.02, d90);

  const profile = inferMaterialProfile({
    sampleName: summary.sampleName,
    particleName: summary.particleName,
    fileName,
    d50,
    d90,
    explicitDensity: summary.explicitDensity
  });

  // 激光粒度仪光学比表面积密度校正：
  // 许多激光粒度仪默认以 ρ=1.0 g/cm³ 给出比表面积 SSA_opt = 6000 / D[3,2]，需按真实材料密度校正为质量比表面积 (m²/kg)
  let betSSA = summary.rawSSA;
  let ssaDensityAdjusted = false;
  if (summary.rawSSA !== null && summary.d32 !== null && summary.d32 > 0) {
    const theoreticalOptSsa = 6000 / summary.d32;
    const relErr = Math.abs(summary.rawSSA - theoreticalOptSsa) / theoreticalOptSsa;
    if (relErr <= 0.08 && profile.density > 1.1) {
      betSSA = Number((summary.rawSSA / profile.density).toFixed(1));
      ssaDensityAdjusted = true;
      notes.push(`已将粒度仪光学体积比表面积 (${summary.rawSSA} m²/kg, ρ=1.0) 按材料密度 ${profile.density} g/cm³ 换算为质量比表面积 ${betSSA} m²/kg`);
    }
  }

  if (tableMeta?.columnCount > 1) {
    notes.push(`已精准重建 ${tableMeta.columnCount} 栏并排粒度表，共提取 ${curve.length} 个实测粒径点`);
  } else if (curve) {
    notes.push(`已提取 ${curve.length} 个实测粒径分布点`);
  } else if (sourceType !== 'text_csv') {
    notes.push('未检测到完整多栏累计粒度表，将使用提取的 D10/D50/D90 生成 Rosin-Rammler 连续级配');
  }

  if (sourceType === 'ocr_image' || sourceType === 'ocr_pdf') {
    warnings.push('当前来自本地 OCR 识别，密集小字或小数点可能存在识别误差，建议核对后再确认创建');
  }

  let confidence = 'low';
  let confidenceReason = '仅提取到部分信息，请手动核对';
  if (sourceType === 'vector_pdf' && crossCheckOk === true) {
    confidence = 'high';
    confidenceReason = `矢量 PDF 精准解析 · ${curve.length} 点实测曲线 · 交叉校验通过`;
  } else if (sourceType === 'vector_pdf' && summary.d50 !== null) {
    confidence = curve && crossCheckOk !== false ? 'high' : 'medium';
    confidenceReason = curve
      ? `矢量 PDF 解析 · 提取 ${curve.length} 点实测曲线`
      : '矢量 PDF 汇总粒径精准提取 (D10/D50/D90)';
  } else if (sourceType === 'text_csv' && curve) {
    confidence = 'high';
    confidenceReason = `文本/CSV 级配表解析 · 共 ${curve.length} 点`;
  } else if ((sourceType === 'ocr_image' || sourceType === 'ocr_pdf') && summary.d50 !== null) {
    confidence = crossCheckOk === true ? 'medium' : 'medium';
    confidenceReason = curve
      ? `本地 OCR 识别 · 提取 ${curve.length} 点曲线（请核对数值）`
      : '本地 OCR 提取特征粒径（请核对数值）';
  }

  return {
    isScannedPdf: false,
    sourceType,
    confidence,
    confidenceReason,
    warnings,
    notes,
    extracted: {
      sampleName: summary.sampleName,
      particleName: summary.particleName,
      d10: Number(d10.toFixed(3)),
      d50: Number(d50.toFixed(3)),
      d90: Number(d90.toFixed(3)),
      d95: summary.d95,
      d32: summary.d32,
      d43: summary.d43,
      rawSSA: summary.rawSSA,
      betSSA,
      ssaDensityAdjusted,
      density: profile.density,
      measuredCurve: curve,
      curvePointCount: curve ? curve.length : 0,
      curveD10,
      curveD50,
      curveD90
    },
    materialSpec: {
      name: summary.displayName,
      matchedLabel: profile.matchedLabel,
      category: profile.category,
      subType: profile.subType,
      isBinder: profile.isBinder,
      activityIndex: profile.activityIndex,
      density: profile.density,
      betSSA: betSSA || undefined,
      carbonFactor: profile.carbonFactor,
      costPerKg: profile.costPerKg,
      color: profile.color,
      massKg: profile.massKg,
      d10: Number(d10.toFixed(3)),
      d50: Number(d50.toFixed(3)),
      d90: Number(d90.toFixed(3)),
      d32: summary.d32 || undefined,
      d43: summary.d43 || undefined,
      measuredCurve: curve || undefined,
      useMeasuredCurve: Boolean(curve),
      psdSource: sourceType,
      particleShape: profile.particleShape
    },
    rawText
  };
}

/**
 * 解析 PDF.js 提取的带坐标文本项
 */
export function parseVectorPdfItems(textItems = [], fileName = '') {
  const { pageRows, rawText, visibleCharCount } = buildLinesFromPdfItems(textItems);
  const digitCount = (rawText.match(/\d/g) || []).length;

  // 若无文本层或极少文本，判定为扫描件/图片型 PDF
  if (visibleCharCount < 30 || digitCount < 3) {
    return {
      isScannedPdf: true,
      sourceType: 'ocr_pdf',
      confidence: 'low',
      confidenceReason: '未检测到可提取矢量文本层（疑似扫描件或图片型 PDF）',
      warnings: ['该 PDF 无有效文本层，需通过本地 OCR 引擎识别图片内容'],
      notes: [],
      extracted: null,
      materialSpec: null,
      rawText
    };
  }

  const tableResult = extractTableFromPdfItems(pageRows);
  const curve = tableResult?.curve || extractCurveFromText(rawText);
  const summary = extractSummaryMetrics(rawText, fileName);

  return finalizeParsedReport({
    summary,
    curve,
    rawText,
    fileName,
    sourceType: 'vector_pdf',
    tableMeta: tableResult
  });
}

/**
 * 解析 OCR 识别文本、纯文本报告或 CSV/TSV 级配文件
 */
export function parseReportText(rawText = '', fileName = '', options = {}) {
  const sourceType = options.sourceType || 'text_csv';
  const summary = extractSummaryMetrics(rawText, fileName);
  const curve = extractCurveFromText(rawText);

  return finalizeParsedReport({
    summary,
    curve,
    rawText,
    fileName,
    sourceType
  });
}
