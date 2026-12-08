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


_TABLE_HEADER = [
    "                                                                       Historic District or           Staff",
    "   #      Address                   Application Type",
    "                                                                             Landmark             Recommendation",
]


class _FakeHttpResponse:
    def __init__(self, body: bytes = b"", status: int = 200) -> None:
        self._body = body
        self.status = status

    def __enter__(self) -> "_FakeHttpResponse":
        return self

    def __exit__(self, exc_type, exc, tb) -> bool:
        return False

    def read(self) -> bytes:
        return self._body


def test_parse_coa_tables_isolates_multiline_partial_approval_and_cor_rows() -> None:
    docket = "\n".join(
        _TABLE_HEADER
        + [
            "   1    100 Maple St              Alteration - Addition                  Norhill                    Approval",
            "                                                                                                Partial Approval:",
            "                                                                                               Denial of window",
            "   2    200 Cedar St              Alteration - Windows            Houston Heights East",
            "                                                                                              replacement, allowance",
            "                                                                                                 of front porch.",
            "   3    300 Elm St                Alteration - Siding                    Norhill                    Approval",
            "                                                                                             Denial of COA, Issuance of",
            "   4    400 Birch St              Alteration - Windows             Woodland Heights           COR for work performed",
            "                                                                                             without a COA and permit.",
            "   5    500 Willow St             Alteration - Roof                      Norhill                     Denial",
        ]
    )

    items = fht.parse_coa_tables_from_text(
        docket,
        "2026-10-08",
        "https://houstontx.gov/sites/default/files/planning/2026/10.08.2026_HAHC_Minutes.pdf",
        is_active_agenda=False,
    )

    assert [(it["item_num"], it["address"], it["outcome"], it["outcome_detail"]) for it in items] == [
        ("1", "100 Maple St", "approved", "Approval"),
        (
            "2",
            "200 Cedar St",
            "approved_conditions",
            "Partial Approval: Denial of window replacement, allowance of front porch.",
        ),
        ("3", "300 Elm St", "approved", "Approval"),
        (
            "4",
            "400 Birch St",
            "denied_or_cor",
            "Denial of COA, Issuance of COR for work performed without a COA and permit.",
        ),
        ("5", "500 Willow St", "denied_or_cor", "Denial"),
    ]
    assert items[0]["agenda_or_minutes_url"].startswith("https://www.houstontx.gov/")


def test_parse_coa_tables_keeps_wrapped_app_type_and_cor_on_last_row() -> None:
    docket = "\n".join(
        _TABLE_HEADER
        + [
            "   1    600 Pine St               Alteration - Porch                Avondale East                   Approval",
            "                                  Alteration - Addition,                                     Approval and Issuance of",
            "   2    800 Walnut St                                                    Norhill",
            "                                    Porch or Balcony                                                   COR",
        ]
    )

    items = fht.parse_coa_tables_from_text(
        docket,
        "2026-02-12",
        "https://www.houstontx.gov/sites/default/files/planning/2026/02.12.2026_HAHC_Minutes.pdf",
        is_active_agenda=False,
    )

    assert len(items) == 2
    assert items[1]["app_type"] == "Alteration - Addition, Porch or Balcony"
    assert items[1]["outcome"] == "denied_or_cor"
    assert items[1]["outcome_detail"] == "Approval and Issuance of COR"


def test_parse_coa_tables_preserves_no_recommendation_and_lowercase_continuations() -> None:
    docket = "\n".join(
        _TABLE_HEADER
        + [
            "                                  Demolition - Single Family                                          No",
            "   1    100 Cypress St                                                  Starkweather",
            "                                         Residential                                            Recommendation",
            "                                                                                             Approval with conditions: retain",
            "                                                                                             original frames. No windows to be",
            "   2    400 Pecan St              Alteration - Windows                   Norhill               replaced without",
            "                                                                                             approval from the historic",
            "                                                                                             preservation staff",
            "   3    500 Laurel St             New Construction - SFR             Woodland Heights              Approval",
        ]
    )

    items = fht.parse_coa_tables_from_text(
        docket,
        "2026-07-16",
        "https://www.houstontx.gov/sites/default/files/planning/2026/07.16.2026_HAHC_Minutes.pdf",
        is_active_agenda=False,
    )

    by_num = {it["item_num"]: it for it in items}
    assert set(by_num.keys()) == {"1", "2", "3"}
    assert by_num["1"]["app_type"] == "Demolition - Single Family Residential"
    assert by_num["1"]["outcome"] == "deferred"
    assert by_num["1"]["outcome_detail"] == "No Recommendation"
    assert by_num["2"]["outcome"] == "approved_conditions"
    assert by_num["2"]["outcome_detail"] == (
        "Approval with conditions: retain original frames. No windows to be replaced without "
        "approval from the historic preservation staff"
    )
    assert by_num["3"]["outcome"] == "approved"


def test_parse_coa_tables_captures_vertically_centered_two_line_address_row() -> None:
    docket = "\n".join(
        _TABLE_HEADER
        + [
            "   1    600 Ash St                New Construction - Garage              Norhill          Denial - does not satisfy criteria",
            "        700 Hickory St",
            "   2                              Revision - SFR                     Old Sixth Ward                Approval",
            "        Unit B",
        ]
    )

    items = fht.parse_coa_tables_from_text(
        docket,
        "2026-07-16",
        "https://www.houstontx.gov/sites/default/files/planning/2026/07.16.2026_HAHC_Minutes.pdf",
        is_active_agenda=False,
    )

    by_num = {it["item_num"]: it for it in items}
    assert set(by_num.keys()) == {"1", "2"}
    assert by_num["1"]["outcome"] == "denied_or_cor"
    assert by_num["2"]["address"] == "700 Hickory St Unit B"
    assert by_num["2"]["app_type"] == "Revision - SFR"
    assert by_num["2"]["historic_district"] == "Old Sixth Ward"
    assert by_num["2"]["outcome"] == "approved"


@pytest.mark.parametrize(
    ("raw_rec", "is_active_agenda", "expected_outcome", "expected_detail"),
    [
        pytest.param("COR", False, "denied_or_cor", "COR", id="standalone_cor"),
        pytest.param("C.O.R.", False, "denied_or_cor", "C.O.R.", id="dotted_cor"),
        pytest.param(
            "COR for work performed without a COA and permit.",
            False,
            "denied_or_cor",
            "COR for work performed without a COA and permit.",
            id="cor_without_coa",
        ),
        pytest.param(
            "Approval and Issuance of COR",
            False,
            "denied_or_cor",
            "Approval and Issuance of COR",
            id="approval_and_issuance_of_cor",
        ),
        pytest.param(
            "Partial Approval: Denial of window replacement, allowance of front porch",
            False,
            "approved_conditions",
            "Partial Approval: Denial of window replacement, allowance of front porch",
            id="partial_approval_precedes_denial",
        ),
        pytest.param("Denial", False, "denied_or_cor", "Denial", id="plain_denial"),
        pytest.param("Deferred", False, "deferred", "Deferred", id="deferred"),
        pytest.param("No Recommendation", False, "deferred", "No Recommendation", id="no_recommendation_minutes"),
        pytest.param("No Recommendation", True, "pending_agenda", "No Recommendation", id="no_recommendation_active"),
        pytest.param("Approval w/conditions", False, "approved_conditions", "Approval w/conditions", id="conditional_approval"),
        pytest.param("Approval", False, "approved", "Approval", id="plain_approval"),
        pytest.param(
            "Approval of decorative corner porch",
            False,
            "approved",
            "Approval of decorative corner porch",
            id="word_boundary_prevents_false_cor_match",
        ),
        pytest.param("", True, "pending_agenda", "Scheduled for HAHC Public Hearing", id="empty_active_agenda"),
    ],
)
def test_classify_outcome_precedence(
    raw_rec: str,
    is_active_agenda: bool,
    expected_outcome: str,
    expected_detail: str,
) -> None:
    assert fht.classify_outcome(raw_rec, is_active_agenda=is_active_agenda) == (
        expected_outcome,
        expected_detail,
    )


@pytest.mark.parametrize(
    ("table_rec", "staff_rec", "comm_act", "expected_outcome", "expected_substring"),
    [
        pytest.param(
            "Denial of COA",
            "Denial of COA, Issuance of COR for work performed without a COA.",
            "Approved staff's recommendation.",
            "denied_or_cor",
            "Issuance of COR for work performed without a COA.",
            id="adopted_staff_cor_keeps_full_staff_rec",
        ),
        pytest.param(
            "Approval",
            "Approval.",
            "Defer application to allow revised porch elevation.",
            "deferred",
            "Commission Action: Defer application",
            id="independent_commission_deferral",
        ),
        pytest.param(
            "Approval w/conditions",
            "Approval with conditions: retain original wood siding on front facade.",
            "Accepts staff's recommendations with conditions listed.",
            "approved_conditions",
            "retain original wood siding on front facade.",
            id="clean_conditions_listed_confirmation",
        ),
        pytest.param(
            "Approval",
            "Approval.",
            "Approved staff's recommendation with the condition the original veneer is retained and repaired.",
            "approved_conditions",
            "Commission Action: Approved staff's recommendation with the condition the original veneer",
            id="unpunctuated_commission_added_condition",
        ),
        pytest.param(
            "Approval w/conditions",
            "Approval with conditions: retain original wood window frames.",
            "Accepted staff's recommendation with the exception that the awning return to the commission.",
            "approved_conditions",
            "with the exception",
            id="commission_added_exception",
        ),
        pytest.param(
            "Denial of COA, COR",
            "Denial of COA and Issuance of COR with conditions per staff.",
            "Approved staff recommendation as presented with the additional condition that staff verify siding size.",
            "denied_or_cor",
            "Denial / COR - Commission Action:",
            id="staff_cor_with_commission_additional_condition",
        ),
        pytest.param(
            "Approval",
            "Approval.",
            "Commission did not accept staff's recommendation and denied the application.",
            "denied_or_cor",
            "Commission Action: Commission did not accept staff's recommendation",
            id="negated_staff_confirmation_routes_to_denial",
        ),
        pytest.param(
            "Approval",
            "Approval.",
            "Deferred per staff.",
            "deferred",
            "Commission Action: Deferred per staff.",
            id="overriding_deferral_referencing_per_staff",
        ),
    ],
)
def test_minutes_commission_action_reconciliation_via_table_parse(
    table_rec: str,
    staff_rec: str,
    comm_act: str,
    expected_outcome: str,
    expected_substring: str,
) -> None:
    minutes_text = "\n".join(
        _TABLE_HEADER
        + [
            f"   1    100 Maple St              Alteration - Windows                   Norhill               {table_rec}",
            "",
            "B.1    100 MAPLE STREET",
            f"Staff recommendation: {staff_rec}",
            f"Commission action: {comm_act}",
            "Speaker(s): None",
        ]
    )

    items = fht.parse_coa_tables_from_text(
        minutes_text,
        "2026-10-08",
        "https://www.houstontx.gov/sites/default/files/planning/2026/10.08.2026_HAHC_Minutes.pdf",
        is_active_agenda=False,
    )
    assert len(items) == 1
    assert items[0]["outcome"] == expected_outcome
    assert expected_substring in items[0]["outcome_detail"]


def test_minutes_joint_commission_actions_support_two_item_oxford_comma_and_single_for_item() -> None:
    minutes_text = "\n".join(
        _TABLE_HEADER
        + [
            "   1    100 Oak St                Alteration - Windows                   Norhill                    Approval",
            "   6    600 Cedar St              Alteration - Addition            Houston Heights West              Denial",
            "   7    600 Cedar St              New Construction - Garage        Houston Heights West              Denial",
            "   8    600 Cedar St              Alteration - Porch               Houston Heights West              Denial",
            "",
            "B.01   100 OAK STREET",
            "Staff recommendation: Approval.",
            "Commission action for item B.1: Deferred to next meeting.",
            "Speaker(s): None",
            "",
            "B6.    600 CEDAR STREET",
            "Staff recommendation: Denial.",
            "",
            "B7.    600 CEDAR STREET",
            "Staff recommendation: Denial.",
            "",
            "B8.    600 CEDAR STREET",
            "Staff recommendation: Denial.",
            "Commission action for items B.6, B.7, and B.8: Deferred.",
            "Speaker(s): Applicant",
        ]
    )

    items = fht.parse_coa_tables_from_text(
        minutes_text,
        "2026-09-12",
        "https://www.houstontx.gov/sites/default/files/planning/2026/09.12.2026_Minutes.pdf",
        is_active_agenda=False,
    )
    by_num = {it["item_num"]: it for it in items}
    assert by_num["1"]["outcome"] == "deferred"
    assert by_num["1"]["outcome_detail"] == "Commission Action: Deferred to next meeting."
    for num in ("6", "7", "8"):
        assert by_num[num]["outcome"] == "deferred"
        assert by_num[num]["outcome_detail"] == "Commission Action: Deferred."


def test_minutes_hyphenated_and_compact_unit_letter_addresses_do_not_bleed() -> None:
    minutes_text = "\n".join(
        _TABLE_HEADER
        + [
            "  11    1716 Spruce St            Alteration - Addition              Old Sixth Ward                 Approval",
            "  12    1718-B Spruce St          Alteration - Porch                 Old Sixth Ward                 Approval",
            "  13    1720B Spruce St           Alteration - Windows               Old Sixth Ward                 Approval",
            "",
            "B.11   1716 SPRUCE STREET",
            "Staff recommendation: Approval.",
            "",
            "B.12   1718-B SPRUCE STREET",
            "Staff recommendation: Approval.",
            "Commission action: Denied.",
            "Speaker(s): None",
            "",
            "B.13   1720B SPRUCE STREET",
            "Staff recommendation: Approval.",
            "Commission action(s): Deferred pending revised drawings.",
            "Speaker(s): None",
        ]
    )

    items = fht.parse_coa_tables_from_text(
        minutes_text,
        "2026-12-10",
        "https://www.houstontx.gov/sites/default/files/planning/2026/12.10.2026_Minutes.pdf",
        is_active_agenda=False,
    )
    by_num = {it["item_num"]: it for it in items}
    assert by_num["11"]["outcome"] == "approved"
    assert by_num["12"]["outcome"] == "denied_or_cor"
    assert by_num["12"]["outcome_detail"] == "Commission Action: Denied."
    assert by_num["13"]["outcome"] == "deferred"
    assert by_num["13"]["outcome_detail"] == "Commission Action: Deferred pending revised drawings."


def test_minutes_omnibus_consent_block_does_not_overwrite_preceding_item() -> None:
    minutes_text = "\n".join(
        _TABLE_HEADER
        + [
            "  15    500 Pine St               Alteration - Siding                    Norhill                    Approval",
            "",
            "A.15   500 PINE STREET",
            "Staff recommendation: Approve recommendations for Item(s) A. 1, 2, 3, 4, and 15.",
            "Commission action: Accepted staff recommendations for all items listed above, Certificates of Appropriateness (COA) and Certificates of Remediation (COR).",
            "Speaker(s): None",
        ]
    )

    items = fht.parse_coa_tables_from_text(
        minutes_text,
        "2025-02-27",
        "https://www.houstontx.gov/sites/default/files/planning/2025/02.27.2025_Minutes.pdf",
        is_active_agenda=False,
    )
    assert len(items) == 1
    assert items[0]["outcome"] == "approved"
    assert items[0]["outcome_detail"] == "Approval"


def test_table_skips_subject_subheader_stops_at_note_and_keeps_centered_final_and_cor_rows() -> None:
    docket = "\n".join(
        _TABLE_HEADER
        + [
            "                                                                                              (SUBJECT TO COMMISSION ACTION )",
            "                                                                                                    Denial.",
            "   1    100 Elm St                Alteration - Siding                    Norhill",
            "                                                                                              Issuance of COR with conditions",
            "   2    200 Oak St                Alteration - Addition              Woodland Heights               Approval",
            "                                 New Construction - Garage or                                       Approval",
            "   3    300 Maple St                                                     Norhill",
            "                                          Carport                                                 w/conditions",
            '*NOTE: Removed of Item, "400 Birch St., Demolition - Garage or Carport, Norhill - Approval"',
        ]
    )

    items = fht.parse_coa_tables_from_text(
        docket,
        "2026-05-21",
        "https://www.houstontx.gov/sites/default/files/planning/2026/05.21.2026_Minutes.pdf",
        is_active_agenda=False,
    )
    by_num = {it["item_num"]: it for it in items}
    assert set(by_num.keys()) == {"1", "2", "3"}

    assert by_num["1"]["outcome"] == "denied_or_cor"
    assert by_num["1"]["outcome_detail"] == "Denial. Issuance of COR with conditions"
    assert "SUBJECT TO COMMISSION ACTION" not in by_num["1"]["outcome_detail"]
    assert by_num["2"]["outcome"] == "approved"
    assert by_num["2"]["outcome_detail"] == "Approval"
    assert by_num["3"]["app_type"] == "New Construction - Garage or Carport"
    assert by_num["3"]["app_category"] == "new_construction"
    assert by_num["3"]["outcome"] == "approved_conditions"
    assert by_num["3"]["outcome_detail"] == "Approval w/conditions"


@pytest.mark.parametrize(
    ("raw_url", "expected_url"),
    [
        pytest.param(
            "https://houstontx.gov/sites/default/files/planning/2026/12_10_2026 Draft Agenda.pdf",
            "https://www.houstontx.gov/sites/default/files/planning/2026/12_10_2026%20Draft%20Agenda.pdf",
            id="bare_https_houstontx_canonicalized",
        ),
        pytest.param(
            "http://houstontx.gov/planning/Commissions/HAHC.html",
            "https://www.houstontx.gov/planning/Commissions/HAHC.html",
            id="bare_http_houstontx_upgraded",
        ),
        pytest.param(
            "http://www.houstontx.gov/planning/Commissions/HAHC.html",
            "https://www.houstontx.gov/planning/Commissions/HAHC.html",
            id="www_http_houstontx_upgraded_to_https",
        ),
        pytest.param(
            "https://HOUSTONTX.GOV/sites/default/files/planning/2026/file.pdf",
            "https://www.houstontx.gov/sites/default/files/planning/2026/file.pdf",
            id="uppercase_bare_houstontx_canonicalized",
        ),
        pytest.param(
            "https://example.org/files/report draft.pdf?v=2",
            "https://example.org/files/report%20draft.pdf?v=2",
            id="external_host_preserved",
        ),
        pytest.param(
            "http://sub.houstontx.gov/files/report.pdf",
            "http://sub.houstontx.gov/files/report.pdf",
            id="subdomain_preserved",
        ),
    ],
)
def test_encode_url_canonicalizes_bare_houstontx_without_altering_other_hosts(
    raw_url: str,
    expected_url: str,
) -> None:
    assert fht.encode_url(raw_url) == expected_url


def test_fetch_bytes_retries_transient_url_error_and_uses_canonical_host(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    payload = b"%PDF-1.4 " + b"x" * 250
    seen_urls: list[str] = []
    sleeps: list[float] = []

    def _fake_urlopen(req, timeout=25):
        seen_urls.append(req.full_url)
        if len(seen_urls) < 3:
            raise fht.urllib.error.URLError("temporary DNS failure")
        return _FakeHttpResponse(body=payload)

    monkeypatch.setattr(fht, "CACHE_DIR", tmp_path / "hahc_pdfs")
    monkeypatch.setattr(fht.urllib.request, "urlopen", _fake_urlopen)
    monkeypatch.setattr(fht.time, "sleep", lambda sec: sleeps.append(sec))

    result = fht.fetch_bytes("http://houstontx.gov/sites/default/files/planning/2026/sample.pdf", retries=3)

    assert result == payload
    assert seen_urls == [
        "https://www.houstontx.gov/sites/default/files/planning/2026/sample.pdf",
        "https://www.houstontx.gov/sites/default/files/planning/2026/sample.pdf",
        "https://www.houstontx.gov/sites/default/files/planning/2026/sample.pdf",
    ]
    assert len(sleeps) == 2 and sleeps[0] < sleeps[1]

    # Subsequent call hits the disk cache written under tmp_path/hahc_pdfs without another HTTP request
    cached = fht.fetch_bytes("https://www.houstontx.gov/sites/default/files/planning/2026/sample.pdf", retries=3)
    assert cached == payload
    assert len(seen_urls) == 3


def test_fetch_bytes_fails_fast_on_404_without_retry(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    attempts = 0
    sleeps: list[float] = []

    def _fake_urlopen(req, timeout=25):
        nonlocal attempts
        attempts += 1
        raise fht.urllib.error.HTTPError(req.full_url, 404, "Not Found", hdrs=None, fp=None)

    monkeypatch.setattr(fht, "CACHE_DIR", tmp_path / "hahc_pdfs")
    monkeypatch.setattr(fht.urllib.request, "urlopen", _fake_urlopen)
    monkeypatch.setattr(fht.time, "sleep", lambda sec: sleeps.append(sec))

    with pytest.raises(fht.urllib.error.HTTPError) as exc_info:
        fht.fetch_bytes("https://houstontx.gov/sites/default/files/planning/2026/missing.pdf", retries=3)

    assert exc_info.value.code == 404
    assert attempts == 1
    assert sleeps == []


def test_verify_urls_head_retries_transient_url_error_and_canonicalizes_key(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[tuple[str, str]] = []
    sleeps: list[float] = []

    def _fake_urlopen(req, timeout=15):
        calls.append((req.get_method(), req.full_url))
        if len(calls) == 1:
            raise fht.urllib.error.URLError("transient reset")
        return _FakeHttpResponse(status=200)

    monkeypatch.setattr(fht.urllib.request, "urlopen", _fake_urlopen)
    monkeypatch.setattr(fht.time, "sleep", lambda sec: sleeps.append(sec))

    statuses = fht.verify_urls_head(
        ["https://houstontx.gov/sites/default/files/planning/2026/sample.pdf"],
        retries=2,
    )

    canonical = "https://www.houstontx.gov/sites/default/files/planning/2026/sample.pdf"
    assert statuses == {canonical: 200}
    assert calls == [("HEAD", canonical), ("HEAD", canonical)]
    assert sleeps == [0.8]


def test_verify_urls_head_retries_transient_503_on_405_range_get_fallback(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[tuple[str, str]] = []
    sleeps: list[float] = []

    def _fake_urlopen(req, timeout=15):
        method = req.get_method()
        calls.append((method, req.full_url))
        if method == "HEAD":
            raise fht.urllib.error.HTTPError(req.full_url, 405, "Method Not Allowed", hdrs=None, fp=None)
        if len(calls) == 2:
            raise fht.urllib.error.HTTPError(req.full_url, 503, "Service Unavailable", hdrs=None, fp=None)
        return _FakeHttpResponse(status=206)

    monkeypatch.setattr(fht.urllib.request, "urlopen", _fake_urlopen)
    monkeypatch.setattr(fht.time, "sleep", lambda sec: sleeps.append(sec))

    statuses = fht.verify_urls_head(
        ["https://www.houstontx.gov/sites/default/files/planning/2026/sample.pdf"],
        retries=2,
    )

    canonical = "https://www.houstontx.gov/sites/default/files/planning/2026/sample.pdf"
    assert statuses == {canonical: 206}
    assert calls == [("HEAD", canonical), ("GET", canonical), ("HEAD", canonical), ("GET", canonical)]
    assert len(sleeps) == 1 and sleeps[0] > 0


def test_parse_coa_tables_recognizes_revision_starter_and_leading_protected_landmark() -> None:
    docket = "\n".join(
        [
            "B. PUBLIC HEARING AND CONSIDERATION OF AND POSSIBLE ACTION ON A PROTECTED LANDMARK DESIGNATION APPLICATION FOR THE SAMPLE HOUSE, 1818 SUNSET BLVD, HOUSTON, TX 77005.",
            "Staff recommendation: Approve and forward the application to City Council.",
            "",
        ]
        + _TABLE_HEADER
        + [
            "   1    100 Oak St                Alteration - Addition                  Norhill                    Approval",
            "                                    Revision - Addition,",
            "   2    200 Cedar St                                               Woodland Heights                 Approval",
            "                                     Porch or Balcony",
        ]
    )

    items = fht.parse_coa_tables_from_text(
        docket,
        "2026-12-10",
        "https://www.houstontx.gov/sites/default/files/planning/2026/12_10_2026_Agenda.pdf",
        is_active_agenda=True,
    )
    desig = [it for it in items if it["app_category"] == "designation"]
    assert len(desig) == 1
    assert desig[0]["app_type"] == "Protected Landmark (PLM) Designation"

    by_num = {it["item_num"]: it for it in items if it["item_num"] != "PH"}
    assert by_num["1"]["app_type"] == "Alteration - Addition"
    assert by_num["2"]["app_type"] == "Revision - Addition, Porch or Balcony"
