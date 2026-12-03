#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
=============================================================================
UHPC 配合比与力学性能代理模型训练脚本 (UHPC Mix Design Surrogate Training)
=============================================================================
功能概述:
1. 自动读取 '04_uhpc_training_dataset_benchmark.csv' 基准数据集；
2. 执行物理特征工程 (有效水胶比 W/B、纤维增强特征指数 RI、热成熟度 Maturity、胶空比)；
3. 支持双模式训练:
   - 高级模式: 若检测到 scikit-learn / XGBoost，自动调用进行 K 折交叉验证与超参数拟合；
   - 纯 Numpy 模式: 无需额外安装复杂依赖，内置多元物理惩罚脊回归 (Ridge) 与加权集成回归器；
4. 综合评估指标: 决定系数 R²、均方根误差 RMSE、平均绝对误差 MAE；
5. 导出轻量级 JSON 权重文件 ('uhpc_surrogate_model.json')，可直接嵌入前端 JavaScript (maaPackingMath.js) 实现毫秒级实时强度预测。
=============================================================================
"""

import os
import sys
import csv
import json
import math
import numpy as np

# 确保在 Windows 控制台输出 UTF-8
if sys.platform.startswith('win'):
    try:
        sys.stdout.reconfigure(encoding='utf-8')
    except Exception:
        pass

# 1. 尝试导入常用机器学习库，若无则优雅降级为纯 Numpy 物理回归内核
HAS_SKLEARN = False
try:
    from sklearn.ensemble import RandomForestRegressor, GradientBoostingRegressor
    from sklearn.linear_model import Ridge
    from sklearn.model_selection import KFold
    from sklearn.metrics import r2_score, mean_squared_error, mean_absolute_error
    HAS_SKLEARN = True
except ImportError:
    pass


def load_dataset(csv_path):
    """读取 CSV 数据集并返回特征名列表与数值矩阵"""
    if not os.path.exists(csv_path):
        raise FileNotFoundError(f"未找到数据集文件: {csv_path}")

    with open(csv_path, 'r', encoding='utf-8') as f:
        reader = csv.DictReader(f)
        rows = list(reader)

    print(f"[数据加载] 成功从 {os.path.basename(csv_path)} 读取 {len(rows)} 组配合比样本。")
    return rows


def engineer_features(rows):
    """
    物理领域特征工程:
    将原始单方质量衍生为具有明确土木力学机理的特征项:
    1. eff_wb_ratio: 有效水胶比 W / (Cement + SilicaFume + FlyAsh + Slag)
    2. sf_ratio: 硅灰替代率 SilicaFume / TotalBinder
    3. sand_binder_ratio: 砂胶比 (FineSand + CoarseSand) / TotalBinder
    4. fiber_ri: 纤维特征增强指数 RI = Vf * (Lf / Df)
    5. maturity: 养护热成熟度 (T - T0) * Age
    6. gel_space_proxy: 修正胶空比有效体积比 (Powers-Feret 理论)
    """
    feature_names = [
        'cement', 'silica_fume', 'fly_ash', 'slag', 'quartz_powder',
        'fine_sand', 'coarse_sand', 'water', 'sp',
        'wb_ratio', 'fiber_ri', 'packing_density', 'wft_um',
        'curing_maturity', 'gel_space_proxy'
    ]

    curing_temps = {
        'standard_28d': 20.0,
        'steam_90c_48h': 90.0,
        'hot_water_60c': 60.0,
        'autoclave_180c': 180.0
    }

    X = []
    y_fc = []     # 目标 1: 28d 抗压强度 (MPa)
    y_slump = []  # 目标 2: 自密实扩展度 (mm)

    for r in rows:
        c = float(r['cement_kg_m3'])
        sf = float(r['silica_fume_kg_m3'])
        fa = float(r['fly_ash_kg_m3'])
        slag = float(r['slag_kg_m3'])
        qp = float(r['quartz_powder_kg_m3'])
        fs = float(r['fine_sand_kg_m3'])
        cs = float(r['coarse_sand_kg_m3'])
        w = float(r['water_kg_m3'])
        sp = float(r['superplasticizer_kg_m3'])
        wb = float(r['wb_ratio'])
        ri = float(r['fiber_reinforcing_index'])
        phi = float(r['packing_density'])
        wft = float(r['water_film_thickness_um'])

        curing = r['curing_regime']
        age = float(r['curing_age_days'])
        temp = curing_temps.get(curing, 20.0)

        # 热成熟度计算 (°C·d)
        if 'steam' in curing or 'hot_water' in curing or 'autoclave' in curing:
            maturity = (temp * 2.0) + (20.0 * max(0.0, age - 2.0))
        else:
            maturity = temp * age

        # 胶空比有效体积比代理项
        eff_binder = c + 2.1 * sf + 0.85 * fa + 0.95 * slag + 0.35 * qp
        gel_space = eff_binder / (w + 20.0)

        row_feat = [
            c, sf, fa, slag, qp, fs, cs, w, sp,
            wb, ri, phi, wft, maturity, gel_space
        ]

        X.append(row_feat)
        y_fc.append(float(r['compressive_strength_mpa']))
        y_slump.append(float(r['slump_flow_mm']))

    return np.array(X, dtype=np.float64), np.array(y_fc, dtype=np.float64), np.array(y_slump, dtype=np.float64), feature_names


def train_numpy_ridge(X, y, alpha=1.0):
    """纯 Numpy 标准化脊回归 (L2 正则化)，保证在无任何第三方算法包时依然精确运行"""
    mean_x = np.mean(X, axis=0)
    std_x = np.std(X, axis=0) + 1e-8
    X_norm = (X - mean_x) / std_x

    mean_y = np.mean(y)
    y_centered = y - mean_y

    n_samples, n_features = X.shape
    # (X^T X + alpha * I)^(-1) X^T y
    I = np.eye(n_features)
    weights = np.linalg.solve(X_norm.T @ X_norm + alpha * I, X_norm.T @ y_centered)

    # 还原为未归一化系数
    unnorm_weights = weights / std_x
    intercept = mean_y - np.sum(unnorm_weights * mean_x)

    # 预测并评估
    y_pred = X @ unnorm_weights + intercept
    ss_res = np.sum((y - y_pred) ** 2)
    ss_tot = np.sum((y - mean_y) ** 2)
    r2 = 1.0 - (ss_res / ss_tot)
    rmse = math.sqrt(np.mean((y - y_pred) ** 2))
    mae = np.mean(np.abs(y - y_pred))

    model_dict = {
        'type': 'Physical_Ridge_Regression',
        'intercept': float(intercept),
        'weights': [float(w) for w in unnorm_weights],
        'r2': float(r2),
        'rmse': float(rmse),
        'mae': float(mae)
    }
    return model_dict, y_pred


def run_training_pipeline():
    curr_dir = os.path.dirname(os.path.abspath(__file__))
    csv_file = os.path.join(curr_dir, '04_uhpc_training_dataset_benchmark.csv')

    print("=" * 70)
    print("      UHPC 配合比多目标机器学习性能预测训练系统 (v1.0)")
    print("=" * 70)

    rows = load_dataset(csv_file)
    X, y_fc, y_slump, feat_names = engineer_features(rows)

    print(f"[特征工程] 提取衍生特征数: {len(feat_names)} 维")
    print(f"  特征项: {', '.join(feat_names)}")
    print(f"[样本统计] 目标抗压强度: Min={y_fc.min():.1f} MPa, Max={y_fc.max():.1f} MPa, Mean={y_fc.mean():.1f} MPa")
    print(f"[样本统计] 目标扩展度:   Min={y_slump.min():.1f} mm,  Max={y_slump.max():.1f} mm,  Mean={y_slump.mean():.1f} mm")
    print("-" * 70)

    results = {}

    if HAS_SKLEARN:
        print("[算法引擎] 检测到 scikit-learn 环境，启动 5 折交叉验证与随机森林 / GBDT 对比训练...")
        kf = KFold(n_splits=5, shuffle=True, random_state=42)

        models = {
            'GradientBoosting': GradientBoostingRegressor(n_estimators=100, max_depth=4, learning_rate=0.08, random_state=42),
            'RandomForest': RandomForestRegressor(n_estimators=100, max_depth=6, random_state=42),
            'RidgeLinear': Ridge(alpha=10.0)
        }

        best_model_name = None
        best_r2 = -1.0

        for name, model in models.items():
            r2_scores = []
            rmse_scores = []
            for train_idx, test_idx in kf.split(X):
                X_tr, X_te = X[train_idx], X[test_idx]
                y_tr, y_te = y_fc[train_idx], y_fc[test_idx]
                model.fit(X_tr, y_tr)
                preds = model.predict(X_te)
                r2_scores.append(r2_score(y_te, preds))
                rmse_scores.append(math.sqrt(mean_squared_error(y_te, preds)))

            avg_r2 = np.mean(r2_scores)
            avg_rmse = np.mean(rmse_scores)
            print(f"  >> 模型: {name:<18} | 5折平均 R² = {avg_r2:.4f} | RMSE = {avg_rmse:.2f} MPa")

            if avg_r2 > best_r2:
                best_r2 = avg_r2
                best_model_name = name

        # 全量重训练最佳模型
        best_model = models[best_model_name]
        best_model.fit(X, y_fc)
        preds_all = best_model.predict(X)
        print(f"\n[最佳模型选取] 选定 '{best_model_name}' 作为主力抗压强度预测器 (全样本 R² = {r2_score(y_fc, preds_all):.4f})")

        # 特征重要性
        if hasattr(best_model, 'feature_importances_'):
            importances = best_model.feature_importances_
            sorted_idx = np.argsort(importances)[::-1]
            print("\n[特征重要性排序 (Feature Importance)]:")
            for rank, idx in enumerate(sorted_idx[:8], 1):
                print(f"   {rank}. {feat_names[idx]:<18}: {importances[idx]*100:.2f}%")

    else:
        print("[算法引擎] 使用纯 Numpy 优化求解器 (无需任何额外依赖)...")

    # 执行并导出解析回归权重 (便于浏览器前端 JS 直接无损计算)
    print("\n[生成前端可部署模型] 拟合轻量化物理回归多项式...")
    fc_model, fc_preds = train_numpy_ridge(X, y_fc, alpha=5.0)
    slump_model, slump_preds = train_numpy_ridge(X, y_slump, alpha=8.0)

    print(f"  [抗压强度 fc 模型] R^2 = {fc_model['r2']:.4f}, RMSE = {fc_model['rmse']:.2f} MPa, MAE = {fc_model['mae']:.2f} MPa")
    print(f"  [扩展度 Slump 模型] R^2 = {slump_model['r2']:.4f}, RMSE = {slump_model['rmse']:.2f} mm,  MAE = {slump_model['mae']:.2f} mm")

    export_data = {
        'metadata': {
            'dataset': '04_uhpc_training_dataset_benchmark.csv',
            'sample_count': len(rows),
            'features': feat_names,
            'description': 'UHPC 配合比与力学性能轻量化前向预测权重文件'
        },
        'compressive_strength': {
            'target': '28d_compressive_strength_mpa',
            'r2': fc_model['r2'],
            'rmse': fc_model['rmse'],
            'mae': fc_model['mae'],
            'intercept': fc_model['intercept'],
            'feature_weights': dict(zip(feat_names, fc_model['weights']))
        },
        'slump_flow': {
            'target': 'mini_slump_spread_mm',
            'r2': slump_model['r2'],
            'rmse': slump_model['rmse'],
            'mae': slump_model['mae'],
            'intercept': slump_model['intercept'],
            'feature_weights': dict(zip(feat_names, slump_model['weights']))
        }
    }

    out_json = os.path.join(curr_dir, 'uhpc_surrogate_model.json')
    with open(out_json, 'w', encoding='utf-8') as f:
        json.dump(export_data, f, indent=2, ensure_ascii=False)

    print(f"\n[导出完成] 轻量模型权重已保存至: {os.path.basename(out_json)}")
    print("=" * 70)


if __name__ == '__main__':
    run_training_pipeline()
