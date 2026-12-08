#!/usr/bin/env python3
"""Ingest City of Houston HAHC (Houston Archaeological & Historical Commission)
monthly agenda packets, parcel COA staff reports, and 2024-2026 official action
minutes into `app/public/data/hahc_coa_tracker.json`, `overlays.json`, and
`search_index.json`.

Uses only Python 3 standard library + `pdftotext` (`poppler-utils`) and committed
`app/public/data/` files so it can run both locally and in GitHub Actions CI.
"""

from __future__ import annotations

import datetime as dt
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from pathlib import Path
from typing import NamedTuple

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT / "pipeline") not in sys.path:
    sys.path.insert(0, str(ROOT / "pipeline"))

from atlas_pipeline.schema import read_json_or_gzip_shard
DATA_DIR = ROOT / "app" / "public" / "data"
CACHE_DIR = ROOT / "pipeline" / "cache" / "hahc_pdfs"
HAHC_PAGE_URL = "https://www.houstontx.gov/planning/Commissions/HAHC.html"
USER_AGENT = "Mozilla/5.0 (compatible; PreservationHoustonAtlas/2.0)"
MIN_TRACKER_YEAR = 2024

_PLANNING_YEAR_DIR_RE = re.compile(r"/planning/(20\d{2})/", re.I)
_MINUTES_YEAR_DIR_RE = re.compile(r"/hahc_minutes/(20\d{2})/", re.I)
_ISO_DATE_YEAR_RE = re.compile(r"^(\d{4})-")
_LEGACY_ACTIVE_FOLDER_RE = re.compile(r"/hahc_(?!minutes(?:[/_-]|$))([^/]+)/", re.I)
_CODED_STAFF_REPORT_RE = re.compile(r"^([A-Z])(\d{1,2})[_-]", re.I)
_LANDMARK_REPORT_RE = re.compile(r"^[A-Z][_-]", re.I)
_FILENAME_HNUM_RE = re.compile(
    r"^(?:[A-Z]\d{0,2}[_\-\s]+)?(?:HAHC[_\-\s]+)?(\d+)[A-Z]?(?:[_\-\s.]|$)",
    re.I,
)
_FILENAME_PREFIX_AND_HNUM_RE = re.compile(
    r"^(?:[A-Z]\d{0,2}[_\-\s]+)?(?:HAHC[_\-\s]+)?(?:\d+(?:-[A-Z]|[A-Z])?(?:[_\-\s]+|$))?",
    re.I,
)
_EMBEDDED_DATE_RE = re.compile(
    r"(?:^|[_\-\s])(?:\d{1,2}[._-]\d{1,2}[._-](?:20\d{2}|\d{2})|20\d{2})(?=[_\-\s.]|$)"
)
_AGENDA_SECTION_HEADER_PAT = (
    r"[A-Z]\.\s*(?:CONSIDERATION|PUBLIC\s+HEARING|DIRECTOR|ADJOURN|\d+\.)"
)
_AGENDA_SECTION_HEADER_RE = re.compile(rf"^{_AGENDA_SECTION_HEADER_PAT}", re.I)
_DESIGNATION_RE = re.compile(
    r"LANDMARK\s+DESIGNATION\s+APPLICATION\s+FOR\s+(?P<name>[^,\n]+),\s*(?P<addr1>\d+[^\n,]*)",
    re.I,
)
_CONTINUATION_STOP_RE = re.compile(
    rf"^(?:{_AGENDA_SECTION_HEADER_PAT}|STAFF\b|COMMISSION\b|MOTION\b|SPEAKER\b|PUBLIC\b|ADJOURN\b|ACTION\b|APPROVED\b|DEFERRED\b|DENIED\b)",
    re.I,
)
# Anchor strictly after leading house number so street suffixes (e.g. "1400 Main St.") never wrap.
_WRAPPABLE_STREET_PREFIX_RE = re.compile(r"^\d+[A-Z]?\s+(?:[NSEW]|ST|MT)\.$", re.I)
_NON_DOCKET_FILENAME_TOKENS = (
    "schedule",
    "speaker_rules",
    "coa-fees",
    "fees-information",
)


def _url_filename(url: str) -> str:
    return urllib.parse.unquote(urllib.parse.urlsplit(url).path.split("/")[-1])


def _has_tracked_year(pattern: re.Pattern[str], text: str) -> bool:
    m = pattern.search(text)
    return bool(m and int(m.group(1)) >= MIN_TRACKER_YEAR)


def _parse_legacy_folder_date(folder_tok: str) -> tuple[str, int | None]:
    """Parse `(iso_date_or_empty, year_or_none)` from a legacy `/hahc_<token>/` folder name.

    Checks exact 8-digit `MMDDYYYY` and 6-digit `MMDDYY` before standalone 4-digit years so
    dates like `120124` (containing `"2012"`) or `120523` (containing `"2052"`) never misparse.
    """
    m_mmddyyyy = re.match(r"^(\d{2})(\d{2})(20\d{2})$", folder_tok)
    if m_mmddyyyy:
        mm, dd, yyyy = int(m_mmddyyyy.group(1)), int(m_mmddyyyy.group(2)), int(m_mmddyyyy.group(3))
        if 1 <= mm <= 12 and 1 <= dd <= 31:
            return f"{yyyy:04d}-{mm:02d}-{dd:02d}", yyyy
    m_mmddyy = re.match(r"^(\d{2})(\d{2})(\d{2})$", folder_tok)
    if m_mmddyy:
        mm, dd, yy = int(m_mmddyy.group(1)), int(m_mmddyy.group(2)), int(m_mmddyy.group(3))
        if 1 <= mm <= 12 and 1 <= dd <= 31:
            yyyy = 2000 + yy
            return f"{yyyy:04d}-{mm:02d}-{dd:02d}", yyyy
    m_yr4 = re.search(r"(?<!\d)(20\d{2})(?!\d)", folder_tok)
    if m_yr4:
        return "", int(m_yr4.group(1))
    return "", None


def _is_tracked_legacy_active_folder(url: str) -> bool:
    """Match legacy `/hahc_<token>/` active packet folders from `MIN_TRACKER_YEAR` onward,
    excluding `/hahc_minutes...` paths and pre-2024 folders (e.g., `/hahc_110523/`).
    """
    m = _LEGACY_ACTIVE_FOLDER_RE.search(url)
    if not m:
        return False
    _, folder_year = _parse_legacy_folder_date(m.group(1))
    if folder_year is not None:
        return folder_year >= MIN_TRACKER_YEAR
    mdate = parse_meeting_date_from_url_or_text(url, "")
    if mdate:
        return _has_tracked_year(_ISO_DATE_YEAR_RE, mdate)
    return True

STREET_SUFFIX_MAP = {
    "STREET": "ST",
    "STRET": "ST",
    "ST": "ST",
    "AVENUE": "AVE",
    "AVE": "AVE",
    "DRIVE": "DR",
    "DR": "DR",
    "BOULEVARD": "BLVD",
    "BLVD": "BLVD",
    "ROAD": "RD",
    "RD": "RD",
    "LANE": "LN",
    "LN": "LN",
    "COURT": "CT",
    "CT": "CT",
    "PLACE": "PL",
    "PL": "PL",
    "CIRCLE": "CIR",
    "CIR": "CIR",
    "PARKWAY": "PKWY",
    "PKWY": "PKWY",
    "TERRACE": "TER",
    "WAY": "WAY",
}

CANONICAL_DISTRICTS = [
    "Audubon Place",
    "Avondale East",
    "Avondale West",
    "Boulevard Oaks",
    "Broadacres",
    "Courtlandt Place",
    "First Montrose Commons",
    "Freedmen's Town",
    "Freeland",
    "Germantown",
    "Glenbrook Valley",
    "Highland Village",
    "Houston Heights East",
    "Houston Heights South",
    "Houston Heights West",
    "Main Street Market Square",
    "Norhill",
    "Old Sixth Ward",
    "Shadow Lawn",
    "Starkweather",
    "West Eleventh Place",
    "Westmoreland",
    "Woodland Heights",
]


def clean_ascii_punct(text: str) -> str:
    if not text:
        return ""
    s = (
        str(text)
        .replace("\u2014", " - ")
        .replace("\u2013", " - ")
        .replace("\u2018", "'")
        .replace("\u2019", "'")
        .replace("\u201c", '"')
        .replace("\u201d", '"')
        .replace("\u00bd", "1/2")
    )
    return re.sub(r"\s+", " ", s).strip()


def encode_url(url: str) -> str:
    parsed = urllib.parse.urlsplit(url.strip())
    scheme = parsed.scheme or "https"
    netloc = parsed.netloc
    # Bare houstontx.gov apex intermittently fails DNS resolution on CI runners;
    # canonicalize to https://www.houstontx.gov so fetches and emitted links stay reliable.
    if netloc.lower() == "houstontx.gov":
        netloc = "www.houstontx.gov"
        scheme = "https"
    elif netloc.lower() == "www.houstontx.gov" and scheme.lower() == "http":
        scheme = "https"
    path = urllib.parse.quote(urllib.parse.unquote(parsed.path), safe="/:@")
    query = urllib.parse.quote(urllib.parse.unquote(parsed.query), safe="=&")
    return urllib.parse.urlunsplit((scheme, netloc, path, query, ""))


def _is_retryable_http_status(code: int) -> bool:
    """Return True only for rate-limit (429) and 5xx transient server errors."""
    return code == 429 or code >= 500


def fetch_bytes(url: str, timeout: int = 25, retries: int = 3) -> bytes:
    enc = encode_url(url)
    if CACHE_DIR.parent.exists():
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        key = hashlib.sha1(enc.encode("utf-8")).hexdigest()[:16] + "_" + Path(urllib.parse.unquote(enc)).name
        key = re.sub(r"[^A-Za-z0-9._-]+", "_", key)
        cp = CACHE_DIR / key
        if cp.exists() and cp.stat().st_size > 200 and not enc.endswith(".html"):
            return cp.read_bytes()
    else:
        cp = None

    last_err: Exception | None = None
    attempts = max(1, int(retries))
    for attempt in range(attempts):
        try:
            req = urllib.request.Request(enc, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                data = resp.read()
            if cp is not None and not enc.endswith(".html") and len(data) > 200:
                cp.write_bytes(data)
            return data
        except urllib.error.HTTPError as exc:
            if not _is_retryable_http_status(exc.code):
                raise
            last_err = exc
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            last_err = exc
        if attempt + 1 < attempts:
            time.sleep(1.0 * (2**attempt))
    assert last_err is not None
    raise last_err


def pdf_bytes_to_layout_text(data: bytes) -> str:
    with tempfile.NamedTemporaryFile(suffix=".pdf") as tf:
        tf.write(data)
        tf.flush()
        return subprocess.check_output(["pdftotext", "-layout", tf.name, "-"], text=True)


def parse_meeting_date_from_url_or_text(url: str, text: str) -> str:
    fname = _url_filename(url)
    # Patterns: 10_08_2026, 09.10.2026, 05.09.24, hahc_100826
    m = re.search(r"(\d{1,2})[._-](\d{1,2})[._-](20\d{2})", fname)
    if m:
        mm, dd, yyyy = int(m.group(1)), int(m.group(2)), int(m.group(3))
        if 1 <= mm <= 12 and 1 <= dd <= 31:
            return f"{yyyy:04d}-{mm:02d}-{dd:02d}"
    m = re.search(r"(\d{1,2})[._-](\d{1,2})[._-](\d{2})(?!\d)", fname)
    if m:
        mm, dd, yy = int(m.group(1)), int(m.group(2)), int(m.group(3))
        if 1 <= mm <= 12 and 1 <= dd <= 31:
            return f"{2000 + yy:04d}-{mm:02d}-{dd:02d}"
    m_legacy = _LEGACY_ACTIVE_FOLDER_RE.search(url)
    if m_legacy:
        legacy_iso, _ = _parse_legacy_folder_date(m_legacy.group(1))
        if legacy_iso:
            return legacy_iso
    months = {
        "JANUARY": 1, "FEBRUARY": 2, "MARCH": 3, "APRIL": 4, "MAY": 5, "JUNE": 6,
        "JULY": 7, "AUGUST": 8, "SEPTEMBER": 9, "OCTOBER": 10, "NOVEMBER": 11, "DECEMBER": 12,
    }
    head = text[:2500].upper()
    m = re.search(
        r"(JANUARY|FEBRUARY|MARCH|APRIL|MAY|JUNE|JULY|AUGUST|SEPTEMBER|OCTOBER|NOVEMBER|DECEMBER)\s+(\d{1,2}),?\s+(20\d{2})",
        head,
    )
    if m:
        return f"{int(m.group(3)):04d}-{months[m.group(1)]:02d}-{int(m.group(2)):02d}"
    m = re.search(
        r"(\d{1,2})\s+(JANUARY|FEBRUARY|MARCH|APRIL|MAY|JUNE|JULY|AUGUST|SEPTEMBER|OCTOBER|NOVEMBER|DECEMBER)\s+(20\d{2})",
        head,
    )
    if m:
        return f"{int(m.group(3)):04d}-{months[m.group(2)]:02d}-{int(m.group(1)):02d}"
    return ""


def normalize_district_name(raw_dist: str) -> tuple[str, str]:
    """Return (canonical_historic_district_or_empty, landmark_label_or_empty)."""
    cleaned = clean_ascii_punct(raw_dist)
    if not cleaned:
        return "", ""
    upper = cleaned.upper()
    for cd in CANONICAL_DISTRICTS:
        if cd.upper() in upper:
            return cd, ""
    if "HEIGHTS SOUTH" in upper:
        return "Houston Heights South", ""
    if "HEIGHTS EAST" in upper:
        return "Houston Heights East", ""
    if "HEIGHTS WEST" in upper:
        return "Houston Heights West", ""
    if "SIXTH WARD" in upper or "6TH WARD" in upper:
        return "Old Sixth Ward", ""
    if "MARKET SQUARE" in upper:
        return "Main Street Market Square", ""
    if "FREEDMEN" in upper:
        return "Freedmen's Town", ""
    if "MONTROSE COMMONS" in upper:
        return "First Montrose Commons", ""
    if "11TH PLACE" in upper or "ELEVENTH PLACE" in upper:
        return "West Eleventh Place", ""
    lm = re.sub(r"^(LANDMARK|PLM|LM)\s*:\s*", "", cleaned, flags=re.I).strip()
    return "", lm


def classify_app_category(app_type: str, is_designation: bool = False) -> str:
    if is_designation:
        return "designation"
    u = app_type.upper()
    if "DESIGNATION" in u or "PROTECTED LANDMARK" in u or "LANDMARK" in u and "ALTERATION" not in u:
        return "designation"
    if "DEMOLITION" in u or "RELOCATION" in u:
        return "demolition_relocation"
    if "NEW CONSTRUCTION" in u or "INFILL" in u:
        return "new_construction"
    if "REMEDIATION" in u or "COR" in re.findall(r"\b[A-Z]+\b", u):
        return "remediation_cor"
    return "addition_alteration"


_COR_TOKEN_RE = re.compile(r"\bC\.?O\.?R\.?\b|REMEDIATION|WITHOUT\s+A\s+COA", re.I)


def classify_outcome(raw_rec: str, is_active_agenda: bool) -> tuple[str, str]:
    cleaned = clean_ascii_punct(raw_rec)
    if is_active_agenda and not cleaned:
        return "pending_agenda", "Scheduled for HAHC Public Hearing"
    u = cleaned.upper()
    if not u:
        return ("pending_agenda", "Scheduled for HAHC Public Hearing") if is_active_agenda else ("approved", "Approved")
    # Certificate of Remediation (COR) for unpermitted work always routes to denied_or_cor,
    # even when phrased as "COR for work performed without a COA" or "Approval and Issuance of COR".
    if _COR_TOKEN_RE.search(cleaned):
        return "denied_or_cor", cleaned
    # Partial approvals frequently state "Partial Approval: Denial of X, allowance of Y";
    # classify them as conditional/partial approval before checking generic "DENIAL".
    if "PARTIAL" in u:
        return "approved_conditions", cleaned
    if "DENIAL" in u or "DENIED" in u or "DENY" in u:
        return "denied_or_cor", cleaned
    if "NO RECOMMENDATION" in u:
        return ("pending_agenda", cleaned) if is_active_agenda else ("deferred", cleaned)
    if "DEFER" in u or "WITHDRAW" in u or "NO ACTION" in u:
        return "deferred", cleaned
    if "COND" in u:
        return "approved_conditions", cleaned
    if "APPROV" in u or "FORWARD" in u or "ACCEPT" in u:
        return "approved", cleaned
    if is_active_agenda:
        return "pending_agenda", cleaned
    return "approved", cleaned


def _extract_designation_address(text: str, match: re.Match[str]) -> str:
    """Return the designation street address, joining one indented continuation line unless
    line 1 ends with a sentence period (excluding street prefixes like W., St., Mt.) or
    line 2 starts an agenda section header or minutes directive.
    """
    addr1 = clean_ascii_punct(match.group("addr1"))
    tail = text[match.end() :]
    if tail.startswith("\n") and (
        not addr1.endswith(".") or bool(_WRAPPABLE_STREET_PREFIX_RE.search(addr1))
    ):
        next_line = tail[1:].split("\n", 1)[0]
        if next_line[:1] in (" ", "\t"):
            cont = clean_ascii_punct(next_line.split(",", 1)[0])
            if cont and not _CONTINUATION_STOP_RE.match(cont):
                addr1 = f"{addr1} {cont}"
    return re.sub(r"\s+HOUSTON.*$", "", addr1, flags=re.I).strip(" .")


_COL_NUM = 0
_COL_ADDR = 1
_COL_TYPE = 2
_COL_DIST = 3
_COL_REC = 4
_TABLE_DATA_COLS = (_COL_ADDR, _COL_TYPE, _COL_DIST, _COL_REC)

_COL_STARTER_PATTERNS: dict[int, re.Pattern[str]] = {
    _COL_ADDR: re.compile(r"^\d{1,5}(?:-[A-Za-z]|[A-Za-z])?\s+[A-Za-z0-9]"),
    _COL_TYPE: re.compile(
        r"^(?:Alteration|New\s+Construction|Demolition|Relocation|Addition|Revision|"
        r"Mandatory|Protected\s+Landmark|Landmark|Certificate\s+of)\b",
        re.I,
    ),
    _COL_DIST: re.compile(
        r"^(?:Houston\s+Heights|Norhill|Woodland\s+Heights|Westmoreland|Avondale|"
        r"Broadacres|Courtlandt|First\s+Montrose|Freedmen|Freeland|Glenbrook|"
        r"High\s+First\s+Ward|Highland\s+Village|Main\s+Street|Near\s+Northside|"
        r"Old\s+Sixth\s+Ward|Riverside|Shadow\s*Lawn|Starkweather|Germantown|"
        r"Boulevard\s+Oaks|Audubon|Fifth\s+Ward|Independence\s+Heights|"
        r"West\s+Eleventh|PLM|LM|Landmark)\b",
        re.I,
    ),
    _COL_REC: re.compile(
        r"^(?:Approval|Approved|Partial\s+Approval|Denial|Denied|Deny\b|"
        r"Deferred|Defer\b|Withdrawn|Withdraw|No\s+Action|No\s+Recommendation|"
        r"Issuance\s+of\s+COR|C\.?O\.?R\.?|Conditional|Forward|Recommend)\b",
        re.I,
    ),
}

_INCOMPLETE_TAIL_RE = re.compile(
    r"(?:[,:\-;/(\u2013\u2014]|\b(?:and|or|of|with|without|to|for|the|a|an|in|on|at|by|"
    r"from|as|no|not|does|meet|satisfy|w/))\s*$",
    re.I,
)

_STANDALONE_COMPLETE_REC_RE = re.compile(
    r"^(?:Approval|Approved|Denial|Denied|Deferred(?:\s+by\s+Staff)?|Withdrawn|No\s+Action)\.?\s*$",
    re.I,
)

_TABLE_SUBHEADER_WORDS_RE = re.compile(
    r"^(?:historic|district(?:/plm/lm)?|plm/lm|or|landmark|staff|recommendations?)"
    r"(?:\s+(?:historic|district(?:/plm/lm)?|plm/lm|or|landmark|staff|recommendations?))*$",
    re.I,
)
_TABLE_FOOTNOTE_STOP_RE = re.compile(r"^\*?\s*NOTE\s*:", re.I)
_TABLE_SUBJECT_SUBHEADER_RE = re.compile(
    r"^\(\s*SUBJECT\s+TO\s+COMMISSION\s+ACTION\s*\)$",
    re.I,
)
_PDF_DOCUSIGN_RE = re.compile(r"^Docusign\s+Envelope\s+ID:", re.I)
_PDF_PAGE_NUM_RE = re.compile(r"^HAHC\s+\d+\s+of\s+\d+$", re.I)


def _is_pdf_page_chrome(stripped: str) -> bool:
    return bool(_PDF_DOCUSIGN_RE.match(stripped) or _PDF_PAGE_NUM_RE.match(stripped))


def _normalize_item_num(raw_num: str) -> str:
    s = raw_num.strip()
    return str(int(s)) if s.isdigit() else s


def _cell_starts_new_row(col_idx: int, text: str) -> bool:
    stripped = text.strip()
    if not stripped:
        return False
    # Wrapped mid-sentence continuations in text columns start lowercase; genuine row starters do not.
    if col_idx in (_COL_TYPE, _COL_DIST, _COL_REC) and stripped[0].islower():
        return False
    pat = _COL_STARTER_PATTERNS.get(col_idx)
    return bool(pat and pat.match(stripped))


def _cell_ends_incomplete(text: str) -> bool:
    return bool(_INCOMPLETE_TAIL_RE.search(text.strip()))


class _NextAnchorContext(NamedTuple):
    has_on_anchor: bool
    remaining_after: int
    dist_prev: int
    dist_next: int


def _should_attach_below_line(
    col_idx: int,
    cand: str,
    has_prev: bool,
    prev_tail: str,
    taken_below: int,
    expected_below: int,
    next_ctx: _NextAnchorContext | None = None,
) -> bool:
    """Decide whether a below-anchor candidate line belongs to the preceding row cell."""
    incomplete = has_prev and _cell_ends_incomplete(prev_tail)
    starts_new = _cell_starts_new_row(col_idx, cand)
    next_needs_line = bool(next_ctx and not next_ctx.has_on_anchor and next_ctx.remaining_after == 0)

    # 1. Symmetric completion of a vertically centered cell takes priority over standalone
    # recommendation guards and secondary clause starters (e.g. "Denial." / "Issuance of COR"
    # or final-row "Approval" / "w/conditions"), while never stealing a new house-number
    # street address or the sole line needed above an empty-anchor next row.
    if taken_below < expected_below:
        if col_idx == _COL_ADDR and starts_new and not incomplete:
            return False
        if next_needs_line and starts_new and not incomplete:
            return False
        return True

    # 2. Hard starter boundary after symmetric completion is satisfied.
    if has_prev and starts_new and not incomplete:
        return False

    # 3. Continue mid-phrase incomplete tails unless this is the sole starter line for an empty next anchor.
    if incomplete:
        return not (next_needs_line and starts_new)

    # 4. Complete 1-line standalone recommendation (e.g. "Approval", "Denial") never steals extra lines.
    if col_idx == _COL_REC and has_prev and _STANDALONE_COMPLETE_REC_RE.match(prev_tail):
        return False

    # 5. Trailing lines past the last anchor stop once symmetric lines and incomplete tails are exhausted.
    if next_ctx is None:
        return False

    # 6. Inter-anchor proximity fallback (ties favor next_a, never prev_a).
    if next_needs_line:
        return False
    return next_ctx.dist_prev < next_ctx.dist_next


def _assign_table_columns_to_anchors(
    table_rows_raw: list[tuple[str, str, str, str, str]],
    anchor_indices: list[int],
) -> dict[int, list[list[int]]]:
    """Assign wrapped continuation lines to row anchors independently per column.

    HAHC PDF tables vertically center multi-line cells around each row's anchor line:
    a 1-line cell sits on the anchor (0 above, 0 below); a 2-line cell has 1 above and
    1 below (empty on anchor); a 3-line cell has 1 above, 1 on anchor, 1 below; a 4-line
    cell has 2 above and 2 below. Tracking `n_above` per column lets each cell claim its
    exact symmetric below-lines without bleeding starter lines across adjacent rows.
    """
    num_anchors = len(anchor_indices)
    assigned: dict[int, list[list[int]]] = {
        col_idx: [[] for _ in range(num_anchors)] for col_idx in _TABLE_DATA_COLS
    }

    for col_idx in _TABLE_DATA_COLS:
        col_assigned = assigned[col_idx]
        n_above = [0] * num_anchors

        # Lines immediately preceding the first anchor
        a0 = anchor_indices[0]
        pre0 = [k for k in range(max(0, a0 - 3), a0) if table_rows_raw[k][col_idx]]
        col_assigned[0].extend(pre0)
        n_above[0] = len(pre0)
        if table_rows_raw[a0][col_idx]:
            col_assigned[0].append(a0)

        # Gaps strictly between consecutive anchors
        for pos in range(1, num_anchors):
            prev_a = anchor_indices[pos - 1]
            next_a = anchor_indices[pos]
            gap = [k for k in range(prev_a + 1, next_a) if table_rows_raw[k][col_idx]]
            prev_lines = col_assigned[pos - 1]
            expected_below = n_above[pos - 1]
            next_has_on_anchor = bool(table_rows_raw[next_a][col_idx])

            taken_below = 0
            for idx_g, k in enumerate(gap):
                cand = table_rows_raw[k][col_idx]
                prev_tail = table_rows_raw[prev_lines[-1]][col_idx] if prev_lines else ""
                next_ctx = _NextAnchorContext(
                    has_on_anchor=next_has_on_anchor,
                    remaining_after=len(gap) - idx_g - 1,
                    dist_prev=k - prev_a,
                    dist_next=next_a - k,
                )
                if not _should_attach_below_line(
                    col_idx,
                    cand,
                    bool(prev_lines),
                    prev_tail,
                    taken_below,
                    expected_below,
                    next_ctx=next_ctx,
                ):
                    break
                prev_lines.append(k)
                taken_below += 1

            to_next = gap[taken_below:]
            col_assigned[pos].extend(to_next)
            n_above[pos] = len(to_next)
            if table_rows_raw[next_a][col_idx]:
                col_assigned[pos].append(next_a)

        # Trailing continuation lines after the last anchor
        last_pos = num_anchors - 1
        last_a = anchor_indices[last_pos]
        last_lines = col_assigned[last_pos]
        taken_trail = 0
        for k in range(last_a + 1, min(len(table_rows_raw), last_a + 4)):
            cand = table_rows_raw[k][col_idx]
            if not cand:
                continue
            prev_tail = table_rows_raw[last_lines[-1]][col_idx] if last_lines else ""
            if not _should_attach_below_line(
                col_idx,
                cand,
                bool(last_lines),
                prev_tail,
                taken_trail,
                n_above[last_pos],
                next_ctx=None,
            ):
                break
            last_lines.append(k)
            taken_trail += 1

    return assigned


def _is_table_anchor_row(
    table_rows_raw: list[tuple[str, str, str, str, str]],
    idx: int,
) -> bool:
    """Return True if row `idx` anchors a COA item (including vertically centered multi-line rows)."""
    row = table_rows_raw[idx]
    if not re.match(r"^(\d{1,2}|\*)$", row[_COL_NUM]):
        return False
    if re.search(r"\d", row[_COL_ADDR]):
        return True
    row_has_data = any(row[c] for c in (_COL_TYPE, _COL_DIST, _COL_REC))
    for adj_idx in (idx - 1, idx + 1):
        if 0 <= adj_idx < len(table_rows_raw):
            adj = table_rows_raw[adj_idx]
            if not adj[_COL_NUM] and re.search(r"\d", adj[_COL_ADDR]):
                if row_has_data or any(adj[c] for c in (_COL_TYPE, _COL_DIST, _COL_REC)):
                    return True
    return False


_MINUTES_ITEM_HEADER_RE = re.compile(
    r"^[ \t]*([A-G])\.?\s*(\d{1,2})\.?\s+(\d{1,5}(?:-[A-Za-z]|[A-Za-z])?\s+[^\n]+)$",
    re.M,
)
_MINUTES_NEXT_ITEM_LINE_RE = re.compile(r"^[A-G]\.?\s*\d{1,2}\.?\s+\d", re.I)
_MINUTES_CONFIRM_STAFF_RE = re.compile(
    r"\b(?:approv\w*|accept\w*)\s+staff(?:'s|\u2019s)?\s+recommendations?\b|\bas\s+written\b|\bas\s+recommended\b|\bper\s+staff\b",
    re.I,
)
_MINUTES_NEGATE_OR_OVERRIDE_RE = re.compile(
    r"\b(?:did\s+not|do(?:es)?\s+not|not\s+(?:accept\w*|approv\w*)|declin\w*|deni(?:ed|al)|deny|defer\w*|withdraw\w*|partial)\b",
    re.I,
)
# Distinguish newly added Commission conditions/amendments/exceptions from routine adoptions of
# already-listed staff conditions ("with conditions listed", "with the conditions.", "per staff").
_MINUTES_COMMISSION_MODIFIER_RE = re.compile(
    r"\b(?:"
    r"with\s+(?:the\s+)?(?:additional\s+|following\s+)?condition(?:s|ed)?\b"
    r"(?!\s*(?:[.;!?]|$|listed\b|recommended\b|as\s+written\b|and\s+accept\w*|per\s+staff\b|staff\s+conditions\b))"
    r"|with\s+(?:the\s+)?(?:amendment|exception|modification)\b"
    r"|conditioned\s+upon\b"
    r")",
    re.I,
)
_MINUTES_COMMON_STOP_RE = re.compile(
    r"^(?:Speaker\(s\):|Motion:|PUBLIC\s+COMMENTS|ADJOURNMENT)",
    re.I,
)
_MINUTES_STOP_FIELD_RE = re.compile(
    r"^(?:Speaker\(s\):|Motion:|Second:|Vote:|Opposed|Abstain|AGENDA\s+WAS|PUBLIC\s+COMMENTS|ADJOURNMENT)",
    re.I,
)
_MINUTES_FIELD_HEADER_RE = re.compile(
    r"^(?:Staff\s+recommendation|Commission\s+action)(?:\(s\)|s)?(?:\s+for\s+[^:]+)?:",
    re.I,
)
_MINUTES_STAFF_REC_RE = re.compile(r"^Staff\s+recommendation(?:\(s\)|s)?:\s*(.*)$", re.I)
_MINUTES_COMM_ACTION_RE = re.compile(
    r"^Commission\s+action(?:\(s\)|s)?"
    r"(?:\s+for\s+(?:both\s+)?(?:items?\s+)?"
    r"([A-G]\.?\s*\d{1,2}(?:\s*(?:,\s*(?:and|&)|,|&|and)\s*[A-G]\.?\s*\d{1,2})*))?\s*:\s*(.*)$",
    re.I,
)
_MINUTES_JOINT_REF_TOKEN_RE = re.compile(r"([A-G])\.?\s*(\d{1,2})", re.I)
_MINUTES_OMNIBUS_CONSENT_RE = re.compile(
    r"(?:\ball\s+items\s+listed\s+above\b|\b(?:all\s+)?item(?:\(s\)|s)?\s+[A-G]\.?,?\s*(?:No\.?'?s\.?\s*)?\d+\s*,)",
    re.I,
)


def _extract_minutes_commission_actions(text: str) -> dict[tuple[str, str], tuple[str, str]]:
    """Extract (item_num, house_num) -> (staff_rec, commission_action) from Minutes detail blocks."""
    actions: dict[tuple[str, str], tuple[str, str]] = {}
    headers = list(_MINUTES_ITEM_HEADER_RE.finditer(text))
    section_ref_to_key: dict[tuple[str, str], tuple[str, str]] = {}
    parsed_headers: list[tuple[int, re.Match[str], str, str]] = []
    for idx, hm in enumerate(headers):
        sec_letter = hm.group(1).upper()
        item_num = _normalize_item_num(hm.group(2))
        addr_line = clean_ascii_punct(hm.group(3))
        house_num, _ = normalize_addr_tokens(addr_line)
        if not house_num:
            continue
        parsed_headers.append((idx, hm, item_num, house_num))
        section_ref_to_key[(sec_letter, item_num)] = (item_num, house_num)

    joint_actions: list[tuple[list[tuple[str, str]], str]] = []
    for idx, hm, item_num, house_num in parsed_headers:
        block_end = headers[idx + 1].start() if idx + 1 < len(headers) else min(len(text), hm.end() + 1800)
        block = text[hm.end() : block_end]

        staff_parts: list[str] = []
        comm_parts: list[str] = []
        joint_refs: list[tuple[str, str]] = []
        mode = ""
        for raw_ln in block.splitlines():
            s = clean_ascii_punct(raw_ln)
            if not s or _is_pdf_page_chrome(s):
                continue
            if _MINUTES_NEXT_ITEM_LINE_RE.match(s):
                break
            if _MINUTES_STOP_FIELD_RE.match(s):
                if mode == "comm":
                    break
                mode = ""
                continue
            m_sr = _MINUTES_STAFF_REC_RE.match(s)
            if m_sr:
                mode = "staff"
                if m_sr.group(1):
                    staff_parts.append(m_sr.group(1))
                continue
            m_ca = _MINUTES_COMM_ACTION_RE.match(s)
            if m_ca:
                mode = "comm"
                if m_ca.group(1):
                    joint_refs = [
                        (ref_sec.upper(), _normalize_item_num(ref_num))
                        for ref_sec, ref_num in _MINUTES_JOINT_REF_TOKEN_RE.findall(m_ca.group(1))
                    ]
                if m_ca.group(2):
                    comm_parts.append(m_ca.group(2))
                continue
            if mode == "staff":
                staff_parts.append(s)
            elif mode == "comm":
                comm_parts.append(s)

        staff_rec = clean_ascii_punct(" ".join(staff_parts))
        comm_act = clean_ascii_punct(" ".join(comm_parts))
        if staff_rec and _MINUTES_OMNIBUS_CONSENT_RE.search(staff_rec):
            staff_rec = ""
        if comm_act and _MINUTES_OMNIBUS_CONSENT_RE.search(comm_act):
            comm_act = ""
            joint_refs = []
        if staff_rec or comm_act:
            actions[(item_num, house_num)] = (staff_rec, comm_act)
        if joint_refs and comm_act:
            joint_actions.append((joint_refs, comm_act))

    for joint_refs, comm_act in joint_actions:
        for ref_pair in joint_refs:
            target_key = section_ref_to_key.get(ref_pair)
            if not target_key:
                continue
            prev_sr, prev_ca = actions.get(target_key, ("", ""))
            if not prev_ca:
                actions[target_key] = (prev_sr, comm_act)

    return actions


def _truncate_action_detail(detail: str, limit: int = 150) -> str:
    return detail if len(detail) <= limit else (detail[: limit - 3].rstrip() + "...")


def _reconcile_minutes_rec_and_action(
    table_rec: str,
    staff_rec: str,
    comm_act: str,
) -> tuple[str, str]:
    """Reconcile summary-table recommendation with authoritative Minutes Commission action."""
    effective_staff = "" if (staff_rec and _MINUTES_OMNIBUS_CONSENT_RE.search(staff_rec)) else staff_rec
    effective_comm = "" if (comm_act and _MINUTES_OMNIBUS_CONSENT_RE.search(comm_act)) else comm_act
    best_staff = effective_staff if len(effective_staff) > len(table_rec) else (table_rec or effective_staff)
    if not effective_comm:
        return classify_outcome(best_staff, is_active_agenda=False)
    if _MINUTES_CONFIRM_STAFF_RE.search(effective_comm) and not _MINUTES_NEGATE_OR_OVERRIDE_RE.search(effective_comm):
        if not _MINUTES_COMMISSION_MODIFIER_RE.search(effective_comm):
            # Commission explicitly adopted staff's recommendation as written.
            return classify_outcome(best_staff or effective_comm, is_active_agenda=False)
        # Commission adopted staff's recommendation with added conditions, amendments, or exceptions.
        # Keep staff's denied_or_cor/deferred outcome when Minutes say "Approved staff recommendation
        # ... with additional condition" on a Denial/COR item (e.g. 2024-06-20 #8).
        staff_out, _ = classify_outcome(best_staff, is_active_agenda=False) if best_staff else ("", "")
        comm_out, det = classify_outcome(effective_comm, is_active_agenda=False)
        summary = _truncate_action_detail(det)
        if staff_out in ("denied_or_cor", "deferred") and comm_out in ("approved", "approved_conditions"):
            prefix = "Denial / COR - Commission Action: " if staff_out == "denied_or_cor" else "Commission Action: "
            return staff_out, f"{prefix}{summary}"
        final_out = "approved_conditions" if comm_out == "approved" else comm_out
        return final_out, f"Commission Action: {summary}"
    # Commission took an independent or overriding action (e.g., Deferred, Denied, Approved with conditions).
    out, det = classify_outcome(effective_comm, is_active_agenda=False)
    return out, f"Commission Action: {_truncate_action_detail(det)}"


def _is_table_terminator(stripped: str, *, after_blank: bool = False) -> bool:
    """Return True when a line terminates the current tabular COA section."""
    if (
        _MINUTES_FIELD_HEADER_RE.match(stripped)
        or _TABLE_FOOTNOTE_STOP_RE.match(stripped)
        or _MINUTES_COMMON_STOP_RE.match(stripped)
    ):
        return True
    if after_blank:
        return bool(re.match(r"^[A-G]\.\s+[A-Z0-9]", stripped) or _AGENDA_SECTION_HEADER_RE.match(stripped))
    return bool(_AGENDA_SECTION_HEADER_RE.match(stripped))


def _is_repeated_table_header(stripped: str, raw: str, prev_raw_low: str, has_rows: bool) -> bool:
    """Return True when a line is page chrome or a repeated table column subheader."""
    if (
        _is_pdf_page_chrome(stripped)
        or _TABLE_SUBJECT_SUBHEADER_RE.match(stripped)
        or ("address" in raw.lower() and "application type" in raw.lower())
    ):
        return True
    low = stripped.lower()
    if (
        _TABLE_SUBHEADER_WORDS_RE.match(stripped)
        and any(w in low for w in ("district", "plm", "landmark", "recommendation"))
        and len(stripped.split()) <= 5
        and (
            low not in ("recommendation", "recommendations")
            or not has_rows
            or ("address" in prev_raw_low and "application type" in prev_raw_low)
        )
    ):
        return True
    return False


def parse_coa_tables_from_text(
    text: str,
    meeting_date: str,
    pdf_url: str,
    is_active_agenda: bool,
    staff_reports: StaffReportCatalog | None = None,
) -> list[dict]:
    items: list[dict] = []
    lines = text.splitlines()
    catalog = staff_reports or StaffReportCatalog({}, [])

    # 1. Extract standalone Landmark / Protected Landmark Designation public hearing blocks.
    for m in _DESIGNATION_RE.finditer(text):
        lm_name = clean_ascii_punct(m.group("name"))
        addr = _extract_designation_address(text, m)
        snippet = clean_ascii_punct(text[max(0, m.start() - 40) : m.end() + 650])
        is_plm = "PROTECTED LANDMARK" in snippet.upper()
        outcome = "pending_agenda" if is_active_agenda else "approved"
        if "DENI" in snippet.upper():
            outcome = "denied_or_cor"
        elif "DEFER" in snippet.upper():
            outcome = "deferred"
        detail = (
            "Scheduled for HAHC Public Hearing (Landmark Designation)"
            if is_active_agenda
            else (
                "Approved forwarding to City Council for Protected Landmark (PLM) designation"
                if is_plm
                else "Approved forwarding to City Council for Landmark designation"
            )
        )
        items.append(
            {
                "meeting_date": meeting_date,
                "item_num": "PH",
                "address": addr,
                "app_type": "Protected Landmark (PLM) Designation" if is_plm else "Landmark (LM) Designation",
                "app_category": "designation",
                "historic_district": "",
                "landmark_name": lm_name,
                "outcome": outcome,
                "outcome_detail": detail,
                "is_active_agenda": is_active_agenda,
                "agenda_or_minutes_url": encode_url(pdf_url),
                "staff_report_url": (
                    match_staff_report_url("PH", addr, catalog)
                    if is_active_agenda
                    else ""
                ),
            }
        )

    # 2. Parse tabular COA sections using 2+-space token spans assigned to column centers
    minutes_actions = {} if is_active_agenda else _extract_minutes_commission_actions(text)
    i = 0
    n = len(lines)
    while i < n:
        line = lines[i]
        win_hdr = " ".join(lines[max(0, i - 1) : min(n, i + 2)])
        if (
            "address" in line.lower()
            and "application type" in line.lower()
            and any(k in win_hdr.lower() for k in ("historic", "district", "landmark"))
        ):
            # Compute header column centers across lines[i-1 .. i+1]
            def find_span_bounds(keyword_patterns: list[str], min_x: int = 0) -> tuple[int, int] | None:
                for hline in (lines[i], lines[max(0, i - 1)], lines[min(n - 1, i + 1)]):
                    for pat in keyword_patterns:
                        m = re.search(pat, hline, re.I)
                        if m and m.start() >= min_x:
                            return (m.start(), m.end())
                return None

            b_num = find_span_bounds([r"#", r"\bNo\.?\b"], 0) or (2, 5)
            b_addr = find_span_bounds([r"\bAddress\b"], b_num[0] + 1) or (12, 22)
            b_type = find_span_bounds([r"Application\s+Type"], b_addr[1] + 2) or (36, 54)
            b_dist = find_span_bounds(
                [r"Historic\s+District(?:\s+or)?", r"Historic", r"District/PLM/LM", r"\bLandmark\b"],
                b_type[1] + 2,
            ) or (64, 82)
            b_rec = find_span_bounds(
                [r"Staff\s+Recommendation", r"\bStaff\b", r"Recommendation"],
                b_dist[0] + 10,
            )

            col_defs: list[tuple[str, float, float]] = [
                ("num", float(b_num[0]), (b_num[0] + b_num[1]) / 2.0),
                ("addr", float(b_addr[0]), (b_addr[0] + b_addr[1]) / 2.0),
                ("type", float(b_type[0]), (b_type[0] + b_type[1]) / 2.0),
                ("dist", float(b_dist[0]), (b_dist[0] + b_dist[1]) / 2.0),
            ]
            if b_rec and b_rec[0] > b_dist[0] + 8:
                col_defs.append(("rec", float(b_rec[0]), (b_rec[0] + b_rec[1]) / 2.0))

            # Advance past multi-line header rows using the canonical subheader predicate
            i += 1
            while i < n:
                raw_hdr = lines[i].replace("\x0c", "")
                st_hdr = raw_hdr.strip()
                prev_hdr_low = lines[i - 1].lower() if i > 0 else ""
                if not st_hdr or _is_repeated_table_header(st_hdr, raw_hdr, prev_hdr_low, has_rows=False):
                    i += 1
                    continue
                break

            table_rows_raw: list[tuple[str, str, str, str, str]] = []
            while i < n:
                raw = lines[i].replace("\x0c", "")
                stripped = raw.strip()
                if not stripped:
                    look = i + 1
                    while look < min(n, i + 8) and not lines[look].strip():
                        look += 1
                    if look < n and _is_table_terminator(lines[look].strip(), after_blank=True):
                        break
                    i += 1
                    continue

                if _is_table_terminator(stripped, after_blank=False):
                    break

                prev_raw_low = lines[i - 1].lower() if i > 0 else ""
                if _is_repeated_table_header(stripped, raw, prev_raw_low, bool(table_rows_raw)):
                    i += 1
                    continue

                buckets_line = {"num": [], "addr": [], "type": [], "dist": [], "rec": []}
                spans = list(re.finditer(r"\S+(?:\s\S+)*", raw))
                for sp_idx, m_sp in enumerate(spans):
                    txt_sp = m_sp.group(0).strip()
                    sx, ex = m_sp.start(), m_sp.end()
                    mx = (sx + ex) / 2.0
                    if sp_idx == 0 and re.match(r"^(\d{1,2}|\*)\.?$", txt_sp) and sx < col_defs[1][2]:
                        buckets_line["num"].append(txt_sp.rstrip("."))
                        continue
                    if sp_idx == 0 and sx < col_defs[1][2]:
                        m_comb = re.match(r"^(\d{1,2}|\*)\.?\s+(\d{2,5}\b.*)$", txt_sp)
                        if m_comb:
                            buckets_line["num"].append(m_comb.group(1))
                            buckets_line["addr"].append(m_comb.group(2))
                            continue
                    # Pick column minimizing blend of left-edge distance and center distance (excluding 'num')
                    best_col = min(
                        col_defs[1:],
                        key=lambda cd: min(abs(sx - cd[1]), abs(mx - cd[2])),
                    )[0]
                    buckets_line[best_col].append(txt_sp)

                table_rows_raw.append(
                    (
                        " ".join(buckets_line["num"]).strip(),
                        " ".join(buckets_line["addr"]).strip(),
                        " ".join(buckets_line["type"]).strip(),
                        " ".join(buckets_line["dist"]).strip(),
                        " ".join(buckets_line["rec"]).strip(),
                    )
                )
                i += 1

            anchor_indices = [
                idx for idx in range(len(table_rows_raw)) if _is_table_anchor_row(table_rows_raw, idx)
            ]
            if not anchor_indices:
                continue

            col_assigned = _assign_table_columns_to_anchors(table_rows_raw, anchor_indices)

            for pos_a, a in enumerate(anchor_indices):
                item_num = _normalize_item_num(table_rows_raw[a][_COL_NUM])
                addr_str = clean_ascii_punct(
                    " ".join(table_rows_raw[k][_COL_ADDR] for k in col_assigned[_COL_ADDR][pos_a] if table_rows_raw[k][_COL_ADDR])
                )
                type_str = clean_ascii_punct(
                    " ".join(table_rows_raw[k][_COL_TYPE] for k in col_assigned[_COL_TYPE][pos_a] if table_rows_raw[k][_COL_TYPE])
                )
                dist_str = clean_ascii_punct(
                    " ".join(table_rows_raw[k][_COL_DIST] for k in col_assigned[_COL_DIST][pos_a] if table_rows_raw[k][_COL_DIST])
                )
                rec_str = clean_ascii_punct(
                    " ".join(table_rows_raw[k][_COL_REC] for k in col_assigned[_COL_REC][pos_a] if table_rows_raw[k][_COL_REC])
                )

                addr_str = addr_str.rstrip(".,;")
                house_num, rem_tokens = normalize_addr_tokens(addr_str)
                if not house_num or not rem_tokens:
                    continue

                hd_name, lm_name = normalize_district_name(dist_str)
                app_cat = classify_app_category(type_str)
                if not is_active_agenda and (item_num, house_num) in minutes_actions:
                    staff_rec_blk, comm_act_blk = minutes_actions[(item_num, house_num)]
                    outcome, outcome_detail = _reconcile_minutes_rec_and_action(
                        rec_str,
                        staff_rec_blk,
                        comm_act_blk,
                    )
                else:
                    outcome, outcome_detail = classify_outcome(rec_str, is_active_agenda)

                sr_url = ""
                if is_active_agenda:
                    sr_url = match_staff_report_url(item_num, addr_str, catalog)

                items.append(
                    {
                        "meeting_date": meeting_date,
                        "item_num": item_num,
                        "address": addr_str,
                        "app_type": type_str or "Certificate of Appropriateness",
                        "app_category": app_cat,
                        "historic_district": hd_name,
                        "landmark_name": lm_name,
                        "outcome": outcome,
                        "outcome_detail": outcome_detail,
                        "is_active_agenda": is_active_agenda,
                        "agenda_or_minutes_url": encode_url(pdf_url),
                        "staff_report_url": sr_url,
                    }
                )
        else:
            i += 1

    return items


_STREET_SUFFIX_ALL = frozenset(STREET_SUFFIX_MAP.keys()) | frozenset(STREET_SUFFIX_MAP.values())
# Multi-character directionals and street suffixes excluded from core street-name tokens;
# single-character directionals (N/S/E/W) and unit letters (1718-B) are filtered by len(tok) >= 2.
_STREET_SKIP_TOKENS = frozenset(
    {
        "NE",
        "NW",
        "SE",
        "SW",
        "NORTH",
        "SOUTH",
        "EAST",
        "WEST",
        "NORTHEAST",
        "NORTHWEST",
        "SOUTHEAST",
        "SOUTHWEST",
    }
    | _STREET_SUFFIX_ALL
)


def _extract_filename_house_number(fname: str) -> str:
    """Return the leading street house number from a staff report filename, or empty string."""
    m = _FILENAME_HNUM_RE.search(fname)
    return m.group(1) if m else ""


_CARDINAL_SINGLE_LETTERS = frozenset({"N", "S", "E", "W"})


def _extract_core_street_tokens_from_words(words: list[str]) -> list[str]:
    """Extract core street tokens from normalized uppercase words using symmetric two-pass filtering.

    Pass 1 keeps multi-character non-directional/non-suffix words plus numeric street tokens
    (e.g. ``11`` in ``W 11 St`` or ``8`` in ``W 8 St``). Pass 2 falls back to multi-character
    non-suffix words first (preserving ``North Blvd`` while dropping leading ``W`` or leaked unit
    letters like ``B`` in ``1718-B North Blvd``), and when only single-character non-suffix tokens
    remain, strips a leading cardinal directional if another token follows (``E Avenue B`` -> ``B``).
    """
    core = [tok for tok in words if (len(tok) >= 2 or tok.isdigit()) and tok not in _STREET_SKIP_TOKENS]
    if core:
        return core
    non_suffix = [tok for tok in words if tok not in _STREET_SUFFIX_ALL]
    multi_char = [tok for tok in non_suffix if len(tok) >= 2]
    if multi_char:
        return multi_char
    if len(non_suffix) > 1 and non_suffix[0] in _CARDINAL_SINGLE_LETTERS:
        return non_suffix[1:]
    return non_suffix


def _extract_core_street_tokens(addr_str: str) -> tuple[str, list[str]]:
    """Return `(house_number, core_street_tokens)` stripped of directionals and street suffixes."""
    hnum, rem = normalize_addr_tokens(addr_str)
    if not hnum:
        return "", []
    return hnum, _extract_core_street_tokens_from_words(rem)


_REPORT_BOILERPLATE_TOKENS = frozenset(
    {
        "HAHC",
        "DRAFT",
        "FINAL",
        "ACTION",
        "ADD",
        "ADDITION",
        "ALT",
        "ALTERATION",
        "NC",
        "NEW",
        "CONSTRUCTION",
        "GARAGE",
        "CARPORT",
        "PORCH",
        "SIGN",
        "WINDOW",
        "WINDOWS",
        "DOOR",
        "DOORS",
        "SIDING",
        "TRIM",
        "REV",
        "REVISION",
        "COR",
        "REMEDIATION",
        "DEMO",
        "DEMOLITION",
        "RELOCATION",
        "REPORT",
        "STAFF",
        "COA",
        "PLM",
        "LM",
        "LANDMARK",
        "PROTECTED",
    }
)


def _extract_filename_street_tokens(fname: str) -> list[str]:
    """Extract core street tokens from a staff report filename after stripping extension,
    leading section/house-number prefix, embedded dates, and boilerplate action words.
    """
    stem = re.sub(r"\.pdf$", "", fname, flags=re.I)
    rest = _FILENAME_PREFIX_AND_HNUM_RE.sub("", stem, count=1)
    rest = _EMBEDDED_DATE_RE.sub(" ", rest)
    words = [
        tok
        for tok in re.findall(r"[A-Z0-9]+", clean_ascii_punct(rest).upper())
        if tok not in _REPORT_BOILERPLATE_TOKENS
    ]
    return _extract_core_street_tokens_from_words(words)


def _filename_has_named_street(fname: str) -> bool:
    """Return True if a staff report filename embeds a recognizable street name."""
    return bool(_extract_filename_street_tokens(fname))


def _filename_matches_street(fname: str, street_tokens: list[str]) -> bool:
    if not street_tokens:
        return False
    fname_street_tokens = set(_extract_filename_street_tokens(fname))
    return any(tok in fname_street_tokens for tok in street_tokens)


def _first_exact_report(urls: list[str], hnum: str, street_tokens: list[str]) -> str:
    """Return the first URL matching both leading house number and core street tokens."""
    if not hnum or not street_tokens:
        return ""
    for u in urls:
        fname = _url_filename(u)
        if _extract_filename_house_number(fname) == hnum and _filename_matches_street(
            fname, street_tokens
        ):
            return u
    return ""


def _first_unnamed_street_report(urls: list[str], hnum: str) -> str:
    """Return the first URL matching `hnum` whose filename embeds no named street."""
    if not hnum:
        return ""
    for u in urls:
        fname = _url_filename(u)
        if _extract_filename_house_number(fname) == hnum and not _filename_has_named_street(fname):
            return u
    return ""


def _url_sort_date_key(url: str) -> str:
    """Extract an ISO-comparable date sort key, falling back to `/planning/YYYY/` or `/hahc_*YYYY*/` year."""
    mdate = parse_meeting_date_from_url_or_text(url, "")
    if mdate:
        return mdate
    m = _PLANNING_YEAR_DIR_RE.search(url)
    if m:
        return f"{m.group(1)}-00-00"
    m_legacy = _LEGACY_ACTIVE_FOLDER_RE.search(url)
    if m_legacy:
        _, legacy_year = _parse_legacy_folder_date(m_legacy.group(1))
        if legacy_year is not None:
            return f"{legacy_year:04d}-00-00"
    return ""


def _sort_newest_first(urls: list[str]) -> list[str]:
    return sorted(urls, key=_url_sort_date_key, reverse=True)


class StaffReportCatalog(NamedTuple):
    """Active-docket staff report PDFs separated by key namespace.

    Attributes:
        coded: Mapping from normalized section+item code (e.g. ``"A01"``, ``"B12"``)
            to candidate URLs.
        landmark: Uncoded single-letter landmark/public-hearing report URLs
            (e.g. ``A_1818_Sunset_Blvd_Protected_Landmark_Report.pdf``).
    """

    coded: dict[str, list[str]]
    landmark: list[str]

    def match(self, item_num: str, addr_str: str) -> str:
        """Match an active-agenda COA or public-hearing (`"PH"`) item to its staff report PDF.

        Precedence rules:
        1. `"PH"` public hearings scan only `self.landmark` (sorted newest-first, never numbered
           COA reports) and require both leading house number and core street-token agreement
           (returns `""` if either is absent).
        2. Numeric COA items collect all `[A-Z]{NN}` section candidates sorted newest-first across
           sections (stable alphabetical code order on date ties) and check house+street matches first.
        3. All non-`"PH"` items next scan all remaining coded reports sorted newest-first requiring
           house+street agreement.
        4. Numeric misses finally fall back to house-number-only match on street-unnamed section
           candidates, or to the sole section code's newest URL when its filename embeds no house number.
        """
        hnum, street_tokens = _extract_core_street_tokens(addr_str)

        if item_num == "PH":
            return _first_exact_report(_sort_newest_first(self.landmark), hnum, street_tokens)

        matching_codes: list[str] = []
        section_urls: list[str] = []
        if item_num.isdigit():
            suffix = f"{int(item_num):02d}"
            matching_codes = [
                code
                for code in sorted(self.coded)
                if len(code) == 3 and code[0].isalpha() and code[1:] == suffix
            ]
            section_urls = _sort_newest_first(
                [u for code in matching_codes for u in self.coded[code]]
            )
            hit = _first_exact_report(section_urls, hnum, street_tokens)
            if hit:
                return hit

        excluded = set(matching_codes)
        other_coded = _sort_newest_first(
            [u for code in sorted(self.coded) if code not in excluded for u in self.coded[code]]
        )
        hit = _first_exact_report(other_coded, hnum, street_tokens)
        if hit:
            return hit

        if not section_urls:
            return ""

        hit = _first_unnamed_street_report(section_urls, hnum)
        if hit:
            return hit

        if len(matching_codes) == 1:
            candidate = section_urls[0]
            if not _extract_filename_house_number(_url_filename(candidate)):
                return candidate
        return ""


class ClassifiedHahcPagePdfs(NamedTuple):
    """Classified PDF links scraped from HAHC.html.

    Attributes:
        active_agenda_pdfs: Active docket agenda PDFs sorted newest-first by date.
        staff_reports: Structured active-docket staff reports (`StaffReportCatalog`).
        guideline_updates: Active design-guideline redline/slide PDF metadata dicts.
        minutes_pdfs: Meeting minutes PDFs from `MIN_TRACKER_YEAR` onward.
    """

    active_agenda_pdfs: list[str]
    staff_reports: StaffReportCatalog
    guideline_updates: list[dict[str, str]]
    minutes_pdfs: list[str]


def match_staff_report_url(
    item_num: str,
    addr_str: str,
    staff_reports: StaffReportCatalog,
) -> str:
    """Delegate active-agenda staff report lookup to `staff_reports.match`."""
    return staff_reports.match(item_num, addr_str)


def classify_hahc_page_pdf_urls(pdf_urls: list[str]) -> ClassifiedHahcPagePdfs:
    """Classify PDF links scraped from HAHC.html across legacy `/hahc_MMDDYY/` folders
    and the City of Houston CMS `/planning/YYYY/` layout (`MIN_TRACKER_YEAR` onward).

    Returns a `ClassifiedHahcPagePdfs` NamedTuple with active agendas and staff-report lists
    sorted newest-first by embedded meeting date (falling back to `/planning/YYYY/` year) so
    multi-meeting pages never let older PDFs overwrite the current docket.
    """
    active_agenda_pdfs: list[str] = []
    coded_staff_reports: dict[str, list[str]] = defaultdict(list)
    landmark_staff_reports: list[str] = []
    guideline_updates: list[dict[str, str]] = []
    minutes_pdfs: list[str] = []

    for u in pdf_urls:
        ul = u.lower()
        fname = _url_filename(u)
        fl = fname.lower()
        if "ethics" in ul or "parkingmap" in ul:
            continue
        is_recent_planning_dir = _has_tracked_year(_PLANNING_YEAR_DIR_RE, ul)
        is_legacy_active_folder = _is_tracked_legacy_active_folder(ul)
        is_active_folder = is_legacy_active_folder or is_recent_planning_dir

        if _has_tracked_year(_MINUTES_YEAR_DIR_RE, ul) or (
            "minutes" in fl and is_active_folder
        ):
            minutes_pdfs.append(u)
            continue

        if not is_active_folder:
            continue
        if any(skip in fl for skip in _NON_DOCKET_FILENAME_TOKENS):
            continue

        if "agenda" in fl:
            active_agenda_pdfs.append(u)
            continue

        m_code = _CODED_STAFF_REPORT_RE.match(fname)
        if m_code:
            code = f"{m_code.group(1).upper()}{int(m_code.group(2)):02d}"
            coded_staff_reports[code].append(u)
        elif _LANDMARK_REPORT_RE.match(fname) and ("landmark" in fl or "report" in fl):
            landmark_staff_reports.append(u)
        elif "redline" in fl or "guideline" in fl or ("update" in fl and "slides" in fl):
            guideline_updates.append(
                {
                    "title": clean_ascii_punct(re.sub(r"\.pdf$", "", fname, flags=re.I).replace("_", " ")),
                    "pdf_url": u,
                }
            )

    sorted_coded = {code: _sort_newest_first(urls) for code, urls in coded_staff_reports.items()}
    return ClassifiedHahcPagePdfs(
        active_agenda_pdfs=_sort_newest_first(active_agenda_pdfs),
        staff_reports=StaffReportCatalog(
            coded=sorted_coded,
            landmark=_sort_newest_first(landmark_staff_reports),
        ),
        guideline_updates=guideline_updates,
        minutes_pdfs=minutes_pdfs,
    )


def normalize_addr_tokens(address: str) -> tuple[str, list[str]]:
    u = clean_ascii_punct(address).upper()
    u = re.sub(r"\b1\s*/\s*2\b", "", u)
    u = re.sub(r"[^A-Z0-9\s]", " ", u)
    parts = u.split()
    if not parts:
        return "", []
    m = re.match(r"^(\d+)[A-Z]?$", parts[0])
    if not m:
        return "", []
    hnum = m.group(1)
    rem = parts[1:]
    if rem and rem[-1] in STREET_SUFFIX_MAP:
        rem[-1] = STREET_SUFFIX_MAP[rem[-1]]
    return hnum, rem


def point_in_ring(lng: float, lat: float, ring: list) -> bool:
    inside = False
    n = len(ring)
    j = n - 1
    for i in range(n):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if ((yi > lat) != (yj > lat)) and (lng < (xj - xi) * (lat - yi) / ((yj - yi) or 1e-12) + xi):
            inside = not inside
        j = i
    return inside


def point_in_geom(lng: float, lat: float, geom: dict) -> bool:
    gtype = geom.get("type")
    coords = geom.get("coordinates") or []
    if gtype == "Polygon" and coords:
        return point_in_ring(lng, lat, coords[0])
    if gtype == "MultiPolygon":
        return any(poly and point_in_ring(lng, lat, poly[0]) for poly in coords)
    return False


class ParcelGeocoder:
    def __init__(self, overlays: dict, search_index: list[dict]) -> None:
        self._shard_cache: dict[str, dict] = {}
        self.district_polys: list[tuple[str, dict, tuple[float, float]]] = []
        for feat in overlays.get("historic_districts", {}).get("features", []):
            props = feat.get("properties", {})
            geom = feat.get("geometry") or {}
            dname = clean_ascii_punct(
                props.get("district_name") or props.get("NAME") or props.get("name") or ""
            )
            dname_canon, _ = normalize_district_name(dname)
            label = dname_canon or dname
            # Compute simple centroid fallback
            ring = (
                geom.get("coordinates", [[]])[0]
                if geom.get("type") == "Polygon"
                else (geom.get("coordinates", [[[]]])[0][0] if geom.get("type") == "MultiPolygon" else [])
            )
            if ring:
                cx = sum(p[0] for p in ring) / len(ring)
                cy = sum(p[1] for p in ring) / len(ring)
                self.district_polys.append((label, geom, (cx, cy)))

        self.addr_fast: dict[str, dict] = {}
        for row in search_index:
            addr = (row.get("address") or "").strip()
            lon = row.get("lon") or row.get("lng")
            lat = row.get("lat")
            if addr and lon and lat:
                hnum, toks = normalize_addr_tokens(addr)
                if hnum and toks:
                    key = f"{hnum} {' '.join(toks)}"
                    if key not in self.addr_fast or row.get("hcad_num"):
                        self.addr_fast[key] = {
                            "hcad_num": str(row.get("hcad_num") or ""),
                            "lng": float(lon),
                            "lat": float(lat),
                            "year_built": int(row.get("year_built") or 0),
                        }

    def _load_shard(self, shard_key: str) -> dict:
        if shard_key not in self._shard_cache:
            self._shard_cache[shard_key] = read_json_or_gzip_shard(
                DATA_DIR / "address_shards",
                f"addr_{shard_key}",
            )
        return self._shard_cache[shard_key]

    def resolve(self, address: str, district_hint: str = "") -> dict | None:
        hnum, toks = normalize_addr_tokens(address)
        if not hnum or not toks:
            return None
        exact_key = f"{hnum} {' '.join(toks)}"
        if exact_key in self.addr_fast:
            res = dict(self.addr_fast[exact_key])
            res["matched_district"] = self._district_at(res["lng"], res["lat"]) or district_hint
            return res

        shard_key = hnum[:2].ljust(2, "0")
        shard = self._load_shard(shard_key)
        core_toks = [t for t in toks if t not in set(STREET_SUFFIX_MAP.values())]
        target_street = " ".join(toks)
        best = None
        best_score = -1

        for st_name, rows in shard.items():
            st_upper = st_name.upper().strip()
            if core_toks and not all(t in st_upper.split() or t in st_upper for t in core_toks):
                continue
            for r in rows:
                if str(r[0]).upper() == hnum:
                    lng, lat = float(r[1]), float(r[2])
                    yr = int(r[3] or 0)
                    hcad = str(r[4] or "")
                    score = 10 if st_upper == target_street else (6 if st_upper.split()[:len(core_toks)] == core_toks else 3)
                    dist_at = self._district_at(lng, lat)
                    if district_hint and dist_at and dist_at.upper() == district_hint.upper():
                        score += 20
                    if hcad:
                        score += 2
                    if score > best_score:
                        best_score = score
                        best = {
                            "hcad_num": hcad,
                            "lng": lng,
                            "lat": lat,
                            "year_built": yr,
                            "matched_district": dist_at or district_hint,
                        }
        return best

    def _district_at(self, lng: float, lat: float) -> str:
        for dname, geom, _ in self.district_polys:
            if point_in_geom(lng, lat, geom):
                return dname
        return ""


def _probe_url_status_once(enc: str, timeout: int = 15) -> int:
    """Probe a URL once via HEAD, falling back to a 64-byte Range GET on HTTP 405."""
    try:
        req = urllib.request.Request(enc, method="HEAD", headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status
    except urllib.error.HTTPError as e:
        if e.code != 405:
            return e.code
        try:
            req = urllib.request.Request(enc, headers={"User-Agent": USER_AGENT, "Range": "bytes=0-64"})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return resp.status
        except urllib.error.HTTPError as e2:
            return e2.code
        except (urllib.error.URLError, TimeoutError, OSError):
            return 0
    except (urllib.error.URLError, TimeoutError, OSError):
        return 0


def verify_urls_head(urls: list[str], retries: int = 2) -> dict[str, int]:
    results: dict[str, int] = {}
    attempts = max(1, int(retries))
    for u in urls:
        enc = encode_url(u)
        status = 0
        for attempt in range(attempts):
            status = _probe_url_status_once(enc, timeout=15)
            if not (status == 0 or _is_retryable_http_status(status)):
                break
            if attempt + 1 < attempts:
                time.sleep(0.8 * (attempt + 1))
        results[enc] = status
    return results


def main() -> None:
    print("Fetching City of Houston HAHC page:", HAHC_PAGE_URL)
    html = fetch_bytes(HAHC_PAGE_URL).decode("utf-8", "ignore")
    hrefs = re.findall(r'href=["\']([^"\']+)["\']', html, re.I)

    pdf_urls: list[str] = []
    for h in hrefs:
        if ".pdf" in h.lower():
            full = urllib.parse.urljoin(HAHC_PAGE_URL, h.strip())
            enc = encode_url(full)
            if enc not in pdf_urls:
                pdf_urls.append(enc)

    classified = classify_hahc_page_pdf_urls(pdf_urls)
    active_agenda_pdfs = classified.active_agenda_pdfs
    staff_report_catalog = classified.staff_reports
    guideline_updates = classified.guideline_updates
    minutes_pdfs = classified.minutes_pdfs

    # Deduplicate same meeting date (prefer ACTION over DRAFT if both exist)
    by_date_pdf: dict[str, tuple[int, str, str]] = {}
    for u in minutes_pdfs:
        try:
            txt = pdf_bytes_to_layout_text(fetch_bytes(u))
        except Exception as exc:
            print("  Skipping unreadable PDF:", u, exc)
            continue
        mdate = parse_meeting_date_from_url_or_text(u, txt)
        if not _has_tracked_year(_ISO_DATE_YEAR_RE, mdate):
            continue
        prio = 2 if "action" in u.lower() else 1
        if mdate not in by_date_pdf or prio > by_date_pdf[mdate][0]:
            by_date_pdf[mdate] = (prio, u, txt)

    all_filings: list[dict] = []
    current_cycle_date = ""
    current_agenda_url = active_agenda_pdfs[0] if active_agenda_pdfs else ""
    if current_agenda_url:
        ag_txt = pdf_bytes_to_layout_text(fetch_bytes(current_agenda_url))
        current_cycle_date = parse_meeting_date_from_url_or_text(current_agenda_url, ag_txt)
        ag_items = parse_coa_tables_from_text(
            ag_txt,
            current_cycle_date,
            current_agenda_url,
            is_active_agenda=True,
            staff_reports=staff_report_catalog,
        )
        print(f"Active HAHC Agenda ({current_cycle_date}): {len(ag_items)} items parsed")
        all_filings.extend(ag_items)

    for mdate in sorted(by_date_pdf.keys(), reverse=True):
        if mdate == current_cycle_date:
            continue
        _, u, txt = by_date_pdf[mdate]
        m_items = parse_coa_tables_from_text(
            txt,
            mdate,
            u,
            is_active_agenda=False,
        )
        print(f"  Minutes {mdate}: {len(m_items)} items")
        all_filings.extend(m_items)

    distinct_raw_meetings = len({it["meeting_date"] for it in all_filings if it.get("meeting_date")})
    print(f"Total raw HAHC items parsed across {distinct_raw_meetings} meetings: {len(all_filings)}")

    overlays = json.loads((DATA_DIR / "overlays.json").read_text())
    search_index = json.loads((DATA_DIR / "search_index.json").read_text())
    geocoder = ParcelGeocoder(overlays, search_index)

    geocoded_filings: list[dict] = []
    unmatched_addrs: list[str] = []
    for idx, item in enumerate(all_filings):
        geo = geocoder.resolve(item["address"], item["historic_district"])
        if not geo:
            unmatched_addrs.append(f"{item['address']} ({item['historic_district'] or item['landmark_name']})")
            continue
        hd = item["historic_district"] or geo["matched_district"] or ""
        filing_id = f"hahc_{item['meeting_date'].replace('-', '')}_{idx:04d}"
        rec = {
            **item,
            "filing_id": filing_id,
            "historic_district": hd,
            "hcad_num": geo["hcad_num"],
            "lng": round(geo["lng"], 6),
            "lat": round(geo["lat"], 6),
            "year_built": geo["year_built"],
        }
        geocoded_filings.append(rec)

    print(f"Geocoded {len(geocoded_filings)} / {len(all_filings)} filings ({len(unmatched_addrs)} unmatched)")
    if unmatched_addrs:
        print("Sample unmatched:", unmatched_addrs[:12])

    # Sort chronologically newest first
    geocoded_filings.sort(
        key=lambda r: (1 if r["is_active_agenda"] else 0, r["meeting_date"], r["address"]),
        reverse=True,
    )

    # Verify HTTP 200 on all distinct PDF URLs referenced
    distinct_urls = sorted(
        {
            u
            for r in geocoded_filings
            for u in (r.get("agenda_or_minutes_url", ""), r.get("staff_report_url", ""))
            if u
        }
        | ({current_agenda_url} if current_agenda_url else set())
        | {g["pdf_url"] for g in guideline_updates}
    )
    print(f"Verifying HTTP status on {len(distinct_urls)} unique HAHC PDF URLs...")
    url_status = verify_urls_head(distinct_urls)
    bad_urls = {u: st for u, st in url_status.items() if st not in (200, 206)}
    if bad_urls:
        print("WARNING - non-200 URLs detected:", bad_urls)
    else:
        print(f"All {len(distinct_urls)} unique HAHC PDF URLs returned HTTP 200!")

    # Group by parcel key (`hcad_num` if 13 digits else rounded `lng,lat`) for map pins
    by_parcel: dict[str, list[dict]] = defaultdict(list)
    for r in geocoded_filings:
        pkey = r["hcad_num"] if len(r["hcad_num"]) == 13 else f"{r['lng']:.5f}_{r['lat']:.5f}"
        by_parcel[pkey].append(r)

    features: list[dict] = []
    for pkey, flist in by_parcel.items():
        top = flist[0]
        has_active = any(f["is_active_agenda"] for f in flist)
        has_demo = any(f["app_category"] == "demolition_relocation" for f in flist)
        has_desig = any(f["app_category"] == "designation" for f in flist)
        has_denied = any(f["outcome"] == "denied_or_cor" for f in flist)
        primary_cat = (
            "active_agenda"
            if has_active
            else (
                "demolition_relocation"
                if has_demo
                else ("designation" if has_desig else top["app_category"])
            )
        )
        slug = re.sub(r"[^a-z0-9]+", "_", f"{pkey}_{top['address'].lower()}").strip("_")
        compact_filings = [
            {
                "meeting_date": f["meeting_date"],
                "item_num": f["item_num"],
                "app_type": f["app_type"],
                "app_category": f["app_category"],
                "outcome": f["outcome"],
                "outcome_detail": f["outcome_detail"],
                "is_active_agenda": f["is_active_agenda"],
                "agenda_or_minutes_url": f["agenda_or_minutes_url"],
                "staff_report_url": f["staff_report_url"],
            }
            for f in flist[:8]
        ]
        features.append(
            {
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [top["lng"], top["lat"]]},
                "properties": {
                    "id": f"hahc_{slug}",
                    "hcad_num": top["hcad_num"],
                    "address": top["address"],
                    "historic_district": top["historic_district"],
                    "landmark_name": top["landmark_name"],
                    "year_built": top["year_built"],
                    "filings_count": len(flist),
                    "has_active_agenda": has_active,
                    "has_demolition_relocation": has_demo,
                    "has_designation": has_desig,
                    "has_denied_or_cor": has_denied,
                    "primary_category": primary_cat,
                    "latest_meeting_date": top["meeting_date"],
                    "latest_app_type": top["app_type"],
                    "latest_outcome": top["outcome"],
                    "latest_outcome_detail": top["outcome_detail"],
                    "latest_pdf_url": top["staff_report_url"] or top["agenda_or_minutes_url"],
                    "staff_report_url": top["staff_report_url"],
                    "agenda_or_minutes_url": top["agenda_or_minutes_url"],
                    "filings_json": json.dumps(compact_filings, separators=(",", ":")),
                },
            }
        )

    # Build per-Historic-District precedent summaries
    district_precedents: dict[str, dict] = {}
    by_hd: dict[str, list[dict]] = defaultdict(list)
    for r in geocoded_filings:
        if r["historic_district"]:
            by_hd[r["historic_district"]].append(r)

    for hd_name, hlist in sorted(by_hd.items()):
        c_out = Counter(f["outcome"] for f in hlist)
        c_cat = Counter(f["app_category"] for f in hlist)
        district_precedents[hd_name] = {
            "historic_district": hd_name,
            "total_filings": len(hlist),
            "unique_parcels": len({f["hcad_num"] or f["address"] for f in hlist}),
            "active_agenda_count": sum(1 for f in hlist if f["is_active_agenda"]),
            "approved_count": c_out["approved"],
            "approved_conditions_count": c_out["approved_conditions"],
            "denied_or_cor_count": c_out["denied_or_cor"],
            "deferred_count": c_out["deferred"],
            "addition_alteration_count": c_cat["addition_alteration"],
            "new_construction_count": c_cat["new_construction"],
            "demolition_relocation_count": c_cat["demolition_relocation"],
            "recent_examples": [
                {
                    "hcad_num": f["hcad_num"],
                    "address": f["address"],
                    "year_built": f["year_built"],
                    "meeting_date": f["meeting_date"],
                    "app_type": f["app_type"],
                    "app_category": f["app_category"],
                    "outcome": f["outcome"],
                    "outcome_detail": f["outcome_detail"],
                    "is_active_agenda": f["is_active_agenda"],
                    "pdf_url": f["staff_report_url"] or f["agenda_or_minutes_url"],
                    "lng": f["lng"],
                    "lat": f["lat"],
                }
                for f in hlist[:10]
            ],
        }

    cat_counts = Counter(f["app_category"] for f in geocoded_filings)
    out_counts = Counter(f["outcome"] for f in geocoded_filings)
    tracker_payload = {
        "generated_at": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "source_url": HAHC_PAGE_URL,
        "current_cycle": {
            "meeting_date": current_cycle_date,
            "agenda_pdf_url": current_agenda_url,
            "active_items_count": sum(1 for f in geocoded_filings if f["is_active_agenda"]),
            "guideline_updates": guideline_updates,
        },
        "summary": {
            "meetings_parsed": len({f["meeting_date"] for f in geocoded_filings if f.get("meeting_date")}),
            "total_filings": len(geocoded_filings),
            "unique_parcels": len(features),
            "active_agenda_parcels": sum(1 for feat in features if feat["properties"]["has_active_agenda"]),
            "demolition_relocation_parcels": sum(1 for feat in features if feat["properties"]["has_demolition_relocation"]),
            "designation_parcels": sum(1 for feat in features if feat["properties"]["has_designation"]),
            "addition_alteration_filings": cat_counts["addition_alteration"],
            "new_construction_filings": cat_counts["new_construction"],
            "demolition_relocation_filings": cat_counts["demolition_relocation"],
            "designation_filings": cat_counts["designation"],
            "approved_filings": out_counts["approved"],
            "approved_conditions_filings": out_counts["approved_conditions"],
            "denied_or_cor_filings": out_counts["denied_or_cor"],
            "denied_or_demo_filings": sum(
                1
                for f in geocoded_filings
                if f["outcome"] == "denied_or_cor" or f["app_category"] == "demolition_relocation"
            ),
            "deferred_filings": out_counts["deferred"],
        },
        "district_precedents": district_precedents,
        "filings": geocoded_filings,
    }

    (DATA_DIR / "hahc_coa_tracker.json").write_text(
        json.dumps(tracker_payload, indent=2)
    )

    overlays["hahc_coa_filings"] = {
        "type": "FeatureCollection",
        "features": features,
    }
    (DATA_DIR / "overlays.json").write_text(
        json.dumps(overlays, separators=(",", ":"))
    )

    # Update search_index.json with HAHC COA parcel entries (preserving enriched fields from prior hahc_coa rows)
    prior_hahc_by_id = {
        row["id"]: row
        for row in search_index
        if isinstance(row, dict) and row.get("kind") == "hahc_coa" and row.get("id")
    }
    filtered_si = [row for row in search_index if row.get("kind") != "hahc_coa"]
    for feat in features:
        p = feat["properties"]
        lon, lat = feat["geometry"]["coordinates"]
        label_prefix = "HAHC Agenda" if p["has_active_agenda"] else "HAHC COA"
        dist_tag = p["historic_district"] or p["landmark_name"] or "Houston"
        prior_row = prior_hahc_by_id.get(p["id"]) or {}
        si_entry = {
            "kind": "hahc_coa",
            "id": p["id"],
            "hcad_num": p["hcad_num"],
            "name": f"{label_prefix}: {p['address']} ({p['latest_app_type']})",
            "address": p["address"],
            "district": dist_tag,
            "year_built": p["year_built"],
            "lon": lon,
            "lat": lat,
            "keywords": f"HAHC COA Certificate of Appropriateness {p['latest_app_type']} {dist_tag} {p['latest_outcome']}",
        }
        for enriched_key in ("architect", "builder", "style", "decade", "landmark_code"):
            val = p.get(enriched_key) or prior_row.get(enriched_key)
            if val is not None and val != "":
                si_entry[enriched_key] = val
        filtered_si.append(si_entry)
    (DATA_DIR / "search_index.json").write_text(
        json.dumps(filtered_si, separators=(",", ":"))
    )

    print("Saved hahc_coa_tracker.json, overlays.json['hahc_coa_filings'], and search_index.json:")
    print(json.dumps(tracker_payload["summary"], indent=2))


if __name__ == "__main__":
    main()
