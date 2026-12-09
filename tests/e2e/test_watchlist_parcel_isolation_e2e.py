"""Watchlist parcel-ID isolation, HCAD fetch/replacement/detachment, and override publish E2E regressions."""

from __future__ import annotations

import sys
from pathlib import Path
from typing import Any

E2E_DIR = Path(__file__).resolve().parent
if str(E2E_DIR) not in sys.path:
    sys.path.insert(0, str(E2E_DIR))

from _monitoring_e2e_fixtures import (  # noqa: E402
    open_source_conflict_details,
    past_utc_iso,
    pmm,
    reload_clearing_non_auth_storage,
    setup_smoke_monitoring_page,
    wait_for_parcel_year_patch,
    wait_until,
)


def test_watchlist_inline_year_clear_and_restore_syncs_cloud_parcel(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Verify Watchlist inline #saveEditWatchPropBtn clear -> Significance -> restore syncs
    strict year_built=0 and restored standing 1927 to cloud Parcels."""
    page = guarded_page
    env = setup_smoke_monitoring_page(page, atlas_base_url)
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]

    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-2']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-2']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-yr", timeout=5000)
    assert page.locator("#we-yr").input_value() == "1924"

    patch_idx = len(saved_parcel_patches)
    page.fill("#we-yr", "")
    page.click("#saveEditWatchPropBtn")
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        "0444444000004",
        0,
        "Watchlist #saveEditWatchPropBtn clearing #we-yr must sync year_built=0 to Parcels",
    )
    assert parcels_by_id["0444444000004"]["year_built"] == 0

    patch_idx = len(saved_parcel_patches)
    page.locator("[data-parcel-conf-sig='high']").click()
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        "0444444000004",
        0,
        "Watchlist-mode Significance edit after clearing #we-yr must preserve year_built=0",
    )

    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-yr", timeout=5000)
    assert page.locator("#we-yr").input_value() == ""
    patch_idx = len(saved_parcel_patches)
    page.fill("#we-yr", "1927")
    page.click("#saveEditWatchPropBtn")
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        "0444444000004",
        1927,
        "Watchlist #saveEditWatchPropBtn restoring #we-yr=1927 must sync year_built=1927 to Parcels",
    )
    assert parcels_by_id["0444444000004"]["year_built"] == 1927


def test_watchlist_stale_year_significance_and_unrelated_edit_preserve_cloud_zero(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Verify Watchlist card with humanEdited=true + stale yearBuilt=1936 while cloud Parcels has
    year_built=0 preserves cloud 0 across both Significance clicks and unrelated #saveEditWatchPropBtn edits."""
    page = guarded_page
    env = setup_smoke_monitoring_page(page, atlas_base_url)
    parcels_by_id = env["parcels_by_id"]
    watchlist_by_id = env["watchlist_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    saved_watch_dossiers = env["saved_watch_dossiers"]

    watchlist_by_id["smoke-wl-3"]["humanEdited"] = True
    parcels_by_id["0555555000005"] = pmm.normalize_parcel_record(
        {**parcels_by_id["0555555000005"], "year_built": 0}
    )
    reload_clearing_non_auth_storage(page)
    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-3']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-3']").click()
    page.wait_for_selector("#staffOnlyStrategyCard[data-parcel-id='0555555000005']", timeout=10000)

    patch_idx = len(saved_parcel_patches)
    page.locator("[data-parcel-conf-sig='not_significant']").click()
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        "0555555000005",
        0,
        "Watchlist Significance click on humanEdited=true card with stale 1936 must preserve cloud year_built=0",
    )
    assert parcels_by_id["0555555000005"]["year_built"] == 0

    wl_save_idx = len(saved_watch_dossiers)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-arch", timeout=5000)
    page.fill("#we-arch", "Architect Three Revised")
    page.click("#saveEditWatchPropBtn")
    wait_until(
        page,
        lambda: len(saved_watch_dossiers) > wl_save_idx
        and any(d.get("architect") == "Architect Three Revised" for d in saved_watch_dossiers[wl_save_idx:]),
        "Watchlist unrelated architect save completed",
    )
    assert parcels_by_id["0555555000005"]["year_built"] == 0


def test_watchlist_stale_cleared_flag_significance_preserves_cloud_standing_year(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Verify Watchlist card with stale yearClearedByHuman=true while cloud Parcels holds standing
    1928 preserves cloud 1928 on Watchlist Significance clicks instead of clobbering back to 0."""
    page = guarded_page
    env = setup_smoke_monitoring_page(page, atlas_base_url)
    parcels_by_id = env["parcels_by_id"]
    watchlist_by_id = env["watchlist_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]

    watchlist_by_id["smoke-wl-2"]["yearBuilt"] = ""
    watchlist_by_id["smoke-wl-2"]["yearClearedByHuman"] = True
    parcels_by_id["0444444000004"] = pmm.normalize_parcel_record(
        {**parcels_by_id["0444444000004"], "year_built": 1928}
    )
    reload_clearing_non_auth_storage(page)
    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-2']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-2']").click()
    page.wait_for_selector("#staffOnlyStrategyCard[data-parcel-id='0444444000004']", timeout=10000)

    patch_idx = len(saved_parcel_patches)
    page.locator("[data-parcel-conf-sig='moderate']").click()
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        "0444444000004",
        1928,
        "Watchlist Significance click on stale yearClearedByHuman card must preserve cloud standing 1928",
    )
    assert parcels_by_id["0444444000004"]["year_built"] == 1928


def test_watchlist_tier_only_save_without_cloud_parcel_row_preserves_watchlist_year(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Saving a Watchlist tier-only change when no cloud Parcels row exists yet must sync
    the Watchlist dossier's yearBuilt (not a stale conflicting Agenda review year)."""
    page = guarded_page
    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        extra_seed_props=[
            {
                "id": "smoke-wl-no-parcel-row",
                "parcelId": "0999999000001",
                "appNo": "2026-9501",
                "propertyName": "Sample Smoke Villas",
                "address": "7108 SAMPLE SMOKE ST",
                "hcadAccount": "0999999000001",
                "tier": "2",
                "tierConfirmed": True,
                "trackerStatus": "Monitoring",
                "yearBuilt": 1924,
                "notes": "Verified 1924 structure",
                "checklist": [],
            }
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    # Simulate no pre-existing cloud Parcels row for 0999999000001 (while static Agenda review still says 1949)
    parcels_by_id.pop("0999999000001", None)
    reload_clearing_non_auth_storage(page)

    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-no-parcel-row']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-no-parcel-row']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-tier", timeout=10000)
    assert page.locator("#we-yr").input_value() == "1924"
    patch_idx = len(saved_parcel_patches)
    page.select_option("#we-tier", "1")
    page.click("#saveEditWatchPropBtn")
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        "0999999000001",
        1924,
        "Watchlist tier-only save without pre-existing cloud parcel row preserved Watchlist year 1924 over stale Agenda 1949",
    )
    assert parcels_by_id["0999999000001"]["year_built"] == 1924


def test_watchlist_tier_only_save_blank_year_without_cloud_row_preserves_agenda_year(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Saving a Watchlist tier-only change when the Watchlist dossier has a blank untouched
    #we-yr and no pre-existing cloud Parcels row must preserve the linked Agenda review's
    existing year instead of overwriting it with ''."""
    page = guarded_page

    def _seed_agenda_1925(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["reviews"]["2026-9501"] = {
            **cyc["reviews"].get("2026-9501", {}),
            "yearBuilt": "1925",
            "tier": "2",
        }

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_agenda_1925,
        extra_seed_props=[
            {
                "id": "smoke-wl-blank-no-cloud-row",
                "parcelId": "0999999000001",
                "appNo": "2026-9501",
                "propertyName": "Sample Smoke Villas",
                "address": "7108 SAMPLE SMOKE ST",
                "hcadAccount": "0999999000001",
                "tier": "2",
                "tierConfirmed": True,
                "trackerStatus": "Monitoring",
                "yearBuilt": "",
                "yearClearedByHuman": False,
                "notes": "Blank Watchlist year awaiting verification",
                "checklist": [],
            }
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    parcels_by_id.pop("0999999000001", None)
    reload_clearing_non_auth_storage(page)

    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-blank-no-cloud-row']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-blank-no-cloud-row']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-tier", timeout=10000)
    assert page.locator("#we-yr").input_value() == ""
    patch_idx = len(saved_parcel_patches)
    page.select_option("#we-tier", "1")
    page.click("#saveEditWatchPropBtn")
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        "0999999000001",
        1925,
        "Untouched blank Watchlist tier save without cloud row preserved Agenda review year 1925",
    )
    assert parcels_by_id["0999999000001"]["year_built"] == 1925


def test_watchlist_tier_only_save_distinct_parcel_preserves_linked_agenda_cloud_year(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Saving a Watchlist tier-only change on a single-HCAD dossier (parcelId 0999999000099,
    yearBuilt 1940) matched to a 2-HCAD assemblage Agenda filing belonging to a distinct campus
    parcelId (CAMPUS:OAKDALE, cloud year_built=0) must preserve CAMPUS:OAKDALE's authoritative
    cleared year 0 instead of overwriting it with 1940."""
    page = guarded_page

    def _set_9502_assemblage_hcads(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        item = next(i for i in cyc["items"] if i["app"] == "2026-9502")
        item["hcad"] = "0999999000002, 0999999000099"
        item["atlas"]["hcad_num"] = "0999999000002"

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_set_9502_assemblage_hcads,
        extra_seed_props=[
            {
                "id": "smoke-wl-distinct-parcel-tier-save",
                "parcelId": "0999999000099",
                "appNo": "",
                "propertyName": "Sample Oakdale Single Parcel Dossier",
                "address": "1644 SAMPLE OAKDALE ST",
                "hcadAccount": "0999999000099",
                "tier": "2",
                "tierConfirmed": True,
                "trackerStatus": "Monitoring",
                "yearBuilt": 1940,
                "notes": "Single-parcel dossier sharing HCAD 0999999000099 with CAMPUS:OAKDALE plat",
                "checklist": [],
            },
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    parcels_by_id.pop("0999999000099", None)
    parcels_by_id["CAMPUS:OAKDALE"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "CAMPUS:OAKDALE",
            "campus_group_id": "OAKDALE",
            "hcad_num": "0999999000002",
            "related_hcads": "0999999000002",
            "primary_address": "1644 SAMPLE OAKDALE ST",
            "year_built": 0,
            "updated_at": env["next_server_iso"](),
        }
    )
    reload_clearing_non_auth_storage(page)

    page.click("#modeWatchlistBtn")
    page.wait_for_selector(
        "#list .row[data-watch-id='smoke-wl-distinct-parcel-tier-save']",
        timeout=10000,
    )
    page.locator("#list .row[data-watch-id='smoke-wl-distinct-parcel-tier-save']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-tier", timeout=10000)
    assert page.locator("#we-yr").input_value() == "1940"
    patch_idx = len(saved_parcel_patches)
    page.select_option("#we-tier", "1")
    page.click("#saveEditWatchPropBtn")
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        "CAMPUS:OAKDALE",
        0,
        "Watchlist tier-only save preserved distinct linked Agenda parcel CAMPUS:OAKDALE cloud year_built=0",
    )
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        "0999999000099",
        1940,
        "Watchlist dossier synced its own parcelId 0999999000099 with year_built=1940",
    )
    assert parcels_by_id["CAMPUS:OAKDALE"]["year_built"] == 0
    assert parcels_by_id["0999999000099"]["year_built"] == 1940


def test_watchlist_non_year_edits_preserve_authoritative_cloud_unset_year(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Watchlist Significance clicks and untouched-year tier-only saves must preserve an existing
    authoritative cloud Parcels.year_built == '' (unset) instead of falling through to stale
    Watchlist yearBuilt (1925) or yearClearedByHuman and clobbering a linked Agenda '1920s' review."""
    page = guarded_page

    def _seed_decade_agenda(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["reviews"]["2026-9501"] = {
            **cyc["reviews"].get("2026-9501", {}),
            "yearBuilt": "1920s",
            "tier": "2",
        }

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_decade_agenda,
        extra_seed_props=[
            {
                "id": "smoke-wl-cloud-unset-stale-yr",
                "parcelId": "0999999000001",
                "appNo": "2026-9501",
                "propertyName": "Sample Smoke Unset Cloud Year",
                "address": "7108 SAMPLE SMOKE ST",
                "hcadAccount": "0999999000001",
                "tier": "2",
                "tierConfirmed": True,
                "trackerStatus": "Monitoring",
                "yearBuilt": 1925,
                "notes": "Stale Watchlist year against authoritative cloud unset",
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
            "primary_address": "7108 SAMPLE SMOKE ST",
            "year_built": "",
            "review_status": "assessed",
            "significance_level": "moderate",
            "advocacy_status": "monitoring",
            "threat_stage": 2,
            "updated_at": env["next_server_iso"](),
        }
    )
    reload_clearing_non_auth_storage(page)

    # Path A: Watchlist Significance click preserves cloud year_built == "" (not stale 1925)
    page.click("#modeWatchlistBtn")
    page.wait_for_selector(
        "#list .row[data-watch-id='smoke-wl-cloud-unset-stale-yr']",
        timeout=10000,
    )
    page.locator("#list .row[data-watch-id='smoke-wl-cloud-unset-stale-yr']").click()
    page.wait_for_selector("[data-parcel-conf-sig='high']", timeout=10000)
    patch_idx = len(saved_parcel_patches)
    page.locator("[data-parcel-conf-sig='high']").click()
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        "0999999000001",
        "",
        "Watchlist Significance click preserved authoritative cloud year_built='' over stale 1925",
    )
    assert parcels_by_id["0999999000001"]["year_built"] == ""

    # Path B: Watchlist Edit tier-only save without touching #we-yr also preserves cloud year_built == ""
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-tier", timeout=10000)
    assert page.locator("#we-yr").input_value() == "1925"
    tier_patch_idx = len(saved_parcel_patches)
    page.select_option("#we-tier", "1")
    page.click("#saveEditWatchPropBtn")
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        tier_patch_idx,
        "0999999000001",
        "",
        "Watchlist untouched-year tier save preserved authoritative cloud year_built='' over stale 1925",
    )
    assert parcels_by_id["0999999000001"]["year_built"] == ""

    # Linked Agenda cycle review still holds "1920s" untouched
    page.click("#modeAgendaBtn")
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-year", timeout=10000)
    assert page.locator("#wb-year").input_value() == "1920s"


def test_fetch_watch_hcad_btn_suppresses_autofill_for_cloud_cleared_unparceled_card(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Clicking #fetchWatchHcadBtn on an UNPARCELED:* dossier targeting a cloud-cleared parcel
    (year_built=0) must suppress the stale HCAD roll year 1949 and promote parcelId cleanly on save."""
    page = guarded_page
    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        extra_seed_props=[
            {
                "id": "smoke-wl-unparceled-fetch",
                "parcelId": "UNPARCELED:ADDR_1200_MAIN_ST",
                "propertyName": "Unparceled Fetch Target",
                "address": "",
                "hcadAccount": "",
                "ownerOfRecord": "",
                "tier": "2",
                "tierConfirmed": True,
                "trackerStatus": "Monitoring",
                "yearBuilt": "",
                "yearClearedByHuman": False,
                "notes": "",
                "checklist": [],
            },
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_watch_dossiers = env["saved_watch_dossiers"]
    parcels_by_id["0999999000001"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "0999999000001",
            "hcad_num": "0999999000001",
            "primary_address": "7108 SAMPLE SMOKE ST",
            "year_built": 0,
            "updated_at": env["next_server_iso"](),
        }
    )
    reload_clearing_non_auth_storage(page)

    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-unparceled-fetch']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-unparceled-fetch']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-hcad", timeout=10000)
    page.fill("#we-owner", "")
    page.fill("#we-hcad", "0999999000001")
    page.click("#fetchWatchHcadBtn")
    wait_until(
        page,
        lambda: page.locator("#we-owner").input_value() == "SAMPLE OWNER LLC",
        "HCAD lookup populated owner metadata for cloud-cleared 0999999000001",
    )
    assert page.locator("#we-yr").input_value() == ""
    wl_idx = len(saved_watch_dossiers)
    page.click("#saveEditWatchPropBtn")
    wait_until(
        page,
        lambda: any(
            d.get("id") == "smoke-wl-unparceled-fetch" and d.get("parcelId") == "0999999000001"
            for d in saved_watch_dossiers[wl_idx:]
        ),
        "UNPARCELED:* dossier promoted parcelId to 0999999000001 on save",
    )
    assert parcels_by_id["0999999000001"]["year_built"] == 0


def test_fetch_watch_hcad_btn_uses_cloud_standing_year_when_replacing_cleared_hcad(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Clicking #fetchWatchHcadBtn while replacing a prior 13-digit HCAD must suppress cloud-cleared
    parcels and prefer an authoritative standing cloud year (1922) over stale yearClearedByHuman and
    raw HCAD roll year (1934)."""
    page = guarded_page
    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        extra_seed_props=[
            {
                "id": "smoke-wl-replaced-hcad-fetch",
                "parcelId": "0111111111111",
                "propertyName": "Replaced HCAD Fetch Target",
                "address": "",
                "hcadAccount": "0111111111111",
                "ownerOfRecord": "",
                "tier": "2",
                "tierConfirmed": True,
                "trackerStatus": "Monitoring",
                "yearBuilt": "",
                "yearClearedByHuman": True,
                "notes": "",
                "checklist": [],
            },
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    saved_watch_dossiers = env["saved_watch_dossiers"]
    parcels_by_id["0999999000001"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "0999999000001",
            "hcad_num": "0999999000001",
            "primary_address": "7108 SAMPLE SMOKE ST",
            "year_built": 0,
            "updated_at": env["next_server_iso"](),
        }
    )
    parcels_by_id["0999999000002"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "0999999000002",
            "hcad_num": "0999999000002",
            "primary_address": "1644 SAMPLE OAKDALE ST",
            "year_built": 1922,
            "updated_at": env["next_server_iso"](),
        }
    )
    reload_clearing_non_auth_storage(page)

    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-replaced-hcad-fetch']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-replaced-hcad-fetch']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-hcad", timeout=10000)
    page.fill("#we-owner", "")
    page.fill("#we-hcad", "0999999000001")
    page.click("#fetchWatchHcadBtn")
    wait_until(
        page,
        lambda: page.locator("#we-owner").input_value() == "SAMPLE OWNER LLC",
        "HCAD lookup populated owner metadata for cloud-cleared 0999999000001",
    )
    assert page.locator("#we-yr").input_value() == ""

    page.fill("#we-owner", "")
    page.fill("#we-hcad", "0999999000002")
    page.click("#fetchWatchHcadBtn")
    wait_until(
        page,
        lambda: page.locator("#we-owner").input_value() == "SAMPLE OAKDALE LLC",
        "HCAD lookup populated owner metadata for standing cloud parcel 0999999000002",
    )
    assert page.locator("#we-yr").input_value() == "1922"
    patch_idx = len(saved_parcel_patches)
    wl_idx = len(saved_watch_dossiers)
    page.click("#saveEditWatchPropBtn")
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        "0999999000002",
        1922,
        "Watchlist save wrote verified cloud year_built=1922 to 0999999000002",
    )
    wait_until(
        page,
        lambda: any(
            d.get("id") == "smoke-wl-replaced-hcad-fetch" and d.get("parcelId") == "0999999000002"
            for d in saved_watch_dossiers[wl_idx:]
        ),
        "Replaced-HCAD dossier updated parcelId to 0999999000002 on save",
    )
    assert parcels_by_id["0999999000002"]["year_built"] == 1922
    assert parcels_by_id["0111111111111"]["year_built"] == ""


def test_replacing_hcad_on_agenda_linked_watchlist_updates_agenda_and_preserves_old_parcel(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Replacing a 13-digit HCAD with a new uncached HCAD on a Watchlist dossier linked to an
    Agenda review must update the linked Agenda review's hcad + yearBuilt and sync year_built
    strictly to the newly entered parcel ID without mutating the old replaced parcel in cloud."""
    page = guarded_page

    def _seed_linked_agenda(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["items"][0] = {
            **cyc["items"][0],
            "app": "2026-9501",
            "hcad": "0111111111111",
        }
        cyc["reviews"]["2026-9501"] = {
            "tier": "1",
            "tierConfirmed": True,
            "hcad": "0111111111111",
            "yearBuilt": "1949",
            "updated": past_utc_iso(60),
        }

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_linked_agenda,
        extra_seed_props=[
            {
                "id": "smoke-wl-agenda-hcad-replace",
                "parcelId": "0111111111111",
                "appNo": "2026-9501",
                "sourceCycleKey": "2026-10-15",
                "propertyName": "Agenda Linked HCAD Replace",
                "address": "7108 SAMPLE SMOKE ST",
                "hcadAccount": "0111111111111",
                "tier": "1",
                "tierConfirmed": True,
                "trackerStatus": "Active / High Priority",
                "yearBuilt": "1949",
                "notes": "",
                "checklist": [],
            }
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    # Ensure replacement HCAD 0999999000002 is NOT yet cached in cloud Parcels
    parcels_by_id.pop("0999999000002", None)
    assert parcels_by_id["0111111111111"]["year_built"] == 1949
    reload_clearing_non_auth_storage(page)

    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-agenda-hcad-replace']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-agenda-hcad-replace']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-hcad", timeout=10000)
    patch_idx = len(saved_parcel_patches)
    page.fill("#we-hcad", "0999999000002")
    page.fill("#we-yr", "1934")
    page.click("#saveEditWatchPropBtn")
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        "0999999000002",
        1934,
        "Uncached replacement HCAD 0999999000002 received year_built=1934",
    )
    # Old replaced parcel 0111111111111 must remain completely untouched at 1949, and the new
    # cloud parcel must not inherit stale static it.hcad (0111111111111) in related_hcads.
    assert parcels_by_id["0111111111111"]["year_built"] == 1949
    assert parcels_by_id["0999999000002"]["hcad_num"] == "0999999000002"
    assert parcels_by_id["0999999000002"]["related_hcads"] == "0999999000002"
    assert not any(
        (p.get("patch") or p).get("parcel_id") == "0111111111111"
        and (p.get("patch") or p).get("year_built") == 1934
        for p in saved_parcel_patches[patch_idx:]
    )

    # Linked Agenda review 2026-9501 propagated both the new HCAD and 1934
    page.click("#modeAgendaBtn")
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-hcad-input", timeout=10000)
    assert page.locator("#wb-hcad-input").input_value() == "0999999000002"
    assert page.locator("#wb-year").input_value() == "1934"


def test_clearing_or_invalidating_watch_hcad_detaches_parcel_id_from_removed_hcad(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Clearing #we-hcad to blank or invalid text ('TBD') on a synced 13-digit Watchlist dossier
    must detach p.parcelId to UNPARCELED:* instead of re-binding the removed 13-digit parcel via
    campusParcelIndex.byNormalizedAddress, leaving the removed parcel untouched in cloud."""
    page = guarded_page
    env = setup_smoke_monitoring_page(page, atlas_base_url)
    parcels_by_id = env["parcels_by_id"]
    saved_watch_dossiers = env["saved_watch_dossiers"]
    saved_parcel_patches = env["saved_parcel_patches"]
    assert parcels_by_id["0444444000004"]["year_built"] == 1924
    assert parcels_by_id["0555555000005"]["year_built"] == 1936

    page.click("#modeWatchlistBtn")

    # Case A: Clearing #we-hcad to "" detaches smoke-wl-2 (0444444000004) to UNPARCELED:*
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-2']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-2']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-hcad", timeout=10000)
    wl_idx = len(saved_watch_dossiers)
    patch_idx = len(saved_parcel_patches)
    page.fill("#we-hcad", "")
    page.fill("#we-yr", "1929")
    page.click("#saveEditWatchPropBtn")
    wait_until(
        page,
        lambda: any(
            d.get("id") == "smoke-wl-2" and str(d.get("parcelId") or "").startswith("UNPARCELED:")
            for d in saved_watch_dossiers[wl_idx:]
        ),
        "Clearing #we-hcad detached smoke-wl-2 to UNPARCELED:*",
    )
    wait_until(
        page,
        lambda: any(
            str((p.get("patch") or p).get("parcel_id") or "").startswith("UNPARCELED:")
            and (p.get("patch") or p).get("year_built") == 1929
            for p in saved_parcel_patches[patch_idx:]
        ),
        "Year edit synced onto detached UNPARCELED:* parcel",
    )
    assert parcels_by_id["0444444000004"]["year_built"] == 1924

    # Case B: Entering invalid non-13-digit text ('TBD') detaches smoke-wl-3 (0555555000005) to UNPARCELED:*
    page.locator("#list .row[data-watch-id='smoke-wl-3']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-hcad", timeout=10000)
    wl_idx_b = len(saved_watch_dossiers)
    patch_idx_b = len(saved_parcel_patches)
    page.fill("#we-hcad", "TBD")
    page.fill("#we-yr", "1941")
    page.click("#saveEditWatchPropBtn")
    wait_until(
        page,
        lambda: any(
            d.get("id") == "smoke-wl-3" and str(d.get("parcelId") or "").startswith("UNPARCELED:")
            for d in saved_watch_dossiers[wl_idx_b:]
        ),
        "Invalid HCAD text detached smoke-wl-3 to UNPARCELED:*",
    )
    wait_until(
        page,
        lambda: any(
            str((p.get("patch") or p).get("parcel_id") or "").startswith("UNPARCELED:")
            and (p.get("patch") or p).get("year_built") == 1941
            for p in saved_parcel_patches[patch_idx_b:]
        ),
        "Year edit synced onto detached UNPARCELED:* parcel for invalid HCAD text",
    )
    assert parcels_by_id["0555555000005"]["year_built"] == 1936


def test_detaching_hcad_on_agenda_linked_watchlist_isolates_unparceled_row_from_agenda_hcad(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Clearing #we-hcad on an Agenda-linked Watchlist dossier must mint a clean UNPARCELED:*
    cloud parcel with hcad_num=='' without overwriting the linked Agenda review's parcelId or
    attaching the Agenda item's 13-digit HCAD onto the synthetic UNPARCELED:* row."""
    page = guarded_page

    def _seed_linked(agenda_data: dict[str, Any]) -> None:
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
        agenda_mutator=_seed_linked,
        extra_seed_props=[
            {
                "id": "smoke-wl-linked-detach",
                "parcelId": "0111111111111",
                "appNo": "2026-9501",
                "sourceCycleKey": "2026-10-15",
                "propertyName": "Linked Detach Target",
                "address": "7108 SAMPLE SMOKE ST",
                "hcadAccount": "0111111111111",
                "tier": "1",
                "tierConfirmed": True,
                "trackerStatus": "Active / High Priority",
                "yearBuilt": "1949",
                "notes": "",
                "checklist": [],
            }
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    saved_watch_dossiers = env["saved_watch_dossiers"]
    reload_clearing_non_auth_storage(page)

    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-linked-detach']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-linked-detach']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-hcad", timeout=10000)
    wl_idx = len(saved_watch_dossiers)
    patch_idx = len(saved_parcel_patches)
    page.fill("#we-hcad", "")
    page.fill("#we-yr", "1929")
    page.click("#saveEditWatchPropBtn")
    wait_until(
        page,
        lambda: any(
            d.get("id") == "smoke-wl-linked-detach" and str(d.get("parcelId") or "").startswith("UNPARCELED:")
            for d in saved_watch_dossiers[wl_idx:]
        ),
        "Linked Watchlist dossier detached to UNPARCELED:*",
    )
    wait_until(
        page,
        lambda: any(
            str((p.get("patch") or p).get("parcel_id") or "").startswith("UNPARCELED:")
            and (p.get("patch") or p).get("year_built") == 1929
            for p in saved_parcel_patches[patch_idx:]
        ),
        "Detached UNPARCELED:* parcel received year_built=1929",
    )
    unparceled_rows = [
        rec for pid, rec in parcels_by_id.items() if pid.startswith("UNPARCELED:")
    ]
    assert unparceled_rows, "Expected detached UNPARCELED:* parcel row in cloud"
    assert all(rec.get("hcad_num", "") == "" for rec in unparceled_rows), (
        f"UNPARCELED:* cloud row was polluted with an HCAD: {unparceled_rows}"
    )
    assert parcels_by_id["0111111111111"]["year_built"] == 1949

    # Linked Agenda item stays on 0111111111111 with its original 1949 year
    page.click("#modeAgendaBtn")
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-hcad-input", timeout=10000)
    assert page.locator("#wb-hcad-input").input_value() == "0111111111111"
    assert page.locator("#wb-year").input_value() == "1949"
    assert page.locator("#staffOnlyStrategyCard").get_attribute("data-parcel-id") == "0111111111111"


def test_watchlist_year_edit_preserves_distinct_linked_agenda_parcel_year(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Editing #we-yr on a Watchlist property (parcel 0999999000088) matched to a distinct
    Agenda parcel (CAMPUS:OAKDALE with cloud year_built=0) must write the edited year only to
    0999999000088 without mutating CAMPUS:OAKDALE's review year or cloud Parcels.year_built."""
    page = guarded_page

    def _seed_campus_agenda(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["reviews"]["2026-9502"] = {
            "parcelId": "CAMPUS:OAKDALE",
            "tier": "1",
            "tierConfirmed": True,
            "hcad": "0999999000002",
            "yearBuilt": "",
            "cloudYearCleared": True,
            "updated": past_utc_iso(60),
        }

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_campus_agenda,
        extra_seed_props=[
            {
                "id": "smoke-wl-distinct-year-edit",
                "parcelId": "0999999000088",
                "appNo": "2026-9502",
                "sourceCycleKey": "2026-10-15",
                "propertyName": "Distinct Year Edit Watchlist",
                "address": "1644 SAMPLE OAKDALE ST",
                "hcadAccount": "0999999000088",
                "tier": "1",
                "tierConfirmed": True,
                "trackerStatus": "Active / High Priority",
                "yearBuilt": "1925",
                "notes": "",
                "checklist": [],
            }
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    parcels_by_id["CAMPUS:OAKDALE"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "CAMPUS:OAKDALE",
            "hcad_num": "0999999000002",
            "related_hcads": "0999999000002",
            "primary_address": "1644 SAMPLE OAKDALE ST",
            "year_built": 0,
            "updated_at": env["next_server_iso"](),
        }
    )
    reload_clearing_non_auth_storage(page)

    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-distinct-year-edit']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-distinct-year-edit']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-yr", timeout=10000)
    patch_idx = len(saved_parcel_patches)
    page.fill("#we-yr", "1940")
    page.click("#saveEditWatchPropBtn")
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        "0999999000088",
        1940,
        "Watchlist #we-yr edit wrote 1940 to its own parcel 0999999000088",
    )
    assert parcels_by_id["0999999000088"]["year_built"] == 1940
    assert parcels_by_id["CAMPUS:OAKDALE"]["year_built"] == 0

    page.click("#modeAgendaBtn")
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9502']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-year", timeout=10000)
    assert page.locator("#wb-year").input_value() == ""


def test_replacing_hcad_on_lost_agenda_linked_watchlist_updates_review_without_stale_static_hcad(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Replacing HCAD + year on a Watchlist dossier whose trackerStatus is 'Lost' (so tier sync
    is skipped while year sync runs) must still update the linked Agenda review's parcelId and
    hcad and write clean hcad_num/related_hcads onto the new cloud parcel without stale static it.hcad."""
    page = guarded_page

    def _seed_linked_agenda(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["items"][0] = {
            **cyc["items"][0],
            "app": "2026-9501",
            "hcad": "0111111111111",
        }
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
        agenda_mutator=_seed_linked_agenda,
        extra_seed_props=[
            {
                "id": "smoke-wl-lost-hcad-replace",
                "parcelId": "0111111111111",
                "appNo": "2026-9501",
                "sourceCycleKey": "2026-10-15",
                "propertyName": "Lost Agenda Linked HCAD Replace",
                "address": "7108 SAMPLE SMOKE ST",
                "hcadAccount": "0111111111111",
                "tier": "1",
                "tierConfirmed": True,
                "trackerStatus": "Lost",
                "yearBuilt": "1949",
                "notes": "",
                "checklist": [],
            }
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    parcels_by_id.pop("0999999000002", None)
    assert parcels_by_id["0111111111111"]["year_built"] == 1949
    reload_clearing_non_auth_storage(page)

    page.click("#modeWatchlistBtn")
    page.select_option("#wlStatusFilter", "ALL")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-lost-hcad-replace']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-lost-hcad-replace']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-hcad", timeout=10000)
    patch_idx = len(saved_parcel_patches)
    page.fill("#we-hcad", "0999999000002")
    page.fill("#we-yr", "1934")
    page.click("#saveEditWatchPropBtn")
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        "0999999000002",
        1934,
        "Lost Watchlist HCAD replacement synced year_built=1934 to 0999999000002",
    )
    assert parcels_by_id["0999999000002"]["hcad_num"] == "0999999000002"
    assert parcels_by_id["0999999000002"]["related_hcads"] == "0999999000002"
    assert parcels_by_id["0111111111111"]["year_built"] == 1949

    page.click("#modeAgendaBtn")
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-hcad-input", timeout=10000)
    assert page.locator("#wb-hcad-input").input_value() == "0999999000002"
    assert page.locator("#wb-year").input_value() == "1934"


def test_watchlist_override_publish_preserves_distinct_linked_agenda_parcel_year(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Publishing an Approved_Edits override from Watchlist mode on parcel 0999999000088 must not
    overwrite a distinct linked Agenda parcel (CAMPUS:OAKDALE) review or cloud year_built."""
    page = guarded_page

    def _seed_campus_agenda(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["reviews"]["2026-9502"] = {
            "parcelId": "CAMPUS:OAKDALE",
            "tier": "1",
            "tierConfirmed": True,
            "hcad": "0999999000002",
            "yearBuilt": "",
            "cloudYearCleared": True,
            "updated": past_utc_iso(60),
        }

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_campus_agenda,
        extra_seed_props=[
            {
                "id": "smoke-wl-distinct-override-pub",
                "parcelId": "0999999000088",
                "appNo": "2026-9502",
                "sourceCycleKey": "2026-10-15",
                "propertyName": "Distinct Override Publish Watchlist",
                "address": "1644 SAMPLE OAKDALE ST",
                "hcadAccount": "0999999000088",
                "tier": "1",
                "tierConfirmed": True,
                "trackerStatus": "Active / High Priority",
                "yearBuilt": "1925",
                "notes": "",
                "checklist": [],
            }
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    parcels_by_id["CAMPUS:OAKDALE"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "CAMPUS:OAKDALE",
            "hcad_num": "0999999000002",
            "related_hcads": "0999999000002",
            "primary_address": "1644 SAMPLE OAKDALE ST",
            "year_built": 0,
            "updated_at": env["next_server_iso"](),
        }
    )
    parcels_by_id["0999999000088"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "0999999000088",
            "hcad_num": "0999999000088",
            "related_hcads": "0999999000088",
            "primary_address": "1644 SAMPLE OAKDALE ST",
            "hcad_year_built": 1940,
            "year_built": 1925,
            "updated_at": env["next_server_iso"](),
        }
    )
    reload_clearing_non_auth_storage(page)

    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-distinct-override-pub']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-distinct-override-pub']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-year", timeout=10000)
    patch_idx = len(saved_parcel_patches)
    page.fill("#wb-year", "1921")
    page.fill("#wb-cite", "Distinct parcel Sanborn verification")
    page.click("#publishApprovedOverrideBtn")
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        "0999999000088",
        1921,
        "Watchlist override publish wrote 1921 to 0999999000088",
    )
    assert parcels_by_id["0999999000088"]["year_built"] == 1921
    assert parcels_by_id["CAMPUS:OAKDALE"]["year_built"] == 0

    page.click("#modeAgendaBtn")
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9502']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-year", timeout=10000)
    assert page.locator("#wb-year").input_value() == ""


def test_fetch_watch_hcad_btn_autofills_standing_year_when_replacing_locally_cleared_hcad(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Replacing a locally cleared 13-digit HCAD (yearClearedByHuman=True, uncached) with a
    different uncached standing HCAD and clicking #fetchWatchHcadBtn must populate the new
    parcel's standing year instead of inheriting yearClearedByHuman from the old parcel."""
    page = guarded_page
    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        extra_seed_props=[
            {
                "id": "smoke-wl-local-cleared-replace",
                "parcelId": "0111111111111",
                "propertyName": "Local Cleared Replace Target",
                "address": "100 OLD CLEARED ST",
                "hcadAccount": "0111111111111",
                "tier": "1",
                "tierConfirmed": True,
                "trackerStatus": "Active / High Priority",
                "yearBuilt": "",
                "yearClearedByHuman": True,
                "notes": "",
                "checklist": [],
            }
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    parcels_by_id.pop("0111111111111", None)
    parcels_by_id.pop("0999999000002", None)
    reload_clearing_non_auth_storage(page)

    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-local-cleared-replace']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-local-cleared-replace']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-hcad", timeout=10000)
    page.fill("#we-owner", "")
    page.fill("#we-hcad", "0999999000002")
    page.click("#fetchWatchHcadBtn")
    wait_until(
        page,
        lambda: page.locator("#we-owner").input_value() == "SAMPLE OAKDALE LLC",
        "HCAD lookup populated owner metadata for uncached standing parcel 0999999000002",
    )
    assert page.locator("#we-yr").input_value() == "1934"


def test_watchlist_year_edit_syncs_onto_unparceled_linked_agenda_item(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Editing #we-yr on a parceled Watchlist dossier linked to an unparceled (UNPARCELED:*)
    Agenda filing must sync the HCAD and year onto the linked Agenda review and write strictly
    to the Watchlist parcel without spawning an orphan UNPARCELED:* cloud parcel."""
    page = guarded_page

    def _seed_unparceled_agenda(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["items"][0] = {
            **cyc["items"][0],
            "app": "2026-9501",
            "hcad": "",
            "atlas": {**(cyc["items"][0].get("atlas") or {}), "primaryAddress": "7108 UNPARCELED ST"},
        }
        cyc["reviews"]["2026-9501"] = {
            "tier": "1",
            "tierConfirmed": True,
            "hcad": "",
            "yearBuilt": "",
            "updated": past_utc_iso(60),
        }

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_unparceled_agenda,
        extra_seed_props=[
            {
                "id": "smoke-wl-unparceled-agenda-sync",
                "parcelId": "0999999000001",
                "appNo": "2026-9501",
                "sourceCycleKey": "2026-10-15",
                "propertyName": "Parceled Watchlist For Unparceled Plat",
                "address": "7108 UNPARCELED ST",
                "hcadAccount": "0999999000001",
                "tier": "1",
                "tierConfirmed": True,
                "trackerStatus": "Active / High Priority",
                "yearBuilt": "1949",
                "notes": "",
                "checklist": [],
            }
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    reload_clearing_non_auth_storage(page)

    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-unparceled-agenda-sync']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-unparceled-agenda-sync']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-yr", timeout=10000)
    patch_idx = len(saved_parcel_patches)
    page.fill("#we-yr", "1926")
    page.click("#saveEditWatchPropBtn")
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        "0999999000001",
        1926,
        "Parceled Watchlist year edit wrote 1926 to 0999999000001",
    )
    assert not any(pid.startswith("UNPARCELED:") for pid in parcels_by_id)

    page.click("#modeAgendaBtn")
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-hcad-input", timeout=10000)
    assert page.locator("#wb-hcad-input").input_value() == "0999999000001"
    assert page.locator("#wb-year").input_value() == "1926"


def test_lost_watchlist_hcad_reassignment_without_year_change_updates_linked_agenda_parcel(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Replacing #we-hcad on a 'Lost' Agenda-linked Watchlist dossier without changing tier or
    #we-yr must still reassign the linked Agenda review's parcelId and hcad onto the new parcel."""
    page = guarded_page

    def _seed_linked(agenda_data: dict[str, Any]) -> None:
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
        agenda_mutator=_seed_linked,
        extra_seed_props=[
            {
                "id": "smoke-wl-lost-hcad-only-replace",
                "parcelId": "0111111111111",
                "appNo": "2026-9501",
                "sourceCycleKey": "2026-10-15",
                "propertyName": "Lost HCAD-Only Reassign",
                "address": "7108 SAMPLE SMOKE ST",
                "hcadAccount": "0111111111111",
                "tier": "1",
                "tierConfirmed": True,
                "trackerStatus": "Lost",
                "yearBuilt": "1949",
                "notes": "",
                "checklist": [],
            }
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    parcels_by_id.pop("0999999000002", None)
    reload_clearing_non_auth_storage(page)

    page.click("#modeWatchlistBtn")
    page.select_option("#wlStatusFilter", "ALL")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-lost-hcad-only-replace']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-lost-hcad-only-replace']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-hcad", timeout=10000)
    patch_idx = len(saved_parcel_patches)
    page.fill("#we-hcad", "0999999000002")
    page.click("#saveEditWatchPropBtn")
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        "0999999000002",
        1949,
        "HCAD-only reassignment on Lost Watchlist synced new parcel 0999999000002",
    )
    assert parcels_by_id["0999999000002"]["hcad_num"] == "0999999000002"
    assert parcels_by_id["0999999000002"]["related_hcads"] == "0999999000002"
    assert parcels_by_id["0111111111111"]["year_built"] == 1949

    page.click("#modeAgendaBtn")
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-hcad-input", timeout=10000)
    assert page.locator("#wb-hcad-input").input_value() == "0999999000002"
    assert page.locator("#staffOnlyStrategyCard").get_attribute("data-parcel-id") == "0999999000002"


def test_watchlist_override_publish_preserves_unreviewed_distinct_parcel_agenda_item(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Publishing a Watchlist Approved_Edits Vacant/Demolished override on Parcel A must never
    create a review or overwrite cloud Parcels on an unreviewed distinct-parcel Agenda item
    sharing the same address."""
    page = guarded_page

    def _seed_unreviewed_distinct(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["items"][1] = {
            **cyc["items"][1],
            "app": "2026-9502",
            "hcad": "0222222222222",
            "atlas": {
                **(cyc["items"][1].get("atlas") or {}),
                "hcad_num": "0222222222222",
                "primaryAddress": "7108 SHARED ADDRESS ST",
                "earliestYearBuilt": 1938,
            },
        }
        cyc["reviews"].pop("2026-9502", None)

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_unreviewed_distinct,
        extra_seed_props=[
            {
                "id": "smoke-wl-unrev-distinct-pub",
                "parcelId": "0111111111111",
                "appNo": "",
                "propertyName": "Parcel A Dossier",
                "address": "7108 SHARED ADDRESS ST",
                "hcadAccount": "0111111111111",
                "tier": "1",
                "tierConfirmed": True,
                "trackerStatus": "Active / High Priority",
                "yearBuilt": "1949",
                "notes": "",
                "checklist": [],
            }
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    parcels_by_id["0111111111111"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "0111111111111",
            "hcad_num": "0111111111111",
            "primary_address": "7108 SHARED ADDRESS ST",
            "year_built": 1949,
            "updated_at": env["next_server_iso"](),
        }
    )
    parcels_by_id["0222222222222"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "0222222222222",
            "hcad_num": "0222222222222",
            "primary_address": "7108 SHARED ADDRESS ST",
            "year_built": 1938,
            "updated_at": env["next_server_iso"](),
        }
    )
    reload_clearing_non_auth_storage(page)

    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-unrev-distinct-pub']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-unrev-distinct-pub']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-suppress-vacant", timeout=10000)
    patch_idx = len(saved_parcel_patches)
    page.check("#wb-suppress-vacant")
    page.fill("#wb-cite", "Field verified Parcel A demolished")
    page.click("#publishApprovedOverrideBtn")
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        "0111111111111",
        0,
        "Parcel A published Vacant/Demolished override (0)",
    )
    assert parcels_by_id["0222222222222"]["year_built"] == 1938
    assert not any(
        (p.get("patch") or p).get("parcel_id") == "0222222222222"
        for p in saved_parcel_patches[patch_idx:]
    )


def test_watchlist_mistyped_hcad_reassignment_preserves_unrelated_old_hcad_plat(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Fixing a mistyped HCAD on Watchlist card W1 while simultaneously updating #we-yr must
    reassign W1's linked Agenda item onto the new parcel with the new year while leaving an
    unrelated Agenda plat sitting on the mistyped old HCAD untouched."""
    page = guarded_page

    def _seed_unrelated_old_hcad(agenda_data: dict[str, Any]) -> None:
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
            "parcelId": "0111111111111",
            "tier": "1",
            "tierConfirmed": True,
            "hcad": "0111111111111",
            "yearBuilt": "1925",
            "updated": past_utc_iso(60),
        }
        cyc["items"][1] = {
            **cyc["items"][1],
            "app": "2026-9502",
            "name": "Unrelated Fannin Plat",
            "hcad": "0111111111111",
            "atlas": {
                **(cyc["items"][1].get("atlas") or {}),
                "hcad_num": "0111111111111",
                "primaryAddress": "500 FANNIN ST",
                "earliestYearBuilt": 1920,
            },
        }
        cyc["reviews"].pop("2026-9502", None)

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_unrelated_old_hcad,
        extra_seed_props=[
            {
                "id": "smoke-wl-mistyped-hcad",
                "parcelId": "0111111111111",
                "appNo": "2026-9501",
                "sourceCycleKey": "2026-10-15",
                "propertyName": "Mistyped HCAD Dossier",
                "address": "7108 SAMPLE SMOKE ST",
                "hcadAccount": "0111111111111",
                "tier": "1",
                "tierConfirmed": True,
                "trackerStatus": "Lost",
                "yearBuilt": "1925",
                "notes": "",
                "checklist": [],
            }
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    parcels_by_id["0111111111111"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "0111111111111",
            "hcad_num": "0111111111111",
            "primary_address": "500 FANNIN ST",
            "year_built": 1920,
            "updated_at": env["next_server_iso"](),
        }
    )
    parcels_by_id.pop("0999999000002", None)
    reload_clearing_non_auth_storage(page)

    page.click("#modeWatchlistBtn")
    page.select_option("#wlStatusFilter", "ALL")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-mistyped-hcad']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-mistyped-hcad']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-hcad", timeout=10000)
    patch_idx = len(saved_parcel_patches)
    page.fill("#we-hcad", "0999999000002")
    page.fill("#we-yr", "1940")
    page.click("#saveEditWatchPropBtn")
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        "0999999000002",
        1940,
        "Simultaneous HCAD + year edit wrote 1940 onto 0999999000002",
    )
    assert parcels_by_id["0111111111111"]["year_built"] == 1920

    page.click("#modeAgendaBtn")
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9502']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-hcad-input", timeout=10000)
    assert page.locator("#wb-hcad-input").input_value() == "0111111111111"
    assert page.locator("#staffOnlyStrategyCard").get_attribute("data-parcel-id") == "0111111111111"


def test_fetch_watch_hcad_btn_on_detached_cleared_card_populates_replacement_year(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Clicking #fetchWatchHcadBtn for a replacement HCAD on a human-detached UNPARCELED:*
    Watchlist card with yearClearedByHuman=True must populate the fetched parcel's standing year
    instead of suppressing it with the detached parcel's cleared-year flag."""
    page = guarded_page
    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        extra_seed_props=[
            {
                "id": "smoke-wl-detached-fetch-yr",
                "parcelId": "UNPARCELED:APP_2026_9501",
                "parcelDetachedByHuman": True,
                "appNo": "2026-9501",
                "propertyName": "Detached Cleared Dossier",
                "address": "7108 SAMPLE SMOKE ST",
                "hcadAccount": "",
                "tier": "1",
                "tierConfirmed": True,
                "trackerStatus": "Active / High Priority",
                "yearBuilt": "",
                "yearClearedByHuman": True,
                "notes": "",
                "checklist": [],
            }
        ],
    )
    env["parcels_by_id"].pop("0999999000002", None)
    reload_clearing_non_auth_storage(page)

    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-detached-fetch-yr']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-detached-fetch-yr']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-hcad", timeout=10000)
    page.fill("#we-hcad", "0999999000002")
    page.click("#fetchWatchHcadBtn")
    wait_until(
        page,
        lambda: page.locator("#we-yr").input_value() == "1934",
        "Fetch populated standing year 1934 onto detached cleared card for replacement HCAD",
    )


def test_single_hcad_watchlist_save_preserves_multi_hcad_non_campus_plat(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Clearing the year and changing tier on a single-HCAD Watchlist card (0999999000001)
    overlapping a non-campus multi-HCAD Agenda plat (0999999000001, 0999999000002) must sync the
    tier without truncating sibling HCAD 0999999000002 or suppressing standing sibling year 1934."""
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
            "tier": "2",
            "tierConfirmed": True,
            "yearBuilt": "1934",
            "updated": past_utc_iso(60),
        }

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_multihcad_agenda,
        extra_seed_props=[
            {
                "id": "smoke-wl-single-lot-assemblage",
                "parcelId": "0999999000001",
                "propertyName": "Single Lot In Non-Campus Assemblage",
                "address": "7108 SAMPLE SMOKE ST",
                "hcadAccount": "0999999000001",
                "tier": "2",
                "tierConfirmed": True,
                "trackerStatus": "Monitoring",
                "yearBuilt": "1949",
                "notes": "",
                "checklist": [],
            },
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    parcels_by_id["0999999000001"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "0999999000001",
            "hcad_num": "0999999000001",
            "primary_address": "7108 SAMPLE SMOKE ST",
            "year_built": 1949,
            "updated_at": env["next_server_iso"](),
        }
    )
    parcels_by_id["0999999000002"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "0999999000002",
            "hcad_num": "0999999000002",
            "primary_address": "1644 SAMPLE OAKDALE ST",
            "year_built": 1934,
            "updated_at": env["next_server_iso"](),
        }
    )
    reload_clearing_non_auth_storage(page)

    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-single-lot-assemblage']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-single-lot-assemblage']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-yr", timeout=10000)

    patch_idx = len(saved_parcel_patches)
    page.select_option("#we-tier", "1")
    page.fill("#we-yr", "")
    page.click("#saveEditWatchPropBtn")
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        "0999999000001",
        0,
        "Single-HCAD Watchlist save cleared 0999999000001 to year_built=0",
    )

    page.click("#modeAgendaBtn")
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-hcad-input", timeout=10000)
    assert page.locator("[data-unified-decision='act'].on").count() == 1
    assert "0999999000001" in page.locator("#wb-hcad-input").input_value()
    assert "0999999000002" in page.locator("#wb-hcad-input").input_value()
    assert page.locator("#wb-year").input_value() == "1934"


def test_watchlist_inline_tier_change_preserves_cloud_unset_year(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Clicking an inline Watchlist tier button on a card whose cloud Parcels.year_built is
    authoritatively unset ('') must sync the tier to Agenda without overwriting cloud year_built
    with static atlas.earliestYearBuilt (1949)."""
    page = guarded_page

    def _seed_blank_year_agenda(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["items"][0] = {**cyc["items"][0], "app": "2026-9501", "hcad": "0999999000001"}
        cyc["reviews"]["2026-9501"] = {
            "parcelId": "0999999000001",
            "hcad": "0999999000001",
            "tier": "2",
            "tierConfirmed": True,
            "yearBuilt": "",
            "updated": past_utc_iso(60),
        }

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_blank_year_agenda,
        extra_seed_props=[
            {
                "id": "smoke-wl-inline-tier-blank-yr",
                "parcelId": "0999999000001",
                "appNo": "2026-9501",
                "sourceCycleKey": "2026-10-15",
                "propertyName": "Inline Tier Blank Cloud Year",
                "address": "7108 SAMPLE SMOKE ST",
                "hcadAccount": "0999999000001",
                "tier": "2",
                "tierConfirmed": True,
                "trackerStatus": "Monitoring",
                "yearBuilt": "",
                "notes": "",
                "checklist": [],
            },
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    parcels_by_id["0999999000001"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "0999999000001",
            "hcad_num": "0999999000001",
            "primary_address": "7108 SAMPLE SMOKE ST",
            "year_built": "",
            "updated_at": env["next_server_iso"](),
        }
    )
    reload_clearing_non_auth_storage(page)

    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-inline-tier-blank-yr']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-inline-tier-blank-yr']").click()
    page.wait_for_selector("[data-wl-inline-tier='1']", timeout=10000)

    patch_idx = len(saved_parcel_patches)
    page.locator("[data-wl-inline-tier='1']").click()
    wait_until(
        page,
        lambda: any(
            (p.get("patch") or p).get("parcel_id") == "0999999000001"
            for p in saved_parcel_patches[patch_idx:]
        ),
        "Inline Watchlist tier switch synced parcel 0999999000001",
    )
    assert parcels_by_id["0999999000001"]["year_built"] == ""

    page.click("#modeAgendaBtn")
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    page.wait_for_selector("[data-unified-decision='act']", timeout=10000)
    assert page.locator("[data-unified-decision='act'].on").count() == 1


def test_watchlist_only_multihcad_save_persists_related_hcads_in_cloud_parcel(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Saving a Watchlist-only property with multiple HCAD accounts must persist both primary
    hcad_num and normalized related_hcads onto the cloud Parcels record."""
    page = guarded_page
    env = setup_smoke_monitoring_page(page, atlas_base_url)
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]

    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-2']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-2']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-hcad", timeout=10000)

    patch_idx = len(saved_parcel_patches)
    page.fill("#we-hcad", "0444444000004, 0444444000099")
    page.click("#saveEditWatchPropBtn")
    wait_until(
        page,
        lambda: any(
            (p.get("patch") or p).get("parcel_id") == "0444444000004"
            and (p.get("patch") or p).get("related_hcads") == "0444444000004; 0444444000099"
            for p in saved_parcel_patches[patch_idx:]
        ),
        "Watchlist-only multi-HCAD save persisted related_hcads to cloud parcel 0444444000004",
    )
    assert parcels_by_id["0444444000004"]["hcad_num"] == "0444444000004"
    assert parcels_by_id["0444444000004"]["related_hcads"] == "0444444000004; 0444444000099"


def test_single_hcad_watchlist_clear_preserves_shared_multi_hcad_cloud_row_and_agenda_year(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Clearing #we-yr on a narrow single-HCAD Watchlist card (0999999000001) when cloud
    Parcels['0999999000001'] covers both 0999999000001 and sibling 0999999000002 (with no
    standalone cloud row for 0999999000002) must NOT write year_built=0 onto the shared cloud
    row or wipe standing sibling year 1934 on the overlapping multi-HCAD Agenda plat."""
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
            "tier": "2",
            "tierConfirmed": True,
            "yearBuilt": "1934",
            "updated": past_utc_iso(60),
        }

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_multihcad_agenda,
        extra_seed_props=[
            {
                "id": "smoke-wl-narrow-vs-multihcad-cloud",
                "parcelId": "0999999000001",
                "propertyName": "Narrow Single Lot Over Shared Cloud Row",
                "address": "7108 SAMPLE SMOKE ST",
                "hcadAccount": "0999999000001",
                "tier": "2",
                "tierConfirmed": True,
                "trackerStatus": "Monitoring",
                "yearBuilt": "1949",
                "notes": "",
                "checklist": [],
            },
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    parcels_by_id.pop("0999999000002", None)
    parcels_by_id["0999999000001"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "0999999000001",
            "hcad_num": "0999999000001",
            "related_hcads": "0999999000001; 0999999000002",
            "primary_address": "7108 SAMPLE SMOKE ST",
            "year_built": 1934,
            "updated_at": env["next_server_iso"](),
        }
    )
    reload_clearing_non_auth_storage(page)

    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-narrow-vs-multihcad-cloud']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-narrow-vs-multihcad-cloud']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-yr", timeout=10000)

    patch_idx = len(saved_parcel_patches)
    page.select_option("#we-tier", "1")
    page.fill("#we-yr", "")
    page.click("#saveEditWatchPropBtn")
    wait_until(
        page,
        lambda: any(
            (p.get("patch") or p).get("parcel_id") == "0999999000001"
            for p in saved_parcel_patches[patch_idx:]
        ),
        "Shared multi-HCAD cloud row synced tier update without wiping year",
    )
    assert parcels_by_id["0999999000001"]["year_built"] == 1934
    assert parcels_by_id["0999999000001"]["related_hcads"] == "0999999000001; 0999999000002"

    page.click("#modeAgendaBtn")
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-year", timeout=10000)
    assert page.locator("[data-unified-decision='act'].on").count() == 1
    assert page.locator("#wb-year").input_value() == "1934"
    assert "0999999000001" in page.locator("#wb-hcad-input").input_value()
    assert "0999999000002" in page.locator("#wb-hcad-input").input_value()


def test_single_hcad_watchlist_vacant_publish_preserves_shared_multi_hcad_cloud_row(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Publishing Vacant/Demolished on a single-HCAD Watchlist card (0999999000001) whose cloud
    Parcels row covers sibling 0999999000002 (related_hcads: 0999999000001; 0999999000002) must
    NOT stamp year_built=0 onto the multi-HCAD cloud row or wipe Agenda standing year 1934."""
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
            "tierConfirmed": True,
            "yearBuilt": "1934",
            "updated": past_utc_iso(60),
        }

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_multihcad_agenda,
        extra_seed_props=[
            {
                "id": "smoke-wl-narrow-vacant-pub",
                "parcelId": "0999999000001",
                "propertyName": "Narrow Single Lot Vacant Publish",
                "address": "7108 SAMPLE SMOKE ST",
                "hcadAccount": "0999999000001",
                "tier": "1",
                "tierConfirmed": True,
                "trackerStatus": "Active / High Priority",
                "yearBuilt": "1949",
                "notes": "",
                "checklist": [],
            },
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    parcels_by_id.pop("0999999000002", None)
    parcels_by_id["0999999000001"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "0999999000001",
            "hcad_num": "0999999000001",
            "related_hcads": "0999999000001; 0999999000002",
            "primary_address": "7108 SAMPLE SMOKE ST",
            "year_built": 1934,
            "updated_at": env["next_server_iso"](),
        }
    )
    reload_clearing_non_auth_storage(page)

    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-narrow-vacant-pub']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-narrow-vacant-pub']").click()
    open_source_conflict_details(page)

    patch_idx = len(saved_parcel_patches)
    page.wait_for_selector("#wb-suppress-vacant", timeout=10000)
    page.check("#wb-suppress-vacant")
    page.fill("#wb-cite", "Field verified lot 1 demolished; lot 2 standing")
    page.click("#publishApprovedOverrideBtn")
    wait_until(
        page,
        lambda: any(
            (p.get("patch") or p).get("parcel_id") == "0999999000001"
            for p in saved_parcel_patches[patch_idx:]
        ),
        "Watchlist Vacant/Demolished publish synced multi-HCAD cloud row",
    )
    assert parcels_by_id["0999999000001"]["year_built"] == 1934

    page.click("#modeAgendaBtn")
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-year", timeout=10000)
    assert page.locator("#wb-year").input_value() == "1934"


def test_multi_hcad_watchlist_save_persists_related_hcads_and_preserves_narrower_agenda_year(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Saving a multi-HCAD Watchlist card (0999999000001, 0999999000099) while clearing #we-yr
    when linked to a narrower single-lot Agenda plat (0999999000001, year 1930) must persist the
    expanded related_hcads onto cloud Parcels without overwriting the narrower Agenda lot's 1930 year."""
    page = guarded_page

    def _seed_single_lot_agenda(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["items"][0] = {**cyc["items"][0], "app": "2026-9501", "hcad": "0999999000001"}
        cyc["reviews"]["2026-9501"] = {
            "hcad": "0999999000001",
            "humanEditedFields": ["hcad"],
            "tier": "2",
            "tierConfirmed": True,
            "yearBuilt": "1930",
            "updated": past_utc_iso(60),
        }

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_single_lot_agenda,
        extra_seed_props=[
            {
                "id": "smoke-wl-wider-vs-narrow-agenda",
                "parcelId": "0999999000001",
                "propertyName": "Wider Assemblage Watchlist",
                "address": "7108 SAMPLE SMOKE ST",
                "hcadAccount": "0999999000001",
                "tier": "2",
                "tierConfirmed": True,
                "trackerStatus": "Monitoring",
                "yearBuilt": "1930",
                "notes": "",
                "checklist": [],
            },
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    parcels_by_id["0999999000001"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "0999999000001",
            "hcad_num": "0999999000001",
            "related_hcads": "0999999000001",
            "primary_address": "7108 SAMPLE SMOKE ST",
            "year_built": 1930,
            "updated_at": env["next_server_iso"](),
        }
    )
    reload_clearing_non_auth_storage(page)

    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-wider-vs-narrow-agenda']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-wider-vs-narrow-agenda']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-hcad", timeout=10000)

    patch_idx = len(saved_parcel_patches)
    page.select_option("#we-tier", "1")
    page.fill("#we-hcad", "0999999000001, 0999999000099")
    page.fill("#we-yr", "")
    page.click("#saveEditWatchPropBtn")
    wait_until(
        page,
        lambda: any(
            (p.get("patch") or p).get("parcel_id") == "0999999000001"
            and "0999999000099" in str((p.get("patch") or p).get("related_hcads") or "")
            for p in saved_parcel_patches[patch_idx:]
        ),
        "Wider Watchlist save persisted expanded related_hcads onto 0999999000001",
    )
    assert parcels_by_id["0999999000001"]["related_hcads"] == "0999999000001; 0999999000099"
    assert parcels_by_id["0999999000001"]["year_built"] == 1930

    page.click("#modeAgendaBtn")
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-year", timeout=10000)
    assert page.locator("[data-unified-decision='act'].on").count() == 1
    assert page.locator("#wb-year").input_value() == "1930"
    assert page.locator("#wb-hcad-input").input_value() == "0999999000001"


def test_campus_watchlist_year_edit_persists_with_linked_single_lot_agenda(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Editing #we-yr on a multi-HCAD CAMPUS:* Watchlist card linked to a narrower single-lot
    Agenda plat must persist year_built onto the CAMPUS:* cloud Parcels row and survive reload."""
    page = guarded_page

    def _seed_single_lot_agenda(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["items"][0] = {**cyc["items"][0], "app": "2026-9501", "hcad": "0999999000001"}
        cyc["reviews"]["2026-9501"] = {
            "hcad": "0999999000001",
            "humanEditedFields": ["hcad"],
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
                "id": "smoke-wl-campus-year-edit",
                "parcelId": "CAMPUS:MAIN",
                "campusGroupId": "MAIN",
                "propertyName": "Historic Campus Watchlist",
                "address": "7108 SAMPLE SMOKE ST",
                "hcadAccount": "0999999000001, 0999999000002",
                "tier": "1",
                "tierConfirmed": True,
                "trackerStatus": "Active / High Priority",
                "yearBuilt": "1930",
                "notes": "",
                "checklist": [],
            },
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    saved_watch_dossiers = env["saved_watch_dossiers"]
    parcels_by_id["CAMPUS:MAIN"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "CAMPUS:MAIN",
            "campus_group_id": "MAIN",
            "hcad_num": "0999999000001",
            "related_hcads": "0999999000001; 0999999000002",
            "primary_address": "7108 SAMPLE SMOKE ST",
            "year_built": 1930,
            "updated_at": env["next_server_iso"](),
        }
    )
    reload_clearing_non_auth_storage(page)

    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-campus-year-edit']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-campus-year-edit']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-yr", timeout=10000)

    patch_idx = len(saved_parcel_patches)
    wl_idx = len(saved_watch_dossiers)
    page.fill("#we-yr", "1925")
    page.click("#saveEditWatchPropBtn")
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        "CAMPUS:MAIN",
        1925,
        "Campus Watchlist year edit persisted 1925 onto CAMPUS:MAIN cloud row",
    )
    wait_until(
        page,
        lambda: any(
            d.get("id") == "smoke-wl-campus-year-edit" and str(d.get("yearBuilt") or "") == "1925"
            for d in saved_watch_dossiers[wl_idx:]
        ),
        "Campus Watchlist dossier synced yearBuilt=1925 to cloud",
    )
    assert parcels_by_id["CAMPUS:MAIN"]["year_built"] == 1925

    reload_clearing_non_auth_storage(page)
    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-campus-year-edit']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-campus-year-edit']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-yr", timeout=10000)
    assert page.locator("#we-yr").input_value() == "1925"


def test_single_lot_watchlist_under_campus_index_reassigns_and_resets_cleared_year(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Reassigning #we-hcad on a non-campus single-lot Watchlist card whose old HCAD is indexed
    under CAMPUS:OLD and whose old year was cleared (yearClearedByHuman=True) must redirect
    parcelId to the new HCAD without mutating CAMPUS:OLD or stamping year_built=0 on the new lot."""
    page = guarded_page
    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        extra_seed_props=[
            {
                "id": "smoke-wl-campus-idx-reassign",
                "parcelId": "0999999000001",
                "campusGroupId": "",
                "propertyName": "Single Lot Indexed Under Old Campus",
                "address": "7108 SAMPLE SMOKE ST",
                "hcadAccount": "0999999000001",
                "tier": "1",
                "tierConfirmed": True,
                "trackerStatus": "Active / High Priority",
                "yearBuilt": "",
                "yearClearedByHuman": True,
                "notes": "",
                "checklist": [],
            },
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_watch_dossiers = env["saved_watch_dossiers"]
    parcels_by_id.pop("0555555000005", None)
    parcels_by_id["CAMPUS:OLD"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "CAMPUS:OLD",
            "campus_group_id": "OLD",
            "hcad_num": "0999999000001",
            "related_hcads": "0999999000001; 0999999000002",
            "primary_address": "7108 SAMPLE SMOKE ST",
            "year_built": 1920,
            "updated_at": env["next_server_iso"](),
        }
    )
    reload_clearing_non_auth_storage(page)

    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-campus-idx-reassign']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-campus-idx-reassign']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-hcad", timeout=10000)

    wl_idx = len(saved_watch_dossiers)
    page.fill("#we-hcad", "0555555000005")
    page.click("#saveEditWatchPropBtn")
    wait_until(
        page,
        lambda: any(
            d.get("id") == "smoke-wl-campus-idx-reassign"
            and d.get("parcelId") == "0555555000005"
            for d in saved_watch_dossiers[wl_idx:]
        ),
        "Single-lot Watchlist card reassigned parcelId to 0555555000005",
    )
    saved_card = next(
        d
        for d in reversed(saved_watch_dossiers[wl_idx:])
        if d.get("id") == "smoke-wl-campus-idx-reassign"
    )
    assert saved_card.get("yearClearedByHuman") is False
    assert parcels_by_id["CAMPUS:OLD"]["year_built"] == 1920
    assert parcels_by_id.get("0555555000005", {}).get("year_built") != 0


def test_direct_save_reattaching_hcad_onto_detached_cleared_card_does_not_write_zero(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Re-attaching an unseeded 13-digit HCAD directly via #saveEditWatchPropBtn onto a
    previously human-detached, year-cleared Watchlist card (parcelDetachedByHuman=True,
    yearClearedByHuman=True) with #we-yr left blank must reset stale yearClearedByHuman and
    never write year_built=0 onto the newly attached cloud parcel."""
    page = guarded_page
    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        extra_seed_props=[
            {
                "id": "smoke-wl-detached-reattach",
                "parcelId": "UNPARCELED:ADDR_100_MAIN_ST",
                "parcelDetachedByHuman": True,
                "propertyName": "Previously Detached Cleared Card",
                "address": "100 SAMPLE MAIN ST",
                "hcadAccount": "",
                "tier": "1",
                "tierConfirmed": True,
                "trackerStatus": "Active / High Priority",
                "yearBuilt": "",
                "yearClearedByHuman": True,
                "notes": "",
                "checklist": [],
            },
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_watch_dossiers = env["saved_watch_dossiers"]
    parcels_by_id.pop("0555555000005", None)
    reload_clearing_non_auth_storage(page)

    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-detached-reattach']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-detached-reattach']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-hcad", timeout=10000)

    wl_idx = len(saved_watch_dossiers)
    page.fill("#we-hcad", "0555555000005")
    page.click("#saveEditWatchPropBtn")
    wait_until(
        page,
        lambda: any(
            d.get("id") == "smoke-wl-detached-reattach"
            and d.get("parcelId") == "0555555000005"
            for d in saved_watch_dossiers[wl_idx:]
        ),
        "Detached cleared Watchlist card re-attached to 0555555000005",
    )
    saved_card = next(
        d
        for d in reversed(saved_watch_dossiers[wl_idx:])
        if d.get("id") == "smoke-wl-detached-reattach"
    )
    assert saved_card.get("yearClearedByHuman") is False
    assert parcels_by_id.get("0555555000005", {}).get("year_built") != 0


def test_expanding_watchlist_hcad_and_year_preserves_single_lot_agenda_human_year_before_prepare(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Expanding a single-lot Watchlist card (0111111111111, year 1955) to multi-HCAD
    (0111111111111, 0222222222222) and setting year 1920 without changing tier must sync the
    expanded related_hcads into monitoringParcelsById before prepareAllCycles(), so the linked
    single-lot Agenda review retains its human-edited 1955 year immediately and across reload."""
    page = guarded_page

    def _seed_single_lot_agenda(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["items"][0] = {**cyc["items"][0], "app": "2026-9501", "hcad": "0111111111111"}
        cyc["reviews"]["2026-9501"] = {
            "parcelId": "0111111111111",
            "tier": "2",
            "tierConfirmed": True,
            "hcad": "0111111111111",
            "yearBuilt": "1955",
            "humanEditedFields": ["yearBuilt", "tier"],
            "updated": past_utc_iso(60),
        }

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_single_lot_agenda,
        extra_seed_props=[
            {
                "id": "smoke-wl-expand-cache-iso",
                "parcelId": "0111111111111",
                "appNo": "2026-9501",
                "sourceCycleKey": "2026-10-15",
                "propertyName": "Single Lot Expanding To Assemblage",
                "address": "7108 SAMPLE SMOKE ST",
                "hcadAccount": "0111111111111",
                "tier": "2",
                "tierConfirmed": True,
                "trackerStatus": "Saved",
                "yearBuilt": "1955",
                "notes": "",
                "checklist": [],
            },
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    saved_watch_dossiers = env["saved_watch_dossiers"]
    parcels_by_id["0111111111111"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "0111111111111",
            "hcad_num": "0111111111111",
            "related_hcads": "0111111111111",
            "primary_address": "7108 SAMPLE SMOKE ST",
            "year_built": 1955,
            "updated_at": past_utc_iso(120),
        }
    )
    reload_clearing_non_auth_storage(page)

    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-expand-cache-iso']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-expand-cache-iso']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-hcad", timeout=10000)

    patch_idx = len(saved_parcel_patches)
    wl_idx = len(saved_watch_dossiers)
    page.fill("#we-hcad", "0111111111111, 0222222222222")
    page.fill("#we-yr", "1920")
    page.click("#saveEditWatchPropBtn")

    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        "0111111111111",
        1920,
        "Expanded Watchlist save wrote year_built=1920 with expanded related_hcads",
    )
    wait_until(
        page,
        lambda: any(
            d.get("id") == "smoke-wl-expand-cache-iso" and d.get("yearBuilt") == "1920"
            for d in saved_watch_dossiers[wl_idx:]
        ),
        "Expanded Watchlist dossier persisted yearBuilt=1920",
    )
    assert parcels_by_id["0111111111111"]["related_hcads"] == "0111111111111; 0222222222222"
    assert parcels_by_id["0111111111111"]["year_built"] == 1920

    # Immediately switch to Agenda (before any reload): single-lot review must keep human-edited 1955
    page.click("#modeAgendaBtn")
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-year", timeout=10000)
    assert page.locator("#wb-year").input_value() == "1955"

    # Also verify persistence after full reload
    reload_clearing_non_auth_storage(page)
    page.click("#modeAgendaBtn")
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-year", timeout=10000)
    assert page.locator("#wb-year").input_value() == "1955"


def test_two_save_watchlist_and_agenda_hcad_reassignment_escape_index_derived_campus(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Saving a non-HCAD edit first on a non-campus Watchlist card (and hydrating an Agenda review)
    whose HCAD rolls up into CAMPUS:OLD in monitoringParcelsById must keep CAMPUS:* resolution
    dynamic rather than persisting CAMPUS:OLD into parcelId, so a subsequent HCAD replacement
    cleanly moves both the Watchlist card and Agenda review onto 0555555000005 without trapping
    them on CAMPUS:OLD."""
    page = guarded_page

    def _seed_campus_member_agenda(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["items"][0] = {**cyc["items"][0], "app": "2026-9501", "hcad": "0999999000001"}
        cyc["reviews"]["2026-9501"] = {
            "tier": "2",
            "tierConfirmed": True,
            "hcad": "0999999000001",
            "yearBuilt": "1940",
            "updated": past_utc_iso(60),
        }

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_campus_member_agenda,
        extra_seed_props=[
            {
                "id": "smoke-wl-two-save-campus",
                "parcelId": "0999999000001",
                "campusGroupId": "",
                "propertyName": "Non-Campus Card Under Index Campus",
                "address": "100 SAMPLE CAMPUS ST",
                "hcadAccount": "0999999000001",
                "tier": "2",
                "tierConfirmed": True,
                "trackerStatus": "Saved",
                "yearBuilt": "",
                "yearClearedByHuman": True,
                "notes": "",
                "checklist": [],
            },
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_watch_dossiers = env["saved_watch_dossiers"]
    parcels_by_id["CAMPUS:OLD"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "CAMPUS:OLD",
            "hcad_num": "0999999000001",
            "related_hcads": "0999999000001; 0999999000002",
            "primary_address": "100 SAMPLE CAMPUS ST",
            "year_built": 1920,
            "updated_at": env["next_server_iso"](),
        }
    )
    parcels_by_id.pop("0555555000005", None)
    reload_clearing_non_auth_storage(page)

    # Watchlist Save #1: non-HCAD edit (property name) while keeping HCAD 0999999000001
    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-two-save-campus']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-two-save-campus']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-name", timeout=10000)
    wl_idx1 = len(saved_watch_dossiers)
    page.fill("#we-name", "Non-Campus Card After Save 1")
    page.click("#saveEditWatchPropBtn")
    wait_until(
        page,
        lambda: any(
            d.get("id") == "smoke-wl-two-save-campus"
            and d.get("propertyName") == "Non-Campus Card After Save 1"
            for d in saved_watch_dossiers[wl_idx1:]
        ),
        "Save #1 persisted non-HCAD edit without overwriting parcelId with CAMPUS:OLD",
    )
    saved_after_1 = next(
        d
        for d in reversed(saved_watch_dossiers[wl_idx1:])
        if d.get("id") == "smoke-wl-two-save-campus"
    )
    assert saved_after_1.get("parcelId") == "0999999000001"

    # Watchlist Save #2: replace HCAD with 0555555000005 -> escapes CAMPUS:OLD and resets yearClearedByHuman
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-hcad", timeout=10000)
    wl_idx2 = len(saved_watch_dossiers)
    page.fill("#we-hcad", "0555555000005")
    page.click("#saveEditWatchPropBtn")
    wait_until(
        page,
        lambda: any(
            d.get("id") == "smoke-wl-two-save-campus" and d.get("parcelId") == "0555555000005"
            for d in saved_watch_dossiers[wl_idx2:]
        ),
        "Save #2 cleanly reassigned parcelId to 0555555000005",
    )
    saved_after_2 = next(
        d
        for d in reversed(saved_watch_dossiers[wl_idx2:])
        if d.get("id") == "smoke-wl-two-save-campus"
    )
    assert saved_after_2.get("yearClearedByHuman") is False
    assert parcels_by_id["CAMPUS:OLD"]["year_built"] == 1920

    # Agenda path: hydrated review under CAMPUS:OLD escapes cleanly when #r-hcad is replaced
    saved_parcel_patches = env["saved_parcel_patches"]
    page.click("#modeAgendaBtn")
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-hcad-input", timeout=10000)
    assert page.locator("#staffOnlyStrategyCard").get_attribute("data-parcel-id") == "CAMPUS:OLD"
    agenda_patch_idx = len(saved_parcel_patches)
    page.fill("#wb-hcad-input", "0555555000005")
    page.click("#saveParcelCorrectionsBtn")
    wait_until(
        page,
        lambda: any(
            (p.get("patch") or p).get("parcel_id") == "0555555000005"
            for p in saved_parcel_patches[agenda_patch_idx:]
        ),
        "Agenda #r-hcad replacement synced onto 0555555000005 instead of CAMPUS:OLD",
    )
    # Re-rendering the Agenda row and clicking Significance both target 0555555000005 without touching CAMPUS:OLD
    page.locator("#list .row[data-occ='2026-10-15::2026-9502']").click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9501']").click()
    page.wait_for_selector("#staffOnlyStrategyCard[data-parcel-id='0555555000005']", timeout=10000)
    sig_patch_idx = len(saved_parcel_patches)
    page.locator("[data-parcel-conf-sig='high']").click()
    wait_until(
        page,
        lambda: any(
            (p.get("patch") or p).get("parcel_id") == "0555555000005"
            and (p.get("patch") or p).get("significance_level") == "high"
            for p in saved_parcel_patches[sig_patch_idx:]
        ),
        "Subsequent Agenda Significance click targeted 0555555000005 instead of CAMPUS:OLD",
    )
    assert parcels_by_id["CAMPUS:OLD"]["year_built"] == 1920
    assert parcels_by_id["CAMPUS:OLD"].get("significance_level") != "high"


def test_fetch_watch_hcad_btn_preserves_explicit_campus_cleared_year_when_campus_group_id_blank(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Clicking #fetchWatchHcadBtn for an unindexed sibling HCAD on an explicit CAMPUS:* Watchlist
    dossier with blank campusGroupId must preserve CAMPUS:* parcel identity and keep #we-yr
    cleared instead of resurrecting the raw HCAD year onto the cleared campus."""
    page = guarded_page
    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        extra_seed_props=[
            {
                "id": "smoke-wl-campus-cleared-fetch",
                "parcelId": "CAMPUS:ST_THOMAS",
                "campusGroupId": "",
                "propertyName": "Cleared Explicit Campus Fetch Target",
                "address": "100 SAMPLE CAMPUS WAY",
                "hcadAccount": "0111111111111",
                "tier": "1",
                "tierConfirmed": True,
                "trackerStatus": "Active / High Priority",
                "yearBuilt": "",
                "yearClearedByHuman": True,
                "notes": "",
                "checklist": [],
            }
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_watch_dossiers = env["saved_watch_dossiers"]
    parcels_by_id["CAMPUS:ST_THOMAS"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "CAMPUS:ST_THOMAS",
            "hcad_num": "0111111111111",
            "related_hcads": "0111111111111",
            "primary_address": "100 SAMPLE CAMPUS WAY",
            "year_built": 0,
            "updated_at": env["next_server_iso"](),
        }
    )
    parcels_by_id.pop("0999999000002", None)
    reload_clearing_non_auth_storage(page)

    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-campus-cleared-fetch']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-campus-cleared-fetch']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-hcad", timeout=10000)
    page.fill("#we-owner", "")
    page.fill("#we-hcad", "0999999000002")
    page.click("#fetchWatchHcadBtn")
    wait_until(
        page,
        lambda: page.locator("#we-owner").input_value() == "SAMPLE OAKDALE LLC",
        "HCAD lookup populated owner metadata for sibling HCAD 0999999000002",
    )
    assert page.locator("#we-yr").input_value() == ""

    wl_idx = len(saved_watch_dossiers)
    page.click("#saveEditWatchPropBtn")
    wait_until(
        page,
        lambda: any(
            d.get("id") == "smoke-wl-campus-cleared-fetch"
            and d.get("ownerOfRecord") == "SAMPLE OAKDALE LLC"
            for d in saved_watch_dossiers[wl_idx:]
        ),
        "Saved explicit CAMPUS:* dossier kept owner update",
    )
    saved_doc = next(
        d
        for d in reversed(saved_watch_dossiers[wl_idx:])
        if d.get("id") == "smoke-wl-campus-cleared-fetch"
    )
    assert saved_doc.get("parcelId") == "CAMPUS:ST_THOMAS"
    assert saved_doc.get("yearBuilt") == ""
    assert saved_doc.get("yearClearedByHuman") is True
    assert parcels_by_id["CAMPUS:ST_THOMAS"]["year_built"] == 0


def test_non_campus_single_lot_watchlist_under_campus_index_preserves_campus_cloud_year(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Clearing #we-yr on a non-campus single-lot Watchlist dossier whose HCAD is dynamically
    indexed under a multi-HCAD CAMPUS:* cloud row must NOT wipe CAMPUS:*.year_built to 0."""
    page = guarded_page
    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        extra_seed_props=[
            {
                "id": "smoke-wl-single-in-campus",
                "parcelId": "0222222222222",
                "campusGroupId": "",
                "propertyName": "Single Lot Inside Indexed Campus",
                "address": "200 LOT B ST",
                "hcadAccount": "0222222222222",
                "tier": "2",
                "tierConfirmed": True,
                "trackerStatus": "Saved",
                "yearBuilt": "1995",
                "yearClearedByHuman": False,
                "notes": "",
                "checklist": [],
            }
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_watch_dossiers = env["saved_watch_dossiers"]
    saved_parcel_patches = env["saved_parcel_patches"]
    parcels_by_id["CAMPUS:ST_THOMAS"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "CAMPUS:ST_THOMAS",
            "hcad_num": "0111111111111",
            "related_hcads": "0111111111111; 0222222222222",
            "primary_address": "100 SAMPLE CAMPUS WAY",
            "year_built": 1920,
            "updated_at": env["next_server_iso"](),
        }
    )
    reload_clearing_non_auth_storage(page)

    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-single-in-campus']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-single-in-campus']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-yr", timeout=10000)
    wl_idx = len(saved_watch_dossiers)
    patch_idx = len(saved_parcel_patches)
    page.fill("#we-yr", "")
    page.click("#saveEditWatchPropBtn")
    wait_until(
        page,
        lambda: any(
            d.get("id") == "smoke-wl-single-in-campus" and d.get("yearClearedByHuman") is True
            for d in saved_watch_dossiers[wl_idx:]
        ),
        "Single-lot Watchlist dossier persisted local cleared year",
    )
    saved_doc = next(
        d
        for d in reversed(saved_watch_dossiers[wl_idx:])
        if d.get("id") == "smoke-wl-single-in-campus"
    )
    assert saved_doc.get("parcelId") == "0222222222222"
    assert parcels_by_id["CAMPUS:ST_THOMAS"]["year_built"] == 1920
    assert parcels_by_id["CAMPUS:ST_THOMAS"]["primary_address"] == "100 SAMPLE CAMPUS WAY"
    assert not any(
        (p.get("patch") or p).get("parcel_id") == "CAMPUS:ST_THOMAS"
        for p in saved_parcel_patches[patch_idx:]
    )


def test_watchlist_hcad_reassignment_with_blank_year_and_campus_fetch_preserve_sibling_years(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Reassigning a Watchlist dossier with standing yearBuilt to a different parcel while
    blanking #we-yr must preserve the replacement parcel's cloud year_built (not coerce it to 0);
    and fetching a single non-campus HCAD indexed under CAMPUS:* must autofill that lot's own year
    rather than an unrelated campus sibling's year."""
    page = guarded_page
    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        extra_seed_props=[
            {
                "id": "smoke-wl-reassign-blank-yr",
                "parcelId": "0111111111111",
                "campusGroupId": "",
                "propertyName": "Reassign With Blank Year",
                "address": "100 LOT A ST",
                "hcadAccount": "0111111111111",
                "tier": "2",
                "tierConfirmed": True,
                "trackerStatus": "Saved",
                "yearBuilt": "1925",
                "yearClearedByHuman": False,
                "notes": "",
                "checklist": [],
            },
            {
                "id": "smoke-wl-campus-sibling-fetch",
                "parcelId": "0333333000003",
                "campusGroupId": "",
                "propertyName": "Non-Campus Lot Under Campus Fetch",
                "address": "300 CAMPUS LOT A ST",
                "hcadAccount": "0333333000003",
                "tier": "2",
                "tierConfirmed": True,
                "trackerStatus": "Saved",
                "yearBuilt": "",
                "yearClearedByHuman": True,
                "notes": "",
                "checklist": [],
            },
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_watch_dossiers = env["saved_watch_dossiers"]
    saved_parcel_patches = env["saved_parcel_patches"]
    parcels_by_id["0222222222222"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "0222222222222",
            "hcad_num": "0222222222222",
            "related_hcads": "0222222222222",
            "primary_address": "200 LOT B ST",
            "year_built": 1950,
            "updated_at": env["next_server_iso"](),
        }
    )
    parcels_by_id["CAMPUS:RICE_DEMO"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "CAMPUS:RICE_DEMO",
            "hcad_num": "0333333000003",
            "related_hcads": "0333333000003; 0999999000002",
            "primary_address": "300 CAMPUS WAY",
            "year_built": 1912,
            "updated_at": env["next_server_iso"](),
        }
    )
    parcels_by_id.pop("0999999000002", None)
    reload_clearing_non_auth_storage(page)

    # Part 1: Reassign HCAD 0111111111111 -> 0222222222222 and blank #we-yr -> preserves 1950
    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-reassign-blank-yr']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-reassign-blank-yr']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-hcad", timeout=10000)
    wl_idx = len(saved_watch_dossiers)
    patch_idx = len(saved_parcel_patches)
    page.fill("#we-hcad", "0222222222222")
    page.fill("#we-yr", "")
    page.click("#saveEditWatchPropBtn")
    wait_until(
        page,
        lambda: any(
            d.get("id") == "smoke-wl-reassign-blank-yr" and d.get("parcelId") == "0222222222222"
            for d in saved_watch_dossiers[wl_idx:]
        ),
        "Reassigned Watchlist dossier moved to 0222222222222",
    )
    saved_reassign = next(
        d
        for d in reversed(saved_watch_dossiers[wl_idx:])
        if d.get("id") == "smoke-wl-reassign-blank-yr"
    )
    assert saved_reassign.get("yearClearedByHuman") is False
    assert parcels_by_id["0222222222222"]["year_built"] == 1950
    assert not any(
        (p.get("patch") or p).get("parcel_id") == "0222222222222"
        and (p.get("patch") or p).get("year_built") == 0
        for p in saved_parcel_patches[patch_idx:]
    )

    # Part 2: Non-campus card on Lot A (cleared) fetching sibling Lot B (0999999000002, 1934) in
    # CAMPUS:RICE_DEMO (year_built=1912) autofills Lot B's own 1934 instead of 1912 or cleared ""
    page.locator("#list .row[data-watch-id='smoke-wl-campus-sibling-fetch']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-hcad", timeout=10000)
    page.fill("#we-owner", "")
    page.fill("#we-hcad", "0999999000002")
    page.click("#fetchWatchHcadBtn")
    wait_until(
        page,
        lambda: page.locator("#we-owner").input_value() == "SAMPLE OAKDALE LLC",
        "HCAD lookup populated owner for sibling lot 0999999000002",
    )
    assert page.locator("#we-yr").input_value() == "1934"


def test_campus_vacant_single_lot_stays_suppressed_and_overlap_save_preserves_unioned_hcads(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Two cross-parcel isolation checks:
    1) A confirmed-vacant single-lot Agenda plat inside a standing CAMPUS:* row must stay
       suppressed rather than inheriting the wider campus standing year_built.
    2) Saving a [A, B] Watchlist dossier that triggers a tier sync onto an overlapping [A, C]
       Agenda plat must refresh the post-sync cloud parcel snapshot before planning any
       Watchlist-only cloud patch, preserving the unioned [A, B, C] related_hcads and year_built."""
    page = guarded_page

    def _seed_vacant_and_overlap_agenda(agenda_data: dict[str, Any]) -> None:
        cyc = agenda_data["cycles"]["2026-10-15"]
        cyc["items"][0] = {
            **cyc["items"][0],
            "app": "2026-9501",
            "hcad": "0111111111111",
            "atlas": {
                **(cyc["items"][0].get("atlas") or {}),
                "confirmedVacant": True,
                "earliestYearBuilt": 1925,
            },
        }
        cyc["reviews"].pop("2026-9501", None)
        cyc["items"][1] = {
            **cyc["items"][1],
            "app": "2026-9502",
            "hcad": "0444444000001, 0444444000003",
        }
        cyc["reviews"]["2026-9502"] = {
            "hcad": "0444444000001, 0444444000003",
            "humanEditedFields": ["hcad"],
            "tier": "2",
            "tierConfirmed": True,
            "yearBuilt": "1930",
            "updated": past_utc_iso(60),
        }

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_seed_vacant_and_overlap_agenda,
        extra_seed_props=[
            {
                "id": "smoke-wl-overlap-post-sync",
                "parcelId": "0444444000001",
                "propertyName": "Partially Overlapping Watchlist Assemblage",
                "address": "400 OVERLAP AVE",
                "hcadAccount": "0444444000001, 0444444000002",
                "tier": "2",
                "tierConfirmed": True,
                "trackerStatus": "Monitoring",
                "yearBuilt": "1930",
                "notes": "",
                "checklist": [],
            },
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    saved_watch_dossiers = env["saved_watch_dossiers"]
    parcels_by_id["CAMPUS:ST_LUKE"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "CAMPUS:ST_LUKE",
            "hcad_num": "0111111111111",
            "related_hcads": "0111111111111; 0222222222222",
            "primary_address": "100 ST LUKE WAY",
            "year_built": 1925,
            "updated_at": env["next_server_iso"](),
        }
    )
    parcels_by_id["0444444000001"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "0444444000001",
            "hcad_num": "0444444000001",
            "related_hcads": "0444444000001; 0444444000002",
            "primary_address": "400 OVERLAP AVE",
            "year_built": 1930,
            "updated_at": env["next_server_iso"](),
        }
    )
    reload_clearing_non_auth_storage(page)

    # Part 1: Confirmed-vacant single lot inside standing CAMPUS:ST_LUKE stays suppressed
    page.click("#modeAgendaBtn")
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    vacant_row = page.locator("#list .row[data-occ='2026-10-15::2026-9501']")
    vacant_row.click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-year", timeout=10000)
    assert page.locator("#wb-year").input_value() == ""
    assert "1925" not in vacant_row.inner_text()

    # Part 2: [A, B] Watchlist save with tier + year edit alongside overlapping [A, C] Agenda plat
    # must preserve unioned [A, B, C] related_hcads and year_built=1930 on cloud 0444444000001.
    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-overlap-post-sync']", timeout=10000)
    page.locator("#list .row[data-watch-id='smoke-wl-overlap-post-sync']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-yr", timeout=10000)

    patch_idx = len(saved_parcel_patches)
    wl_idx = len(saved_watch_dossiers)
    page.select_option("#we-tier", "1")
    page.fill("#we-yr", "1925")
    page.click("#saveEditWatchPropBtn")

    # Wait for #saveEditWatchPropBtn to exit edit mode and show its completion toast (which runs
    # after syncSavedWatchlistPropertyToMonitoringStores synchronously schedules/replaces any
    # cloudSyncTimers parcel patch), then wait for both the dossier and parcel RPCs to complete.
    wait_until(
        page,
        lambda: page.locator("#toggleEditWatchPropBtn").is_visible()
        and any(
            "Saved Property Information" in txt
            for txt in page.locator(".toast").all_text_contents()
        ),
        "Watchlist save exited edit mode and finished post-sync store orchestration",
    )
    wait_until(
        page,
        lambda: any(
            d.get("id") == "smoke-wl-overlap-post-sync" and d.get("yearBuilt") == "1925"
            for d in saved_watch_dossiers[wl_idx:]
        ),
        "Overlapping Watchlist dossier persisted yearBuilt=1925",
    )
    wait_until(
        page,
        lambda: any(
            (p.get("patch") or p).get("parcel_id") == "0444444000001"
            and "0444444000003" in str((p.get("patch") or p).get("related_hcads") or "")
            for p in saved_parcel_patches[patch_idx:]
        ),
        "Linked overlapping Agenda sync unioned 0444444000003 onto cloud 0444444000001",
    )
    assert (
        parcels_by_id["0444444000001"]["related_hcads"]
        == "0444444000001; 0444444000002; 0444444000003"
    )
    assert parcels_by_id["0444444000001"]["year_built"] == 1930
    assert not any(
        (p.get("patch") or p).get("parcel_id") == "0444444000001"
        and (
            (p.get("patch") or p).get("year_built") == 1925
            or (p.get("patch") or p).get("related_hcads") == "0444444000001; 0444444000002"
        )
        for p in saved_parcel_patches[patch_idx:]
    )
