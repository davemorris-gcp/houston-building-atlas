/**
 * Browser-Side Tri-State Construction Year & Site Demolition Helpers (`yearBuiltStateHelpers.js`).
 *
 * Keeps `parcelMonitoringModel.js` strictly aligned 1:1 with Python `parcel_monitoring_model.py`
 * on cross-language canonical parcel primitives (`CLEARED_YEAR_BUILT_SENTINEL`,
 * `isExplicitClearedYearBuilt`, `parseStandingYear`), while depending strictly downward on
 * `parcelMonitoringModel.js` and `parcelIdentityPolicy.js` to house all Agenda, Watchlist,
 * site-demolition override, and patch-planning helpers in one cohesive domain module.
 */

import {
  CLEARED_YEAR_BUILT_SENTINEL,
  isExplicitClearedYearBuilt,
  normalizeHcad13,
  parseRelatedHcads,
  parseStandingYear,
} from "./parcelMonitoringModel.js?v=20261210a";
import {
  doesCloudParcelCoverSiteHcads,
  getCloudParcelMemberHcads,
  hasCarriedField,
  hasExactHcadSetMatch,
  hasHumanEditedField,
  hasOverlappingHcads,
  hasUncoveredSiblingHcads,
  isIsoTimestampStrictlyNewer,
  mutateReviewFieldTag,
  unwrapCuratedOverridesMap,
} from "./parcelIdentityPolicy.js?v=20261210a";

const CORE_YEAR_TRANSITION_MODES = new Set(["clear", "set", "unset"]);
const VALID_REVIEW_YEAR_MODES = new Set([...CORE_YEAR_TRANSITION_MODES, "clear_cloud_flag"]);
const VALID_HUMAN_LOCKS = new Set(["keep", "mark", "clear"]);
const VALID_CARRIED_TAGS = new Set(["keep", "clear"]);
// Case-insensitive global scan rejects decade ranges ("1920s", "1920'S", "1920\u2019s")
// and leading/trailing alphanumeric IDs ("ID1925", "1925A") while delegating bounds strictly
// to parseStandingYear() (MONITORING_SCHEMA_CONTRACT.minStandingYear..maxStandingYear).
const STANDING_YEAR_CANDIDATE_RE = /(?:^|[^\da-zA-Z])(\d{4})(?![\da-zA-Z]|['\u2019]s\b)/gi;
// Global scan finds candidate decade tokens ("1840s", "1920s", "1920's", "2020s"), rejecting
// leading alphanumeric IDs ("ID1920s") and validating bounds via parseStandingYear().
const STANDING_DECADE_CANDIDATE_RE = /(?:^|[^\da-zA-Z])(\d{3}0)['\u2019]?s\b/gi;
// Non-standing placeholder markers that must never count as a standing construction year.
const NON_STANDING_YEAR_PLACEHOLDER_RE = /^(?:vacant|demolished|unknown)\b/i;

const hasHumanEditedYearField = (rev) => hasHumanEditedField(rev, "yearBuilt");
const hasCarriedYearField = (rev) => hasCarriedField(rev, "yearBuilt");

/**
 * Return true when a curated override represents a confirmed demolished or vacant lot
 * (including raw Approved_Edits rows exported with year_built = "0" plus demolition markers,
 * without treating unknown-year standing campus buildings as demolished).
 */
export function isDemolishedOrVacantOverride(ov) {
  if (!ov || typeof ov !== "object") return false;
  if (ov.suppress_only === true || ov.is_demolished === true) return true;
  if (String(ov.demolished_date || "").trim()) return true;
  if (!isExplicitClearedYearBuilt(ov.year_built)) return false;
  const markerText = [
    ov.source_citation || "",
    ov.source_type || "",
    ov.footprint_issue || "",
    ov.footprint_notes || "",
  ]
    .join(" ")
    .toUpperCase();
  return (
    markerText.includes("DEMOLISHED / VACANT LOT") ||
    markerText.includes("HIDE FOOTPRINT") ||
    markerText.includes("BUILDING DEMOLISHED") ||
    markerText.includes("LOT CURRENTLY VACANT")
  );
}

/**
 * Trims non-boolean year text while mapping empty values and explicit cleared sentinels (`"0"` /
 * `0`) to `""`; preserves non-numeric labels (e.g. `"1920s"`, `"c. 1926"`).
 */
export function normalizeNonZeroYearText(rawVal) {
  if (rawVal === null || rawVal === undefined || typeof rawVal === "boolean") return "";
  const text = String(rawVal).trim();
  if (!text || isExplicitClearedYearBuilt(text)) return "";
  return text;
}

/**
 * Extracts a single valid 4-digit standing year (`1836..2035`), including embedded years in circa
 * labels (`"c. 1926"`), while returning `0` for decades (`"1920s"`), `"0"`, or leading
 * `"Demolished"` / `"Vacant"` / `"Unknown"` placeholders.
 */
export function extractStandingYear(rawVal) {
  const direct = parseStandingYear(rawVal);
  if (direct) return direct;
  const text = normalizeNonZeroYearText(rawVal);
  if (!text || NON_STANDING_YEAR_PLACEHOLDER_RE.test(text)) return 0;
  for (const match of text.matchAll(STANDING_YEAR_CANDIDATE_RE)) {
    const yr = parseStandingYear(match[1]);
    if (yr) return yr;
  }
  return 0;
}

/**
 * Extracts a standing 4-digit construction year (1836..2035) or the start year of a valid standing
 * decade label (e.g. `"1920s"` -> `1920`, `"1980s"` -> `1980`), returning `0` for blank, `"0"`,
 * or non-standing placeholder markers (`"Demolished"`, `"Vacant"`, `"Unknown"`).
 */
export function extractStandingYearOrDecade(rawVal) {
  const exact = extractStandingYear(rawVal);
  if (exact) return exact;
  const text = normalizeNonZeroYearText(rawVal);
  if (!text || NON_STANDING_YEAR_PLACEHOLDER_RE.test(text)) return 0;
  for (const match of text.matchAll(STANDING_DECADE_CANDIDATE_RE)) {
    const decadeYr = parseStandingYear(match[1]);
    if (decadeYr) return decadeYr;
  }
  return 0;
}

/**
 * Returns true when raw text represents an actual standing construction year or standing decade
 * (e.g. `1925`, `"c. 1926"`, `"1920s"`), rejecting demolition/vacant/unknown placeholder markers
 * such as `"Demolished"`, `"Vacant"`, `"Unknown"`, or `"0"`.
 */
export function hasStandingYearText(rawVal) {
  return extractStandingYearOrDecade(rawVal) > 0;
}

/**
 * Returns true when an Agenda cycle review represents an explicitly cleared construction year
 * (human-cleared blank/whitespace, explicit "0" sentinel, or non-sticky cloudYearCleared flag).
 */
export function isReviewYearCleared(rev) {
  if (!rev || typeof rev !== "object") return false;
  if (normalizeNonZeroYearText(rev.yearBuilt)) return false;
  if (isExplicitClearedYearBuilt(rev.yearBuilt) || Boolean(rev.cloudYearCleared)) return true;
  return hasHumanEditedYearField(rev);
}

/**
 * Returns true when a Watchlist property dossier represents an explicitly cleared construction year
 * (`yearClearedByHuman: true` with empty/zero yearBuilt, or explicit `"0"` / `0` sentinel).
 */
export function isWatchPropertyYearCleared(watchProp) {
  if (!watchProp || typeof watchProp !== "object") return false;
  if (normalizeNonZeroYearText(watchProp.yearBuilt)) return false;
  return isExplicitClearedYearBuilt(watchProp.yearBuilt) || Boolean(watchProp.yearClearedByHuman);
}

/**
 * Extract a Watchlist dossier's standing construction year (or decade start year when
 * `includeDecades` is true) unless either the dossier or its cloud `Parcels` row explicitly
 * cleared construction year (`0` / `yearClearedByHuman`).
 */
export function extractWatchPropUnblockedStandingYear(
  watchProp,
  rawCloudParcel = null,
  { includeDecades = false } = {}
) {
  if (
    !watchProp ||
    isWatchPropertyYearCleared(watchProp) ||
    isExplicitClearedYearBuilt(rawCloudParcel?.year_built)
  ) {
    return 0;
  }
  return includeDecades
    ? extractStandingYearOrDecade(watchProp.yearBuilt)
    : extractStandingYear(watchProp.yearBuilt);
}

function normalizeYearTransitionArgs(
  { mode, yearText = "", humanLock = "keep", carriedTag = "keep" } = {},
  {
    validModes,
    callerName,
    validateHumanLock = false,
    validateCarriedTag = false,
    allowEmptySet = false,
  }
) {
  if (!validModes.has(mode)) {
    throw new TypeError(`Invalid ${callerName} mode: ${String(mode)}`);
  }
  if (validateHumanLock && !VALID_HUMAN_LOCKS.has(humanLock)) {
    throw new TypeError(`Invalid ${callerName} humanLock: ${String(humanLock)}`);
  }
  if (validateCarriedTag && !VALID_CARRIED_TAGS.has(carriedTag)) {
    throw new TypeError(`Invalid ${callerName} carriedTag: ${String(carriedTag)}`);
  }
  if (mode === "clear" || (mode === "set" && isExplicitClearedYearBuilt(yearText))) {
    return { mode: "clear", yearText: "", humanLock, carriedTag };
  }
  if (mode === "set") {
    const clean = normalizeNonZeroYearText(yearText);
    if (!clean) {
      if (allowEmptySet) return null;
      throw new TypeError(
        `${callerName} mode 'set' requires non-empty yearText (use mode 'clear' to clear).`
      );
    }
    return { mode: "set", yearText: clean, humanLock, carriedTag };
  }
  return { mode, yearText: "", humanLock, carriedTag };
}

/**
 * Validate and normalize Watchlist-to-Agenda cross-cycle year sync arguments (`mode`: "clear" |
 * "set" | "unset"; `humanLock`: "keep" | "mark" | "clear", defaulting to `"clear"` so synced
 * parcel edits remain reconcilable with future cloud changes; `carriedTag`: "keep" | "clear",
 * defaulting to `"clear"` so `linkCrossCycleHistory()` does not treat the Watchlist-synced year
 * as a stale carried copy, unlike `applyReviewYearTransition` which defaults both options to
 * `"keep"`). Coerces literal `"0"` / `0` under `"set"` to `"clear"`, returns `null` when `"set"`
 * receives blank `yearText`, and throws `TypeError` on invalid `mode`, `humanLock`, or
 * `carriedTag`.
 */
export function resolveSyncYearTransitionArgs({
  mode,
  yearText = "",
  humanLock = "clear",
  carriedTag = "clear",
} = {}) {
  return normalizeYearTransitionArgs(
    { mode, yearText, humanLock, carriedTag },
    {
      validModes: CORE_YEAR_TRANSITION_MODES,
      callerName: "resolveSyncYearTransitionArgs",
      validateHumanLock: true,
      validateCarriedTag: true,
      allowEmptySet: true,
    }
  );
}

/**
 * Mutates an Agenda cycle review object in place to apply a tri-state construction-year
 * transition (`mode`: "clear" | "set" | "unset" | "clear_cloud_flag";
 * `humanLock`: "keep" | "mark" | "clear"; `carriedTag`: "keep" | "clear").
 *   - `"clear"` (or `"set"` with explicit `"0"`/`0`) -> `yearBuilt = ""` and `cloudYearCleared = true`.
 *   - `"set"` -> requires non-empty year text; stores normalized `yearBuilt` and removes `cloudYearCleared`.
 *   - `"unset"` -> resets `yearBuilt = ""` and removes `cloudYearCleared` (tri-state unset).
 *   - `"clear_cloud_flag"` -> removes `cloudYearCleared` (and resets literal `"0"` / `0` `yearBuilt` to `""`).
 *   - `carriedTag: "clear"` -> removes `"yearBuilt"` from `review.carriedFields` (serializing
 *     empty arrays as `[]`, matching `humanEditedFields` and `formatCarriedFieldsList`), prunes
 *     stale `review.carriedFromCycle` via `pruneStaleCarriedFromCycle` when no carried fields or
 *     `carriedConfirmedFromCycle` remain, and lets `linkCrossCycleHistory()` treat the year as authoritative.
 * Throws `TypeError` on invalid `mode`, `humanLock`, `carriedTag`, or blank `yearText` under `"set"`.
 * Returns `true` if any review field changed.
 */
export function applyReviewYearTransition(
  review,
  { mode, yearText = "", humanLock = "keep", carriedTag = "keep" } = {}
) {
  const norm = normalizeYearTransitionArgs(
    { mode, yearText, humanLock, carriedTag },
    {
      validModes: VALID_REVIEW_YEAR_MODES,
      callerName: "applyReviewYearTransition",
      validateHumanLock: true,
      validateCarriedTag: true,
      allowEmptySet: false,
    }
  );
  if (!review || typeof review !== "object") return false;
  let changed = false;

  if (norm.mode === "clear") {
    if ((review.yearBuilt ?? "") !== "") {
      review.yearBuilt = "";
      changed = true;
    }
    if (!review.cloudYearCleared) {
      review.cloudYearCleared = true;
      changed = true;
    }
  } else if (norm.mode === "set") {
    if ((review.yearBuilt ?? "") !== norm.yearText) {
      review.yearBuilt = norm.yearText;
      changed = true;
    }
    if (review.cloudYearCleared) {
      delete review.cloudYearCleared;
      changed = true;
    }
  } else if (norm.mode === "unset") {
    if ((review.yearBuilt ?? "") !== "") {
      review.yearBuilt = "";
      changed = true;
    }
    if (review.cloudYearCleared) {
      delete review.cloudYearCleared;
      changed = true;
    }
  } else if (norm.mode === "clear_cloud_flag") {
    if (isExplicitClearedYearBuilt(review.yearBuilt)) {
      review.yearBuilt = "";
      changed = true;
    }
    if (review.cloudYearCleared) {
      delete review.cloudYearCleared;
      changed = true;
    }
  }

  if (norm.humanLock === "mark") {
    changed = mutateReviewFieldTag(review, "humanEditedFields", "yearBuilt", "add") || changed;
  } else if (norm.humanLock === "clear") {
    changed = mutateReviewFieldTag(review, "humanEditedFields", "yearBuilt", "remove") || changed;
  }

  if (norm.carriedTag === "clear") {
    changed = mutateReviewFieldTag(review, "carriedFields", "yearBuilt", "remove") || changed;
  }
  return changed;
}

/**
 * Mutates a Watchlist property dossier in place to apply a tri-state construction-year transition
 * (`mode`: "clear" | "set" | "unset") across `yearBuilt` and `yearClearedByHuman`.
 *   - `"clear"` (or `"set"` with explicit `"0"`/`0`) -> `yearBuilt = ""` and `yearClearedByHuman = true`.
 *   - `"set"` -> requires non-empty year text; stores normalized `yearBuilt` and `yearClearedByHuman = false`.
 *   - `"unset"` -> resets `yearBuilt = ""` and `yearClearedByHuman = false`.
 * Throws `TypeError` on invalid `mode` or blank `yearText` under `"set"`.
 * Returns `true` if either field changed.
 */
export function applyWatchPropertyYearTransition(watchProp, { mode, yearText = "" } = {}) {
  const norm = normalizeYearTransitionArgs(
    { mode, yearText },
    {
      validModes: CORE_YEAR_TRANSITION_MODES,
      callerName: "applyWatchPropertyYearTransition",
    }
  );
  if (!watchProp || typeof watchProp !== "object") return false;
  let changed = false;
  if (norm.mode === "clear") {
    if ((watchProp.yearBuilt ?? "") !== "") {
      watchProp.yearBuilt = "";
      changed = true;
    }
    if (watchProp.yearClearedByHuman !== true) {
      watchProp.yearClearedByHuman = true;
      changed = true;
    }
  } else if (norm.mode === "set") {
    if ((watchProp.yearBuilt ?? "") !== norm.yearText) {
      watchProp.yearBuilt = norm.yearText;
      changed = true;
    }
    if (watchProp.yearClearedByHuman !== false) {
      watchProp.yearClearedByHuman = false;
      changed = true;
    }
  } else if (norm.mode === "unset") {
    if ((watchProp.yearBuilt ?? "") !== "") {
      watchProp.yearBuilt = "";
      changed = true;
    }
    if (watchProp.yearClearedByHuman !== false) {
      watchProp.yearClearedByHuman = false;
      changed = true;
    }
  }
  return changed;
}

/**
 * Resolves the effective standing construction year for a site while encapsulating
 * whole-site suppression (`yearSuppressed`) and partial-demolition precedence (`anyDemolished`
 * -> `oldestRemainingYear` rather than stale whole-parcel `atlasFallbackYear`).
 */
function resolveEffectiveSiteYear({
  siteDemo = null,
  preferredYears = [],
  atlasFallbackYear = "",
} = {}) {
  if (siteDemo?.yearSuppressed) return "";
  for (const candidate of preferredYears) {
    const clean = normalizeNonZeroYearText(candidate);
    if (clean) return clean;
  }
  if (siteDemo?.anyDemolished) {
    return normalizeNonZeroYearText(siteDemo.oldestRemainingYear);
  }
  return normalizeNonZeroYearText(atlasFallbackYear);
}

/**
 * Resolves the authoritative verified parcel/Watchlist construction year label strictly from
 * raw cloud `Parcels.year_built` (never derived `assessment.parcel.year_built`, which embeds
 * Tier-4 raw `atlas.earliestYearBuilt`) and verified Watchlist state:
 *   - Authoritative cloud `0` -> `0` (`CLEARED_YEAR_BUILT_SENTINEL`).
 *   - Authoritative cloud standing year (`1836..2035`) -> preserves matching Watchlist circa
 *     formatting (e.g. `"c. 1926"`) when `extractStandingYear(wp.yearBuilt) === cloudStanding`,
 *     otherwise returns the numeric cloud standing year.
 *   - Unset/absent cloud parcel -> Watchlist non-zero label (including `"1920s"` / `"c. 1926"`),
 *     or `0` when Watchlist explicitly cleared the year, or `""` when neither is set.
 */
export function resolveEffectiveParcelYearLabel({
  rawCloudParcelYear = "",
  watchProp = null,
} = {}) {
  if (isExplicitClearedYearBuilt(rawCloudParcelYear)) {
    return CLEARED_YEAR_BUILT_SENTINEL;
  }
  const wpCleared = isWatchPropertyYearCleared(watchProp);
  const wpStanding = !wpCleared ? normalizeNonZeroYearText(watchProp?.yearBuilt) : "";
  const numericCloudYr = parseStandingYear(rawCloudParcelYear);
  if (numericCloudYr) {
    return wpStanding && extractStandingYear(wpStanding) === numericCloudYr
      ? wpStanding
      : numericCloudYr;
  }
  if (wpStanding) return wpStanding;
  return wpCleared ? CLEARED_YEAR_BUILT_SENTINEL : "";
}

/**
 * Resolves the canonical tri-state parcel assessment `year_built` (`1836..2035` | `0` | `""`)
 * in strict authority order:
 *   1. Cloud `Parcels.year_built` (`0` cleared or standing year).
 *   2. Agenda review (`isReviewYearCleared` -> `0`, or explicit non-zero label).
 *   3. Watchlist dossier (`isWatchPropertyYearCleared` -> `0`, or explicit non-zero label).
 *   4. Static Atlas fallback year.
 */
export function resolveAssessmentYearBuilt({
  cloudParcel = null,
  review = null,
  watchProp = null,
  atlasFallbackYear = "",
} = {}) {
  if (isExplicitClearedYearBuilt(cloudParcel?.year_built)) return CLEARED_YEAR_BUILT_SENTINEL;
  const cloudStanding = parseStandingYear(cloudParcel?.year_built);
  if (cloudStanding) return cloudStanding;

  if (isReviewYearCleared(review)) return CLEARED_YEAR_BUILT_SENTINEL;
  const reviewClean = normalizeNonZeroYearText(review?.yearBuilt);
  if (reviewClean) return extractStandingYear(reviewClean) || "";

  if (isWatchPropertyYearCleared(watchProp)) return CLEARED_YEAR_BUILT_SENTINEL;
  const watchClean = normalizeNonZeroYearText(watchProp?.yearBuilt);
  if (watchClean) return extractStandingYear(watchClean) || "";

  return extractStandingYear(atlasFallbackYear) || "";
}

/**
 * Resolves the fallback `year_built` from a resolved parcel assessment, branching on
 * `rawCloudParcel` presence and coverage of `siteHcads` via `doesCloudParcelCoverSiteHcads` so
 * an authoritative cloud unset (`""`) is preserved when the cloud row covers the site, a narrower
 * single-lot cleared (`0`) or unset (`""`) cloud row never overwrites a wider multi-HCAD site,
 * and an overlapping narrower standing cloud `year_built` is preserved (taking the older year if
 * the assessment also derives a standing year) rather than erased or advanced.
 */
export function resolveAssessmentFallbackYear(assessment = null, siteHcads = []) {
  const rawCloud = assessment?.rawCloudParcel || null;
  if (rawCloud && doesCloudParcelCoverSiteHcads(rawCloud, siteHcads)) {
    return rawCloud.year_built ?? "";
  }
  const derivedYear = assessment?.parcel?.year_built ?? "";
  const cloudStanding = parseStandingYear(rawCloud?.year_built);
  if (cloudStanding > 0) {
    const normSite = parseRelatedHcads(siteHcads);
    const cloudMembers = getCloudParcelMemberHcads(rawCloud);
    const overlapsSite =
      normSite.length === 0 ||
      cloudMembers.length === 0 ||
      hasOverlappingHcads(cloudMembers, normSite);
    if (overlapsSite) {
      const derivedStanding = parseStandingYear(derivedYear);
      return derivedStanding > 0 ? Math.min(cloudStanding, derivedStanding) : cloudStanding;
    }
  }
  return derivedYear;
}

/**
 * Applies a human-typed construction-year input onto an Agenda review in place, marking
 * `yearBuilt` in `humanEditedFields` and clearing any stale `carriedFields` entry.
 */
export function applyHumanYearInputToReview(review, rawValue) {
  const cleanYearVal = normalizeNonZeroYearText(rawValue);
  return applyReviewYearTransition(
    review,
    cleanYearVal
      ? { mode: "set", yearText: cleanYearVal, humanLock: "mark", carriedTag: "clear" }
      : { mode: "clear", humanLock: "mark", carriedTag: "clear" }
  );
}

/**
 * Module-private tri-state `Parcels.year_built` patch helper composed by
 * `resolveAgendaSitePatchYear` and `planWatchlistYearEdit`:
 *   - Explicit suppression (`yearSuppressed`) -> `CLEARED_YEAR_BUILT_SENTINEL` (`0`).
 *   - Valid standing year (`1836..2035`), including embedded 4-digit years in circa labels
 *     like `"c. 1925"` -> numeric standing year.
 *   - Non-numeric free-text year label (e.g. `"1920s"`) -> `""` (unset) so stale cloud years
 *     or prior cloud `0` do not overwrite the human-entered label on peer cycles or reload.
 *   - Otherwise preserves `fallbackParcelYear` (including `0` when previously cleared).
 */
function resolveParcelPatchYearBuilt({
  yearSuppressed = false,
  humanYearText = "",
  effectiveYearText = "",
  fallbackParcelYear = "",
} = {}) {
  if (yearSuppressed) return CLEARED_YEAR_BUILT_SENTINEL;
  const parsedStanding = extractStandingYear(humanYearText) || extractStandingYear(effectiveYearText);
  if (parsedStanding) return parsedStanding;
  const nonZeroLabel =
    normalizeNonZeroYearText(humanYearText) || normalizeNonZeroYearText(effectiveYearText);
  if (nonZeroLabel) {
    return "";
  }
  return isExplicitClearedYearBuilt(fallbackParcelYear)
    ? CLEARED_YEAR_BUILT_SENTINEL
    : parseStandingYear(fallbackParcelYear) || "";
}

/**
 * Resolves both the effective display year and canonical `Parcels.year_built` patch value for an
 * Agenda review sync, preferring verified Watchlist/cloud parcel years ahead of raw HCAD fallback
 * whenever the review year is blank and partial demolition does not supersede parcel-wide age.
 */
export function resolveAgendaSitePatchYear({
  siteDemo = null,
  review = null,
  parcelYearBuilt = "",
  atlasFallbackYear = "",
} = {}) {
  const reviewYearBuilt = review?.yearBuilt ?? "";
  const isReviewYearHumanEdited = hasHumanEditedYearField(review);
  const reviewHasNonZeroYear = Boolean(normalizeNonZeroYearText(reviewYearBuilt));
  const assessmentCleared = !reviewHasNonZeroYear && isExplicitClearedYearBuilt(parcelYearBuilt);
  const effectiveSuppressed = Boolean(siteDemo?.yearSuppressed || assessmentCleared);
  const effectiveYear = resolveEffectiveSiteYear({
    siteDemo: { ...(siteDemo || {}), yearSuppressed: effectiveSuppressed },
    preferredYears: [
      reviewYearBuilt,
      siteDemo?.anyDemolished ? "" : parcelYearBuilt,
    ],
    atlasFallbackYear,
  });
  const patchYear = resolveParcelPatchYearBuilt({
    yearSuppressed: effectiveSuppressed,
    humanYearText: isReviewYearHumanEdited ? reviewYearBuilt : "",
    effectiveYearText: effectiveYear,
    fallbackParcelYear: siteDemo?.anyDemolished ? "" : parcelYearBuilt,
  });
  return { effectiveYear, patchYear, yearSuppressed: effectiveSuppressed };
}

function collectLocalStandingYears(localHcadMap, hcadId) {
  const localRec = localHcadMap instanceof Map ? localHcadMap.get(hcadId) : localHcadMap?.[hcadId];
  const years = [];
  if (Array.isArray(localRec?.allYears)) {
    for (const y of localRec.allYears) {
      const standing = parseStandingYear(y);
      if (standing) years.push(standing);
    }
  }
  return years;
}

function collectBreakdownStandingYears(entry) {
  const rawYears =
    Array.isArray(entry?.allYearsBuilt) && entry.allYearsBuilt.length
      ? entry.allYearsBuilt
      : entry?.oldestYearBuilt
        ? [entry.oldestYearBuilt]
        : [];
  const years = [];
  for (const y of rawYears) {
    const standing = parseStandingYear(y);
    if (standing) years.push(standing);
  }
  return years;
}

/**
 * Computes site-level demolition override state across single- and multi-HCAD sites:
 *   - Standing curated overrides take precedence over raw HCAD `parcelBreakdown` and `localHcadMap`.
 *   - Curated demolition overrides mark affected HCADs demolished and compute `oldestRemainingYear`;
 *     a multi-HCAD site where every parcel is either demolished via curated override or already
 *     vacant in `parcelBreakdown` (with no standing override) resolves to `allDemolished = true`.
 *   - Static `confirmedVacant` is overridden whenever a non-zero review year or authoritative
 *     cloud/Watchlist standing year (including `"1920s"` / `"c. 1926"`) exists, unless contradicted
 *     by curated demolition overrides covering all HCADs.
 */
export function computeSiteDemolitionOverrideState({
  rawHcadInputs = [],
  staticHcadInputs = [],
  curatedOverrides = {},
  localHcadMap = null,
  parcelBreakdown = [],
  confirmedVacant = false,
  review = null,
  cloudParcelYear = "",
} = {}) {
  const ovMap = unwrapCuratedOverridesMap(curatedOverrides);
  const rawBreakdown = Array.isArray(parcelBreakdown) ? parcelBreakdown : [];
  const staticHcads = parseRelatedHcads(staticHcadInputs);
  const reviewHcads = parseRelatedHcads(review?.hcad || "");
  const reviewHcadHumanEdited = hasHumanEditedField(review, "hcad");
  const reviewHcadsDivergeFromStatic =
    reviewHcads.length > 0 &&
    (reviewHcadHumanEdited || !hasExactHcadSetMatch(reviewHcads, staticHcads));
  const evaluatedHcads = parseRelatedHcads(rawHcadInputs);
  const breakdown =
    reviewHcadsDivergeFromStatic && evaluatedHcads.length > 0
      ? rawBreakdown.filter((pb) => evaluatedHcads.includes(normalizeHcad13(pb?.hcad || "")))
      : rawBreakdown;
  const hcadIds = parseRelatedHcads([
    ...evaluatedHcads,
    ...breakdown.map((pb) => pb?.hcad || ""),
  ]);
  const demolishedIds = hcadIds.filter((hid) => isDemolishedOrVacantOverride(ovMap[hid]));
  const demolishedIdSet = new Set(demolishedIds);
  const breakdownVacantIds = new Set(
    breakdown
      .filter((pb) => pb?.isVacant)
      .map((pb) => normalizeHcad13(pb?.hcad || ""))
      .filter(Boolean)
  );
  const demolishedYearSet = new Set();
  for (const hid of demolishedIds) {
    const origYr = parseStandingYear(ovMap[hid]?.original_hcad_year);
    if (origYr) demolishedYearSet.add(origYr);
    for (const standing of collectLocalStandingYears(localHcadMap, hid)) {
      demolishedYearSet.add(standing);
    }
  }
  for (const pb of breakdown) {
    const pbId = normalizeHcad13(pb?.hcad || "");
    if (!pbId || !demolishedIdSet.has(pbId)) continue;
    for (const standing of collectBreakdownStandingYears(pb)) {
      demolishedYearSet.add(standing);
    }
  }
  const demolishedYears = Array.from(demolishedYearSet).sort((a, b) => a - b);

  const overrideStandingIds = new Set();
  const remainingStandingYears = [];
  for (const hid of hcadIds) {
    if (demolishedIdSet.has(hid)) continue;
    const ovYr = parseStandingYear(ovMap[hid]?.year_built);
    if (ovYr) {
      overrideStandingIds.add(hid);
      remainingStandingYears.push(ovYr);
      continue;
    }
    if (breakdownVacantIds.has(hid)) continue;
    remainingStandingYears.push(...collectLocalStandingYears(localHcadMap, hid));
  }
  for (const pb of breakdown) {
    const pbId = normalizeHcad13(pb?.hcad || "");
    if (pbId && (demolishedIdSet.has(pbId) || overrideStandingIds.has(pbId))) continue;
    if (pb?.isVacant) continue;
    remainingStandingYears.push(...collectBreakdownStandingYears(pb));
  }
  remainingStandingYears.sort((a, b) => a - b);
  const hasVerifiedStandingYear = Boolean(
    hasStandingYearText(review?.yearBuilt) || hasStandingYearText(cloudParcelYear)
  );
  // Unverified raw HCAD years from lazy localHcadMap/parcelBreakdown hydration must never
  // contradict site-level confirmedVacant when no curated standing override or verified year exists.
  const confirmedVacantUncontradicted = Boolean(
    confirmedVacant && overrideStandingIds.size === 0 && !hasVerifiedStandingYear
  );
  const oldestRemainingYear = confirmedVacantUncontradicted ? 0 : remainingStandingYears[0] || 0;
  const allHcadsDemolishedOrVacant =
    hcadIds.length > 0 &&
    demolishedIds.length > 0 &&
    hcadIds.every(
      (hid) =>
        demolishedIdSet.has(hid) ||
        (breakdownVacantIds.has(hid) && !overrideStandingIds.has(hid))
    );
  const allDemolished =
    (allHcadsDemolishedOrVacant && oldestRemainingYear === 0) || confirmedVacantUncontradicted;
  const yearClearedByHuman = isReviewYearCleared(review);
  return {
    hcadIds,
    demolishedIds,
    demolishedYears,
    allDemolished,
    anyDemolished: demolishedIds.length > 0,
    oldestRemainingYear,
    yearClearedByHuman,
    yearSuppressed: allDemolished || yearClearedByHuman,
  };
}

function reconcileStandingCloudYearOntoReview({
  review,
  cloudStandingYear,
  isYearHumanEdited,
  effectiveHumanEdited,
  clearLockMode,
  getSiteDemo,
}) {
  if (effectiveHumanEdited) return false;
  const existingStandingYear = extractStandingYear(review.yearBuilt);
  const clearStaleCloudFlag = () =>
    review.cloudYearCleared || hasCarriedYearField(review)
      ? applyReviewYearTransition(review, {
          mode: "clear_cloud_flag",
          humanLock: clearLockMode,
          carriedTag: "clear",
        })
      : false;
  const hydSiteDemo = typeof getSiteDemo === "function" ? getSiteDemo() : null;
  const partialDemoConflict = Boolean(
    hydSiteDemo?.anyDemolished &&
      (!hydSiteDemo.oldestRemainingYear || cloudStandingYear !== hydSiteDemo.oldestRemainingYear)
  );
  if (hydSiteDemo?.allDemolished || partialDemoConflict) {
    // Preserve an explicit local human year lock even when cloudUpdatedMs is newer,
    // so stale or partial demolition state only unsets auto-hydrated numeric or circa echoes.
    // Under partial demolition with an unhydrated remaining sibling (oldestRemainingYear === 0),
    // only unset an already-matching review year when demolishedYears proves cloudStandingYear
    // belonged to a demolished lot (or when a caller omitted demolishedYears).
    const partialDemoProvesStaleYear =
      hydSiteDemo.oldestRemainingYear > 0 ||
      !Array.isArray(hydSiteDemo.demolishedYears) ||
      hydSiteDemo.demolishedYears.includes(cloudStandingYear);
    if (
      !isYearHumanEdited &&
      (hydSiteDemo.allDemolished
        ? hasStandingYearText(review.yearBuilt)
        : existingStandingYear === cloudStandingYear && partialDemoProvesStaleYear)
    ) {
      return applyReviewYearTransition(review, {
        mode: "unset",
        humanLock: clearLockMode,
        carriedTag: "clear",
      });
    }
    if (!hydSiteDemo.allDemolished && !isYearHumanEdited && review.cloudYearCleared) {
      return clearStaleCloudFlag();
    }
    return false;
  }
  if (existingStandingYear === cloudStandingYear) return clearStaleCloudFlag();
  return applyReviewYearTransition(review, {
    mode: "set",
    yearText: String(cloudStandingYear),
    humanLock: clearLockMode,
    carriedTag: "clear",
  });
}

/**
 * Reconciles an Agenda cycle review's construction year in place against an authoritative cloud
 * `Parcels` record across all three cloud year states (`0` cleared, standing year `1836..2035`,
 * or `""` unset) so cloud `0 -> ""` resets clear non-sticky `cloudYearCleared` without
 * self-echoing, while preserving circa labels like `"c. 1925"`.
 * Enforces single-lot subset isolation via `doesCloudParcelCoverSiteHcads(rawCloudParcel, reviewHcads)`
 * so a partial single-lot cloud row covering only a strict subset of a multi-HCAD plat returns
 * `false` without mutating the review under any cloud year state (`0`, standing year, or `""`).
 * Conversely, when the cloud row has uncovered sibling HCADs outside `reviewHcads`
 * (`hasUncoveredSiblingHcads`, including explicit empty `reviewHcads = []` on unparceled Agenda
 * reviews), a human-edited or carried review year/clear is preserved against standing or unset
 * (`""`) wider-cloud values even when `rawCloudParcel` is newer.
 * When `rawCloudParcel.updated_at` is strictly newer than the review's timestamp (`reviewUpdatedAt`
 * if provided, otherwise `review.updated`), a stale local `"yearBuilt"` lock in `humanEditedFields`
 * is superseded so same-browser reloads reconcile cloud `0 -> ""` resets and `0 -> 1928`
 * restorations cleanly. Evaluates `getSiteDemo()` lazily only when reconciling a standing cloud
 * year onto a non-locked review (skipping cleared/unset cloud rows and human-locked reviews while
 * still checking demolition conflicts on matching circa labels).
 *
 * @param {Object} [params]
 * @param {Object|null} [params.review=null] Mutable Agenda review object.
 * @param {string|undefined} [params.reviewUpdatedAt=undefined] Optional override for review timestamp.
 * @param {Object|null} [params.rawCloudParcel=null] Authoritative cloud `Parcels` row.
 * @param {string[]|string|Set<string>|undefined} [params.reviewHcads=undefined] Effective 13-digit
 *   HCADs of the Agenda review: omit (`undefined`/`null`) for backward-compatible callers without
 *   HCAD context, pass `[]` or `""` for an unparceled Agenda filing (activating uncovered-sibling
 *   protection against wider multi-HCAD cloud rows), or pass `string[]`/`string`/`Set<string>` for
 *   parceled Agenda filings.
 * @param {Function} [params.getSiteDemo=()=>null] Lazy site-demolition state resolver.
 * @returns {boolean} True when `review` was mutated.
 */
export function reconcileReviewYearFromCloudParcel({
  review = null,
  reviewUpdatedAt = undefined,
  rawCloudParcel = null,
  reviewHcads = undefined,
  getSiteDemo = () => null,
} = {}) {
  if (!review || typeof review !== "object" || !rawCloudParcel) return false;
  if (!doesCloudParcelCoverSiteHcads(rawCloudParcel, reviewHcads)) return false;
  const isYearHumanEdited = hasHumanEditedYearField(review);
  const cloudYearCleared = isExplicitClearedYearBuilt(rawCloudParcel.year_built);
  const cloudStandingYear = parseStandingYear(rawCloudParcel.year_built);
  const cloudIsStrictlyNewer = isIsoTimestampStrictlyNewer(
    rawCloudParcel.updated_at,
    reviewUpdatedAt !== undefined ? reviewUpdatedAt : review.updated
  );
  const effectiveHumanEdited = Boolean(isYearHumanEdited && !cloudIsStrictlyNewer);
  const clearLockMode = cloudIsStrictlyNewer ? "clear" : "keep";

  if (cloudYearCleared) {
    if (effectiveHumanEdited) return false;
    return applyReviewYearTransition(review, {
      mode: "clear",
      humanLock: clearLockMode,
      carriedTag: "clear",
    });
  }

  const cloudHasUncoveredSiblings = hasUncoveredSiblingHcads(
    getCloudParcelMemberHcads(rawCloudParcel),
    reviewHcads,
    { treatEmptyCoveredAsUncovered: reviewHcads !== undefined && reviewHcads !== null }
  );
  // A narrower single-lot or unparceled review inside a wider CAMPUS:* or multi-HCAD cloud row
  // that carries a human edit or peer-propagated year/clear must survive cloud reconciliation
  // when the wider cloud row preserves an older standing sibling year or remains unset ("").
  if (cloudHasUncoveredSiblings && (isYearHumanEdited || hasCarriedYearField(review))) {
    return false;
  }

  if (cloudStandingYear) {
    return reconcileStandingCloudYearOntoReview({
      review,
      cloudStandingYear,
      isYearHumanEdited,
      effectiveHumanEdited,
      clearLockMode,
      getSiteDemo,
    });
  }

  // Cloud year_built is unset (""): clear non-sticky cloudYearCleared (and stale lock /
  // literal "0" when cloud updated_at is strictly newer than the review timestamp).
  if (cloudIsStrictlyNewer && isReviewYearCleared(review)) {
    return applyReviewYearTransition(review, {
      mode: "clear_cloud_flag",
      humanLock: "clear",
      carriedTag: "clear",
    });
  }
  if (review.cloudYearCleared && !effectiveHumanEdited) {
    return applyReviewYearTransition(review, {
      mode: "clear_cloud_flag",
      humanLock: clearLockMode,
      carriedTag: "clear",
    });
  }
  return false;
}

/**
 * Computes the tri-state year transition and cloud `Parcels.year_built` sync plan for a Watchlist
 * property save without clobbering authoritative cloud state on unrelated dossier edits.
 * Returns `{ watchClearedYear, watchYearInputChanged, transitionArgs, shouldSyncParcel, nextParcelYear }`,
 * where `nextParcelYear` is a canonical tri-state value (`1836..2035` standing | `0` cleared | `""` unset).
 */
export function planWatchlistYearEdit({
  prevYearBuilt = "",
  prevYearCleared = false,
  rawInputYear = "",
  hasCloudParcelRow = false,
  fallbackParcelYear = "",
} = {}) {
  const prevClean = normalizeNonZeroYearText(prevYearBuilt);
  const prevCleared = Boolean(prevYearCleared);
  const rawTrim = String(rawInputYear ?? "").trim();
  const nextClean = normalizeNonZeroYearText(rawTrim);
  const watchClearedYear =
    isExplicitClearedYearBuilt(rawTrim) || (!rawTrim && (Boolean(prevClean) || prevCleared));
  const explicitZeroAgainstStanding =
    isExplicitClearedYearBuilt(rawTrim) && !isExplicitClearedYearBuilt(fallbackParcelYear);
  const watchYearInputChanged =
    explicitZeroAgainstStanding ||
    watchClearedYear !== prevCleared ||
    (!watchClearedYear && nextClean !== prevClean);
  const transitionArgs = !watchYearInputChanged
    ? null
    : watchClearedYear
      ? { mode: "clear" }
      : nextClean
        ? { mode: "set", yearText: nextClean }
        : null;
  const nextParcelYear = resolveParcelPatchYearBuilt({
    yearSuppressed: watchClearedYear && (watchYearInputChanged || !hasCloudParcelRow),
    humanYearText: watchYearInputChanged ? nextClean : "",
    fallbackParcelYear,
  });
  const shouldSyncParcel = Boolean(
    watchYearInputChanged || (!hasCloudParcelRow && nextParcelYear !== "")
  );
  return {
    watchClearedYear,
    watchYearInputChanged,
    transitionArgs,
    shouldSyncParcel,
    nextParcelYear,
  };
}

/**
 * Selects the optional `overridePatchYear` for cloud-syncing a linked Agenda review after a
 * Watchlist property save without overwriting authoritative cloud state (`1836..2035`, `0`, or `""`).
 * Returns:
 *   - `undefined` when the Watchlist year input was edited (so the updated review computes `patchYear`),
 *     when `entryParcelId` is empty, or when no cloud row exists and Watchlist has no non-empty year;
 *   - `yearPlan.nextParcelYear` when saving an untouched Watchlist year onto the dossier's own parcel
 *     with a non-empty planned year (`1836..2035` or `0`);
 *   - `cachedEntryParcelYear` (`1836..2035`, `0`, or `""`) when an authoritative cloud parcel row
 *     exists for `entryParcelId` (preserving both distinct-parcel years and same-parcel cloud `""`).
 */
export function resolveLinkedReviewPatchYear({
  watchOwnParcelId = "",
  entryParcelId = "",
  yearPlan = null,
  cachedEntryParcelYear = undefined,
} = {}) {
  if (yearPlan?.watchYearInputChanged || !entryParcelId) return undefined;
  if (
    entryParcelId === watchOwnParcelId &&
    yearPlan?.nextParcelYear !== undefined &&
    yearPlan?.nextParcelYear !== ""
  ) {
    return yearPlan.nextParcelYear;
  }
  return cachedEntryParcelYear;
}

/**
 * Resolves the effective post-publish standing or cleared construction year after writing an
 * `Approved_Edits` override in Agenda or Watchlist mode.
 * Returns `parcelYearBuilt` in canonical tri-state form (`1836..2035` standing | `0` when the
 * entire site is vacant/cleared | `""` when partial demolition leaves unknown-year HCADs or
 * neither vacant nor standing) alongside a discriminated `transitionArgs` object (`{ mode, yearText? } | null`).
 */
export function resolvePublishedOverrideYear({
  isVacantFlag = false,
  suggestedYearBuilt = "",
  siteDemo = null,
} = {}) {
  const effectiveVacant = Boolean(isVacantFlag || isExplicitClearedYearBuilt(suggestedYearBuilt));
  const parsedSuggested = parseStandingYear(suggestedYearBuilt);
  const oldestRemaining = parseStandingYear(siteDemo?.oldestRemainingYear);
  const isMultiHcadSite = Array.isArray(siteDemo?.hcadIds) && siteDemo.hcadIds.length > 1;
  const standingYear = effectiveVacant
    ? siteDemo && !siteDemo.allDemolished
      ? oldestRemaining
      : 0
    : parsedSuggested && isMultiHcadSite && oldestRemaining
      ? Math.min(parsedSuggested, oldestRemaining)
      : parsedSuggested;
  const siteFullyCleared = effectiveVacant && (!siteDemo || Boolean(siteDemo.allDemolished));
  const transitionArgs = standingYear
    ? { mode: "set", yearText: String(standingYear) }
    : siteFullyCleared
      ? { mode: "clear" }
      : effectiveVacant
        ? { mode: "unset" }
        : null;
  return {
    effectiveVacant,
    standingYear,
    parcelYearBuilt: standingYear || (siteFullyCleared ? CLEARED_YEAR_BUILT_SENTINEL : ""),
    transitionArgs,
  };
}

/**
 * Selects the best standing construction year and domain-neutral `statusReason` enum during a
 * Watchlist HCAD metadata lookup, preferring verified parcel/cloud years ahead of per-parcel
 * curated overrides and raw HCAD standing years while honoring cleared (`0`) state. UI layers
 * format user-facing toast prose from `statusReason`.
 */
export function resolveFetchedWatchlistYearAutofill({
  parcels = [],
  rawCloudParcelYear = "",
  watchProp = null,
  currentInputYear = "",
} = {}) {
  const effectiveParcelYears = [];
  for (const pRec of Array.isArray(parcels) ? parcels : []) {
    const ovYr = parseStandingYear(pRec?.overrideYearBuilt);
    if (ovYr) {
      effectiveParcelYears.push(ovYr);
      continue;
    }
    for (const y of Array.isArray(pRec?.allYears) ? pRec.allYears : []) {
      const sy = parseStandingYear(y);
      if (sy) effectiveParcelYears.push(sy);
    }
  }
  effectiveParcelYears.sort((a, b) => a - b);
  const minFetchedStandingYr = effectiveParcelYears[0] ? String(effectiveParcelYears[0]) : "";
  const effectiveFetchYrLabel = resolveEffectiveParcelYearLabel({
    rawCloudParcelYear,
    watchProp,
  });
  const isTargetYearCleared = isExplicitClearedYearBuilt(effectiveFetchYrLabel);
  const verifiedParcelYr = !isTargetYearCleared ? String(effectiveFetchYrLabel || "").trim() : "";
  const targetYr = verifiedParcelYr || minFetchedStandingYr;
  const shouldPopulate = Boolean(
    targetYr && !String(currentInputYear ?? "").trim() && !isTargetYearCleared
  );
  let statusReason = "vacant";
  if (shouldPopulate) {
    statusReason = verifiedParcelYr ? "populated_verified" : "populated_oldest";
  } else if (targetYr && isTargetYearCleared) {
    statusReason = "suppressed_cleared";
  } else if (targetYr) {
    statusReason = "kept_existing";
  }
  return {
    targetYr,
    verifiedParcelYr,
    isTargetYearCleared,
    shouldPopulate,
    statusReason,
  };
}
