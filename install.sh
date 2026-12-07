#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST_ROOT="${HOME}/.gemini/config/plugins/file-opener"

echo "=== 安装 Antigravity 插件：file-opener ==="

rm -rf "${DEST_ROOT}/sidecars"
mkdir -p "${DEST_ROOT}"

for f in plugin.json mcp_config.json README.md LICENSE THIRD_PARTY_NOTICES.md; do
  if [ -f "${REPO_ROOT}/${f}" ]; then
    cp -f "${REPO_ROOT}/${f}" "${DEST_ROOT}/${f}"
  fi
done

for d in dist rules skills; do
  rm -rf "${DEST_ROOT:?}/${d}"
  cp -R "${REPO_ROOT}/${d}" "${DEST_ROOT}/${d}"
done

NODE_CMD="node"
if command -v agy-node >/dev/null 2>&1; then
  NODE_CMD="agy-node"
elif [ -x "${HOME}/.gemini/antigravity/bin/agy-node" ]; then
  NODE_CMD="${HOME}/.gemini/antigravity/bin/agy-node"
elif ! command -v node >/dev/null 2>&1; then
  echo "提示：未检测到 agy-node 或 node，将使用默认命令 node。" >&2
fi

cat > "${DEST_ROOT}/mcp_config.json" <<EOF
{
  "mcpServers": {
    "cards": {
      "command": "${NODE_CMD}",
      "args": [
        "\${PLUGIN_ROOT}/dist/mcp-server.mjs"
      ],
      "tools": {
        "show_file_actions": {
          "eager": true
        }
      }
    }
  }
}
EOF

echo "已安装到: ${DEST_ROOT}"
echo "MCP 运行时: ${NODE_CMD}"
echo "请重启 Antigravity（或刷新 MCP Servers），下一轮对话生成本地文件时即可生效。"
