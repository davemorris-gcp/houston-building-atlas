"""Preservationist UX CI Gate: permanent end-to-end Playwright guardrails for plat-monitor.html.

Locks all 6 P0 preservationist workflow invariants plus neighborhood filter deduplication,
unauthenticated read-only protection, cloud Priority Area / Historic District persistence,
and real committed dataset UX hygiene so regressions cannot ship to GitHub Pages.
"""

from __future__ import annotations

import json
from typing import Any

from playwright.sync_api import expect

from _monitoring_e2e_fixtures import (
    make_monotonic_utc_clock,
    open_evidence_details,
    open_source_conflict_details,
    reload_waiting_for_cloud_pull,
    select_agenda_unified_decision,
    setup_real_committed_data_monitoring_page,
    setup_smoke_monitoring_page,
    wait_for_parcel_year_patch,
    wait_until,
)


def _make_plat_item(
    app: str,
    name: str,
    *,
    atlas: dict[str, Any] | None = None,
    **overrides: Any,
) -> dict[str, Any]:
    """Compact archetype builder validating all override keys against the canonical plat schema."""
    item: dict[str, Any] = {
        "name": name,
        "app": app,
        "deferral": "",
        "section": "C3R",
        "type": "Class 3 subdivision preliminary replat (C3R)",
        "special": "",
        "prevSub": "SAMPLE HISTORIC ADDN",
        "landUse": "Single Family",
        "acreage": 0.2,
        "lots": 2,
        "developer": "SAMPLE DEVELOPER LLC",
        "applicant": "Sample Civil Eng",
        "org": "Sample Civil Eng",
        "superN": "GREATER EASTWOOD",
        "city": "City",
        "hd": "",
        "hcad": "",
        "pcDateIso": "2026-10-15",
        "agendaItemNo": "90",
        "onMeetingAgenda": True,
        "atlas": {
            "hcad_num": overrides.get("hcad", ""),
            "primaryAddress": "",
            "earliestYearBuilt": 0,
            "designations": [],
            **(atlas or {}),
        },
    }
    unknown_keys = set(overrides) - set(item)
    if unknown_keys:
        raise KeyError(f"Unknown _make_plat_item override keys: {sorted(unknown_keys)}")
    item.update(overrides)
    return item


def _make_hd_dpv_item() -> dict[str, Any]:
    """1923 contributing DPV inside a City Historic District (it.hd only, no atlas.designations)."""
    return _make_plat_item(
        "DPV-26083840",
        "1323 Sample Boulevard",
        section="K",
        type="Development Plat Variance (DPV)",
        prevSub="",
        lots=1,
        superN="ACRES HOME,Acres Home",
        hd="Sample Historic District",
        hcad="0530390000003",
        agendaItemNo="91",
        atlas={
            "primaryAddress": "1323 SAMPLE BLVD",
            "earliestYearBuilt": 1923,
            "owner": "SAMPLE ESTATE OWNER",
            "subdivisionMatch": "SAMPLE HISTORIC ADDN",
            "suggestedTier": "1",
        },
    )


def _make_vacant_hd_item() -> dict[str, Any]:
    """Vacant lot inside a City Historic District (unreviewed)."""
    return _make_plat_item(
        "2026-9610",
        "Sample Crockett Estates",
        section="C2",
        type="Class 2 subdivision plat (C2)",
        superN="ACRES HOME",
        hd="Sample North Historic District",
        hcad="0051290000009",
        agendaItemNo="92",
        atlas={
            "primaryAddress": "1807 SAMPLE ST",
            "earliestYearBuilt": 0,
            "confirmedVacant": True,
            "designations": ["City historic district (Sample North Historic District)"],
            "suggestedTier": "1",
        },
    )


def _make_third_ward_item() -> dict[str, Any]:
    """Unreviewed 1955 parcel in Greater Third Ward (Priority Area)."""
    return _make_plat_item(
        "2026-9620",
        "Sample Third Ward Replat",
        landUse="Multifamily",
        lots=3,
        superN="GREATER THIRD WARD",
        hcad="1172400000002",
        agendaItemNo="93",
        atlas={
            "primaryAddress": "3300 SAMPLE ALABAMA ST",
            "earliestYearBuilt": 1955,
            "superNeighborhoodMatch": "Greater Third Ward",
            "suggestedTier": "2",
        },
    )


def _open_cycle_needs_screening(
    page: Any,
    atlas_base_url: str,
    *,
    agenda_mutator: Any,
    wait_for_app: str,
    seed_auth: bool = True,
) -> dict[str, Any]:
    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=agenda_mutator,
        seed_auth=seed_auth,
    )
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="check"]').click()
    page.wait_for_selector(f"#list .row[data-occ='2026-10-15::{wait_for_app}']", timeout=10000)
    return env


def test_preservationist_gate_designated_queue_and_non_teleporting_confirm(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """P0-1, P0-2, P0-5 + Watchlist HD preservation:
    - Unconfirmed Designated plats appear in Needs Screening AND Designated with 1:1 #funnel count.
    - No competing #promoteWatchBtn renders in Automated Pre-Screen.
    - Confirming a Tier 1/2 plat adds it to Watchlist WITHOUT teleporting out of Plat Review,
      preserves it.hd / historicDistrict on the promoted dossier, and keeps explicit jump working.
    """
    page = guarded_page

    def _seed_designated_queue(agenda_data: dict[str, Any]) -> None:
        cyc2 = agenda_data["cycles"]["2026-10-15"]
        cyc2["items"].extend([_make_hd_dpv_item(), _make_vacant_hd_item()])

    env = _open_cycle_needs_screening(
        page,
        atlas_base_url,
        agenda_mutator=_seed_designated_queue,
        wait_for_app="DPV-26083840",
    )
    saved_watch_dossiers = env["saved_watch_dossiers"]

    check_tab_count = int(page.locator('#tabs [data-g="check"] .c').inner_text().strip())
    desig_tab_count = int(page.locator('#tabs [data-g="designated"] .c').inner_text().strip())
    funnel_check_count = int(page.locator('#funnel .stage[data-stage="check"] .n').inner_text().strip())
    assert desig_tab_count == 2
    assert check_tab_count >= 2
    assert funnel_check_count == check_tab_count
    assert page.locator("#list .row[data-occ='2026-10-15::DPV-26083840'][data-confirmed='0']").count() == 1
    assert page.locator("#list .row[data-occ='2026-10-15::2026-9610'][data-confirmed='0']").count() == 1

    page.locator("#list .row[data-occ='2026-10-15::DPV-26083840']").click()
    page.wait_for_selector("#parcelSignificanceCard .p0-decision-btns", timeout=10000)
    assert page.locator("#promoteWatchBtn").count() == 0, "Competing #promoteWatchBtn must not render"

    wl_before = int(page.locator("#modeWatchlistCount").inner_text().strip())
    select_agenda_unified_decision(page, "act")
    page.click("#confirmAddWatchlistBtn")

    wait_until(
        page,
        lambda: int(page.locator("#modeWatchlistCount").inner_text().strip()) == wl_before + 1
        and any(d.get("appNo") == "DPV-26083840" for d in saved_watch_dossiers),
        "Confirming DPV-26083840 must add 1 dossier to Watchlist",
    )
    assert page.locator("#modeAgendaBtn").get_attribute("aria-selected") == "true"
    assert page.locator('#tabs [data-g="check"]').is_visible()
    assert page.locator("#postActionPinnedBar").is_visible(), "Just-confirmed card must stay pinned (zero silent card-swap)"
    assert page.locator("#list .row[data-occ='2026-10-15::DPV-26083840']").count() == 0
    assert int(page.locator('#tabs [data-g="check"] .c').inner_text().strip()) == check_tab_count - 1
    assert int(page.locator('#funnel .stage[data-stage="check"] .n').inner_text().strip()) == check_tab_count - 1
    assert int(page.locator('#tabs [data-g="designated"] .c').inner_text().strip()) == 2

    promoted = next(d for d in saved_watch_dossiers if d.get("appNo") == "DPV-26083840")
    assert promoted.get("historicDistrict") == "Sample Historic District"
    assert "historic district" in str(promoted.get("designation") or "").lower()
    assert promoted.get("designation") != "None found"

    # Explicit jump button opens Watchlist dossier while retaining Binding protection
    page.locator('#tabs [data-g="designated"]').click()
    page.wait_for_selector("#list .row[data-occ='2026-10-15::DPV-26083840'][data-confirmed='1']", timeout=10000)
    page.locator("#list .row[data-occ='2026-10-15::DPV-26083840']").click()
    page.wait_for_selector("#viewLinkedWatchBtn", timeout=10000)
    page.click("#viewLinkedWatchBtn")
    wait_until(
        page,
        lambda: page.locator("#modeWatchlistBtn").get_attribute("aria-selected") == "true",
        "Explicit #viewLinkedWatchBtn click must navigate to Watchlist dossier",
    )
    page.wait_for_selector("#parcelSignificanceCard", timeout=10000)
    assert "Protection: Binding (Ch. 33 HAHC)" in page.locator("#parcelSignificanceCard").inner_text()


def test_preservationist_gate_year_built_live_sync_and_clear(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """P0-3: #r-year and #wb-year stay synchronized on standing parcels, vacant lots,
    live edits (without focus loss), and explicit clears (persisting year_built=0)."""
    page = guarded_page

    def _seed_year_sync_items(agenda_data: dict[str, Any]) -> None:
        cyc2 = agenda_data["cycles"]["2026-10-15"]
        cyc2["items"].extend(
            [
                _make_vacant_hd_item(),
                _make_plat_item(
                    "2026-9615",
                    "Sample Standing Cottage Replat",
                    hcad="0888111000001",
                    agendaItemNo="94",
                    atlas={
                        "primaryAddress": "1942 SAMPLE COTTAGE ST",
                        "earliestYearBuilt": 1942,
                        "suggestedTier": "2",
                    },
                ),
            ]
        )

    env = _open_cycle_needs_screening(
        page,
        atlas_base_url,
        agenda_mutator=_seed_year_sync_items,
        wait_for_app="2026-9615",
    )
    saved_parcel_patches = env["saved_parcel_patches"]

    # Vacant Historic District parcel starts blank in consolidated #wb-year (no duplicate #r-year)
    page.locator("#list .row[data-occ='2026-10-15::2026-9610']").click()
    open_source_conflict_details(page)
    assert page.locator("#r-year").count() == 0, "Duplicate #r-year must be retired in Phase 0"
    assert page.locator("#wb-year").input_value() == ""

    # Scenario-owned standing parcel starts at 1942 in #wb-year and preserves focus on edit + clear
    page.locator("#list .row[data-occ='2026-10-15::2026-9615']").click()
    open_source_conflict_details(page)
    assert page.locator("#wb-year").input_value() == "1942"

    page.locator("#wb-year").click()
    page.fill("#wb-year", "1939")
    assert page.evaluate("() => document.activeElement?.id || ''") == "wb-year"
    assert page.locator("#wb-year").input_value() == "1939"

    patch_idx = len(saved_parcel_patches)
    page.fill("#wb-year", "")
    assert page.locator("#wb-year").input_value() == ""
    page.click("#saveParcelCorrectionsBtn")
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        "0888111000001",
        0,
        "Clearing #wb-year must persist strict year_built=0",
    )
    assert page.locator("#wb-year").input_value() == ""


def test_preservationist_gate_binding_hd_codesignation_persistence(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """P0-4: Contributing City Historic District plats render Binding protection, auto-detected
    designation header chip (retiring legacy #r-des), and Staff-only internal #wb-designation-note
    without clobbering machine-owned designation_summary or binding protection_level."""
    page = guarded_page
    env = _open_cycle_needs_screening(
        page,
        atlas_base_url,
        agenda_mutator=lambda data: data["cycles"]["2026-10-15"]["items"].append(_make_hd_dpv_item()),
        wait_for_app="DPV-26083840",
    )
    saved_parcel_patches = env["saved_parcel_patches"]

    page.locator("#list .row[data-occ='2026-10-15::DPV-26083840']").click()
    page.wait_for_selector("#parcelSignificanceCard", timeout=10000)
    open_source_conflict_details(page)
    sig_card_text = page.locator("#parcelSignificanceCard").inner_text()
    assert "Protection: Binding (Ch. 33 HAHC)" in sig_card_text
    assert page.locator("#psc-contrib-ov option:checked").inner_text().strip() == "Auto (Original to priority area block)"
    assert page.locator("#r-des").count() == 0, "Legacy #r-des dropdown must be retired in Phase 0"
    assert "City historic district (Sample Historic District)" in page.locator(".p0-header-chips").inner_text()
    assert page.locator("#wb-year").input_value() == "1923"

    hd_patch_start = len(saved_parcel_patches)
    page.fill("#wb-designation-note", "Good Brick Award")
    page.click("#saveParcelCorrectionsBtn")
    wait_until(
        page,
        lambda: any(
            (p.get("patch") or {}).get("parcel_id") == "0530390000003"
            and (p.get("patch") or {}).get("designation_note") == "Good Brick Award"
            for p in saved_parcel_patches[hd_patch_start:]
        ),
        "Editing #wb-designation-note on HD plat must sync designation_note while keeping binding protection",
    )
    hd_patch = next(
        (p.get("patch") or {})
        for p in reversed(saved_parcel_patches[hd_patch_start:])
        if (p.get("patch") or {}).get("parcel_id") == "0530390000003"
    )
    assert "City historic district (Sample Historic District)" in str(
        hd_patch.get("designation_summary") or ""
    )
    assert hd_patch.get("protection_level") == "binding"
    assert hd_patch.get("subdivision_name") == "SAMPLE HISTORIC ADDN"


def test_preservationist_gate_vacant_hd_non_contributing(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """P0-4 & UT-1: Vacant lot inside a City Historic District renders Binding protection,
    neutral HD infill chip (never Closed suggestion), and Auto (Not original to block)."""
    page = guarded_page
    _open_cycle_needs_screening(
        page,
        atlas_base_url,
        agenda_mutator=lambda data: data["cycles"]["2026-10-15"]["items"].append(_make_vacant_hd_item()),
        wait_for_app="2026-9610",
    )
    page.locator("#list .row[data-occ='2026-10-15::2026-9610']").click()
    page.wait_for_selector("#parcelSignificanceCard", timeout=10000)
    vac_text = page.locator("#parcelSignificanceCard").inner_text()
    assert "Protection: Binding (Ch. 33 HAHC)" in vac_text
    assert page.locator("#psc-contrib-ov option:checked").inner_text().strip() == "Auto (Not original to block)"
    assert page.locator('[data-vacant-binding-hd-chip="1"]').is_visible()
    assert page.locator('[data-vacant-suggested-chip="1"]').count() == 0
    assert page.locator('[data-vacant-suggestion="1"]').count() == 0


def test_preservationist_gate_priority_area_attention_and_confirm_persistence(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """P0-4: Priority Area neighborhoods render Original to priority area block, omit client-inferred
    area_ids on unhydrated wire patches so the server infers area_ids from super_neighborhood
    without clobbering server overrides, and preserve hydrated area_ids on Watch confirmation."""
    page = guarded_page
    env = _open_cycle_needs_screening(
        page,
        atlas_base_url,
        agenda_mutator=lambda data: data["cycles"]["2026-10-15"]["items"].append(_make_third_ward_item()),
        wait_for_app="2026-9620",
    )
    saved_parcel_patches = env["saved_parcel_patches"]
    parcels_by_id = env["parcels_by_id"]

    page.locator("#list .row[data-occ='2026-10-15::2026-9620']").click()
    page.wait_for_selector("#parcelSignificanceCard", timeout=10000)
    open_source_conflict_details(page)
    tw_text = page.locator("#parcelSignificanceCard").inner_text()
    assert "Priority Area (<= 1976)" in tw_text
    assert page.locator("#psc-contrib-ov option:checked").inner_text().strip() == "Auto (Original to priority area block)"
    assert "Outside Tracked Area" not in tw_text
    assert page.locator("#wb-year").input_value() == "1955"

    patch_start = len(saved_parcel_patches)
    page.fill("#wb-name", "Third Ward Sample Bungalow")
    page.click("#saveParcelCorrectionsBtn")
    wait_until(
        page,
        lambda: any(
            (p.get("patch") or {}).get("parcel_id") == "1172400000002"
            and "THIRD WARD" in str((p.get("patch") or {}).get("super_neighborhood") or "").upper()
            and not (p.get("patch") or {}).get("area_ids")
            for p in saved_parcel_patches[patch_start:]
        ),
        "Unhydrated Priority Area save must send super_neighborhood without client-inferred area_ids",
    )
    wait_until(
        page,
        lambda: "Synced parcel decision" in page.locator("#savedNote").inner_text(),
        "Browser must receive and hydrate the server-inferred parcel response before confirm",
    )
    persisted = parcels_by_id.get("1172400000002") or {}
    assert "area:priority:third_ward" in str(persisted.get("area_ids") or "")
    assert persisted.get("contributing_status") == "contributing"
    assert persisted.get("attention_level") == "watch"

    confirm_patch_start = len(saved_parcel_patches)
    page.fill("#parcelScreeningNotesInput", "Priority area contributing context note")
    select_agenda_unified_decision(page, "watch")
    page.click("#confirmAddWatchlistBtn")
    wait_until(
        page,
        lambda: any(
            (p.get("patch") or {}).get("parcel_id") == "1172400000002"
            and "area:priority:third_ward" in str((p.get("patch") or {}).get("area_ids") or "")
            and "THIRD WARD" in str((p.get("patch") or {}).get("super_neighborhood") or "").upper()
            for p in saved_parcel_patches[confirm_patch_start:]
        ),
        "Agenda Watch confirmation must preserve hydrated area_ids and super_neighborhood",
    )
    confirmed_persisted = parcels_by_id.get("1172400000002") or {}
    assert "area:priority:third_ward" in str(confirmed_persisted.get("area_ids") or "")
    assert confirmed_persisted.get("contributing_status") == "contributing"
    # Phase 0 unified Watch decision honors explicit Watch attention deterministically
    assert confirmed_persisted.get("attention_level") == "watch"


def test_preservationist_gate_linked_agenda_r_des_reset_clears_cloud(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Editing then clearing Staff internal #wb-designation-note on a linked Watchlist plat
    persists and clears designation_note cleanly without disturbing auto-detected designation_summary."""
    page = guarded_page
    next_iso = make_monotonic_utc_clock()
    linked_tw = _make_third_ward_item()
    watchlist_by_id = [
        {
            "id": "gate-wl-tw-reset",
            "parcelId": "1172400000002",
            "appNo": "2026-9620",
            "propertyName": "Sample Third Ward Replat",
            "address": "3300 SAMPLE ALABAMA ST",
            "hcadAccount": "1172400000002",
            "yearBuilt": "1955",
            "neighborhood": "Greater Third Ward",
            "tier": "2",
            "tierConfirmed": True,
            "trackerStatus": "Monitoring",
            "updatedAt": next_iso(),
        }
    ]
    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=lambda data: data["cycles"]["2026-10-15"]["items"].append(linked_tw),
        extra_seed_props=watchlist_by_id,
    )
    saved_parcel_patches = env["saved_parcel_patches"]

    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.wait_for_selector("#list .row[data-occ='2026-10-15::2026-9620']", timeout=10000)
    page.locator("#list .row[data-occ='2026-10-15::2026-9620']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-designation-note", timeout=10000)

    page.fill("#wb-designation-note", "Good Brick Award")
    page.click("#saveParcelCorrectionsBtn")
    wait_until(
        page,
        lambda: env["parcels_by_id"].get("1172400000002", {}).get("designation_note") == "Good Brick Award",
        "#wb-designation-note must persist Good Brick Award",
    )
    reset_patch_start = len(saved_parcel_patches)
    open_source_conflict_details(page)
    page.fill("#wb-designation-note", "")
    page.click("#saveParcelCorrectionsBtn")
    wait_until(
        page,
        lambda: page.locator("#wb-designation-note").input_value() == ""
        and any(
            (p.get("patch") or {}).get("parcel_id") == "1172400000002"
            and (p.get("patch") or {}).get("designation_note") == ""
            for p in saved_parcel_patches[reset_patch_start:]
        ),
        "Clearing #wb-designation-note must stay cleared and sync empty designation_note to cloud",
    )


def test_preservationist_gate_neighborhood_filter_deduplication(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """#fNeighborhood collapses mixed-case, comma-joined, and slash-spacing variants cleanly."""
    page = guarded_page

    def _seed_dirty_neighborhood_variants(agenda_data: dict[str, Any]) -> None:
        cyc2 = agenda_data["cycles"]["2026-10-15"]
        cyc1 = agenda_data["cycles"]["2026-10-01"]
        cyc2["items"].extend(
            [
                _make_plat_item(
                    "2026-9650",
                    "Sample OST Variant One",
                    hcad="0777777000001",
                    superN="GREATER OST / SOUTH UNION",
                    agendaItemNo="96",
                    atlas={
                        "primaryAddress": "2100 SAMPLE OST ST",
                        "earliestYearBuilt": 1951,
                        "superNeighborhoodMatch": "Greater OST / South Union",
                    },
                ),
                _make_plat_item(
                    "2026-9651",
                    "Sample OST Variant Two",
                    hcad="0777777000002",
                    superN="Greater OST/South Union",
                    agendaItemNo="97",
                    atlas={
                        "primaryAddress": "2200 SAMPLE OST ST",
                        "earliestYearBuilt": 1952,
                        "superNeighborhoodMatch": "Greater OST / South Union",
                    },
                ),
                _make_hd_dpv_item(),
            ]
        )
        cyc1["items"].append(
            _make_plat_item(
                "2026-9400",
                "Sample Kingwood Prior Cycle Plat",
                pcDateIso="2026-10-01",
                hcad="0888888000001",
                superN="KINGWOOD AREA,Kingwood Area",
                agendaItemNo="42",
                atlas={
                    "primaryAddress": "400 SAMPLE KINGWOOD DR",
                    "earliestYearBuilt": 1972,
                    "superNeighborhoodMatch": "Kingwood Area",
                },
            )
        )

    _open_cycle_needs_screening(
        page,
        atlas_base_url,
        agenda_mutator=_seed_dirty_neighborhood_variants,
        wait_for_app="2026-9650",
    )

    page.select_option("#cycleSelect", "all")
    page.locator('#tabs [data-g="all"]').click()
    wait_until(
        page,
        lambda: "KINGWOOD AREA"
        in page.evaluate(
            "() => Array.from(document.querySelectorAll('#fNeighborhood option')).map(o => o.value)"
        ),
        "All Recent Cycles must hydrate prior-cycle neighborhood options",
    )
    nb_options = page.evaluate(
        "() => Array.from(document.querySelectorAll('#fNeighborhood option')).map(o => o.value).filter(Boolean)"
    )
    assert "ACRES HOME,Acres Home" not in nb_options
    assert "Greater OST/South Union" not in nb_options
    assert "KINGWOOD AREA,Kingwood Area" not in nb_options
    assert nb_options == [
        "ACRES HOME",
        "GREATER EASTWOOD",
        "GREATER OST / SOUTH UNION",
        "KINGWOOD AREA",
    ]

    page.select_option("#fNeighborhood", "GREATER OST / SOUTH UNION")
    wait_until(
        page,
        lambda: set(
            page.evaluate(
                "() => Array.from(document.querySelectorAll('#list .row')).map(r => r.dataset.occ)"
            )
        )
        == {"2026-10-15::2026-9650", "2026-10-15::2026-9651"},
        "Canonical neighborhood filter must match both raw casing/spacing scenario variants",
    )


def test_preservationist_gate_unauthenticated_read_only_lock(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """P0-6: When signed out, ALL Your Review inputs/selects/radios/confirm buttons,
    missing-HCAD inline resolver controls (#r-hcad-inline & lookup button), and Pass 1
    screen-out override buttons (#overrideScreenOutBtn) must be disabled, and signing in
    cleanly unlocks all three control groups."""
    page = guarded_page

    def _seed_with_missing_hcad_and_screened_out(agenda_data: dict[str, Any]) -> None:
        cyc2 = agenda_data["cycles"]["2026-10-15"]
        cyc2["items"].extend(
            [
                # Missing-HCAD filing in Needs Screening to exercise .mh-inline-fieldset read-only lock
                _make_plat_item("2026-9630", "Sample Blank HCAD Replat", hcad="", agendaItemNo="94"),
                # Screened-out Street Dedication filing to exercise #overrideScreenOutBtn read-only lock
                _make_plat_item(
                    "2026-9640",
                    "Sample Utility Street Dedication",
                    section="C2",
                    type="Street Dedication Plat",
                    prevSub="",
                    landUse="Street",
                    lots=0,
                    superN="KINGWOOD AREA",
                    hcad="",
                    agendaItemNo="95",
                ),
            ]
        )

    _open_cycle_needs_screening(
        page,
        atlas_base_url,
        agenda_mutator=_seed_with_missing_hcad_and_screened_out,
        wait_for_app="2026-9630",
        seed_auth=False,
    )
    page.locator("#list .row[data-occ='2026-10-15::2026-9630']").click()
    page.wait_for_selector("#parcelSignificanceCard", timeout=10000)

    lock_state = page.evaluate(
        """() => ({
            unifiedDecisionBtns: document.querySelectorAll('[data-unified-decision]').length,
            confSigButtons: document.querySelectorAll('[data-parcel-conf-sig]').length,
            confirmBtns: document.querySelectorAll('#confirmUnifiedDecisionBtn, #confirmAddWatchlistBtn, #sendScreenerSuggestionBtn').length,
            correctionsCardCount: document.querySelectorAll('#sourceConflictWritebackCard').length,
            staffOnlyCards: document.querySelectorAll('#staffOnlyStrategyCard').length,
            hasSignInPrompt: Boolean(document.querySelector('#parcelSignificanceCard [data-open-staff-auth="1"]')),
        })"""
    )
    assert lock_state["unifiedDecisionBtns"] == 0
    assert lock_state["confSigButtons"] == 0
    assert lock_state["confirmBtns"] == 0
    assert lock_state["correctionsCardCount"] == 0
    assert lock_state["staffOnlyCards"] == 0
    assert lock_state["hasSignInPrompt"] is True

    # F5: Pass 1 Screen-Out override button is strictly hidden when signed out
    page.locator('#tabs [data-g="out"]').click()
    page.wait_for_selector("#list .row[data-occ='2026-10-15::2026-9640']", timeout=10000)
    page.locator("#list .row[data-occ='2026-10-15::2026-9640']").click()
    expect(page.locator("#overrideScreenOutBtn")).to_have_count(0, timeout=10000)

    # Signing in via the inline prompt unlocks #overrideScreenOutBtn, Decision Panel, and Corrections HCAD Lookup
    page.locator('#parcelSignificanceCard [data-open-staff-auth="1"]').click()
    page.wait_for_selector("#sa-email", timeout=5000)
    page.fill("#sa-email", "staff@preservation.example.org")
    page.fill("#sa-passkey", "test-passkey-2026")
    page.click("#saVerify")
    expect(page.locator(".modal-back")).to_have_count(0, timeout=10000)
    expect(page.locator("#overrideScreenOutBtn")).to_be_enabled(timeout=10000)
    expect(page.locator("[data-unified-decision]")).to_have_count(5)
    page.locator('#tabs [data-g="check"]').click()
    page.wait_for_selector("#list .row[data-occ='2026-10-15::2026-9630']", timeout=10000)
    page.locator("#list .row[data-occ='2026-10-15::2026-9630']").click()
    open_source_conflict_details(page)
    expect(page.locator("#wb-hcad-input")).to_be_enabled()
    expect(page.locator("#sourceConflictWritebackCard button[data-lookup-multi-hcad]")).to_be_enabled()


def test_preservationist_gate_real_data_zero_horizontal_overflow(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Real committed plat_agenda_monitor.json must render with zero horizontal overflow across
    Plat Review, Watchlist, and What's New at both 1440x900 and 1280x800 laptop viewports."""
    page = guarded_page
    setup_real_committed_data_monitoring_page(page, atlas_base_url, viewport=(1440, 900))

    for width, height in ((1440, 900), (1280, 800)):
        page.set_viewport_size({"width": width, "height": height})
        for mode_btn in ("#modeAgendaBtn", "#modeWatchlistBtn", "#modeActivityBtn"):
            page.click(mode_btn)
            wait_until(
                page,
                lambda b=mode_btn: page.locator(b).get_attribute("aria-selected") == "true",
                f"Mode button {mode_btn} must become active",
            )
            ov = page.evaluate(
                "() => document.documentElement.scrollWidth - document.documentElement.clientWidth"
            )
            assert ov <= 0, f"Horizontal overflow ({ov}px) on {mode_btn} at {width}x{height}"


def test_preservationist_gate_real_data_designated_queue_and_neighborhood_hygiene(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Audit real committed plat_agenda_monitor.json queue and filter invariants:
    - #funnel Needs Screening stage matches Needs Screening tab count 1:1.
    - Every unconfirmed (data-confirmed='0') Designated item appears in Needs Screening.
    - #fNeighborhood across All Recent Cycles has zero comma-joined or case/spacing duplicates.
    """
    page = guarded_page
    setup_real_committed_data_monitoring_page(page, atlas_base_url)

    check_tab_cnt = int(page.locator('#tabs [data-g="check"] .c').inner_text().strip())
    funnel_check_cnt = int(
        page.locator('#funnel .stage[data-stage="check"] .n').inner_text().strip()
    )
    assert funnel_check_cnt == check_tab_cnt

    page.locator('#tabs [data-g="designated"]').click()
    wait_until(
        page,
        lambda: page.locator('#tabs [data-g="designated"]').get_attribute("aria-selected") == "true",
        "Designated tab must activate",
    )
    unconfirmed_desig_occs = page.evaluate(
        '() => Array.from(document.querySelectorAll(\'#list .row[data-confirmed="0"]\')).map(r => r.dataset.occ).filter(Boolean)'
    )
    page.locator('#tabs [data-g="check"]').click()
    wait_until(
        page,
        lambda: page.locator('#tabs [data-g="check"]').get_attribute("aria-selected") == "true",
        "Needs Screening tab must activate",
    )
    check_occs = set(
        page.evaluate(
            "() => Array.from(document.querySelectorAll('#list .row')).map(r => r.dataset.occ).filter(Boolean)"
        )
    )
    for occ in unconfirmed_desig_occs:
        assert occ in check_occs, f"Unconfirmed Designated plat {occ} missing from Needs Screening on real data"

    page.select_option("#cycleSelect", "all")
    wait_until(
        page,
        lambda: page.evaluate("() => document.querySelectorAll('#fNeighborhood option').length > 1"),
        "Real #fNeighborhood dropdown must populate across All Recent Cycles",
    )
    real_nbs = page.evaluate(
        "() => Array.from(document.querySelectorAll('#fNeighborhood option')).map(o => o.value).filter(Boolean)"
    )
    assert len(real_nbs) > 0
    for nb in real_nbs:
        assert "," not in nb, f"Raw comma-joined duplicate neighborhood leaked into #fNeighborhood: {nb!r}"
        assert nb == nb.strip().upper(), f"Non-canonical casing in #fNeighborhood: {nb!r}"
        assert "/" not in nb or " / " in nb, f"Unspaced slash variant in #fNeighborhood: {nb!r}"
    assert len(real_nbs) == len(set(real_nbs)), (
        f"Duplicate neighborhoods detected in #fNeighborhood: {real_nbs}"
    )


def test_preservationist_gate_real_data_watchlist_draft_isolation(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Unsaved Watchlist form drafts never leak across property switches on the real bundle."""
    page = guarded_page
    next_iso = make_monotonic_utc_clock()
    watchlist_by_id = {
        "gate-wl-1": {
            "id": "gate-wl-1",
            "parcelId": "0999999000101",
            "propertyName": "Gate Watchlist One",
            "address": "101 SAMPLE HEIGHTS BLVD",
            "hcadAccount": "0999999000101",
            "yearBuilt": "1924",
            "tier": "1",
            "tierConfirmed": True,
            "trackerStatus": "Active / High Priority",
            "notes": "Seeded gate property 1",
            "updatedAt": next_iso(),
        },
        "gate-wl-2": {
            "id": "gate-wl-2",
            "parcelId": "0999999000102",
            "propertyName": "Gate Watchlist Two",
            "address": "202 SAMPLE MONTROSE ST",
            "hcadAccount": "0999999000102",
            "yearBuilt": "1932",
            "tier": "2",
            "tierConfirmed": True,
            "trackerStatus": "Monitoring",
            "notes": "Seeded gate property 2",
            "updatedAt": next_iso(),
        },
    }
    setup_real_committed_data_monitoring_page(
        page,
        atlas_base_url,
        watchlist_by_id=watchlist_by_id,
    )
    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='gate-wl-1']", timeout=10000)
    page.locator("#list .row[data-watch-id='gate-wl-1']").click()
    page.wait_for_selector("#toggleEditWatchPropBtn", timeout=10000)
    page.wait_for_selector("#newDocLabel", timeout=10000)
    page.fill("#newDocLabel", "UNSAVED_DOC_DRAFT_ONE")
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-name", timeout=10000)
    page.fill("#we-name", "UNSAVED_GATE_DRAFT_ONE")

    # Switch to gate-wl-2 and verify BOTH cached doc drafts and the mounted #we-name input stay isolated
    page.locator("#list .row[data-watch-id='gate-wl-2']").click()
    expect(page.locator("#detail")).to_have_attribute("data-rendered-watch-id", "gate-wl-2", timeout=10000)
    expect(page.locator("#newDocLabel")).to_have_value("")
    page.click("#toggleEditWatchPropBtn")
    expect(page.locator("#we-name")).to_have_value("Gate Watchlist Two", timeout=10000)

    # Switch back to gate-wl-1 and confirm its allowlisted cached draft stayed strictly scoped to gate-wl-1
    page.locator("#list .row[data-watch-id='gate-wl-1']").click()
    expect(page.locator("#detail")).to_have_attribute("data-rendered-watch-id", "gate-wl-1", timeout=10000)
    expect(page.locator("#newDocLabel")).to_have_value("UNSAVED_DOC_DRAFT_ONE")
    page.click("#toggleEditWatchPropBtn")
    expect(page.locator("#we-name")).to_have_value("Gate Watchlist One", timeout=10000)


def test_preservationist_gate_watchlist_designation_downgrade_and_neighborhood_sync(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Direct Watchlist #we-desig downgrades and #we-nb Priority Area edits update
    #parcelSignificanceCard immediately without reverting to stale cloud Parcels rows and emit
    the updated fields in upsert_parcel_decision."""
    page = guarded_page
    next_iso = make_monotonic_utc_clock()
    hcad = "0530390000777"
    watchlist_by_id = {
        "gate-wl-desig": {
            "id": "gate-wl-desig",
            "parcelId": hcad,
            "propertyName": "Sample Downgrade Watchlist House",
            "address": "777 SAMPLE WATCH BLVD",
            "hcadAccount": hcad,
            "yearBuilt": "1938",
            "designation": "Protected Landmark",
            "protectionLevel": "binding",
            "neighborhood": "Midtown",
            "tier": "1",
            "tierConfirmed": True,
            "trackerStatus": "Active / High Priority",
            "notes": "Seeded Protected Landmark watchlist dossier",
            "updatedAt": next_iso(),
        }
    }
    parcels_by_id = {
        hcad: {
            "parcel_id": hcad,
            "hcad_num": hcad,
            "primary_address": "777 SAMPLE WATCH BLVD",
            "year_built": 1938,
            "designation_summary": "Protected Landmark",
            "protection_level": "binding",
            "area_ids": "",
            "review_status": "assessed",
            "significance_level": "high",
            "threat_stage": 3,
            "advocacy_status": "monitoring",
            "updated_at": next_iso(),
        }
    }
    env = setup_real_committed_data_monitoring_page(
        page,
        atlas_base_url,
        watchlist_by_id=watchlist_by_id,
        parcels_by_id=parcels_by_id,
    )
    saved_parcel_patches = env["saved_parcel_patches"]

    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='gate-wl-desig']", timeout=10000)
    page.locator("#list .row[data-watch-id='gate-wl-desig']").click()
    page.wait_for_selector("#parcelSignificanceCard", timeout=10000)
    assert "Protection: Binding (Ch. 33 HAHC)" in page.locator("#parcelSignificanceCard").inner_text()

    patch_start = len(saved_parcel_patches)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-desig", timeout=10000)
    page.fill("#we-desig", "Good Brick Award")
    page.fill("#we-nb", "Acres Home")
    page.click("#saveEditWatchPropBtn")

    wait_until(
        page,
        lambda: "Protection: Unprotected" in page.locator("#parcelSignificanceCard").inner_text()
        and "Priority Area (<= 1976)" in page.locator("#parcelSignificanceCard").inner_text(),
        "Watchlist #we-desig downgrade and #we-nb edit must immediately reflect in #parcelSignificanceCard",
    )
    wait_until(
        page,
        lambda: any(
            (p.get("patch") or {}).get("parcel_id") == hcad
            and (p.get("patch") or {}).get("designation_summary") == "Good Brick Award"
            and (p.get("patch") or {}).get("protection_level") == "none"
            and "area:priority:acres_homes" in str((p.get("patch") or {}).get("area_ids") or "")
            for p in saved_parcel_patches[patch_start:]
        ),
        "Watchlist #we-desig and #we-nb edits must sync to cloud Parcels via upsert_parcel_decision",
    )

    # Editing #we-nb back out of the Priority Area (Acres Home -> Midtown) must clear persisted area_ids
    exit_patch_start = len(saved_parcel_patches)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-nb", timeout=10000)
    page.fill("#we-nb", "Midtown")
    page.click("#saveEditWatchPropBtn")

    wait_until(
        page,
        lambda: "Priority Area (<= 1976)" not in page.locator("#parcelSignificanceCard").inner_text()
        and page.locator("#psc-contrib-ov").count() == 0,
        "Moving #we-nb out of a Priority Area must hide Priority Area badge & #psc-contrib-ov in #parcelSignificanceCard",
    )
    wait_until(
        page,
        lambda: any(
            (p.get("patch") or {}).get("parcel_id") == hcad
            and (p.get("patch") or {}).get("replace_area_ids") is True
            and (p.get("patch") or {}).get("area_ids") == ""
            for p in saved_parcel_patches[exit_patch_start:]
        ),
        "Moving #we-nb out of a Priority Area must emit replace_area_ids=true with area_ids=''",
    )
    assert env["parcels_by_id"][hcad].get("area_ids") == "none"


def test_preservationist_gate_linked_agenda_priority_exit_persists_across_reload(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Exiting or clearing #we-nb on a Watchlist dossier linked to an Agenda item with Priority-Area
    superN/prevSub/subdivisionMatch persists area_ids='none', omits subdivision_name on
    replace_area_ids patches, and stays Outside Tracked Area across Agenda view and reload."""
    page = guarded_page
    next_iso = make_monotonic_utc_clock()
    hcad = "0530390000788"
    app_no = "2026-9888"
    linked_item = _make_plat_item(
        app_no,
        "Sample Linked Priority Exit Replat",
        prevSub="SUNNYSIDE",
        superN="GREATER THIRD WARD",
        hcad=hcad,
        agendaItemNo="98",
        atlas={
            "primaryAddress": "788 SAMPLE SUNNYSIDE ST",
            "earliestYearBuilt": 1948,
            "superNeighborhoodMatch": "Greater Third Ward",
            "subdivisionMatch": "SUNNYSIDE",
            "suggestedTier": "2",
        },
    )
    watchlist_by_id = {
        "gate-wl-linked-exit": {
            "id": "gate-wl-linked-exit",
            "parcelId": hcad,
            "appNo": app_no,
            "propertyName": "Sample Linked Priority Exit Replat",
            "address": "788 SAMPLE SUNNYSIDE ST",
            "hcadAccount": hcad,
            "yearBuilt": "1948",
            "neighborhood": "Greater Third Ward",
            "superNeighborhoodMatch": "Greater Third Ward",
            "subdivisionMatch": "SUNNYSIDE",
            "tier": "2",
            "tierConfirmed": True,
            "trackerStatus": "Monitoring",
            "notes": "Seeded linked Priority Area dossier",
            "updatedAt": next_iso(),
        }
    }
    parcels_by_id = {
        hcad: {
            "parcel_id": hcad,
            "hcad_num": hcad,
            "primary_address": "788 SAMPLE SUNNYSIDE ST",
            "year_built": 1948,
            "subdivision_name": "SUNNYSIDE",
            "area_ids": "area:priority:third_ward",
            "review_status": "assessed",
            "significance_level": "moderate",
            "threat_stage": 3,
            "advocacy_status": "monitoring",
            "updated_at": next_iso(),
        }
    }
    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=lambda payload: payload["cycles"]["2026-10-15"]["items"].insert(0, linked_item),
        extra_seed_props=list(watchlist_by_id.values()),
        extra_parcels_by_id=parcels_by_id,
    )
    saved_parcel_patches = env["saved_parcel_patches"]

    # 1. Edit #we-nb out of Greater Third Ward -> Midtown on Watchlist
    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#list .row[data-watch-id='gate-wl-linked-exit']", timeout=10000)
    page.locator("#list .row[data-watch-id='gate-wl-linked-exit']").click()
    page.wait_for_selector("#parcelSignificanceCard", timeout=10000)
    assert "Priority Area (<= 1976)" in page.locator("#parcelSignificanceCard").inner_text()

    patch_start = len(saved_parcel_patches)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-nb", timeout=10000)
    page.fill("#we-nb", "Midtown")
    page.click("#saveEditWatchPropBtn")

    wait_until(
        page,
        lambda: "Priority Area (<= 1976)" not in page.locator("#parcelSignificanceCard").inner_text()
        and page.locator("#psc-contrib-ov").count() == 0,
        "Linked Watchlist #we-nb edit out of Priority Area must immediately hide Priority Area badge",
    )
    wait_until(
        page,
        lambda: any(
            (p.get("patch") or {}).get("parcel_id") == hcad
            and (p.get("patch") or {}).get("replace_area_ids") is True
            and (p.get("patch") or {}).get("area_ids") == ""
            and "subdivision_name" not in (p.get("patch") or {})
            for p in saved_parcel_patches[patch_start:]
        ),
        "Linked Watchlist #we-nb Priority Area exit must emit replace_area_ids=true with area_ids='' and without subdivision_name",
    )
    assert env["parcels_by_id"][hcad].get("area_ids") == "none"

    # 2. Clear #we-nb completely -> must remain Outside Tracked Area even with platItem.superN/prevSub
    clear_start = len(saved_parcel_patches)
    page.click("#toggleEditWatchPropBtn")
    page.wait_for_selector("#we-nb", timeout=10000)
    page.fill("#we-nb", "")
    page.click("#saveEditWatchPropBtn")

    wait_until(
        page,
        lambda: "Priority Area (<= 1976)" not in page.locator("#parcelSignificanceCard").inner_text()
        and page.locator("#psc-contrib-ov").count() == 0,
        "Clearing #we-nb on linked Priority Area dossier must stay outside tracked areas",
    )
    wait_until(
        page,
        lambda: any(
            (p.get("patch") or {}).get("parcel_id") == hcad
            and (p.get("patch") or {}).get("replace_area_ids") is True
            and (p.get("patch") or {}).get("area_ids") == ""
            for p in saved_parcel_patches[clear_start:]
        ),
        "Clearing #we-nb must emit replace_area_ids=true with area_ids='' so cloud Parcels keeps 'none'",
    )
    assert env["parcels_by_id"][hcad].get("area_ids") == "none"

    # 3. Switch to Agenda mode and reload -> must stay outside tracked areas without resurrection
    page.click("#modeAgendaBtn")
    page.wait_for_selector("#cycleSelect", timeout=10000)
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.wait_for_selector(f"#list .row[data-occ='2026-10-15::{app_no}']", timeout=10000)
    page.locator(f"#list .row[data-occ='2026-10-15::{app_no}']").click()
    page.wait_for_selector("#parcelSignificanceCard", timeout=10000)
    assert "Priority Area (<= 1976)" not in page.locator("#parcelSignificanceCard").inner_text()
    assert page.locator("#psc-contrib-ov").count() == 0

    page.reload(wait_until="domcontentloaded")
    page.wait_for_selector("#app:not(.hidden)", timeout=15000)
    page.wait_for_selector("#cycleSelect", timeout=10000)
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.wait_for_selector(f"#list .row[data-occ='2026-10-15::{app_no}']", timeout=10000)
    page.locator(f"#list .row[data-occ='2026-10-15::{app_no}']").click()
    page.wait_for_selector("#parcelSignificanceCard", timeout=10000)
    assert "Priority Area (<= 1976)" not in page.locator("#parcelSignificanceCard").inner_text()
    assert page.locator("#psc-contrib-ov").count() == 0


def test_preservationist_gate_agenda_r_des_reset_enables_lookup_ages(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Lookup Ages inside the permanent Corrections drawer auto-populates newly discovered
    City Historic District protection into header chips and #parcelSignificanceCard."""
    page = guarded_page
    next_iso = make_monotonic_utc_clock()
    hcad = "0530390000789"
    app_no = "2026-9889"
    linked_item = _make_plat_item(
        app_no,
        "Sample Reset Lookup Replat",
        prevSub="SAMPLE SUBD",
        superN="MIDTOWN",
        hcad=hcad,
        agendaItemNo="99",
        atlas={
            "primaryAddress": "789 SAMPLE LOOKUP ST",
            "earliestYearBuilt": 1930,
            "suggestedTier": "2",
        },
    )
    watchlist_by_id = {
        "gate-wl-reset-lookup": {
            "id": "gate-wl-reset-lookup",
            "parcelId": hcad,
            "appNo": app_no,
            "propertyName": "Sample Reset Lookup Replat",
            "address": "789 SAMPLE LOOKUP ST",
            "hcadAccount": hcad,
            "yearBuilt": "1930",
            "neighborhood": "Midtown",
            "tier": "2",
            "tierConfirmed": True,
            "trackerStatus": "Monitoring",
            "updatedAt": next_iso(),
        }
    }
    setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=lambda payload: payload["cycles"]["2026-10-15"]["items"].insert(0, linked_item),
        extra_seed_props=list(watchlist_by_id.values()),
    )

    lookup_fc = json.dumps(
        {
            "type": "FeatureCollection",
            "features": [
                {
                    "type": "Feature",
                    "properties": {
                        "hcad_num": hcad,
                        "address": "789 SAMPLE LOOKUP ST",
                        "year_built": 1930,
                        "historic_district": "Old Sixth Ward",
                    },
                    "geometry": None,
                }
            ],
        }
    ).encode("utf-8")
    page.route(
        "**/public/data/buildings.geojson*",
        lambda route: route.fulfill(
            status=200, content_type="application/json; charset=utf-8", body=lookup_fc
        ),
    )
    page.reload(wait_until="domcontentloaded")
    page.wait_for_selector("#app:not(.hidden)", timeout=15000)
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.wait_for_selector(f"#list .row[data-occ='2026-10-15::{app_no}']", timeout=10000)
    page.locator(f"#list .row[data-occ='2026-10-15::{app_no}']").click()
    open_source_conflict_details(page)

    # Lookup Ages inside permanent Corrections drawer auto-populates newly discovered City Historic District
    page.locator('#sourceConflictWritebackCard [data-lookup-multi-hcad]').first.click()
    wait_until(
        page,
        lambda: "Protection: Binding (Ch. 33 HAHC)" in page.locator("#parcelSignificanceCard").inner_text()
        and (
            "City historic district" in page.locator(".p0-header-chips").inner_text()
            or "Old Sixth Ward" in page.locator(".p0-header-chips").inner_text()
        ),
        "Lookup Ages must auto-populate newly discovered City Historic District into header chips and Binding protection",
    )


