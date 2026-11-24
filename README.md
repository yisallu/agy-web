# AGY Web

**Antigravity CLI (`agy`) 原生浏览器工作台** —— 类似 `pi-web` 的现代多会话开发界面，100% 直驱官方原生 `agy acp` 持久协议进程，零第三方反代与账号劫持。

## 核心特性

- **原生持久 `agy acp` 流式引擎**
  - 常驻 Agent Client Protocol 守护进程，续聊初始化仅 ~20ms（彻底告别每轮冷启动）。
  - 实时流式推送思考过程（`agent_thought_chunk`）、正文回复、语义化工具调用卡片（命令 / 文件读写 / 检索 / 联网 / 子代理）与实时上下文窗口占用。
  - 支持运行中一键安全中止（`session/cancel`）。
- **丝滑实时测速 & 精确缓存统计**
  - 100ms 滑动窗口实时显示输出速率（彩色 `t/s` 速度胶囊）、已生成 token 数与首字延迟（TTFT）。
  - 精确区分「总输入（含缓存）」「未命中新输入」「缓存读取」与实时命中率进度条。
- **真实后端模型 ID 透明检视（可选开关）**
  - 直接解析 `~/.gemini/antigravity-cli/conversations/<id>.db` 中的 `gen_metadata`，识别实际路由的后端端点模型与内部枚举（如降速/变体模型自动高亮提示）；在「控制中心 → 界面偏好」中可自由开关常驻展示。
- **原生历史会话接管与编辑重生**
  - 直读 `~/.gemini/antigravity-cli/conversation_summaries.db`（支持 FTS5 全文检索）与 `transcript.jsonl`，可按「工作区」或「时间」分组浏览并一键恢复终端里跑过的任意历史会话。
  - 支持原地**编辑已发出的消息并分支重新生成**、多处一键**复制对话 ID / 日志路径**、多标签页并行对话。
- **完整工作区检视器 & 生态控制中心**
  - 右侧面板集成：目录树浏览器、代码/Markdown/图片预览与在线编辑、Git 状态与彩色 Unified Diff 查看、会话 Artifacts 查看。
  - 输入栏支持：分组可搜索模型切换、推理深度（Effort）、权限模式、`/` 斜杠命令与自定义 Skills 补全、`@` 文件路径补全、拖拽/粘贴上传文件。
  - 控制中心集成：MCP 服务器、Plugins、Skills、定时自动更新（`agy update`）与可选 `agy-switch` 多账号热切。
- **三套精雕主题 + 内置安全登录门控**
  - 内置 **Obsidian（曜石暗色）**、**Daylight（晨光浅色）**、**Starfield（星海深空）** 三套主题。
  - 支持配置环境变量 `AGY_WEB_PASSWORD` 或 `AGY_WEB_PASSWORD_FILE` 启用内置 HMAC HttpOnly Cookie 登录保护（400 天有效）。

---

## 环境要求

- 已安装并登录官方 [Antigravity CLI (`agy`)](https://antigravity.google/docs/getting-started)
- Python 3.11+
- Node.js 20+（仅首次构建前端静态资源时需要）

---

## 快速开始（本地运行）

```bash
# 1. 克隆仓库
git clone https://github.com/yisallu/agy-web.git
cd agy-web

# 2. 安装 Python 后端依赖
python3 -m venv .venv
source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r server/requirements.txt

# 3. 构建前端静态资源
cd frontend
npm install
npm run build
cd ..

# 4. 启动服务（默认监听 127.0.0.1:30165）
uvicorn server.main:app --host 127.0.0.1 --port 30165
```

打开浏览器访问 `http://127.0.0.1:30165` 即可使用。

> Windows PowerShell 也可以直接运行 `.\start-local.ps1` 一键构建并启动。

---

## Linux 服务器部署（systemd + Nginx）

1. 将项目放置于 `/opt/agy-web` 并按上述步骤创建 `.venv` 和构建 `frontend/dist`。
2. 如需开启访问密码（强烈建议公网访问时开启）：
   ```bash
   printf 'your-strong-password\n' > /opt/agy-web/.agy-web-password
   chmod 600 /opt/agy-web/.agy-web-password
   ```
3. 安装 systemd 服务与定时自动更新器：
   ```bash
   cp deploy/agy-web.service.example /etc/systemd/system/agy-web.service
   # 如开启密码，编辑 /etc/systemd/system/agy-web.service 取消 AGY_WEB_PASSWORD_FILE 注释
   cp deploy/agy-update.service.example /etc/systemd/system/agy-update.service
   cp deploy/agy-update.timer /etc/systemd/system/agy-update.timer

   systemctl daemon-reload
   systemctl enable --now agy-web agy-update.timer
   ```
4. 配置 Nginx 反向代理（参考 `deploy/nginx.conf.example`，务必保留 `proxy_buffering off;` 以确保 SSE 实时流式输出）。

---

## 环境变量说明

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `AGY_BIN` | 自动探测 `agy` | 指定 `agy` 可执行文件路径 |
| `AGY_CLI_DIR` | `~/.gemini/antigravity-cli` | Antigravity CLI 数据目录 |
| `AGY_WEB_DEFAULT_CWD` | `/root` (Linux) / 当前目录 | 新建会话默认工作区目录 |
| `AGY_WEB_PASSWORD` | 空（不启用） | 直接设置登录密码 |
| `AGY_WEB_PASSWORD_FILE` | 空（不启用） | 从权限受限的文件读取登录密码 |
| `AGY_UPDATE_STATUS_FILE` | `~/.agy-web/update_status.json` | 定时更新历史记录文件路径 |

---

## 快捷键

| 快捷键 | 功能 |
| --- | --- |
| `Ctrl + K` | 聚焦左侧历史会话全文搜索 |
| `Ctrl + N` | 新建独立会话标签页 |
| `Ctrl + B` | 展开 / 收起左侧会话栏 |
| `Ctrl + J` | 展开 / 收起右侧文件与 Git 检视器 |
| `/` 或 `@` | 在输入框呼出斜杠命令 / 工作区文件补全 |

---

## License

[MIT](./LICENSE)
