/**
 * M4: 三维颗粒与钢纤维空间堆积生成器 (v3.0 细观力学升级版)
 * 纯算法模块（支持主线程与 Web Worker 零拷贝传输）
 * 包含：
 * 1. 动态多尺度代表性体积单元 (RVE) 粒径分档自适应映射与采样（涵盖 10nm 纳米晶核至 9.5mm 玄武岩粗骨料）
 * 2. 空间网格哈希 (Spatial Hash Grid) 碰撞加速
 * 3. 从大到小多级孔隙填充与 PBD 位置动力学紧密堆积松弛
 * 4. 胶囊体-球体 (Capsule-Sphere) 三维钢纤维防穿模避障生成与模具壁面引导 2D/3D 取向张量效应
 */

import { getDefaultParticleShape } from '../core/constants.js';

// 默认预设材料映射索引（向后兼容导出）
export const MATERIAL_INDEX = {
  coarseSand: 0,
  fineSand: 1,
  cement: 2,
  flyAsh: 3,
  quartzPowder: 4,
  silicaFume: 5
};

export const MATERIAL_META = [
  { key: 'coarseSand', name: '粗石英砂', color: '#b7791f', rMin: 2.9, rMax: 4.2 },
  { key: 'fineSand', name: '细石英砂', color: '#d69e2e', rMin: 1.8, rMax: 2.7 },
  { key: 'cement', name: '水泥颗粒', color: '#718096', rMin: 0.95, rMax: 1.45 },
  { key: 'flyAsh', name: '粉煤灰/矿粉', color: '#a0aec0', rMin: 0.85, rMax: 1.3 },
  { key: 'quartzPowder', name: '超细石英粉', color: '#e2e8f0', rMin: 0.75, rMax: 1.1 },
  { key: 'silicaFume', name: '硅灰微粒', color: '#2d3748', rMin: 0.38, rMax: 0.58 }
];

/**
 * 将真实物理粒径 PSD (d10, d50, d90, 单位 μm) 映射为 100×100×100mm RVE 视窗内的三维球体半径范围 [rMin, rMax]
 * 采用分段对数锚点插值，缩小各固相颗粒比例并拉开多尺度层级，使钢纤维在视窗中显著大于颗粒原料
 */
export function computeVisualRadiusRange(mat) {
  const psd = mat?.psd || { d10: 1, d50: 10, d90: 30 };
  const d10 = Math.max(0.01, Number(psd.d10) || 1);
  const d50 = Math.max(d10, Number(psd.d50) || 10);
  const d90 = Math.max(d50, Number(psd.d90) || 30);
  const scale = Math.max(0.4, Math.min(2.5, Number(mat?.visualRadiusScale) || 1.0));

  // 按 log10(d50_um) 单调插值锚点表 (覆盖 0.025μm 纳米颗粒 ~ 7000μm 粗骨料)
  const sortedAnchors = [
    [-1.60, 0.34], // 0.025 μm (纳米 SiO₂ 晶核)
    [-0.75, 0.48], // 0.18 μm  (微硅灰)
    [0.50,  0.72], // 3.2 μm   (超细微珠粉/偏高岭土)
    [0.93,  0.94], // 8.5 μm   (超细石英粉/石灰石粉)
    [1.15,  1.22], // 14.0 μm  (硅酸盐水泥/矿渣/锂渣)
    [2.25,  2.25], // 180 μm   (细石英砂)
    [2.72,  3.55], // 520 μm   (中粗石英砂)
    [3.30,  5.00], // 2000 μm  (特粗砂)
    [3.85,  6.40]  // 7000 μm  (UHPC-CA 玄武岩粗骨料)
  ];

  const logD = Math.log10(d50);
  let rMean = 1.2;

  if (logD <= sortedAnchors[0][0]) {
    rMean = sortedAnchors[0][1];
  } else if (logD >= sortedAnchors[sortedAnchors.length - 1][0]) {
    rMean = sortedAnchors[sortedAnchors.length - 1][1];
  } else {
    for (let i = 0; i < sortedAnchors.length - 1; i++) {
      const [x0, y0] = sortedAnchors[i];
      const [x1, y1] = sortedAnchors[i + 1];
      if (logD >= x0 && logD <= x1) {
        const t = (logD - x0) / (x1 - x0);
        rMean = y0 + t * (y1 - y0);
        break;
      }
    }
  }

  rMean *= scale;

  const spanRatio = Math.min(0.30, Math.max(0.15, Math.log10(Math.max(1.2, d90 / d10)) * 0.17));
  const rMin = Number(Math.max(0.25, rMean * (1 - spanRatio)).toFixed(2));
  const rMax = Number(Math.min(7.8, rMean * (1 + spanRatio)).toFixed(2));

  return { rMin, rMax, rMean: Number(rMean.toFixed(2)), d50 };
}

/**
 * 根据当前 Store 中的材料字典动态构建按粒径从大到小排序的颗粒元数据列表
 */
export function buildDynamicMaterialMeta(materials) {
  if (!materials) return [...MATERIAL_META];

  const dynamicList = [];
  for (const [key, mat] of Object.entries(materials)) {
    if (!mat || (mat.category !== 'powder' && mat.category !== 'aggregate') || !mat.psd) continue;
    const { rMin, rMax, rMean, d50 } = computeVisualRadiusRange(mat);
    dynamicList.push({
      key,
      name: mat.name,
      category: mat.category,
      subType: mat.subType || 'standard',
      isCustom: Boolean(mat.isCustom),
      color: mat.color || '#38bdf8',
      rMin,
      rMax,
      rMean,
      d50,
      particleShape: getDefaultParticleShape(mat)
    });
  }

  // 按视觉平均半径从大到小排序（确保粗骨料/粗砂先构筑骨架，细砂/水泥/硅灰/纳米晶核逐级嵌锁填充）
  dynamicList.sort((a, b) => b.rMean - a.rMean || b.d50 - a.d50);
  return dynamicList;
}

/**
 * 高性能扁平空间网格哈希表 (Flat Linked-List Spatial Hash Grid)
 * 使用 Int32Array 链式前向星消除 Map 与字符串拼接开销，支持 15,000+ 颗粒毫秒级邻域查询
 */
class SpatialHashGrid {
  constructor(cellSize, bounds, maxParticles) {
    this.cellSize = cellSize;
    this.invCellSize = 1 / cellSize;
    this.minX = -bounds[0] - 8;
    this.minY = -bounds[1] - 8;
    this.minZ = -bounds[2] - 8;
    this.nx = Math.ceil((bounds[0] * 2 + 16) * this.invCellSize) + 2;
    this.ny = Math.ceil((bounds[1] * 2 + 16) * this.invCellSize) + 2;
    this.nz = Math.ceil((bounds[2] * 2 + 16) * this.invCellSize) + 2;
    this.nyz = this.ny * this.nz;
    this.head = new Int32Array(this.nx * this.ny * this.nz);
    this.head.fill(-1);
    this.next = new Int32Array(Math.max(1, maxParticles));
    this.next.fill(-1);
  }

  insert(id, x, y, z) {
    let ix = Math.floor((x - this.minX) * this.invCellSize);
    let iy = Math.floor((y - this.minY) * this.invCellSize);
    let iz = Math.floor((z - this.minZ) * this.invCellSize);
    if (ix < 0) ix = 0; else if (ix >= this.nx) ix = this.nx - 1;
    if (iy < 0) iy = 0; else if (iy >= this.ny) iy = this.ny - 1;
    if (iz < 0) iz = 0; else if (iz >= this.nz) iz = this.nz - 1;
    const cellIdx = ix * this.nyz + iy * this.nz + iz;
    this.next[id] = this.head[cellIdx];
    this.head[cellIdx] = id;
  }

  queryNeighbors(x, y, z, queryRadius, callback) {
    let minIx = Math.floor((x - queryRadius - this.minX) * this.invCellSize);
    let maxIx = Math.floor((x + queryRadius - this.minX) * this.invCellSize);
    let minIy = Math.floor((y - queryRadius - this.minY) * this.invCellSize);
    let maxIy = Math.floor((y + queryRadius - this.minY) * this.invCellSize);
    let minIz = Math.floor((z - queryRadius - this.minZ) * this.invCellSize);
    let maxIz = Math.floor((z + queryRadius - this.minZ) * this.invCellSize);

    if (minIx < 0) minIx = 0;
    if (maxIx >= this.nx) maxIx = this.nx - 1;
    if (minIy < 0) minIy = 0;
    if (maxIy >= this.ny) maxIy = this.ny - 1;
    if (minIz < 0) minIz = 0;
    if (maxIz >= this.nz) maxIz = this.nz - 1;

    const head = this.head;
    const next = this.next;
    const nyz = this.nyz;
    const nz = this.nz;

    for (let ix = minIx; ix <= maxIx; ix++) {
      const baseX = ix * nyz;
      for (let iy = minIy; iy <= maxIy; iy++) {
        const baseXY = baseX + iy * nz;
        for (let iz = minIz; iz <= maxIz; iz++) {
          let id = head[baseXY + iz];
          while (id !== -1) {
            if (callback(id) === false) return;
            id = next[id];
          }
        }
      }
    }
  }

  clear() {
    this.head.fill(-1);
  }
}

/**
 * 计算三维点 P 到线段 AB 的最短距离平方 (用于钢纤维胶囊体与粗骨料球体的防穿模碰撞检测)
 */
function pointToSegmentDistSq(px, py, pz, ax, ay, az, bx, by, bz) {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const apx = px - ax;
  const apy = py - ay;
  const apz = pz - az;
  const lenSq = abx * abx + aby * aby + abz * abz;
  let t = lenSq > 1e-6 ? (apx * abx + apy * aby + apz * abz) / lenSq : 0;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * abx - px;
  const cy = ay + t * aby - py;
  const cz = az + t * abz - pz;
  return cx * cx + cy * cy + cz * cz;
}

/**
 * 生成空间堆积三维粒子、防穿模钢纤维与不规则连通孔隙网格缓冲区数据
 */
export function generatePackingRVE(materials, analysisResult = null, options = {}) {
  const containerSize = options.containerSize || [100, 100, 100]; // mm
  const halfW = containerSize[0] / 2;
  const halfH = containerSize[1] / 2;
  const halfD = containerSize[2] / 2;
  const containerVol = containerSize[0] * containerSize[1] * containerSize[2];

  const activeMetaList = buildDynamicMaterialMeta(materials);
  const tierCount = activeMetaList.length;

  // 1. 各组分相对体积分数确定高密度粒子配额
  const volMix = {};
  let totalVol = 0;
  for (const meta of activeMetaList) {
    const mat = materials[meta.key];
    const mass = mat ? mat.massKg : 0;
    const density = mat ? Math.max(0.2, mat.density) : 2.5;
    const v = mass > 0 ? mass / density : 0;
    volMix[meta.key] = v;
    totalVol += v;
  }

  const targetTotalCount = options.targetCount || 15500;

  const rawWeights = [];
  for (let idx = 0; idx < tierCount; idx++) {
    const meta = activeMetaList[idx];
    const vFrac = totalVol > 0 ? volMix[meta.key] / totalVol : 1 / Math.max(1, tierCount);
    if (vFrac <= 0.0005) {
      rawWeights.push(0);
      continue;
    }
    const meanR = (meta.rMin + meta.rMax) / 2;
    const weight = vFrac / Math.pow(meanR, 0.75);
    rawWeights.push(weight);
  }

  const sumWeights = rawWeights.reduce((a, b) => a + b, 0);
  const finalCounts = rawWeights.map(w => (sumWeights > 0 ? Math.round((w / sumWeights) * targetTotalCount) : 0));

  // 动态物理容器体积上限保护
  const maxTierCaps = activeMetaList.map(meta => {
    const meanR = (meta.rMin + meta.rMax) / 2;
    const sphereVol = (4 / 3) * Math.PI * Math.pow(meanR, 3);
    const capByVol = Math.floor((containerVol * 0.42) / sphereVol);
    return Math.min(5500, Math.max(25, capByVol));
  });

  let redistributed = 0;
  for (let idx = 0; idx < finalCounts.length; idx++) {
    if (rawWeights[idx] > 0 && finalCounts[idx] < 20) {
      finalCounts[idx] = 20;
    }
    if (finalCounts[idx] > maxTierCaps[idx]) {
      redistributed += finalCounts[idx] - maxTierCaps[idx];
      finalCounts[idx] = maxTierCaps[idx];
    }
  }

  if (redistributed > 0) {
    const fineIndices = activeMetaList
      .map((m, i) => (m.rMean < 2.6 && rawWeights[i] > 0 && finalCounts[i] < maxTierCaps[i] ? i : -1))
      .filter(i => i >= 0);

    if (fineIndices.length > 0) {
      const addPerTier = Math.floor(redistributed / fineIndices.length);
      fineIndices.forEach((fIdx, k) => {
        const extra = k === fineIndices.length - 1
          ? redistributed - addPerTier * (fineIndices.length - 1)
          : addPerTier;
        finalCounts[fIdx] = Math.min(maxTierCaps[fIdx], finalCounts[fIdx] + extra);
      });
    }
  }

  let particleCount = finalCounts.reduce((a, b) => a + b, 0);
  if (particleCount <= 0) particleCount = 100;

  const packedPositions = new Float32Array(particleCount * 3);
  const dispersedPositions = new Float32Array(particleCount * 3);
  const radii = new Float32Array(particleCount);
  const materialIds = new Uint8Array(particleCount);
  const waterFilmRadii = new Float32Array(particleCount);
  const rotations = new Float32Array(particleCount * 3);
  const aspectScales = new Float32Array(particleCount * 3);
  const shapeVariants = new Uint8Array(particleCount);

  // 2. 从大到小多级孔隙填充 + 四壁/顶底壁效应楔形区靶向填充
  const spatialGrid = new SpatialHashGrid(5.5, [halfW, halfH, halfD], particleCount);
  let currentParticleIdx = 0;
  let maxPlacedR = 0.5;

  for (let tierIdx = 0; tierIdx < tierCount; tierIdx++) {
    const meta = activeMetaList[tierIdx];
    const count = finalCounts[tierIdx];
    if (count <= 0) continue;

    const isAggregateTier = meta.rMean >= 1.6 || meta.category === 'aggregate';
    const pShape = meta.particleShape || getDefaultParticleShape(materials[meta.key]);
    const isSpherical = pShape.morphology === 'spherical';
    const wallQuotaCount = Math.floor(count * 0.28);

    for (let c = 0; c < count; c++) {
      const pIdx = currentParticleIdx;
      const r = meta.rMin + Math.random() * (meta.rMax - meta.rMin);
      radii[pIdx] = r;
      materialIds[pIdx] = tierIdx;
      if (r > maxPlacedR) maxPlacedR = r;

      // 生成三维随机朝向、体积守恒的三轴长宽比缩放与多变体索引
      rotations[pIdx * 3] = Math.random() * Math.PI * 2;
      rotations[pIdx * 3 + 1] = Math.random() * Math.PI * 2;
      rotations[pIdx * 3 + 2] = Math.random() * Math.PI * 2;
      shapeVariants[pIdx] = isSpherical ? 0 : (c % 3);

      let sx = 1.0, sy = 1.0, sz = 1.0;
      if (isSpherical) {
        const jitter = Math.max(0, pShape.aspectRatio - 1.0);
        if (jitter > 0.01) {
          sx = 1.0 + (Math.random() - 0.5) * jitter;
          sy = 1.0 + (Math.random() - 0.5) * jitter;
          sz = 1.0 / (sx * sy);
        }
      } else if (pShape.morphology === 'flaky') {
        const ar = Math.max(1.25, pShape.aspectRatio * (0.88 + Math.random() * 0.24));
        const syRaw = 1.0 / ar;
        const sxRaw = 0.90 + Math.random() * 0.20;
        const szRaw = 0.90 + Math.random() * 0.20;
        const norm = Math.cbrt(sxRaw * syRaw * szRaw);
        sx = sxRaw / norm;
        sy = syRaw / norm;
        sz = szRaw / norm;
      } else {
        const ar = Math.max(1.0, pShape.aspectRatio * (0.88 + Math.random() * 0.24));
        const sLong = Math.sqrt(ar);
        const sShort = 1.0 / Math.sqrt(ar);
        const sMid = 0.90 + Math.random() * 0.20;
        const norm = Math.cbrt(sLong * sMid * sShort);
        sx = sLong / norm;
        sy = sMid / norm;
        sz = sShort / norm;
      }
      aspectScales[pIdx * 3] = sx;
      aspectScales[pIdx * 3 + 1] = sy;
      aspectScales[pIdx * 3 + 2] = sz;

      const boundX = Math.max(0.2, halfW - r);
      const boundY = Math.max(0.2, halfH - r);
      const boundZ = Math.max(0.2, halfD - r);

      let bestX = 0, bestY = 0, bestZ = 0;
      let minOverlapPenalty = Infinity;
      const queryRad = r + maxPlacedR + 0.25;

      const maxAttempts = isAggregateTier ? 45 : 16;
      const modePick = Math.random();
      const targetWallSide = isAggregateTier ? (c < wallQuotaCount) : (modePick < 0.35);

      for (let att = 0; att < maxAttempts; att++) {
        let posX = 0, posY = 0, posZ = 0;

        if (isAggregateTier) {
          if (targetWallSide) {
            // 骨料优先贴紧正方体四壁 (±X, ±Z) 及顶底面 (±Y) 构筑齐平外壳骨架
            const faceRoll = Math.random();
            const face = faceRoll < 0.72
              ? Math.floor(Math.random() * 4) // 72% 优先四个竖直侧面 (±X, ±Z)
              : 4 + Math.floor(Math.random() * 2);
            const inset = Math.random() * 0.55;
            posX = (Math.random() * 2 - 1) * boundX;
            posY = (Math.random() * 2 - 1) * boundY;
            posZ = (Math.random() * 2 - 1) * boundZ;
            if (face === 0) posX = boundX - inset;
            else if (face === 1) posX = -boundX + inset;
            else if (face === 2) posZ = boundZ - inset;
            else if (face === 3) posZ = -boundZ + inset;
            else if (face === 4) posY = boundY - inset;
            else posY = -boundY + inset;
          } else {
            posX = (Math.random() * 2 - 1) * boundX;
            posY = (Math.random() * 2 - 1) * boundY;
            posZ = (Math.random() * 2 - 1) * boundZ;
          }
        } else if (targetWallSide) {
          // 细粉/微集料 35% 配额：四壁与顶底壁效应楔形区靶向填充
          const faceRoll = Math.random();
          const face = faceRoll < 0.72
            ? Math.floor(Math.random() * 4)
            : 4 + Math.floor(Math.random() * 2);
          const depth = Math.random() * 6.5;
          posX = (Math.random() * 2 - 1) * boundX;
          posY = (Math.random() * 2 - 1) * boundY;
          posZ = (Math.random() * 2 - 1) * boundZ;
          if (face === 0) posX = boundX - depth;
          else if (face === 1) posX = -boundX + depth;
          else if (face === 2) posZ = boundZ - depth;
          else if (face === 3) posZ = -boundZ + depth;
          else if (face === 4) posY = boundY - depth;
          else posY = -boundY + depth;
        } else if (pIdx > 0 && modePick < 0.85) {
          // 50% 配额：围绕已放置大/中颗粒间隙与 ITZ 嵌锁填充
          const parentIdx = Math.floor(Math.random() * pIdx);
          const parentX = packedPositions[parentIdx * 3];
          const parentY = packedPositions[parentIdx * 3 + 1];
          const parentZ = packedPositions[parentIdx * 3 + 2];
          const parentR = radii[parentIdx];

          const dist = parentR + r + Math.random() * 0.22;
          const theta = Math.random() * Math.PI * 2;
          const u = Math.random() * 2 - 1;
          const sinPhi = Math.sqrt(Math.max(0, 1 - u * u));

          posX = parentX + dist * sinPhi * Math.cos(theta);
          posY = parentY + dist * u;
          posZ = parentZ + dist * sinPhi * Math.sin(theta);
        } else {
          // 15% 配额：全局均匀补盲
          posX = (Math.random() * 2 - 1) * boundX;
          posY = (Math.random() * 2 - 1) * boundY;
          posZ = (Math.random() * 2 - 1) * boundZ;
        }

        if (posX < -boundX) posX = -boundX; else if (posX > boundX) posX = boundX;
        if (posY < -boundY) posY = -boundY; else if (posY > boundY) posY = boundY;
        if (posZ < -boundZ) posZ = -boundZ; else if (posZ > boundZ) posZ = boundZ;

        let penalty = 0;
        spatialGrid.queryNeighbors(posX, posY, posZ, queryRad, neighborId => {
          const n3 = neighborId * 3;
          const nR = radii[neighborId];
          const dx = posX - packedPositions[n3];
          const dy = posY - packedPositions[n3 + 1];
          const dz = posZ - packedPositions[n3 + 2];
          const minDist = r + nR;
          const distSq = dx * dx + dy * dy + dz * dz;
          const reqSq = minDist * minDist * 0.94;
          if (distSq < reqSq) {
            penalty += reqSq - distSq;
            if (penalty >= minOverlapPenalty) return false;
          }
        });

        if (penalty < minOverlapPenalty) {
          minOverlapPenalty = penalty;
          bestX = posX;
          bestY = posY;
          bestZ = posZ;
          if (penalty === 0) break;
        }
      }

      packedPositions[pIdx * 3] = bestX;
      packedPositions[pIdx * 3 + 1] = bestY;
      packedPositions[pIdx * 3 + 2] = bestZ;

      spatialGrid.insert(pIdx, bestX, bestY, bestZ);
      currentParticleIdx++;
    }
  }

  // 3. PBD 各向同性位置动力学紧密堆积松弛（移除单向重力偏置，外层轻度向壁贴合）
  const pbdIters = 14;
  const maxQueryRad = maxPlacedR * 2 + 0.25;

  for (let it = 0; it < pbdIters; it++) {
    // 除最后两轮外，对靠近边界面 1.8mm 壳层的颗粒施加极轻微外推贴壁偏置，消除四壁微间隙
    const applyWallSeat = it < pbdIters - 2;
    for (let i = 0; i < currentParticleIdx; i++) {
      const i3 = i * 3;
      const ri = radii[i];
      const bx = halfW - ri;
      const by = halfH - ri;
      const bz = halfD - ri;

      if (applyWallSeat) {
        const px = packedPositions[i3];
        const py = packedPositions[i3 + 1];
        const pz = packedPositions[i3 + 2];
        const dxW = bx - Math.abs(px);
        const dyW = by - Math.abs(py);
        const dzW = bz - Math.abs(pz);
        const minW = Math.min(dxW, dyW, dzW);
        if (minW > 0.001 && minW < 1.8) {
          if (dxW === minW) packedPositions[i3] += (px >= 0 ? 0.06 : -0.06);
          else if (dyW === minW) packedPositions[i3 + 1] += (py >= 0 ? 0.06 : -0.06);
          else packedPositions[i3 + 2] += (pz >= 0 ? 0.06 : -0.06);
        }
      }

      if (packedPositions[i3] < -bx) packedPositions[i3] = -bx;
      else if (packedPositions[i3] > bx) packedPositions[i3] = bx;
      if (packedPositions[i3 + 1] < -by) packedPositions[i3 + 1] = -by;
      else if (packedPositions[i3 + 1] > by) packedPositions[i3 + 1] = by;
      if (packedPositions[i3 + 2] < -bz) packedPositions[i3 + 2] = -bz;
      else if (packedPositions[i3 + 2] > bz) packedPositions[i3 + 2] = bz;
    }

    spatialGrid.clear();
    for (let i = 0; i < currentParticleIdx; i++) {
      const i3 = i * 3;
      spatialGrid.insert(i, packedPositions[i3], packedPositions[i3 + 1], packedPositions[i3 + 2]);
    }

    const gridHead = spatialGrid.head;
    const gridNext = spatialGrid.next;
    const gMinX = spatialGrid.minX;
    const gMinY = spatialGrid.minY;
    const gMinZ = spatialGrid.minZ;
    const gInv = spatialGrid.invCellSize;
    const gNx = spatialGrid.nx;
    const gNy = spatialGrid.ny;
    const gNz = spatialGrid.nz;
    const gNyz = spatialGrid.nyz;

    for (let i = 0; i < currentParticleIdx; i++) {
      const i3 = i * 3;
      const xi = packedPositions[i3];
      const yi = packedPositions[i3 + 1];
      const zi = packedPositions[i3 + 2];
      const ri = radii[i];
      const qRad = Math.min(maxQueryRad, ri + maxPlacedR + 0.25);
      const wi = 1 / (ri * ri * ri);

      let minIx = Math.floor((xi - qRad - gMinX) * gInv);
      let maxIx = Math.floor((xi + qRad - gMinX) * gInv);
      let minIy = Math.floor((yi - qRad - gMinY) * gInv);
      let maxIy = Math.floor((yi + qRad - gMinY) * gInv);
      let minIz = Math.floor((zi - qRad - gMinZ) * gInv);
      let maxIz = Math.floor((zi + qRad - gMinZ) * gInv);
      if (minIx < 0) minIx = 0; if (maxIx >= gNx) maxIx = gNx - 1;
      if (minIy < 0) minIy = 0; if (maxIy >= gNy) maxIy = gNy - 1;
      if (minIz < 0) minIz = 0; if (maxIz >= gNz) maxIz = gNz - 1;

      for (let ix = minIx; ix <= maxIx; ix++) {
        const baseX = ix * gNyz;
        for (let iy = minIy; iy <= maxIy; iy++) {
          const baseXY = baseX + iy * gNz;
          for (let iz = minIz; iz <= maxIz; iz++) {
            let j = gridHead[baseXY + iz];
            while (j !== -1) {
              if (i < j) {
                const j3 = j * 3;
                const rj = radii[j];
                const dx = xi - packedPositions[j3];
                const dy = yi - packedPositions[j3 + 1];
                const dz = zi - packedPositions[j3 + 2];
                const distSq = dx * dx + dy * dy + dz * dz;
                const minDist = ri + rj;

                if (distSq < minDist * minDist && distSq > 0.0001) {
                  const dist = Math.sqrt(distSq);
                  const delta = (minDist - dist) * 0.48;
                  const nx = dx / dist;
                  const ny = dy / dist;
                  const nz = dz / dist;

                  const wj = 1 / (rj * rj * rj);
                  const wTot = wi + wj;

                  packedPositions[i3] += nx * delta * (wi / wTot);
                  packedPositions[i3 + 1] += ny * delta * (wi / wTot);
                  packedPositions[i3 + 2] += nz * delta * (wi / wTot);

                  packedPositions[j3] -= nx * delta * (wj / wTot);
                  packedPositions[j3 + 1] -= ny * delta * (wj / wTot);
                  packedPositions[j3 + 2] -= nz * delta * (wj / wTot);
                }
              }
              j = gridNext[j];
            }
          }
        }
      }
    }

    for (let i = 0; i < currentParticleIdx; i++) {
      const i3 = i * 3;
      const ri = radii[i];
      if (packedPositions[i3] < -halfW + ri) packedPositions[i3] = -halfW + ri;
      else if (packedPositions[i3] > halfW - ri) packedPositions[i3] = halfW - ri;
      if (packedPositions[i3 + 1] < -halfH + ri) packedPositions[i3 + 1] = -halfH + ri;
      else if (packedPositions[i3 + 1] > halfH - ri) packedPositions[i3 + 1] = halfH - ri;
      if (packedPositions[i3 + 2] < -halfD + ri) packedPositions[i3 + 2] = -halfD + ri;
      else if (packedPositions[i3 + 2] > halfD - ri) packedPositions[i3 + 2] = halfD - ri;
    }
  }

  // 4. 生成松散悬浮初始状态
  for (let i = 0; i < currentParticleIdx; i++) {
    const i3 = i * 3;
    const px = packedPositions[i3];
    const py = packedPositions[i3 + 1];
    const pz = packedPositions[i3 + 2];

    dispersedPositions[i3] = px * 1.55 + (Math.random() - 0.5) * 20;
    dispersedPositions[i3 + 1] = py * 1.35 + 38 + Math.random() * 25;
    dispersedPositions[i3 + 2] = pz * 1.55 + (Math.random() - 0.5) * 20;
  }

  // 5. 计算颗粒表面包裹水膜 + PCE 空间位阻层厚度（按缩小后的颗粒尺寸成比例微调）
  const wftBase = analysisResult?.waterFilmThickness || 0.06; // μm
  const filmThicknessVisual = Math.min(0.28, Math.max(0.07, wftBase * 2.6));
  for (let i = 0; i < currentParticleIdx; i++) {
    waterFilmRadii[i] = radii[i] + filmThicknessVisual * (0.8 + 0.4 * (radii[i] / 3.0));
  }

  // 6. 钢纤维生成：还原钢纤维宏观尺度（显著大于砂石与粉体），支持六面模具壁面平行取向与胶囊体避障
  const fiberEntries = Object.entries(materials).filter(
    ([_, m]) => m && m.category === 'fiber' && m.fiberProps && (m.fiberProps.volumeFraction || 0) > 0
  );
  if (fiberEntries.length === 0 && materials.fiber?.fiberProps) {
    fiberEntries.push(['fiber', materials.fiber]);
  }

  // 提取所有大粒径粗骨料/粗砂 (r >= 2.3mm) 索引，用于钢纤维穿模避障
  const largeAggIndices = [];
  for (let i = 0; i < currentParticleIdx; i++) {
    if (radii[i] >= 2.3) {
      largeAggIndices.push(i);
    }
  }

  // 当纤维特征因子 χ_f > 2.0 时模拟局部团聚偏聚效应 (Clumping Effect)
  const chiF = analysisResult?.fiberFactorChi || 1.3;
  const isJamming = chiF > 2.1;

  const fiberGroups = [];
  let totalFiberCount = 0;

  for (const [fKey, fMat] of fiberEntries) {
    const fiberConfig = fMat.fiberProps || { volumeFraction: 0, shape: 'straight', length: 13, diameter: 0.2 };
    const fCount = Math.min(340, Math.round((fiberConfig.volumeFraction || 0) * 85));
    if (fCount <= 0) continue;

    const fMatrices = new Float32Array(fCount * 16);
    const fLenVisual = Math.min(68, Math.max(18, (fiberConfig.length || 13) * 3.55));
    const fHalfLen = fLenVisual / 2;
    const fDiaVisual = Math.max(0.76, Math.min(2.2, (fiberConfig.diameter || 0.2) * 4.8));
    const fRadVisual = fDiaVisual / 2;
    const edgeMargin = fRadVisual * 1.5;

    for (let f = 0; f < fCount; f++) {
      let bestFx = 0, bestFy = 0, bestFz = 0;
      let bestYaw = 0, bestPitch = 0, bestRoll = 0;
      let minPenetration = Infinity;

      const maxFiberAttempts = largeAggIndices.length > 0 ? 18 : 2;
      for (let att = 0; att < maxFiberAttempts; att++) {
        // 先采样归一化位置，再根据近壁位置引导平行于模具六面的 2D 取向效应
        let ux = Math.random() * 2 - 1;
        let uy = Math.random() * 2 - 1;
        let uz = Math.random() * 2 - 1;

        if (isJamming && f % 4 === 0) {
          ux *= 0.45;
          uy *= 0.45;
          uz *= 0.45;
        }

        const theta = Math.random() * Math.PI * 2;
        const zRand = Math.random() * 2 - 1;
        const rXY = Math.sqrt(Math.max(0, 1 - zRand * zRand));
        let vx = rXY * Math.cos(theta);
        let vy = rXY * Math.sin(theta);
        let vz = zRand;

        if (Math.abs(ux) > 0.65) vx *= 0.20;
        if (Math.abs(uy) > 0.65) vy *= 0.20;
        if (Math.abs(uz) > 0.65) vz *= 0.20;

        const vLen = Math.sqrt(vx * vx + vy * vy + vz * vz) || 1;
        vx /= vLen;
        vy /= vLen;
        vz /= vLen;

        // 匹配 computeTransformMatrix 第 0 列 (cy*cp, sy*cp, -sp)
        const pitch = -Math.asin(Math.max(-1, Math.min(1, vz)));
        const yaw = Math.atan2(vy, vx);
        const roll = Math.random() * Math.PI * 2;

        const dx = vx * fHalfLen;
        const dy = vy * fHalfLen;
        const dz = vz * fHalfLen;

        const maxCenterX = Math.max(0.5, halfW - Math.abs(dx) - edgeMargin);
        const maxCenterY = Math.max(0.5, halfH - Math.abs(dy) - edgeMargin);
        const maxCenterZ = Math.max(0.5, halfD - Math.abs(dz) - edgeMargin);

        const fx = ux * maxCenterX;
        const fy = uy * maxCenterY;
        const fz = uz * maxCenterZ;

        const ax = fx - dx, ay = fy - dy, az = fz - dz;
        const bx = fx + dx, by = fy + dy, bz = fz + dz;

        let penetration = 0;
        for (let k = 0; k < largeAggIndices.length; k++) {
          const aggIdx = largeAggIndices[k];
          const sx = packedPositions[aggIdx * 3];
          const sy = packedPositions[aggIdx * 3 + 1];
          const sz = packedPositions[aggIdx * 3 + 2];
          const sr = radii[aggIdx] * 0.88 + fRadVisual;

          if (Math.abs(sx - fx) > fHalfLen + sr || Math.abs(sy - fy) > fHalfLen + sr || Math.abs(sz - fz) > fHalfLen + sr) {
            continue;
          }

          const distSq = pointToSegmentDistSq(sx, sy, sz, ax, ay, az, bx, by, bz);
          if (distSq < sr * sr) {
            penetration += sr - Math.sqrt(distSq);
          }
        }

        if (penetration < minPenetration) {
          minPenetration = penetration;
          bestFx = fx;
          bestFy = fy;
          bestFz = fz;
          bestYaw = yaw;
          bestPitch = pitch;
          bestRoll = roll;
        }

        if (penetration <= 0.05) {
          break;
        }
      }

      const m = computeTransformMatrix(bestFx, bestFy, bestFz, bestYaw, bestPitch, bestRoll, 1.0);
      fMatrices.set(m, f * 16);
    }

    fiberGroups.push({
      key: fKey,
      name: fMat.name,
      color: fMat.color || '#e2e8f0',
      count: fCount,
      matrices: fMatrices,
      shapeType: fiberConfig.shape || 'straight',
      length: fLenVisual,
      diameter: fDiaVisual
    });
    totalFiberCount += fCount;
  }

  const primaryFiberGroup = fiberGroups[0] || {
    matrices: new Float32Array(0),
    shapeType: materials.fiber?.fiberProps?.shape || 'straight',
    length: 46.15,
    diameter: 0.96
  };

  // 7. 基于三维连续净空标量场 + Dual Surface Nets 生成不规则连通孔隙网格
  const voidRatioVal = analysisResult?.voidRatio ?? 0.18;
  const voidsData = buildIrregularVoidMesh({
    containerSize,
    halfW,
    halfH,
    halfD,
    particleCount: currentParticleIdx,
    packedPositions,
    radii,
    rotations,
    aspectScales,
    fiberGroups,
    voidRatioVal
  });

  return {
    containerSize,
    materialMeta: activeMetaList,
    particleCount: currentParticleIdx,
    positions: packedPositions,
    dispersedPositions,
    radii,
    materialIds,
    waterFilmRadii,
    rotations,
    aspectScales,
    shapeVariants,
    fibers: {
      count: totalFiberCount,
      matrices: primaryFiberGroup.matrices,
      shapeType: primaryFiberGroup.shapeType,
      length: primaryFiberGroup.length,
      diameter: primaryFiberGroup.diameter,
      groups: fiberGroups
    },
    voids: voidsData,
    animState: 'packed'
  };
}

/**
 * 基于三维净空有向距离场 + Dual Surface Nets 提取贴合颗粒/纤维间隙的不规则连通孔隙网格
 */
function buildIrregularVoidMesh({
  containerSize,
  halfW,
  halfH,
  halfD,
  particleCount,
  packedPositions,
  radii,
  rotations,
  aspectScales,
  fiberGroups,
  voidRatioVal
}) {
  const gridN = 42;
  const nodesPerAxis = gridN + 1;
  const nodeStrideX = nodesPerAxis * nodesPerAxis;
  const nodeStrideY = nodesPerAxis;
  const totalNodes = nodesPerAxis * nodesPerAxis * nodesPerAxis;
  const cellSize = containerSize[0] / gridN;

  const clearanceField = new Float32Array(totalNodes);
  clearanceField.fill(10.0);

  // 7.1 写入全部固相颗粒的真实表面净空场 (大颗粒计入三轴各向异性椭球缩放与旋转)
  for (let i = 0; i < particleCount; i++) {
    const i3 = i * 3;
    const px = packedPositions[i3];
    const py = packedPositions[i3 + 1];
    const pz = packedPositions[i3 + 2];
    const r = radii[i];

    const useEllipsoid = r >= 1.5 && aspectScales && rotations;
    let sx = 1.0, sy = 1.0, sz = 1.0;
    let invRx = r, invRy = r, invRz = r;
    let m00 = 1, m01 = 0, m02 = 0;
    let m10 = 0, m11 = 1, m12 = 0;
    let m20 = 0, m21 = 0, m22 = 1;
    let reach = r + cellSize * 1.5;

    if (useEllipsoid) {
      sx = aspectScales[i3];
      sy = aspectScales[i3 + 1];
      sz = aspectScales[i3 + 2];
      const maxS = Math.max(sx, sy, sz);
      reach = r * maxS + cellSize * 1.5;
      invRx = 1 / Math.max(0.1, r * sx);
      invRy = 1 / Math.max(0.1, r * sy);
      invRz = 1 / Math.max(0.1, r * sz);

      // Three.js Euler XYZ 正交旋转矩阵的转置（将世界偏移向量投影至颗粒局部坐标轴）
      const cx = Math.cos(rotations[i3]), srx = Math.sin(rotations[i3]);
      const cy = Math.cos(rotations[i3 + 1]), sry = Math.sin(rotations[i3 + 1]);
      const cz = Math.cos(rotations[i3 + 2]), srz = Math.sin(rotations[i3 + 2]);
      m00 = cy * cz;
      m01 = cx * srz + srx * sry * cz;
      m02 = srx * srz - cx * sry * cz;
      m10 = -cy * srz;
      m11 = cx * cz - srx * sry * srz;
      m12 = srx * cz + cx * sry * srz;
      m20 = sry;
      m21 = -srx * cy;
      m22 = cx * cy;
    }

    const ixMin = Math.max(1, Math.floor((px - reach + halfW) / cellSize));
    const ixMax = Math.min(gridN - 1, Math.ceil((px + reach + halfW) / cellSize));
    const iyMin = Math.max(1, Math.floor((py - reach + halfH) / cellSize));
    const iyMax = Math.min(gridN - 1, Math.ceil((py + reach + halfH) / cellSize));
    const izMin = Math.max(1, Math.floor((pz - reach + halfD) / cellSize));
    const izMax = Math.min(gridN - 1, Math.ceil((pz + reach + halfD) / cellSize));

    for (let ix = ixMin; ix <= ixMax; ix++) {
      const dx = -halfW + ix * cellSize - px;
      const baseX = ix * nodeStrideX;
      for (let iy = iyMin; iy <= iyMax; iy++) {
        const dy = -halfH + iy * cellSize - py;
        const dxySq = dx * dx + dy * dy;
        if (dxySq > reach * reach) continue;
        const baseXY = baseX + iy * nodeStrideY;
        for (let iz = izMin; iz <= izMax; iz++) {
          const dz = -halfD + iz * cellSize - pz;
          const distSq = dxySq + dz * dz;
          if (distSq > reach * reach) continue;
          const dist = Math.sqrt(distSq);
          let clearance;
          if (useEllipsoid) {
            const lx = m00 * dx + m01 * dy + m02 * dz;
            const ly = m10 * dx + m11 * dy + m12 * dz;
            const lz = m20 * dx + m21 * dy + m22 * dz;
            const q = Math.sqrt(
              lx * lx * invRx * invRx +
              ly * ly * invRy * invRy +
              lz * lz * invRz * invRz
            );
            clearance = q > 1e-5 ? dist * (1 - 1 / q) : -r;
          } else {
            clearance = dist - r;
          }
          const nIdx = baseXY + iz;
          if (clearance < clearanceField[nIdx]) {
            clearanceField[nIdx] = clearance;
          }
        }
      }
    }
  }

  // 7.2 写入钢纤维胶囊体净空，避免孔隙网格穿透钢纤维
  for (const grp of fiberGroups) {
    if (!grp || grp.count <= 0) continue;
    const fHalfLen = grp.length * 0.5;
    const fRadEff = (grp.diameter * 0.5) * 1.15;
    const mats = grp.matrices;
    const pad = fRadEff + cellSize * 1.4;

    for (let f = 0; f < grp.count; f++) {
      const off = f * 16;
      const fx = mats[off + 12];
      const fy = mats[off + 13];
      const fz = mats[off + 14];
      const dx = mats[off] * fHalfLen;
      const dy = mats[off + 1] * fHalfLen;
      const dz = mats[off + 2] * fHalfLen;

      const ax = fx - dx, ay = fy - dy, az = fz - dz;
      const bx = fx + dx, by = fy + dy, bz = fz + dz;

      const ixMin = Math.max(1, Math.floor((Math.min(ax, bx) - pad + halfW) / cellSize));
      const ixMax = Math.min(gridN - 1, Math.ceil((Math.max(ax, bx) + pad + halfW) / cellSize));
      const iyMin = Math.max(1, Math.floor((Math.min(ay, by) - pad + halfH) / cellSize));
      const iyMax = Math.min(gridN - 1, Math.ceil((Math.max(ay, by) + pad + halfH) / cellSize));
      const izMin = Math.max(1, Math.floor((Math.min(az, bz) - pad + halfD) / cellSize));
      const izMax = Math.min(gridN - 1, Math.ceil((Math.max(az, bz) + pad + halfD) / cellSize));

      for (let ix = ixMin; ix <= ixMax; ix++) {
        const vx = -halfW + ix * cellSize;
        const baseX = ix * nodeStrideX;
        for (let iy = iyMin; iy <= iyMax; iy++) {
          const vy = -halfH + iy * cellSize;
          const baseXY = baseX + iy * nodeStrideY;
          for (let iz = izMin; iz <= izMax; iz++) {
            const vz = -halfD + iz * cellSize;
            const dSq = pointToSegmentDistSq(vx, vy, vz, ax, ay, az, bx, by, bz);
            if (dSq < pad * pad) {
              const clr = Math.sqrt(dSq) - fRadEff;
              const nIdx = baseXY + iz;
              if (clr < clearanceField[nIdx]) {
                clearanceField[nIdx] = clr;
              }
            }
          }
        }
      }
    }
  }

  // 7.3 将最外圈 6 个边界层节点钉死为负值，保证靠近容器壁面的孔隙闭合且不溢出立方体
  for (let ix = 0; ix < nodesPerAxis; ix++) {
    const bx = ix === 0 || ix === gridN;
    const baseX = ix * nodeStrideX;
    for (let iy = 0; iy < nodesPerAxis; iy++) {
      const bxy = bx || iy === 0 || iy === gridN;
      const baseXY = baseX + iy * nodeStrideY;
      if (bxy) {
        for (let iz = 0; iz < nodesPerAxis; iz++) {
          clearanceField[baseXY + iz] = -0.22;
        }
      } else {
        clearanceField[baseXY] = -0.22;
        clearanceField[baseXY + gridN] = -0.22;
      }
    }
  }

  // 7.4 基于直方图分位数自适应标定等值面阈值 tau，与理论孔隙率 voidRatioVal 保持正相关
  const bins = 512;
  const maxHistVal = 10.0;
  const hist = new Int32Array(bins);
  let posCount = 0;
  for (let ix = 1; ix < gridN; ix++) {
    const baseX = ix * nodeStrideX;
    for (let iy = 1; iy < gridN; iy++) {
      const baseXY = baseX + iy * nodeStrideY;
      for (let iz = 1; iz < gridN; iz++) {
        const val = clearanceField[baseXY + iz];
        if (val > 0.05) {
          const b = Math.min(bins - 1, Math.floor((val / maxHistVal) * (bins - 1)));
          hist[b]++;
          posCount++;
        }
      }
    }
  }

  const interiorCount = (gridN - 1) * (gridN - 1) * (gridN - 1);
  const targetFrac = Math.min(0.24, Math.max(0.03, voidRatioVal * 0.68));
  const targetVoidNodes = Math.min(posCount, Math.max(80, Math.round(interiorCount * targetFrac)));

  let tau = 0.25;
  if (posCount > 0) {
    let accum = 0;
    for (let b = bins - 1; b >= 0; b--) {
      accum += hist[b];
      if (accum >= targetVoidNodes) {
        tau = Math.max(0.12, (b / (bins - 1)) * maxHistVal);
        break;
      }
    }
  }

  // 7.5 6-邻域 BFS 连通分量标记，提取独立不规则孔隙腔体与质心
  const nodePocketId = new Int32Array(totalNodes);
  nodePocketId.fill(-1);
  const pocketMeta = [];
  const bfsQueue = new Int32Array(interiorCount);

  for (let ix = 1; ix < gridN; ix++) {
    for (let iy = 1; iy < gridN; iy++) {
      for (let iz = 1; iz < gridN; iz++) {
        const startIdx = ix * nodeStrideX + iy * nodeStrideY + iz;
        if (clearanceField[startIdx] <= tau || nodePocketId[startIdx] !== -1) continue;

        const pid = pocketMeta.length;
        nodePocketId[startIdx] = pid;
        let qHead = 0, qTail = 0;
        bfsQueue[qTail++] = startIdx;

        let sumX = 0, sumY = 0, sumZ = 0, countNodes = 0;
        while (qHead < qTail) {
          const curr = bfsQueue[qHead++];
          const cx = Math.floor(curr / nodeStrideX);
          const rem = curr - cx * nodeStrideX;
          const cy = Math.floor(rem / nodeStrideY);
          const cz = rem - cy * nodeStrideY;

          sumX += -halfW + cx * cellSize;
          sumY += -halfH + cy * cellSize;
          sumZ += -halfD + cz * cellSize;
          countNodes++;

          const neighbors = [
            curr - nodeStrideX, curr + nodeStrideX,
            curr - nodeStrideY, curr + nodeStrideY,
            curr - 1, curr + 1
          ];
          for (let n = 0; n < 6; n++) {
            const nb = neighbors[n];
            if (clearanceField[nb] > tau && nodePocketId[nb] === -1) {
              nodePocketId[nb] = pid;
              bfsQueue[qTail++] = nb;
            }
          }
        }

        const vol = countNodes * cellSize * cellSize * cellSize;
        const rEq = Math.cbrt((3 * vol) / (4 * Math.PI));
        pocketMeta.push({
          cx: sumX / countNodes,
          cy: sumY / countNodes,
          cz: sumZ / countNodes,
          rEq
        });
      }
    }
  }

  const pocketCount = pocketMeta.length;
  const pocketPositions = new Float32Array(pocketCount * 3);
  const pocketRadii = new Float32Array(pocketCount);
  for (let p = 0; p < pocketCount; p++) {
    pocketPositions[p * 3] = pocketMeta[p].cx;
    pocketPositions[p * 3 + 1] = pocketMeta[p].cy;
    pocketPositions[p * 3 + 2] = pocketMeta[p].cz;
    pocketRadii[p] = pocketMeta[p].rEq;
  }

  // 7.6 Dual Surface Nets 对偶网格提取
  const cellStrideX = gridN * gridN;
  const cellStrideY = gridN;
  const cellVertIdx = new Int32Array(gridN * gridN * gridN);
  cellVertIdx.fill(-1);

  const verts = [];
  const vertPockets = [];

  // 立方体 8 个角点偏移与 12 条棱表
  const cornerOffsets = [
    [0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0],
    [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]
  ];
  const cubeEdges = [
    [0, 1], [2, 3], [4, 5], [6, 7],
    [0, 2], [1, 3], [4, 6], [5, 7],
    [0, 4], [1, 5], [2, 6], [3, 7]
  ];
  const cornerVals = new Float32Array(8);
  const cornerIdxs = new Int32Array(8);

  for (let cx = 0; cx < gridN; cx++) {
    const bx = cx * nodeStrideX;
    for (let cy = 0; cy < gridN; cy++) {
      const bxy = bx + cy * nodeStrideY;
      for (let cz = 0; cz < gridN; cz++) {
        let mask = 0;
        let bestVoidClr = -1;
        let bestPocket = 0;

        for (let k = 0; k < 8; k++) {
          const [ox, oy, oz] = cornerOffsets[k];
          const nIdx = (cx + ox) * nodeStrideX + (cy + oy) * nodeStrideY + (cz + oz);
          const v = clearanceField[nIdx];
          cornerVals[k] = v;
          cornerIdxs[k] = nIdx;
          if (v > tau) {
            mask |= (1 << k);
            if (v > bestVoidClr && nodePocketId[nIdx] >= 0) {
              bestVoidClr = v;
              bestPocket = nodePocketId[nIdx];
            }
          }
        }

        if (mask === 0 || mask === 255) continue;

        let sx = 0, sy = 0, sz = 0, hits = 0;
        for (let e = 0; e < 12; e++) {
          const [a, b] = cubeEdges[e];
          const va = cornerVals[a];
          const vb = cornerVals[b];
          if ((va > tau) === (vb > tau)) continue;
          const denom = vb - va;
          let t = Math.abs(denom) > 1e-6 ? (tau - va) / denom : 0.5;
          t = Math.max(0.01, Math.min(0.99, t));
          const [ax, ay, az] = cornerOffsets[a];
          const [bxo, byo, bzo] = cornerOffsets[b];
          sx += cx + ax + t * (bxo - ax);
          sy += cy + ay + t * (byo - ay);
          sz += cz + az + t * (bzo - az);
          hits++;
        }

        if (hits > 0) {
          const vIdx = verts.length / 3;
          cellVertIdx[cx * cellStrideX + cy * cellStrideY + cz] = vIdx;
          verts.push(
            -halfW + (sx / hits) * cellSize,
            -halfH + (sy / hits) * cellSize,
            -halfD + (sz / hits) * cellSize
          );
          vertPockets.push(bestPocket);
        }
      }
    }
  }

  const indices = [];
  const emitQuad = (v0, v1, v2, v3) => {
    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) return;
    const dx02 = verts[v0 * 3] - verts[v2 * 3];
    const dy02 = verts[v0 * 3 + 1] - verts[v2 * 3 + 1];
    const dz02 = verts[v0 * 3 + 2] - verts[v2 * 3 + 2];
    const dx13 = verts[v1 * 3] - verts[v3 * 3];
    const dy13 = verts[v1 * 3 + 1] - verts[v3 * 3 + 1];
    const dz13 = verts[v1 * 3 + 2] - verts[v3 * 3 + 2];

    if (dx02 * dx02 + dy02 * dy02 + dz02 * dz02 <= dx13 * dx13 + dy13 * dy13 + dz13 * dz13) {
      indices.push(v0, v1, v2, v0, v2, v3);
    } else {
      indices.push(v1, v2, v3, v1, v3, v0);
    }
  };

  // X 轴内部网格棱
  for (let cx = 0; cx < gridN; cx++) {
    for (let iy = 1; iy < gridN; iy++) {
      for (let iz = 1; iz < gridN; iz++) {
        const va = clearanceField[cx * nodeStrideX + iy * nodeStrideY + iz] > tau;
        const vb = clearanceField[(cx + 1) * nodeStrideX + iy * nodeStrideY + iz] > tau;
        if (va === vb) continue;
        const c00 = cellVertIdx[cx * cellStrideX + (iy - 1) * cellStrideY + (iz - 1)];
        const c10 = cellVertIdx[cx * cellStrideX + iy * cellStrideY + (iz - 1)];
        const c11 = cellVertIdx[cx * cellStrideX + iy * cellStrideY + iz];
        const c01 = cellVertIdx[cx * cellStrideX + (iy - 1) * cellStrideY + iz];
        if (va) emitQuad(c00, c10, c11, c01);
        else emitQuad(c00, c01, c11, c10);
      }
    }
  }

  // Y 轴内部网格棱
  for (let ix = 1; ix < gridN; ix++) {
    for (let cy = 0; cy < gridN; cy++) {
      for (let iz = 1; iz < gridN; iz++) {
        const va = clearanceField[ix * nodeStrideX + cy * nodeStrideY + iz] > tau;
        const vb = clearanceField[ix * nodeStrideX + (cy + 1) * nodeStrideY + iz] > tau;
        if (va === vb) continue;
        const c00 = cellVertIdx[(ix - 1) * cellStrideX + cy * cellStrideY + (iz - 1)];
        const c01 = cellVertIdx[(ix - 1) * cellStrideX + cy * cellStrideY + iz];
        const c11 = cellVertIdx[ix * cellStrideX + cy * cellStrideY + iz];
        const c10 = cellVertIdx[ix * cellStrideX + cy * cellStrideY + (iz - 1)];
        if (va) emitQuad(c00, c01, c11, c10);
        else emitQuad(c00, c10, c11, c01);
      }
    }
  }

  // Z 轴内部网格棱
  for (let ix = 1; ix < gridN; ix++) {
    for (let iy = 1; iy < gridN; iy++) {
      for (let cz = 0; cz < gridN; cz++) {
        const va = clearanceField[ix * nodeStrideX + iy * nodeStrideY + cz] > tau;
        const vb = clearanceField[ix * nodeStrideX + iy * nodeStrideY + (cz + 1)] > tau;
        if (va === vb) continue;
        const c00 = cellVertIdx[(ix - 1) * cellStrideX + (iy - 1) * cellStrideY + cz];
        const c10 = cellVertIdx[ix * cellStrideX + (iy - 1) * cellStrideY + cz];
        const c11 = cellVertIdx[ix * cellStrideX + iy * cellStrideY + cz];
        const c01 = cellVertIdx[(ix - 1) * cellStrideX + iy * cellStrideY + cz];
        if (va) emitQuad(c00, c10, c11, c01);
        else emitQuad(c00, c01, c11, c10);
      }
    }
  }

  const meshPositions = new Float32Array(verts);
  const meshIndices = new Uint32Array(indices);
  const vertCount = meshPositions.length / 3;

  // 7.7 Taubin 保体积平滑 + 面积加权法线计算
  if (vertCount > 0 && meshIndices.length > 0) {
    smoothMeshTaubin(meshPositions, meshIndices, 2, halfW - 0.35, halfH - 0.35, halfD - 0.35);
  }
  const meshNormals = computeSmoothNormals(meshPositions, meshIndices);

  const vertexPocketCenters = new Float32Array(vertCount * 3);
  for (let v = 0; v < vertCount; v++) {
    const pid = vertPockets[v] || 0;
    const pm = pocketMeta[pid];
    if (pm) {
      vertexPocketCenters[v * 3] = pm.cx;
      vertexPocketCenters[v * 3 + 1] = pm.cy;
      vertexPocketCenters[v * 3 + 2] = pm.cz;
    }
  }

  return {
    count: pocketCount,
    positions: pocketPositions,
    radii: pocketRadii,
    meshPositions,
    meshNormals,
    meshIndices,
    vertexPocketCenters,
    voxelSize: cellSize,
    porosityPct: Number((voidRatioVal * 100).toFixed(1))
  };
}

/**
 * Taubin λ/μ 保体积拉普拉斯平滑，消除体素锯齿并保持不规则孔隙凹角体积
 */
function smoothMeshTaubin(positions, indices, iterations, limitX, limitY, limitZ) {
  const vertCount = positions.length / 3;
  const MAX_DEG = 12;
  const adjData = new Int32Array(vertCount * MAX_DEG);
  const adjDeg = new Uint8Array(vertCount);

  const addEdge = (u, v) => {
    const deg = adjDeg[u];
    const base = u * MAX_DEG;
    for (let k = 0; k < deg; k++) {
      if (adjData[base + k] === v) return;
    }
    if (deg < MAX_DEG) {
      adjData[base + deg] = v;
      adjDeg[u] = deg + 1;
    }
  };

  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t];
    const b = indices[t + 1];
    const c = indices[t + 2];
    addEdge(a, b); addEdge(a, c);
    addEdge(b, a); addEdge(b, c);
    addEdge(c, a); addEdge(c, b);
  }

  const temp = new Float32Array(positions.length);
  const factors = [0.36, -0.37];

  for (let it = 0; it < iterations; it++) {
    for (let pass = 0; pass < 2; pass++) {
      const factor = factors[pass];
      temp.set(positions);
      for (let v = 0; v < vertCount; v++) {
        const deg = adjDeg[v];
        if (deg === 0) continue;
        const base = v * MAX_DEG;
        let ax = 0, ay = 0, az = 0;
        for (let k = 0; k < deg; k++) {
          const n3 = adjData[base + k] * 3;
          ax += temp[n3];
          ay += temp[n3 + 1];
          az += temp[n3 + 2];
        }
        const v3 = v * 3;
        const vx = temp[v3] + factor * (ax / deg - temp[v3]);
        const vy = temp[v3 + 1] + factor * (ay / deg - temp[v3 + 1]);
        const vz = temp[v3 + 2] + factor * (az / deg - temp[v3 + 2]);

        positions[v3] = Math.max(-limitX, Math.min(limitX, vx));
        positions[v3 + 1] = Math.max(-limitY, Math.min(limitY, vy));
        positions[v3 + 2] = Math.max(-limitZ, Math.min(limitZ, vz));
      }
    }
  }
}

/**
 * 计算面积加权平滑顶点法线
 */
function computeSmoothNormals(positions, indices) {
  const normals = new Float32Array(positions.length);
  for (let t = 0; t < indices.length; t += 3) {
    const i0 = indices[t] * 3;
    const i1 = indices[t + 1] * 3;
    const i2 = indices[t + 2] * 3;

    const e1x = positions[i1] - positions[i0];
    const e1y = positions[i1 + 1] - positions[i0 + 1];
    const e1z = positions[i1 + 2] - positions[i0 + 2];

    const e2x = positions[i2] - positions[i0];
    const e2y = positions[i2 + 1] - positions[i0 + 1];
    const e2z = positions[i2 + 2] - positions[i0 + 2];

    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;

    normals[i0] += nx; normals[i0 + 1] += ny; normals[i0 + 2] += nz;
    normals[i1] += nx; normals[i1 + 1] += ny; normals[i1 + 2] += nz;
    normals[i2] += nx; normals[i2 + 1] += ny; normals[i2 + 2] += nz;
  }

  for (let i = 0; i < normals.length; i += 3) {
    const len = Math.sqrt(normals[i] * normals[i] + normals[i + 1] * normals[i + 1] + normals[i + 2] * normals[i + 2]) || 1;
    normals[i] /= len;
    normals[i + 1] /= len;
    normals[i + 2] /= len;
  }
  return normals;
}

/**
 * 辅助函数：构造 4x4 变换矩阵 (Yaw-Pitch-Roll 旋转 + 平移)
 */
function computeTransformMatrix(x, y, z, yaw, pitch, roll, scale = 1.0) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const cr = Math.cos(roll), sr = Math.sin(roll);

  const r00 = (cy * cp) * scale;
  const r01 = (cy * sp * sr - sy * cr) * scale;
  const r02 = (cy * sp * cr + sy * sr) * scale;

  const r10 = (sy * cp) * scale;
  const r11 = (sy * sp * sr + cy * cr) * scale;
  const r12 = (sy * sp * cr - cy * sr) * scale;

  const r20 = (-sp) * scale;
  const r21 = (cp * sr) * scale;
  const r22 = (cp * cr) * scale;

  return [
    r00, r10, r20, 0,
    r01, r11, r21, 0,
    r02, r12, r22, 0,
    x,   y,   z,   1
  ];
}
