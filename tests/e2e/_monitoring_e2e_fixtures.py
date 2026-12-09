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

_HANDLED_NOOP_RPC_ACTIONS = frozenset({"list_pending_moderation"})


def seed_screener_auth_in_browser_storage(page: Any, email: str = "screener@preservation.example.org") -> None:
    session_json = json.dumps(
        {
            "authorized": True,
            "verifiedByWebhook": True,
            "email": email,
            "role": "screener",
            "displayLabel": "Screener",
            "adminPasskey": "screener-passkey-2026",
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
    rolled_back_watch_ids: list[str] | None = None,
    user_state_by_email: dict[str, dict[str, Any]] | None = None,
    on_before_decision_reply: Callable[[dict[str, Any]], None] | None = None,
) -> Any:
    """Stateful Code.cjs-parity Apps Script webhook mock that validates canonical year_built,
    enforces optimistic concurrency and Screener/Staff RBAC via merge_parcel_and_decision_concurrent,
    supports rollback_watchlist_dossier and roaming user_state persistence, and fails fast
    on unexpected RPC actions."""
    clock = next_server_iso or make_monotonic_utc_clock()
    user_states = user_state_by_email if user_state_by_email is not None else {}

    def _resolve_actor(payload: dict[str, Any]) -> tuple[str, str, str]:
        email = str(payload.get("admin_email") or payload.get("email") or "staff@preservation.example.org").strip().lower()
        passkey = str(payload.get("admin_passkey") or "").strip().lower()
        if "screener" in email or "screener" in passkey:
            local_part = email.split("@", 1)[0] if "@" in email else "Screener"
            return "screener", email or "screener@preservation.example.org", local_part or "Screener"
        return "staff", email or "staff@preservation.example.org", "Preservation Staff"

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
        actor_role, actor_email, actor_label = _resolve_actor(payload)
        if act == "verify_admin":
            resp = {
                "ok": True,
                "authorized": True,
                "version": "14",
                "role": actor_role,
                "email": actor_email,
                "displayLabel": actor_label,
                "supportsRoamingSync": True,
                "supportsPhase1Monitoring": True,
            }
        elif act == "pull_monitoring_state":
            resp: dict[str, Any] = {
                "ok": True,
                "authorized": True,
                "role": actor_role,
                "email": actor_email,
                "areas": [],
                "parcels": list(parcels_by_id.values()),
                "decisions": list(decisions_by_id.values()),
                "events": [],
                "watchlistDossiers": [
                    {"watch_property_id": wid, "dossier_json": json.dumps(doc)}
                    for wid, doc in watchlist_by_id.items()
                ],
                "pendingModerationCount": 0,
            }
            if actor_role == "staff":
                resp["staffOnly"] = {
                    "parcelStrategy": list(staff_strategy_by_id.values()),
                    "watchedEntities": [],
                }
        elif act == "upsert_parcel_decision":
            if callable(on_before_decision_reply):
                on_before_decision_reply(payload)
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
                    actor_role=actor_role,
                    actor_label=actor_label,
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
                elif not merged_res.get("ok") and merged_res.get("forbiddenField"):
                    conflict_resp = {
                        "ok": False,
                        "authorized": False,
                        "forbiddenField": merged_res["forbiddenField"],
                        "error": merged_res.get("error") or "Forbidden",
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
                "role": actor_role,
                "parcel": parcels_by_id.get(pid, {}),
                "decision": decisions_by_id.get(pid, {}),
                "updated_at": ts,
            }
        elif act == "dismiss_screener_suggestion":
            if actor_role != "staff":
                resp = {
                    "ok": False,
                    "authorized": False,
                    "error": "Dismissing a Screener suggestion requires verified Staff authorization.",
                }
            else:
                pid = str(payload.get("parcel_id") or "").strip()
                existing_parcel = parcels_by_id.get(pid)
                existing_decision = decisions_by_id.get(pid)
                exp_ts = str(payload.get("expected_updated_at") or "").strip()
                if not existing_parcel and not existing_decision:
                    resp = {"ok": False, "authorized": True, "error": "Parcel record not found."}
                elif exp_ts and existing_decision and existing_decision.get("decided_at") and exp_ts != str(existing_decision.get("decided_at")).strip():
                    resp = {
                        "ok": False,
                        "authorized": True,
                        "conflict": True,
                        "error": "Conflict dismissing Screener suggestion.",
                        "currentParcel": existing_parcel or {},
                        "currentDecision": existing_decision or {},
                    }
                else:
                    ts = clock()
                    base_p = dict(existing_parcel or {"parcel_id": pid})
                    base_d = dict(existing_decision or {"decision_id": f"DEC:{pid}", "parcel_id": pid})
                    prev_rec = {
                        "recommended_outcome": str(base_d.get("recommended_outcome") or base_p.get("recommended_outcome") or ""),
                        "recommended_significance": str(base_d.get("recommended_significance") or base_p.get("recommended_significance") or ""),
                        "review_status": str(base_d.get("review_status") or base_p.get("review_status") or "not_reviewed"),
                    }
                    has_staff_conf = bool(
                        str(base_d.get("significance_level") or base_p.get("significance_level") or "").strip()
                        or str(base_d.get("outcome") or base_p.get("outcome") or "").strip()
                        or str(base_d.get("attention_override") or base_p.get("attention_override") or "").strip()
                        or (
                            str(base_d.get("advocacy_status") or base_p.get("advocacy_status") or "").strip().lower()
                            not in ("", "monitoring")
                        )
                    )
                    next_status = "assessed" if has_staff_conf else "not_reviewed"
                    hist_raw = base_d.get("history_json") or ""
                    hist_entries: list[dict[str, Any]] = []
                    if hist_raw:
                        try:
                            parsed_h = json.loads(hist_raw) if isinstance(hist_raw, str) else hist_raw
                            if isinstance(parsed_h, list):
                                hist_entries = parsed_h
                            elif isinstance(parsed_h, dict) and isinstance(parsed_h.get("entries"), list):
                                hist_entries = parsed_h["entries"]
                        except Exception:
                            pass
                    hist_entries.append(
                        {
                            "at": ts,
                            "role": "staff",
                            "by": actor_label,
                            "action": "dismiss_screener_suggestion",
                            "dismissed_outcome": prev_rec["recommended_outcome"],
                            "dismissed_significance": prev_rec["recommended_significance"],
                            "review_status": next_status,
                        }
                    )
                    base_d.update(
                        {
                            "actor_role": "staff",
                            "review_status": next_status,
                            "recommended_outcome": "",
                            "recommended_significance": "",
                            "decided_by": actor_label,
                            "decided_at": ts,
                            "history_json": json.dumps({"entries": hist_entries}),
                        }
                    )
                    base_p.update(
                        {
                            "review_status": next_status,
                            "recommended_outcome": "",
                            "recommended_significance": "",
                            "updated_by": actor_label,
                            "updated_at": ts,
                        }
                    )
                    parcels_by_id[pid] = base_p
                    decisions_by_id[pid] = base_d
                    saved_parcel_patches.append(payload)
                    resp = {
                        "ok": True,
                        "authorized": True,
                        "role": actor_role,
                        "parcel": base_p,
                        "decision": base_d,
                        "previousRecommendation": prev_rec,
                    }
        elif act == "format_human_sheets":
            if actor_role != "staff":
                resp = {"ok": False, "authorized": False, "error": "Staff role required."}
            else:
                resp = {"ok": True, "authorized": True, "version": "14", "report": {"ok": True}}
        elif act == "upsert_watchlist_dossier":
            dossier = payload.get("dossier")
            wl_ts = clock()
            if isinstance(dossier, dict) and dossier.get("id"):
                doc_copy = dict(dossier)
                doc_copy["updatedAt"] = wl_ts
                watchlist_by_id[str(dossier["id"])] = doc_copy
                saved_watch_dossiers.append(doc_copy)
            resp = {"ok": True, "authorized": True, "updated_at": wl_ts}
        elif act == "rollback_watchlist_dossier":
            if actor_role != "staff":
                resp = {"ok": False, "authorized": False, "error": "Staff role required for Watchlist rollback."}
            else:
                wid = str(payload.get("watch_property_id") or payload.get("watch_id") or "").strip()
                deleted = wid in watchlist_by_id
                watchlist_by_id.pop(wid, None)
                if rolled_back_watch_ids is not None and wid:
                    rolled_back_watch_ids.append(wid)
                resp = {"ok": True, "authorized": True, "watch_property_id": wid, "deleted": deleted}
        elif act == "upsert_staff_only":
            if actor_role != "staff":
                resp = {"ok": False, "authorized": False, "error": "Staff role required."}
            else:
                if payload.get("target") == "parcel_strategy":
                    rec = payload.get("record") or {}
                    pid = str(rec.get("parcel_id") or "").strip()
                    if pid:
                        staff_strategy_by_id[pid] = dict(rec)
                        saved_staff_records.append(dict(rec))
                resp = {"ok": True, "authorized": True}
        elif act == "admin_approve":
            if actor_role != "staff":
                resp = {"ok": False, "authorized": False, "error": "Staff role required."}
            else:
                override_key = str(payload.get("hcad_num") or "").strip()
                resp = {
                    "ok": True,
                    "authorized": True,
                    "overrideKey": override_key,
                }
        elif act == "get_user_state":
            resp = {
                "ok": True,
                "authorized": True,
                "role": actor_role,
                "supportsRoamingSync": True,
                "email": actor_email,
                "userState": user_states.get(actor_email) or {"v": 1, "prefs": {}, "read": {}},
            }
        elif act == "put_user_state":
            incoming = payload.get("user_state") or {}
            prev_st = user_states.get(actor_email) or {"v": 1, "prefs": {}, "read": {}}
            merged_prefs = dict(prev_st.get("prefs") or {})
            for pk, pv in (incoming.get("prefs") or {}).items():
                merged_prefs[pk] = pv
            next_st = {**prev_st, **incoming, "prefs": merged_prefs}
            user_states[actor_email] = next_st
            resp = {
                "ok": True,
                "authorized": True,
                "role": actor_role,
                "supportsRoamingSync": True,
                "email": actor_email,
                "userState": next_st,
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


def open_drawer(page: Any, drawer_key: str, *, container_selector: str = "", timeout_ms: int = 10000) -> None:
    """Open a `<details data-drawer-key="...">` drawer by clicking its real `<summary>` if closed."""
    if container_selector:
        page.wait_for_selector(container_selector, timeout=timeout_ms)
        details_sel = f'{container_selector} details[data-drawer-key="{drawer_key}"]'
    else:
        details_sel = f'details[data-drawer-key="{drawer_key}"]'
    details_loc = page.locator(details_sel).first
    details_loc.wait_for(state="attached", timeout=timeout_ms)
    if not details_loc.evaluate("el => Boolean(el.open)"):
        details_loc.locator(":scope > summary").first.click()
        wait_until(
            page,
            lambda: bool(details_loc.evaluate("el => Boolean(el.open)")),
            f"Drawer {drawer_key} failed to open after clicking <summary>",
            timeout_ms=timeout_ms,
        )


def open_source_conflict_details(page: Any, timeout_ms: int = 10000) -> None:
    """Wait for the permanent Corrections card and expand its details drawer via real <summary> click."""
    open_drawer(page, "corrections", container_selector="#sourceConflictWritebackCard", timeout_ms=timeout_ms)


def open_staff_notes_details(page: Any, timeout_ms: int = 10000) -> None:
    """Wait for the Staff-Only Notes card and expand its details drawer via real <summary> click."""
    open_drawer(page, "staff-notes", container_selector="#staffOnlyStrategyCard", timeout_ms=timeout_ms)


def open_evidence_details(page: Any, timeout_ms: int = 10000) -> None:
    """Wait for the Evidence section and expand its details drawer via real <summary> click."""
    open_drawer(page, "evidence", container_selector="#evidenceSection", timeout_ms=timeout_ms)


def expand_folded_decision_if_needed(page: Any) -> None:
    """If the active confirmed Record/Closed card is folded, click Expand full card."""
    btn = page.locator("#expandFoldedCardBtn")
    if btn.count() > 0 and btn.first.is_visible():
        btn.first.click()
        page.wait_for_selector(".p0-decision-btns", timeout=10000)


TIER_TO_UNIFIED_DECISION = {
    "1": "act",
    "2": "watch",
    "3": "record",
    "4": "closed_not_relevant",
}


def select_agenda_unified_decision(page: Any, decision_or_tier: str) -> None:
    """Click a Phase 0 Unified Decision button (accepts '1'..'4' or 'act'..'closed_lost')."""
    expand_folded_decision_if_needed(page)
    dec = TIER_TO_UNIFIED_DECISION.get(str(decision_or_tier), str(decision_or_tier))
    page.locator(f'[data-unified-decision="{dec}"]').click()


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
    confirm_selector: str = "#confirmUnifiedDecisionBtn",
    tab: str = "check",
) -> None:
    """Open an Agenda item, clear #wb-year in Corrections, confirm its decision, and wait for cloud year_built=0."""
    occ = f"{cycle}::{app_no}"
    page.select_option("#cycleSelect", cycle)
    page.locator(f'#tabs [data-g="{tab}"]').click()
    page.wait_for_selector(f"#list .row[data-occ='{occ}']", timeout=10000)
    page.locator(f"#list .row[data-occ='{occ}']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-year", timeout=10000)
    page.fill("#wb-year", "")
    page.click("#saveParcelCorrectionsBtn")
    select_agenda_unified_decision(page, tier)
    if why:
        page.fill("#parcelScreeningNotesInput", why)
    btn_sel = (
        "#confirmAddWatchlistBtn"
        if confirm_selector in ("#confirmTierWatchBtn", "#confirmTier3WatchBtn", "#confirmAddWatchlistBtn")
        else "#confirmUnifiedDecisionBtn"
    )
    page.click(btn_sel)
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
    extra_decisions_by_id: dict[str, dict[str, Any]] | None = None,
    delay_curated_overrides: bool = False,
    curated_overrides: dict[str, Any] | None = None,
    seed_auth: bool = True,
    auth_role: str = "staff",
    on_before_decision_reply: Callable[[dict[str, Any]], None] | None = None,
) -> dict[str, Any]:
    """Seed optional storage-only staff/screener auth, synthetic 2-cycle Agenda fixture, empty static
    public/data stubs, stateful Code.cjs-parity webhook, and per-HCAD synthetic ArcGIS mock."""
    if seed_auth:
        if auth_role == "screener":
            seed_screener_auth_in_browser_storage(page)
        else:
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
    if extra_decisions_by_id:
        for ed_id, ed_raw in extra_decisions_by_id.items():
            decisions_by_id[ed_id] = dict(ed_raw)

    saved_parcel_patches: list[dict[str, Any]] = []
    saved_watch_dossiers: list[dict[str, Any]] = []
    saved_staff_records: list[dict[str, Any]] = []
    rolled_back_watch_ids: list[str] = []
    user_state_by_email: dict[str, dict[str, Any]] = {}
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
            rolled_back_watch_ids=rolled_back_watch_ids,
            user_state_by_email=user_state_by_email,
            on_before_decision_reply=on_before_decision_reply,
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
        "rolled_back_watch_ids": rolled_back_watch_ids,
        "user_state_by_email": user_state_by_email,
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
