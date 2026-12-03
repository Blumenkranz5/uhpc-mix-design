# UHPC 配合比设计与性能预测：机器学习论文、开源数据与优化资料库

> [!NOTE]
> 本资料库由多智能体协作调研（数据挖掘智能体、前沿文献智能体、堆积物理与多目标优化智能体）针对 `uhpc-mix-design` 项目专门编制，全面汇总了可用于**超高性能混凝土（UHPC）配合比设计、抗压/抗折强度预测、工作性（扩展度）仿真及低碳多目标寻优**的权威数据集、顶刊文献、数学模型与可直接运行的 Python 训练代码。

---

## 目录与文件导航

| 序号 | 文件名称 | 类型 | 内容描述与核心价值 |
| :--- | :--- | :--- | :--- |
| **00** | [`TRAINING_DATA_PROVENANCE.md`](./TRAINING_DATA_PROVENANCE.md) | 溯源全景文档 (v3.4) | 汇总项目所有开源数据集、M01~M36 文献标杆、颗粒粒形与绝对体积修正机理、以及 **15,500+ 细观 RVE 堆积与 Dual Surface Nets 不规则连通孔隙重建算法**溯源 |
| **01** | [`01_open_datasets_catalog.md`](./01_open_datasets_catalog.md) | 数据集指南 | 整理收录 Mendeley Data、Zenodo、Figshare、GitHub、Kaggle 等平台的经典与最新 UHPC 开源数据集，包含数据量、特征字典（Schema）、下载直达链接与清洗规范 |
| **02** | [`02_machine_learning_literature_review.md`](./02_machine_learning_literature_review.md) | 顶刊文献综述 | 深度解析《Cement and Concrete Research》、《Construction and Building Materials》等顶刊关于 UHPC 机器学习预测的重磅论文，涵盖模型算法对比（XGBoost/CatBoost/ANN）、特征工程、精度指标（$R^2$、RMSE）及 SHAP 可解释性分析 |
| **03** | [`03_particle_packing_and_ml_coupling.md`](./03_particle_packing_and_ml_coupling.md) | 物理-数据融合与多目标优化 | 详细阐述 Modified Andreasen & Andersen (MAA) 堆积模型、CPM 可压缩堆积模型、水膜厚度 (WFT) 理论与机器学习算法的深度耦合机制，以及基于 NSGA-II 算法实现“超高强度 - 最低成本 - 超低碳排放 - 良好工作性”四目标 Pareto 寻优方案 |
| **04** | [`04_uhpc_training_dataset_benchmark.csv`](./04_uhpc_training_dataset_benchmark.csv) | 基准训练数据集 | 严密契合本项目 `constants.js` 材料定义的结构化 CSV 数据集（180 组标准配合比样本），涵盖水泥、硅灰、粉煤灰、矿粉、石英粉、粗/细石英砂、水、减水剂、钢纤维长径比与掺量、养护制度、实测 28d 抗压强度、扩展度及单方碳足迹 |
| **05** | [`05_train_uhpc_surrogate_model.py`](./05_train_uhpc_surrogate_model.py) | 机器学习训练脚本 | 开箱即用的端到端 Python 脚本：包含数据预处理、物理特征衍生（水胶比、纤维特征增强指数、胶空比）、模型交叉验证对比（Random Forest、Gradient Boosting、XGBoost）、超参数搜索、特征重要性评估与前端轻量化 JSON 权重导出 |

---

## 项目背景与本资料库对接指导

现有前端工程 `uhpc-mix-design` 基于纯前端 JavaScript 构建，具备以下核心能力：
1. **M1 状态总线与 M2 材料面板**：支持水泥、硅灰、粉煤灰、石英砂等多种固相颗粒与钢纤维的参数配置与动态拓展；
2. **M3 算法内核**：具备 MAA 连续级配目标曲线计算与最小二乘反算寻优；
3. **M4 & M5 空间仿真**：具备基于 Three.js 的 `15,500+` 颗粒多尺度细观 RVE 四壁紧贴堆积、宏观钢纤维壁面平行取向与 Dual Surface Nets 不规则连通孔隙三维透视渲染。

### 与前端工程的落地结合路线：

```mermaid
flowchart LR
    subgraph Data["1. 资料与数据层"]
        D1["开源文献与试验数据库<br/>(Mendeley / Zenodo / 论文)"]
        D2["基准 CSV 训练集<br/>(04_uhpc_training_dataset_benchmark.csv)"]
    end

    subgraph Train["2. 模型训练与可解释性"]
        T1["Python 离线训练管线<br/>(05_train_uhpc_surrogate_model.py)"]
        T2["特征工程 + XGBoost / 随机森林"]
        T3["导出轻量化权重 / 多项式系数 / 决策树规则"]
    end

    subgraph Frontend["3. 前端工程集成 (uhpc-mix-design)"]
        F1["M3: maaPackingMath.js<br/>注入抗压强度/扩展度预测函数"]
        F2["M6: chartsDashboard.js<br/>渲染强度预测仪表盘与 SHAP 贡献条"]
        F3["多目标反向寻优<br/>(NSGA-II 推荐低碳高强配合比)"]
    end

    D1 --> D2
    D2 --> T1
    T1 --> T2
    T2 --> T3
    T3 --> F1
    F1 --> F2
    F1 --> F3
```

1. **短期集成（前向预测）**：
   - 依据文献中的经验公式与训练出的梯度提升树/轻量多项式回归权重，升级 `src/engine/maaPackingMath.js` 中的 `calcCompressiveStrength` 模型；
   - 在 `src/ui/chartsDashboard.js` 中新增抗压强度和工作性扩展度预测卡片。
2. **中期升级（物理引导特征工程）**：
   - 将现有 MAA 残差平方和（RSS）、固体堆积密实度 $\Phi$ 和水膜厚度（WFT）作为高阶物理特征输入机器学习模型，避免“纯黑盒”外推失真。
3. **长期扩展（多目标智能反演）**：
   - 利用 `pymoo` 等算法包实现基于 NSGA-II 的配合比智能推荐引擎，支持用户输入目标强度（如 $150\text{ MPa}$）和扩展度（如 $650\text{ mm}$），自动倒求满足碳排放和成本最低的最优原材料配比。
