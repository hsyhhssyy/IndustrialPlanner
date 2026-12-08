# 明日方舟：终末地集成工业仿真器

Arknights Endfield Industrial Planner 是一个运行在浏览器里的《明日方舟：终末地》集成工业产线布置、蓝图管理与仿真工具。

你可以不用打开游戏，就先在网页里摆产线、接传送带、配物流、跑仿真、查配方、规划生产链路、保存蓝图，把它当成网页版产线练习场、验证器和草稿本来用。

## 在线使用

- 国际站：https://endfield.anonymous-test.top/
- 中国大陆 CDN：https://endfield.amiyabot.com/

当前版本支持桌面端、平板端和手机横屏使用。手机竖屏会显示旋转提示；如果要进行复杂编辑、长时间仿真或大规模蓝图整理，桌面端仍然是效率最高的使用方式。

兼容浏览器中可以启用离线使用并添加到桌面。离线资源准备完成后，即使断网也可以打开和使用主要功能。

![产线布置预览](.github/readme-assets/layout-preview.png)

## 主要能力

- 规划一整条产线，不用反复进游戏试错。
- 验证传送带、管道、分流汇流、端口配置、物流优先级是否能跑通。
- 用仿真快速定位缺料、堵塞、供电不足、节拍不匹配等问题。
- 查询物品、建筑、配方和生产链路。
- 使用产线规划器按目标产量反推设备数量、输入消耗和物流吞吐。
- 使用模块配平工具组合系统配方与自定义模块，评估阶段净产出和库存压力。
- 保存、恢复、复制、导入、导出和复用蓝图。这里的蓝图是网页工具内的布局数据，不是游戏内可直接导入的蓝图。

## 相比游戏内更方便的地方

- 支持虚空生产物品，尤其适合流体调试。抽水泵、暗管出口等设备可以配置无限来源；出货口可以无视库存限制直接取出物品。
- 设备内预置物品可以跟随复制和蓝图保存，适合记录协议存储箱、投料箱等带初始内容的模块。
- 可以临时重叠放置建筑，便于移动和改造拥挤产线，调整完再拆开。
- 支持最高 16 倍速仿真，用更短时间观察产线趋势和堵塞位置。
- 可以切换真实供电或无限供电，设置基地初始电量，并模拟电力不足。

## 当前功能

### 产线编辑

- 支持放置、旋转、移动、删除建筑。
- 支持点选、框选、多选、增减选区、批量移动、批量删除和选区保存蓝图。
- 支持直接铺设传送带与管道，并自动处理部分连接逻辑。
- 支持通过传送带叠放生成分流、汇流等结构。
- 支持多基地切换和不同基地规格下的布局规划。
- 支持快捷键、触控操作、视角缩放、视角旋转和多种操作模式配置。

### 计算蓝图

EDA 可根据生产方案计算设备摆位和物流连接，也可在保留约束下优化已有蓝图。支持预摆约束、GPU 辅助、暂停和续算，验收通过的结果可保存为蓝图。

确定性分支调度、摆位布线、Dense 验收和交付拉直见 [EDA 算法简述](.github/readme-docs/eda-algorithm.md)。

### 蓝图嵌入

第三方网站可以通过 iframe 嵌入只读蓝图画布，直接读取规划器蓝图或游戏蓝图，也可按格坐标将多份蓝图放在同一画布仿真。画布支持拖动、缩放、切换 3Dtop／蓝图外观及设备动画。接入方可通过消息接口控制运行和暂停，也可独立导入 JavaScript 模块转换游戏蓝图。

以 `endfield.amiyabot.com` 为例，可打开[公共蓝图嵌入示例](https://endfield.amiyabot.com/?embed=blueprint&blueprintUrl=%2Fblueprints%2Fgetting-started-tutorial.json&showBase=0&view=3d-top&animations=0&autoplay=0&warmupSeconds=0)。可用 `warmupSeconds` 指定显示前的预热秒数，默认 `0`。URL 参数、基地显示、画面范围和外部控制协议详见[蓝图嵌入接入指南](.github/readme-docs/blueprint-embed.md)。

### 蓝图工作流

- 支持正式蓝图、本地蓝图、公共蓝图和临时蓝图。
- 支持复制选区为临时蓝图、粘贴投放、保存为正式蓝图。
- 支持蓝图导入、导出、分享与复用，适合沉淀标准化模块。
- 支持协议核心随蓝图处理，并在正式放置前做必要确认。
- 保存正式蓝图时会剔除建造区域外设备，避免保存出不可用内容。

### 仿真与调试

- 支持开始、暂停、退出仿真和多档速度。
- 支持查看设备运行状态、缺料、堵塞、内部缓存和运行结果。
- 支持统计产出、消耗、库存与过程信息。
- 支持完整电力仿真、无限供电、初始电池百分比和耗电调整。
- 支持物流顺序、端口优先级、仓储格子、预置物品等复杂配置。
- 当前仿真默认完整计算当前活动基地，跨基地流程更适合作为近似规划参考。

### 规划与查询

- 内置百科，支持物品、建筑、配方查询和生产链路浏览。
- 产线规划器支持目标产出、外部输入、来源策略、设备视图、物品视图和流程图视图。
- 模块配平支持系统模块、自定义模块、多阶段配平和阶段净差值统计。
- 提供帮助面板、操作说明、版本更新记录和中英双语界面。

### 持久化与离线

- 支持撤销、重做和操作历史时间线回跳。
- 刷新页面后会保留当前基地的操作历史和常用设置。
- 版本升级时会自动处理旧数据迁移或丢弃不兼容历史，避免兼容错误。
- 支持 PWA 离线资源缓存、离线更新提示和添加到桌面。

## 适合验证的场景

- 新版本产线预规划。
- 复杂物流结构联通性检查。
- 电力覆盖、供需关系和电池策略验证。
- 协议核心、优先级端口、预置物品、仓储规则等复杂设施调试。
- 模块化产线配平、产能估算和物流吞吐估算。
- 攻略配图、录图、截图和布局方案分享。

## 本地开发

项目基于 React、MobX、PixiJS、Vite、Vitest 和 TypeScript。

```bash
npm install
npm run dev
```

常用脚本：

```bash
npm run dev          # 启动本地开发服务器
npm run build        # TypeScript 构建检查并打包
npm run preview      # 预览生产构建
npm run typecheck    # 仅运行 TypeScript 检查
npm run lint         # 运行 ESLint
npm run test         # 运行常规 Vitest 测试
npm run test:blueprint  # 运行蓝图仿真测试
```

### Node 单项蓝图测试

按文件执行单项蓝图测试，支持 `blueprint` 和 `blueprint-slow`。同一文件有多条用例时，用 `--line` 指定对应的 `it` 行号。启动入口先收集用例，确认唯一匹配后才执行。

~~~bash
npm run test:blueprint:case -- --file src/tests/simulation/blueprint/regional-multi-base-throughput.test.ts
~~~

在 Windows 上可以用任务计划程序启动同一条用例。

~~~powershell
$run = .\scripts\blueprint-test\start-windows.ps1 -TestFile 'src/tests/simulation/blueprint/regional-multi-base-throughput.test.ts'
$run
~~~

Windows 后台入口接受 `-TestLine` 选择用例行号。任务在 SSH 断开后继续运行。

全天长跑复用 `blueprint-slow` 的 Bio-Hazard 武陵 1.7 用例。六个武陵基地共用一个仿真会话，其中四个放置原用例的蓝图。可用 `--case wuling-1.7-ultimate-multi-base` 选择另一套武陵蓝图。

~~~powershell
npm run test:blueprint:soak -- --simulation-minutes 1440
npm run test:blueprint:soak -- --wall-minutes 1440
~~~

两种模式都连续全速推进。前者在第 1,440 个模拟分钟结束，后者从开局补仓完成后计算真实耗时，满 24 小时后推进到当前批次末尾再结束。默认用例保留补仓动作和第 70 至 130 分钟产耗断言。长跑约每分钟记录已完成的模拟分钟、tick、内存和仓库统计。

在远程 Windows 的本地磁盘检出项目并完成 `npm ci` 后，可用任务计划程序启动。将 `-SimulationMinutes 1440` 改为 `-WallMinutes 1440` 可按真实耗时运行。

~~~powershell
$run = .\scripts\blueprint-test\start-windows.ps1 -SimulationMinutes 1440
$run
~~~

用 `-Case bio-wuling-rebuilding-depot-soak -SimulationMinutes 1560` 可复现武陵重建仓库存测试。该用例载入五张 Bio 套图，在第 120 模拟分钟将辉铜能量块设为 2,000，之后每模拟小时记录三项库存。新的区域长跑用例可复用 `runStagedRegionalBlueprintSimulation`，通过 `afterMinute` 在指定模拟分钟执行调试操作或采样。

任务启动后在 `$run.RunDirectory` 查看 `vitest.log`，完成时保存 `vitest.json` 和 `exit-code.txt`。使用 `schtasks.exe /Query /TN $run.TaskName` 查看任务状态，或用 `schtasks.exe /End /TN $run.TaskName` 停止并保留已有日志。运行期间请保持 Windows 唤醒。

源码入口：

- `src/app`：应用外壳、面板、对话框、PWA、输入手势和工作台状态。
- `src/editor`：编辑器状态、放置校验、选区、历史、物流草稿和文档操作。
- `src/simulation`：仿真主机、Worker 协议、拓扑编译和运行时阶段。
- `src/renderer`：Pixi 渲染、贴图、装饰层和蓝图预览。
- `src/audio`：设备音效映射、按需加载与解码、播放生命周期和视口距离混音。
- `src/registry`：建筑、物品、配方等注册表定义。
- `src/domain`：跨模块契约、状态类型和动作/查询接口。
- `src/shared`：存储、主题、几何、浏览器环境判断、蓝图库和公共工具。

## 当前说明

- 这是一个持续迭代中的工具，部分内容会先以 Beta 形式上线。
- 某些新版本配方、建筑或图标可能会先依据现有资料做预支持，正式版如有变化，请以游戏实装为准。
- 涉及非常复杂的物流优先级、极端吞吐或跨基地联动时，网页结果仍建议回到游戏内做最终确认。
- 浏览器本地数据依赖当前浏览器配置，请在清理浏览器数据或更换设备前导出重要蓝图。

## 反馈

如果你发现某些设备、配方、物流或仿真结果与游戏表现不一致，可以通过 GitHub Issue 或相关发布帖反馈。

## 许可证

本项目采用 MIT License，详见 [LICENSE](LICENSE)。
