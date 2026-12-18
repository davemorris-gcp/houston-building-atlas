"""Offline unit tests for fetch_plat_and_watchlist.py and cross-language JS/Python parity.

Covers UT-1..UT-5, UT-10, UT-13, UT-14, SCH-2, SCH-4/5, and SA-4 (stdlib-only Python 3.12 import).
"""

from __future__ import annotations

import json
import subprocess
import sys
from copy import deepcopy
from pathlib import Path
from unittest import mock

from atlas_pipeline import fetch_plat_and_watchlist as fpw

REPO_ROOT = Path(__file__).resolve().parents[2]
SCRIPT_PATH = REPO_ROOT / "pipeline" / "atlas_pipeline" / "fetch_plat_and_watchlist.py"


def test_ut1_excel_serial_to_iso_and_node_parity() -> None:
    """Verify floored Excel 1900 serial conversion eliminates +1 day drift and matches JS."""
    vectors = [
        (46296.60417, "2026-10-01"),
        (46310.60417, "2026-10-15"),
        ("46310.6041666667", "2026-10-15"),
        (46324.60417, "2026-10-29"),
        (46310.0, "2026-10-15"),
        (46310.99999, "2026-10-15"),
        ("10/15/2026", "2026-10-15"),
        ("2026-10-29", "2026-10-29"),
        ("TBD", ""),
        ("", ""),
        (None, ""),
    ]
    for raw_val, expected in vectors:
        assert fpw.excel_serial_to_iso(raw_val) == expected

    node_code = """
    import { excelSerialToIso } from './app/js/platMonitorHelpers.js';
    const inputs = [46296.60417, 46310.60417, '46310.6041666667', 46324.60417, 46310.0, 46310.99999, '10/15/2026', '2026-10-29', 'TBD', '', null];
    console.log(JSON.stringify(inputs.map((v) => excelSerialToIso(v))));
    """
    proc = subprocess.run(
        ["node", "--input-type=module", "-e", node_code],
        cwd=str(REPO_ROOT),
        check=True,
        capture_output=True,
        text=True,
    )
    js_results = json.loads(proc.stdout.strip())
    assert js_results == [expected for _, expected in vectors]


def test_ut2_multi_parcel_building_tier_aggregation() -> None:
    """Verify min(year_built >= 1836), override precedence, and multi-HCAD aggregation."""
    parsed = fpw.parse_hcad_account_list("152300000001; 0660450130001, 0660450130016")
    assert parsed["hcadIds"] == ["0152300000001", "0660450130001", "0660450130016"]

    res_multi_bld = fpw.resolve_multi_parcel_building_tier(
        [{"hcad": "0410170020150", "year_built": 0, "all_years": [0, 1928, 2005]}]
    )
    assert res_multi_bld["oldestYearBuilt"] == 1928
    assert res_multi_bld["suggestedTier"] == "1"

    res_1938_variance = fpw.resolve_multi_parcel_building_tier(
        [{"hcad": "0410170020151", "year_built": 0, "all_years": [0, 1938, 2005]}],
        flags=["variance"],
    )
    assert res_1938_variance["oldestYearBuilt"] == 1938
    assert res_1938_variance["suggestedTier"] == "1"

    res_amerimex = fpw.resolve_multi_parcel_building_tier(
        [
            {"hcad": "0660450130001", "year_built": 1966, "all_years": [1966]},
            {"hcad": "0660450130016", "year_built": 1964, "all_years": [1800, 1964, 1982]},
        ]
    )
    assert res_amerimex["oldestYearBuilt"] == 1964
    assert res_amerimex["suggestedTier"] == "2"

    res_override = fpw.resolve_multi_parcel_building_tier(
        [{"hcad": "0152300000001", "year_built": 1955, "all_years": [1955]}],
        curated_overrides={"0152300000001": {"year_built": 1894}},
    )
    assert res_override["oldestYearBuilt"] == 1894
    assert res_override["suggestedTier"] == "1"


def test_ut3_classify_item_exact_parity_with_js() -> None:
    """Verify exact screening parity between Python classify_item() and JS classifyPlatItem()."""
    base = {
        "name": "Greenfield Reserve Sec 1",
        "app": "2026-9900",
        "type": "Class 2 subdivision plat (C2)",
        "special": "",
        "section": "A. Consent",
        "city": "City",
        "prevSub": "",
        "superN": "ELDORADO / OATES PRAIRIE",
        "hd": "",
        "landUse": "Commercial",
        "lots": "1",
        "atlas": {"earliestYearBuilt": 0, "designations": [], "hasActivePermit": False},
    }
    cases = [
        base,
        {**base, "city": "ETJ"},
        {**base, "section": "D. Variances", "special": "Variance"},
        {
            **base,
            "section": "IV. Establish Public Hearing Date (Nov 12, 2026)",
            "type": "Class 3 Replat with Public Hearing Notice (C3N)",
        },
        {
            **base,
            "app": "DPV-26073533",
            "section": "K. Development Plat Variances",
            "type": "Development Plat Variance (DPV)",
        },
        {**base, "section": "F. Reconsideration of Requirements"},
        {**base, "atlas": {"earliestYearBuilt": 1964, "designations": [], "hasActivePermit": False}},
        {**base, "atlas": {"earliestYearBuilt": 0, "designations": [], "hasActivePermit": True}},
        {
            **base,
            "atlas": {
                "earliestYearBuilt": 0,
                "designations": ["City Landmark"],
                "hasActivePermit": False,
            },
        },
        {**base, "hd": "Old Sixth Ward Protected Historic District"},
        {**base, "prevSub": "Houston Heights", "superN": "GREATER HEIGHTS", "lots": "4"},
        {**base, "name": "First Baptist Chapel Reserve", "prevSub": ""},
    ]

    py_outputs = [fpw.classify_item(c) for c in cases]
    assert py_outputs[0]["group"] == "out"
    assert py_outputs[1]["group"] == "etj"
    for idx_in in (2, 3, 4, 5, 6, 7, 8, 10, 11):
        assert py_outputs[idx_in]["group"] == "check"
    assert py_outputs[9]["group"] == "designated"

    node_code = """
    import fs from 'node:fs';
    import { classifyPlatItem } from './app/js/platMonitorHelpers.js';
    const cases = JSON.parse(process.argv[1]);
    console.log(JSON.stringify(cases.map((c) => classifyPlatItem(c))));
    """
    proc = subprocess.run(
        ["node", "--input-type=module", "-e", node_code, json.dumps(cases)],
        cwd=str(REPO_ROOT),
        check=True,
        capture_output=True,
        text=True,
    )
    js_outputs = json.loads(proc.stdout.strip())
    for idx_c, (py_res, js_res) in enumerate(zip(py_outputs, js_outputs)):
        assert py_res["group"] == js_res["group"], f"Group mismatch on case {idx_c}"
        assert sorted(py_res["flags"]) == sorted(js_res["flags"]), f"Flags mismatch on case {idx_c}"


def test_ut4_outline_hearing_extraction_and_notice_classification_without_dpv_pollution(
    tmp_path: Path,
) -> None:
    """Verify Section IV hearing extraction and ensure C3N Public Hearing Notices with 'development plat' boilerplate are not misclassified as DPVs or cross-attached to unrelated prior-cycle apps."""
    outline_sample = """
    PLANNING COMMISSION AGENDA OUTLINE
    Thursday, October 29, 2026
    I. Call to Order
    IV. Establish a public hearing date of November 12, 2026
    a. Denton Street Villas
    b. Montrose Residences
    c. Wheeler Residences
    K. Development Plats with Variance Requests
    101 1501 Wichman Street  DPV
    """
    parsed = fpw.parse_agenda_outline_text(outline_sample)
    assert parsed["sec4_hearing_date_iso"] == "2026-11-12"
    assert "Montrose Residences" in parsed["sec4_hearing_names"]
    assert any(d["name"] == "1501 Wichman Street" for d in parsed["dpv_items"])

    # Simulate fetch_multi_cycle_agendas_and_notices notice parsing when PDF boilerplate mentions
    # "subdivision or development plat" on a 2026-1585_Montrose-Residences_PH.pdf C3N notice.
    sample_html = (
        '<a href="2026/2026-1585_Montrose-Residences_PH.pdf">Montrose</a>'
        '<a href="2026/DPV-26075937-1501-Wichman-Street.pdf">Wichman</a>'
    ).encode("utf-8")
    montrose_pdf_text = (
        "CITY OF HOUSTON PLANNING COMMISSION PUBLIC HEARING NOTICE\n"
        "Pursuant to Chapter 42 governing any subdivision or development plat:\n"
        "REFERENCE NUMBER : 2026-1585\n"
        "PROJECT NAME : Montrose Residences C3N\n"
        "property located at north of West Clay Street, west of Waugh Drive.\n"
        "The applicant is requesting a replat into six single-family residential lots.\n"
        "Thursday, November 12, 2026 at 2:30 p.m.\n"
    )
    wichman_pdf_text = (
        "DEVELOPMENT PLAT VARIANCE NOTICE\n"
        "REFERENCE NUMBER : 26075937\n"
        "PROJECT NAME : 1501 Wichman Street DPV\n"
        "property located at 1501 Wichman Street.\n"
        "The applicant is requesting a development plat variance for a 5-foot garage building line.\n"
        "Thursday, October 29, 2026 at 2:30 p.m.\n"
    )

    def fake_fetch_bytes(url: str, timeout: int = 20, data=None, headers=None) -> bytes:
        if "DevelopRegs" in url:
            return b'<a href="docs_pdfs/Plat_report/2026/Plat-Current-Agenda-Spreadsheet-10-01-2026.xlsx">1</a><a href="docs_pdfs/Plat_report/2026/Plat-Current-Agenda-Spreadsheet-10-29-2026.xlsx">2</a>'
        if "Commissions" in url and url.endswith(".pdf"):
            return b"FAKE_OUTLINE_PDF" if "102926" in url else b""
        if "Commissions" in url:
            return b""
        if url == fpw.NOTICES_URL:
            return sample_html
        if "Montrose-Residences_PH.pdf" in url:
            return b"PDF_MONTROSE"
        if "DPV-26075937" in url:
            return b"PDF_WICHMAN"
        return b""

    def fake_pdf_to_text(pdf_bytes: bytes, layout: bool = True) -> str:
        if pdf_bytes == b"FAKE_OUTLINE_PDF":
            return outline_sample
        if pdf_bytes == b"PDF_MONTROSE":
            return montrose_pdf_text
        if pdf_bytes == b"PDF_WICHMAN":
            return wichman_pdf_text
        return ""

    with (
        mock.patch.object(fpw, "DATA_DIR", tmp_path / "data"),
        mock.patch.object(fpw, "PLAT_CACHE_DIR", tmp_path / "plat_cache"),
        mock.patch.object(fpw, "fetch_bytes", side_effect=fake_fetch_bytes),
        mock.patch.object(fpw, "pdf_to_text", side_effect=fake_pdf_to_text),
        mock.patch.object(
            fpw,
            "parse_xlsx_bytes",
            side_effect=[
                # 2026-10-01 spreadsheet has an unrelated item reusing app 2026-1585 ("Montrose Vista Replat No 1")
                [
                    {"A": "Plat Name", "B": "App No"},
                    {
                        "A": "Montrose Vista Replat No 1",
                        "B": "2026-1585",
                        "C": "46296.60417",
                        "D": "46286",
                        "E": "Class 3 subdivision replat Public Hearing Notification (C3N)",
                        "G": "D. Variances",
                        "I": "City",
                        "J": "Harris",
                        "AE": "https://www.houstontx.gov/planning/DevelopRegs/docs_pdfs/Plat_report/2026/MONTROSE_VISTA.pdf",
                    },
                ],
                # 2026-10-29 spreadsheet has regular items, while Montrose Residences comes from Section IV + Notice PDF
                [
                    {"A": "Plat Name", "B": "App No"},
                    {
                        "A": "Amerimex Motors",
                        "B": "2026-1659",
                        "C": "46324.60417",
                        "D": "46314",
                        "E": "Class 2 subdivision replat (C2R)",
                        "F": "Variance",
                        "G": "D. Variances",
                        "I": "City",
                        "J": "Harris",
                        "Z": "0660450130001; 0660450130016",
                    },
                ],
            ],
        ),
    ):
        scraped = fpw.fetch_multi_cycle_agendas_and_notices(max_cycles=2)
        montrose_notice = next(n for n in scraped["all_notices"] if n["name"] == "Montrose Residences")
        wichman_notice = next(n for n in scraped["all_notices"] if n["name"] == "1501 Wichman Street")
        assert montrose_notice["isDpv"] is False
        assert wichman_notice["isDpv"] is True

        empty_idx = {
            "hcad_map": {
                "1490700010001": {
                    "hcad": "1490700010001",
                    "address": "1230 W PIERCE ST",
                    "addresses": ["1226 W PIERCE ST", "1230 W PIERCE ST"],
                    "lng": -95.394513,
                    "lat": 29.755117,
                    "year_built": 2025,
                    "all_years": [2025],
                    "label": "",
                }
            },
            "curated_overrides": {},
            "addr_exact": {},
            "addr_nodir": {},
            "street_centroids": {},
            "buildings_by_hcad": {},
            "subdiv_index": {},
            "snbr_index": {},
            "landmarks_by_hcad": {},
            "good_brick_by_hcad": {},
            "smls_by_subdiv": {},
            "active_alerts_by_hcad": {},
        }
        ds = fpw.build_plat_agenda_dataset(empty_idx, scraped)

        oct01_vista = ds["cycles"]["2026-10-01"]["items"][0]
        assert oct01_vista["name"] == "Montrose Vista Replat No 1"
        assert oct01_vista["noticePdf"] == "", "Montrose Residences Nov 12 notice must NOT attach to Montrose Vista Replat No 1"
        assert "1490700010001" not in oct01_vista["hcad"], "Montrose Residences HCAD override must NOT pollute Montrose Vista Replat No 1"

        oct29_items = ds["cycles"]["2026-10-29"]["items"]
        montrose_item = next(i for i in oct29_items if i["name"] == "Montrose Residences")
        assert montrose_item["app"] == "2026-1585"
        assert montrose_item["pdf"] == ""
        assert montrose_item["noticePdf"].endswith("2026-1585_Montrose-Residences_PH.pdf")
        assert montrose_item["hearingDateIso"] == "2026-11-12"
        assert "Establish Public Hearing Date" in montrose_item["section"]
        assert montrose_item["hcad"] == (
            "1490700010001, 1490700010002, 1490700010003, 1490700010004, "
            "1490700020001, 1490700020002, 1490700020003, 1490700020004"
        )
        assert "0231440000010" not in montrose_item["hcad"], "1226 W Clay corner store must NOT be inside Montrose Residences tract"
        assert montrose_item["priorCycles"] == [], (
            "Colliding 2026-1585 Montrose Vista Replat No 1 must not link into Montrose Residences priorCycles"
        )

        denton_item = next(i for i in oct29_items if i["name"] == "Denton Street Villas")
        assert denton_item["hearingDateIso"] == "2026-11-12"
        assert denton_item["pdf"] == ""
        assert denton_item["noticePdf"] == ""
        assert "Establish Public Hearing Date" in denton_item["section"]


def test_ut5_simplify_search_address_parity_with_js() -> None:
    """Verify exact Python/JS parity on Houston street address simplification."""
    cases = [
        ("3827 Broadway St", "3827 Broadway"),
        ("2000 Smith St.", "2000 Smith"),
        ("530 Pierce St.", "530 Pierce"),
        ("910 Louisiana St Ste 400", "910 Louisiana"),
        ("909 TEXAS AVE 308", "909 TEXAS"),
        ("1 MAIN ST 562", "1 MAIN"),
        ("2100 St Emanuel St", "2100 St Emanuel"),
        ("1400 St Joseph Pkwy", "1400 St Joseph"),
        ("1200 Ave A", "1200 Ave A"),
        ("6500 Avenue J", "6500 Avenue J"),
        ("400 Park Way", "400 Park"),
    ]
    for raw_addr, expected in cases:
        assert fpw.simplify_search_address(raw_addr) == expected

    node_code = """
    import { simplifySearchAddress } from './app/js/watchlistSyncHelpers.js';
    const inputs = JSON.parse(process.argv[1]);
    console.log(JSON.stringify(inputs.map((v) => simplifySearchAddress(v))));
    """
    proc = subprocess.run(
        ["node", "--input-type=module", "-e", node_code, json.dumps([c[0] for c in cases])],
        cwd=str(REPO_ROOT),
        check=True,
        capture_output=True,
        text=True,
    )
    js_results = json.loads(proc.stdout.strip())
    assert js_results == [c[1] for c in cases]


def test_ut10_soql_escaping_county_scoping_and_street_token_boundaries() -> None:
    """Verify SoQL single-quote escaping, Harris County filters, and house-number token boundaries."""
    assert fpw.escape_soql_literal("O'Connor Properties LLC") == "O''Connor Properties LLC"
    assert fpw.escape_soql_literal("A & B Retail") == "A & B Retail"
    assert any(v.lower() == "braketime" for v in fpw.expand_brand_variants(["Brake Time"]))

    # House-number and street-name contiguous token boundaries: '500 Gray' matches '500 GRAY ST'
    # and 'STE 100, 500 GRAY ST', NOT '1500 GRAY ST', '500 GRAYSTONE DR', or distinct '500 W GRAY ST'.
    assert fpw.matches_street_token_boundary("500 GRAY ST", "500 Gray") is True
    assert fpw.matches_street_token_boundary("STE 100, 500 GRAY ST", "500 Gray") is True
    assert fpw.matches_street_token_boundary("1500 GRAY ST", "500 Gray") is False
    assert fpw.matches_street_token_boundary("500 GRAYSTONE DR", "500 Gray") is False
    assert fpw.matches_street_token_boundary("500 W GRAY ST", "500 Gray") is False

    tabs_params = fpw.build_tdlr_tabs_search_params(
        address="530 Pierce St.",
        county_code="2101",
    )
    assert tabs_params["LocationCounty"] == "2101"
    assert tabs_params["LocationAddress"] == "530 Pierce"
    assert "FacilityName" not in tabs_params
    assert "OwnerName" not in tabs_params

    comp_sales_where = fpw.build_comptroller_sales_soql_where(
        addresses=["2000 Smith St."],
        entities=["O'Connor Properties LLC"],
        dbas=["A & B Retail"],
    )
    assert "HARRIS" in comp_sales_where.upper() or "101" in comp_sales_where
    assert "O''CONNOR" in comp_sales_where.upper()

    tabc_where = fpw.build_tabc_soql_where(
        addresses=["2000 Smith St."],
        entities=["Smith St C Store LLC"],
        dbas=["Brake Time"],
    )
    assert "HARRIS" in tabc_where.upper()


def test_ut13_offline_eight_agency_normalizers_and_cloud_watchlist_merge() -> None:
    """Verify all 8 agency normalizers, out-of-county exclusion, 8-digit ILMS harvesting, and non-destructive cloud Watchlist merge."""
    # #4 Comptroller (Harris County match kept; Angelina County / Lufkin Dollar General rejected)
    comp = fpw.normalize_comptroller_records(
        sales_rows=[
            {
                "taxpayer_number": "32102472084",
                "taxpayer_name": "SMITH ST C STORE LLC",
                "outlet_name": "BRAKE TIME",
                "outlet_address": "2000 SMITH ST",
                "outlet_city": "HOUSTON",
                "outlet_county_code": "101",
                "permit_issue_date": "2025-10-15T00:00:00.000",
            },
            {
                "taxpayer_number": "19999999999",
                "taxpayer_name": "DOLLAR GENERAL LUFKIN LLC",
                "outlet_name": "DOLLAR GENERAL",
                "outlet_address": "1500 GRAY ST",
                "outlet_city": "LUFKIN",
                "outlet_county_code": "003",
            },
        ],
        franchise_rows=[],
        prop_addresses=["2000 Smith St.", "500 Gray St."],
        prop_entities=["Smith St C Store LLC"],
        prop_dbas=["Brake Time"],
        sweep_date_iso="2026-10-27",
    )
    assert len(comp) == 1
    assert "SMITH ST C STORE LLC" in comp[0]["result"]
    assert all("LUFKIN" not in f["result"].upper() for f in comp)

    # #5 HCAD ArcGIS
    hcad_hits = fpw.normalize_hcad_arcgis_records(
        [
            {
                "attributes": {
                    "HCAD_NUM": "0152300000001",
                    "owner": "OB TEXAS PROPERTIES LLC",
                    "address": "2000 SMITH ST",
                    "appr_val": 4850000,
                }
            }
        ],
        sweep_date_iso="2026-10-27",
    )
    assert len(hcad_hits) == 1
    assert "OB TEXAS PROPERTIES LLC" in hcad_hits[0]["result"]

    # #6 TABC
    tabc_hits = fpw.normalize_tabc_records(
        pending_rows=[],
        active_rows=[
            {
                "license_id": "BG-2000111",
                "license_type": "BG",
                "trade_name": "BRAKE TIME",
                "owner": "SMITH ST C STORE LLC",
                "address": "2000 SMITH ST",
                "city": "HOUSTON",
                "county": "Harris",
                "original_issue_date": "2026-04-01T00:00:00",
            }
        ],
        prop_addresses=["2000 Smith St."],
        prop_entities=["Smith St C Store LLC"],
        prop_dbas=["Brake Time"],
        sweep_date_iso="2026-10-27",
    )
    assert len(tabc_hits) == 1
    assert "BRAKE TIME" in tabc_hits[0]["result"].upper()

    # #9 COH Plats
    plat_hits = fpw.normalize_plat_matches(
        plat_items=[
            {
                "app": "2026-1200",
                "name": "Smith Street Plaza",
                "type": "Class 2 subdivision replat (C2R)",
                "section": "A. Consent",
                "pcDateIso": "2026-10-15",
                "hcad": "0152300000001",
                "pdf": "https://www.houstontx.gov/planning/DevelopRegs/docs_pdfs/Plat_report/2026/SMITH_ST.pdf",
            }
        ],
        prop_hcad_ids=["0152300000001"],
        prop_addresses=["2000 Smith St."],
        prop_subdiv_keywords=["Smith Street Plaza"],
        sweep_date_iso="2026-10-27",
    )
    assert len(plat_hits) == 1
    assert "Smith Street Plaza" in plat_hits[0]["result"]

    # #10 TDLR TABS (form-urlencoded DataTables params + Harris County 2101 kept; out-of-county rejected)
    tabs_params = fpw.build_tdlr_tabs_search_params(address="530 Pierce St.", county_code="2101")
    assert tabs_params["LocationAddress"] == "530 Pierce"
    assert tabs_params["LocationCounty"] == "2101"
    assert "ProjectNumber" not in tabs_params
    assert "FacilityName" not in tabs_params
    tabs_hits = fpw.normalize_tdlr_tabs_records(
        tabs_rows=[
            {
                "ProjectNumber": "TABS2026022839",
                "ProjectName": "Braketime Smith Road",
                "FacilityName": "Braketime",
                "LocationAddress": "530 Pierce Street Houston, TX 77002",
                "County": 2101,
                "EstimatedCost": 2000000.0,
                "TypeOfWork": 9001,
                "ScopeOfWork": "New 13,254 S.F. one story building",
                "ProjectCreatedOn": "2026-06-15T10:59:58.863",
                "OwnerName": "Hi Tech Auto Reality, LLC",
                "DesignFirm": "Heights Engineering",
            },
            {
                "project_number": "TABS2026999999",
                "project_name": "Lufkin Dollar General",
                "facility_name": "Dollar General",
                "location_address": "530 PIERCE ST",
                "location_city": "LUFKIN",
                "location_county": "Angelina",
                "location_county_code": "003",
            },
        ],
        prop_addresses=["2000 Smith St.", "530 Pierce St."],
        prop_entities=["Hi Tech Auto Realty LLC"],
        prop_dbas=["Brake Time"],
        sweep_date_iso="2026-10-27",
    )
    assert len(tabs_hits) == 1
    assert tabs_hits[0]["date"] == "2026-06-15"
    assert "TABS2026022839" in tabs_hits[0]["result"]
    assert "New Construction" in tabs_hits[0]["result"]
    assert "Heights Engineering" in tabs_hits[0]["result"]
    assert tabs_hits[0]["links"][0]["url"] == "https://www.tdlr.texas.gov/TABS/Search/Project/TABS2026022839"

    # #13 Houston 311
    h311_hits = fpw.normalize_houston_311_records(
        features=[
            {
                "attributes": {
                    "CASE_NUMBER": "2600311999",
                    "CASE_TYPE": "Nuisance On Property",
                    "INCIDENT_ADDRESS": "2000 SMITH ST",
                    "STATUS": "Open",
                    "CREATED_DATE": "2026-10-21",
                }
            }
        ],
        prop_hcad_ids=["0152300000001"],
        prop_addresses=["2000 Smith St."],
        sweep_date_iso="2026-10-27",
    )
    assert len(h311_hits) == 1
    assert "2600311999" in h311_hits[0]["result"]

    # #14 COH Sold Permits + automatic 8-digit project number harvesting
    permits_res = fpw.normalize_coh_sold_permits(
        permit_rows=[
            {
                "project_no": "26090093",
                "use_desc": "BLD DEMO/SEWER DISC",
                "address": "2000 SMITH ST",
                "issue_date": "2026-10-14",
                "owner_occupant": "KIRBY MANSION",
            }
        ],
        prop_addresses=["2000 Smith St."],
        sweep_date_iso="2026-10-27",
    )
    permit_findings = permits_res["findings"]
    assert len(permit_findings) == 1
    assert "26090093" in permit_findings[0]["result"]
    assert "26090093" in permits_res["harvestedProjectNumbers"]

    # #15 DSHS Asbestos
    dshs_hits = fpw.normalize_dshs_asbestos_records(
        dshs_rows=[
            {
                "notification_number": "2026005825",
                "facility_name": "Kirby Mansion",
                "address": "2000 SMITH ST",
                "city": "HOUSTON",
                "start_date": "2026-10-27",
                "end_date": "2026-11-06",
                "lic_id": "2451374",
            }
        ],
        prop_addresses=["2000 Smith St."],
        prop_entities=["OB Texas Properties LLC"],
        sweep_date_iso="2026-10-27",
    )
    assert len(dshs_hits) == 1
    assert "2026005825" in dshs_hits[0]["result"]

    # Verify build_property_watchlist preserves seeded Kirby Mansion searchTerms when merging a legacy
    # cloud sync row that predates the searchTerms field, and sets tierConfirmed=True on staff cloud rows.
    import csv as _csv
    import io as _io

    buf = _io.StringIO()
    writer = _csv.writer(buf)
    writer.writerow(["timestamp", "hcad_num", "source_type", "source_citation", "verified_by", "status"])
    writer.writerow([
        "2026-10-23T18:00:00Z",
        "WATCH_PROP:prop-kirby-mansion",
        "PROPERTY_WATCHLIST_UPDATE",
        json.dumps({
            "id": "prop-kirby-mansion",
            "propertyName": "John Henry Kirby Mansion",
            "address": "2000 Smith St.",
            "notes": "Updated notes from cloud",
            "updatedAt": "2026-10-23T18:00:00Z",
        }),
        "Preservation Advocate",
        "approved",
    ])
    writer.writerow([
        "2026-10-24T12:00:00Z",
        "WATCH_PROP:prop-1792765948557",
        "PROPERTY_WATCHLIST_UPDATE",
        json.dumps({
            "id": "prop-1792765948557",
            "propertyName": "Synthetic Historic Building",
            "address": "1234 Hadley St",
            "tier": "1",
            "updatedAt": "2026-10-24T12:00:00Z",
        }),
        "Preservation Advocate",
        "approved",
    ])
    writer.writerow([
        "2026-10-22T09:00:00Z",
        "WATCH_PROP:plat-2026-9999",
        "PROPERTY_WATCHLIST_UPDATE",
        json.dumps({
            "id": "plat-2026-9999",
            "propertyName": "Unconfirmed Auto Dump",
            "tier": "2",
        }),
        "Bot",
        "approved",
    ])
    cloud_sync = fpw.pull_cloud_sheet_sync_rows(buf.getvalue())
    built_wl = fpw.build_property_watchlist(
        plat_data={"cycleKey": "2026-10-29", "cycles": {"2026-10-29": {"items": [], "reviews": {}}}},
        idx={},
        cloud_sync=cloud_sync,
        run_live_sweeps=False,
        sweep_timestamp_iso="2026-10-27T12:00:00Z",
    )
    ids = [p["id"] for p in built_wl["watchedProperties"]]
    assert "prop-kirby-mansion" in ids
    assert "prop-1792765948557" in ids
    assert "plat-2026-9999" not in ids, "Unconfirmed plat-* without human contributions must not resurrect"
    for p in built_wl["watchedProperties"]:
        assert p.get("tierConfirmed") is True

    kirby_out = next(p for p in built_wl["watchedProperties"] if p["id"] == "prop-kirby-mansion")
    assert "Smith St C Store LLC" in kirby_out["searchTerms"]["entities"]
    assert "Brake Time" in kirby_out["searchTerms"]["dbas"]
    assert kirby_out["notes"] == "Updated notes from cloud"
    assert kirby_out["lastAutoSweepAt"] == "2026-10-27T12:00:00Z"


def test_ut15_post_review_auto_sweep_escalation_chain_dba_scoping_tombstone_and_js_parity() -> None:
    """Verify backdated adverse auto-sweep escalation, off-site chain DBA exclusion, Tier 3 tombstones, and Python/JS hasHumanDossierContributions parity."""
    # 1. Off-site suburban Brake Time chain stores owned by unrelated LLCs must NOT match when site addresses/entities exist
    comp_chain = fpw.normalize_comptroller_records(
        sales_rows=[
            {
                "taxpayer_number": "32102472084",
                "taxpayer_name": "SMITH ST C STORE LLC",
                "outlet_name": "BRAKE TIME",
                "outlet_address": "2000 SMITH ST",
                "outlet_county_code": "101",
            },
            {
                "taxpayer_number": "32088888888",
                "taxpayer_name": "KATY SUBURBAN FUEL LLC",
                "outlet_name": "BRAKE TIME #14",
                "outlet_address": "14811 KATY FWY",
                "outlet_county_code": "101",
            },
        ],
        franchise_rows=[],
        prop_addresses=["2000 Smith St.", "530 Pierce St."],
        prop_entities=["Smith St C Store LLC"],
        prop_dbas=["Brake Time"],
        sweep_date_iso="2026-10-27",
    )
    assert len(comp_chain) == 1
    assert "2000 SMITH ST" in comp_chain[0]["result"]

    tabc_chain = fpw.normalize_tabc_records(
        pending_rows=[],
        active_rows=[
            {
                "license_id": "200183169",
                "license_type": "BQ",
                "owner": "SMITH ST C STORE LLC",
                "trade_name": "BRAKE TIME",
                "address": "2000 SMITH ST",
                "county": "HARRIS",
            },
            {
                "license_id": "200999999",
                "license_type": "BQ",
                "owner": "SUBURBAN HIGHWAY STORE LLC",
                "trade_name": "BRAKE TIME",
                "address": "6102 HIGHWAY 6 N",
                "county": "HARRIS",
            },
        ],
        prop_addresses=["2000 Smith St."],
        prop_entities=["Smith St C Store LLC"],
        prop_dbas=["Brake Time"],
        sweep_date_iso="2026-10-27",
    )
    assert len(tabc_chain) == 1
    assert "2000 SMITH ST" in tabc_chain[0]["result"]

    # 2. merge_auto_sweep_findings_into_property escalates backdated adverse hits to Flagged without pre-stamping lastChecked
    plat_prop = fpw._build_confirmed_plat_watch_property(
        it={
            "app": "DPV-26073533",
            "name": "801 McGowen Street",
            "type": "Development Plat Variance",
            "section": "K. Development Plat Variances",
            "superN": "MIDTOWN",
            "prevSub": "HADLEY",
            "pdf": "https://www.houstontx.gov/dpv.pdf",
            "atlas": {
                "primaryAddress": "801 MCGOWEN ST",
                "addresses": ["801 MCGOWEN ST"],
                "earliestYearBuilt": 1938,
            },
        },
        rev={"tier": "1", "tierConfirmed": True, "why": "Historic brick commercial building"},
        cycle_iso="2026-10-29",
        sweep_date="2026-10-27",
    )
    assert plat_prop["appNo"] == "DPV-26073533"
    chk11 = next(r for r in plat_prop["checklist"] if r["id"] == "chk-11")
    assert chk11["additionalResourceLabel"] == "", "Non-Kirby properties must not inherit Midtown TIRZ link"

    fpw.merge_auto_sweep_findings_into_property(
        plat_prop,
        {
            "findingsByCheck": {
                "chk-10": [
                    {
                        "date": "2026-08-21",
                        "source": "auto-sweep",
                        "adverse": True,
                        "agencyRecordId": "tabs:TABS2026028478",
                        "result": "[AUTO-SWEEP] TDLR TABS #TABS2026028478: $1,000,000 C Store With Gas Station",
                        "links": [{"label": "TDLR", "url": "https://www.tdlr.texas.gov/TABS/Search/Project/TABS2026028478"}],
                    }
                ],
                "chk-04": [
                    {
                        "date": "2026-05-01",
                        "source": "auto-sweep",
                        "adverse": False,
                        "agencyRecordId": "comptroller-sales:321:1",
                        "result": "[AUTO-SWEEP] TX Comptroller Active Sales Tax Permit #321",
                    }
                ],
            },
            "harvestedProjectNumbers": ["26052089"],
        },
        "2026-10-27T12:00:00Z",
    )
    chk10 = next(r for r in plat_prop["checklist"] if r["id"] == "chk-10")
    chk04 = next(r for r in plat_prop["checklist"] if r["id"] == "chk-04")
    assert chk10["status"] == "Flagged", "Backdated adverse TDLR TABS hit must escalate To Do -> Flagged"
    assert chk10["lastChecked"] == "", "Machine auto-sweep must not overwrite human lastChecked"
    assert chk10["checks"][0]["discoveredAt"] == "2026-10-27"
    assert chk04["status"] == "In Progress", "Non-adverse auto-sweep hit must move To Do -> In Progress"

    # Untouched pipeline-promoted plat-* dossier (even with auto-sweeps, harvested projectNumbers, and prevSub legalDescription) has zero human contributions in BOTH Python and JS!
    assert fpw.has_human_dossier_contributions(plat_prop) is False

    human_edited_prop = json.loads(json.dumps(plat_prop))
    human_chk10 = next(r for r in human_edited_prop["checklist"] if r["id"] == "chk-10")
    human_chk10["status"] = "Complete"
    human_chk10["lastChecked"] = "2026-10-27"
    human_chk10["humanStatusEdited"] = True
    assert fpw.has_human_dossier_contributions(human_edited_prop) is True

    # Same-day re-sweep must preserve manual Complete status on human_edited_prop
    fpw.merge_auto_sweep_findings_into_property(
        human_edited_prop,
        {"findingsByCheck": {"chk-10": []}, "harvestedProjectNumbers": []},
        "2026-10-27T18:00:00Z",
    )
    assert next(r for r in human_edited_prop["checklist"] if r["id"] == "chk-10")["status"] == "Complete"

    # Python <-> Node JS parity check on hasHumanDossierContributions
    node_script = (
        "import { hasHumanDossierContributions } from './app/js/platMonitorHelpers.js';"
        "import { normalizeWatchProperty } from './app/js/watchlistSyncHelpers.js';"
        "import fs from 'node:fs';"
        "const cases = JSON.parse(fs.readFileSync(0, 'utf8'));"
        "console.log(JSON.stringify(cases.map(c => hasHumanDossierContributions(normalizeWatchProperty(c)))));"
    )
    proc = subprocess.run(
        ["node", "--input-type=module", "-e", node_script],
        input=json.dumps([plat_prop, human_edited_prop]),
        cwd=str(REPO_ROOT),
        check=True,
        capture_output=True,
        text=True,
    )
    assert json.loads(proc.stdout.strip()) == [False, True]

    # 3. Removed (Tier 3) cloud tombstone suppresses confirmed plat-* entry in build_property_watchlist
    tombstone_wl = fpw.build_property_watchlist(
        plat_data={
            "cycleKey": "2026-10-29",
            "cycles": {
                "2026-10-29": {
                    "items": [{"app": "DPV-26073533", "name": "801 McGowen Street", "atlas": {}}],
                    "reviews": {"DPV-26073533": {"tier": "1", "tierConfirmed": True}},
                }
            },
        },
        idx={},
        cloud_sync={
            "watchProperties": {
                "plat-DPV-26073533": {
                    "id": "plat-DPV-26073533",
                    "appNo": "DPV-26073533",
                    "tier": "3",
                    "trackerStatus": "Removed (Tier 3)",
                    "updatedAt": "2026-10-27T16:00:00Z",
                }
            }
        },
        run_live_sweeps=False,
        sweep_timestamp_iso="2026-10-27T17:00:00Z",
    )
    assert all(p["id"] != "plat-DPV-26073533" for p in tombstone_wl["watchedProperties"])


def test_ut14_and_sa4_ci_test_discovery_and_bare_stdlib_import() -> None:
    """Verify pyproject.toml & deploy-pages.yml run both test suites and fetch_plat_and_watchlist.py uses Python 3.12 stdlib only."""
    pyproject_txt = (REPO_ROOT / "pipeline" / "pyproject.toml").read_text(encoding="utf-8")
    assert 'testpaths = ["tests"' in pyproject_txt

    deploy_yml = (REPO_ROOT / ".github" / "workflows" / "deploy-pages.yml").read_text(encoding="utf-8")
    assert "node tests/unit/run_all.mjs" in deploy_yml
    assert "pytest tests" in deploy_yml

    # SA-4: python3 -S disables site-packages completely, proving stdlib-only runtime imports
    code = (
        "import importlib.util; "
        f"spec = importlib.util.spec_from_file_location('fpw', {str(SCRIPT_PATH)!r}); "
        "mod = importlib.util.module_from_spec(spec); "
        "spec.loader.exec_module(mod); "
        "assert hasattr(mod, 'build_property_watchlist')"
    )
    subprocess.run([sys.executable, "-S", "-c", code], check=True, cwd=str(REPO_ROOT))


def test_rp7_graceful_per_agency_timeout_degradation_and_alert_scripts(monkeypatch) -> None:
    """Verify per-agency timeout isolation in sweep_watched_property_agencies and stdlib cleanliness of daily alert scripts."""
    calls: list[str] = []

    def fake_fetch_bytes(
        url: str,
        timeout: int = 12,
        data: bytes | None = None,
        headers: dict[str, str] | None = None,
    ) -> bytes | None:
        calls.append(url)
        # Simulate slow/unreachable timeout on TDLR TABS and Houston 311 while Comptroller & HCAD succeed
        if "tdlr.texas.gov" in url or "HOUSTON311" in url:
            return None
        if "jrea-zgmq.json" in url:
            return json.dumps([
                {
                    "taxpayer_number": "32099112233",
                    "taxpayer_name": "SMITH ST C STORE LLC",
                    "outlet_number": "00001",
                    "outlet_name": "BRAKE TIME",
                    "outlet_address": "2000 SMITH ST",
                    "outlet_city": "HOUSTON",
                    "outlet_county_code": "101",
                    "outlet_permit_issue_date": "20260315",
                }
            ]).encode("utf-8")
        if "arcweb.hcad.org" in url:
            return json.dumps({
                "features": [
                    {
                        "attributes": {
                            "HCAD_NUM": "0152300000001",
                            "owner": "OB TEXAS PROPERTIES LLC",
                            "address": "2000 SMITH ST",
                            "state_class": "F1",
                            "mkt_val": 4850000,
                        }
                    }
                ]
            }).encode("utf-8")
        return b"[]"

    monkeypatch.setattr(fpw, "fetch_bytes", fake_fetch_bytes)

    prop = {
        "id": "prop-kirby-mansion",
        "address": "2000 Smith St.",
        "secondaryAddresses": ["530 Pierce St."],
        "hcadAccount": "0152300000001",
        "searchTerms": {
            "entities": ["Smith St C Store LLC"],
            "dbas": ["Brake Time"],
            "altAddresses": ["530 Pierce St."],
        },
    }
    res = fpw.sweep_watched_property_agencies(
        prop=prop,
        plat_data={"cycles": {}},
        idx={},
        sweep_date_iso="2026-10-27",
    )
    findings_map = res.get("findingsByCheck") or res
    assert len(findings_map["chk-04"]) >= 1
    assert len(findings_map["chk-05"]) == 1
    assert findings_map["chk-10"] == []
    assert findings_map["chk-13"] == []
    assert any("tdlr.texas.gov" in u for u in calls)

    # Verify daily workflow sibling scripts (fetch_live_permits.py, fetch_hahc_tracker.py) compile cleanly under bare Python (-S)
    for rel_script in (
        "pipeline/atlas_pipeline/fetch_live_permits.py",
        "pipeline/atlas_pipeline/fetch_hahc_tracker.py",
    ):
        target = REPO_ROOT / rel_script
        assert target.exists(), f"Missing daily alert script {rel_script}"
        compile_cmd = f"import py_compile; py_compile.compile({str(target)!r}, doraise=True)"
        subprocess.run([sys.executable, "-S", "-c", compile_cmd], check=True, cwd=str(REPO_ROOT))


def test_annual_demolition_benchmarks_schema_and_js_parity() -> None:
    """Verify annual_benchmarks in fetch_live_permits.py, active_permit_alerts.json, and JS parity."""
    from atlas_pipeline import fetch_live_permits as flp

    assert hasattr(flp, "DEFAULT_ANNUAL_DEMOLITION_BENCHMARKS")
    assert hasattr(flp, "build_annual_demolition_benchmarks")

    default_bench = flp.DEFAULT_ANNUAL_DEMOLITION_BENCHMARKS
    built_bench = flp.build_annual_demolition_benchmarks(None)
    assert built_bench == default_bench
    assert built_bench is not default_bench

    # Partial existing benchmarks with sparse legacy row must preserve custom fields and backfill missing/None fields from DEFAULT_ANNUAL_DEMOLITION_BENCHMARKS
    custom_coh_row = {
        "period": "2026 YTD",
        "total_permits": 1999,
        "net_main_bldg_teardowns": None,
    }
    partial_built = flp.build_annual_demolition_benchmarks({
        "updated_through": "2026-11-01",
        "coh_structural_demolitions": [custom_coh_row],
        "hcad_countywide_demolitions": [],
    })
    assert partial_built["updated_through"] == "2026-11-01"
    assert len(partial_built["coh_structural_demolitions"]) == 1
    assert partial_built["coh_structural_demolitions"][0]["total_permits"] == 1999
    assert partial_built["coh_structural_demolitions"][0]["net_main_bldg_teardowns"] == 1634
    assert partial_built["coh_structural_demolitions"][0]["pool_spa_only"] == 1
    assert partial_built["coh_structural_demolitions"][0]["excluded_type13_bldg_demo_permits"] == 289
    assert len(partial_built["hcad_countywide_demolitions"]) == 6
    assert len(partial_built["hahc_historic_district_demolitions"]) == 3

    alerts_path = REPO_ROOT / "app" / "public" / "data" / "active_permit_alerts.json"
    alerts_raw = alerts_path.read_text(encoding="utf-8")
    assert "\u2014" not in alerts_raw, "active_permit_alerts.json must not contain U+2014 em-dashes"
    alerts_data = json.loads(alerts_raw)

    bench = alerts_data.get("annual_benchmarks")
    assert isinstance(bench, dict), "active_permit_alerts.json must include annual_benchmarks"

    coh = bench.get("coh_structural_demolitions")
    assert isinstance(coh, list) and len(coh) == 3
    by_period = {row["period"]: row for row in coh}
    assert by_period["2026 YTD"]["total_permits"] == 1755
    assert by_period["2026 YTD"]["unique_addresses"] == 1676
    assert by_period["2026 YTD"]["net_main_bldg_teardowns"] == 1634
    assert by_period["2026 YTD"]["pool_spa_only"] == 1
    assert by_period["2026 YTD"]["canopy_porch_partial"] == 2
    assert by_period["2026 YTD"]["excluded_type13_bldg_demo_permits"] == 289
    assert by_period["2025"]["total_permits"] == 2187
    assert by_period["2025"]["unique_addresses"] == 2066
    assert by_period["2025"]["net_main_bldg_teardowns"] == 2021
    assert by_period["2025"]["pool_spa_only"] == 5
    assert by_period["2025"]["canopy_porch_partial"] == 10
    assert by_period["2025"]["excluded_type13_bldg_demo_permits"] == 397
    assert by_period["2024"]["total_permits"] == 2380
    assert by_period["2024"]["unique_addresses"] == 2287
    assert by_period["2024"]["net_main_bldg_teardowns"] == 2161
    assert by_period["2024"]["pool_spa_only"] == 5
    assert by_period["2024"]["canopy_porch_partial"] == 4
    assert by_period["2024"]["excluded_type13_bldg_demo_permits"] == 353

    hcad = bench.get("hcad_countywide_demolitions")
    assert isinstance(hcad, list) and len(hcad) == 6
    assert [row["year"] for row in hcad] == [2025, 2024, 2023, 2022, 2021, 2020]
    assert hcad[0]["total_permits"] == 2791
    assert hcad[0]["unique_parcels"] == 2464
    assert hcad[0]["net_main_bldg_teardowns"] == 2542
    assert hcad[0]["garage_accessory"] == 143
    assert hcad[0]["pool_spa_only"] == 87
    assert hcad[0]["partial_addition_interior"] == 19
    assert hcad[0]["excluded_type11_31_remodel_demo"] == 463
    assert hcad[1]["net_main_bldg_teardowns"] == 2561
    assert hcad[-1]["year"] == 2020
    assert hcad[-1]["total_permits"] == 2096
    assert hcad[-1]["net_main_bldg_teardowns"] == 1923

    hahc = bench.get("hahc_historic_district_demolitions")
    assert isinstance(hahc, list) and len(hahc) == 3
    hahc_by_period = {row["period"]: row for row in hahc}
    assert set(hahc_by_period.keys()) == {"2026 YTD", "2025", "2024"}
    assert hahc_by_period["2026 YTD"]["main_res_approved"] == 0
    assert hahc_by_period["2026 YTD"]["main_res_denied"] == 2
    assert hahc_by_period["2024"]["main_res_approved"] == 0

    node_code = """
    import { DEFAULT_ANNUAL_DEMOLITION_BENCHMARKS } from './app/js/platMonitorHelpers.js';
    console.log(JSON.stringify(DEFAULT_ANNUAL_DEMOLITION_BENCHMARKS));
    """
    proc = subprocess.run(
        ["node", "--input-type=module", "-e", node_code],
        cwd=str(REPO_ROOT),
        check=True,
        capture_output=True,
        text=True,
    )
    js_bench = json.loads(proc.stdout.strip())
    assert js_bench == default_bench
    assert js_bench == bench


def test_ut1_watchlist_sweep_health_fault_detection_and_rollup(
    monkeypatch, tmp_path: Path
) -> None:
    """UT-1: Verify honest 8-agency sweep health telemetry across timeouts, HTTP-200 errors, partial failures, skipped terms, and multi-property rollup."""
    import copy

    fake_data_dir = tmp_path / "data"
    (fake_data_dir / "permits").mkdir(parents=True)
    monkeypatch.setattr(fpw, "DATA_DIR", fake_data_dir)

    # Seed healthy baseline alerts index for scenarios 1 & 2
    (fake_data_dir / "active_permit_alerts.json").write_text(
        json.dumps(
            {
                "generated_at": "2026-10-29T12:00:00Z",
                "alerts": [
                    {
                        "hcad_num": "0152300000001",
                        "address": "2000 Smith St",
                        "coh_permits": [
                            {
                                "project_no": "26099111",
                                "date": "2026-10-28",
                                "permit_type_label": "Demolition Permit",
                                "use_desc": "BLD DEMO/SEWER DISC",
                                "buyer": "ACME DEMO LLC",
                                "job_address": "2000 SMITH ST",
                                "is_structural_demo": True,
                            }
                        ],
                        "dshs_notifications": [],
                    }
                ],
            }
        ),
        encoding="utf-8",
    )

    # Scenario A: Mixed multi-agency faults on a fully populated property:
    #   - chk-04: Sales Tax OK, Franchise Tax returns non-list Socrata error dict -> chk-04 failed
    #   - chk-05: HCAD ArcGIS returns HTTP-200 {"error": {"code": 499, ...}} -> chk-05 failed
    #   - chk-06: TABC Pending times out (None), TABC Active succeeds -> chk-06 failed
    #   - chk-09: plat_data flagged scrapeFailed -> chk-09 failed
    #   - chk-10: Addr #1 returns valid DataTables payload, Addr #2 times out (None) -> chk-10 failed
    #   - chk-13: Houston 311 ArcGIS returns HTTP-200 {"error": {"code": 500, ...}} -> chk-13 failed
    #   - chk-14 & chk-15: local active_permit_alerts.json valid -> ok
    tdlr_post_count = 0

    def fault_fetch_bytes(url: str, timeout: int = 12, data: bytes | None = None, headers=None):
        nonlocal tdlr_post_count
        if "jrea-zgmq.json" in url:  # Comptroller Sales Tax -> OK
            return json.dumps(
                [
                    {
                        "taxpayer_number": "32099112233",
                        "taxpayer_name": "SMITH ST C STORE LLC",
                        "outlet_number": "00001",
                        "outlet_name": "BRAKE TIME",
                        "outlet_address": "2000 SMITH ST",
                        "outlet_city": "HOUSTON",
                        "outlet_county_code": "101",
                        "outlet_permit_issue_date": "20260315",
                    }
                ]
            ).encode("utf-8")
        if "9cir-efmm.json" in url:  # Comptroller Franchise Tax -> non-list Socrata error dict
            return json.dumps({"error": True, "message": "SoQL rate limit or syntax fault"}).encode("utf-8")
        if "arcweb.hcad.org" in url:  # HCAD ArcGIS -> HTTP-200 error envelope
            return json.dumps({"error": {"code": 499, "message": "Token Required"}}).encode("utf-8")
        if "mxm5-tdpj.json" in url:  # TABC Pending -> network timeout
            return None
        if "7hf9-qc9f.json" in url:  # TABC Active -> OK list
            return b"[]"
        if "tdlr.texas.gov/TABS/Search/SearchProjects" in url:
            tdlr_post_count += 1
            if tdlr_post_count == 1:
                return json.dumps(
                    {
                        "data": [
                            {
                                "ProjectNumber": "TABS2026099999",
                                "ProjectName": "Smith Retail Buildout",
                                "LocationAddress": "2000 SMITH ST",
                                "County": "2101",
                                "EstimatedCost": "550000",
                                "WorkType": "New Construction",
                            }
                        ]
                    }
                ).encode("utf-8")
            return None  # Second perimeter address POST times out
        if "tdlr.texas.gov/TABS/Search/Project/" in url:
            return b"<html><body>Scope of Work: Convenience store Square Footage: 4000</body></html>"
        if "311" in url or "mycity" in url.lower() or "arcgis" in url.lower():  # Houston 311 ArcGIS
            return json.dumps({"error": {"code": 503, "message": "Service Unavailable"}}).encode("utf-8")
        return b"[]"

    monkeypatch.setattr(fpw, "fetch_bytes", fault_fetch_bytes)

    prop_faulty = fpw.normalize_watch_property_record(
        {
            "id": "prop-faulty",
            "propertyName": "Fault Test Building",
            "address": "2000 Smith St.",
            "secondaryAddresses": ["530 Pierce St."],
            "hcadAccount": "0152300000001",
            "searchTerms": {
                "entities": ["Smith St C Store LLC"],
                "dbas": ["Brake Time"],
                "altAddresses": ["530 Pierce St."],
            },
        }
    )
    res_faulty = fpw.sweep_watched_property_agencies(
        prop=prop_faulty,
        plat_data={"scrapeFailed": True, "error": "Upstream agenda download HTTP 502"},
        idx={},
        sweep_date_iso="2026-10-29",
    )
    ah = res_faulty["agencyHealth"]
    assert set(ah.keys()) == set(fpw.AUTOMATED_SWEEP_AGENCY_LABELS.keys())
    for failed_cid in ("chk-04", "chk-05", "chk-06", "chk-09", "chk-10", "chk-13"):
        assert ah[failed_cid]["status"] == "failed", f"{failed_cid} must be marked failed"
        assert ah[failed_cid]["ok"] is False
        assert ah[failed_cid]["error"], f"{failed_cid} must include diagnostic error text"
    assert "ArcGIS error 499: Token Required" in ah["chk-05"]["error"]
    assert "SoQL rate limit" in ah["chk-04"]["error"]
    assert "TABC Pending" in ah["chk-06"]["error"]
    assert "530 Pierce" in ah["chk-10"]["error"]
    assert ah["chk-14"]["status"] == "ok" and ah["chk-14"]["ok"] is True
    assert ah["chk-15"]["status"] == "ok" and ah["chk-15"]["ok"] is True
    # Valid partial data from chk-04 Sales Tax, chk-10 Addr #1, and chk-14 still surfaces
    assert len(res_faulty["findingsByCheck"]["chk-04"]) >= 1
    assert len(res_faulty["findingsByCheck"]["chk-10"]) == 1
    assert len(res_faulty["findingsByCheck"]["chk-14"]) == 1
    assert "26099111" in res_faulty["harvestedProjectNumbers"]

    # Verify merge_auto_sweep_findings_into_property does NOT mutate caller's sweep_bundle
    bundle_before = copy.deepcopy(res_faulty)
    fpw.merge_auto_sweep_findings_into_property(
        prop_faulty, res_faulty, "2026-10-29T12:05:00Z"
    )
    assert res_faulty == bundle_before, "merge_auto_sweep_findings_into_property must never mutate sweep_bundle"
    chk14_row = next(r for r in prop_faulty["checklist"] if r["id"] == "chk-14")
    assert chk14_row["status"] == "Flagged"
    assert chk14_row["lastAutoSweepAt"] == "2026-10-29T12:05:00Z"
    assert "26099111" in prop_faulty["searchTerms"]["projectNumbers"]
    # Re-merging identical sweep_bundle is strictly idempotent
    chk14_len = len(chk14_row["checks"])
    fpw.merge_auto_sweep_findings_into_property(
        prop_faulty, res_faulty, "2026-10-29T12:10:00Z"
    )
    assert len(chk14_row["checks"]) == chk14_len

    # Scenario B: Skipped agencies due to empty search terms report status == 'skipped' (ok=True, NOT failed)
    monkeypatch.setattr(fpw, "fetch_bytes", lambda *a, **kw: b"[]")
    prop_sparse = {"id": "prop-sparse", "address": "", "hcadAccount": "", "searchTerms": {}}
    res_sparse = fpw.sweep_watched_property_agencies(
        prop=prop_sparse,
        plat_data={"cycles": {"2026-10-29": {"items": []}}},
        idx={},
        sweep_date_iso="2026-10-29",
    )
    ah_sparse = res_sparse["agencyHealth"]
    for cid, meta in ah_sparse.items():
        assert meta["status"] == "skipped", f"Empty-term {cid} should be skipped, got {meta}"
        assert meta["ok"] is True
    rolled_sparse = fpw.aggregate_watchlist_sweep_health(
        [ah_sparse], "2026-10-29T12:00:00Z", run_live_sweeps=True
    )
    assert rolled_sparse["allOk"] is True
    assert rolled_sparse["failedAgencies"] == []
    assert rolled_sparse["succeededAgencies"] == 8
    assert len(rolled_sparse["skippedAgencies"]) == 8

    # Scenario C: Degraded local permit/DSHS indices flag chk-14 and chk-15 as failed
    (fake_data_dir / "active_permit_alerts.json").write_text(
        json.dumps({"alerts": [], "coh_fetch_failed": True, "dshs_fetch_failed": True}),
        encoding="utf-8",
    )
    res_deg_idx = fpw.sweep_watched_property_agencies(
        prop={"id": "prop-idx", "address": "500 Main St", "hcadAccount": "0010020030004"},
        plat_data={"cycles": {"2026-10-29": {"items": []}}},
        idx={},
        sweep_date_iso="2026-10-29",
    )
    assert res_deg_idx["agencyHealth"]["chk-14"]["ok"] is False
    assert res_deg_idx["agencyHealth"]["chk-15"]["ok"] is False

    # Restore healthy active_permit_alerts.json for Scenario D (multi-property worst-case rollup in build_property_watchlist)
    (fake_data_dir / "active_permit_alerts.json").write_text(
        json.dumps({"alerts": []}), encoding="utf-8"
    )

    def selective_prop_b_failure(url: str, timeout: int = 12, data: bytes | None = None, headers=None):
        if "tdlr.texas.gov/TABS/Search/SearchProjects" in url and data and b"910+BAGBY" in data.upper():
            return None  # Only Property B fails chk-10; Kirby Mansion succeeds on all 8
        if "tdlr.texas.gov/TABS/Search/SearchProjects" in url:
            return b'{"data": []}'
        if "arcweb.hcad.org" in url or "arcgis" in url.lower() or "311" in url or "mycity" in url.lower():
            return b'{"features": []}'
        return b"[]"

    monkeypatch.setattr(fpw, "fetch_bytes", selective_prop_b_failure)
    wl_built = fpw.build_property_watchlist(
        plat_data={
            "cycleKey": "2026-10-29",
            "cycles": {
                "2026-10-29": {
                    "items": [
                        {
                            "app": "2026-8888",
                            "name": "Bagby Block Replat",
                            "type": "C2",
                            "section": "A. Consent",
                            "hcad": "0410010010001",
                            "atlas": {"primaryAddress": "910 Bagby St", "earliestYearBuilt": 1925},
                        }
                    ],
                    "reviews": {
                        "2026-8888": {"tier": "1", "tierConfirmed": True, "why": "Historic block"}
                    },
                }
            },
        },
        idx={},
        cloud_sync={"watchProperties": {}},
        run_live_sweeps=True,
        sweep_timestamp_iso="2026-10-29T12:15:00Z",
    )
    sh = wl_built["lastSweepHealth"]
    assert sh["propertiesSwept"] == 1
    assert sh["totalAgencies"] == 8
    assert sh["succeededAgencies"] == 7
    assert sh["failedAgencies"] == ["chk-10"]
    assert sh["allOk"] is False
    assert sh["agencies"]["chk-10"]["failedPropertyCount"] == 1
    assert sh["agencies"]["chk-05"]["ok"] is True


def test_ut2_four_stream_snapshot_diff_events() -> None:
    """UT-2: Verify deterministic pre/post snapshot diffing across all 4 monitoring streams."""
    from atlas_pipeline import build_monitor_activity_log as bmal

    now_iso = "2026-10-29T12:15:00Z"

    before_bundle = {
        "property_watchlist.json": {
            "watchedProperties": [
                {
                    "id": "prop-kirby-mansion",
                    "propertyName": "John Henry Kirby Mansion",
                    "address": "2000 Smith St.",
                    "hcadAccount": "0152300000001",
                    "buildingId": "bld_004618",
                    "yearBuilt": 1894,
                    "designation": "1979 Good Brick Award",
                    "lat": 29.751432,
                    "lng": -95.374833,
                    "tier": "1",
                    "trackerStatus": "Active / High Priority",
                    "notes": "Baseline note",
                    "searchTerms": {"entities": ["OB Texas Properties LLC"]},
                    "driveLinks": [],
                    "checklist": [
                        {"id": "chk-02", "activity": "Site Visit", "status": "In Progress", "checks": []},
                        {"id": "chk-10", "activity": "Accessibility Registration (TDLR TABS)", "status": "Complete", "checks": []},
                        {"id": "chk-13", "activity": "Code Complaints & Dangerous Buildings", "status": "To Do", "checks": []},
                    ],
                },
                {
                    "id": "plat-2026-1111",
                    "propertyName": "Old Warehouse",
                    "address": "100 Commerce St",
                    "hcadAccount": "0020030040005",
                    "tier": "2",
                    "trackerStatus": "Monitoring",
                    "checklist": [],
                },
                {
                    "id": "plat-2026-2222",
                    "propertyName": "Removed Ephemeral Row",
                    "address": "200 Commerce St",
                    "tier": "2",
                    "trackerStatus": "Monitoring",
                    "checklist": [],
                },
            ]
        },
        "plat_agenda_monitor.json": {
            "cycles": {
                "2026-10-15": {
                    "items": [
                        {
                            "app": "2026-1585",
                            "name": "Montrose Residences",
                            "type": "C3N",
                            "section": "I. Public Hearings",
                            "hcad": "0610770240001",
                            "pdf": "",
                            "noticePdf": "",
                            "deferral": "",
                            "atlas": {
                                "primaryAddress": "4310 Montrose Blvd",
                                "earliestYearBuilt": 1930,
                                "lat": 29.734,
                                "lng": -95.391,
                            },
                        }
                    ],
                    "reviews": {},
                }
            }
        },
        "active_permit_alerts.json": {
            "alerts": [
                {
                    "hcad_num": "0152300000001",
                    "title": "John Henry Kirby Mansion",
                    "address": "2000 Smith St",
                    "year_built": 1894,
                    "coh_permits": [{"project_no": "26090093", "date": "2026-10-14", "is_structural_demo": True}],
                    "dshs_notifications": [],
                }
            ]
        },
        "hahc_coa_tracker.json": {
            "current_cycle": {
                "meeting_date": "2026-10-08",
                "active_items_count": 14,
                "guideline_updates": [],
            },
            "filings": [
                {
                    "filing_id": "HP2026_0301",
                    "meeting_date": "2026-10-08",
                    "address": "1115 Heights Blvd",
                    "hcad_num": "0201120000005",
                    "historic_district": "Houston Heights South",
                    "app_type": "Demolition / Relocation",
                    "app_category": "demolition_relocation",
                    "outcome": "pending_agenda",
                },
                {
                    "filing_id": "HP2026_0302",
                    "meeting_date": "2026-10-08",
                    "address": "712 Cortlandt St",
                    "historic_district": "Houston Heights South",
                    "app_type": "Alteration / Addition",
                    "app_category": "alteration_addition",
                    "outcome": "pending_agenda",
                },
                {
                    "filing_id": "HP2026_0303",
                    "meeting_date": "2026-10-08",
                    "address": "820 Columbia St",
                    "historic_district": "Houston Heights East",
                    "app_type": "Alteration / Addition",
                    "app_category": "alteration_addition",
                    "outcome": "pending_agenda",
                },
            ],
        },
    }

    after_bundle = {
        "property_watchlist.json": {
            "lastAutoSweepAt": now_iso,
            "lastSweepHealth": {
                "timestamp": now_iso,
                "sweepsExecuted": True,
                "propertiesSwept": 3,
                "totalAgencies": 8,
                "succeededAgencies": 7,
                "failedAgencies": ["chk-10"],
                "allOk": False,
                "agencies": {
                    "chk-10": {
                        "status": "failed",
                        "ok": False,
                        "label": "TDLR Architectural Barriers (TABS)",
                        "error": "TDLR TABS (530 Pierce St): HTTP timeout",
                    }
                },
            },
            "watchedProperties": [
                {
                    "id": "prop-kirby-mansion",
                    "propertyName": "John Henry Kirby Mansion",
                    "address": "2000 Smith St.",
                    "hcadAccount": "0152300000001",
                    "buildingId": "bld_004618",
                    "yearBuilt": 1894,
                    "designation": "1979 Good Brick Award",
                    "lat": 29.751432,
                    "lng": -95.374833,
                    "tier": "1",
                    "trackerStatus": "Active / High Priority",
                    "notes": "Updated note with architect plan contact",
                    "searchTerms": {"entities": ["OB Texas Properties LLC", "Brake Time Holding LLC"]},
                    "driveLinks": [{"label": "Deed PDF", "url": "https://drive.google.com/file/d/abc123/view"}],
                    "updatedAt": "2026-10-29T11:45:00Z",
                    "updatedBy": "Preservation Advocate",
                    "checklist": [
                        {
                            "id": "chk-02",
                            "activity": "Site Visit",
                            "status": "Flagged",
                            "checks": [
                                {
                                    "date": "2026-10-29",
                                    "loggedAt": "2026-10-29T11:40:00Z",
                                    "result": "Observed orange abatement barrier fencing along Pierce St",
                                    "source": "manual",
                                }
                            ],
                        },
                        {
                            "id": "chk-10",
                            "activity": "Accessibility Registration (TDLR TABS)",
                            "status": "Flagged",
                            "checks": [
                                {
                                    "date": "2026-10-29",
                                    "discoveredAt": now_iso,
                                    "agencyRecordId": "TABS2026088777",
                                    "result": "[AUTO-SWEEP] TDLR #TABS2026088777 canopy registration at 530 Pierce St",
                                    "source": "auto-sweep",
                                    "adverse": True,
                                }
                            ],
                        },
                        {
                            "id": "chk-13",
                            "activity": "Code Complaints & Dangerous Buildings",
                            "status": "Flagged",
                            "checks": [],
                        },
                    ],
                },
                {
                    "id": "plat-2026-1111",
                    "propertyName": "Old Warehouse",
                    "address": "100 Commerce St",
                    "hcadAccount": "0020030040005",
                    "tier": "3",
                    "trackerStatus": "Archived (Tier 3)",
                    "archivedAt": "2026-10-29T11:50:00Z",
                    "checklist": [],
                },
                {
                    "id": "plat-2026-9901",
                    "propertyName": "Magnolia Brewery Annex",
                    "address": "715 Franklin St",
                    "hcadAccount": "0010120000001",
                    "tier": "1",
                    "trackerStatus": "Active / High Priority",
                    "keyDates": {"monitoringStarted": "2026-10-29"},
                    "checklist": [],
                },
            ],
        },
        "plat_agenda_monitor.json": {
            "cycles": {
                "2026-10-15": {
                    "items": [
                        {
                            "app": "2026-1585",
                            "name": "Montrose Residences",
                            "type": "C3N",
                            "section": "I. Public Hearings",
                            "hcad": "0610770240001",
                            "hearingDateIso": "2026-11-12",
                            "pdf": "https://edrc.houstontx.gov/plats/2026-1585.pdf",
                            "noticePdf": "https://houstontx.gov/planning/notices/2026-1585-notice.pdf",
                            "deferral": "1st Request (2 weeks)",
                            "atlas": {
                                "primaryAddress": "4310 Montrose Blvd",
                                "earliestYearBuilt": 1930,
                                "lat": 29.734,
                                "lng": -95.391,
                            },
                        },
                        {
                            "app": "2026-1659",
                            "name": "Amerimex Motors Reserve",
                            "type": "C2R",
                            "section": "D. Variances",
                            "hcad": "0660450130001",
                            "atlas": {"primaryAddress": "8002 North Fwy", "earliestYearBuilt": 1964},
                        },
                        {
                            "app": "DPV-26079999",
                            "name": "Westheimer Heritage Block DPV",
                            "type": "Development Plat Variance (DPV)",
                            "section": "K. Development Plat Variances",
                            "hcad": "0520010020003",
                            "varianceSummary": "Requesting 0-ft setback along Westheimer Rd",
                            "atlas": {
                                "primaryAddress": "1420 Westheimer Rd",
                                "earliestYearBuilt": 1924,
                                "designations": ["City Protected Landmark"],
                            },
                        },
                    ],
                    "reviews": {
                        "2026-1585": {
                            "tier": "1",
                            "tierConfirmed": True,
                            "reviewer": "Preservation Advocate",
                            "threatCategory": "Significant Building Threatened",
                            "why": "1930 masonry courtyard apartments",
                            "updated": "2026-10-29T12:00:00Z",
                        }
                    },
                },
                "2026-10-29": {
                    "sourceSpreadsheetUrl": "https://houstontx.gov/planning/2026-10-29.xlsx",
                    "agendaOutlineUrl": "https://houstontx.gov/planning/2026-10-29-outline.pdf",
                    "summary": {
                        "totalAgendaItems": 88,
                        "toCheckCount": 11,
                        "dpvVarianceCount": 1,
                        "publicHearingNoticeCount": 2,
                    },
                    "items": [
                        {
                            "app": "DPV-26081111",
                            "name": "Heights Bungalow Variance",
                            "type": "Development Plat Variance (DPV)",
                            "section": "K. Development Plat Variances",
                            "atlas": {"primaryAddress": "512 Harvard St", "earliestYearBuilt": 1918},
                        }
                    ],
                    "reviews": {},
                },
            }
        },
        "active_permit_alerts.json": {
            "alerts": [
                {
                    "hcad_num": "0152300000001",
                    "watchlist_id": "prop-kirby-mansion",
                    "title": "John Henry Kirby Mansion",
                    "address": "2000 Smith St",
                    "year_built": 1894,
                    "coh_permits": [{"project_no": "26090093", "date": "2026-10-14", "is_structural_demo": True}],
                    "dshs_notifications": [
                        {
                            "notification_number": "2026009911",
                            "work_type": "Demolition",
                            "filing_date": "2026-10-29",
                            "start_date": "2026-11-12",
                            "end_date": "2026-11-20",
                            "abatement_contractor": "AAR Incorporated",
                            "print_action_url": "https://vo.ras.dshs.state.tx.us/datamart/notificationPrintAction.do?licId=999",
                        }
                    ],
                },
                {
                    "hcad_num": "410170020150",  # 12-digit unpadded HCAD tests 13-digit zero-padding
                    "title": "River Oaks Theater Annex",
                    "address": "2009 W Gray St",
                    "year_built": 1939,
                    "landmark_name": "River Oaks Theater",
                    "historic_district": "",
                    "lat": 29.7531,
                    "lon": -95.4082,
                    "coh_permits": [
                        {
                            "project_no": "26099555",
                            "date": "2026-10-29",
                            "permit_type_label": "Building Demolition",
                            "use_desc": "DEMO COMMERCIAL STRUCTURE",
                            "buyer": "DEMO CO",
                            "is_structural_demo": True,
                        }
                    ],
                    "dshs_notifications": [],
                },
            ]
        },
        "hahc_coa_tracker.json": {
            "source_url": "https://houstontx.gov/planning/Commissions/commiss_hahc.html",
            "current_cycle": {
                "meeting_date": "2026-11-05",
                "active_items_count": 19,
                "agenda_pdf_url": "https://houstontx.gov/planning/hahc/2026-11-05-agenda.pdf",
                "guideline_updates": [
                    {
                        "title": "Freedmen's Town Historic District Design Guidelines Redline",
                        "pdf_url": "https://houstontx.gov/planning/hahc/freedmens-redline.pdf",
                    }
                ],
            },
            "filings": [
                {
                    "filing_id": "HP2026_0301",
                    "meeting_date": "2026-10-08",
                    "address": "1115 Heights Blvd",
                    "hcad_num": "0201120000005",
                    "historic_district": "Houston Heights South",
                    "app_type": "Demolition / Relocation",
                    "app_category": "demolition_relocation",
                    "outcome": "approved",
                    "outcome_detail": "Approved final demolition COA per post-hearing action sheet",
                },
                {
                    "filing_id": "HP2026_0302",
                    "meeting_date": "2026-10-08",
                    "address": "712 Cortlandt St",
                    "historic_district": "Houston Heights South",
                    "app_type": "Alteration / Addition",
                    "app_category": "alteration_addition",
                    "outcome": "denied",
                },
                {
                    "filing_id": "HP2026_0303",
                    "meeting_date": "2026-10-08",
                    "address": "820 Columbia St",
                    "historic_district": "Houston Heights East",
                    "app_type": "Alteration / Addition",
                    "app_category": "alteration_addition",
                    "outcome": "deferred",
                },
            ],
        },
    }

    evs = bmal.compute_snapshot_diff_events(before_bundle, after_bundle, now_iso)
    by_id = {e["id"]: e for e in evs}

    # Stream 1 (watchlist)
    assert "wl:sweep:2026-10-29:degraded:chk-10" in by_id
    sw_ev = by_id["wl:sweep:2026-10-29:degraded:chk-10"]
    assert sw_ev["stream"] == "watchlist" and sw_ev["severity"] == "warning" and sw_ev["adverse"] is False
    assert "7/8 agencies OK" in sw_ev["title"]

    auto_ev = by_id["wl:auto:prop-kirby-mansion:chk-10:id:TABS2026088777"]
    assert auto_ev["stream"] == "watchlist" and auto_ev["severity"] == "critical" and auto_ev["adverse"] is True
    assert auto_ev["watchPropertyId"] == "prop-kirby-mansion" and auto_ev["checkId"] == "chk-10"

    # Both Complete -> Flagged (chk-10), To Do -> Flagged (chk-13), and In Progress -> Flagged (chk-02)
    assert by_id["wl:status:prop-kirby-mansion:chk-10:flagged:2026-10-29"]["kind"] == "watchlist_status_escalation"
    assert by_id["wl:status:prop-kirby-mansion:chk-10:flagged:2026-10-29"]["severity"] == "critical"
    assert by_id["wl:status:prop-kirby-mansion:chk-13:flagged:2026-10-29"]["adverse"] is True
    assert by_id["wl:status:prop-kirby-mansion:chk-02:flagged:2026-10-29"]["severity"] == "warning"

    # Unedited plat-confirmed watch property lands on watchlist stream
    plat_add_ev = by_id["staff:prop:plat-2026-9901:added"]
    assert plat_add_ev["stream"] == "watchlist" and plat_add_ev["watchPropertyId"] == "plat-2026-9901"

    # Stream 2 (agenda)
    assert by_id["agenda:cycle:2026-10-29"]["stream"] == "agenda"
    assert by_id["agenda:item:2026-10-29:DPV-26081111:dpv"]["kind"] == "agenda_item_dpv"
    assert by_id["agenda:item:2026-10-15:2026-1659:added"]["severity"] == "warning"
    dpv_crit = by_id["agenda:item:2026-10-15:DPV-26079999:dpv"]
    assert dpv_crit["severity"] == "critical" and dpv_crit["adverse"] is True
    assert by_id["agenda:item:2026-10-15:2026-1585:plat_pdf"]["kind"] == "agenda_item_plat_pdf"
    assert by_id["agenda:item:2026-10-15:2026-1585:notice_pdf"]["severity"] == "warning"
    assert by_id["agenda:item:2026-10-15:2026-1585:deferral:1st-request-2-weeks"]["kind"] == "agenda_item_deferral"

    # Stream 3 (staff)
    manual_matches = [k for k in by_id if k.startswith("wl:manual:prop-kirby-mansion:chk-02:2026-10-29:")]
    assert len(manual_matches) == 1
    assert by_id[manual_matches[0]]["stream"] == "staff"
    assert by_id[manual_matches[0]]["loggedAt"] == "2026-10-29T11:40:00Z"

    edit_ev = by_id["staff:prop:prop-kirby-mansion:edited:2026-10-29"]
    assert edit_ev["stream"] == "staff"
    assert "dossier notes" in edit_ev["summary"]
    assert "snowball search terms" in edit_ev["summary"]
    assert "Drive / document links" in edit_ev["summary"]

    assert by_id["staff:prop:plat-2026-1111:archived"]["watchPropertyId"] == "plat-2026-1111"
    assert by_id["staff:prop:plat-2026-1111:archived"]["kind"] == "watchlist_property_archived"
    assert by_id["staff:prop:plat-2026-2222:removed"]["watchPropertyId"] == ""
    assert by_id["staff:prop:plat-2026-2222:removed"]["kind"] == "watchlist_property_removed"
    rev_ev = by_id["staff:review:2026-10-15:2026-1585:t1"]
    assert rev_ev["stream"] == "staff" and rev_ev["occKey"] == "2026-10-15::2026-1585"

    # Stream 4 (permits & HAHC rulings)
    assert "permit:coh:0152300000001:26090093" not in by_id  # Unchanged baseline permit must NOT re-emit
    coh_new = by_id["permit:coh:0410170020150:26099555"]
    assert coh_new["stream"] == "permits" and coh_new["severity"] == "critical" and coh_new["adverse"] is True
    assert coh_new["hcad"] == "0410170020150"
    assert coh_new["permitMeta"]["lng"] == -95.4082

    dshs_new = by_id["permit:dshs:0152300000001:2026009911"]
    assert dshs_new["severity"] == "critical" and dshs_new["adverse"] is True
    assert dshs_new["watchPropertyId"] == "prop-kirby-mansion"

    assert by_id["hahc:cycle:2026-11-05"]["kind"] == "hahc_cycle_posted"
    guide_keys = [k for k in by_id if k.startswith("hahc:guideline:2026-11-05:")]
    assert len(guide_keys) == 1 and by_id[guide_keys[0]]["severity"] == "warning"

    ruling_approved = by_id["hahc:filing:HP2026_0301:approved"]
    assert ruling_approved["kind"] == "hahc_filing_outcome"
    assert ruling_approved["severity"] == "critical" and ruling_approved["adverse"] is True
    assert "Pending HAHC Agenda -> Approved" in ruling_approved["title"]

    ruling_denied = by_id["hahc:filing:HP2026_0302:denied"]
    assert ruling_denied["kind"] == "hahc_filing_outcome"
    assert ruling_denied["severity"] == "warning" and ruling_denied["adverse"] is False

    ruling_deferred = by_id["hahc:filing:HP2026_0303:deferred"]
    assert ruling_deferred["kind"] == "hahc_filing_outcome"
    assert ruling_deferred["severity"] == "warning" and ruling_deferred["adverse"] is False


def test_ut3_activity_log_cli_retention_timezone_and_intraday_idempotency(tmp_path: Path) -> None:
    """UT-3: Verify --save-before / --update-log / --seed-initial CLI, 90-day pruning, America/Chicago midnight bucketing, and same-day workflow_dispatch idempotency."""
    import shutil
    from atlas_pipeline import build_monitor_activity_log as bmal

    script_path = REPO_ROOT / "pipeline" / "atlas_pipeline" / "build_monitor_activity_log.py"

    # 1. Seed initial ledger from a copy of real app/public/data snapshots via bare stdlib Python (-S)
    seed_data_dir = tmp_path / "seed_data"
    seed_data_dir.mkdir()
    real_data_dir = REPO_ROOT / "app" / "public" / "data"
    for fname in bmal.SNAPSHOT_FILENAMES:
        shutil.copy2(real_data_dir / fname, seed_data_dir / fname)
    seed_log_path = tmp_path / "seeded_monitor_activity_log.json"

    subprocess.run(
        [
            sys.executable,
            "-S",
            str(script_path),
            "--seed-initial",
            "--data-dir",
            str(seed_data_dir),
            "--log-path",
            str(seed_log_path),
            "--now-iso",
            "2026-10-29T12:15:00Z",
        ],
        check=True,
        cwd=str(REPO_ROOT),
    )
    seeded_raw = seed_log_path.read_text(encoding="utf-8")
    assert "\u2014" not in seeded_raw
    seeded_doc = json.loads(seeded_raw)
    assert seeded_doc["version"] == 1
    assert seeded_doc["timezone"] == "America/Chicago"
    assert seeded_doc["retentionFloorDate"] == "2026-08-01"
    assert seeded_doc["summary"]["totalEvents"] > 10
    for s_key in ("agenda", "permits"):
        assert seeded_doc["summary"]["byStream"][s_key] >= 1, f"Seeded log missing {s_key} events"
    # Phase 1 Privacy Gate: public monitor_activity_log.json never emits private watchlist or staff streams
    assert seeded_doc["summary"]["byStream"]["watchlist"] == 0
    assert seeded_doc["summary"]["byStream"]["staff"] == 0
    assert all(ev["localDate"] >= "2026-08-01" for ev in seeded_doc["events"])
    assert all(ev["localDate"] <= "2026-10-29" for ev in seeded_doc["events"])

    # 2. Missing optional snapshot files + >90-day pruning + America/Chicago UTC-midnight bucketing
    #    (and verifying private watchlist edits are stripped while public permit alerts bucket in CDT)
    live_dir = tmp_path / "live_data"
    before_dir = tmp_path / "before"
    live_dir.mkdir()
    log_path = live_dir / "monitor_activity_log.json"

    (live_dir / "property_watchlist.json").write_text(
        json.dumps(
            {
                "lastAutoSweepAt": "2026-10-28T12:00:00Z",
                "lastSweepHealth": {
                    "timestamp": "2026-10-28T12:00:00Z",
                    "sweepsExecuted": True,
                    "propertiesSwept": 1,
                    "totalAgencies": 8,
                    "succeededAgencies": 8,
                    "failedAgencies": [],
                    "allOk": True,
                },
                "watchedProperties": [
                    {
                        "id": "prop-kirby-mansion",
                        "propertyName": "John Henry Kirby Mansion",
                        "address": "2000 Smith St.",
                        "hcadAccount": "0152300000001",
                        "tier": "1",
                        "checklist": [
                            {"id": "chk-02", "activity": "Site Visit", "status": "In Progress", "checks": []}
                        ],
                    }
                ],
            }
        ),
        encoding="utf-8",
    )
    (live_dir / "active_permit_alerts.json").write_text(
        json.dumps({"alerts": []}),
        encoding="utf-8",
    )
    # Seed an existing log containing a stale >90-day event (2026-07-15) that must be pruned
    log_path.write_text(
        json.dumps(
            {
                "version": 1,
                "events": [
                    {
                        "id": "staff:prop:old-legacy:added",
                        "stream": "staff",
                        "kind": "watchlist_property_added",
                        "severity": "info",
                        "adverse": False,
                        "date": "2026-07-15",
                        "localDate": "2026-07-15",
                        "timestamp": "2026-07-15T12:00:00Z",
                        "discoveredAt": "2026-07-15T12:00:00Z",
                        "title": "Stale >90d event",
                        "summary": "Should prune",
                    }
                ],
                "dailyRuns": [{"date": "2026-07-15", "eventCount": 1, "adverseEventCount": 0}],
            }
        ),
        encoding="utf-8",
    )

    assert bmal.main(["--save-before", str(before_dir), "--data-dir", str(live_dir)]) == 0

    # Evening events at 2026-10-29T02:30:00Z == 2026-10-28 21:30 CDT (must bucket under 2026-10-28!)
    evening_wl = json.loads((live_dir / "property_watchlist.json").read_text(encoding="utf-8"))
    evening_wl["watchedProperties"][0]["checklist"][0]["checks"].append(
        {
            "date": "2026-10-28",
            "loggedAt": "2026-10-29T02:30:00Z",
            "result": "Evening drive-by check at 9:30 PM Central Time",
            "source": "manual",
        }
    )
    (live_dir / "property_watchlist.json").write_text(json.dumps(evening_wl), encoding="utf-8")
    (live_dir / "active_permit_alerts.json").write_text(
        json.dumps(
            {
                "alerts": [
                    {
                        "hcad_num": "0621100000014",
                        "address": "1127 KEY ST",
                        "year_built": 1925,
                        "severity": "warning",
                        "coh_permits": [
                            {
                                "project_no": "26011111",
                                "date": "2026-10-28",
                                "permit_type_label": "Sewer Disconnection",
                                "use_desc": "BLD DEMO/SEWER DISC",
                                "is_structural_demo": False,
                                "is_sewer_disconnect": False,
                            }
                        ],
                    }
                ]
            }
        ),
        encoding="utf-8",
    )

    assert (
        bmal.main(
            [
                "--update-log",
                "--data-dir",
                str(live_dir),
                "--before-dir",
                str(before_dir),
                "--log-path",
                str(log_path),
                "--now-iso",
                "2026-10-29T02:30:00Z",
            ]
        )
        == 0
    )
    after_evening = json.loads(log_path.read_text(encoding="utf-8"))
    assert all(e["id"] != "staff:prop:old-legacy:added" for e in after_evening["events"])
    assert all(e["stream"] in ("permits", "agenda") for e in after_evening["events"])
    assert all(r["date"] >= after_evening["retentionFloorDate"] for r in after_evening["dailyRuns"])
    assert len(after_evening["events"]) == 1
    assert after_evening["events"][0]["localDate"] == "2026-10-28"
    assert after_evening["dailyRuns"][0]["date"] == "2026-10-28"
    assert after_evening["dailyRuns"][0]["eventCount"] == 1

    # 3. Same-day repeated --update-log idempotency + degraded sweep telemetry isolation:
    #    Morning run (2026-10-29T12:15:00Z, 8/8 OK) discovers public agenda + critical permit events while omitting private watchlist checks.
    assert bmal.main(["--save-before", str(before_dir), "--data-dir", str(live_dir)]) == 0
    morning_wl = json.loads((live_dir / "property_watchlist.json").read_text(encoding="utf-8"))
    morning_wl["lastAutoSweepAt"] = "2026-10-29T12:15:00Z"
    morning_wl["lastSweepHealth"] = {
        "timestamp": "2026-10-29T12:15:00Z",
        "sweepsExecuted": True,
        "propertiesSwept": 1,
        "totalAgencies": 8,
        "succeededAgencies": 8,
        "failedAgencies": [],
        "allOk": True,
    }
    morning_wl["watchedProperties"][0]["notes"] = "Morning title update"
    morning_wl["watchedProperties"][0]["updatedAt"] = "2026-10-29T12:15:00Z"
    (live_dir / "property_watchlist.json").write_text(json.dumps(morning_wl), encoding="utf-8")
    (live_dir / "active_permit_alerts.json").write_text(
        json.dumps(
            {
                "alerts": [
                    {
                        "hcad_num": "0621100000014",
                        "address": "1127 KEY ST",
                        "year_built": 1925,
                        "severity": "warning",
                        "coh_permits": [
                            {
                                "project_no": "26011111",
                                "date": "2026-10-28",
                                "permit_type_label": "Sewer Disconnection",
                                "use_desc": "BLD DEMO/SEWER DISC",
                                "is_structural_demo": False,
                                "is_sewer_disconnect": False,
                            }
                        ],
                    },
                    {
                        "hcad_num": "0152300000001",
                        "address": "2000 SMITH ST",
                        "year_built": 1894,
                        "severity": "critical",
                        "coh_permits": [
                            {
                                "project_no": "26099888",
                                "date": "2026-10-29",
                                "permit_type_label": "Building Demolition",
                                "use_desc": "BLD DEMO STAGE 2",
                                "is_structural_demo": True,
                                "is_sewer_disconnect": False,
                            }
                        ],
                    },
                ]
            }
        ),
        encoding="utf-8",
    )
    (live_dir / "plat_agenda_monitor.json").write_text(
        json.dumps(
            {
                "cycles": {
                    "2026-10-29": {
                        "summary": {"totalAgendaItems": 1, "toCheckCount": 1},
                        "items": [
                            {
                                "app": "2026-7777",
                                "name": "Test Subdiv",
                                "type": "C2",
                                "section": "A. Consent",
                            }
                        ],
                        "reviews": {},
                    }
                }
            }
        ),
        encoding="utf-8",
    )

    assert (
        bmal.main(
            [
                "--update-log",
                "--data-dir",
                str(live_dir),
                "--before-dir",
                str(before_dir),
                "--log-path",
                str(log_path),
                "--now-iso",
                "2026-10-29T12:15:00Z",
            ]
        )
        == 0
    )
    morning_log = json.loads(log_path.read_text(encoding="utf-8"))
    expected_morning_count = morning_log["dailyRuns"][0]["eventCount"]
    assert morning_log["dailyRuns"][0]["date"] == "2026-10-29"
    assert expected_morning_count >= 2
    assert morning_log["dailyRuns"][0]["adverseEventCount"] == 1
    assert morning_log["dailyRuns"][0]["allOk"] is True
    assert morning_log["dailyRuns"][0]["failedAgencies"] == []

    # Afternoon intraday workflow_dispatch re-run (2026-10-29T18:30:00Z) with 0 substantive delta
    # changes and degraded failedAgencies: ['chk-10']
    assert bmal.main(["--save-before", str(before_dir), "--data-dir", str(live_dir)]) == 0
    afternoon_wl = json.loads((live_dir / "property_watchlist.json").read_text(encoding="utf-8"))
    afternoon_wl["lastAutoSweepAt"] = "2026-10-29T18:30:00Z"
    afternoon_wl["lastSweepHealth"] = {
        "timestamp": "2026-10-29T18:30:00Z",
        "sweepsExecuted": True,
        "propertiesSwept": 1,
        "totalAgencies": 8,
        "succeededAgencies": 7,
        "failedAgencies": ["chk-10"],
        "allOk": False,
        "agencies": {
            "chk-10": {
                "status": "failed",
                "ok": False,
                "label": "TDLR Architectural Barriers (TABS)",
                "error": "HTTP request failed or timed out",
            }
        },
    }
    (live_dir / "property_watchlist.json").write_text(json.dumps(afternoon_wl), encoding="utf-8")

    assert (
        bmal.main(
            [
                "--update-log",
                "--data-dir",
                str(live_dir),
                "--before-dir",
                str(before_dir),
                "--log-path",
                str(log_path),
                "--now-iso",
                "2026-10-29T18:30:00Z",
            ]
        )
        == 0
    )
    afternoon_log = json.loads(log_path.read_text(encoding="utf-8"))
    today_rec = afternoon_log["dailyRuns"][0]
    assert today_rec["date"] == "2026-10-29"
    assert today_rec["runCount"] == 2
    assert today_rec["lastRunAt"] == "2026-10-29T18:30:00Z"
    assert today_rec["failedAgencies"] == ["chk-10"]
    assert today_rec["succeededAgencies"] == 7
    assert today_rec["allOk"] is False
    # Substantive morning counts MUST be preserved without inflating on degraded notice or dropping to 0
    assert today_rec["eventCount"] == expected_morning_count
    assert today_rec["adverseEventCount"] == 1
    assert any(e["id"] == "wl:sweep:2026-10-29:degraded:chk-10" for e in afternoon_log["events"])

    # Evening clean recovery run (2026-10-29T21:00:00Z, 8/8 OK again) must clear stale same-day degraded notice
    assert bmal.main(["--save-before", str(before_dir), "--data-dir", str(live_dir)]) == 0
    evening_ok_wl = json.loads((live_dir / "property_watchlist.json").read_text(encoding="utf-8"))
    evening_ok_wl["lastAutoSweepAt"] = "2026-10-29T21:00:00Z"
    evening_ok_wl["lastSweepHealth"] = {
        "timestamp": "2026-10-29T21:00:00Z",
        "sweepsExecuted": True,
        "propertiesSwept": 1,
        "totalAgencies": 8,
        "succeededAgencies": 8,
        "failedAgencies": [],
        "allOk": True,
    }
    (live_dir / "property_watchlist.json").write_text(json.dumps(evening_ok_wl), encoding="utf-8")

    assert (
        bmal.main(
            [
                "--update-log",
                "--data-dir",
                str(live_dir),
                "--before-dir",
                str(before_dir),
                "--log-path",
                str(log_path),
                "--now-iso",
                "2026-10-29T21:00:00Z",
            ]
        )
        == 0
    )
    recovery_log = json.loads(log_path.read_text(encoding="utf-8"))
    rec_today = recovery_log["dailyRuns"][0]
    assert rec_today["runCount"] == 3
    assert rec_today["allOk"] is True
    assert rec_today["failedAgencies"] == []
    assert rec_today["eventCount"] == expected_morning_count
    assert rec_today["adverseEventCount"] == 1
    assert all(e["kind"] != "watchlist_sweep_degraded" for e in recovery_log["events"])


def test_post_review_producer_failure_flags_and_timestamp_roundtrips(
    monkeypatch, tmp_path: Path
) -> None:
    """Verify F2 upstream scraper failure propagation (chk-09/chk-14/chk-15) and F3/F7 statusChangedAt + archivedAt CT round-tripping."""
    import datetime as dt
    import urllib.error

    from atlas_pipeline import build_monitor_activity_log as bmal
    from atlas_pipeline import fetch_live_permits as flp
    from atlas_pipeline import fetch_plat_and_watchlist as fpw

    # 1. Upstream Plat Agenda HTTP outage sets scrapeFailed=True and flips chk-09 to failed
    monkeypatch.setattr(fpw, "PLAT_CACHE_DIR", tmp_path / "plat_cache_fail")
    monkeypatch.setattr(fpw, "fetch_bytes", lambda *a, **kw: None)
    scraped_fail = fpw.fetch_multi_cycle_agendas_and_notices(max_cycles=1)
    assert scraped_fail["scrapeFailed"] is True
    assert "unreachable" in scraped_fail["error"] or "failed" in scraped_fail["error"]
    plat_ds_fail = fpw.build_plat_agenda_dataset({}, scraped_fail)
    assert plat_ds_fail["scrapeFailed"] is True
    assert plat_ds_fail["error"]

    # 2. Upstream COH WebFOCUS + TX DSHS network outages propagate explicit failure flags into chk-14 / chk-15
    def _raise_url_err(*_args, **_kwargs):
        raise urllib.error.URLError("simulated upstream portal timeout")

    monkeypatch.setattr(flp.urllib.request, "urlopen", _raise_url_err)
    monkeypatch.setattr(flp.urllib.request, "build_opener", lambda *a, **kw: type(
        "_DeadOpener",
        (),
        {"addheaders": [], "open": staticmethod(_raise_url_err)},
    )())

    coh_map, coh_failed, coh_err = flp.fetch_coh_permits_parallel(lookback_days=5, return_status=True)
    assert coh_map == {}
    assert coh_failed is True
    assert "COH WebFOCUS window queries failed" in coh_err

    monkeypatch.setattr(flp.time, "sleep", lambda *_a, **_kw: None)
    dshs_rows, dshs_failed, dshs_err = flp.fetch_dshs_houston_notifications(
        dt.date(2026, 10, 1), dt.date(2026, 10, 29), {}, return_status=True
    )
    assert dshs_rows == []
    assert dshs_failed is True
    assert "DSHS asbestos portal unreachable" in dshs_err

    fake_data_dir = tmp_path / "data"
    (fake_data_dir / "permits").mkdir(parents=True)
    (fake_data_dir / "active_permit_alerts.json").write_text(
        json.dumps(
            {
                "alerts": [],
                "coh_fetch_failed": coh_failed,
                "dshs_fetch_failed": dshs_failed,
                "coh_fetch_error": coh_err,
                "dshs_fetch_error": dshs_err,
            }
        ),
        encoding="utf-8",
    )
    monkeypatch.setattr(fpw, "DATA_DIR", fake_data_dir)
    monkeypatch.setattr(fpw, "fetch_bytes", lambda *a, **kw: b"[]")

    res_e2e_fail = fpw.sweep_watched_property_agencies(
        prop={"id": "prop-kirby-mansion", "address": "2000 Smith St.", "hcadAccount": "0152300000001"},
        plat_data=plat_ds_fail,
        idx={},
        sweep_date_iso="2026-10-29",
    )
    assert res_e2e_fail["agencyHealth"]["chk-09"]["status"] == "failed"
    assert res_e2e_fail["agencyHealth"]["chk-14"]["status"] == "failed"
    assert res_e2e_fail["agencyHealth"]["chk-15"]["status"] == "failed"
    assert "COH WebFOCUS" in res_e2e_fail["agencyHealth"]["chk-14"]["error"]
    assert "DSHS asbestos portal" in res_e2e_fail["agencyHealth"]["chk-15"]["error"]

    # 3. normalize_watch_property_record & build_property_watchlist preserve statusChangedAt & archivedAt
    norm_with_ts = fpw.normalize_watch_property_record(
        {
            "id": "prop-ts-check",
            "propertyName": "Historic Bank",
            "address": "400 Main St.",
            "hcadAccount": "0010020030004",
            "trackerStatus": "Archived (Tier 3)",
            "archivedAt": "2026-10-30T01:30:00Z",
            "checklist": [
                {
                    "id": "chk-01",
                    "status": "Flagged",
                    "humanStatusEdited": True,
                    "statusChangedAt": "2026-10-30T01:15:00Z",
                    "updatedAt": "2026-10-30T01:15:00Z",
                    "lastChecked": "2026-10-29",
                    "checks": [],
                }
            ],
        }
    )
    assert norm_with_ts["archivedAt"] == "2026-10-30T01:30:00Z"
    chk01_norm = next(r for r in norm_with_ts["checklist"] if r["id"] == "chk-01")
    assert chk01_norm["statusChangedAt"] == "2026-10-30T01:15:00Z"

    merged_wl = fpw.build_property_watchlist(
        plat_data={"cycleKey": "2026-10-29", "cycles": {"2026-10-29": {"items": [], "reviews": {}}}},
        idx={},
        cloud_sync={
            "watchProperties": {
                "prop-kirby-mansion": {
                    "id": "prop-kirby-mansion",
                    "propertyName": "John Henry Kirby Mansion",
                    "address": "2000 Smith St.",
                    "hcadAccount": "0152300000001",
                    "tier": "3",
                    "trackerStatus": "Archived (Tier 3)",
                    "archivedAt": "2026-10-30T01:45:00Z",
                    "updatedAt": "2026-10-30T01:45:00Z",
                    "updatedBy": "Preservation Advocate",
                    "_hasExplicitChecklist": True,
                    "checklist": [
                        {
                            "id": "chk-03",
                            "status": "Flagged",
                            "humanStatusEdited": True,
                            "statusChangedAt": "2026-10-30T01:20:00Z",
                            "updatedAt": "2026-10-30T01:20:00Z",
                            "lastChecked": "2026-10-29",
                            "checks": [],
                        }
                    ],
                }
            }
        },
        run_live_sweeps=False,
        sweep_timestamp_iso="2026-10-30T12:15:00Z",
    )
    kirby_merged = next(p for p in merged_wl["watchedProperties"] if p["id"] == "prop-kirby-mansion")
    assert kirby_merged["archivedAt"] == "2026-10-30T01:45:00Z"
    assert kirby_merged["updatedBy"] == "Preservation Advocate"
    chk03_merged = next(r for r in kirby_merged["checklist"] if r["id"] == "chk-03")
    assert chk03_merged["statusChangedAt"] == "2026-10-30T01:20:00Z"

    # 4. Next-morning CI sweep (2026-10-30T12:15:00Z == Oct 30 CT) buckets evening staff escalation + archive onto Oct 29 CT
    before_wl = {
        "watchedProperties": [
            {
                "id": "prop-evening",
                "propertyName": "Evening Test House",
                "address": "800 Lovett Blvd",
                "hcadAccount": "0520520000001",
                "trackerStatus": "Active / High Priority",
                "checklist": [{"id": "chk-01", "activity": "County Clerk Deed", "status": "In Progress", "checks": []}],
            },
            {
                "id": "prop-archive-eve",
                "propertyName": "Archived Bungalow",
                "address": "900 Heights Blvd",
                "hcadAccount": "0610610000002",
                "trackerStatus": "Active / Watch",
                "checklist": [],
            },
        ]
    }
    after_wl = {
        "watchedProperties": [
            {
                "id": "prop-evening",
                "propertyName": "Evening Test House",
                "address": "800 Lovett Blvd",
                "hcadAccount": "0520520000001",
                "trackerStatus": "Active / High Priority",
                "checklist": [
                    {
                        "id": "chk-01",
                        "activity": "County Clerk Deed",
                        "status": "Flagged",
                        "humanStatusEdited": True,
                        "statusChangedAt": "2026-10-30T01:20:00Z",
                        "updatedAt": "2026-10-30T01:20:00Z",
                        "lastChecked": "2026-10-29",
                        "checks": [],
                    }
                ],
            },
            {
                "id": "prop-archive-eve",
                "propertyName": "Archived Bungalow",
                "address": "900 Heights Blvd",
                "hcadAccount": "0610610000002",
                "trackerStatus": "Archived (Tier 3)",
                "archivedAt": "2026-10-30T01:45:00Z",
                "updatedAt": "2026-10-30T01:45:00Z",
                "checklist": [],
            },
        ]
    }
    diff_evs = bmal._diff_property_watchlist(before_wl, after_wl, "2026-10-30T12:15:00Z")
    esc_ev = next(e for e in diff_evs if e["kind"] == "watchlist_status_escalation")
    assert esc_ev["id"] == "wl:status:prop-evening:chk-01:flagged:2026-10-29"
    assert esc_ev["stream"] == "staff"
    assert esc_ev["localDate"] == "2026-10-29"
    assert esc_ev["loggedAt"] == "2026-10-30T01:20:00Z"

    arch_ev = next(e for e in diff_evs if e["kind"] == "watchlist_property_archived")
    assert arch_ev["localDate"] == "2026-10-29"
    assert arch_ev["loggedAt"] == "2026-10-30T01:45:00Z"


def test_pass2_on_meeting_agenda_ph131_linked_app_tax_exempt_and_watchlist_tombstone() -> None:
    """Verify Pass #2 F2-01..F2-11 pipeline contracts: outline agenda tagging, PH-131 -> 2026-1647 bridge, tax-exempt church vs vacant vs '0 BELLFORT AVE', and Watchlist removal tombstones."""
    # 1. Outline parsing captures all agenda titles (for onMeetingAgenda) and Section III PH items
    outline_text = "\n".join(
        [
            "City of Houston Planning Commission Agenda",
            "I. Platting Activity (Subdivision and Development Plats)",
            "C. Consent Agenda",
            "42  Amerimex Motors   C2R",
            "88  West Bellfort Court   C2R",
            "K. Development Plats with Variance Requests",
            "1  801 McGowen Street   DPV",
            "City of Houston Planning Commission",
            "III. Establish a public hearing date of December 3, 2026",
            "a. Andores Rest",
            "b. Aisla Villas",
            "IV. Public Hearing",
        ]
    )
    parsed_outline = fpw.parse_agenda_outline_text(outline_text)
    assert "amerimex motors" in parsed_outline["outline_by_name"]
    assert "west bellfort court" in parsed_outline["outline_by_name"]
    assert "houston chinese church reserves" not in parsed_outline["outline_by_name"]
    assert parsed_outline["sec4_hearing_names"] == ["Andores Rest", "Aisla Villas"]
    assert parsed_outline["sec4_hearing_date_iso"] == "2026-12-03"

    # 2. Build dataset linking PH-131 ("Andores Rest") to historical 2026-1647 filing
    #    while tagging Houston Chinese Church Reserves (2026-1620) as onMeetingAgenda == False and resolving West Bellfort Court
    fake_idx = {
        "hcad_map": {
            "0132680000011": {
                "hcad": "0132680000011",
                "address": "801 MCGOWEN ST",
                "addresses": ["801 MCGOWEN ST"],
                "lng": -95.375082,
                "lat": 29.746475,
                "year_built": 0,
                "all_years": [],
                "label": "",
            },
            "0451910000150": {
                "hcad": "0451910000150",
                "address": "10305 S MAIN ST",
                "addresses": ["10305 S MAIN ST"],
                "lng": -95.419,
                "lat": 29.671,
                "year_built": 1981,
                "all_years": [1981],
                "label": "",
            },
            "0451910000296": {
                "hcad": "0451910000296",
                "address": "10315 S MAIN ST",
                "addresses": ["10315 S MAIN ST"],
                "lng": -95.418,
                "lat": 29.670,
                "year_built": 1983,
                "all_years": [1983],
                "label": "",
            },
            "0201650000011": {
                "hcad": "0201650000011",
                "address": "440 HEIGHTS BLVD",
                "addresses": ["440 HEIGHTS BLVD"],
                "lng": -95.398,
                "lat": 29.779,
                "year_built": 1920,
                "all_years": [1920],
                "label": "",
            },
            "0972530000005": {
                "hcad": "0972530000005",
                "address": "0 BELLFORT AVE",
                "addresses": ["0 BELLFORT AVE"],
                "lng": -95.441,
                "lat": 29.673,
                "year_built": 0,
                "all_years": [],
                "label": "",
            },
            "0972530000010": {
                "hcad": "0972530000010",
                "address": "2915 W  BELLFORT AVE",
                "addresses": ["2915 W  BELLFORT AVE"],
                "lng": -95.442,
                "lat": 29.674,
                "year_built": 1992,
                "all_years": [1992],
                "label": "",
            },
        },
        "curated_overrides": {},
        "addr_exact": {},
        "addr_nodir": {},
        "street_centroids": {},
        "buildings_by_hcad": {},
        "subdiv_index": {},
        "snbr_index": {},
        "landmarks_by_hcad": {},
        "good_brick_by_hcad": {},
        "smls_by_subdiv": {},
        "active_alerts_by_hcad": {},
    }

    hist_key = fpw.normalize_historical_subdivision_key("Andores Rest")
    dpv_mcgowen_notice = {
        "ref": "DPV-26073533",
        "name": "801 McGowen Street",
        "meetingDateIso": "2026-10-29",
        "noticePdf": "https://www.houstontx.gov/planning/Commissions/docs_pdfs/pn/2026/26073533_801-McGowen-Street_DPV.pdf",
        "location": "East of Milam Street, South of McGowen Street",
        "requestSummary": "reduced building line",
        "isDpv": True,
    }
    hist_andores = {
        "app": "2026-1647",
        "name": "Andores Rest",
        "sourceCycleIso": "2026-10-15",
        "hcad": "0201650000011; 0201650000024",
        "pdf": "https://www.houstontx.gov/planning/DevelopRegs/docs_pdfs/Plat_report/2026/2026-1647_Andores_Rest.pdf",
        "developer": "Riverway Homes LLC",
        "org": "Survey Group",
        "applicant": "Riverway Homes LLC",
        "superN": "GREATER HEIGHTS",
        "council": "C",
        "acreage": "0.28",
        "lots": "4",
        "type": "Class 3 subdivision replat (C3R)",
    }
    scraped = {
        "cycles_scraped": {
            "2026-10-15": {
                "cycle_iso": "2026-10-15",
                "file_name": "10-15-2026.xlsx",
                "xlsx_url": "https://www.houstontx.gov/planning/DevelopRegs/docs_pdfs/Plat_report/2026/10-15-2026.xlsx",
                "outline_url": "https://www.houstontx.gov/planning/Commissions/docs_pdfs/pc/2026/2026_1015_Agenda_Outline.pdf",
                "raw_rows": [
                    {},
                    {
                        "A": "Andores Rest",
                        "B": "2026-1647",
                        "C": "46310.60417",
                        "D": "46300",
                        "E": "Class 3 subdivision replat (C3R)",
                        "G": "C. Consent Agenda",
                        "I": "City",
                        "J": "Harris",
                        "Z": "0201650000011; 0201650000024",
                        "AE": "https://www.houstontx.gov/planning/DevelopRegs/docs_pdfs/Plat_report/2026/2026-1647_Andores_Rest.pdf",
                    },
                ],
                "outline_by_name": {
                    "andores rest": {"agendaItemNo": "12", "appType": "C3R", "deferral": ""}
                },
                "dpv_items": [],
                "sec4_hearing_names": [],
                "sec4_hearing_date_iso": "",
                "sec4_numeral": "IV",
            },
            "2026-10-29": {
                "cycle_iso": "2026-10-29",
                "file_name": "10-29-2026.xlsx",
                "xlsx_url": "https://www.houstontx.gov/planning/DevelopRegs/docs_pdfs/Plat_report/2026/10-29-2026.xlsx",
                "outline_url": "https://www.houstontx.gov/planning/Commissions/docs_pdfs/pc/2026/2026_1029_Agenda_Outline.pdf",
                "raw_rows": [
                    {},
                    {
                        "A": "West Bellfort Court",
                        "B": "2026-1635",
                        "C": "46324.60417",
                        "D": "46314",
                        "E": "Class 2 subdivision replat (C2R)",
                        "G": "C. Consent Agenda",
                        "I": "City",
                        "J": "Harris",
                        "Z": "0972530000005; 0972530000010",
                    },
                    {
                        "A": "Houston Chinese Church Reserves",
                        "B": "2026-1620",
                        "C": "46324.60417",
                        "D": "46314",
                        "E": "Class 2 subdivision replat (C2R)",
                        "G": "C. Consent Agenda",
                        "I": "City",
                        "J": "Harris",
                        "Z": "0451910000150; 0451910000296",
                    },
                ],
                **parsed_outline,
            },
        },
        "notices_by_ref": {"DPV-26073533": dpv_mcgowen_notice},
        "notices_by_name": {"801 mcgowen street": dpv_mcgowen_notice},
        "all_notices": [dpv_mcgowen_notice],
        "historical_by_subdiv": {hist_key: hist_andores},
        "historical_by_app": {"2026-1647": hist_andores},
    }

    ds = fpw.build_plat_agenda_dataset(fake_idx, scraped, confirmed_baseline_apps=set())

    oct29 = ds["cycles"]["2026-10-29"]["items"]

    # F2-06: Houston Chinese Church Reserves (2026-1620) tagged onMeetingAgenda is False; West Bellfort Court is True
    hcc = next(i for i in oct29 if i["app"] == "2026-1620")
    assert hcc["onMeetingAgenda"] is False
    # F2-03: Tax-exempt church (impr_val == 0, X3) retains local building years 1981 & 1983
    assert hcc["atlas"]["earliestYearBuilt"] == 1981
    assert hcc["atlas"]["allYearsBuilt"] == [1981, 1983]

    wbc = next(i for i in oct29 if i["app"] == "2026-1635")
    assert wbc["onMeetingAgenda"] is True
    assert wbc["atlas"]["primaryAddress"] == "2915 W BELLFORT AVE"
    assert wbc["atlas"]["earliestYearBuilt"] == 1992

    # F2-04: 801 McGowen Street mapped cleanly to vacant 0132680000011 (never 2603 Milam)
    mcgowen = next(i for i in oct29 if i["app"] == "DPV-26073533")
    assert mcgowen["hcad"] == "0132680000011"
    assert mcgowen["atlas"]["primaryAddress"] == "801 MCGOWEN ST"
    assert mcgowen["atlas"]["earliestYearBuilt"] == 0
    mcgowen_rev = ds["cycles"]["2026-10-29"]["reviews"]["DPV-26073533"]
    assert mcgowen_rev["tier"] == "3"
    assert mcgowen_rev["tierConfirmed"] is False

    # F2-07: PH-* Andores Rest links to 2026-1647 with Plat PDF + HCADs; PH-* Aisla Villas has no PDF yet
    ph_andores = next(i for i in oct29 if i["name"] == "Andores Rest")
    assert ph_andores["app"].startswith("PH-")
    assert ph_andores["linkedAppNo"] == "2026-1647"
    assert ph_andores["pdf"].endswith("2026-1647_Andores_Rest.pdf")
    assert "0201650000011" in ph_andores["hcad"]

    ph_aisla = next(i for i in oct29 if i["name"] == "Aisla Villas")
    assert ph_aisla["app"].startswith("PH-")
    assert ph_aisla["onMeetingAgenda"] is True
    assert ph_aisla["pdf"] == ""

    # F2-07b: Once COH posts a C3N Public Hearing Notice PDF under a new re-filed app number
    # (e.g. 2026-1736 for Andores Rest), historical submittal linkage (2026-1647) stays preserved.
    scraped_with_posted_notices = deepcopy(scraped)
    scraped_with_posted_notices["all_notices"].append(
        {
            "ref": "2026-1736",
            "name": "Andores Rest",
            "isDpv": False,
            "meetingDateIso": "2026-12-03",
            "noticePdf": "https://www.houstontx.gov/planning/notices/2026/2026-1736_Andores-Rest_PH.pdf",
            "location": "",
            "requestSummary": "",
        }
    )
    ds_graduated = fpw.build_plat_agenda_dataset(
        fake_idx,
        scraped_with_posted_notices,
        confirmed_baseline_apps=set(),
    )
    grad_andores = next(
        i for i in ds_graduated["cycles"]["2026-10-29"]["items"] if i["name"] == "Andores Rest"
    )
    assert grad_andores["app"] == "2026-1736"
    assert grad_andores["linkedAppNo"] == "2026-1647"
    assert grad_andores["pdf"].endswith("2026-1647_Andores_Rest.pdf")
    assert grad_andores["noticePdf"].endswith("2026-1736_Andores-Rest_PH.pdf")

    # F2-01 & F2-02: Unconfirmed baseline seed filtered from Watchlist, and Removed from Watchlist tombstone stays gone
    cloud_sync_mock = {
        "platReviews": {
            ("2026-10-15", "2026-1647"): {
                "tier": "1",
                "tierConfirmed": True,
                "updated": "2026-10-28T10:00:00Z",
            }
        },
        "watchProperties": {
            "plat-DPV-26073533": {"id": "plat-DPV-26073533", "appNo": "DPV-26073533", "tier": "2"},
            "plat-2026-1647": {
                "id": "plat-2026-1647",
                "appNo": "2026-1647",
                "tier": "3",
                "tierConfirmed": True,
                "trackerStatus": fpw.REMOVED_WATCHLIST_TOMBSTONE,
                "removedFromWatchlist": True,
                "updatedAt": "2026-10-29T18:00:00Z",
            },
        },
    }
    wl_out = fpw.build_property_watchlist(
        ds, fake_idx, cloud_sync=cloud_sync_mock, run_live_sweeps=False
    )

    out_ids = [p["id"] for p in wl_out["watchedProperties"]]
    assert out_ids == ["prop-kirby-mansion"], (
        f"Expected only Kirby Mansion active after filtering unconfirmed seeds and tombstones, got {out_ids}"
    )


def test_build_col_map_across_all_four_2026_coh_xlsx_layouts_and_bad_zip_guard() -> None:
    """Verify _build_col_map_from_header_row maps all 4 real 2026 COH .xlsx column layouts accurately."""
    layout_30_pre_july = {
        "A": "Subdivision Name",
        "B": "App No.",
        "C": "PC Date (Cycle)",
        "D": "Date Submitted",
        "E": "Application Type",
        "F": "Special Request",
        "G": "App Location",
        "H": "Council District",
        "I": "In City Limits",
        "J": "County",
        "K": "County Precinct",
        "L": "Key Map",
        "M": "Census Tract",
        "N": "Zipcode",
        "O": "School District",
        "P": "TIRZ",
        "Q": "Management District",
        "R": "Historic District",
        "S": "Super Neighborhood",
        "T": "Park Sector",
        "U": "Major Throughfare",
        "V": "Land Use",
        "W": "Total Acreage",
        "X": "Number of Lots Created",
        "Y": "Appraisal District No (County Tax ID)",
        "Z": "Developer Company Name",
        "AA": "Organization",
        "AB": "Applicant Name",
        "AC": "Office Phone",
        "AD": "Download Subdivision Plat PDF File",
    }
    m30 = fpw._build_col_map_from_header_row(layout_30_pre_july)
    assert m30["name"] == "A"
    assert m30["app"] == "B"
    assert m30["section"] == "G"
    assert m30["city"] == "I"
    assert m30["county"] == "J"
    assert m30["precinct"] == "K"
    assert m30["prevSub"] == ""
    assert m30["tirz"] == "P"
    assert m30["thoroughfare"] == "U"
    assert m30["hcad"] == "Y"
    assert m30["developer"] == "Z"
    assert m30["org"] == "AA"
    assert m30["applicant"] == "AB"
    assert m30["phone"] == "AC"
    assert m30["pdf"] == "AD"

    layout_33_feb19 = {
        "A": "Subdivision Name",
        "B": "App No.",
        "C": "Download Subdivision Plat PDF File",
        "D": "Date Submitted",
        "E": "PC Date (Cycle) (Review Cycle)",
        "F": "App Type",
        "G": "Application Type",
        "H": "Special Request",
        "I": "Agenda Location",
        "J": "Application Status",
        "K": "County",
        "L": "Major Throughfare",
        "M": "In City Limits",
        "N": "County Precinct",
        "O": "Key Map",
        "P": "Census Tract",
        "Q": "Zipcode",
        "R": "School District",
        "S": "TIRZ",
        "T": "Management District",
        "U": "Historic District",
        "V": "Super Neighborhood",
        "W": "Park Sector",
        "X": "Land Use",
        "Y": "Total Acreage",
        "Z": "Total Reserve Acreage",
        "AA": "Number of Lots Created",
        "AB": "Total Incremental Units",
        "AC": "Appraisal District No (County Tax ID)",
        "AD": "Developer Company Name",
        "AE": "Organization",
        "AF": "Applicant Name",
        "AG": "Developer Phone #",
    }
    m33 = fpw._build_col_map_from_header_row(layout_33_feb19)
    assert m33["pdf"] == "C"
    assert m33["type"] == "G"  # Prefers full descriptive 'Application Type' over 'App Type'
    assert m33["section"] == "I"
    assert m33["county"] == "K"
    assert m33["thoroughfare"] == "L"
    assert m33["city"] == "M"
    assert m33["precinct"] == "N"
    assert m33["acreage"] == "Y"
    assert m33["hcad"] == "AC"
    assert m33["developer"] == "AD"
    assert m33["phone"] == "AG"

    layout_44_crm = {
        "A": "(Do Not Modify) Application",
        "B": "(Do Not Modify) Row Checksum",
        "C": "(Do Not Modify) Modified On",
        "D": "Subdivision Name",
        "E": "App No.",
        "F": "Download Subdivision Plat PDF File",
        "G": "Date Submitted",
        "H": "PC Date (Cycle) (Review Cycle)",
        "I": "App Type",
        "J": "Application Type",
        "K": "Special Request",
        "L": "Agenda Location",
        "M": "Application Status",
        "N": "County",
        "O": "Major Throughfare",
        "P": "Transit Corridor",
        "Q": "In City Limits",
        "R": "County Precinct",
        "S": "Lambert Tile",
        "T": "Key Map",
        "U": "Census Tract",
        "V": "Zipcode",
        "W": "School District",
        "X": "TIRZ",
        "Y": "Management District",
        "Z": "Historic District",
        "AA": "Super Neighborhood",
        "AB": "Park Sector",
        "AC": "Land Use",
        "AD": "Total Acreage",
        "AE": "Total Reserve Acreage",
        "AF": "Number of Lots Created",
        "AG": "Total Open Space Acreage (ETJ Only)",
        "AH": "Total Incremental Units",
        "AI": "Total Number of Parking Spaces Provided",
        "AJ": "Appraisal District No (County Tax ID)",
        "AK": "Drainage System",
        "AL": "Water System",
        "AM": "Wastewater System",
        "AN": "County MUD",
        "AO": "Developer Company Name",
        "AP": "Organization",
        "AQ": "Applicant Name",
        "AR": "Developer Phone #",
    }
    m44 = fpw._build_col_map_from_header_row(layout_44_crm)
    assert m44["name"] == "D"
    assert m44["app"] == "E"
    assert m44["pdf"] == "F"
    assert m44["type"] == "J"
    assert m44["section"] == "L"
    assert m44["county"] == "N"
    assert m44["city"] == "Q"
    assert m44["precinct"] == "R"
    assert m44["park"] == "AB"  # Must not match 'Parking Spaces' in AI
    assert m44["acreage"] == "AD"
    assert m44["hcad"] == "AJ"
    assert m44["developer"] == "AO"
    assert m44["phone"] == "AR"

    layout_31_post_july = {
        "A": "Subdivision Name",
        "B": "App No.",
        "C": "PC Date (Cycle)",
        "D": "Date Submitted",
        "E": "Application Type",
        "F": "Special Request",
        "G": "App Location",
        "H": "Council District",
        "I": "In City Limits",
        "J": "County",
        "K": "County Precinct",
        "L": "Key Map",
        "M": "Census Tract",
        "N": "Zipcode",
        "O": "School District",
        "P": "Previous/Original Subdivision",
        "Q": "TIRZ",
        "R": "Management District",
        "S": "Historic District",
        "T": "Super Neighborhood",
        "U": "Park Sector",
        "V": "Major Throughfare",
        "W": "Land Use",
        "X": "Total Acreage",
        "Y": "Number of Lots Created",
        "Z": "Appraisal District No (County Tax ID)",
        "AA": "Developer Company Name",
        "AB": "Organization",
        "AC": "Applicant Name",
        "AD": "Office Phone",
        "AE": "Download Subdivision Plat PDF File",
    }
    m31 = fpw._build_col_map_from_header_row(layout_31_post_july)
    assert m31 == fpw._DEFAULT_SPREADSHEET_COL_MAP

    # Non-zip / HTML error pages gracefully return [] rather than raising BadZipFile
    assert fpw.parse_xlsx_bytes(b"<html>404</html>") == []
    assert fpw.parse_xlsx_bytes(b"") == []


def test_post_review_cross_language_parity_and_activity_sanitization(tmp_path: Path) -> None:
    """Verify Python/JS constant & behavior parity across overlay merges, multi-parcel tiers, canonical IDs, and activity log retraction cleanup."""
    import shutil
    import subprocess

    from atlas_pipeline import build_monitor_activity_log as bmal
    from atlas_pipeline import schema

    # 1. Constant cardinality & membership parity across schema.py and fetch_plat_and_watchlist.py
    assert tuple(schema.PLAT_CARRY_FORWARD_REVIEW_FIELDS) == fpw.CARRY_FORWARD_REVIEW_FIELDS
    assert len(schema.PLAT_CARRY_FORWARD_REVIEW_FIELDS) == 10
    assert "sources" in schema.PLAT_CARRY_FORWARD_REVIEW_FIELDS
    assert "followup" in schema.PLAT_CARRY_FORWARD_REVIEW_FIELDS
    assert "waitingState" in schema.PLAT_CARRY_FORWARD_REVIEW_FIELDS
    assert set(schema.WATCHLIST_TRACKER_STATUSES) == fpw.WATCHLIST_TRACKER_STATUSES
    assert len(fpw.WATCHLIST_TRACKER_STATUSES) == 8
    assert fpw.WATCHLIST_ALL_VALID_STATUSES == (
        fpw.WATCHLIST_TRACKER_STATUSES | fpw.WATCHLIST_TOMBSTONE_STATUSES
    )

    # 2. Punctuation-insensitive retracted seed blocking vs confirmed non-seed preservation
    base_dpv = {
        "tier": "3",
        "tierConfirmed": False,
        "address": "801 MCGOWEN ST",
        "hcad": "0132680000011",
        "why": "Confirmed vacant parking lot",
        "autoEnriched": True,
    }
    stale_hash_unit = {
        "tier": "1",
        "tierConfirmed": True,
        "address": "2603 MILAM ST # 15",
        "hcad": "0520630000018",
        "updated": "2026-10-23T15:00:00Z",
    }
    retracted_py = fpw.merge_plat_review_overlay(base_dpv, stale_hash_unit, item={"app": "DPV-26073533"})
    assert retracted_py["tier"] == "3"
    assert retracted_py["tierConfirmed"] is False
    assert retracted_py["address"] == "801 MCGOWEN ST"
    assert retracted_py["hcad"] == "0132680000011"

    confirmed_real = {
        "tier": "2",
        "tierConfirmed": True,
        "address": "801 MCGOWEN ST",
        "hcad": "0132680000011",
        "updated": "2026-10-30T10:00:00Z",
    }
    kept_py = fpw.merge_plat_review_overlay(base_dpv, confirmed_real, item={"app": "DPV-26073533"})
    assert kept_py["tier"] == "2"
    assert kept_py["tierConfirmed"] is True
    assert kept_py["address"] == "801 MCGOWEN ST"

    # 3. Multi-parcel tier parity: suppress_only demolished override + partial-vacant guard
    cur_ov = {"0972530000005": {"suppress_only": True, "year_built": 0}}
    suppressed_res = fpw.resolve_multi_parcel_building_tier(
        [
            {
                "hcad": "0972530000005",
                "year_built": 1922,
                "all_years": [1922],
                "confirmedVacant": True,
            }
        ],
        flags=["replat"],
        super_n="MIDTOWN",
        curated_overrides=cur_ov,
    )
    assert suppressed_res["oldestYearBuilt"] == 0
    assert suppressed_res["suggestedTier"] == "3"
    assert suppressed_res["confirmedVacant"] is True

    mixed_vacant_res = fpw.resolve_multi_parcel_building_tier(
        [
            {"hcad": "0972530000005", "confirmedVacant": True, "year_built": 0, "all_years": []},
            {"hcad": "0972530000010", "confirmedVacant": False, "year_built": 0, "all_years": []},
        ],
        flags=["dpv"],
        super_n="MIDTOWN",
    )
    assert mixed_vacant_res["confirmedVacant"] is False
    assert mixed_vacant_res["suggestedTier"] == "1"

    # 4. Differential subprocess parity between Python and app/js/platMonitorHelpers.js
    node_bin = shutil.which("node") or "node"
    helpers_url = (fpw.REPO_ROOT / "app" / "js" / "platMonitorHelpers.js").as_uri()
    js_probe = f"""
import {{
  CARRY_FORWARD_REVIEW_FIELDS,
  getCanonicalPlatAppIds,
  mergePlatReviewOverlay,
  resolveMultiParcelBuildingTier,
}} from {json.dumps(helpers_url)};

const baseDpv = {json.dumps(base_dpv)};
const staleHashUnit = {json.dumps(stale_hash_unit)};
const confirmedReal = {json.dumps(confirmed_real)};
const curOv = {json.dumps(cur_ov)};

const out = {{
  fields: CARRY_FORWARD_REVIEW_FIELDS,
  canonIds: getCanonicalPlatAppIds({{ id: "plat-2026-1659", linkedAppNo: "2026-1647" }}),
  retracted: mergePlatReviewOverlay(baseDpv, staleHashUnit, {{ app: "DPV-26073533" }}),
  kept: mergePlatReviewOverlay(baseDpv, confirmedReal, {{ app: "DPV-26073533" }}),
  suppressed: resolveMultiParcelBuildingTier(
    [{{ hcad: "0972530000005", yearBuilt: 1922, allYears: [1922], confirmedVacant: true }}],
    {{ flags: ["replat"], superN: "MIDTOWN", curatedOverrides: curOv }}
  ),
  mixedVacant: resolveMultiParcelBuildingTier(
    [
      {{ hcad: "0972530000005", confirmedVacant: true, yearBuilt: 0, allYears: [] }},
      {{ hcad: "0972530000010", confirmedVacant: false, yearBuilt: 0, allYears: [] }},
    ],
    {{ flags: ["dpv"], superN: "MIDTOWN" }}
  ),
}};
console.log(JSON.stringify(out));
"""
    proc = subprocess.run([node_bin, "--input-type=module", "-e", js_probe], capture_output=True, text=True, check=True)
    js_out = json.loads(proc.stdout.strip())
    assert tuple(js_out["fields"]) == fpw.CARRY_FORWARD_REVIEW_FIELDS
    assert js_out["canonIds"] == fpw.get_canonical_plat_app_ids({"id": "plat-2026-1659", "linkedAppNo": "2026-1647"})
    assert js_out["canonIds"] == ["2026-1647", "2026-1659"]
    assert js_out["retracted"]["tier"] == retracted_py["tier"] == "3"
    assert js_out["retracted"]["tierConfirmed"] is False
    assert js_out["retracted"]["address"] == "801 MCGOWEN ST"
    assert js_out["kept"]["tier"] == kept_py["tier"] == "2"
    assert js_out["kept"]["tierConfirmed"] is True
    assert js_out["kept"]["address"] == "801 MCGOWEN ST"
    assert js_out["suppressed"]["suggestedTier"] == suppressed_res["suggestedTier"] == "3"
    assert js_out["suppressed"]["confirmedVacant"] is True
    assert js_out["mixedVacant"]["suggestedTier"] == mixed_vacant_res["suggestedTier"] == "1"
    assert js_out["mixedVacant"]["confirmedVacant"] is False

    # 5. Activity log retraction sanitization drops orphan plat-2026-1585 / staff:review cards and refreshes agenda:item cards
    stale_log = {
        "events": [
            {
                "id": "staff:prop:plat-2026-1585:added",
                "stream": "watchlist",
                "kind": "watchlist_property_added",
                "localDate": "2026-10-25",
                "timestamp": "2026-10-25T12:00:00Z",
                "address": "1226 W CLAY ST",
                "hcad": "0231440000010",
                "watchPropertyId": "plat-2026-1585",
            },
            {
                "id": "staff:review:2026-10-15:DPV-26073533:t1",
                "stream": "staff",
                "kind": "staff_plat_review",
                "localDate": "2026-10-25",
                "timestamp": "2026-10-25T12:00:00Z",
                "address": "2603 MILAM ST # 15",
                "hcad": "0060610000001",
            },
            {
                "id": "agenda:item:2026-10-29:DPV-26073533:dpv",
                "stream": "agenda",
                "kind": "agenda_item_dpv",
                "severity": "critical",
                "adverse": True,
                "date": "2026-10-29",
                "localDate": "2026-10-29",
                "timestamp": "2026-10-29T12:00:00Z",
                "discoveredAt": "2026-10-29T12:00:00Z",
                "title": "Section K DPV Filed (2026-10-29): 801 McGowen Street",
                "summary": "DPV in K. Development Plats | Built 1922.",
                "address": "2603 MILAM ST 15",
                "hcad": "0060610000001",
                "yearBuilt": 1922,
            },
        ],
        "dailyRuns": [],
    }
    clean_after_plat = {
        "cycles": {
            "2026-10-29": {
                "items": [
                    {
                        "app": "DPV-26073533",
                        "name": "801 McGowen Street",
                        "type": "Development Plat Variance (DPV)",
                        "section": "K. Development Plats with Variance Requests",
                        "hcad": "0132680000011",
                        "noticePdf": "https://www.houstontx.gov/planning/dpv.pdf",
                        "atlas": {
                            "primaryAddress": "801 MCGOWEN ST",
                            "earliestYearBuilt": 0,
                            "lat": 29.746475,
                            "lng": -95.375082,
                        },
                    }
                ]
            }
        }
    }
    sanitized = bmal.merge_and_prune_ledger(
        stale_log,
        [],
        {"watchedProperties": []},
        "2026-10-29T22:00:00Z",
        after_plat=clean_after_plat,
    )
    assert len(sanitized["events"]) == 1
    ev0 = sanitized["events"][0]
    assert ev0["id"] == "agenda:item:2026-10-29:DPV-26073533:dpv"
    assert ev0["address"] == "801 MCGOWEN ST"
    assert ev0["hcad"] == "0132680000011"
    assert ev0["severity"] == "warning"
    assert ev0["adverse"] is False
    assert ev0["yearBuilt"] is None
    assert "Built 1922" not in ev0["summary"]

    # 6. _merge_prior_disk_watchlist_and_reviews preserves prior on-disk watchProperties and platReviews
    #    when Google Sheet Approved_Edits returns < 5 rows (e.g. #REF! formula blockage)
    fake_wl_path = tmp_path / "property_watchlist.json"
    fake_plat_path = tmp_path / "plat_agenda_monitor.json"
    fake_wl_path.write_text(
        json.dumps(
            {
                "watchedProperties": [
                    {
                        "id": "prop-1793288661917",
                        "address": "2506 NAVIGATION BLVD",
                        "hcad": "0031520000001",
                        "name": "Navigation Historic Warehouse",
                        "tier": "1",
                    },
                    {
                        "id": "prop-kirby-mansion",
                        "address": "2000 SMITH ST",
                        "hcad": "0010530000001",
                        "name": "John H. Kirby Mansion",
                        "tier": "1",
                    },
                ]
            }
        ),
        encoding="utf-8",
    )
    fake_plat_path.write_text(
        json.dumps(
            {
                "cycles": {
                    "2026-10-29": {
                        "reviews": {
                            "2026-1659": {
                                "tier": "2",
                                "tierConfirmed": True,
                                "disposition": "Reviewed - Monitor",
                                "staffNotes": "Verify setback",
                            }
                        }
                    }
                }
            }
        ),
        encoding="utf-8",
    )
    with mock.patch.object(fpw, "DATA_DIR", tmp_path):
        merged_sync = fpw._merge_prior_disk_watchlist_and_reviews(
            {
                "platReviews": {},
                "watchProperties": {
                    "prop-kirby-mansion": {
                        "id": "prop-kirby-mansion",
                        "address": "2000 SMITH ST",
                        "hcad": "0010530000001",
                        "name": "John H. Kirby Mansion",
                        "tier": "1",
                        "staffNotes": "Live cloud override note",
                    }
                },
            }
        )
        assert "prop-1793288661917" in merged_sync["watchProperties"]
        assert "prop-kirby-mansion" in merged_sync["watchProperties"]
        assert (
            merged_sync["watchProperties"]["prop-kirby-mansion"]["staffNotes"]
            == "Live cloud override note"
        )
        assert ("2026-10-29", "2026-1659") in merged_sync["platReviews"]
        assert merged_sync["platReviews"][("2026-10-29", "2026-1659")]["tier"] == "2"


def test_pass3_feedback_f3_01_through_f3_12_pipeline_invariants() -> None:
    """Verify Pass #3 feedback fixes in fetch_plat_and_watchlist.py (F3-01..F3-12)."""
    # F3-08: LLC comma stripping
    assert fpw.strip_corporate_suffix_commas("Cas Consultants, LLC") == "Cas Consultants LLC"
    assert fpw.strip_corporate_suffix_commas("Heights Engineering, L.L.C.") == "Heights Engineering L.L.C."
    assert (
        fpw.clean_entity_list_string("Refokas Holdings, LLC, Cas Consultants, LLC, LLC, Juan Castillo")
        == "Refokas Holdings LLC, Cas Consultants LLC, Juan Castillo"
    )

    # F3-09 & F3-11: Default checklist puts Comptroller Taxpayer Search first on chk-04 and moves chk-14 to Plans & Use above chk-08
    chk = fpw.build_default_checklist_for_property("2501 Canal St", "0231000000006")
    chk04 = next(r for r in chk if r["id"] == "chk-04")
    assert chk04["resourceUrl"] == "https://comptroller.texas.gov/taxes/sales/taxpayer-search.php"
    assert chk04["resourceLabel"] == "Comptroller Taxpayer Search"
    assert chk04["additionalResourceUrl"] == "https://comptroller.texas.gov/taxes/franchise/account-status/search"
    assert chk04["additionalResourceLabel"] == "Comptroller Franchise Tax Search"

    idx14 = next(i for i, r in enumerate(chk) if r["id"] == "chk-14")
    idx08 = next(i for i, r in enumerate(chk) if r["id"] == "chk-08")
    assert chk[idx14]["stage"] == "Plans & Use"
    assert idx14 + 1 == idx08

    # F3-06: normalize_hcad_arcgis_records uses HCAD owner acquisition date as chk-05 date while keeping discoveredAt as sweep_date_iso
    hcad_hits = fpw.normalize_hcad_arcgis_records(
        arcgis_features=[
            {
                "attributes": {
                    "HCAD_NUM": "0231000000007",
                    "owner": "REFOKAS HOLDINGS LLC",
                    "address": "2507 CANAL ST",
                    "state_class": "F1",
                    "impr_val": 64751,
                    "land_val": 192500,
                    "legal_lines": "LT 7 BLK 4|LUBBOCK GROVE",
                    "acquiredDate": "2026-07-21",
                }
            }
        ],
        sweep_date_iso="2026-10-29",
    )
    assert len(hcad_hits) == 1
    assert hcad_hits[0]["date"] == "2026-07-21"
    assert hcad_hits[0]["discoveredAt"] == "2026-10-29"
    assert "acquired 2026-07-21" in hcad_hits[0]["result"].lower()

    # F3-04: parse_pc_minutes_text and describe_cycle_meeting_action
    parsed_min = fpw.parse_pc_minutes_text(
        "102 Reserves at Park Place  C2R\n"
        "Staff recommendation: Defer the application for two weeks. Commission action: Deferred the application.\n"
    )
    assert "Defer" in parsed_min["byItem"].get("102", "")
    assert "Not on Commission meeting agenda" in fpw.describe_cycle_meeting_action(
        {"app": "2026-1524", "name": "Liberty Green", "onMeetingAgenda": False, "section": "C. Public Hearing"},
        minutes_actions={},
    )

    # F3-02, F3-05, F3-07, F3-10, F3-12: dedupe_watchlist_properties, deletedCheckKeys, HCAD owner priority, photo & history fields
    del_key = fpw.build_check_entry_key("chk-14", {"date": "2026-11-13", "result": "9/15/2026: water/wastewater"})
    prop_manual = fpw.normalize_watch_property_record(
        {
            "id": "prop-1792765948557",
            "propertyName": "Park Place Methodist Church",
            "address": "3827 Broadway St",
            "hcadAccount": "0283120000009",
            "ownerOfRecord": "Park Place Methodist Church",
            "tier": "1",
            "tierConfirmed": True,
            "buildingHistory": "1949 sanctuary designed for Park Place congregation.",
            "historyFolderUrl": "https://drive.google.com/drive/folders/example123",
            "historyLinks": [{"label": "1950 Sanborn Map", "url": "https://example.org/sanborn.pdf"}],
            "photoUrl": "https://example.org/church.jpg",
            "deletedCheckKeys": [del_key],
            "updatedAt": "2026-10-30T01:59:30.712Z",
        }
    )
    prop_dup_plat = fpw.normalize_watch_property_record(
        {
            "id": "plat-2026-1302",
            "appNo": "2026-1302",
            "propertyName": "Reserves at Park Place",
            "address": "3827 BROADWAY ST",
            "hcadAccount": "0283120000009",
            "hcadOwner": "Park Place Methodist Church",
            "ownerOfRecord": "Heights Engineering, LLC",
            "developer": "Heights Engineering, LLC",
            "tier": "1",
            "tierConfirmed": True,
            "updatedAt": "2026-10-30T01:00:00.000Z",
        }
    )
    assert prop_dup_plat["ownerOfRecord"] == "Park Place Methodist Church"
    assert prop_dup_plat["developer"] == "Heights Engineering LLC"
    deduped = fpw.dedupe_watchlist_properties([prop_manual, prop_dup_plat])
    assert len(deduped) == 1
    assert deduped[0]["id"] == "prop-1792765948557"
    assert "plat-2026-1302" in deduped[0]["mergedDuplicateIds"]
    assert deduped[0]["buildingHistory"] == "1949 sanctuary designed for Park Place congregation."
    assert deduped[0]["historyFolderUrl"] == "https://drive.google.com/drive/folders/example123"
    assert deduped[0]["photoUrl"] == "https://example.org/church.jpg"
    assert del_key in deduped[0]["deletedCheckKeys"]

    # F4: 4-tier classification & archiving (Tier 3 active low-priority monitoring vs Tier 4 irrelevant/demolished)
    assert fpw.REMOVED_TIER4_TOMBSTONE == "Removed (Tier 4)"
    assert fpw.is_removed_watchlist_tombstone({"trackerStatus": "Removed (Tier 4)"}) is True
    assert fpw.is_archived_watchlist_status("Archived (Tier 3)") is True
    assert fpw.is_archived_watchlist_status("Archived (Tier 4)") is True
    assert fpw.is_archived_watchlist_status("Monitoring") is False

    active_t3_py = fpw.normalize_watch_property_record(
        {
            "id": "prop-t3-active",
            "propertyName": "Low Priority Storefront",
            "address": "4100 Telephone Rd",
            "tier": "3",
            "tierConfirmed": True,
            "trackerStatus": "Monitoring",
        }
    )
    assert active_t3_py["tier"] == "3"
    assert active_t3_py["trackerStatus"] == "Monitoring"
    assert fpw.is_archived_watchlist_status(active_t3_py) is False

    archived_t4_py = fpw.normalize_watch_property_record(
        {
            "id": "prop-t4-archived",
            "propertyName": "Demolished Strip Center",
            "address": "9200 Hempstead Rd",
            "tier": "4",
            "tierConfirmed": True,
            "trackerStatus": "Monitoring",
        }
    )
    assert archived_t4_py["tier"] == "4"
    assert archived_t4_py["trackerStatus"] == "Archived (Tier 4)"
    assert fpw.is_archived_watchlist_status(archived_t4_py) is True

    # Active confirmed Tier 3 plat-* Watchlist property remains active on Monitoring across build_property_watchlist
    wl_res = fpw.build_property_watchlist(
        plat_data={
            "cycleKey": "2026-11-12",
            "cycles": {
                "2026-11-12": {
                    "items": [
                        {
                            "app": "2026-3333",
                            "name": "Modest Storefront Replat",
                            "type": "C2R",
                            "section": "C. Public Hearings",
                            "hcad": "0333333333333",
                            "developer": "Bayou Builders LLC",
                            "atlas": {
                                "primaryAddress": "3333 TELEPHONE RD",
                                "earliestYearBuilt": 1948,
                                "lat": 29.71,
                                "lng": -95.32,
                            },
                        }
                    ],
                    "reviews": {
                        "2026-3333": {
                            "tier": "3",
                            "tierConfirmed": True,
                            "updated": "2026-11-13T19:00:00Z",
                            "why": "Keep on low-priority watchlist monitoring.",
                        }
                    },
                }
            },
        },
        idx={},
        cloud_sync={
            "watchProperties": {
                "plat-2026-3333": {
                    "id": "plat-2026-3333",
                    "appNo": "2026-3333",
                    "propertyName": "Modest Storefront Replat",
                    "address": "3333 Telephone Rd",
                    "hcadAccount": "0333333333333",
                    "tier": "3",
                    "tierConfirmed": True,
                    "trackerStatus": "Monitoring",
                    "buildingHistory": "1948 neighborhood commercial storefront.",
                    "updatedAt": "2026-11-13T18:30:00Z",
                }
            }
        },
        run_live_sweeps=False,
        sweep_timestamp_iso="2026-11-13T20:00:00Z",
    )
    matched_t3 = next(
        (p for p in wl_res["watchedProperties"] if p["id"] == "plat-2026-3333"),
        None,
    )
    assert matched_t3 is not None
    assert matched_t3["tier"] == "3"
    assert matched_t3["tierConfirmed"] is True
    assert matched_t3["trackerStatus"] == "Monitoring"
    assert fpw.is_archived_watchlist_status(matched_t3) is False


def test_polygon_geometry_summary_preserves_straight_corners_on_curved_arcs() -> None:
    """Verify ray-casting holes and RDP ring simplification preserving single-vertex straight lot corners."""
    import math

    outer = [
        [-95.3900, 29.7500],
        [-95.3880, 29.7500],
        [-95.3880, 29.7520],
        [-95.3900, 29.7520],
        [-95.3900, 29.7500],
    ]
    hole = [
        [-95.3894, 29.7506],
        [-95.3886, 29.7506],
        [-95.3886, 29.7514],
        [-95.3894, 29.7514],
        [-95.3894, 29.7506],
    ]
    assert fpw.point_in_polygon_rings(-95.3898, 29.7510, [outer, hole]) is True
    assert fpw.point_in_polygon_rings(-95.3890, 29.7510, [outer, hole]) is False

    # Construct a 100-vertex parcel with 3 single-vertex straight corners and a 96-vertex SE chamfer arc
    arc_pts: list[list[float]] = [
        [-95.3900, 29.7500],
        [-95.3900, 29.7520],  # NW corner (odd index 1 - must never be dropped)
        [-95.3880, 29.7520],  # NE corner
    ]
    for step_i in range(96):
        theta = (math.pi * 0.5) * (step_i / 95.0)
        arc_x = -95.3882 + 0.0002 * math.cos(theta)
        arc_y = 29.7502 - 0.0002 * math.sin(theta)
        arc_pts.append([round(arc_x, 6), round(arc_y, 6)])
    arc_pts.append([-95.3900, 29.7500])
    assert len(arc_pts) == 100

    geom_sum = fpw.compute_polygon_geometry_summary([arc_pts])
    assert geom_sum is not None
    assert geom_sum["acreage"] > 9.0
    assert [-95.3900, 29.7520] in geom_sum["polygon"][0]
    assert fpw.point_in_polygon_rings(-95.3898, 29.7518, geom_sum["polygon"]) is True
    assert fpw.point_in_polygon_rings(
        geom_sum["interiorPoint"][0], geom_sum["interiorPoint"][1], geom_sum["polygon"]
    )


def test_resolve_plattracker_spatial_matches_backfills_grid_and_vacant_hcad(
    monkeypatch, tmp_path: Path
) -> None:
    """Verify PlatTracker spatial intersections resolve standing structures and live HCAD vacant lots."""
    import math

    monkeypatch.setattr(fpw, "PLAT_CACHE_DIR", tmp_path / "plat_cache")
    outer = [
        [-95.3900, 29.7500],
        [-95.3880, 29.7500],
        [-95.3880, 29.7520],
        [-95.3900, 29.7520],
        [-95.3900, 29.7500],
    ]
    vac_ring = [
        [-95.4100, 29.7600],
        [-95.4090, 29.7600],
        [-95.4090, 29.7610],
        [-95.4100, 29.7610],
        [-95.4100, 29.7600],
    ]
    geom_sum = fpw.compute_polygon_geometry_summary([outer])
    vac_geom = fpw.compute_polygon_geometry_summary([vac_ring])
    assert geom_sum is not None and vac_geom is not None

    monkeypatch.setattr(
        fpw,
        "_fetch_json_safe",
        lambda url, timeout=12: {
            "features": [
                {
                    "attributes": {
                        "HCAD_NUM": "0410990000099",
                        "owner": "VACANT LAND HOLDINGS LLC",
                        "subdivision": "HYDE PARK MAIN",
                        "address": "1400 HYDE PARK BLVD",
                        "state_class": "C1",
                        "impr_val": 0,
                    }
                }
            ]
        },
    )

    gx = int(math.floor(-95.3890 / fpw.SPATIAL_GRID_DEG))
    gy = int(math.floor(29.7510 / fpw.SPATIAL_GRID_DEG))
    pt_map = {
        "2026-5001": {
            "app": "2026-5001",
            "polygon": geom_sum["polygon"],
            "bbox": geom_sum["bbox"],
            "interiorPoint": geom_sum["interiorPoint"],
        },
        "2026-5002": {
            "app": "2026-5002",
            "polygon": vac_geom["polygon"],
            "bbox": vac_geom["bbox"],
            "interiorPoint": vac_geom["interiorPoint"],
        },
    }
    mock_idx = {
        "spatial_grid": {
            (gx, gy): [
                {
                    "hcad": "0231000000001",
                    "address": "1210 MONTROSE BLVD",
                    "lng": -95.3890,
                    "lat": 29.7510,
                    "year_built": 1924,
                }
            ]
        },
        "overlay_polygons": {
            "super_neighborhoods": [
                {
                    "name": "Neartown - Montrose",
                    "bbox": (-95.42, 29.73, -95.37, 29.77),
                    "rings": [[[-95.42, 29.73], [-95.37, 29.73], [-95.37, 29.77], [-95.42, 29.77], [-95.42, 29.73]]],
                },
            ],
            "historic_districts": [
                {
                    "name": "Westmoreland Historic District",
                    "bbox": (-95.40, 29.74, -95.38, 29.76),
                    "rings": [[[-95.40, 29.74], [-95.38, 29.74], [-95.38, 29.76], [-95.40, 29.76], [-95.40, 29.74]]],
                },
            ],
            "platted_subdivisions": [],
            "council_districts": [
                {
                    "name": "C",
                    "bbox": (-95.45, 29.70, -95.35, 29.80),
                    "rings": [[[-95.45, 29.70], [-95.35, 29.70], [-95.35, 29.80], [-95.45, 29.80], [-95.45, 29.70]]],
                },
            ],
        },
    }
    spatial_hits = fpw.resolve_plattracker_spatial_matches(
        pt_map, {"2026-5001", "2026-5002"}, mock_idx, allow_live_hcad_fallback=True
    )
    assert spatial_hits["2026-5001"]["hcadIds"] == ["0231000000001"]
    assert spatial_hits["2026-5001"]["addresses"] == ["1210 MONTROSE BLVD"]
    assert spatial_hits["2026-5001"]["years"] == [1924]
    assert spatial_hits["2026-5001"]["superN"] == "NEARTOWN - MONTROSE"
    assert spatial_hits["2026-5001"]["hd"] == "Westmoreland Historic District"
    assert spatial_hits["2026-5001"]["council"] == "C"
    assert spatial_hits["2026-5002"]["hcadIds"] == ["0410990000099"]
    assert spatial_hits["2026-5002"]["confirmedVacant"] is True


def test_tdlr_detail_verification_prunes_false_substring_matches(
    monkeypatch, tmp_path: Path
) -> None:
    """Verify TDLR detail-page LocationAddress rejects substring collisions and prunes stale hits."""
    fake_data_dir = tmp_path / "data"
    fake_data_dir.mkdir(parents=True)
    (fake_data_dir / "active_permit_alerts.json").write_text(
        json.dumps({"alerts": []}), encoding="utf-8"
    )
    monkeypatch.setattr(fpw, "DATA_DIR", fake_data_dir)

    def mock_tdlr_fetch_bytes(url: str, timeout: int = 12, data: bytes | None = None, headers=None):
        if "tdlr.texas.gov/TABS/Search/SearchProjects" in url:
            return json.dumps(
                {
                    "data": [
                        {
                            "ProjectNumber": "TABS2026048000",
                            "ProjectName": "Bellaire Plaza Suite 200",
                            "County": "2101",
                            "ProjectCreatedOn": "2026-10-15",
                            "EstimatedCost": "300000",
                            "WorkType": "Renovation/Alteration",
                        },
                        {
                            "ProjectNumber": "TABS2026000800",
                            "ProjectName": "800 Bell Lobby Renovation",
                            "County": "2101",
                            "ProjectCreatedOn": "2020-03-01",
                            "EstimatedCost": "750000",
                            "WorkType": "Renovation/Alteration",
                        },
                    ]
                }
            ).encode("utf-8")
        if "TABS2026048000" in url:
            return (
                b"<html><body>Location Address: 4800 BELLAIRE BLVD Location County: HARRIS "
                b"Scope of Work: Dental office Current Status: Registered</body></html>"
            )
        if "TABS2026000800" in url:
            return (
                b"<html><body>Location Address: 800 BELL ST Location County: HARRIS "
                b"Scope of Work: Historic lobby Current Status: Completed</body></html>"
            )
        if "arcweb.hcad.org" in url or "311" in url or "mycity" in url.lower():
            return b'{"features": []}'
        return b"[]"

    monkeypatch.setattr(fpw, "fetch_bytes", mock_tdlr_fetch_bytes)

    bell_prop = fpw.normalize_watch_property_record(
        {
            "id": "prop-800-bell",
            "propertyName": "800 Bell Building",
            "address": "800 Bell St",
            "hcadAccount": "0010550000001",
            "tier": "1",
            "tierConfirmed": True,
            "checklist": [
                {
                    "id": "chk-10",
                    "activity": "Accessibility Registration (TDLR TABS)",
                    "status": "Flagged",
                    "checks": [
                        {
                            "date": "2026-10-15",
                            "discoveredAt": "2026-11-01",
                            "source": "auto-sweep",
                            "adverse": True,
                            "agencyRecordId": "tdlr-tabs:TABS2026048000",
                            "result": "[AUTO-SWEEP] TDLR TABS #TABS2026048000: Bellaire Plaza Suite 200",
                        }
                    ],
                }
            ],
        }
    )
    sweep_res = fpw.sweep_watched_property_agencies(
        prop=bell_prop,
        plat_data={"cycles": {"2026-11-12": {"items": []}}},
        idx={},
        sweep_date_iso="2026-11-20",
    )
    assert sweep_res["chk10VerifiedComplete"] is True
    chk10_hits = sweep_res["findingsByCheck"]["chk-10"]
    assert len(chk10_hits) == 1
    assert "TABS2026000800" in chk10_hits[0]["result"]

    fpw.merge_auto_sweep_findings_into_property(
        bell_prop, sweep_res, "2026-11-20T12:00:00Z"
    )
    chk10_after = next(r for r in bell_prop["checklist"] if r["id"] == "chk-10")
    assert all("TABS2026048000" not in c["result"] for c in chk10_after["checks"])
    valid_bell_hit = next(c for c in chk10_after["checks"] if "TABS2026000800" in c["result"])
    assert valid_bell_hit.get("historicalBaseline") is True
    assert valid_bell_hit.get("adverse") is False
    assert chk10_after["status"] == "In Progress"


def test_tdlr_detail_unparseable_html_suppresses_destructive_pruning(
    monkeypatch, tmp_path: Path
) -> None:
    """Verify HTTP 200 TDLR detail HTML lacking LocationAddress marks chk10VerifiedComplete False."""
    fake_data_dir = tmp_path / "data"
    fake_data_dir.mkdir(parents=True)
    (fake_data_dir / "active_permit_alerts.json").write_text(
        json.dumps({"alerts": []}), encoding="utf-8"
    )
    monkeypatch.setattr(fpw, "DATA_DIR", fake_data_dir)

    def mock_waf_tdlr_fetch(url: str, timeout: int = 12, data: bytes | None = None, headers=None):
        if "tdlr.texas.gov/TABS/Search/SearchProjects" in url:
            return json.dumps(
                {
                    "data": [
                        {
                            "ProjectNumber": "TABS2026000800",
                            "ProjectName": "800 Bell Lobby Renovation",
                            "County": "2101",
                            "ProjectCreatedOn": "2026-10-10",
                        }
                    ]
                }
            ).encode("utf-8")
        if "TABS2026000800" in url:
            return b"<html><body>Temporarily unavailable maintenance page</body></html>"
        if "arcweb.hcad.org" in url or "311" in url or "mycity" in url.lower():
            return b'{"features": []}'
        return b"[]"

    monkeypatch.setattr(fpw, "fetch_bytes", mock_waf_tdlr_fetch)

    prop = fpw.normalize_watch_property_record(
        {
            "id": "prop-800-bell",
            "propertyName": "800 Bell Building",
            "address": "800 Bell St",
            "hcadAccount": "0010550000001",
            "tier": "1",
            "tierConfirmed": True,
            "checklist": [
                {
                    "id": "chk-10",
                    "activity": "Accessibility Registration (TDLR TABS)",
                    "status": "Flagged",
                    "checks": [
                        {
                            "date": "2026-10-10",
                            "discoveredAt": "2026-11-01",
                            "source": "auto-sweep",
                            "adverse": True,
                            "agencyRecordId": "tdlr-tabs:TABS2026000800",
                            "result": "[AUTO-SWEEP] TDLR TABS #TABS2026000800: 800 Bell Lobby Renovation",
                        }
                    ],
                }
            ],
        }
    )
    sweep_res = fpw.sweep_watched_property_agencies(
        prop=prop,
        plat_data={"cycles": {"2026-11-12": {"items": []}}},
        idx={},
        sweep_date_iso="2026-11-20",
    )
    assert sweep_res["chk10VerifiedComplete"] is False
    fpw.merge_auto_sweep_findings_into_property(prop, sweep_res, "2026-11-20T12:00:00Z")
    chk10_after = next(r for r in prop["checklist"] if r["id"] == "chk-10")
    assert any("TABS2026000800" in c["result"] for c in chk10_after["checks"])


def test_boilerplate_seed_and_address_key_helpers() -> None:
    """Verify multi-line boilerplate preservation, bogus DPV seed rejection, and canonical address key parity."""
    assert fpw.is_boilerplate_plat_why(
        "Atlas matched HCAD parcel at 1200 Example St (earliest built 1924).\nVerify rear garage apartment."
    ) is False
    assert fpw.is_legacy_unconfirmed_plat_seed(
        {"id": "plat-DPV-2026-1520", "appNo": "DPV-2026-1520", "tierConfirmed": True}
    ) is True
    assert fpw.is_legacy_unconfirmed_plat_seed(
        {
            "id": "plat-DPV-26073533",
            "appNo": "DPV-26073533",
            "address": "801 McGowen St",
            "tierConfirmed": True,
            "updatedAt": "2026-11-10T12:00:00Z",
        }
    ) is False
    assert fpw.canonical_property_address_key("1303-1305 Sawyer St") == "1303|SAWYER"
    assert fpw.canonical_property_address_key("1226 West Pierce St") == "1226|W PIERCE"
    assert fpw.canonical_property_address_key("500 North St") == "500|NORTH ST"
    assert fpw.canonical_property_address_key("909 TEXAS AVE 308") == "909|TEXAS"


def test_link_cross_cycle_history_carries_confirmation_and_revokes_on_material_change() -> None:
    """Verify cross-cycle carry-forward keeps Pass-2 tier on material change and revokes carried confirmation on Run 2."""
    run1_cycles = fpw.link_cross_cycle_history(
        {
            "2026-10-29": {
                "items": [
                    {"app": "2026-6001", "name": "Test Walk Replat", "type": "C2R", "section": "B. Replats", "hcad": "0410000000099", "lots": "2", "developer": "Acme Builders LLC"},
                    {"app": "2026-6002", "name": "Corner Variance Replat", "type": "C2R", "section": "B. Replats", "hcad": "0410000000098", "lots": "2", "developer": "Beta Homes LLC"},
                ],
                "reviews": {
                    "2026-6001": {"tier": "3", "tierConfirmed": True, "why": "Reviewed, modern infill."},
                    "2026-6002": {"tier": "3", "tierConfirmed": True, "why": "Routine split."},
                },
            },
            "2026-11-12": {
                "items": [
                    {"app": "2026-6001", "name": "Test Walk Replat", "type": "C2R", "section": "B. Replats", "hcad": "0410000000099", "lots": "2", "developer": "Acme Builders, LLC"},
                    {"app": "2026-6002", "name": "Corner Variance Replat", "type": "C3N", "section": "D. Variances", "special": "Variance", "hearingDateIso": "2026-12-03", "hcad": "0410000000098", "lots": "5", "developer": "Gamma Urban Dev LLC"},
                ],
                "reviews": {
                    "2026-6001": {"tier": "2", "tierConfirmed": False, "autoEnriched": True, "why": "Atlas matched HCAD parcel at 100 Test Walk (earliest built 1955)."},
                    "2026-6002": {"tier": "2", "tierConfirmed": False, "autoEnriched": True, "why": "Atlas matched HCAD parcel at 200 Corner St (earliest built 1938)."},
                },
            },
        },
        ["2026-10-29", "2026-11-12"],
    )
    rev1 = run1_cycles["2026-11-12"]["reviews"]["2026-6001"]
    assert rev1["tier"] == "3"
    assert rev1["tierConfirmed"] is True
    assert rev1["carriedConfirmedFromCycle"] == "2026-10-29"

    rev2 = run1_cycles["2026-11-12"]["reviews"]["2026-6002"]
    assert rev2["tier"] == "2"
    assert rev2["tierConfirmed"] is False
    assert "variance" in rev2["reReviewReason"].lower()

    run1_cycles["2026-11-12"]["items"][0]["section"] = "D. Variances"
    run1_cycles["2026-11-12"]["items"][0]["special"] = "Variance"
    run1_cycles["2026-11-12"]["items"][0]["lots"] = "4"
    run2_cycles = fpw.link_cross_cycle_history(run1_cycles, ["2026-10-29", "2026-11-12"])
    rev1_after = run2_cycles["2026-11-12"]["reviews"]["2026-6001"]
    assert rev1_after["tierConfirmed"] is False
    assert "carriedConfirmedFromCycle" not in rev1_after
    assert rev1_after["tier"] == "2"
    assert "variance" in rev1_after["reReviewReason"].lower()

    rev1_after["tier"] = "3"
    rev1_after["tierConfirmed"] = True
    rev1_after["humanEditedFields"] = ["tier"]
    run3_cycles = fpw.link_cross_cycle_history(run2_cycles, ["2026-10-29", "2026-11-12"])
    assert "reReviewReason" not in run3_cycles["2026-11-12"]["reviews"]["2026-6001"]

    merged_overlay = fpw.merge_plat_review_overlay(
        {"tier": "1", "tierConfirmed": False, "autoEnriched": True},
        {
            "tier": "3",
            "autoSuggestedTier": "3",
            "tierConfirmed": True,
            "carriedConfirmedFromCycle": "2026-10-29",
            "carriedFields": ["tier", "why", "tierConfirmed"],
            "why": "Reviewed 1985 townhomes, no historic impact.",
        },
        {"app": "2026-6001"},
    )
    assert merged_overlay["autoSuggestedTier"] == "1"
    assert merged_overlay["tier"] == "3"
    assert merged_overlay["tierConfirmed"] is True


def test_reconcile_watchlist_tiers_across_multi_cycle_material_changes_and_terminal_statuses() -> None:
    """Verify 3+-cycle material-change divergence, Tier 1/2 escalations, manual unbaselined plats, and Lost/Saved skips."""
    reconcile_cycles = {
        "2026-10-15": {
            "items": [{"app": "2026-4101", "name": "Bayland Corner Replat", "type": "C2R", "section": "B. Replats", "hcad": "0410000000002", "lots": "2", "developer": "Original Owner LLC"}],
            "reviews": {"2026-4101": {"tier": "3", "tierConfirmed": True}},
        },
        "2026-10-29": {
            "items": [{"app": "2026-4101", "name": "Bayland Corner Replat", "type": "C3N", "section": "D. Variances", "special": "Variance", "hearingDateIso": "2026-12-03", "hcad": "0410000000002", "lots": "6", "developer": "New Townhome Group LLC"}],
            "reviews": {"2026-4101": {"tier": "2", "tierConfirmed": False, "autoEnriched": True}},
        },
        "2026-11-12": {
            "items": [{"app": "2026-4101", "name": "Bayland Corner Replat", "type": "C3N", "section": "D. Variances", "special": "Variance", "hearingDateIso": "2026-12-03", "hcad": "0410000000002", "lots": "6", "developer": "New Townhome Group LLC"}],
            "reviews": {"2026-4101": {"tier": "2", "tierConfirmed": False, "autoEnriched": True}},
        },
    }
    fpw._reconcile_watchlist_tiers_onto_cycles(
        reconcile_cycles,
        ["2026-10-15", "2026-10-29", "2026-11-12"],
        {
            "plat-2026-4101": {
                "id": "plat-2026-4101",
                "appNo": "2026-4101",
                "sourceCycleKey": "2026-10-15",
                "hcadAccount": "0410000000002",
                "tier": "3",
                "tierConfirmed": False,
                "trackerStatus": "Archived (Tier 3)",
                "archivedAt": "2026-10-15T18:00:00Z",
                "updatedAt": "2026-10-15T18:00:00Z",
                "humanEdited": True,
            }
        },
    )
    fpw.link_cross_cycle_history(reconcile_cycles, ["2026-10-15", "2026-10-29", "2026-11-12"])
    for c_key in ("2026-10-29", "2026-11-12"):
        assert reconcile_cycles[c_key]["reviews"]["2026-4101"]["tier"] == "2"
        assert reconcile_cycles[c_key]["reviews"]["2026-4101"]["tierConfirmed"] is False
        assert "variance" in reconcile_cycles[c_key]["reviews"]["2026-4101"]["reReviewReason"].lower()

    active_t2_cycles = {
        "2026-10-15": {
            "items": [{"app": "2026-4102", "name": "Landmark Adjacent Replat", "type": "C2R", "section": "B. Replats", "hcad": "0410000000009", "lots": "2"}],
            "reviews": {"2026-4102": {"tier": "2", "tierConfirmed": True, "why": "1938 bungalow."}},
        },
        "2026-10-29": {
            "items": [{"app": "2026-4102", "name": "Landmark Adjacent Replat", "type": "C3N", "section": "D. Variances", "special": "Variance", "hearingDateIso": "2026-12-03", "hcad": "0410000000009", "lots": "6"}],
            "reviews": {"2026-4102": {"tier": "1", "tierConfirmed": False, "autoEnriched": True}},
        },
        "2026-11-12": {
            "items": [{"app": "2026-4102", "name": "Landmark Adjacent Replat", "type": "C3N", "section": "D. Variances", "special": "Variance", "hearingDateIso": "2026-12-03", "hcad": "0410000000009", "lots": "6"}],
            "reviews": {"2026-4102": {"tier": "1", "tierConfirmed": False, "autoEnriched": True}},
        },
    }
    fpw._reconcile_watchlist_tiers_onto_cycles(
        active_t2_cycles,
        ["2026-10-15", "2026-10-29", "2026-11-12"],
        {
            "plat-2026-4102": {
                "id": "plat-2026-4102",
                "appNo": "2026-4102",
                "sourceCycleKey": "2026-10-15",
                "hcadAccount": "0410000000009",
                "tier": "2",
                "tierConfirmed": True,
                "trackerStatus": "Active / High Priority",
                "updatedAt": "2026-10-15T18:00:00Z",
                "humanEdited": True,
            }
        },
    )
    fpw.link_cross_cycle_history(active_t2_cycles, ["2026-10-15", "2026-10-29", "2026-11-12"])
    for c_key in ("2026-10-29", "2026-11-12"):
        assert active_t2_cycles[c_key]["reviews"]["2026-4102"]["tier"] == "1"
        assert active_t2_cycles[c_key]["reviews"]["2026-4102"]["tierConfirmed"] is False
        assert "variance" in active_t2_cycles[c_key]["reviews"]["2026-4102"]["reReviewReason"].lower()

    escalated_cycles = {
        "2026-10-29": {
            "items": [{"app": "2026-4103", "name": "Context Blockface Replat", "type": "C2R", "section": "B. Replats", "hcad": "0410000000019", "lots": "2"}],
            "reviews": {"2026-4103": {"tier": "1", "tierConfirmed": True, "why": "Threatens adjacent 1912 landmark blockface."}},
        },
        "2026-11-12": {
            "items": [{"app": "2026-4103", "name": "Context Blockface Replat", "type": "C2R", "section": "B. Replats", "hcad": "0410000000019", "lots": "6"}],
            "reviews": {"2026-4103": {"tier": "2", "tierConfirmed": False, "autoEnriched": True}},
        },
    }
    fpw._reconcile_watchlist_tiers_onto_cycles(
        escalated_cycles,
        ["2026-10-29", "2026-11-12"],
        {
            "plat-2026-4103": {
                "id": "plat-2026-4103",
                "appNo": "2026-4103",
                "sourceCycleKey": "2026-10-29",
                "hcadAccount": "0410000000019",
                "tier": "1",
                "tierConfirmed": True,
                "trackerStatus": "Active / High Priority",
                "updatedAt": "2026-10-29T18:00:00Z",
                "humanEdited": True,
            }
        },
    )
    fpw.link_cross_cycle_history(escalated_cycles, ["2026-10-29", "2026-11-12"])
    assert escalated_cycles["2026-11-12"]["reviews"]["2026-4103"]["tier"] == "1"
    assert escalated_cycles["2026-11-12"]["reviews"]["2026-4103"]["tierConfirmed"] is False
    assert "2 -> 6 lots" in escalated_cycles["2026-11-12"]["reviews"]["2026-4103"]["reReviewReason"]

    manual_wl_cycles = {
        "2026-11-12": {
            "items": [
                {"app": "2026-1950", "name": "500 Main Variance", "type": "C3N", "section": "D. Variances", "special": "Variance", "hcad": "0010990000001", "lots": "4"},
                {"app": "2026-1980", "name": "Post-Demo Replat", "type": "C2R", "section": "B. Replats", "hcad": "0410000000059", "lots": "2"},
            ],
            "reviews": {
                "2026-1950": {"tier": "1", "tierConfirmed": False, "autoEnriched": True},
                "2026-1980": {"tier": "3", "tierConfirmed": False, "autoEnriched": True, "updated": "2026-11-12T19:00:00Z"},
            },
        }
    }
    fpw._reconcile_watchlist_tiers_onto_cycles(
        manual_wl_cycles,
        ["2026-11-12"],
        {
            "prop-500-main": {
                "id": "prop-500-main",
                "appNo": "",
                "sourceCycleKey": "",
                "hcadAccount": "0010990000001",
                "tier": "2",
                "tierConfirmed": True,
                "trackerStatus": "Active / High Priority",
                "updatedAt": "2026-10-15T18:00:00Z",
                "humanEdited": True,
            },
            "prop-lost-demo": {
                "id": "prop-lost-demo",
                "appNo": "",
                "sourceCycleKey": "",
                "hcadAccount": "0410000000059",
                "tier": "1",
                "tierConfirmed": True,
                "trackerStatus": "Lost",
                "updatedAt": "2026-11-20T18:00:00Z",
                "humanEdited": True,
            },
        },
    )
    assert manual_wl_cycles["2026-11-12"]["reviews"]["2026-1950"]["tier"] == "1"
    assert manual_wl_cycles["2026-11-12"]["reviews"]["2026-1950"]["tierConfirmed"] is False
    assert manual_wl_cycles["2026-11-12"]["reviews"]["2026-1980"]["tier"] == "3"
    assert manual_wl_cycles["2026-11-12"]["reviews"]["2026-1980"]["tierConfirmed"] is False


def test_merge_auto_sweep_preserves_flagged_plat_seed_status() -> None:
    """Verify merge_auto_sweep_findings_into_property preserves Flagged status on rows with plat-seed/manual checks."""
    plat_seeded_prop = fpw.normalize_watch_property_record(
        {
            "id": "plat-2026-4103",
            "propertyName": "Context Blockface Replat",
            "address": "4103 Example St",
            "hcadAccount": "0410000000019",
            "tier": "1",
            "tierConfirmed": True,
            "checklist": [
                {
                    "id": "chk-09",
                    "activity": "Subdivision Plats",
                    "status": "Flagged",
                    "lastChecked": "2026-12-03",
                    "checks": [{"date": "2026-12-03", "source": "plat-seed", "result": "Plat filing seeded"}],
                }
            ],
        }
    )
    fpw.merge_auto_sweep_findings_into_property(
        plat_seeded_prop, {"findingsByCheck": {"chk-09": []}}, "2026-11-20T12:00:00Z"
    )
    chk09_after = next(r for r in plat_seeded_prop["checklist"] if r["id"] == "chk-09")
    assert chk09_after["status"] == "Flagged"


def test_historical_baseline_180_day_parity_between_watchlist_and_activity_log() -> None:
    """Verify a 128-day-old filing stays adverse across both Watchlist and Activity Log (180-day threshold)."""
    from atlas_pipeline import build_monitor_activity_log as bmal

    before_wl = {
        "watchedProperties": [
            {
                "id": "prop-parity",
                "propertyName": "Parity Test Building",
                "address": "500 Main St",
                "hcadAccount": "0010990000001",
                "tier": "1",
                "tierConfirmed": True,
                "checklist": [{"id": "chk-04", "activity": "Tax Permits", "status": "To Do", "checks": []}],
            }
        ]
    }
    after_prop = fpw.normalize_watch_property_record(before_wl["watchedProperties"][0])
    sweep_bundle = {
        "findingsByCheck": {
            "chk-04": [
                {
                    "date": "2026-07-15",  # 128 days before 2026-11-20 (<= 180d, > 90d)
                    "discoveredAt": "2026-11-20",
                    "source": "auto-sweep",
                    "automated": True,
                    "adverse": True,
                    "agencyRecordId": "comptroller:128d-hit",
                    "result": "[AUTO-SWEEP] Active Sales Tax Permit opened at 500 Main St",
                }
            ]
        }
    }
    fpw.merge_auto_sweep_findings_into_property(after_prop, sweep_bundle, "2026-11-20T12:00:00Z")
    chk04 = next(r for r in after_prop["checklist"] if r["id"] == "chk-04")
    assert chk04["status"] == "Flagged"
    assert chk04["checks"][0]["adverse"] is True
    assert chk04["checks"][0].get("historicalBaseline") is not True

    deltas = bmal._diff_property_watchlist(
        before_wl,
        {"watchedProperties": [after_prop], "lastSweepHealth": {"allOk": True, "failedAgencies": []}},
        now_iso="2026-11-20T12:05:00Z",
    )
    auto_ev = next(e for e in deltas if e["kind"] == "watchlist_auto_finding")
    assert auto_ev["adverse"] is True
    assert bool(auto_ev.get("historicalBaseline")) is False


def test_permit_watch_indexes_secondary_shared_street_addresses(tmp_path: Path) -> None:
    """Verify index_historic_address_shards appends secondary street addresses on <= 1976 HCAD accounts to shared by_addr buckets."""
    from atlas_pipeline import fetch_live_permits as flp

    shards_dir = tmp_path / "address_shards"
    shards_dir.mkdir()
    (shards_dir / "addr_CO.json").write_text(
        json.dumps({"CORNER WALK ST": [["100", -95.39, 29.75, 1925, "0410000000001", ""]]}),
        encoding="utf-8",
    )
    na = flp.normalize_address("100 Corner Walk St")
    by_hcad = {
        "0410000000001": {"id": "bld_1", "hcad_num": "0410000000001", "address": "102 Main St", "year_built": 1925},
        "0410000000002": {"id": "bld_2", "hcad_num": "0410000000002", "address": "100 Corner Walk St", "year_built": 1930},
    }
    by_addr: dict[str, list[dict]] = {na: [by_hcad["0410000000002"]]}
    flp.index_historic_address_shards(shards_dir, by_hcad, by_addr, max_year=1976)
    assert len(by_addr[na]) == 2
    assert {b["hcad_num"] for b in by_addr[na]} == {"0410000000001", "0410000000002"}


def test_watchlist_suppresses_ghost_escalation_and_anchors_backfilled_coh_plat_dates() -> None:
    """Verify ghost watchlist_status_escalation suppression and historical coh-plat backfill date anchoring."""
    from atlas_pipeline import build_monitor_activity_log as bmal

    before_wl = {
        "watchedProperties": [
            {
                "id": "prop-tower",
                "propertyName": "Midcentury Tower",
                "address": "800 Bell",
                "hcadAccount": "0020540000001",
                "checklist": [
                    {
                        "id": "chk-10",
                        "activity": "Accessibility Registration (TDLR TABS)",
                        "status": "To Do",
                        "checks": [
                            {
                                "date": "2019-05-01",
                                "discoveredAt": "2026-11-13",
                                "source": "auto-sweep",
                                "historicalBaseline": True,
                                "adverse": False,
                                "agencyRecordId": "tdlr-tabs:TABS2019007481",
                                "result": "[AUTO-SWEEP] TDLR #TABS2019007481",
                            }
                        ],
                    }
                ],
            },
            {
                "id": "prop-sanctuary",
                "propertyName": "Historic Sanctuary",
                "address": "3827 BROADWAY ST",
                "hcadAccount": "0283120000009",
                "checklist": [
                    {
                        "id": "chk-09",
                        "activity": "Replats & Variances",
                        "status": "In Progress",
                        "lastChecked": "2026-10-26",
                        "checks": [
                            {
                                "date": "2026-10-26",
                                "source": "manual",
                                "result": "Checked agenda status",
                            }
                        ],
                    }
                ],
            },
        ]
    }
    after_wl = deepcopy(before_wl)
    after_wl["watchedProperties"][0]["checklist"][0]["status"] = "Flagged"
    after_wl["lastSweepHealth"] = {"allOk": True, "failedAgencies": []}

    fpw.merge_auto_sweep_findings_into_property(
        after_wl["watchedProperties"][1],
        {
            "findingsByCheck": {
                "chk-09": [
                    {
                        "date": "2026-09-17",
                        "source": "auto-sweep",
                        "adverse": True,
                        "agencyRecordId": "coh-plat:2026-09-17:2026-1302",
                        "result": "[AUTO-SWEEP] COH Planning Commission Agenda (2026-09-17) Item 2026-1302",
                    }
                ]
            }
        },
        "2026-11-21T12:00:00Z",
    )
    sanctuary_chk09 = after_wl["watchedProperties"][1]["checklist"][0]
    assert sanctuary_chk09["status"] == "In Progress"

    wl_evs = bmal._diff_property_watchlist(before_wl, after_wl, "2026-11-21T12:05:00Z")
    assert not any(e["kind"] == "watchlist_status_escalation" for e in wl_evs)
    plat_auto_ev = next(e for e in wl_evs if e["kind"] == "watchlist_auto_finding")
    assert plat_auto_ev["localDate"] == "2026-09-17"


def test_pre_agenda_gis_deferral_preserves_critical_alert_on_pdf_post_and_parcel_breakdown_hcads() -> None:
    """Verify early GIS no-PDF deferral, critical/adverse recovery when PDF posts, and parcelBreakdown HCAD extraction."""
    from atlas_pipeline import build_monitor_activity_log as bmal

    early_plat = {
        "cycles": {
            "2026-12-03": {
                "isEarlyGisCycle": True,
                "items": [
                    {
                        "app": "2026-1883",
                        "name": "Dennis Gardens",
                        "type": "C2R",
                        "section": "C. Consent",
                        "onMeetingAgenda": False,
                        "pdf": "",
                        "noticePdf": "",
                        "hcad": "0372370000003",
                        "atlas": {
                            "primaryAddress": "3210 DENNIS ST; 3216 DENNIS ST",
                            "earliestYearBuilt": 1930,
                            "hasActivePermit": True,
                            "parcelBreakdown": [
                                {"hcad": "0372370000003"},
                                {"hcad": "0372370000002"},
                            ],
                        },
                    },
                    {
                        "app": "2026-1874",
                        "name": "Reserve at Spring Branch",
                        "type": "C2R",
                        "section": "C. Consent",
                        "onMeetingAgenda": False,
                        "pdf": "https://edrc.houstontx.gov/2026-1874.pdf",
                        "noticePdf": "",
                        "hcad": "0651040000027",
                        "atlas": {
                            "primaryAddress": "1817 LAVERNE ST; 1839 LAVERNE ST",
                            "earliestYearBuilt": 1938,
                            "parcelBreakdown": [
                                {"hcad": "0651040000027"},
                                {"hcad": "0651040000025"},
                            ],
                        },
                    },
                ],
                "reviews": {},
            }
        }
    }
    plat_evs_early = bmal._diff_plat_agenda({}, early_plat, "2026-11-20T12:00:00Z")
    early_ids = {e["id"]: e for e in plat_evs_early}
    assert "agenda:cycle:2026-12-03" not in early_ids
    assert "agenda:item:2026-12-03:2026-1883:added" not in early_ids
    assert early_ids["agenda:item:2026-12-03:2026-1874:added"]["hcad"] == "0651040000027, 0651040000025"

    # Transition 1: Deferred item receives its Plat PDF while cycle is still early GIS -> emits critical/adverse added (no duplicate plat_pdf)
    pdf_posted_plat = deepcopy(early_plat)
    pdf_posted_plat["cycles"]["2026-12-03"]["items"][0]["pdf"] = "https://edrc.houstontx.gov/2026-1883.pdf"
    evs_on_pdf = bmal._diff_plat_agenda(early_plat, pdf_posted_plat, "2026-11-25T12:00:00Z")
    pdf_ids = {e["id"]: e for e in evs_on_pdf}
    grad_ev = pdf_ids["agenda:item:2026-12-03:2026-1883:added"]
    assert grad_ev["severity"] == "critical"
    assert grad_ev["adverse"] is True
    assert grad_ev["hcad"] == "0372370000003, 0372370000002"
    assert "agenda:item:2026-12-03:2026-1883:plat_pdf" not in pdf_ids

    # Transition 2: Official agenda outline posts -> emits agenda_cycle_added without re-emitting already graduated item
    posted_plat = deepcopy(pdf_posted_plat)
    posted_plat["cycles"]["2026-12-03"]["isEarlyGisCycle"] = False
    posted_plat["cycles"]["2026-12-03"]["items"][0]["onMeetingAgenda"] = True
    evs_on_outline = bmal._diff_plat_agenda(pdf_posted_plat, posted_plat, "2026-11-28T12:00:00Z")
    outline_ids = {e["id"]: e for e in evs_on_outline}
    assert "agenda:cycle:2026-12-03" in outline_ids
    assert "agenda:item:2026-12-03:2026-1883:added" not in outline_ids


def test_restore_rotated_public_hearing_notices_guards_ph_shifts_and_graduated_apps() -> None:
    """Verify _restore_rotated_public_hearing_notices handles PH-* positional shifts and PH-* -> 2026-* graduation."""
    prev_cyc = {
        "cycleKey": "2026-10-29",
        "minutesPdfUrl": "https://houstontx.gov/minutes-oct29.pdf",
        "items": [
            {
                "app": "PH-001",
                "occurrenceKey": "2026-10-29::PH-001",
                "name": "Montrose Residences",
                "type": "C3N",
                "section": "I. Public Hearings",
                "noticePdf": "https://houstontx.gov/notices/montrose_ph.pdf",
                "hearingDateIso": "2026-11-12",
                "noticeLocation": "1226 W Pierce St",
                "varianceSummary": "Courtyard setback",
                "atlas": {},
            },
            {
                "app": "PH-002",
                "occurrenceKey": "2026-10-29::PH-002",
                "name": "Aisla Villas",
                "type": "C3N",
                "section": "I. Public Hearings",
                "noticePdf": "https://houstontx.gov/notices/aisla_ph.pdf",
                "hearingDateIso": "2026-11-12",
                "atlas": {},
            },
        ],
        "reviews": {
            "PH-002": {"tier": "2", "tierConfirmed": True, "why": "Watch brick bungalow"},
        },
    }
    cur_cyc = {
        "cycleKey": "2026-10-29",
        "items": [
            {
                "app": "PH-002",
                "occurrenceKey": "2026-10-29::PH-002",
                "name": "Unrelated Shifted Subdivision",
                "type": "C3N",
                "section": "III. Future Public Hearings",
                "noticePdf": "",
                "atlas": {},
            },
            {
                "app": "2026-1585",
                "occurrenceKey": "2026-10-29::2026-1585",
                "name": "Montrose Residences",
                "type": "C3N",
                "section": "I. Public Hearings",
                "noticePdf": "",
                "atlas": {},
            },
        ],
        "reviews": {},
    }
    fpw._restore_rotated_public_hearing_notices(cur_cyc, prev_cyc)
    assert cur_cyc["minutesPdfUrl"] == "https://houstontx.gov/minutes-oct29.pdf"
    by_name = {it["name"]: it for it in cur_cyc["items"]}
    # 1. Unrelated PH-002 must NOT inherit Aisla Villas' noticePdf
    assert by_name["Unrelated Shifted Subdivision"]["noticePdf"] == ""
    # 2. Montrose Residences graduated from PH-001 -> 2026-1585 inherits noticePdf & varianceSummary without duplicating PH-001
    assert by_name["Montrose Residences"]["app"] == "2026-1585"
    assert by_name["Montrose Residences"]["noticePdf"] == "https://houstontx.gov/notices/montrose_ph.pdf"
    assert by_name["Montrose Residences"]["varianceSummary"] == "Courtyard setback"
    assert sum(1 for it in cur_cyc["items"] if it["name"] == "Montrose Residences") == 1
    # 3. Aisla Villas is restored under a non-colliding PH-001 ID alongside its review overlay
    aisla = by_name["Aisla Villas"]
    assert aisla["app"] == "PH-001"
    assert aisla["occurrenceKey"] == "2026-10-29::PH-001"
    assert cur_cyc["reviews"]["PH-001"]["tier"] == "2"


def test_historical_spreadsheet_index_preserves_prior_cycle_pdf_when_later_cycle_posts() -> None:
    """Verify a later 2026-12-03 spreadsheet row does not overwrite 2026-10-15 history when building 2026-10-29."""
    by_app: dict[str, dict] = {}
    by_subdiv: dict[str, dict] = {}
    by_app_hist: dict[str, list[dict]] = {}
    by_subdiv_hist: dict[str, list[dict]] = {}
    hdr = {"A": "Plat Name", "B": "App No", "AE": "Plat Link"}
    oct15_rows = [
        hdr,
        {"A": "Andores Rest", "B": "2026-1647", "AE": "https://example.org/2026-1647.pdf"},
    ]
    dec03_rows = [
        hdr,
        {"A": "Andores Rest", "B": "2026-1736", "AE": "https://example.org/2026-1736_v2.pdf"},
    ]
    fpw._index_historical_spreadsheet_rows(
        "2026-10-15", oct15_rows, by_app, by_subdiv, by_app_hist, by_subdiv_hist
    )
    fpw._index_historical_spreadsheet_rows(
        "2026-12-03", dec03_rows, by_app, by_subdiv, by_app_hist, by_subdiv_hist
    )

    scraped_cyc = {
        "cycle_iso": "2026-10-29",
        "meeting_date": "October 29, 2026",
        "file_name": "Plat-Current-Agenda-Spreadsheet-10-29-2026.xlsx",
        "xlsx_url": "https://example.org/Plat-Current-Agenda-Spreadsheet-10-29-2026.xlsx",
        "outline_url": "https://example.org/102926.pdf",
        "raw_rows": [hdr],
        "dpv_items": [],
        "sec4_hearing_names": ["Andores Rest"],
        "sec4_hearing_date_iso": "2026-11-12",
        "sec3_hearing_names": [],
        "outline_items_by_name": {},
        "outline_items_by_app": {},
    }
    notices_bundle = {
        "all_notices": [
            {
                "ref": "2026-1736",
                "name": "Andores Rest",
                "noticePdf": "https://example.org/2026-1736_PH.pdf",
                "hearingDateIso": "2026-11-12",
                "isDpv": False,
            }
        ],
        "notices_by_ref": {},
        "notices_by_name": {},
        "historical_by_app": by_app,
        "historical_by_subdiv": by_subdiv,
        "historical_by_app_history": by_app_hist,
        "historical_by_subdiv_history": by_subdiv_hist,
        "plattracker_by_app": {},
        "plattracker_spatial": {},
    }
    empty_idx = {
        "hcad_map": {}, "curated_overrides": {}, "addr_exact": {}, "addr_nodir": {},
        "street_centroids": {}, "buildings_by_hcad": {}, "subdiv_index": {}, "snbr_index": {},
        "landmarks_by_hcad": {}, "good_brick_by_hcad": {}, "smls_by_subdiv": {}, "active_alerts_by_hcad": {},
    }
    cyc_out = fpw.build_single_cycle_dataset(empty_idx, scraped_cyc, notices_bundle)
    andores = next(it for it in cyc_out["items"] if it["name"] == "Andores Rest")
    assert andores["linkedAppNo"] == "2026-1647"
    assert andores["linkedSourceCycle"] == "2026-10-15"
    assert andores["pdf"] == "https://example.org/2026-1647.pdf"

    # Also verify _restore_rotated_public_hearing_notices carries forward pdf/linkedAppNo/linkedSourceCycle
    re_scraped = {
        "cycleKey": "2026-10-29",
        "items": [{"app": "2026-1736", "name": "Andores Rest", "pdf": "", "noticePdf": "", "atlas": {}}],
        "reviews": {},
    }
    fpw._restore_rotated_public_hearing_notices(re_scraped, cyc_out)
    restored = re_scraped["items"][0]
    assert restored["pdf"] == "https://example.org/2026-1647.pdf"
    assert restored["linkedAppNo"] == "2026-1647"
    assert restored["linkedSourceCycle"] == "2026-10-15"


def test_comptroller_dual_dates_hcad_pending_clerk_deed_and_inplace_refresh(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Verify sales tax first-sales date priority, HCAD roll vs pending Clerk deed wording, and in-place refresh."""
    # 1. Sales tax permit with earlier outlet_first_sales_date and later reissued outlet_permit_issue_date
    comp = fpw.normalize_comptroller_records(
        sales_rows=[
            {
                "taxpayer_number": "32099999999",
                "taxpayer_name": "EXAMPLE INDUSTRIAL LLC",
                "outlet_number": "2",
                "outlet_name": "EXAMPLE VALVE SERVICE",
                "outlet_address": "100 EXAMPLE ST",
                "outlet_city": "HOUSTON",
                "outlet_county_code": "101",
                "outlet_first_sales_date": "2016-09-01T00:00:00.000",
                "outlet_permit_issue_date": "2026-08-28T00:00:00.000",
            }
        ],
        franchise_rows=[
            {
                "taxpayer_number": "32099999999",
                "taxpayer_name": "EXAMPLE INDUSTRIAL LLC",
                "secretary_of_state_sos_or_coa_file_number": "0801234567",
                "sos_charter_date": "2014-09-23T00:00:00.000",
                "right_to_transact_business_code": "A",
                "taxpayer_city": "HOUSTON",
                "taxpayer_state": "TX",
            }
        ],
        prop_addresses=["100 Example St"],
        prop_entities=["Example Industrial LLC"],
        sweep_date_iso="2026-12-01",
    )
    sales_hit = next(f for f in comp if f["agencyRecordId"] == "comptroller-sales:32099999999:2")
    assert sales_hit["date"] == "2016-09-01"
    assert sales_hit["discoveredAt"] == "2026-12-01"
    assert "first sales 2016-09-01; permit issued/reissued 2026-08-28" in sales_hit["result"]
    fran_hit = next(f for f in comp if f["agencyRecordId"] == "comptroller-franchise:32099999999")
    assert fran_hit["date"] == "2014-09-23"
    assert fran_hit["discoveredAt"] == "2026-12-01"
    assert "registered 2014-09-23" in fran_hit["result"]

    # 2. HCAD owner shard with lagging roll owner, newer ::S: trustee notice, and newer ::D: deed transfer
    owners_dir = tmp_path / "owner_history"
    permits_dir = tmp_path / "permits"
    owners_dir.mkdir()
    permits_dir.mkdir()
    (owners_dir / "owners_999.json").write_text(
        json.dumps({"9990000000001": "2017-2026~20170426~R2017-100001~PRIOR OWNER A"}),
        encoding="utf-8",
    )
    (permits_dir / "permits_999.json").write_text(
        json.dumps(
            {
                "9990000000001": {
                    "d": (
                        "20260915:R2026-400000::S:TRUSTEE A:TRUSTEE B|"
                        "20260819:R2026-337784::D:PRIOR OWNER A:2026 EXAMPLE HOLDINGS LLC|"
                        "20170426:R2017-100001::D:OLDER SELLER:PRIOR OWNER A"
                    )
                }
            }
        ),
        encoding="utf-8",
    )
    monkeypatch.setattr(fpw, "DATA_DIR", tmp_path)
    monkeypatch.setattr(fpw, "_HCAD_OWNER_SHARD_CACHE", {})
    monkeypatch.setattr(fpw, "_HCAD_PERMIT_SHARD_CACHE", {})

    looked = fpw.lookup_hcad_owner_and_acquisition_dates(["9990000000001"])["9990000000001"]
    assert looked["rollOwner"] == "PRIOR OWNER A"
    assert looked["rollAcquiredDate"] == "2017-04-26"
    assert looked["clerkDeedDate"] == "2026-08-19"
    assert looked["clerkDeedRef"] == "RP-2026-337784"
    assert looked["clerkGrantee"] == "2026 EXAMPLE HOLDINGS LLC"

    hcad_hits = fpw.normalize_hcad_arcgis_records(
        [
            {
                "attributes": {
                    "HCAD_NUM": "9990000000001",
                    "owner": "PRIOR OWNER A",
                    "address": "200 EXAMPLE ST",
                    "state_class": "B2",
                    "impr_val": 75000,
                }
            }
        ],
        sweep_date_iso="2026-12-01",
    )
    assert len(hcad_hits) == 1
    assert hcad_hits[0]["date"] == "2026-08-19"
    assert "acquired 2017-04-26 per HCAD roll" in hcad_hits[0]["result"]
    assert "newer Clerk deed RP-2026-337784 on 2026-08-19 to 2026 EXAMPLE HOLDINGS LLC" in hcad_hits[0]["result"]
    assert "pending HCAD roll update" in hcad_hits[0]["result"]
    assert (
        fpw.extract_hcad_owner_from_checklist([{"id": "chk-05", "checks": [hcad_hits[0]]}])
        == "PRIOR OWNER A"
    )

    # 3. In-place refresh of existing chk-04 and chk-05 auto-sweep entries preserves discoveredAt with zero duplicates
    prop = {
        "id": "prop-example",
        "checklist": [
            {
                "id": "chk-04",
                "status": "In Progress",
                "checks": [
                    {
                        "date": "2026-08-28",
                        "discoveredAt": "2026-11-20",
                        "source": "auto-sweep",
                        "automated": True,
                        "agencyRecordId": "comptroller-sales:32099999999:2",
                        "result": "TX Comptroller Active Sales Tax Permit #32099999999: EXAMPLE INDUSTRIAL LLC at 100 EXAMPLE ST.",
                    }
                ],
            },
            {
                "id": "chk-05",
                "status": "In Progress",
                "checks": [
                    {
                        "date": "2026-08-19",
                        "discoveredAt": "2026-11-20",
                        "source": "auto-sweep",
                        "automated": True,
                        "agencyRecordId": hcad_hits[0]["agencyRecordId"],
                        "result": "HCAD Account 9990000000001 (200 EXAMPLE ST): Owner PRIOR OWNER A (acquired 2026-08-19), Class B2.",
                    }
                ],
            },
        ],
    }
    fpw.merge_auto_sweep_findings_into_property(
        prop,
        {"findingsByCheck": {"chk-04": [sales_hit], "chk-05": hcad_hits}},
        "2026-12-01T13:00:00Z",
    )
    chk04_checks = prop["checklist"][0]["checks"]
    assert len(chk04_checks) == 1
    assert chk04_checks[0]["date"] == "2016-09-01"
    assert chk04_checks[0]["discoveredAt"] == "2026-11-20"
    assert chk04_checks[0].get("historicalBaseline") is True
    assert "first sales 2016-09-01; permit issued/reissued 2026-08-28" in chk04_checks[0]["result"]
    chk05_checks = prop["checklist"][1]["checks"]
    assert len(chk05_checks) == 1
    assert chk05_checks[0]["discoveredAt"] == "2026-11-20"
    assert "RP-2026-337784" in chk05_checks[0]["result"]




def test_demolished_backup_override_merge_dshs_backoff_and_tdlr_timeouts(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Verify demolished backup override merging, multi-parcel recalculation, DSHS backoff, and TDLR timeouts."""
    from atlas_pipeline import fetch_live_permits as flp
    import datetime as dt
    import urllib.error

    # 1. Raw Approved_Edits demolished rows vs. unknown-year standing campus entries
    raw_dem = {
        "hcad_num": "0051290000009",
        "address": "1807 CROCKETT ST",
        "year_built": "0",
        "source_type": "Footprint Issue: Building demolished - lot currently vacant",
        "source_citation": "[DEMOLISHED / VACANT LOT - HIDE FOOTPRINT] Verified during review.",
    }
    assert fpw._is_demolished_or_vacant_override(raw_dem) is True
    assert (
        fpw._is_demolished_or_vacant_override(
            {
                "year_built": 0,
                "source_type": "University Campus GIS Inventory",
                "source_citation": "Standing campus building with unrecorded construction year.",
            }
        )
        is False
    )

    # 2. Merge workspace_cloud_backup.json without downgrading existing suppress_only entries
    backup_file = tmp_path / "workspace_cloud_backup.json"
    backup_file.write_text(
        json.dumps(
            {
                "approvedOverrides": {
                    "51290000009": raw_dem,
                    "231000000006": {
                        "hcad_num": "231000000006",
                        "address": "2501 CANAL ST",
                        "year_built": "0",
                        "source_type": "Footprint Issue: Building demolished - lot currently vacant",
                        "source_citation": "[DEMOLISHED / VACANT LOT - HIDE FOOTPRINT]",
                    },
                    "0142640000005": {
                        "hcad_num": "0142640000005",
                        "address": "4727 SHETLAND LN",
                        "year_built": "1955",
                        "source_type": "Landmark Survey",
                    },
                    "0011150000020#aux_1": {
                        "hcad_num": "0011150000020#aux_1",
                        "year_built": "1999",
                    },
                }
            }
        ),
        encoding="utf-8",
    )
    overrides: dict[str, dict] = {
        "0142640000005": {
            "hcad_num": "0142640000005",
            "suppress_only": True,
            "address": "4727 SHETLAND LN",
        }
    }
    merged_n = fpw._merge_workspace_backup_overrides(overrides, backup_path=backup_file)
    assert merged_n == 2
    assert overrides["0051290000009"]["suppress_only"] is True
    assert overrides["0051290000009"]["year_built"] == 0
    assert overrides["0231000000006"]["suppress_only"] is True
    assert overrides["0142640000005"]["suppress_only"] is True
    assert "0011150000020#aux_1" not in overrides

    # 3. Single-parcel demolished resolves to 0/vacant; multi-parcel keeps remaining standing year
    single_res = fpw.resolve_multi_parcel_building_tier(
        [{"hcad": "0051290000009", "year_built": 1930, "all_years": [1930]}],
        curated_overrides={"0051290000009": raw_dem},
    )
    assert single_res["oldestYearBuilt"] == 0
    assert single_res["parcels"][0]["isVacant"] is True
    assert single_res["parcels"][0]["usedCuratedOverride"] is True

    multi_res = fpw.resolve_multi_parcel_building_tier(
        [
            {"hcad": "0231000000006", "year_built": 1925, "all_years": [1925]},
            {"hcad": "0231000000007", "year_built": 1930, "all_years": [1930]},
        ],
        curated_overrides=overrides,
    )
    assert multi_res["oldestYearBuilt"] == 1930
    assert multi_res["allYearsBuilt"] == [1930]

    # 4. DSHS stepped retry backoff sleeps between failures and recovers or labels DNS failure
    import socket

    slept: list[float] = []
    monkeypatch.setattr(flp.time, "sleep", lambda s: slept.append(float(s)))

    def _dns_fail(*_a, **_kw):
        raise urllib.error.URLError(socket.gaierror(-2, "DNS lookup failed"))

    monkeypatch.setattr(
        flp.urllib.request,
        "build_opener",
        lambda *_a, **_kw: type("_DnsDead", (), {"addheaders": [], "open": staticmethod(_dns_fail)})(),
    )
    rows, failed, err = flp.fetch_dshs_houston_notifications(
        dt.date(2026, 11, 1),
        dt.date(2026, 12, 3),
        {},
        return_status=True,
        retry_delays=(5.0, 15.0, 30.0),
    )
    assert rows == []
    assert failed is True
    assert slept == [5.0, 15.0, 30.0]
    assert "after 4 attempts" in err
    assert "transient DNS failure:" in err

    # Empty HTTP 200 body retries across all attempts instead of breaking on attempt 1
    slept.clear()
    empty_calls = {"n": 0}

    class _EmptyResp:
        def read(self) -> bytes:
            return b"   "

    def _empty_build_opener(*_a, **_kw):
        empty_calls["n"] += 1
        return type("_EmptyOpener", (), {"addheaders": [], "open": staticmethod(lambda *_x, **_k: _EmptyResp())})()

    monkeypatch.setattr(flp.urllib.request, "build_opener", _empty_build_opener)
    rows_e, failed_e, err_e = flp.fetch_dshs_houston_notifications(
        dt.date(2026, 11, 1),
        dt.date(2026, 12, 3),
        {},
        return_status=True,
        retry_delays=(2.0, 4.0),
    )
    assert rows_e == []
    assert failed_e is True
    assert empty_calls["n"] == 3
    assert slept == [2.0, 4.0]
    assert "after 3 attempts" in err_e

    # Recovery on attempt 2
    slept.clear()
    opener_calls = {"n": 0}

    class _FakeResp:
        def read(self) -> bytes:
            return b"<html><body>No records found</body></html>"

    def _flaky_build_opener(*_a, **_kw):
        opener_calls["n"] += 1
        attempt_idx = opener_calls["n"]

        def _open(_url, **_okw):
            if attempt_idx == 1:
                raise urllib.error.URLError("[Errno -2] Name or service not known")
            return _FakeResp()

        return type("_FlakyOpener", (), {"addheaders": [], "open": staticmethod(_open)})()

    monkeypatch.setattr(flp.urllib.request, "build_opener", _flaky_build_opener)
    rows_ok, failed_ok, err_ok = flp.fetch_dshs_houston_notifications(
        dt.date(2026, 11, 1),
        dt.date(2026, 12, 3),
        {},
        return_status=True,
        retry_delays=(5.0, 15.0),
    )
    assert rows_ok == []
    assert failed_ok is False
    assert err_ok == ""
    assert slept == [5.0]

    # 5. TDLR timeout guard
    seen_timeouts: list[tuple[str, int]] = []

    def _fake_tdlr_fetch(url: str, timeout: int = 20, data=None, headers=None) -> bytes:
        seen_timeouts.append((url, timeout))
        if "SearchProjects" in url:
            return json.dumps(
                {"data": [{"ProjectNumber": "TABS2026000001", "LocationCounty": "Harris"}]}
            ).encode("utf-8")
        return b"Location Address: 100 MAIN ST Location County: Harris"

    monkeypatch.setattr(fpw, "fetch_bytes", _fake_tdlr_fetch)
    monkeypatch.setattr(fpw, "DATA_DIR", tmp_path)
    fpw.sweep_watched_property_agencies(
        prop={"id": "prop-tdlr-test", "address": "100 Main St"},
        plat_data={"cycles": {}, "cycleOrder": []},
        idx={},
        sweep_date_iso="2026-12-03",
    )
    search_tos = [to for u, to in seen_timeouts if "SearchProjects" in u]
    detail_tos = [to for u, to in seen_timeouts if "/TABS/Search/Project/" in u]
    assert search_tos and min(search_tos) >= 25
    assert detail_tos and min(detail_tos) >= 20


def test_phase0_binding_hd_factual_vacancy_preservation_and_carry_forward_waiting_state() -> None:
    """IT-4 & UT-1: Binding Historic District vacant lot (1807 Crockett St) preserves confirmedVacant=True
    and emits neutral vacant_binding_hd suggestion without auto-closing, matching JS 1:1."""
    assert "waitingState" in fpw.CARRY_FORWARD_REVIEW_FIELDS

    crockett_res = fpw.resolve_multi_parcel_building_tier(
        [
            {
                "hcad": "0180700000001",
                "year_built": 0,
                "all_years": [],
                "confirmedVacant": True,
                "designations": ["City historic district (High First Ward Historic District)"],
            }
        ],
        flags=["replat"],
        super_n="WASHINGTON AVENUE COALITION / MEMORIAL PARK",
    )
    assert crockett_res["confirmedVacant"] is True
    assert crockett_res["unscreenedSuggestion"]["suggestionKind"] == "vacant_binding_hd"
    assert crockett_res["suggestedTier"] != "4"

    winton_res = fpw.resolve_multi_parcel_building_tier(
        [
            {
                "hcad": "0665300000001",
                "year_built": 0,
                "all_years": [],
                "confirmedVacant": True,
                "designations": [],
            }
        ],
        flags=["replat"],
        super_n="SUNNYSIDE",
    )
    assert winton_res["confirmedVacant"] is True
    assert winton_res["unscreenedSuggestion"]["suggestionKind"] == "closed_vacant"


def test_tdlr_tabs_consecutive_timeout_circuit_breaker(monkeypatch) -> None:
    """Verify chk-10 TDLR TABS circuit breaker trips after 3 consecutive failures, stops redundant
    TDLR requests, keeps chk10VerifiedComplete=False, and allows the other 7 agencies to succeed."""
    tdlr_calls: list[str] = []

    def fake_fetch_bytes(
        url: str,
        timeout: int = 12,
        data: bytes | None = None,
        headers: dict[str, str] | None = None,
    ) -> bytes | None:
        if "tdlr.texas.gov" in url:
            tdlr_calls.append(url)
            return None
        if "arcweb.hcad.org" in url:
            return json.dumps({"features": []}).encode("utf-8")
        return b"[]"

    monkeypatch.setattr(fpw, "fetch_bytes", fake_fetch_bytes)

    circuit_state: dict[str, int] = {}
    props = [
        {"id": f"prop-cb-{i}", "address": f"{1000 + i * 10} Main St.", "hcadAccount": f"015230000000{i}"}
        for i in range(1, 7)
    ]
    results = [
        fpw.sweep_watched_property_agencies(
            prop=p,
            plat_data={"cycles": {}},
            idx={},
            sweep_date_iso="2026-12-18",
            circuit_state=circuit_state,
        )
        for p in props
    ]

    assert len(tdlr_calls) == 3, f"Expected TDLR circuit breaker to trip after 3 timeouts, saw {len(tdlr_calls)}"
    assert circuit_state["tdlr_consecutive_failures"] == 3
    for res in results:
        assert res["chk10VerifiedComplete"] is False
        assert res["agencyHealth"]["chk-10"]["ok"] is False
        assert res["agencyHealth"]["chk-05"]["ok"] is True
    assert "circuit breaker" in results[-1]["agencyHealth"]["chk-10"]["error"].lower()


