/**
 * 自动化测试：原材料 PDF / OCR / CSV 报告解析引擎 (materialReportParser.js)
 * 完整覆盖马尔文 Mastersizer 3000 7 栏并排矢量 PDF、OCR 分块文本、mm 单位骨料报告、CSV 两列数据与扫描件 PDF 判定
 */

import {
  parseVectorPdfItems,
  parseReportText
} from '../src/engine/materialReportParser.js';

console.log('=== 开始测试原材料粒度报告解析引擎 (方案 1) ===');

// 与用户提供的华南理工大学马尔文 Mastersizer 3000 "525水泥" 报告完全一致的 74 组实测数据（7 栏并排）
const MALVERN_COLUMNS = [
  [
    ['0.100', '0.00'], ['0.113', '0.00'], ['0.128', '0.00'], ['0.146', '0.00'],
    ['0.166', '0.00'], ['0.188', '0.00'], ['0.214', '0.00'], ['0.243', '0.00'],
    ['0.276', '0.00'], ['0.314', '0.00'], ['0.357', '0.00']
  ],
  [
    ['0.405', '0.00'], ['0.461', '0.00'], ['0.523', '0.00'], ['0.594', '0.13'],
    ['0.675', '0.45'], ['0.767', '0.96'], ['0.872', '1.65'], ['0.991', '2.44'],
    ['1.125', '3.26'], ['1.279', '4.06'], ['1.453', '4.85']
  ],
  [
    ['1.651', '5.66'], ['1.875', '6.56'], ['2.131', '7.60'], ['2.421', '8.83'],
    ['2.750', '10.27'], ['3.125', '11.95'], ['3.550', '13.85'], ['4.034', '15.98'],
    ['4.583', '18.31'], ['5.207', '20.83'], ['5.916', '23.52']
  ],
  [
    ['6.722', '26.36'], ['7.637', '29.35'], ['8.677', '32.47'], ['9.858', '35.74'],
    ['11.201', '39.13'], ['12.726', '42.67'], ['14.459', '46.35'], ['16.427', '50.17'],
    ['18.664', '54.14'], ['21.206', '58.25'], ['24.093', '62.49']
  ],
  [
    ['27.373', '66.84'], ['31.101', '71.23'], ['35.335', '75.61'], ['40.147', '79.89'],
    ['45.613', '83.95'], ['51.824', '87.67'], ['58.881', '90.95'], ['66.898', '93.69'],
    ['76.007', '95.82'], ['86.356', '97.34'], ['98.114', '98.30']
  ],
  [
    ['111.474', '98.79'], ['126.653', '98.97'], ['143.898', '98.97'], ['163.491', '98.97'],
    ['185.753', '98.97'], ['211.045', '98.97'], ['239.781', '98.97'], ['272.431', '98.97'],
    ['309.525', '98.97'], ['351.671', '98.97'], ['399.555', '99.01']
  ],
  [
    ['453.960', '99.12'], ['515.772', '99.29'], ['586.001', '99.50'], ['665.792', '99.71'],
    ['756.448', '99.87'], ['859.447', '99.97'], ['976.471', '100.00'], ['1109.430', '100.00']
  ]
];

// 1. 构造模拟 PDF.js 提取的带精确 (x, y) 坐标文本项（含 7 栏并排表格与页脚）
const pdfItems = [
  { str: '华南理工大学材料学院-Analysis', x: 20, y: 30, width: 200, height: 14, page: 1 },
  { str: 'Malvern Panalytical', x: 350, y: 30, width: 140, height: 14, page: 1 },
  { str: '样品名称', x: 100, y: 110, width: 45, height: 9, page: 1 },
  { str: '"525水泥"的平均值', x: 155, y: 110, width: 90, height: 9, page: 1 },
  { str: '颗粒名称', x: 100, y: 165, width: 45, height: 9, page: 1 },
  { str: 'Cement', x: 155, y: 165, width: 45, height: 9, page: 1 },
  { str: '比表面积', x: 380, y: 195, width: 45, height: 9, page: 1 },
  { str: '920.2 m²/kg', x: 435, y: 195, width: 65, height: 9, page: 1 },
  { str: 'D [3,2]', x: 380, y: 210, width: 45, height: 9, page: 1 },
  { str: '6.520 μm', x: 435, y: 210, width: 50, height: 9, page: 1 },
  { str: 'D [4,3]', x: 380, y: 225, width: 45, height: 9, page: 1 },
  { str: '29.040 μm', x: 435, y: 225, width: 55, height: 9, page: 1 },
  { str: 'Dv (10)', x: 380, y: 240, width: 45, height: 9, page: 1 },
  { str: '2.685 μm', x: 435, y: 240, width: 50, height: 9, page: 1 },
  { str: 'Dv (50)', x: 380, y: 255, width: 45, height: 9, page: 1 },
  { str: '16.334 μm', x: 435, y: 255, width: 55, height: 9, page: 1 },
  { str: 'Dv (90)', x: 380, y: 270, width: 45, height: 9, page: 1 },
  { str: '56.743 μm', x: 435, y: 270, width: 55, height: 9, page: 1 },
  { str: 'Dv (95)', x: 380, y: 285, width: 45, height: 9, page: 1 },
  { str: '72.374 μm', x: 435, y: 285, width: 55, height: 9, page: 1 },
  { str: '结果', x: 20, y: 515, width: 30, height: 9, page: 1 }
];

// 写入 7 栏并排表头与 74 组数据
const headerY = 532;
for (let c = 0; c < MALVERN_COLUMNS.length; c++) {
  const baseX = 20 + c * 80;
  pdfItems.push({ str: '粒度 (μm)', x: baseX, y: headerY, width: 36, height: 8, page: 1 });
  pdfItems.push({ str: '% 体积 以下', x: baseX + 40, y: headerY, width: 36, height: 8, page: 1 });

  const colRows = MALVERN_COLUMNS[c];
  for (let r = 0; r < colRows.length; r++) {
    const rowY = headerY + 14 + r * 11;
    pdfItems.push({ str: colRows[r][0], x: baseX + 4, y: rowY, width: 30, height: 8, page: 1 });
    pdfItems.push({ str: colRows[r][1], x: baseX + 46, y: rowY, width: 24, height: 8, page: 1 });
  }
}

// 写入页脚
pdfItems.push({ str: 'Malvern Panalytical', x: 20, y: 780, width: 100, height: 8, page: 1 });
pdfItems.push({ str: 'Page 1 of 1', x: 270, y: 780, width: 50, height: 8, page: 1 });

const vecRes = parseVectorPdfItems(pdfItems, '林-20230920.pdf');
console.log('1. 马尔文 7 栏矢量 PDF 解析结果:', {
  name: vecRes.materialSpec.name,
  matchedLabel: vecRes.materialSpec.matchedLabel,
  d10: vecRes.materialSpec.d10,
  d50: vecRes.materialSpec.d50,
  d90: vecRes.materialSpec.d90,
  d32: vecRes.materialSpec.d32,
  density: vecRes.materialSpec.density,
  betSSA: vecRes.materialSpec.betSSA,
  ssaDensityAdjusted: vecRes.extracted.ssaDensityAdjusted,
  curvePoints: vecRes.extracted.curvePointCount,
  confidence: vecRes.confidence,
  confidenceReason: vecRes.confidenceReason
});

if (vecRes.isScannedPdf) throw new Error('矢量 PDF 被误判为扫描件');
if (vecRes.materialSpec.name !== '525水泥') throw new Error(`样品名称提取错误: ${vecRes.materialSpec.name}`);
if (Math.abs(vecRes.materialSpec.d10 - 2.685) > 0.002 ||
    Math.abs(vecRes.materialSpec.d50 - 16.334) > 0.002 ||
    Math.abs(vecRes.materialSpec.d90 - 56.743) > 0.002) {
  throw new Error('D10/D50/D90 提取不准确');
}
if (vecRes.extracted.curvePointCount !== 74) {
  throw new Error(`期望提取 74 个实测点，实际为 ${vecRes.extracted.curvePointCount}`);
}
if (vecRes.materialSpec.measuredCurve[0].d !== 0.1 || vecRes.materialSpec.measuredCurve[73].d !== 1109.43) {
  throw new Error('实测曲线首尾粒径点异常');
}
if (vecRes.confidence !== 'high') {
  throw new Error(`交叉校验应返回 high 置信度，实际: ${vecRes.confidence}`);
}
if (vecRes.materialSpec.category !== 'powder' || !vecRes.materialSpec.isBinder || vecRes.materialSpec.density !== 3.15) {
  throw new Error('525 水泥智能类别与密度推断不准确');
}
if (!vecRes.extracted.ssaDensityAdjusted || Math.abs(vecRes.materialSpec.betSSA - 292.1) > 2) {
  throw new Error(`激光粒度仪光学比表面积密度校正异常: ${vecRes.materialSpec.betSSA}`);
}

// 2. 测试马尔文 OCR 分块文本解析（模拟每栏先列粒径、再列百分比的纯文本 OCR 输出）
const ocrLines = [
  '样品名称 "525水泥"的平均值',
  '颗粒名称 Cement',
  '比表面积 920.2 m²/kg',
  'D [3,2] 6.520 μm',
  'Dv (10) 2.685 μm',
  'Dv (50) 16.334 μm',
  'Dv (90) 56.743 μm',
  '结果'
];
for (const col of MALVERN_COLUMNS) {
  ocrLines.push('粒度 (μm)');
  for (const [d] of col) ocrLines.push(d);
  ocrLines.push('% 体积 以下');
  for (const [, p] of col) ocrLines.push(p);
}
const ocrRes = parseReportText(ocrLines.join('\n'), '525_scan.png', { sourceType: 'ocr_image' });
console.log('2. OCR 分块文本解析结果:', {
  points: ocrRes.extracted.curvePointCount,
  d50: ocrRes.materialSpec.d50,
  warnings: ocrRes.warnings.length
});
if (ocrRes.extracted.curvePointCount !== 74 || Math.abs(ocrRes.materialSpec.d50 - 16.334) > 0.002) {
  throw new Error('OCR 分块文本未能完整提取 74 点曲线与 D50');
}

// 3. 测试英文骨料报告（mm 单位自动换算至 μm，cm²/g 换算及类别推断）
const aggText = `
Sample Name: Natural River Sand II-Zone
Specific Surface Area: 65 cm2/g
Density: 2.63 g/cm3
Dx (10): 0.16 mm
Dx (50): 0.48 mm
Dx (90): 1.85 mm
`;
const aggRes = parseReportText(aggText, 'river_sand.pdf', { sourceType: 'vector_pdf' });
console.log('3. 英文骨料 mm 换算解析结果:', {
  name: aggRes.materialSpec.name,
  category: aggRes.materialSpec.category,
  d10: aggRes.materialSpec.d10,
  d50: aggRes.materialSpec.d50,
  d90: aggRes.materialSpec.d90,
  betSSA: aggRes.materialSpec.betSSA,
  density: aggRes.materialSpec.density
});
if (aggRes.materialSpec.category !== 'aggregate' || aggRes.materialSpec.isBinder !== false) {
  throw new Error('河砂类别推断错误');
}
if (aggRes.materialSpec.d10 !== 160 || aggRes.materialSpec.d50 !== 480 || aggRes.materialSpec.d90 !== 1850) {
  throw new Error('mm -> μm 单位换算错误');
}
if (aggRes.materialSpec.betSSA !== 6.5) {
  throw new Error(`cm2/g -> m2/kg 换算错误: ${aggRes.materialSpec.betSSA}`);
}

// 4. 测试两列 CSV 级配数据解析（无汇总 D10/D50/D90 时自动反算）
const csvText = `
粒径(μm),累计通过率(%)
0.5,0
2.0,10
8.0,50
25.0,90
60.0,100
`;
const csvRes = parseReportText(csvText, '超细石英粉.csv', { sourceType: 'text_csv' });
console.log('4. CSV 两列数据解析结果:', {
  name: csvRes.materialSpec.name,
  d10: csvRes.materialSpec.d10,
  d50: csvRes.materialSpec.d50,
  d90: csvRes.materialSpec.d90,
  points: csvRes.extracted.curvePointCount
});
if (csvRes.extracted.curvePointCount !== 5 || Math.abs(csvRes.materialSpec.d50 - 8.0) > 0.01) {
  throw new Error('CSV 曲线反算 D50 失败');
}

// 5. 测试空文本/极少文本 PDF 判定为扫描件
const scannedRes = parseVectorPdfItems([{ str: 'Page 1', x: 10, y: 10, width: 30, height: 8, page: 1 }], 'scan.pdf');
console.log('5. 无文本层 PDF 扫描件判定:', { isScannedPdf: scannedRes.isScannedPdf });
if (!scannedRes.isScannedPdf) {
  throw new Error('无文本层扫描件 PDF 未正确识别');
}

console.log('=== 原材料粒度报告解析引擎所有单元测试全部通过! ===\n');
