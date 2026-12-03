# UHPC 开源数据集与基准数据库权威目录

本文档汇编了全球公开可获取的超高性能混凝土（UHPC）配合比及力学、流变性能实验数据集。涵盖 Mendeley Data、Zenodo、Figshare、GitHub 及 Kaggle 等平台，提供完整的元数据字典（Schema）、下载索引与工程预处理准则。

---

## 1. 核心开源数据集列表

### 1.1 Mendeley Data: 1,809 组全球 UHPC 配合比与性能大数据库
* **数据集名称**: *Ultra-high performance concrete mix-design database: 1,809 formulations extracted from 361 peer-reviewed publications*
* **平台/机构**: Mendeley Data / 国际混凝土科研联盟
* **样本规模**: **1,809 组独立试验配合比**（来自 1994 至 2023 年发表的 361 篇 SCI 顶刊文献）
* **涉及字段**: 83 个细化变量
* **核心输入字段**:
  - 水泥（OPC，细分 42.5/52.5 标号、产地类型）
  - 硅灰（微硅粉掺量、表观密度、比表面积、$SiO_2$ 纯度）
  - 辅助胶凝材料（粉煤灰 FA、矿渣微粉 GGBS、偏高岭土 MK、石灰石微粉、纳米二氧化硅 $n\text{-}SiO_2$）
  - 填料类粉体（石英粉、超细重钙粉）
  - 细骨料（不同粒径石英砂 $0.1{-}0.3\text{ mm}$、$0.3{-}0.6\text{ mm}$、$0.6{-}1.2\text{ mm}$、天然河砂）
  - 高效减水剂（PCE，固体含量与液体掺量）
  - 拌合水与有效水胶比（$w/b$ 范围通常在 $0.14 \sim 0.24$）
  - 钢纤维特征（平直型、端钩型、波浪型，长径比 $l_f/d_f = 30 \sim 100$，体积掺量 $V_f = 0.5\% \sim 3.5\%$）
  - 养护制度（标准养护 20°C、热水养护 60°C、蒸汽养护 90°C、高压蒸汽养护 180°C）及养护龄期（1d, 3d, 7d, 28d, 90d）
* **目标输出变量**:
  - 抗压强度（Compressive Strength，$f_c$，范围 $110 \sim 240\text{ MPa}$）
  - 试件尺寸与形状（50mm 立方体、70.7mm 立方体、100mm 立方体、$\Phi 100 \times 200\text{ mm}$ 圆柱体）
* **检索与获取途径**:
  - Mendeley Data 搜索: `Ultra-high performance concrete mix-design database 1809 formulations`
  - 代表性引用/DOI: `10.17632/d854y944v6.1` / `10.1016/j.cemconcomp.2023.105076`

---

### 1.2 Mendeley Data: Mahjoubi 等 1,228 组 UHPC 力学性能基准库
* **数据集名称**: *Key Material Properties and Mixture Proportions of UHPC (1,228 Samples)*
* **贡献作者**: Mahjoubi, S., Meng, W., Bao, Y., et al.
* **样本规模**: **1,228 组试验数据**
* **输入特征（24 个关键物理变量）**:
  - 胶凝材料组分配比（水泥、微硅灰、矿渣、石英粉各组分用量及质量占比）
  - 砂胶比（Aggregate-to-Binder Ratio）、水胶比（$W/B$）
  - 减水剂占胶凝材料质量百分比（$\% \text{ bwob}$）
  - 钢纤维几何参数（直径 $d_f$、长度 $l_f$、长径比 $\lambda$、体积掺量 $V_f$）
  - 试件几何尺寸标定
  - 养护环境温度与持续时间（Steam curing hours）
* **输出指标**:
  - 轴心/立方体抗压强度（Compressive Strength, MPa）
  - 四点抗折断裂强度（Flexural Strength / Modulus of Rupture, MPa）
  - 总体孔隙率（Porosity, %）
* **检索关键词**: `Mahjoubi UHPC compressive strength Mendeley Data`

---

### 1.3 Zenodo 开放科学数据库: 多源 UHPC 机器学习基准数据集
* **平台**: Zenodo (CERN 欧洲核子研究组织开放平台)
* **数据集标识**: `Zenodo Open UHPC ML Benchmark`
* **样本规模**: 600 ~ 1,850 组规范清洗样本（以 CSV / Excel 格式提供）
* **特征结构标准 (Standard Feature Schema)**:
  ```
  [Inputs]
  1.  Cement_kg_m3              (float, 500.0 - 950.0)
  2.  Silica_Fume_kg_m3         (float, 50.0 - 250.0)
  3.  Fly_Ash_kg_m3             (float, 0.0 - 300.0)
  4.  Slag_kg_m3                (float, 0.0 - 300.0)
  5.  Quartz_Powder_kg_m3       (float, 0.0 - 250.0)
  6.  Fine_Sand_kg_m3           (float, 300.0 - 800.0)
  7.  Coarse_Sand_kg_m3         (float, 300.0 - 800.0)
  8.  Water_kg_m3               (float, 120.0 - 200.0)
  9.  Superplasticizer_kg_m3    (float, 10.0 - 40.0)
  10. Water_to_Binder_Ratio     (float, 0.14 - 0.24)
  11. Steel_Fiber_Vol_Fraction  (float, 0.0 - 3.5 %)
  12. Fiber_Length_mm           (float, 6.0 - 20.0)
  13. Fiber_Diameter_mm         (float, 0.12 - 0.30)
  14. Fiber_Reinforcing_Index   (float, RI = Vf * (Lf / Df))
  15. Curing_Regime             (categorical: Standard, Steam_90C, Hot_Water_60C, Autoclave)
  16. Curing_Age_Days           (int: 1, 3, 7, 28, 90)
  
  [Outputs]
  1.  Compressive_Strength_MPa  (float, 90.0 - 235.0)
  2.  Flexural_Strength_MPa     (float, 12.0 - 45.0)
  3.  Slump_Flow_mm             (float, 180.0 - 300.0)
  ```
* **检索链接**: [https://zenodo.org/](https://zenodo.org/)（检索：`UHPC compressive strength machine learning`）

---

### 1.4 Figshare 平台: UHPFRC 抗弯韧性与本构响应曲线库
* **平台**: Figshare
* **DOI 标识**: `10.6084/m9.figshare.26827666`
* **数据重点**: 聚焦钢纤维超高性能混凝土（UHPFRC）在三点/四点受弯加载下的完整荷载-挠度（$P-\delta$）与裂缝开口位移（CMOD）实测数据。
* **主要指标**:
  - 初裂荷载与初裂抗弯强度（Limit of Proportionality, $f_L$）
  - 峰值抗折强度（Modulus of Rupture, $f_R$）
  - 残余抗拉强度（$f_{R,1}, f_{R,2}, f_{R,3}, f_{R,4}$）
  - 断裂能（Fracture Energy, $G_f$, N/m）

---

### 1.5 GitHub 开源算法与配套数据集代码库
1. **`twakjira/Optimization-of-Sustainable-UHPC`**
   - 包含 Excel 原始试验数据库与使用 Python（Scikit-learn、NSGA-II）训练的低碳 UHPC 配合比优化代码。
   - 目标：兼顾抗压强度极大化与单方碳排放（$\text{CO}_2$ footprint）极小化。
2. **`concrete-strength-prediction` & `concrete-compressive-strength` 主题仓库**
   - 包含多种标准化 CSV 数据集与基于 LightGBM、XGBoost、CatBoost 的完整训练管线。
   - 提供 SHAP 全局重要性与偏依赖图（PDP）脚本，可直接克隆复用。

---

## 2. UHPC 数据清洗与特征预处理规范

在将上述原始数据灌入机器学习模型或用于增强 `uhpc-mix-design` 系统时，必须遵循以下行业标准预处理流程：

### 2.1 试件尺寸与形状效应标准化（Shape Effect Conversion）
文献中试件包含多种规格：
* 50 mm 立方体（美国 ASTM C109 常用）
* 100 mm 立方体（中国/欧洲标准常用）
* $\Phi 100 \times 200\text{ mm}$ 圆柱体（美国 ASTM C39 / ACI 标准）
* $\Phi 50 \times 100\text{ mm}$ 小圆柱体

**换算公式推荐（依据法国 AFGC-SNCF 与中国 GB/T 31387 标准）**:
* 当抗压强度 $f_c \ge 130\text{ MPa}$ 时，由于密实度极高，尺寸效应较普通混凝土减弱：
  $$f_{c,\text{cube100}} \approx 0.95 \sim 0.97 \times f_{c,\text{cube50}}$$
  $$f_{c,\text{cyl}100\times200} \approx 0.88 \sim 0.92 \times f_{c,\text{cube100}}$$
在训练前，**建议统一折算为 $100\text{ mm}$ 立方体抗压强度 $f_{cu,100}$** 作为基准目标。

### 2.2 纤维增强特征指标构建（Reinforcing Index, RI）
单独输入纤维体积率 $V_f$ 往往难以表达不同纤维几何形状的增韧效果，建议衍生特征：
$$\text{RI} = V_f \times \frac{l_f}{d_f} \times \eta_{\text{type}}$$
- $\eta_{\text{type}}$：平直型（Straight）取 $1.0$；波浪型（Wavy）取 $1.15$；端钩型（Hooked）取 $1.28$。

### 2.3 养护制度热成熟度（Thermal Maturity）编码
将非连续的文本养护方式转换为具有物理热力学意义的等效成熟度：
$$M = \sum (T - T_0) \Delta t$$
- 标准养护（20°C，28d）：$M \approx 20 \times 28 = 560\text{ °C}\cdot\text{d}$
- 蒸养制度（90°C 蒸汽养护 48h + 标养）：$M \approx (90 \times 2) + (20 \times 26) = 700\text{ °C}\cdot\text{d}$
- 该连续变量能显著提高树模型对养护效果的预测平滑度。

### 2.4 体积归一化与水胶比检验
UHPC 单方各组分体积之和必须满足：
$$\sum_{i} \frac{m_i}{\rho_i} + V_{\text{air}} \approx 1000\text{ L} \quad (1.0\text{ m}^3)$$
对于偏离 $1000 \pm 30\text{ L}$ 的异常文献数据，应剔除或重新进行绝对体积法校正。
