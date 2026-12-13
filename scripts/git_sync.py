#!/usr/bin/env python3
"""Safe Git commit and push helper for pushing daily JSON updates to GitHub / Cloudflare Pages."""
from __future__ import annotations

import subprocess
from pathlib import Path
from typing import Any, Dict, List, Optional


def _run_git(repo_dir: Path, args: List[str]) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["git", "-C", str(repo_dir)] + args,
        capture_output=True,
        text=True,
        check=False,
    )


def git_commit_and_push(
    repo_dir: Path,
    message: str,
    files: Optional[List[str]] = None,
    push: bool = True,
) -> Dict[str, Any]:
    """Stage specified files, commit if staged diff is non-empty, and push if origin exists."""
    if not (repo_dir / ".git").exists():
        return {"ok": False, "committed": False, "pushed": False, "detail": "未初始化 Git 仓库，跳过同步"}

    targets = files if files else ["data"]
    add_res = _run_git(repo_dir, ["add"] + targets)
    if add_res.returncode != 0:
        return {"ok": False, "committed": False, "pushed": False, "detail": add_res.stderr.strip()}

    diff_res = _run_git(repo_dir, ["diff", "--cached", "--quiet"])
    committed = False
    if diff_res.returncode == 1:
        commit_res = _run_git(repo_dir, ["commit", "-m", message])
        if commit_res.returncode != 0:
            return {"ok": False, "committed": False, "pushed": False, "detail": commit_res.stderr.strip()}
        committed = True

    if not push:
        return {"ok": True, "committed": committed, "pushed": False, "detail": "已本地提交（按 --no-push 跳过推送）" if committed else "无数据变更"}

    remote_res = _run_git(repo_dir, ["remote", "get-url", "origin"])
    if remote_res.returncode != 0:
        return {"ok": True, "committed": committed, "pushed": False, "detail": "未配置 GitHub 远程仓库 origin，仅本地提交"}

    push_res = _run_git(repo_dir, ["push"])
    if push_res.returncode != 0:
        return {"ok": False, "committed": committed, "pushed": False, "detail": f"git push 失败: {push_res.stderr.strip()}"}

    return {"ok": True, "committed": committed, "pushed": True, "detail": "已自动 commit 并推送至 GitHub / Cloudflare Pages"}
