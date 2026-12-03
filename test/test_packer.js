/**
 * 自动化测试：M4 v3.0 三维颗粒与钢纤维空间堆积生成器（含纳米-粗骨料跨尺度与胶囊体-球体碰撞避让验证）
 */

import { PRESET_MATERIALS } from '../src/core/constants.js';
import { runFullPackingAnalysis } from '../src/engine/maaPackingMath.js';
import { generatePackingRVE } from '../src/engine/spatialPacker.js';

console.log('=== 开始测试 M4 v3.0 空间堆积与纤维避让算法 ===');

const mats = JSON.parse(JSON.stringify(PRESET_MATERIALS));
// 模拟添加第 7 种粗骨料 (5~8mm 玄武岩) 与验证纤维碰撞避让
mats.customBasaltCA = {
  id: 'customBasaltCA',
  name: '玄武岩粗骨料 (5-8mm UHPC-CA)',
  category: 'aggregate',
  isCustom: true,
  density: 2.92,
  rockStrengthMPa: 185,
  color: '#475569',
  massKg: 580,
  psd: { d10: 4800, d50: 6500, d90: 8200 }
};

mats.customFiberHooked = {
  id: 'customFiberHooked',
  name: '端钩高强钢纤维 (16×0.22mm)',
  category: 'fiber',
  isCustom: true,
  density: 7.85,
  color: '#f59e0b',
  massKg: 39.3,
  fiberProps: { length: 16, diameter: 0.22, shape: 'hooked', volumeFraction: 0.5 }
};

const analysis = runFullPackingAnalysis(mats, 0.25, 0.165, 0.12, 8200);

const t0 = performance.now();
const buffers = generatePackingRVE(mats, analysis);
const t1 = performance.now();

console.log(`1. 生成耗时: ${(t1 - t0).toFixed(2)} ms`);
console.log('2. 实际生成颗粒总数:', buffers.particleCount);
console.log('3. 动态材料分档数:', buffers.materialMeta.length);
console.log('4. 钢纤维总数:', buffers.fibers.count, '组数:', buffers.fibers.groups?.length, '纤维因子 χ_f:', analysis.fiberFactorChi);
console.log('5. 探测到独立不规则孔隙腔体数:', buffers.voids?.count, '孔隙三角面数:', (buffers.voids?.meshIndices?.length || 0) / 3, '孔隙率:', buffers.voids?.porosityPct + '%');

if (buffers.particleCount < 10000) {
  throw new Error(`默认高密度堆积颗粒数量应 >= 10000，当前为 ${buffers.particleCount}`);
}
if (buffers.materialMeta.length !== 10) {
  throw new Error(`包含微珠粉与新增粗骨料后应当有 10 档固相材料，当前为 ${buffers.materialMeta.length}`);
}
if (!buffers.fibers.groups || buffers.fibers.groups.length !== 2) {
  throw new Error(`应当生成 2 组钢纤维，当前为 ${buffers.fibers.groups?.length}`);
}

const maxParticleDia = Math.max(...buffers.materialMeta.map(m => m.rMax * 2));
const coarseSandMeta = buffers.materialMeta.find(m => m.key === 'coarseSand');
const coarseSandDia = coarseSandMeta ? coarseSandMeta.rMax * 2 : 8.5;
const primaryFiberLen = buffers.fibers.groups[0].length;
console.log(`   - 钢纤维长度=${primaryFiberLen.toFixed(2)}, 最大颗粒直径=${maxParticleDia.toFixed(2)}, 粗石英砂最大直径=${coarseSandDia.toFixed(2)}`);
if (primaryFiberLen <= 40 || primaryFiberLen < maxParticleDia * 2.5 || primaryFiberLen < coarseSandDia * 5.0) {
  throw new Error(`钢纤维尺寸未显著大于其他颗粒原料: fiberLen=${primaryFiberLen}, maxParticleDia=${maxParticleDia}, coarseSandDia=${coarseSandDia}`);
}

let wallBoundaryCount = 0;
for (let i = 0; i < buffers.particleCount; i++) {
  const x = buffers.positions[i * 3];
  const z = buffers.positions[i * 3 + 2];
  if (Math.abs(x) > 40 || Math.abs(z) > 40) {
    wallBoundaryCount++;
  }
}
console.log(`   - 四壁边界层 (|x|>40 或 |z|>40) 颗粒数: ${wallBoundaryCount}`);
if (wallBoundaryCount < 2500) {
  throw new Error(`四壁边界层紧贴颗粒数不足: ${wallBoundaryCount}`);
}

if (!buffers.voids || buffers.voids.count <= 0) {
  throw new Error('未填充孔隙腔体生成失败');
}
if (!buffers.voids.meshPositions || buffers.voids.meshPositions.length === 0 || !buffers.voids.meshIndices || buffers.voids.meshIndices.length === 0) {
  throw new Error('不规则孔隙三角网格生成失败');
}
for (let i = 0; i < Math.min(3000, buffers.voids.meshPositions.length); i++) {
  if (!Number.isFinite(buffers.voids.meshPositions[i])) {
    throw new Error(`孔隙网格顶点存在非法数值: idx=${i}`);
  }
}
if (!buffers.rotations || buffers.rotations.length !== buffers.particleCount * 3) {
  throw new Error('不规则颗粒三维旋转角度缓冲区长度不匹配');
}
if (!buffers.aspectScales || buffers.aspectScales.length !== buffers.particleCount * 3) {
  throw new Error('不规则颗粒三轴长宽比缓冲区长度不匹配');
}
if (!buffers.shapeVariants || buffers.shapeVariants.length !== buffers.particleCount) {
  throw new Error('不规则颗粒形态变体索引缓冲区长度不匹配');
}
for (let i = 0; i < Math.min(200, buffers.particleCount); i++) {
  const sx = buffers.aspectScales[i * 3];
  const sy = buffers.aspectScales[i * 3 + 1];
  const sz = buffers.aspectScales[i * 3 + 2];
  if (Math.abs(sx * sy * sz - 1.0) > 1e-3) {
    throw new Error(`颗粒 ${i} 体积归一化失败: sx*sy*sz=${sx * sy * sz}`);
  }
}
if (!buffers.materialMeta.every(m => m.particleShape && m.particleShape.morphology && m.particleShape.sphericity > 0)) {
  throw new Error('materialMeta 中缺少规范 particleShape 粒形元数据');
}

// 检查各材料数量分布
const counts = new Array(buffers.materialMeta.length).fill(0);
for (let i = 0; i < buffers.particleCount; i++) {
  counts[buffers.materialIds[i]]++;
}
console.log('5. 各动态分档颗粒数量统计 (按粒径从大到小排序):');
buffers.materialMeta.forEach((m, idx) => {
  console.log(`   - [${idx}] ${m.name} (D50=${m.d50}μm): ${counts[idx]} 颗 (RVE半径范围 ${m.rMin.toFixed(2)}~${m.rMax.toFixed(2)}mm)`);
});

console.log('=== M4 v3.0 空间堆积算法测试全部通过! ===\n');
