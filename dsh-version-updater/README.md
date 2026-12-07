# DSH 版本 · dsh-version-updater

一个用于 DeepSeek Harness 的版本检查插件：汇总官方 npm 发布、GitHub Releases 与桌面更新渠道，比较当前运行版本；在 Windows 上下载官方安装包并校验 Authenticode 签名与发布者，然后提示用户退出 DSH 手动安装。**不会自动安装，也不会在未通过校验时把安装包标记为可用。**

## 功能

- **版本检查**：读取正在运行的 `@deepseek-ai/dsh` 版本，对比 npm registry 的 `versions` / `dist-tags`、GitHub `dsh-v*` 发布记录，以及桌面 stable / nightly 更新清单；显示当前版本、最新版本、发布日期、发布说明链接与两个渠道各自的可用版本。
- **预发布开关**：默认把 alpha / beta / rc 视为可更新版本；关闭后只比较正式版本。
- **自动检查**：默认每 6 小时检查一次，可关闭或改为 1 / 3 / 6 / 12 / 24 小时。自动检查只查询，不下载、不安装。
- **Windows 安装包**：下载官方地址 `download.deepseek.com/dsh-desk/bin/win-x64/deepseek-harness-<版本>-win-x64.exe`，随后校验 Authenticode 签名状态、签名发布者是否与当前运行的 `DeepSeek Harness.exe` 一致、安装包产品版本是否与目标版本一致。任一不符即失败，并保留可读原因。
- **Agent 工具**：`dsh_update_check` 只检查；`dsh_update_install` 下载并校验安装包，返回路径与“退出 DSH 后运行”的步骤。
- **斜杠命令**：`/dsh-version` 检查更新，`/dsh-version install` 准备安装包。
- **设置页**：账号菜单 → 设置 →「DSH 版本」，显示版本信息、渠道版本、发布说明、检查与下载按钮，以及自动检查间隔、预发布开关和下载目录。

## 安装

需要 DeepSeek Harness `^0.2.3-alpha.3`、Node.js 20+。

```powershell
# 在本仓库中
npm.cmd run build --workspace dsh-version-updater   # 若已加入 workspace
dsh plugin --profile desktop add "C:\path\dsh-plugins\dsh-version-updater"
```

未加入 workspace 时，直接在本目录运行 `npm.cmd run build` 与 `npm.cmd test`。安装后完全退出并重新打开 Harness。

## 配置

所有配置都是 volatile 字段：可在设置页修改，也可写在 `cordis.patch.yml` 的行配置里。

| 字段 | 默认值 | 含义 |
| --- | --- | --- |
| `intervalHours` | `6` | 自动检查间隔（小时），`0` 关闭自动检查 |
| `includePrerelease` | `true` | 是否把 alpha / beta / rc 视为可更新版本 |
| `downloadDir` | `""` | 安装包目录；留空使用 `<系统临时目录>\dsh-version-updater` |
| `state` | `{}` | 插件写入的最近状态（宿主维护，通常不必手改） |
| `request` | `""` | 设置页写入的一次性操作请求（宿主消费后清空） |

## 行为边界

- 只支持从官方 HTTPS 地址下载；下载使用运行中 Host 的 `fetch`。
- 下载后用 PowerShell `Get-AuthenticodeSignature` 校验；**签名无效、发布者不一致或产品版本不符都会阻止“安装包已就绪”**。
- 从不运行下载的安装包，也不调用静默安装参数。安装需要用户保存工作、从系统托盘退出 DSH，再手动运行安装包。
- 非 Windows 平台明确提示“自动下载安装包仅支持 Windows”，检查功能仍可用。
- 设置页通过插件自己的只读 Host 路由读取状态、触发检查与下载；操作不写入 profile，因此不会重载配置或关闭设置窗口。旧版本遗留的 `state`/`request` 配置字段仍被接受但不再使用。
- 网络失败、GitHub 限流、渠道清单暂不可用等会显示为可读提示；npm、GitHub、渠道清单任一来源可用就能给出结果，只有全部不可达才报网络错误。错误信息会带上底层原因（如 DNS 或 TLS 失败码）。
- 查出新版本时会探测官方 Windows 安装包是否存在；新预发布版本可能先出现在 npm/GitHub，安装包稍后才发布，此时页面说明原因并禁用下载。

## 开发

```powershell
npm.cmd run build   # 由 src/client.js、locale/*.json 与 src/style.css 生成 client.js
npm.cmd test        # 纯函数、服务编排、客户端注册与包元数据测试
npm.cmd run check   # build + 语法检查 + 全部测试
```

`client.js` 是构建产物，修改 `src/client.js`、`src/style.css`、`locale/*.json` 或 `src/version.mjs` 后需要重新构建。

## 页面与操作

「检查更新」同时读取官方桌面更新清单的 **stable / develop / nightly** 三个渠道和 npm 版本，优先采用清单给出的安装包地址（例如 alpha.4 的安装包在 `develop` 渠道路径下）。GitHub 发布说明在后台补全，页面随后静默更新一次；每个来源最多等待 4 秒，慢接口只会计入“不可用”提示。查出新版本时会用清单地址探测安装包是否存在；尚未发布时说明原因并禁用下载，而不是以 HTTP 404 失败。「下载并校验安装包」只在 Windows、有更新且安装包已发布时可用。页面只在下载安装包时轮询进度；样式在插件激活时安装一次。启动约 3 秒后会做一次自动检查，自动检查默认每 6 小时一次，只查询，不下载。

## 验证范围

自动化测试覆盖版本比较、目标版本选择、发布源解析、请求/状态 JSON、错误分类、超时降级、下载与签名失败路径、客户端设置订阅与渲染、包元数据及“不执行安装包”的边界。

在本机 **0.2.3-alpha.3** 上另外做了真实宿主验证（隔离的临时 `DSH_HOME`，不影响当前 profile）：

- 该 bundle 能被真实 Desktop 内置 CLI 组合，`--dump-config` 出现 `dsh-version-updater` 行。
- 在隔离 profile 中真实启动 `dsh web`：插件应用成功；作为对照，故意抛错的插件会在 stderr 显示错误，证明这次启动检查能发现 apply 失败。
- 通过 profile 补丁预置一次 `request` 后启动：插件完成真实检查并把 `status=ok`、`latest=0.2.3-alpha.3`、`channels={stable:0.2.2-rc.5, nightly:0.2.2-rc.5}` 写回配置，随后清空一次性请求。
- 真实网络请求 npm registry、GitHub Releases 与两个桌面渠道清单均能解析；GitHub 失败时会降级为 npm 信息并给出提示。
- 对已下载的官方 `deepseek-harness-0.2.3-alpha.3-win-x64.exe` 执行真实 Authenticode 校验：签名有效、发布者与运行中的应用一致；版本不符与发布者不符两个分支都被拒绝。
- 本机 `powershell.exe` 在继承父进程模块路径时无法加载 Security 模块，因此实现优先使用 `pwsh.exe`、清空子进程 `PSModulePath`，并回退到 `powershell.exe`。

**未验证**：设置页在浏览器中的实际视觉渲染与交互（当前会话无浏览器控制）；`dsh_update_check` / `dsh_update_install` 在真实对话中的调用；完整 330 MB 安装包的流式下载（自动化与真实校验都复用了本机已有的安装包文件），以及 `Authenticode` 校验之外的安装器行为。插件不会自动运行安装程序。
