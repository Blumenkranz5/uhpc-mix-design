/**
 * M7: 三维剖切、爆炸图与堆积过程动画控制器
 * 负责调度 M5 渲染器，响应 M1 状态事件，并提供时间轴与视口交互控制逻辑
 */

export class InteractionController {
  constructor(threeScene, store) {
    this.scene = threeScene;
    this.store = store;

    // 动画播放状态
    this.animId = null;
    this.isPlaying = false;
    this.animProgress = 1.0;
    this.animSpeed = 0.006; // 每次 tick 步进
    this.animDirection = 1;

    this._bindStoreEvents();
  }

  _bindStoreEvents() {
    // 监听 3D 缓冲区就绪
    this.store.subscribe('buffers3d:ready', buffers => {
      this.scene.updatePackingBuffers(buffers);
      // 保持当前视图设置
      const { viewSettings } = this.store.getState();
      this.scene.updateClipping(
        viewSettings.clippingEnabled,
        viewSettings.clipX,
        viewSettings.clipY,
        viewSettings.clipZ
      );
      if (viewSettings.explodedView > 0) {
        this.scene.updateExplodedView(viewSettings.explodedView);
      }
      // 材料显隐
      for (const [key, visible] of Object.entries(viewSettings.materialsVisibility)) {
        this.scene.setMaterialVisibility(key, visible);
      }
      // 未填充孔隙高亮同步
      this.scene.setVoidHighlight(Boolean(viewSettings.highlightVoids));
    });

    // 监听视图设置变更
    this.store.subscribe('view:updated', ({ key, value, settings }) => {
      if (key === 'clippingEnabled' || key.startsWith('clip')) {
        this.scene.updateClipping(
          settings.clippingEnabled,
          settings.clipX,
          settings.clipY,
          settings.clipZ
        );
      } else if (key === 'explodedView') {
        this.scene.updateExplodedView(value);
      } else if (key === 'animProgress') {
        this.animProgress = value;
        this.scene.updatePackingAnimationProgress(value);
      } else if (key === 'highlightVoids') {
        this.scene.setVoidHighlight(Boolean(value));
      }
    });

    // 监听材料显隐变更
    this.store.subscribe('view:visibility_changed', ({ materialKey, isVisible }) => {
      this.scene.setMaterialVisibility(materialKey, isVisible);
    });
  }

  // 播放/暂停松散->紧密堆积振捣动画
  togglePlayAnimation(onProgressCallback) {
    if (this.isPlaying) {
      this.pauseAnimation();
    } else {
      this.playAnimation(onProgressCallback);
    }
    return this.isPlaying;
  }

  playAnimation(onProgressCallback) {
    this.isPlaying = true;
    if (this.animProgress >= 1.0) {
      this.animProgress = 0.0; // 从头播放
    }

    const step = () => {
      if (!this.isPlaying) return;

      this.animProgress += this.animSpeed;
      if (this.animProgress >= 1.0) {
        this.animProgress = 1.0;
        this.isPlaying = false;
      }

      this.scene.updatePackingAnimationProgress(this.animProgress);
      this.store.updateViewSetting('animProgress', this.animProgress);

      if (onProgressCallback) onProgressCallback(this.animProgress, this.isPlaying);

      if (this.isPlaying) {
        this.animId = requestAnimationFrame(step);
      }
    };

    this.animId = requestAnimationFrame(step);
  }

  pauseAnimation() {
    this.isPlaying = false;
    if (this.animId) {
      cancelAnimationFrame(this.animId);
      this.animId = null;
    }
  }

  seekAnimation(progress) {
    this.pauseAnimation();
    this.animProgress = Math.max(0, Math.min(1, progress));
    this.scene.updatePackingAnimationProgress(this.animProgress);
    this.store.updateViewSetting('animProgress', this.animProgress);
  }

  // 设置剖切面
  setClipping(enabled, clipX, clipY, clipZ) {
    this.store.updateViewSetting('clippingEnabled', enabled);
    if (clipX !== undefined) this.store.updateViewSetting('clipX', clipX);
    if (clipY !== undefined) this.store.updateViewSetting('clipY', clipY);
    if (clipZ !== undefined) this.store.updateViewSetting('clipZ', clipZ);
  }

  // 设置爆炸视图比例 (0 ~ 1)
  setExplodedView(ratio) {
    this.store.updateViewSetting('explodedView', Math.max(0, Math.min(1, ratio)));
  }

  // 设置未填充孔隙高亮模式
  setVoidHighlight(enabled) {
    this.store.updateViewSetting('highlightVoids', Boolean(enabled));
  }

  // 切换正交/透视
  toggleOrthoCamera(isOrtho) {
    this.scene.toggleCameraMode(isOrtho);
  }

  // 重置视角
  resetCamera() {
    this.scene.resetCameraView();
  }
}
