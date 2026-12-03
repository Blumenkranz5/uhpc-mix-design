# UHPC最紧密堆积三维可视化与配合比设计系统 — 开发设计文档

> [!NOTE]
> 本系统旨在通过 **Modified Andreasen & Andersen (MAA) 连续颗粒级配理论**、**可压缩堆积模型 (CPM)** 与 **Three.js 离散元/蒙特卡洛空间球体及纤维堆积仿真**，将粉体（水泥、硅灰、粉煤灰、矿粉、石英粉）、细骨料（石英砂）、液相（水+高效减水剂）及钢纤维在微观-细观多尺度下的**最紧密堆积过程**进行三维可视化，为超高性能混凝土（UHPC）配合比设计提供实时理论计算与直观的视觉验证。

---

## 1. 系统总体架构与解耦设计原则

为了保证后续开发过程中**各个小模块互不干扰、可独立开发与单元测试**，整个单页应用（或模块化前端工程）采用 **“中心化状态总线 + 纯函数算法内核 + 独立视图渲染器”** 的架构模式。任何两个功能模块之间不直接引用，全部通过标准化的 JSON 数据契约（Schema）与事件总线（EventBus）通信。

```mermaid
flowchart TD
    subgraph UILayer["交互与图表层 (DOM / Canvas 2D)"]
        M2["M2: 原材料参数与级配输入面板"]
        M6["M6: 级配曲线与性能指标看板"]
        M7["M7: 场景视角与剖切交互控制栏"]
    end

    subgraph CoreBus["核心状态与通信层 (Zero-Dependency)"]
        M1["M1: 数据契约与响应式状态总线 (Store & EventBus)"]
    end

    subgraph ComputeLayer["理论计算与空间物理层 (Pure JS / Web Worker)"]
        M3["M3: MAA最紧密堆积与配合比优化引擎"]
        M4["M4: 三维颗粒与钢纤维空间堆积生成器"]
    end

    subgraph RenderLayer["三维可视化渲染层 (Three.js / WebGL)"]
        M5["M5: Three.js 高性能实例化渲染引擎 (InstancedMesh)"]
    end

    M2 -->|"发布材料/配比变更"| M1
    M1 -->|"触发级配寻优"| M3
    M3 -->|"回写理论堆积密度/PSD曲线"| M1
    M1 -->|"请求生成3D粒子坐标"| M4
    M4 -->|"输出TypedArray粒子与纤维位姿"| M1
    M1 -->|"同步3D缓冲区数据"| M5
    M1 -->|"同步计算指标与曲线"| M6
    M7 -->|"发送剖切/爆炸图/着色指令"| M1
    M1 -->|"控制渲染Uniforms与相机"| M5
```

---

## 2. 核心理论模型与仿真算法设计

### 2.1 Modified Andreasen & Andersen (MAA) 紧密堆积方程
UHPC 固体颗粒体系涵盖从纳米/亚微米级硅灰（$0.1\ \mu\text{m}$）到毫米级石英砂（$2000\ \mu\text{m}$）。采用 Funk & Dinger 修正的 MAA 方程作为目标基准曲线：

$$P(D) = \frac{D^q - D_{\min}^q}{D_{\max}^q - D_{\min}^q} \times 100\%$$

- $P(D)$：粒径小于 $D$ 的颗粒累计体积百分比（%）；
- $D_{\min}, D_{\max}$：体系中最小与最大颗粒粒径（$\mu\text{m}$）；
- $q$：分布模数（通常 UHPC 取 $0.19 \sim 0.25$，兼顾高自密实微粉含量与低粘度）。

通过 **最小二乘法（Least Squares / SLSQP 梯度下降）** 调节各固相材料体积占比 $\alpha_i$（满足 $\sum \alpha_i = 1, \alpha_i \ge 0$），最小化混合级配曲线 $P_{\text{mix}}(D)$ 与目标曲线 $P_{\text{tar}}(D)$ 的残差平方和（RSS，决定系数 $R^2 \to 1$）：

$$\text{RSS} = \sum_{j=1}^{m} \left[ P_{\text{mix}}(D_j) - P_{\text{tar}}(D_j) \right]^2$$

### 2.2 液相水膜厚度 (WFT) 与钢纤维骨架干扰修正
1. **空隙率与堆积密度 $\phi_{\text{pack}}$**：基于混合级配计算固体堆积密实度 $\phi_{\text{pack}}$，从而得出最小填充空隙率 $\varepsilon_{\min} = 1 - \phi_{\text{pack}}$。
2. **自由水与减水剂水膜厚度 (Water Film Thickness, WFT)**：
   - 掺入高效减水剂（PCE）可降低絮凝结构截留水，释放自由水。
   - 富余水体积 $V_{w,\text{excess}} = V_w - V_{\text{void}}$ 包裹在颗粒比表面积 $SSA_{\text{total}}$ 上形成润滑水膜：
     $$\text{WFT} = \frac{V_{w,\text{excess}}}{SSA_{\text{total}}}$$
3. **钢纤维等效粒径与壁效应修正**：
   - 将长度为 $L_f$、直径为 $d_f$ 的钢纤维按长径比 $L_f / d_f$ 折算等效球体干扰半径，计算纤维掺量 $V_f$（通常 $1\% \sim 3\%$）引起的微细砂骨架松散效应（Perturbation Effect）。

### 2.3 三维多尺度颗粒与纤维空间堆积算法 (RVE代表性体积单元)
由于真实 $1\ \text{m}^3$ 混凝土中硅灰与水泥颗粒数量高达 $10^{15}$ 量级，三维演示采用 **“多尺度代表性体积单元 (Multi-scale RVE) + 离散粒径分档截断 + 液相/微粉连续介质场”** 策略：
- **粗/中骨料与粗粉体（石英砂、水泥、石英粉）**：采用 **按粒径从大到小序列随机投放 + 局部重力沉降/弹性排斥松弛算法 (Sequential Packing + Force Relaxation)**，确保球体互不穿透并向容器底部/中心紧密靠拢。
- **超细粉体（硅灰、超细矿粉）与液相水膜**：既可开启“微观放大镜模式”单独渲染微米级填充，也可在宏观 RVE 中以 **粒子表面半透明吸附层（水膜 + 减水剂分子层）** 与 **基质填充云（体积雾/半透明基质盒）** 展示空隙填充率。
- **钢纤维（平直型、端钩型、波浪型）**：采用三维刚体线段与球面胶囊体（Capsule-Sphere）碰撞检测算法，模拟钢纤维在骨料间隙中的三维随机取向或浇筑流动取向。

---

## 3. 标准数据契约 (Data Schema)

所有模块统一遵循以下核心数据结构，确保**任何一个模块都可以用 Mock 数据独立开发调试**：

```typescript
// 1. 单一原材料定义
interface MaterialItem {
  id: string;
  name: string; // 如 "P·II 52.5水泥", "硅灰(SF)", "石英砂(粗)", "PCE减水剂", "端钩钢纤维"
  category: 'powder' | 'aggregate' | 'liquid' | 'admixture' | 'fiber';
  density: number; // 表观密度 (g/cm³)
  color: string; // 3D渲染十六进制颜色
  massRatio: number; // 质量份数或 kg/m³
  // 颗粒材料专属 (powder | aggregate)
  psd?: {
    d10: number; // μm
    d50: number; // μm
    d90: number; // μm
    curve: Array<{ diameter: number; passing: number }>; // Rosin-Rammler 或实测筛分曲线
  };
  // 钢纤维专属 (fiber)
  fiberProps?: {
    length: number; // mm (如 13mm)
    diameter: number; // mm (如 0.2mm)
    shape: 'straight' | 'hooked' | 'wavy';
    volumeFraction: number; // 体积率 % (如 2.0%)
  };
  // 外加剂专属 (admixture)
  admixtureProps?: {
    solidContent: number; // 固含量 %
    waterReductionRate: number; // 减水率 %
    dosagePercent: number; // 占胶凝材料质量百分比 %
  };
}

// 2. 理论计算输出数据包 (M3 -> Store -> M6/M4)
interface PackingAnalysisResult {
  qModulus: number; // 当前MAA分布模数 q
  rSquared: number; // 拟合度 R² (0 ~ 1)
  rssError: number; // 残差平方和
  packingDensity: number; // 固相紧密堆积密实度 φ (如 0.865)
  voidRatio: number; // 空隙率 (1 - φ)
  waterBinderRatio: number; // 水胶比 W/B
  waterFilmThickness: number; // 平均水膜厚度 WFT (μm)
  specificSurfaceArea: number; // 混合比表面积 (m²/kg)
  curves: {
    sieveSizes: number[]; // 对数粒径坐标轴 (0.05 μm ~ 5000 μm)
    targetMAA: number[]; // MAA理想曲线累计通过率
    actualMix: number[]; // 当前配比实际累计通过率
  };
  unitWeightMix: Record<string, { massKg: number; volumeL: number }>; // 单方用量 (1m³)
}

// 3. 3D空间堆积粒子与纤维缓冲区 (M4 -> Store -> M5)
interface Packing3DBuffers {
  containerSize: [number, number, number]; // RVE容器尺寸 (mm)
  particleCount: number;
  // 使用 Float32Array 保证零拷贝高性能传输
  positions: Float32Array; // length = particleCount * 3 (x, y, z)
  radii: Float32Array;     // length = particleCount (r)
  materialIds: Uint8Array; // 对应材料索引，用于分组着色/显隐
  waterFilmRadii: Float32Array; // 表面包裹水膜+减水剂外径
  fibers: {
    count: number;
    matrices: Float32Array; // length = count * 16 (4x4变换矩阵)
    shapeType: 'straight' | 'hooked' | 'wavy';
  };
  animState: 'dispersed' | 'packing' | 'packed' | 'exploded';
}
```

---

## 4. 互不干扰的模块化任务拆分 (7大独立模块)

我们将整个系统拆分为 **7个边界清晰、互不干扰的子模块**。每个模块对应独立的文件路径与接口输入输出：

| 模块编号 | 模块名称 | 独立文件/目录 | 依赖关系 | 核心职责说明 |
| :--- | :--- | :--- | :--- | :--- |
| **M1** | **基础脚手架与状态总线** | `src/core/store.js`<br>`index.html`<br>`src/styles/main.css` | 无依赖（底座） | 页面响应式三栏Grid布局（左：参数输入，中：Three.js三维视窗，右：级配曲线与指标分析）、预设UHPC经典配比库、Pub/Sub事件中心。 |
| **M2** | **原材料与配比交互面板** | `src/ui/materialPanel.js` | 仅读写 `M1 Store` | 管理水泥/硅灰/粉煤灰/石英粉/石英砂的粒径参数（$D_{10}/D_{50}/D_{90}$）、水胶比、减水剂掺量、钢纤维长径比与体积率滑块；提供“一键MAA最优配比反算”按钮。 |
| **M3** | **MAA级配与堆积数学引擎** | `src/engine/maaPackingMath.js` | 纯函数模块（零DOM/零Three.js依赖） | 实现 Rosin-Rammler 粒径分布生成、MAA 目标曲线计算、配比体积/质量转换、堆积密实度 $\phi$ 与水膜厚度 WFT 计算、Nelder-Mead / 梯度投影自动优化配比算法。 |
| **M4** | **三维颗粒与纤维物理堆积器** | `src/engine/spatialPacker.js` | 纯算法模块（可运行于 Web Worker） | 根据 M3 的各档粒径体积分数，在 RVE 立方体容器内生成球体颗粒与三维钢纤维，执行重力沉降、碰撞消解（PBD位置动力学松弛），输出 `Float32Array` 坐标。 |
| **M5** | **Three.js多尺度三维渲染器** | `src/render/threeScene.js` | 仅消费 `Packing3DBuffers` | 基于 `THREE.InstancedMesh` 渲染数万颗不同粒径球体、端钩/平直钢纤维网格、半透明水膜与减水剂吸附层、RVE玻璃容器与环境光照。 |
| **M6** | **级配曲线与性能看板组件** | `src/ui/chartsDashboard.js` | 仅消费 `PackingAnalysisResult` | 绘制对数坐标下的 **MAA目标曲线 vs 实际合成级配曲线**、单方材料体积饼图/柱状图、密实度/空隙率/水膜厚度/流动度预测仪表盘，支持导出配比报告。 |
| **M7** | **三维交互与过程动画控制器** | `src/render/interactionController.js` | 控制 `M5` 渲染参数 | 实现 **“松散投放 $\to$ 振捣紧密堆积”动态过渡动画**、X/Y/Z三轴实时剖切面（Clipping Plane）观察内部孔隙填充、按材料类别独立开关显隐/高亮、爆炸视图（Exploded View）。 |

---

## 5. 各模块详细验收标准与里程碑规划

### 阶段一：底层骨架与数学核心（M1 + M3）
- **M1 验收标准**：页面具备深色科技感工程 UI 框架，支持切换 3 套预设配方（标准 C120 UHPC、生态低水泥 UHPC、高纤维韧性 UHPC），状态变更能毫秒级广播。
- **M3 验收标准**：给定任意材料配比，10ms 内计算出 $0.05\ \mu\text{m} \sim 5000\ \mu\text{m}$ 共 50 个对数筛孔下的通过率曲线及 $R^2$；点击“自动优化配比”可在 200ms 内收敛出最接近 MAA 曲线的各材料质量比。

### 阶段二：三维空间堆积算法与 Three.js 渲染（M4 + M5）
- **M4 验收标准**：在 RVE 容器内生成 $3,000 \sim 15,000$ 个多粒径球体及 $100 \sim 500$ 根钢纤维，颗粒间无明显穿模，小颗粒真实填充在大颗粒空隙中，帧率稳定在 60 FPS。
- **M5 验收标准**：不同材料拥有高辨识度 PBR 材质（如石英砂呈半透明晶质感、硅灰呈深灰微粒、钢纤维呈金属光泽、水+减水剂呈淡蓝半透明包裹水膜）。

### 阶段三：面板联动、图表可视化与剖切演示（M2 + M6 + M7）
- **M2 & M6 验收标准**：拖动任意材料掺量或分布模数 $q$ 滑块，右侧级配曲线实时重绘，三维视窗实时或防抖更新颗粒比例与密实状态。
- **M7 验收标准**：支持拖动“剖切深度滑块”切开混凝土块体，直观看到大骨料 $\to$ 细砂 $\to$ 水泥 $\to$ 硅灰逐级填充空隙以及钢纤维桥接的微观截面；支持一键播放“从松散悬浮到最紧密堆积”的物理收敛过程动画。
