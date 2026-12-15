# 微博视频发布（实验性）

当前实现依据 2026-12-15 登录后的微博网页核对。已接入 GUI、CLI、HTTP、MCP，
但尚未完成 MatrixMedia 应用自身的真实发布验收，不应视为生产可用保证。
它使用本人登录的创作者页面，不是微博开放平台 OAuth API，不需要填平台 App Secret。

## 能力与边界

- 单视频立即发布；标题 1～30 字，正文由标题、简介和 `#话题#` 组成。
- 必须明确选择 `original`（原创）、`remix`（二创）、`repost`（转载）；不自动声明原创。
- 内容声明支持 `none`、`ai_generated`、`fiction`、`repost`。声明无法回读时停止，不静默裸发。
- 不支持草稿、软件/原生定时、目录批量、自定义封面；所有入口应在上传前拒绝这些参数。
- 使用平台默认封面/分类；不自动操作版权授权、付费、合集或二创关联。
- 尚未接入微博统计、评论、私信和独立的审核状态查询。
- GUI/CLI 复用 MatrixMedia 账号分区。聊天浏览器中的登录并不等于应用内已登录，
  需在应用中添加“微博”账号并本人登录；不要复制 Cookie 到代码或日志。

## 使用

GUI：账号管理添加微博 → 登录 → 本地视频发布 → 选择微博账号 →
“平台属性”明确选择视频类型 → 发布。账号默认草稿、排期或封面设置会阻断微博任务。

CLI（在项目根目录通过 Electron 运行）：

```sh
electron . cli publish -p wb --phone "测试账号" \
  -f "/absolute/path/video.mp4" -t "视频标题" \
  --description "视频简介" --tags "测试 生活" \
  --weibo-video-type original
```

`wb`、`weibo`、`微博` 是 CLI/HTTP 别名。CLI 登录命令仍仅支持既有平台，微博须从 GUI 登录。

HTTP：向本机 `/publish` 提交以下 JSON，同时使用现有 `X-Matrix-Token` 或本机来源守卫：

```json
{
  "platform": "wb",
  "phone": "测试账号",
  "file": "/absolute/path/video.mp4",
  "title": "视频标题",
  "description": "视频简介",
  "tags": "测试 生活",
  "weiboVideoType": "original"
}
```

也可用 `platformOptions.wb.videoType`。多平台请求可在 `platforms[]` 的微博目标内覆盖。
MCP `publish_video` 使用 `platform: "wb"` 和相同的 `weiboVideoType` 参数。
示例的原创类型仅适用于本人确实拥有相应权利的素材，不应由 AI 擅自选择。

## 回执与防重

提交前读取视频管理列表作为基线，上传完成后回读标题/正文/视频类型，
只点一次“发布”，不会预先点“自动发布”。成功提示必须可见，隐藏模板不作证据。
提交后回查 `https://me.weibo.com/content/video`，完整正文匹配且仅出现一条新增记录才确认。
新纪录核验成功返回退出码 0、`publishVerified: true`；表示平台已收录，不保证审核通过或公开可见。

点击后的异常、转码未完成、列表读失败、旧视频或歧义匹配：
使用现有发布异常回执（退出码 4，MCP `needs_attention`），人工核对后再决定是否重试。
点击前明确失败返回 3，登录失效返回 5。任务最多执行一次，不自动重传。
本实现不是跨进程/跨请求幂等服务，上层不得对超时或退出码 4 自动重试。

## 验证

- 离线：`node scripts/run-tests.js weibo-publish`；`cd mcp && npm test`。
- 通用 `node e2e/run.js -p wb --yes` 将在启动、构建、上传之前退出 2：
  微博没有已确认的草稿入口，不能伪造 `draftVerified`，也不能将草稿测试偷偷变成公开发布。
- 真实验收需本人在应用内登录，并明确授权测试素材、视频类型、内容及可见性。
  分别验证 GUI、CLI、HTTP、MCP，逐条核对微博管理列表；不得并行批量测试。
- 补测：登录过期、验证码、上传中断、按钮禁用、内容声明回读失败、同正文旧作品、
  提交成功但回执超时、转码延迟。任何未知结果先人工核对，不再次点击发布。
- 真实审核状态、不同账号/页面版本、无历史视频账号的空列表文案仍待实机验收；
  页面结构不符会停止，而不是猜测控件。
