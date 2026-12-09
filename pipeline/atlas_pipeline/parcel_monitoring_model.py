"""Canonical Parcel-Centered Preservation Monitoring Model (Python 3.12+ Stdlib).

Pure, zero-network domain model backed by `contracts/monitoring_schema_contract.json` and
maintained in 1:1 behavioral parity with `app/js/parcelMonitoringModel.js`.

Why separate Significance, Protection, Threat Stage, Advocacy Status, and Outcome:
  Legacy Tiers 1..4 conflated architectural/cultural importance with immediacy of loss and
  case disposition, forcing reviewers to re-tier repeated plat filings and mixing historic
  demolitions ("lost") with vacant/non-historic parcels ("not_relevant"). Recording
  Significance once per parcel allows Attention Level ("act" | "watch" | "record") to
  recalculate automatically as filings arrive.
"""

from __future__ import annotations

from collections.abc import Iterable
import datetime as dt
import json
import math
from pathlib import Path
import re
from typing import Any
from zoneinfo import ZoneInfo

CONTRACT_PATH = Path(__file__).resolve().parent / "contracts" / "monitoring_schema_contract.json"
MONITORING_SCHEMA_CONTRACT: dict[str, Any] = json.loads(CONTRACT_PATH.read_text(encoding="utf-8"))

_TERMINAL_OUTCOMES_SET = frozenset(MONITORING_SCHEMA_CONTRACT["enums"]["terminalOutcomes"])
_VALID_ATTENTION_SET = frozenset(MONITORING_SCHEMA_CONTRACT["enums"]["attentionLevels"])
_VALID_SIGNIFICANCE_SET = frozenset(MONITORING_SCHEMA_CONTRACT["enums"]["significanceLevels"])
_VALID_REVIEW_STATUS_SET = frozenset(MONITORING_SCHEMA_CONTRACT["enums"]["reviewStatuses"])
_VALID_BASIS_SET = frozenset(MONITORING_SCHEMA_CONTRACT["enums"]["significanceBases"])
_VALID_CONTRIBUTING_SET = frozenset(MONITORING_SCHEMA_CONTRACT["enums"]["contributingStatuses"])
_VALID_INTEGRITY_SET = frozenset(MONITORING_SCHEMA_CONTRACT["enums"]["integrityGrades"])
_VALID_PROTECTION_SET = frozenset(MONITORING_SCHEMA_CONTRACT["enums"]["protectionLevels"])
_VALID_ADVOCACY_SET = frozenset(MONITORING_SCHEMA_CONTRACT["enums"]["advocacyStatuses"])
_VALID_OUTCOME_SET = frozenset(MONITORING_SCHEMA_CONTRACT["enums"]["outcomes"])
_TIER3_CLOSED_OUTCOMES_SET = frozenset(
    MONITORING_SCHEMA_CONTRACT["enums"].get("tier3ClosedOutcomes") or ()
)
_VALID_RECOMMENDED_OUTCOME_SET = frozenset(
    MONITORING_SCHEMA_CONTRACT["enums"].get("recommendedOutcomes") or ()
)
_VALID_THREAT_CATEGORY_SET = frozenset(
    MONITORING_SCHEMA_CONTRACT["enums"].get("threatCategoryKeys") or ()
)
_THREAT_CATEGORY_LEGACY_ALIASES: dict[str, str] = dict(
    MONITORING_SCHEMA_CONTRACT["enums"].get("threatCategoryLegacyAliases") or {}
)

_PIPELINE_MACHINE_PARCEL_COLS = frozenset(
    MONITORING_SCHEMA_CONTRACT["columnOwnership"]["pipelineMachineOwnedParcelCols"]
)
_SCREENER_DECISION_COLS = frozenset(
    MONITORING_SCHEMA_CONTRACT["columnOwnership"]["screenerWritableDecisionCols"]
)
_STAFF_ONLY_DECISION_COLS = frozenset(
    MONITORING_SCHEMA_CONTRACT["columnOwnership"]["staffOnlyDecisionCols"]
)
_SCREENER_WRITABLE_PARCEL_META_COLS = frozenset(
    MONITORING_SCHEMA_CONTRACT["columnOwnership"].get("screenerWritableParcelMetaCols") or ()
)
_STAFF_ONLY_PARCEL_META_COLS = frozenset(
    MONITORING_SCHEMA_CONTRACT["columnOwnership"].get("staffOnlyParcelMetaCols") or ()
)
_SCREENER_ALLOWED_ROUTING_PATCH_KEYS = frozenset(
    MONITORING_SCHEMA_CONTRACT["columnOwnership"].get("screenerAllowedRoutingPatchKeys") or ()
)
_BUILDING_SUMMARY_MAX_CHARS = int(MONITORING_SCHEMA_CONTRACT.get("buildingSummaryMaxChars") or 4000)
_DESIGNATION_NOTE_MAX_CHARS = int(MONITORING_SCHEMA_CONTRACT.get("designationNoteMaxChars") or 2000)

_CORP_NOISE_TOKENS_RE = re.compile(
    r"\b(?:LLC|L\s*L\s*C|INC|INCORPORATED|CORP|CORPORATION|LTD|LIMITED|LP|L\s*P|LLP|CO|COMPANY|PROPERTIES|INVESTMENTS|HOLDINGS|GROUP|TRUST|ESTATE\s+OF|ET\s+AL)\b",
    re.IGNORECASE,
)
_CHICAGO_TZ = ZoneInfo("America/Chicago")


def sanitize_monitoring_text(raw_val: Any) -> str:
    if raw_val is None:
        return ""
    return (
        str(raw_val)
        .replace(" \u2014 ", " - ")
        .replace("\u2014", "-")
        .replace(" \u2013 ", " - ")
        .replace("\u2013", "-")
        .strip()
    )


def parse_monitoring_bool(raw_val: Any) -> bool:
    return raw_val is True or sanitize_monitoring_text(raw_val).lower() == "true"


def _has_explicit_monitoring_bool(raw_val: Any) -> bool:
    return raw_val is True or raw_val is False or sanitize_monitoring_text(raw_val).lower() in ("true", "false")


_PLACEHOLDER_DESIGNATION_RE = re.compile(r"^(?:none|none\s+found|not\s+checked\s+yet)$", re.IGNORECASE)


def is_placeholder_or_empty_designation(raw_val: Any = "") -> bool:
    s = sanitize_monitoring_text(raw_val)
    return not s or bool(_PLACEHOLDER_DESIGNATION_RE.match(s))


def is_closed_outcome_compatible_with_decision(decision: str = "", outcome: str = "") -> bool:
    dec = sanitize_monitoring_text(decision).lower()
    out = sanitize_monitoring_text(outcome).lower()
    if not out:
        return False
    if dec == "closed_lost":
        return out in ("lost", "lost_before_review")
    if dec == "closed_not_relevant":
        return out == "not_relevant" or out in _TIER3_CLOSED_OUTCOMES_SET
    return False


def resolve_default_closed_outcome(
    *,
    decision: str = "",
    existing_outcome: str = "",
    is_watchlist: bool = False,
) -> str:
    dec = sanitize_monitoring_text(decision).lower()
    existing = sanitize_monitoring_text(existing_outcome).lower()
    if dec == "closed_lost":
        if is_closed_outcome_compatible_with_decision("closed_lost", existing):
            return existing
        return "lost" if is_watchlist else "lost_before_review"
    if dec == "closed_not_relevant":
        if is_closed_outcome_compatible_with_decision("closed_not_relevant", existing):
            return existing
        return "not_relevant"
    if dec == "closed":
        if existing and existing in _VALID_OUTCOME_SET:
            return existing
        return "not_relevant"
    return ""


def _pick_merged_decision_value(
    patch_obj: dict[str, Any] | None,
    base_decision: dict[str, Any] | None,
    base_parcel: dict[str, Any] | None,
    key: str,
    default: str = "",
) -> Any:
    if patch_obj is not None and key in patch_obj and patch_obj[key] is not None:
        return patch_obj[key]
    if (
        base_decision is not None
        and key in base_decision
        and base_decision[key] is not None
        and str(base_decision[key]).strip() != ""
    ):
        return base_decision[key]
    if (
        base_parcel is not None
        and key in base_parcel
        and base_parcel[key] is not None
        and str(base_parcel[key]).strip() != ""
    ):
        return base_parcel[key]
    return default


def _pick_merged_bool_value(
    patch_obj: dict[str, Any] | None,
    base_decision: dict[str, Any] | None,
    base_parcel: dict[str, Any] | None,
    key: str,
    default: bool = False,
) -> bool:
    if patch_obj is not None and key in patch_obj and patch_obj[key] is not None:
        return parse_monitoring_bool(patch_obj[key])
    if base_decision is not None and _has_explicit_monitoring_bool(base_decision.get(key)):
        return parse_monitoring_bool(base_decision.get(key))
    if base_parcel is not None and _has_explicit_monitoring_bool(base_parcel.get(key)):
        return parse_monitoring_bool(base_parcel.get(key))
    return bool(default)


def compute_public_plat_suggested_tier(
    *,
    oldest_yr: int,
    designations: Iterable[str] = (),
    flags: Iterable[str] = (),
    super_n: str = "",
    is_confirmed_vacant: bool = False,
) -> str:
    """Compute automated public pre-screen plat tier strictly from public Atlas facts."""
    desig_list = [d for d in designations if d]
    flag_set = set(flags or ())
    norm_sn = str(super_n or "").strip().upper()
    older_ring = frozenset(MONITORING_SCHEMA_CONTRACT["olderRingSuperNeighborhoods"])
    min_yr = int(MONITORING_SCHEMA_CONTRACT["minStandingYear"])
    default_cutoff = int(MONITORING_SCHEMA_CONTRACT["defaultAgeCutoffYear"])

    if is_confirmed_vacant and oldest_yr == 0 and not desig_list:
        return "3"
    if desig_list:
        return "1"
    if "dpv" in flag_set:
        return (
            "1"
            if ((min_yr <= oldest_yr <= default_cutoff) or (norm_sn in older_ring))
            else "2"
        )
    if min_yr <= oldest_yr <= 1965 and (
        "hearing" in flag_set
        or "variance" in flag_set
        or "split" in flag_set
        or "use" in flag_set
        or oldest_yr <= 1935
    ):
        return (
            "1"
            if ("hearing" in flag_set or "variance" in flag_set or oldest_yr <= 1935)
            else "2"
        )
    if min_yr <= oldest_yr <= default_cutoff:
        return "2"
    return ""


def classify_unscreened_plat_suggestion(
    *,
    oldest_yr: int = 0,
    designations: Any = (),
    historic_district: str = "",
    protection_level: str = "",
    is_confirmed_vacant: bool = False,
) -> dict[str, str]:
    """Phase 0 unscreened plat suggestion classifier matching JS `classifyUnscreenedPlatSuggestion` 1:1."""
    yr = _safe_int(oldest_yr)
    if not is_confirmed_vacant or yr > 0:
        return {"suggestedTier": "", "suggestionKind": "none", "reason": ""}
    desig_list = parse_delimited_list(designations)
    clean_hd = sanitize_monitoring_text(historic_district)
    clean_hd_low = clean_hd.lower()
    is_bare_coh_hd = bool(
        not is_placeholder_or_empty_designation(clean_hd)
        and not _RE_POTENTIAL_DISTRICT.search(clean_hd_low)
        and not _RE_NRHP_GENERIC.search(clean_hd_low)
    )
    combined = "; ".join([*desig_list, *([clean_hd] if clean_hd else [])])
    has_binding_hd = bool(
        is_bare_coh_hd
        or is_binding_historic_district_text(clean_hd)
        or is_binding_historic_district_text(combined)
    )
    explicit_prot = sanitize_monitoring_text(protection_level).lower()
    prot = (
        "binding"
        if explicit_prot == "binding"
        else classify_protection_level(combined, in_historic_district=has_binding_hd)
    )
    if prot == "binding":
        return {
            "suggestedTier": "",
            "suggestionKind": "vacant_binding_hd",
            "reason": (
                "Vacant lot in binding Historic District or Protected Landmark "
                "(infill / lot-split review)."
            ),
        }
    return {
        "suggestedTier": "",
        "suggestionKind": "closed_vacant",
        "reason": (
            "Confirmed vacant lot outside binding Historic Districts "
            "(suggested Closed / Not Relevant)."
        ),
    }


def normalize_threat_category_keys(raw_val: Any) -> list[str]:
    """Normalize multi-select threat category keys matching JS `normalizeThreatCategoryKeys` 1:1."""
    out: list[str] = []
    for tok in parse_delimited_list(raw_val, split_array_elements=True):
        low = tok.lower()
        mapped = low if low in _VALID_THREAT_CATEGORY_SET else _THREAT_CATEGORY_LEGACY_ALIASES.get(low, "")
        if mapped and mapped not in out:
            out.append(mapped)
    return out


def normalize_waiting_state_json(raw_val: Any) -> str:
    """Normalize compact `waiting_state_json` matching JS `normalizeWaitingStateJson` 1:1."""
    if not raw_val:
        return ""
    obj: Any = raw_val
    if isinstance(raw_val, str):
        trimmed = sanitize_monitoring_text(raw_val)
        if not trimmed:
            return ""
        try:
            obj = json.loads(trimmed)
        except Exception:
            return ""
    if not isinstance(obj, dict):
        return ""
    if not bool(obj.get("waitingForDocs")):
        return ""
    snap = obj.get("waitingDocSnapshot") if isinstance(obj.get("waitingDocSnapshot"), dict) else {}
    out_obj: dict[str, Any] = {
        "waitingForDocs": True,
        "waitingSinceIso": sanitize_monitoring_text(obj.get("waitingSinceIso") or ""),
        "waitingDocSnapshot": {
            "hasPlatPdf": bool(snap.get("hasPlatPdf")),
            "hasNoticePdf": bool(snap.get("hasNoticePdf")),
        },
    }
    held_cycle = sanitize_monitoring_text(obj.get("heldCycleKey") or "")
    held_app = sanitize_monitoring_text(obj.get("heldAppNo") or "")
    if held_cycle:
        out_obj["heldCycleKey"] = held_cycle
    if held_app:
        out_obj["heldAppNo"] = held_app
    return json.dumps(
        out_obj,
        separators=(",", ":"),
        ensure_ascii=False,
    )


def resolve_confirmed_unified_outcome(parcel: dict[str, Any] | None) -> str:
    """Derive Staff-confirmed unified disposition matching JS `resolveConfirmedUnifiedOutcome` 1:1."""
    if not isinstance(parcel, dict):
        return ""
    outcome = sanitize_monitoring_text(parcel.get("outcome")).lower()
    adv = sanitize_monitoring_text(parcel.get("advocacy_status")).lower()
    sig = sanitize_monitoring_text(parcel.get("significance_level")).lower()
    att_ov = sanitize_monitoring_text(parcel.get("attention_override")).lower()
    has_staff_confirmation = bool(
        sig or outcome or att_ov or adv in ("active_advocacy", "recording_only", "closed")
    )
    if not has_staff_confirmation:
        return ""
    if outcome in ("lost", "lost_before_review"):
        return "closed_lost"
    if outcome == "not_relevant" or adv == "closed":
        return "closed_not_relevant"
    if adv == "recording_only":
        return "record"
    if att_ov == "act" or adv == "active_advocacy":
        return "act"
    if att_ov == "watch":
        return "watch"
    if att_ov == "record":
        return "record"
    att = compute_attention_level({**parcel, "recommended_significance": ""})
    if att == "act":
        return "watch" if (sig == "moderate" and adv != "active_advocacy") else "act"
    if att == "watch":
        return "watch"
    return "record"


def has_pending_screener_recommendation(parcel: dict[str, Any] | None) -> bool:
    """Return True when a Screener recommendation awaits Staff confirmation (JS parity)."""
    if not isinstance(parcel, dict):
        return False
    rec_sig = sanitize_monitoring_text(parcel.get("recommended_significance")).lower()
    conf_sig = sanitize_monitoring_text(parcel.get("significance_level")).lower()
    rec_out = sanitize_monitoring_text(parcel.get("recommended_outcome")).lower()
    conf_out = resolve_confirmed_unified_outcome(parcel)
    if rec_sig and rec_sig != conf_sig:
        return True
    if rec_out and rec_out != conf_out:
        return True
    return False


def map_unified_decision_to_parcel_fields(
    *,
    decision: str = "",
    closed_outcome: str = "",
    significance: str = "",
    is_watchlist: bool = False,
    protection_level: str = "none",
    threat_stage: int = 3,
    next_hearing_date_cst: str = "",
    as_of_date_cst: str = "",
) -> dict[str, str]:
    """Map unified Phase 0 decision onto canonical fields + legacy Tier 1-4 (JS parity)."""
    dec = sanitize_monitoring_text(decision).lower()
    raw_closed_out = sanitize_monitoring_text(closed_outcome).lower()
    sig_raw = sanitize_monitoring_text(significance).lower()
    sig = sig_raw if sig_raw in _VALID_SIGNIFICANCE_SET else ""
    prot = sanitize_monitoring_text(protection_level).lower() or "none"
    stage = max(0, min(6, _safe_int(threat_stage)))
    clean_next_hearing = sanitize_monitoring_text(next_hearing_date_cst)
    effective_as_of = sanitize_monitoring_text(as_of_date_cst) or (
        to_chicago_calendar_date(dt.datetime.now(dt.timezone.utc).isoformat())
        if clean_next_hearing
        else ""
    )

    if dec == "act":
        eff_sig = sig if (sig and sig != "not_significant") else "high"
        # Intentionally omit temporary urgent-hearing options on `act` so an explicit Staff `Act`
        # confirmation on a `threat_stage == 0` parcel persists `attention_override: "act"`
        # durably rather than dropping to `"watch"` after the hearing window passes.
        natural_att = compute_attention_level(
            {
                "review_status": "assessed",
                "significance_level": eff_sig,
                "protection_level": prot,
                "threat_stage": stage,
                "advocacy_status": "active_advocacy",
                "outcome": "",
                "attention_override": "",
            }
        )
        return {
            "review_status": "assessed",
            "significance_level": eff_sig,
            "advocacy_status": "active_advocacy",
            "outcome": "",
            "attention_override": "" if natural_att == "act" else "act",
            "recommended_outcome": "",
            "legacyTier": "1",
        }
    if dec == "watch":
        eff_sig = sig if (sig and sig != "not_significant") else "moderate"
        # Include urgent-hearing context on `watch` so explicit Staff `Watch` persists
        # `attention_override: "watch"` when an upcoming hearing within `hearingUrgentWindowDays`
        # (14 days) would otherwise elevate a `threat_stage == 0` parcel back to `"act"`.
        natural_att = compute_attention_level(
            {
                "review_status": "assessed",
                "significance_level": eff_sig,
                "protection_level": prot,
                "threat_stage": stage,
                "advocacy_status": "monitoring",
                "outcome": "",
                "attention_override": "",
            },
            as_of_date_cst=effective_as_of if clean_next_hearing else "",
            next_hearing_date_cst=clean_next_hearing,
        )
        return {
            "review_status": "assessed",
            "significance_level": eff_sig,
            "advocacy_status": "monitoring",
            "outcome": "",
            "attention_override": "" if natural_att == "watch" else "watch",
            "recommended_outcome": "",
            "legacyTier": "2",
        }
    if dec == "record":
        return {
            "review_status": "assessed",
            "significance_level": sig or "not_significant",
            "advocacy_status": "recording_only",
            "outcome": "",
            "attention_override": "",
            "recommended_outcome": "",
            "legacyTier": "3",
        }
    if dec == "closed_lost" or (
        dec == "closed" and is_closed_outcome_compatible_with_decision("closed_lost", raw_closed_out)
    ):
        eff_lost_outcome = resolve_default_closed_outcome(
            decision="closed_lost",
            existing_outcome=raw_closed_out,
            is_watchlist=is_watchlist,
        )
        return {
            "review_status": "assessed",
            "significance_level": sig or "",
            "advocacy_status": "closed",
            "outcome": eff_lost_outcome,
            "attention_override": "",
            "recommended_outcome": "",
            "legacyTier": "4",
        }
    if dec in ("closed_not_relevant", "closed"):
        eff_out = resolve_default_closed_outcome(
            decision=dec,
            existing_outcome=raw_closed_out,
            is_watchlist=is_watchlist,
        )
        legacy_tier = "3" if eff_out in _TIER3_CLOSED_OUTCOMES_SET else "4"
        return {
            "review_status": "assessed",
            "significance_level": sig or ("not_significant" if eff_out == "not_relevant" else ""),
            "advocacy_status": "closed",
            "outcome": eff_out,
            "attention_override": "",
            "recommended_outcome": "",
            "legacyTier": legacy_tier,
        }
    return {
        "review_status": "not_reviewed",
        "significance_level": sig,
        "advocacy_status": "monitoring",
        "outcome": "",
        "attention_override": "",
        "recommended_outcome": "",
        "legacyTier": "",
    }


def to_chicago_calendar_date(raw_ts_or_date: Any) -> str:
    """Normalize an ISO timestamp or date string into `YYYY-MM-DD` in `America/Chicago`."""
    s = sanitize_monitoring_text(raw_ts_or_date)
    if not s:
        return ""
    if re.match(r"^\d{4}-\d{2}-\d{2}$", s):
        return s
    slash_m = re.match(r"^(\d{1,2})/(\d{1,2})/(\d{4})$", s)
    if slash_m:
        return f"{slash_m.group(3)}-{int(slash_m.group(1)):02d}-{int(slash_m.group(2)):02d}"
    iso_candidate = s[:-1] + "+00:00" if s.endswith("Z") else s
    try:
        parsed = dt.datetime.fromisoformat(iso_candidate)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=dt.timezone.utc)
        return parsed.astimezone(_CHICAGO_TZ).strftime("%Y-%m-%d")
    except ValueError:
        prefix_m = re.match(r"^(\d{4}-\d{2}-\d{2})", s)
        return prefix_m.group(1) if prefix_m else ""


def calendar_days_between(start_raw: Any, end_raw: Any) -> int | None:
    """Pure calendar-day delta (`end - start`) immune to DST hour transitions."""
    start_ymd = to_chicago_calendar_date(start_raw)
    end_ymd = to_chicago_calendar_date(end_raw)
    if not re.match(r"^\d{4}-\d{2}-\d{2}$", start_ymd) or not re.match(
        r"^\d{4}-\d{2}-\d{2}$", end_ymd
    ):
        return None
    d_start = dt.date.fromisoformat(start_ymd)
    d_end = dt.date.fromisoformat(end_ymd)
    return (d_end - d_start).days


def normalize_hcad13(raw_val: Any) -> str:
    base = re.sub(r"[\s\-]+", "", sanitize_monitoring_text(raw_val).split("#", 1)[0])
    if not re.match(r"^\d{10,13}$", base):
        return ""
    return base.zfill(13)


def parse_delimited_list(raw_val: Any, *, split_array_elements: bool = False) -> list[str]:
    if isinstance(raw_val, (list, tuple, set)):
        seen: list[str] = []
        for item in raw_val:
            if split_array_elements:
                for token in parse_delimited_list(item, split_array_elements=True):
                    if token and token not in seen:
                        seen.append(token)
            else:
                c = sanitize_monitoring_text(item)
                if c and c not in seen:
                    seen.append(c)
        return seen
    s = sanitize_monitoring_text(raw_val)
    if not s:
        return []
    out: list[str] = []
    for part in re.split(r"[;|,]+", s):
        c = part.strip()
        if c and c not in out:
            out.append(c)
    return out


def parse_related_hcads(raw_val: Any) -> list[str]:
    out: list[str] = []

    def _push(candidate: Any) -> None:
        norm = normalize_hcad13(candidate)
        if norm and norm not in out:
            out.append(norm)

    def _visit(val: Any) -> None:
        if isinstance(val, (list, tuple, set)):
            for item in val:
                _visit(item)
            return
        text = sanitize_monitoring_text(val)
        if not text:
            return
        for raw_part in re.split(r"[;|,]+", text):
            part = raw_part.strip()
            if not part:
                continue
            # Accept a single space-grouped 10-13 digit HCAD directly (e.g. "011 111 111 1111")
            # while still splitting multi-HCAD whitespace lists or "#suffix <next>" strings.
            has_hash_space = bool(re.search(r"#.*\s", part))
            direct = "" if has_hash_space else normalize_hcad13(part)
            if direct:
                if direct not in out:
                    out.append(direct)
                continue
            before_len = len(out)
            for tok in re.split(r"\s+", part):
                _push(tok)
            if has_hash_space and len(out) == before_len:
                _push(part)

    _visit(raw_val)
    return out


def is_campus_parcel_id(raw_val: Any) -> bool:
    return bool(re.match(r"^campus:", sanitize_monitoring_text(raw_val), re.I))


def is_unparceled_parcel_id(raw_val: Any) -> bool:
    return bool(re.match(r"^unparceled:", sanitize_monitoring_text(raw_val), re.I))


def _slugify_token(raw_val: Any, fallback: str = "UNKNOWN") -> str:
    slug = re.sub(r"[^A-Z0-9]+", "_", sanitize_monitoring_text(raw_val).upper()).strip("_")[:64]
    return slug or fallback


def mint_synthetic_unparceled_id(
    *, app_no: str = "", address: str = "", name: str = ""
) -> str:
    """Mint a deterministic synthetic `parcel_id` for zero-HCAD ETJ tracts or unplatted reserves."""
    clean_app = sanitize_monitoring_text(app_no)
    if clean_app:
        return f"UNPARCELED:APP_{_slugify_token(clean_app)}"
    clean_addr = sanitize_monitoring_text(address)
    if clean_addr:
        return f"UNPARCELED:ADDR_{_slugify_token(clean_addr)}"
    return f"UNPARCELED:NAME_{_slugify_token(name, 'ITEM')}"


def _norm_addr_key(addr: Any) -> str:
    cleaned = re.sub(r"[.,#]", " ", sanitize_monitoring_text(addr).upper())
    return re.sub(r"\s+", " ", cleaned).strip()


def canonicalize_campus_id(raw_val: Any, fallback: str = "UNKNOWN") -> str:
    cleaned = re.sub(r"^campus:", "", sanitize_monitoring_text(raw_val), flags=re.I).strip()
    return f"CAMPUS:{_slugify_token(cleaned, fallback)}"


def build_campus_parcel_index(parcels: Any) -> dict[str, dict[str, Any]]:
    """Build secondary `hcad_num -> campus_group_id` and perimeter-address indices."""
    by_parcel_id: dict[str, dict[str, Any]] = {}
    by_member_hcad: dict[str, str] = {}
    by_normalized_address: dict[str, str] = {}

    if isinstance(parcels, dict):
        items = list(parcels.values())
    elif isinstance(parcels, list):
        items = list(parcels)
    else:
        items = []

    def _sort_key(p: Any) -> tuple[int, str]:
        if not isinstance(p, dict):
            return (1, "")
        pid_raw = str(p.get("parcel_id") or "").strip()
        is_camp = is_campus_parcel_id(pid_raw) or bool(
            sanitize_monitoring_text(p.get("campus_group_id"))
        )
        return (0 if is_camp else 1, pid_raw)

    for p in sorted(items, key=_sort_key):
        if not isinstance(p, dict):
            continue
        raw_pid = sanitize_monitoring_text(p.get("parcel_id"))
        raw_camp = sanitize_monitoring_text(p.get("campus_group_id"))
        if raw_camp:
            pid = canonicalize_campus_id(raw_camp)
        elif is_campus_parcel_id(raw_pid):
            pid = canonicalize_campus_id(raw_pid)
        elif is_unparceled_parcel_id(raw_pid):
            pid = f"UNPARCELED:{raw_pid[11:].strip()}"
        else:
            pid = normalize_hcad13(raw_pid or p.get("hcad_num")) or raw_pid
        if not pid:
            continue
        by_parcel_id[pid] = p
        hcads = parse_related_hcads([p.get("hcad_num") or "", p.get("related_hcads") or ""])
        for hid in hcads:
            by_member_hcad.setdefault(hid, pid)
        for addr in [p.get("primary_address") or "", *parse_delimited_list(p.get("perimeter_addresses"))]:
            ak = _norm_addr_key(addr)
            if ak:
                by_normalized_address.setdefault(ak, pid)

    return {
        "byParcelId": by_parcel_id,
        "byMemberHcad": by_member_hcad,
        "byNormalizedAddress": by_normalized_address,
    }


def resolve_canonical_parcel_id(
    *,
    parcel_id: str = "",
    campus_group_id: str = "",
    hcad_ids: Any = None,
    app_no: str = "",
    address: str = "",
    name: str = "",
    campus_index: dict[str, dict[str, Any]] | None = None,
) -> str:
    explicit_campus = sanitize_monitoring_text(campus_group_id)
    if explicit_campus:
        return canonicalize_campus_id(explicit_campus)
    explicit_pid = sanitize_monitoring_text(parcel_id)
    if is_campus_parcel_id(explicit_pid):
        return canonicalize_campus_id(explicit_pid)
    if is_unparceled_parcel_id(explicit_pid):
        return f"UNPARCELED:{explicit_pid[11:].strip()}"
    explicit_hcad_13 = normalize_hcad13(explicit_pid) if explicit_pid else ""
    raw_hcad_inputs = [explicit_hcad_13 or explicit_pid] if explicit_pid else []
    if hcad_ids is not None:
        if isinstance(hcad_ids, (list, tuple)):
            raw_hcad_inputs.extend(hcad_ids)
        else:
            raw_hcad_inputs.append(hcad_ids)
    norm_hcads = parse_related_hcads(raw_hcad_inputs)
    if campus_index and "byMemberHcad" in campus_index:
        by_member = campus_index["byMemberHcad"]
        if explicit_hcad_13:
            explicit_mapped = by_member.get(explicit_hcad_13)
            if explicit_mapped:
                return explicit_mapped
            # An uncached replacement 13-digit parcel_id may still roll up into a CAMPUS:*
            # assemblage via a secondary member HCAD, but must never be hijacked by a stale
            # single-parcel row.
            for hid in norm_hcads:
                if hid == explicit_hcad_13:
                    continue
                mapped = by_member.get(hid)
                if is_campus_parcel_id(mapped):
                    return mapped
        else:
            for hid in norm_hcads:
                mapped = by_member.get(hid)
                if mapped:
                    return mapped
    if norm_hcads:
        return norm_hcads[0]
    if campus_index and "byNormalizedAddress" in campus_index and address:
        ak = _norm_addr_key(address)
        mapped_addr = campus_index["byNormalizedAddress"].get(ak)
        if mapped_addr:
            return mapped_addr
    return mint_synthetic_unparceled_id(app_no=app_no, address=address, name=name)


def _lookup_area_record(areas_by_id: Any, area_id: str) -> dict[str, Any] | None:
    if not areas_by_id or not area_id:
        return None
    if isinstance(areas_by_id, dict):
        rec = areas_by_id.get(area_id)
        return rec if isinstance(rec, dict) else None
    if isinstance(areas_by_id, list):
        for item in areas_by_id:
            if isinstance(item, dict) and item.get("area_id") == area_id:
                return item
    return None


CLEARED_AREA_IDS_SENTINEL = "none"


def is_explicit_cleared_area_ids(area_ids_raw: Any = "") -> bool:
    tokens = parse_delimited_list(area_ids_raw)
    return len(tokens) == 1 and tokens[0].lower() == CLEARED_AREA_IDS_SENTINEL


def _filter_active_area_ids(area_ids_raw: Any = "") -> list[str]:
    return [
        aid
        for aid in parse_delimited_list(area_ids_raw)
        if aid.lower() != CLEARED_AREA_IDS_SENTINEL
    ]


def resolve_effective_area_context(
    area_ids_raw: Any,
    areas_by_id: Any = None,
    default_cutoff_year: int = int(MONITORING_SCHEMA_CONTRACT["defaultAgeCutoffYear"]),
) -> dict[str, Any]:
    area_ids = _filter_active_area_ids(area_ids_raw)
    ranks: dict[str, int] = MONITORING_SCHEMA_CONTRACT["enums"]["priorityStatusRanks"]
    best_status = "outside"
    best_rank = 0
    max_cutoff = int(default_cutoff_year or MONITORING_SCHEMA_CONTRACT["defaultAgeCutoffYear"])
    matched_areas: list[dict[str, Any]] = []

    for aid in area_ids:
        rec = _lookup_area_record(areas_by_id, aid)
        if not rec:
            if aid.startswith("area:priority:") and best_rank < ranks["priority"]:
                best_status = "priority"
                best_rank = ranks["priority"]
            elif aid.startswith("area:candidate:") and best_rank < ranks["candidate"]:
                best_status = "candidate"
                best_rank = ranks["candidate"]
            elif best_rank < ranks["standard"]:
                best_status = "standard"
                best_rank = ranks["standard"]
            continue
        matched_areas.append(rec)
        st = sanitize_monitoring_text(rec.get("priority_status") or "standard").lower()
        r = ranks.get(st, ranks["standard"])
        if r > best_rank:
            best_rank = r
            best_status = st
        cutoff = _safe_int(rec.get("age_rule_cutoff_year"))
        dev_end = _safe_int(rec.get("dev_period_end"))
        eff_cutoff = max(cutoff, dev_end)
        if eff_cutoff > max_cutoff:
            max_cutoff = eff_cutoff

    return {
        "areaIds": area_ids,
        "matchedAreas": matched_areas,
        "inTrackedArea": best_rank > 0,
        "priorityStatus": best_status,
        "ageRuleCutoffYear": max_cutoff,
    }


def _normalize_area_match_key(raw_val: Any) -> str:
    cleaned = re.sub(r"[^A-Z0-9]+", " ", sanitize_monitoring_text(raw_val).upper()).strip()
    cleaned = re.sub(r"\s+", " ", cleaned)
    if not cleaned:
        return ""
    stripped = re.sub(r"^(?:GREATER|THE)\s+", "", cleaned)
    return re.sub(r"\s+AREA$", "", stripped).strip()


def infer_tracked_area_ids(
    *,
    super_neighborhood: Any = "",
    subdivision_name: Any = "",
    areas_by_id: Any = None,
) -> list[str]:
    """Infer canonical area_ids matching JS `inferTrackedAreaIds` 1:1 using contract aliases."""
    keys_by_area_id: dict[str, set[str]] = {}

    def _push(rec: Any) -> None:
        if not isinstance(rec, dict):
            return
        aid = sanitize_monitoring_text(rec.get("area_id") or "")
        if not aid:
            return
        raw_aliases = rec.get("aliases")
        labels: list[Any] = [rec.get("name") or ""]
        if isinstance(raw_aliases, (list, tuple)):
            labels.extend(raw_aliases)
        for label in labels:
            key = _normalize_area_match_key(label)
            if not key:
                continue
            keys_by_area_id.setdefault(aid, set()).add(key)

    if isinstance(areas_by_id, dict):
        for rec in areas_by_id.values():
            _push(rec)
    elif isinstance(areas_by_id, list):
        for rec in areas_by_id:
            _push(rec)
    for seed in MONITORING_SCHEMA_CONTRACT.get("priorityAreaSeeds") or []:
        _push(seed)
    if not keys_by_area_id:
        return []

    candidate_tokens = parse_delimited_list(
        super_neighborhood, split_array_elements=True
    ) + parse_delimited_list(subdivision_name, split_array_elements=True)
    candidate_keys = {k for k in (_normalize_area_match_key(t) for t in candidate_tokens) if k}
    if not candidate_keys:
        return []
    return [
        aid for aid, key_set in keys_by_area_id.items() if any(ck in key_set for ck in candidate_keys)
    ]


CLEARED_YEAR_BUILT_SENTINEL = 0


def is_explicit_cleared_year_built(raw_val: Any) -> bool:
    if raw_val is None or isinstance(raw_val, bool):
        return False
    return raw_val == 0 or str(raw_val).strip() == "0"


def _safe_int(val: Any) -> int:
    if val is None or val == "" or isinstance(val, bool):
        return 0
    try:
        f = float(val)
        return int(math.trunc(f)) if math.isfinite(f) else 0
    except (TypeError, ValueError):
        return 0


def parse_standing_year(raw_val: Any) -> int:
    """Parse a standing construction year in minStandingYear..maxStandingYear (0 otherwise),
    matching JS `parseStandingYear` 1:1."""
    yr_num = _safe_int(raw_val)
    min_yr = int(MONITORING_SCHEMA_CONTRACT["minStandingYear"])
    max_yr = int(MONITORING_SCHEMA_CONTRACT["maxStandingYear"])
    return yr_num if min_yr <= yr_num <= max_yr else 0


_RE_PROTECTED_LANDMARK = re.compile(r"\bprotected\s+landmark\b|\bplm\b")
_RE_CITY_LANDMARK = re.compile(r"\bcity\s+landmark\b")
_RE_CITY_HISTORIC_DISTRICT_EXPLICIT = re.compile(
    r"\bcity\s+historic\s+district\b|\bcoh\s+historic\s+district\b"
)
_RE_HISTORIC_DISTRICT_GENERIC = re.compile(r"\bhistoric\s+district\b")
_RE_POTENTIAL_DISTRICT = re.compile(r"\bpotential\b")
_RE_NRHP_GENERIC = re.compile(r"\bnational\s+register\b|\bnrhp\b")
_RE_RTHL = re.compile(r"\brecorded\s+texas\s+historic\s+landmark\b|\brthl\b")
_RE_SAL = re.compile(r"\bstate\s+antiquities\b|\bsal\b")


UNCHECKED_DESIGNATION = "Not checked yet"
EXPLICIT_NONE_DESIGNATION = "None found"
PLACEHOLDER_DESIGNATIONS = frozenset({
    "none",
    UNCHECKED_DESIGNATION.lower(),
    EXPLICIT_NONE_DESIGNATION.lower(),
})


def is_explicit_none_designation(raw_val: Any = "") -> bool:
    """Return True when raw_val matches the explicit human-checked 'None found' sentinel."""
    return sanitize_monitoring_text(raw_val).lower() == EXPLICIT_NONE_DESIGNATION.lower()


def is_placeholder_designation(raw_val: Any = "") -> bool:
    """Return True for non-substantive designation placeholders ('Not checked yet', 'None found', 'None')."""
    return sanitize_monitoring_text(raw_val).lower() in PLACEHOLDER_DESIGNATIONS


def is_binding_historic_district_text(raw_val: Any = "") -> bool:
    """Evaluate binding City Historic District regexes per delimited segment to prevent cross-bleed.

    Keep in parity with isBindingHistoricDistrictText (app/js/parcelMonitoringModel.js)
    and isBindingHistoricDistrictTextServer_ (apps_script/Code.cjs).
    """
    for raw_seg in parse_delimited_list(raw_val):
        seg = raw_seg.lower()
        if not seg or _RE_POTENTIAL_DISTRICT.search(seg):
            continue
        if _RE_CITY_HISTORIC_DISTRICT_EXPLICIT.search(seg):
            return True
        if _RE_HISTORIC_DISTRICT_GENERIC.search(seg) and not _RE_NRHP_GENERIC.search(seg):
            return True
    return False


def format_historic_district_designation(historic_district: Any = "") -> str:
    """Format a raw Historic District name into its canonical City Historic District label."""
    clean_hd = sanitize_monitoring_text(historic_district)
    if not clean_hd:
        return ""
    if _RE_CITY_HISTORIC_DISTRICT_EXPLICIT.search(clean_hd.lower()):
        return clean_hd
    return f"City historic district ({clean_hd})"


def strip_binding_historic_district_segments(raw_val: Any = "") -> str:
    """Strip binding City Historic District segments while keeping non-district designations intact."""
    kept = [
        seg
        for seg in parse_delimited_list(raw_val)
        if not is_binding_historic_district_text(seg)
    ]
    return "; ".join(kept)


def classify_protection_level(
    designation_summary: Any = "",
    *,
    in_historic_district: bool = False,
    is_protected_landmark: bool = False,
    is_city_landmark: bool = False,
    is_nrhp: bool = False,
) -> str:
    """Classify statutory protection under COH Code of Ordinances Ch. 33."""
    s = sanitize_monitoring_text(designation_summary).lower()
    if (
        is_protected_landmark
        or _RE_PROTECTED_LANDMARK.search(s)
        or in_historic_district
        or is_binding_historic_district_text(s)
    ):
        return "binding"
    if (
        is_city_landmark
        or is_nrhp
        or _RE_CITY_LANDMARK.search(s)
        or _RE_NRHP_GENERIC.search(s)
        or _RE_RTHL.search(s)
        or _RE_SAL.search(s)
    ):
        return "limited"
    return "none"


def compute_contributing_status(
    parcel: dict[str, Any], area_context: dict[str, Any] | None = None
) -> str:
    ov = sanitize_monitoring_text(parcel.get("contributing_override")).lower()
    if ov and ov in _VALID_CONTRIBUTING_SET:
        return ov
    outcome = sanitize_monitoring_text(parcel.get("outcome")).lower()
    if outcome in ("lost", "lost_before_review", "not_relevant"):
        return "non_contributing"
    ctx = area_context or resolve_effective_area_context(parcel.get("area_ids"))
    desig = sanitize_monitoring_text(parcel.get("designation_summary")).lower()
    in_district = bool(_RE_HISTORIC_DISTRICT_GENERIC.search(desig))
    if not ctx["inTrackedArea"] and not in_district:
        return "outside_area"
    yr = _safe_int(parcel.get("year_built"))
    if int(MONITORING_SCHEMA_CONTRACT["minStandingYear"]) <= yr <= int(ctx["ageRuleCutoffYear"]):
        return "contributing"
    return "non_contributing"


def normalize_party_comparison_key(raw_name: Any) -> str:
    cleaned = re.sub(r"[.,'\"()/\-]+", " ", sanitize_monitoring_text(raw_name).upper())
    cleaned = _CORP_NOISE_TOKENS_RE.sub(" ", cleaned)
    return re.sub(r"\s+", " ", cleaned).strip()


def detect_parcel_signal_flags(
    *,
    owner_of_record: str = "",
    party_names: Any = None,
    land_use_class: str = "",
    event_kinds: Any = None,
) -> list[str]:
    flags: list[str] = []
    owner_key = normalize_party_comparison_key(owner_of_record)
    owner_tokens = {t for t in owner_key.split(" ") if len(t) >= 3}
    parties = parse_delimited_list(party_names)

    if owner_tokens and parties:
        has_disjoint = False
        for p in parties:
            pk = normalize_party_comparison_key(p)
            if not pk or len(pk) < 3:
                continue
            if re.search(
                r"\b(?:SURVEY|SURVEYING|ENGINEERING|ENGINEERS|PLATTING)\b", p.upper()
            ):
                continue
            p_tokens = [t for t in pk.split(" ") if len(t) >= 3]
            if not p_tokens:
                continue
            if not any(tok in owner_tokens for tok in p_tokens):
                has_disjoint = True
                break
        if has_disjoint:
            flags.append("owner_applicant_mismatch")

    lu_upper = sanitize_monitoring_text(land_use_class).upper()
    if re.match(r"^(?:A\d|B\d|RESIDENTIAL|SINGLE[-\s]*FAMILY)", lu_upper):
        kinds_joined = " ".join(parse_delimited_list(event_kinds)).lower()
        if re.search(
            r"\b(?:tabc|liquor|tdlr|commercial|unrestricted_reserve|change_of_use|comptroller|tceq)\b",
            kinds_joined,
        ):
            flags.append("commercial_on_residential")

    return flags


def evaluate_historical_baseline_event(
    *,
    filing_date: Any = "",
    parcel_added_at: Any = "",
    as_of_date_cst: Any = "",
    max_age_days: int = int(MONITORING_SCHEMA_CONTRACT["historicalBaselineMaxAgeDays"]),
) -> bool:
    filing_ymd = to_chicago_calendar_date(filing_date)
    if not filing_ymd:
        return False
    added_ymd = to_chicago_calendar_date(parcel_added_at)
    if added_ymd and filing_ymd < added_ymd:
        return True
    ref_ymd = to_chicago_calendar_date(as_of_date_cst)
    if ref_ymd:
        age_days = calendar_days_between(filing_ymd, ref_ymd)
        if age_days is not None and age_days > max_age_days:
            return True
    return False


def map_agency_or_permit_to_threat_stage(
    *,
    source_agency: str = "",
    event_kind: str = "",
    summary_text: str = "",
    adverse: bool = True,
) -> int:
    if adverse is False:
        return 0
    agency_key = sanitize_monitoring_text(source_agency).lower()
    kind_lower = sanitize_monitoring_text(event_kind).lower()
    text_lower = f"{kind_lower} {sanitize_monitoring_text(summary_text).lower()}"

    if re.search(
        r"\b(?:building\s+demolition|type\s+sd\b|dangerous\s+building\s+demolition|type\s+4d\b|active\s+teardown|demolished\s+on\s+site|stage\s*5)\b",
        text_lower,
    ):
        return 5
    if re.search(
        r"\b(?:sewer\s+disconnect|12/4p|asbestos|dshs|dangerous\s+building|dondb|311\s+dangerous|stage\s*4)\b",
        text_lower,
    ):
        return 4
    if re.search(
        r"\b(?:replat|plat|variance|dpv|tabc|liquor|tdlr|tabs|plan\s+review|ilms|abandonment|tceq|comptroller|stage\s*3)\b",
        text_lower,
    ):
        return 3
    if re.search(
        r"\b(?:deed|ownership\s+change|recent\s+sale|new\s+llc|sos|stage\s*2)\b",
        text_lower,
    ):
        return 2
    if re.search(
        r"\b(?:for\s+sale|loopnet|listing|broker\s+sign|surplus|escrow|stage\s*1)\b",
        text_lower,
    ):
        return 1
    mapped = MONITORING_SCHEMA_CONTRACT["agencyThreatStageMap"].get(agency_key)
    return int(mapped) if isinstance(mapped, int) else 0


def compute_threat_stage_from_events(
    events: list[dict[str, Any]] | None = None, parcel: dict[str, Any] | None = None
) -> int:
    p = parcel or {}
    adv = sanitize_monitoring_text(p.get("advocacy_status")).lower()
    out = sanitize_monitoring_text(p.get("outcome")).lower()
    if adv == "closed" or out in _TERMINAL_OUTCOMES_SET:
        return 6
    max_stage = 0
    for ev in events or []:
        if not isinstance(ev, dict):
            continue
        if ev.get("is_historical_baseline") is True or str(
            ev.get("is_historical_baseline")
        ).lower() == "true":
            continue
        st = _safe_int(ev.get("threat_stage"))
        if 1 <= st <= 5 and st > max_stage:
            max_stage = st
    return max_stage


def advance_sweep_threat_stage(
    parcel: dict[str, Any] | None = None, candidate_stage: int = 0
) -> int:
    """Advance active sweep threat_stage (1..5) while retaining 6 on closed/terminal parcels and resetting stale 6 on reopened parcels."""
    p = parcel or {}
    adv = sanitize_monitoring_text(p.get("advocacy_status")).lower()
    out = sanitize_monitoring_text(p.get("outcome")).lower()
    cand = _safe_int(candidate_stage)
    if adv == "closed" or out in _TERMINAL_OUTCOMES_SET or cand == 6:
        return 6
    prev = _safe_int(p.get("threat_stage"))
    active_prev = prev if 1 <= prev <= 5 else 0
    active_cand = cand if 1 <= cand <= 5 else 0
    return max(active_prev, active_cand)


def _evaluate_attention(
    parcel: dict[str, Any],
    *,
    as_of_date_cst: str = "",
    next_hearing_date_cst: str = "",
    areas_by_id: Any = None,
) -> tuple[str, str]:
    """Single source of truth for deterministic Attention Level + human explanation."""
    override = sanitize_monitoring_text(parcel.get("attention_override")).lower()
    if override and override in _VALID_ATTENTION_SET:
        return override, f"{override.upper()} (Staff override)"

    advocacy_status = sanitize_monitoring_text(parcel.get("advocacy_status")).lower()
    outcome = sanitize_monitoring_text(parcel.get("outcome")).lower()

    if advocacy_status == "closed" or outcome in _TERMINAL_OUTCOMES_SET:
        suffix = f" ({outcome.replace('_', ' ')})" if outcome else ""
        return "record", f"Record: Case closed{suffix}"
    if advocacy_status == "recording_only":
        return "record", "Record: Placed in Recording Only mode"

    stage = max(0, min(6, _safe_int(parcel.get("threat_stage"))))
    has_active_stage = 1 <= stage <= 5
    active_stage = stage if has_active_stage else 0
    stage_label = MONITORING_SCHEMA_CONTRACT["enums"]["threatStages"].get(str(stage), "None")

    has_urgent_hearing = False
    if stage != 6 and as_of_date_cst and next_hearing_date_cst:
        delta_days = calendar_days_between(as_of_date_cst, next_hearing_date_cst)
        if (
            delta_days is not None
            and 0 <= delta_days <= int(MONITORING_SCHEMA_CONTRACT["hearingUrgentWindowDays"])
        ):
            has_urgent_hearing = True
    has_active_threat = has_active_stage or has_urgent_hearing

    sig_confirmed = sanitize_monitoring_text(parcel.get("significance_level")).lower()
    sig_recommended = sanitize_monitoring_text(parcel.get("recommended_significance")).lower()
    rev_status = sanitize_monitoring_text(parcel.get("review_status")).lower()
    eff_sig = (
        sig_confirmed
        or sig_recommended
        or ("needs_research" if rev_status == "needs_research" else "")
    )
    eff_sig_label = eff_sig.replace("_", " ")

    protection = sanitize_monitoring_text(
        parcel.get("protection_level")
    ).lower() or classify_protection_level(parcel.get("designation_summary") or "")

    if eff_sig in ("high", "moderate", "needs_research"):
        if has_active_threat:
            if protection == "binding" and active_stage <= 3:
                if active_stage >= 1:
                    return (
                        "watch",
                        f"Watch: Binding HAHC review moderates Stage {active_stage} ({stage_label})",
                    )
                return (
                    "watch",
                    f"Watch: Binding HAHC review moderates upcoming hearing ({next_hearing_date_cst})",
                )
            if active_stage == 0 and has_urgent_hearing:
                return (
                    "act",
                    f"Act: {eff_sig_label} significance + upcoming hearing ({next_hearing_date_cst})",
                )
            return "act", f"Act: {eff_sig_label} significance + Stage {active_stage} ({stage_label})"
        return "watch", f"Watch: {eff_sig_label} significance with no active threat filing yet"

    area_ctx = resolve_effective_area_context(parcel.get("area_ids"), areas_by_id)
    contributing = sanitize_monitoring_text(
        parcel.get("contributing_status")
    ).lower() or compute_contributing_status(parcel, area_ctx)

    if protection == "binding" and contributing == "contributing" and has_active_threat:
        binding_scope_label = (
            "in binding COH Historic District"
            if is_binding_historic_district_text(parcel.get("designation_summary"))
            else "with binding Ch. 33 protection"
        )
        if active_stage >= 4:
            return (
                "act",
                f"Act: Contributing parcel {binding_scope_label} facing Stage {active_stage} ({stage_label})",
            )
        if active_stage >= 1:
            return (
                "watch",
                f"Watch: Contributing parcel {binding_scope_label} facing Stage {active_stage} ({stage_label})",
            )
        return (
            "watch",
            f"Watch: Contributing parcel {binding_scope_label} with upcoming hearing ({next_hearing_date_cst})",
        )

    if (
        area_ctx["priorityStatus"] == "priority"
        and contributing == "contributing"
        and 3 <= active_stage <= 5
    ):
        return (
            "watch",
            f"Watch: Contributing parcel in Priority Area facing Stage {active_stage} ({stage_label})",
        )

    return "record", "Record: Logged for citywide survey and neighborhood metrics"


def compute_attention_level(
    parcel: dict[str, Any],
    *,
    as_of_date_cst: str = "",
    next_hearing_date_cst: str = "",
    areas_by_id: Any = None,
) -> str:
    """Compute Attention Level (`act` | `watch` | `record`) matching JS `computeAttentionLevel` 1:1."""
    level, _ = _evaluate_attention(
        parcel,
        as_of_date_cst=as_of_date_cst,
        next_hearing_date_cst=next_hearing_date_cst,
        areas_by_id=areas_by_id,
    )
    return level


def explain_attention_level(
    parcel: dict[str, Any],
    *,
    as_of_date_cst: str = "",
    next_hearing_date_cst: str = "",
    areas_by_id: Any = None,
) -> str:
    """Return plain-English explanation of `compute_attention_level` from the unified evaluator."""
    _, explanation = _evaluate_attention(
        parcel,
        as_of_date_cst=as_of_date_cst,
        next_hearing_date_cst=next_hearing_date_cst,
        areas_by_id=areas_by_id,
    )
    return explanation


def migrate_legacy_tier_to_parcel_fields(
    legacy: dict[str, Any],
    *,
    is_watchlist: bool = False,
    atlas_known_high: bool = False,
    area_context: dict[str, Any] | None = None,
    default_threat_stage: int = 0,
) -> dict[str, Any]:
    tier = sanitize_monitoring_text(legacy.get("tier") or "")
    tracker_status = sanitize_monitoring_text(legacy.get("trackerStatus") or "")
    notes_text = " ".join(
        sanitize_monitoring_text(legacy.get(k) or "")
        for k in ("why", "notes", "removalReason", "followup")
    ).lower()
    yr = _safe_int(
        legacy.get("yearBuilt")
        if legacy.get("yearBuilt") is not None
        else (
            legacy.get("year_built")
            if legacy.get("year_built") is not None
            else legacy.get("oldestYearBuilt")
        )
    )
    is_tombstone = bool(legacy.get("removedFromWatchlist") is True) or tracker_status in (
        "Removed from Watchlist",
        "Removed (Tier 3)",
        "Removed (Tier 4)",
    )

    review_status = "not_reviewed"
    significance_level = ""
    advocacy_status = "monitoring"
    outcome = ""
    threat_stage = _safe_int(
        legacy.get("threatStage")
        if legacy.get("threatStage") is not None
        else default_threat_stage
    )

    needs_research_cue = bool(
        re.search(
            r"\b(?:needs\s+research|check\s+architect|story\s+check|verify\s+history|possible\s+landmark)\b",
            notes_text,
        )
    )
    demolished_cue = (
        bool(legacy.get("graduateToLost"))
        or tracker_status == "Lost"
        or bool(
            re.search(
                r"\b(?:demolished|already\s+gone|torn\s+down|razed|cleared\s+lot)\b",
                notes_text,
            )
        )
    )
    vacant_non_historic_cue = bool(
        re.search(
            r"\b(?:vacant\s+lot|never\s+historic|parking\s+lot|post[-\s]*1976|new\s+construction\s+only|irrelevant|mismatched)\b",
            notes_text,
        )
    )

    if atlas_known_high:
        review_status = "assessed"
        significance_level = "high"

    if is_tombstone:
        advocacy_status = "closed"
        tombstone_cutoff = int(
            (area_context or {}).get("ageRuleCutoffYear")
            or MONITORING_SCHEMA_CONTRACT["defaultAgeCutoffYear"]
        )
        outcome = (
            "lost"
            if demolished_cue
            and int(MONITORING_SCHEMA_CONTRACT["minStandingYear"]) <= yr <= tombstone_cutoff
            else "not_relevant"
        )
        threat_stage = 6
    elif tracker_status == "Lost" or legacy.get("graduateToLost") is True:
        if review_status == "not_reviewed":
            review_status = "assessed"
        if not significance_level and tier in ("1", "2"):
            significance_level = "high" if tier == "1" else "moderate"
        advocacy_status = "closed"
        outcome = "lost" if is_watchlist else "lost_before_review"
        threat_stage = 6
    elif tracker_status == "Saved":
        review_status = "assessed"
        significance_level = significance_level or ("moderate" if tier == "2" else "high")
        advocacy_status = "closed"
        outcome = "saved"
        threat_stage = 6
    elif tier == "1":
        review_status = (
            "needs_research" if needs_research_cue and not atlas_known_high else "assessed"
        )
        significance_level = significance_level or "high"
        advocacy_status = (
            "monitoring"
            if tracker_status in ("Monitoring", "For Sale")
            else "active_advocacy"
        )
        if threat_stage == 0:
            threat_stage = 3
    elif tier == "2":
        review_status = (
            "needs_research" if needs_research_cue and not atlas_known_high else "assessed"
        )
        significance_level = significance_level or "moderate"
        advocacy_status = "monitoring"
        if threat_stage == 0 and not is_watchlist:
            threat_stage = 3
    elif tier == "3" or tracker_status == "Archived (Tier 3)":
        review_status = "assessed"
        significance_level = significance_level or "not_significant"
        advocacy_status = (
            "closed" if tracker_status == "Archived (Tier 3)" else "recording_only"
        )
        if tracker_status == "Archived (Tier 3)":
            outcome = "no_longer_threatened"
            threat_stage = 6
    elif tier == "4" or tracker_status == "Archived (Tier 4)":
        review_status = "assessed"
        significance_level = significance_level or "not_significant"
        advocacy_status = "closed"
        cutoff = int(
            (area_context or {}).get("ageRuleCutoffYear")
            or MONITORING_SCHEMA_CONTRACT["defaultAgeCutoffYear"]
        )
        if (
            demolished_cue
            and not vacant_non_historic_cue
            and int(MONITORING_SCHEMA_CONTRACT["minStandingYear"]) <= yr <= cutoff
        ):
            outcome = "lost" if is_watchlist else "lost_before_review"
        else:
            outcome = "not_relevant"
        threat_stage = 6
    elif tracker_status == "For Sale" and threat_stage == 0:
        threat_stage = 1

    protection_level = classify_protection_level(legacy.get("designation") or "")
    partial_parcel: dict[str, Any] = {
        "year_built": yr or "",
        "designation_summary": sanitize_monitoring_text(legacy.get("designation") or ""),
        "area_ids": (area_context or {}).get("areaIds") or [],
        "review_status": review_status,
        "recommended_significance": "",
        "significance_level": significance_level,
        "protection_level": protection_level,
        "threat_stage": threat_stage,
        "advocacy_status": advocacy_status,
        "outcome": outcome,
        "attention_override": "",
    }
    contributing_status = compute_contributing_status(partial_parcel, area_context)
    partial_parcel["contributing_status"] = contributing_status
    attention_level = compute_attention_level(partial_parcel)

    return {
        "review_status": review_status,
        "recommended_significance": "",
        "significance_level": significance_level,
        "contributing_status": contributing_status,
        "protection_level": protection_level,
        "threat_stage": threat_stage,
        "advocacy_status": advocacy_status,
        "outcome": outcome,
        "attention_level": attention_level,
    }


def derive_legacy_tier_from_parcel(parcel: dict[str, Any] | None) -> str:
    if not isinstance(parcel, dict):
        return ""
    outcome = sanitize_monitoring_text(parcel.get("outcome")).lower()
    adv = sanitize_monitoring_text(parcel.get("advocacy_status")).lower()
    rev = sanitize_monitoring_text(parcel.get("review_status")).lower()
    conf_sig = sanitize_monitoring_text(parcel.get("significance_level")).lower()
    rec_sig = sanitize_monitoring_text(parcel.get("recommended_significance")).lower()
    rec_outcome = sanitize_monitoring_text(parcel.get("recommended_outcome")).lower()
    att_ov = sanitize_monitoring_text(parcel.get("attention_override")).lower()
    sig = conf_sig or rec_sig
    att = sanitize_monitoring_text(
        parcel.get("attention_level")
    ).lower() or compute_attention_level(parcel)

    if (
        outcome in ("not_relevant", "lost", "lost_before_review")
        or (adv == "closed" and outcome not in _TIER3_CLOSED_OUTCOMES_SET)
    ):
        return "4"
    if adv == "recording_only":
        return "3"
    is_unconfirmed_screener_only = (
        not conf_sig
        and not outcome
        and not att_ov
        and adv != "active_advocacy"
        and bool(rec_outcome or rec_sig)
    )
    if is_unconfirmed_screener_only:
        return ""
    if att == "act":
        return "2" if (sig == "moderate" and adv != "active_advocacy") else "1"
    if att == "watch":
        return "2"
    if rev == "assessed" or outcome in _TIER3_CLOSED_OUTCOMES_SET:
        return "3"
    return ""


def _sanitize_payload_dashes(val: Any) -> Any:
    if isinstance(val, str):
        return sanitize_monitoring_text(val)
    if isinstance(val, list):
        return [_sanitize_payload_dashes(v) for v in val]
    if isinstance(val, dict):
        return {str(k): _sanitize_payload_dashes(v) for k, v in val.items()}
    return val


def compact_history_json_fifo(
    entries: list[dict[str, Any]] | None = None,
    max_chars: int = int(MONITORING_SCHEMA_CONTRACT["safeSheetCellCharLimit"]),
) -> str:
    kept = [
        _sanitize_payload_dashes(e)
        for e in (entries or [])
        if isinstance(e, dict)
    ]
    truncated_count = 0

    def _encode(items: list[dict[str, Any]], dropped: int) -> str:
        obj = (
            {"truncatedCount": dropped, "entries": items}
            if dropped > 0
            else {"entries": items}
        )
        return json.dumps(obj, separators=(",", ":"), ensure_ascii=False)

    serialized = _encode(kept, truncated_count)
    while len(serialized) > max_chars and len(kept) > 1:
        kept.pop(0)
        truncated_count += 1
        serialized = _encode(kept, truncated_count)
    if len(serialized) > max_chars and len(kept) == 1:
        last = dict(kept[0])
        if isinstance(last.get("note"), str):
            last["note"] = last["note"][: max(120, max_chars - 512)]
        kept = [last]
        serialized = _encode(kept, truncated_count)
    return serialized


def compact_watchlist_dossier_json(
    dossier_obj: dict[str, Any] | None = None,
    max_chars: int = int(MONITORING_SCHEMA_CONTRACT["safeSheetCellCharLimit"]),
) -> str:
    """Compact a `Watchlist_Dossiers.dossier_json` payload FIFO below `48,000` chars as valid JSON."""
    clean: dict[str, Any] = (
        _sanitize_payload_dashes(json.loads(json.dumps(dossier_obj)))
        if isinstance(dossier_obj, dict)
        else {}
    )
    serialized = json.dumps(clean, separators=(",", ":"), ensure_ascii=False)
    if len(serialized) <= max_chars:
        return serialized

    if clean.get("photoDataUrl"):
        clean["photoDataUrl"] = ""
        clean["photoDataUrlOmittedInCompactCell"] = True
        serialized = json.dumps(clean, separators=(",", ":"), ensure_ascii=False)
        if len(serialized) <= max_chars:
            return serialized

    if isinstance(clean.get("findingsLog"), list) and clean["findingsLog"]:
        clean["findingsLog"] = []
        serialized = json.dumps(clean, separators=(",", ":"), ensure_ascii=False)
        if len(serialized) <= max_chars:
            return serialized

    dropped_checks = _safe_int(clean.get("truncatedCheckCount"))
    while len(serialized) > max_chars and isinstance(clean.get("checklist"), list):
        target_row: dict[str, Any] | None = None
        max_len = 1
        for row in clean["checklist"]:
            if isinstance(row, dict) and isinstance(row.get("checks"), list) and len(row["checks"]) > max_len:
                max_len = len(row["checks"])
                target_row = row
        if target_row is None:
            break
        target_row["checks"].pop(0)
        dropped_checks += 1
        clean["truncatedCheckCount"] = dropped_checks
        serialized = json.dumps(clean, separators=(",", ":"), ensure_ascii=False)

    if len(serialized) > max_chars:
        for tk in ("notes", "buildingHistory", "phPastActions"):
            if len(serialized) <= max_chars:
                break
            val = clean.get(tk)
            if isinstance(val, str) and len(val) > 200:
                excess = len(serialized) - max_chars + 256
                clean[tk] = val[: max(200, len(val) - excess)]
                serialized = json.dumps(clean, separators=(",", ":"), ensure_ascii=False)

    return serialized


def normalize_parcel_record(
    raw: dict[str, Any],
    *,
    as_of_date_cst: str = "",
    areas_by_id: Any = None,
) -> dict[str, Any]:
    clean_hcad = normalize_hcad13(raw.get("hcad_num") or raw.get("hcad") or "")
    related_hcads = parse_related_hcads([clean_hcad, raw.get("related_hcads") or ""])
    parcel_id = resolve_canonical_parcel_id(
        parcel_id=str(raw.get("parcel_id") or ""),
        campus_group_id=str(raw.get("campus_group_id") or ""),
        hcad_ids=related_hcads,
        app_no=str(raw.get("latest_app_no") or raw.get("app_no") or ""),
        address=str(raw.get("primary_address") or raw.get("address") or ""),
        name=str(raw.get("building_name") or ""),
    )
    is_cleared_areas = is_explicit_cleared_area_ids(raw.get("area_ids"))
    active_area_ids = _filter_active_area_ids(raw.get("area_ids"))
    area_ctx = resolve_effective_area_context(active_area_ids, areas_by_id)

    review_status_raw = sanitize_monitoring_text(raw.get("review_status")).lower()
    review_status = (
        review_status_raw if review_status_raw in _VALID_REVIEW_STATUS_SET else "not_reviewed"
    )

    rec_sig_raw = sanitize_monitoring_text(raw.get("recommended_significance")).lower()
    rec_sig = rec_sig_raw if rec_sig_raw in _VALID_SIGNIFICANCE_SET else ""

    conf_sig_raw = sanitize_monitoring_text(raw.get("significance_level")).lower()
    conf_sig = conf_sig_raw if conf_sig_raw in _VALID_SIGNIFICANCE_SET else ""

    bases = [
        b.lower()
        for b in parse_delimited_list(raw.get("significance_basis"))
        if b.lower() in _VALID_BASIS_SET
    ]

    contrib_ov_raw = sanitize_monitoring_text(raw.get("contributing_override")).lower()
    contrib_ov = contrib_ov_raw if contrib_ov_raw in _VALID_CONTRIBUTING_SET else ""

    integrity_raw = sanitize_monitoring_text(raw.get("integrity")).lower()
    integrity = integrity_raw if integrity_raw in _VALID_INTEGRITY_SET else ""

    desig_summary = sanitize_monitoring_text(raw.get("designation_summary") or "")
    prot_raw = sanitize_monitoring_text(raw.get("protection_level")).lower()
    protection_level = (
        prot_raw
        if prot_raw and prot_raw in _VALID_PROTECTION_SET
        else classify_protection_level(desig_summary)
    )

    adv_raw = sanitize_monitoring_text(raw.get("advocacy_status")).lower()
    advocacy_status = adv_raw if adv_raw in _VALID_ADVOCACY_SET else "monitoring"

    out_raw = sanitize_monitoring_text(raw.get("outcome")).lower()
    outcome = out_raw if out_raw in _VALID_OUTCOME_SET else ""

    att_ov_raw = sanitize_monitoring_text(raw.get("attention_override")).lower()
    attention_override = att_ov_raw if att_ov_raw in _VALID_ATTENTION_SET else ""

    threat_stage = max(0, min(6, _safe_int(raw.get("threat_stage"))))
    if advocacy_status == "closed" or outcome in _TERMINAL_OUTCOMES_SET:
        threat_stage = 6
    elif threat_stage == 6:
        threat_stage = 0

    # Tri-state year_built contract: standing year (1836..2035), explicit 0 (human-cleared /
    # demolished lot suppressing HCAD fallback), or "" (unset). hcad_year_built stays two-state.
    raw_yr = raw.get("year_built")
    is_explicit_cleared_year = is_explicit_cleared_year_built(raw_yr)
    yr_num = parse_standing_year(raw_yr)
    hcad_yr_num = parse_standing_year(raw.get("hcad_year_built"))

    rec_out_raw = sanitize_monitoring_text(raw.get("recommended_outcome")).lower()
    rec_outcome = rec_out_raw if rec_out_raw in _VALID_RECOMMENDED_OUTCOME_SET else ""
    no_historic_impact = parse_monitoring_bool(raw.get("no_historic_impact"))
    threat_cats = [] if no_historic_impact else normalize_threat_category_keys(raw.get("threat_categories"))
    building_summary = sanitize_monitoring_text(raw.get("building_summary") or "")[:_BUILDING_SUMMARY_MAX_CHARS]
    designation_note = sanitize_monitoring_text(raw.get("designation_note") or "")[:_DESIGNATION_NOTE_MAX_CHARS]
    waiting_state_json = normalize_waiting_state_json(raw.get("waiting_state_json"))

    normalized: dict[str, Any] = {
        "parcel_id": parcel_id,
        "hcad_num": clean_hcad or (related_hcads[0] if related_hcads else ""),
        "campus_group_id": parcel_id
        if parcel_id.startswith("CAMPUS:")
        else sanitize_monitoring_text(raw.get("campus_group_id") or ""),
        "related_hcads": "; ".join(related_hcads),
        "primary_address": sanitize_monitoring_text(
            raw.get("primary_address") or raw.get("address") or ""
        ),
        "perimeter_addresses": "; ".join(parse_delimited_list(raw.get("perimeter_addresses"))),
        "building_name": sanitize_monitoring_text(raw.get("building_name") or ""),
        "year_built": yr_num
        or (CLEARED_YEAR_BUILT_SENTINEL if is_explicit_cleared_year else ""),
        "hcad_year_built": hcad_yr_num or "",
        "subdivision_name": sanitize_monitoring_text(raw.get("subdivision_name") or ""),
        "area_ids": "; ".join(active_area_ids)
        if active_area_ids
        else (CLEARED_AREA_IDS_SENTINEL if is_cleared_areas else ""),
        "owner_of_record": sanitize_monitoring_text(raw.get("owner_of_record") or ""),
        "land_use_class": sanitize_monitoring_text(raw.get("land_use_class") or ""),
        "review_status": review_status,
        "recommended_significance": rec_sig,
        "significance_level": conf_sig,
        "significance_basis": "; ".join(bases),
        "contributing_status": "",
        "contributing_override": contrib_ov,
        "integrity": integrity,
        "protection_level": protection_level,
        "designation_summary": desig_summary,
        "threat_stage": threat_stage,
        "signal_flags": "; ".join(parse_delimited_list(raw.get("signal_flags"))),
        "advocacy_status": advocacy_status,
        "outcome": outcome,
        "attention_level": "",
        "attention_override": attention_override,
        "watch_property_id": sanitize_monitoring_text(raw.get("watch_property_id") or ""),
        "added_at": sanitize_monitoring_text(raw.get("added_at") or ""),
        "updated_by": sanitize_monitoring_text(raw.get("updated_by") or ""),
        "updated_at": sanitize_monitoring_text(raw.get("updated_at") or ""),
        "recommended_outcome": rec_outcome,
        "threat_categories": "; ".join(threat_cats),
        "no_historic_impact": no_historic_impact,
        "building_summary": building_summary,
        "designation_note": designation_note,
        "waiting_state_json": waiting_state_json,
    }

    normalized["contributing_status"] = compute_contributing_status(normalized, area_ctx)
    normalized["attention_level"] = compute_attention_level(
        normalized,
        as_of_date_cst=as_of_date_cst,
        next_hearing_date_cst=str(raw.get("next_hearing_date_cst") or ""),
        areas_by_id=areas_by_id,
    )
    return normalized


def resolve_merged_area_ids(
    *,
    existing_area_ids: Any = "",
    patch_area_ids: Any = "",
    super_neighborhood: Any = "",
    existing_subdivision_name: Any = "",
    patch_subdivision_name: Any = "",
    areas_by_id: Any = None,
    preserve_existing_over_patch: bool = False,
    replace_area_ids: bool = False,
) -> str:
    """Resolve merged `area_ids` across existing row, incoming patch, and Priority Area inference.

    - Pipeline sweeps (`preserve_existing_over_patch=True`) preserve existing `area_ids` (including
      `CLEARED_AREA_IDS_SENTINEL = "none"`) and ignore `replace_area_ids`.
    - Human upserts (`preserve_existing_over_patch=False`) preserve existing `"none"` across
      unrelated saves unless a non-empty `patch_area_ids` enters a tracked area.
    - When `replace_area_ids is True` and `preserve_existing_over_patch` is False, suppresses both
      `existing_area_ids` and `existing_subdivision_name` and emits `CLEARED_AREA_IDS_SENTINEL`
      (`"none"`) when no tracked area matches so future saves and daily sweeps keep the exit durable.
    """
    effective_replace = (not preserve_existing_over_patch) and (replace_area_ids is True)
    existing_is_cleared = (not effective_replace) and is_explicit_cleared_area_ids(existing_area_ids)
    patch_is_cleared = is_explicit_cleared_area_ids(patch_area_ids)
    clean_existing = (
        ""
        if (effective_replace or existing_is_cleared)
        else "; ".join(_filter_active_area_ids(existing_area_ids))
    )
    clean_patch = "" if patch_is_cleared else "; ".join(_filter_active_area_ids(patch_area_ids))
    if preserve_existing_over_patch:
        if existing_is_cleared:
            return CLEARED_AREA_IDS_SENTINEL
        if clean_existing:
            return clean_existing
        if patch_is_cleared:
            return CLEARED_AREA_IDS_SENTINEL
        if clean_patch:
            return clean_patch
    else:
        if clean_patch:
            return clean_patch
        if patch_is_cleared:
            return CLEARED_AREA_IDS_SENTINEL
        if clean_existing:
            return clean_existing
        if existing_is_cleared:
            return CLEARED_AREA_IDS_SENTINEL
    clean_patch_sub = sanitize_monitoring_text(patch_subdivision_name or "")
    clean_existing_sub = (
        "" if effective_replace else sanitize_monitoring_text(existing_subdivision_name or "")
    )
    effective_sub = clean_patch_sub or clean_existing_sub
    inferred = infer_tracked_area_ids(
        super_neighborhood=super_neighborhood,
        subdivision_name=effective_sub,
        areas_by_id=areas_by_id,
    )
    if inferred:
        return "; ".join(inferred)
    return CLEARED_AREA_IDS_SENTINEL if effective_replace else ""


def _validate_parcel_decision_rbac(role: str, patch_obj: dict[str, Any]) -> dict[str, Any] | None:
    for staff_col in _STAFF_ONLY_DECISION_COLS:
        if staff_col in patch_obj and patch_obj[staff_col] is not None and role != "staff":
            return {
                "ok": False,
                "conflict": False,
                "forbiddenField": staff_col,
                "error": f"Role '{role}' cannot modify staff-only field '{staff_col}'.",
            }
    if role == "screener":
        for meta_col in _STAFF_ONLY_PARCEL_META_COLS:
            if meta_col in patch_obj and patch_obj[meta_col] is not None:
                return {
                    "ok": False,
                    "conflict": False,
                    "forbiddenField": meta_col,
                    "error": f"Role '{role}' cannot modify staff-only parcel field '{meta_col}'.",
                }
        for pk, pv in patch_obj.items():
            if pv is None:
                continue
            if (
                pk not in _SCREENER_DECISION_COLS
                and pk not in _SCREENER_WRITABLE_PARCEL_META_COLS
                and pk not in _SCREENER_ALLOWED_ROUTING_PATCH_KEYS
            ):
                return {
                    "ok": False,
                    "conflict": False,
                    "forbiddenField": pk,
                    "error": f"Role '{role}' is not allowed to write field '{pk}'.",
                }
    if "recommended_outcome" in patch_obj and patch_obj["recommended_outcome"] is not None:
        raw_rec_out = sanitize_monitoring_text(patch_obj["recommended_outcome"]).lower()
        if raw_rec_out not in _VALID_RECOMMENDED_OUTCOME_SET:
            return {
                "ok": False,
                "conflict": False,
                "error": f"Invalid recommended_outcome: '{patch_obj['recommended_outcome']}'.",
            }
    return None


def _validate_screener_campus_guard(
    role: str,
    existing_parcel: dict[str, Any] | None,
    existing_decision: dict[str, Any] | None,
    patch_obj: dict[str, Any],
) -> dict[str, Any] | None:
    if role != "screener":
        return None
    cur_canon_pid = (
        resolve_canonical_parcel_id(
            parcel_id=str(existing_parcel.get("parcel_id") or ""),
            campus_group_id=str(existing_parcel.get("campus_group_id") or ""),
            hcad_ids=[existing_parcel.get("hcad_num") or ""],
        )
        if isinstance(existing_parcel, dict)
        else ""
    )
    raw_dec_pid = (
        sanitize_monitoring_text(existing_decision.get("parcel_id"))
        if isinstance(existing_decision, dict)
        else ""
    )
    cur_dec_pid = resolve_canonical_parcel_id(parcel_id=raw_dec_pid) if raw_dec_pid else ""
    patch_specifies_id = bool(patch_obj.get("parcel_id") or patch_obj.get("campus_group_id"))
    target_pid = resolve_canonical_parcel_id(
        parcel_id=str(patch_obj.get("parcel_id") or (existing_parcel or {}).get("parcel_id") or ""),
        campus_group_id=str(
            patch_obj.get("campus_group_id")
            or ("" if patch_specifies_id else (existing_parcel or {}).get("campus_group_id") or "")
        ),
        hcad_ids=[patch_obj.get("hcad_num") or (existing_parcel or {}).get("hcad_num") or ""],
    )
    raw_replace_pid = sanitize_monitoring_text(patch_obj.get("replace_parcel_id"))
    explicit_replace_pid = (
        resolve_canonical_parcel_id(parcel_id=raw_replace_pid) if raw_replace_pid else ""
    )
    touches_campus = (
        is_campus_parcel_id(target_pid)
        or is_campus_parcel_id(explicit_replace_pid)
        or is_campus_parcel_id(cur_canon_pid)
        or is_campus_parcel_id(cur_dec_pid)
    )
    if touches_campus and (
        not isinstance(existing_parcel, dict)
        or cur_canon_pid != target_pid
        or (explicit_replace_pid and explicit_replace_pid != target_pid)
        or (cur_dec_pid and cur_dec_pid != target_pid)
    ):
        return {
            "ok": False,
            "conflict": False,
            "forbiddenField": "campus_group_id",
            "error": "Screener role cannot create, dismantle, or re-key CAMPUS parcel assemblages.",
        }
    return None


def merge_parcel_and_decision_concurrent(
    *,
    existing_parcel: dict[str, Any] | None = None,
    existing_decision: dict[str, Any] | None = None,
    patch: dict[str, Any] | None = None,
    actor_role: str = "screener",
    actor_label: str = "Preservation Staff",
    expected_updated_at: str = "",
    now_iso: str = "",
    as_of_date_cst: str = "",
    areas_by_id: Any = None,
) -> dict[str, Any]:
    """Column-partitioned row merger matching JS `mergeParcelAndDecisionConcurrent` 1:1.

    For human merges (`actor_role` in `("screener", "staff")`), passing
    `patch["replace_area_ids"] is True` invokes replacement semantics in `resolve_merged_area_ids`:
    both `existing_parcel["area_ids"]` and `existing_parcel["subdivision_name"]` are suppressed so
    exiting a Priority Area clears stale tracked areas and recomputes cleanly from the incoming
    patch alone. Pipeline sweeps always ignore `replace_area_ids`.
    """
    role = sanitize_monitoring_text(actor_role).lower()
    if role not in ("pipeline", "screener", "staff"):
        return {
            "ok": False,
            "error": f"Unauthorized actorRole: {actor_role}",
            "conflict": False,
        }

    patch_obj = patch or {}
    ts = sanitize_monitoring_text(now_iso) or dt.datetime.now(dt.timezone.utc).strftime(
        "%Y-%m-%dT%H:%M:%SZ"
    )
    base_parcel = dict(existing_parcel) if isinstance(existing_parcel, dict) else {}
    base_decision = dict(existing_decision) if isinstance(existing_decision, dict) else {}

    if (
        expected_updated_at
        and base_decision.get("decided_at")
        and sanitize_monitoring_text(expected_updated_at)
        != sanitize_monitoring_text(base_decision.get("decided_at"))
        and role != "pipeline"
    ):
        return {
            "ok": False,
            "conflict": True,
            "error": "Parcel decision was updated in another session; reload or merge latest changes.",
            "currentParcel": normalize_parcel_record(
                base_parcel, as_of_date_cst=as_of_date_cst, areas_by_id=areas_by_id
            ),
            "currentDecision": base_decision,
        }

    if role == "pipeline":
        merged_raw = dict(base_parcel)
        if existing_parcel is None:
            for k, v in patch_obj.items():
                if v is not None:
                    merged_raw[k] = v
            merged_raw["added_at"] = merged_raw.get("added_at") or ts
        else:
            for col in _PIPELINE_MACHINE_PARCEL_COLS:
                if col in patch_obj and patch_obj[col] is not None:
                    merged_raw[col] = patch_obj[col]
        merged_raw["area_ids"] = resolve_merged_area_ids(
            existing_area_ids=base_parcel.get("area_ids") or "",
            patch_area_ids=patch_obj.get("area_ids") or "",
            super_neighborhood=patch_obj.get("super_neighborhood")
            or patch_obj.get("neighborhood")
            or "",
            existing_subdivision_name=base_parcel.get("subdivision_name") or "",
            patch_subdivision_name=patch_obj.get("subdivision_name") or "",
            areas_by_id=areas_by_id,
            preserve_existing_over_patch=existing_parcel is not None,
        )
        merged_raw["updated_at"] = ts
        next_parcel = normalize_parcel_record(
            merged_raw,
            as_of_date_cst=as_of_date_cst or to_chicago_calendar_date(ts),
            areas_by_id=areas_by_id,
        )
        return {
            "ok": True,
            "conflict": False,
            "parcel": next_parcel,
            "decision": dict(base_decision) if existing_decision is not None else None,
        }

    rbac_err = _validate_parcel_decision_rbac(role, patch_obj)
    if rbac_err:
        return rbac_err
    campus_err = _validate_screener_campus_guard(role, existing_parcel, existing_decision, patch_obj)
    if campus_err:
        return campus_err

    staff_patch = patch_obj if role == "staff" else None

    def _pick(key: str, default: str = "", *, staff_only: bool = False, parcel_fallback: bool = True) -> str:
        return sanitize_monitoring_text(
            _pick_merged_decision_value(
                staff_patch if staff_only else patch_obj,
                base_decision,
                base_parcel if parcel_fallback else None,
                key,
                default,
            )
        )

    patch_specifies_id = bool(patch_obj.get("parcel_id") or patch_obj.get("campus_group_id"))
    next_parcel_id = resolve_canonical_parcel_id(
        parcel_id=str(
            patch_obj.get("parcel_id")
            or base_parcel.get("parcel_id")
            or base_decision.get("parcel_id")
            or ""
        ),
        campus_group_id=str(
            patch_obj.get("campus_group_id")
            or ("" if patch_specifies_id else base_parcel.get("campus_group_id") or "")
        ),
        hcad_ids=[patch_obj.get("hcad_num") or base_decision.get("hcad_num") or base_parcel.get("hcad_num") or ""],
        app_no=str(patch_obj.get("latest_app_no") or base_decision.get("latest_app_no") or ""),
        address=str(patch_obj.get("primary_address") or base_parcel.get("primary_address") or ""),
    )

    raw_story = patch_obj.get("story_check_json")
    if isinstance(raw_story, (dict, list)):
        story_check_str = json.dumps(
            _sanitize_payload_dashes(raw_story), separators=(",", ":"), ensure_ascii=False
        )
    else:
        story_check_str = _pick("story_check_json", "", parcel_fallback=False)

    next_no_historic_impact = _pick_merged_bool_value(
        patch_obj, base_decision, base_parcel, "no_historic_impact", False
    )
    next_threat_categories = (
        ""
        if next_no_historic_impact
        else "; ".join(
            normalize_threat_category_keys(
                _pick_merged_decision_value(
                    patch_obj, base_decision, base_parcel, "threat_categories", ""
                )
            )
        )
    )
    next_building_summary = _pick("building_summary", "")[:_BUILDING_SUMMARY_MAX_CHARS]
    next_designation_note = _pick("designation_note", "", staff_only=True)[:_DESIGNATION_NOTE_MAX_CHARS]
    next_waiting_state_json = normalize_waiting_state_json(
        _pick_merged_decision_value(patch_obj, base_decision, base_parcel, "waiting_state_json", "")
    )
    next_rec_out_raw = _pick("recommended_outcome", "").lower()
    next_rec_outcome = (
        next_rec_out_raw if next_rec_out_raw in _VALID_RECOMMENDED_OUTCOME_SET else ""
    )

    next_decision: dict[str, Any] = {
        "decision_id": f"DEC:{next_parcel_id}" if next_parcel_id else str(base_decision.get("decision_id") or ""),
        "parcel_id": next_parcel_id,
        "hcad_num": normalize_hcad13(_pick("hcad_num", "")),
        "latest_app_no": _pick("latest_app_no", "", parcel_fallback=False),
        "latest_cycle_key": _pick("latest_cycle_key", "", parcel_fallback=False),
        "actor_role": role,
        "review_status": _pick("review_status", "not_reviewed"),
        "recommended_significance": _pick("recommended_significance", ""),
        "significance_level": _pick("significance_level", "", staff_only=True),
        "significance_basis": "; ".join(parse_delimited_list(patch_obj["significance_basis"]))
        if ("significance_basis" in patch_obj and patch_obj["significance_basis"] is not None)
        else _pick("significance_basis", ""),
        "contributing_override": _pick("contributing_override", "", staff_only=True),
        "integrity": _pick("integrity", ""),
        "standing_status": _pick("standing_status", "", parcel_fallback=False),
        "advocacy_status": _pick("advocacy_status", "monitoring", staff_only=True),
        "outcome": _pick("outcome", "", staff_only=True),
        "attention_override": _pick("attention_override", "", staff_only=True),
        "screening_notes": _pick("screening_notes", "", parcel_fallback=False),
        "story_check_json": story_check_str,
        "atlas_writeback_summary": _pick("atlas_writeback_summary", "", staff_only=True, parcel_fallback=False),
        "decided_by": sanitize_monitoring_text(actor_label or "Preservation Staff"),
        "decided_at": ts,
        "history_json": "",
        "recommended_outcome": next_rec_outcome,
        "threat_categories": next_threat_categories,
        "no_historic_impact": next_no_historic_impact,
        "building_summary": next_building_summary,
        "designation_note": next_designation_note,
        "waiting_state_json": next_waiting_state_json,
    }

    prior_history: list[dict[str, Any]] = []
    if base_decision.get("history_json"):
        try:
            parsed_hist = json.loads(str(base_decision["history_json"]))
            if isinstance(parsed_hist, list):
                prior_history = parsed_hist
            elif isinstance(parsed_hist, dict) and isinstance(parsed_hist.get("entries"), list):
                prior_history = parsed_hist["entries"]
        except Exception:
            prior_history = []
    prior_history.append(
        {
            "at": ts,
            "role": role,
            "by": next_decision["decided_by"],
            "review_status": next_decision["review_status"],
            "recommended_significance": next_decision["recommended_significance"],
            "recommended_outcome": next_decision["recommended_outcome"],
            "significance_level": next_decision["significance_level"],
            "advocacy_status": next_decision["advocacy_status"],
            "outcome": next_decision["outcome"],
            "note": next_decision["screening_notes"][:280],
        }
    )
    next_decision["history_json"] = compact_history_json_fifo(prior_history)

    non_decision_patch = {
        k: v
        for k, v in patch_obj.items()
        if v is not None
        and k not in _STAFF_ONLY_DECISION_COLS
        and k not in _SCREENER_DECISION_COLS
        and (
            role == "staff"
            or k in _SCREENER_WRITABLE_PARCEL_META_COLS
            or k in _SCREENER_ALLOWED_ROUTING_PATCH_KEYS
        )
        and k != "area_ids"
        and k != "replace_area_ids"
    }
    merged_parcel_raw: dict[str, Any] = {
        **base_parcel,
        **non_decision_patch,
        "parcel_id": next_decision["parcel_id"]
        or base_parcel.get("parcel_id")
        or patch_obj.get("parcel_id")
        or "",
        "hcad_num": next_decision["hcad_num"] or base_parcel.get("hcad_num") or "",
        **(
            {"threat_stage": 3}
            if (not existing_parcel and "threat_stage" not in non_decision_patch and next_decision["latest_app_no"])
            else {}
        ),
        "area_ids": resolve_merged_area_ids(
            existing_area_ids=base_parcel.get("area_ids") or "",
            patch_area_ids=patch_obj.get("area_ids") or "",
            super_neighborhood=patch_obj.get("super_neighborhood")
            or patch_obj.get("neighborhood")
            or "",
            existing_subdivision_name=base_parcel.get("subdivision_name") or "",
            patch_subdivision_name=patch_obj.get("subdivision_name") or "",
            areas_by_id=areas_by_id,
            preserve_existing_over_patch=False,
            replace_area_ids=patch_obj.get("replace_area_ids") is True,
        ),
        "review_status": next_decision["review_status"],
        "recommended_significance": next_decision["recommended_significance"],
        "recommended_outcome": next_decision["recommended_outcome"],
        "significance_level": next_decision["significance_level"],
        "significance_basis": next_decision["significance_basis"],
        "contributing_override": next_decision["contributing_override"],
        "integrity": next_decision["integrity"],
        "advocacy_status": next_decision["advocacy_status"],
        "outcome": next_decision["outcome"],
        "attention_override": next_decision["attention_override"],
        "threat_categories": next_decision["threat_categories"],
        "no_historic_impact": next_decision["no_historic_impact"],
        "building_summary": next_decision["building_summary"],
        "designation_note": next_decision["designation_note"],
        "waiting_state_json": next_decision["waiting_state_json"],
        "added_at": base_parcel.get("added_at") or ts,
        "updated_by": next_decision["decided_by"],
        "updated_at": ts,
    }
    next_parcel = normalize_parcel_record(
        merged_parcel_raw,
        as_of_date_cst=as_of_date_cst or to_chicago_calendar_date(ts),
        areas_by_id=areas_by_id,
    )
    next_decision["parcel_id"] = next_parcel["parcel_id"]
    next_decision["decision_id"] = f"DEC:{next_parcel['parcel_id']}"
    return {
        "ok": True,
        "conflict": False,
        "parcel": next_parcel,
        "decision": next_decision,
    }
