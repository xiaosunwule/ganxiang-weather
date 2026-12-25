# 赣象卫士

> 看懂预警，知道怎么避险。

面向江西公众的气象灾害科普智能问答助手：把预警信号翻译成听得懂的语言，告诉你**现在就这样做**、**这些事别做**，并生成可转发的行动卡。

- **在线体验**：https://ganxiang-weather.onrender.com/
- **公开仓库**：https://github.com/xiaosunwule/ganxiang-weather
- **技术栈**：原生 HTML / CSS / JavaScript + Node.js 内置模块；无第三方运行依赖、无数据库、无构建步骤

![首页](docs/screenshots/01-home-desktop.png)

## 主要功能

- **气象问答**：中文 BM25 检索增强回答，覆盖 18 个气象与风险主题、52 个分级信号、23 条专题、40 个公开来源、93 个知识切片。
- **明确行动**：回答按“先看懂 / 现在就这样做 / 这些事别做”组织，并附“给家人的三句话”。
- **来源可查**：每条回答可展开引用；知识来源以 `data/sources.json` 中的公开官方资料为准。
- **行动卡工坊**：把回答节选成家庭群、社区群、班级群版行动卡；可复制文字、保存 PNG 图片、打印或存为 PDF。
- **使用边界**：不接入实时天气、预报或预警数据；对实时问题明确说明查不到，并引导至官方渠道。
- **易用与无障碍**：桌面与手机适配，大字模式、浏览器朗读、一键复制、键盘操作。
- **双模式**：未配置模型密钥时使用本地知识库；配置 OpenAI 兼容大模型后使用检索增强生成，并在上游失败时自动降级到本地知识库。

![暴雨红色预警问答](docs/screenshots/03-chat-rainstorm-red-desktop.png)

![行动卡工坊](docs/screenshots/14-action-card-family-desktop.png)

![行动卡导出 PNG](docs/screenshots/18-action-card-export.png)

## 在线体验说明

当前公网实例运行在 Render 免费 Web Service（Singapore，Node.js 22），采用**本地知识库模式**：不需要模型密钥或模型费用，也不会把用户问题发送给第三方模型。

免费实例闲置约 15 分钟后会休眠，下一次访问约需 30–60 秒唤醒，之后可正常使用。它不依赖任何人的个人电脑；如用于正式调研或长期服务，可升级托管实例或迁移到其他 Node.js 托管平台。

## 本地运行

要求 Node.js 20 或更高版本，运行时不需安装第三方依赖。

```powershell
cd ganxiang-weather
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

## 测试

```powershell
npm test
```

当前包含 20 个 Node.js 自动化测试，覆盖知识库结构、检索、问句理解、本地回答、实时护栏、拒答、API 校验、限流、路径安全、大模型模拟与降级，以及行动卡数据层。另用真实 Chrome 验证了桌面、手机和公网地址下的问答、来源、行动卡及导出流程。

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
│   └── llm.js                # 可选大模型客户端、提示词与输出解析
├── data/
│   ├── hazards.json          # 18 个主题、52 个分级信号
│   ├── faqs.json             # 23 条专题问答
│   ├── cities.json           # 江西 11 个设区市提示
│   └── sources.json          # 40 个公开来源
├── public/
│   ├── index.html
│   ├── styles.css
│   ├── app.js
│   ├── action-card.js        # 行动卡数据层
│   ├── action-card-image.js  # 本地 Canvas PNG 导出
│   └── favicon.svg
├── test/                     # 20 个自动化测试
├── docs/screenshots/         # 页面截图
├── start.bat                 # Windows 启动脚本
├── .env.example
├── .node-version
├── render.yaml               # Render 部署配置
└── package.json
```

## 部署

公网服务托管在 Render，部署源为仓库 `main` 分支。每次更新后，在 Render Dashboard 点击 **Manual Deploy**（或通过 Render API 触发），待部署状态变为 `live`；本服务没有配置推送即自动上线的 webhook。健康检查地址：

`https://ganxiang-weather.onrender.com/api/health`

如部署到其他平台，只需 Node.js 20+、设置 `HOST=0.0.0.0` 与平台提供的 `PORT`，用 `node server.js` 启动即可；在可信反向代理后可设置 `TRUST_PROXY=1`。

## 免责声明

本作品是气象科普与通用避险建议工具，不是官方预警发布、实时天气查询或应急指挥系统。出现人员被困、落水、触电、呼吸困难等紧急情况，请立即拨打 110 / 119 / 120。
