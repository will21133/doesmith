# DOEsmith：试验设计与响应面分析

用尽量少的试验找到最佳条件。写下哪些因素可以变，按它列的表做试验，填上结果，就能看到哪些因素重要、最优点在哪里。免费，打开网页就能用，也有 Mac、Windows 和 Linux 版。

[**在线使用**](https://will21133.github.io/doesmith/online/?lang=zh) · [**下载**](https://github.com/will21133/doesmith/releases/latest) · [数字是怎么核对的](https://will21133.github.io/zh/checks/) · [English](../README.md)

![三个因素、17 次的 Box-Behnken 设计、方差分析、响应曲面和最佳条件](images/demo-zh.gif)

动图里的例子是 3D 打印件：喷嘴温度、层高、打印速度三个因素，17 次试验，找出既结实又不用打印一整天的设置。化学反应、配方、机器参数，都是同样的步骤。

支持 Box-Behnken、中心复合、多因素筛选、正交表（L4 到 L27，带极差分析），以及含分类因素的 D-最优设计。做这件事最常用的是 Design-Expert，功能更多，但要付费。

## 该选哪种设计

| 问题 | 因素数 | 常用选择 |
|---|---|---|
| 很多因素里哪些重要？ | 4–11 | 部分析因；试验次数很紧张时用 Plackett–Burman |
| 最佳条件是什么？ | 2 | 中心复合，13 次 |
| | 3 | Box–Behnken，17 次 |
| | 4–5 | Box–Behnken 或面心中心复合 |
| 三到五个水平里哪个好？ | 3–13 | 正交表 |

因素多的时候先筛选，再优化最重要的两到四个。

## 容易骗到自己的三件事

- **R² 很高，但失拟显著**：模型漏掉了什么，先看残差。
- **最优点落在范围边上**：真正的最优多半在外面，移动范围再做一轮。
- **不做验证试验**：没有实际做出来之前，预测只是计算。点一下就能加上验证试验，并和预测区间对照。

软件会提醒，但判断还是你的。

## 和 R 对照过

平方和、F 值、p 值、失拟检验、系数、预测区间等，和 R（`lm`、`drop1`、`rsm`）一致到 7 位有效数字，也包含教材例题。用的是偏平方和，和 Design-Expert 默认相同，但还没有直接和它对过数。

**暂时做不了**：混料设计、裂区设计。打不开 `.dxpx`，请先导出成表格。

## 安装

在[下载页](https://github.com/will21133/doesmith/releases/latest)选文件：M 系列芯片的 Mac 用 `arm64.dmg`，Intel 的 Mac 用 `x86_64.dmg`，Windows 10 / 11 用 `x64-setup.exe`。Linux 有 `.deb`（Ubuntu 22.04 或更新）和 `.AppImage`。

第一次打开时系统会警告，因为我没有买开发者证书。Mac 请到“系统设置 → 隐私与安全性”点“仍要打开”；Windows 点“更多信息 → 仍要运行”。安装包由 [GitHub Actions](https://github.com/will21133/doesmith/actions) 用这里的代码公开构建。不用联网，不用注册。只有在你让它检查新版本时才会联网，向 GitHub 问一下版本号，别的什么都不发。

## 配合 AI 助手

如果你在用 Claude 这类支持 MCP 的助手，可以用大白话描述试验，让它帮你选设计、录结果、一起看分析。[怎么连接](ai-assistants.zh-CN.md)。不用 AI 也不影响任何功能。

## 常见问题

**已经做完的试验能分析吗？** 能。新建试验后点“已有试验结果：导入表格”，标出哪些列是因素、哪些是测量结果。不能直接打开 `.dxpx`，请先从 Design-Expert 导出表格。

**为什么没有 p 值？** 模型用完了所有试验。请删去较小的项（看半正态图），或增加中心点、重复试验。

**暂不支持**：混料设计、裂区设计。

<details>
<summary><b>完整功能清单</b></summary>

**1. 设计**
- 根据因素和目的推荐设计，说明各需要多少次试验、能回答什么、不能回答什么。
- **响应面**：Box–Behnken（3 因素 17 次）、中心复合设计（可旋转或面心）、D-最优设计（可含分类因素）。
- **筛选**：全因子、二水平部分析因（显示分辨度和混杂结构）、Plackett–Burman。
- **正交试验**：L4、L8、L9、L12、L16、L18、L25、L27。
- 中心点、重复、区组、随机次序；试验记录表可打印，也可在 Excel 里填写。

**2. 结果**：像电子表格一样输入或粘贴，也可以打开填好的试验记录表，或导入已完成的表格（Excel、CSV、SPSS）。可以分步推进：追加中心点、轴点（把筛选设计扩展成响应面）或折叠试验，已有结果都保留。

**3. 分析**
- 方差分析、用中心点检验弯曲、失拟检验、R²、调整 R²、预测 R²、精密度、回归系数和置信区间、编码方程和实际方程。
- 判断数据支持几次模型；点一下就能增删模型项，也可以自动删去不显著的项。
- 可旋转的 3D 响应曲面、等高线图、主效应图、交互作用图、帕累托图、残差诊断、Box–Cox 变换。
- 正交试验的**极差分析**：K、k、R、主次顺序、优水平组合。
- 用通俗的话提醒：失拟显著、过拟合、异常值、混杂的效应。

**4. 最佳条件**：一个或多个响应同时优化（越大越好、越小越好、目标值、范围），可以拖动滑块试算任意条件；一键追加验证试验，并自动对照预测区间；叠加图显示同时满足所有限制的区域，以及每个因素可以变动多少。筛选之后，可以直接用重要的因素开始后续试验。

**功效**：试验之前就能知道这些试验够不够发现你在意的变化，不够时给出需要重复几次。

**导出**：Word（文字、三线表、图）、Excel、PNG、SVG，以及能复现结果的 R 脚本。

离线可用，中英文界面，数据只留在你的电脑上。

</details>

## 从源码运行

需要 Node.js 22.18 或更新版本。

```bash
git clone https://github.com/will21133/doesmith.git
cd doesmith && npm install
npm run app     # 在浏览器里打开
npm test
```

## 怎么做出来的

我是学生，开发时大量借助了 AI 编程工具，提交记录里都看得到。数字都和 R 对照测试，不靠“相信我”。

## 相关工具

同一作者的其他免费开源软件（[网站](https://will21133.github.io/zh/)）：[Plotsmith](https://github.com/will21133/plotsmith)（科研绘图与曲线拟合）、[Semsmith](https://github.com/will21133/semsmith)（结构方程模型）、[Qualsmith](https://github.com/will21133/qualsmith)（访谈与质性编码）、[Powersmith](https://github.com/will21133/powersmith)（样本量与功效）、[Effismith](https://github.com/will21133/effismith)（效率分析 DEA）、[Tidysmith](https://github.com/will21133/tidysmith)（数据清洗）、[Tracesmith](https://github.com/will21133/tracesmith)（从图表图片取数）、[Phylo Studio](https://github.com/will21133/phylo-studio)（系统发育树）。

## 许可证

[GPL-3.0](../LICENSE)。引用请用[这个文件](../CITATION.cff)。
