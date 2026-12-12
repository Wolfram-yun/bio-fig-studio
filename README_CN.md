# BioFig Studio — 科研机制图原生排版工作台

> **面向顶刊科研机制图（SVG）的零端口原生桌面排版工作台，打通「代码建图 → 可视化精修 → AI 批注协同 → 一键重渲染」全链路。**

[English README](README.md) · [MIT 开源协议](LICENSE)

![BioFig Studio 亮色工作台预览](docs/screenshots/workbench_light.png)

---

## 核心特性

做 *Nature* / *Cell* / *Science* 级别的多面板科研机制图时，纯代码调坐标像「盲人摸象」，而纯手绘又很难复现、难批量改比例。**BioFig Studio** 把「代码可控」和「鼠标所见即所得」结合起来：

- **零端口原生桌面架构**：基于 `pywebview`（Windows Edge WebView2）直接以 `file:///` 加载界面，通过原生 IPC（`js_api`）通信——**不开本地 HTTP 服务器、不占端口、不受代理软件干扰**；内置 Win32 Mutex 单实例检测与零端口 `runtime/inbox/` 跨进程唤起。
- **科研矢量排版工作台**：支持细胞拖拽/等比缩放（`tight_body` 真实胞体锁定）/旋转/翻转、多行文字标签编辑、曲线燕尾箭头调整、7 层 Illustrator 标准图层显隐，以及细胞母版抽屉拖拽插入。
- **内置科研制图质检（Scientific QA）**：提供期刊尺寸预设（如 *Nature* 单/双栏）、最小字号检测、证据强度线型核验（实线 = 已证实，虚线 = 推测/待验证）、箭头端点净距与 `1.65 pt` 统一描边契约检查。
- **0-Token 人机批注协同（Agent Handoff）**：在画布任意位置打编号批注钉，发布 `.biofig/handoff.json` 与 `HANDOFF.md`；AI 编程助手通过 `engine/biofig_handoff.py read <fig_dir>` 以 `<=30` 行紧凑摘要读取全部改动与批注，并用 5 阶段状态（`received` / `working` / `needs_info` / `done` / `rejected`）回写，工作台自动轮询热更新。
- **工程级数据安全**：原子写入、基于 `sha256` 的外部改动冲突拦截、`*final*` 定稿文件只读保护、重渲染前自动历史快照（保留最近 10 轮）并在脚本报错时自动回滚原 SVG、以及内联 SVG 恶意脚本/事件清洗。
- **零构建模块化前端**：13 个纯原生 JS 模块位于 `engine/tweaker_assets/modules/`，运行 `python engine/build_workbench.py --sync-bundle` 即可零 `npm` 合并打包。

<details>
<summary><strong>暗色主题预览</strong></summary>

![BioFig Studio 暗色工作台预览](docs/screenshots/workbench_dark.png)

</details>

---

## 快速开始

### 环境要求

- **操作系统**：原生桌面端需 Windows 10/11（自带 Edge WebView2）；离线 HTML 工作台生成器（`engine/build_workbench.py`）与 SVG 建图套件（`engine/svg_assembler_kit.py`）支持 Windows / macOS / Linux 跨平台运行。
- **Python**：3.10 及以上

### 安装与启动

```bash
git clone https://github.com/Wolfram-yun/bio-fig-studio.git
cd bio-fig-studio
pip install -r requirements.txt
```

```bash
# 打开项目总览 Hub（自动载入内置 Demo 机制图与 3 枚示例细胞母版）
python biofig_studio.py

# 直接进入内置合成 Demo 机制图工作台
python biofig_studio.py --project examples/demo_signaling_panel

# Windows 无黑框静默启动
pythonw launch_studio.pyw
```

> 首次启动默认扫描 `examples/` 并载入 `examples/demo_cells/` 中的 3 枚合成几何细胞母版。接入你自己的课题目录与细胞母版库时，可在 Hub 界面直接配置，或复制 `studio_config.example.json` 为 `studio_config.json`（已加入 `.gitignore`，不会误提交）。

---

## 常用命令

### 1. 生成单文件离线 HTML 工作台（无需安装桌面端）

```bash
python engine/build_workbench.py \
  --svg examples/demo_signaling_panel/demo_signaling.svg \
  --config examples/demo_signaling_panel/demo_signaling_layout_config.json \
  --master-dir examples/demo_cells \
  --output demo_offline_workbench.html
```

### 2. AI 助手协同命令行（0-Token 读/写批注）

```bash
# 读取当前图的改动与批注摘要（严格 <=30 行）
python engine/biofig_handoff.py read examples/demo_signaling_panel

# 回写某条批注的处理状态
python engine/biofig_handoff.py reply examples/demo_signaling_panel \
  --uid a1_7f2c --status done --changed sentinel_01

# 从命令行直接唤起 BioFig Studio 打开指定图目录
python engine/biofig_handoff.py open examples/demo_signaling_panel
```

### 3. 运行全量回归测试

```bash
pytest
# 或逐个运行
python tests/test_v22_phase1.py
python tests/test_v22_phase2.py
python tests/test_v22_phase3_4.py
python tests/test_v22_phase5.py
python tests/test_v22_phase6.py
python tests/test_v22_phase7.py
```

---

## 相关仓库

- [biomed-figure-skills](https://github.com/Wolfram-yun/biomed-figure-skills) — 配套科研机制图设计、矢量化与 Illustrator 母版构建技能库。

## 开源协议

本项目基于 [MIT License](LICENSE) 开源。
