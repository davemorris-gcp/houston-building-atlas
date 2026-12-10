"""End-to-end Playwright verification suite for Post-Walkthrough UX Polish,
Strict Anonymous Read-Only Boundary, Spatial Thumbnails Everywhere, Deterministic
Screener/Staff Flow, and Apps Script v14 integration (IT-1 through IT-7).
"""

from __future__ import annotations

import json
from typing import Any

from playwright.sync_api import expect

from _monitoring_e2e_fixtures import (
    build_smoke_plat_agenda_fixture,
    make_monotonic_utc_clock,
    make_smoke_monitoring_webhook,
    past_utc_iso,
    seed_screener_auth_in_browser_storage,
    seed_staff_auth_in_browser_storage,
    wait_until,
)
from conftest import (
    DEFAULT_E2E_VIEWPORT,
    attach_error_monitors,
    configure_fast_e2e_context,
    wait_for_atlas_ready,
)

MOBILE_375_VIEWPORT = {"width": 375, "height": 812}


def _build_f0_f13_plat_fixture() -> dict[str, Any]:
    """Build deterministic multi-cycle Agenda fixture including a 60-lot plat, a cross-cycle
    deferred parcel, and a surveyed PlatTracker polygon parcel for F2/F3/F6/F7/F9/F10/F12."""
    base = build_smoke_plat_agenda_fixture()
    sixty_addrs = "; ".join(f"{8802 + i * 2} Forest Hollow St" for i in range(60))
    cycles = base["cycles"]
    cur_key = base["cycleOrder"][0]
    items = cycles[cur_key]["items"]
    # Enrich first item with coordinates and PlatTracker polygon for F7 detail header & queue thumb
    items[0]["atlas"].update(
        {
            "primaryAddress": "7108 SAMPLE SMOKE ST",
            "lat": 29.7425,
            "lng": -95.3321,
            "superNeighborhoodMatch": "GREATER EASTWOOD",
        }
    )
    items[0]["platTracker"] = {
        "appNo": items[0]["app"],
        "appStatus": "Submitted",
        "recordationStatus": "Pending",
        "centroid": [-95.3321, 29.7425],
        "interiorPoint": [-95.3321, 29.7425],
        "polygon": [
            [
                [-95.3324, 29.7423],
                [-95.3318, 29.7423],
                [-95.3318, 29.7427],
                [-95.3324, 29.7427],
                [-95.3324, 29.7423],
            ]
        ],
    }
    # Add a 60-lot multi-address plat item for F6 truncation & full-address search retention
    items.append(
        {
            "app": "2026-1899",
            "name": "FOREST HOLLOW ESTATES SEC 1",
            "prevSub": "OLD FOREST ADDITION",
            "type": "Subdivision Plat",
            "special": "",
            "deferral": "",
            "lots": 60,
            "acres": 11.4,
            "superN": "GREATER EASTWOOD",
            "hd": "",
            "hcad": "0999999000099",
            "agendaItemNo": "42",
            "onAgenda": True,
            "hearingDateIso": "2026-10-15",
            "atlas": {
                "primaryAddress": sixty_addrs,
                "earliestYearBuilt": 1952,
                "lat": 29.7440,
                "lng": -95.3340,
                "superNeighborhoodMatch": "GREATER EASTWOOD",
                "parcelBreakdown": [],
            },
            "flags": ["pre1976"],
        }
    )
    return base


def _setup_v14_monitor_page(
    page: Any,
    *,
    parcels_by_id: dict[str, dict[str, Any]] | None = None,
    decisions_by_id: dict[str, dict[str, Any]] | None = None,
    watchlist_by_id: dict[str, dict[str, Any]] | None = None,
    plat_fixture: dict[str, Any] | None = None,
    on_before_decision_reply: Any = None,
) -> dict[str, Any]:
    plat_doc = plat_fixture or _build_f0_f13_plat_fixture()
    p_map = dict(parcels_by_id or {})
    d_map = dict(decisions_by_id or {})
    w_map = dict(watchlist_by_id or {})
    s_map: dict[str, dict[str, Any]] = {}
    saved_patches: list[dict[str, Any]] = []
    saved_watch: list[dict[str, Any]] = []
    saved_staff: list[dict[str, Any]] = []
    clock = make_monotonic_utc_clock()

    page.route(
        "**/public/data/plat_agenda_monitor.json*",
        lambda route: route.fulfill(
            status=200,
            content_type="application/json; charset=utf-8",
            body=json.dumps(plat_doc).encode("utf-8"),
        ),
    )
    webhook = make_smoke_monitoring_webhook(
        parcels_by_id=p_map,
        decisions_by_id=d_map,
        watchlist_by_id=w_map,
        staff_strategy_by_id=s_map,
        saved_parcel_patches=saved_patches,
        saved_watch_dossiers=saved_watch,
        saved_staff_records=saved_staff,
        next_server_iso=clock,
        on_before_decision_reply=on_before_decision_reply,
    )
    page.route("**/script.google.com/macros/**", webhook)
    return {
        "parcels_by_id": p_map,
        "decisions_by_id": d_map,
        "watchlist_by_id": w_map,
        "saved_patches": saved_patches,
        "clock": clock,
    }


def test_it1_anonymous_readonly_zero_localstorage_and_signout_lockdown(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """IT-1 (F5): Anonymous browsing hides all mutating/operational chrome, emits zero
    localStorage writes across Agenda/Watchlist/Activity/Moderation, and immediately
    re-locks all controls on live sign-out."""
    page = guarded_page
    _setup_v14_monitor_page(page)

    # Instrument localStorage before page load to trap ANY mutation while anonymous
    page.context.add_init_script(
        """
        window.__anonStorageWrites = [];
        const _origSet = Storage.prototype.setItem;
        const _origRem = Storage.prototype.removeItem;
        Storage.prototype.setItem = function(k, v) {
          if (this === window.localStorage) window.__anonStorageWrites.push({ op: 'set', k: String(k) });
          return _origSet.call(this, k, v);
        };
        Storage.prototype.removeItem = function(k) {
          if (this === window.localStorage) window.__anonStorageWrites.push({ op: 'remove', k: String(k) });
          return _origRem.call(this, k);
        };
        """
    )

    page.goto(f"{atlas_base_url}/plat-monitor.html", wait_until="domcontentloaded")
    page.wait_for_selector("#app:not(.hidden)", timeout=15000)
    page.wait_for_selector("#list .row", timeout=15000)

    # All mutating / operational header controls must be hidden while signed out
    for hidden_sel in (
        "#reviewer",
        "#reviewerLabel",
        "#loadMenu",
        "#exportMenu",
        "#openDondbHeaderBtn",
        "#markCaughtUpBtn",
        "#cloudSyncBadge",
        "#refreshCloudSyncBtn",
        "#modeModerationBtn",
    ):
        assert not page.locator(hidden_sel).is_visible(), f"Expected {hidden_sel} hidden while anonymous"

    # Read-only controls stay visible & functional
    assert page.locator("#toggleDemoBenchmarksBtn").is_visible()
    assert page.locator("#staffAuthBtn").is_visible()

    # Navigate across filter tabs, rows, Watchlist, What's New, and ?mode=moderation
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row").first.click()
    page.click("#modeActivityBtn")
    page.wait_for_selector("#modeActivityBtn[aria-selected='true']", timeout=10000)
    assert page.locator("[data-toggle-event-read]").count() == 0
    assert page.locator("[data-mark-group-read]").count() == 0
    assert page.locator("[data-act-promote-event]").count() == 0
    assert page.locator("[data-mark-caught-up]").count() == 0

    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#modeWatchlistBtn[aria-selected='true']", timeout=10000)
    assert not page.locator("#addCustomWatchPropBtn").is_visible()
    assert page.locator("#toggleEditWatchPropBtn").count() == 0
    assert page.locator("#removeFromWatchlistBtn").count() == 0

    # Zero localStorage SET writes allowed across all anonymous navigation (defensive private-key purge removes are ok)
    anon_writes = page.evaluate("() => window.__anonStorageWrites")
    anon_sets = [w for w in anon_writes if w.get("op") == "set"]
    assert anon_sets == [], f"Anonymous session leaked localStorage setItem writes: {anon_sets}"
    assert page.evaluate("() => localStorage.length") == 0

    # Direct ?mode=moderation entry when anonymous renders read-only Staff sign-in prompt
    page.goto(f"{atlas_base_url}/plat-monitor.html?mode=moderation", wait_until="domcontentloaded")
    page.wait_for_selector("#app:not(.hidden)", timeout=15000)
    expect(page.locator("#detail")).to_contain_text("Preservation Staff Access Required", timeout=15000)
    assert [w for w in page.evaluate("() => window.__anonStorageWrites") if w.get("op") == "set"] == []

    # Sign in as Staff -> controls unlock -> sign out -> immediate lockdown without reload!
    page.click("#staffAuthBtn")
    page.fill("#sa-email", "staff@preservation.example.org")
    page.fill("#sa-passkey", "test-passkey-2026")
    page.click("#saVerify")
    page.wait_for_selector(".modal-back", state="detached", timeout=10000)
    assert page.locator("#exportMenu").is_visible()
    assert page.locator("#reviewer").is_visible()
    assert page.locator("#cloudSyncBadge").is_visible()
    assert page.locator("#refreshCloudSyncBtn").is_visible()

    page.click("#staffAuthBtn")
    page.click("#saLock")
    page.wait_for_selector(".modal-back", state="detached", timeout=10000)
    for locked_sel in ("#reviewer", "#loadMenu", "#exportMenu", "#cloudSyncBadge", "#refreshCloudSyncBtn"):
        assert not page.locator(locked_sel).is_visible(), f"Sign-out must immediately re-hide {locked_sel}"


def test_it2_atlas_map_hahc_precedents_collapsed_both_call_sites(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """IT-2 (F1): HAHC District Precedents <details> starts collapsed with district title,
    COA count, approval %, and Show/Hide precedents cue across BOTH real inspector call sites
    (Historic District boundary inspector and Building inspector)."""
    page = guarded_page
    page.goto(f"{atlas_base_url}/index.html#layers=hahc_coa", wait_until="domcontentloaded")
    wait_for_atlas_ready(page)

    def _assert_collapsed_then_expand_in_inspector(label: str) -> None:
        det = page.locator("details.hahc-district-precedents-card").first
        det.wait_for(state="visible", timeout=15000)
        closed_state = det.evaluate(
            """(el) => {
              const summary = el.querySelector('summary');
              return {
                isOpen: Boolean(el.open),
                summaryText: summary?.innerText || '',
                showVisible: getComputedStyle(summary.querySelector('.toggle-when-closed')).display !== 'none',
                hideHidden: getComputedStyle(summary.querySelector('.toggle-when-open')).display === 'none',
              };
            }"""
        )
        assert closed_state["isOpen"] is False, f"{label}: expected collapsed by default"
        assert "COAs" in closed_state["summaryText"], f"{label}: missing COA count"
        assert "% Approved" in closed_state["summaryText"], f"{label}: missing approval %"
        assert closed_state["showVisible"] is True
        assert closed_state["hideHidden"] is True

        det.locator("summary").click()
        open_state = det.evaluate(
            """(el) => {
              const summary = el.querySelector('summary');
              return {
                isOpen: Boolean(el.open),
                showHidden: getComputedStyle(summary.querySelector('.toggle-when-closed')).display === 'none',
                hideVisible: getComputedStyle(summary.querySelector('.toggle-when-open')).display !== 'none',
              };
            }"""
        )
        assert open_state["isOpen"] is True, f"{label}: expected open after clicking summary"
        assert open_state["showHidden"] is True
        assert open_state["hideVisible"] is True

    # Call site 1: Historic District boundary inspector (#bnd=historic_districts:Norhill Historic District)
    page.evaluate(
        "() => { window.location.hash = 'bnd=historic_districts:Norhill Historic District&lat=29.7935&lng=-95.3887&z=15.0'; }"
    )
    _assert_collapsed_then_expand_in_inspector("Historic District boundary inspector")

    # Call site 2: Building inspector for a Norhill Historic District parcel (#hcad=0621100000014) -> Permits tab
    page.goto(f"{atlas_base_url}/index.html?view=building#hcad=0621100000014&layers=hahc_coa", wait_until="domcontentloaded")
    wait_for_atlas_ready(page)
    permits_tab = page.locator('[data-inspector-tab="permits"]').first
    permits_tab.wait_for(state="visible", timeout=15000)
    permits_tab.click()
    _assert_collapsed_then_expand_in_inspector("Building inspector")


def test_it3_queue_tab_reset_deeplink_exemption_and_view_mode_preservation(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """IT-3 (F2, F3): Deep-link ?app= lands directly without override; clicking any filter tab
    including All selects row 1 (or clears on empty tab); toggling View Mode preserves selected property."""
    page = guarded_page
    _setup_v14_monitor_page(page)

    # 1. Deep-link ?app=2026-9502 lands directly on 2026-9502 (second item, not row 1)
    page.goto(
        f"{atlas_base_url}/plat-monitor.html?mode=agenda&app=2026-9502",
        wait_until="domcontentloaded",
    )
    page.wait_for_selector("#list .row[data-app='2026-9502'][aria-current='true']", timeout=15000)

    # 2. Clicking 'All' tab resets selection consistently to first visible row (F2)
    page.locator('#tabs [data-g="all"]').click()
    first_row = page.locator("#list .row").first
    assert first_row.get_attribute("aria-current") == "true"

    # Clicking an empty tab clears detail cleanly without stale selection
    page.locator('#tabs [data-g="waiting"]').click()
    assert page.locator("#list .list-empty").is_visible()

    # 3. Select a non-first item in 'All' and toggle View Mode: single -> merged -> unmerged -> single (F3)
    page.locator('#tabs [data-g="all"]').click()
    target_row = page.locator("#list .row[data-app='2026-9502']").first
    target_row.click()
    assert target_row.get_attribute("aria-current") == "true"

    page.select_option("#cycleViewModeSelect", "merged")
    page.wait_for_selector("#list .row[aria-current='true']", timeout=10000)
    assert "2026-9502" in page.locator("#detail").inner_text()

    page.select_option("#cycleViewModeSelect", "unmerged")
    page.wait_for_selector("#list .row[aria-current='true']", timeout=10000)
    assert "2026-9502" in page.locator("#detail").inner_text()

    page.select_option("#cycleViewModeSelect", "single")
    page.wait_for_selector("#list .row[aria-current='true']", timeout=10000)
    assert "2026-9502" in page.locator("#detail").inner_text()


def test_it4_demolition_drawer_focus_inert_60_address_truncation_toggles_and_collapse_card(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """IT-4 (F4, F6, F8, F9): Demolition Stats smooth grid drawer + inert focus exclusion,
    60-address headline truncation + full-address search retention, standardized toggle pills,
    and Collapse card round-trip on expanded folded Record/Closed cards."""
    page = guarded_page
    ts = past_utc_iso(120)
    seed_staff_auth_in_browser_storage(page)
    _setup_v14_monitor_page(
        page,
        parcels_by_id={
            "0999999000001": {
                "parcel_id": "0999999000001",
                "hcad_num": "0999999000001",
                "primary_address": "7108 SAMPLE SMOKE ST",
                "review_status": "assessed",
                "significance_level": "not_significant",
                "advocacy_status": "closed",
                "outcome": "not_relevant",
                "attention_level": "record",
                "updated_at": ts,
            }
        },
        decisions_by_id={
            "0999999000001": {
                "decision_id": "DEC:0999999000001",
                "parcel_id": "0999999000001",
                "review_status": "assessed",
                "significance_level": "not_significant",
                "advocacy_status": "closed",
                "outcome": "not_relevant",
                "decided_at": ts,
            }
        },
    )

    page.goto(f"{atlas_base_url}/plat-monitor.html", wait_until="domcontentloaded")
    page.wait_for_selector("#app:not(.hidden)", timeout=15000)

    # F4: Demolition Stats drawer starts collapsed with inert + aria-hidden, opens smoothly, closes cleanly
    drawer = page.locator("#demoBenchmarksDrawer")
    btn = page.locator("#toggleDemoBenchmarksBtn")
    assert drawer.evaluate("el => !el.classList.contains('is-open') && el.inert === true && el.getAttribute('aria-hidden') === 'true'")
    assert btn.get_attribute("aria-expanded") == "false"
    btn.click()
    assert drawer.evaluate("el => el.classList.contains('is-open') && el.inert === false && el.getAttribute('aria-hidden') === 'false'")
    assert btn.get_attribute("aria-expanded") == "true"
    btn.click()
    assert drawer.evaluate("el => !el.classList.contains('is-open') && el.inert === true && el.getAttribute('aria-hidden') === 'true'")

    # F6: 60-lot plat truncates <h2> cleanly, puts full 60-address list in Evidence, and retains search matching
    page.locator('#tabs [data-g="all"]').click()
    page.fill("#q", "8918 Forest Hollow")
    page.wait_for_selector("#list .row[data-app='2026-1899']", timeout=10000)
    page.locator("#list .row[data-app='2026-1899']").click()
    h2_text = page.locator("#detail h2").inner_text().strip()
    assert h2_text == "8802 to 8920 Forest Hollow St (60 lots)"
    assert "\u2014" not in h2_text and "\u2013" not in h2_text

    # Open Evidence drawer and verify F8 standardized toggle + F6 60-item address drawer
    ev_drawer = page.locator('#detail details[data-drawer-key="evidence"]')
    assert ev_drawer.locator("> summary .drawer-chev").count() == 1
    assert ev_drawer.locator("> summary .drawer-toggle-pill").count() == 1
    ev_drawer.locator("> summary").click()
    addr_drawer = page.locator('#detail details[data-drawer-key="all-addresses"]')
    assert addr_drawer.get_attribute("data-all-addresses-count") == "60"
    addr_drawer.locator("> summary").click()
    assert addr_drawer.locator("li").count() == 60

    # F9: Folded confirmed Record/Closed card expands via #expandFoldedCardBtn and re-folds via #collapseFoldedCardBtn
    page.fill("#q", "")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-app='2026-9501']").click()
    page.wait_for_selector("#expandFoldedCardBtn", timeout=10000)
    assert page.locator("#collapseFoldedCardBtn").count() == 0
    page.click("#expandFoldedCardBtn")
    page.wait_for_selector("#collapseFoldedCardBtn", timeout=10000)
    page.click("#collapseFoldedCardBtn")
    page.wait_for_selector("#expandFoldedCardBtn", timeout=10000)
    assert page.locator("#collapseFoldedCardBtn").count() == 0


def test_it5_spatial_thumbnails_everywhere_offline_fallback_and_mobile_geometry(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """IT-5 (F7): Interactive 610-Loop PiP thumbnail at top-left detail header (no duplicate in
    Evidence GIS box), compact non-interactive lazy thumbnails in queue rows, graceful SVG fallback
    when ArcGIS tile requests abort, and zero horizontal overflow at 1440px and 375px."""
    page = guarded_page
    _setup_v14_monitor_page(page)
    # Abort ArcGIS tile requests to verify clean offline fallback without errors
    page.route("**/arcgisonline.com/**", lambda route: route.abort())

    page.set_viewport_size(DEFAULT_E2E_VIEWPORT)
    page.goto(f"{atlas_base_url}/plat-monitor.html", wait_until="domcontentloaded")
    page.wait_for_selector("#list .row[data-app='2026-9501']", timeout=15000)
    page.locator("#list .row[data-app='2026-9501']").click()

    # Top-left detail header interactive thumbnail + working 610-Loop PiP
    detail_thumb = page.locator('[data-plat-detail-spatial-thumb="1"] [data-spatial-thumb="1"]')
    detail_thumb.wait_for(state="visible", timeout=10000)
    detail_thumb.locator('[data-spatial-pip-toggle="1"]').click()
    assert detail_thumb.locator(".atlas-spatial-pip-popover").is_visible()

    # Evidence keeps GIS metadata box with zero duplicate thumbnail
    page.locator('#detail details[data-drawer-key="evidence"] summary').click()
    gis_box = page.locator('[data-plattracker-gis-box="1"]')
    gis_box.wait_for(state="visible", timeout=10000)
    assert gis_box.locator('[data-spatial-thumb="1"]').count() == 0

    # Queue rows render compact non-interactive thumbnails with explicit dimensions and zero nested <button>
    compact_meta = page.evaluate(
        """() => {
          const thumbs = Array.from(document.querySelectorAll('#list [data-spatial-thumb-compact="1"]'));
          return {
            count: thumbs.length,
            nestedButtons: thumbs.reduce((acc, el) => acc + el.querySelectorAll('button').length, 0),
            allLazyWithDims: thumbs.every(el => {
              const img = el.querySelector('img');
              return Boolean(img && img.getAttribute('loading') === 'lazy' && img.getAttribute('width') && img.getAttribute('height'));
            }),
            desktopOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
          };
        }"""
    )
    assert compact_meta["count"] >= 1
    assert compact_meta["nestedButtons"] == 0
    assert compact_meta["allLazyWithDims"] is True
    assert compact_meta["desktopOverflow"] is False

    # 375px mobile viewport geometry check (deterministic rAF settle, zero fixed sleep)
    page.set_viewport_size(MOBILE_375_VIEWPORT)
    page.evaluate("() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")
    mobile_overflow = page.evaluate(
        "() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1"
    )
    assert mobile_overflow is False, "Expected zero horizontal overflow at 375px mobile viewport"


def test_it6_screener_immediate_send_midflight_switch_storycheck_undo_and_faults(
    page: Any,
    atlas_base_url: str,
) -> None:
    """IT-6 (F10, F13): Screener immediate Send Suggestion blocks double-clicks under deterministic
    fetch gating, clears screening notes draft cleanly into disabled '✓ Suggestion Sent', isolates
    mid-flight row switches, re-enables as Update Suggestion on Story Check edit, resets on Undo,
    keeps local state/cache clean after HTTP 500, and recovers cleanly from conflict:true."""
    configure_fast_e2e_context(page.context, atlas_base_url)
    page.set_viewport_size(DEFAULT_E2E_VIEWPORT)
    page_errors, console_errors, _ = attach_error_monitors(page, atlas_base_url)
    seed_screener_auth_in_browser_storage(page, email="volunteer.alpha@houston-building-atlas.local")
    # Deterministic browser-level fetch gate (zero time.sleep / wait_for_timeout)
    page.add_init_script(
        """(() => {
          const origFetch = window.fetch.bind(window);
          window.__holdDecisionPosts = false;
          window.__heldResolvers = [];
          window.__decisionPostResponsesSettled = 0;
          window.__releaseAllHeldDecisionPosts = () => {
            const list = window.__heldResolvers.splice(0);
            list.forEach((fn) => fn());
          };
          window.fetch = async (input, init) => {
            const url = typeof input === 'string' ? input : (input?.url || '');
            const bodyStr = typeof init?.body === 'string' ? init.body : '';
            const isDecisionPost =
              url.includes('script.google.com/macros') &&
              bodyStr.includes('"upsert_parcel_decision"');
            if (isDecisionPost && window.__holdDecisionPosts) {
              await new Promise((resolve) => window.__heldResolvers.push(resolve));
            }
            const res = await origFetch(input, init);
            if (isDecisionPost) window.__decisionPostResponsesSettled += 1;
            return res;
          };
        })();"""
    )
    rpc_state = {"force_500": False, "force_conflict": False, "decision_posts": []}

    plat_doc = _build_f0_f13_plat_fixture()
    parcels_by_id: dict[str, dict[str, Any]] = {}
    decisions_by_id: dict[str, dict[str, Any]] = {}
    clock = make_monotonic_utc_clock()

    page.route(
        "**/public/data/plat_agenda_monitor.json*",
        lambda route: route.fulfill(
            status=200,
            content_type="application/json; charset=utf-8",
            body=json.dumps(plat_doc).encode("utf-8"),
        ),
    )

    base_hook = make_smoke_monitoring_webhook(
        parcels_by_id=parcels_by_id,
        decisions_by_id=decisions_by_id,
        watchlist_by_id={},
        staff_strategy_by_id={},
        saved_parcel_patches=rpc_state["decision_posts"],
        saved_watch_dossiers=[],
        saved_staff_records=[],
        next_server_iso=clock,
    )

    def _fault_webhook(route: Any) -> None:
        if route.request.method.upper() == "POST":
            body = json.loads(route.request.post_data or "{}")
            if body.get("action") == "upsert_parcel_decision":
                if rpc_state["force_500"]:
                    rpc_state["force_500"] = False
                    route.fulfill(
                        status=500,
                        content_type="application/json; charset=utf-8",
                        headers={"Access-Control-Allow-Origin": "*"},
                        body=b'{"ok":false,"error":"Injected HTTP 500"}',
                    )
                    return
                if rpc_state["force_conflict"]:
                    rpc_state["force_conflict"] = False
                    route.fulfill(
                        status=200,
                        content_type="application/json; charset=utf-8",
                        headers={"Access-Control-Allow-Origin": "*"},
                        body=json.dumps(
                            {
                                "ok": False,
                                "authorized": True,
                                "conflict": True,
                                "error": "Concurrent update",
                                "currentParcel": parcels_by_id.get(body.get("parcel_id"), {}),
                                "currentDecision": decisions_by_id.get(body.get("parcel_id"), {}),
                            }
                        ).encode("utf-8"),
                    )
                    return
        base_hook(route)

    page.route("**/script.google.com/macros/**", _fault_webhook)

    page.goto(f"{atlas_base_url}/plat-monitor.html", wait_until="domcontentloaded")
    page.wait_for_selector("#list .row[data-app='2026-9501']", timeout=15000)
    page.locator("#list .row[data-app='2026-9501']").click()

    # 1. Select Act + High, type non-empty screening note, and click Send Suggestion under held fetch ->
    #    observe immediate disabled "Sending...", verify double-click blocked (1 RPC only), release fetch ->
    #    settles cleanly to disabled "✓ Suggestion Sent" (proving screeningNotesDraft was cleared).
    page.locator('[data-unified-decision="act"]').click()
    page.locator('[data-parcel-rec-sig="high"]').click()
    page.locator("#parcelScreeningNotesInput").fill("1925 Craftsman bungalow with intact porch")
    page.evaluate("() => { window.__holdDecisionPosts = true; }")
    send_btn = page.locator("#sendScreenerSuggestionBtn")
    send_btn.click()
    wait_until(
        page,
        lambda: "Sending" in (page.locator("#sendScreenerSuggestionBtn").inner_text() or "")
        and page.locator("#sendScreenerSuggestionBtn").is_disabled(),
        "Expected immediate disabled 'Sending...' state while RPC is held",
    )
    # Rapid second click while disabled must not enqueue a second RPC
    send_btn.click(force=True)
    page.evaluate("() => { window.__holdDecisionPosts = false; window.__releaseAllHeldDecisionPosts(); }")
    wait_until(
        page,
        lambda: "Suggestion Sent" in (page.locator("#sendScreenerSuggestionBtn").inner_text() or ""),
        "Expected transition to disabled '✓ Suggestion Sent' even with non-empty screening notes",
        timeout_ms=5000,
    )
    assert send_btn.is_disabled(), "CTA must remain disabled '✓ Suggestion Sent' after committing notes"
    assert len(rpc_state["decision_posts"]) == 1
    assert "1925 Craftsman bungalow with intact porch" in (page.locator("#parcelScreeningNotesInput").input_value() or "")

    # 2. Edit Story Check -> immediately re-enables button as "Update Suggestion"
    page.locator("#storyCheckDrawer summary").click()
    page.locator('[data-story-note="city_directories_1866_1926"]').fill("Verified in 1926 directory")
    assert send_btn.is_enabled()
    assert "Update Suggestion" in send_btn.inner_text()

    # 3. Click Undo on pinned bar -> resets submission state cleanly back to idle
    page.click("#undoPinnedActionBtn")
    wait_until(
        page,
        lambda: page.locator("#postActionPinnedBar").count() == 0,
        "Expected Undo to dismiss pinned bar",
    )

    # 4. Fault injection: HTTP 500 error leaves localStorage role cache untouched (no leaked recommendation)
    #    and shows Retry Send Suggestion, then retry succeeds cleanly
    rpc_state["force_500"] = True
    page.locator('[data-unified-decision="watch"]').click()
    page.locator('[data-parcel-rec-sig="moderate"]').click()
    page.locator("#sendScreenerSuggestionBtn").click()
    wait_until(
        page,
        lambda: "Retry" in (page.locator("#sendScreenerSuggestionBtn").inner_text() or ""),
        "Expected HTTP 500 to show Retry label",
    )
    assert page.locator('[data-screener-send-error="1"]').is_visible()
    leaked_in_cache = page.evaluate(
        """() => {
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (!k || !k.includes('monitoring_state')) continue;
            const raw = localStorage.getItem(k) || '';
            try {
              const parsed = JSON.parse(raw);
              const hit = (parsed.parcels || []).find(p => p.parcel_id === '0999999000001');
              if (hit && hit.recommended_outcome === 'watch') return true;
            } catch (_e) {}
          }
          return false;
        }"""
    )
    assert leaked_in_cache is False, "Failed HTTP 500 Screener RPC must NOT persist recommendation into role cache"

    page.locator("#sendScreenerSuggestionBtn").click()
    wait_until(
        page,
        lambda: "Suggestion Sent" in (page.locator("#sendScreenerSuggestionBtn").inner_text() or ""),
        "Expected retry after HTTP 500 to succeed without spurious 409",
    )
    # Hovering over disabled "Suggestion Sent" keeps soft-mint background rather than dark green
    page.locator("#sendScreenerSuggestionBtn").hover(force=True)
    sent_hover_bg = page.locator("#sendScreenerSuggestionBtn").evaluate("el => getComputedStyle(el).backgroundColor")
    assert sent_hover_bg == "rgb(225, 243, 232)", f"Expected calm soft-mint hover on Suggestion Sent, got {sent_hover_bg}"

    # 5. Fault injection: conflict:true triggers cloud reload and error recovery cleanly
    rpc_state["force_conflict"] = True
    page.locator('[data-unified-decision="record"]').click()
    page.locator("#sendScreenerSuggestionBtn").click()
    wait_until(
        page,
        lambda: page.locator('[data-screener-send-error="1"]').is_visible()
        and "Retry" in (page.locator("#sendScreenerSuggestionBtn").inner_text() or ""),
        "Expected conflict:true to show conflict error banner and Retry CTA after pulling latest cloud state",
    )

    # 6. Mid-flight row switch isolation: hold decision POST on row 2, switch to row 3, release and wait for settlement
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-app='2026-9502']").click()
    page.locator('[data-unified-decision="act"]').click()
    before_settled = page.evaluate("() => window.__decisionPostResponsesSettled")
    page.evaluate("() => { window.__holdDecisionPosts = true; }")
    page.locator("#sendScreenerSuggestionBtn").click()
    wait_until(
        page,
        lambda: page.evaluate("() => window.__heldResolvers.length === 1"),
        "Expected row 2 RPC to be held in flight",
    )
    page.locator("#list .row[data-app='2026-1899']").click()
    page.evaluate("() => { window.__holdDecisionPosts = false; window.__releaseAllHeldDecisionPosts(); }")
    wait_until(
        page,
        lambda: page.evaluate("() => window.__decisionPostResponsesSettled") > before_settled,
        "Expected held row 2 RPC to settle cleanly",
    )
    # Row 3's Send Suggestion button must NOT show "Suggestion Sent" from Row 2's in-flight response
    assert "Suggestion Sent" not in page.locator("#sendScreenerSuggestionBtn").inner_text()
    assert not page_errors, f"Unexpected page errors: {page_errors}"
    unexpected_console = [e for e in console_errors if "status of 500" not in e]
    assert not unexpected_console, f"Unexpected console errors: {unexpected_console}"


def test_it7_staff_sync_refresh_approve_dismiss_adjusted_decision_and_undo(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """IT-7 (F11, F12, F13): Staff sees Synced badge + 1-click Refresh pulling new Screener
    suggestions; blue banner displays Screener attribution + Approve/Dismiss (zero #adjustScreenerRecBtn);
    editing toggles Save Adjusted Decision; Dismiss preserves confirmed review_status and Cloud Undo restores."""
    page = guarded_page
    seed_staff_auth_in_browser_storage(page)
    t0 = past_utc_iso(180)
    env = _setup_v14_monitor_page(
        page,
        parcels_by_id={
            # Previously Staff-confirmed parcel with a fresh Screener suggestion
            "0999999000002": {
                "parcel_id": "0999999000002",
                "hcad_num": "0999999000002",
                "primary_address": "1644 SAMPLE OAKDALE ST",
                "review_status": "screener_recommended",
                "significance_level": "high",
                "advocacy_status": "active_advocacy",
                "recommended_outcome": "watch",
                "recommended_significance": "moderate",
                "updated_by": "Preservation Staff",
                "updated_at": t0,
            }
        },
        decisions_by_id={
            "0999999000002": {
                "decision_id": "DEC:0999999000002",
                "parcel_id": "0999999000002",
                "review_status": "screener_recommended",
                "significance_level": "high",
                "advocacy_status": "active_advocacy",
                "recommended_outcome": "watch",
                "recommended_significance": "moderate",
                "screening_notes": "Screener field observation",
                "decided_at": t0,
                "history_json": json.dumps(
                    {
                        "entries": [
                            {
                                "at": t0,
                                "role": "screener",
                                "by": "volunteer.alpha",
                                "recommended_outcome": "watch",
                                "recommended_significance": "moderate",
                            }
                        ]
                    }
                ),
            }
        },
    )

    page.goto(f"{atlas_base_url}/plat-monitor.html", wait_until="domcontentloaded")
    page.wait_for_selector("#cloudSyncBadge:not(.hidden)", timeout=15000)
    wait_until(
        page,
        lambda: "Synced" in (page.locator("#cloudSyncBadge").inner_text() or ""),
        "Expected #cloudSyncBadge to reach Synced state",
    )

    # F11: Inject a brand-new Screener suggestion server-side on parcel 0999999000001 and click 1-click Refresh
    t1 = env["clock"]()
    env["parcels_by_id"]["0999999000001"] = {
        "parcel_id": "0999999000001",
        "hcad_num": "0999999000001",
        "primary_address": "7108 SAMPLE SMOKE ST",
        "review_status": "screener_recommended",
        "recommended_outcome": "act",
        "recommended_significance": "high",
        "updated_by": "volunteer.alpha",
        "updated_at": t1,
    }
    env["decisions_by_id"]["0999999000001"] = {
        "decision_id": "DEC:0999999000001",
        "parcel_id": "0999999000001",
        "review_status": "screener_recommended",
        "recommended_outcome": "act",
        "recommended_significance": "high",
        "decided_at": t1,
        "history_json": json.dumps(
            {"entries": [{"at": t1, "role": "screener", "by": "volunteer.alpha"}]}
        ),
    }

    page.click("#refreshCloudSyncBtn")
    page.locator("#list .row[data-app='2026-9501']").click()
    page.wait_for_selector("#screenerRecBanner", timeout=10000)

    # F12 + F13: Banner attribution + mutual exclusion
    banner_txt = page.locator("#screenerRecBanner").inner_text()
    assert "(volunteer.alpha)" in banner_txt
    assert page.locator("#adjustScreenerRecBtn").count() == 0
    assert page.locator("#approveScreenerSigBtn").is_enabled()
    assert page.locator("#confirmUnifiedDecisionBtn").is_disabled()
    assert page.locator("#confirmAddWatchlistBtn").is_enabled()
    assert "Approve & Add to Watchlist" in page.locator("#confirmAddWatchlistBtn").inner_text()

    # Editing significance disables Approve (with unmistakable muted gray styling) and enables Save Adjusted Decision; reverting restores Approve!
    approve_enabled_bg = page.locator("#approveScreenerSigBtn").evaluate("el => getComputedStyle(el).backgroundColor")
    page.locator('[data-parcel-conf-sig="moderate"]').click()
    assert page.locator("#approveScreenerSigBtn").is_disabled()
    approve_disabled_bg = page.locator("#approveScreenerSigBtn").evaluate("el => getComputedStyle(el).backgroundColor")
    assert approve_disabled_bg != approve_enabled_bg, (
        f"Disabled Approve Suggestion must visibly change background away from enabled green ({approve_enabled_bg})"
    )
    assert page.locator("#confirmUnifiedDecisionBtn").is_enabled()
    assert "Save Adjusted Decision" in page.locator("#confirmUnifiedDecisionBtn").inner_text()
    page.locator('[data-parcel-conf-sig="high"]').click()
    assert page.locator("#approveScreenerSigBtn").is_enabled()
    assert page.locator("#confirmUnifiedDecisionBtn").is_disabled()

    # Dismiss Suggestion on previously Staff-confirmed parcel 0999999000002 -> stays unfolded with Staff review header,
    # stages Significance/Threat edits without premature cloud writes, and optimistically dismisses while preserving review_status='assessed'
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-app='2026-9502']").click()
    page.wait_for_selector("#screenerRecBanner", timeout=10000)
    assert page.locator("#collapseFoldedCardBtn").count() == 0
    assert "Screener suggestion ready for Staff review" in page.locator("#parcelSignificanceCard").inner_text()
    assert "(volunteer.alpha)" in page.locator("#screenerRecBanner").inner_text()
    # Adjust both significance AND Threat Category on previously-confirmed parcel with pending Screener suggestion ->
    # must stage strictly in Agenda draft, disable Approve, and leave zero queued cloud writes
    # (verified deterministically because clicking Dismiss below flushes any pending debounced patch first).
    before_upserts = sum(1 for p in env["saved_patches"] if p.get("action") == "upsert_parcel_decision")
    page.locator('[data-parcel-conf-sig="high"]').click()
    first_threat_btn = page.locator("[data-threat-cat-toggle]").first
    first_threat_btn.click()
    assert page.locator("#approveScreenerSigBtn").is_disabled()
    assert "Save Adjusted Decision" in page.locator("#confirmUnifiedDecisionBtn").inner_text()
    assert "Synced" in (page.locator("#cloudSyncBadge").inner_text() or "")
    first_threat_btn.click()
    page.locator('[data-parcel-conf-sig="moderate"]').click()
    assert page.locator("#approveScreenerSigBtn").is_enabled()
    page.click("#dismissScreenerRecBtn")
    # Optimistic instant dismissal removes banner immediately
    page.locator("#screenerRecBanner").wait_for(state="detached", timeout=2000)
    assert page.locator("#screenerRecBanner").count() == 0
    wait_until(
        page,
        lambda: env["parcels_by_id"]["0999999000002"]["recommended_outcome"] == "",
        "Expected dismiss_screener_suggestion RPC to clear recommendation",
    )
    after_upserts = sum(1 for p in env["saved_patches"] if p.get("action") == "upsert_parcel_decision")
    assert after_upserts == before_upserts, (
        "Adjusting significance or Threat Category while a Screener suggestion is pending must not enqueue upsert_parcel_decision writes"
    )
    assert env["parcels_by_id"]["0999999000002"]["review_status"] == "assessed"

    # Cloud Undo restores exact Screener suggestion AND original 'volunteer.alpha' attribution!
    page.click("#undoPinnedActionBtn")
    page.wait_for_selector("#screenerRecBanner", timeout=10000)
    assert "(volunteer.alpha)" in page.locator("#screenerRecBanner").inner_text()
    wait_until(
        page,
        lambda: env["parcels_by_id"]["0999999000002"]["recommended_outcome"] == "watch",
        "Expected Undo to restore recommended_outcome on server",
    )


def _setup_dismiss_resilience_page(page: Any, atlas_base_url: str) -> dict[str, Any]:
    """Shared isolated fixture for deterministic optimistic Dismiss fault, retry, and mid-flight Undo E2E tests."""
    configure_fast_e2e_context(page.context, atlas_base_url)
    page.set_viewport_size(DEFAULT_E2E_VIEWPORT)
    page_errors, console_errors, _ = attach_error_monitors(page, atlas_base_url)
    seed_staff_auth_in_browser_storage(page)
    page.add_init_script(
        """(() => {
          const origFetch = window.fetch.bind(window);
          window.__holdDismissPosts = false;
          window.__heldDismissResolvers = [];
          window.__dismissResponsesSettled = 0;
          window.__releaseHeldDismissPosts = () => {
            const list = window.__heldDismissResolvers.splice(0);
            list.forEach((fn) => fn());
          };
          window.fetch = async (input, init) => {
            const url = typeof input === 'string' ? input : (input?.url || '');
            const bodyStr = typeof init?.body === 'string' ? init.body : '';
            const isDismissPost =
              url.includes('script.google.com/macros') &&
              bodyStr.includes('"dismiss_screener_suggestion"');
            if (isDismissPost && window.__holdDismissPosts) {
              await new Promise((resolve) => window.__heldDismissResolvers.push(resolve));
            }
            const res = await origFetch(input, init);
            if (isDismissPost) window.__dismissResponsesSettled += 1;
            return res;
          };
        })();"""
    )

    t0 = past_utc_iso(180)
    plat_doc = _build_f0_f13_plat_fixture()
    parcels_by_id: dict[str, dict[str, Any]] = {
        "0999999000002": {
            "parcel_id": "0999999000002",
            "hcad_num": "0999999000002",
            "primary_address": "1644 SAMPLE OAKDALE ST",
            "review_status": "assessed",
            "significance_level": "high",
            "advocacy_status": "active_advocacy",
            "recommended_outcome": "watch",
            "recommended_significance": "moderate",
            "updated_by": "Preservation Staff",
            "updated_at": t0,
        }
    }
    decisions_by_id: dict[str, dict[str, Any]] = {
        "0999999000002": {
            "decision_id": "DEC:0999999000002",
            "parcel_id": "0999999000002",
            "review_status": "assessed",
            "significance_level": "high",
            "advocacy_status": "active_advocacy",
            "recommended_outcome": "watch",
            "recommended_significance": "moderate",
            "screening_notes": "Screener field observation",
            "decided_at": t0,
            "history_json": json.dumps(
                {
                    "entries": [
                        {
                            "at": t0,
                            "role": "screener",
                            "by": "volunteer.alpha",
                            "recommended_outcome": "watch",
                            "recommended_significance": "moderate",
                        }
                    ]
                }
            ),
        }
    }
    clock = make_monotonic_utc_clock()
    rpc_state: dict[str, Any] = {
        "force_dismiss_500": False,
        "force_dismiss_stale_conflict": False,
        "fail_retry_with_500": False,
        "dismiss_calls": [],
        "saved_patches": [],
    }
    page.route(
        "**/public/data/plat_agenda_monitor.json*",
        lambda route: route.fulfill(
            status=200,
            content_type="application/json; charset=utf-8",
            body=json.dumps(plat_doc).encode("utf-8"),
        ),
    )
    base_hook = make_smoke_monitoring_webhook(
        parcels_by_id=parcels_by_id,
        decisions_by_id=decisions_by_id,
        watchlist_by_id={},
        staff_strategy_by_id={},
        saved_parcel_patches=rpc_state["saved_patches"],
        saved_watch_dossiers=[],
        saved_staff_records=[],
        next_server_iso=clock,
    )

    def _dismiss_fault_webhook(route: Any) -> None:
        if route.request.method.upper() == "POST":
            body = json.loads(route.request.post_data or "{}")
            if body.get("action") == "dismiss_screener_suggestion":
                rpc_state["dismiss_calls"].append(body)
                if rpc_state["force_dismiss_500"]:
                    rpc_state["force_dismiss_500"] = False
                    route.fulfill(
                        status=500,
                        content_type="application/json; charset=utf-8",
                        headers={"Access-Control-Allow-Origin": "*"},
                        body=b'{"ok":false,"error":"Simulated dismiss HTTP 500"}',
                    )
                    return
                if rpc_state["force_dismiss_stale_conflict"]:
                    rpc_state["force_dismiss_stale_conflict"] = False
                    if rpc_state["fail_retry_with_500"]:
                        rpc_state["fail_retry_with_500"] = False
                        rpc_state["force_dismiss_500"] = True
                    shifted_ts = clock()
                    parcels_by_id["0999999000002"]["updated_at"] = shifted_ts
                    decisions_by_id["0999999000002"]["decided_at"] = shifted_ts
                    route.fulfill(
                        status=200,
                        content_type="application/json; charset=utf-8",
                        headers={"Access-Control-Allow-Origin": "*"},
                        body=json.dumps(
                            {
                                "ok": False,
                                "authorized": True,
                                "conflict": True,
                                "error": "Concurrent timestamp shift",
                                "currentParcel": parcels_by_id["0999999000002"],
                                "currentDecision": decisions_by_id["0999999000002"],
                            }
                        ).encode("utf-8"),
                    )
                    return
        base_hook(route)

    page.route("**/script.google.com/macros/**", _dismiss_fault_webhook)
    page.goto(f"{atlas_base_url}/plat-monitor.html", wait_until="domcontentloaded")
    page.wait_for_selector("#cloudSyncBadge:not(.hidden)", timeout=15000)
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-app='2026-9502']").click()
    page.wait_for_selector("#screenerRecBanner", timeout=10000)
    return {
        "t0": t0,
        "parcels_by_id": parcels_by_id,
        "decisions_by_id": decisions_by_id,
        "rpc_state": rpc_state,
        "page_errors": page_errors,
        "console_errors": console_errors,
    }


def test_it8a_optimistic_dismiss_http_500_rollback_and_inline_error(
    page: Any,
    atlas_base_url: str,
) -> None:
    """IT-8a: HTTP 500 on optimistic Dismiss rolls back #screenerRecBanner and renders inline [data-dismiss-error='1']."""
    ctx = _setup_dismiss_resilience_page(page, atlas_base_url)
    ctx["rpc_state"]["force_dismiss_500"] = True
    page.click("#dismissScreenerRecBtn")
    wait_until(
        page,
        lambda: page.locator('#screenerRecBanner [data-dismiss-error="1"]').is_visible(),
        "Expected HTTP 500 dismiss failure to roll back banner and render inline [data-dismiss-error='1']",
        timeout_ms=5000,
    )
    assert "(volunteer.alpha)" in page.locator("#screenerRecBanner").inner_text()
    assert ctx["parcels_by_id"]["0999999000002"]["recommended_outcome"] == "watch"
    assert not ctx["page_errors"]
    assert not [e for e in ctx["console_errors"] if "status of 500" not in e]


def test_it8b_optimistic_dismiss_conflict_retry_and_failed_retry_timestamp_safety(
    page: Any,
    atlas_base_url: str,
) -> None:
    """IT-8b: Stale-timestamp conflict retries once automatically; a failed retry does NOT prematurely advance
    coordinator timestamp before succeeding on the subsequent attempt."""
    ctx = _setup_dismiss_resilience_page(page, atlas_base_url)
    # First prove failed retry rolls back cleanly without advancing local timestamp to the shifted ts
    ctx["rpc_state"]["force_dismiss_stale_conflict"] = True
    ctx["rpc_state"]["fail_retry_with_500"] = True
    page.click("#dismissScreenerRecBtn")
    wait_until(
        page,
        lambda: page.locator('#screenerRecBanner [data-dismiss-error="1"]').is_visible(),
        "Expected failed retry to roll back cleanly with inline error",
        timeout_ms=5000,
    )
    assert len(ctx["rpc_state"]["dismiss_calls"]) == 2
    assert ctx["rpc_state"]["dismiss_calls"][0]["expected_updated_at"] == ctx["t0"]
    shifted_ts = ctx["rpc_state"]["dismiss_calls"][1]["expected_updated_at"]
    assert shifted_ts != ctx["t0"]

    # Next Dismiss click still sends original t0 (proving failed retry did NOT prematurely commit shifted_ts),
    # hits stale conflict against shifted_ts, and succeeds automatically on its 1-time retry!
    page.click("#dismissScreenerRecBtn")
    page.locator("#screenerRecBanner").wait_for(state="detached", timeout=2000)
    wait_until(
        page,
        lambda: len(ctx["rpc_state"]["dismiss_calls"]) == 4
        and ctx["parcels_by_id"]["0999999000002"]["recommended_outcome"] == "",
        "Expected automatic 1-time retry with refreshed server timestamp to succeed cleanly",
        timeout_ms=5000,
    )
    assert ctx["rpc_state"]["dismiss_calls"][2]["expected_updated_at"] == ctx["t0"]
    assert ctx["rpc_state"]["dismiss_calls"][3]["expected_updated_at"] == shifted_ts
    assert page.locator("#screenerRecBanner").count() == 0
    assert not ctx["page_errors"]
    assert not [e for e in ctx["console_errors"] if "status of 500" not in e]


def test_it8c_optimistic_dismiss_midflight_undo_and_sync_badge_recovery(
    page: Any,
    atlas_base_url: str,
) -> None:
    """IT-8c: Clicking Undo while Dismiss is held in flight restores the suggestion without late-response
    clobbering and settles #cloudSyncBadge back to Synced (never stuck on Syncing)."""
    ctx = _setup_dismiss_resilience_page(page, atlas_base_url)
    before_settled = page.evaluate("() => window.__dismissResponsesSettled")
    page.evaluate("() => { window.__holdDismissPosts = true; }")
    page.click("#dismissScreenerRecBtn")
    page.locator("#screenerRecBanner").wait_for(state="detached", timeout=2000)
    wait_until(
        page,
        lambda: page.evaluate("() => window.__heldDismissResolvers.length === 1"),
        "Expected dismiss RPC to be held in flight",
    )
    page.click("#undoPinnedActionBtn")
    page.wait_for_selector("#screenerRecBanner", timeout=5000)
    page.evaluate("() => { window.__holdDismissPosts = false; window.__releaseHeldDismissPosts(); }")
    wait_until(
        page,
        lambda: page.evaluate("() => window.__dismissResponsesSettled") > before_settled
        and ctx["parcels_by_id"]["0999999000002"]["recommended_outcome"] == "watch"
        and "Synced" in (page.locator("#cloudSyncBadge").inner_text() or ""),
        "Expected late-settling dismiss + Undo to restore recommendation and settle #cloudSyncBadge to Synced",
        timeout_ms=5000,
    )
    assert page.locator("#screenerRecBanner").is_visible()
    assert "(volunteer.alpha)" in page.locator("#screenerRecBanner").inner_text()
    assert not ctx["page_errors"]
    assert not ctx["console_errors"]
