/**
 * Browser-Layer Parcel Designation & Protection Policy (`parcelDesignationPolicy.js`).
 *
 * Pure, zero-DOM, zero-HTML policy module depending strictly downward on
 * `parcelMonitoringModel.js` cross-runtime primitives (`DESIGNATION_PATTERNS`,
 * `PROTECTION_LEVEL_RANKS`, `isBindingHistoricDistrictText`, `classifyProtectionLevel`).
 *
 * Consolidates all browser-layer designation constants, predicates, district-name parsing,
 * multi-source Agenda/Watchlist/cloud/Atlas resolution, and `<select id="r-des">` option mapping
 * in one deep module while keeping `parcelMonitoringModel.js` strictly aligned 1:1 with
 * `pipeline/atlas_pipeline/parcel_monitoring_model.py`.
 */

import {
  DESIGNATION_PATTERNS,
  PROTECTION_LEVEL_RANKS,
  classifyProtectionLevel,
  isBindingHistoricDistrictText,
  parseDelimitedList,
  sanitizeMonitoringText,
} from "./parcelMonitoringModel.js?v=20261206a";

export const UNCHECKED_DESIGNATION = "Not checked yet";
export const EXPLICIT_NONE_DESIGNATION = "None found";

export const DESIGNATION_OPTIONS = Object.freeze([
  UNCHECKED_DESIGNATION,
  EXPLICIT_NONE_DESIGNATION,
  "City Landmark",
  "Protected Landmark",
  "City historic district",
  "National Register (individual)",
  "National Register (district)",
  "Recorded Texas Historic Landmark",
  "State Antiquities Landmark",
  "Good Brick Award",
  "Other (see notes)",
]);

const NRHP_DISTRICT_RE = /\bnational\s+register\b.*\bdistrict\b|\bnrhp\b.*\bdistrict\b/;
const GOOD_BRICK_RE = /\bgood\s+brick\b/;

const DESIGNATION_MATCH_RULES = Object.freeze([
  { option: "Protected Landmark", test: (text) => DESIGNATION_PATTERNS.protectedLandmark.test(text) },
  {
    option: "City historic district",
    test: (text) => isBindingHistoricDistrictText(text),
  },
  { option: "City Landmark", test: (text) => DESIGNATION_PATTERNS.cityLandmark.test(text) },
  {
    option: "National Register (district)",
    test: (text) => NRHP_DISTRICT_RE.test(text),
  },
  {
    option: "National Register (individual)",
    test: (text) => DESIGNATION_PATTERNS.nrhpGeneric.test(text),
  },
  { option: "Recorded Texas Historic Landmark", test: (text) => DESIGNATION_PATTERNS.rthl.test(text) },
  { option: "State Antiquities Landmark", test: (text) => DESIGNATION_PATTERNS.sal.test(text) },
  { option: "Good Brick Award", test: (text) => GOOD_BRICK_RE.test(text) },
]);

const UNCHECKED_DESIGNATION_RE = /^not\s+checked\s+yet$/i;
const EXPLICIT_NONE_DESIGNATION_RE = /^none\s+found$/i;
const LEGACY_BARE_NONE_RE = /^none$/i;
const SINGLE_SEGMENT_DELIMITER_RE = /[;|,]/;
const OTHER_DESIGNATION_RE = /^other(?:\s*\(see\s+notes\))?$/i;
const HISTORIC_DISTRICT_PAREN_RE = /\b(?:(?:city|coh)\s+)?historic\s+district\s*\(([^)]+)\)/i;
const BARE_HISTORIC_DISTRICT_LABEL_RE = /^(?:(?:city|coh)\s+)?historic\s+district$/i;

function pickStrongerProtectionLevel(storedLevel = "", inferredLevel = "none") {
  const normStored = sanitizeMonitoringText(storedLevel).toLowerCase();
  const normInferred = sanitizeMonitoringText(inferredLevel).toLowerCase();
  const validStored = Object.prototype.hasOwnProperty.call(PROTECTION_LEVEL_RANKS, normStored)
    ? normStored
    : "";
  const validInferred = Object.prototype.hasOwnProperty.call(PROTECTION_LEVEL_RANKS, normInferred)
    ? normInferred
    : "none";
  if (!validStored) return validInferred;
  return PROTECTION_LEVEL_RANKS[validInferred] > PROTECTION_LEVEL_RANKS[validStored]
    ? validInferred
    : validStored;
}

export function isUncheckedDesignation(rawVal = "") {
  const clean = sanitizeMonitoringText(rawVal);
  return Boolean(clean && UNCHECKED_DESIGNATION_RE.test(clean));
}

export function isExplicitNoneDesignation(rawVal = "") {
  const clean = sanitizeMonitoringText(rawVal);
  return Boolean(clean && EXPLICIT_NONE_DESIGNATION_RE.test(clean));
}

/**
 * Normalize direct human free-text Watchlist designation input (`#we-desig`): trims whitespace
 * and rewrites explicit bare `"None"` to canonical `EXPLICIT_NONE_DESIGNATION` (`"None found"`).
 */
export function normalizeHumanWatchlistDesignationInput(rawVal = "") {
  const clean = sanitizeMonitoringText(rawVal);
  return LEGACY_BARE_NONE_RE.test(clean) ? EXPLICIT_NONE_DESIGNATION : clean;
}

/**
 * Returns `true` for non-substantive designation placeholders: `"Not checked yet"`,
 * `"None found"`, and legacy machine-seeded bare `"None"`.
 */
export function isPlaceholderDesignation(rawVal = "") {
  const clean = sanitizeMonitoringText(rawVal);
  return Boolean(
    clean &&
      (UNCHECKED_DESIGNATION_RE.test(clean) ||
        EXPLICIT_NONE_DESIGNATION_RE.test(clean) ||
        LEGACY_BARE_NONE_RE.test(clean))
  );
}

export function hasBindingDistrictDesignation(designation = "", historicDistrict = "") {
  return Boolean(
    sanitizeMonitoringText(historicDistrict) || isBindingHistoricDistrictText(designation)
  );
}

export function extractSpecificHistoricDistrictName(rawText = "") {
  for (const seg of parseDelimitedList(rawText)) {
    if (!isBindingHistoricDistrictText(seg)) continue;
    const parenMatch = seg.match(HISTORIC_DISTRICT_PAREN_RE);
    if (parenMatch && parenMatch[1].trim()) {
      return parenMatch[1].trim();
    }
    if (!BARE_HISTORIC_DISTRICT_LABEL_RE.test(seg)) {
      return seg;
    }
  }
  return "";
}

function formatHistoricDistrictDesignation(historicDistrict = "") {
  const cleanHd = sanitizeMonitoringText(historicDistrict);
  if (!cleanHd) return "";
  return DESIGNATION_PATTERNS.cityHistoricDistrictExplicit.test(cleanHd.toLowerCase())
    ? cleanHd
    : `City historic district (${cleanHd})`;
}

function doesDesignationRefine(detailed = "", broad = "") {
  if (!detailed || !broad) return false;
  if (SINGLE_SEGMENT_DELIMITER_RE.test(detailed) || SINGLE_SEGMENT_DELIMITER_RE.test(broad)) {
    return false;
  }
  const dLow = detailed.toLowerCase();
  const bLow = broad.toLowerCase();
  if (!dLow.startsWith(bLow) || dLow.length <= bLow.length) return false;
  const nextChar = dLow.charAt(bLow.length);
  return nextChar === " " || nextChar === "(" || nextChar === ":" || nextChar === "-";
}

/**
 * Strip binding City Historic District segments from a delimited designation string while keeping
 * non-district segments (such as `"City Landmark"` or `"Good Brick Award"`) intact.
 */
export function stripBindingHistoricDistrictSegments(rawVal = "") {
  return parseDelimitedList(rawVal)
    .filter((seg) => !isBindingHistoricDistrictText(seg))
    .join("; ");
}

/**
 * Single deep browser-layer resolver for effective designation summary, City Historic District
 * association, and COH Ch. 33 `protection_level`:
 * - Explicit human `"None found"` in `reviewDesignation` (or persisted `explicitNone` unless
 *   overridden by a substantive `reviewDesignation`) clears automated GIS Historic District
 *   metadata and sets `protectionLevel: "none"`.
 * - Substantive `reviewDesignation` takes precedence over cloud/Watchlist/Atlas defaults while
 *   preserving single-segment detail refinements (such as `"City historic district (Old Sixth Ward)"`
 *   or `"Protected Landmark (Allen-Paul House)"`) without matching compound `;`/`|`/` ,`-joined
 *   multi-designation strings.
 * - When a concrete substantive `reviewDesignation` (other than `"Other (see notes)"`) is supplied,
 *   `protectionLevel` derives directly from the resolved designation so reviewer downgrades unlatch
 *   stale higher `storedProtectionLevel` values.
 * - Legacy auto-populated `"None"` / `"None found"` / `"Not checked yet"` placeholders on cloud
 *   or Watchlist records never shadow substantive `atlasDesignations` or `historicDistrict` metadata.
 * - Whenever a non-district designation (e.g. Good Brick Award or National Register individual)
 *   coexists with a City Historic District, the binding `"City historic district (...)"` label is
 *   appended so contributing status and Ch. 33 binding protection are preserved outside Priority Areas.
 */
export function resolveEffectiveDesignationAndProtection({
  reviewDesignation = "",
  cloudDesignation = "",
  watchDesignation = "",
  atlasDesignations = [],
  historicDistrict = "",
  storedProtectionLevel = "",
  explicitNone = false,
  preferWatchOverCloud = false,
  defaultDesignation = "",
} = {}) {
  const cleanRev = sanitizeMonitoringText(reviewDesignation);
  const revIsSubstantive = Boolean(cleanRev && !isPlaceholderDesignation(cleanRev));
  const isExplicitNone =
    isExplicitNoneDesignation(cleanRev) || (Boolean(explicitNone) && !revIsSubstantive);
  if (isExplicitNone) {
    return {
      designationSummary: EXPLICIT_NONE_DESIGNATION,
      historicDistrict: "",
      protectionLevel: "none",
      isExplicitNone: true,
    };
  }
  const cleanHd = sanitizeMonitoringText(historicDistrict);
  const formattedHd = formatHistoricDistrictDesignation(cleanHd);
  const cleanCloud = sanitizeMonitoringText(cloudDesignation);
  const cleanWatch = sanitizeMonitoringText(watchDesignation);
  const atlasList = Array.isArray(atlasDesignations)
    ? atlasDesignations.map((d) => sanitizeMonitoringText(d)).filter(Boolean)
    : sanitizeMonitoringText(atlasDesignations)
    ? [sanitizeMonitoringText(atlasDesignations)]
    : [];
  const atlasJoined = atlasList.join("; ");

  let chosen = "";
  if (revIsSubstantive) {
    const refinementPool = preferWatchOverCloud
      ? [cleanWatch, cleanCloud, ...atlasList, formattedHd]
      : [cleanCloud, cleanWatch, ...atlasList, formattedHd];
    const refined = refinementPool.find((cand) => doesDesignationRefine(cand, cleanRev));
    chosen = refined || cleanRev;
  } else if (preferWatchOverCloud && cleanWatch && !isPlaceholderDesignation(cleanWatch)) {
    chosen = doesDesignationRefine(cleanCloud, cleanWatch) ? cleanCloud : cleanWatch;
  } else {
    const fallbackCandidates = preferWatchOverCloud
      ? [cleanWatch, cleanCloud, atlasJoined, formattedHd]
      : [cleanCloud, cleanWatch, atlasJoined, formattedHd];
    const cleanDefault = sanitizeMonitoringText(defaultDesignation);
    chosen =
      fallbackCandidates.find((cand) => cand && !isPlaceholderDesignation(cand)) ||
      (isPlaceholderDesignation(cleanDefault) && !isExplicitNoneDesignation(cleanDefault)
        ? ""
        : cleanDefault);
  }
  if (formattedHd && !isBindingHistoricDistrictText(chosen)) {
    chosen = chosen ? `${chosen}; ${formattedHd}` : formattedHd;
  }
  const inferredProtection = classifyProtectionLevel(chosen, {
    inHistoricDistrict: Boolean(cleanHd),
  });
  const revIsConcreteDesignation = revIsSubstantive && !OTHER_DESIGNATION_RE.test(cleanRev);
  const protectionLevel = revIsConcreteDesignation
    ? inferredProtection
    : pickStrongerProtectionLevel(storedProtectionLevel, inferredProtection);
  return {
    designationSummary: chosen,
    historicDistrict: cleanHd,
    protectionLevel,
    isExplicitNone: false,
  };
}

/**
 * Browser-layer facade wiring Agenda `review`, `cloudParcel`, linked or standalone Watchlist
 * `watchProp`, and static `platItem` Atlas/GIS Historic District metadata into
 * `resolveEffectiveDesignationAndProtection`. Honors `watchProp.historicDistrictClearedByHuman`
 * and `watchProp.designationExplicitNone` so static `platItem.hd`, `atlas.designations`, or stale
 * binding-district `cloudParcel` rows never resurrect a human-cleared Historic District unless
 * `review.designation` explicitly re-asserts a binding Historic District.
 */
export function resolveParcelDesignationState({
  platItem = null,
  review = null,
  cloudParcel = null,
  watchProp = null,
  defaultDesignation = "",
} = {}) {
  const revDesig = sanitizeMonitoringText(review?.designation || "");
  const revIsExplicitNone = isExplicitNoneDesignation(revDesig);
  const revIsSubstantive = Boolean(revDesig && !isPlaceholderDesignation(revDesig));
  const revAssertsBindingDistrict = Boolean(
    revIsSubstantive && isBindingHistoricDistrictText(revDesig)
  );
  const suppressDistrictFromWatch = Boolean(
    (watchProp?.historicDistrictClearedByHuman || watchProp?.designationExplicitNone) &&
      !revAssertsBindingDistrict
  );

  const rawCloudDesig = sanitizeMonitoringText(cloudParcel?.designation_summary || "");
  const rawWatchDesig = sanitizeMonitoringText(watchProp?.designation || "");
  const watchHasSubstantiveDesig = Boolean(
    rawWatchDesig && !isPlaceholderDesignation(rawWatchDesig)
  );
  const rawAtlasDesigs = Array.isArray(platItem?.atlas?.designations)
    ? platItem.atlas.designations
    : platItem?.atlas?.designations
    ? [platItem.atlas.designations]
    : [];

  const cloudProt = sanitizeMonitoringText(cloudParcel?.protection_level || "").toLowerCase();
  const watchProt = sanitizeMonitoringText(watchProp?.protectionLevel || "").toLowerCase();
  const isWatchlistOnly = Boolean(!platItem && !review && watchProp);

  const effectiveCloudDesig = suppressDistrictFromWatch
    ? stripBindingHistoricDistrictSegments(rawCloudDesig)
    : rawCloudDesig;
  const effectiveAtlasDesigs = suppressDistrictFromWatch
    ? rawAtlasDesigs.map((d) => stripBindingHistoricDistrictSegments(d)).filter(Boolean)
    : rawAtlasDesigs;
  const effectiveHistoricDistrict = suppressDistrictFromWatch
    ? ""
    : platItem?.hd || watchProp?.historicDistrict || "";

  const preferWatchOverCloud = Boolean(
    !revIsExplicitNone && !revIsSubstantive && (suppressDistrictFromWatch || isWatchlistOnly)
  );

  let effectiveStoredProt = "";
  if (suppressDistrictFromWatch) {
    effectiveStoredProt = watchHasSubstantiveDesig
      ? watchProt || ""
      : watchProt || (cloudProt === "binding" ? "" : cloudProt);
  } else if (isWatchlistOnly && watchHasSubstantiveDesig) {
    effectiveStoredProt = watchProt || "";
  } else if (cloudProt || watchProt) {
    effectiveStoredProt = pickStrongerProtectionLevel(cloudProt, watchProt);
  }

  return resolveEffectiveDesignationAndProtection({
    reviewDesignation: revDesig,
    cloudDesignation: effectiveCloudDesig,
    watchDesignation: rawWatchDesig,
    atlasDesignations: effectiveAtlasDesigs,
    historicDistrict: effectiveHistoricDistrict,
    storedProtectionLevel: effectiveStoredProt,
    explicitNone: Boolean(watchProp?.designationExplicitNone),
    preferWatchOverCloud,
    defaultDesignation,
  });
}

/**
 * Map a parcel's confirmed review designation or pre-resolved `designationState` onto the
 * canonical `<select id="r-des">` option (`DESIGNATION_OPTIONS`):
 * - A substantive `reviewDesignation` (not blank or placeholder) maps directly before
 *   `designationState` so explicit reviewer dropdown selections stay intact in `#r-des`.
 * - Explicit `"None found"` in `reviewDesignation` or `designationState.isExplicitNone` maps to
 *   `"None found"`.
 * - Legacy bare `"None"` and `"Not checked yet"` placeholders map to `UNCHECKED_DESIGNATION`
 *   (or `validOptions[0]` if omitted from a filtered slice).
 * - `DESIGNATION_MATCH_RULES` runs per delimited segment to prevent cross-segment regex bleed.
 */
export function resolveDesignationSelectOption({
  reviewDesignation = "",
  designationState = null,
  validOptions = DESIGNATION_OPTIONS,
} = {}) {
  const opts =
    Array.isArray(validOptions) && validOptions.length > 0 ? validOptions : DESIGNATION_OPTIONS;
  const findOptionCi = (label) =>
    opts.find((o) => o.toLowerCase() === String(label || "").toLowerCase()) || "";
  const defaultOpt = findOptionCi(UNCHECKED_DESIGNATION) || opts[0];
  const mapTextToOption = (rawText) => {
    const exactCi = findOptionCi(rawText);
    if (exactCi) return exactCi;
    const segments = parseDelimitedList(rawText).map((s) => s.toLowerCase());
    for (const rule of DESIGNATION_MATCH_RULES) {
      if (segments.some((seg) => rule.test(seg)) && opts.includes(rule.option)) {
        return rule.option;
      }
    }
    return findOptionCi("Other (see notes)") || defaultOpt;
  };

  const revClean = sanitizeMonitoringText(reviewDesignation);
  if (revClean && !isPlaceholderDesignation(revClean)) {
    return mapTextToOption(revClean);
  }
  if (isExplicitNoneDesignation(revClean)) {
    return findOptionCi(EXPLICIT_NONE_DESIGNATION) || defaultOpt;
  }

  if (!designationState) return defaultOpt;
  if (designationState.isExplicitNone) {
    return findOptionCi(EXPLICIT_NONE_DESIGNATION) || defaultOpt;
  }
  const summary = sanitizeMonitoringText(designationState.designationSummary || "");
  if (!summary || isPlaceholderDesignation(summary)) return defaultOpt;
  return mapTextToOption(summary);
}
