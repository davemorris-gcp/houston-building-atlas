"""Cross-language Apps Script v14 <-> setup_admin_sheet.py parity, monitoring model parity,
and repository hygiene/privacy policy tests (PY-1, PY-2, PY-3, REG-5, REG-7).
"""

from __future__ import annotations

import json
from pathlib import Path
import subprocess
from typing import Any

from atlas_pipeline.parcel_monitoring_model import (
    has_pending_screener_recommendation,
    normalize_parcel_record,
)
from atlas_pipeline.setup_admin_sheet import (
    ADMIN_HUB_SHEET_UX_CONTRACT_PATH,
    APPS_SCRIPT_CODE,
    HUMAN_SHEET_UX_SPECS,
    MACHINE_SYSTEM_TABS,
    build_human_sheet_ux_requests,
    main as setup_admin_sheet_main,
)

REPO_ROOT = Path(__file__).resolve().parents[2]
CODE_CJS_PATH = REPO_ROOT / "pipeline" / "atlas_pipeline" / "apps_script" / "Code.cjs"


def _load_code_cjs_v14_specs() -> dict[str, Any]:
    script = (
        f"const exp = require({json.dumps(str(CODE_CJS_PATH))});"
        "console.log(JSON.stringify({"
        "  version: exp.APPS_SCRIPT_VERSION,"
        "  rolesHidden: exp.TABLE_REGISTRY._Monitoring_Roles.hidden,"
        "  humanSpecs: exp.ADMIN_HUB_HUMAN_SHEET_SPECS,"
        "  machineTabs: exp.ADMIN_HUB_MACHINE_TABS,"
        "  checkboxHeaders: exp.CHECKBOX_BOOLEAN_HEADERS,"
        "}));"
    )
    proc = subprocess.run(
        ["node", "-e", script],
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(proc.stdout)


def test_py1_setup_admin_sheet_and_code_cjs_v14_tab_spec_parity() -> None:
    """PY-1 & MOD-3: 1:1 parity between setup_admin_sheet.py and Code.cjs v14 human/machine tab contracts."""
    js_specs = _load_code_cjs_v14_specs()
    assert js_specs["version"] == "14"
    assert js_specs["rolesHidden"] is False
    assert js_specs["checkboxHeaders"] == {"active": True}

    py_human_names = [s["sheetName"] for s in HUMAN_SHEET_UX_SPECS]
    js_human_names = [s["sheetName"] for s in js_specs["humanSpecs"]]
    assert py_human_names == js_human_names, (
        f"Human tab list drift between Python ({py_human_names}) and Code.cjs ({js_human_names})"
    )
    assert js_specs["machineTabs"] == MACHINE_SYSTEM_TABS, (
        f"Machine tab list drift between Python ({MACHINE_SYSTEM_TABS}) and Code.cjs ({js_specs['machineTabs']})"
    )
    # No tab may appear in both human visible and machine hidden sets
    assert set(py_human_names).isdisjoint(set(MACHINE_SYSTEM_TABS))
    # Core human curation tabs and Admin Hub must stay visible
    for required_visible in (
        "Admin_Hub_&_Quick_Filter",
        "_Monitoring_Roles",
        "Areas",
        "Pending_Submissions",
        "Field_Surveys",
        "Missing_Landmark_PDFs_TPIA",
        "1927_Cutoff_Triage",
        "Historical_Audit_Queue",
        "HAHC_Landmark_Candidates",
        "Good_Brick_Awards",
        "Building_Photos",
        "Lost_Houston_Catalog",
    ):
        assert required_visible in py_human_names

    # Canonical JSON contract matches Python exports and Code.cjs ES5 literal 1:1 (including headerBg, headerFg, freezeRows)
    contract = json.loads(ADMIN_HUB_SHEET_UX_CONTRACT_PATH.read_text(encoding="utf-8"))
    assert contract["version"] == "14"
    assert contract["human_sheet_ux_specs"] == HUMAN_SHEET_UX_SPECS
    assert contract["machine_system_tabs"] == MACHINE_SYSTEM_TABS

    # Per-tab colors, header styling, freezeRows, validations, notes, and conditional formatting rules match 1:1
    for py_spec, js_spec in zip(HUMAN_SHEET_UX_SPECS, js_specs["humanSpecs"]):
        assert py_spec["sheetName"] == js_spec["sheetName"]
        assert py_spec.get("tabColor") == js_spec.get("tabColor")
        assert py_spec.get("headerBg") == js_spec.get("headerBg")
        assert py_spec.get("headerFg") == js_spec.get("headerFg")
        assert py_spec.get("freezeRows") == js_spec.get("freezeRows")
        assert bool(py_spec.get("preserveLayout", False)) == bool(js_spec.get("preserveLayout", False))
        assert py_spec.get("columns", {}) == js_spec.get("columns", {})
        assert py_spec.get("conditionalFormats", []) == js_spec.get("conditionalFormats", [])


def test_py1_build_human_sheet_ux_requests_two_phase_header_keyed_and_idempotent() -> None:
    """PY-1 & REG-5: build_human_sheet_ux_requests reveals human tabs first, locates columns by header, and replaces CFs idempotently."""
    sheet_ids = {
        "Admin_Hub_&_Quick_Filter": 100,
        "_Monitoring_Roles": 101,
        "Areas": 102,
        "Parcels": 201,
        "Plat_&_Watchlist_Sync": 202,
        "_Staff_User_State": 203,
    }
    # Deliberately reorder columns on _Monitoring_Roles to prove header-keyed lookup
    headers = {
        "_Monitoring_Roles": ["updated_at", "active", "assigned_areas", "role", "email", "display_label"],
        "Areas": ["area_id", "name", "area_type", "priority_status", "dev_period_confidence", "assigned_screeners"],
    }
    reqs = build_human_sheet_ux_requests(
        sheet_ids,
        headers,
        existing_cf_count_by_name={"_Monitoring_Roles": 4, "Areas": 3},
    )

    # Phase 1 reveal requests appear strictly BEFORE Phase 2 hide requests
    reveal_indices = [
        idx
        for idx, r in enumerate(reqs)
        if "updateSheetProperties" in r and r["updateSheetProperties"]["properties"].get("hidden") is False
    ]
    hide_indices = [
        idx
        for idx, r in enumerate(reqs)
        if "updateSheetProperties" in r and r["updateSheetProperties"]["properties"].get("hidden") is True
    ]
    assert reveal_indices and hide_indices
    assert max(reveal_indices) < min(hide_indices), "All human tabs must be revealed before hiding any machine tab"

    # Admin_Hub_&_Quick_Filter is never hidden
    hidden_sids = {
        r["updateSheetProperties"]["properties"]["sheetId"]
        for r in reqs
        if "updateSheetProperties" in r and r["updateSheetProperties"]["properties"].get("hidden") is True
    }
    assert 100 not in hidden_sids
    assert {201, 202, 203}.issubset(hidden_sids)

    # Header-keyed validation: 'active' checkbox is at reordered column index 1, starting at row index 1 (Row 2)
    dv_reqs = [r["setDataValidation"] for r in reqs if "setDataValidation" in r]
    checkbox_reqs = [
        dv
        for dv in dv_reqs
        if dv["range"]["sheetId"] == 101 and dv["rule"]["condition"]["type"] == "BOOLEAN"
    ]
    assert len(checkbox_reqs) == 1
    assert checkbox_reqs[0]["range"]["startColumnIndex"] == 1
    assert checkbox_reqs[0]["range"]["startRowIndex"] == 1  # Row 2+, never header row 0

    # Existing conditional formats are deleted before adding new rules (idempotency)
    del_cf_101 = [
        r for r in reqs if "deleteConditionalFormatRule" in r and r["deleteConditionalFormatRule"]["sheetId"] == 101
    ]
    add_cf_101 = [
        r
        for r in reqs
        if "addConditionalFormatRule" in r
        and r["addConditionalFormatRule"]["rule"]["ranges"][0]["sheetId"] == 101
    ]
    assert len(del_cf_101) == 4
    assert len(add_cf_101) == 4

    # Header styling repeatCell emitted for non-preserveLayout tabs (_Monitoring_Roles & Areas)
    hdr_style_sids = {
        r["repeatCell"]["range"]["sheetId"]
        for r in reqs
        if "repeatCell" in r and r["repeatCell"]["range"].get("startRowIndex") == 0
    }
    assert {101, 102}.issubset(hdr_style_sids)


def test_py1_build_human_sheet_ux_requests_small_rows_partial_headers_and_main_wiring(tmp_path: Path) -> None:
    """PY-1 (Review fixes): endRowIndex respects max_rows < 201, missing CF columns keep contiguous indices, and main() wires all 23 tabs."""
    # 1. Small max_rows_by_name (< 201) never overflows GridRange.endRowIndex, and partial headers emit contiguous CF indices [0, 1]
    reqs = build_human_sheet_ux_requests(
        {"_Monitoring_Roles": 301, "Missing_Landmark_PDFs_TPIA": 302},
        {"_Monitoring_Roles": ["email", "active"], "Missing_Landmark_PDFs_TPIA": ["status"]},
        max_rows_by_name={"_Monitoring_Roles": 50, "Missing_Landmark_PDFs_TPIA": 200},
        existing_cf_count_by_name={"_Monitoring_Roles": 2},
    )
    dv_by_sid = {}
    for r in reqs:
        if "setDataValidation" in r:
            rng = r["setDataValidation"]["range"]
            dv_by_sid.setdefault(rng["sheetId"], []).append(rng["endRowIndex"])
    assert dv_by_sid[301] == [50], f"Expected endRowIndex clamped to 50, got {dv_by_sid[301]}"
    assert dv_by_sid[302] == [200], f"Expected endRowIndex clamped to 200, got {dv_by_sid[302]}"

    cf_indices = [
        r["addConditionalFormatRule"]["index"]
        for r in reqs
        if "addConditionalFormatRule" in r
        and r["addConditionalFormatRule"]["rule"]["ranges"][0]["sheetId"] == 301
    ]
    assert cf_indices == [0, 1], f"Missing 'role' column must still emit contiguous CF indices [0, 1], got {cf_indices}"
    for r in reqs:
        if "addConditionalFormatRule" in r:
            assert r["addConditionalFormatRule"]["rule"]["ranges"][0]["endRowIndex"] == 50

    # 2. When no CF column exists in headers, deleteConditionalFormatRule is NOT emitted
    no_cf_reqs = build_human_sheet_ux_requests(
        {"_Monitoring_Roles": 301},
        {"_Monitoring_Roles": ["email", "display_label"]},
        existing_cf_count_by_name={"_Monitoring_Roles": 3},
    )
    assert not any("deleteConditionalFormatRule" in r for r in no_cf_reqs)

    # 2b. On a 1-row header-only sheet, frozenRowCount and row-2+ validations/CFs are skipped
    one_row_reqs = build_human_sheet_ux_requests(
        {"_Monitoring_Roles": 301},
        {"_Monitoring_Roles": ["email", "role", "active"]},
        max_rows_by_name={"_Monitoring_Roles": 1},
    )
    assert not any("setDataValidation" in r or "addConditionalFormatRule" in r for r in one_row_reqs)
    for r in one_row_reqs:
        if "updateSheetProperties" in r:
            assert "frozenRowCount" not in r["updateSheetProperties"]["fields"]

    # 3. setup_admin_sheet.main() wires build_human_sheet_ux_requests across all 23 tabs via --spreadsheet-metadata
    all_tab_names = [s["sheetName"] for s in HUMAN_SHEET_UX_SPECS] + list(MACHINE_SYSTEM_TABS)
    meta_path = tmp_path / "sheet_meta.json"
    meta_path.write_text(
        json.dumps(
            {
                "sheet_id_by_name": {name: 1000 + idx for idx, name in enumerate(all_tab_names)},
                "headers_by_name": {
                    "_Monitoring_Roles": ["email", "role", "assigned_areas", "display_label", "active", "updated_at"],
                    "Areas": ["area_id", "name", "area_type", "priority_status", "dev_period_confidence", "assigned_screeners"],
                },
                "max_rows_by_name": {"_Monitoring_Roles": 120, "Areas": 150},
            }
        ),
        encoding="utf-8",
    )
    out_dir = tmp_path / "out"
    setup_admin_sheet_main(["--output-dir", str(out_dir), "--spreadsheet-metadata", str(meta_path)])
    raw_batch = json.loads((out_dir / "admin_raw_batch.json").read_text(encoding="utf-8"))["requests"]
    roles_sid = 1000 + all_tab_names.index("_Monitoring_Roles")
    parcels_sid = 1000 + all_tab_names.index("Parcels")
    assert any(
        r.get("updateSheetProperties", {}).get("properties", {}).get("sheetId") == roles_sid
        and r["updateSheetProperties"]["properties"].get("hidden") is False
        for r in raw_batch
    ), "main() must emit v14 visible updateSheetProperties for _Monitoring_Roles"
    assert any(
        r.get("updateSheetProperties", {}).get("properties", {}).get("sheetId") == parcels_sid
        and r["updateSheetProperties"]["properties"].get("hidden") is True
        for r in raw_batch
    ), "main() must emit v14 hidden updateSheetProperties for Parcels"
    assert any(
        r.get("setDataValidation", {}).get("range", {}).get("sheetId") == roles_sid
        and r["setDataValidation"]["rule"]["condition"]["type"] == "BOOLEAN"
        for r in raw_batch
    ), "main() must emit native checkbox validation for _Monitoring_Roles.active"


def test_py2_cross_runtime_screener_recommendation_and_dismissal_parity() -> None:
    """PY-2: parcel_monitoring_model.py matches JS parcelMonitoringModel.js on pending recommendations & dismissal states."""
    samples = [
        {
            "parcel_id": "0621100000014",
            "review_status": "screener_recommended",
            "recommended_outcome": "act",
            "recommended_significance": "high",
        },
        {
            "parcel_id": "0621100000015",
            "review_status": "assessed",
            "significance_level": "high",
            "recommended_outcome": "watch",
            "recommended_significance": "moderate",
        },
        {
            "parcel_id": "0621100000016",
            "review_status": "assessed",
            "significance_level": "high",
            "recommended_outcome": "",
            "recommended_significance": "",
        },
        {
            "parcel_id": "0621100000017",
            "review_status": "not_reviewed",
            "recommended_outcome": "",
            "recommended_significance": "",
        },
    ]
    js_script = (
        f"import {{ hasPendingScreenerRecommendation, normalizeParcelRecord }} "
        f"from {(REPO_ROOT / 'app/js/parcelMonitoringModel.js').as_uri()!r};"
        f"const samples = {json.dumps(samples)};"
        "console.log(JSON.stringify(samples.map(s => {"
        "  const norm = normalizeParcelRecord(s);"
        "  return { pid: norm.parcel_id, pending: hasPendingScreenerRecommendation(norm), att: norm.attention_level };"
        "})));"
    )
    proc = subprocess.run(
        ["node", "--input-type=module", "-e", js_script],
        capture_output=True,
        text=True,
        check=True,
    )
    js_rows = json.loads(proc.stdout)
    for sample, js_row in zip(samples, js_rows):
        py_norm = normalize_parcel_record(sample)
        assert has_pending_screener_recommendation(py_norm) is js_row["pending"]
        assert py_norm["attention_level"] == js_row["att"]


def test_py3_zero_forbidden_dashes_and_double_quotes_in_v14_sources() -> None:
    """PY-3 & SA-2: Apps Script v14 and core F0-F13 modified files contain zero em/en-dashes and zero double quotes in Code.cjs."""
    assert '"' not in APPS_SCRIPT_CODE
    assert "\u2014" not in APPS_SCRIPT_CODE
    assert "\u2013" not in APPS_SCRIPT_CODE

    checked_paths = [
        REPO_ROOT / "app" / "js" / "monitoringAuthClient.js",
        REPO_ROOT / "app" / "js" / "platCardFlowHelpers.js",
        REPO_ROOT / "app" / "js" / "monitoringWorkbenchUi.js",
        REPO_ROOT / "app" / "js" / "spatialContextThumbnails.js",
        REPO_ROOT / "app" / "plat-monitor.html",
        REPO_ROOT / "app" / "styles" / "index.css",
        REPO_ROOT / "pipeline" / "atlas_pipeline" / "contracts" / "admin_hub_sheet_ux_contract.json",
        REPO_ROOT / "pipeline" / "atlas_pipeline" / "setup_admin_sheet.py",
        REPO_ROOT / "docs" / "GOOGLE_SHEETS_AND_CITY_DIRECTORY_GUIDE.md",
        REPO_ROOT / "tests" / "unit" / "post_walkthrough_ux_and_v14.test.mjs",
    ]
    for p in checked_paths:
        text = p.read_text(encoding="utf-8")
        assert "\u2014" not in text, f"Found forbidden U+2014 em-dash in {p.relative_to(REPO_ROOT)}"
        assert "\u2013" not in text, f"Found forbidden U+2013 en-dash in {p.relative_to(REPO_ROOT)}"
