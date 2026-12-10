from __future__ import annotations

import http.server
import json
from pathlib import Path
import shutil
import subprocess
import sys
import threading
from typing import Any

import pytest

from atlas_pipeline import backup_workspace_state as bws
from atlas_pipeline import build_ai_companion as bac
from atlas_pipeline import fetch_live_permits as flp
from atlas_pipeline import fetch_plat_and_watchlist as fpw
from atlas_pipeline import migrate_phase1_monitoring as mpm
from atlas_pipeline import parcel_monitoring_model as pmm
from atlas_pipeline import public_bundle_gate as pbg
from atlas_pipeline import setup_admin_sheet as sas

REPO_ROOT = Path(__file__).resolve().parents[2]
VECTORS_PATH = REPO_ROOT / "tests" / "fixtures" / "phase1_monitoring_parity_vectors.json"


def test_ut1_ut2_ut3_tst1_shared_json_vectors_and_live_js_python_byte_parity() -> None:
    """UT-1, UT-2, UT-3 & TST-1: Verify 100% parity between Python and Node JS models on shared JSON vectors."""
    suite = json.loads(VECTORS_PATH.read_text(encoding="utf-8"))
    areas_by_id = suite["areasById"]

    py_results: dict[str, Any] = {
        "attention": {},
        "normalizedParcels": {},
        "chicagoDates": {},
        "historical": {},
        "campusLookups": [],
        "signalCases": {},
        "legacy": {},
    }

    for vec in suite["attentionVectors"]:
        att = pmm.compute_attention_level(
            vec["parcel"],
            as_of_date_cst=vec["asOfDateCst"],
            next_hearing_date_cst=vec["nextHearingDateCst"],
            areas_by_id=areas_by_id,
        )
        assert att == vec["expectedAttention"], f"Vector {vec['id']} failed in Python: {att}"
        expl = pmm.explain_attention_level(
            vec["parcel"],
            as_of_date_cst=vec["asOfDateCst"],
            next_hearing_date_cst=vec["nextHearingDateCst"],
            areas_by_id=areas_by_id,
        )
        assert "\u2014" not in expl and "\u2013" not in expl
        py_results["attention"][vec["id"]] = att
        py_results["normalizedParcels"][vec["id"]] = pmm.normalize_parcel_record(
            vec["parcel"],
            as_of_date_cst=vec["asOfDateCst"],
            areas_by_id=areas_by_id,
        )

    for dv in suite["chicagoDateVectors"]:
        ymd = pmm.to_chicago_calendar_date(dv["input"])
        assert ymd == dv["expectedChicagoYmd"]
        py_results["chicagoDates"][dv["input"]] = ymd

    for hv in suite["historicalBaselineVectors"]:
        is_hist = pmm.evaluate_historical_baseline_event(
            filing_date=hv["filingDate"],
            parcel_added_at=hv["parcelAddedAt"],
            as_of_date_cst=hv["asOfDateCst"],
        )
        assert is_hist is hv["expectedHistorical"]
        py_results["historical"][hv["id"]] = is_hist

    campus_idx = pmm.build_campus_parcel_index(suite["campusAndSignalVectors"]["parcels"])
    for lk in suite["campusAndSignalVectors"]["lookups"]:
        q = lk["query"]
        resolved = pmm.resolve_canonical_parcel_id(
            hcad_ids=q.get("hcadIds") or [],
            app_no=q.get("appNo") or "",
            address=q.get("address") or "",
            campus_index=campus_idx,
        )
        assert resolved == lk["expectedParcelId"]
        py_results["campusLookups"].append(resolved)

    for sc in suite["campusAndSignalVectors"]["signalCases"]:
        flags = pmm.detect_parcel_signal_flags(
            owner_of_record=sc["ownerOfRecord"],
            party_names=sc["partyNames"],
            land_use_class=sc["landUseClass"],
            event_kinds=sc["eventKinds"],
        )
        assert flags == sc["expectedFlags"]
        py_results["signalCases"][sc["id"]] = flags

    for lv in suite["legacyCompatibilityVectors"]:
        mig = pmm.migrate_legacy_tier_to_parcel_fields(
            lv["legacy"],
            is_watchlist=lv["isWatchlist"],
            atlas_known_high=lv["atlasKnownHigh"],
        )
        for field_k, expected_v in lv["expectedMigrated"].items():
            assert mig[field_k] == expected_v, f"{lv['id']}.{field_k}"
        derived = pmm.derive_legacy_tier_from_parcel(mig)
        assert derived == lv["expectedDerivedTier"]
        py_results["legacy"][lv["id"]] = {"migrated": mig, "derived": derived}

    # Execute Node subprocess against the identical JSON vector file and assert byte-for-byte equality
    node_script = """
import fs from 'node:fs';
import {
  buildCampusParcelIndex,
  computeAttentionLevel,
  deriveLegacyTierFromParcel,
  detectParcelSignalFlags,
  evaluateHistoricalBaselineEvent,
  migrateLegacyTierToParcelFields,
  normalizeParcelRecord,
  resolveCanonicalParcelId,
  toChicagoCalendarDate,
} from './app/js/parcelMonitoringModel.js';

const suite = JSON.parse(fs.readFileSync('./tests/fixtures/phase1_monitoring_parity_vectors.json', 'utf8'));
const out = {
  attention: {},
  normalizedParcels: {},
  chicagoDates: {},
  historical: {},
  campusLookups: [],
  signalCases: {},
  legacy: {},
};
for (const vec of suite.attentionVectors) {
  out.attention[vec.id] = computeAttentionLevel(vec.parcel, {
    asOfDateCst: vec.asOfDateCst,
    nextHearingDateCst: vec.nextHearingDateCst,
    areasById: suite.areasById,
  });
  out.normalizedParcels[vec.id] = normalizeParcelRecord(vec.parcel, {
    asOfDateCst: vec.asOfDateCst,
    areasById: suite.areasById,
  });
}
for (const dv of suite.chicagoDateVectors) {
  out.chicagoDates[dv.input] = toChicagoCalendarDate(dv.input);
}
for (const hv of suite.historicalBaselineVectors) {
  out.historical[hv.id] = evaluateHistoricalBaselineEvent({
    filingDate: hv.filingDate,
    parcelAddedAt: hv.parcelAddedAt,
    asOfDateCst: hv.asOfDateCst,
  });
}
const cIdx = buildCampusParcelIndex(suite.campusAndSignalVectors.parcels);
for (const lk of suite.campusAndSignalVectors.lookups) {
  out.campusLookups.push(resolveCanonicalParcelId(lk.query, cIdx));
}
for (const sc of suite.campusAndSignalVectors.signalCases) {
  out.signalCases[sc.id] = detectParcelSignalFlags(sc);
}
for (const lv of suite.legacyCompatibilityVectors) {
  const migrated = migrateLegacyTierToParcelFields(lv.legacy, {
    isWatchlist: lv.isWatchlist,
    atlasKnownHigh: lv.atlasKnownHigh,
  });
  out.legacy[lv.id] = { migrated, derived: deriveLegacyTierFromParcel(migrated) };
}
process.stdout.write(JSON.stringify(out));
"""
    proc = subprocess.run(
        ["node", "--input-type=module", "-e", node_script],
        cwd=str(REPO_ROOT),
        check=True,
        capture_output=True,
        text=True,
    )
    js_results = json.loads(proc.stdout)
    assert js_results == py_results


def test_ut3_migration_compiler_281_plat_reviews_and_97_watchlist_records_conservation() -> None:
    """UT-3 & TST-2: Verify lossless compilation across 281 Plat Reviews + 97 Watchlist records."""
    watch_map: dict[str, Any] = {}
    plat_map: dict[str, Any] = {}
    agenda_cycles: dict[str, Any] = {
        "2026-10-16": {"items": []},
        "2026-10-29": {"items": []},
        "2026-11-12": {"items": []},
    }

    # 1. Build 97 Watchlist records:
    #    - 1 Campus assemblage (3 member HCADs)
    #    - 1 Oversized >55 KB Watchlist dossier with phPastActions + dash character to scrub/compact
    #    - 5 Soft-delete tombstones (Removed (Tier 3) / Removed (Tier 4))
    #    - 4 Unconfirmed legacy machine plat seeds (excluded cleanly)
    #    - 86 Standard confirmed Tier 1/2 Watchlist dossiers
    watch_map["WATCH_PROP:prop-campus-assemblage"] = {
        "id": "prop-campus-assemblage",
        "propertyName": "Historic Parish Campus Block",
        "address": "1015 Holman St",
        "hcadAccount": "0152300000001; 0152300000002; 0152300000003",
        "secondaryAddresses": ["3401 Main St"],
        "tier": "1",
        "tierConfirmed": True,
        "trackerStatus": "Escalate",
        "yearBuilt": 1918,
        "designation": "City Landmark",
        "neighborhood": "Greater Third Ward",
        "notes": "Human Watchlist assessment on multi-parcel campus.",
        "phPastActions": "Preservation Staff briefed parish committee.",
        "updatedAt": "2026-11-01T12:00:00Z",
    }

    dash_char = chr(0x2014)
    watch_map["WATCH_PROP:prop-oversized-dossier"] = {
        "id": "prop-oversized-dossier",
        "propertyName": f"Magnolia Brewery Complex {dash_char} Annex",
        "address": "701 Franklin St",
        "hcadAccount": "0010010000001",
        "tier": "1",
        "tierConfirmed": True,
        "trackerStatus": "Active / High Priority",
        "yearBuilt": 1912,
        "photoDataUrl": "data:image/jpeg;base64," + ("Z" * 40000),
        "notes": "Confirmed 1912 brick industrial landmark.",
        "checklist": [
            {
                "id": "chk-14",
                "title": "Houston Sold Permits",
                "status": "Flagged",
                "checks": [
                    {
                        "date": "2026-11-10",
                        "agencyRecordId": f"p-{idx}",
                        "result": f"[AUTO-SWEEP] Sewer Disconnect #{idx} " + ("W" * 350),
                    }
                    for idx in range(160)
                ],
            }
        ],
        "updatedAt": "2026-11-10T15:00:00Z",
    }

    for t_idx in range(5):
        hid = f"0880000000{t_idx:03d}"
        watch_map[f"WATCH_PROP:prop-tombstone-{t_idx}"] = {
            "id": f"prop-tombstone-{t_idx}",
            "propertyName": f"Removed Site {t_idx}",
            "address": f"{100 + t_idx} Post Cutoff Rd",
            "hcadAccount": hid,
            "tier": "3" if t_idx < 3 else "4",
            "trackerStatus": "Removed (Tier 3)" if t_idx < 3 else "Removed (Tier 4)",
            "removedFromWatchlist": True,
            "yearBuilt": 1999,
            "updatedAt": "2026-11-05T10:00:00Z",
        }

    for s_idx in range(4):
        watch_map[f"WATCH_PROP:plat-DPV-2026-100{s_idx}"] = {
            "id": f"plat-DPV-2026-100{s_idx}",
            "sourcePlatApp": f"DPV-2026-100{s_idx}",
            "address": f"{200 + s_idx} Bogus Seed Ln",
            "tier": "2",
            "tierConfirmed": False,
        }

    for w_idx in range(86):
        hid = f"0550000000{w_idx:03d}"
        watch_map[f"WATCH_PROP:prop-watch-{w_idx:03d}"] = {
            "id": f"prop-watch-{w_idx:03d}",
            "propertyName": f"Monitored Historic Property {w_idx}",
            "address": f"{1000 + w_idx} Heights Blvd",
            "hcadAccount": hid,
            "tier": "1" if w_idx % 2 == 0 else "2",
            "tierConfirmed": True,
            "trackerStatus": "Monitor",
            "yearBuilt": 1925,
            "neighborhood": "Sunnyside" if w_idx < 10 else "Montrose",
            "notes": f"Confirmed human Watchlist note #{w_idx}.",
            "updatedAt": "2026-11-08T12:00:00Z",
        }

    assert len(watch_map) == 97

    # 2. Build 281 Plat Reviews:
    #    - 2 cross-cycle reviews on member HCAD 0152300000003 of CAMPUS:HISTORIC_PARISH_CAMPUS_BLOCK
    #    - 2 cross-cycle reviews on a single non-Watchlist parcel 0621100000014 (Tier 2 -> Tier 1 upgrade)
    #    - 1 boilerplate Tier 3 pre-screen on watched parcel 0550000000000 (Watchlist Tier 1 must win!)
    #    - 8 zero-HCAD ETJ/ROW unplatted items -> UNPARCELED:* keys
    #    - 6 unconfirmed machine seeds (3 bogus 4-digit DPV-2026-* + 3 unconfirmed retracted 2026-10-16)
    #    - 262 distinct human-reviewed single-parcel plat items
    plat_map["PLAT_REV:2026-10-29:2026-1501"] = {
        "cycleKey": "2026-10-29",
        "appNo": "2026-1501",
        "review": {
            "hcad": "0152300000003",
            "address": "3401 Main St",
            "tier": "2",
            "tierConfirmed": True,
            "why": "Cycle 1 annex lot replat note.",
            "updated": "2026-10-29T14:00:00Z",
        },
    }
    plat_map["PLAT_REV:2026-11-12:2026-1601"] = {
        "cycleKey": "2026-11-12",
        "appNo": "2026-1601",
        "review": {
            "hcad": "0152300000003",
            "address": "3401 Main St",
            "tier": "1",
            "tierConfirmed": True,
            "why": "Cycle 2 variance escalation on campus corner.",
            "updated": "2026-11-12T14:00:00Z",
        },
    }

    plat_map["PLAT_REV:2026-10-29:2026-1701"] = {
        "cycleKey": "2026-10-29",
        "appNo": "2026-1701",
        "review": {
            "hcad": "0621100000014",
            "address": "1127 Key St",
            "yearBuilt": 1925,
            "tier": "2",
            "tierConfirmed": True,
            "why": "Initial Norhill bungalow screening note.",
            "updated": "2026-10-29T15:00:00Z",
        },
    }
    plat_map["PLAT_REV:2026-11-12:2026-1801"] = {
        "cycleKey": "2026-11-12",
        "appNo": "2026-1801",
        "review": {
            "hcad": "0621100000014",
            "address": "1127 Key St",
            "yearBuilt": 1925,
            "tier": "1",
            "tierConfirmed": True,
            "why": "Follow-up public hearing variance note.",
            "updated": "2026-11-12T15:00:00Z",
        },
    }

    plat_map["PLAT_REV:2026-11-12:2026-1850"] = {
        "cycleKey": "2026-11-12",
        "appNo": "2026-1850",
        "review": {
            "hcad": "0550000000000",
            "address": "1000 Heights Blvd",
            "tier": "3",
            "tierConfirmed": True,
            "why": "Later cycle low-priority note that must not downgrade Watchlist Tier 1.",
            "updated": "2026-11-12T16:00:00Z",
        },
    }

    for z_idx in range(8):
        app_no = f"2026-90{z_idx:02d}"
        agenda_cycles["2026-11-12"]["items"].append(
            {
                "app": app_no,
                "name": f"FM 529 Rural Cemetery Reserve {z_idx}",
                "type": "C2",
                "inCity": False,
            }
        )
        plat_map[f"PLAT_REV:2026-11-12:{app_no}"] = {
            "cycleKey": "2026-11-12",
            "appNo": app_no,
            "review": {
                "hcad": "",
                "address": "",
                "tier": "2",
                "tierConfirmed": True,
                "why": f"ETJ rural reserve check #{z_idx}.",
                "updated": "2026-11-12T16:30:00Z",
            },
        }

    for b_idx in range(3):
        plat_map[f"PLAT_REV:2026-10-29:DPV-2026-200{b_idx}"] = {
            "cycleKey": "2026-10-29",
            "appNo": f"DPV-2026-200{b_idx}",
            "review": {"tier": "2", "tierConfirmed": False},
        }
    for r_idx in range(3):
        plat_map[f"PLAT_REV:2026-10-16:2026-300{r_idx}"] = {
            "cycleKey": "2026-10-16",
            "appNo": f"2026-300{r_idx}",
            "review": {"tier": "2", "tierConfirmed": False, "humanEdited": False},
        }

    for p_idx in range(262):
        app_no = f"2026-{4000 + p_idx}"
        hid = f"0330000000{p_idx:03d}"
        plat_map[f"PLAT_REV:2026-11-12:{app_no}"] = {
            "cycleKey": "2026-11-12",
            "appNo": app_no,
            "review": {
                "hcad": hid,
                "address": f"{3000 + p_idx} Westheimer Rd",
                "yearBuilt": 1930 if p_idx < 100 else 1998,
                "tier": "2" if p_idx < 100 else "4",
                "tierConfirmed": True,
                "why": (
                    f"Intact historic storefront #{p_idx}"
                    if p_idx < 100
                    else "Post-1976 strip center; irrelevant."
                ),
                "updated": "2026-11-12T17:00:00Z",
            },
        }

    assert len(plat_map) == 281

    bundle, report = mpm.compile_migration_bundle(
        legacy_plat_reviews=plat_map,
        legacy_watch_properties=watch_map,
        plat_agenda_doc={"cycles": agenda_cycles},
        as_of_date_cst="2026-11-23",
        now_iso="2026-11-23T12:00:00Z",
    )

    # Conservation assertions across all 281 Plat Reviews and 97 Watchlist records
    assert report["inputWatchPropertyCount"] == 97
    assert report["excludedWatchMachineSeedCount"] == 4
    assert report["migratedWatchTombstoneCount"] == 5
    assert report["migratedActiveOrArchivedWatchCount"] == 88
    assert report["inputPlatReviewCount"] == 281
    assert report["excludedPlatMachineSeedCount"] == 6
    assert report["migratedPlatReviewCount"] == 275
    assert report["syntheticUnparceledCount"] == 8
    assert report["campusAssemblageCount"] == 1
    assert report["outputStaffStrategyCount"] == 1

    parcels_by_id = {p["parcel_id"]: p for p in bundle["parcels"]}
    decisions_by_id = {d["parcel_id"]: d for d in bundle["decisions"]}
    dossiers_by_id = {w["watch_property_id"]: w for w in bundle["watchlistDossiers"]}

    # Member HCAD 0152300000003 rolled up into CAMPUS:HISTORIC_PARISH_CAMPUS_BLOCK without duplicate row
    assert "0152300000003" not in parcels_by_id
    campus_p = parcels_by_id["CAMPUS:HISTORIC_PARISH_CAMPUS_BLOCK"]
    assert campus_p["significance_level"] == "high"
    campus_dec = decisions_by_id["CAMPUS:HISTORIC_PARISH_CAMPUS_BLOCK"]
    assert "Human Watchlist assessment" in campus_dec["screening_notes"]
    assert "Cycle 1 annex lot replat note" in campus_dec["screening_notes"]
    assert "Cycle 2 variance escalation" in campus_dec["screening_notes"]

    # Multi-cycle Plat Review upgrade (Tier 2 -> Tier 1) on 0621100000014 preserves both notes
    key_p = parcels_by_id["0621100000014"]
    assert key_p["significance_level"] == "high"
    assert "Initial Norhill bungalow" in decisions_by_id["0621100000014"]["screening_notes"]
    assert "Follow-up public hearing variance" in decisions_by_id["0621100000014"]["screening_notes"]

    # Human Watchlist Tier 1 takes precedence over later cycle Tier 3 review on 0550000000000
    assert parcels_by_id["0550000000000"]["significance_level"] == "high"
    assert "Later cycle low-priority note" in decisions_by_id["0550000000000"]["screening_notes"]

    # Tombstones remain closed & suppressed
    tomb_p = parcels_by_id["0880000000000"]
    assert tomb_p["advocacy_status"] == "closed"
    assert tomb_p["outcome"] == "not_relevant"
    assert tomb_p["attention_level"] == "record"

    # Oversized >55 KB dossier compacted cleanly <= 48,000 chars as valid JSON with zero dashes
    compacted_str = dossiers_by_id["prop-oversized-dossier"]["dossier_json"]
    assert len(compacted_str) <= 48000
    assert "\u2014" not in compacted_str and "\u2013" not in compacted_str
    compacted_obj = json.loads(compacted_str)
    assert compacted_obj["photoDataUrl"] == ""
    assert compacted_obj["truncatedCheckCount"] > 0

    # Idempotency check: second compilation produces identical bundle & report
    bundle2, report2 = mpm.compile_migration_bundle(
        legacy_plat_reviews=plat_map,
        legacy_watch_properties=watch_map,
        plat_agenda_doc={"cycles": agenda_cycles},
        as_of_date_cst="2026-11-23",
        now_iso="2026-11-23T12:00:00Z",
    )
    assert bundle2 == bundle
    assert report2 == report

    # Also verify legacy CSV parser isolated in migrate_phase1_monitoring.py
    csv_sample = (
        'status,hcad_num,source_type,source_citation\n'
        'Approved,PLAT_REV:2026-11-12:2026-5555,PLAT_MONITOR_REVIEW,"{""tier"":""1"",""why"":""Saved from CSV""}"\n'
    )
    parsed_csv = mpm.parse_legacy_plat_sync_csv(csv_sample)
    assert "PLAT_REV:2026-11-12:2026-5555" in parsed_csv["platReviews"]


def test_ut4_priority_and_candidate_area_seeding_and_designated_parcel_protection() -> None:
    """UT-4: Verify deterministic 5 Priority Areas + Candidate Areas seeding and protection levels."""
    overlays = {
        "historic_districts": {
            "features": [
                {"properties": {"name": "Houston Heights Historic District East", "dev_period_end": 1930}}
            ]
        },
        "landmarks": {
            "features": [
                {
                    "properties": {
                        "hcad_num": "0152300000010",
                        "name": "Julia Ideson Building",
                        "is_protected": True,
                        "address": "500 McKinney St",
                        "year_built": 1926,
                    }
                }
            ]
        },
        "nrhp_properties": {
            "features": [
                {
                    "properties": {
                        "hcad_num": "0420090000055",
                        "name": "Eldorado Ballroom",
                        "address": "2310 Elgin St",
                        "year_built": 1939,
                    }
                }
            ]
        },
        "good_brick_awards": {
            "features": [
                {
                    "properties": {
                        "hcad_num": "0621100000014",
                        "name": "Key Street Bungalow",
                        "address": "1127 Key St",
                        "year_built": 1925,
                    }
                }
            ]
        },
        "red_book_1915": {
            "features": [
                {
                    "properties": {
                        "hcad_num": "0451110000012",
                        "name": "1915 Red Book Residence",
                        "address": "910 Lovett Blvd",
                        "year_built": 1910,
                    }
                }
            ]
        },
    }
    hpo_surveys = {
        "districts": [
            {
                "name": "Glenbrook Valley",
                "period_of_significance_start": 1953,
                "period_of_significance_end": 1962,
            }
        ]
    }
    areas = mpm.seed_priority_and_candidate_areas(
        overlays_data=overlays,
        hpo_surveys_data=hpo_surveys,
        updated_at="2026-11-23T00:00:00Z",
    )
    area_ids = {a["area_id"] for a in areas}
    for expected_priority in (
        "area:priority:sunnyside",
        "area:priority:acres_homes",
        "area:priority:fifth_ward",
        "area:priority:independence_heights",
        "area:priority:third_ward",
    ):
        assert expected_priority in area_ids

    known = mpm.collect_atlas_known_high_parcels(
        overlays_data=overlays,
        curated_overrides={
            "0770010000099": {
                "hcad_num": "0770010000099",
                "contributing": "City Landmark",
                "building_name": "Curated Landmark",
                "year_built": 1920,
            }
        },
    )
    assert "0152300000010" in known
    assert "0420090000055" in known
    assert "0621100000014" in known
    assert "0770010000099" in known
    assert pmm.classify_protection_level("Protected Landmark") == "binding"
    assert pmm.classify_protection_level("Houston Heights Historic District East") == "binding"
    assert pmm.classify_protection_level("City Landmark") == "limited"
    assert pmm.classify_protection_level("National Register") == "limited"
    assert pmm.classify_protection_level("Good Brick Award") == "none"


def test_ut5_public_bundle_gate_positive_and_negative_leak_assertions(tmp_path: Path) -> None:
    """UT-5: Verify public artifact sanitizers and PublicBundleGate catch all leak vectors."""
    # Live repository must pass with zero violations
    assert pbg.validate_public_bundle_zero_leaks(REPO_ROOT) == []

    # Construct a synthetic repo tree with planted leaks and prove validate_public_bundle_zero_leaks flags every one
    data_dir = tmp_path / "app" / "public" / "data"
    ai_dir = tmp_path / "app" / "public" / "ai-companion"
    bk_dir = tmp_path / "pipeline" / "backups"
    data_dir.mkdir(parents=True)
    ai_dir.mkdir(parents=True)
    bk_dir.mkdir(parents=True)

    dirty_plat = {
        "cycleKey": "2026-11-12",
        "reviews": {"2026-1001": {"tier": "1", "why": "SECRET_STAFF_REVIEW"}},
        "items": [
            {
                "app": "2026-1001",
                "name": "Test Subdiv",
                "atlas": {"suggestedTier": "1", "overrideTier": "1", "earliestYearBuilt": 1925},
                "_c": {"group": "check", "overriddenFromOut": True, "flags": ["pre1976", "dev"]},
            }
        ],
        "cycles": {},
    }
    (data_dir / "plat_agenda_monitor.json").write_text(json.dumps(dirty_plat), encoding="utf-8")
    (data_dir / "property_watchlist.json").write_text(
        json.dumps({"watchedProperties": [{"id": "prop-secret", "notes": "CONFIDENTIAL_DOSSIER"}]}),
        encoding="utf-8",
    )
    (data_dir / "monitor_activity_log.json").write_text(
        json.dumps(
            {
                "events": [{"id": "staff:1", "stream": "staff", "title": "Secret"}],
                "summary": {"byStream": {"watchlist": 2, "staff": 1, "agenda": 0, "permits": 0}},
            }
        ),
        encoding="utf-8",
    )
    (bk_dir / "workspace_cloud_backup.json").write_text(
        json.dumps({"platReviews": {"x": 1}, "watchProperties": {"y": 2}, "approvedOverrides": {}}),
        encoding="utf-8",
    )
    (tmp_path / "app" / "llms-full.txt").write_text(
        "## Active Investigative Property Watchlist\n| Secret Property |",
        encoding="utf-8",
    )

    violations = pbg.validate_public_bundle_zero_leaks(tmp_path)
    assert len(violations) >= 5

    # Now sanitize every artifact using Phase 1 sanitizers and prove violations drop to 0!
    clean_plat = pbg.sanitize_public_plat_agenda_dataset(dirty_plat)
    assert clean_plat["reviews"] == {}
    assert "overrideTier" not in clean_plat["items"][0]["atlas"]
    assert "dev" not in clean_plat["items"][0]["_c"]["flags"]
    (data_dir / "plat_agenda_monitor.json").write_text(json.dumps(clean_plat), encoding="utf-8")
    (data_dir / "property_watchlist.json").write_text(
        json.dumps(pbg.build_public_watchlist_telemetry_stub({"lastAutoSweepAt": "2026-11-23T12:00:00Z"})),
        encoding="utf-8",
    )
    (data_dir / "monitor_activity_log.json").write_text(
        json.dumps(
            pbg.sanitize_public_monitor_activity_log(
                json.loads((data_dir / "monitor_activity_log.json").read_text(encoding="utf-8"))
            )
        ),
        encoding="utf-8",
    )
    (bk_dir / "workspace_cloud_backup.json").write_text(
        json.dumps(bws.compile_workspace_backup_payload(approved_edits_csv="status,hcad_num\n")),
        encoding="utf-8",
    )
    (tmp_path / "app" / "llms-full.txt").write_text(
        "# Houston Building Atlas Public Reference\nPublic permit and agenda feeds only.\n",
        encoding="utf-8",
    )
    assert pbg.validate_public_bundle_zero_leaks(tmp_path) == []

    # Verify build_ai_companion.build_llms_full_txt_content omits private Watchlist dossiers even if passed dirty input
    llms_md = bac.build_llms_full_txt_content(
        base_url="https://davemorris-gcp.github.io/houston-building-atlas/",
        data_dir=REPO_ROOT / "app" / "public" / "data",
    )
    assert "CONFIDENTIAL_DOSSIER" not in llms_md
    assert "\u2014" not in llms_md and "\u2013" not in llms_md


def test_ut6_workbook_write_range_and_cell_compaction_guards() -> None:
    """UT-6 & SA-2: Verify assert_safe_workbook_write_ranges blocks B6 passkey and Pending_Submissions!S:V."""
    # Safe split-range writes (A:R and W) pass
    sas.assert_safe_workbook_write_ranges(
        [
            {"range": "Pending_Submissions!A2:R2", "values": [["Approved"]]},
            {"range": "Pending_Submissions!W2", "values": [[""]]},
            {"range": "Parcels!A1:AF10", "values": [[]]},
        ]
    )

    # Overlapping Pending_Submissions!S:V ARRAYFORMULA columns must raise ValueError
    with pytest.raises(ValueError, match="Pending_Submissions"):
        sas.assert_safe_workbook_write_ranges(
            [{"range": "Pending_Submissions!A2:W2", "values": [["bad contiguous write"]]}]
        )

    with pytest.raises(ValueError, match="Pending_Submissions"):
        sas.assert_safe_workbook_write_ranges(
            [{"range": "Pending_Submissions!S2:V2", "values": [["formula clobber"]]}]
        )

    # Overwriting live Instructions_&_Apps_Script!B6 passkey without allow_baseline_b6 must raise ValueError
    with pytest.raises(ValueError, match="B6"):
        sas.assert_safe_workbook_write_ranges(
            [{"range": "Instructions_&_Apps_Script!A1:D10", "values": [["clobbers B6"]]}]
        )


def test_it3_daily_sweep_pipeline_end_to_end_with_watched_entities_and_stdlib_runner(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """IT-3: Verify daily sweep pipeline against mocked Apps Script endpoints & stdlib-only Python."""
    received_rpc_calls: list[dict[str, Any]] = []

    class MockAppsScriptHandler(http.server.BaseHTTPRequestHandler):
        def log_message(self, _fmt: str, *_args: object) -> None:
            return

        def do_GET(self) -> None:
            csv_body = (
                "status,hcad_num,address,year_built,original_hcad_year,historic_district,"
                "contributing,source_type,source_citation,source_url,building_name,alt_names,"
                "bld_style,architect,geometry_geojson\n"
                "Approved,0621100000014,1127 KEY ST,1925,1930,Norhill,Contributing,"
                "Houston City Directory,1925 Directory,,Key Bungalow,,,Builder,\n"
            )
            self.send_response(200)
            self.send_header("Content-Type", "text/csv; charset=utf-8")
            self.end_headers()
            self.wfile.write(csv_body.encode("utf-8"))

        def do_POST(self) -> None:
            length = int(self.headers.get("Content-Length", "0"))
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
            received_rpc_calls.append(payload)
            if payload.get("pipeline_token") != "it3-secret-pipeline-token":
                resp = {"ok": False, "authorized": False, "error": "Invalid pipeline token"}
            elif payload.get("action") == "pipeline_pull_monitoring":
                resp = {
                    "ok": True,
                    "authorized": True,
                    "role": "pipeline",
                    "parcels": [
                        {
                            "parcel_id": "0420090000001",
                            "hcad_num": "0420090000001",
                            "primary_address": "2802 Wheeler Ave",
                            "year_built": 1928,
                            "review_status": "assessed",
                            "significance_level": "high",
                            "advocacy_status": "active_advocacy",
                            "threat_stage": 3,
                            "added_at": "2026-10-15T00:00:00Z",
                        }
                    ],
                    "decisions": [
                        {
                            "decision_id": "DEC:0420090000001",
                            "parcel_id": "0420090000001",
                            "hcad_num": "0420090000001",
                            "latest_cycle_key": "2026-11-12",
                            "latest_app_no": "2026-1001",
                            "review_status": "assessed",
                            "significance_level": "high",
                            "screening_notes": "PRIVATE_HUMAN_SCREENING_NOTE",
                            "decided_at": "2026-11-12T14:00:00Z",
                        }
                    ],
                    "watchlistDossiers": [
                        {
                            "watch_property_id": "prop-wheeler",
                            "parcel_id": "0420090000001",
                            "dossier_json": json.dumps(
                                {
                                    "id": "prop-wheeler",
                                    "parcelId": "0420090000001",
                                    "propertyName": "Wheeler Duplex",
                                    "address": "2802 Wheeler Ave",
                                    "hcadAccount": "0420090000001",
                                    "tier": "1",
                                    "tierConfirmed": True,
                                    "ownerOfRecord": "WHEELER TRUST",
                                    "developer": "Bayou Teardown Builders LLC",
                                    "keyDates": {"monitoringStarted": "2026-10-15"},
                                    "notes": "PRIVATE_WATCHLIST_DOSSIER_NOTE",
                                    "checklist": [
                                        {
                                            "id": "chk-10",
                                            "title": "TDLR TABS",
                                            "status": "To Do",
                                            "checks": [
                                                {
                                                    "date": "2026-01-10",
                                                    "agencyRecordId": "tabs-old-1",
                                                    "result": "[AUTO-SWEEP] TDLR TABS old remodel",
                                                }
                                            ],
                                        },
                                        {
                                            "id": "chk-14",
                                            "title": "Houston Sold Permits",
                                            "status": "Flagged",
                                            "checks": [
                                                {
                                                    "date": "2026-11-20",
                                                    "discoveredAt": "2026-11-23T12:00:00Z",
                                                    "agencyRecordId": "coh-new-1",
                                                    "result": "[AUTO-SWEEP] Sewer Disconnect #26099111",
                                                }
                                            ],
                                        },
                                    ],
                                }
                            ),
                        }
                    ],
                    "watchedEntitiesForMatching": [
                        {
                            "entity_id": "ENT:1",
                            "entity_name": "Bayou Teardown Builders LLC",
                            "normalized_key": "BAYOU TEARDOWN BUILDERS",
                            "entity_role": "developer",
                            "active": "true",
                        },
                        {
                            "entity_id": "ENT:2",
                            "entity_name": "Inactive Legacy Firm LLC",
                            "normalized_key": "INACTIVE LEGACY FIRM",
                            "entity_role": "developer",
                            "active": "false",
                        },
                    ],
                }
            elif payload.get("action") == "pipeline_push_sweep_results":
                resp = {"ok": True, "authorized": True, "actorType": "pipeline"}
            elif payload.get("action") == "pipeline_create_drive_backup":
                resp = {
                    "ok": True,
                    "target": "drive_folder",
                    "fileName": "atlas_monitoring_backup_2026-11-23.json",
                    "prunedCount": 0,
                }
            else:
                resp = {"ok": False, "error": f"Unexpected action: {payload.get('action')}"}

            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps(resp).encode("utf-8"))

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), MockAppsScriptHandler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    mock_url = f"http://127.0.0.1:{port}/exec"

    try:
        monkeypatch.setenv("ATLAS_PIPELINE_SYNC_TOKEN", "it3-secret-pipeline-token")
        monkeypatch.setattr(fpw, "SHEET_WEBHOOK_URL", mock_url)
        monkeypatch.setattr(bws, "SHEET_WEBHOOK_URL", mock_url)
        monkeypatch.setattr(bws, "SHEET_PUBLISHED_CSV_URL", f"{mock_url}?gid=1876369840")

        # 1. Demolished catalog in fetch_live_permits works cleanly when public property_watchlist.json has watchedProperties: []
        stub_wl_obj = pbg.build_public_watchlist_telemetry_stub({"lastAutoSweepAt": "2026-11-23T12:00:00Z"})
        demo_cat = flp.build_general_demolished_catalog(
            overrides_raw={
                "0990010000001": {
                    "hcad_num": "0990010000001",
                    "address": "500 VACANT ST",
                    "year_built": 0,
                    "suppress_only": True,
                },
                "0621100000014": {
                    "hcad_num": "0621100000014",
                    "address": "1127 KEY ST",
                    "year_built": 1925,
                    "suppress_only": False,
                },
            },
            overlays_raw={
                "lost_houston": {
                    "features": [
                        {
                            "properties": {
                                "id": "lost_kirby_mansion_1894",
                                "hcad_num": "0152300000001",
                                "name": "John Henry Kirby Mansion",
                                "year_demolished": 2026,
                            }
                        }
                    ]
                }
            },
            watchlist_raw=stub_wl_obj,
        )
        assert "0990010000001" in demo_cat
        assert "0152300000001" in demo_cat
        assert "0621100000014" not in demo_cat, "Standing historic overrides must stay visible"

        # 2. Pull monitoring state via pipeline_token + match Watched_People_And_Firms + push sweep results
        pulled = fpw.pull_cloud_sheet_sync_rows()
        assert ("2026-11-12", "2026-1001") in pulled["platReviews"]
        assert "prop-wheeler" in pulled["watchProperties"]
        assert len(pulled["watchedEntities"]) == 2

        sample_plat_dataset = {
            "cycleKey": "2026-11-12",
            "reviews": {"2026-1001": pulled["platReviews"][("2026-11-12", "2026-1001")]},
            "items": [
                {
                    "app": "2026-2222",
                    "name": "Montrose Townhomes Replat",
                    "type": "C3N",
                    "hcad": "0451110000099",
                    "developer": "Bayou Teardown Builders, L.L.C.",
                    "applicant": "Acme Platting",
                    "landUse": "Single-Family Residential",
                    "atlas": {"primaryAddress": "1410 Westheimer Rd", "owner": "JONES ESTATE"},
                    "_c": {"group": "check", "flags": ["pre1976"]},
                },
                {
                    "app": "2026-3333",
                    "name": "Inactive Entity Plat",
                    "type": "C2",
                    "hcad": "0451110000100",
                    "developer": "Inactive Legacy Firm LLC",
                    "applicant": "Acme Platting",
                    "atlas": {"primaryAddress": "1500 Westheimer Rd", "owner": "INACTIVE LEGACY FIRM LLC"},
                    "_c": {"group": "check", "flags": []},
                },
            ],
            "cycles": {},
        }
        watchlist_for_push = {
            "lastAutoSweepAt": "2026-11-23T12:05:00Z",
            "watchedProperties": list(pulled["watchProperties"].values()),
        }
        push_resp = fpw.push_sweep_results_to_workspace(
            watchlist_for_push,
            plat_dataset=sample_plat_dataset,
            watched_entities=pulled["watchedEntities"],
        )
        assert push_resp["ok"] is True

        pushed_call = next(c for c in received_rpc_calls if c.get("action") == "pipeline_push_sweep_results")
        pushed_parcels = {p["parcel_id"]: p for p in pushed_call["parcels"]}
        pushed_events = {e["event_id"]: e for e in pushed_call["events"]}

        # Active Watched_People_And_Firms matched on both Wheeler Watchlist property and plat 2026-2222, NOT on inactive entity 2026-3333!
        assert "watched_entity_match" in pushed_parcels["0420090000001"]["signal_flags"]
        assert "watched_entity_match" in pushed_parcels["0451110000099"]["signal_flags"]
        assert "0451110000100" not in pushed_parcels

        # >180d / pre-added_at TDLR event marked is_historical_baseline=True; recent Nov 20 Sewer Disconnect is active Stage 4!
        old_ev = pushed_events["EVT:chk-10:tabs-old-1:0420090000001"]
        new_ev = pushed_events["EVT:chk-14:coh-new-1:0420090000001"]
        assert old_ev["is_historical_baseline"] is True
        assert new_ev["is_historical_baseline"] is False
        assert pushed_parcels["0420090000001"]["threat_stage"] == 4

        # 3. Write sanitized public files + run stdlib-only (-S) build_monitor_activity_log.py + backup_workspace_state.py + public_bundle_gate.py
        sim_repo = tmp_path / "sim_repo"
        sim_data = sim_repo / "app" / "public" / "data"
        sim_bk = sim_repo / "pipeline" / "backups"
        sim_data.mkdir(parents=True)
        sim_bk.mkdir(parents=True)
        for fname in ("active_permit_alerts.json", "hahc_coa_tracker.json"):
            shutil.copy2(REPO_ROOT / "app" / "public" / "data" / fname, sim_data / fname)

        (sim_data / "plat_agenda_monitor.json").write_text(
            json.dumps(pbg.sanitize_public_plat_agenda_dataset(sample_plat_dataset)),
            encoding="utf-8",
        )
        (sim_data / "property_watchlist.json").write_text(
            json.dumps(pbg.build_public_watchlist_telemetry_stub(watchlist_for_push)),
            encoding="utf-8",
        )

        before_dir = tmp_path / "before_snap"
        subprocess.run(
            [
                sys.executable,
                "-S",
                str(REPO_ROOT / "pipeline" / "atlas_pipeline" / "build_monitor_activity_log.py"),
                "--save-before",
                str(before_dir),
                "--data-dir",
                str(sim_data),
            ],
            check=True,
            cwd=str(REPO_ROOT),
        )
        subprocess.run(
            [
                sys.executable,
                "-S",
                str(REPO_ROOT / "pipeline" / "atlas_pipeline" / "build_monitor_activity_log.py"),
                "--update-log",
                "--before-dir",
                str(before_dir),
                "--data-dir",
                str(sim_data),
                "--log-path",
                str(sim_data / "monitor_activity_log.json"),
                "--now-iso",
                "2026-11-23T12:10:00Z",
            ],
            check=True,
            cwd=str(REPO_ROOT),
        )

        backup_out = sim_bk / "workspace_cloud_backup.json"
        bws.run_live_backup(output_path=backup_out)
        assert any(c.get("action") == "pipeline_create_drive_backup" for c in received_rpc_calls)

        # Verify public bundle zero-leak gate passes with 0 violations and zero private strings anywhere in sim_repo!
        assert pbg.validate_public_bundle_zero_leaks(sim_repo) == []
        for fpath in [*sim_data.glob("*.json"), backup_out]:
            txt = fpath.read_text(encoding="utf-8")
            assert "PRIVATE_HUMAN_SCREENING_NOTE" not in txt
            assert "PRIVATE_WATCHLIST_DOSSIER_NOTE" not in txt
            assert "Bayou Teardown Builders" not in backup_out.read_text(encoding="utf-8")
    finally:
        server.shutdown()
        server.server_close()


def test_concurrent_merge_parity_campus_canonicalization_and_reopened_stage_reset() -> None:
    """Verify Python merge_parcel_and_decision_concurrent parity, case-insensitive CAMPUS IDs, and reopened stage reset."""
    pipe_res = pmm.merge_parcel_and_decision_concurrent(
        existing_parcel={},
        existing_decision={},
        patch={"significance_level": "high", "threat_stage": 4},
        actor_role="pipeline",
        now_iso="2026-11-23T12:00:00Z",
    )
    assert pipe_res["ok"] is True
    assert pipe_res["parcel"]["significance_level"] == ""
    assert pipe_res["parcel"]["threat_stage"] == 4
    assert pipe_res["decision"] == {}

    staff_res = pmm.merge_parcel_and_decision_concurrent(
        existing_parcel=None,
        existing_decision=None,
        patch={
            "parcel_id": "0420090000001",
            "review_status": "assessed",
            "significance_level": "high",
            "story_check_json": [{"step": "year_source", "checked": True}],
        },
        actor_role="staff",
        actor_label="Preservation Staff",
        now_iso="2026-11-23T12:05:00Z",
    )
    assert staff_res["ok"] is True
    assert staff_res["parcel"]["significance_level"] == "high"
    assert json.loads(staff_res["decision"]["story_check_json"])[0]["step"] == "year_source"

    screener_denied = pmm.merge_parcel_and_decision_concurrent(
        existing_parcel=staff_res["parcel"],
        existing_decision=staff_res["decision"],
        patch={"significance_level": "not_significant"},
        actor_role="screener",
    )
    assert screener_denied["ok"] is False
    assert screener_denied["forbiddenField"] == "significance_level"

    # Reopening a closed parcel resets threat_stage 6 -> 0 and restores 14-day urgent hearing 'act'
    reopened_rec = pmm.normalize_parcel_record(
        {
            "parcel_id": "0420090000012",
            "significance_level": "high",
            "advocacy_status": "active_advocacy",
            "outcome": "",
            "threat_stage": 6,
            "next_hearing_date_cst": "2026-11-28",
        },
        as_of_date_cst="2026-11-23",
    )
    assert reopened_rec["threat_stage"] == 0
    assert reopened_rec["attention_level"] == "act"

    # Case-insensitive CAMPUS canonicalization parity
    for kw in (
        {"campus_group_id": "Parish Assemblage"},
        {"campus_group_id": "campus:Parish Assemblage"},
        {"campus_group_id": "CAMPUS:Parish Assemblage"},
        {"parcel_id": "campus:Parish Assemblage"},
        {"parcel_id": "CAMPUS:Parish Assemblage"},
        {"parcel_id": "0420010000001", "campus_group_id": "campus:Parish Assemblage"},
    ):
        assert pmm.resolve_canonical_parcel_id(**kw) == "CAMPUS:PARISH_ASSEMBLAGE"

    tomb_custom = pmm.migrate_legacy_tier_to_parcel_fields(
        {"removedFromWatchlist": True, "why": "Demolished on site", "yearBuilt": 1980},
        is_watchlist=True,
        area_context={"areaIds": ["area:custom"], "ageRuleCutoffYear": 1985},
    )
    assert tomb_custom["outcome"] == "lost"
    assert (
        pmm.advance_sweep_threat_stage(
            {"outcome": "moved", "advocacy_status": "monitoring", "threat_stage": 6}, 3
        )
        == 6
    )
    assert (
        pmm.advance_sweep_threat_stage(
            {"outcome": "", "advocacy_status": "active_advocacy", "threat_stage": 6}, 3
        )
        == 3
    )


def test_daily_sweep_campus_assemblage_12digit_hcad_and_reopened_plat_escalation(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify push_sweep_results_to_workspace handles CAMPUS member HCADs, 12-digit Parcels rows, and reopened stale stage-6 rows."""
    captured_pushes: list[dict[str, Any]] = []

    def fake_urlopen(req: object, timeout: float = 30.0) -> object:
        body = json.loads(req.data.decode("utf-8"))  # type: ignore[attr-defined]
        captured_pushes.append(body)

        class _Resp:
            def __enter__(self) -> _Resp:
                return self

            def __exit__(self, *_a: object) -> None:
                return None

            def read(self) -> bytes:
                return b'{"ok": true, "authorized": true, "actorType": "pipeline"}'

        return _Resp()

    monkeypatch.setenv("ATLAS_PIPELINE_SYNC_TOKEN", "r21-token")
    monkeypatch.setattr(fpw.urllib.request, "urlopen", fake_urlopen)
    fpw.push_sweep_results_to_workspace(
        {
            "lastAutoSweepAt": "2026-11-23T12:00:00Z",
            "watchedProperties": [
                {
                    "id": "prop-sixth-ward",
                    "parcelId": "0010010000001",
                    "hcadAccount": "0010010000001",
                    "address": "1800 Kane St",
                    "designation": "Old Sixth Ward",
                    "checklist": [
                        {
                            "id": "chk-10",
                            "title": "TDLR TABS Commercial Remodel",
                            "status": "Flagged",
                            "checks": [
                                {
                                    "date": "2026-11-20",
                                    "discoveredAt": "2026-11-23T12:00:00Z",
                                    "agencyRecordId": "tabs-r19-1",
                                    "result": "[AUTO-SWEEP] TDLR Commercial Remodel",
                                }
                            ],
                        }
                    ],
                },
                {
                    "id": "prop-12digit-baseline",
                    "parcelId": "0420090000055",
                    "hcadAccount": "0420090000055",
                    "address": "1912 Lubbock St",
                    "checklist": [
                        {
                            "id": "chk-03",
                            "title": "Harris County Clerk Deeds",
                            "status": "Complete",
                            "checks": [
                                {
                                    "date": "2024-01-10",
                                    "historicalBaseline": True,
                                    "agencyRecordId": "deed-hist-1",
                                    "result": "[AUTO-SWEEP] Historical baseline deed",
                                }
                            ],
                        }
                    ],
                },
            ],
        },
        plat_dataset={
            "cycleKey": "2026-11-12",
            "items": [
                {
                    "app": "2026-7777",
                    "name": "Parish Annex Replat",
                    "type": "C2R",
                    "hcad": "0420010000002",
                    "atlas": {"primaryAddress": "1202 Annex St", "owner": "PARISH BOARD"},
                    "_c": {"group": "check", "flags": ["pre1976"]},
                },
                {
                    "app": "2026-7788",
                    "name": "Lubbock Commercial Replat",
                    "type": "Commercial Replat",
                    "hcad": "0420090000055",
                    "developer": "ACME TEARDOWN VENTURES LLC",
                    "applicant": "FAST PLATTING INC",
                    "atlas": {"primaryAddress": "1912 Lubbock St", "owner": "SMITH FAMILY"},
                    "_c": {"group": "check", "flags": ["pre1976"]},
                },
                {
                    "app": "2026-7799",
                    "name": "Reopened Parcel Replat",
                    "type": "C3N",
                    "hcad": "0420090000066",
                    "atlas": {"primaryAddress": "2010 Lubbock St", "owner": "JONES TRUST"},
                    "_c": {"group": "check", "flags": ["pre1976"]},
                },
                {
                    "app": "2026-7800",
                    "name": "Moved Structure Lot Replat",
                    "type": "C2R",
                    "hcad": "0420090000077",
                    "atlas": {"primaryAddress": "2014 Lubbock St", "owner": "MOVED HOUSE TRUST"},
                    "_c": {"group": "check", "flags": ["pre1976"]},
                },
            ],
            "cycles": {},
        },
        existing_parcels=[
            {
                "parcel_id": "0420010000001",
                "campus_group_id": "campus:Parish Assemblage",
                "hcad_num": "0420010000001",
                "related_hcads": "0420010000001; 0420010000002",
                "protection_level": "binding",
            },
            {
                "parcel_id": "0010010000001",
                "hcad_num": "0010010000001",
                "owner_of_record": "SMITH FAMILY",
                "land_use_class": "A1",
                "designation_summary": "Old Sixth Ward",
                "protection_level": "binding",
                "threat_stage": 3,
            },
            {
                "parcel_id": "420090000055",
                "hcad_num": "420090000055",
                "owner_of_record": "SMITH FAMILY",
                "land_use_class": "A1",
                "designation_summary": "Protected Landmark",
                "protection_level": "binding",
                "threat_stage": 4,
            },
            {
                "parcel_id": "0420090000066",
                "hcad_num": "0420090000066",
                "advocacy_status": "active_advocacy",
                "outcome": "",
                "threat_stage": 6,
            },
            {
                "parcel_id": "0420090000077",
                "hcad_num": "0420090000077",
                "advocacy_status": "monitoring",
                "outcome": "moved",
                "threat_stage": 6,
            },
        ],
    )
    assert len(captured_pushes) == 1
    pushed_by_id = {p["parcel_id"]: p for p in captured_pushes[0]["parcels"]}
    assert "CAMPUS:PARISH_ASSEMBLAGE" in pushed_by_id
    assert pushed_by_id["CAMPUS:PARISH_ASSEMBLAGE"]["protection_level"] == "binding"
    assert pushed_by_id["0010010000001"]["protection_level"] == "binding"
    assert pushed_by_id["0010010000001"]["owner_of_record"] == "SMITH FAMILY"
    assert "commercial_on_residential" in pushed_by_id["0010010000001"]["signal_flags"]
    assert pushed_by_id["0420090000055"]["protection_level"] == "binding"
    assert pushed_by_id["0420090000055"]["owner_of_record"] == "SMITH FAMILY"
    assert pushed_by_id["0420090000055"]["threat_stage"] == 4
    assert "owner_applicant_mismatch" in pushed_by_id["0420090000055"]["signal_flags"]
    assert "commercial_on_residential" in pushed_by_id["0420090000055"]["signal_flags"]
    assert pushed_by_id["0420090000066"]["threat_stage"] == 3
    assert pushed_by_id["0420090000077"]["threat_stage"] == 6


def test_public_bundle_gate_catches_ai_companion_query_watchlist_links_and_summary_counters(
    tmp_path: Path,
) -> None:
    """Verify validate_public_bundle_zero_leaks catches Watchlist headings, query-string deep links, summary counters, JSON emails, and degraded notices."""
    ai_dir = tmp_path / "app" / "public" / "ai-companion"
    data_dir = tmp_path / "app" / "public" / "data"
    ai_dir.mkdir(parents=True)
    data_dir.mkdir(parents=True)
    (ai_dir / "guide.md").write_text(
        "## Active Investigative Property Watchlist\n"
        "See https://davemorris-gcp.github.io/houston-building-atlas/plat-monitor.html?mode=watchlist&watch=prop-1\n",
        encoding="utf-8",
    )
    (ai_dir / "manifest.json").write_text(
        json.dumps({"contact": "screener@preservation.example.org"}),
        encoding="utf-8",
    )
    (data_dir / "plat_agenda_monitor.json").write_text(
        json.dumps(
            {
                "summary": {"tier1Count": 2},
                "cycles": {"2026-11-12": {"summary": {"reviewedCount": 5}}},
            }
        ),
        encoding="utf-8",
    )
    (data_dir / "monitor_activity_log.json").write_text(
        json.dumps(
            {
                "dailyRuns": [{"date": "2026-11-23", "propertiesSwept": 80}],
                "events": [
                    {
                        "id": "agenda:1",
                        "stream": "agenda",
                        "reviewer": "Preservation Staff",
                        "watchPropertyId": "prop-1",
                    },
                    {
                        "id": "deg:1",
                        "kind": "watchlist_sweep_degraded",
                        "address": "500 Secret St",
                    },
                ],
                "summary": {"byStream": {"agenda": 1, "permits": 0, "watchlist": 0, "staff": 0}},
            }
        ),
        encoding="utf-8",
    )
    leaks = pbg.validate_public_bundle_zero_leaks(tmp_path)
    assert any("guide.md still contains private Watchlist" in err for err in leaks)
    assert any("guide.md leaked private Watchlist dossier deep links" in err for err in leaks)
    assert any("manifest.json leaked non-public email" in err for err in leaks)
    assert any("top-level summary leaked private key 'tier1Count'" in err for err in leaks)
    assert any("cycle 2026-11-12 summary leaked private key 'reviewedCount'" in err for err in leaks)
    assert any("dailyRuns 2026-11-23 leaked propertiesSwept" in err for err in leaks)
    assert any("degraded notice deg:1 leaked 'address'" in err for err in leaks)
    assert any("monitor_activity_log.json event" in err for err in leaks)


def test_normalize_parcel_record_preserves_explicit_cleared_year_zero() -> None:
    """Explicit year_built=0/'0'/' 0 ' stays 0 across normalize and merge while hcad_year_built stays two-state and bounds/floats match JS."""
    cleared_int = pmm.normalize_parcel_record(
        {"parcel_id": "0332280550022", "year_built": 0, "hcad_year_built": 0}
    )
    cleared_str = pmm.normalize_parcel_record(
        {"parcel_id": "0332280550022", "year_built": "0", "hcad_year_built": "0"}
    )
    cleared_ws = pmm.normalize_parcel_record({"parcel_id": "0332280550022", "year_built": " 0 "})
    unset_blank = pmm.normalize_parcel_record({"parcel_id": "0332280550022", "year_built": ""})
    unset_none = pmm.normalize_parcel_record({"parcel_id": "0332280550022", "year_built": None})
    unset_bool = pmm.normalize_parcel_record({"parcel_id": "0332280550022", "year_built": False})
    standing = pmm.normalize_parcel_record({"parcel_id": "0332280550022", "year_built": 1949})
    assert cleared_int["year_built"] == 0
    assert cleared_int["hcad_year_built"] == ""
    assert cleared_str["year_built"] == 0
    assert cleared_str["hcad_year_built"] == ""
    assert cleared_ws["year_built"] == 0
    assert unset_blank["year_built"] == ""
    assert unset_none["year_built"] == ""
    assert unset_bool["year_built"] == ""
    assert standing["year_built"] == 1949

    # Exact standing bounds and float truncation parity with JS parseStandingYear
    assert pmm.parse_standing_year(1835) == 0
    assert pmm.parse_standing_year(1836) == 1836
    assert pmm.parse_standing_year(1949.5) == 1949
    assert pmm.parse_standing_year(2035.5) == 2035
    assert pmm.parse_standing_year(2036) == 0
    assert pmm.normalize_parcel_record({"parcel_id": "0332280550022", "year_built": 1835})["year_built"] == ""
    assert pmm.normalize_parcel_record({"parcel_id": "0332280550022", "year_built": 1836})["year_built"] == 1836
    assert pmm.normalize_parcel_record({"parcel_id": "0332280550022", "year_built": 1949.5})["year_built"] == 1949
    assert pmm.normalize_parcel_record({"parcel_id": "0332280550022", "year_built": 2035.5})["year_built"] == 2035
    assert pmm.normalize_parcel_record({"parcel_id": "0332280550022", "year_built": 2036})["year_built"] == ""

    merged_cleared = pmm.merge_parcel_and_decision_concurrent(
        existing_parcel=standing,
        patch={"parcel_id": "0332280550022", "year_built": 0},
        actor_role="staff",
    )
    assert merged_cleared["ok"] is True
    assert merged_cleared["parcel"]["year_built"] == 0

    merged_restored = pmm.merge_parcel_and_decision_concurrent(
        existing_parcel=merged_cleared["parcel"],
        patch={"parcel_id": "0332280550022", "year_built": 1925},
        actor_role="staff",
    )
    assert merged_restored["ok"] is True
    assert merged_restored["parcel"]["year_built"] == 1925

    merged_unset_from_zero = pmm.merge_parcel_and_decision_concurrent(
        existing_parcel=merged_cleared["parcel"],
        patch={"parcel_id": "0332280550022", "year_built": ""},
        actor_role="staff",
    )
    assert merged_unset_from_zero["ok"] is True
    assert merged_unset_from_zero["parcel"]["year_built"] == ""

    merged_unset_from_standing = pmm.merge_parcel_and_decision_concurrent(
        existing_parcel=standing,
        patch={"parcel_id": "0332280550022", "year_built": ""},
        actor_role="staff",
    )
    assert merged_unset_from_standing["ok"] is True
    assert merged_unset_from_standing["parcel"]["year_built"] == ""


def test_canonical_parcel_id_hcad_replacement_and_related_hcads_parity() -> None:
    """1:1 cross-language parity for resolve_canonical_parcel_id, parse_related_hcads, and parcel-ID predicates."""
    campus_idx = pmm.build_campus_parcel_index(
        [
            pmm.normalize_parcel_record(
                {
                    "parcel_id": "0111111111111",
                    "hcad_num": "0111111111111",
                    "primary_address": "100 OLD ST",
                }
            ),
            pmm.normalize_parcel_record(
                {
                    "parcel_id": "CAMPUS:OAKDALE",
                    "hcad_num": "0999999000002",
                    "related_hcads": "0999999000002; 0999999000099",
                }
            ),
        ]
    )
    assert (
        pmm.resolve_canonical_parcel_id(
            parcel_id="0999999000088",
            hcad_ids=["0111111111111", "0999999000088"],
            campus_index=campus_idx,
        )
        == "0999999000088"
    )
    assert (
        pmm.resolve_canonical_parcel_id(
            parcel_id="0999999000088",
            hcad_ids=["0999999000002", "0999999000088"],
            campus_index=campus_idx,
        )
        == "CAMPUS:OAKDALE"
    )
    assert pmm.resolve_canonical_parcel_id(parcel_id="011 111 111 1111") == "0111111111111"
    assert (
        pmm.resolve_canonical_parcel_id(
            parcel_id="011 111 111 1111",
            hcad_ids=["0222222222222"],
        )
        == "0111111111111"
    )
    assert pmm.parse_related_hcads("011 111 111 1111") == ["0111111111111"]
    assert pmm.parse_related_hcads("0111111111111 0222222222222") == [
        "0111111111111",
        "0222222222222",
    ]
    assert pmm.parse_related_hcads("0111111111111#1 0222222222222#2") == [
        "0111111111111",
        "0222222222222",
    ]
    assert pmm.parse_related_hcads("011 111 111 1111 #unit 1") == ["0111111111111"]
    assert pmm.parse_related_hcads(
        [["0111111111111, 0222222222222"], ["033 333 333 3333; 0444444444444"]]
    ) == ["0111111111111", "0222222222222", "0333333333333", "0444444444444"]
    assert pmm.is_campus_parcel_id("CAMPUS:OAKDALE") is True
    assert pmm.is_campus_parcel_id("0111111111111") is False
    assert pmm.is_unparceled_parcel_id("UNPARCELED:ADDR_1200_MAIN_ST") is True
    assert pmm.is_unparceled_parcel_id("0111111111111") is False


def test_infer_tracked_area_ids_and_protection_shared_parity_vectors() -> None:
    """1:1 parity for infer_tracked_area_ids and classify_protection_level against shared JSON vectors."""
    suite = json.loads(VECTORS_PATH.read_text(encoding="utf-8"))
    for vec in suite["areaInferenceVectors"]:
        areas_arg = suite["areasById"] if vec.get("useSuiteAreasById") else None
        actual = pmm.infer_tracked_area_ids(
            super_neighborhood=vec.get("superNeighborhood", ""),
            subdivision_name=vec.get("subdivisionName", ""),
            areas_by_id=areas_arg,
        )
        assert actual == vec["expectedAreaIds"], (
            f"infer_tracked_area_ids mismatch on {vec['id']}: expected {vec['expectedAreaIds']}, got {actual}"
        )

    for vec in suite["protectionVectors"]:
        actual_prot = pmm.classify_protection_level(vec["designationSummary"])
        assert actual_prot == vec["expectedProtection"], (
            f"classify_protection_level mismatch on {vec['id']}: "
            f"expected {vec['expectedProtection']}, got {actual_prot}"
        )

    for vec in suite["areaMergeVectors"]:
        actual_merged = pmm.resolve_merged_area_ids(
            existing_area_ids=vec["existingAreaIds"],
            patch_area_ids=vec["patchAreaIds"],
            super_neighborhood=vec["superNeighborhood"],
            existing_subdivision_name=vec.get("existingSubdivisionName", ""),
            patch_subdivision_name=vec.get("patchSubdivisionName", ""),
            preserve_existing_over_patch=vec["preserveExistingOverPatch"],
            replace_area_ids=vec["replaceAreaIds"],
        )
        assert actual_merged == vec["expectedAreaIds"], (
            f"resolve_merged_area_ids mismatch on {vec['id']}: "
            f"expected {vec['expectedAreaIds']!r}, got {actual_merged!r}"
        )


def test_resolve_merged_area_ids_precedence_and_list_normalization() -> None:
    """Pure resolve_merged_area_ids enforces pipeline vs staff precedence and normalizes list/empty inputs."""
    assert (
        pmm.resolve_merged_area_ids(
            existing_area_ids="area:priority:third_ward",
            patch_area_ids="area:priority:sunnyside",
            preserve_existing_over_patch=True,
        )
        == "area:priority:third_ward"
    )
    assert (
        pmm.resolve_merged_area_ids(
            existing_area_ids="area:priority:third_ward",
            patch_area_ids="area:priority:sunnyside",
            preserve_existing_over_patch=False,
        )
        == "area:priority:sunnyside"
    )
    assert (
        pmm.resolve_merged_area_ids(
            existing_area_ids="area:priority:third_ward",
            patch_area_ids="",
            preserve_existing_over_patch=False,
        )
        == "area:priority:third_ward"
    )
    assert (
        pmm.resolve_merged_area_ids(
            existing_area_ids="",
            patch_area_ids="",
            super_neighborhood="ACRES HOME",
            preserve_existing_over_patch=True,
        )
        == "area:priority:acres_homes"
    )
    assert (
        pmm.resolve_merged_area_ids(
            existing_area_ids=["area:priority:third_ward", "area:priority:third_ward"],
            patch_area_ids=("area:priority:sunnyside",),
            preserve_existing_over_patch=True,
        )
        == "area:priority:third_ward"
    )
    assert (
        pmm.resolve_merged_area_ids(
            existing_area_ids=[],
            patch_area_ids=["area:priority:sunnyside"],
            preserve_existing_over_patch=True,
        )
        == "area:priority:sunnyside"
    )
    assert (
        pmm.resolve_merged_area_ids(
            existing_area_ids=[],
            patch_area_ids=[],
            super_neighborhood="GREATER THIRD WARD",
            preserve_existing_over_patch=False,
        )
        == "area:priority:third_ward"
    )


def test_compile_migration_bundle_infers_priority_area_ids() -> None:
    """compile_migration_bundle backfills Priority Area area_ids from legacy Watchlist neighborhoods."""
    bundle, _report = mpm.compile_migration_bundle(
        legacy_watch_properties={
            "WATCH_PROP:w-acres": {
                "id": "w-acres",
                "propertyName": "Sample Acres Home House",
                "address": "1100 SAMPLE ACRES ST",
                "hcadAccount": "0999999000333",
                "neighborhood": "ACRES HOME",
                "yearBuilt": 1958,
                "tier": "2",
                "tierConfirmed": True,
                "trackerStatus": "Monitoring",
            }
        }
    )
    migrated_parcel = next(p for p in bundle["parcels"] if p["parcel_id"] == "0999999000333")
    assert "area:priority:acres_homes" in migrated_parcel["area_ids"]
    assert migrated_parcel["contributing_status"] == "contributing"


def test_merge_parcel_and_decision_concurrent_preserves_and_infers_area_ids() -> None:
    """Blank patch area_ids preserves existing custom area_ids; omitted area_ids infers from super_neighborhood."""
    preserved = pmm.merge_parcel_and_decision_concurrent(
        existing_parcel={
            "parcel_id": "1172400000003",
            "hcad_num": "1172400000003",
            "year_built": 1952,
            "area_ids": "area:priority:third_ward",
            "threat_stage": 3,
        },
        patch={"parcel_id": "1172400000003", "area_ids": "", "screening_notes": "Preserve area_ids"},
        actor_role="staff",
        now_iso="2026-12-06T00:00:00Z",
    )
    assert preserved["ok"] is True
    assert preserved["parcel"]["area_ids"] == "area:priority:third_ward"

    inferred = pmm.merge_parcel_and_decision_concurrent(
        patch={
            "parcel_id": "1172400000004",
            "hcad_num": "1172400000004",
            "year_built": 1955,
            "super_neighborhood": "ACRES HOME",
            "threat_stage": 3,
        },
        actor_role="staff",
        now_iso="2026-12-06T00:00:00Z",
    )
    assert inferred["ok"] is True
    assert inferred["parcel"]["area_ids"] == "area:priority:acres_homes"

    pipe_inferred = pmm.merge_parcel_and_decision_concurrent(
        existing_parcel={
            "parcel_id": "1172400000005",
            "hcad_num": "1172400000005",
            "year_built": 1950,
            "area_ids": "",
            "threat_stage": 2,
        },
        patch={
            "parcel_id": "1172400000005",
            "super_neighborhood": "GREATER THIRD WARD",
            "threat_stage": 3,
        },
        actor_role="pipeline",
        now_iso="2026-12-06T00:00:00Z",
    )
    assert pipe_inferred["ok"] is True
    assert pipe_inferred["parcel"]["area_ids"] == "area:priority:third_ward"
    assert pipe_inferred["parcel"]["contributing_status"] == "contributing"
    assert pipe_inferred["parcel"]["attention_level"] == "watch"


def test_binding_hd_attention_precedence_and_stage_boundaries() -> None:
    """Binding COH Historic District contributing parcels beat Priority Areas at Stage 4-5
    and watch on Stage 0 urgent hearings and Stage 1-3 filings."""
    hd_base = {
        "parcel_id": "0530390000003",
        "year_built": 1923,
        "designation_summary": "City historic district (Sample Historic District)",
        "review_status": "not_reviewed",
        "significance_level": "",
        "protection_level": "binding",
        "threat_stage": 3,
        "advocacy_status": "monitoring",
        "outcome": "",
    }
    assert pmm.compute_attention_level(hd_base) == "watch"
    assert "binding COH Historic District" in pmm.explain_attention_level(hd_base)

    hd_stage0_hearing = {**hd_base, "threat_stage": 0}
    assert (
        pmm.compute_attention_level(
            hd_stage0_hearing, as_of_date_cst="2026-11-23", next_hearing_date_cst="2026-12-03"
        )
        == "watch"
    )
    assert (
        pmm.explain_attention_level(
            hd_stage0_hearing, as_of_date_cst="2026-11-23", next_hearing_date_cst="2026-12-03"
        )
        == "Watch: Contributing parcel in binding COH Historic District with upcoming hearing (2026-12-03)"
    )

    for stage in (4, 5):
        hd_priority_emergency = {
            **hd_base,
            "area_ids": "area:priority:third_ward",
            "threat_stage": stage,
        }
        assert pmm.compute_attention_level(hd_priority_emergency) == "act"
        assert (
            f"Act: Contributing parcel in binding COH Historic District facing Stage {stage}"
            in pmm.explain_attention_level(hd_priority_emergency)
        )


def test_explain_attention_level_normalization_and_needs_research() -> None:
    """explain_attention_level normalizes needs_research and uppercase significance/protection."""
    needs_res_stage0 = {
        "parcel_id": "0530390000006",
        "year_built": 1938,
        "review_status": "assessed",
        "significance_level": "needs_research",
        "protection_level": "none",
        "threat_stage": 0,
        "advocacy_status": "monitoring",
        "outcome": "",
    }
    assert pmm.compute_attention_level(needs_res_stage0) == "watch"
    assert (
        pmm.explain_attention_level(needs_res_stage0)
        == "Watch: needs research significance with no active threat filing yet"
    )

    upper_high_binding = {
        "parcel_id": "0530390000007",
        "year_built": 1925,
        "review_status": "assessed",
        "significance_level": "HIGH",
        "protection_level": "BINDING",
        "threat_stage": 3,
        "advocacy_status": "monitoring",
        "outcome": "",
    }
    assert pmm.compute_attention_level(upper_high_binding) == "watch"
    assert "Binding HAHC review moderates Stage 3" in pmm.explain_attention_level(upper_high_binding)


def test_infer_tracked_area_ids_flattens_delimited_array_elements() -> None:
    """infer_tracked_area_ids splits delimited strings inside list inputs while parse_delimited_list keeps elements intact by default."""
    assert pmm.parse_delimited_list(["ACRES HOME,Acres Home"]) == ["ACRES HOME,Acres Home"]
    assert pmm.parse_delimited_list(["ACRES HOME,Acres Home"], split_array_elements=True) == [
        "ACRES HOME",
        "Acres Home",
    ]
    assert pmm.infer_tracked_area_ids(super_neighborhood=["ACRES HOME,Acres Home"]) == [
        "area:priority:acres_homes"
    ]
    assert pmm.infer_tracked_area_ids(super_neighborhood=["Midtown", "THIRD WARD; Sunnyside"]) == [
        "area:priority:sunnyside",
        "area:priority:third_ward",
    ]


def test_merge_parcel_and_decision_priority_area_exit_persists_across_saves_and_sweeps() -> None:
    """replace_area_ids emits 'none' and resists resurrection on follow-up human saves and daily pipeline sweeps."""
    assert (
        pmm.resolve_merged_area_ids(
            existing_area_ids="area:priority:acres_homes",
            patch_area_ids="",
            super_neighborhood="Midtown",
            replace_area_ids=True,
        )
        == "none"
    )
    cleared_merge = pmm.merge_parcel_and_decision_concurrent(
        existing_parcel={
            "parcel_id": "1172400000009",
            "hcad_num": "1172400000009",
            "year_built": 1950,
            "subdivision_name": "Sunnyside",
            "area_ids": "area:priority:sunnyside",
            "threat_stage": 3,
        },
        patch={
            "parcel_id": "1172400000009",
            "area_ids": "",
            "replace_area_ids": True,
            "super_neighborhood": "Midtown",
        },
        actor_role="staff",
        now_iso="2026-12-06T00:00:00Z",
    )
    assert cleared_merge["ok"] is True
    assert cleared_merge["parcel"]["area_ids"] == "none"
    assert cleared_merge["parcel"]["contributing_status"] == "outside_area"
    follow_up_human = pmm.merge_parcel_and_decision_concurrent(
        existing_parcel=cleared_merge["parcel"],
        existing_decision=cleared_merge["decision"],
        patch={"parcel_id": "1172400000009", "screening_notes": "Unrelated note save"},
        actor_role="staff",
        now_iso="2026-12-06T01:00:00Z",
    )
    assert follow_up_human["ok"] is True
    assert follow_up_human["parcel"]["area_ids"] == "none"
    assert follow_up_human["parcel"]["contributing_status"] == "outside_area"
    follow_up_sweep = pmm.merge_parcel_and_decision_concurrent(
        existing_parcel=follow_up_human["parcel"],
        existing_decision=follow_up_human["decision"],
        patch={
            "parcel_id": "1172400000009",
            "subdivision_name": "Sunnyside",
            "super_neighborhood": "Sunnyside",
            "threat_stage": 4,
        },
        actor_role="pipeline",
        now_iso="2026-12-07T12:00:00Z",
    )
    assert follow_up_sweep["ok"] is True
    assert follow_up_sweep["parcel"]["area_ids"] == "none"
    assert follow_up_sweep["parcel"]["contributing_status"] == "outside_area"
    assert follow_up_sweep["parcel"]["attention_level"] == "record"


def test_classify_protection_level_checks_binding_hd_per_segment() -> None:
    """Co-designated NRHP + Historic District evaluates per delimited segment without cross-segment bleed."""
    assert (
        pmm.classify_protection_level("National Register Historic District; City Historic District")
        == "binding"
    )
    assert (
        pmm.classify_protection_level("National Register Historic District; Good Brick Award")
        == "limited"
    )


def test_explain_attention_level_distinguishes_binding_hd_from_protected_landmark() -> None:
    """Binding Ch. 33 attention explanation distinguishes City Historic District vs non-district Protected Landmark."""
    hd_rec = pmm.normalize_parcel_record(
        {
            "parcel_id": "1172400000010",
            "hcad_num": "1172400000010",
            "year_built": 1920,
            "designation_summary": "City historic district (Old Sixth Ward)",
            "threat_stage": 3,
        }
    )
    assert hd_rec["attention_level"] == "watch"
    assert "binding COH Historic District" in pmm.explain_attention_level(hd_rec)
    pl_rec = pmm.normalize_parcel_record(
        {
            "parcel_id": "1172400000011",
            "hcad_num": "1172400000011",
            "year_built": 1935,
            "designation_summary": "Protected Landmark",
            "area_ids": "area:priority:third_ward",
            "threat_stage": 4,
        }
    )
    assert pl_rec["attention_level"] == "act"
    pl_reason = pmm.explain_attention_level(pl_rec)
    assert "binding Ch. 33 protection" in pl_reason
    assert "Historic District" not in pl_reason


def test_compile_migration_bundle_honors_watchlist_neighborhood_exit_and_custom_areas() -> None:
    """Watchlist migration honors neighborhoodEditedByHuman exits and preserves explicit custom areaIds."""
    bundle, _report = mpm.compile_migration_bundle(
        legacy_watch_properties={
            "w-exited": {
                "id": "w-exited",
                "propertyName": "Exited Priority Lot",
                "hcadAccount": "0530390000801",
                "neighborhood": "Midtown",
                "neighborhoodEditedByHuman": True,
                "subdivisionMatch": "SUNNYSIDE",
                "superNeighborhoodMatch": "SUNNYSIDE",
                "yearBuilt": "1948",
                "tier": "2",
                "tierConfirmed": True,
            },
            "w-custom": {
                "id": "w-custom",
                "propertyName": "Custom Corridor Site",
                "hcadAccount": "0530390000802",
                "neighborhood": "Midtown",
                "areaIds": "area:candidate:boom_subdiv",
                "yearBuilt": "1956",
                "tier": "2",
                "tierConfirmed": True,
            },
        },
        legacy_plat_reviews={},
        now_iso="2026-12-06T12:00:00Z",
    )
    by_pid = {row["parcel_id"]: row for row in bundle["parcels"]}
    assert by_pid["0530390000801"]["area_ids"] == "none"
    assert by_pid["0530390000801"]["contributing_status"] == "outside_area"
    assert by_pid["0530390000802"]["area_ids"] == "area:candidate:boom_subdiv"


def test_compile_migration_bundle_honors_human_designation_suppression_flags() -> None:
    """Migration honors Watchlist designationExplicitNone, historicDistrictClearedByHuman (district-only),
    and Agenda 'None found' without atlas_known_high overriding explicit 'None found'."""
    overrides = {
        "0530390000803": {
            "hcad_num": "0530390000803",
            "contributing": "City historic district (Old Sixth Ward)",
            "landmark_name": "Sample Cleared District House",
        },
        "0530390000804": {
            "hcad_num": "0530390000804",
            "contributing": "Protected Landmark",
            "landmark_name": "Sample Explicit None Landmark",
        },
        "0530390000805": {
            "hcad_num": "0530390000805",
            "contributing": "Protected Landmark",
            "landmark_name": "Sample Agenda None Landmark",
        },
    }
    bundle, _report = mpm.compile_migration_bundle(
        legacy_watch_properties={
            "w-hd-cleared": {
                "id": "w-hd-cleared",
                "propertyName": "Cleared District Lot",
                "hcadAccount": "0530390000803",
                "designation": "",
                "historicDistrict": "Old Sixth Ward",
                "historicDistrictClearedByHuman": True,
                "yearBuilt": "1932",
                "tier": "2",
                "tierConfirmed": True,
            },
            "w-explicit-none": {
                "id": "w-explicit-none",
                "propertyName": "Explicit None Lot",
                "hcadAccount": "0530390000804",
                "designation": "None",
                "designationExplicitNone": True,
                "yearBuilt": "1935",
                "tier": "3",
                "tierConfirmed": True,
            },
        },
        legacy_plat_reviews={
            "PLAT_REV:2026-10-15::2026-9705": {
                "cycleKey": "2026-10-15",
                "app": "2026-9705",
                "review": {
                    "hcad": "0530390000805",
                    "designation": "None found",
                    "tier": "3",
                    "tierConfirmed": True,
                    "why": "Verified no historic designation",
                },
            }
        },
        overlays_data={
            "landmarks": {
                "features": [
                    {"properties": {"hcad_num": "0530390000803", "name": "Sample Non-District City Landmark"}},
                    {"properties": {"hcad_num": "0530390000804", "name": "Sample Overridden Landmark"}},
                    {"properties": {"hcad_num": "0530390000805", "name": "Sample Agenda Overridden Landmark"}},
                ]
            }
        },
        curated_overrides=overrides,
        now_iso="2026-12-06T12:30:00Z",
    )
    by_pid = {row["parcel_id"]: row for row in bundle["parcels"]}
    # historicDistrictClearedByHuman strips binding Historic District while preserving non-district City Landmark
    assert by_pid["0530390000803"]["designation_summary"] == "City Landmark"
    assert by_pid["0530390000803"]["protection_level"] == "limited"
    # Explicit human "None found" suppresses both designation backfill and atlas_known_high promotion
    assert by_pid["0530390000804"]["designation_summary"] == "None found"
    assert by_pid["0530390000804"]["protection_level"] == "none"
    assert by_pid["0530390000804"]["significance_level"] != "high"
    assert by_pid["0530390000805"]["designation_summary"] == "None found"
    assert by_pid["0530390000805"]["protection_level"] == "none"
    assert by_pid["0530390000805"]["significance_level"] != "high"


def test_compile_migration_bundle_unchecked_agenda_falls_back_to_atlas_designations_and_semicolon_joins() -> None:
    """Agenda reviews marked 'Not checked yet' or legacy bare 'None' fall back to atlas/curated designations joined with '; '."""
    bundle, _report = mpm.compile_migration_bundle(
        legacy_watch_properties={},
        legacy_plat_reviews={
            "PLAT_REV:2026-10-15::2026-9706": {
                "cycleKey": "2026-10-15",
                "app": "2026-9706",
                "review": {
                    "hcad": "0530390000806",
                    "designation": "Not checked yet",
                    "tier": "2",
                    "tierConfirmed": True,
                },
            },
            "PLAT_REV:2026-10-15::2026-9707": {
                "cycleKey": "2026-10-15",
                "app": "2026-9707",
                "review": {
                    "hcad": "0530390000807",
                    "designation": "None",
                    "tier": "2",
                    "tierConfirmed": True,
                },
            },
        },
        plat_agenda_doc={
            "cycles": {
                "2026-10-15": {
                    "items": [
                        {
                            "app": "2026-9706",
                            "hcad": "0530390000806",
                            "name": "Sample District Replat",
                            "atlas": {
                                "designations": ["City historic district (Old Sixth Ward)"],
                                "earliestYearBuilt": 1922,
                            },
                        },
                        {
                            "app": "2026-9707",
                            "hcad": "0530390000807",
                            "name": "Sample Multi-Designation Replat",
                            "atlas": {
                                "designations": [],
                                "earliestYearBuilt": 1920,
                            },
                        },
                    ]
                }
            }
        },
        overlays_data={
            "nrhp_properties": {"features": [{"properties": {"hcad_num": "0530390000807"}}]},
            "good_brick_awards": {"features": [{"properties": {"hcad_num": "0530390000807"}}]},
        },
        curated_overrides={},
        now_iso="2026-12-06T12:35:00Z",
    )
    by_pid = {row["parcel_id"]: row for row in bundle["parcels"]}
    assert by_pid["0530390000806"]["designation_summary"] == "City historic district (Old Sixth Ward)"
    assert by_pid["0530390000806"]["protection_level"] == "binding"
    assert (
        by_pid["0530390000807"]["designation_summary"]
        == "National Register (individual); Good Brick Award"
    )
    assert by_pid["0530390000807"]["protection_level"] == "limited"


def test_compile_migration_bundle_preserves_agenda_hd_and_watchlist_historic_district_parity() -> None:
    """Migration preserves binding COH Historic Districts from ag_item['hd'] and wp['historicDistrict']
    (including co-designated Good Brick parcels) and backfills unlatched machine 'None found' dossiers."""
    bundle, _report = mpm.compile_migration_bundle(
        legacy_watch_properties={
            "w-codesig-hd": {
                "id": "w-codesig-hd",
                "propertyName": "Sample Co-Designated House",
                "hcadAccount": "0530390000810",
                "yearBuilt": "1923",
                "neighborhood": "Washington Avenue Coalition",
                "designation": "Good Brick Award",
                "historicDistrict": "Old Sixth Ward",
                "designationExplicitNone": False,
                "historicDistrictClearedByHuman": False,
                "tier": "3",
                "tierConfirmed": True,
            },
            "w-unlatched-none-found": {
                "id": "w-unlatched-none-found",
                "propertyName": "Sample Unlatched Landmark",
                "hcadAccount": "0530390000811",
                "yearBuilt": "1928",
                "designation": "None found",
                "designationExplicitNone": False,
                "historicDistrictClearedByHuman": False,
                "tier": "2",
                "tierConfirmed": True,
            },
            "w-hd-cleared-with-field": {
                "id": "w-hd-cleared-with-field",
                "propertyName": "Sample Cleared District Parcel",
                "hcadAccount": "0530390000812",
                "yearBuilt": "1930",
                "designation": "",
                "historicDistrict": "Old Sixth Ward",
                "historicDistrictClearedByHuman": True,
                "tier": "3",
                "tierConfirmed": True,
            },
        },
        legacy_plat_reviews={
            "PLAT_REV:2026-10-15::DPV-26083840": {
                "cycleKey": "2026-10-15",
                "app": "DPV-26083840",
                "review": {
                    "hcad": "0530390000813",
                    "designation": "Not checked yet",
                },
            },
            "PLAT_REV:2026-10-15::DPV-26083841": {
                "cycleKey": "2026-10-15",
                "app": "DPV-26083841",
                "review": {
                    "hcad": "0530390000814",
                    "designation": "Good Brick Award",
                    "tier": "3",
                    "tierConfirmed": True,
                },
            },
            "PLAT_REV:2026-10-15::DPV-26083842": {
                "cycleKey": "2026-10-15",
                "app": "DPV-26083842",
                "review": {
                    "hcad": "0530390000815",
                    "designation": "None found",
                    "tier": "3",
                    "tierConfirmed": True,
                },
            },
        },
        plat_agenda_doc={
            "cycles": {
                "2026-10-15": {
                    "items": [
                        {
                            "app": "DPV-26083840",
                            "hcad": "0530390000813",
                            "name": "Sample Unchecked HD DPV",
                            "hd": "Old Sixth Ward",
                            "superN": "WASHINGTON AVENUE COALITION",
                            "atlas": {"earliestYearBuilt": 1923, "designations": []},
                        },
                        {
                            "app": "DPV-26083841",
                            "hcad": "0530390000814",
                            "name": "Sample Co-Designated HD DPV",
                            "hd": "Old Sixth Ward",
                            "superN": "WASHINGTON AVENUE COALITION",
                            "atlas": {"earliestYearBuilt": 1923, "designations": []},
                        },
                        {
                            "app": "DPV-26083842",
                            "hcad": "0530390000815",
                            "name": "Sample Explicit None HD DPV",
                            "hd": "Old Sixth Ward",
                            "superN": "WASHINGTON AVENUE COALITION",
                            "atlas": {"earliestYearBuilt": 1923, "designations": []},
                        },
                    ]
                }
            }
        },
        curated_overrides={
            "0530390000811": {
                "hcad_num": "0530390000811",
                "contributing": "City Landmark",
                "landmark_name": "Sample Backfilled City Landmark",
            }
        },
        as_of_date_cst="2026-10-15",
        now_iso="2026-12-06T12:40:00Z",
    )
    by_pid = {row["parcel_id"]: row for row in bundle["parcels"]}
    # Watchlist co-designated with historicDistrict preserves binding protection + contributing status
    assert by_pid["0530390000810"]["designation_summary"] == "Good Brick Award; City historic district (Old Sixth Ward)"
    assert by_pid["0530390000810"]["protection_level"] == "binding"
    assert by_pid["0530390000810"]["contributing_status"] == "contributing"
    # Watchlist unlatched machine-defaulted "None found" (designationExplicitNone=False) allows known_meta backfill
    assert "City Landmark" in by_pid["0530390000811"]["designation_summary"]
    assert by_pid["0530390000811"]["protection_level"] == "limited"
    # Watchlist historicDistrictClearedByHuman=True suppresses historicDistrict re-attachment
    assert by_pid["0530390000812"]["designation_summary"] == ""
    assert by_pid["0530390000812"]["protection_level"] == "none"
    # Agenda unchecked with ag_item["hd"] gets binding City Historic District + contributing + watch
    assert by_pid["0530390000813"]["designation_summary"] == "City historic district (Old Sixth Ward)"
    assert by_pid["0530390000813"]["protection_level"] == "binding"
    assert by_pid["0530390000813"]["contributing_status"] == "contributing"
    assert by_pid["0530390000813"]["attention_level"] == "watch"
    # Agenda co-designated Good Brick Award + ag_item["hd"] preserves binding district
    assert by_pid["0530390000814"]["designation_summary"] == "Good Brick Award; City historic district (Old Sixth Ward)"
    assert by_pid["0530390000814"]["protection_level"] == "binding"
    assert by_pid["0530390000814"]["contributing_status"] == "contributing"
    # Agenda explicit "None found" still suppresses ag_item["hd"]
    assert by_pid["0530390000815"]["designation_summary"] == "None found"
    assert by_pid["0530390000815"]["protection_level"] == "none"


def test_compile_migration_bundle_multicycle_preserves_protection_level_and_area_ids() -> None:
    """Multi-cycle Plat Review migration preserves earlier protection_level, area_ids, and attention_level
    when a later cycle carries 'Not checked yet' designation."""
    bundle, _report = mpm.compile_migration_bundle(
        legacy_watch_properties={},
        legacy_plat_reviews={
            "PLAT_REV:2026-10-29::2026-9801": {
                "cycleKey": "2026-10-29",
                "app": "2026-9801",
                "review": {
                    "hcad": "0621100000014",
                    "designation": "Protected Landmark",
                    "tier": "2",
                    "tierConfirmed": True,
                },
            },
            "PLAT_REV:2026-11-12::2026-9802": {
                "cycleKey": "2026-11-12",
                "app": "2026-9802",
                "review": {
                    "hcad": "0621100000014",
                    "designation": "Not checked yet",
                    "tier": "1",
                    "tierConfirmed": True,
                },
            },
        },
        plat_agenda_doc={
            "cycles": {
                "2026-10-29": {
                    "items": [
                        {
                            "app": "2026-9801",
                            "hcad": "0621100000014",
                            "name": "Sample Multi-Cycle Landmark",
                            "superN": "GREATER THIRD WARD",
                            "atlas": {"earliestYearBuilt": 1924, "designations": []},
                        }
                    ]
                },
                "2026-11-12": {
                    "items": [
                        {
                            "app": "2026-9802",
                            "hcad": "0621100000014",
                            "name": "Sample Multi-Cycle Landmark",
                            "superN": "",
                            "atlas": {"earliestYearBuilt": 0, "designations": []},
                        }
                    ]
                },
            }
        },
        as_of_date_cst="2026-11-12",
        now_iso="2026-12-06T14:55:00Z",
    )
    by_pid = {row["parcel_id"]: row for row in bundle["parcels"]}
    row = by_pid["0621100000014"]
    assert row["designation_summary"] == "Protected Landmark"
    assert row["protection_level"] == "binding"
    assert row["area_ids"] == "area:priority:third_ward"
    assert row["year_built"] == 1924
    assert row["attention_level"] == "watch"


def test_merge_parcel_and_decision_concurrent_initializes_agenda_stage_3_and_preserves_live_stage_5() -> None:
    """Omitting threat_stage initializes brand-new Agenda rows to Stage 3 while preserving live Stage 5."""
    res_new = pmm.merge_parcel_and_decision_concurrent(
        existing_parcel=None,
        existing_decision=None,
        patch={
            "parcel_id": "0530390000501",
            "hcad_num": "0530390000501",
            "latest_app_no": "2026-9950",
            "significance_level": "high",
        },
        actor_role="staff",
        now_iso="2026-12-06T14:55:00Z",
    )
    assert res_new["ok"] is True
    assert res_new["parcel"]["threat_stage"] == 3

    existing_stage5 = pmm.normalize_parcel_record(
        {
            "parcel_id": "0530390000501",
            "hcad_num": "0530390000501",
            "designation_summary": "City historic district (Old Sixth Ward)",
            "protection_level": "binding",
            "threat_stage": 5,
        }
    )
    res_existing = pmm.merge_parcel_and_decision_concurrent(
        existing_parcel=existing_stage5,
        existing_decision=None,
        patch={
            "parcel_id": "0530390000501",
            "latest_app_no": "2026-9950",
            "significance_level": "high",
        },
        actor_role="staff",
        now_iso="2026-12-06T14:56:00Z",
    )
    assert res_existing["ok"] is True
    assert res_existing["parcel"]["threat_stage"] == 5
    assert res_existing["parcel"]["attention_level"] == "act"


def test_compile_migration_bundle_preserves_legacy_watchlist_none_found_and_multicycle_agenda_none_found() -> None:
    """Legacy Watchlist 'None found' without designationExplicitNone key and earlier-cycle Agenda 'None found' survive later unchecked cycles."""
    bundle, _report = mpm.compile_migration_bundle(
        legacy_watch_properties={
            "w-legacy-none-found": {
                "id": "w-legacy-none-found",
                "propertyName": "Sample Legacy Cleared House",
                "hcadAccount": "0530390000831",
                "yearBuilt": "1925",
                "designation": "None found",
                "historicDistrict": "Heights",
                "tier": "3",
                "tierConfirmed": True,
            },
        },
        legacy_plat_reviews={
            "PLAT_REV:2026-10-15::2026-9831": {
                "cycleKey": "2026-10-15",
                "app": "2026-9831",
                "review": {
                    "hcad": "0530390000832",
                    "designation": "None found",
                    "tier": "3",
                    "tierConfirmed": True,
                },
            },
            "PLAT_REV:2026-11-12::2026-9832": {
                "cycleKey": "2026-11-12",
                "app": "2026-9832",
                "review": {
                    "hcad": "0530390000832",
                    "designation": "Not checked yet",
                    "tier": "3",
                    "tierConfirmed": True,
                },
            },
        },
        plat_agenda_doc={
            "cycles": {
                "2026-10-15": {
                    "items": [
                        {
                            "app": "2026-9831",
                            "hcad": "0530390000832",
                            "name": "Sample Cycle 1 Explicit None",
                            "hd": "Heights",
                            "atlas": {"earliestYearBuilt": 1924, "designations": ["City Landmark"]},
                        }
                    ]
                },
                "2026-11-12": {
                    "items": [
                        {
                            "app": "2026-9832",
                            "hcad": "0530390000832",
                            "name": "Sample Cycle 2 Unchecked",
                            "hd": "Heights",
                            "atlas": {"earliestYearBuilt": 1924, "designations": ["City Landmark"]},
                        }
                    ]
                },
            }
        },
        curated_overrides={
            "0530390000831": {
                "hcad_num": "0530390000831",
                "contributing": "City Landmark",
                "landmark_name": "Sample Legacy Landmark",
            },
            "0530390000832": {
                "hcad_num": "0530390000832",
                "contributing": "City Landmark",
                "landmark_name": "Sample Multi-Cycle Landmark",
            },
        },
        as_of_date_cst="2026-11-12",
        now_iso="2026-12-06T16:20:00Z",
    )
    by_pid = {row["parcel_id"]: row for row in bundle["parcels"]}
    assert by_pid["0530390000831"]["designation_summary"] == "None found"
    assert by_pid["0530390000831"]["protection_level"] == "none"
    assert by_pid["0530390000831"]["significance_level"] != "high"
    assert by_pid["0530390000832"]["designation_summary"] == "None found"
    assert by_pid["0530390000832"]["protection_level"] == "none"
    assert by_pid["0530390000832"]["significance_level"] != "high"


def test_agenda_migration_preserves_prior_human_designation_on_later_unchecked_cycle() -> None:
    """Later unchecked Agenda cycle must preserve a prior cycle's substantive human designation."""
    bundle, _report = mpm.compile_migration_bundle(
        legacy_plat_reviews={
            "PLAT_REV:2026-10-15::2026-9841": {
                "cycleKey": "2026-10-15",
                "app": "2026-9841",
                "review": {
                    "hcad": "0530390000841",
                    "tier": "1",
                    "tierConfirmed": True,
                    "designation": "Protected Landmark",
                    "why": "Initial cycle verified landmark in district",
                    "updated": "2026-10-14T10:00:00Z",
                },
            },
            "PLAT_REV:2026-10-15::2026-9843": {
                "cycleKey": "2026-10-15",
                "app": "2026-9843",
                "review": {
                    "hcad": "0530390000842",
                    "tier": "1",
                    "tierConfirmed": True,
                    "designation": "Protected Landmark",
                    "why": "Initial cycle verified standalone landmark",
                    "updated": "2026-10-14T10:00:00Z",
                },
            },
            "PLAT_REV:2026-11-12::2026-9842": {
                "cycleKey": "2026-11-12",
                "app": "2026-9842",
                "review": {
                    "hcad": "0530390000841",
                    "tier": "1",
                    "tierConfirmed": True,
                    "designation": "Not checked yet",
                    "why": "Deferred to November",
                    "updated": "2026-11-10T10:00:00Z",
                },
            },
            "PLAT_REV:2026-11-12::2026-9844": {
                "cycleKey": "2026-11-12",
                "app": "2026-9844",
                "review": {
                    "hcad": "0530390000842",
                    "tier": "1",
                    "tierConfirmed": True,
                    "designation": "Not checked yet",
                    "why": "Deferred to November",
                    "updated": "2026-11-10T10:00:00Z",
                },
            },
        },
        plat_agenda_doc={
            "cycles": {
                "2026-10-15": {
                    "items": [
                        {
                            "app": "2026-9841",
                            "hcad": "0530390000841",
                            "name": "Sample District Landmark Cycle 1",
                            "hd": "Heights",
                            "atlas": {"earliestYearBuilt": 1918, "designations": []},
                        },
                        {
                            "app": "2026-9843",
                            "hcad": "0530390000842",
                            "name": "Sample Non-HD Landmark Cycle 1",
                            "hd": "",
                            "atlas": {
                                "earliestYearBuilt": 1915,
                                "designations": ["1915 Red Book Site"],
                            },
                        },
                    ]
                },
                "2026-11-12": {
                    "items": [
                        {
                            "app": "2026-9842",
                            "hcad": "0530390000841",
                            "name": "Sample District Landmark Cycle 2",
                            "hd": "Heights",
                            "atlas": {"earliestYearBuilt": 1918, "designations": []},
                        },
                        {
                            "app": "2026-9844",
                            "hcad": "0530390000842",
                            "name": "Sample Non-HD Landmark Cycle 2",
                            "hd": "",
                            "atlas": {
                                "earliestYearBuilt": 1915,
                                "designations": ["1915 Red Book Site"],
                            },
                        },
                    ]
                },
            }
        },
        as_of_date_cst="2026-11-12",
        now_iso="2026-12-06T16:42:00Z",
    )
    by_pid = {row["parcel_id"]: row for row in bundle["parcels"]}
    assert "Protected Landmark" in by_pid["0530390000841"]["designation_summary"]
    assert "Heights" in by_pid["0530390000841"]["designation_summary"]
    assert by_pid["0530390000841"]["protection_level"] == "binding"

    assert by_pid["0530390000842"]["designation_summary"] == "Protected Landmark"
    assert by_pid["0530390000842"]["protection_level"] == "binding"


def test_phase0_unscreened_vacant_suggestion_and_binding_hd_guard() -> None:
    """Binding HD vacant lots surface vacant_binding_hd while undesignated/NRHP vacant lots suggest closed_vacant."""
    crockett = pmm.classify_unscreened_plat_suggestion(
        oldest_yr=0,
        designations=["City historic district (High First Ward Historic District)"],
        historic_district="High First Ward Historic District",
        is_confirmed_vacant=True,
    )
    assert crockett["suggestionKind"] == "vacant_binding_hd"
    assert crockett["suggestedTier"] == ""

    bare_hd = pmm.classify_unscreened_plat_suggestion(
        oldest_yr=0,
        historic_district="Old Sixth Ward",
        is_confirmed_vacant=True,
    )
    assert bare_hd["suggestionKind"] == "vacant_binding_hd"

    winton = pmm.classify_unscreened_plat_suggestion(
        oldest_yr=0,
        designations=[],
        is_confirmed_vacant=True,
    )
    assert winton["suggestionKind"] == "closed_vacant"
    assert winton["suggestedTier"] == ""

    nrhp_vacant = pmm.classify_unscreened_plat_suggestion(
        oldest_yr=0,
        designations=["National Register Historic District (Heights)"],
        is_confirmed_vacant=True,
    )
    assert nrhp_vacant["suggestionKind"] == "closed_vacant"


def test_phase0_winton_non_coercion_and_unified_decision_mapping() -> None:
    """Screener recommendations never coerce into confirmed tiers, and closed_not_relevant preserves saved/moved/altered/no_longer_threatened."""
    winton_rec = {
        "review_status": "assessed",
        "recommended_significance": "not_significant",
        "recommended_outcome": "closed_not_relevant",
        "significance_level": "",
        "advocacy_status": "monitoring",
        "outcome": "",
        "attention_override": "",
        "threat_stage": 3,
    }
    assert pmm.derive_legacy_tier_from_parcel(winton_rec) == ""
    assert pmm.resolve_confirmed_unified_outcome(winton_rec) == ""
    assert pmm.has_pending_screener_recommendation(winton_rec) is True

    mapped_lost_plat = pmm.map_unified_decision_to_parcel_fields(
        decision="closed_lost", significance="high", is_watchlist=False
    )
    assert mapped_lost_plat["outcome"] == "lost_before_review"
    assert mapped_lost_plat["attention_override"] == ""
    assert mapped_lost_plat["legacyTier"] == "4"
    assert pmm.resolve_confirmed_unified_outcome(mapped_lost_plat) == "closed_lost"

    mapped_lost_wl = pmm.map_unified_decision_to_parcel_fields(
        decision="closed_lost", significance="high", is_watchlist=True
    )
    assert mapped_lost_wl["outcome"] == "lost"

    for closed_out in ("saved", "no_longer_threatened", "moved", "altered"):
        mapped = pmm.map_unified_decision_to_parcel_fields(
            decision="closed_not_relevant", closed_outcome=closed_out, significance="high"
        )
        assert mapped["outcome"] == closed_out
        assert mapped["legacyTier"] == "3"
        assert pmm.derive_legacy_tier_from_parcel(mapped) == "3"


def test_phase0_screener_rbac_allowlist_and_no_historic_impact_precedence() -> None:
    """Python concurrent merge enforces the closed Screener allowlist and base_decision precedence for no_historic_impact."""
    for forbidden_key, val in [
        ("watch_property_id", "wl-1"),
        ("protection_level", "binding"),
        ("designation_summary", "Protected Landmark"),
        ("designation_note", "Staff internal note"),
        ("threat_stage", 5),
        ("unknown_col", "nope"),
    ]:
        res = pmm.merge_parcel_and_decision_concurrent(
            existing_parcel={"parcel_id": "0665300000001"},
            patch={"parcel_id": "0665300000001", forbidden_key: val},
            actor_role="screener",
        )
        assert res["ok"] is False
        assert res["forbiddenField"] == forbidden_key

    bad_rec_out = pmm.merge_parcel_and_decision_concurrent(
        existing_parcel={"parcel_id": "0665300000001"},
        patch={"parcel_id": "0665300000001", "recommended_outcome": "bogus_tier"},
        actor_role="screener",
    )
    assert bad_rec_out["ok"] is False

    campus_create = pmm.merge_parcel_and_decision_concurrent(
        existing_parcel=None,
        patch={"parcel_id": "CAMPUS:NEW_FORGED", "screening_notes": "nope"},
        actor_role="screener",
    )
    assert campus_create["ok"] is False
    assert campus_create["forbiddenField"] == "campus_group_id"

    campus_dismantle = pmm.merge_parcel_and_decision_concurrent(
        existing_parcel={"parcel_id": "CAMPUS:EXISTING", "campus_group_id": "CAMPUS:EXISTING"},
        patch={"replace_parcel_id": "CAMPUS:EXISTING", "parcel_id": "0665300000001"},
        actor_role="screener",
    )
    assert campus_dismantle["ok"] is False
    assert campus_dismantle["forbiddenField"] == "campus_group_id"

    ok_scr = pmm.merge_parcel_and_decision_concurrent(
        existing_parcel={"parcel_id": "0665300000001"},
        patch={
            "parcel_id": "0665300000001",
            "review_status": "assessed",
            "recommended_outcome": "closed_not_relevant",
            "threat_categories": ["Lot split"],
            "no_historic_impact": True,
            "building_summary": "Vacant lot.",
            "waiting_state_json": {
                "waitingForDocs": True,
                "waitingSinceIso": "2026-12-08T18:00:00Z",
                "waitingDocSnapshot": {"hasPlatPdf": False, "hasNoticePdf": False},
                "heldCycleKey": "2026-12-10",
                "heldAppNo": "2026-2001",
            },
        },
        actor_role="screener",
    )
    assert ok_scr["ok"] is True
    assert ok_scr["parcel"]["recommended_outcome"] == "closed_not_relevant"
    assert ok_scr["parcel"]["no_historic_impact"] is True
    assert ok_scr["parcel"]["threat_categories"] == ""
    assert '"heldCycleKey":"2026-12-10"' in ok_scr["parcel"]["waiting_state_json"]
    assert '"heldAppNo":"2026-2001"' in ok_scr["parcel"]["waiting_state_json"]

    scr_high_only = pmm.merge_parcel_and_decision_concurrent(
        existing_parcel={"parcel_id": "0665300000001", "hcad_num": "0665300000001", "year_built": 1930, "no_historic_impact": True},
        existing_decision={"parcel_id": "0665300000001", "no_historic_impact": False},
        patch={
            "parcel_id": "0665300000001",
            "review_status": "assessed",
            "recommended_significance": "high",
            "super_neighborhood": "INDEPENDENCE HEIGHTS",
            "next_hearing_date_cst": "2026-12-17",
        },
        actor_role="screener",
        now_iso="2026-12-08T18:00:00Z",
    )
    assert scr_high_only["ok"] is True
    assert scr_high_only["parcel"]["no_historic_impact"] is False
    assert "area:priority:independence_heights" in scr_high_only["parcel"]["area_ids"]
    assert pmm.derive_legacy_tier_from_parcel(scr_high_only["parcel"]) == ""


def test_phase0_differential_python_js_model_parity() -> None:
    """Differential probe confirms 1:1 behavioral parity between Python and JS Phase 0 helpers."""
    winton_rec = {
        "review_status": "assessed",
        "recommended_significance": "not_significant",
        "recommended_outcome": "closed_not_relevant",
        "significance_level": "",
        "advocacy_status": "monitoring",
        "outcome": "",
        "attention_override": "",
        "threat_stage": 3,
    }
    crockett = pmm.classify_unscreened_plat_suggestion(
        oldest_yr=0,
        designations=["City historic district (High First Ward Historic District)"],
        historic_district="High First Ward Historic District",
        is_confirmed_vacant=True,
    )
    winton = pmm.classify_unscreened_plat_suggestion(oldest_yr=0, designations=[], is_confirmed_vacant=True)
    mapped_lost_plat = pmm.map_unified_decision_to_parcel_fields(
        decision="closed_lost", significance="high", is_watchlist=False
    )
    mapped_moved = pmm.map_unified_decision_to_parcel_fields(
        decision="closed_not_relevant", closed_outcome="moved", significance="high"
    )
    node_bin = shutil.which("node") or "node"
    js_model_url = (REPO_ROOT / "app" / "js" / "parcelMonitoringModel.js").as_uri()
    js_probe = f"""
import {{
  classifyUnscreenedPlatSuggestion,
  deriveLegacyTierFromParcel,
  hasPendingScreenerRecommendation,
  mapUnifiedDecisionToParcelFields,
  normalizeThreatCategoryKeys,
  normalizeWaitingStateJson,
  resolveConfirmedUnifiedOutcome,
}} from {json.dumps(js_model_url)};
const out = {{
  crockett: classifyUnscreenedPlatSuggestion({{
    oldestYr: 0,
    designations: ["City historic district (High First Ward Historic District)"],
    historicDistrict: "High First Ward Historic District",
    isConfirmedVacant: true,
  }}),
  winton: classifyUnscreenedPlatSuggestion({{ oldestYr: 0, designations: [], isConfirmedVacant: true }}),
  wintonTier: deriveLegacyTierFromParcel({json.dumps(winton_rec)}),
  wintonPending: hasPendingScreenerRecommendation({json.dumps(winton_rec)}),
  lostPlat: mapUnifiedDecisionToParcelFields({{ decision: "closed_lost", significance: "high", isWatchlist: false }}),
  movedClosed: mapUnifiedDecisionToParcelFields({{ decision: "closed_not_relevant", closedOutcome: "moved", significance: "high" }}),
  threats: normalizeThreatCategoryKeys(["Significant building threatened", "variance_dpv"]),
  waitJson: normalizeWaitingStateJson({{ waitingForDocs: true, waitingSinceIso: "2026-12-08T18:00:00Z", waitingDocSnapshot: {{ hasPlatPdf: true, hasNoticePdf: false }} }}),
  confLost: resolveConfirmedUnifiedOutcome({json.dumps(mapped_lost_plat)}),
}};
console.log(JSON.stringify(out));
"""
    proc = subprocess.run([node_bin, "--input-type=module", "-e", js_probe], capture_output=True, text=True, check=True)
    js_res = json.loads(proc.stdout.strip())
    assert js_res["crockett"] == crockett
    assert js_res["winton"] == winton
    assert js_res["wintonTier"] == ""
    assert js_res["wintonPending"] is True
    assert js_res["lostPlat"] == mapped_lost_plat
    assert js_res["movedClosed"] == mapped_moved
    assert js_res["threats"] == pmm.normalize_threat_category_keys(["Significant building threatened", "variance_dpv"])
    assert js_res["waitJson"] == pmm.normalize_waiting_state_json({
        "waitingForDocs": True,
        "waitingSinceIso": "2026-12-08T18:00:00Z",
        "waitingDocSnapshot": {"hasPlatPdf": True, "hasNoticePdf": False},
    })
    assert js_res["confLost"] == "closed_lost"


def test_phase0_public_bundle_gate_strips_and_flags_private_keys(tmp_path: Path) -> None:
    """PublicBundleGate strips and flags every newly added Phase 0 private plat item key."""
    for leaked_key in (
        "recommendedOutcome",
        "threatCategories",
        "noHistoricImpact",
        "buildingSummary",
        "designationNote",
        "waitingState",
    ):
        leaked_plat = {
            "cycleKey": "2026-12-17",
            "items": [{"app": "2026-9999", leaked_key: "PRIVATE_VALUE"}],
            "cycles": {"2026-12-17": {"items": [{"app": "2026-9999", leaked_key: "PRIVATE_VALUE"}]}},
        }
        cleaned = pbg.sanitize_public_plat_agenda_dataset(leaked_plat)
        assert leaked_key not in cleaned["items"][0], f"sanitize_public_plat_agenda_dataset kept {leaked_key}"
        assert leaked_key not in cleaned["cycles"]["2026-12-17"]["items"][0]
        fake_repo = tmp_path / f"repo_{leaked_key}"
        data_dir = fake_repo / "app" / "public" / "data"
        data_dir.mkdir(parents=True, exist_ok=True)
        (data_dir / "plat_agenda_monitor.json").write_text(json.dumps(leaked_plat), encoding="utf-8")
        vios = pbg.validate_public_bundle_zero_leaks(fake_repo)
        assert any(leaked_key in v for v in vios), f"PublicBundleGate failed to flag leaked key {leaked_key}"


def test_phase0_python_screener_campus_decision_rekey_and_explicit_closed_lost_outcome() -> None:
    """Screener cannot re-key a CAMPUS:* Decision via replace_parcel_id, and explicit closed_outcome wins."""
    campus_decision_rekey = pmm.merge_parcel_and_decision_concurrent(
        existing_parcel={"parcel_id": "0665300000022", "hcad_num": "0665300000022"},
        existing_decision={"parcel_id": "CAMPUS:HISTORIC_QUAD", "decision_id": "DEC:CAMPUS:HISTORIC_QUAD"},
        patch={
            "parcel_id": "0665300000022",
            "replace_parcel_id": "CAMPUS:HISTORIC_QUAD",
            "screening_notes": "Attempted re-key",
        },
        actor_role="screener",
    )
    assert campus_decision_rekey["ok"] is False
    assert campus_decision_rekey["forbiddenField"] == "campus_group_id"

    explicit_lost_before = pmm.map_unified_decision_to_parcel_fields(
        decision="closed_lost",
        significance="high",
        is_watchlist=True,
        closed_outcome="lost_before_review",
    )
    assert explicit_lost_before["outcome"] == "lost_before_review"
    assert explicit_lost_before["legacyTier"] == "4"

    explicit_lost = pmm.map_unified_decision_to_parcel_fields(
        decision="closed_lost",
        significance="high",
        is_watchlist=False,
        closed_outcome="lost",
    )
    assert explicit_lost["outcome"] == "lost"
    assert explicit_lost["legacyTier"] == "4"


def test_phase0_python_empty_decision_cells_fallback_and_campus_canonicalization() -> None:
    """Empty '' Google Sheets Decisions cells fall back to Parcels, and Screener CAMPUS updates match Code.cjs."""
    merged = pmm.merge_parcel_and_decision_concurrent(
        existing_parcel={
            "parcel_id": "0665300000055",
            "review_status": "assessed",
            "significance_level": "high",
            "significance_basis": "architecture",
            "contributing_override": "contributing",
            "integrity": "good",
            "advocacy_status": "active_advocacy",
            "outcome": "saved",
            "attention_override": "act",
            "building_summary": "1929 stucco bungalow",
            "designation_note": "Staff internal lead",
            "threat_categories": "building_threatened",
            "recommended_outcome": "watch",
        },
        existing_decision={
            "decision_id": "DEC:0665300000055",
            "parcel_id": "0665300000055",
            "review_status": "",
            "significance_level": "",
            "significance_basis": "",
            "contributing_override": "",
            "integrity": "",
            "advocacy_status": "",
            "outcome": "",
            "attention_override": "",
            "building_summary": "",
            "designation_note": "",
            "threat_categories": "",
            "recommended_outcome": "",
            "no_historic_impact": "",
        },
        patch={"parcel_id": "0665300000055", "screening_notes": "Partial update"},
        actor_role="staff",
    )
    assert merged["ok"] is True
    assert merged["parcel"]["review_status"] == "assessed"
    assert merged["parcel"]["significance_level"] == "high"
    assert merged["parcel"]["contributing_override"] == "contributing"
    assert merged["parcel"]["advocacy_status"] == "active_advocacy"
    assert merged["parcel"]["outcome"] == "saved"
    assert merged["parcel"]["attention_override"] == "act"
    assert merged["parcel"]["building_summary"] == "1929 stucco bungalow"
    assert merged["parcel"]["designation_note"] == "Staff internal lead"
    assert merged["parcel"]["threat_categories"] == "building_threatened"
    assert merged["parcel"]["recommended_outcome"] == "watch"

    # Migrated Tier 2 parcel resolves to watch (parity with derive_legacy_tier_from_parcel)
    migrated_t2 = {
        "review_status": "assessed",
        "significance_level": "moderate",
        "advocacy_status": "monitoring",
        "outcome": "",
        "attention_override": "",
        "protection_level": "none",
        "threat_stage": 3,
    }
    assert pmm.derive_legacy_tier_from_parcel(migrated_t2) == "2"
    assert pmm.resolve_confirmed_unified_outcome(migrated_t2) == "watch"
    assert pmm.has_pending_screener_recommendation({**migrated_t2, "recommended_outcome": "watch"}) is False
    assert pmm.has_pending_screener_recommendation({**migrated_t2, "recommended_outcome": "act"}) is True

    # Re-keying prioritizes patch.parcel_id and updates decision_id (Code.cjs parity)
    rekeyed = pmm.merge_parcel_and_decision_concurrent(
        existing_parcel={"parcel_id": "UNPARCELED:2026-1001"},
        existing_decision={"decision_id": "DEC:UNPARCELED:2026-1001", "parcel_id": "UNPARCELED:2026-1001"},
        patch={
            "parcel_id": "0123456789012",
            "replace_parcel_id": "UNPARCELED:2026-1001",
            "hcad_num": "0123456789012",
        },
        actor_role="staff",
    )
    assert rekeyed["ok"] is True
    assert rekeyed["parcel"]["parcel_id"] == "0123456789012"
    assert rekeyed["decision"]["parcel_id"] == "0123456789012"
    assert rekeyed["decision"]["decision_id"] == "DEC:0123456789012"

    implicit_campus = pmm.merge_parcel_and_decision_concurrent(
        existing_parcel={
            "parcel_id": "0111111111111",
            "campus_group_id": "CAMPUS:ST_JOHN",
            "hcad_num": "0111111111111",
        },
        existing_decision={"parcel_id": "campus:st-john"},
        patch={"screening_notes": "Standing campus building"},
        actor_role="screener",
    )
    assert implicit_campus["ok"] is True

    canonical_campus = pmm.merge_parcel_and_decision_concurrent(
        existing_parcel={
            "parcel_id": "CAMPUS:ST_JOHN",
            "campus_group_id": "CAMPUS:ST_JOHN",
            "hcad_num": "0111111111111",
        },
        existing_decision={"parcel_id": "CAMPUS:ST_JOHN"},
        patch={
            "parcel_id": "campus:st-john",
            "replace_parcel_id": "campus:st-john",
            "screening_notes": "Canonical match",
        },
        actor_role="screener",
    )
    assert canonical_campus["ok"] is True


def test_phase0_python_map_unified_decision_preserves_watch_during_urgent_hearing_stage0() -> None:
    """Python and JS map_unified_decision_to_parcel_fields match on urgent-hearing Watch/Act boundaries."""
    import datetime as dt

    # Exact hearingUrgentWindowDays boundary: 14 days away is urgent -> "watch", 15 days is non-urgent -> ""
    watch_day14 = pmm.map_unified_decision_to_parcel_fields(
        decision="watch",
        significance="moderate",
        protection_level="none",
        threat_stage=0,
        as_of_date_cst="2026-12-09",
        next_hearing_date_cst="2026-12-23",
    )
    assert watch_day14["review_status"] == "assessed"
    assert watch_day14["advocacy_status"] == "monitoring"
    assert watch_day14["attention_override"] == "watch"

    watch_day15 = pmm.map_unified_decision_to_parcel_fields(
        decision="watch",
        significance="moderate",
        protection_level="none",
        threat_stage=0,
        as_of_date_cst="2026-12-09",
        next_hearing_date_cst="2026-12-24",
    )
    assert watch_day15["attention_override"] == ""

    # Omitted as_of_date_cst must default to today's Chicago date (not "") so near-future hearings stay Watch
    near_future_ymd = pmm.to_chicago_calendar_date(
        (dt.datetime.now(dt.timezone.utc) + dt.timedelta(days=5)).isoformat()
    )
    watch_default_as_of = pmm.map_unified_decision_to_parcel_fields(
        decision="watch",
        significance="moderate",
        protection_level="none",
        threat_stage=0,
        next_hearing_date_cst=near_future_ymd,
    )
    assert watch_default_as_of["attention_override"] == "watch"

    act_urgent_stage0 = pmm.map_unified_decision_to_parcel_fields(
        decision="act",
        significance="high",
        protection_level="none",
        threat_stage=0,
        as_of_date_cst="2026-12-09",
        next_hearing_date_cst="2026-12-23",
    )
    assert act_urgent_stage0["attention_override"] == "act"

    # Direct JS/Python parity check across all 4 urgent-hearing boundary cases
    node_bin = shutil.which("node") or "node"
    js_model_url = (REPO_ROOT / "app" / "js" / "parcelMonitoringModel.js").as_uri()
    js_probe = f"""
import {{ mapUnifiedDecisionToParcelFields }} from {json.dumps(js_model_url)};
console.log(JSON.stringify({{
  watchDay14: mapUnifiedDecisionToParcelFields({{ decision: "watch", significance: "moderate", protectionLevel: "none", threatStage: 0, asOfDateCst: "2026-12-09", nextHearingDateCst: "2026-12-23" }}),
  watchDay15: mapUnifiedDecisionToParcelFields({{ decision: "watch", significance: "moderate", protectionLevel: "none", threatStage: 0, asOfDateCst: "2026-12-09", nextHearingDateCst: "2026-12-24" }}),
  watchDefaultAsOf: mapUnifiedDecisionToParcelFields({{ decision: "watch", significance: "moderate", protectionLevel: "none", threatStage: 0, nextHearingDateCst: {json.dumps(near_future_ymd)} }}),
  actUrgentStage0: mapUnifiedDecisionToParcelFields({{ decision: "act", significance: "high", protectionLevel: "none", threatStage: 0, asOfDateCst: "2026-12-09", nextHearingDateCst: "2026-12-23" }}),
}}));
"""
    proc = subprocess.run([node_bin, "--input-type=module", "-e", js_probe], capture_output=True, text=True, check=True)
    js_out = json.loads(proc.stdout.strip())
    assert js_out["watchDay14"] == watch_day14
    assert js_out["watchDay15"] == watch_day15
    assert js_out["watchDefaultAsOf"] == watch_default_as_of
    assert js_out["actUrgentStage0"] == act_urgent_stage0


@pytest.mark.parametrize(
    ("raw_name", "expected"),
    [
        ("BOULEVARD OAKS N.R.", "Boulevard Oaks N.R."),
        ("FREEDMEN'S TOWN N.R.", "Freedmen's Town N.R."),
        ("HOUSTON HEIGHTS MRA", "Houston Heights MRA"),
        ("MAIN STREET/MARKET SQUARE N.R.", "Main Street / Market Square N.R."),
        ("O'CONNOR (EAST) HD", "O'Connor (East) HD"),
        ("MID-CENTURY N.R.", "Mid-Century N.R."),
        ("WEST ELEVENTH PLACE N.R.", "West Eleventh Place N.R."),
        ("Custom Mixed District", "Custom Mixed District"),
        ("", None),
    ],
)
def test_seed_priority_and_candidate_areas_formats_nrhp_names_in_title_case(
    raw_name: str, expected: str | None
) -> None:
    """Seeding candidate areas formats ALL-CAPS NRHP overlay labels to Title Case while preserving acronyms."""
    rows = mpm.seed_priority_and_candidate_areas(
        overlays_data={
            "historic_districts": {"features": []},
            "nrhp_districts": {"features": [{"properties": {"name": raw_name}}]},
        }
    )
    candidate_names = [r["name"] for r in rows if str(r.get("area_id") or "").startswith("area:candidate:nrhp:")]
    if expected is None:
        assert candidate_names == []
    else:
        assert candidate_names == [expected]

