#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="/Users/admin/.gemini/antigravity/scratch/yiyao-erhao"
AGENT_DIR="$HOME/Library/LaunchAgents"
UID_NUM="$(id -u)"

mkdir -p "$AGENT_DIR" "$ROOT_DIR/logs"

cp "$ROOT_DIR/deploy/com.yiyao2.morning.plist" "$AGENT_DIR/com.yiyao2.morning.plist"
cp "$ROOT_DIR/deploy/com.yiyao2.close.plist" "$AGENT_DIR/com.yiyao2.close.plist"

# Unload if previously loaded, ignore errors
launchctl bootout "gui/$UID_NUM" "$AGENT_DIR/com.yiyao2.morning.plist" 2>/dev/null || true
launchctl bootout "gui/$UID_NUM" "$AGENT_DIR/com.yiyao2.close.plist" 2>/dev/null || true

launchctl bootstrap "gui/$UID_NUM" "$AGENT_DIR/com.yiyao2.morning.plist"
launchctl bootstrap "gui/$UID_NUM" "$AGENT_DIR/com.yiyao2.close.plist"

echo "✅ 已安装并加载两个 macOS launchd 定时任务："
echo "   - com.yiyao2.morning (工作日 09:25:15 自动执行)"
echo "   - com.yiyao2.close   (工作日 15:05:00 自动执行)"
echo ""
echo "查看任务状态："
echo "   launchctl list | grep com.yiyao2"
echo ""
echo "⚠️ 防休眠定时唤醒配置（需管理员密码，在终端手动执行）："
echo "   sudo pmset repeat wakeorpoweron MTWRF 09:20:00"
echo "   # 如需 09:20-15:10 插电期间防止自动休眠，可配合："
echo "   # sudo pmset -c sleep 0"
