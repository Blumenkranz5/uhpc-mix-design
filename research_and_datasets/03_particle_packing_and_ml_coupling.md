# 颗粒最紧密堆积理论 (MAA/CPM/WFT) 与机器学习深度耦合及多目标优化方案

> [!NOTE]
> 本文档专门针对 `uhpc-mix-design` 项目的核心算法架构进行深度设计。阐述如何将本项目已实现的 **Modified Andreasen & Andersen (MAA)** 颗粒连续堆积理论、**可压缩堆积模型 (CPM)** 及**水膜厚度 (WFT)** 与数据驱动的**机器学习代理模型 (ML Surrogate)** 及**多目标遗传算法 (NSGA-II)** 结合，实现“物理机理约束 + 智能数据回归 + 自动反向配合比寻优”的闭环。

---

## 1. 物理理论与数据驱动的耦合架构

传统配合比设计方法存在两大痛点：
1. **纯解析堆积模型（MAA/CPM）的局限**：仅考虑干颗粒几何尺寸的物理填充，无法直接计算化学水化胶凝反应产物（C-S-H 凝胶形成）、聚羧酸减水剂在粒子表面的空间位阻排斥作用，以及钢纤维脱粘拔出耗能过程；
2. **纯经验机器学习（ML）的局限**：对试验数据分布高度敏感，缺乏物理守恒性，外推时容易产生违背材料常识的预测（如增加水灰比却预测强度升高）。

### 融合解决方案：两阶段物理-机器学习混合驱动架构 (Physics-Guided ML)

```mermaid
flowchart TD
    subgraph Stage1["第 1 阶段：物理紧密堆积骨架寻优 (本项目现存 M3 内核)"]
        Raw["各种颗粒实测激光粒径分布 PSD (水泥/硅灰/砂/石英粉)"]
        Target["MAA 理想紧密堆积基准曲线 P(D) = (D^q - Dmin^q) / (Dmax^q - Dmin^q)"]
        Optimizer["最小二乘 / SLSQP 梯度下降迭代颗粒体积占比 vi"]
        Skeleton["最优骨架构型: 最小 RSS, 最高固相密实度 Phi, 最小空隙率 Vvoid"]
        Raw --> Optimizer
        Target --> Optimizer
        Optimizer --> Skeleton
    end

    subgraph Stage2["第 2 阶段：液相自由水与水膜润滑修正 (WFT 模块)"]
        Water["拌合水用量 Vw + 减水剂有效掺量 SP"]
        WFTCalc["富余水体积 Vw_excess = Vw - Vvoid<br/>平均水膜厚度 WFT = Vw_excess / SSA_total"]
        Skeleton --> WFTCalc
        Water --> WFTCalc
    end

    subgraph Stage3["第 3 阶段：机器学习代理模型前向预测 (ML Surrogate)"]
        Features["物理特征向量: [vi, RSS, Phi, WFT, W/B, RI_fiber, Curing]"]
        MLModel["轻量梯度提升树 / 随机森林回归模型"]
        Outputs["精确预测: 28d 抗压强度 (MPa)、自密实扩展度 (mm)、孔隙率"]
        WFTCalc --> Features
        Features --> MLModel
        MLModel --> Outputs
    end

    subgraph Stage4["第 4 阶段：多目标反向智能配合比生成 (NSGA-II)"]
        UserGoal["用户输入需求: fc >= 160 MPa, 流动度 >= 650 mm"]
        NSGA2["NSGA-II 遗传算法在解空间自动演化配合比"]
        Pareto["生成低碳、低成本、高强度的非支配解集 (Pareto Front)"]
        UserGoal --> NSGA2
        MLModel -.->|"快速评估函数"| NSGA2
        NSGA2 --> Pareto
    end
```

---

## 2. 核心数学模型推导与公式体系

### 2.1 Modified Andreasen & Andersen (MAA) 目标曲线与残差定义
 Funk & Dinger (1994) 修正的连续颗粒堆积方程：
$$P(D) = \frac{D^q - D_{\min}^q}{D_{\max}^q - D_{\min}^q} \times 100\%$$
- $D_{\min}$：体系中最小颗粒直径（对于含硅灰微粉的 UHPC 体系，通常取 $0.1\ \mu\text{m}$）；
- $D_{\max}$：体系中最大颗粒粒径（石英砂最大粒径，通常取 $1250 \sim 2000\ \mu\text{m}$）；
- $q$：分布模数（Modulus）。对于 UHPC 自密实高流动体系，实验证明 $q \in [0.21, 0.25]$ 能达到极低孔隙率与良好流动润滑的平衡。

合成混合级配与目标曲线的残差平方和（RSS）：
$$\text{RSS} = \sum_{j=1}^{M} \left[ \sum_{i=1}^{K} v_i P_i(D_j) - P_{\text{target}}(D_j) \right]^2$$
约束条件：
$$\sum_{i=1}^{K} v_i = 1.0, \quad v_i \ge 0$$

### 2.2 水膜厚度 (Water Film Thickness, WFT) 计算模型
根据 Kwan & Li (2014) 的湿式颗粒密实度理论，UHPC 的工作性（扩展度、粘度、初始屈服应力）不取决于总加水量，而完全取决于**包裹在颗粒表面的多余水膜厚度**：
1. **固体体系空隙体积比**：
   $$u_0 = \frac{1 - \phi_{\text{pack}}}{\phi_{\text{pack}}}$$
2. **总含水体积比**：
   $$u_w = \frac{V_w}{\sum V_{\text{solid}}}$$
3. **富余润滑自由水体积比**：
   $$u_{\text{excess}} = \max(0,\ u_w - u_0)$$
4. **混合固体总比表面积**：
   $$SSA_{\text{mix}} = \sum_{i=1}^{K} v_i \cdot SSA_i \quad (\text{m}^2/\text{m}^3)$$
5. **平均水膜厚度**：
   $$\text{WFT} = \frac{u_{\text{excess}}}{SSA_{\text{mix}}} \times 10^6 \quad (\mu\text{m})$$
> **工程判据**：当 $\text{WFT} \ge 0.18\ \mu\text{m}$ 时，浆体呈现良好的自密实流动性；当 $\text{WFT} < 0.08\ \mu\text{m}$ 时，水化早期产生干缩且浆体难以自行流平。

---

## 3. 多目标配合比智能寻优方案 (NSGA-II)

在工业级 UHPC 配合比设计中，工程师必须平衡性能、成本与绿色低碳要求。为此建立 4 目标协同优化数学规划：

### 3.1 目标函数定义

$$\min_{\mathbf{x}} \; \mathbf{F}(\mathbf{x}) = \left[ -f_{\text{strength}}(\mathbf{x}), \; f_{\text{cost}}(\mathbf{x}), \; f_{\text{carbon}}(\mathbf{x}), \; |f_{\text{slump}}(\mathbf{x}) - \text{Slump}_{\text{target}}| \right]^T$$

决策变量向量 $\mathbf{x}$：
$$\mathbf{x} = [m_{\text{cem}}, m_{\text{SF}}, m_{\text{FA}}, m_{\text{QP}}, m_{\text{sand}}, m_{\text{water}}, m_{\text{SP}}, V_f]^T$$

#### (1) 力学强度目标 (极大化)
$$f_{\text{strength}}(\mathbf{x}) = \mathcal{M}_{\text{ML}}(\mathbf{x}) \ge f_{c,\text{req}} \quad (\text{如 } \ge 150\text{ MPa})$$

#### (2) 原材料经济成本目标 (极小化)
$$f_{\text{cost}}(\mathbf{x}) = \sum_{k} C_k \cdot m_k(\mathbf{x}) \quad (\text{元/m}^3)$$
参考单价（元/吨）：
- 水泥: 480 元/t
- 硅灰: 2,600 元/t
- 粉煤灰: 180 元/t
- 石英粉: 400 元/t
- 石英砂: 300 元/t
- 聚羧酸减水剂 (固含量 40%): 6,500 元/t
- 镀铜微丝钢纤维: 8,500 元/t

#### (3) 具身碳排放目标 (极小化, 全生命周期 GWP)
$$f_{\text{carbon}}(\mathbf{x}) = \sum_{k} e_k \cdot m_k(\mathbf{x}) \quad (\text{kg CO}_2\text{-eq/m}^3)$$
参考基准碳排放因子（kg $\text{CO}_2$-eq / kg）：
- 硅酸盐水泥: $0.85$
- 硅灰: $0.06$（副产物分配法）
- 粉煤灰: $0.02$
- 矿渣微粉: $0.09$
- 石英粉 / 石英砂: $0.012$
- 钢纤维: $2.15$
- 高效减水剂: $1.20$

**生态效率系数 (Eco-Efficiency Index, EEI)**：
$$\text{EEI} = \frac{f_c}{f_{\text{carbon}}} \quad (\text{MPa} / (\text{kg CO}_2\text{-eq/m}^3)) \to \text{极大化}$$

#### (4) 施工工作性约束 (等式/区间极小化)
$$600\text{ mm} \le f_{\text{slump}}(\mathbf{x}) \le 750\text{ mm}$$

---

## 4. 与前端 `uhpc-mix-design` 项目的工程化集成路径

1. **离线端（Python 引擎）**:
   - 运行随附的 [`05_train_uhpc_surrogate_model.py`](./05_train_uhpc_surrogate_model.py)，基于 [`04_uhpc_training_dataset_benchmark.csv`](./04_uhpc_training_dataset_benchmark.csv) 训练集成树模型；
   - 自动导出模型系数与超参数 JSON 文件（`uhpc_surrogate_weights.json`）。
2. **在线端（浏览器前端 JavaScript）**:
   - 将轻量化前向评估函数注入 `src/engine/maaPackingMath.js` 的 `calcCompressiveStrength`；
   - 利用 Web Worker 执行非阻塞的轻量级遗传算法，在 2 秒内为用户实时推荐 Pareto 前沿上的 3 套典型配合比：
     1. **极致强度型（Ultra-High Strength）**：优先保证 $f_c > 180\text{ MPa}$；
     2. **超低碳环保型（Eco-Green UHPC）**：大掺量粉煤灰/矿渣复合替代水泥，碳减排 $>40\%$；
     3. **经济性价比型（Cost-Optimal）**：优化钢纤维与硅灰掺量，大幅降低单方造价。
