/**
 * UHPC 配合比 Markdown 直观对照表导出引擎 (零 DOM 依赖)
 * 输出横向配合比表格（材料为列，单位 kg/m³，编号为行），并严格过滤掺量为 0 的组分。
 */

import { CURING_REGIMES, COMPACTION_REGIMES, SPECIMEN_SIZES } from '../core/constants.js';

const STANDARD_ORDER = [
  'cement',
  'cement425',
  'silicaFume',
  'microbeads',
  'flyAsh',
  'quartzPowder',
  'fineSand',
  'coarseSand',
  'riverSand',
  'pce',
  'fiber',
  'water'
];

const FIBER_SHAPE_LABELS = {
  straight: '平直型',
  hooked: '端钩型',
  wavy: '波纹型',
  hybrid_pe: '混杂PE'
};

/**
 * 格式化配合比用量数字：最多保留 2 位小数并去掉末尾多余的 0。
 * 若数值无效或四舍五入后 <= 0，则返回 null（表示应隐藏该组分）。
 */
export function formatMixValue(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  const rounded = Number(num.toFixed(2));
  if (rounded <= 0) return null;
  return String(rounded);
}

/**
 * 转义 Markdown 表格单元格中的竖线与换行符
 */
export function escapeMdCell(text) {
  return String(text ?? '')
    .replace(/\r?\n/g, ' ')
    .replace(/\|/g, '\\|')
    .trim();
}

/**
 * 计算材料集合中的活性胶凝材料总质量 B_act (kg/m³)
 */
export function getTotalBinderMass(materials = {}) {
  let binder = 0;
  for (const mat of Object.values(materials)) {
    if (mat && (mat.category === 'powder' || mat.category === 'aggregate') && mat.isBinder) {
      const m = Number(mat.massKg) || 0;
      if (m > 0) binder += m;
    }
  }
  return binder;
}

/**
 * 生成直观简洁的表格列简称（类似工程报告配合比表头）
 */
export function getShortMaterialLabel(key, mat, activeKeys = new Set()) {
  switch (key) {
    case 'cement':
      return activeKeys.has('cement425') ? '水泥(52.5R)' : '水泥';
    case 'cement425':
      return '水泥(42.5)';
    case 'silicaFume':
      return '硅灰';
    case 'microbeads':
      return '微珠粉';
    case 'flyAsh':
      return '矿渣/粉煤灰';
    case 'quartzPowder':
      return '石英粉';
    case 'fineSand':
      return '细砂';
    case 'coarseSand':
      return '中粗砂';
    case 'riverSand':
      return '河砂';
    case 'pce':
      return '减水剂';
    case 'fiber':
      return '钢纤维';
    case 'water':
      return '水';
    default:
      return (mat?.name || key || '未知材料').trim();
  }
}

function getCategoryOrder(category) {
  switch (category) {
    case 'powder': return 1;
    case 'aggregate': return 2;
    case 'admixture': return 3;
    case 'fiber': return 4;
    case 'liquid': return 5;
    case 'functional': return 6;
    default: return 7;
  }
}

function buildSpecNote(mat) {
  if (!mat) return '';
  if (mat.category === 'admixture' && mat.admixtureProps) {
    const ap = mat.admixtureProps;
    const parts = [];
    if (Number(ap.dosagePercent) > 0) parts.push(`掺量 ${formatMixValue(ap.dosagePercent)}%`);
    if (Number(ap.solidContent) > 0) parts.push(`固含 ${formatMixValue(ap.solidContent)}%`);
    if (Number(ap.waterReductionRate) > 0) parts.push(`减水率 ${formatMixValue(ap.waterReductionRate)}%`);
    return parts.join('，');
  }
  if (mat.category === 'fiber' && mat.fiberProps) {
    const fp = mat.fiberProps;
    const parts = [];
    if (Number(fp.volumeFraction) > 0) parts.push(`Vf=${formatMixValue(fp.volumeFraction)}%`);
    if (Number(fp.length) > 0) parts.push(`L=${formatMixValue(fp.length)}mm`);
    if (Number(fp.diameter) > 0) parts.push(`d=${formatMixValue(fp.diameter)}mm`);
    if (fp.shape) parts.push(FIBER_SHAPE_LABELS[fp.shape] || fp.shape);
    return parts.join('，');
  }
  return '';
}

/**
 * 提取单个配合比中所有掺量 > 0 的有效组分（按 粉体 → 骨料 → 外加剂 → 纤维 → 水 → 功能组分 排序）
 */
export function extractNonZeroMixItems(materials = {}, options = {}) {
  const { useFullNames = false } = options;
  const activeEntries = [];
  const activeKeys = new Set();

  for (const [key, mat] of Object.entries(materials || {})) {
    if (!mat) continue;
    const formatted = formatMixValue(mat.massKg);
    if (!formatted) continue;
    activeKeys.add(key);
    activeEntries.push([key, mat, formatted]);
  }

  // 汇总外加剂内嵌的膨胀剂 (EA) 与减缩剂 (SRA) 掺量
  let eaPercentSum = 0;
  let sraPercentSum = 0;
  for (const mat of Object.values(materials || {})) {
    if (mat && mat.category === 'admixture' && mat.admixtureProps) {
      eaPercentSum += Math.max(0, Number(mat.admixtureProps.eaPercent) || 0);
      sraPercentSum += Math.max(0, Number(mat.admixtureProps.sraPercent) || 0);
    }
  }

  const binderMass = getTotalBinderMass(materials);

  // 排序：粉体 -> 骨料 -> 减水剂 -> 钢纤维 -> 水；同类别按预设顺序排在前
  activeEntries.sort(([ka, ma], [kb, mb]) => {
    const catDiff = getCategoryOrder(ma.category) - getCategoryOrder(mb.category);
    if (catDiff !== 0) return catDiff;
    const ia = STANDARD_ORDER.indexOf(ka);
    const ib = STANDARD_ORDER.indexOf(kb);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return String(ma.name || ka).localeCompare(String(mb.name || kb), 'zh-CN');
  });

  const labelCounts = new Map();
  const preliminary = activeEntries.map(([key, mat, formattedMass]) => {
    const fullName = String(mat.name || key).trim();
    const label = useFullNames ? fullName : getShortMaterialLabel(key, mat, activeKeys);
    labelCounts.set(label, (labelCounts.get(label) || 0) + 1);
    return {
      key,
      label,
      fullName,
      category: mat.category || 'other',
      massKg: Number(Number(mat.massKg).toFixed(2)),
      formattedMass,
      unit: 'kg/m³',
      specNote: buildSpecNote(mat)
    };
  });

  // 若出现自定义材料简称冲突，则自动回退到完整名称避免混淆
  const items = preliminary.map(item => ({
    ...item,
    label: labelCounts.get(item.label) > 1 ? item.fullName : item.label
  }));

  // 膨胀剂 (EA) 与减缩组分 (SRA)：仅当掺量 > 0 且换算质量 > 0 时显示
  if (binderMass > 0 && eaPercentSum > 0) {
    const eaMass = binderMass * (eaPercentSum / 100);
    const eaFormatted = formatMixValue(eaMass);
    if (eaFormatted) {
      items.push({
        key: '__ea__',
        label: useFullNames ? '高活性 CaO-CSA 膨胀剂 (EA)' : '膨胀剂',
        fullName: '高活性 CaO-CSA 复合膨胀剂 (EA)',
        category: 'functional',
        massKg: Number(eaMass.toFixed(2)),
        formattedMass: eaFormatted,
        unit: 'kg/m³',
        specNote: `占胶材掺量 ${formatMixValue(eaPercentSum)}%`
      });
    }
  }

  if (binderMass > 0 && sraPercentSum > 0) {
    const sraMass = binderMass * (sraPercentSum / 100);
    const sraFormatted = formatMixValue(sraMass);
    if (sraFormatted) {
      items.push({
        key: '__sra__',
        label: useFullNames ? '聚醚类减缩剂 (SRA)' : '减缩组分',
        fullName: '聚醚类减缩剂 (SRA)',
        category: 'functional',
        massKg: Number(sraMass.toFixed(2)),
        formattedMass: sraFormatted,
        unit: 'kg/m³',
        specNote: `占胶材掺量 ${formatMixValue(sraPercentSum)}%`
      });
    }
  }

  return items;
}

/**
 * 构建单条或多条配合比共用的结构化横向表格数据（供 Markdown 与预览 HTML 共用）
 */
export function buildMixTableData(entries = [], options = {}) {
  const { useFullNames = false } = options;
  const list = Array.isArray(entries) ? entries.filter(Boolean) : [];
  if (list.length === 0) {
    return { columns: [], rows: [], isMulti: false, materialNotes: [] };
  }

  const isMulti = list.length > 1;
  const perEntryItems = list.map(entry => extractNonZeroMixItems(entry.materials, { useFullNames }));

  // 合并所有出现过的非零材料列（保持科学排序）
  const columnMap = new Map();
  const columnOrder = [];

  for (const items of perEntryItems) {
    for (const item of items) {
      if (!columnMap.has(item.key)) {
        columnMap.set(item.key, {
          key: item.key,
          label: item.label,
          fullName: item.fullName,
          category: item.category,
          unit: item.unit,
          specNote: item.specNote
        });
        columnOrder.push(item.key);
      } else if (!columnMap.get(item.key).specNote && item.specNote) {
        columnMap.get(item.key).specNote = item.specNote;
      }
    }
  }

  columnOrder.sort((ka, kb) => {
    const ca = columnMap.get(ka);
    const cb = columnMap.get(kb);
    const catDiff = getCategoryOrder(ca.category) - getCategoryOrder(cb.category);
    if (catDiff !== 0) return catDiff;
    const ia = STANDARD_ORDER.indexOf(ka);
    const ib = STANDARD_ORDER.indexOf(kb);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    if (ka === '__ea__' && kb === '__sra__') return -1;
    if (ka === '__sra__' && kb === '__ea__') return 1;
    return String(ca.label).localeCompare(String(cb.label), 'zh-CN');
  });

  // 多组对比时若存在重名标签（如不同组分别启用了 cement 与 cement425），统一修正为区分度更高的标签
  const labelCounts = new Map();
  for (const key of columnOrder) {
    const col = columnMap.get(key);
    if (key === 'cement' && columnMap.has('cement425') && !useFullNames) {
      col.label = '水泥(52.5R)';
    }
    labelCounts.set(col.label, (labelCounts.get(col.label) || 0) + 1);
  }
  const columns = columnOrder.map(key => {
    const col = columnMap.get(key);
    if (labelCounts.get(col.label) > 1) {
      col.label = col.fullName;
    }
    return col;
  });

  const rows = list.map((entry, idx) => {
    const itemMap = new Map(perEntryItems[idx].map(it => [it.key, it]));
    const values = columns.map(col => itemMap.get(col.key)?.formattedMass ?? '-');
    return {
      indexLabel: entry.indexLabel || String(idx + 1),
      name: entry.name || '',
      note: entry.note || '',
      values,
      entry,
      items: perEntryItems[idx]
    };
  });

  // 生成简洁的材料规格说明列表
  const formattedNotes = columns.map(col => {
    let text = col.fullName || col.label;
    if (col.specNote) text += `（${col.specNote}）`;
    return {
      key: col.key,
      label: col.label,
      fullName: col.fullName,
      specNote: col.specNote,
      text
    };
  });

  return { columns, rows, isMulti, materialNotes: formattedNotes };
}

function buildEntryMetaLine(entry) {
  const parts = [];
  if (entry.name) parts.push(`方案：${entry.name}`);
  if (entry.waterBinderRatio !== undefined && entry.waterBinderRatio !== null) {
    parts.push(`水胶比 w/b = ${entry.waterBinderRatio}`);
  }
  if (entry.qModulus !== undefined && entry.qModulus !== null) {
    parts.push(`分布模数 q = ${entry.qModulus}`);
  }
  const res = entry.analysisResult;
  if (res?.totalConcreteMass) {
    parts.push(`理论容重 = ${res.totalConcreteMass} kg/m³`);
  }
  const curing = entry.curingRegime ? CURING_REGIMES[entry.curingRegime] : null;
  if (curing) {
    parts.push(`养护：${curing.shortName || curing.name}`);
  }
  const compaction = entry.compactionRegime ? COMPACTION_REGIMES[entry.compactionRegime] : null;
  if (compaction) {
    parts.push(`工艺：${compaction.shortName || compaction.name}`);
  }
  const specimen = entry.specimenSize ? SPECIMEN_SIZES[entry.specimenSize] : null;
  if (specimen && entry.specimenSize !== 'cube_100') {
    parts.push(`试件：${specimen.shortName}`);
  }
  if (entry.note) {
    parts.push(`备注：${entry.note}`);
  }
  return parts.join(' · ');
}

/**
 * 将单条或多条配合比导出为直观的 Markdown 文本
 */
export function generateMixTableMarkdown(entries = [], options = {}) {
  const {
    title = '配合比',
    useFullNames = false,
    includeMeta = true,
    includeMaterialNotes = true,
    includeMetrics = true
  } = options;

  const { columns, rows, isMulti, materialNotes } = buildMixTableData(entries, { useFullNames });
  if (columns.length === 0 || rows.length === 0) {
    return `## ${title}\n\n> 当前配合比暂无大于 0 的有效材料用量。\n`;
  }

  const lines = [];
  lines.push(`## ${title}`);
  lines.push('');

  // 表头：首列为编号（多组对比时增加方案列），后续每列为 材料 (kg/m³)
  const headerCells = isMulti
    ? ['编号', '方案', ...columns.map(c => `${escapeMdCell(c.label)} (${c.unit})`)]
    : ['编号', ...columns.map(c => `${escapeMdCell(c.label)} (${c.unit})`)];

  const alignCells = headerCells.map((_, i) => (isMulti && i === 1 ? ':---' : ':---:'));

  lines.push(`| ${headerCells.join(' | ')} |`);
  lines.push(`| ${alignCells.join(' | ')} |`);

  for (const row of rows) {
    const cells = isMulti
      ? [escapeMdCell(row.indexLabel), escapeMdCell(row.name || '-'), ...row.values]
      : [escapeMdCell(row.indexLabel), ...row.values];
    lines.push(`| ${cells.join(' | ')} |`);
  }

  // 单组配比摘要行
  if (includeMeta && !isMulti) {
    const metaLine = buildEntryMetaLine(rows[0].entry);
    if (metaLine) {
      lines.push('');
      lines.push(`> ${metaLine}`);
    }
  }

  // 材料规格说明（简化表头或存在外加剂/纤维/功能组分参数时特别有用）
  if (includeMaterialNotes && materialNotes.length > 0) {
    const notesToShow = useFullNames
      ? materialNotes.filter(n => Boolean(n.specNote))
      : materialNotes;
    if (notesToShow.length > 0) {
      lines.push('');
      lines.push('### 材料规格说明');
      lines.push('');
      for (const n of notesToShow) {
        lines.push(`- **${escapeMdCell(n.label)}**：${escapeMdCell(n.text)}`);
      }
    }
  }

  // 核心性能指标表
  if (includeMetrics) {
    const metricRows = [];
    for (const row of rows) {
      const res = row.entry.analysisResult;
      const sum = row.entry.summary;
      if (res) {
        const flowStr = Array.isArray(res.predictedFlowRange)
          ? `${res.predictedFlowRange[0]}~${res.predictedFlowRange[1]}`
          : (res.predictedFlow ?? '-');
        metricRows.push({
          label: row.indexLabel,
          name: row.name || '-',
          phi: res.packingDensity !== undefined ? res.packingDensity.toFixed(3) : '-',
          flow: flowStr,
          comp: res.predictedStrengthMPa !== undefined ? res.predictedStrengthMPa.toFixed(1) : '-',
          flex: res.flexuralStrengthMPa !== undefined ? res.flexuralStrengthMPa.toFixed(1) : '-',
          tens: res.tensileUltimateMPa !== undefined ? res.tensileUltimateMPa.toFixed(1) : '-',
          ec: res.elasticModulusGPa !== undefined ? String(res.elasticModulusGPa) : '-',
          shrink: res.shrinkage90d !== undefined ? String(res.shrinkage90d) : '-',
          cost: res.totalCostRMB !== undefined ? `¥${res.totalCostRMB}` : '-',
          carbon: res.totalCarbonKg !== undefined ? String(res.totalCarbonKg) : '-'
        });
      } else if (sum) {
        const flowStr = Array.isArray(sum.flowRange)
          ? `${sum.flowRange[0]}~${sum.flowRange[1]}`
          : '-';
        metricRows.push({
          label: row.indexLabel,
          name: row.name || '-',
          phi: sum.packingDensity !== undefined ? Number(sum.packingDensity).toFixed(3) : '-',
          flow: flowStr,
          comp: sum.strengthMPa !== undefined ? Number(sum.strengthMPa).toFixed(1) : '-',
          flex: sum.flexuralMPa !== undefined ? Number(sum.flexuralMPa).toFixed(1) : '-',
          tens: sum.tensileMPa !== undefined ? Number(sum.tensileMPa).toFixed(1) : '-',
          ec: '-',
          shrink: '-',
          cost: sum.totalCostRMB !== undefined ? `¥${sum.totalCostRMB}` : '-',
          carbon: sum.totalCarbonKg !== undefined ? String(sum.totalCarbonKg) : '-'
        });
      }
    }

    if (metricRows.length > 0) {
      lines.push('');
      lines.push('### 核心性能指标');
      lines.push('');
      const hasDetailCols = rows.some(r => Boolean(r.entry.analysisResult));
      const mHeader = isMulti
        ? (hasDetailCols
          ? ['编号', '方案', '密实度 Φ', '扩展度 (mm)', '28d抗压 (MPa)', '抗折 (MPa)', '抗拉 (MPa)', '弹模 (GPa)', '90d自收缩 (με)', '成本 (/m³)', '碳排 (kgCO₂/m³)']
          : ['编号', '方案', '密实度 Φ', '扩展度 (mm)', '28d抗压 (MPa)', '抗折 (MPa)', '抗拉 (MPa)', '成本 (/m³)', '碳排 (kgCO₂/m³)'])
        : ['密实度 Φ', '扩展度 (mm)', '28d抗压 (MPa)', '抗折 (MPa)', '抗拉 (MPa)', '弹模 (GPa)', '90d自收缩 (με)', '成本 (/m³)', '碳排 (kgCO₂/m³)'];
      const mAlign = mHeader.map((_, i) => (isMulti && i === 1 ? ':---' : ':---:'));
      lines.push(`| ${mHeader.join(' | ')} |`);
      lines.push(`| ${mAlign.join(' | ')} |`);
      for (const mr of metricRows) {
        const vals = isMulti
          ? (hasDetailCols
            ? [mr.label, escapeMdCell(mr.name), mr.phi, mr.flow, mr.comp, mr.flex, mr.tens, mr.ec, mr.shrink, mr.cost, mr.carbon]
            : [mr.label, escapeMdCell(mr.name), mr.phi, mr.flow, mr.comp, mr.flex, mr.tens, mr.cost, mr.carbon])
          : [mr.phi, mr.flow, mr.comp, mr.flex, mr.tens, mr.ec, mr.shrink, mr.cost, mr.carbon];
        lines.push(`| ${vals.join(' | ')} |`);
      }
    }
  }

  return `${lines.join('\n')}\n`;
}

/**
 * 便捷方法：导出单个配合比 Markdown
 */
export function generateMixMarkdown(entry, options = {}) {
  return generateMixTableMarkdown(entry ? [entry] : [], options);
}
