<#
.SYNOPSIS
  一键安装「对话文件快捷卡片」（file-opener）插件到当前 Windows 电脑的 Antigravity 全局插件目录。
#>
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$repoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$destRoot = Join-Path $env:USERPROFILE '.gemini\config\plugins\file-opener'

Write-Host "=== 安装 Antigravity 插件：file-opener ===" -ForegroundColor Cyan

# 若存在旧版 v1 侧栏目录，清理之
$legacySidecars = Join-Path $destRoot 'sidecars'
if (Test-Path $legacySidecars) {
    Remove-Item -Path $legacySidecars -Recurse -Force -ErrorAction SilentlyContinue
}

New-Item -ItemType Directory -Force -Path $destRoot | Out-Null

# 仅拷贝插件运行所需文件（不包含 .git、tests、.allowed-files.json）
foreach ($file in @('plugin.json', 'mcp_config.json', 'README.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md')) {
    $srcFile = Join-Path $repoRoot $file
    if (Test-Path $srcFile) {
        Copy-Item -Path $srcFile -Destination $destRoot -Force
    }
}

foreach ($dir in @('dist', 'rules', 'skills')) {
    $srcDir = Join-Path $repoRoot $dir
    $dstDir = Join-Path $destRoot $dir
    if (Test-Path $dstDir) {
        Remove-Item -Path $dstDir -Recurse -Force
    }
    Copy-Item -Path $srcDir -Destination $destRoot -Recurse -Force
}

# 自动选择本机 Node 运行时：优先 Antigravity 内置 agy-node.cmd，其次系统 node
$nodeCmd = $null
$agyCmd = Get-Command 'agy-node.cmd' -ErrorAction SilentlyContinue
if ($agyCmd) {
    $nodeCmd = 'agy-node.cmd'
} elseif (Test-Path (Join-Path $env:APPDATA 'Antigravity\bin\agy-node.cmd')) {
    $nodeCmd = Join-Path $env:APPDATA 'Antigravity\bin\agy-node.cmd'
} elseif (Get-Command 'node' -ErrorAction SilentlyContinue) {
    $nodeCmd = 'node'
} else {
    $nodeCmd = 'agy-node.cmd'
    Write-Host "提示：暂未在 PATH 中检测到 agy-node.cmd 或 node，将保留默认命令 agy-node.cmd（Antigravity 内置环境通常会自动提供）。" -ForegroundColor Yellow
}

$mcpConfigPath = Join-Path $destRoot 'mcp_config.json'
$mcpConfig = Get-Content -Path $mcpConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json
$mcpConfig.mcpServers.cards.command = $nodeCmd
$jsonText = $mcpConfig | ConvertTo-Json -Depth 6
[System.IO.File]::WriteAllText($mcpConfigPath, ($jsonText + "`n"), (New-Object System.Text.UTF8Encoding($false)))

Write-Host "已安装到: $destRoot" -ForegroundColor Green
Write-Host "MCP 运行时: $nodeCmd" -ForegroundColor Green
Write-Host "`n安装完成！请重启 Antigravity（或刷新 MCP Servers），下一轮对话生成本地文件时即可自动渲染快捷操作卡片。" -ForegroundColor Cyan
