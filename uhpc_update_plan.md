# UHPC 最紧密堆积三维可视化与配合比设计系统 — 功能升级计划文档 (v2.0)

> [!NOTE]
> 本文档基于现有 `uhpc-mix-design` 项目架构（**M1 状态总线 + M2 参数面板 + M3 MAA数学内核 + M4 空间堆积算法 + M5 Three.js 渲染器 + M6 数据看板 + M7 交互控制器**），针对以下三大升级需求制定详细的技术设计与实施计划：
> 1. **自定义多粒径颗粒管理**：支持手动添加不同种类与粒径分布的颗粒材料，支持手动设置并实时编辑各项物理与级配参数。
> 2. **UHPC 抗压强度预测引擎**：融合修正 Féret 方程、CPM 堆积密实度效应、矿物掺合料火山灰效应、钢纤维增强指数及养护制度，提供实时抗压强度预测与贡献拆解。
> 3. **三维剖切面颗粒实心化渲染**：在查看 X / Y / Z 各方向三维切面时，将原本空心壳体状的被切颗粒渲染为具有真实平整截面的**实心体 (Solid Cross-Section)**。

---

## 1. 升级架构总览与模块影响范围

```mermaid
flowchart TD
    subgraph Feature1["升级一：自定义颗粒与参数设置"]
        F1_M1["M1 (constants.js / store.js)<br/>动态材料增删改 API 与状态同步"]
        F1_M2["M2 (materialPanel.js)<br/>新增材料弹窗/表单 & 参数全量可编辑"]
        F1_M3["M3 (maaPackingMath.js)<br/>动态固相键遍历与合成级配/寻优适配"]
        F1_M4["M4 (spatialPacker.js)<br/>基于 D50 动态映射三维粒径与容器配额"]
        F1_M7["M7 (index.html / main.js)<br/>图层过滤胶囊按钮动态生成"]
    end

    subgraph Feature2["升级二：抗压强度预测功能"]
        F2_M3["M3 (maaPackingMath.js)<br/>多因素耦合抗压强度预测模型 calcCompressiveStrength"]
        F2_M1["M1 (store.js)<br/>养护制度 curingRegime 状态管理"]
        F2_M6["M6 (chartsDashboard.js)<br/>抗压强度指标卡、影响因子拆解条与报告导出"]
    end

    subgraph Feature3["升级三：三维切面颗粒实心化"]
        F3_M5["M5 (threeScene.js)<br/>InstancedMesh 剖切平面光线投射实心封盖 Shader"]
    end

    F1_M2 --> F1_M1
    F1_M1 --> F1_M3
    F1_M1 --> F1_M4
    F1_M1 --> F1_M7
    F2_M1 --> F2_M3
    F2_M3 --> F2_M6
    F1_M4 --> F3_M5
```

| 涉及文件 | 所属模块 | 改动类型 | 核心改动概述 |
| :--- | :--- | :--- | :--- |
| `src/core/constants.js` | M1 | 扩展 | 为预设材料补充 `isCustom: false`、`isBinder` 标识；新增养护制度常量与默认自定义材料模板 |
| `src/core/store.js` | M1 | 扩展 | 新增 `addCustomMaterial`、`removeCustomMaterial`、`updateMaterialProps`、`updateCuringRegime` 方法；解耦硬编码粉体列表 |
| `src/ui/materialPanel.js` | M2 | 扩展 | 新增“+ 添加自定义颗粒”折叠表单/模态框；在材料卡片 `⚙` 抽屉中开放密度、颜色、$D_{10}/D_{50}/D_{90}$、胶凝属性编辑与删除按钮 |
| `src/engine/maaPackingMath.js` | M3 | 核心升级 | 将硬编码 `solidKeys` 改为动态扫描所有固相颗粒；新增 `calcCompressiveStrength` 抗压强度预测算法并接入 `runFullPackingAnalysis` |
| `src/engine/spatialPacker.js` | M4 | 核心升级 | 移除静态 6 档限制，根据材料真实 $D_{10}/D_{50}/D_{90}$ 动态映射 RVE 球体半径区间 `[rMin, rMax]` 并按粒径从大到小排序填充 |
| `src/render/threeScene.js` | M5 | 核心升级 | 支持动态材料列表实例化渲染；通过 `onBeforeCompile` 注入**三轴剖切实心封盖着色器 (Solid Clipping Cap Shader)**，消除空心球壳感 |
| `src/ui/chartsDashboard.js` | M6 | 扩展 | 新增“预测抗压强度 ($f_{cu}$)”核心指标卡与强度贡献拆解可视化条，支持动态材料曲线配色及 CSV/JSON 强度数据导出 |
| `src/core/main.js` & `index.html` | M1/M7 | 扩展 | 将右上角工具箱中的“材料类别独立过滤与隔离”胶囊改为根据当前 Store 材料列表动态渲染 |

---

## 2. 需求一：手动添加不同种类粒径颗粒与手动设置参数

### 2.1 现状问题分析
目前系统中固相颗粒种类被硬编码为 6 种（`cement`, `silicaFume`, `flyAsh`, `quartzPowder`, `fineSand`, `coarseSand`）：
1. `src/engine/maaPackingMath.js` 在 `calcSyntheticGradation`、`optimizeMixProportions`、`calcPackingMetrics` 中均使用硬编码数组筛选固相。
2. `src/engine/spatialPacker.js` 使用固定长度 6 的 `MATERIAL_META` 和 `maxTierCaps`，无法渲染新增的第 7+ 种颗粒。
3. `src/ui/materialPanel.js` 的 `⚙` 展开面板中，表观密度 `density` 为只读文本，且无颜色修改、无新增/删除颗粒入口。

### 2.2 数据结构与 Store 接口设计 (`M1`)
在 `src/core/store.js` 中扩展材料对象结构与操作方法：

```javascript
// 新增自定义颗粒材料的数据契约
{
  id: 'custom_1731048000',     // 唯一标识
  name: '偏高岭土 / 粗玄武岩砂', // 用户自定义名称
  category: 'powder' | 'aggregate', // 类别：胶凝/微粉 (powder) 或 骨料集料 (aggregate)
  isBinder: true,              // 是否计入胶凝材料总量（参与水胶比 W/B 与减水剂同步计算）
  isCustom: true,              // 标识为用户自定义材料（允许删除）
  activityIndex: 1.15,         // 活性指数（用于抗压强度预测：惰性填料0.3~0.5，水泥1.0，矿粉/偏高岭土1.1~1.3，硅灰2.0）
  density: 2.62,               // 表观密度 g/cm³ (支持手动编辑)
  color: '#10b981',            // 3D 颗粒与图表渲染颜色 (支持手动取色)
  massKg: 100,                 // 单方掺量 kg/m³
  psd: {
    d10: 1.2,                  // μm (要求 0 < d10 < d50 < d90)
    d50: 6.5,                  // μm
    d90: 18.0                  // μm
  },
  customRadiusRange: null      // 可选：[rMin, rMax] (mm)，若为空则由 D50 对数公式自动映射
}
```

**新增 `AppStore` 方法**：
- `addCustomMaterial(payload)`：校验 $D_{10} < D_{50} < D_{90}$ 与密度合法性，写入 `state.materials[id]`，同步初始化 `state.viewSettings.materialsVisibility[id] = true`，触发 `'materials:structure_changed'` 与 `'materials:updated'`。
- `removeCustomMaterial(materialId)`：仅允许删除 `isCustom === true` 的材料，清理 `materials` 与 `materialsVisibility`，若为胶凝材料则调用 `_syncLiquidFromBinder()`，触发重算。
- `updateMaterialProps(materialId, partialProps)`：支持修改任意颗粒材料的 `name`、`density`、`color`、`isBinder`、`activityIndex` 以及 `psd` ($D_{10}/D_{50}/D_{90}$)。

### 2.3 算法层动态粒径映射 (`M3` & `M4`)
1. **M3 数学引擎动态化 (`src/engine/maaPackingMath.js`)**：
   - 编写辅助函数 `getSolidMaterialKeys(materials)`：
     ```javascript
     export function getSolidMaterialKeys(materials) {
       return Object.keys(materials).filter(
         k => materials[k] && (materials[k].category === 'powder' || materials[k].category === 'aggregate')
       );
     }
     ```
   - 替换所有硬编码 `solidKeys`，使**合成级配曲线**、**一键 MAA 最优配比单纯形梯度反算**、**比表面积 SSA 与水膜厚度 WFT** 自动接管所有新增颗粒。
2. **M4 三维空间堆积器动态化 (`src/engine/spatialPacker.js`)**：
   - 新增 `buildDynamicMaterialMeta(materials)`：提取所有固相材料并按 $D_{50}$ **从大到小排序**（保证大颗粒先生成骨架、小颗粒后填充孔隙的物理真实性）。
   - **真实粒径 $D\ (\mu\text{m}) \to$ RVE 视觉半径 $r\ (\text{mm})$ 自适应对数映射函数**：
     $$r_{\text{mean}} = \text{clamp}\left(0.65 + 1.45 \cdot \ln\left(1 + \frac{D_{50}}{4.0}\right),\ 0.50,\ 9.50\right)$$
     同时支持用户在面板中手动微调该颗粒在 3D 视窗中的视觉半径缩放系数。
   - 动态计算每档颗粒的容器体积上限配额 `maxTierCap`，并将生成的 `materialMeta` 数组随 `buffers` 一起传递给 `ThreeSceneManager`。

### 2.4 交互面板与图层工具箱升级 (`M2` & `M7`)
- 在左侧面板（`src/ui/materialPanel.js`）“胶凝材料与超细粉体”和“细集料”区域顶部/底部增加 **“+ 添加自定义颗粒材料”** 按钮。
- 点击后展开内嵌式创建面板，可设置：
  - 材料名称、材料分类（胶凝活性粉体 / 惰性填料粉体 / 细集料骨料 / 粗集料骨料）
  - 表观密度 ($\text{g/cm}^3$)、初始质量 ($\text{kg/m}^3$)、渲染颜色（Color Picker）
  - 特征粒径 $D_{10}, D_{50}, D_{90}\ (\mu\text{m})$（内置“纳米碳酸钙”、“偏高岭土”、“矿渣微粉”、“粗河砂 1~2mm”、“钢渣砂”等快捷填入模板）
- 所有现有及新增材料卡片点击 `⚙` 展开后，均可实时修改 $D_{10}/D_{50}/D_{90}$、**表观密度**、**渲染颜色**与**胶凝活性系数**；自定义材料显示删除按钮。

---

## 3. 需求二：UHPC 抗压强度预测功能

### 3.1 理论模型设计 (`M3: maaPackingMath.js`)
建立面向 UHPC 多尺度特征的 **半经验-细观力学耦合抗压强度预测模型 (`calcCompressiveStrength`)**，综合考虑以下 5 个核心物理机制：

#### (1) 修正 Féret 胶空比基质本征强度 $f_{\text{matrix}}$
基于 Powers 凝胶-空间比与 Féret 方程，计算水化基质本征强度：
$$f_{\text{matrix}} = K_{\text{Feret}} \cdot f_{ce,28} \cdot \left( \frac{V_{\text{binder,eff}}}{V_{\text{binder,eff}} + V_{\text{water,eff}} + V_{\text{air}}} \right)^n$$
- $f_{ce,28}$：水泥标号实测基准强度（P·II 52.5 取 $58.5\ \text{MPa}$）；
- $V_{\text{binder,eff}}$：考虑火山灰效应与微集料填充效应的有效胶凝体积：
  $$V_{\text{binder,eff}} = \sum_{i \in \text{binders}} \frac{m_i}{\rho_i} \cdot \gamma_i$$
  其中水泥 $\gamma_{\text{cem}} = 1.0$；硅灰在最佳掺量区间（硅灰/胶凝 $\le 22\%$）具有强火山灰效应 $\gamma_{\text{SF}} = 2.1$（过量部分递减）；粉煤灰/矿粉 $\gamma_{\text{FA}} = 0.85$；超细石英粉在蒸养下具备弱火山灰活性 $\gamma_{\text{QP}} = 0.35 \sim 0.65$。
- $V_{\text{water,eff}}$：总水量扣除高效减水剂分散释放与极致水膜优化后的有效水体积；
- $V_{\text{air}}$：残余含气量体积（与堆积孔隙率 $\varepsilon_{\min}$ 及扩展度流态负相关，通常为 $1.2\% \sim 3.5\%$）。

#### (2) CPM 最紧密堆积骨架增强因子 $K_{\text{pack}}$
当固相堆积密实度 $\phi$ 越高、MAA 拟合度 $R^2$ 越接近 1 时，骨料间距与界面过渡区（ITZ）厚度减小，应力集中显著降低：
$$K_{\text{pack}} = 1.0 + 1.35 \cdot (\phi - 0.78) + 0.08 \cdot R^2$$

#### (3) 钢纤维三维桥接与环向约束增强因子 $K_{\text{fiber}}$
定义钢纤维特征增强指数（Reinforcing Index, $\text{RI}$）：
$$\text{RI} = V_f \cdot \frac{L_f}{d_f} \cdot \eta_{\text{shape}}$$
- 形状锚固系数 $\eta_{\text{shape}}$：平直型 `straight` 取 $1.00$，波浪型 `wavy` 取 $1.15$，端钩型 `hooked` 取 $1.28$。
- 纤维对 UHPC 抗压强度的提升（受限于高掺量 >3.0% 时的纤维团聚扰动惩罚）：
  $$K_{\text{fiber}} = 1.0 + 0.14 \cdot \tanh(0.65 \cdot \text{RI}) - \max(0,\ V_f - 0.03) \cdot 2.5$$

#### (4) 骨料刚度与最大粒径尺寸效应因子 $K_{\text{agg}}$
根据 Hall-Petch 晶粒尺寸效应，最大骨料粒径 $D_{90,\max}$ 越大，骨料界面微裂纹缺陷尺度越大：
$$K_{\text{agg}} = \left( \frac{600}{\max(200,\ D_{90,\text{max}})} \right)^{0.045}$$

#### (5) 养护制度系数 $K_{\text{curing}}$
支持用户在 UI 中切换三种典型 UHPC 养护制度：
- `standard_28d`（20°C 标准养护 28d）：$K_{\text{curing}} = 1.00$
- `steam_90c`（90°C 蒸汽养护 48h，激发硅灰与石英粉活性）：$K_{\text{curing}} = 1.16$
- `autoclave`（高温高压蒸压养护）：$K_{\text{curing}} = 1.26$

#### (6) 输出指标结构
`calcCompressiveStrength` 返回：
```javascript
{
  predictedStrengthMPa: 142.6,      // 预测抗压强度 (MPa)
  confidenceInterval: [135.5, 149.7], // ±5% 工程置信区间
  strengthGrade: 'UHPC-140 (超高性能)', // 等级评定标签
  flexuralStrengthMPa: 26.8,        // 关联预测抗折强度 (MPa, 受钢纤维 RI 主导)
  curingRegime: 'standard_28d',     // 当前养护制度
  breakdown: {                      // 各维度贡献拆解（用于 UI 可视化条）
    baseMatrixMPa: 108.4,
    packingBonusMPa: 16.2,
    fiberBonusMPa: 18.0,
    curingBonusMPa: 0.0
  }
}
```

### 3.2 界面展示与交互设计 (`M6: chartsDashboard.js`)
1. **顶部核心指标看板升级**：
   - 将右侧面板顶部指标卡扩展，新增高辨识度的 **“预测 28d 抗压强度 ($f_{cu}$)”** 卡片（紫金/琥珀渐变高亮），实时显示预测 MPa 数值、强度等级徽章（如 `C120` / `C150` / `C180`）、关联抗折强度 $f_{f}$ 及置信区间。
2. **强度形成机理与养护切换微面板**：
   - 在看板中增加 **“抗压强度预测与机理拆解”** 紧凑卡片：
     - 右上角提供 **养护制度一键切换胶囊**（`20°C 标养28d` | `90°C 蒸养48h` | `蒸压养护`）；
     - 展示四段式横向贡献进度条：**基质水胶比本征强度** + **MAA紧密堆积增益** + **钢纤维阻裂增益** + **热养护活性激发增益**，鼠标悬停或调参时实时看到各项对强度的正负影响。
3. **报告导出同步**：在导出 CSV 与 JSON 中附加 `predictedStrengthMPa`、`flexuralStrengthMPa` 与 `curingRegime`。

---

## 4. 需求三：三维结构各方向切面颗粒呈实心状而非空心

### 4.1 现状空心问题根因分析
在 `src/render/threeScene.js` 中：
- 颗粒采用 `THREE.SphereGeometry(1, 16, 12)` 配合 `MeshStandardMaterial` 实例化渲染（`THREE.InstancedMesh`）。
- 启用 `localClippingEnabled = true` 后，WebGL 硬件剖切仅在片元着色器中执行 `if (dot(vViewPosition, clipPlane.xyz) > clipPlane.w) discard;`。
- 由于球体网格仅包含外表面顶点，当被平面切开时：
  - 若材质为默认的 `THREE.FrontSide`，背面被背面剔除（Back-face Culling），切口处直接露出后方背景或其他颗粒，看起来像**切破的空心乒乓球壳**；
  - 若简单改为 `THREE.DoubleSide`，虽然能看到球体后半部分内壁，但由于内壁法线凹陷且受光照阴影遮挡，看起来像**空心碗状凹坑**，而非平整的实心石子/颗粒切面。

### 4.2 技术方案选型对比

| 方案 | 原理简述 | 优点 | 缺点 | 结论 |
| :--- | :--- | :--- | :--- | :--- |
| **方案 A：Stencil Buffer 模板缓冲封盖法** | 利用正背面模板计数差（+1/-1），在每个剖切平面位置额外绘制全屏/容器平面 Mesh | 任意复杂凹多面体通用 | 1. 需为每种材料 × 每个剖切轴（3轴 × N种材料）创建大量辅助平面与多 Pass 渲染；<br/>2. 当 X/Y/Z 多轴同时剖切相交时，辅助封盖面在交界处互相穿模超出边界；<br/>3. 与半透明水膜/RVE玻璃盒存在渲染排序冲突。 | ❌ 不适合多材质动态增删与三轴联合剖切 |
| **方案 B：InstancedMesh 背面光线-剖切面求交实心着色器 (Ray-Plane Solid Cap Shader)** | 将颗粒材质设为 `THREE.DoubleSide`；在片元着色器中检测 `!gl_FrontFacing`（背面片元），将相机视线直接投射到当前生效的 X/Y/Z 剖切平面上，将其法线重定向为**平整切面法线**并赋予切面内部矿物质感 | 1. **零额外 Draw Call**，5000+ 颗粒稳定 60 FPS；<br/>2. **天然支持 X/Y/Z 三轴任意组合同时剖切**（自动形成严丝合缝的直角实心切块）；<br/>3. 动态添加任意多自定义颗粒材质均可自动生效。 | 需要在 `onBeforeCompile` 中注入约 25 行 GLSL 代码 | ✅ **强烈推荐（最佳工程实践）** |

### 4.3 方案 B 详细实现设计 (`M5: threeScene.js`)

#### (1) 几何与物理原理
对于任意一个被剖切平面 $\Pi_k: \mathbf{n}_k \cdot \mathbf{P} + d_k = 0$ 切开的凸体（球体颗粒或圆柱钢纤维）：
- 从相机位置 $\mathbf{O}$ 沿视线方向 $\mathbf{D}$ 穿过被切开的截面时，该视线必然会命中该颗粒的**背面网格 (`!gl_FrontFacing`)**。
- 因此，颗粒的背面片元在屏幕上的投影区域，**恰好100%覆盖了实心切面的屏幕像素区域**！
- 在片元着色器（Fragment Shader）中：
  1. 当 `gl_FrontFacing == true` 时：正常渲染颗粒外球面 PBR 光照。
  2. 当 `gl_FrontFacing == false` 时（说明视线正穿过剖切截面看向颗粒内部）：
     - 计算当前视线射线 $\mathbf{P}(t) = \mathbf{O}_{\text{view}} + t \cdot \mathbf{D}_{\text{view}}$ 与所有激活剖切平面 $\Pi_k$ 的交点参数 $t_k$，取最靠近内部的进入平面 $k^* = \arg\max_k (t_k)$；
     - 将片元的法线矢量 `normal` 强制替换为该剖切平面的外法线 $-\mathbf{n}_{k^*}$（使得原本凹陷的球面内壁瞬间变成**完全平整的平面法线**！）；
     - 叠加微弱的切面矿物晶粒纹理扰动与边缘切割环（Rim Highlight），使切开的石英砂/水泥颗粒呈现出真实的**实心打磨切片质感**。

#### (2) 水膜外壳在剖切面下的协同处理
- 当开启剖切（`clippingEnabled = true`）时，外层半透明水膜（`waterFilmMeshes`）保持 `THREE.FrontSide` 剖切，从而在实心颗粒切面外围自然形成一圈**半透明水膜截面环**，而不会遮挡内部实心颗粒的切面色彩。

---

## 5. 分步实施与验证计划

### 步骤一：底层数据契约与数学引擎升级 (`M1` + `M3`)
1. 修改 `src/core/constants.js`，补充材料 `isBinder`、`activityIndex`、`isCustom` 属性与养护制度配置 `CURING_REGIMES`。
2. 修改 `src/core/store.js`，实现 `addCustomMaterial`、`removeCustomMaterial`、`updateMaterialProps`、`updateCuringRegime`。
3. 修改 `src/engine/maaPackingMath.js`：
   - 实现动态固相筛选 `getSolidMaterialKeys`；
   - 实现 `calcCompressiveStrength` 抗压强度与抗折强度预测算法；
   - 更新单元测试 `test/test_math.js` 验证自定义材料级配寻优与抗压强度预测准确性。

### 步骤二：三维动态粒径堆积与实心切面渲染 (`M4` + `M5`)
1. 修改 `src/engine/spatialPacker.js`，支持动态材料列表、基于 $D_{50}$ 的自适应球体半径映射与按粒径排序填充；更新 `test/test_packer.js`。
2. 修改 `src/render/threeScene.js`：
   - 适配动态 `buffers.materialMeta` 构建 `InstancedMesh`；
   - 编写 `_injectSolidClippingShader(material)` 并在所有固相颗粒与钢纤维材质上启用 `THREE.DoubleSide` + 实心剖切面法线重定向与截面细节着色。

### 步骤三：前端交互面板与性能看板升级 (`M2` + `M6` + `M7`)
1. 修改 `src/ui/materialPanel.js`，增加“+ 添加自定义颗粒”交互表单，增强材料卡片 `⚙` 参数设置（支持修改密度、颜色、$D_{10}/D_{50}/D_{90}$、活性系数及删除自定义颗粒）。
2. 修改 `src/ui/chartsDashboard.js`，新增抗压强度预测卡片、养护制度切换器、强度贡献因子拆解条，并同步 CSV/JSON 导出。
3. 修改 `src/core/main.js` 与 `index.html`，使三维视口右上角工具箱的图层显隐按钮随自定义材料增删动态刷新。
