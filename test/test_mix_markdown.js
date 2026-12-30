/**
 * 自动化测试：配合比 Markdown 直观对照表导出引擎 (mixMarkdownExporter.js)
 */

import assert from 'node:assert/strict';
import { store } from '../src/core/store.js';
import { BENCHMARK_PRESETS } from '../src/core/constants.js';
import { runFullPackingAnalysis } from '../src/engine/maaPackingMath.js';
import {
  formatMixValue,
  extractNonZeroMixItems,
  buildMixTableData,
  generateMixMarkdown,
  generateMixTableMarkdown
} from '../src/engine/mixMarkdownExporter.js';

console.log('=== 开始测试配合比 Markdown 导出引擎 ===');

// 1. 数值格式化与 0 值过滤
assert.equal(formatMixValue(720), '720');
assert.equal(formatMixValue(720.0), '720');
assert.equal(formatMixValue(7.2), '7.2');
assert.equal(formatMixValue(18.5), '18.5');
assert.equal(formatMixValue(0.25), '0.25');
assert.equal(formatMixValue(0), null);
assert.equal(formatMixValue(-5), null);
assert.equal(formatMixValue(0.001), null);
assert.equal(formatMixValue(NaN), null);
console.log('1. 数值格式化与零值过滤校验通过');

// 2. 默认预设 M10：掺量为 0 的材料（cement425, flyAsh, microbeads, riverSand, EA, SRA）严格不显示
store.applyPreset('m10-wille-ambient', false);
const m10State = store.getState();
const m10Analysis = runFullPackingAnalysis(
  m10State.materials,
  m10State.qModulus,
  m10State.waterBinderRatio,
  m10State.dMin,
  m10State.dMax,
  m10State.curingRegime,
  m10State.compactionRegime,
  m10State.specimenSize
);
const m10Items = extractNonZeroMixItems(m10State.materials);
const m10Keys = m10Items.map(it => it.key);

for (const zeroKey of ['cement425', 'flyAsh', 'microbeads', 'riverSand', '__ea__', '__sra__']) {
  assert.ok(!m10Keys.includes(zeroKey), `M10 不应包含零掺量组分 ${zeroKey}`);
}
for (const activeKey of ['cement', 'silicaFume', 'quartzPowder', 'fineSand', 'coarseSand', 'pce', 'fiber', 'water']) {
  assert.ok(m10Keys.includes(activeKey), `M10 应包含有效组分 ${activeKey}`);
}

const m10Md = generateMixMarkdown({
  indexLabel: '1',
  name: BENCHMARK_PRESETS[0].name,
  materials: m10State.materials,
  analysisResult: m10Analysis,
  waterBinderRatio: m10State.waterBinderRatio,
  qModulus: m10State.qModulus,
  curingRegime: m10State.curingRegime,
  compactionRegime: m10State.compactionRegime,
  specimenSize: m10State.specimenSize
});

const m10HeaderLine = m10Md.split('\n').find(l => l.startsWith('| 编号 |'));
assert.ok(m10HeaderLine, '应包含横向配合比表头');
assert.ok(m10HeaderLine.includes('水泥 (kg/m³)'), '表头应含 水泥 (kg/m³)');
assert.ok(m10HeaderLine.includes('硅灰 (kg/m³)'), '表头应含 硅灰 (kg/m³)');
assert.ok(m10HeaderLine.includes('水 (kg/m³)'), '表头应含 水 (kg/m³)');
assert.ok(!m10HeaderLine.includes('微珠粉'), 'M10 表头不应含零掺量的微珠粉');
assert.ok(!m10HeaderLine.includes('河砂'), 'M10 表头不应含零掺量的河砂');
assert.ok(!m10HeaderLine.includes('矿渣/粉煤灰'), 'M10 表头不应含零掺量的矿渣/粉煤灰');
assert.ok(!m10HeaderLine.includes('膨胀剂'), 'M10 表头不应含零掺量的膨胀剂');
assert.ok(!m10HeaderLine.includes('减缩组分'), 'M10 表头不应含零掺量的减缩组分');

console.log('2. M10 单配比 Markdown 示例：\n' + m10Md.split('\n').slice(0, 5).join('\n'));

// 3. M30 预设：含 EA=10%、SRA=1.2%，quartzPowder=0、microbeads=0
store.applyPreset('m30-cfst-low-shrink', false);
const m30State = store.getState();
const m30Items = extractNonZeroMixItems(m30State.materials);
const m30Map = new Map(m30Items.map(it => [it.key, it]));
assert.ok(!m30Map.has('quartzPowder'), 'M30 不应包含零掺量石英粉');
assert.ok(!m30Map.has('microbeads'), 'M30 不应包含零掺量微珠粉');
assert.ok(m30Map.has('__ea__'), 'M30 应自动包含膨胀剂 (EA)');
assert.ok(m30Map.has('__sra__'), 'M30 应自动包含减缩组分 (SRA)');
const m30Binder = store.getTotalBinderMass();
assert.equal(m30Map.get('__ea__').formattedMass, formatMixValue(m30Binder * 0.1));
assert.equal(m30Map.get('__sra__').formattedMass, formatMixValue(m30Binder * 0.012));

const m30Md = generateMixMarkdown({
  indexLabel: '1',
  name: 'M30',
  materials: m30State.materials
}, { includeMetrics: false, includeMaterialNotes: false, includeMeta: false });
assert.ok(m30Md.includes('膨胀剂 (kg/m³)'));
assert.ok(m30Md.includes('减缩组分 (kg/m³)'));
assert.ok(!m30Md.includes('石英粉'));
console.log('3. M30 含膨胀剂/减缩组分校验通过:\n' + m30Md.trim());

// 4. 同时启用 P·II 52.5R 与 P·O 42.5 水泥时的列标签消歧
const dualCementMats = JSON.parse(JSON.stringify(m10State.materials));
dualCementMats.cement.massKg = 500;
dualCementMats.cement425.massKg = 250;
const dualItems = extractNonZeroMixItems(dualCementMats);
const dualLabels = dualItems.map(it => it.label);
assert.ok(dualLabels.includes('水泥(52.5R)'), '双水泥共存时应标记 水泥(52.5R)');
assert.ok(dualLabels.includes('水泥(42.5)'), '双水泥共存时应标记 水泥(42.5)');
console.log('4. 双水泥标号并存消歧校验通过');

// 5. 自定义材料名称含竖线 | 时的 Markdown 转义
const pipeMats = {
  cement: { id: 'cement', name: '水泥', category: 'powder', isBinder: true, massKg: 700 },
  custom_x: { id: 'custom_x', name: '特种骨料|A型', category: 'aggregate', isBinder: false, isCustom: true, massKg: 300 },
  water: { id: 'water', name: '水', category: 'liquid', massKg: 150 }
};
const pipeMd = generateMixMarkdown({ indexLabel: '1', materials: pipeMats }, { includeMeta: false, includeMaterialNotes: false, includeMetrics: false });
assert.ok(pipeMd.includes('特种骨料\\|A型 (kg/m³)'), '自定义材料名中的竖线应被转义');
console.log('5. Markdown 特殊字符转义校验通过');

// 6. 多组配合比对比表：所有组都为 0 的列不出现，仅部分组为 0 的单元格显示 "-"
const entryA = {
  indexLabel: '1',
  name: '基准组',
  materials: {
    cement: { id: 'cement', name: '水泥', category: 'powder', isBinder: true, massKg: 720 },
    silicaFume: { id: 'silicaFume', name: '硅灰', category: 'powder', isBinder: true, massKg: 100 },
    microbeads: { id: 'microbeads', name: '微珠粉', category: 'powder', isBinder: true, massKg: 0 },
    riverSand: { id: 'riverSand', name: '河砂', category: 'aggregate', isBinder: false, massKg: 0 },
    water: { id: 'water', name: '水', category: 'liquid', massKg: 160 }
  }
};
const entryB = {
  indexLabel: '2',
  name: '微珠组',
  materials: {
    cement: { id: 'cement', name: '水泥', category: 'powder', isBinder: true, massKg: 650 },
    silicaFume: { id: 'silicaFume', name: '硅灰', category: 'powder', isBinder: true, massKg: 100 },
    microbeads: { id: 'microbeads', name: '微珠粉', category: 'powder', isBinder: true, massKg: 70 },
    riverSand: { id: 'riverSand', name: '河砂', category: 'aggregate', isBinder: false, massKg: 0 },
    water: { id: 'water', name: '水', category: 'liquid', massKg: 155 }
  }
};
const cmpData = buildMixTableData([entryA, entryB]);
assert.ok(cmpData.isMulti);
assert.ok(!cmpData.columns.some(c => c.key === 'riverSand'), '所有组均为 0 的河砂列不应显示');
assert.ok(cmpData.columns.some(c => c.key === 'microbeads'), '任一组 > 0 的微珠粉列应显示');
const mbIdx = cmpData.columns.findIndex(c => c.key === 'microbeads');
assert.equal(cmpData.rows[0].values[mbIdx], '-', '未掺微珠粉的行应显示 -');
assert.equal(cmpData.rows[1].values[mbIdx], '70', '掺微珠粉的行应显示 70');

const cmpMd = generateMixTableMarkdown([entryA, entryB], { includeMetrics: false, includeMaterialNotes: false });
assert.ok(cmpMd.includes('| 编号 | 方案 | 水泥 (kg/m³) | 硅灰 (kg/m³) | 微珠粉 (kg/m³) | 水 (kg/m³) |'));
assert.ok(!cmpMd.includes('河砂'));
console.log('6. 多组配合比对比汇总校验通过:\n' + cmpMd.trim());

// 7. 全部材料为 0 时的兜底提示
const emptyMd = generateMixMarkdown({
  indexLabel: '1',
  materials: {
    cement: { id: 'cement', name: '水泥', category: 'powder', isBinder: true, massKg: 0 }
  }
});
assert.ok(emptyMd.includes('暂无大于 0 的有效材料用量'));
console.log('7. 空配比兜底提示校验通过');

// 8. 恢复默认预设
store.applyPreset('m10-wille-ambient', false);
console.log('=== 配合比 Markdown 导出引擎全部测试通过 ===');
