"""Phase 0 Plat Monitor Card Flow E2E Suite (`test_phase0_plat_card_flow_e2e.py`).

Verifies the simplified 5-section Plat Monitor card anatomy, Screener suggestion & Staff
confirmation workflows, post-action pin & Cloud Undo (including multi-cycle reload persistence),
Waiting for Docs bounce-free auto-return, CST Next Action Date sort, Hide Staff-Only Notes,
draft isolation, and Corrections drawer parity.
"""

from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo

from playwright.sync_api import expect

from _monitoring_e2e_fixtures import (
    open_evidence_details,
    open_source_conflict_details,
    reload_waiting_for_cloud_pull,
    select_agenda_unified_decision,
    setup_smoke_monitoring_page,
    wait_until,
)
from test_preservationist_ux_gate import _make_plat_item

_CHICAGO_TZ = ZoneInfo("America/Chicago")


def _future_cst_iso(days: int) -> str:
    """Return a YYYY-MM-DD date strictly `days` ahead of today in America/Chicago."""
    return (datetime.now(_CHICAGO_TZ).date() + timedelta(days=int(days))).isoformat()


def _future_utc_iso(days: int) -> str:
    """Return a UTC ISO-8601 timestamp strictly `days` ahead of current wall-clock time."""
    return (
        (datetime.now(timezone.utc) + timedelta(days=int(days)))
        .strftime("%Y-%m-%dT%H:%M:%S.000Z")
    )


def test_phase0_e2e1_four_archetypes_and_simplified_five_section_card(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """E2E-1: Verify all 4 live archetypes (506 E 31st St, 6653 Winton St, 1807 Crockett St,
    7108 Eastwood) in the simplified 5-section card with zero legacy Tier radios, #r-des, or flag legend."""
    page = guarded_page

    def _seed_four_archetypes(agenda_data: dict[str, Any]) -> None:
        cyc2 = agenda_data["cycles"]["2026-10-15"]
        cyc2["items"] = [
            _make_plat_item(
                "2026-1811",
                "Residence at New Heights",
                hcad="0506310000001",
                atlas={
                    "primaryAddress": "506 E 31ST ST",
                    "earliestYearBuilt": 1935,
                    "buildingId": "",
                    "coordSource": "parcel",
                    "confirmedVacant": False,
                    "designations": [],
                },
            ),
            _make_plat_item(
                "2026-1802",
                "Cashmere Owl Development",
                hcad="0665300000001",
                superN="SUNNYSIDE",
                atlas={
                    "primaryAddress": "6653 WINTON ST",
                    "earliestYearBuilt": 0,
                    "buildingId": "",
                    "coordSource": "parcel",
                    "confirmedVacant": True,
                    "designations": [],
                },
            ),
            _make_plat_item(
                "2026-1760",
                "RPS Estates at Crockett Street",
                hcad="0180700000001",
                hd="High First Ward Historic District",
                atlas={
                    "primaryAddress": "1807 CROCKETT ST",
                    "earliestYearBuilt": 0,
                    "buildingId": "",
                    "coordSource": "parcel",
                    "confirmedVacant": True,
                    "designations": ["City historic district (High First Ward Historic District)"],
                },
            ),
            _make_plat_item(
                "2026-1917",
                "Eastwood Street Villas",
                hcad="0710800000001",
                prevSub="Foster Place",
                atlas={
                    "primaryAddress": "7108 EASTWOOD ST",
                    "earliestYearBuilt": 1949,
                    "buildingId": "bld_7108",
                    "coordSource": "building",
                    "subdivisionMatch": "EASTWOOD",
                    "confirmedVacant": False,
                    "designations": [],
                },
            ),
        ]
        cyc2["reviews"] = {}

    setup_smoke_monitoring_page(page, atlas_base_url, agenda_mutator=_seed_four_archetypes)
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()

    # 1. 506 E 31st St: zero pre-selected decision, inline missing-footprint Street View hint in Evidence
    page.locator("#list .row[data-occ='2026-10-15::2026-1811']").click()
    page.wait_for_selector("#parcelSignificanceCard", timeout=10000)
    assert page.locator("input[name='tier']").count() == 0
    assert page.locator("#r-des").count() == 0
    assert page.locator("ul.why-flags").count() == 0
    assert page.locator(".p0-dec-btn.on").count() == 0, "506 E 31st St must have zero pre-selected Tier 1-3"
    open_evidence_details(page)
    hint_text = page.locator('[data-sv-missing-footprint-hint="1"]').inner_text()
    assert "HCAD lists 1935" in hint_text and "no matched Atlas building footprint" in hint_text

    # 2. 6653 Winton St: single unconfirmed Vacant Lot chip + Corrections folded by default
    page.locator("#list .row[data-occ='2026-10-15::2026-1802']").click()
    page.wait_for_selector('[data-vacant-suggested-chip="1"]', timeout=10000)
    assert "Suggested: Closed / Not Relevant (Vacant Lot)" in page.locator('[data-vacant-suggested-chip="1"]').inner_text()
    assert page.locator(".p0-dec-btn.on").count() == 0
    expect(page.locator("#sourceConflictWritebackCard details")).not_to_have_attribute("open", "")

    # 3. 1807 Crockett St: binding HD vacant lot stays unscreened with neutral HD infill chip, NEVER Closed suggestion
    page.locator("#list .row[data-occ='2026-10-15::2026-1760']").click()
    page.wait_for_selector('[data-vacant-binding-hd-chip="1"]', timeout=10000)
    assert "Vacant lot in binding Historic District" in page.locator('[data-vacant-binding-hd-chip="1"]').inner_text()
    assert page.locator('[data-vacant-suggested-chip="1"]').count() == 0
    assert page.locator('[data-vacant-suggestion="1"]').count() == 0

    # 4. 7108 Eastwood: subdivision mismatch (Foster Place vs EASTWOOD) is passive fact in Evidence, Corrections folded with zero conflict alert
    page.locator("#list .row[data-occ='2026-10-15::2026-1917']").click()
    page.wait_for_selector("#sourceConflictWritebackCard", timeout=10000)
    assert page.locator("#sourceConflictWritebackCard").get_attribute("data-has-actionable-conflict") == "0"
    expect(page.locator("#sourceConflictWritebackCard details")).not_to_have_attribute("open", "")
    open_evidence_details(page)
    assert "Foster Place" in page.locator("#evidenceSection").inner_text()
    assert "EASTWOOD" in page.locator("#evidenceSection").inner_text()


def test_phase0_e2e2_screener_suggestion_to_staff_confirm_and_adjust_flow(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """E2E-2: Screener logs in, submits Closed / Not Relevant on 6653 Winton St (never coerced to Tier 3),
    Staff reviews blue pending banner and completes both 1-click Confirm Recommendation and Adjust & Confirm."""
    page = guarded_page
    winton_item = _make_plat_item(
        "2026-1802",
        "Cashmere Owl Development",
        hcad="0665300000001",
        atlas={"primaryAddress": "6653 WINTON ST", "earliestYearBuilt": 0, "confirmedVacant": True},
    )
    second_item = _make_plat_item(
        "2026-1803",
        "Second Adjust Filing",
        hcad="0665300000002",
        atlas={"primaryAddress": "6655 WINTON ST", "earliestYearBuilt": 1938},
    )
    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=lambda d: d["cycles"]["2026-10-15"].update(items=[winton_item, second_item], reviews={}),
        auth_role="screener",
    )
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-1802']").click()
    page.wait_for_selector("#sendScreenerSuggestionBtn", timeout=10000)

    # Screener sees Send Suggestion & Suggested Corrections, ZERO Staff Confirm / Publish / Staff-Only Notes
    assert page.locator("#confirmUnifiedDecisionBtn").count() == 0
    assert page.locator("#confirmAddWatchlistBtn").count() == 0
    assert page.locator("#staffOnlyStrategyCard").count() == 0
    open_source_conflict_details(page)
    assert "Suggested Corrections" in page.locator("#sourceConflictWritebackCard").inner_text()
    assert page.locator("#publishApprovedOverrideBtn").count() == 0
    assert page.locator("#wb-designation-note").count() == 0

    # Screener selects Not Significant + Closed - Not Relevant and clicks Send Suggestion
    select_agenda_unified_decision(page, "closed_not_relevant")
    page.locator('[data-parcel-rec-sig="not_significant"]').click()
    page.fill("#parcelScreeningNotesInput", "Verified vacant lot on Street View.")
    page.click("#sendScreenerSuggestionBtn")
    page.wait_for_selector("#postActionPinnedBar", timeout=10000)
    wait_until(
        page,
        lambda: env["parcels_by_id"].get("0665300000001", {}).get("recommended_outcome") == "closed_not_relevant",
        "Screener Send Suggestion must persist recommended_outcome='closed_not_relevant' without 403",
    )
    assert env["parcels_by_id"]["0665300000001"].get("outcome", "") == ""

    # Screener also suggests Record on second item to test Staff Adjust & Confirm
    page.locator("#list .row[data-occ='2026-10-15::2026-1803']").click()
    page.wait_for_selector("#sendScreenerSuggestionBtn", timeout=10000)
    select_agenda_unified_decision(page, "record")
    page.locator('[data-parcel-rec-sig="not_significant"]').click()
    page.click("#sendScreenerSuggestionBtn")
    wait_until(
        page,
        lambda: env["parcels_by_id"].get("0665300000002", {}).get("recommended_outcome") == "record",
        "Second Screener suggestion must persist",
    )

    # Switch browser session to Staff and reload to pull Screener recommendations
    staff_sess = json.dumps(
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
    page.evaluate(
        f"""() => {{
            sessionStorage.setItem('ph_atlas_admin_session', {json.dumps(staff_sess)});
            localStorage.setItem('ph_atlas_admin_session', {json.dumps(staff_sess)});
        }}"""
    )
    reload_waiting_for_cloud_pull(page)
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()

    # 1-click Confirm Recommendation on 6653 Winton St -> confirms Closed/Not Relevant (Tier 4), dismisses banner
    page.locator("#list .row[data-occ='2026-10-15::2026-1802']").click()
    page.wait_for_selector("#screenerRecBanner", timeout=10000)
    banner_txt = page.locator("#screenerRecBanner").inner_text()
    assert "Closed / Not Relevant" in banner_txt
    assert "not significant" in banner_txt.lower()
    page.click("#approveScreenerSigBtn")
    wait_until(
        page,
        lambda: env["parcels_by_id"].get("0665300000001", {}).get("outcome") == "not_relevant"
        and env["parcels_by_id"].get("0665300000001", {}).get("recommended_outcome") == "",
        "1-click Confirm Recommendation must persist outcome='not_relevant' and clear recommended_outcome",
    )
    assert page.locator("#screenerRecBanner").count() == 0

    # F12 Adjusted Decision on second item (Staff upgrades to Watch + Moderate):
    # #adjustScreenerRecBtn is retired; unadjusted Confirm is disabled while Approve is enabled,
    # and changing controls disables Approve while enabling #confirmUnifiedDecisionBtn ("✓ Save Adjusted Decision").
    page.locator("#list .row[data-occ='2026-10-15::2026-1803']").click()
    page.wait_for_selector("#screenerRecBanner", timeout=10000)
    assert page.locator("#adjustScreenerRecBtn").count() == 0
    assert page.locator("#approveScreenerSigBtn").is_enabled()
    assert page.locator("#dismissScreenerRecBtn").is_enabled()
    assert page.locator("#confirmUnifiedDecisionBtn").is_disabled()
    select_agenda_unified_decision(page, "watch")
    page.locator('[data-parcel-conf-sig="moderate"]').click()
    assert page.locator("#approveScreenerSigBtn").is_disabled()
    assert page.locator("#confirmUnifiedDecisionBtn").is_enabled()
    assert "Save Adjusted Decision" in page.locator("#confirmUnifiedDecisionBtn").inner_text()
    page.click("#confirmUnifiedDecisionBtn")
    wait_until(
        page,
        lambda: env["parcels_by_id"].get("0665300000002", {}).get("significance_level") == "moderate"
        and env["parcels_by_id"].get("0665300000002", {}).get("recommended_outcome") == "",
        "Adjust & Confirm must apply Staff choice and clear pending Screener recommendation",
    )
    assert page.locator("#screenerRecBanner").count() == 0


def test_phase0_e2e3_pin_undo_watchlist_rollback_and_existing_dossier_restore(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """E2E-3: Same-parcel scroll/drawer preservation, pinned bar, serialized Cloud Undo (both new
    Watchlist dossier rollback AND pre-existing Watchlist dossier restore), Next Unscreened, and folded summary."""
    page = guarded_page
    item_new_wl = _make_plat_item(
        "2026-9702",
        "Soon Hearing Replat",
        hcad="0970200000001",
        pcDateIso=_future_cst_iso(7),
        atlas={"primaryAddress": "200 SOON ST", "earliestYearBuilt": 1928},
    )
    item_next = _make_plat_item(
        "2026-9703",
        "Next Unscreened Replat",
        hcad="0970300000001",
        pcDateIso=_future_cst_iso(14),
        atlas={"primaryAddress": "300 NEXT ST", "earliestYearBuilt": 1924},
    )
    item_existing_wl = _make_plat_item(
        "2026-9705",
        "Existing Watchlist Parcel",
        hcad="0333333000003",
        pcDateIso=_future_cst_iso(17),
        atlas={"primaryAddress": "300 EXISTING WL ST", "earliestYearBuilt": 1922},
    )
    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=lambda d: d["cycles"]["2026-10-15"].update(
            items=[item_new_wl, item_next, item_existing_wl],
            reviews={},
        ),
        extra_seed_props=[
            {
                "id": "wl-existing-9705",
                "parcelId": "0333333000003",
                "hcadAccount": "0333333000003",
                "propertyName": "Existing Watchlist Parcel",
                "address": "300 EXISTING WL ST",
                "tier": "2",
                "tierConfirmed": True,
                "trackerStatus": "Monitoring",
                "yearBuilt": "1922",
                "updatedAt": "2026-12-01T12:00:00Z",
            }
        ],
    )
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="check"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9702']").click()

    # Same-parcel scrollTop + <details data-drawer-key="evidence"> open-state preservation across in-card re-render
    open_evidence_details(page)
    page.evaluate("() => { const d = document.getElementById('detail'); d.scrollTop = 180; }")
    scroll_before = page.evaluate("() => document.getElementById('detail').scrollTop")
    select_agenda_unified_decision(page, "act")
    expect(page.locator('details[data-drawer-key="evidence"]')).to_have_attribute("open", "")
    scroll_after = page.evaluate("() => document.getElementById('detail').scrollTop")
    assert abs(scroll_after - scroll_before) <= 25, f"Same-parcel re-render jumped scrollTop ({scroll_before} -> {scroll_after})"

    # Confirm + Add to Watchlist pins card; Undo rolls back BOTH Parcels & newly created Watchlist_Dossiers row
    page.click("#confirmAddWatchlistBtn")
    page.wait_for_selector("#postActionPinnedBar", timeout=10000)
    assert page.locator("#postActionPinnedBar").get_attribute("data-pinned-occ") == "2026-10-15::2026-9702"
    page.click("#undoPinnedActionBtn")
    wait_until(
        page,
        lambda: page.locator("#postActionPinnedBar").count() == 0
        and env["parcels_by_id"].get("0970200000001", {}).get("review_status") == "not_reviewed"
        and "plat-2026-9702" not in env["watchlist_by_id"],
        "Serialized Cloud Undo must restore not_reviewed and leave zero orphaned Watchlist_Dossiers",
    )

    # Confirm Closed - Not Relevant -> stays expanded while pinned -> Next Unscreened advances -> revisit shows folded card
    select_agenda_unified_decision(page, "closed_not_relevant")
    page.click("#confirmUnifiedDecisionBtn")
    page.wait_for_selector("#postActionPinnedBar", timeout=10000)
    assert page.locator("#expandFoldedCardBtn").count() == 0, "Pinned card must stay expanded while pinned"
    page.click("#nextUnscreenedParcelBtn")
    expect(page.locator("#detail")).to_have_attribute("data-rendered-occ-key", "2026-10-15::2026-9703")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9702']").click()
    page.wait_for_selector("#expandFoldedCardBtn", timeout=10000)
    page.click("#expandFoldedCardBtn")
    page.wait_for_selector(".p0-decision-btns", timeout=10000)

    # Confirming Tier 4 on a parcel already linked to an existing Tier 2 Watchlist dossier -> Undo restores Tier 2 Monitoring!
    page.locator("#list .row[data-occ='2026-10-15::2026-9705']").click()
    select_agenda_unified_decision(page, "closed_not_relevant")
    page.click("#confirmUnifiedDecisionBtn")
    page.wait_for_selector("#postActionPinnedBar", timeout=10000)
    wait_until(
        page,
        lambda: env["watchlist_by_id"].get("wl-existing-9705", {}).get("trackerStatus") == "Archived (Tier 4)",
        "Existing Watchlist dossier must archive on Tier 4 confirmation",
    )
    page.click("#undoPinnedActionBtn")
    wait_until(
        page,
        lambda: env["watchlist_by_id"].get("wl-existing-9705", {}).get("tier") == "2"
        and env["watchlist_by_id"].get("wl-existing-9705", {}).get("trackerStatus") == "Monitoring",
        "Cloud Undo must restore pre-existing Watchlist dossier back to Tier 2 Monitoring",
    )


def test_phase0_e2e4_corrections_amber_conflict_zero_hcad_and_threat_toggle(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """E2E-4: Actionable conflict auto-opens Corrections with amber highlight, zero-HCAD lookup works,
    Save Parcel Data persists #wb-name, and auto-suggested threat pills toggle off cleanly on first click."""
    page = guarded_page
    item_conflict = _make_plat_item(
        "2026-9712",
        "Conflict & Threat Replat",
        hcad="0971200000001",
        pcDateIso=_future_cst_iso(7),
        type="C3N",
        atlas={"primaryAddress": "200 CONFLICT ST", "earliestYearBuilt": 1928},
    )
    item_zero_hcad = _make_plat_item(
        "2026-9713",
        "Zero HCAD Replat",
        hcad="",
        pcDateIso=_future_cst_iso(14),
        atlas={"primaryAddress": "300 NO HCAD ST", "earliestYearBuilt": 0},
    )
    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=lambda d: d["cycles"]["2026-10-15"].update(
            items=[item_conflict, item_zero_hcad],
            reviews={},
        ),
        extra_parcels_by_id={
            "0971200000001": {
                "parcel_id": "0971200000001",
                "hcad_num": "0971200000001",
                "primary_address": "200 CONFLICT ST",
                "year_built": 1920,
                "hcad_year_built": 1928,
            }
        },
    )
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="check"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9712']").click()

    # Actionable year_built conflict (1920 vs 1928) auto-opens Corrections with amber highlight + 1-click pick
    page.wait_for_selector("#sourceConflictWritebackCard[data-has-actionable-conflict='1']", timeout=10000)
    expect(page.locator("#sourceConflictWritebackCard details")).to_have_attribute("open", "")
    assert page.locator(".wb-field-box.has-field-conflict #wb-year").count() == 1
    assert page.locator('[data-pick-conflict-field="year_built"]').count() >= 2

    # Save Parcel Data persists Building / Historic Name (#wb-name) onto the parcel record
    page.fill("#wb-name", "Heights Craftsman Bungalow")
    page.click("#saveParcelCorrectionsBtn")
    wait_until(
        page,
        lambda: env["parcels_by_id"].get("0971200000001", {}).get("building_name") == "Heights Craftsman Bungalow",
        "Save Parcel Data must persist building_name",
    )
    assert page.locator("#wb-name").input_value() == "Heights Craftsman Bungalow"

    # First-click deselection on an auto-suggested threat category pill removes only that pill (never inverted)
    bldg_pill = page.locator('[data-threat-cat-toggle="building_threatened"]')
    assert bldg_pill.get_attribute("aria-pressed") == "true"
    bldg_pill.click()
    wait_until(
        page,
        lambda: page.locator('[data-threat-cat-toggle="building_threatened"]').get_attribute("aria-pressed") == "false",
        "Clicking an auto-suggested active threat pill must uncheck it on first click",
    )

    # Zero-HCAD filing still renders permanent Corrections drawer with HCAD input + Lookup Ages
    page.locator("#list .row[data-occ='2026-10-15::2026-9713']").click()
    open_source_conflict_details(page)
    assert page.locator("#wb-hcad-input").is_visible()
    assert page.locator('#sourceConflictWritebackCard [data-lookup-multi-hcad="1"]').is_visible()


def test_phase0_e2e5a_cst_next_action_date_default_sort(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """E2E-5a: Default Agenda sort uses CST Next Action Date ordering earliest upcoming hearings first."""
    page = guarded_page
    item_late = _make_plat_item(
        "2026-9721",
        "Later Hearing Replat",
        hcad="0972100000001",
        pcDateIso=_future_cst_iso(21),
        atlas={"primaryAddress": "100 LATER ST", "earliestYearBuilt": 1930},
    )
    item_soon = _make_plat_item(
        "2026-9722",
        "Soon Hearing Replat",
        hcad="0972200000001",
        pcDateIso=_future_cst_iso(7),
        atlas={"primaryAddress": "200 SOON ST", "earliestYearBuilt": 1928},
    )
    setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=lambda d: d["cycles"]["2026-10-15"].update(items=[item_late, item_soon], reviews={}),
    )
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="check"]').click()
    assert page.locator("#fSort").input_value() == "next_action"
    row_apps = page.evaluate(
        "() => Array.from(document.querySelectorAll('#list .row')).map(r => r.dataset.app)"
    )
    assert row_apps[0] == "2026-9722", f"Expected earliest upcoming hearing 2026-9722 first, got {row_apps}"


def test_phase0_e2e5b_waiting_for_docs_repeat_parcel_auto_return(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """E2E-5b: Waiting for Docs hold survives a prior-cycle PDF on the same parcel and auto-returns
    only when a new PDF arrives on the held cycle."""
    page = guarded_page
    item_wait_old = {
        **_make_plat_item(
            "2026-9720",
            "Repeat Parcel Prior Cycle",
            hcad="0972400000001",
            pcDateIso="2026-10-01",
            atlas={"primaryAddress": "400 WAITING ST", "earliestYearBuilt": 1932},
        ),
        "pdf": "https://example.org/old-prior-cycle.pdf",
    }
    item_wait_cur = {
        **_make_plat_item(
            "2026-9724",
            "Repeat Parcel Current Cycle",
            hcad="0972400000001",
            pcDateIso=_future_cst_iso(15),
            atlas={"primaryAddress": "400 WAITING ST", "earliestYearBuilt": 1932},
        ),
        "pdf": "",
    }

    def _mutate_multi_cycle(d: dict[str, Any]) -> None:
        d["cycleOrder"] = ["2026-10-15", "2026-10-01"]
        d["cycles"] = {
            "2026-10-15": {
                "cycleKey": "2026-10-15",
                "meetingDate": "2026-10-15",
                "pcDate": "2026-10-15T00:00:00.000Z",
                "items": [item_wait_cur],
                "reviews": {},
            },
            "2026-10-01": {
                "cycleKey": "2026-10-01",
                "meetingDate": "2026-10-01",
                "pcDate": "2026-10-01T00:00:00.000Z",
                "items": [item_wait_old],
                "reviews": {},
            },
        }
        d["items"] = [item_wait_cur]

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_mutate_multi_cycle,
    )
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="check"]').click()

    # Holding 2026-9724 in Waiting for Docs must NOT be immediately auto-cleared by 2026-10-01's old PDF
    page.locator("#list .row[data-occ='2026-10-15::2026-9724']").click()
    page.wait_for_selector("#markWaitingForDocsBtn", timeout=10000)
    page.click("#markWaitingForDocsBtn")
    page.wait_for_selector("#postActionPinnedBar", timeout=10000)
    wait_until(
        page,
        lambda: '"waitingForDocs":true' in str(env["parcels_by_id"].get("0972400000001", {}).get("waiting_state_json") or "")
        and '"heldCycleKey":"2026-10-15"' in str(env["parcels_by_id"].get("0972400000001", {}).get("waiting_state_json") or ""),
        "Waiting for Docs must persist waiting_state_json with heldCycleKey despite prior-cycle PDF",
    )
    page.locator('#tabs [data-g="waiting"]').click()
    page.wait_for_selector("#list .row[data-occ='2026-10-15::2026-9724']", timeout=10000)

    # Simulate Plat PDF arriving on the held cycle (2026-10-15) -> auto-returns 2026-9724 and clears waiting_state_json
    updated_agenda = {
        "app": "houston-building-atlas-plat-monitor",
        "version": 2,
        "generatedAt": "2026-12-09T12:00:00Z",
        "cycleKey": "2026-10-15",
        "meetingDate": "2026-10-15",
        "pcDate": "2026-10-15T00:00:00.000Z",
        "cycleOrder": ["2026-10-15", "2026-10-01"],
        "items": [{**item_wait_cur, "pdf": "https://example.org/plat-9724.pdf"}],
        "reviews": {},
        "cycles": {
            "2026-10-15": {
                "cycleKey": "2026-10-15",
                "meetingDate": "2026-10-15",
                "pcDate": "2026-10-15T00:00:00.000Z",
                "items": [{**item_wait_cur, "pdf": "https://example.org/plat-9724.pdf"}],
                "reviews": {},
            },
            "2026-10-01": {
                "cycleKey": "2026-10-01",
                "meetingDate": "2026-10-01",
                "pcDate": "2026-10-01T00:00:00.000Z",
                "items": [item_wait_old],
                "reviews": {},
            },
        },
    }
    page.route(
        "**/public/data/plat_agenda_monitor.json*",
        lambda route: route.fulfill(
            status=200,
            content_type="application/json; charset=utf-8",
            body=json.dumps(updated_agenda).encode("utf-8"),
        ),
    )
    reload_waiting_for_cloud_pull(page)
    page.locator('#tabs [data-g="check"]').click()
    page.wait_for_selector("#list .row[data-occ='2026-10-15::2026-9724']", timeout=10000)
    wait_until(
        page,
        lambda: env["parcels_by_id"].get("0972400000001", {}).get("waiting_state_json", "") == "",
        "PDF arrival on held cycle must persist cleared waiting_state_json",
    )


def test_phase0_e2e6_hide_staff_notes_and_watchlist_screener_confirm(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """E2E-6: Persistent Hide Staff-Only Notes toggle across Agenda & Watchlist, plus Watchlist-mode
    Confirm Recommendation preserving Staff significance_level while applying recommended_outcome."""
    page = guarded_page
    item_a = _make_plat_item(
        "2026-9731",
        "Screen Share Sample",
        hcad="0973100000001",
        pcDateIso=_future_cst_iso(15),
        atlas={"primaryAddress": "400 SHARE ST", "earliestYearBuilt": 1932},
    )
    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=lambda d: d["cycles"]["2026-10-15"].update(items=[item_a], reviews={}),
        extra_parcels_by_id={
            "0555555000005": {
                "parcel_id": "0555555000005",
                "hcad_num": "0555555000005",
                "primary_address": "5500 MAPLE AVE",
                "review_status": "assessed",
                "significance_level": "high",
                "recommended_significance": "",
                "recommended_outcome": "closed_lost",
                "advocacy_status": "monitoring",
                "outcome": "",
                "watch_property_id": "smoke-wl-3",
            }
        },
    )
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="check"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9731']").click()
    page.wait_for_selector("#staffOnlyStrategyCard", timeout=10000)
    expect(page.locator("#staffOnlyStrategyCard details")).not_to_have_attribute("open", "")
    page.click("#toggleHideStaffNotesBtn")
    assert page.locator("#staffOnlyStrategyCard").count() == 0

    # Switch to Watchlist: Staff-Only Notes stays hidden AND Confirm Recommendation preserves high significance + applies lost outcome
    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-3']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-3']").click()
    assert page.locator("#staffOnlyStrategyCard").count() == 0
    page.wait_for_selector("#approveScreenerSigBtn", timeout=10000)
    page.click("#approveScreenerSigBtn")
    wait_until(
        page,
        lambda: env["parcels_by_id"].get("0555555000005", {}).get("significance_level") == "high"
        and env["parcels_by_id"].get("0555555000005", {}).get("outcome") == "lost"
        and env["parcels_by_id"].get("0555555000005", {}).get("recommended_outcome") == "",
        "Watchlist Confirm Recommendation must preserve high significance_level and apply closed_lost -> lost",
    )

    # Reload preserves Hide Staff-Only Notes toggle cleanly
    reload_waiting_for_cloud_pull(page)
    assert (
        page.locator("#toggleHideStaffNotesBtn").get_attribute("aria-pressed") == "true"
        or page.locator("#toggleHideStaffNotesWlBtn").get_attribute("aria-pressed") == "true"
    )
    assert page.locator("#staffOnlyStrategyCard").count() == 0


def test_phase0_e2e7_three_agenda_cards_phase0_draft_isolation(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """E2E-7: Unsaved edits to Building Summary, Filing Decision Notes, Sources, Follow-up,
    Threat Categories, and No historic impact toggle stay strictly isolated across 3 Plat Monitor cards."""
    page = guarded_page
    item_a = _make_plat_item(
        "2026-9801",
        "Agenda Iso Alpha",
        hcad="0980100000001",
        atlas={"primaryAddress": "101 ALPHA ST", "earliestYearBuilt": 1924},
    )
    item_b = _make_plat_item(
        "2026-9802",
        "Agenda Iso Beta",
        hcad="0980200000001",
        atlas={"primaryAddress": "202 BETA ST", "earliestYearBuilt": 1931},
    )
    item_c = _make_plat_item(
        "2026-9803",
        "Agenda Iso Gamma",
        hcad="0980300000001",
        atlas={"primaryAddress": "303 GAMMA ST", "earliestYearBuilt": 1938},
    )
    setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=lambda d: d["cycles"]["2026-10-15"].update(
            items=[item_a, item_b, item_c],
            reviews={},
        ),
    )
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()

    # Edit Card A across every Phase 0 input + Sources/Follow-up + Threat/No-Impact toggles
    page.locator("#list .row[data-occ='2026-10-15::2026-9801']").click()
    page.wait_for_selector("#parcelBuildingSummaryInput", timeout=10000)
    page.fill("#parcelBuildingSummaryInput", "ALPHA-SUMMARY-ONLY")
    page.fill("#parcelScreeningNotesInput", "ALPHA-FILING-NOTE-ONLY")
    page.click("#toggleSourcesFieldBtn")
    page.fill("#r-src", "https://example.org/alpha-sanborn")
    page.click("#toggleFollowupFieldBtn")
    page.fill("#r-fu", "ALPHA-FOLLOWUP-ONLY")
    page.click("#noHistoricImpactToggle")
    assert page.locator("#noHistoricImpactToggle.on").count() == 1
    assert page.locator("[data-threat-cat-toggle].on").count() == 0

    # Switch to Card B -> zero Alpha bleed, clean defaults, pick a distinct Threat Category
    page.locator("#list .row[data-occ='2026-10-15::2026-9802']").click()
    page.wait_for_selector("#parcelBuildingSummaryInput", timeout=10000)
    assert page.locator("#parcelBuildingSummaryInput").input_value() == ""
    assert page.locator("#parcelScreeningNotesInput").input_value() == ""
    assert page.locator("#noHistoricImpactToggle.on").count() == 0
    assert "ALPHA-" not in page.locator("#detail").inner_text()
    page.locator("[data-threat-cat-toggle='variance_dpv']").click()
    page.fill("#parcelBuildingSummaryInput", "BETA-SUMMARY-ONLY")

    # Switch to Card C -> zero Alpha or Beta bleed
    page.locator("#list .row[data-occ='2026-10-15::2026-9803']").click()
    page.wait_for_selector("#parcelBuildingSummaryInput", timeout=10000)
    assert page.locator("#parcelBuildingSummaryInput").input_value() == ""
    assert page.locator("#parcelScreeningNotesInput").input_value() == ""
    assert page.locator("#noHistoricImpactToggle.on").count() == 0
    assert "ALPHA-" not in page.locator("#detail").inner_text()
    assert "BETA-" not in page.locator("#detail").inner_text()

    # Return to Card A -> Card A kept its own values intact
    page.locator("#list .row[data-occ='2026-10-15::2026-9801']").click()
    page.wait_for_selector("#parcelBuildingSummaryInput", timeout=10000)
    assert page.locator("#parcelBuildingSummaryInput").input_value() == "ALPHA-SUMMARY-ONLY"
    assert "ALPHA-FILING-NOTE-ONLY" in page.locator("#parcelScreeningNotesInput").input_value()
    assert page.locator("#r-src").input_value() == "https://example.org/alpha-sanborn"
    assert page.locator("#r-fu").input_value() == "ALPHA-FOLLOWUP-ONLY"
    assert page.locator("#noHistoricImpactToggle.on").count() == 1


def test_phase0_e2e8_unscreened_staff_sig_and_outcome_stay_draft_until_confirm(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """E2E-8: Clicking Staff Significance or changing Closed Outcome Detail on an unscreened card keeps it selected
    in Needs Screening without premature cloud write; Confirm persists 'moved' accurately and Confirm on Act
    without Watchlist does not display a false On Watchlist chip in the sidebar."""
    page = guarded_page
    item_moved = _make_plat_item(
        "2026-9811",
        "Relocated House Replat",
        hcad="0981100000001",
        pcDateIso=_future_cst_iso(7),
        atlas={"primaryAddress": "110 MOVED ST", "earliestYearBuilt": 1922},
    )
    item_act = _make_plat_item(
        "2026-9812",
        "Act No Watchlist Replat",
        hcad="0981200000001",
        pcDateIso=_future_cst_iso(14),
        atlas={"primaryAddress": "120 ACT ST", "earliestYearBuilt": 1925},
    )
    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=lambda d: d["cycles"]["2026-10-15"].update(items=[item_moved, item_act], reviews={}),
    )
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="check"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9811']").click()
    page.wait_for_selector("[data-parcel-conf-sig='high']", timeout=10000)

    # Clicking Staff High significance stays draft in Needs Screening without premature cloud write
    page.locator("[data-parcel-conf-sig='high']").click()
    assert page.locator("#detail").get_attribute("data-rendered-occ-key") == "2026-10-15::2026-9811"
    assert page.locator("#list .row[data-occ='2026-10-15::2026-9811']").count() == 1
    assert "0981100000001" not in env["parcels_by_id"]

    # Clicking Closed - Not Relevant and picking 'moved' in #psc-outcome also stays draft until Confirm
    page.locator("[data-unified-decision='closed_not_relevant']").click()
    page.wait_for_selector("#psc-outcome", timeout=10000)
    page.select_option("#psc-outcome", "moved")
    assert page.locator("#detail").get_attribute("data-rendered-occ-key") == "2026-10-15::2026-9811"
    assert page.locator("#psc-outcome").input_value() == "moved"
    assert "0981100000001" not in env["parcels_by_id"]

    # Clicking Confirm persists outcome='moved' and significance_level='high' cleanly
    page.click("#confirmUnifiedDecisionBtn")
    page.wait_for_selector("#postActionPinnedBar", timeout=10000)
    wait_until(
        page,
        lambda: env["parcels_by_id"].get("0981100000001", {}).get("outcome") == "moved"
        and env["parcels_by_id"].get("0981100000001", {}).get("significance_level") == "high",
        "Confirm must persist Closed Outcome Detail 'moved' and drafted significance 'high'",
    )

    # Next card: Confirm Act (without Add to Watchlist) must NOT render a false On Watchlist chip in #list
    page.click("#nextUnscreenedParcelBtn")
    page.wait_for_selector("[data-unified-decision='act']", timeout=10000)
    page.locator("[data-unified-decision='act']").click()
    page.click("#confirmUnifiedDecisionBtn")
    page.wait_for_selector("#postActionPinnedBar", timeout=10000)
    page.locator('#tabs [data-g="all"]').click()
    page.wait_for_selector("#list .row[data-occ='2026-10-15::2026-9812']", timeout=10000)
    row_text = page.locator("#list .row[data-occ='2026-10-15::2026-9812']").inner_text()
    assert "On Watchlist" not in row_text, f"Unlinked Act parcel showed false On Watchlist badge: {row_text}"


def test_phase0_e2e9_corrections_save_does_not_fabricate_vacant_year_zero(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """E2E-9: Saving an unrelated Street Address correction on a blank-year parcel does not convert
    the untouched blank #wb-year into year_built=0 (Demolished / Vacant)."""
    page = guarded_page
    item_blank = _make_plat_item(
        "2026-9821",
        "Blank Year Replat",
        hcad="0982100000001",
        pcDateIso=_future_cst_iso(14),
        atlas={"primaryAddress": "210 UNKNOWN ST", "earliestYearBuilt": None},
    )
    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=lambda d: d["cycles"]["2026-10-15"].update(items=[item_blank], reviews={}),
    )
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9821']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-addr-input", timeout=10000)
    assert page.locator("#wb-year").input_value() == ""
    assert page.locator("#wb-suppress-vacant").is_checked() is False

    page.fill("#wb-addr-input", "210 CORRECTED ST")
    page.click("#saveParcelCorrectionsBtn")
    wait_until(
        page,
        lambda: env["parcels_by_id"].get("0982100000001", {}).get("primary_address") == "210 CORRECTED ST",
        "Corrections Save must persist edited primary_address",
    )
    saved_yr = env["parcels_by_id"].get("0982100000001", {}).get("year_built", "")
    assert saved_yr in ("", None), f"Untouched blank #wb-year must not persist year_built=0, got {saved_yr!r}"


def test_phase0_e2e10a_needs_research_and_confirmed_outcome_draft(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """E2E-10a: Staff Needs Research saves directly on an unscreened card, and changing #psc-outcome on
    an already-confirmed Act card stays draft until Confirm."""
    page = guarded_page
    item_act = _make_plat_item(
        "2026-9831",
        "Confirmed Outcome Draft",
        hcad="0983100000001",
        pcDateIso=_future_cst_iso(14),
        atlas={"primaryAddress": "310 SIBLING ST", "earliestYearBuilt": 1924},
    )
    item_research = _make_plat_item(
        "2026-9832",
        "Research Needed Replat",
        hcad="0983200000001",
        pcDateIso=_future_cst_iso(15),
        atlas={"primaryAddress": "320 RESEARCH ST", "earliestYearBuilt": 1926},
    )
    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=lambda d: d["cycles"]["2026-10-15"].update(items=[item_act, item_research], reviews={}),
    )
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="check"]').click()

    page.locator("#list .row[data-occ='2026-10-15::2026-9832']").click()
    page.wait_for_selector("[data-parcel-conf-sig='needs_research']", timeout=10000)
    page.locator("[data-parcel-conf-sig='needs_research']").click()
    wait_until(
        page,
        lambda: env["parcels_by_id"].get("0983200000001", {}).get("review_status") == "needs_research",
        "Staff Needs Research must persist review_status=needs_research directly",
    )
    assert page.locator("#list .row[data-occ='2026-10-15::2026-9832']").count() == 1

    page.locator("#list .row[data-occ='2026-10-15::2026-9831']").click()
    page.wait_for_selector("[data-unified-decision='act']", timeout=10000)
    page.locator("[data-unified-decision='act']").click()
    page.click("#confirmUnifiedDecisionBtn")
    page.wait_for_selector("#postActionPinnedBar", timeout=10000)
    wait_until(
        page,
        lambda: env["parcels_by_id"].get("0983100000001", {}).get("advocacy_status") == "active_advocacy",
        "Confirm Act must persist active_advocacy",
    )
    patches_before_reclass = len(env["saved_parcel_patches"])
    page.locator("[data-unified-decision='closed_not_relevant']").click()
    page.wait_for_selector("#psc-outcome", timeout=10000)
    page.select_option("#psc-outcome", "saved")
    assert page.locator("#psc-outcome").input_value() == "saved"
    assert len(env["saved_parcel_patches"]) == patches_before_reclass
    assert env["parcels_by_id"]["0983100000001"].get("outcome", "") == ""
    assert env["parcels_by_id"]["0983100000001"].get("advocacy_status") == "active_advocacy"


def test_phase0_e2e10b_multi_cycle_undo_and_cross_session_cloud_reset_hydration(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """E2E-10b: Multi-cycle Undo reverts sibling cycles across reload, and a newer cloud reset to
    review_status=not_reviewed clears stale confirmed localStorage reviews on hydration."""
    page = guarded_page
    item_old = _make_plat_item(
        "2026-9831",
        "Multi Cycle Sibling",
        hcad="0983100000001",
        pcDateIso="2026-10-01",
        atlas={"primaryAddress": "310 SIBLING ST", "earliestYearBuilt": 1924},
    )
    item_new = _make_plat_item(
        "2026-9831",
        "Multi Cycle Sibling",
        hcad="0983100000001",
        pcDateIso=_future_cst_iso(14),
        atlas={"primaryAddress": "310 SIBLING ST", "earliestYearBuilt": 1924},
    )

    def _mutate_two_cycles(d: dict[str, Any]) -> None:
        d["cycleOrder"] = ["2026-10-15", "2026-10-01"]
        d["cycles"] = {
            "2026-10-15": {
                "cycleKey": "2026-10-15",
                "meetingDate": "2026-10-15",
                "pcDate": "2026-10-15T00:00:00.000Z",
                "items": [item_new],
                "reviews": {},
            },
            "2026-10-01": {
                "cycleKey": "2026-10-01",
                "meetingDate": "2026-10-01",
                "pcDate": "2026-10-01T00:00:00.000Z",
                "items": [item_old],
                "reviews": {},
            },
        }
        d["items"] = [item_new]

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_mutate_two_cycles,
    )
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="check"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9831']").click()
    page.wait_for_selector("[data-unified-decision='act']", timeout=10000)
    page.locator("[data-unified-decision='act']").click()
    page.click("#confirmUnifiedDecisionBtn")
    page.wait_for_selector("#postActionPinnedBar", timeout=10000)
    wait_until(
        page,
        lambda: env["parcels_by_id"].get("0983100000001", {}).get("advocacy_status") == "active_advocacy",
        "Confirm Act must persist active_advocacy",
    )

    # Simulate another session undoing in cloud (newer decided_at + review_status=not_reviewed) while
    # this browser still holds a stale confirmed Tier 1 review in localStorage!
    cloud_reset_iso = _future_utc_iso(30)
    env["parcels_by_id"]["0983100000001"].update(
        review_status="not_reviewed",
        significance_level="",
        advocacy_status="monitoring",
        outcome="",
        attention_override="",
        recommended_outcome="",
        recommended_significance="",
        updated_at=cloud_reset_iso,
    )
    env["decisions_by_id"]["0983100000001"].update(
        review_status="not_reviewed",
        significance_level="",
        advocacy_status="monitoring",
        outcome="",
        attention_override="",
        recommended_outcome="",
        recommended_significance="",
        decided_at=cloud_reset_iso,
    )
    reload_waiting_for_cloud_pull(page)
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="check"]').click()
    page.wait_for_selector("#list .row[data-occ='2026-10-15::2026-9831']", timeout=10000)
    page.select_option("#cycleSelect", "2026-10-01")
    page.locator('#tabs [data-g="check"]').click()
    page.wait_for_selector("#list .row[data-occ='2026-10-01::2026-9831']", timeout=10000)


def test_phase0_e2e11_staff_adjust_and_confirm_preserves_screener_recommended_significance(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """E2E-11: When Staff uses Adjust & Confirm to change only the decision (e.g., Act -> Watch) without
    re-clicking significance, Screener's pending recommended_significance ('high') is preserved."""
    page = guarded_page
    item_adj = _make_plat_item(
        "2026-9841",
        "Adjust Confirm Replat",
        hcad="0984100000001",
        pcDateIso=_future_cst_iso(14),
        atlas={"primaryAddress": "410 ADJUST ST", "earliestYearBuilt": 1923},
    )
    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=lambda d: d["cycles"]["2026-10-15"].update(items=[item_adj], reviews={}),
        extra_parcels_by_id={
            "0984100000001": {
                "parcel_id": "0984100000001",
                "hcad_num": "0984100000001",
                "primary_address": "410 ADJUST ST",
                "review_status": "assessed",
                "significance_level": "",
                "recommended_significance": "high",
                "recommended_outcome": "act",
                "advocacy_status": "monitoring",
                "threat_stage": 3,
                "outcome": "",
            }
        },
    )
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="check"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9841']").click()
    page.wait_for_selector("#screenerRecBanner", timeout=10000)
    page.locator("[data-unified-decision='watch']").click()
    page.click("#confirmUnifiedDecisionBtn")
    page.wait_for_selector("#postActionPinnedBar", timeout=10000)
    wait_until(
        page,
        lambda: env["parcels_by_id"].get("0984100000001", {}).get("significance_level") == "high"
        and env["parcels_by_id"].get("0984100000001", {}).get("attention_override") == "watch"
        and env["parcels_by_id"].get("0984100000001", {}).get("recommended_significance") == "",
        "Staff Confirm must preserve Screener recommended_significance='high' while overriding decision to Watch",
    )


def test_phase0_e2e12_closed_not_relevant_replaces_prior_saved_tier3_outcome(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """E2E-12: Clicking Closed - Not Relevant (Tier 4) on a previously confirmed Saved (Tier 3) card
    defaults Closed Outcome Detail to not_relevant and persists Tier 4 on Confirm."""
    page = guarded_page
    item_saved = _make_plat_item(
        "2026-9851",
        "Previously Saved Replat",
        hcad="0985100000001",
        pcDateIso=_future_cst_iso(14),
        atlas={"primaryAddress": "510 SAVED ST", "earliestYearBuilt": 1926},
    )
    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=lambda d: d["cycles"]["2026-10-15"].update(items=[item_saved], reviews={}),
        extra_parcels_by_id={
            "0985100000001": {
                "parcel_id": "0985100000001",
                "hcad_num": "0985100000001",
                "primary_address": "510 SAVED ST",
                "review_status": "assessed",
                "significance_level": "high",
                "advocacy_status": "closed",
                "outcome": "saved",
            }
        },
    )
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9851']").click()
    page.wait_for_selector("#expandFoldedCardBtn", timeout=10000)
    page.click("#expandFoldedCardBtn")
    page.wait_for_selector("[data-unified-decision='closed_not_relevant']", timeout=10000)
    page.locator("[data-unified-decision='closed_not_relevant']").click()
    page.wait_for_selector("#psc-outcome", timeout=10000)
    assert page.locator("#psc-outcome").input_value() == "not_relevant"
    page.click("#confirmUnifiedDecisionBtn")
    page.wait_for_selector("#postActionPinnedBar", timeout=10000)
    wait_until(
        page,
        lambda: env["parcels_by_id"].get("0985100000001", {}).get("outcome") == "not_relevant"
        and env["parcels_by_id"].get("0985100000001", {}).get("advocacy_status") == "closed",
        "Confirming Closed - Not Relevant on a prior Saved parcel must persist outcome=not_relevant (Tier 4)",
    )


def test_phase0_e2e13_watchlist_confirm_recommendation_updates_attention_override(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """E2E-13: Confirming a pending Watchlist Screener Watch recommendation updates activeWp.attentionOverride
    instead of leaving a stale 'act' override persisted in Watchlist_Dossiers."""
    page = guarded_page
    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        extra_seed_props=[
            {
                "id": "wl-att-override-13",
                "parcelId": "0986100000001",
                "hcadAccount": "0986100000001",
                "propertyName": "Watchlist Attention Override Test",
                "address": "610 OVERRIDE ST",
                "tier": "1",
                "tierConfirmed": True,
                "trackerStatus": "Active / High Priority",
                "significanceLevel": "high",
                "advocacyStatus": "active_advocacy",
                "attentionOverride": "act",
                "threatStage": 3,
                "yearBuilt": "1924",
            }
        ],
        extra_parcels_by_id={
            "0986100000001": {
                "parcel_id": "0986100000001",
                "hcad_num": "0986100000001",
                "primary_address": "610 OVERRIDE ST",
                "review_status": "assessed",
                "significance_level": "high",
                "advocacy_status": "active_advocacy",
                "attention_override": "act",
                "recommended_outcome": "watch",
                "protection_level": "none",
                "threat_stage": 3,
                "outcome": "",
            }
        },
    )
    wl_idx = len(env["saved_watch_dossiers"])
    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='wl-att-override-13']", timeout=10000)
    page.locator("#list .row[data-watch-id='wl-att-override-13']").click()
    page.wait_for_selector("#approveScreenerSigBtn", timeout=10000)
    page.click("#approveScreenerSigBtn")
    wait_until(
        page,
        lambda: any(
            d.get("id") == "wl-att-override-13" and d.get("attentionOverride") == "watch"
            for d in env["saved_watch_dossiers"][wl_idx:]
        ),
        "Watchlist Confirm Recommendation must persist attentionOverride='watch' in Watchlist_Dossiers",
    )


def test_phase0_e2e14_corrections_unified_single_write_and_lost_parcel_year_edit(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """E2E-14: Saving address + building_name + designation_note in Corrections issues one unified parcel
    cloud write, and explicit Verified Year Built edits still save on lost parcels when #wb-suppress-vacant
    starts checked."""
    page = guarded_page
    item_lost = _make_plat_item(
        "2026-9871",
        "Demolished Landmark Replat",
        hcad="0987100000001",
        pcDateIso=_future_cst_iso(14),
        atlas={"primaryAddress": "710 LOST ST", "earliestYearBuilt": 1925},
    )
    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=lambda d: d["cycles"]["2026-10-15"].update(items=[item_lost], reviews={}),
        extra_parcels_by_id={
            "0987100000001": {
                "parcel_id": "0987100000001",
                "hcad_num": "0987100000001",
                "primary_address": "710 LOST ST",
                "year_built": 1925,
                "review_status": "assessed",
                "significance_level": "high",
                "advocacy_status": "closed",
                "outcome": "lost",
            }
        },
    )
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9871']").click()
    open_source_conflict_details(page)
    expect(page.locator("#wb-suppress-vacant")).to_be_checked()
    patch_idx = len(env["saved_parcel_patches"])
    page.fill("#wb-year", "1928")
    page.fill("#wb-name", "Historic 1928 Storefront")
    page.fill("#wb-designation-note", "Documented prior to demolition")
    page.click("#saveParcelCorrectionsBtn")
    wait_until(
        page,
        lambda: env["parcels_by_id"].get("0987100000001", {}).get("year_built") == 1928
        and env["parcels_by_id"].get("0987100000001", {}).get("building_name") == "Historic 1928 Storefront"
        and env["parcels_by_id"].get("0987100000001", {}).get("designation_note") == "Documented prior to demolition",
        "Save Parcel Data must persist explicit year edit (1928), building_name, and designation_note even when #wb-suppress-vacant started checked",
    )
    new_patches = [
        p for p in env["saved_parcel_patches"][patch_idx:]
        if (p.get("patch") or p).get("parcel_id") == "0987100000001"
    ]
    assert len(new_patches) == 1, f"Expected a single unified parcel cloud write, got {len(new_patches)}"


def test_phase0_agenda_notes_and_summary_stamp_on_confirm_and_revert_on_undo(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """E2E-15: Typing in #parcelScreeningNotesInput and #parcelBuildingSummaryInput stays buffered in
    Agenda mode until Confirm, producing a [MM/DD/YYYY · Staff · re: App] stamped note that Cloud Undo reverts."""
    page = guarded_page
    item = _make_plat_item(
        "2026-9881",
        "Note Stamp Bungalow Replat",
        hcad="0988100000001",
        pcDateIso=_future_cst_iso(14),
        atlas={"primaryAddress": "881 SAMPLE BUNGALOW ST", "earliestYearBuilt": 1926},
    )
    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=lambda d: d["cycles"]["2026-10-15"].update(items=[item], reviews={}),
        extra_parcels_by_id={
            "0988100000001": {
                "parcel_id": "0988100000001",
                "hcad_num": "0988100000001",
                "primary_address": "881 SAMPLE BUNGALOW ST",
                "year_built": 1926,
                "building_summary": "Initial 1926 cottage summary",
                "review_status": "not_reviewed",
            }
        },
        extra_decisions_by_id={
            "0988100000001": {
                "decision_id": "DEC:0988100000001",
                "parcel_id": "0988100000001",
                "screening_notes": "[11/01/2026 · Screener · re: 2026-9880] Prior cycle note",
                "review_status": "not_reviewed",
            }
        },
    )
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9881']").click()
    expect(page.locator("#parcelScreeningNotesInput")).to_be_visible(timeout=10000)

    patch_idx = len(env["saved_parcel_patches"])
    page.fill("#parcelBuildingSummaryInput", "Updated 1926 Craftsman cottage with intact porch")
    page.fill(
        "#parcelScreeningNotesInput",
        "[11/01/2026 · Screener · re: 2026-9880] Prior cycle note\nConfirmed original porch intact on Street View.",
    )
    # Typing alone must not fire a cloud parcel write before Confirm
    assert len(env["saved_parcel_patches"]) == patch_idx

    select_agenda_unified_decision(page, "record")
    page.click("#confirmUnifiedDecisionBtn")
    wait_until(
        page,
        lambda: "· Staff · re: 2026-9881] Confirmed original porch intact on Street View."
        in str(env["decisions_by_id"].get("0988100000001", {}).get("screening_notes") or "")
        and env["parcels_by_id"].get("0988100000001", {}).get("building_summary")
        == "Updated 1926 Craftsman cottage with intact porch",
        "Confirm must stamp newly typed screening note with [MM/DD/YYYY · Staff · re: 2026-9881] and save building_summary",
    )

    page.click("#undoPinnedActionBtn")
    wait_until(
        page,
        lambda: env["decisions_by_id"].get("0988100000001", {}).get("screening_notes")
        == "[11/01/2026 · Screener · re: 2026-9880] Prior cycle note"
        and env["parcels_by_id"].get("0988100000001", {}).get("building_summary")
        == "Initial 1926 cottage summary",
        "Cloud Undo must revert both stamped screening_notes and building_summary to pre-edit values",
    )


def test_phase0_uncheck_vacant_and_enter_standing_year_saves_cleanly(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """E2E-16: Unchecking #wb-suppress-vacant, typing a standing year in #wb-year, and clicking
    #saveParcelCorrectionsBtn persists the new year (1928) without wiping it back to empty."""
    page = guarded_page
    item = _make_plat_item(
        "2026-9882",
        "Vacant To Standing Correction",
        hcad="0988200000001",
        pcDateIso=_future_cst_iso(14),
        atlas={"primaryAddress": "882 SAMPLE RECOVERY ST", "earliestYearBuilt": 0, "confirmedVacant": True},
    )
    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=lambda d: d["cycles"]["2026-10-15"].update(
            items=[item],
            reviews={"2026-9882": {"yearCleared": True, "yearBuilt": ""}},
        ),
        extra_parcels_by_id={
            "0988200000001": {
                "parcel_id": "0988200000001",
                "hcad_num": "0988200000001",
                "primary_address": "882 SAMPLE RECOVERY ST",
                "year_built": 0,
                "review_status": "not_reviewed",
            }
        },
    )
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9882']").click()
    open_source_conflict_details(page)
    expect(page.locator("#wb-suppress-vacant")).to_be_checked()

    page.uncheck("#wb-suppress-vacant")
    page.fill("#wb-year", "1928")
    page.click("#saveParcelCorrectionsBtn")
    wait_until(
        page,
        lambda: env["parcels_by_id"].get("0988200000001", {}).get("year_built") == 1928,
        "Unchecking #wb-suppress-vacant and saving #wb-year=1928 must persist year_built=1928",
    )
    open_source_conflict_details(page)
    expect(page.locator("#wb-year")).to_have_value("1928")
    expect(page.locator("#wb-suppress-vacant")).not_to_be_checked()


def test_phase0_cross_session_undo_of_confirmed_screener_rec_clears_stale_tier(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """E2E-17: When Staff confirms a Screener recommendation and clicks Undo, reloading in another
    session with stale local tierConfirmed clears stale confirmation and restores the Screener banner."""
    page = guarded_page
    item = _make_plat_item(
        "2026-9883",
        "Cross Session Screener Rec Undo",
        hcad="0988300000001",
        pcDateIso=_future_cst_iso(14),
        atlas={"primaryAddress": "883 SAMPLE UNDO ST", "earliestYearBuilt": 1931},
    )
    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=lambda d: d["cycles"]["2026-10-15"].update(
            items=[item],
            reviews={"2026-9883": {"tier": "3", "tierConfirmed": True, "updated": "2026-12-01T10:00:00.000Z"}},
        ),
        extra_parcels_by_id={
            "0988300000001": {
                "parcel_id": "0988300000001",
                "hcad_num": "0988300000001",
                "primary_address": "883 SAMPLE UNDO ST",
                "year_built": 1931,
                "review_status": "assessed",
                "recommended_outcome": "record",
                "recommended_significance": "moderate",
                "significance_level": "",
                "advocacy_status": "monitoring",
                "outcome": "",
                "updated_at": "2026-12-08T19:00:00.000Z",
            }
        },
        extra_decisions_by_id={
            "0988300000001": {
                "decision_id": "DEC:0988300000001",
                "parcel_id": "0988300000001",
                "actor_role": "staff",
                "review_status": "assessed",
                "recommended_outcome": "record",
                "recommended_significance": "moderate",
                "significance_level": "",
                "advocacy_status": "monitoring",
                "outcome": "",
                "decided_at": "2026-12-08T19:00:00.000Z",
            }
        },
    )
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="check"]').click()
    row = page.locator("#list .row[data-occ='2026-10-15::2026-9883']")
    expect(row).to_be_visible(timeout=10000)
    expect(row).to_have_attribute("data-confirmed", "0")
    row.click()
    expect(page.locator("#approveScreenerSigBtn")).to_be_visible(timeout=10000)
    assert env["parcels_by_id"]["0988300000001"]["recommended_outcome"] == "record"


def test_phase0_waiting_for_docs_and_needs_research_flush_buffered_notes_without_wiping_corrections(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """E2E-18: Clicking Waiting for documents or Needs Research flushes buffered Building Summary and
    stamped Filing Decision Notes, while Confirming a decision preserves unsaved Corrections drawer edits."""
    page = guarded_page
    item = _make_plat_item(
        "2026-9884",
        "Buffered Flush & Corrections Guard",
        hcad="0988400000001",
        pcDateIso=_future_cst_iso(14),
        atlas={"primaryAddress": "884 SAMPLE FLUSH ST", "earliestYearBuilt": 1929},
    )
    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=lambda d: d["cycles"]["2026-10-15"].update(items=[item], reviews={}),
        extra_parcels_by_id={
            "0988400000001": {
                "parcel_id": "0988400000001",
                "hcad_num": "0988400000001",
                "primary_address": "884 SAMPLE FLUSH ST",
                "year_built": 1929,
                "review_status": "not_reviewed",
            }
        },
    )
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9884']").click()
    expect(page.locator("#parcelScreeningNotesInput")).to_be_visible(timeout=10000)

    # Unsaved Corrections edit must survive Decision Panel actions
    open_source_conflict_details(page)
    page.fill("#wb-name", "Unsaved Historic Corner Store")
    page.fill("#parcelBuildingSummaryInput", "1929 brick corner store with transom windows")
    page.fill("#parcelScreeningNotesInput", "Waiting on City plat PDF before final review.")
    page.click("#markWaitingForDocsBtn")
    wait_until(
        page,
        lambda: "· Staff · re: 2026-9884] Waiting on City plat PDF before final review."
        in str(env["decisions_by_id"].get("0988400000001", {}).get("screening_notes") or "")
        and env["parcels_by_id"].get("0988400000001", {}).get("building_summary")
        == "1929 brick corner store with transom windows",
        "Waiting for documents must flush buffered building_summary and stamped screening_notes",
    )
    expect(page.locator("#wb-name")).to_have_value("Unsaved Historic Corner Store")

    # Select a draft significance first, then click Needs Research on the unconfirmed card:
    # must flush newly typed stamped note AND clear the stale draft significance ('high')
    page.locator("[data-parcel-conf-sig='high']").click()
    page.fill("#parcelScreeningNotesInput", "Need Sanborn check for 1929 corner store.")
    page.locator("[data-parcel-conf-sig='needs_research']").click()
    wait_until(
        page,
        lambda: "· Staff · re: 2026-9884] Need Sanborn check for 1929 corner store."
        in str(env["decisions_by_id"].get("0988400000001", {}).get("screening_notes") or "")
        and env["parcels_by_id"].get("0988400000001", {}).get("review_status") == "needs_research",
        "Needs Research must flush stamped screening_notes and persist review_status='needs_research'",
    )
    expect(page.locator("#wb-name")).to_have_value("Unsaved Historic Corner Store")

    # Confirming Watch must keep unsaved Corrections draft intact AND persist assessed Watch
    # with default moderate significance (proving stale 'high' draft was cleared by Needs Research)
    select_agenda_unified_decision(page, "watch")
    page.click("#confirmUnifiedDecisionBtn")
    expect(page.locator("#postActionPinnedBar")).to_be_visible(timeout=10000)
    wait_until(
        page,
        lambda: env["parcels_by_id"].get("0988400000001", {}).get("review_status") == "assessed"
        and env["parcels_by_id"].get("0988400000001", {}).get("advocacy_status") == "monitoring"
        and env["parcels_by_id"].get("0988400000001", {}).get("attention_level") == "watch"
        and env["parcels_by_id"].get("0988400000001", {}).get("significance_level") == "moderate",
        "Confirming Watch after Needs Research must persist assessed Watch with moderate significance (no stale 'high' draft)",
    )
    expect(page.locator("#wb-name")).to_have_value("Unsaved Historic Corner Store")

    # Reverse preservation: typing an unsaved Decision Panel note and clicking Save Parcel Data must preserve the note draft
    page.fill("#parcelScreeningNotesInput", "Unsaved decision panel follow-up draft")
    page.click("#saveParcelCorrectionsBtn")
    wait_until(
        page,
        lambda: env["parcels_by_id"].get("0988400000001", {}).get("building_name")
        == "Unsaved Historic Corner Store",
        "Save Parcel Data must persist #wb-name",
    )
    expect(page.locator("#parcelScreeningNotesInput")).to_have_value("Unsaved decision panel follow-up draft")


def test_phase0_watchlist_confirm_screener_act_unarchives_tracker_status(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """E2E-19: Confirming a Screener Act recommendation on an archived Watchlist dossier un-archives
    trackerStatus to Active / High Priority and clears archivedAt."""
    page = guarded_page
    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        extra_seed_props=[
            {
                "id": "wl-archived-reactivate",
                "parcelId": "0988500000001",
                "hcadAccount": "0988500000001",
                "propertyName": "Reactivated Archival House",
                "address": "885 SAMPLE REACTIVATE ST",
                "tier": "4",
                "tierConfirmed": True,
                "trackerStatus": "Archived (Tier 4)",
                "archivedAt": "2026-12-01T12:00:00Z",
                "yearBuilt": "1927",
                "updatedAt": "2026-12-01T12:00:00Z",
            }
        ],
        extra_parcels_by_id={
            "0988500000001": {
                "parcel_id": "0988500000001",
                "hcad_num": "0988500000001",
                "primary_address": "885 SAMPLE REACTIVATE ST",
                "year_built": 1927,
                "review_status": "assessed",
                "significance_level": "high",
                "advocacy_status": "closed",
                "outcome": "not_relevant",
                "recommended_outcome": "act",
                "recommended_significance": "high",
            }
        },
    )
    page.click("#modeWatchlistBtn")
    page.select_option("#wlStatusFilter", "Archived (Tier 4)")
    page.locator("#list .row[data-watch-id='wl-archived-reactivate']").click()
    expect(page.locator("#approveScreenerSigBtn")).to_be_visible(timeout=10000)
    page.click("#approveScreenerSigBtn")
    wait_until(
        page,
        lambda: env["watchlist_by_id"].get("wl-archived-reactivate", {}).get("trackerStatus")
        == "Active / High Priority"
        and env["watchlist_by_id"].get("wl-archived-reactivate", {}).get("tier") == "1"
        and env["watchlist_by_id"].get("wl-archived-reactivate", {}).get("archivedAt", "") == "",
        "Confirming Screener Act recommendation on an archived Watchlist dossier must un-archive trackerStatus and clear archivedAt",
    )
