# DSH 插件 · DeepSeek Harness Plugins

DeepSeek Harness 的六个本地插件。已在 Windows Desktop **0.3.0-rc.1** 上确认六项均已加载。各插件独立发布，版本与兼容性变更见[更新记录](./CHANGELOG.md)。

| 插件 | 目录 | 功能 |
| --- | --- | --- |
| 用量计费 | [dsh-session-cost](./dsh-session-cost) | 按账期看花费、构成与趋势，分开查看模型明细、账户余额和单价 |
| 主题工坊 | [dsh-theme-atelier](./dsh-theme-atelier) | DSH 原生与十套明暗主题，浏览工作区预览后应用 |
| Code 模式 | [dsh-code-mode-preset](./dsh-code-mode-preset) | 直接实施、Git 纪律与工作树、持久终端、先读后写保护、运行项目检查的编码预设 |
| 每日待办 | [dsh-todo-widget](./dsh-todo-widget) | 侧边栏整页按天记待办、输入框下方进度快捷条、完成时间、到点与收尾提醒 |
| 试验区 | [dsh-scratch-lab](./dsh-scratch-lab) | 自动准备 `~/.dsh/lab` 工作区，侧栏整页输入名字即可新建并打开临时 Demo 会话 |
| DSH 版本 | [dsh-version-updater](./dsh-version-updater) | 检查官方最新版本与桌面渠道版本，Windows 上下载并校验官方安装包；不会自动安装 |

## 安装

需要 Node.js 20+、npm，以及已安装的 DeepSeek Harness。查最新预发布版请看 [GitHub Releases](https://github.com/deepseek-ai/deepseek-harness/releases) 和 [npm 版本标签](https://www.npmjs.com/package/@deepseek-ai/dsh?activeTab=versions)。桌面安装包以对应渠道清单为准：[正式版](https://download.deepseek.com/dsh-desk/feeds/win-x64/stable.yml)、[开发版](https://download.deepseek.com/dsh-desk/feeds/win-x64/develop.yml)、[每日构建](https://download.deepseek.com/dsh-desk/feeds/win-x64/nightly.yml)。

```powershell
git clone https://github.com/Miaoge-Ge/dsh-plugins.git
cd dsh-plugins
npm.cmd ci --ignore-scripts
npm.cmd run check
.\scripts\install.ps1
```

安装脚本将六个插件链接到当前源码目录。在 Desktop 会话中运行时，脚本会优先使用应用自带的 CLI。在外部 PowerShell 中使用桌面 CLI，或到桌面应用的「插件 → 添加插件」依次选择六个插件目录。完全退出并重新打开 Harness 后会加载本地修改。源码目录迁移后，重新执行安装脚本以更新引用。Web 配置可使用 `./scripts/install.ps1 -Profile web`。

也可只安装其中一个插件：

```powershell
dsh plugin --profile desktop add "C:\path\dsh-plugins\dsh-todo-widget"
```

**使用入口**：账号菜单 → 设置 →「用量计费」「主题工坊」「DSH 版本」；新建会话的 Agent 预设中选择「Code 模式」；「每日待办」在侧边栏打开整页，输入框下方还有一条进度快捷条；「试验区」在侧边栏打开整页，输入名字即可新建临时 Demo 会话。计费工具也提供输入框下方入口；也可以在输入框执行 `/dsh-version` 检查官方更新。

## 开发与打包

仓库根目录统一管理 npm workspaces 与锁文件，不包含嵌套 Git 仓库。

```powershell
npm.cmd run build         # 构建五个客户端插件
npm.cmd test              # 运行计量、余额、主题、待办、试验区与版本更新测试
npm.cmd run check         # DSH 版本范围、锁文件、YAML、构建、语法检查与测试
node scripts/validate.mjs 0.3.0-rc.1  # 单独检查目标版本是否在六个插件的声明范围内
npm.cmd run pack:plugins  # 在 dist/ 生成六个插件包
```

`check` 默认校验 `0.2.3-alpha.3`、`0.3.0-alpha.1` 和 `0.3.0-rc.1` 的版本准入。该检查与 DSH 一样将预发布版本纳入比较，不能代替在对应宿主上实际加载插件。

`client.js`、`catalog.js` 是构建产物，修改对应 `src/` 后重新构建。已链接的插件可以通过插件管理器重新加载；需要重启时按管理器提示操作。仓库的 `private: true` 仅防止误发布到 npm；GitHub 仓库是公开的。

## 可选技能（Agent Skills）

`skills/` 收录了从 [anthropics/skills](https://github.com/anthropics/skills) 与 [Miaoge-Ge/agent-skills](https://github.com/Miaoge-Ge/agent-skills) 适配并本地化的技能；它们不随插件包安装，由 DSH 的技能目录提供：

- `frontend-design`：前端视觉方向、字体与版式指导。
- `mcp-builder`：构建 Python / Node MCP 服务器，并附通过 DSH Cordis bundle 接入的说明。
- `canvas-design`：海报与艺术类 PNG / PDF 输出，附带 OFL 字体。
- `cpp-code-standard`：C/C++ 命名、排版、注释、类型与现代用法规范，附文件头检查脚本。
- `installer-extract`：Windows 安装包解包部署、快捷方式、启动验证与更新处理。

安装或同步到当前用户的 DSH 技能目录（`~/.agents/skills`，或 `$DSH_AGENTS_HOME/skills`）：

```powershell
git pull
.\scripts\install-skills.ps1
# 只放到本仓库的 .agents/skills（仅以本仓库为项目根目录的会话可见）
.\scripts\install-skills.ps1 -Project
# 覆盖同名技能
.\scripts\install-skills.ps1 -Force
```

POSIX 使用 `./scripts/install-skills.sh [--project] [--force]`。默认跳过已存在的同名技能；DSH 会扫描并 watch 这些目录，同步后新会话即可看到。技能来源、Apache-2.0 / OFL / MIT 许可与本地改动见各目录的 `ATTRIBUTION.md` 与 `LICENSE.txt`。

## 计费与隐私

消费为日志用量乘以价格快照的**估算**，以官方账单为准。默认识别 DeepSeek 模型，并内置本机使用的 gpt-6.2-astra、gpt-6.1-terra、gpt-6.2-sol 单价；其他厂商单价可自行配置。日志未记录网页请求的实际提供方或 token 用量时，面板提示计价信息不足，费用合计只含可计价部分。无法读取的会话和缺失的价格会显示提示。

余额分两类：账户余额通过原生已鉴权接口读取；厂商余额由 Host 用环境变量或凭据服务里的 API Key 直接查询官方接口（如 `https://api.deepseek.com/user/balance`），也可配置自定义余额接口。密钥只在本机使用，不写入界面或日志。源码仓库不包含个人账单、会话、凭据、日志或机器配置。费用算法与具体限制见[计费插件说明](./dsh-session-cost/README.md)。

「每日待办」的待办只保存在本机浏览器存储（按天、最多 400 天），不读取会话、不写入配置、不上传网络；清除站点数据会同时清除待办。

「试验区」只读写本机 `~/.dsh/lab` 和 DSH 的工作区/Session 元数据，不联网、不读取凭据；Demo 文件留在 `~/.dsh/lab`，不自动清理。

「DSH 版本」会读取 npm registry、GitHub Releases 与官方桌面更新清单，仅在你点击“下载并校验安装包”时从官方地址下载；安装包必须通过 Authenticode 签名与发布者校验才会标记为可用，插件从不运行安装程序。

## 仓库结构

```text
dsh-plugins/
├── dsh-session-cost/       # 用量计费
├── dsh-theme-atelier/      # 主题工坊
├── dsh-code-mode-preset/   # Code 模式
├── dsh-todo-widget/        # 每日待办
├── dsh-scratch-lab/        # 试验区
├── dsh-version-updater/    # DSH 版本
├── skills/                 # 可选 Agent Skills（非插件）
├── scripts/                # 插件与技能的安装、校验与打包
├── package.json
└── package-lock.json
```

授权以各插件目录的 LICENSE 为准。
