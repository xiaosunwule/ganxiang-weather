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
- **先看懂再行动**：首页内置 1 分钟《暴雨红色预警怎么办》科普短片，带中文配音与画面字幕，可随时暂停回看。
- **明确行动**：回答按“先看懂 / 现在就这样做 / 这些事别做”组织，并附“给家人的三句话”。
- **来源可查**：每条回答可展开引用；知识来源以 `data/sources.json` 中的公开官方资料为准。
- **行动卡工坊**：把回答节选成家庭群、社区群、班级群版行动卡；可复制文字、保存 PNG 图片、打印或存为 PDF。
- **使用边界**：不接入实时天气、预报或预警数据；遇到“明天是什么天气”等天气查询，会先说明这属于天气预报/实况查询、自己的科普与避险定位，再给出可点击的官方天气/预警入口，不会拿城市风险清单答非所问。
- **易用与无障碍**：全站采用玻璃柔光主题与清晰的中文无衬线排版，顶部导航带滑动选中条和快捷抽屉；桌面与手机适配，可采用语音输入（浏览器支持时，需允许同源麦克风权限，不保存录音），也支持大字模式、浏览器朗读、一键复制和键盘操作。
- **双模式**：未配置模型密钥时使用本地知识库；配置 OpenAI 兼容大模型后使用检索增强生成，并在上游失败时自动降级到本地知识库。
- **匿名用户调研（可选）**：`/research` 提供知情同意、前后测、随机分组（工具组/静态阅读组）、SUS 与边界理解问卷；研究者通过受口令保护的后台查看汇总和导出匿名 CSV。

![暴雨红色预警问答](docs/screenshots/03-chat-rainstorm-red-desktop.png)

![行动卡工坊](docs/screenshots/14-action-card-family-desktop.png)

![行动卡导出 PNG](docs/screenshots/18-action-card-export.png)

## 在线体验说明

当前公网实例运行在 Render 免费 Web Service（Singapore，Node.js 22），采用**本地知识库模式**：不需要模型密钥或模型费用，也不会把用户问题发送给第三方模型。

免费实例闲置约 15 分钟后会休眠，下一次访问约需 30–60 秒唤醒，之后可正常使用。它不依赖任何人的个人电脑；如用于正式调研或长期服务，可升级托管实例或迁移到其他 Node.js 托管平台。

## 匿名调研模式

- 参与者入口：<https://ganxiang-weather.onrender.com/research>（首页页脚也有“参与匿名调研”链接）。
- 研究管理看板：`/admin/research`，需要部署时设置的 `RESEARCH_ADMIN_TOKEN` 口令登录；不在公开导航中展示。
- 流程：知情同意 → 前测 10 题 → 系统随机分配到工具组（使用赣象卫士）或静态阅读组 → 后测相同的 10 题 → 来源/边界、SUS、信任与转发意愿 → 匿名背景信息。
- 只对明确同意的研究参与者记录答案、用时和匿名操作事件；不保存姓名、手机号、微信号、精确住址或用户在赣象卫士里的对话原文。调研记录存储在私有 PostgreSQL 数据库中，不写入公开仓库。
- 未配置 `DATABASE_URL`、`pg` 依赖不可用或未导入私有题库时，主问答仍可运行，调研页面会提示暂未开放。
- 题库、标准答案和管理口令都不在公开仓库中；它们由部署者在私有环境配置。`RESEARCH_OPEN=0` 可关闭新一轮答卷入口，`RESEARCH_COOKIE_SECURE=1` 应用于 HTTPS 部署。

## 本地运行

要求 Node.js 20 或更高版本。首次运行先安装依赖（调研模块使用 `pg`）：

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
| `RATE_LIMIT_PER_MINUTE` | `50` | 每个 IP 每分钟问答请求上限；设为 `0` 关闭 |
| `TRUST_PROXY` | 空 | 仅在可信反向代理后设置为 `1`，按真实客户端 IP 限流 |
| `DATABASE_URL` | 空 | 可选匿名调研的 PostgreSQL 连接串；留空时调研不可用，主产品正常 |
| `RESEARCH_ADMIN_TOKEN` | 空 | 研究管理看板口令；至少 16 个字符，只放在服务端环境变量中 |
| `RESEARCH_OPEN` | 未设置为 `0` 时开放 | 设为 `0` 关闭新的匿名调研答卷入口 |
| `RESEARCH_COOKIE_SECURE` | 空 | HTTPS 部署建议设为 `1`，管理会话 Cookie 仅通过 HTTPS 发送 |

## 测试

```powershell
npm test
```

当前包含 29 个 Node.js 自动化测试，覆盖知识库结构、检索、问句理解、本地回答、天气预报查询护栏、实时护栏、拒答、API 校验、限流、路径安全、大模型模拟与降级、行动卡数据层、玻璃柔光主题与导航动效挂点，以及匿名调研的同意与分组、前后测、事件权限、管理登录、汇总与 CSV 导出。另用真实 Chrome 验证了桌面、手机和公网地址下的问答、来源、行动卡及导出流程，并实测匿名调研完整流程。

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
│   ├── action-card.js        # 行动卡数据层
│   ├── action-card-image.js  # 本地 Canvas PNG 导出
│   ├── research.*            # 匿名调研页面、样式与前端流程
│   ├── research-admin.*      # 受口令保护的研究看板
│   ├── research-bridge.js    # 仅研究链接下记录匿名操作事件
│   └── favicon.svg
├── test/                     # 29 个自动化测试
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
