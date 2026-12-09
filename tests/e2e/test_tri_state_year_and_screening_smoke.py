"""Reusable 5-step human screening smoke test and tri-state year / override E2E regressions."""

from __future__ import annotations

import csv
import io
import json
import sys
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
from typing import Any

E2E_DIR = Path(__file__).resolve().parent
if str(E2E_DIR) not in sys.path:
    sys.path.insert(0, str(E2E_DIR))

from _monitoring_e2e_fixtures import (  # noqa: E402
    DETAIL_FORM_SNAPSHOT_JS,
    assert_snapshot_matches,
    clear_and_confirm_agenda_item,
    expand_folded_decision_if_needed,
    open_source_conflict_details,
    open_staff_notes_details,
    pmm,
    reload_clearing_non_auth_storage,
    reload_waiting_for_cloud_pull,
    select_agenda_unified_decision,
    setup_smoke_monitoring_page,
    wait_for_parcel_year_patch,
    wait_until,
)


def test_full_real_screening_cycle_smoke_agenda_to_watchlist_and_reload(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Reusable 5-step human screening-cycle smoke test (run before emailing staff after any
    plat-monitor UI change):
      1. Clearing Year Built + Significance sends strict year_built=0, stays open in Needs
         Screening, and restoring a standing year sends that year without clobbering back to 0.
      2. Re-clearing Year Built + Confirm Tier 3 syncs strict year_built=0 and survives a
         fresh-browser reload (non-auth localStorage cleared) with blank #r-year and list badge.
      3. Promoting a second cleared-year plat to Watchlist persists blank yearBuilt +
         yearClearedByHuman and keeps 3 Watchlist cards completely isolated during dirty edits.
      4. Watchlist -> Agenda -> Watchlist mode jumps isolate drafts across modes and cards.
      5. Saving Watchlist dossier notes + Staff-Only notes persists across reload while untouched
         cards stay clean.
    """
    page = guarded_page
    env = setup_smoke_monitoring_page(page, atlas_base_url)
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    saved_watch_dossiers = env["saved_watch_dossiers"]
    saved_staff_records = env["saved_staff_records"]

    target_cycle = "2026-10-15"
    first_occ = f"{target_cycle}::2026-9501"
    first_orig_year = "1949"
    first_parcel_id = "0999999000001"
    second_occ = f"{target_cycle}::2026-9502"
    second_orig_year = "1934"

    # Step 1: Clear Year Built -> Significance sends strict year_built=0 while staying in Needs Screening;
    # restoring 1925 sends 1925 rather than clobbering back to 0.
    page.select_option("#cycleSelect", target_cycle)
    page.locator('#tabs [data-g="check"]').click()
    page.wait_for_selector(f"#list .row[data-occ='{first_occ}']", timeout=10000)
    page.locator(f"#list .row[data-occ='{first_occ}']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-year", timeout=10000)
    assert page.locator("#wb-year").input_value() == first_orig_year

    page.fill("#wb-year", "")
    page.click("#saveParcelCorrectionsBtn")
    page.locator("[data-parcel-conf-sig='not_significant']").click()
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        0,
        first_parcel_id,
        0,
        "applyParcelAssessmentPatch must sync strict year_built=0 after clearing #wb-year",
    )
    assert page.locator("#wb-year").input_value() == ""
    assert page.locator(f"#list .row[data-occ='{first_occ}']").count() == 1

    patch_idx = len(saved_parcel_patches)
    page.fill("#wb-year", "1925")
    page.click("#saveParcelCorrectionsBtn")
    page.locator("[data-parcel-conf-sig='moderate']").click()
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        first_parcel_id,
        1925,
        "Human-restored standing year 1925 must sync without clobbering back to 0",
    )
    assert page.locator("#wb-year").input_value() == "1925"

    # Step 2: Re-clear Year Built, Confirm Record (Tier 3), wipe non-auth localStorage, reload -> proves
    # fresh-browser cloud year_built=0 hydration without snapping back to HCAD.
    patch_idx = len(saved_parcel_patches)
    page.fill("#wb-year", "")
    page.click("#saveParcelCorrectionsBtn")
    page.locator("[data-parcel-conf-sig='not_significant']").click()
    select_agenda_unified_decision(page, "record")
    assert page.locator(f"#list .row[data-occ='{first_occ}']").count() == 1
    assert page.locator("#confirmUnifiedDecisionBtn").is_visible()

    page.fill("#parcelScreeningNotesInput", "Confirmed cleared lot during smoke cycle")
    page.click("#confirmUnifiedDecisionBtn")
    assert page.locator(f"#list .row[data-occ='{first_occ}']").count() == 0
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        first_parcel_id,
        0,
        "strict year_built=0 synced to cloud parcel decision on Confirm Record (Tier 3)",
        note_substring="Confirmed cleared lot during smoke cycle",
    )
    assert parcels_by_id[first_parcel_id]["year_built"] == 0

    reload_clearing_non_auth_storage(page)
    page.wait_for_selector("#list .row", timeout=15000)
    page.select_option("#cycleSelect", target_cycle)
    page.locator('#tabs [data-g="check"]').click()
    assert page.locator(f"#list .row[data-occ='{first_occ}']").count() == 0
    page.locator('#tabs [data-g="t3"]').click()
    page.wait_for_selector(f"#list .row[data-occ='{first_occ}']", timeout=10000)
    assert f"Built {first_orig_year}" not in page.locator(f"#list .row[data-occ='{first_occ}']").inner_text()
    page.locator(f"#list .row[data-occ='{first_occ}']").click()
    expand_folded_decision_if_needed(page)
    open_source_conflict_details(page)
    assert page.locator("#wb-year").input_value() == ""
    assert "Confirmed cleared lot during smoke cycle" in page.locator("#parcelScreeningNotesInput").input_value()

    # Step 3: Clear Year Built on a second item, promote to Watchlist, and verify 3-card dirty-draft isolation.
    page.locator('#tabs [data-g="check"]').click()
    page.wait_for_selector(f"#list .row[data-occ='{second_occ}']", timeout=10000)
    wl_count_before = int(page.locator("#modeWatchlistCount").inner_text().strip())
    page.locator(f"#list .row[data-occ='{second_occ}']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-year", timeout=10000)
    assert page.locator("#wb-year").input_value() == second_orig_year
    page.fill("#wb-year", "")
    page.click("#saveParcelCorrectionsBtn")
    select_agenda_unified_decision(page, "watch")
    assert int(page.locator("#modeWatchlistCount").inner_text().strip()) == wl_count_before
    page.click("#confirmAddWatchlistBtn")
    assert int(page.locator("#modeWatchlistCount").inner_text().strip()) == wl_count_before + 1
    assert page.locator(f"#list .row[data-occ='{second_occ}']").count() == 0
    wait_until(page, lambda: len(saved_watch_dossiers) >= 1, "promoted Watchlist dossier synced")
    promoted_dossier = saved_watch_dossiers[-1]
    assert str(promoted_dossier.get("yearBuilt") or "") == ""
    assert promoted_dossier.get("yearClearedByHuman") is True
    promoted_watch_id = str(promoted_dossier["id"])

    page.click("#modeWatchlistBtn")
    page.wait_for_selector(f"#list .row[data-watch-id='{promoted_watch_id}']", timeout=10000)
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-2']", timeout=10000)
    page.wait_for_selector("#list .row[data-watch-id='smoke-wl-3']", timeout=10000)

    page.locator("#list .row[data-watch-id='smoke-wl-2']").click()
    page.wait_for_selector("#staffOnlyStrategyCard[data-parcel-id='0444444000004']", timeout=10000)
    baseline_wl2 = page.evaluate(DETAIL_FORM_SNAPSHOT_JS)

    page.locator("#list .row[data-watch-id='smoke-wl-3']").click()
    page.wait_for_selector("#staffOnlyStrategyCard[data-parcel-id='0555555000005']", timeout=10000)
    baseline_wl3 = page.evaluate(DETAIL_FORM_SNAPSHOT_JS)
    assert baseline_wl3["so-strategy-notes"] == "Existing baseline strategy on Smoke Three"

    page.locator(f"#list .row[data-watch-id='{promoted_watch_id}']").click()
    page.wait_for_selector("#staffOnlyStrategyCard", timeout=10000)
    promoted_parcel_id = page.locator("#staffOnlyStrategyCard").get_attribute("data-parcel-id") or ""
    assert promoted_parcel_id and promoted_parcel_id not in ("0444444000004", "0555555000005")
    open_source_conflict_details(page)
    open_staff_notes_details(page)
    page.fill("#so-strategy-notes", "SMOKE-UNSAVED-STRATEGY")
    page.fill("#so-contacts", "smoke-contact@example.org")
    page.fill("#wb-cite", "SMOKE-UNSAVED-CITE")
    page.fill("#wb-year", "1929")
    page.fill("#chkText-chk-01", "SMOKE-UNSAVED-CHECK")

    page.locator("#list .row[data-watch-id='smoke-wl-2']").click()
    page.wait_for_selector("#staffOnlyStrategyCard[data-parcel-id='0444444000004']", timeout=10000)
    after_wl2 = page.evaluate(DETAIL_FORM_SNAPSHOT_JS)
    assert_snapshot_matches(after_wl2, baseline_wl2, "smoke-wl-2 after dirty promoted card")
    assert "SMOKE-UNSAVED" not in json.dumps(after_wl2)

    page.locator("#list .row[data-watch-id='smoke-wl-3']").click()
    page.wait_for_selector("#staffOnlyStrategyCard[data-parcel-id='0555555000005']", timeout=10000)
    after_wl3 = page.evaluate(DETAIL_FORM_SNAPSHOT_JS)
    assert_snapshot_matches(after_wl3, baseline_wl3, "smoke-wl-3 after dirty promoted card")
    assert "SMOKE-UNSAVED" not in json.dumps(after_wl3)

    # Step 4: Jump Watchlist -> Agenda -> Watchlist; Agenda typing must never bleed onto Watchlist.
    page.click("#modeAgendaBtn")
    page.locator('#tabs [data-g="all"]').click()
    page.wait_for_selector("#list .row[data-occ]", timeout=10000)
    page.locator("#list .row[data-occ]").first.click()
    page.wait_for_selector("#staffOnlyStrategyCard", timeout=10000)
    open_staff_notes_details(page)
    page.fill("#so-strategy-notes", "SMOKE-AGENDA-ONLY-NOTE")
    page.click("#modeWatchlistBtn")
    page.wait_for_selector("#staffOnlyStrategyCard", timeout=10000)
    assert "SMOKE-AGENDA-ONLY-NOTE" not in json.dumps(page.evaluate(DETAIL_FORM_SNAPSHOT_JS))

    # Step 5: Save Watchlist dossier notes + Staff-Only notes on promoted card, hard-reload, and
    # confirm saved fields stick on the promoted card while untouched cards remain clean.
    page.locator(f"#list .row[data-watch-id='{promoted_watch_id}']").click()
    page.wait_for_selector(f"#staffOnlyStrategyCard[data-parcel-id='{promoted_parcel_id}']", timeout=10000)
    open_staff_notes_details(page)
    assert page.locator("#so-strategy-notes").input_value() == "SMOKE-UNSAVED-STRATEGY"
    assert page.locator("#wb-cite").input_value() == "SMOKE-UNSAVED-CITE"

    saved_watch_count = len(saved_watch_dossiers)
    page.fill("#wlNotesInput", "Smoke saved dossier note")
    page.click("#saveStaffStrategyBtn")
    wait_until(
        page,
        lambda: any(
            r.get("parcel_id") == promoted_parcel_id
            and r.get("strategy_notes") == "SMOKE-UNSAVED-STRATEGY"
            for r in saved_staff_records
        ),
        "Staff-Only strategy saved for promoted property",
    )
    wait_until(
        page,
        lambda: len(saved_watch_dossiers) > saved_watch_count
        and any(
            d.get("id") == promoted_watch_id and d.get("notes") == "Smoke saved dossier note"
            for d in saved_watch_dossiers[saved_watch_count:]
        ),
        "Watchlist dossier notes saved for promoted property",
    )

    reload_waiting_for_cloud_pull(page)
    page.click("#modeWatchlistBtn")
    page.wait_for_selector(f"#list .row[data-watch-id='{promoted_watch_id}']", timeout=10000)
    page.locator(f"#list .row[data-watch-id='{promoted_watch_id}']").click()
    page.wait_for_selector(f"#staffOnlyStrategyCard[data-parcel-id='{promoted_parcel_id}']", timeout=10000)
    assert page.locator("#wlNotesInput").input_value() == "Smoke saved dossier note"
    assert page.locator("#so-strategy-notes").input_value() == "SMOKE-UNSAVED-STRATEGY"
    assert page.locator("#so-contacts").input_value() == "smoke-contact@example.org"

    page.locator("#list .row[data-watch-id='smoke-wl-2']").click()
    page.wait_for_selector("#staffOnlyStrategyCard[data-parcel-id='0444444000004']", timeout=10000)
    assert page.locator("#so-strategy-notes").input_value() == ""
    assert page.locator("#wlNotesInput").input_value() == ""

    page.locator("#list .row[data-watch-id='smoke-wl-3']").click()
    page.wait_for_selector("#staffOnlyStrategyCard[data-parcel-id='0555555000005']", timeout=10000)
    assert page.locator("#so-strategy-notes").input_value() == "Existing baseline strategy on Smoke Three"
    assert page.locator("#wlNotesInput").input_value() == "Baseline dossier note on Maple"


def test_cleared_year_agenda_exports_and_hcad_lookup_guard(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Verify cleared years stay suppressed across Agenda CSV, structural DOCX table rows,
    printable HTML report, email summary, pre1976 flag copy, and unconditional multi-HCAD lookup."""
    page = guarded_page
    env = setup_smoke_monitoring_page(page, atlas_base_url)
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    saved_watch_dossiers = env["saved_watch_dossiers"]

    target_cycle = "2026-10-15"
    first_app = "2026-9501"
    first_occ = f"{target_cycle}::{first_app}"
    first_orig_year = "1949"
    first_parcel_id = "0999999000001"
    second_app = "2026-9502"
    second_occ = f"{target_cycle}::{second_app}"
    second_orig_year = "1934"

    clear_and_confirm_agenda_item(
        page,
        cycle=target_cycle,
        app_no=first_app,
        parcel_id=first_parcel_id,
        parcels_by_id=parcels_by_id,
        tier="3",
        why="Demolished site cleared for export verification",
    )

    page.locator(f"#list .row[data-occ='{second_occ}']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-year", timeout=10000)
    page.fill("#wb-year", "")
    page.click("#saveParcelCorrectionsBtn")
    select_agenda_unified_decision(page, "watch")
    page.click("#confirmAddWatchlistBtn")
    wait_until(page, lambda: len(saved_watch_dossiers) >= 1, f"{second_app} promoted to Watchlist")

    reload_clearing_non_auth_storage(page)
    page.select_option("#cycleSelect", target_cycle)
    page.locator('#tabs [data-g="t3"]').click()
    page.wait_for_selector(f"#list .row[data-occ='{first_occ}']", timeout=10000)
    page.locator(f"#list .row[data-occ='{first_occ}']").click()
    open_source_conflict_details(page)
    assert page.locator("#wb-year").input_value() == ""
    assert f"Oldest standing parcel structure built in {first_orig_year}" not in page.locator("#detail").inner_text()

    # CSV export
    page.click("#exportBtn")
    with page.expect_download() as csv_dl_info:
        page.click('#exportMenu button[data-act="csv"]')
    csv_rows = list(csv.DictReader(io.StringIO(Path(csv_dl_info.value.path()).read_text(encoding="utf-8-sig"))))
    first_csv_row = next((r for r in csv_rows if r.get("App No.") == first_app), None)
    assert first_csv_row is not None and first_csv_row.get("Oldest year built") == ""

    # Structural OOXML DOCX table-row inspection
    page.click("#exportBtn")
    with page.expect_download() as docx_dl_info:
        page.click('#exportMenu button[data-act="plat-docx"]')
    with zipfile.ZipFile(docx_dl_info.value.path()) as zf:
        doc_root = ET.fromstring(zf.read("word/document.xml"))
    w_ns = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    matching_rows = []
    for tr in doc_root.iter(f"{w_ns}tr"):
        cell_texts = ["".join(tc.itertext()).strip() for tc in tr.findall(f"{w_ns}tc")]
        if any(first_app in ct for ct in cell_texts):
            matching_rows.append(cell_texts)
    assert matching_rows, f"Expected DOCX table row containing {first_app}"
    for row_cells in matching_rows:
        assert first_orig_year not in row_cells, f"DOCX row leaked stale HCAD year: {row_cells}"

    # Printable HTML report inspected directly through Playwright's native content_frame API
    page.click("#exportBtn")
    page.click('#exportMenu button[data-act="print"]')
    print_frame = page.locator("iframe").last.content_frame
    print_frame.locator("table.grid tr").first.wait_for(state="attached", timeout=5000)
    print_rows = print_frame.locator("table.grid tr").evaluate_all(
        """(trs) => trs
          .map((tr) => Array.from(tr.querySelectorAll('td')).map((td) => td.textContent.trim()))
          .filter((cells) => cells.length > 0)"""
    )
    first_print_row = next((cells for cells in print_rows if len(cells) >= 4 and cells[1] == first_app), None)
    assert first_print_row is not None, f"Expected printable report row for {first_app}"
    assert first_print_row[3] == "", f"Printable report Built column leaked stale year: {first_print_row}"
    second_print_row = next((cells for cells in print_rows if len(cells) >= 4 and cells[1] == second_app), None)
    assert second_print_row is not None, f"Expected printable report row for {second_app}"
    assert second_print_row[3] == "", f"Printable report Built column leaked stale year: {second_print_row}"

    # Email summary on cleared Tier 2 item
    page.click("#exportBtn")
    page.click('#exportMenu button[data-act="email"]')
    page.wait_for_selector("#emt", timeout=5000)
    email_summary = page.locator("#emt").input_value()
    sec_line = next((ln for ln in email_summary.splitlines() if second_app in ln), "")
    assert sec_line and f"[built {second_orig_year}]" not in sec_line
    page.click("#emClose")
    page.wait_for_selector(".modal-back", state="detached", timeout=5000)

    # Unconditional Lookup Ages click on cloudYearCleared parcel must NOT re-inject stale HCAD 1949
    open_source_conflict_details(page)
    assert page.locator("[data-lookup-multi-hcad]").count() >= 1, "Expected Lookup Ages button in #detail"
    patch_idx = len(saved_parcel_patches)
    page.locator("[data-lookup-multi-hcad]").first.click()
    wait_until(
        page,
        lambda: len(saved_parcel_patches) > patch_idx,
        "multi-HCAD lookup completed and synced",
    )
    open_source_conflict_details(page)
    assert page.locator("#wb-year").input_value() == ""
    assert parcels_by_id[first_parcel_id]["year_built"] == 0


def test_cleared_year_cloud_reset_and_circa_restoration(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Verify cloud reset (0 -> ''), cloud restoration (0 -> 1928) overriding static HCAD on a
    fresh browser, and circa label ('c. 1925') preservation across peer cycles on Cycle 2 edits."""
    page = guarded_page
    env = setup_smoke_monitoring_page(page, atlas_base_url)
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]

    target_cycle = "2026-10-15"
    prior_cycle = "2026-10-01"
    first_app = "2026-9501"
    first_occ = f"{target_cycle}::{first_app}"
    prior_occ = f"{prior_cycle}::{first_app}"
    first_orig_year = "1949"
    first_parcel_id = "0999999000001"

    clear_and_confirm_agenda_item(
        page,
        cycle=target_cycle,
        app_no=first_app,
        parcel_id=first_parcel_id,
        parcels_by_id=parcels_by_id,
    )

    # Normal same-browser reload (retaining localStorage) after a strictly newer cloud 0 -> "" reset
    # must clear BOTH cloudYearCleared and the stale humanEditedFields yearBuilt lock so unrelated
    # edits do not re-clobber cloud Parcels.year_built back to 0.
    next_server_iso = env["next_server_iso"]
    parcels_by_id[first_parcel_id] = pmm.normalize_parcel_record(
        {
            **parcels_by_id[first_parcel_id],
            "year_built": "",
            "updated_at": next_server_iso(after_iso=parcels_by_id[first_parcel_id]["updated_at"]),
        }
    )
    reload_waiting_for_cloud_pull(page)
    page.select_option("#cycleSelect", target_cycle)
    page.locator('#tabs [data-g="t3"]').click()
    page.locator(f"#list .row[data-occ='{first_occ}']").click()
    expand_folded_decision_if_needed(page)
    patch_idx = len(saved_parcel_patches)
    page.locator("[data-parcel-conf-sig='not_significant']").click()
    wait_until(
        page,
        lambda: len(saved_parcel_patches) > patch_idx,
        "Significance click after same-browser cloud 0 -> '' reset synced cleanly",
    )
    assert parcels_by_id[first_parcel_id]["year_built"] != 0

    # Cloud reset (0 -> "") on fresh browser also permits HCAD lookup to restore static year
    parcels_by_id[first_parcel_id] = pmm.normalize_parcel_record(
        {
            **parcels_by_id[first_parcel_id],
            "year_built": 0,
            "updated_at": next_server_iso(after_iso=parcels_by_id[first_parcel_id]["updated_at"]),
        }
    )
    reload_clearing_non_auth_storage(page)
    parcels_by_id[first_parcel_id] = pmm.normalize_parcel_record(
        {
            **parcels_by_id[first_parcel_id],
            "year_built": "",
            "updated_at": next_server_iso(after_iso=parcels_by_id[first_parcel_id]["updated_at"]),
        }
    )
    reload_waiting_for_cloud_pull(page)
    page.select_option("#cycleSelect", target_cycle)
    page.locator('#tabs [data-g="t3"]').click()
    page.locator(f"#list .row[data-occ='{first_occ}']").click()
    open_source_conflict_details(page)
    patch_idx = len(saved_parcel_patches)
    page.locator("[data-lookup-multi-hcad]").first.click()
    wait_until(
        page,
        lambda: len(saved_parcel_patches) > patch_idx,
        "HCAD lookup after cloud 0 -> '' reset completed",
    )
    open_source_conflict_details(page)
    assert page.locator("#wb-year").input_value() == first_orig_year

    # Cloud restoration (0 -> 1928) overrides unedited static yearBuilt on a fresh browser
    parcels_by_id[first_parcel_id] = pmm.normalize_parcel_record(
        {
            **parcels_by_id[first_parcel_id],
            "year_built": 1928,
            "updated_at": next_server_iso(after_iso=parcels_by_id[first_parcel_id]["updated_at"]),
        }
    )
    reload_clearing_non_auth_storage(page)
    page.select_option("#cycleSelect", target_cycle)
    page.locator('#tabs [data-g="t3"]').click()
    page.locator(f"#list .row[data-occ='{first_occ}']").click()
    open_source_conflict_details(page)
    assert page.locator("#wb-year").input_value() == "1928"

    # Editing 'c. 1925' on Cycle 2 syncs 1925 to cloud AND preserves 'c. 1925' on Cycle 1
    patch_idx = len(saved_parcel_patches)
    page.fill("#wb-year", "c. 1925")
    page.click("#saveParcelCorrectionsBtn")
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        first_parcel_id,
        1925,
        "Cycle 2 circa label 'c. 1925' synced 1925 to cloud",
    )
    page.select_option("#cycleSelect", prior_cycle)
    page.locator('#tabs [data-g="t3"]').click()
    page.locator(f"#list .row[data-occ='{prior_occ}']").click()
    open_source_conflict_details(page)
    assert page.locator("#wb-year").input_value() == "c. 1925"


def test_alternating_multicycle_year_edit_supersedes_peer_lock(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Verify alternating Cycle 2 clear -> Cycle 1 restore ('c. 1925') -> Cycle 2 Significance
    supersedes Cycle 2's prior humanEditedFields lock rather than clobbering back to 0."""
    page = guarded_page
    env = setup_smoke_monitoring_page(page, atlas_base_url)
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]

    target_cycle = "2026-10-15"
    prior_cycle = "2026-10-01"
    first_app = "2026-9501"
    first_occ = f"{target_cycle}::{first_app}"
    prior_occ = f"{prior_cycle}::{first_app}"
    first_parcel_id = "0999999000001"

    clear_and_confirm_agenda_item(
        page,
        cycle=target_cycle,
        app_no=first_app,
        parcel_id=first_parcel_id,
        parcels_by_id=parcels_by_id,
    )

    page.select_option("#cycleSelect", prior_cycle)
    page.locator('#tabs [data-g="t3"]').click()
    page.locator(f"#list .row[data-occ='{prior_occ}']").click()
    open_source_conflict_details(page)
    assert page.locator("#wb-year").input_value() == ""

    patch_idx = len(saved_parcel_patches)
    page.fill("#wb-year", "c. 1925")
    page.click("#saveParcelCorrectionsBtn")
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        first_parcel_id,
        1925,
        "Cycle 1 circa label 'c. 1925' must resolve to 1925 instead of staying pinned at 0",
    )

    page.select_option("#cycleSelect", target_cycle)
    page.locator('#tabs [data-g="t3"]').click()
    page.locator(f"#list .row[data-occ='{first_occ}']").click()
    open_source_conflict_details(page)
    expand_folded_decision_if_needed(page)
    assert page.locator("#wb-year").input_value() == "c. 1925"
    patch_idx = len(saved_parcel_patches)
    page.locator("[data-parcel-conf-sig='high']").click()
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        first_parcel_id,
        1925,
        "Cycle 2 Significance after Cycle 1 restore must preserve 1925 instead of clobbering back to 0",
    )


def test_pre_hydration_vacant_override_publish_clears_parcel_without_resurrecting_year(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Publishing a Demolished/Vacant Approved_Edits override before lazy curated_overrides
    hydration completes (and without res.override) must still write year_built=0 rather than
    resurrecting the parcel's standing year from parcelBreakdown."""
    page = guarded_page

    def _add_breakdown(data: dict[str, Any]) -> None:
        for item in data["cycles"]["2026-10-15"]["items"]:
            if item["app"] == "2026-9501":
                item["atlas"]["parcelBreakdown"] = [
                    {"hcad": "0999999000001", "oldestYearBuilt": 1949, "allYearsBuilt": [1949]}
                ]
                # Include a synthetic polygon so renderPlatPolygonSvgPreview triggers
                # requestAtlasLookupHydration() and exercises the real curated_overrides.json race.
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
        agenda_mutator=_add_breakdown,
        delay_curated_overrides=True,
    )
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    held_override_routes = env["held_override_routes"]

    target_cycle = "2026-10-15"
    first_occ = f"{target_cycle}::2026-9501"
    fulfilled_routes: set[int] = set()

    def _release_held_overrides() -> None:
        for route in list(held_override_routes):
            rid = id(route)
            if rid in fulfilled_routes:
                continue
            fulfilled_routes.add(rid)
            route.fulfill(
                status=200,
                content_type="application/json; charset=utf-8",
                body=b'{"overrides":{}}',
            )

    try:
        page.select_option("#cycleSelect", target_cycle)
        page.locator('#tabs [data-g="check"]').click()
        page.locator(f"#list .row[data-occ='{first_occ}']").click()
        page.wait_for_selector("#sourceConflictWritebackCard", timeout=10000)
        wait_until(
            page,
            lambda: len(held_override_routes) >= 1,
            "Lazy curated_overrides.json request captured in-flight before publish",
        )
        open_source_conflict_details(page)
        page.wait_for_selector("#wb-suppress-vacant", timeout=5000)
        page.check("#wb-suppress-vacant")
        page.fill("#wb-cite", "Field verified demolished lot prior to override hydration")
        patch_idx = len(saved_parcel_patches)
        page.click("#publishApprovedOverrideBtn")
        wait_for_parcel_year_patch(
            page,
            saved_parcel_patches,
            patch_idx,
            "0999999000001",
            0,
            "Pre-hydration Vacant publish must sync year_built=0 instead of resurrecting 1949",
        )
        assert parcels_by_id["0999999000001"]["year_built"] == 0
        assert page.locator("#wb-year").input_value() == ""

        # Now let lazy curated_overrides.json hydration complete with {"overrides":{}} and wait
        # deterministically for the HTTP response and post-hydration render pass:
        # the session-published vacant override must remain overlaid in atlasLookupSnapshot
        # rather than reverting siteDemo/conflicts back to pre-publish 1949 state.
        with page.expect_response(
            lambda resp: "curated_overrides.json" in resp.url and resp.status == 200,
            timeout=10000,
        ):
            _release_held_overrides()
        page.wait_for_function(
            "() => document.documentElement.dataset.atlasOverridesHydrated === '1'",
            timeout=10000,
        )
        assert "Vacant / Demolished" in (
            page.locator(f"#list .row[data-occ='{first_occ}']").inner_text() or ""
        )
        assert page.locator("#wb-year").input_value() == ""
        post_hyd_idx = len(saved_parcel_patches)
        page.locator("[data-parcel-conf-sig='not_significant']").click()
        page.locator("[data-unified-decision='closed_not_relevant']").click()
        page.click("#confirmUnifiedDecisionBtn")
        wait_for_parcel_year_patch(
            page,
            saved_parcel_patches,
            post_hyd_idx,
            "0999999000001",
            0,
            "Post-hydration Confirm must still see session-published vacant override and keep year_built=0",
        )
    finally:
        _release_held_overrides()


def test_confirm_stale_confirmed_vacant_plat_preserves_linked_watchlist_standing_year(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Confirming a plat flagged static atlas.confirmedVacant=True that is linked to Watchlist
    properties with standing numeric (1926), circa ('c. 1926'), or non-numeric ('1920s') years
    must preserve them without wiping to '' or cloud year_built=0."""
    page = guarded_page

    def _mark_stale_vacant(data: dict[str, Any]) -> None:
        for cyc in data["cycles"].values():
            for item in cyc["items"]:
                if item["app"] in {"2026-9501", "2026-9502"}:
                    item["atlas"]["confirmedVacant"] = True
                    item["atlas"]["earliestYearBuilt"] = 0
            for app_no in ("2026-9501", "2026-9502"):
                if app_no in cyc.get("reviews", {}):
                    cyc["reviews"][app_no]["yearBuilt"] = ""

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_mark_stale_vacant,
        extra_seed_props=[
            {
                "id": "smoke-wl-linked-circa",
                "parcelId": "0999999000001",
                "propertyName": "Verified Historic Bungalow",
                "address": "7108 SAMPLE SMOKE ST",
                "hcadAccount": "0999999000001",
                "appNo": "2026-9501",
                "tier": "2",
                "tierConfirmed": True,
                "trackerStatus": "Monitoring",
                "yearBuilt": "c. 1926",
                "notes": "Verified standing bungalow",
                "checklist": [],
            },
            {
                "id": "smoke-wl-linked-decade",
                "parcelId": "0999999000002",
                "propertyName": "Verified Decade Cottage",
                "address": "7204 SAMPLE SECOND ST",
                "hcadAccount": "0999999000002",
                "appNo": "2026-9502",
                "tier": "2",
                "tierConfirmed": True,
                "trackerStatus": "Monitoring",
                "yearBuilt": "1920s",
                "notes": "Verified decade cottage",
                "checklist": [],
            },
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_watch_dossiers = env["saved_watch_dossiers"]
    saved_parcel_patches = env["saved_parcel_patches"]

    target_cycle = "2026-10-15"
    first_occ = f"{target_cycle}::2026-9501"
    second_occ = f"{target_cycle}::2026-9502"
    page.select_option("#cycleSelect", target_cycle)
    page.locator('#tabs [data-g="all"]').click()

    # Case 1: Linked Watchlist circa year "c. 1926" preserved verbatim and synced as 1926
    assert "Built c. 1926" in (page.locator(f"#list .row[data-occ='{first_occ}']").inner_text() or "")
    page.locator(f"#list .row[data-occ='{first_occ}']").click()
    page.wait_for_selector("#parcelSignificanceCard", timeout=10000)

    wl_idx = len(saved_watch_dossiers)
    patch_idx = len(saved_parcel_patches)
    select_agenda_unified_decision(page, "watch")
    page.click("#confirmAddWatchlistBtn")
    wait_until(
        page,
        lambda: any(d.get("id") == "smoke-wl-linked-circa" for d in saved_watch_dossiers[wl_idx:]),
        "Linked Watchlist circa dossier synced on Confirm",
    )
    updated_circa = next(
        d for d in reversed(saved_watch_dossiers[wl_idx:]) if d.get("id") == "smoke-wl-linked-circa"
    )
    assert str(updated_circa.get("yearBuilt") or "") == "c. 1926"
    assert updated_circa.get("yearClearedByHuman") is False
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        "0999999000001",
        1926,
        "Confirming stale confirmedVacant plat linked to 'c. 1926' Watchlist property must sync 1926",
    )
    assert parcels_by_id["0999999000001"]["year_built"] == 1926

    # Case 2: Linked Watchlist non-numeric decade year "1920s" preserved without wiping to 0
    assert "Built 1920s" in (page.locator(f"#list .row[data-occ='{second_occ}']").inner_text() or "")
    page.locator(f"#list .row[data-occ='{second_occ}']").click()
    page.wait_for_selector("#parcelSignificanceCard", timeout=10000)

    wl_idx_2 = len(saved_watch_dossiers)
    patch_idx_2 = len(saved_parcel_patches)
    select_agenda_unified_decision(page, "watch")
    page.click("#confirmAddWatchlistBtn")
    wait_until(
        page,
        lambda: any(
            d.get("id") == "smoke-wl-linked-decade" for d in saved_watch_dossiers[wl_idx_2:]
        ),
        "Linked Watchlist decade dossier synced on Confirm",
    )
    updated_decade = next(
        d
        for d in reversed(saved_watch_dossiers[wl_idx_2:])
        if d.get("id") == "smoke-wl-linked-decade"
    )
    assert str(updated_decade.get("yearBuilt") or "") == "1920s"
    assert updated_decade.get("yearClearedByHuman") is False
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx_2,
        "0999999000002",
        "",
        "Confirming stale confirmedVacant plat linked to '1920s' Watchlist property must keep cloud unset '' rather than 0",
    )
    assert parcels_by_id["0999999000002"]["year_built"] == ""


def test_unreviewed_confirmed_vacant_with_stale_hcad_year_stays_suppressed(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """An unreviewed Agenda plat marked atlas.confirmedVacant=True with a stale HCAD
    earliestYearBuilt=1949 (and no cloud/Watchlist standing year) must stay suppressed as
    Vacant / Demolished rather than displaying Built 1949 or leaking 1949 into cloud Parcels."""
    page = guarded_page

    def _mark_unreviewed_vacant_with_stale_hcad(data: dict[str, Any]) -> None:
        for cyc in data["cycles"].values():
            for item in cyc["items"]:
                if item["app"] == "2026-9501":
                    item["atlas"]["confirmedVacant"] = True
                    item["atlas"]["earliestYearBuilt"] = 1949
                    item["atlas"]["parcelBreakdown"] = [
                        {"hcad": "0999999000001", "isVacant": True}
                    ]
            if "2026-9501" in cyc.get("reviews", {}):
                cyc["reviews"]["2026-9501"] = {}

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_mark_unreviewed_vacant_with_stale_hcad,
    )
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]

    target_cycle = "2026-10-15"
    first_occ = f"{target_cycle}::2026-9501"
    page.select_option("#cycleSelect", target_cycle)
    page.locator('#tabs [data-g="all"]').click()
    row_text = page.locator(f"#list .row[data-occ='{first_occ}']").inner_text() or ""
    assert "Vacant / Demolished" in row_text
    assert "Built 1949" not in row_text

    page.locator(f"#list .row[data-occ='{first_occ}']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-year", timeout=10000)
    assert page.locator("#wb-year").input_value() == ""

    patch_idx = len(saved_parcel_patches)
    page.locator("[data-parcel-conf-sig='not_significant']").click()
    page.locator("[data-unified-decision='closed_not_relevant']").click()
    page.click("#confirmUnifiedDecisionBtn")
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        "0999999000001",
        0,
        "Unreviewed confirmedVacant plat with stale HCAD 1949 must sync year_built=0",
    )
    assert parcels_by_id["0999999000001"]["year_built"] == 0


def test_partial_demolition_publish_with_unknown_remaining_year_unsets_demolished_year(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Publishing a Demolished/Vacant Approved_Edits override for one HCAD of a 2-HCAD site whose
    second non-vacant HCAD has an unknown standing year must reset activeRev, peer cycle review,
    linked Watchlist targetWp, and cloud Parcels.year_built to unset '' rather than keeping the
    demolished structure's stale standing year ('1920') or falsely marking the whole site 0."""
    page = guarded_page

    def _setup_two_hcad_partial(data: dict[str, Any]) -> None:
        for cyc in data["cycles"].values():
            for item in cyc["items"]:
                if item["app"] == "2026-9501":
                    item["hcad"] = "0999999000001, 0999999000002"
                    item["atlas"]["earliestYearBuilt"] = 1920
                    item["atlas"]["parcelBreakdown"] = [
                        {"hcad": "0999999000001", "oldestYearBuilt": 1920, "allYearsBuilt": [1920]},
                        {"hcad": "0999999000002", "oldestYearBuilt": 0, "allYearsBuilt": [], "isVacant": False},
                    ]
            if "2026-9501" in cyc.get("reviews", {}):
                cyc["reviews"]["2026-9501"]["yearBuilt"] = "1920"
                cyc["reviews"]["2026-9501"]["hcad"] = "0999999000001, 0999999000002"

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_setup_two_hcad_partial,
        extra_seed_props=[
            {
                "id": "smoke-wl-partial-demo",
                "parcelId": "0999999000001",
                "propertyName": "Two-Parcel Complex",
                "address": "7108 SAMPLE SMOKE ST",
                "hcadAccount": "0999999000001, 0999999000002",
                "appNo": "2026-9501",
                "tier": "2",
                "tierConfirmed": True,
                "trackerStatus": "Monitoring",
                "yearBuilt": 1920,
                "notes": "Two parcels; rear parcel year unknown",
                "checklist": [],
            }
        ],
    )
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]
    saved_watch_dossiers = env["saved_watch_dossiers"]

    target_cycle = "2026-10-15"
    prior_cycle = "2026-10-01"
    first_occ = f"{target_cycle}::2026-9501"
    prior_occ = f"{prior_cycle}::2026-9501"
    page.select_option("#cycleSelect", target_cycle)
    page.locator('#tabs [data-g="all"]').click()
    page.locator(f"#list .row[data-occ='{first_occ}']").click()
    page.wait_for_selector("#sourceConflictWritebackCard", timeout=10000)
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-suppress-vacant", timeout=5000)
    page.check("#wb-suppress-vacant")
    page.fill("#wb-cite", "Front building demolished; rear building standing with unverified date")

    patch_idx = len(saved_parcel_patches)
    wl_idx = len(saved_watch_dossiers)
    page.click("#publishApprovedOverrideBtn")
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        "0999999000001",
        "",
        "Partial-demolition publish with unknown remaining HCAD year must unset cloud Parcels.year_built to ''",
    )
    wait_until(
        page,
        lambda: len(saved_watch_dossiers) > wl_idx,
        "Linked Watchlist dossier updated on partial-demolition publish",
    )
    assert parcels_by_id["0999999000001"]["year_built"] == ""
    assert page.locator("#wb-year").input_value() == ""
    updated_wp = saved_watch_dossiers[-1]
    assert str(updated_wp.get("yearBuilt") or "") == ""
    assert updated_wp.get("yearClearedByHuman") is False

    # Peer cycle review must also have its stale demolished year cleared to ""
    page.select_option("#cycleSelect", prior_cycle)
    page.locator('#tabs [data-g="all"]').click()
    page.locator(f"#list .row[data-occ='{prior_occ}']").click()
    open_source_conflict_details(page)
    assert page.locator("#wb-year").input_value() == ""


def _setup_distinct_peer_parcel_assemblage(page: Any, atlas_base_url: str) -> dict[str, Any]:
    """Seed a Cycle 2 2-HCAD assemblage (0999999000002, 0999999000099) paired with a Cycle 1
    single-HCAD filing (0999999000099) backed by two distinct pre-existing cloud Parcels rows."""

    def _distinct_prior_parcel(agenda_data: dict[str, Any]) -> None:
        cyc2 = agenda_data["cycles"]["2026-10-15"]
        item2 = next(i for i in cyc2["items"] if i["app"] == "2026-9502")
        item2["hcad"] = "0999999000002, 0999999000099"
        cyc1 = agenda_data["cycles"]["2026-10-01"]
        cyc1["items"].append(
            {
                **item2,
                "pcDateIso": "2026-10-01",
                "hcad": "0999999000099",
                "atlas": {
                    **item2["atlas"],
                    "hcad_num": "0999999000099",
                    "earliestYearBuilt": 1949,
                },
            }
        )
        cyc1["reviews"]["2026-9502"] = {"yearBuilt": "1949"}

    env = setup_smoke_monitoring_page(
        page,
        atlas_base_url,
        agenda_mutator=_distinct_prior_parcel,
    )
    parcels_by_id = env["parcels_by_id"]
    parcels_by_id["0999999000002"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "0999999000002",
            "hcad_num": "0999999000002",
            "primary_address": "1644 SAMPLE OAKDALE ST",
            "year_built": 1934,
            "updated_at": env["next_server_iso"](),
        }
    )
    parcels_by_id["0999999000099"] = pmm.normalize_parcel_record(
        {
            "parcel_id": "0999999000099",
            "hcad_num": "0999999000099",
            "primary_address": "1644 SAMPLE OAKDALE ST",
            "year_built": 1949,
            "updated_at": env["next_server_iso"](),
        }
    )
    reload_clearing_non_auth_storage(page)
    page.select_option("#cycleSelect", "2026-10-15")
    page.locator('#tabs [data-g="all"]').click()
    page.locator("#list .row[data-occ='2026-10-15::2026-9502']").click()
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-year", timeout=10000)
    return env


def test_multicycle_distinct_peer_parcel_year_edit_sync(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Editing #wb-year on a Cycle 2 assemblage whose older Cycle 1 filing has a distinct
    canonical parcelId must update BOTH parcel rows without snapping Cycle 1 back to its stale
    cloud year_built."""
    page = guarded_page
    env = _setup_distinct_peer_parcel_assemblage(page, atlas_base_url)
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]

    patch_idx = len(saved_parcel_patches)
    page.fill("#wb-year", "1923")
    page.click("#saveParcelCorrectionsBtn")
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        "0999999000002",
        1923,
        "Primary cycle parcel 0999999000002 synced year_built=1923",
    )
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        patch_idx,
        "0999999000099",
        1923,
        "Distinct peer cycle parcel 0999999000099 synced year_built=1923 without snapping back to stale 1949",
    )
    assert parcels_by_id["0999999000002"]["year_built"] == 1923
    assert parcels_by_id["0999999000099"]["year_built"] == 1923


def test_multicycle_distinct_peer_parcel_override_publish_sync(
    guarded_page: Any,
    atlas_base_url: str,
) -> None:
    """Publishing an Approved_Edits year override on a Cycle 2 assemblage whose older Cycle 1
    filing has a distinct canonical parcelId must update BOTH parcel rows without snapping
    Cycle 1 back to its stale cloud year_built."""
    page = guarded_page
    env = _setup_distinct_peer_parcel_assemblage(page, atlas_base_url)
    parcels_by_id = env["parcels_by_id"]
    saved_parcel_patches = env["saved_parcel_patches"]

    page.wait_for_selector("#sourceConflictWritebackCard", timeout=10000)
    open_source_conflict_details(page)
    page.wait_for_selector("#wb-year", timeout=5000)
    page.fill("#wb-year", "1919")
    page.fill("#wb-cite", "Sanborn 1920 sheet verification")
    pub_idx = len(saved_parcel_patches)
    page.click("#publishApprovedOverrideBtn")
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        pub_idx,
        "0999999000002",
        1919,
        "Published override synced primary parcel 0999999000002 to 1919",
    )
    wait_for_parcel_year_patch(
        page,
        saved_parcel_patches,
        pub_idx,
        "0999999000099",
        1919,
        "Published override synced distinct peer parcel 0999999000099 to 1919 without snapping back",
    )
    assert parcels_by_id["0999999000002"]["year_built"] == 1919
    assert parcels_by_id["0999999000099"]["year_built"] == 1919
