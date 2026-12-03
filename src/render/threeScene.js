/**
 * M5: Three.js 高性能多尺度实例化渲染器
 * 核心特性：
 * 1. 响应式 WebGL 渲染管线、PBR 实验室光照与 OrbitControls
 * 2. 基于 THREE.InstancedMesh 的动态多材质分层实例化批次渲染（支持任意新增自定义颗粒）
 * 3. 参数化平直/端钩/波浪型三维钢纤维金属渲染
 * 4. 颗粒表面半透明水膜 + 减水剂吸附层双层壳体效果
 * 5. 三轴实时任意剖切 + 实心截面封盖着色器 (Solid Cross-Section Shader)，消除空心球壳感
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { MATERIAL_META } from '../engine/spatialPacker.js';
import { getDefaultParticleShape } from '../core/constants.js';

export class ThreeSceneManager {
  constructor(canvasContainer) {
    this.container = canvasContainer;
    this.width = canvasContainer.clientWidth || 800;
    this.height = canvasContainer.clientHeight || 600;

    // 状态与图元引用
    this.scene = null;
    this.camera = null;
    this.orthoCamera = null;
    this.activeCamera = null;
    this.renderer = null;
    this.controls = null;
    this.rveBoxHelper = null;

    // 实例网格组
    this.particleMeshes = []; // 每种材料一个 InstancedMesh
    this.waterFilmMeshes = []; // 水膜外壳 InstancedMesh
    this.fiberMeshes = []; // 多组钢纤维 InstancedMesh
    this.voidMesh = null; // 未填充孔隙高亮网格
    this.highlightVoids = false;
    this.waterFilmVisible = true;
    this._lastVoidExplodeRatio = 0;
    this.allMaterials = []; // 用于集中控制剖切面与透明度

    // 剖切平面 (X, Y, Z)
    this.clippingPlanes = {
      x: new THREE.Plane(new THREE.Vector3(-1, 0, 0), 50),
      y: new THREE.Plane(new THREE.Vector3(0, -1, 0), 50),
      z: new THREE.Plane(new THREE.Vector3(0, 0, -1), 50)
    };
    this.activeClippingPlanes = [];

    // 当前缓冲区引用与交互插值状态
    this.currentBuffers = null;
    this.instanceMatrices = [];
    this.currentExplodedRatio = 0.0;
    this.currentAnimProgress = 1.0;

    // 初始化场景
    this._initScene();
    this._initLights();
    this._initHelpers();
    this._setupResizeObserver();
    this._startRenderLoop();
  }

  _initScene() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0c1017); // 高级深空工程灰蓝底色

    // 默认透视相机
    this.camera = new THREE.PerspectiveCamera(42, this.width / this.height, 0.5, 1200);
    this.camera.position.set(130, 110, 150);

    // 正交相机备用
    const aspect = this.width / this.height;
    const frustumSize = 140;
    this.orthoCamera = new THREE.OrthographicCamera(
      (-frustumSize * aspect) / 2,
      (frustumSize * aspect) / 2,
      frustumSize / 2,
      -frustumSize / 2,
      0.5,
      1500
    );
    this.orthoCamera.position.copy(this.camera.position);

    this.activeCamera = this.camera;

    // WebGL 渲染器
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false
    });
    this.renderer.setSize(this.width, this.height);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.localClippingEnabled = true; // 开启多轴局部剖切
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.container.appendChild(this.renderer.domElement);

    // 轨道控制器
    this.controls = new OrbitControls(this.activeCamera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.minDistance = 25;
    this.controls.maxDistance = 500;
    this.controls.target.set(0, 0, 0);
  }

  _initLights() {
    // 环境底光
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.75);
    this.scene.add(ambientLight);

    // 主平行光（模拟实验室强投射顶光）
    const mainDirLight = new THREE.DirectionalLight(0xfffdf5, 1.8);
    mainDirLight.position.set(90, 150, 110);
    mainDirLight.castShadow = true;
    mainDirLight.shadow.mapSize.width = 2048;
    mainDirLight.shadow.mapSize.height = 2048;
    mainDirLight.shadow.bias = -0.0005;
    this.scene.add(mainDirLight);

    // 辅助侧逆光（轮廓勾勒冷光，增强多尺度微颗粒立体感）
    const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.1);
    rimLight.position.set(-100, -50, -100);
    this.scene.add(rimLight);

    // 底部补光
    const bottomLight = new THREE.DirectionalLight(0x94a3b8, 0.45);
    bottomLight.position.set(0, -100, 0);
    this.scene.add(bottomLight);
  }

  _initHelpers() {
    // RVE 代表性体积单元玻璃容器立方体 (100x100x100mm，无 transmission 二次重绘开销)
    const boxGeo = new THREE.BoxGeometry(100, 100, 100);
    const boxMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.06,
      roughness: 0.12,
      metalness: 0.10,
      depthWrite: false
    });
    this.rveBox = new THREE.Mesh(boxGeo, boxMat);
    this.scene.add(this.rveBox);

    // 棱角高亮线框
    const edges = new THREE.EdgesGeometry(boxGeo);
    this.rveEdges = new THREE.LineSegments(
      edges,
      new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.45 })
    );
    this.scene.add(this.rveEdges);

    // 底面毫米基准网格
    const grid = new THREE.GridHelper(100, 10, 0x0284c7, 0x1e293b);
    grid.position.y = -50.05;
    this.scene.add(grid);

    // 底部阴影接收面
    const floorGeo = new THREE.PlaneGeometry(300, 300);
    const floorMat = new THREE.ShadowMaterial({ opacity: 0.35 });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.y = -50.1;
    floorMesh.receiveShadow = true;
    this.scene.add(floorMesh);
  }

  _setupResizeObserver() {
    const ro = new ResizeObserver(() => {
      this.width = this.container.clientWidth;
      this.height = this.container.clientHeight;
      if (this.width > 0 && this.height > 0) {
        const aspect = this.width / this.height;
        this.camera.aspect = aspect;
        this.camera.updateProjectionMatrix();

        const frustumSize = 140;
        this.orthoCamera.left = (-frustumSize * aspect) / 2;
        this.orthoCamera.right = (frustumSize * aspect) / 2;
        this.orthoCamera.top = frustumSize / 2;
        this.orthoCamera.bottom = -frustumSize / 2;
        this.orthoCamera.updateProjectionMatrix();

        this.renderer.setSize(this.width, this.height);
      }
    });
    ro.observe(this.container);
  }

  _startRenderLoop() {
    const animate = () => {
      requestAnimationFrame(animate);
      if (this.controls) this.controls.update();
      this.renderer.render(this.scene, this.activeCamera);
    };
    animate();
  }

  // 切换透视/正交相机
  toggleCameraMode(isOrtho) {
    const currentPos = this.activeCamera.position.clone();
    const currentTarget = this.controls.target.clone();

    if (isOrtho) {
      this.orthoCamera.position.copy(currentPos);
      this.activeCamera = this.orthoCamera;
    } else {
      this.camera.position.copy(currentPos);
      this.activeCamera = this.camera;
    }
    this.controls.object = this.activeCamera;
    this.controls.target.copy(currentTarget);
    this.controls.update();
  }

  // 重置视角到默认正面俯视45度
  resetCameraView() {
    this.activeCamera.position.set(130, 110, 150);
    this.controls.target.set(0, 0, 0);
    this.controls.update();
  }

  /**
   * 为颗粒与钢纤维注入“三轴剖切实心截面着色器” (Ray-Plane Solid Cross-Section Cap Shader)
   * 原理：
   * 1. 开启 DoubleSide 渲染，当球体/纤维被任意 X/Y/Z 剖切平面切开时，视线穿过切口必然命中背面网格 (!gl_FrontFacing)。
   * 2. 在片元着色器中将背面片元投射回最近的主导剖切平面，提取该剖切平面的平整法线 capNormal。
   * 3. 对切面直接应用无凹坑自阴影干扰的平面实验室光照 + 矿物内部微晶纹理 + 切口边缘轮廓环，实现100%平整实心切面视觉效果。
   */
  _injectSolidClippingShader(material, isMetallic = false) {
    material.side = THREE.DoubleSide;
    material.customProgramCacheKey = () => `solid_clip_cap_${isMetallic ? 'metal' : 'mineral'}`;

    material.onBeforeCompile = shader => {
      // 1. 顶点着色器：传递世界坐标用于生成实心切面内部矿物微晶纹理
      shader.vertexShader = shader.vertexShader.replace(
        '#include <clipping_planes_pars_vertex>',
        `#include <clipping_planes_pars_vertex>
         varying vec3 vSolidWorldPos;`
      );

      shader.vertexShader = shader.vertexShader.replace(
        '#include <clipping_planes_vertex>',
        `#include <clipping_planes_vertex>
         vec4 solidWp = vec4( transformed, 1.0 );
         #ifdef USE_INSTANCING
           solidWp = instanceMatrix * solidWp;
         #endif
         solidWp = modelMatrix * solidWp;
         vSolidWorldPos = solidWp.xyz;`
      );

      // 2. 片元着色器：声明世界坐标与实心剖切平面求解变量
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <clipping_planes_pars_fragment>',
        `#include <clipping_planes_pars_fragment>
         varying vec3 vSolidWorldPos;`
      );

      // 3. 在法线初始化阶段，计算背面片元对应的主导剖切平面法线与切口边缘距离
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
         vec3 solidCapNormal = normal;
         float solidCapEdgeDist = 10.0;
         #if NUM_CLIPPING_PLANES > 0
         if ( !gl_FrontFacing ) {
           vec3 viewRay = isOrthographic ? vec3( 0.0, 0.0, 1.0 ) : normalize( vClipPosition );
           solidCapNormal = normalize( -clippingPlanes[ 0 ].xyz );
           float minRayT = 1e6;
           float minPlaneD = 1e6;
           #pragma unroll_loop_start
           for ( int i = 0; i < UNION_CLIPPING_PLANES; i ++ ) {
             vec4 cp = clippingPlanes[ i ];
             float pDist = max( 0.0, cp.w - dot( vClipPosition, cp.xyz ) );
             float rCos = -dot( viewRay, cp.xyz );
             if ( rCos > 0.0001 ) {
               float tRay = pDist / rCos;
               if ( tRay < minRayT ) {
                 minRayT = tRay;
                 solidCapNormal = normalize( -cp.xyz );
                 minPlaneD = pDist;
               }
             } else if ( pDist < minPlaneD ) {
               minPlaneD = pDist;
               solidCapNormal = normalize( -cp.xyz );
             }
           }
           #pragma unroll_loop_end
           solidCapEdgeDist = minPlaneD;
           normal = solidCapNormal;
           nonPerturbedNormal = solidCapNormal;
         }
         #endif`
      );

      // 4. 在最终光照输出阶段，为被剖切面 (!gl_FrontFacing) 赋予平整无自阴影凹陷的实心截面着色
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `#if NUM_CLIPPING_PLANES > 0
         if ( !gl_FrontFacing ) {
           // 视图空间固定三向实验室光源，确保任意旋转角度下切面平整清晰且X/Y/Z三轴切面明暗层次分明
           vec3 keyLightDir = normalize( vec3( 0.45, 0.65, 0.60 ) );
           vec3 fillLightDir = normalize( vec3( -0.55, -0.25, 0.78 ) );
           float diffKey = max( 0.0, dot( solidCapNormal, keyLightDir ) );
           float diffFill = max( 0.0, dot( solidCapNormal, fillLightDir ) );

           // 实心内部矿物晶粒微纹理
           float grain = sin( vSolidWorldPos.x * 4.5 ) * cos( vSolidWorldPos.y * 4.5 ) * sin( vSolidWorldPos.z * 4.5 );
           float grainMod = ${isMetallic ? '1.0' : '( 1.0 + 0.045 * grain )'};

           // 切口边缘环带 (区分外皮壳层与实心内核)
           float rimBorder = smoothstep( 0.0, 0.28, solidCapEdgeDist );
           float rimFactor = mix( 0.76, 1.04, rimBorder );

           // 实心截面高光与漫反射合成（完全消除凹半球内壁自阴影）
           vec3 viewDirCap = normalize( vViewPosition );
           vec3 halfVec = normalize( keyLightDir + viewDirCap );
           float specCap = pow( max( 0.0, dot( solidCapNormal, halfVec ) ), ${isMetallic ? '36.0' : '16.0'} );
           float specStrength = ${isMetallic ? '0.45' : '0.12'};

           float flatIllum = 0.52 + 0.42 * diffKey + 0.18 * diffFill;
           outgoingLight = diffuseColor.rgb * flatIllum * grainMod * rimFactor + vec3( specCap * specStrength );
         }
         #endif
         #include <opaque_fragment>`
      );
    };
  }

  /**
   * 生成真实不规则多面体/亚圆/片状/多孔三维颗粒几何体（水密闭合星形网格，兼容实心剖切着色器）
   */
  _createIrregularParticleGeometry(particleShape, variantIdx = 0, detail = 2) {
    const shape = particleShape || { morphology: 'angular', sphericity: 0.75, aspectRatio: 1.35, angularity: 0.6 };
    const morph = shape.morphology || 'angular';
    const sphericity = Math.max(0.45, Math.min(1.0, Number(shape.sphericity) || 0.75));
    const angularity = Math.max(0.0, Math.min(1.0, Number(shape.angularity) || 0.5));

    // 光滑正球形（微硅灰、微珠粉、纳米SiO2）
    if (morph === 'spherical' && sphericity >= 0.92) {
      const segW = detail >= 2 ? 18 : detail === 1 ? 13 : 9;
      const segH = detail >= 2 ? 14 : detail === 1 ? 10 : 7;
      const geo = new THREE.SphereGeometry(1, segW, segH);
      return geo;
    }

    const geo = new THREE.IcosahedronGeometry(1, detail);
    const posAttr = geo.getAttribute('position');
    const vCount = posAttr.count;

    // 确定性伪随机数生成器
    const morphHash = morph.split('').reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 7);
    let seed = (morphHash + (variantIdx + 1) * 7919) >>> 0;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    // 预先生成断裂晶面（用于 crushed / angular / sub_angular / flaky）
    const planeCount = morph === 'crushed' ? 12 : morph === 'angular' ? 10 : morph === 'sub_angular' ? 9 : 7;
    const planes = [];
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    for (let k = 0; k < planeCount; k++) {
      const yBase = 1 - (k / Math.max(1, planeCount - 1)) * 2;
      const rBase = Math.sqrt(Math.max(0, 1 - yBase * yBase));
      const theta = goldenAngle * k + (rand() - 0.5) * 0.95;
      const nx = Math.cos(theta) * rBase + (rand() - 0.5) * 0.35;
      const ny = yBase + (rand() - 0.5) * 0.35;
      const nz = Math.sin(theta) * rBase + (rand() - 0.5) * 0.35;
      const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      const dist = morph === 'crushed'
        ? 0.72 + rand() * 0.40
        : morph === 'angular'
          ? 0.78 + rand() * 0.32
          : 0.84 + rand() * 0.24;
      planes.push({ nx: nx / len, ny: ny / len, nz: nz / len, dist });
    }

    // 预先生成低/中频球谐相位
    const p1 = rand() * Math.PI * 2;
    const p2 = rand() * Math.PI * 2;
    const p3 = rand() * Math.PI * 2;
    const radiiArr = new Float32Array(vCount);
    const dirsArr = new Float32Array(vCount * 3);

    const smoothK = morph === 'crushed'
      ? 0.02 + (1 - angularity) * 0.08
      : morph === 'angular'
        ? 0.05 + (1 - angularity) * 0.10
        : 0.09 + (1 - angularity) * 0.12;

    const ampHarm = (1.0 - sphericity) * 0.65;

    let sumR3 = 0;
    for (let i = 0; i < vCount; i++) {
      const x = posAttr.getX(i);
      const y = posAttr.getY(i);
      const z = posAttr.getZ(i);
      const len = Math.sqrt(x * x + y * y + z * z) || 1;
      const ux = x / len;
      const uy = y / len;
      const uz = z / len;
      dirsArr[i * 3] = ux;
      dirsArr[i * 3 + 1] = uy;
      dirsArr[i * 3 + 2] = uz;

      let r = 1.0;
      if (morph === 'crushed' || morph === 'angular' || morph === 'sub_angular') {
        // 多面体晶面交集 (Smooth-Min 凸多面体包络)
        let expSum = 0;
        let minT = 2.5;
        const ts = [];
        for (let k = 0; k < planes.length; k++) {
          const pl = planes[k];
          const dot = ux * pl.nx + uy * pl.ny + uz * pl.nz;
          if (dot > 0.18) {
            const t = Math.min(2.2, pl.dist / dot);
            ts.push(t);
            if (t < minT) minT = t;
          }
        }
        if (ts.length > 0) {
          for (let k = 0; k < ts.length; k++) {
            expSum += Math.exp(-(ts[k] - minT) / smoothK);
          }
          r = minT - smoothK * Math.log(Math.max(1e-6, expSum));
        }
        const wave = 1.0 + ampHarm * 0.25 * (
          Math.sin(ux * 3.1 + p1) * Math.cos(uy * 2.7 + p2) +
          0.5 * Math.sin(uz * 4.3 + p3)
        );
        const facetWeight = morph === 'crushed' ? 0.92 : morph === 'angular' ? 0.78 : 0.60;
        r = (1 - facetWeight) + facetWeight * Math.max(0.45, Math.min(1.45, r * wave));
      } else if (morph === 'sub_rounded') {
        // 亚圆状天然河砂：低频平滑卵石起伏
        const harmonic =
          0.11 * Math.sin(ux * 2.4 + p1) * Math.cos(uz * 2.2 + p2) +
          0.07 * Math.cos(uy * 3.1 + p3) +
          0.04 * Math.sin((ux + uy) * 3.8 + p1);
        r = 1.0 + harmonic * Math.max(0.35, 1.0 - (sphericity - 0.55) * 1.1);
      } else if (morph === 'porous') {
        // 多孔陶砂：亚圆基底 + 微凹坑
        const base =
          0.09 * Math.sin(ux * 2.5 + p1) * Math.cos(uz * 2.3 + p2) +
          0.05 * Math.cos(uy * 3.0 + p3);
        const dimple = Math.sin(ux * 9.5 + p1) * Math.sin(uy * 9.5 + p2) * Math.sin(uz * 9.5 + p3);
        const pit = dimple > 0.35 ? -(dimple - 0.35) * 0.24 : 0;
        r = 1.0 + base + pit;
      } else if (morph === 'flaky') {
        // 片状层状体：XZ平面不规则六/八边形轮廓 + 扁平起伏
        const angle = Math.atan2(uz, ux);
        const poly = 1.0 + 0.16 * Math.cos(3 * angle + p1) + 0.10 * Math.sin(5 * angle + p2);
        const edgePinch = 1.0 - 0.12 * Math.abs(uy);
        r = poly * edgePinch;
      } else {
        // 微畸变球形
        const jitter = Math.max(0.02, (1.0 - sphericity) * 0.45);
        r = 1.0 + jitter * Math.sin(ux * 3.2 + p1) * Math.cos(uy * 2.8 + p2);
      }

      r = Math.max(0.42, Math.min(1.55, r));
      radiiArr[i] = r;
      sumR3 += r * r * r;
    }

    // 体积守恒归一化，确保等效球体积与半径=1一致
    const invNorm = 1.0 / Math.cbrt(Math.max(1e-6, sumR3 / vCount));
    for (let i = 0; i < vCount; i++) {
      const r = radiiArr[i] * invNorm;
      posAttr.setXYZ(i, dirsArr[i * 3] * r, dirsArr[i * 3 + 1] * r, dirsArr[i * 3 + 2] * r);
    }
    posAttr.needsUpdate = true;

    // 先生成平直面法线，再按 angularity 插值平滑法线（实现碎石锐利棱边 vs 河砂光滑圆润）
    geo.computeVertexNormals();
    const normAttr = geo.getAttribute('normal');
    const flatNormals = Float32Array.from(normAttr.array);

    const smoothBuckets = new Map();
    const vertKeys = new Array(vCount);
    for (let i = 0; i < vCount; i++) {
      const key = `${Math.round(posAttr.getX(i) * 5000)},${Math.round(posAttr.getY(i) * 5000)},${Math.round(posAttr.getZ(i) * 5000)}`;
      vertKeys[i] = key;
      let acc = smoothBuckets.get(key);
      if (!acc) {
        acc = [0, 0, 0];
        smoothBuckets.set(key, acc);
      }
      acc[0] += flatNormals[i * 3];
      acc[1] += flatNormals[i * 3 + 1];
      acc[2] += flatNormals[i * 3 + 2];
    }

    const flatBlend = morph === 'crushed'
      ? Math.max(0.55, angularity)
      : morph === 'angular'
        ? Math.max(0.35, angularity * 0.85)
        : angularity * 0.55;

    for (let i = 0; i < vCount; i++) {
      const acc = smoothBuckets.get(vertKeys[i]);
      const slen = Math.sqrt(acc[0] * acc[0] + acc[1] * acc[1] + acc[2] * acc[2]) || 1;
      const sx = acc[0] / slen;
      const sy = acc[1] / slen;
      const sz = acc[2] / slen;

      const fx = flatNormals[i * 3];
      const fy = flatNormals[i * 3 + 1];
      const fz = flatNormals[i * 3 + 2];

      const bx = sx + (fx - sx) * flatBlend;
      const by = sy + (fy - sy) * flatBlend;
      const bz = sz + (fz - sz) * flatBlend;
      const blen = Math.sqrt(bx * bx + by * by + bz * bz) || 1;
      normAttr.setXYZ(i, bx / blen, by / blen, bz / blen);
    }
    normAttr.needsUpdate = true;

    return geo;
  }

  /**
   * 清除上一批 InstancedMesh（使用 Set 去重释放共享几何体）
   */
  _clearMeshes() {
    const disposedGeos = new Set();
    const disposedMats = new Set();

    const disposeGroup = list => {
      list.forEach(mesh => {
        this.scene.remove(mesh);
        if (mesh.geometry && !disposedGeos.has(mesh.geometry)) {
          disposedGeos.add(mesh.geometry);
          mesh.geometry.dispose();
        }
        if (mesh.material && !disposedMats.has(mesh.material)) {
          disposedMats.add(mesh.material);
          mesh.material.dispose();
        }
      });
    };

    disposeGroup(this.particleMeshes);
    this.particleMeshes = [];

    disposeGroup(this.waterFilmMeshes);
    this.waterFilmMeshes = [];

    disposeGroup(this.fiberMeshes);
    this.fiberMeshes = [];

    if (this.voidMesh) {
      this.scene.remove(this.voidMesh);
      if (this.voidMesh.geometry && !disposedGeos.has(this.voidMesh.geometry)) {
        this.voidMesh.geometry.dispose();
      }
      if (this.voidMesh.material && !disposedMats.has(this.voidMesh.material)) {
        this.voidMesh.material.dispose();
      }
      this.voidMesh = null;
    }

    this.allMaterials = [];
  }

  /**
   * 消费 Packing3DBuffers 更新三维实例场景（支持不规则颗粒形态、多变体实例化、多组钢纤维与未填孔隙高亮）
   */
  updatePackingBuffers(buffers) {
    this.currentBuffers = buffers;
    this._clearMeshes();

    const {
      particleCount,
      positions,
      radii,
      materialIds,
      waterFilmRadii,
      rotations,
      aspectScales,
      shapeVariants,
      fibers,
      voids
    } = buffers;
    const activeMetaList = buffers.materialMeta || MATERIAL_META;
    const tierCount = activeMetaList.length;

    // 1. 按 (材料分档, 形态变体) 收集颗粒索引
    const tierVariantBuckets = Array.from({ length: tierCount }, () => [[], [], []]);
    for (let i = 0; i < particleCount; i++) {
      const tier = materialIds[i];
      if (tier >= 0 && tier < tierCount) {
        const vIdx = shapeVariants ? (shapeVariants[i] % 3) : 0;
        tierVariantBuckets[tier][vIdx].push(i);
      }
    }

    const dummy = new THREE.Object3D();

    // 2. 为每个材料分级及形态变体构建 InstancedMesh
    this.instanceMatrices = Array.from({ length: tierCount }, () => []);

    for (let t = 0; t < tierCount; t++) {
      const meta = activeMetaList[t];
      const buckets = tierVariantBuckets[t];
      const totalTierCount = buckets[0].length + buckets[1].length + buckets[2].length;
      if (totalTierCount === 0) continue;

      const pShape = meta.particleShape || getDefaultParticleShape(meta);
      const isSpherical = pShape.morphology === 'spherical' && (pShape.sphericity ?? 0.96) >= 0.92;
      const geoDetail = meta.rMean >= 2.4 ? 2 : meta.rMean >= 0.9 ? 1 : 0;

      // 差异化 PBR 物理材质设置
      const matConfig = {
        color: new THREE.Color(meta.color),
        roughness: pShape.morphology === 'porous' ? 0.90 : 0.64,
        metalness: 0.06,
        clippingPlanes: this.activeClippingPlanes,
        clipShadows: true
      };

      if (meta.category === 'aggregate' || meta.rMean >= 1.6) {
        if (pShape.morphology === 'crushed') {
          matConfig.roughness = 0.56;
          matConfig.metalness = 0.08;
        } else if (pShape.morphology === 'sub_rounded') {
          matConfig.roughness = 0.30;
          matConfig.metalness = 0.10;
        } else if (pShape.morphology === 'porous') {
          matConfig.roughness = 0.92;
          matConfig.metalness = 0.02;
        } else {
          matConfig.roughness = 0.38;
          matConfig.metalness = 0.12;
        }
      } else if (isSpherical || meta.key === 'silicaFume' || meta.rMean < 0.7) {
        matConfig.roughness = pShape.morphology === 'spherical' ? 0.32 : 0.85;
        matConfig.metalness = pShape.morphology === 'spherical' ? 0.14 : 0.18;
      }

      const pbrMat = new THREE.MeshStandardMaterial(matConfig);
      this._injectSolidClippingShader(pbrMat, false);

      const waterMat = new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.16,
        roughness: 0.12,
        metalness: 0.05,
        depthWrite: false,
        side: THREE.FrontSide,
        clippingPlanes: this.activeClippingPlanes
      });

      this.allMaterials.push(pbrMat, waterMat);

      for (let vIdx = 0; vIdx < 3; vIdx++) {
        const indices = buckets[vIdx];
        const count = indices.length;
        if (count === 0) continue;

        const variantGeo = this._createIrregularParticleGeometry(pShape, vIdx, geoDetail);

        const instMesh = new THREE.InstancedMesh(variantGeo, pbrMat, count);
        instMesh.castShadow = meta.rMean >= 1.5;
        instMesh.receiveShadow = true;

        const waterInstMesh = new THREE.InstancedMesh(variantGeo, waterMat, count);
        waterInstMesh.visible = this.waterFilmVisible && !this.highlightVoids;
        waterInstMesh.userData = { isWaterFilm: true, tierIdx: t, variantIdx: vIdx, indices };

        instMesh.userData = {
          materialKey: meta.key,
          tierIdx: t,
          variantIdx: vIdx,
          indices,
          waterFilmMesh: waterInstMesh
        };

        // 写入实例矩阵（含真实3D旋转与粒形三轴长宽比）
        for (let instIdx = 0; instIdx < count; instIdx++) {
          const pIdx = indices[instIdx];
          const px = positions[pIdx * 3];
          const py = positions[pIdx * 3 + 1];
          const pz = positions[pIdx * 3 + 2];
          const r = radii[pIdx];
          const rWater = waterFilmRadii[pIdx];

          const rx = rotations ? rotations[pIdx * 3] : 0;
          const ry = rotations ? rotations[pIdx * 3 + 1] : 0;
          const rz = rotations ? rotations[pIdx * 3 + 2] : 0;
          const sx = aspectScales ? aspectScales[pIdx * 3] : 1.0;
          const sy = aspectScales ? aspectScales[pIdx * 3 + 1] : 1.0;
          const sz = aspectScales ? aspectScales[pIdx * 3 + 2] : 1.0;

          dummy.position.set(px, py, pz);
          dummy.rotation.set(rx, ry, rz);
          dummy.scale.set(r * sx, r * sy, r * sz);
          dummy.updateMatrix();
          instMesh.setMatrixAt(instIdx, dummy.matrix);

          dummy.scale.set(rWater * sx, rWater * sy, rWater * sz);
          dummy.updateMatrix();
          waterInstMesh.setMatrixAt(instIdx, dummy.matrix);
        }

        instMesh.instanceMatrix.needsUpdate = true;
        waterInstMesh.instanceMatrix.needsUpdate = true;

        this.scene.add(instMesh);
        this.scene.add(waterInstMesh);

        this.particleMeshes.push(instMesh);
        this.waterFilmMeshes.push(waterInstMesh);
      }
    }

    // 3. 渲染钢纤维 (支持多组自定义平直/端钩/波浪钢纤维)
    if (fibers && Array.isArray(fibers.groups) && fibers.groups.length > 0) {
      for (const grp of fibers.groups) {
        if (grp && grp.count > 0) {
          this._buildFiberMesh(grp);
        }
      }
    } else if (fibers && fibers.count > 0) {
      this._buildFiberMesh(fibers);
    }

    // 4. 构建未填充孔隙网格 (默认隐藏，开启孔隙高亮时显现贴合颗粒间隙的不规则连通孔隙)
    if (voids && (voids.meshPositions?.length > 0 || voids.count > 0)) {
      this._buildVoidMesh(voids);
    }

    // 同步当前孔隙高亮 X 射线状态
    this.setVoidHighlight(this.highlightVoids);
  }

  /**
   * 构建未填充孔隙高亮网格 (优先使用 Dual Surface Nets 不规则负空间三角网格)
   */
  _buildVoidMesh(voids) {
    const voidMat = new THREE.MeshStandardMaterial({
      color: 0xf43f5e,
      emissive: 0xbe123c,
      emissiveIntensity: 0.45,
      transparent: true,
      opacity: 0.88,
      roughness: 0.30,
      metalness: 0.08,
      depthWrite: true,
      side: THREE.DoubleSide,
      clippingPlanes: this.activeClippingPlanes
    });
    this._injectSolidClippingShader(voidMat, false);
    this.allMaterials.push(voidMat);

    this._lastVoidExplodeRatio = 0;

    if (voids.meshPositions && voids.meshPositions.length > 0 && voids.meshIndices && voids.meshIndices.length > 0) {
      const voidGeo = new THREE.BufferGeometry();
      voidGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(voids.meshPositions), 3));
      if (voids.meshNormals && voids.meshNormals.length === voids.meshPositions.length) {
        voidGeo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(voids.meshNormals), 3));
      } else {
        voidGeo.computeVertexNormals();
      }
      voidGeo.setIndex(new THREE.BufferAttribute(new Uint32Array(voids.meshIndices), 1));
      voidGeo.userData = {
        basePositions: new Float32Array(voids.meshPositions),
        vertexPocketCenters: voids.vertexPocketCenters || null
      };

      this.voidMesh = new THREE.Mesh(voidGeo, voidMat);
      this.voidMesh.renderOrder = 1;
      this.voidMesh.userData = { isVoidMesh: true };
      this.voidMesh.visible = this.highlightVoids && this.currentAnimProgress >= 0.85;
      this.scene.add(this.voidMesh);
      return;
    }

    // 回退分支：旧版离散体素实例化渲染
    const { count, positions, radii } = voids;
    if (!count || count <= 0) return;
    const voidGeo = new THREE.IcosahedronGeometry(1, 1);
    this.voidMesh = new THREE.InstancedMesh(voidGeo, voidMat, count);
    this.voidMesh.userData = { isVoidMesh: true };

    const dummy = new THREE.Object3D();
    for (let v = 0; v < count; v++) {
      const r = radii[v];
      dummy.position.set(positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]);
      dummy.scale.set(r, r, r);
      dummy.updateMatrix();
      this.voidMesh.setMatrixAt(v, dummy.matrix);
    }
    this.voidMesh.instanceMatrix.needsUpdate = true;
    this.voidMesh.visible = this.highlightVoids && this.currentAnimProgress >= 0.85;
    this.scene.add(this.voidMesh);
  }

  /**
   * 切换未填充孔隙高亮模式 (X 射线透视颗粒骨架 + 突出显示紧密堆积剩余不规则孔隙)
   */
  setVoidHighlight(enabled) {
    this.highlightVoids = Boolean(enabled);

    if (this.voidMesh) {
      this.voidMesh.visible = this.highlightVoids && this.currentAnimProgress >= 0.85;
    }

    for (const mesh of this.particleMeshes) {
      const mat = mesh.material;
      if (!mat) continue;
      if (this.highlightVoids) {
        mat.transparent = true;
        mat.opacity = 0.08;
        mat.depthWrite = false;
        mesh.renderOrder = 2;
      } else {
        mat.transparent = false;
        mat.opacity = 1.0;
        mat.depthWrite = true;
        mesh.renderOrder = 0;
      }
      mat.needsUpdate = true;
    }

    for (const wMesh of this.waterFilmMeshes) {
      wMesh.visible = !this.highlightVoids && this.waterFilmVisible !== false;
      if (wMesh.material) {
        wMesh.material.opacity = 0.16;
        wMesh.material.needsUpdate = true;
      }
    }

    for (const fMesh of this.fiberMeshes) {
      if (fMesh.material) {
        fMesh.material.transparent = this.highlightVoids;
        fMesh.material.opacity = this.highlightVoids ? 0.28 : 1.0;
        fMesh.material.depthWrite = !this.highlightVoids;
        fMesh.material.needsUpdate = true;
      }
    }
  }

  /**
   * 构建钢纤维几何体与材质
   */
  _buildFiberMesh(fiberGroup) {
    const { count, matrices, shapeType, length, diameter, color } = fiberGroup;
    const r = diameter / 2;
    const halfL = length / 2;

    let fiberGeo = null;

    if (shapeType === 'hooked') {
      const hookLen = length * 0.14;
      const straightHalf = halfL - hookLen * 0.707;
      const points = [
        new THREE.Vector3(-straightHalf - hookLen * 0.707, -hookLen * 0.707, 0),
        new THREE.Vector3(-straightHalf, 0, 0),
        new THREE.Vector3(straightHalf, 0, 0),
        new THREE.Vector3(straightHalf + hookLen * 0.707, hookLen * 0.707, 0)
      ];
      const curve = new THREE.CatmullRomCurve3(points);
      fiberGeo = new THREE.TubeGeometry(curve, 16, r, 8, true);
    } else if (shapeType === 'wavy') {
      const points = [];
      const segs = 20;
      for (let s = 0; s <= segs; s++) {
        const t = (s / segs) * 2 - 1;
        const x = t * halfL;
        const y = Math.sin(t * Math.PI * 3) * (diameter * 1.5);
        points.push(new THREE.Vector3(x, y, 0));
      }
      const curve = new THREE.CatmullRomCurve3(points);
      fiberGeo = new THREE.TubeGeometry(curve, 20, r, 8, true);
    } else {
      // 标准平直型：带端盖实心圆柱体
      fiberGeo = new THREE.CylinderGeometry(r, r, length, 10, 1, false);
      fiberGeo.rotateZ(Math.PI / 2); // 沿 X 轴对齐
    }

    const fiberMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(color || 0xe2e8f0),
      metalness: 0.94,
      roughness: 0.22,
      clippingPlanes: this.activeClippingPlanes,
      clipShadows: true
    });
    // 钢纤维同样注入实心截面着色器
    this._injectSolidClippingShader(fiberMat, true);

    this.allMaterials.push(fiberMat);

    const mesh = new THREE.InstancedMesh(fiberGeo, fiberMat, count);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData = { isFiber: true, group: fiberGroup };

    const mat4 = new THREE.Matrix4();
    for (let f = 0; f < count; f++) {
      const offset = f * 16;
      mat4.fromArray(matrices, offset);
      mesh.setMatrixAt(f, mat4);
    }

    mesh.instanceMatrix.needsUpdate = true;
    this.fiberMeshes.push(mesh);
    this.scene.add(mesh);
  }

  /**
   * 应用三轴剖切深度 (X, Y, Z 取值 0~100%)
   */
  updateClipping(enabled, clipX = 100, clipY = 100, clipZ = 100) {
    if (!enabled) {
      this.activeClippingPlanes = [];
    } else {
      // 容器范围: [-50, 50]
      // 0% -> -50, 100% -> 50
      const planeX = -50 + (clipX / 100) * 100;
      const planeY = -50 + (clipY / 100) * 100;
      const planeZ = -50 + (clipZ / 100) * 100;

      this.clippingPlanes.x.constant = planeX;
      this.clippingPlanes.y.constant = planeY;
      this.clippingPlanes.z.constant = planeZ;

      const active = [];
      if (clipX < 99.5) active.push(this.clippingPlanes.x);
      if (clipY < 99.5) active.push(this.clippingPlanes.y);
      if (clipZ < 99.5) active.push(this.clippingPlanes.z);
      this.activeClippingPlanes = active;
    }

    // 更新材质剖切面引用
    for (const mat of this.allMaterials) {
      mat.clippingPlanes = this.activeClippingPlanes;
      mat.needsUpdate = true;
    }
  }

  /**
   * 独立控制某材料类别显隐
   */
  setMaterialVisibility(materialKey, isVisible) {
    // 固相颗粒
    for (const mesh of this.particleMeshes) {
      if (mesh.userData.materialKey === materialKey) {
        mesh.visible = isVisible;
      }
    }
    // 水膜层
    if (materialKey === 'waterFilm') {
      this.waterFilmVisible = Boolean(isVisible);
      for (const wMesh of this.waterFilmMeshes) {
        wMesh.visible = this.waterFilmVisible && !this.highlightVoids;
      }
    }
    // 钢纤维
    if (materialKey === 'fiber') {
      for (const fMesh of this.fiberMeshes) {
        fMesh.visible = isVisible;
      }
    }
  }

  /**
   * 爆炸视图位移 (0.0 ~ 1.0)
   */
  updateExplodedView(ratio) {
    this.currentExplodedRatio = Math.max(0, Math.min(1, ratio));
    this._applyInstanceTransforms();
  }

  /**
   * 平滑插值动画：松散悬浮 (progress=0.0) -> 最紧密堆积 (progress=1.0)
   */
  updatePackingAnimationProgress(progress) {
    this.currentAnimProgress = Math.max(0, Math.min(1, progress));
    this._applyInstanceTransforms();
  }

  /**
   * 统一合成振捣收敛动画进度与分层爆炸视图变换（同时驱动固相颗粒、水膜与钢纤维）
   */
  _applyInstanceTransforms() {
    if (!this.currentBuffers) return;
    const { positions, dispersedPositions, radii, waterFilmRadii, rotations, aspectScales } = this.currentBuffers;
    const dummy = new THREE.Object3D();

    const t = this.currentAnimProgress;
    const smoothT = t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t;
    const vibrationAmp = (1 - t) * Math.sin(t * Math.PI * 14) * 0.8;
    const explodeRatio = this.currentExplodedRatio;

    for (const mesh of this.particleMeshes) {
      const { tierIdx, indices, waterFilmMesh } = mesh.userData;
      const wMesh = waterFilmMesh || this.waterFilmMeshes.find(m => m.userData.tierIdx === tierIdx);
      const tierOffsetFactor = 1.0 + tierIdx * 0.35;

      for (let instIdx = 0; instIdx < indices.length; instIdx++) {
        const pIdx = indices[instIdx];
        const i3 = pIdx * 3;

        const pX = positions[i3];
        const pY = positions[i3 + 1];
        const pZ = positions[i3 + 2];

        const dX = dispersedPositions[i3];
        const dY = dispersedPositions[i3 + 1];
        const dZ = dispersedPositions[i3 + 2];

        let curX = dX + (pX - dX) * smoothT + vibrationAmp;
        let curY = dY + (pY - dY) * smoothT;
        let curZ = dZ + (pZ - dZ) * smoothT + vibrationAmp;

        if (explodeRatio > 0.0001) {
          const dist = Math.sqrt(curX * curX + curY * curY + curZ * curZ) || 1;
          curX += (curX / dist) * explodeRatio * 45 * tierOffsetFactor;
          curY += (curY / dist) * explodeRatio * 45 * tierOffsetFactor;
          curZ += (curZ / dist) * explodeRatio * 45 * tierOffsetFactor;
        }

        const r = radii[pIdx];
        const rWater = waterFilmRadii[pIdx];
        const rx = rotations ? rotations[i3] : 0;
        const ry = rotations ? rotations[i3 + 1] : 0;
        const rz = rotations ? rotations[i3 + 2] : 0;
        const sx = aspectScales ? aspectScales[i3] : 1.0;
        const sy = aspectScales ? aspectScales[i3 + 1] : 1.0;
        const sz = aspectScales ? aspectScales[i3 + 2] : 1.0;

        dummy.position.set(curX, curY, curZ);
        dummy.rotation.set(rx, ry, rz);
        dummy.scale.set(r * sx, r * sy, r * sz);
        dummy.updateMatrix();
        mesh.setMatrixAt(instIdx, dummy.matrix);

        if (wMesh) {
          dummy.scale.set(rWater * sx, rWater * sy, rWater * sz);
          dummy.updateMatrix();
          wMesh.setMatrixAt(instIdx, dummy.matrix);
        }
      }

      mesh.instanceMatrix.needsUpdate = true;
      if (wMesh) wMesh.instanceMatrix.needsUpdate = true;
    }

    // 同步更新所有钢纤维组在振捣动画与爆炸视图下的空间位姿
    if (this.fiberMeshes.length > 0) {
      const mat4 = new THREE.Matrix4();
      for (const fMesh of this.fiberMeshes) {
        const grp = fMesh.userData?.group;
        if (!grp || grp.count <= 0) continue;
        const { count, matrices } = grp;
        for (let f = 0; f < count; f++) {
          const offset = f * 16;
          mat4.fromArray(matrices, offset);
          const fx = matrices[offset + 12];
          const fy = matrices[offset + 13];
          const fz = matrices[offset + 14];

          const dispFx = fx * 1.45;
          const dispFy = fy * 1.3 + 42;
          const dispFz = fz * 1.45;

          let curFx = dispFx + (fx - dispFx) * smoothT + vibrationAmp;
          let curFy = dispFy + (fy - dispFy) * smoothT;
          let curFz = dispFz + (fz - dispFz) * smoothT + vibrationAmp;

          if (explodeRatio > 0.0001) {
            const dist = Math.sqrt(curFx * curFx + curFy * curFy + curFz * curFz) || 1;
            curFx += (curFx / dist) * explodeRatio * 55;
            curFy += (curFy / dist) * explodeRatio * 55;
            curFz += (curFz / dist) * explodeRatio * 55;
          }

          mat4.elements[12] = curFx;
          mat4.elements[13] = curFy;
          mat4.elements[14] = curFz;
          fMesh.setMatrixAt(f, mat4);
        }
        fMesh.instanceMatrix.needsUpdate = true;
      }
    }

    // 同步更新未填充孔隙在振捣收敛动画与爆炸视图下的显隐与位姿
    if (this.voidMesh && this.currentBuffers?.voids) {
      const voids = this.currentBuffers.voids;
      this.voidMesh.visible = this.highlightVoids && t >= 0.85;
      if (this.voidMesh.visible) {
        if (!this.voidMesh.isInstancedMesh) {
          if (Math.abs(explodeRatio - this._lastVoidExplodeRatio) > 0.0001) {
            const posAttr = this.voidMesh.geometry.getAttribute('position');
            const basePositions = this.voidMesh.geometry.userData?.basePositions;
            const pocketCenters = this.voidMesh.geometry.userData?.vertexPocketCenters;
            if (posAttr && basePositions) {
              const arr = posAttr.array;
              if (explodeRatio <= 0.0001 || !pocketCenters) {
                arr.set(basePositions);
              } else {
                const shiftScale = explodeRatio * 30;
                for (let v = 0; v < posAttr.count; v++) {
                  const v3 = v * 3;
                  const cx = pocketCenters[v3];
                  const cy = pocketCenters[v3 + 1];
                  const cz = pocketCenters[v3 + 2];
                  const dist = Math.sqrt(cx * cx + cy * cy + cz * cz) || 1;
                  const factor = shiftScale / dist;
                  arr[v3] = basePositions[v3] + cx * factor;
                  arr[v3 + 1] = basePositions[v3 + 1] + cy * factor;
                  arr[v3 + 2] = basePositions[v3 + 2] + cz * factor;
                }
              }
              posAttr.needsUpdate = true;
            }
            this._lastVoidExplodeRatio = explodeRatio;
          }
        } else {
          for (let v = 0; v < voids.count; v++) {
            let vx = voids.positions[v * 3];
            let vy = voids.positions[v * 3 + 1];
            let vz = voids.positions[v * 3 + 2];
            if (explodeRatio > 0.0001) {
              const dist = Math.sqrt(vx * vx + vy * vy + vz * vz) || 1;
              vx += (vx / dist) * explodeRatio * 30;
              vy += (vy / dist) * explodeRatio * 30;
              vz += (vz / dist) * explodeRatio * 30;
            }
            const r = voids.radii[v];
            dummy.position.set(vx, vy, vz);
            dummy.scale.set(r, r, r);
            dummy.updateMatrix();
            this.voidMesh.setMatrixAt(v, dummy.matrix);
          }
          this.voidMesh.instanceMatrix.needsUpdate = true;
        }
      }
    }
  }
}
