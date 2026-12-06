"""Shared Node subprocess runner for testing Google Apps Script (`Code.cjs`) from Python.

Because `Code.cjs` exceeds Linux's 128 KiB `MAX_ARG_STRLEN` limit, passing the script source
through argv (`node -e ...`) or environment variables raises `E2BIG`. All Python-to-`Code.cjs`
syntax checks and runtime probes must go through this module using stdin or temporary files.
"""

from __future__ import annotations

import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from typing import Any


_DOPOST_SANDBOX_HEADER = """
const fs = require("node:fs");
const vm = require("node:vm");
const appsScriptCode = fs.readFileSync(0, "utf8");
const writtenRows = [];
const mockSheet = {
  getRange(a1OrRow) {
    if (a1OrRow === "B:B") {
      return { getValues: () => [["hcad_num"]] };
    }
    if (a1OrRow === "B6") {
      return { getValue: () => "test-passkey" };
    }
    return {
      getValues: () => [["hcad_num"]],
      getValue: () => "test-passkey",
      setValues(rows) { writtenRows.push(rows[0]); },
    };
  },
};
const sandbox = {
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  SpreadsheetApp: {
    getActiveSpreadsheet: () => ({
      getOwner: () => ({ getEmail: () => "admin@preservationhouston.org" }),
      getEditors: () => [],
      getSheetByName: () => mockSheet,
      insertSheet: () => mockSheet,
    }),
  },
  ContentService: {
    MimeType: { JSON: "application/json", CSV: "text/csv" },
    createTextOutput(txt) { return { text: txt, setMimeType() { return this; } }; },
  },
  UrlFetchApp: { fetch: () => ({ getResponseCode: () => 400 }) },
  JSON, String, Number, Boolean, Date, RegExp, Math, isFinite, encodeURIComponent,
};
vm.createContext(sandbox);
vm.runInContext(appsScriptCode, sandbox);
function post(payload) {
  const before = writtenRows.length;
  sandbox.doPost({ postData: { contents: JSON.stringify(payload) } });
  return writtenRows[before];
}
"""


def _node_bin() -> str:
    return shutil.which("node") or "node"


def check_apps_script_syntax(apps_script_code: str) -> subprocess.CompletedProcess[str]:
    """Verify `Code.cjs` passes `node --check` via a temp file (avoiding `MAX_ARG_STRLEN`)."""
    with tempfile.TemporaryDirectory(prefix="apps_script_syntax_") as td:
        script_path = Path(td) / "Code.gs.js"
        script_path.write_text(apps_script_code, encoding="utf-8")
        return subprocess.run(
            [_node_bin(), "--check", str(script_path)],
            capture_output=True,
            text=True,
            check=False,
        )


def run_apps_script_probe(
    apps_script_code: str,
    probe_js: str,
    *,
    env: dict[str, str] | None = None,
    check: bool = True,
) -> subprocess.CompletedProcess[str]:
    """Execute `apps_script_code` followed by `probe_js` in Node via a temp `.cjs` file."""
    with tempfile.TemporaryDirectory(prefix="apps_script_probe_") as td:
        probe_path = Path(td) / "Code.probe.cjs"
        probe_path.write_text(apps_script_code + "\n" + probe_js, encoding="utf-8")
        run_env = {"PATH": os.environ.get("PATH", "/usr/local/bin:/usr/bin:/bin")}
        if env:
            run_env.update(env)
        return subprocess.run(
            [_node_bin(), str(probe_path)],
            env=run_env,
            capture_output=True,
            text=True,
            check=check,
        )


def run_apps_script_dopost_probe(
    apps_script_code: str,
    body_js: str,
    *,
    env: dict[str, str] | None = None,
) -> Any:
    """Run `apps_script_code` inside a mocked `doPost` VM sandbox via stdin and parse JSON stdout."""
    run_env = {"PATH": os.environ.get("PATH", "/usr/local/bin:/usr/bin:/bin")}
    if env:
        run_env.update(env)
    proc = subprocess.run(
        [_node_bin(), "-e", _DOPOST_SANDBOX_HEADER + "\n" + body_js],
        input=apps_script_code,
        env=run_env,
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(proc.stdout)
