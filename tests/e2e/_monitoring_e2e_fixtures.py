"""Shared synthetic fixtures and Code.cjs-parity webhook mocks for monitoring E2E tests."""

from __future__ import annotations

import json
import sys
import time
from collections.abc import Callable
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

REPO_ROOT = Path(__file__).resolve().parents[2]
PIPELINE_DIR = REPO_ROOT / "pipeline"
if str(PIPELINE_DIR) not in sys.path:
    sys.path.insert(0, str(PIPELINE_DIR))

from atlas_pipeline import parcel_monitoring_model as pmm  # noqa: E402

DETAIL_FORM_SNAPSHOT_JS = """() => {
  const detail = document.getElementById('detail');
  const out = {};
  detail.querySelectorAll('input, textarea, select').forEach((el, idx) => {
    const key = el.id || `${el.tagName}:${el.name || idx}`;
    const t = (el.type || '').toLowerCase();
    out[key] = t === 'checkbox' || t === 'radio' ? Boolean(el.checked) : String(el.value ?? '');
  });
  return out;
}"""

SYNTHETIC_HCAD_RECORDS: dict[str, dict[str, Any]] = {
    "0999999000001": {
        "HCAD_NUM": "0999999000001",
        "acct": "0999999000001",
        "address": "7108 SAMPLE SMOKE ST",
        "owner": "SAMPLE OWNER LLC",
        "subdivision": "SAMPLE HISTORIC SUBDIV",
        "state_class": "A1",
        "impr_val": 185000,
        "land_val": 95000,
        "year_impr": 1949,
    },
    "0999999000002": {
        "HCAD_NUM": "0999999000002",
        "acct": "0999999000002",
        "address": "1644 SAMPLE OAKDALE ST",
        "owner": "SAMPLE OAKDALE LLC",
        "subdivision": "SAMPLE HISTORIC SUBDIV",
        "state_class": "A1",
        "impr_val": 195000,
        "land_val": 110000,
        "year_impr": 1934,
    },
    "0444444000004": {
        "HCAD_NUM": "0444444000004",
        "acct": "0444444000004",
        "address": "4400 CEDAR ST",
        "owner": "SAMPLE CEDAR OWNER",
        "subdivision": "SAMPLE CEDAR SUBDIV",
        "state_class": "A1",
        "impr_val": 210000,
        "land_val": 125000,
        "year_impr": 1924,
    },
    "0555555000005": {
        "HCAD_NUM": "0555555000005",
        "acct": "0555555000005",
        "address": "5500 MAPLE AVE",
        "owner": "SAMPLE MAPLE OWNER",
        "subdivision": "SAMPLE MAPLE SUBDIV",
        "state_class": "A1",
        "impr_val": 175000,
        "land_val": 100000,
        "year_impr": 1936,
    },
}

_HANDLED_NOOP_RPC_ACTIONS = frozenset({"get_user_state", "put_user_state", "list_pending_moderation"})


def assert_snapshot_matches(actual: dict[str, Any], expected: dict[str, Any], label: str) -> None:
    diffs = {
        k: (expected.get(k), actual.get(k))
        for k in sorted(set(expected) | set(actual))
        if expected.get(k) != actual.get(k)
    }
    assert not diffs, f"{label} drifted from baseline: {diffs}"


def wait_until(page: Any, predicate: Any, message: str, timeout_ms: int = 5000, step_ms: int = 40) -> None:
    """Poll a Python predicate against Playwright's event loop bounded by wall-clock time."""
    deadline = time.monotonic() + (timeout_ms / 1000.0)
    while time.monotonic() < deadline:
        if predicate():
            return
        page.wait_for_timeout(step_ms)
    assert predicate(), f"Timed out after {timeout_ms}ms: {message}"


def seed_staff_auth_in_browser_storage(page: Any) -> None:
    session_json = json.dumps(
        {
            "authorized": True,
            "verifiedByWebhook": True,
            "email": "staff@preservation.example.org",
            "role": "staff",
            "displayLabel": "Preservation Staff",
            "adminPasskey": "test-passkey-2026",
            "supportsRoamingSync": True,
            "supportsPhase1Monitoring": True,
        }
    )
    page.context.add_init_script(
        f"""
        if (!sessionStorage.getItem('ph_atlas_admin_session')) {{
            sessionStorage.setItem('ph_atlas_admin_session', {json.dumps(session_json)});
            localStorage.setItem('ph_atlas_admin_session', {json.dumps(session_json)});
        }}
        """
    )


def past_utc_iso(seconds_ago: int = 60) -> str:
    """Return a UTC ISO-8601 timestamp strictly in the past relative to live wall-clock time."""
    ts_ms = max(0, int(time.time() * 1000) - max(0, int(seconds_ago)) * 1000)
    dt = datetime.fromtimestamp(ts_ms / 1000.0, tz=timezone.utc)
    return dt.strftime("%Y-%m-%dT%H:%M:%S.") + f"{ts_ms % 1000:03d}Z"


def make_monotonic_utc_clock() -> Callable[..., str]:
    """Return a strictly monotonic UTC ISO-8601 clock with optional explicit after_iso ordering."""
    last_ms = 0

    def _next_iso(min_advance_ms: int = 0, *, after_iso: str = "") -> str:
        nonlocal last_ms
        now_ms = int(time.time() * 1000)
        offset = max(0, int(min_advance_ms))
        floor_ms = last_ms + max(1, offset)
        if after_iso:
            after_dt = datetime.fromisoformat(after_iso.replace("Z", "+00:00"))
            floor_ms = max(floor_ms, int(after_dt.timestamp() * 1000) + max(1, offset))
        next_ms = max(now_ms + offset, floor_ms)
        last_ms = next_ms
        dt = datetime.fromtimestamp(next_ms / 1000.0, tz=timezone.utc)
        return dt.strftime("%Y-%m-%dT%H:%M:%S.") + f"{next_ms % 1000:03d}Z"

    return _next_iso


def make_smoke_monitoring_webhook(
    *,
    parcels_by_id: dict[str, dict[str, Any]],
    decisions_by_id: dict[str, dict[str, Any]],
    watchlist_by_id: dict[str, dict[str, Any]],
    staff_strategy_by_id: dict[str, dict[str, Any]],
    saved_parcel_patches: list[dict[str, Any]],
    saved_watch_dossiers: list[dict[str, Any]],
    saved_staff_records: list[dict[str, Any]],
    next_server_iso: Any = None,
) -> Any:
    """Stateful Code.cjs-parity Apps Script webhook mock that validates canonical year_built,
    enforces optimistic concurrency via merge_parcel_and_decision_concurrent, and fails fast
    on unexpected RPC actions."""
    clock = next_server_iso or make_monotonic_utc_clock()

    def _handler(route: Any) -> None:
        if route.request.method.upper() != "POST":
            route.fulfill(
                status=200,
                content_type="text/csv; charset=utf-8",
                headers={"Access-Control-Allow-Origin": "*"},
                body=b"status,hcad_num,address,suggested_year_built\n",
            )
            return
        payload = json.loads(route.request.post_data or "{}")
        act = payload.get("action") or ""
        if act == "verify_admin":
            resp = {
                "ok": True,
                "authorized": True,
                "role": "staff",
                "email": str(payload.get("email") or "staff@preservation.example.org"),
                "displayLabel": "Preservation Staff",
                "supportsRoamingSync": True,
                "supportsPhase1Monitoring": True,
            }
        elif act == "pull_monitoring_state":
            resp: dict[str, Any] = {
                "ok": True,
                "authorized": True,
                "role": "staff",
                "email": "staff@preservation.example.org",
                "areas": [],
                "parcels": list(parcels_by_id.values()),
                "decisions": list(decisions_by_id.values()),
                "events": [],
                "watchlistDossiers": [
                    {"watch_property_id": wid, "dossier_json": json.dumps(doc)}
                    for wid, doc in watchlist_by_id.items()
                ],
                "staffOnly": {
                    "parcelStrategy": list(staff_strategy_by_id.values()),
                    "watchedEntities": [],
                },
                "pendingModerationCount": 0,
            }
        elif act == "upsert_parcel_decision":
            patch = payload.get("patch") or payload.get("decision") or {}
            if "year_built" in patch:
                yb = patch["year_built"]
                assert yb == "" or (
                    isinstance(yb, int)
                    and not isinstance(yb, bool)
                    and (yb == pmm.CLEARED_YEAR_BUILT_SENTINEL or pmm.parse_standing_year(yb) == yb)
                ), f"Non-canonical client year_built would persist raw in Code.cjs: {yb!r}"
            pid = str(patch.get("parcel_id") or payload.get("parcel_id") or "").strip()
            ts = clock()
            conflict_resp: dict[str, Any] | None = None
            if pid:
                replace_pid = str(patch.get("replace_parcel_id") or "").strip()
                existing_parcel = parcels_by_id.get(pid) or (
                    parcels_by_id.get(replace_pid) if replace_pid else None
                )
                existing_decision = decisions_by_id.get(pid) or (
                    decisions_by_id.get(replace_pid) if replace_pid else None
                )
                merged_res = pmm.merge_parcel_and_decision_concurrent(
                    existing_parcel=existing_parcel,
                    existing_decision=existing_decision,
                    patch={**patch, "parcel_id": pid},
                    actor_role="staff",
                    actor_label="Preservation Staff",
                    expected_updated_at=str(payload.get("expected_updated_at") or ""),
                    now_iso=ts,
                )
                if not merged_res.get("ok") and merged_res.get("conflict"):
                    conflict_resp = {
                        "ok": False,
                        "authorized": True,
                        "conflict": True,
                        "error": merged_res.get("error") or "Conflict",
                        "currentParcel": merged_res.get("currentParcel") or {},
                        "currentDecision": merged_res.get("currentDecision") or {},
                    }
                else:
                    assert merged_res.get("ok"), f"Smoke webhook parcel merge failed: {merged_res}"
                    merged_pid = merged_res["parcel"]["parcel_id"]
                    if replace_pid and replace_pid != merged_pid:
                        parcels_by_id.pop(replace_pid, None)
                        decisions_by_id.pop(replace_pid, None)
                    parcels_by_id[merged_pid] = merged_res["parcel"]
                    decisions_by_id[merged_pid] = merged_res["decision"]
                    pid = merged_pid
            saved_parcel_patches.append(payload)
            resp = conflict_resp or {
                "ok": True,
                "authorized": True,
                "role": "staff",
                "parcel": parcels_by_id.get(pid, {}),
                "decision": decisions_by_id.get(pid, {}),
                "updated_at": ts,
            }
        elif act == "upsert_watchlist_dossier":
            dossier = payload.get("dossier")
            wl_ts = clock()
            if isinstance(dossier, dict) and dossier.get("id"):
                watchlist_by_id[str(dossier["id"])] = dict(dossier)
                saved_watch_dossiers.append(dict(dossier))
            resp = {"ok": True, "authorized": True, "updated_at": wl_ts}
        elif act == "upsert_staff_only":
            if payload.get("target") == "parcel_strategy":
                rec = payload.get("record") or {}
                pid = str(rec.get("parcel_id") or "").strip()
                if pid:
                    staff_strategy_by_id[pid] = dict(rec)
                    saved_staff_records.append(dict(rec))
            resp = {"ok": True, "authorized": True}
        elif act == "admin_approve":
            override_key = str(payload.get("hcad_num") or "").strip()
            resp = {
                "ok": True,
                "authorized": True,
                "overrideKey": override_key,
            }
        elif act in _HANDLED_NOOP_RPC_ACTIONS:
            resp = {"ok": True, "authorized": True}
        else:
            raise AssertionError(f"Unexpected Apps Script RPC action in smoke mock: {act!r}")
        route.fulfill(
            status=200,
            content_type="application/json; charset=utf-8",
            headers={"Access-Control-Allow-Origin": "*"},
            body=json.dumps(resp).encode("utf-8"),
        )
    return _handler


def build_smoke_plat_agenda_fixture() -> dict[str, Any]:
    """Deterministic 2-cycle synthetic Agenda fixture decoupled from live public/data snapshots."""
    def _make_item(
        *,
        app: str,
        name: str,
        cycle_iso: str,
        hcad: str,
        address: str,
        year_built: int,
        deferral: str = "",
        agenda_no: str = "43",
    ) -> dict[str, Any]:
        return {
            "name": name,
            "app": app,
            "deferral": deferral,
            "section": "C3R",
            "type": "C3R - Subdivision Replat",
            "special": "",
            "prevSub": "SAMPLE HISTORIC SUBDIV",
            "landUse": "Single Family",
            "acreage": 0.25,
            "lots": 2,
            "developer": "SAMPLE DEVELOPER LLC",
            "applicant": "Sample Engineering Co",
            "org": "Sample Engineering Co",
            "superN": "GREATER EASTWOOD",
            "city": "City",
            "hd": "",
            "hcad": hcad,
            "pcDateIso": cycle_iso,
            "agendaItemNo": agenda_no,
            "onMeetingAgenda": True,
            "atlas": {
                "hcad_num": hcad,
                "primaryAddress": address,
                "earliestYearBuilt": year_built,
                "owner": "SAMPLE OWNER LLC",
                "superNeighborhoodMatch": "GREATER EASTWOOD",
                "designations": [],
            },
        }

    cyc1_items = [
        _make_item(
            app="2026-9501",
            name="Sample Smoke Villas",
            cycle_iso="2026-10-01",
            hcad="0999999000001",
            address="7108 SAMPLE SMOKE ST",
            year_built=1949,
            deferral="",
            agenda_no="41",
        )
    ]
    cyc2_items = [
        _make_item(
            app="2026-9501",
            name="Sample Smoke Villas",
            cycle_iso="2026-10-15",
            hcad="0999999000001",
            address="7108 SAMPLE SMOKE ST",
            year_built=1949,
            deferral="DEF1",
            agenda_no="43",
        ),
        _make_item(
            app="2026-9502",
            name="Sample Oakdale Reserve",
            cycle_iso="2026-10-15",
            hcad="0999999000002",
            address="1644 SAMPLE OAKDALE ST",
            year_built=1934,
            deferral="",
            agenda_no="44",
        ),
    ]
    return {
        "app": "houston-building-atlas-plat-monitor",
        "version": 2,
        "generatedAt": "2026-12-04T12:00:00Z",
        "cycleKey": "2026-10-15",
        "meetingDate": "2026-10-15",
        "pcDate": "2026-10-15T00:00:00.000Z",
        "fileName": "smoke-fixture.json",
        "cycleOrder": ["2026-10-15", "2026-10-01"],
        "items": cyc2_items,
        "reviews": {
            "2026-9501": {"yearBuilt": "1949"},
            "2026-9502": {"yearBuilt": "1934"},
        },
        "cycles": {
            "2026-10-15": {
                "cycleKey": "2026-10-15",
                "meetingDate": "2026-10-15",
                "pcDate": "2026-10-15T00:00:00.000Z",
                "isEarlyGisCycle": False,
                "fileName": "Plat-Agenda-2026-10-15.xlsx",
                "items": cyc2_items,
                "reviews": {
                    "2026-9501": {"yearBuilt": "1949"},
                    "2026-9502": {"yearBuilt": "1934"},
                },
            },
            "2026-10-01": {
                "cycleKey": "2026-10-01",
                "meetingDate": "2026-10-01",
                "pcDate": "2026-10-01T00:00:00.000Z",
                "isEarlyGisCycle": False,
                "fileName": "Plat-Agenda-2026-10-01.xlsx",
                "items": cyc1_items,
                "reviews": {
                    "2026-9501": {"yearBuilt": "1949"},
                },
            },
        },
    }


def reload_waiting_for_cloud_pull(page: Any) -> None:
    """Reload the page and wait deterministically for pull_monitoring_state and post-hydration render."""
    with page.expect_response(
        lambda resp: "script.google.com/macros" in resp.url
        and resp.request.method == "POST"
        and '"pull_monitoring_state"' in (resp.request.post_data or ""),
        timeout=15000,
    ):
        page.reload(wait_until="domcontentloaded")
    page.wait_for_selector("#app:not(.hidden)", timeout=15000)
    page.wait_for_function(
        "() => document.documentElement.dataset.monitoringHydrated === '1'",
        timeout=15000,
    )
    if page.locator("#tabs").is_visible():
        page.wait_for_selector('#tabs [data-g="all"]', timeout=15000)
        page.locator("#list .row, #list .list-empty").first.wait_for(
            state="attached", timeout=15000
        )
    else:
        page.locator("#list .row, #list .list-empty, #detail > *").first.wait_for(
            state="attached", timeout=15000
        )


def open_source_conflict_details(page: Any, timeout_ms: int = 10000) -> None:
    """Wait for the Source Conflict / Approved_Edits writeback card and expand its details drawers."""
    page.wait_for_selector("#sourceConflictWritebackCard", timeout=timeout_ms)
    page.evaluate(
        "() => document.querySelectorAll('#sourceConflictWritebackCard details').forEach(d => { d.open = true; })"
    )


def reload_clearing_non_auth_storage(page: Any) -> None:
    """Wipe all non-auth localStorage caches (simulating a second device) and reload cleanly."""
    page.evaluate(
        "() => Object.keys(localStorage).forEach(k => { "
        "if (!k.includes('monitoring_auth') && !k.includes('admin_session')) localStorage.removeItem(k); })"
    )
    reload_waiting_for_cloud_pull(page)


def wait_for_parcel_year_patch(
    page: Any,
    patches: list[dict[str, Any]],
    start_idx: int,
    parcel_id: str,
    expected_year: Any,
    message: str,
    note_substring: str = "",
) -> None:
    try:
        wait_until(
            page,
            lambda: any(
                (c.get("patch") or c).get("parcel_id") == parcel_id
                and (c.get("patch") or c).get("year_built") == expected_year
                and (
                    not note_substring
                    or note_substring in str((c.get("patch") or c).get("screening_notes") or "")
                )
                for c in patches[start_idx:]
            ),
            message,
        )
    except AssertionError as exc:
        seen = [
            ((c.get("patch") or c).get("parcel_id"), (c.get("patch") or c).get("year_built"))
            for c in patches[start_idx:]
        ]
        raise AssertionError(f"{exc} (seen={seen!r})") from exc


def clear_and_confirm_agenda_item(
    page: Any,
    *,
    cycle: str,
    app_no: str,
    parcel_id: str,
    parcels_by_id: dict[str, dict[str, Any]],
    tier: str = "3",
    why: str = "",
    confirm_selector: str = "#confirmTier3Btn",
    tab: str = "check",
) -> None:
    """Open an Agenda item, clear #r-year, confirm its tier, and wait for cloud year_built=0."""
    occ = f"{cycle}::{app_no}"
    page.select_option("#cycleSelect", cycle)
    page.locator(f'#tabs [data-g="{tab}"]').click()
    page.wait_for_selector(f"#list .row[data-occ='{occ}']", timeout=10000)
    page.locator(f"#list .row[data-occ='{occ}']").click()
    page.wait_for_selector("#r-year", timeout=10000)
    page.fill("#r-year", "")
    page.locator(f"input[name='tier'][value='{tier}']").click()
    if why:
        page.fill("#r-why", why)
    page.click(confirm_selector)
    wait_until(
        page,
        lambda: parcels_by_id.get(parcel_id, {}).get("year_built") == 0,
        f"{app_no} synced year_built=0",
    )


def _dispatch_synthetic_arcgis_route(route: Any) -> None:
    """Return matching synthetic HCAD attributes based on requested HCAD IDs in query params."""
    qs = parse_qs(urlparse(route.request.url).query)
    where_clause = " ".join(qs.get("where", []))
    matched = [
        {"attributes": rec}
        for hid, rec in SYNTHETIC_HCAD_RECORDS.items()
        if hid in where_clause
    ]
    route.fulfill(
        status=200,
        content_type="application/json; charset=utf-8",
        headers={"Access-Control-Allow-Origin": "*"},
        body=json.dumps({"features": matched}).encode("utf-8"),
    )


def setup_smoke_monitoring_page(
    page: Any,
    atlas_base_url: str,
    *,
    agenda_mutator: Any = None,
    extra_seed_props: list[dict[str, Any]] | None = None,
    extra_parcels_by_id: dict[str, dict[str, Any]] | None = None,
    delay_curated_overrides: bool = False,
    curated_overrides: dict[str, Any] | None = None,
    seed_auth: bool = True,
) -> dict[str, Any]:
    """Seed optional storage-only staff auth, synthetic 2-cycle Agenda fixture, empty static
    public/data stubs, stateful Code.cjs-parity webhook, and per-HCAD synthetic ArcGIS mock."""
    if seed_auth:
        seed_staff_auth_in_browser_storage(page)
    seed_props = [
        {
            "id": "smoke-wl-2",
            "parcelId": "0444444000004",
            "propertyName": "Cedar Street House",
            "address": "4400 CEDAR ST",
            "hcadAccount": "0444444000004",
            "tier": "1",
            "tierConfirmed": True,
            "trackerStatus": "Active / High Priority",
            "yearBuilt": 1924,
            "architect": "Architect Two",
            "notes": "",
            "checklist": [
                {
                    "id": "chk-01",
                    "stage": "Early Signal",
                    "activity": "HCAD Ownership Check",
                    "status": "To Do",
                    "checks": [],
                }
            ],
        },
        {
            "id": "smoke-wl-3",
            "parcelId": "0555555000005",
            "propertyName": "Maple Avenue Duplex",
            "address": "5500 MAPLE AVE",
            "hcadAccount": "0555555000005",
            "tier": "2",
            "tierConfirmed": True,
            "trackerStatus": "Monitoring",
            "yearBuilt": 1936,
            "architect": "Architect Three",
            "notes": "Baseline dossier note on Maple",
            "checklist": [
                {
                    "id": "chk-01",
                    "stage": "Early Signal",
                    "activity": "HCAD Ownership Check",
                    "status": "To Do",
                    "checks": [],
                }
            ],
        },
    ]
    if extra_seed_props:
        seed_props.extend(extra_seed_props)

    parcels_by_id: dict[str, dict[str, Any]] = {}
    decisions_by_id: dict[str, dict[str, Any]] = {}
    watchlist_by_id: dict[str, dict[str, Any]] = {p["id"]: dict(p) for p in seed_props}
    staff_strategy_by_id: dict[str, dict[str, Any]] = {
        "0555555000005": {
            "parcel_id": "0555555000005",
            "hcad_num": "0555555000005",
            "strategy_notes": "Existing baseline strategy on Smoke Three",
            "owner_relationship_notes": "",
            "contact_notes": "",
        }
    }
    for sp in seed_props:
        sp_pid = str(sp.get("parcelId") or sp.get("hcadAccount") or "").strip()
        if not sp_pid:
            continue
        sp_standing_yr = pmm.parse_standing_year(sp.get("yearBuilt"))
        parcels_by_id[sp_pid] = pmm.normalize_parcel_record(
            {
                "parcel_id": sp_pid,
                "hcad_num": sp_pid,
                "primary_address": sp["address"],
                "building_name": sp["propertyName"],
                "year_built": sp.get("yearBuilt", ""),
                "hcad_year_built": (sp_standing_yr + 4) if sp_standing_yr else "",
                "review_status": "assessed",
                "significance_level": "moderate",
                "advocacy_status": "monitoring",
                "threat_stage": 2,
            }
        )
    if extra_parcels_by_id:
        for ep_id, ep_raw in extra_parcels_by_id.items():
            parcels_by_id[ep_id] = pmm.normalize_parcel_record(ep_raw)

    saved_parcel_patches: list[dict[str, Any]] = []
    saved_watch_dossiers: list[dict[str, Any]] = []
    saved_staff_records: list[dict[str, Any]] = []
    next_server_iso = make_monotonic_utc_clock()

    page.route(
        "**/script.google.com/macros/**",
        make_smoke_monitoring_webhook(
            parcels_by_id=parcels_by_id,
            decisions_by_id=decisions_by_id,
            watchlist_by_id=watchlist_by_id,
            staff_strategy_by_id=staff_strategy_by_id,
            saved_parcel_patches=saved_parcel_patches,
            saved_watch_dossiers=saved_watch_dossiers,
            saved_staff_records=saved_staff_records,
            next_server_iso=next_server_iso,
        ),
    )
    page.route("**/arcweb.hcad.org/**", _dispatch_synthetic_arcgis_route)
    page.route("**/arcgis/**", _dispatch_synthetic_arcgis_route)

    agenda_data = build_smoke_plat_agenda_fixture()
    if callable(agenda_mutator):
        agenda_mutator(agenda_data)
    smoke_agenda_payload = json.dumps(agenda_data).encode("utf-8")
    held_override_routes: list[Any] = []
    static_stubs: tuple[tuple[str, bytes], ...] = (
        ("**/public/data/plat_agenda_monitor.json*", smoke_agenda_payload),
        ("**/public/data/property_watchlist.json*", b'{"properties":[]}'),
        ("**/public/data/active_permit_alerts.json*", b'{"alerts":[]}'),
        ("**/public/data/monitor_activity_log.json*", b'{"events":[],"dailyRuns":[]}'),
        ("**/public/data/hahc_coa_tracker.json*", b'{"items":[]}'),
        ("**/public/data/buildings.geojson*", b'{"type":"FeatureCollection","features":[]}'),
        ("**/public/data/parcels.geojson*", b'{"type":"FeatureCollection","features":[]}'),
        ("**/public/data/overlays.json*", b"{}"),
    )

    def _make_static_json_handler(payload_bytes: bytes) -> Any:
        def _fulfill(route: Any) -> None:
            route.fulfill(
                status=200,
                content_type="application/json; charset=utf-8",
                body=payload_bytes,
            )
        return _fulfill

    for pattern, body_bytes in static_stubs:
        page.route(pattern, _make_static_json_handler(body_bytes))

    if delay_curated_overrides:
        page.route(
            "**/public/data/curated_overrides.json*",
            lambda route: held_override_routes.append(route),
        )
    else:
        overrides_payload = json.dumps({"overrides": curated_overrides or {}}).encode("utf-8")
        page.route(
            "**/public/data/curated_overrides.json*",
            _make_static_json_handler(overrides_payload),
        )

    page.add_init_script("window.print = () => {};")
    if seed_auth:
        with page.expect_response(
            lambda resp: "script.google.com/macros" in resp.url
            and resp.request.method == "POST"
            and '"pull_monitoring_state"' in (resp.request.post_data or ""),
            timeout=15000,
        ):
            page.goto(f"{atlas_base_url}/plat-monitor.html?mode=agenda", wait_until="domcontentloaded")
        page.wait_for_selector("#app:not(.hidden)", timeout=15000)
        page.wait_for_function(
            "() => document.documentElement.dataset.monitoringHydrated === '1'",
            timeout=15000,
        )
    else:
        page.goto(f"{atlas_base_url}/plat-monitor.html?mode=agenda", wait_until="domcontentloaded")
        page.wait_for_selector("#app:not(.hidden)", timeout=15000)
    page.wait_for_selector('#tabs [data-g="all"]', timeout=15000)
    page.locator("#list .row, #list .list-empty").first.wait_for(
        state="attached", timeout=15000
    )
    return {
        "parcels_by_id": parcels_by_id,
        "decisions_by_id": decisions_by_id,
        "watchlist_by_id": watchlist_by_id,
        "staff_strategy_by_id": staff_strategy_by_id,
        "saved_parcel_patches": saved_parcel_patches,
        "saved_watch_dossiers": saved_watch_dossiers,
        "saved_staff_records": saved_staff_records,
        "held_override_routes": held_override_routes,
        "next_server_iso": next_server_iso,
    }


def setup_real_committed_data_monitoring_page(
    page: Any,
    atlas_base_url: str,
    *,
    watchlist_by_id: dict[str, dict[str, Any]] | None = None,
    parcels_by_id: dict[str, dict[str, Any]] | None = None,
    viewport: tuple[int, int] = (1440, 900),
) -> dict[str, Any]:
    """Boot plat-monitor.html against the real committed public/data/* bundle with shared
    Code.cjs-parity webhook mocks, external tile aborts, and hydrated staff auth."""
    seed_staff_auth_in_browser_storage(page)
    next_iso = make_monotonic_utc_clock()
    wl_map: dict[str, dict[str, Any]] = dict(watchlist_by_id) if watchlist_by_id else {}
    parcel_map: dict[str, dict[str, Any]] = dict(parcels_by_id) if parcels_by_id else {}
    saved_parcel_patches: list[dict[str, Any]] = []
    saved_watch_dossiers: list[dict[str, Any]] = []
    saved_staff_records: list[dict[str, Any]] = []
    webhook = make_smoke_monitoring_webhook(
        parcels_by_id=parcel_map,
        decisions_by_id={},
        watchlist_by_id=wl_map,
        staff_strategy_by_id={},
        saved_parcel_patches=saved_parcel_patches,
        saved_watch_dossiers=saved_watch_dossiers,
        saved_staff_records=saved_staff_records,
        next_server_iso=next_iso,
    )
    page.route("**/script.google.com/macros/**", webhook)
    page.route("**/script.googleusercontent.com/**", webhook)
    page.route("**://*.tile.openstreetmap.org/**", lambda r: r.abort())
    page.route("**://server.arcgisonline.com/**", lambda r: r.abort())
    page.set_viewport_size({"width": viewport[0], "height": viewport[1]})
    page.goto(f"{atlas_base_url}/plat-monitor.html?mode=agenda", wait_until="domcontentloaded")
    page.wait_for_selector("#app:not(.hidden)", timeout=20000)
    page.wait_for_function(
        "() => document.documentElement.dataset.monitoringHydrated === '1'",
        timeout=15000,
    )
    page.wait_for_selector("#list .row", timeout=20000)
    return {
        "parcels_by_id": parcel_map,
        "watchlist_by_id": wl_map,
        "saved_parcel_patches": saved_parcel_patches,
        "saved_watch_dossiers": saved_watch_dossiers,
        "saved_staff_records": saved_staff_records,
        "next_server_iso": next_iso,
    }
