# DSH 版本 · dsh-version-updater

一个用于 DeepSeek Harness 的版本检查插件：汇总官方 npm 发布、GitHub Releases 与桌面更新渠道，比较当前运行版本；在 Windows 上下载官方安装包并校验 Authenticode 签名与发布者，然后提示用户退出 DSH 手动安装。**不会自动安装，也不会在未通过校验时把安装包标记为可用。**

## 功能

- **版本检查**：读取正在运行的 `@deepseek-ai/dsh` 版本，对比 npm、GitHub `dsh-v*` 发布记录及正式版、开发版、每日构建三个桌面渠道的清单。
- **预发布开关**：默认把 alpha / beta / rc 视为可更新版本；关闭后只比较正式版本。
- **自动检查**：默认每 6 小时检查一次，可关闭或改为 1 / 3 / 6 / 12 / 24 小时。自动检查只查询，不下载、不安装。
- **Windows 安装包**：优先采用对应版本清单的安装包地址和大小。同一版本有多个安装包时，按 `stable`、`develop`、`nightly` 顺序选择，避免混用不同渠道的大小。下载后执行 Authenticode、发布者和产品版本检查。
- **Agent 工具**：`dsh_update_check` 只检查；`dsh_update_install` 下载并校验安装包，返回路径与“退出 DSH 后运行”的步骤。
- **斜杠命令**：`/dsh-version` 检查更新，`/dsh-version install` 准备安装包。
- **设置页**：账号菜单 → 设置 →「DSH 版本」，显示版本信息、渠道版本、发布说明、检查与下载按钮，以及自动检查间隔、预发布开关和下载目录。

## 安装

需要 DeepSeek Harness `^0.2.3-alpha.3 || ^0.3.0-alpha.1`、Node.js 20+。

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

「检查更新」并行读取 npm 和三个桌面渠道，每个来源最多等待 4 秒，GitHub 发布说明在后台补全。确认目标安装包不存在时，页面说明原因并禁用下载。启动后约 3 秒发起首次自动检查；此时打开设置页会跟踪已在进行的检查，不会再发起一次。检查和安装结束后停止轮询。

## 验证范围

自动化测试覆盖版本比较、目标版本选择、发布源解析、请求/状态 JSON、错误分类、超时降级、下载与签名失败路径、客户端设置订阅与渲染、包元数据及“不执行安装包”的边界。

在 Windows Desktop **0.3.0-rc.1** 上，`dsh_update_check` 正确识别当前版本，三个渠道均返回 `0.3.0-rc.1`，显示已是最新版本。在 `0.3.0-alpha.1` 上检查同一版本时，设置页与工具均提示可更新。该版本 `stable/` 与 `develop/` 安装包的 HEAD 请求均成功，旧根路径返回 404。此前在 `0.2.3-alpha.3` 上验证过官方安装包的 Authenticode 签名、发布者及版本不匹配时的拒绝逻辑。
