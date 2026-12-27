# TERRA · 交互式地球

[![Deploy GitHub Pages](https://github.com/Rui-ZC/terra/actions/workflows/pages.yml/badge.svg)](https://github.com/Rui-ZC/terra/actions/workflows/pages.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](./LICENSE)

**在线演示：<https://rui-zc.github.io/terra/>**

一个可以「用手转动」的 3D 地球。基于 Three.js 与 MediaPipe HandLandmarker 构建，地球底图、手势模型、WASM 与运行时均从本站加载，不依赖外部 CDN；只有选中城市时，才会按需向 Esri World Imagery 请求一张该城市的高清卫星影像，离线或请求失败时自动回退到本地全球底图。

## 演示截图

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/desktop-intro.webp" alt="桌面端开场界面"></td>
    <td width="50%"><img src="docs/screenshots/desktop-closeup.webp" alt="桌面端近景地表"></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/desktop-city.webp" alt="桌面端城市聚焦"></td>
    <td width="50%"><img src="docs/screenshots/desktop-city-closeup.webp" alt="桌面端城市近景"></td>
  </tr>
</table>

<p align="center">
  <img src="docs/screenshots/mobile-intro.webp" alt="移动端开场" width="200">
  &nbsp;
  <img src="docs/screenshots/mobile-closeup.webp" alt="移动端近景" width="200">
  &nbsp;
  <img src="docs/screenshots/mobile-city.webp" alt="移动端城市聚焦" width="200">
</p>

## 特性

- 自定义地球 shader：昼夜贴图过渡、夜景城市灯光、海面高光、法线扰动、Fresnel 大气边缘
- 高分辨率地表：日间 / 夜间 8K、云层 4K 贴图（WebP），可一路放大到贴近地表观看细节
- 城市级高清卫星影像：选中 12 座城市之一后，按需加载以该城市为中心、约 444 × 444 km 的 2048×2048 卫星影像并贴合球面显示；加载中、失败、离线、数据节省模式或 `?nocity` 时回退到本地全球底图
- 更近的城市近景：在线影像可用时城市聚焦视距约 1.10（移动端 1.16）个地球半径，可继续拉近到 1.035；未选城市或影像回退时轨道下限为 1.9，避免放大 8K 底图发糊
- 独立云层、星空、轨道环、城市光点与 UnrealBloom 辉光
- 摄像头手势：张掌旋转、双手缩放、捏合选择/拖动、握拳暂停
- 鼠标 / 触屏回退：拖拽旋转、滚轮或双指缩放、点击城市
- 12 座城市热点，选中后平滑聚焦并显示当地时间与信息卡
- 中文界面，桌面端与移动端响应式布局
- 性能优化：WebGL 像素预算、自适应动态分辨率、摄像头检测限频、无 `backdrop-filter` 的玻璃质感分层

## 快速开始

### 在线演示

直接打开 <https://rui-zc.github.io/terra/>。站点由 GitHub Actions 自动发布到 GitHub Pages，HTTPS 下可直接使用摄像头手势。

### 本地预览

项目是纯静态站点，无需构建或安装依赖。在项目目录启动任意静态文件服务器即可，例如：

```bash
python -m http.server 8123
```

然后访问 `http://127.0.0.1:8123/`。

> 浏览器不允许 `file://` 页面加载 ES Module、WASM 与摄像头；摄像头只在 `localhost` / `127.0.0.1` 或 HTTPS 页面可用。

## 手势操作

点击「开启手势控制」并允许摄像头权限。将手掌放在画面中，保持光线充足、手部完整可见。

| 手势 | 操作 |
| --- | --- |
| 张开手掌 | 手掌左右上下移动，地球跟随旋转 |
| 双手张开并靠近 / 拉开 | 双手间距变化，缩放地球 |
| 拇指与食指捏合 | 移动捏合光标选择城市；捏住拖动可旋转；松开进入选中城市 |
| 握拳 | 冻结当前视角；张开手掌继续 |

摄像头预览中会绘制 21 点手部骨架。未检测到手时显示「寻找手掌」，检测到后显示「手掌已锁定」。

### 鼠标与触屏

- 拖拽：旋转地球（贴近地表时旋转幅度自动放缓，方便细看）
- 滚轮 / 双指捏合：缩放；相对地表高度缩放，越近越慢、越容易停住。未选城市时最近到 1.9 个地球半径；选中城市且在线影像可用时可继续拉近到 1.035
- 点击城市光点：聚焦城市并在线加载该城市的高清卫星影像；聚焦后仍可继续用滚轮 / 双指贴近查看
- 从城市近景直接拖拽：退出聚焦并保留当前缩放，但离开城市后不再叠加城市影像，视距会回退到不低于 1.9 的清晰全球底图，不会弹回默认远景
- 双击、`Esc` 或信息卡上的「回到自由视角」：退出聚焦并回到默认视角
- 右上角 `?`：打开手势指南

> 放大到近景后，城市的辉光会随距离缩小，地球的环境自转也会逐渐停下，避免画面一直漂移。

## 城市高清卫星影像

选中城市后，页面会以该城市为中心向 Esri World Imagery 请求一张卫星影像，并通过地球 shader 叠加在对应经纬度范围内：

- **范围与规格**：纬度跨度 ±2°，经度跨度按 `2° / max(cos(lat), 0.2)` 补偿，使覆盖范围在所选城市约为 444 × 444 km；输出 2048×2048 JPEG（`quality=85`），单张约 1–1.5 MB。
- **按需加载**：只请求当前选中且未缓存的图片，不预取其它城市。解码后最多在内存中保留 2 张纹理（LRU 淘汰并释放），不写入本地存储；切城时先淡出旧图再淡入新图。
- **超时与降级**：单次请求 20 秒超时。离线（`navigator.onLine === false`）、请求或解码失败、浏览器数据节省模式或 URL 带 `?nocity` 时不会加载影像，信息卡显示当前状态，页面回退到本地全球底图并把最近视距钳回 1.9。
- **署名**：城市影像加载完成后，信息卡内显示服务元数据给出的署名 `Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community`。
- **重试**：同一城市加载失败后，可点信息卡关闭（或按 `Esc`）退出聚焦，再点击城市标记重试。

影像来源、服务条款与在线依赖见[本地资源](#本地资源)与[隐私说明](#隐私说明)。

## 性能设计

- **WebGL 像素预算**：3D 画布按像素总量限幅（桌面约 225 万像素，移动端约 135 万像素），高 DPR 屏幕与超大视口下只降低画布分辨率，界面文字与图标仍保持原生清晰度。
- **自适应动态分辨率**：帧时间持续偏高时按 0.88× / 0.8× 逐级降低渲染分辨率（下限 0.62×），恢复余量后再缓慢回升；带冷却与滞回，避免来回抖动。
- **分层玻璃替代实时模糊**：去掉全部 `backdrop-filter` 与颗粒层的 `mix-blend-mode`，面板改用预乘半透明渐变，扫描线改为 `transform` 动画。
- **DOM 写入去重**：城市标记、手势光标改为 `translate3d` 并缓存上次位置 / 透明度 / 文本，只在变化时写入。
- **摄像头**：采集约束降至 640×480@24fps；MediaPipe 检测按有无手掌分频（无手约 90ms / 有手约 36ms），CPU 回退时按上次推理耗时自动降频；骨架绘制去掉 `shadowBlur` 并合并路径；页面隐藏时暂停检测。

## 隐私说明

摄像头画面只在当前浏览器内用于手势推理，不会上传、录制或保存。MediaPipe 模型与 WASM 均从本站目录加载。

不选城市时页面不会向任何第三方发起请求。选中城市后，浏览器会直接向 `server.arcgisonline.com` 请求该城市范围的一张卫星影像，因此 Esri 会收到所选城市对应的经纬度范围、IP 地址与浏览器常规请求头等网络信息；请求使用 `credentials: 'omit'` 与 `referrerPolicy: 'no-referrer'`，不携带本站凭据或来源页面地址。如不希望产生该请求，可开启浏览器数据节省模式、在地址后添加 `?nocity`，或自行修改 `js/app.js` 顶部的城市影像配置。

## 目录结构

```text
terra/
├─ index.html
├─ styles.css
├─ js/
│  ├─ app.js                    # Three.js 场景、地球 shader、城市与在线城市影像、交互
│  ├─ hands.js                  # MediaPipe 初始化、手势分类、骨架绘制
│  └─ vendor/                   # Three.js r160、后处理、MediaPipe 运行时
├─ assets/
│  ├─ models/
│  │  └─ hand_landmarker.task   # 本地手势模型
│  └─ textures/                 # 地球昼夜、云层、法线、高光贴图（WebP + 2K 回退）
├─ docs/screenshots/            # README 演示截图（WebP）
├─ .github/workflows/pages.yml  # 推送到 main 自动部署 GitHub Pages
├─ .gitignore
├─ LICENSE                      # MIT
└─ README.md                    # 使用说明（本文件）
```

## 自动部署（GitHub Pages）

- 仓库：<https://github.com/Rui-ZC/terra>
- 工作流：`.github/workflows/pages.yml`。每次推送到 `main`（或手动触发 `workflow_dispatch`）时，先把站点运行文件（`index.html`、`styles.css`、`js/`、`assets/`）复制到临时 `_site/` 目录，再用官方 Pages Actions 只发布该目录；仓库文档与说明文件不会出现在演示站点中。
- Pages 的 Source 设为 **GitHub Actions**，无需额外构建步骤；`index.html` 使用相对路径，部署在 `/terra/` 子路径下可正常运行。
- 部署记录：<https://github.com/Rui-ZC/terra/actions/workflows/pages.yml>

## 本地资源

- Three.js r160（MIT License）
- MediaPipe Tasks Vision 与 `hand_landmarker.task`（Apache-2.0 License）
- 地球日间、夜间与云层贴图来自 [Solar System Scope](https://www.solarsystemscope.com/textures/)（CC BY 4.0），原始数据源自 NASA Blue Marble / Earth at Night；本地转换为 WebP 并提供 8K 日间 / 夜间、4K 云层与 2K 回退组
- 法线、高光贴图沿用原 NASA Blue Marble 衍生素材

各贴图文件与用途（`js/app.js` 的 `maps`）：

```text
earth_day_8192.webp      8192×4096  日间 8K（高分辨率模式，约 2.55 MiB）
earth_night_8192.webp    8192×4096  夜间灯光 8K（约 1.13 MiB）
earth_clouds_4096.webp   4096×2048  云层覆盖度 4K（灰度，约 2.38 MiB）
earth_day_2048.jpg       2048×1024  日间 2K 回退
earth_night_2048.png     2048×1024  夜间 2K 回退
earth_clouds_2048.jpg    2048×1024  云层 2K 回退（灰度）
earth_normal_2048.jpg    2048×1024  法线贴图
earth_specular_2048.jpg  2048×1024  海面高光掩膜
```

默认在支持 8192px 贴图的设备（含手机）上加载高分辨率组：日 / 夜 8K + 云 4K 三张共约 6.06 MiB，加上始终加载的法线 / 高光，全套约 6.6 MiB。`?lod2k` 或浏览器开启数据节省模式时改用约 2.50 MiB 的 2K 组合。如需替换地球贴图，保持 `js/app.js` 中 `maps` 的文件名与色彩空间约定一致即可。

以上静态资源全部随站点分发、本地加载。**城市卫星影像不在仓库或站点包内**，只在选中城市时按需在线获取（见[城市高清卫星影像](#城市高清卫星影像)）：

- 服务：Esri World Imagery，通过 ArcGIS REST `export` 接口按经纬度范围获取单张 JPEG：`https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/export?bbox=…&bboxSR=4326&imageSR=4326&size=2048,2048&format=jpg&f=image&quality=85`
- 署名：`Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community`
- 版权与使用条款：影像版权归 Esri、Vantor、Earthstar Geographics 及 GIS User Community 等数据提供方所有，**不适用本项目的 MIT 许可**。本项目仅在线引用该服务并显示署名；公开或商业部署前请阅读并遵守 Esri World Imagery 的服务条款与署名要求（包括是否需要自有 ArcGIS 账号或密钥）。如服务不可用或条款不适用，可替换 `js/app.js` 顶部的 `CITY_IMAGERY_SERVICE` 或关闭城市影像功能。

> 在线影像依赖 `server.arcgisonline.com` 可访问；网络受限时可正常使用其余功能，或附加 `?nocity` 明确禁用该请求。

## 浏览器建议

推荐使用最新版 Chrome 或 Edge，并开启硬件加速。Firefox / Safari 也可运行，但 MediaPipe WASM 与 WebGL 性能可能因设备而异。

首次打开会加载约 6.6 MiB 的本地地球贴图（WebP 高分辨率组）；每次选中未缓存的在线城市会额外下载一张约 1–1.5 MB 的卫星影像（内存中最多保留 2 张，刷新页面后重新请求）。点击「开启手势控制」后才会加载约 7.8 MB 的手势模型与约 15 MB 的 MediaPipe WASM，之后会使用浏览器缓存。开启数据节省模式，或按需附加 `?lod2k`（2K 底图）、`?nocity`（禁用城市影像）可减少流量。

## 调试

开发时在地址后添加查询参数：

```text
http://127.0.0.1:8123/?debug=1                 # 暴露 window.__terra（含 quality、tracker、zoomBounds、cityImagery 等）
http://127.0.0.1:8123/?debug=1&lod2k           # 强制使用 2K 低分辨率贴图组
http://127.0.0.1:8123/?debug=1&nocity         # 禁用在线城市影像，验证本地底图回退
http://127.0.0.1:8123/?debug=1&nodrs           # 关闭自适应动态分辨率
http://127.0.0.1:8123/?debug=1&budget=1200000  # 自定义 WebGL 画布像素预算
http://127.0.0.1:8123/?debug=1&mp=cpu          # 强制 MediaPipe 使用 CPU delegate
```

`?nocity` 不依赖 `?debug`，可直接加在演示地址后。`window.__terra` 还提供 `selectCity('北京')`、`clearCity()`、`rotate(dx, dy)`、`gesture(frame)`、`setScale(0.8)`、`cityPatch(city)`（查看某城市的 bbox 与请求 URL）以及 `cityImagery`（请求、缓存与混合状态）等调试入口。摄像头分频参数可用 `cadence`、`search`、`camw`、`camh` 覆盖，用于对比实验。

## 许可证

- 本项目原创代码与文档采用 [MIT License](./LICENSE) © 2026 Rui-ZC
- 第三方组件与素材遵循各自许可：
  - Three.js r160 及 addons：MIT License
  - MediaPipe Tasks Vision 与 `hand_landmarker.task`：Apache-2.0 License
  - 地球日间、夜间、云层贴图：Solar System Scope（CC BY 4.0），原始数据源自 NASA Blue Marble / Earth at Night
  - 城市卫星影像：Esri World Imagery（ArcGIS REST `World_Imagery/MapServer/export`），不随本项目分发；版权归 Esri、Vantor、Earthstar Geographics 及 GIS User Community 等数据提供方，使用须遵守 Esri 的服务条款与署名要求
