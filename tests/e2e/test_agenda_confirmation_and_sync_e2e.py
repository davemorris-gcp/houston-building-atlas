"""Agenda passive edits, Tier-3/re-review confirmation, multi-HCAD hydration, and Watchlist parcel-isolation E2E regressions."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

E2E_DIR = Path(__file__).resolve().parent
if str(E2E_DIR) not in sys.path:
    sys.path.insert(0, str(E2E_DIR))

from _monitoring_e2e_fixtures import (  # noqa: E402
    expand_folded_decision_if_needed,
    open_source_conflict_details,
    past_utc_iso,
    pmm,
    reload_clearing_non_auth_storage,
    reload_waiting_for_cloud_pull,
    select_agenda_unified_decision,
    setup_smoke_monitoring_page,
    wait_for_parcel_year_patch,
    wait_until,
)


def test_agenda_year_edit_on_unassigned_tier_preserves_linked_watchlist_and_focus(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Typing in Agenda #r-year on a plat with unassigned tier ('') linked to an active
    Watchlist dossier must sync the year without archiving/tombstoning the Watchlist property
    or stealing focus mid-typing."""
    page = guarded_page
    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        extra_seed_props=[
            {
                "id": "smoke-wl-linked-unassigned",
                "parcelId": "0999999000001",
                "appNo": "2026-9501",
                "propertyName": "Sample Smoke Villas House",
                "address": "7108 SAMPLE SMOKE ST",
                "hcadAccount": "0999999000001",
                "tier": "1",
                "tierConfirmed": True,
                "trackerStatus": "Active / High Priority",
                "yearBuilt": 1949,
                "notes": "Active staff dossier note",
                "checklist": [],
            }
        ],
    )
    watchlist_by_id = env["watchlist_by_id"]
    saved_watch_dossiers = env["saved_watch_dossiers"]
    saved_parcel_patches = env["saved_parcel_patches"]

    # Ensure Agenda review has unassigned tier ("") while linked to active Watchlist dossier
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-year", timeout=10000)

    # Type yearBuilt while verifying focus stays undisturbed (zero destructive re-render mid-typing),
    # then save via #saveParcelCorrectionsBtn to sync passively to cloud parcel and linked Watchlist dossier.
    wl_idx = len(saved_watch_dossiers)
    patch_idx = len(saved_parcel_patches)
    page.locator("#wb-year").click()
    page.locator("#wb-year").fill("1927")
    assert page.evaluate("() => document.activeElement?.id") == "wb-year"
    page.click("#saveParcelCorrectionsBtn")
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        "0999999000001",
        1927,
        "Agenda Corrections Save synced 1927 to cloud parcel",
    )
    wait_until(
        page,
        lambda: len(saved_watch_dossiers) > wl_idx,
        "Linked Watchlist dossier synced passively on Agenda yearBuilt save",
    )
    # Watchlist dossier must remain Active / High Priority (NOT archived or tombstoned) with updated year
    live_wp = watchlist_by_id["smoke-wl-linked-unassigned"]
    assert live_wp.get("trackerStatus") == "Active / High Priority"
    assert str(live_wp.get("yearBuilt")) == "1927"


def test_archived_watchlist_tier_reselect_renders_confirm_button(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Re-selecting Tier 1 on a plat linked to an archived Watchlist dossier must re-render
    #detail immediately with #confirmTierWatchBtn visible."""
    page = guarded_page
    setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        extra_seed_props=[
            {
                "id": "smoke-wl-archived",
                "parcelId": "0999999000001",
                "appNo": "2026-9501",
                "propertyName": "Sample Smoke Archived House",
                "address": "7108 SAMPLE SMOKE ST",
                "hcadAccount": "0999999000001",
                "tier": "3",
                "tierConfirmed": True,
                "trackerStatus": "Archived (Tier 3)",
                "yearBuilt": 1949,
                "notes": "Previously archived research",
                "checklist": [],
            }
        ],
    )
    reload_clearing_non_auth_storage(page)

    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    expand_folded_decision_if_needed(page)
    select_agenda_unified_decision(page, "act")
    page.wait_for_selector("#confirmAddWatchlistBtn", timeout=10000)


def test_passive_agenda_year_edit_preserves_rereview_and_syncs_archived_watchlist(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Passive Agenda #r-year edits on Tier 1/2 items must never auto-confirm a materially
    changed cycle or downgrade an active Tier 1 Watchlist card, and must still sync the updated
    year onto an archived linked Watchlist card."""
    page = guarded_page

    def _seed_rereview_and_archived_agenda(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["reviews"]["2026-9501"] = {
            **cyc["reviews"].get("2026-9501", {}),
            "tier": "2",
            "tierConfirmed": False,
            "reReviewReason": "Material plat change requires explicit re-confirmation",
            "yearBuilt": "1949",
        }
        cyc["reviews"]["2026-9502"] = {
            **cyc["reviews"].get("2026-9502", {}),
            "tier": "2",
            "tierConfirmed": False,
            "yearBuilt": "1934",
        }

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_rereview_and_archived_agenda,
        extra_seed_props=[
            {
                "id": "smoke-wl-active-t1-rereview",
                "parcelId": "0999999000001",
                "appNo": "2026-9501",
                "propertyName": "Sample Smoke Active Tier 1",
                "address": "7108 SAMPLE SMOKE ST",
                "hcadAccount": "0999999000001",
                "tier": "1",
                "tierConfirmed": True,
                "trackerStatus": "Active / High Priority",
                "yearBuilt": 1949,
                "notes": "Confirmed Tier 1 dossier before material change",
                "checklist": [],
            },
            {
                "id": "smoke-wl-archived-t3-year-sync",
                "parcelId": "0999999000002",
                "appNo": "2026-9502",
                "propertyName": "Sample Oakdale Archived",
                "address": "1644 SAMPLE OAKDALE ST",
                "hcadAccount": "0999999000002",
                "tier": "3",
                "tierConfirmed": True,
                "trackerStatus": "Archived (Tier 3)",
                "yearBuilt": 1925,
                "notes": "Archived Watchlist research",
                "checklist": [],
            },
        ],
    )
    watchlist_by_id = env["watchlist_by_id"]
    saved_watch_dossiers = env["saved_watch_dossiers"]
    saved_parcel_patches = env["saved_parcel_patches"]
    reload_clearing_non_auth_storage(page)

    # Scenario 1: Materially changed Tier 2 cycle linked to active confirmed Tier 1 Watchlist card
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-year", timeout=10000)
    wl_idx = len(saved_watch_dossiers)
    patch_idx = len(saved_parcel_patches)
    page.fill("#wb-year", "1927")
    page.click("#saveParcelCorrectionsBtn")
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        "0999999000001",
        1927,
        "Passive Agenda year edit synced 1927 on materially changed cycle",
    )
    wait_until(
        page,
        lambda: len(saved_watch_dossiers) > wl_idx
        and any(
            d.get("id") == "smoke-wl-active-t1-rereview" and str(d.get("yearBuilt")) == "1927"
            for d in saved_watch_dossiers[wl_idx:]
        ),
        "Active Tier 1 Watchlist dossier synced passive year 1927",
    )
    active_wp = watchlist_by_id["smoke-wl-active-t1-rereview"]
    assert active_wp["tier"] == "1"
    assert active_wp["trackerStatus"] == "Active / High Priority"
    assert str(active_wp["yearBuilt"]) == "1927"
    # Materially changed Agenda review must stay unconfirmed (Confirm button still visible)
    page.wait_for_selector("#confirmAddWatchlistBtn", timeout=5000)

    # Scenario 2: Tier 2 Agenda item linked to archived Watchlist dossier still syncs passive year
    page.locator("#list .row[data-occ='2026-10-15::2026-9502']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-year", timeout=10000)
    wl_idx2 = len(saved_watch_dossiers)
    patch_idx2 = len(saved_parcel_patches)
    page.fill("#wb-year", "1931")
    page.click("#saveParcelCorrectionsBtn")
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx2,
        "0999999000002",
        1931,
        "Passive Agenda year edit synced 1931 on item linked to archived Watchlist dossier",
    )
    wait_until(
        page,
        lambda: len(saved_watch_dossiers) > wl_idx2
        and any(
            d.get("id") == "smoke-wl-archived-t3-year-sync" and str(d.get("yearBuilt")) == "1931"
            for d in saved_watch_dossiers[wl_idx2:]
        ),
        "Archived Watchlist dossier synced passive year 1931 without unarchiving",
    )
    archived_wp = watchlist_by_id["smoke-wl-archived-t3-year-sync"]
    assert archived_wp["trackerStatus"] == "Archived (Tier 3)"
    assert str(archived_wp["yearBuilt"]) == "1931"


def test_rereview_tier_radio_change_stays_unconfirmed_and_preserves_active_watchlist(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Clicking Tier 2 radio on an unconfirmed re-review item (reReviewReason set) linked to an
    active confirmed Tier 1 Watchlist dossier must NOT auto-confirm r.tierConfirmed in memory or
    downgrade the linked Watchlist dossier until staff explicitly clicks Confirm."""
    page = guarded_page

    def _seed_rereview_item(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["reviews"]["2026-9501"] = {
            **cyc["reviews"].get("2026-9501", {}),
            "tier": "1",
            "tierConfirmed": False,
            "reReviewReason": "Material changes detected on newer cycle",
            "yearBuilt": "1949",
        }

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_rereview_item,
        extra_seed_props=[
            {
                "id": "smoke-wl-rereview-tier-guard",
                "parcelId": "0999999000001",
                "appNo": "2026-9501",
                "propertyName": "Sample Smoke Tier 1 Guard",
                "address": "7108 SAMPLE SMOKE ST",
                "hcadAccount": "0999999000001",
                "tier": "1",
                "tierConfirmed": True,
                "trackerStatus": "Active / High Priority",
                "yearBuilt": 1949,
                "notes": "Confirmed Tier 1 dossier awaiting explicit re-review confirmation",
                "checklist": [],
            }
        ],
    )
    watchlist_by_id = env["watchlist_by_id"]
    saved_watch_dossiers = env["saved_watch_dossiers"]
    saved_parcel_patches = env["saved_parcel_patches"]
    reload_clearing_non_auth_storage(page)

    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    page.wait_for_selector("[data-unified-decision='watch']", timeout=10000)

    wl_idx = len(saved_watch_dossiers)
    patch_idx = len(saved_parcel_patches)
    select_agenda_unified_decision(page, "watch")
    # Confirm button MUST still be visible (item stayed unconfirmed with reReviewReason intact)
    page.wait_for_selector("#confirmAddWatchlistBtn", timeout=5000)
    # Linked active Tier 1 Watchlist dossier must NOT be downgraded or written by passive decision pill click
    assert len(saved_watch_dossiers) == wl_idx
    assert len(saved_parcel_patches) == patch_idx
    assert watchlist_by_id["smoke-wl-rereview-tier-guard"]["tier"] == "1"
    assert watchlist_by_id["smoke-wl-rereview-tier-guard"]["trackerStatus"] == "Active / High Priority"

    # Reload from localStorage + cloud: item remains unconfirmed (no in-memory vs persisted split)
    reload_waiting_for_cloud_pull(page)
    page.click("#modeAgendaBtn")
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    page.wait_for_selector("#confirmAddWatchlistBtn", timeout=10000)


def test_multihcad_related_hcads_cloud_hydration_survives_partial_demolition(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """When an unreviewed Agenda item lists only HCAD 1 (demolished in curated_overrides.json)
    while cloud Parcels holds related_hcads='HCAD1; HCAD2' and HCAD 2 has standing year 1950,
    cloud hydration must include related_hcads so the site resolves to standing 1950 instead of
    being misclassified as allDemolished."""
    page = guarded_page

    def _strip_static_review_year(agenda_data: dict[str, Any]) -> None:
        for ck in ("2026-10-15", "2026-10-01"):
            cyc = agenda_data["cycles"][ck]
            cyc["reviews"]["2026-9501"] = {}
            for item in cyc["items"]:
                if item["app"] == "2026-9501":
                    item["platTracker"] = {
                        "polygon": [
                            [
                                [-95.335, 29.735],
                                [-95.334, 29.735],
                                [-95.334, 29.736],
                                [-95.335, 29.736],
                                [-95.335, 29.735],
                            ]
                        ],
                        "interiorPoint": [-95.3345, 29.7355],
                    }

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_strip_static_review_year,
        curated_overrides={
            "0999999000001": {"suppress_only": True, "is_demolished": True, "year_built": 0},
            "0999999000099": {"year_built": 1950},
        },
    )
    parcels_by_id = env["parcels_by_id"]
    parcels_by_id["0999999000001"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "0999999000001",
            "hcad_num": "0999999000001",
            "related_hcads": "0999999000001; 0999999000099",
            "primary_address": "7108 SAMPLE SMOKE ST",
            "year_built": 1950,
            "updated_at": env["next_server_iso"](),
        }
    )
    reload_clearing_non_auth_storage(page)
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    page.wait_for_function(
        "() => document.documentElement.dataset.atlasOverridesHydrated === '1'",
        timeout=15000,
    )
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-year", timeout=10000)
    assert page.locator("#wb-year").input_value() == "1950"
    assert "0999999000099" in page.locator("#wb-hcad-input").input_value()


def test_carried_multicycle_review_preserves_cloud_and_watchlist_years_across_prepare_cycles(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """When Cycle 2 previously carried yearBuilt from Cycle 1 (`carriedFields: ['yearBuilt']`),
    authoritative cloud hydration (year_built=0) and Watchlist year saves (1938) on Cycle 2's
    distinct parcel must strip 'yearBuilt' from carriedFields so linkCrossCycleHistory() during
    prepareAllCycles() never overwrites Cycle 2 back to Cycle 1's 1925."""
    page = guarded_page

    def _seed_carried_distinct_parcel_cycles(agenda_data: dict[str, Any]) -> None:
        cyc1 = agenda_data["cycles"]["2026-10-01"]
        cyc2 = agenda_data["cycles"]["2026-10-15"]
        cyc1["items"][0] = {
            **cyc1["items"][0],
            "app": "2026-9501",
            "name": "Sample Carried Sync Plat",
            "hcad": "0999999000001",
            "atlas": {
                **cyc1["items"][0].get("atlas", {}),
                "primaryAddress": "7108 SAMPLE CARRIED ST",
                "earliestYearBuilt": 1925,
            },
        }
        cyc1["reviews"] = {
            "2026-9501": {
                "tier": "1",
                "tierConfirmed": True,
                "yearBuilt": "1925",
                "humanEditedFields": ["yearBuilt", "tier"],
                "updated": past_utc_iso(180),
            }
        }
        cyc2["items"][0] = {
            **cyc2["items"][0],
            "app": "2026-9588",
            "name": "Sample Carried Sync Plat",
            "hcad": "0999999000099",
            "atlas": {
                **cyc2["items"][0].get("atlas", {}),
                "primaryAddress": "7110 SAMPLE CARRIED ANNEX",
                "earliestYearBuilt": 1925,
            },
        }
        cyc2["reviews"] = {
            "2026-9588": {
                "tier": "2",
                "yearBuilt": "1925",
                "carriedFields": ["yearBuilt"],
                "carriedFromCycle": "2026-10-01",
                "updated": past_utc_iso(60),
            }
        }

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_carried_distinct_parcel_cycles,
        extra_seed_props=[
            {
                "id": "smoke-wl-carried-annex",
                "parcelId": "0999999000099",
                "appNo": "2026-9588",
                "propertyName": "Sample Carried Annex",
                "address": "7110 SAMPLE CARRIED ANNEX",
                "hcadAccount": "0999999000099",
                "tier": "2",
                "tierConfirmed": True,
                "trackerStatus": "Monitoring",
                "yearBuilt": "",
                "yearClearedByHuman": True,
                "notes": "Distinct annex parcel previously carried from Cycle 1",
                "checklist": [],
            }
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    parcels_by_id["0999999000001"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "0999999000001",
            "hcad_num": "0999999000001",
            "primary_address": "7108 SAMPLE CARRIED ST",
            "year_built": 1925,
            "updated_at": env["next_server_iso"](),
        }
    )
    parcels_by_id["0999999000099"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "0999999000099",
            "hcad_num": "0999999000099",
            "primary_address": "7110 SAMPLE CARRIED ANNEX",
            "year_built": 0,
            "updated_at": env["next_server_iso"](),
        }
    )
    reload_clearing_non_auth_storage(page)

    # Part 1: Cloud hydration of year_built=0 on Cycle 2 survives linkCrossCycleHistory()
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9588']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-year", timeout=10000)
    assert page.locator("#wb-year").input_value() == ""

    # Part 2: Watchlist standing year save (1938) on Cycle 2's annex parcel survives prepareAllCycles() + reload
    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-carried-annex']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-carried-annex']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-yr", timeout=10000)
    patch_idx = len(saved_parcel_patches)
    page.fill("#we-yr", "1938")
    page.click("#saveEditWatchPropBtn")
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        "0999999000099",
        1938,
        "Watchlist save synced 1938 onto annex parcel 0999999000099",
    )
    assert parcels_by_id["0999999000099"]["year_built"] == 1938
    assert parcels_by_id["0999999000001"]["year_built"] == 1925

    reload_waiting_for_cloud_pull(page)
    page.click("#modeAgendaBtn")
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9588']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-year", timeout=10000)
    assert page.locator("#wb-year").input_value() == "1938"

    page.select_option("#cycleSelect", "2026-10-01")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-01::2026-9501']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-year", timeout=10000)
    assert page.locator("#wb-year").input_value() == "1925"


def test_agenda_tier3_radio_on_active_confirmed_tier3_watchlist_persists_confirmed_across_reload(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Switching an Agenda item's tier radio to Tier 3 while linked to an active confirmed
    Tier-3 Watchlist dossier must persist tierConfirmed=true across localStorage and reload."""
    page = guarded_page

    def _seed_tier2_agenda(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["reviews"]["2026-9501"] = {
            "tier": "2",
            "tierConfirmed": False,
            "yearBuilt": "1949",
            "updated": past_utc_iso(60),
        }

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_tier2_agenda,
        extra_seed_props=[
            {
                "id": "smoke-wl-active-tier3",
                "parcelId": "0999999000001",
                "appNo": "2026-9501",
                "sourceCycleKey": "2026-10-15",
                "propertyName": "Active Confirmed Tier 3 Watchlist",
                "address": "7108 SAMPLE SMOKE ST",
                "hcadAccount": "0999999000001",
                "tier": "3",
                "tierConfirmed": True,
                "trackerStatus": "Monitoring",
                "yearBuilt": "1949",
                "notes": "",
                "checklist": [],
            }
        ],
    )
    saved_parcel_patches = env["saved_parcel_patches"]
    reload_clearing_non_auth_storage(page)

    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    page.wait_for_selector("[data-unified-decision='record']", timeout=10000)

    patch_idx = len(saved_parcel_patches)
    select_agenda_unified_decision(page, "record")
    page.click("#confirmUnifiedDecisionBtn")
    wait_until(
        page,
        lambda: len(saved_parcel_patches) > patch_idx,
        "Record (Tier 3) confirmation synced to cloud",
    )
    # Item is immediately confirmed in Record (Tier 3) tab with ✓ badge, not Needs Screening
    page.locator('#tabs [data-g="t3"]').click()
    page.wait_for_selector("#list .row[data-occ='2026-10-15::2026-9501']", timeout=10000)
    assert "✓" in page.locator("#list .row[data-occ='2026-10-15::2026-9501']").inner_text()

    reload_waiting_for_cloud_pull(page)
    page.click("#modeAgendaBtn")
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="t3"]').click()
    page.wait_for_selector("#list .row[data-occ='2026-10-15::2026-9501']", timeout=10000)
    assert "✓" in page.locator("#list .row[data-occ='2026-10-15::2026-9501']").inner_text()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    expand_folded_decision_if_needed(page)
    page.wait_for_selector("[data-unified-decision='record']", timeout=10000)
    assert page.locator("[data-unified-decision='record'].on").count() == 1


def test_agenda_hydration_and_sync_isolate_detached_unparceled_watchlist_parcel(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Agenda hydration, passive edits, and parcel Significance decisions on a parceled Agenda item
    must never be hijacked by or overwrite parcel-scoped fields on a detached UNPARCELED:* Watchlist card."""
    page = guarded_page

    def _seed_agenda(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["items"][0] = {**cyc["items"][0], "app": "2026-9501", "hcad": "0111111111111"}
        cyc["reviews"]["2026-9501"] = {
            "parcelId": "0111111111111",
            "tier": "1",
            "tierConfirmed": True,
            "hcad": "0111111111111",
            "yearBuilt": "1949",
            "updated": past_utc_iso(60),
        }

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_agenda,
        extra_seed_props=[
            {
                "id": "smoke-wl-detached-agenda-iso",
                "parcelId": "UNPARCELED:APP_2026_9501",
                "parcelDetachedByHuman": True,
                "appNo": "2026-9501",
                "sourceCycleKey": "2026-10-15",
                "propertyName": "Detached Unparceled Watchlist",
                "address": "7108 SAMPLE SMOKE ST",
                "hcadAccount": "",
                "tier": "1",
                "tierConfirmed": True,
                "trackerStatus": "Active / High Priority",
                "yearBuilt": "1929",
                "notes": "",
                "checklist": [],
            },
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    parcels_by_id["0111111111111"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "0111111111111",
            "hcad_num": "0111111111111",
            "primary_address": "7108 SAMPLE SMOKE ST",
            "year_built": 1949,
            "updated_at": env["next_server_iso"](),
        }
    )
    reload_clearing_non_auth_storage(page)

    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    page.wait_for_selector("#staffOnlyStrategyCard[data-parcel-id='0111111111111']", timeout=10000)
    open_source_conflict_details(page)
    assert page.locator("#wb-year").input_value() == "1949"

    patch_idx = len(saved_parcel_patches)
    page.fill("#wb-year", "1951")
    page.click("#saveParcelCorrectionsBtn")
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        "0111111111111",
        1951,
        "Agenda passive year edit wrote 1951 to 0111111111111",
    )
    sig_idx = len(saved_parcel_patches)
    page.locator("[data-parcel-conf-sig='high']").click()
    wait_until(
        page,
        lambda: any(
            (p.get("patch") or p).get("parcel_id") == "0111111111111"
            and (p.get("patch") or p).get("significance_level") == "high"
            for p in saved_parcel_patches[sig_idx:]
        ),
        "Agenda Significance click wrote onto 0111111111111",
    )

    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-detached-agenda-iso']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-detached-agenda-iso']").click()
    page.wait_for_selector("#staffOnlyStrategyCard", timeout=10000)
    assert page.locator("#staffOnlyStrategyCard").get_attribute("data-parcel-id") == "UNPARCELED:APP_2026_9501"
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-hcad", timeout=10000)
    assert page.locator("#we-hcad").input_value() == ""
    assert page.locator("#we-yr").input_value() == "1929"


def test_agenda_hydration_and_sync_isolate_distinct_linked_watchlist_parcel(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Agenda hydration, passive year edits, and Confirm clicks on a parceled Agenda item must
    never be hijacked by or overwrite parcel-scoped fields on a distinct-parcel linked Watchlist card."""
    page = guarded_page

    def _seed_agenda(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["items"][1] = {**cyc["items"][1], "app": "2026-9502", "hcad": "0999999000002"}
        cyc["reviews"]["2026-9502"] = {
            "parcelId": "0999999000002",
            "tier": "1",
            "tierConfirmed": False,
            "hcad": "0999999000002",
            "yearBuilt": "1934",
            "updated": past_utc_iso(60),
        }

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_agenda,
        extra_seed_props=[
            {
                "id": "smoke-wl-distinct-agenda-iso",
                "parcelId": "0999999000088",
                "appNo": "2026-9502",
                "sourceCycleKey": "2026-10-15",
                "propertyName": "Distinct Parcel B Watchlist",
                "address": "1644 SAMPLE OAKDALE ST",
                "hcadAccount": "0999999000088",
                "tier": "1",
                "tierConfirmed": True,
                "trackerStatus": "Active / High Priority",
                "yearBuilt": "1962",
                "notes": "",
                "checklist": [],
            },
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    parcels_by_id["0999999000002"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "0999999000002",
            "hcad_num": "0999999000002",
            "primary_address": "1644 SAMPLE OAKDALE ST",
            "year_built": 1934,
            "updated_at": env["next_server_iso"](),
        }
    )
    parcels_by_id["0999999000088"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "0999999000088",
            "hcad_num": "0999999000088",
            "primary_address": "1644 SAMPLE OAKDALE ST",
            "year_built": 1962,
            "updated_at": env["next_server_iso"](),
        }
    )
    reload_clearing_non_auth_storage(page)

    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9502']").click()
    page.wait_for_selector("#staffOnlyStrategyCard[data-parcel-id='0999999000002']", timeout=10000)
    open_source_conflict_details(page)
    assert page.locator("#wb-year").input_value() == "1934"

    patch_idx = len(saved_parcel_patches)
    page.fill("#wb-year", "1938")
    page.click("#saveParcelCorrectionsBtn")
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        "0999999000002",
        1938,
        "Agenda passive year edit wrote 1938 to 0999999000002",
    )
    confirm_idx = len(saved_parcel_patches)
    select_agenda_unified_decision(page, "act")
    page.click("#confirmAddWatchlistBtn")
    wait_until(
        page,
        lambda: any(
            (p.get("patch") or p).get("parcel_id") == "0999999000002"
            and (p.get("patch") or p).get("year_built") == 1938
            for p in saved_parcel_patches[confirm_idx:]
        ),
        "Agenda Confirm synced 0999999000002 at 1938",
    )
    assert parcels_by_id["0999999000002"]["year_built"] == 1938
    assert parcels_by_id["0999999000088"]["year_built"] == 1962

    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-distinct-agenda-iso']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-distinct-agenda-iso']").click()
    page.wait_for_selector("#staffOnlyStrategyCard[data-parcel-id='0999999000088']", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-hcad", timeout=10000)
    assert page.locator("#we-hcad").input_value() == "0999999000088"
    assert page.locator("#we-yr").input_value() == "1962"


def test_agenda_tier_radios_and_downgrade_isolate_detached_watchlist_card(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Agenda Tier 2 radio selection and Tier 4 downgrade must never auto-confirm from, mutate,
    archive, or tombstone a detached UNPARCELED:* Watchlist dossier with a colliding plat-<app> ID."""
    page = guarded_page

    def _seed_agenda(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["items"][0] = {**cyc["items"][0], "app": "2026-9501", "hcad": "0111111111111"}
        cyc["reviews"]["2026-9501"] = {
            "parcelId": "0111111111111",
            "tier": "",
            "tierConfirmed": False,
            "hcad": "0111111111111",
            "yearBuilt": "1949",
            "updated": past_utc_iso(60),
        }

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_agenda,
        extra_seed_props=[
            {
                "id": "plat-2026-9501",
                "parcelId": "UNPARCELED:APP_2026_9501",
                "parcelDetachedByHuman": True,
                "appNo": "2026-9501",
                "sourceCycleKey": "2026-10-15",
                "propertyName": "Detached Colliding Plat ID",
                "address": "7108 SAMPLE SMOKE ST",
                "hcadAccount": "",
                "tier": "1",
                "tierConfirmed": True,
                "trackerStatus": "Active / High Priority",
                "yearBuilt": "1929",
                "notes": "Keep untouched",
                "checklist": [],
            },
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    parcels_by_id["0111111111111"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "0111111111111",
            "hcad_num": "0111111111111",
            "primary_address": "7108 SAMPLE SMOKE ST",
            "year_built": 1949,
            "updated_at": env["next_server_iso"](),
        }
    )
    reload_clearing_non_auth_storage(page)

    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    page.wait_for_selector("[data-unified-decision='watch']", timeout=10000)

    select_agenda_unified_decision(page, "watch")
    assert page.locator("#confirmAddWatchlistBtn").is_visible()

    downgrade_idx = len(saved_parcel_patches)
    select_agenda_unified_decision(page, "closed_not_relevant")
    page.click("#confirmUnifiedDecisionBtn")
    wait_until(
        page,
        lambda: len(saved_parcel_patches) > downgrade_idx,
        "Closed decision synced Agenda 2026-9501",
    )
    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='plat-2026-9501']", timeout=10000)
    page.locator("#list .row[data-watch-id='plat-2026-9501']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-tier", timeout=10000)
    assert page.locator("#we-tier").input_value() == "1"
    assert page.locator("#we-status").input_value() == "Active / High Priority"
    assert page.locator("#we-yr").input_value() == "1929"


def test_agenda_campus_assemblage_isolates_distinct_single_parcel_watchlist_and_mints_id(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """A multi-HCAD CAMPUS:* Agenda item must isolate a distinct single-parcel Watchlist card
    across Significance clicks and Confirm, minting a separate Watchlist ID when plat-<app> is taken."""
    page = guarded_page

    def _seed_agenda(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["items"][1] = {
            **cyc["items"][1],
            "app": "2026-9502",
            "hcad": "0999999000002, 0999999000088",
        }
        cyc["reviews"]["2026-9502"] = {
            "parcelId": "CAMPUS:OAKDALE",
            "tier": "1",
            "tierConfirmed": False,
            "hcad": "0999999000002, 0999999000088",
            "yearBuilt": "1934",
            "updated": past_utc_iso(60),
        }

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_agenda,
        extra_seed_props=[
            {
                "id": "plat-2026-9502",
                "parcelId": "0999999000088",
                "appNo": "2026-9502",
                "sourceCycleKey": "2026-10-15",
                "propertyName": "Distinct Single Parcel Next To Campus",
                "address": "1644 SAMPLE OAKDALE ST",
                "hcadAccount": "0999999000088",
                "tier": "1",
                "tierConfirmed": True,
                "trackerStatus": "Active / High Priority",
                "yearBuilt": "1962",
                "notes": "Distinct single parcel dossier",
                "checklist": [],
            },
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    saved_watch_dossiers = env["saved_watch_dossiers"]
    parcels_by_id["CAMPUS:OAKDALE"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "CAMPUS:OAKDALE",
            "hcad_num": "0999999000002",
            "related_hcads": "0999999000002",
            "primary_address": "1644 SAMPLE OAKDALE ST",
            "year_built": 1934,
            "updated_at": env["next_server_iso"](),
        }
    )
    parcels_by_id["0999999000088"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "0999999000088",
            "hcad_num": "0999999000088",
            "primary_address": "1644 SAMPLE OAKDALE ST",
            "year_built": 1962,
            "updated_at": env["next_server_iso"](),
        }
    )
    reload_clearing_non_auth_storage(page)

    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9502']").click()
    page.wait_for_selector("#staffOnlyStrategyCard[data-parcel-id='CAMPUS:OAKDALE']", timeout=10000)

    sig_idx = len(saved_parcel_patches)
    wl_idx = len(saved_watch_dossiers)
    page.locator("[data-parcel-conf-sig='high']").click()
    assert not any(
        (p.get("patch") or p).get("parcel_id") == "0999999000088"
        for p in saved_parcel_patches[sig_idx:]
    )
    select_agenda_unified_decision(page, "act")
    page.click("#confirmAddWatchlistBtn")
    wait_until(
        page,
        lambda: any(
            (p.get("patch") or p).get("parcel_id") == "CAMPUS:OAKDALE"
            and (p.get("patch") or p).get("significance_level") == "high"
            for p in saved_parcel_patches[sig_idx:]
        ),
        "Agenda Significance + Confirm wrote onto CAMPUS:OAKDALE",
    )
    wait_until(
        page,
        lambda: any(
            d.get("id") == "plat-2026-9502-CAMPUS_OAKDALE" and d.get("parcelId") == "CAMPUS:OAKDALE"
            for d in saved_watch_dossiers[wl_idx:]
        ),
        "Confirm minted distinct Watchlist dossier plat-2026-9502-CAMPUS_OAKDALE without colliding with plat-2026-9502",
    )
    assert parcels_by_id["0999999000088"]["year_built"] == 1962

    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='plat-2026-9502']", timeout=10000)
    page.locator("#list .row[data-watch-id='plat-2026-9502']").click()
    page.wait_for_selector("#staffOnlyStrategyCard[data-parcel-id='0999999000088']", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-hcad", timeout=10000)
    assert page.locator("#we-hcad").input_value() == "0999999000088"
    assert page.locator("#we-yr").input_value() == "1962"


def test_pre_hcad_watchlist_inherits_agenda_hcad_without_duplication(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """A non-detached pre-HCAD UNPARCELED:* Watchlist card promoted from plat 2026-9501 stays
    linked when HCAD 0111111111111 is later added on Agenda, inheriting HCAD and parcelId in place."""
    page = guarded_page

    def _seed_agenda(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["items"][0] = {**cyc["items"][0], "app": "2026-9501", "hcad": ""}
        cyc["reviews"]["2026-9501"] = {
            "parcelId": "0111111111111",
            "tier": "1",
            "tierConfirmed": False,
            "hcad": "0111111111111",
            "yearBuilt": "1949",
            "updated": past_utc_iso(60),
        }

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_agenda,
        extra_seed_props=[
            {
                "id": "plat-2026-9501",
                "parcelId": "UNPARCELED:APP_2026_9501",
                "parcelDetachedByHuman": False,
                "appNo": "2026-9501",
                "sourceCycleKey": "2026-10-15",
                "propertyName": "Pre-HCAD Promoted Plat",
                "address": "7108 SAMPLE SMOKE ST",
                "hcadAccount": "",
                "tier": "1",
                "tierConfirmed": True,
                "trackerStatus": "Active / High Priority",
                "yearBuilt": "1949",
                "notes": "Pre-HCAD staff research",
                "checklist": [],
            },
        ],
    )
    saved_watch_dossiers = env["saved_watch_dossiers"]
    reload_clearing_non_auth_storage(page)

    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    page.wait_for_selector("#parcelSignificanceCard", timeout=10000)
    wl_idx = len(saved_watch_dossiers)
    select_agenda_unified_decision(page, "act")
    page.click("#confirmAddWatchlistBtn")
    wait_until(
        page,
        lambda: any(
            d.get("id") == "plat-2026-9501"
            and d.get("parcelId") == "0111111111111"
            and "0111111111111" in str(d.get("hcadAccount") or "")
            for d in saved_watch_dossiers[wl_idx:]
        ),
        "Pre-HCAD plat-2026-9501 inherited HCAD 0111111111111 and parcelId without duplication",
    )
    assert not any(
        str(d.get("id") or "").startswith("plat-2026-9501-")
        for d in saved_watch_dossiers[wl_idx:]
    )


def test_single_hcad_agenda_edit_preserves_multi_hcad_cloud_members(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Syncing a single-HCAD Agenda item belonging to a non-campus multi-HCAD cloud Parcels row
    must preserve primary hcad_num and sibling related_hcads."""
    page = guarded_page

    def _seed_agenda(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["items"][1] = {**cyc["items"][1], "app": "2026-9502", "hcad": "0222222222222"}
        cyc["reviews"]["2026-9502"] = {
            "tier": "1",
            "tierConfirmed": True,
            "hcad": "0222222222222",
            "yearBuilt": "1934",
            "updated": past_utc_iso(60),
        }

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_agenda,
    )
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    parcels_by_id["0111111111111"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "0111111111111",
            "hcad_num": "0111111111111",
            "related_hcads": "0111111111111; 0222222222222",
            "primary_address": "7108 SAMPLE SMOKE ST",
            "year_built": 1934,
            "updated_at": env["next_server_iso"](),
        }
    )
    reload_clearing_non_auth_storage(page)

    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9502']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-year", timeout=10000)
    patch_idx = len(saved_parcel_patches)
    page.fill("#wb-year", "1931")
    page.click("#saveParcelCorrectionsBtn")
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        "0111111111111",
        1931,
        "Single-HCAD Agenda edit synced onto multi-HCAD cloud row 0111111111111",
    )
    assert parcels_by_id["0111111111111"]["hcad_num"] == "0111111111111"
    assert parcels_by_id["0111111111111"]["related_hcads"] == "0111111111111; 0222222222222"


def test_detached_watchlist_tier4_archive_leaves_parceled_agenda_at_tier1(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Archiving a human-detached UNPARCELED:* Watchlist card as Tier 4 must leave the unrelated
    parceled Agenda item strictly at Tier 1."""
    page = guarded_page

    def _seed_agenda(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["items"][1] = {**cyc["items"][1], "app": "2026-9502", "hcad": "0222222222222"}
        cyc["reviews"]["2026-9502"] = {
            "tier": "1",
            "tierConfirmed": True,
            "hcad": "0222222222222",
            "yearBuilt": "1934",
            "updated": past_utc_iso(60),
        }

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_agenda,
        extra_seed_props=[
            {
                "id": "smoke-wl-detached-archive",
                "parcelId": "UNPARCELED:APP_2026_9502",
                "parcelDetachedByHuman": True,
                "appNo": "2026-9502",
                "sourceCycleKey": "2026-10-15",
                "propertyName": "Detached Card To Archive",
                "address": "1644 SAMPLE OAKDALE ST",
                "hcadAccount": "",
                "tier": "1",
                "tierConfirmed": True,
                "trackerStatus": "Active / High Priority",
                "yearBuilt": "1929",
                "notes": "",
                "checklist": [],
            },
        ],
    )
    saved_watch_dossiers = env["saved_watch_dossiers"]
    reload_clearing_non_auth_storage(page)

    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-detached-archive']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-detached-archive']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-tier", timeout=10000)
    wl_arch_idx = len(saved_watch_dossiers)
    page.select_option("#we-tier", "4")
    page.click("#saveEditWatchPropBtn")
    wait_until(
        page,
        lambda: any(
            d.get("id") == "smoke-wl-detached-archive" and d.get("tier") == "4"
            for d in saved_watch_dossiers[wl_arch_idx:]
        ),
        "Detached Watchlist card archived to Tier 4",
    )
    page.click("#modeAgendaBtn")
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9502']").click()
    page.wait_for_selector("[data-unified-decision='act']", timeout=10000)
    assert page.locator("[data-unified-decision='act'].on").count() == 1


def test_agenda_hcad_replacement_redirects_parcel_writes_and_preserves_old_parcel(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Replacing #r-hcad on a cloud-hydrated Agenda review (0111111111111 -> 0999999000002) clears
    stale review.parcelId, redirects parcel writes and #staffOnlyStrategyCard onto 0999999000002,
    and leaves cloud parcel 0111111111111 untouched."""
    page = guarded_page

    def _seed_agenda(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["items"][0] = {
            **cyc["items"][0],
            "app": "2026-9501",
            "hcad": "0111111111111",
            "atlas": {**cyc["items"][0].get("atlas", {}), "hcad_num": "0111111111111"},
        }
        cyc["reviews"]["2026-9501"] = {
            "parcelId": "0111111111111",
            "tier": "1",
            "tierConfirmed": True,
            "hcad": "0111111111111",
            "yearBuilt": "1949",
            "updated": past_utc_iso(60),
        }
        cyc["items"][1] = {
            **cyc["items"][1],
            "app": "2026-9502",
            "hcad": "0444444444444",
            "atlas": {**cyc["items"][1].get("atlas", {}), "hcad_num": "0444444444444"},
        }

    env = setup_smoke_monitoring_page(page, atlas_base_url, agenda_mutator=_seed_agenda)
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    parcels_by_id["0111111111111"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "0111111111111",
            "hcad_num": "0111111111111",
            "primary_address": "7108 SAMPLE SMOKE ST",
            "year_built": 1949,
            "updated_at": env["next_server_iso"](),
        }
    )
    parcels_by_id["0999999000002"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "0999999000002",
            "hcad_num": "0999999000002",
            "primary_address": "1644 SAMPLE TARGET ST",
            "year_built": 1934,
            "updated_at": env["next_server_iso"](),
        }
    )
    reload_clearing_non_auth_storage(page)

    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    page.wait_for_selector("#staffOnlyStrategyCard[data-parcel-id='0111111111111']", timeout=10000)
    open_source_conflict_details(page)

    hcad_patch_idx = len(saved_parcel_patches)
    page.fill("#wb-hcad-input", "0999999000002")
    page.click("#saveParcelCorrectionsBtn")
    wait_until(
        page,
        lambda: any(
            (p.get("patch") or p).get("parcel_id") == "0999999000002"
            for p in saved_parcel_patches[hcad_patch_idx:]
        ),
        "Replaced Agenda HCAD redirected cloud parcel sync onto 0999999000002",
    )
    assert not any(
        (p.get("patch") or p).get("parcel_id") == "0111111111111"
        for p in saved_parcel_patches[hcad_patch_idx:]
    )

    yr_patch_idx = len(saved_parcel_patches)
    page.fill("#wb-year", "1936")
    page.click("#saveParcelCorrectionsBtn")
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        yr_patch_idx,
        "0999999000002",
        1936,
        "Post-replacement Agenda year edit synced 1936 onto 0999999000002",
    )
    sig_patch_idx = len(saved_parcel_patches)
    page.locator("[data-parcel-conf-sig='high']").click()
    wait_until(
        page,
        lambda: any(
            (p.get("patch") or p).get("parcel_id") == "0999999000002"
            and (p.get("patch") or p).get("significance_level") == "high"
            for p in saved_parcel_patches[sig_patch_idx:]
        ),
        "Post-replacement Agenda Significance click wrote onto 0999999000002",
    )
    page.wait_for_selector("#staffOnlyStrategyCard[data-parcel-id='0999999000002']", timeout=10000)
    assert parcels_by_id["0999999000002"]["year_built"] == 1936
    assert parcels_by_id["0111111111111"]["year_built"] == 1949
    assert parcels_by_id["0111111111111"].get("significance_level", "") == ""


def test_partial_assemblage_agenda_sync_preserves_primary_hcad_and_unions_cloud_members(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Syncing an overlapping partial-assemblage Agenda item (0333333333333, 0444444444444) onto an
    existing non-campus multi-HCAD cloud Parcels row (0444444444444; 0222222222222) preserves
    primary hcad_num='0444444444444' and unions related_hcads without dropping 0222222222222."""
    page = guarded_page

    def _seed_assemblage(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["items"][1] = {
            **cyc["items"][1],
            "app": "2026-9502",
            "hcad": "0333333333333, 0444444444444",
            "atlas": {**cyc["items"][1].get("atlas", {}), "hcad_num": "0444444444444"},
        }
        cyc["reviews"]["2026-9502"] = {
            "tier": "1",
            "tierConfirmed": True,
            "hcad": "0333333333333, 0444444444444",
            "yearBuilt": "1930",
            "updated": past_utc_iso(60),
        }

    env = setup_smoke_monitoring_page(page, atlas_base_url, agenda_mutator=_seed_assemblage)
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    parcels_by_id["0444444444444"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "0444444444444",
            "hcad_num": "0444444444444",
            "related_hcads": "0444444444444; 0222222222222",
            "primary_address": "1644 SAMPLE OAKDALE ST",
            "year_built": 1930,
            "updated_at": env["next_server_iso"](),
        }
    )
    reload_clearing_non_auth_storage(page)

    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9502']").click()
    page.wait_for_selector("#staffOnlyStrategyCard[data-parcel-id='0444444444444']", timeout=10000)
    open_source_conflict_details(page)

    union_patch_idx = len(saved_parcel_patches)
    page.fill("#wb-year", "1928")
    page.click("#saveParcelCorrectionsBtn")
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        union_patch_idx,
        "0444444444444",
        1928,
        "Partial-assemblage Agenda edit synced 1928 onto existing multi-HCAD cloud row 0444444444444",
    )
    assert parcels_by_id["0444444444444"]["hcad_num"] == "0444444444444"
    assert (
        parcels_by_id["0444444444444"]["related_hcads"]
        == "0444444444444; 0222222222222; 0333333333333"
    )


def test_disjoint_watchlist_permanent_remove_preserves_agenda_tier_and_cloud_parcel(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Permanently removing a disjoint-parcel Watchlist dossier (0999999000088) sharing appNo
    2026-9502 via #removeFromWatchlistBtn -> #rmWlConfirmDeleteBtn leaves the disjoint Agenda
    item strictly at Tier 1 and its cloud parcel untouched."""
    page = guarded_page

    def _seed_disjoint(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["items"][1] = {
            **cyc["items"][1],
            "app": "2026-9502",
            "hcad": "0444444444444",
            "atlas": {**cyc["items"][1].get("atlas", {}), "hcad_num": "0444444444444"},
        }
        cyc["reviews"]["2026-9502"] = {
            "parcelId": "0444444444444",
            "tier": "1",
            "tierConfirmed": True,
            "hcad": "0444444444444",
            "yearBuilt": "1928",
            "updated": past_utc_iso(60),
        }

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_disjoint,
        extra_seed_props=[
            {
                "id": "smoke-wl-disjoint-remove",
                "parcelId": "0999999000088",
                "appNo": "2026-9502",
                "sourceCycleKey": "2026-10-15",
                "propertyName": "Disjoint Parcel To Remove",
                "address": "1644 SAMPLE DISJOINT ST",
                "hcadAccount": "0999999000088",
                "tier": "1",
                "tierConfirmed": True,
                "trackerStatus": "Active / High Priority",
                "yearBuilt": "1962",
                "notes": "Disjoint Watchlist dossier",
                "checklist": [],
            }
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_watch_dossiers = env["saved_watch_dossiers"]
    parcels_by_id["0444444444444"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "0444444444444",
            "hcad_num": "0444444444444",
            "primary_address": "1644 SAMPLE OAKDALE ST",
            "year_built": 1928,
            "updated_at": env["next_server_iso"](),
        }
    )
    reload_clearing_non_auth_storage(page)

    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-disjoint-remove']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-disjoint-remove']").click()
    page.wait_for_selector("#removeFromWatchlistBtn", timeout=10000)
    wl_rm_idx = len(saved_watch_dossiers)
    page.click("#removeFromWatchlistBtn")
    page.wait_for_selector("#rmWlConfirmDeleteBtn", timeout=10000)
    page.click("#rmWlConfirmDeleteBtn")
    wait_until(
        page,
        lambda: any(
            d.get("id") == "smoke-wl-disjoint-remove" and d.get("removedFromWatchlist") is True
            for d in saved_watch_dossiers[wl_rm_idx:]
        ),
        "Disjoint Watchlist dossier wrote tombstone on permanent remove",
    )

    reload_waiting_for_cloud_pull(page)
    page.click("#modeAgendaBtn")
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9502']").click()
    page.wait_for_selector("#staffOnlyStrategyCard[data-parcel-id='0444444444444']", timeout=10000)
    assert page.locator("[data-unified-decision='act'].on").count() == 1
    assert parcels_by_id["0444444444444"]["year_built"] == 1928
    assert parcels_by_id["0444444444444"].get("advocacy_status", "") != "closed"


def test_campus_sibling_plat_year_edit_reconciles_human_locked_sibling_review(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Editing #r-year on Plat 1 of CAMPUS:OAKDALE advances the cached and cloud parcel updated_at
    and immediately reconciles an older human-locked sibling Plat 2 on another member HCAD of
    CAMPUS:OAKDALE without waiting for reload."""
    page = guarded_page

    def _seed_campus_siblings(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["items"][0] = {
            **cyc["items"][0],
            "app": "2026-9501",
            "name": "Oakdale North Building",
            "hcad": "0999999000001",
            "atlas": {
                **(cyc["items"][0].get("atlas") or {}),
                "hcad_num": "0999999000001",
                "primaryAddress": "7108 SAMPLE SMOKE ST",
            },
        }
        cyc["reviews"]["2026-9501"] = {
            "parcelId": "CAMPUS:OAKDALE",
            "tier": "1",
            "tierConfirmed": True,
            "hcad": "0999999000001",
            "yearBuilt": "1925",
            "humanEditedFields": ["yearBuilt"],
            "updated": past_utc_iso(60),
        }
        cyc["items"][1] = {
            **cyc["items"][1],
            "app": "2026-9502",
            "name": "Oakdale Full Campus Plat",
            "hcad": "0999999000001, 0999999000002",
            "atlas": {
                **(cyc["items"][1].get("atlas") or {}),
                "hcad_num": "0999999000002",
                "primaryAddress": "1644 SAMPLE OAKDALE ST",
            },
        }
        cyc["reviews"]["2026-9502"] = {
            "parcelId": "CAMPUS:OAKDALE",
            "tier": "1",
            "tierConfirmed": True,
            "hcad": "0999999000001, 0999999000002",
            "yearBuilt": "1925",
            "humanEditedFields": ["yearBuilt"],
            "updated": past_utc_iso(60),
        }

    env = setup_smoke_monitoring_page(page, atlas_base_url, agenda_mutator=_seed_campus_siblings)
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    parcels_by_id["CAMPUS:OAKDALE"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "CAMPUS:OAKDALE",
            "campus_group_id": "OAKDALE",
            "hcad_num": "0999999000001",
            "related_hcads": "0999999000001; 0999999000002",
            "primary_address": "7108 SAMPLE SMOKE ST",
            "year_built": 1925,
            "updated_at": past_utc_iso(120),
        }
    )
    reload_clearing_non_auth_storage(page)

    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    page.wait_for_selector("#staffOnlyStrategyCard[data-parcel-id='CAMPUS:OAKDALE']", timeout=10000)

    open_source_conflict_details(page)
    patch_idx = len(saved_parcel_patches)
    page.fill("#wb-year", "1920")
    page.click("#saveParcelCorrectionsBtn")
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        "CAMPUS:OAKDALE",
        1920,
        "Plat 1 synced verified older year 1920 onto CAMPUS:OAKDALE",
    )

    # Without reloading, sibling Plat 2 on 0999999000002 immediately reconciles to 1920
    page.locator("#list .row[data-occ='2026-10-15::2026-9502']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-year", timeout=10000)
    assert page.locator("#wb-year").input_value() == "1920"


def test_single_lot_agenda_clear_preserves_unindexed_campus_watchlist_year(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Clearing #r-year on a single-lot Agenda plat linked to an unindexed multi-lot CAMPUS:*
    Watchlist dossier must preserve the campus dossier's standing construction year (1920)."""
    page = guarded_page

    def _seed_single_lot_agenda(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["items"][0] = {**cyc["items"][0], "app": "2026-9501", "hcad": "0999999000001"}
        cyc["reviews"]["2026-9501"] = {
            "hcad": "0999999000001",
            "tier": "1",
            "tierConfirmed": True,
            "yearBuilt": "1949",
            "updated": past_utc_iso(60),
        }

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_single_lot_agenda,
        extra_seed_props=[
            {
                "id": "smoke-wl-campus-year-iso",
                "parcelId": "CAMPUS:HEIGHTS_COMPLEX",
                "propertyName": "Heights Historic Campus",
                "address": "7108 SAMPLE SMOKE ST",
                "hcadAccount": "0999999000001, 0999999000002",
                "tier": "1",
                "tierConfirmed": True,
                "trackerStatus": "Active / High Priority",
                "yearBuilt": "1920",
                "notes": "Main historic sanctuary",
                "checklist": [],
            },
        ],
    )
    saved_parcel_patches = env["saved_parcel_patches"]
    reload_clearing_non_auth_storage(page)

    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-year", timeout=10000)

    patch_idx = len(saved_parcel_patches)
    page.fill("#wb-year", "")
    page.click("#saveParcelCorrectionsBtn")
    wait_until(
        page,
        lambda: len(saved_parcel_patches) > patch_idx,
        "Agenda clear on single lot flushed sync",
    )

    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-campus-year-iso']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-campus-year-iso']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-yr", timeout=10000)
    assert page.locator("#we-yr").input_value() == "1920"


def test_single_lot_agenda_significance_click_after_clear_preserves_campus_cloud_year(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Clicking Significance on a single-lot Agenda plat whose #r-year was cleared must preserve
    the multi-lot CAMPUS:* cloud Parcels.year_built (1925) through applyParcelAssessmentPatch."""
    page = guarded_page

    def _seed_single_lot_campus(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["items"][0] = {**cyc["items"][0], "app": "2026-9501", "hcad": "0999999000001"}
        cyc["reviews"]["2026-9501"] = {
            "hcad": "0999999000001",
            "tier": "1",
            "tierConfirmed": True,
            "yearBuilt": "",
            "cloudYearCleared": True,
            "humanEditedFields": ["yearBuilt"],
            "updated": past_utc_iso(60),
        }

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_single_lot_campus,
        extra_seed_props=[
            {
                "id": "smoke-wl-st-luke-sig",
                "parcelId": "CAMPUS:ST_LUKE",
                "propertyName": "Sample Historic Campus",
                "address": "7108 SAMPLE SMOKE ST",
                "hcadAccount": "0999999000001, 0999999000002",
                "tier": "1",
                "tierConfirmed": True,
                "trackerStatus": "Active / High Priority",
                "yearBuilt": "1925",
                "notes": "Main sanctuary",
                "checklist": [],
            },
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    parcels_by_id["CAMPUS:ST_LUKE"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "CAMPUS:ST_LUKE",
            "campus_group_id": "ST_LUKE",
            "hcad_num": "0999999000001",
            "related_hcads": "0999999000001; 0999999000002",
            "primary_address": "7108 SAMPLE SMOKE ST",
            "year_built": 1925,
            "updated_at": past_utc_iso(120),
        }
    )
    reload_clearing_non_auth_storage(page)

    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    page.wait_for_selector("#staffOnlyStrategyCard[data-parcel-id='CAMPUS:ST_LUKE']", timeout=10000)

    sig_idx = len(saved_parcel_patches)
    page.locator("[data-parcel-conf-sig='high']").click()
    wait_until(
        page,
        lambda: any(
            (p.get("patch") or p).get("parcel_id") == "CAMPUS:ST_LUKE"
            and (p.get("patch") or p).get("significance_level") == "high"
            for p in saved_parcel_patches[sig_idx:]
        ),
        "Significance click wrote high significance onto CAMPUS:ST_LUKE",
    )
    assert parcels_by_id["CAMPUS:ST_LUKE"]["year_built"] == 1925


def test_single_lot_agenda_override_publish_preserves_campus_watchlist_and_cloud_year(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Publishing Vacant/Demolished on a single-lot Agenda plat linked to a multi-lot CAMPUS:*
    dossier must keep both CAMPUS:ST_LUKE's cloud Parcels.year_built and Watchlist #we-yr at 1925."""
    page = guarded_page

    def _seed_single_lot_campus(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["items"][0] = {**cyc["items"][0], "app": "2026-9501", "hcad": "0999999000001"}
        cyc["reviews"]["2026-9501"] = {
            "hcad": "0999999000001",
            "tier": "1",
            "tierConfirmed": True,
            "yearBuilt": "1949",
            "updated": past_utc_iso(60),
        }

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_single_lot_campus,
        extra_seed_props=[
            {
                "id": "smoke-wl-st-luke-pub",
                "parcelId": "CAMPUS:ST_LUKE",
                "propertyName": "Sample Historic Campus",
                "address": "7108 SAMPLE SMOKE ST",
                "hcadAccount": "0999999000001, 0999999000002",
                "tier": "1",
                "tierConfirmed": True,
                "trackerStatus": "Active / High Priority",
                "yearBuilt": "1925",
                "notes": "Main sanctuary",
                "checklist": [],
            },
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    parcels_by_id["CAMPUS:ST_LUKE"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "CAMPUS:ST_LUKE",
            "campus_group_id": "ST_LUKE",
            "hcad_num": "0999999000001",
            "related_hcads": "0999999000001; 0999999000002",
            "primary_address": "7108 SAMPLE SMOKE ST",
            "year_built": 1925,
            "updated_at": past_utc_iso(120),
        }
    )
    reload_clearing_non_auth_storage(page)

    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    page.wait_for_selector("#staffOnlyStrategyCard[data-parcel-id='CAMPUS:ST_LUKE']", timeout=10000)
    open_source_conflict_details(page)

    patch_idx = len(saved_parcel_patches)
    page.wait_for_selector("#wb-suppress-vacant", timeout=10000)
    page.check("#wb-suppress-vacant")
    page.fill("#wb-cite", "Field verified outbuilding lot demolished; main sanctuary standing")
    page.click("#publishApprovedOverrideBtn")
    wait_until(
        page,
        lambda: any(
            (p.get("patch") or p).get("parcel_id") == "CAMPUS:ST_LUKE"
            and "Vacant/Demolished" in str((p.get("patch") or p).get("atlas_writeback_summary") or "")
            for p in saved_parcel_patches[patch_idx:]
        ),
        "Single-lot Vacant publish synced onto CAMPUS:ST_LUKE",
    )
    assert parcels_by_id["CAMPUS:ST_LUKE"]["year_built"] == 1925

    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-st-luke-pub']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-st-luke-pub']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-yr", timeout=10000)
    assert page.locator("#we-yr").input_value() == "1925"


def test_unparceled_agenda_clear_preserves_campus_watchlist_and_cloud_year(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Clearing #r-year on an unparceled (zero-HCAD) Agenda plat linked by address to a multi-HCAD
    CAMPUS:* Watchlist dossier and cloud row must preserve the campus standing year (1920)."""
    page = guarded_page

    def _seed_unparceled_agenda(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["items"][0] = {
            **cyc["items"][0],
            "app": "2026-9501",
            "hcad": "",
            "atlas": {
                **(cyc["items"][0].get("atlas") or {}),
                "hcad_num": "",
                "primaryAddress": "7108 SAMPLE SMOKE ST",
            },
        }
        cyc["reviews"]["2026-9501"] = {
            "hcad": "",
            "tier": "1",
            "tierConfirmed": True,
            "yearBuilt": "1949",
            "updated": past_utc_iso(60),
        }

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_unparceled_agenda,
        extra_seed_props=[
            {
                "id": "smoke-wl-unparceled-campus-iso",
                "parcelId": "CAMPUS:MAIN",
                "campusGroupId": "MAIN",
                "propertyName": "Historic Campus Main",
                "address": "7108 SAMPLE SMOKE ST",
                "hcadAccount": "0999999000001, 0999999000002",
                "tier": "1",
                "tierConfirmed": True,
                "trackerStatus": "Active / High Priority",
                "yearBuilt": "1920",
                "notes": "Main historic campus",
                "checklist": [],
            },
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    parcels_by_id["CAMPUS:MAIN"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "CAMPUS:MAIN",
            "campus_group_id": "MAIN",
            "hcad_num": "0999999000001",
            "related_hcads": "0999999000001; 0999999000002",
            "primary_address": "7108 SAMPLE SMOKE ST",
            "year_built": 1920,
            "updated_at": past_utc_iso(120),
        }
    )
    reload_clearing_non_auth_storage(page)

    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-year", timeout=10000)

    patch_idx = len(saved_parcel_patches)
    page.fill("#wb-year", "")
    page.click("#saveParcelCorrectionsBtn")
    wait_until(
        page,
        lambda: len(saved_parcel_patches) > patch_idx,
        "Unparceled Agenda clear flushed parcel sync without wiping campus year",
    )
    assert parcels_by_id["CAMPUS:MAIN"]["year_built"] == 1920

    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-unparceled-campus-iso']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-unparceled-campus-iso']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-yr", timeout=10000)
    assert page.locator("#we-yr").input_value() == "1920"


def test_single_lot_campus_agenda_newer_annex_preserves_older_campus_cloud_year(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Entering a newer annex year (1985) on a single-lot Agenda plat covering one member HCAD of
    CAMPUS:OAKDALE (1925) must preserve CAMPUS:OAKDALE's older 1925 standing year in cloud Parcels."""
    page = guarded_page

    def _seed_single_lot_campus(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["items"][0] = {**cyc["items"][0], "app": "2026-9501", "hcad": "0999999000001"}
        cyc["reviews"]["2026-9501"] = {
            "hcad": "0999999000001",
            "tier": "1",
            "tierConfirmed": True,
            "yearBuilt": "1949",
            "updated": past_utc_iso(60),
        }

    env = setup_smoke_monitoring_page(page, atlas_base_url, agenda_mutator=_seed_single_lot_campus)
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    parcels_by_id["CAMPUS:OAKDALE"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "CAMPUS:OAKDALE",
            "campus_group_id": "OAKDALE",
            "hcad_num": "0999999000001",
            "related_hcads": "0999999000001; 0999999000002",
            "primary_address": "7108 SAMPLE SMOKE ST",
            "year_built": 1925,
            "updated_at": past_utc_iso(120),
        }
    )
    reload_clearing_non_auth_storage(page)

    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    page.wait_for_selector("#staffOnlyStrategyCard[data-parcel-id='CAMPUS:OAKDALE']", timeout=10000)

    open_source_conflict_details(page)
    patch_idx = len(saved_parcel_patches)
    page.fill("#wb-year", "1985")
    page.click("#saveParcelCorrectionsBtn")
    wait_until(
        page,
        lambda: any(
            (p.get("patch") or p).get("parcel_id") == "CAMPUS:OAKDALE"
            for p in saved_parcel_patches[patch_idx:]
        ),
        "Single-lot newer annex sync flushed against CAMPUS:OAKDALE",
    )
    wait_until(
        page,
        lambda: "Synced parcel decision" in (page.locator("#savedNote").text_content() or ""),
        "Cloud RPC onSuccess completed after newer annex sync",
    )
    assert parcels_by_id["CAMPUS:OAKDALE"]["year_built"] == 1925
    assert page.locator("#wb-year").input_value() == "1985"


def test_single_lot_campus_demolished_agenda_stays_vacant_across_rpc_and_reload(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Publishing Vacant/Demolished on a single-lot Agenda plat (0999999000001) inside
    CAMPUS:ST_LUKE (0999999000001; 0999999000002, standing sibling 1925) must keep the
    single-lot plat Vacant/Demolished with pre1976 suppressed after cloud RPC completion (with
    strictly newer updated_at) and across full page reload, while preserving CAMPUS:ST_LUKE at 1925."""
    page = guarded_page

    def _seed_single_lot_campus(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["items"][0] = {**cyc["items"][0], "app": "2026-9501", "hcad": "0999999000001"}
        cyc["reviews"]["2026-9501"] = {
            "hcad": "0999999000001",
            "tier": "1",
            "tierConfirmed": True,
            "yearBuilt": "1949",
            "updated": past_utc_iso(60),
        }

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_single_lot_campus,
        curated_overrides={
            "0999999000002": {
                "hcad_num": "0999999000002",
                "year_built": 1925,
                "source_citation": "Historic sanctuary verified 1925",
            }
        },
        extra_seed_props=[
            {
                "id": "smoke-wl-st-luke-demo-rpc",
                "parcelId": "CAMPUS:ST_LUKE",
                "campusGroupId": "ST_LUKE",
                "propertyName": "Sample Historic Campus",
                "address": "7108 SAMPLE SMOKE ST",
                "hcadAccount": "0999999000001, 0999999000002",
                "tier": "1",
                "tierConfirmed": True,
                "trackerStatus": "Active / High Priority",
                "yearBuilt": "1925",
                "notes": "Main sanctuary",
                "checklist": [],
            },
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    parcels_by_id["CAMPUS:ST_LUKE"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "CAMPUS:ST_LUKE",
            "campus_group_id": "ST_LUKE",
            "hcad_num": "0999999000001",
            "related_hcads": "0999999000001; 0999999000002",
            "primary_address": "7108 SAMPLE SMOKE ST",
            "year_built": 1925,
            "updated_at": past_utc_iso(120),
        }
    )
    reload_clearing_non_auth_storage(page)

    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    page.wait_for_selector("#staffOnlyStrategyCard[data-parcel-id='CAMPUS:ST_LUKE']", timeout=10000)
    open_source_conflict_details(page)

    patch_idx = len(saved_parcel_patches)
    page.wait_for_selector("#wb-suppress-vacant", timeout=10000)
    page.check("#wb-suppress-vacant")
    page.fill("#wb-cite", "Outbuilding demolished; sibling sanctuary remains 1925")
    page.click("#publishApprovedOverrideBtn")
    wait_until(
        page,
        lambda: any(
            (p.get("patch") or p).get("parcel_id") == "CAMPUS:ST_LUKE"
            and "Vacant/Demolished" in str((p.get("patch") or p).get("atlas_writeback_summary") or "")
            for p in saved_parcel_patches[patch_idx:]
        ),
        "Single-lot Vacant publish completed RPC against CAMPUS:ST_LUKE",
    )
    wait_until(
        page,
        lambda: "Synced parcel decision" in (page.locator("#savedNote").text_content() or ""),
        "Cloud RPC onSuccess completed prepareAllCycles and role-cache sync",
    )
    assert parcels_by_id["CAMPUS:ST_LUKE"]["year_built"] == 1925
    assert page.locator("#wb-year").input_value() == ""
    assert "Pre-1976" not in page.locator("#list .row[data-occ='2026-10-15::2026-9501']").inner_text()

    # Persist the newly published Vacant/Demolished override on 0999999000001 alongside the
    # standing sibling 0999999000002 (1925) in both curated_overrides.json and localHcadMap
    # (buildings.geojson) before reloading, mirroring real post-publish Atlas state.
    page.unroute("**/public/data/curated_overrides.json*")
    page.route(
        "**/public/data/curated_overrides.json*",
        lambda route: route.fulfill(
            status=200,
            content_type="application/json; charset=utf-8",
            body=json.dumps(
                {
                    "overrides": {
                        "0999999000001": {
                            "hcad_num": "0999999000001",
                            "year_built": 0,
                            "is_demolished": True,
                            "suppress_only": True,
                        },
                        "0999999000002": {
                            "hcad_num": "0999999000002",
                            "year_built": 1925,
                            "source_citation": "Historic sanctuary verified 1925",
                        },
                    }
                }
            ).encode("utf-8"),
        ),
    )
    page.unroute("**/public/data/buildings.geojson*")
    page.route(
        "**/public/data/buildings.geojson*",
        lambda route: route.fulfill(
            status=200,
            content_type="application/json; charset=utf-8",
            body=json.dumps(
                {
                    "type": "FeatureCollection",
                    "features": [
                        {
                            "type": "Feature",
                            "properties": {
                                "hcad_num": "0999999000002",
                                "address": "1644 SAMPLE OAKDALE ST",
                                "year_built": 1925,
                            },
                            "geometry": {"type": "Point", "coordinates": [-95.38, 29.74]},
                        }
                    ],
                }
            ).encode("utf-8"),
        ),
    )

    reload_waiting_for_cloud_pull(page)
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-year", timeout=10000)
    wait_until(
        page,
        lambda: page.locator("#wb-year").input_value() == "",
        "Post-reload single-lot demolished plat stays Vacant/Demolished after lazy Atlas override hydration",
    )
    assert "Pre-1976" not in page.locator("#list .row[data-occ='2026-10-15::2026-9501']").inner_text()
    assert parcels_by_id["CAMPUS:ST_LUKE"]["year_built"] == 1925


def test_render_detail_single_lot_second_campus_member_stays_vacant(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Opening single-lot Agenda plat 2026-9502 on secondary member HCAD 0999999000002 (demolished)
    of CAMPUS:ST_LUKE (primary hcad_num=0999999000001 standing 1925) must target 0999999000002 in
    renderDetail() without smuggling 0999999000001 into siteDemo or writeback."""
    page = guarded_page

    def _seed_second_member(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["items"][1] = {
            **cyc["items"][1],
            "app": "2026-9502",
            "hcad": "0999999000002",
            "atlas": {
                **(cyc["items"][1].get("atlas") or {}),
                "hcad_num": "0999999000002",
                "primaryAddress": "1644 SAMPLE OAKDALE ST",
                "earliestYearBuilt": 1934,
            },
        }
        cyc["reviews"]["2026-9502"] = {
            "hcad": "0999999000002",
            "tier": "1",
            "tierConfirmed": True,
            "yearBuilt": "",
            "cloudYearCleared": True,
            "humanEditedFields": ["yearBuilt"],
            "updated": past_utc_iso(60),
        }

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_second_member,
        curated_overrides={
            "0999999000001": {
                "hcad_num": "0999999000001",
                "year_built": 1925,
                "source_citation": "Main campus sanctuary 1925",
            },
            "0999999000002": {
                "hcad_num": "0999999000002",
                "year_built": 0,
                "is_demolished": True,
                "suppress_only": True,
            },
        },
    )
    parcels_by_id = env["parcels_by_id"]
    parcels_by_id["CAMPUS:ST_LUKE"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "CAMPUS:ST_LUKE",
            "campus_group_id": "ST_LUKE",
            "hcad_num": "0999999000001",
            "related_hcads": "0999999000001; 0999999000002",
            "primary_address": "7108 SAMPLE SMOKE ST",
            "year_built": 1925,
            "updated_at": past_utc_iso(120),
        }
    )
    reload_clearing_non_auth_storage(page)

    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9502']").click()
    page.wait_for_selector("#wb-hcad-input", state="attached", timeout=10000)
    wait_until(
        page,
        lambda: page.evaluate("() => document.documentElement.dataset.atlasOverridesHydrated === '1'"),
        "Curated overrides hydrated for secondary campus member",
    )
    open_source_conflict_details(page)
    assert page.locator("#wb-hcad-input").input_value() == "0999999000002"
    assert page.locator("#wb-year").input_value() == ""
    assert "Pre-1976" not in page.locator("#list .row[data-occ='2026-10-15::2026-9502']").inner_text()


def test_pre_hcad_multihcad_assessment_click_promotes_all_hcads_without_detaching(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Clicking Significance on a multi-HCAD Agenda plat linked to a pre-HCAD UNPARCELED:*
    Watchlist card must promote all constituent HCADs onto linkedWp.hcadAccount so the dossier
    stays parcel-compatible without detaching or spawning duplicates on Confirm."""
    page = guarded_page

    def _seed_multihcad_agenda(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["items"][0] = {
            **cyc["items"][0],
            "app": "2026-9501",
            "hcad": "0999999000001, 0999999000002",
        }
        cyc["reviews"]["2026-9501"] = {
            "hcad": "0999999000001, 0999999000002",
            "tier": "1",
            "tierConfirmed": False,
            "yearBuilt": "1934",
            "updated": past_utc_iso(60),
        }

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_multihcad_agenda,
        extra_seed_props=[
            {
                "id": "plat-2026-9501",
                "parcelId": "UNPARCELED:APP_2026_9501",
                "parcelDetachedByHuman": False,
                "appNo": "2026-9501",
                "sourceCycleKey": "2026-10-15",
                "propertyName": "Pre-HCAD Multi-Lot Plat",
                "address": "7108 SAMPLE SMOKE ST",
                "hcadAccount": "",
                "tier": "1",
                "tierConfirmed": True,
                "trackerStatus": "Active / High Priority",
                "yearBuilt": "1934",
                "notes": "Pre-HCAD research",
                "checklist": [],
            },
        ],
    )
    saved_watch_dossiers = env["saved_watch_dossiers"]
    reload_clearing_non_auth_storage(page)

    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    page.wait_for_selector("[data-parcel-conf-sig='high']", timeout=10000)

    wl_idx = len(saved_watch_dossiers)
    page.locator("[data-parcel-conf-sig='high']").click()
    wait_until(
        page,
        lambda: any(
            d.get("id") == "plat-2026-9501"
            and "0999999000001" in str(d.get("hcadAccount") or "")
            and "0999999000002" in str(d.get("hcadAccount") or "")
            for d in saved_watch_dossiers[wl_idx:]
        ),
        "Pre-HCAD Watchlist card promoted with all constituent HCADs",
    )
    confirm_idx = len(saved_watch_dossiers)
    select_agenda_unified_decision(page, "act")
    page.click("#confirmAddWatchlistBtn")
    wait_until(
        page,
        lambda: any(
            d.get("id") == "plat-2026-9501" for d in saved_watch_dossiers[confirm_idx:]
        ),
        "Confirm updated plat-2026-9501 in place without spawning a duplicate",
    )
    assert not any(
        str(d.get("id") or "").startswith("plat-2026-9501-")
        for d in saved_watch_dossiers[wl_idx:]
    )


def test_pre_hcad_campus_member_assessment_click_promotes_hcad_and_keeps_sync(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Clicking Significance on a single-lot Agenda plat whose HCAD is indexed under CAMPUS:RICE
    and linked to a pre-HCAD UNPARCELED:* Watchlist card must promote both parcelId and hcadAccount
    to the single lot's 13-digit HCAD (never leaving a blank hcadAccount that breaks later sync)."""
    page = guarded_page

    def _seed_campus_member_plat(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["items"][0] = {
            **cyc["items"][0],
            "app": "2026-9501",
            "hcad": "0111111111111",
            "atlas": {
                **(cyc["items"][0].get("atlas") or {}),
                "hcad_num": "0111111111111",
                "primaryAddress": "7108 SAMPLE SMOKE ST",
            },
        }
        cyc["reviews"]["2026-9501"] = {
            "hcad": "0111111111111",
            "tier": "1",
            "tierConfirmed": False,
            "yearBuilt": "1949",
            "updated": past_utc_iso(60),
        }

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_campus_member_plat,
        extra_seed_props=[
            {
                "id": "plat-2026-9501",
                "parcelId": "UNPARCELED:APP_2026_9501",
                "campusGroupId": "",
                "parcelDetachedByHuman": False,
                "appNo": "2026-9501",
                "sourceCycleKey": "2026-10-15",
                "propertyName": "Pre-HCAD Campus Member Plat",
                "address": "7108 SAMPLE SMOKE ST",
                "hcadAccount": "",
                "tier": "1",
                "tierConfirmed": True,
                "trackerStatus": "Active / High Priority",
                "yearBuilt": "1949",
                "notes": "Pre-HCAD notes",
                "checklist": [],
            },
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_watch_dossiers = env["saved_watch_dossiers"]
    parcels_by_id["CAMPUS:RICE"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "CAMPUS:RICE",
            "campus_group_id": "RICE",
            "hcad_num": "0111111111111",
            "related_hcads": "0111111111111; 0222222222222",
            "primary_address": "100 RICE CAMPUS WAY",
            "year_built": 1920,
            "updated_at": env["next_server_iso"](),
        }
    )
    reload_clearing_non_auth_storage(page)

    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    page.wait_for_selector("[data-parcel-conf-sig='high']", timeout=10000)

    wl_idx = len(saved_watch_dossiers)
    page.locator("[data-parcel-conf-sig='high']").click()
    wait_until(
        page,
        lambda: any(
            d.get("id") == "plat-2026-9501"
            and d.get("parcelId") == "0111111111111"
            and d.get("hcadAccount") == "0111111111111"
            for d in saved_watch_dossiers[wl_idx:]
        ),
        "Pre-HCAD Watchlist card promoted both parcelId and hcadAccount to 0111111111111",
    )

    # Subsequent Agenda year edit still syncs onto the promoted single-lot Watchlist dossier
    open_source_conflict_details(page)
    yr_wl_idx = len(saved_watch_dossiers)
    page.fill("#wb-year", "1938")
    page.click("#saveParcelCorrectionsBtn")
    wait_until(
        page,
        lambda: any(
            d.get("id") == "plat-2026-9501" and d.get("yearBuilt") == "1938"
            for d in saved_watch_dossiers[yr_wl_idx:]
        ),
        "Subsequent Agenda year edit synced 1938 onto promoted single-lot Watchlist card",
    )
    assert parcels_by_id["CAMPUS:RICE"]["year_built"] == 1920


def test_campus_single_lot_agenda_edit_preserves_shared_address_and_watchlist_avoids_false_conflict(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Two CAMPUS:* isolation invariants:
    1) Editing a single-lot Agenda plat mapped onto CAMPUS:ST_LUKE preserves CAMPUS:ST_LUKE's
       established primary_address instead of overwriting it with the single-lot plat's address.
    2) Opening a non-campus single-lot Watchlist card indexed under CAMPUS:ST_LUKE evaluates
       source conflicts strictly against its own lot year (1934) rather than reporting a false
       conflict against CAMPUS:ST_LUKE's older sibling year (1920)."""
    page = guarded_page

    def _seed_campus_lot(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["items"][0] = {
            **cyc["items"][0],
            "app": "2026-9501",
            "hcad": "0111111111111",
            "atlas": {
                **(cyc["items"][0].get("atlas") or {}),
                "hcad_num": "0111111111111",
                "primaryAddress": "2100 EDLOE ST",
                "earliestYearBuilt": 1949,
            },
        }
        cyc["reviews"]["2026-9501"] = {
            "hcad": "0111111111111",
            "tier": "2",
            "tierConfirmed": True,
            "yearBuilt": "1949",
            "updated": past_utc_iso(60),
        }

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_campus_lot,
        extra_seed_props=[
            {
                "id": "smoke-wl-campus-no-false-conflict",
                "parcelId": "0999999000002",
                "campusGroupId": "",
                "propertyName": "Single Lot Indexed Under Campus",
                "address": "1644 SAMPLE OAKDALE ST",
                "hcadAccount": "0999999000002",
                "tier": "2",
                "tierConfirmed": True,
                "trackerStatus": "Monitoring",
                "yearBuilt": "1934",
                "notes": "",
                "checklist": [],
            },
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    parcels_by_id["CAMPUS:ST_LUKE"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "CAMPUS:ST_LUKE",
            "campus_group_id": "ST_LUKE",
            "hcad_num": "0111111111111",
            "related_hcads": "0111111111111; 0999999000002",
            "primary_address": "3471 WESTHEIMER RD",
            "year_built": 1920,
            "updated_at": env["next_server_iso"](),
        }
    )
    reload_clearing_non_auth_storage(page)

    # Part 1: Single-lot Agenda edit inside CAMPUS:ST_LUKE preserves shared primary_address
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    page.wait_for_selector("#parcelScreeningNotesInput", timeout=10000)

    patch_idx = len(saved_parcel_patches)
    page.fill("#parcelScreeningNotesInput", "Single-lot review note under shared campus")
    select_agenda_unified_decision(page, "record")
    page.click("#confirmUnifiedDecisionBtn")
    wait_until(
        page,
        lambda: any(
            (p.get("patch") or p).get("parcel_id") == "CAMPUS:ST_LUKE"
            and "Single-lot review note" in str((p.get("patch") or p).get("screening_notes") or "")
            for p in saved_parcel_patches[patch_idx:]
        ),
        "Single-lot Agenda note synced onto CAMPUS:ST_LUKE",
    )
    assert parcels_by_id["CAMPUS:ST_LUKE"]["primary_address"] == "3471 WESTHEIMER RD"

    # Part 2: Non-campus single-lot Watchlist card does not report false 1920 Year Built conflict
    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-campus-no-false-conflict']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-campus-no-false-conflict']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    assert "Source Disagreement" not in page.locator("#detail").inner_text()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-year", timeout=10000)
    assert page.locator("#wb-year").input_value() == "1934"
