"""Focused, single-scenario unit tests for HAHC PDF classification, staff-report matching, and PH parsing."""

from __future__ import annotations

import pytest

from atlas_pipeline import fetch_hahc_tracker as fht


def test_classify_hahc_page_pdf_urls_2026_planning_dir_layout() -> None:
    agenda_dec = "https://houstontx.gov/sites/default/files/planning/2026/12_10_2026_Draft_HAHC_Agenda_For_Posting%20Draft.pdf"
    min_nov = "https://houstontx.gov/sites/default/files/planning/2026/11.05.2026_HAHC%20Minutes%20DRAFT.pdf"
    min_oct = "https://houstontx.gov/sites/default/files/planning/2026/10.08.2026_HAHC-Minutes-DRAFT.pdf"
    landmark_a = "https://www.houstontx.gov/sites/default/files/planning/2026/A_1818_Sunset_Blvd_Protected_Landmark_Report.pdf"
    landmark_hyphen = "https://www.houstontx.gov/sites/default/files/planning/2026/A-200-Main-Landmark-Report.pdf"
    rpt_b1 = "https://www.houstontx.gov/sites/default/files/planning/2026/B1_3023%20Del%20Monte_Addition_Draft_12_10_2026.pdf"
    rpt_b12 = "https://www.houstontx.gov/sites/default/files/planning/2026/B12_1718-B%20Lubbock_draft.pdf"
    slides_c = "https://www.houstontx.gov/sites/default/files/planning/2026/C_Dec%20Norhill%20Update%20Slides.PDF?v=2"

    result = fht.classify_hahc_page_pdf_urls(
        [agenda_dec, min_nov, min_oct, landmark_a, landmark_hyphen, rpt_b1, rpt_b12, slides_c]
    )

    assert result == fht.ClassifiedHahcPagePdfs(
        active_agenda_pdfs=[agenda_dec],
        staff_reports=fht.StaffReportCatalog(
            coded={"B01": [rpt_b1], "B12": [rpt_b12]},
            landmark=[landmark_a, landmark_hyphen],
        ),
        guideline_updates=[{"title": "C Dec Norhill Update Slides", "pdf_url": slides_c}],
        minutes_pdfs=[min_nov, min_oct],
    )


def test_classify_hahc_page_pdf_urls_legacy_hahc_folder_layout() -> None:
    agenda_dec24 = "https://www.houstontx.gov/sites/default/files/migrated/planning/Commissions/hahc_120124/Draft_HAHC_Agenda.pdf"
    agenda_feb24 = "https://www.houstontx.gov/sites/default/files/migrated/planning/Commissions/hahc_020224/Draft_HAHC_Agenda.pdf"
    rpt_a01 = "https://www.houstontx.gov/sites/default/files/migrated/planning/Commissions/hahc_110526/A01_400_Heights_Blvd_Draft.pdf"
    redline = "https://www.houstontx.gov/sites/default/files/migrated/planning/Commissions/hahc_100826/C_Norhill_Redline_Draft_Oct_26.pdf"
    min_legacy = "https://www.houstontx.gov/sites/default/files/migrated/planning/Commissions/hahc_100826/09_10_2026_Minutes_Draft.pdf"

    result = fht.classify_hahc_page_pdf_urls(
        [agenda_feb24, agenda_dec24, rpt_a01, redline, min_legacy]
    )

    assert result == fht.ClassifiedHahcPagePdfs(
        active_agenda_pdfs=[agenda_dec24, agenda_feb24],
        staff_reports=fht.StaffReportCatalog(coded={"A01": [rpt_a01]}, landmark=[]),
        guideline_updates=[{"title": "C Norhill Redline Draft Oct 26", "pdf_url": redline}],
        minutes_pdfs=[min_legacy],
    )


def test_classify_hahc_page_pdf_urls_filters_non_docket_files_inside_active_folders() -> None:
    skipped_urls = [
        "https://houstontx.gov/sites/default/files/planning/2026/2027-HAHC-Agenda-Schedule.pdf",
        "https://houstontx.gov/sites/default/files/planning/2026/A_Speaker_Rules_Report.pdf",
        "https://houstontx.gov/sites/default/files/planning/2026/2026-COA-Fees-Agenda.pdf",
        "https://houstontx.gov/sites/default/files/planning/2026/B01_Fees-Information_Draft.pdf",
        "https://www.houstontx.gov/sites/default/files/migrated/planning/Commissions/docs_pdfs/HAHC_Minutes/2025/03.13.2025-Ethics-Training-Minutes-ACTION.pdf",
        "https://www.houstontx.gov/sites/default/files/migrated/planning/Commissions/hahc_110526/ParkingMap_Agenda.pdf",
    ]

    result = fht.classify_hahc_page_pdf_urls(skipped_urls)

    assert result == fht.ClassifiedHahcPagePdfs(
        active_agenda_pdfs=[],
        staff_reports=fht.StaffReportCatalog(coded={}, landmark=[]),
        guideline_updates=[],
        minutes_pdfs=[],
    )


def test_classify_hahc_page_pdf_urls_enforces_min_tracker_year_across_legacy_and_cms_folders() -> None:
    min_2023 = "https://www.houstontx.gov/sites/default/files/migrated/planning/Commissions/docs_pdfs/HAHC_Minutes/2023/12.14.2023-HAHC-Minutes-ACTION.pdf"
    min_2024 = "https://www.houstontx.gov/sites/default/files/migrated/planning/Commissions/docs_pdfs/HAHC_Minutes/2024/03.14.24%20HAHCMinutes%20ACTION.pdf"
    # Tracked-year hahc_minutes_2025 verifies the minutes[/_-] exclusion directly without year masking.
    min_legacy_sep_2025 = "https://www.houstontx.gov/sites/default/files/migrated/planning/Commissions/hahc_minutes_2025/12.14.2025_Agenda.pdf"
    legacy_dec23 = "https://www.houstontx.gov/sites/default/files/migrated/planning/Commissions/hahc_120523/Draft_HAHC_Agenda.pdf"
    legacy_feb23 = "https://www.houstontx.gov/sites/default/files/migrated/planning/Commissions/hahc_020823/Draft_HAHC_Agenda.pdf"
    legacy_8digit_2023 = "https://www.houstontx.gov/sites/default/files/migrated/planning/Commissions/hahc_12052023/Draft_HAHC_Agenda.pdf"
    legacy_8digit_2024 = "https://www.houstontx.gov/sites/default/files/migrated/planning/Commissions/hahc_01182024/Draft_HAHC_Agenda.pdf"
    legacy_4digit_2023 = "https://www.houstontx.gov/sites/default/files/migrated/planning/Commissions/hahc_2023/Draft_HAHC_Agenda.pdf"
    legacy_4digit_2024 = "https://www.houstontx.gov/sites/default/files/migrated/planning/Commissions/hahc_2024_spring/Draft_HAHC_Agenda.pdf"
    legacy_fname_2023 = "https://www.houstontx.gov/sites/default/files/migrated/planning/Commissions/hahc_packet/12_14_2023_Draft_HAHC_Agenda.pdf"
    agenda_2023 = "https://houstontx.gov/sites/default/files/planning/2023/12_14_2023_Draft_HAHC_Agenda.pdf"
    agenda_2027 = "https://houstontx.gov/sites/default/files/planning/2027/01_14_2027_Draft_HAHC_Agenda.pdf"
    archived_bare = "https://www.houstontx.gov/sites/default/files/migrated/planning/Commissions/minutes_hahc17/HAHC_Signed_Minutes_101917.pdf"

    result = fht.classify_hahc_page_pdf_urls(
        [
            min_2023,
            min_2024,
            min_legacy_sep_2025,
            legacy_dec23,
            legacy_feb23,
            legacy_8digit_2023,
            legacy_8digit_2024,
            legacy_4digit_2023,
            legacy_4digit_2024,
            legacy_fname_2023,
            agenda_2023,
            agenda_2027,
            archived_bare,
        ]
    )

    assert result == fht.ClassifiedHahcPagePdfs(
        active_agenda_pdfs=[agenda_2027, legacy_8digit_2024, legacy_4digit_2024],
        staff_reports=fht.StaffReportCatalog(coded={}, landmark=[]),
        guideline_updates=[],
        minutes_pdfs=[min_2024],
    )


def test_parse_meeting_date_handles_8digit_legacy_folder_without_2020_truncation() -> None:
    url = "https://www.houstontx.gov/sites/default/files/migrated/planning/Commissions/hahc_12102026/A01_400_Heights_Blvd_Draft.pdf"
    assert fht.parse_meeting_date_from_url_or_text(url, "") == "2026-12-10"


def test_classify_hahc_page_pdf_urls_sorts_agendas_coded_and_landmark_reports_newest_first() -> None:
    agenda_old = "https://houstontx.gov/sites/default/files/planning/2026/11_05_2026_Draft_HAHC_Agenda.pdf"
    agenda_new = "https://houstontx.gov/sites/default/files/planning/2026/12_10_2026_Draft_HAHC_Agenda.pdf"
    rpt_nov26 = "https://www.houstontx.gov/sites/default/files/migrated/planning/Commissions/hahc_110526/A01_400_Heights_Blvd_Draft.pdf"
    rpt_dec26_8digit = "https://www.houstontx.gov/sites/default/files/migrated/planning/Commissions/hahc_12102026/A01_400_Heights_Blvd_Draft.pdf"
    rpt_2027_undated = "https://houstontx.gov/sites/default/files/planning/2027/A01_400_Heights_Blvd_Draft.pdf"
    lm_old = "https://houstontx.gov/sites/default/files/planning/2026/A_1818_Sunset_Landmark_Report_11_05_2026.pdf"
    lm_new = "https://houstontx.gov/sites/default/files/planning/2026/A_1818_Sunset_Landmark_Report_12_10_2026.pdf"

    result = fht.classify_hahc_page_pdf_urls(
        [agenda_old, agenda_new, rpt_nov26, rpt_dec26_8digit, rpt_2027_undated, lm_old, lm_new]
    )

    assert result.active_agenda_pdfs == [agenda_new, agenda_old]
    assert result.staff_reports.coded == {"A01": [rpt_2027_undated, rpt_dec26_8digit, rpt_nov26]}
    assert result.staff_reports.landmark == [lm_new, lm_old]


def test_match_staff_report_url_disambiguates_sections_and_supports_d_and_unit_letters() -> None:
    a01 = "https://www.houstontx.gov/sites/default/files/planning/2026/A01_HAHC_503_Sul_Ross_Draft.pdf"
    b01 = "https://www.houstontx.gov/sites/default/files/planning/2026/B01_3023%20Del%20Monte_Addition_Draft_12_10_2026.pdf"
    d04 = "https://www.houstontx.gov/sites/default/files/planning/2026/D04_919_Henderson_Draft.pdf"
    b12 = "https://www.houstontx.gov/sites/default/files/planning/2026/B12_1718B_Lubbock_draft.pdf"
    catalog = fht.StaffReportCatalog(
        coded={"A01": [a01], "B01": [b01], "D04": [d04], "B12": [b12]},
        landmark=[],
    )

    assert fht.match_staff_report_url("1", "3023 Del Monte Dr", catalog) == b01
    assert fht.match_staff_report_url("1", "503 Sul Ross St", catalog) == a01
    assert fht.match_staff_report_url("4", "919 Henderson St", catalog) == d04
    assert fht.match_staff_report_url("12", "1718B Lubbock St", catalog) == b12


def test_match_staff_report_url_prefers_newer_dates_across_codes_and_unsorted_landmarks() -> None:
    a05_old = "https://www.houstontx.gov/sites/default/files/planning/2026/A05_712_Avondale_Draft_11_05_2026.pdf"
    b05_new = "https://www.houstontx.gov/sites/default/files/planning/2026/B05_712_Avondale_Draft_12_10_2026.pdf"
    lm_old = "https://www.houstontx.gov/sites/default/files/planning/2026/A_1818_Sunset_Blvd_Landmark_Report_11_05_2026.pdf"
    lm_new = "https://www.houstontx.gov/sites/default/files/planning/2026/A_1818_Sunset_Blvd_Landmark_Report_12_10_2026.pdf"
    catalog = fht.StaffReportCatalog(
        coded={"A05": [a05_old], "B05": [b05_new]},
        landmark=[lm_old, lm_new],
    )

    assert fht.match_staff_report_url("5", "712 Avondale St", catalog) == b05_new
    assert fht.match_staff_report_url("*", "712 Avondale St", catalog) == b05_new
    assert fht.match_staff_report_url("PH", "1818 Sunset Boulevard", catalog) == lm_new


def test_match_staff_report_url_prefers_cross_code_exact_match_over_section_collision() -> None:
    b02_oak = "https://www.houstontx.gov/sites/default/files/planning/2026/B02_840_Oak_St_Draft.pdf"
    b11_pine = "https://www.houstontx.gov/sites/default/files/planning/2026/B11_840_Pine_St_Draft.pdf"
    catalog = fht.StaffReportCatalog(coded={"B02": [b02_oak], "B11": [b11_pine]}, landmark=[])

    assert fht.match_staff_report_url("2", "840 Pine St", catalog) == b11_pine
    assert fht.match_staff_report_url("2", "999 Oak St", catalog) == ""
    assert fht.match_staff_report_url("*", "840", catalog) == ""


@pytest.mark.parametrize(
    ("code", "filename", "item_num", "matching_addr", "conflicting_addr"),
    [
        pytest.param("B08", "B08_500_North_Blvd_Draft.pdf", "8", "500 North Blvd", "500 South St", id="directional_only_street"),
        pytest.param("B09", "B09_500_W_North_Blvd_Draft.pdf", "9", "500 W North Blvd", "500 W South Blvd", id="pass2_strips_leading_directional"),
        pytest.param("B10", "B10_500_North_Pine_St_Draft.pdf", "10", "500 North Pine St", "500 North Oak St", id="spelled_out_directional_excluded"),
        pytest.param("B03", "B03_500_W_11_St_Draft.pdf", "3", "500 W 11 St", "500 Main St", id="numeric_street_name"),
        pytest.param("B04", "B04_500_E_Avenue_B_Draft.pdf", "4", "500 E Avenue B", "500 E Avenue C", id="single_letter_street_strips_cardinal"),
    ],
)
def test_match_staff_report_url_symmetric_street_token_variants(
    code: str,
    filename: str,
    item_num: str,
    matching_addr: str,
    conflicting_addr: str,
) -> None:
    url = f"https://www.houstontx.gov/sites/default/files/planning/2026/{filename}"
    catalog = fht.StaffReportCatalog(coded={code: [url]}, landmark=[])

    assert fht.match_staff_report_url(item_num, matching_addr, catalog) == url
    assert fht.match_staff_report_url(item_num, conflicting_addr, catalog) == ""
    assert fht.match_staff_report_url(item_num, "500", catalog) == ""


def test_match_staff_report_url_unnamed_street_fallback_requires_exact_house_number() -> None:
    c03_unnamed = "https://www.houstontx.gov/sites/default/files/planning/2026/C03_415_Draft.pdf?v=1"
    catalog = fht.StaffReportCatalog(coded={"C03": [c03_unnamed]}, landmark=[])

    assert fht.match_staff_report_url("3", "415 Columbia St", catalog) == c03_unnamed
    assert fht.match_staff_report_url("3", "999 Columbia St", catalog) == ""


def test_match_staff_report_url_unnumbered_sole_section_fallback_and_ambiguity_guard() -> None:
    c07_unnumbered = "https://www.houstontx.gov/sites/default/files/planning/2026/C07_Unnumbered_Staff_Report.pdf"
    a06_unnumbered = "https://www.houstontx.gov/sites/default/files/planning/2026/A06_Unnumbered_Old.pdf"
    b06_unnumbered = "https://www.houstontx.gov/sites/default/files/planning/2026/B06_Unnumbered_New.pdf"
    b12_numbered = "https://www.houstontx.gov/sites/default/files/planning/2026/B12_1718_Lubbock_Draft.pdf"
    catalog = fht.StaffReportCatalog(
        coded={
            "C07": [c07_unnumbered],
            "A06": [a06_unnumbered],
            "B06": [b06_unnumbered],
            "B12": [b12_numbered],
        },
        landmark=[],
    )

    assert fht.match_staff_report_url("7", "415 Columbia St", catalog) == c07_unnumbered
    assert fht.match_staff_report_url("6", "415 Columbia St", catalog) == ""
    assert fht.match_staff_report_url("12", "Unnumbered Reserve", catalog) == ""


def test_match_staff_report_url_isolates_ph_from_coa_and_rejects_date_suffix_house_numbers() -> None:
    b01_dated = "https://www.houstontx.gov/sites/default/files/planning/2026/B01_3023%20Del%20Monte_Addition_Draft_12_10_2026.pdf"
    lm_dated = "https://www.houstontx.gov/sites/default/files/planning/2026/A_1818_Sunset_Blvd_Protected_Landmark_Report_12_10_2026.pdf"
    catalog = fht.StaffReportCatalog(coded={"B01": [b01_dated]}, landmark=[lm_dated])

    assert fht.match_staff_report_url("PH", "1818 Sunset Boulevard", catalog) == lm_dated
    assert fht.match_staff_report_url("PH", "1818 Main St", catalog) == ""
    assert fht.match_staff_report_url("PH", "3023 Del Monte Dr", catalog) == ""
    assert fht.match_staff_report_url("1", "2026 Del Monte Dr", catalog) == ""
    assert fht.match_staff_report_url("9", "10 Del Monte Dr", catalog) == ""
    assert fht.match_staff_report_url("PH", "2026 Sunset Blvd", catalog) == ""
    assert fht.match_staff_report_url("PH", "10 Sunset Blvd", catalog) == ""


def test_parse_coa_tables_from_text_attaches_active_report_to_wrapped_ph_address() -> None:
    lm_url = "https://www.houstontx.gov/sites/default/files/planning/2026/A_1818_Sunset_Blvd_Protected_Landmark_Report.pdf"
    docket = (
        "A. Public Hearing and Consideration of a Protected Landmark Designation application "
        "for the E.H. Fleming House, 1818\n"
        "   Sunset Boulevard, Houston, TX 77005.\n"
        "B. Consideration of the following Applications for Certificates of Appropriateness:\n"
    )

    items = fht.parse_coa_tables_from_text(
        docket,
        "2026-12-10",
        "https://houstontx.gov/sites/default/files/planning/2026/12_10_2026_Draft_HAHC_Agenda.pdf",
        is_active_agenda=True,
        staff_reports=fht.StaffReportCatalog(coded={}, landmark=[lm_url]),
    )

    assert len(items) == 1
    assert items[0]["item_num"] == "PH"
    assert items[0]["address"] == "1818 Sunset Boulevard"
    assert items[0]["staff_report_url"] == lm_url


def test_parse_coa_tables_from_text_suppresses_ph_report_on_inactive_minutes_even_with_catalog() -> None:
    lm_url = "https://www.houstontx.gov/sites/default/files/planning/2026/A_1818_Sunset_Blvd_Protected_Landmark_Report.pdf"
    minutes_text = (
        "A. Public Hearing and Consideration of a Protected Landmark Designation application "
        "for the E.H. Fleming House, 1818\n"
        "   Sunset Boulevard, Houston, TX 77005.\n"
    )

    items = fht.parse_coa_tables_from_text(
        minutes_text,
        "2026-12-10",
        "https://houstontx.gov/sites/default/files/planning/2026/12.10.2026_HAHC_Minutes.pdf",
        is_active_agenda=False,
        staff_reports=fht.StaffReportCatalog(coded={}, landmark=[lm_url]),
    )

    assert len(items) == 1
    assert items[0]["address"] == "1818 Sunset Boulevard"
    assert items[0]["staff_report_url"] == ""


def test_parse_coa_tables_from_text_preserves_wrapped_street_prefixes_before_newline() -> None:
    docket = (
        "A. Public Hearing and Consideration of a Landmark Designation application "
        "for West House, 1818 W.\n"
        "   Clay Street, Houston, TX 77019.\n"
        "B. Public Hearing and Consideration of a Landmark Designation application "
        "for Saint House, 1900 St.\n"
        "   Charles Street, Houston, TX 77003.\n"
    )

    items = fht.parse_coa_tables_from_text(
        docket,
        "2026-12-10",
        "https://houstontx.gov/sites/default/files/planning/2026/12_10_2026_Draft_HAHC_Agenda.pdf",
        is_active_agenda=True,
    )

    assert [it["address"] for it in items] == ["1818 W. Clay Street", "1900 St. Charles Street"]


def test_parse_coa_tables_from_text_stops_ph_address_at_period_and_directives() -> None:
    docket = (
        "A. Public Hearing and Consideration of a Landmark Designation application "
        "for Alpha House, 1400 Main St.\n"
        "   There were no speakers.\n"
        "B. Public Hearing and Consideration of a Landmark Designation application "
        "for Beta House, 1500 Avenue B.   \n"
        "   Council District C.\n"
        "C. Public Hearing and Consideration of a Landmark Designation application "
        "for Gamma House, 1600 Oak Street\n"
        "   Action: Deferred\n"
        "D. Public Hearing and Consideration of a Landmark Designation application "
        "for Delta House, 1700 Main St\n"
        "   H. Director Report\n"
    )

    items = fht.parse_coa_tables_from_text(
        docket,
        "2026-12-10",
        "https://houstontx.gov/sites/default/files/planning/2026/12_10_2026_Draft_HAHC_Agenda.pdf",
        is_active_agenda=False,
    )

    assert [it["address"] for it in items] == [
        "1400 Main St",
        "1500 Avenue B",
        "1600 Oak Street",
        "1700 Main St",
    ]
