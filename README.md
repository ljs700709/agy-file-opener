# agy-file-opener（Antigravity 对话文件快捷卡片）

一个轻量、零依赖的 **Antigravity 全局 MCP App 插件**，适用于所有新旧对话。

每次在对话中生成或新建本地文件（文档、HTML 报告、图片、脚本、压缩包等）后，助手会在回复中**自动附上一张内联操作卡片**：

* **资源管理器**：在系统文件管理器中定位并高亮选中该文件（Windows `explorer.exe /select`、macOS `open -R`、Linux `xdg-open`）
* **默认应用**：使用系统默认程序直接打开该文件（如网页用浏览器、表格用 Excel、代码/文档用默认编辑器）
* **复制**：一键复制完整本地路径

> 普通纯问答或只读探索不会触发卡片，不打扰日常聊天。

---

## 安装方法

### 方式一：让新电脑上的 Antigravity 帮你安装（最省事）

直接在任意 Antigravity 对话中发送：

```text
请帮我克隆并安装 https://github.com/ljs700709/agy-file-opener
```

### 方式二：手动一键安装

#### Windows（PowerShell）

```powershell
git clone https://github.com/ljs700709/agy-file-opener.git
cd agy-file-opener
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

* 安装脚本会自动将插件部署到 `%USERPROFILE%\.gemini\config\plugins\file-opener\`。
* 自动优先匹配 Antigravity 内置的 `agy-node.cmd`（新电脑即使未单独安装 Node.js 也可直接运行），若没有则回退到系统 `node`。

#### macOS / Linux

```bash
git clone https://github.com/ljs700709/agy-file-opener.git
cd agy-file-opener
bash ./install.sh
```

* 安装位置：`~/.gemini/config/plugins/file-opener/`。

安装完成后，**重启 Antigravity**（或在设置中刷新 MCP Servers）即可生效。

---

## 安全保护机制

1. **白名单校验**：`reveal_file` 与 `open_file` 仅对卡片前端可见（`visibility: ["app"]`），且服务端仅允许操作曾经通过卡片展示过或位于 `~/.gemini/*/brain/` 下的真实存在文件，拒绝任意越权路径。
2. **可执行文件拦截**：`默认应用` 会自动阻止直接运行常见可执行扩展名（`.exe`、`.bat`、`.cmd`、`.com`、`.msi`、`.vbs`、`.vbe`、`.scr`、`.pif`、`.hta`、`.wsf`），这类文件仅保留「资源管理器」定位按钮。

---

## 目录结构

```text
agy-file-opener/
├── .gitignore
├── LICENSE                    # MIT License
├── THIRD_PARTY_NOTICES.md     # @modelcontextprotocol/ext-apps 第三方开源许可说明
├── README.md
├── install.ps1                # Windows 一键安装脚本
├── install.sh                 # macOS / Linux 一键安装脚本
├── plugin.json                # Antigravity 插件清单
├── mcp_config.json            # MCP App 服务配置
├── dist/
│   ├── mcp-server.mjs         # 零依赖 Node MCP App 服务端
│   └── card.html              # 自包含内联操作卡片 UI
├── rules/
│   └── AGENTS.md              # 生成文件后自动展示卡片的全局规则
├── skills/
│   └── file-opener/SKILL.md   # 配套 Skill 说明
└── tests/
    └── verify_mcp.mjs         # 零弹窗端到端 MCP 协议与安全校验测试
```

---

## 本地测试

可在仓库目录运行自动化校验（全程 dry-run，不会弹窗或修改系统）：

```powershell
agy-node.cmd tests/verify_mcp.mjs
# 或使用系统 Node.js 20+：
node tests/verify_mcp.mjs
```

---

## 开源协议

* 本项目代码以 [MIT License](LICENSE) 开源。
* 内联卡片前端基于 `@modelcontextprotocol/ext-apps`（v2.0.4）构建，详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
