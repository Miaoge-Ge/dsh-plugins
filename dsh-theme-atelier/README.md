# 主题工坊 · Atelier

DSH 原生和十套明暗主题。点选色样，在同一张工作区样张里比较侧栏、标题、代码块与输入框，满意后再应用。

| 主题 | 配色方向 | 说明 |
| --- | --- | --- |
| DSH 原生 | DeepSeek Harness | 使用宿主内置外观 |
| 石墨蓝 Graphite Blue | 冷色石墨 | 灰阶工作区、蓝色控件 |
| 暖纸 Warm Paper | 纸与墨 | 棉纸底、靛墨色链接和衬线标题 |
| 霜蓝 Frost Blue | 霜与冰 | 冷色文字与分层代码区 |
| 海盐青 Sea Glass | 青釉 | 釉白对话区、海松绿选中态与砂色代码区 |
| 中性灰 Neutral Gray | 炭笔 | 灰阶文字与清晰边界 |
| 炭灰蓝 Charcoal Blue | 炭灰工作台 | 炭灰底与蓝色强调 |
| 苔绿 Moss Green | 自然工作室 | 自然绿、柔和圆角与衬线标题 |
| 暮紫 Twilight Violet | 现代工作室 | 低饱和紫、紧凑轮廓与清晰边界 |
| 玫瑰灰 Rose Gray | 柔和对话 | 大圆角、暖灰与柔和表面 |
| 琥珀棕 Amber Brown | 经典书房 | 暖纸色、细圆角与衬线标题 |

## 外观

每套主题的色样与预览背景共用一幅由调色板生成的图案。弹窗变窄时色样自动换行，原生主题始终排第一。描边代表正在预览的主题，勾选代表实际使用中的主题。图案仅用于工坊选色，不会替换工作区背景。

## 使用

打开 **账号菜单 → 设置 → 主题工坊**。点击色样或按方向键试色，Home / End 跳到首尾。预览区右上角可以切换随应用、浅色或深色。点击「应用主题」保存，点击旁边的回转箭头取消试色。选择并应用「DSH 原生」可恢复内置外观。

- **应用外观**：更改整个应用的 `ui-theme` 设置，与通用设置保持同步。预览设为「随应用」时，样张也跟随切换。
- **标题字体、圆角与阴影**：开启主题细节和部分主题的 Markdown 标题衬线字体。关闭后只应用配色。
- 设置由 Harness Host 保存，刷新和重启后恢复；拒绝写入时界面显示失败，不虚报保存成功。
- 代码字体、用户字体、字号、状态色、diff 色与语法高亮沿用原生设计系统。

## 安装

已构建的压缩包可在 Harness 插件管理中按本地包安装，也可以使用官方 CLI：

```powershell
dsh plugin --profile desktop add "C:\path\local-dsh-theme-atelier-0.2.0.tgz"
```

Web 版把 `desktop` 换成 `web`。若使用源码目录链接安装：

```powershell
cd C:\path\dsh-plugins
npm.cmd ci --ignore-scripts
npm.cmd run check
dsh plugin --profile desktop add "C:\path\dsh-plugins\dsh-theme-atelier"
```

命令行安装后，完全退出再打开 Harness，以载入新模块。链接安装需要保留源码目录；移动目录后需通过插件管理重新安装。

可在插件管理中禁用、卸载本插件；也可运行 `dsh plugin --profile desktop remove @local/dsh-theme-atelier`。卸载不会更改原生明暗偏好和字体配置。

## 新增主题

1. 复制 `themes/01-obsidian.json`，改成新的文件名、唯一 `id` 与中英文名称。文件名决定目录顺序，名称显示在色样与预览下方。
2. 修改 `light` / `dark` 两组颜色。每组只需 11 个六位十六进制颜色：`bg`、`sidebar`、`surface`、`raised`、`text`、`muted`、`accent`、`onAccent`、`line`、`soft`、`code`。
3. `radii` 的六个整数依次对应 xs、sm、md、lg、xl、panel 圆角，范围 0–40。
4. `design` 选择 `minimal`、`editorial`、`glass`、`organic`、`geometric`、`terminal`、`botanical`、`studio`、`soft`、`classic`；`editorial`、`organic`、`botanical` 与 `classic` 会为 Markdown 一至三级标题启用衬线字体。
5. 运行 `npm.cmd run check`，重启 Harness。目录中的 JSON 会自动进入主题列表和 Host 设置枚举，无需修改页面代码。

构建会检查唯一 ID、配色完整性、数据类型，以及正文、次要文字、强调文字在六种主要背景上的 4.5:1 对比度。新增主题未通过检查时不会覆盖已有构建文件。

## 设计参考与边界

- 参考对象是公开的设计语言与配色思路，不是官方主题包；相关名称与商标归各自所有者，本插件与这些产品没有隶属关系。
- 只借用中性色阶、强调色与表面层级，所有颜色都在本插件内重新取值并校验，不引入对方的字体、图标、样式表或截图。
- 强调色同时承担链接与主按钮，因此深色模式的强调色会比原主题更亮、浅色模式会比原主题更深；这是为了同时满足“文字可读”和“按钮文字可读”。
- 错误、成功、警告、diff 与语法高亮仍由 Harness 原生设计系统管理，避免主题越权改变语义色。

## 结构与兼容性

- `themes/*.json`：主题数据。
- `src/tokens.mjs`：纯函数令牌编译、派生色、验证与生命周期逻辑。
- `src/client.js`：React 设置页，走原生 `settings.section` 扩展点。
- `src/style.css`：仅作用于 `at-` 前缀的插件组件。
- `scripts/build.mjs`：将主题、字典、CSS 和选用的 Lucide 图标编译到原生 ModuleLoader 格式。Lucide 仅为开发依赖，图标许可随客户端一起分发。
- `index.js`：Host 的 volatile 设置 schema。
- `test/*.test.mjs`：对比度、数据校验、恢复、图层隔离与资源检查。

依赖公开的 `theme.overrideTokens`、`configForms`、`slots`、`locale` 服务。React 使用 Harness 已有实例，无 CDN、外部字体、图像请求或重复 React。主题按语义令牌覆盖，不查找宿主内部类名，不修改原生安装文件。弹层保留不透明底色作为兼容策略；“通透”风格不依赖模糊滤镜。

强调色的悬停、选中底色、代码块标题栏与侧栏选中态由 `src/tokens.mjs` 从主题的强调色派生，主题文件本身仍只保存 11 个基础颜色。DSH 0.2.2-rc.2 新增的卡片、悬停卡、通知动作、上传轨道与侧栏玻璃/渐变表面也纳入覆盖。十套主题生成的 131 个覆盖键在 DSH `0.3.0-alpha.1` 随附的主题样式表中均有定义。图表、JSON 树与成败状态色仍有意沿用宿主原生值。

已在 **DeepSeek Harness 0.3.0-alpha.1** 核对 `settings.section` 和 `settings.section.icon` 的注册，兼容下限仍为 0.2.2-rc.2。设置页优先使用宿主标准 `useTheme(selector)` 读取有效明暗和用户偏好，旧版使用 `theme/change` 订阅。主题图层沿用 `overrideTokens`。第三方主题在插件启动后应用，首屏可能短暂显示原生配色。

## 验证

`npm.cmd run check` 会构建十套主题、检查 20 套配色在六种背景上的文字对比度与强调按钮文字对比度，并运行主题、预览选用、标准钩子、生命周期与资源测试。测试另确认派生悬停色与强调色可区分、边框为六位十六进制、rc.2 起引入的表面令牌在生成的主题中仍然齐全，以及衬线标题令牌重写了 Markdown 标题实际使用的 `font` 简写。

设置页的视觉与交互仍建议在真实页面中复核：预览明暗、撤回试色、应用并恢复原生、确认窄屏色样自动换行。当前仓库的自动化测试不包含浏览器截图，视觉结论以运行中的 Harness 页面为准。
