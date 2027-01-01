# 赣象卫士

> 看懂预警，知道怎么避险。

面向江西公众的气象灾害科普智能问答助手：把预警信号翻译成听得懂的语言，告诉你**现在就这样做**、**这些事别做**，并生成可转发的行动卡。

- **在线体验**：https://ganxiang-weather.onrender.com/
- **参与匿名调研**：https://ganxiang-weather.onrender.com/research
- **公开仓库**：https://github.com/xiaosunwule/ganxiang-weather
- **技术栈**：原生 HTML / CSS / JavaScript + Node.js；主问答不依赖数据库；可选匿名调研模块使用 PostgreSQL

![首页](docs/screenshots/01-home-desktop.png)

## 主要功能

- **气象问答**：中文 BM25 检索增强回答，覆盖 18 个气象与风险主题、52 个分级信号、23 条专题、40 个公开来源、93 个知识切片。
- **先看懂再行动**：首页内置 1 分钟《暴雨红色预警怎么办》科普短片，采用温暖自然的中文神经女声配音，带画面字幕，可随时暂停回看。
- **明确行动**：回答按“先看懂 / 现在就这样做 / 这些事别做”组织，并附“给家人的三句话”。
- **来源可查**：每条回答可展开引用；知识来源以 `data/sources.json` 中的公开官方资料为准。
- **行动卡工坊**：把回答节选成家庭群、社区群、班级群版行动卡；可复制文字、保存 PNG 图片、打印或存为 PDF。
- **使用边界**：不接入实时天气、预报或预警数据；遇到“明天是什么天气”等天气查询，会先说明这属于天气预报/实况查询、自己的科普与避险定位，再给出可点击的官方天气/预警入口，不会拿城市风险清单答非所问。
- **易用与无障碍**：全站采用玻璃柔光主题与清晰的中文无衬线排版，顶部导航带滑动选中条和快捷抽屉；手机端分成“首页 / 先看懂 / 智能问答 / 预警信号 / 城市风险 / 知识来源”六个模块，用底部导航切换，不必一路长滑。支持语音输入（浏览器支持时；会自动准备本机离线中文包并优先本机识别，首次未就绪时由浏览器处理，不保存录音）、自然语音朗读回答、大字模式、一键复制和键盘操作。朗读优先使用在线神经语音（只发送待朗读文本、不落盘），不可用时自动回退到浏览器自带朗读。
- **双模式**：未配置模型密钥时使用本地知识库；配置 OpenAI 兼容大模型后使用检索增强生成，并在上游失败时自动降级到本地知识库。
- **匿名用户调研（可选）**：`/research` 提供知情同意、前后测、随机分组（工具组/静态阅读组）、SUS 与边界理解问卷；研究者通过受口令保护的后台查看实时刷新的汇总、前后测柱状图和得分变化分布，可按组别、进度、质量标记和关键词筛选，导出完整或筛选后的匿名 CSV。

![暴雨红色预警问答](docs/screenshots/03-chat-rainstorm-red-desktop.png)

![行动卡工坊](docs/screenshots/14-action-card-family-desktop.png)

![行动卡导出 PNG](docs/screenshots/18-action-card-export.png)

## 在线体验说明

当前公网实例运行在 Render 免费 Web Service（Singapore，Node.js 22），采用**本地知识库模式**：不需要模型密钥或模型费用，也不会把用户问题发送给第三方模型。

免费实例闲置约 15 分钟后会休眠，下一次访问约需 30–60 秒唤醒，之后可正常使用。它不依赖任何人的个人电脑；如用于正式调研或长期服务，可升级托管实例或迁移到其他 Node.js 托管平台。

## 并发保护与首屏优化

- **首屏更快**：HTML、CSS、JavaScript、JSON 等文本资源按浏览器的 `Accept-Encoding` 协商使用 Brotli 或 Gzip 压缩；静态资源带 `ETag` 和 `Cache-Control`，再次访问可命中浏览器缓存或得到 `304 Not Modified`。`/api/catalog` 在启动时预先序列化、预压缩，并使用短时公共缓存；科普视频使用 `metadata` 预加载，封面改为约 30 KB 的 WebP，不再拖慢首屏。
- **问答过载保护**：默认最多同时处理 100 个问答请求，超出后立即返回 `503` 和 `Retry-After: 2`，不会让请求无限堆积；浏览器生成随机匿名标识 `gx-…` 用于设备级限流，同时保留较宽松的 IP 总上限，避免校园网或运营商共享出口被单个用户拖垮。
- **匿名调研并发**：同一设备每小时最多创建 12 份新答卷，同一 IP 每小时最多 3000 份；研究服务缓存题库配置 60 秒，每份答卷最多记录 300 个工具操作事件。PostgreSQL 使用有上限的连接池，并通过数据库事务锁把“读取当前分组计数、选择较少的一组、写入会话”合并为原子操作，500 人同时开始时不会多写入一组或产生重复分组。
- **语音与朗读保护**：语音输入先在浏览器端合并已确认和临时识别片段再写入输入框，避免重复或缺字；服务端 `/api/speech` 每次最多处理 1–1000 字，同文本去重、短时缓存，默认同时合成 4 路、最多排队 24 路，按匿名设备和 IP 限流，过载时快速提示并自动退回浏览器朗读。
- **容量边界**：仓库中有 500 人同时开始答卷的自动化测试；实际正式调研前仍应在目标托管环境做压测。Render 免费实例会休眠且不提供多实例自动扩容，若需要 500 人以上同时稳定访问的服务承诺，应升级为付费实例（或迁移到可自动扩容的平台），并把数据库连接池、并发上限按实例规格调整。

## 匿名调研模式

- 参与者入口：<https://ganxiang-weather.onrender.com/research>（首页页脚也有“参与匿名调研”链接）。
- 研究管理看板：`/admin/research`，需要部署时设置的 `RESEARCH_ADMIN_TOKEN` 口令登录；不在公开导航中展示。
- 看板默认每 10 秒自动刷新，也可暂停或立即刷新；顶部显示两组前后测对照，图表展示均分对比与每人得分变化分布。匿名记录可按组别、是否完成、质量标记和关键词筛选，并下载当前筛选结果的 CSV 做后续统计。
- 流程：知情同意 → 前测 10 题 → 系统随机分配到工具组（使用赣象卫士）或静态阅读组 → 后测相同的 10 题 → 来源/边界、SUS、信任与转发意愿 → 匿名背景信息。
- 只对明确同意的研究参与者记录答案、用时和匿名操作事件；不保存姓名、手机号、微信号、精确住址或用户在赣象卫士里的对话原文。调研记录存储在私有 PostgreSQL 数据库中，不写入公开仓库。
- 未配置 `DATABASE_URL`、`pg` 依赖不可用或未导入私有题库时，主问答仍可运行，调研页面会提示暂未开放。
- 题库、标准答案和管理口令都不在公开仓库中；它们由部署者在私有环境配置。`RESEARCH_OPEN=0` 可关闭新一轮答卷入口，`RESEARCH_COOKIE_SECURE=1` 应用于 HTTPS 部署。

## 本地运行

要求 Node.js 20 或更高版本。首次运行先安装依赖（调研模块使用 `pg`，自然朗读使用 `msedge-tts`）：

```powershell
cd ganxiang-weather
npm install --omit=dev --no-audit --no-fund
npm start
```

Windows 也可以直接双击 `start.bat`。启动后打开 <http://127.0.0.1:8787>。

如需启用大模型，复制 `.env.example` 为 `.env`，填写自己的 `LLM_API_KEY` 后重启。默认配置面向 DeepSeek 的 OpenAI Chat Completions 兼容接口；也支持修改 `LLM_BASE_URL` 和 `LLM_MODEL` 接入其他兼容服务。`.env` 已在 `.gitignore` 中，**不要把密钥提交到仓库或发给其他人**。

常用环境变量：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | 监听地址；容器/平台部署可设为 `0.0.0.0` |
| `PORT` | `8787` | 监听端口 |
| `LLM_API_KEY` | 空 | 服务端大模型密钥；留空时使用本地知识库 |
| `LLM_BASE_URL` | `https://api.deepseek.com` | OpenAI 兼容接口地址 |
| `LLM_MODEL` | `deepseek-flash` | 模型名称 |
| `LLM_THINKING` | `disabled` | 仅对 DeepSeek 官方域名生效，关闭可减少延迟 |
| `RATE_LIMIT_PER_MINUTE` | `50` | 每台匿名设备每分钟问答请求上限；设为 `0` 关闭 |
| `RATE_LIMIT_PER_IP_PER_MINUTE` | `3000` | 同一 IP 的宽松总上限，防大量伪造设备标识绕过限流 |
| `MAX_CONCURRENT_ASKS` | `100` | 同时处理的问答请求上限；超出立即返回稍后重试，不排队堆积 |
| `TRUST_PROXY` | 空 | 仅在可信反向代理后设置为 `1`，按真实客户端 IP 限流 |
| `SPEECH_VOICE` | `zh-CN-XiaoxiaoNeural` | 自然朗读的中文神经语音名称 |
| `SPEECH_RATE_LIMIT_PER_MINUTE` | `20` | 每台匿名设备每分钟自然朗读请求上限；设为 `0` 关闭该接口限流 |
| `SPEECH_MAX_CONCURRENT` | `4` | 同时进行的语音合成任务数；其余请求在队列等待 |
| `SPEECH_MAX_QUEUE` | `24` | 语音合成等待队列上限；超出后快速提示并由前端改用系统朗读 |
| `SPEECH_CACHE_MB` | `24` | 进程内语音缓存上限（MB）；只缓存合成的音频 |
| `DATABASE_URL` | 空 | 可选匿名调研的 PostgreSQL 连接串；留空时调研不可用，主产品正常 |
| `RESEARCH_DB_POOL_MAX` | `5` | 匿名调研数据库连接池上限（2–20） |
| `RESEARCH_DB_CONNECTION_TIMEOUT_MS` | `8000` | 获取数据库连接的最长等待时间 |
| `RESEARCH_DB_QUERY_TIMEOUT_MS` | `15000` | 单条数据库查询超时时间 |
| `RESEARCH_ADMIN_TOKEN` | 空 | 研究管理看板口令；至少 16 个字符，只放在服务端环境变量中 |
| `RESEARCH_OPEN` | 未设置为 `0` 时开放 | 设为 `0` 关闭新的匿名调研答卷入口 |
| `RESEARCH_COOKIE_SECURE` | 空 | HTTPS 部署建议设为 `1`，管理会话 Cookie 仅通过 HTTPS 发送 |

## 测试

```powershell
npm test
```

当前包含 39 个 Node.js 自动化测试，覆盖知识库结构、检索、问句理解、本地回答、天气预报查询护栏、实时护栏、拒答、API 校验、按设备限流、路径安全、Brotli/Gzip 协商与 ETag 缓存、大模型模拟与降级、问答并发过载保护、行动卡数据层、玻璃柔光主题与导航动效挂点、自然朗读的去重排队与接口限流、语音转写的片段合并，以及匿名调研的同意与分组、前后测、事件权限、管理登录、汇总与 CSV 导出、500 人同时开始答卷的随机分组平衡。另用真实 Chrome 验证了桌面、手机模块化导航、自然朗读播放与回退、离线语音状态、问答、来源、行动卡导出，以及匿名调研后台图表、筛选、实时刷新和 CSV 下载流程。

## 数据来源与边界

- 资料来自中国气象局、应急管理部、江西省气象局、国家林业和草原局、农业农村部等公开官方网页，共 40 个来源；逐条见 [`data/sources.json`](data/sources.json)。
- 不使用内部文件、涉密材料、实时观测原始数据、付费受限接口或未脱敏个人数据。
- 本工具仅提供气象科普与通用避险建议，**不查实时天气，不代表官方**；一切以当地气象台、政府和相关部门最新发布为准。
- 知识与界面由团队借助 AI 工具辅助整理开发，属于“部分 AI 生成”；科普内容需持续接受专业校对。

## 目录结构

```text
ganxiang-weather/
├── server.js                  # Node.js HTTP 服务、API、静态文件、安全头与限流
├── lib/
│   ├── text.js               # 文本归一、分词与同义词扩展
│   ├── retrieval.js          # 知识切片、BM25 检索、引用解析
│   ├── planner.js            # 问句理解、本地回答、实时护栏
│   ├── llm.js                # 可选大模型客户端、提示词与输出解析
│   ├── speech.js             # 自然朗读合成、去重缓存与并发保护
│   └── research/             # 匿名调研服务、PostgreSQL 存储、分析、路由
├── data/
│   ├── hazards.json          # 18 个主题、52 个分级信号
│   ├── faqs.json             # 23 条专题问答
│   ├── cities.json           # 江西 11 个设区市提示
│   └── sources.json          # 40 个公开来源
├── public/
│   ├── index.html
│   ├── tokens.css             # 配色、字体、圆角、阴影与玻璃材质令牌
│   ├── styles.css
│   ├── home.css              # 首页“预警翻译单”版式
│   ├── glass.css             # 全站玻璃柔光主题层
│   ├── navbar.css / navbar.js # 顶部导航、滑动选中条与快捷抽屉
│   ├── app.js
│   ├── voice-text.js          # 语音转写片段合并与输入框拼接
│   ├── action-card.js        # 行动卡数据层
│   ├── action-card-image.js  # 本地 Canvas PNG 导出
│   ├── research.*            # 匿名调研页面、样式与前端流程
│   ├── research-admin.*      # 受口令保护的研究看板
│   ├── research-bridge.js    # 仅研究链接下记录匿名操作事件
│   └── favicon.svg
├── test/                     # 39 个自动化测试
├── docs/screenshots/         # 页面截图
├── start.bat                 # Windows 启动脚本
├── .env.example
├── .node-version
├── render.yaml               # Render 部署配置
├── package.json
└── package-lock.json
```

## 部署

公网服务托管在 Render，部署源为仓库 `main` 分支。每次更新后，在 Render Dashboard 点击 **Manual Deploy**（或通过 Render API 触发），待部署状态变为 `live`；本服务没有配置推送即自动上线的 webhook。健康检查地址：

`https://ganxiang-weather.onrender.com/api/health`

如部署到其他平台，只需 Node.js 20+、设置 `HOST=0.0.0.0` 与平台提供的 `PORT`，用 `node server.js` 启动即可；在可信反向代理后可设置 `TRUST_PROXY=1`。

如启用匿名调研，还需提供 PostgreSQL 持久化数据库并设置 `DATABASE_URL`、`RESEARCH_ADMIN_TOKEN` 与 `RESEARCH_COOKIE_SECURE=1`，再由部署者将私有题库导入数据库。Render 免费 PostgreSQL 会有到期时间，正式收集前请在 Render Dashboard 核对其有效期，并定期在后台导出匿名 CSV 留档。

## 免责声明

本作品是气象科普与通用避险建议工具，不是官方预警发布、实时天气查询或应急指挥系统。出现人员被困、落水、触电、呼吸困难等紧急情况，请立即拨打 110 / 119 / 120。
