/**
 * Canonical Parcel-Centered Preservation Monitoring Model (JavaScript ES Module).
 *
 * Pure, zero-DOM, zero-network domain model backed by `MONITORING_SCHEMA_CONTRACT` and kept
 * in 1:1 behavioral parity with `pipeline/atlas_pipeline/parcel_monitoring_model.py`.
 *
 * Why separate Significance, Protection, Threat Stage, Advocacy Status, and Outcome:
 *   Legacy Tiers 1..4 conflated architectural/cultural importance with immediacy of loss and
 *   case disposition, forcing reviewers to re-tier repeated plat filings and mixing historic
 *   demolitions ("lost") with vacant/non-historic parcels ("not_relevant"). Recording
 *   Significance once per parcel allows Attention Level ("act" | "watch" | "record") to
 *   recalculate automatically as filings arrive.
 */

import { MONITORING_SCHEMA_CONTRACT } from "./monitoringSchemaContract.js?v=20261210a";

export { MONITORING_SCHEMA_CONTRACT };

const TERMINAL_OUTCOMES_SET = new Set(MONITORING_SCHEMA_CONTRACT.enums.terminalOutcomes);
const VALID_ATTENTION_SET = new Set(MONITORING_SCHEMA_CONTRACT.enums.attentionLevels);
const VALID_SIGNIFICANCE_SET = new Set(MONITORING_SCHEMA_CONTRACT.enums.significanceLevels);
const VALID_REVIEW_STATUS_SET = new Set(MONITORING_SCHEMA_CONTRACT.enums.reviewStatuses);
const VALID_BASIS_SET = new Set(MONITORING_SCHEMA_CONTRACT.enums.significanceBases);
const VALID_CONTRIBUTING_SET = new Set(MONITORING_SCHEMA_CONTRACT.enums.contributingStatuses);
const VALID_INTEGRITY_SET = new Set(MONITORING_SCHEMA_CONTRACT.enums.integrityGrades);
const VALID_PROTECTION_SET = new Set(MONITORING_SCHEMA_CONTRACT.enums.protectionLevels);
const VALID_ADVOCACY_SET = new Set(MONITORING_SCHEMA_CONTRACT.enums.advocacyStatuses);
const VALID_OUTCOME_SET = new Set(MONITORING_SCHEMA_CONTRACT.enums.outcomes);
export const TIER3_CLOSED_OUTCOMES_SET = new Set(
  MONITORING_SCHEMA_CONTRACT.enums.tier3ClosedOutcomes || []
);
const VALID_RECOMMENDED_OUTCOME_SET = new Set(
  MONITORING_SCHEMA_CONTRACT.enums.recommendedOutcomes || []
);
const VALID_THREAT_CATEGORY_SET = new Set(
  MONITORING_SCHEMA_CONTRACT.enums.threatCategoryKeys || []
);
const THREAT_CATEGORY_LEGACY_ALIASES =
  MONITORING_SCHEMA_CONTRACT.enums.threatCategoryLegacyAliases || {};

const PIPELINE_MACHINE_PARCEL_COLS = new Set(
  MONITORING_SCHEMA_CONTRACT.columnOwnership.pipelineMachineOwnedParcelCols
);
const SCREENER_DECISION_COLS = new Set(
  MONITORING_SCHEMA_CONTRACT.columnOwnership.screenerWritableDecisionCols
);
const STAFF_ONLY_DECISION_COLS = new Set(
  MONITORING_SCHEMA_CONTRACT.columnOwnership.staffOnlyDecisionCols
);
const SCREENER_WRITABLE_PARCEL_META_COLS = new Set(
  MONITORING_SCHEMA_CONTRACT.columnOwnership.screenerWritableParcelMetaCols || []
);
const STAFF_ONLY_PARCEL_META_COLS = new Set(
  MONITORING_SCHEMA_CONTRACT.columnOwnership.staffOnlyParcelMetaCols || []
);
const SCREENER_ALLOWED_ROUTING_PATCH_KEYS = new Set(
  MONITORING_SCHEMA_CONTRACT.columnOwnership.screenerAllowedRoutingPatchKeys || []
);
const BUILDING_SUMMARY_MAX_CHARS = Number(MONITORING_SCHEMA_CONTRACT.buildingSummaryMaxChars) || 4000;
const DESIGNATION_NOTE_MAX_CHARS = Number(MONITORING_SCHEMA_CONTRACT.designationNoteMaxChars) || 2000;
const OLDER_RING_SUPER_NEIGHBORHOODS_SET = new Set(
  MONITORING_SCHEMA_CONTRACT.olderRingSuperNeighborhoods
);

const CORP_NOISE_TOKENS_RE =
  /\b(?:LLC|L\s*L\s*C|INC|INCORPORATED|CORP|CORPORATION|LTD|LIMITED|LP|L\s*P|LLP|CO|COMPANY|PROPERTIES|INVESTMENTS|HOLDINGS|GROUP|TRUST|ESTATE\s+OF|ET\s+AL)\b/gi;

const CHICAGO_DATE_FMT = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Chicago",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export const CLEARED_YEAR_BUILT_SENTINEL = 0;

export function isExplicitClearedYearBuilt(rawVal) {
  if (rawVal === null || rawVal === undefined || typeof rawVal === "boolean") return false;
  return rawVal === 0 || String(rawVal).trim() === "0";
}

export function parseStandingYear(rawVal) {
  if (rawVal === null || rawVal === undefined || typeof rawVal === "boolean") return 0;
  const trimmed = String(rawVal).trim();
  if (!trimmed) return 0;
  const parsed = Number(trimmed);
  const yrNum = Number.isFinite(parsed) ? Math.trunc(parsed) : 0;
  return yrNum >= MONITORING_SCHEMA_CONTRACT.minStandingYear &&
    yrNum <= MONITORING_SCHEMA_CONTRACT.maxStandingYear
    ? yrNum
    : 0;
}

export function sanitizeMonitoringText(rawVal) {
  if (rawVal === null || rawVal === undefined) return "";
  return String(rawVal)
    .replace(/ \u2014 /g, " - ")
    .replace(/\u2014/g, "-")
    .replace(/ \u2013 /g, " - ")
    .replace(/\u2013/g, "-")
    .trim();
}

export function parseMonitoringBool(rawVal) {
  return rawVal === true || sanitizeMonitoringText(rawVal).toLowerCase() === "true";
}

export function hasExplicitMonitoringBool(rawVal) {
  return (
    rawVal === true ||
    rawVal === false ||
    /^(?:true|false)$/i.test(sanitizeMonitoringText(rawVal))
  );
}

const LEGACY_TIER_TO_UNIFIED_DECISION = Object.freeze({
  "1": "act",
  "2": "watch",
  "3": "record",
  "4": "closed_not_relevant",
});

export const PLACEHOLDER_DESIGNATION_RE = /^(?:none|none\s+found|not\s+checked\s+yet)$/i;

export function isPlaceholderOrEmptyDesignation(rawVal = "") {
  const s = sanitizeMonitoringText(rawVal);
  return !s || PLACEHOLDER_DESIGNATION_RE.test(s);
}

export function isClosedOutcomeCompatibleWithDecision(decision = "", outcome = "") {
  const dec = sanitizeMonitoringText(decision).toLowerCase();
  const out = sanitizeMonitoringText(outcome).toLowerCase();
  if (!out) return false;
  if (dec === "closed_lost") {
    return out === "lost" || out === "lost_before_review";
  }
  if (dec === "closed_not_relevant") {
    return out === "not_relevant" || TIER3_CLOSED_OUTCOMES_SET.has(out);
  }
  return false;
}

export function resolveDefaultClosedOutcome({
  decision = "",
  existingOutcome = "",
  isWatchlist = false,
} = {}) {
  const dec = sanitizeMonitoringText(decision).toLowerCase();
  const existing = sanitizeMonitoringText(existingOutcome).toLowerCase();
  if (dec === "closed_lost") {
    if (isClosedOutcomeCompatibleWithDecision("closed_lost", existing)) {
      return existing;
    }
    return isWatchlist ? "lost" : "lost_before_review";
  }
  if (dec === "closed_not_relevant") {
    if (isClosedOutcomeCompatibleWithDecision("closed_not_relevant", existing)) {
      return existing;
    }
    return "not_relevant";
  }
  if (dec === "closed") {
    if (existing && VALID_OUTCOME_SET.has(existing)) return existing;
    return "not_relevant";
  }
  return "";
}

export function legacyTierToUnifiedDecision(rawTier = "") {
  return LEGACY_TIER_TO_UNIFIED_DECISION[sanitizeMonitoringText(rawTier)] || "";
}

export function pickMergedDecisionValue(patchObj, baseDecision, baseParcel, key, fallback = "") {
  if (patchObj && patchObj[key] !== undefined && patchObj[key] !== null) {
    return patchObj[key];
  }
  if (
    baseDecision &&
    baseDecision[key] !== undefined &&
    baseDecision[key] !== null &&
    String(baseDecision[key]).trim() !== ""
  ) {
    return baseDecision[key];
  }
  if (
    baseParcel &&
    baseParcel[key] !== undefined &&
    baseParcel[key] !== null &&
    String(baseParcel[key]).trim() !== ""
  ) {
    return baseParcel[key];
  }
  return fallback;
}

export function pickMergedBoolValue(patchObj, baseDecision, baseParcel, key, fallback = false) {
  if (patchObj && patchObj[key] !== undefined && patchObj[key] !== null) {
    return parseMonitoringBool(patchObj[key]);
  }
  if (baseDecision && hasExplicitMonitoringBool(baseDecision[key])) {
    return parseMonitoringBool(baseDecision[key]);
  }
  if (baseParcel && hasExplicitMonitoringBool(baseParcel[key])) {
    return parseMonitoringBool(baseParcel[key]);
  }
  return Boolean(fallback);
}

/**
 * Balanced JSON tag scanner shared across `curatedEdits.js`, `sourceConflictResolver.js`,
 * and `communityModerationQueue.js` (`[GEOMETRY_GEOJSON: {...}]`, `[FIELD_SURVEY_JSON: {...}]`).
 */
export function findTaggedJsonSpans(text, prefix, { caseInsensitive = false } = {}) {
  const s = String(text || "");
  if (!s || !prefix) return [];
  const haystack = caseInsensitive ? s.toUpperCase() : s;
  const needle = caseInsensitive ? String(prefix).toUpperCase() : String(prefix);
  if (!haystack.includes(needle)) return [];

  const spans = [];
  let pos = 0;
  const n = s.length;
  const pLen = needle.length;

  while (pos < n) {
    const idx = haystack.indexOf(needle, pos);
    if (idx < 0) break;
    let cur = idx + pLen;
    while (cur < n && /\s/.test(s[cur])) cur += 1;
    if (cur >= n || (s[cur] !== "{" && s[cur] !== "[")) {
      pos = idx + pLen;
      continue;
    }

    const startJson = cur;
    const stack = [s[cur]];
    let inString = false;
    let escaped = false;
    let endJson = -1;

    for (let i = cur + 1; i < n; i += 1) {
      const ch = s[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === "{" || ch === "[") {
        stack.push(ch);
      } else if (ch === "}" || ch === "]") {
        const top = stack[stack.length - 1];
        if ((ch === "}" && top === "{") || (ch === "]" && top === "[")) {
          stack.pop();
          if (stack.length === 0) {
            endJson = i + 1;
            break;
          }
        } else {
          break;
        }
      }
    }

    if (endJson < 0) {
      pos = idx + pLen;
      continue;
    }
    let closeIdx = endJson;
    while (closeIdx < n && /\s/.test(s[closeIdx])) closeIdx += 1;
    if (closeIdx >= n || s[closeIdx] !== "]") {
      pos = idx + pLen;
      continue;
    }
    try {
      const parsed = JSON.parse(s.slice(startJson, endJson));
      spans.push({ start: idx, end: closeIdx + 1, value: parsed });
      pos = closeIdx + 1;
    } catch (_e) {
      pos = idx + pLen;
    }
  }
  return spans;
}

export function stripTaggedJsonSpans(text, prefix, { caseInsensitive = false } = {}) {
  const s = String(text || "");
  const spans = findTaggedJsonSpans(s, prefix, { caseInsensitive });
  if (spans.length === 0) return sanitizeMonitoringText(s);
  const parts = [];
  let last = 0;
  for (const span of spans) {
    parts.push(s.slice(last, span.start));
    last = span.end;
  }
  parts.push(s.slice(last));
  return sanitizeMonitoringText(parts.join(""))
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s*\|\s*$/, "")
    .replace(/^\s*\|\s*/, "")
    .replace(/\s*\|\s*\|\s*/g, " | ")
    .trim();
}

export function stripEmbeddedGeometryTag(rawCitation = "") {
  return stripTaggedJsonSpans(rawCitation, "[GEOMETRY_GEOJSON:", { caseInsensitive: true });
}

/**
 * Compute automated public pre-screen plat tier strictly from public Atlas facts
 * (kept 1:1 with `compute_public_plat_suggested_tier` in Python).
 */
export function computePublicPlatSuggestedTier({
  oldestYr = 0,
  designations = [],
  flags = [],
  superN = "",
  isConfirmedVacant = false,
} = {}) {
  const desigList = Array.isArray(designations) ? designations.filter(Boolean) : [];
  const flagSet = flags instanceof Set ? flags : new Set(Array.isArray(flags) ? flags : []);
  const normSn = String(superN || "").trim().toUpperCase();
  const yr = Number(oldestYr) || 0;
  const minYr = MONITORING_SCHEMA_CONTRACT.minStandingYear;
  const defaultCutoff = MONITORING_SCHEMA_CONTRACT.defaultAgeCutoffYear;

  if (isConfirmedVacant && yr === 0 && desigList.length === 0) return "3";
  if (desigList.length > 0) return "1";
  if (flagSet.has("dpv")) {
    return (yr >= minYr && yr <= defaultCutoff) || OLDER_RING_SUPER_NEIGHBORHOODS_SET.has(normSn)
      ? "1"
      : "2";
  }
  if (
    yr >= minYr &&
    yr <= 1965 &&
    (flagSet.has("hearing") ||
      flagSet.has("variance") ||
      flagSet.has("split") ||
      flagSet.has("use") ||
      yr <= 1935)
  ) {
    return flagSet.has("hearing") || flagSet.has("variance") || yr <= 1935 ? "1" : "2";
  }
  if (yr >= minYr && yr <= defaultCutoff) return "2";
  return "";
}

/**
 * Phase 0 unscreened plat suggestion classifier (kept 1:1 with `classify_unscreened_plat_suggestion`
 * in Python). Never auto-selects Tier 1, 2, or 3 on unscreened filings.
 *
 * - Confirmed vacant parcel OUTSIDE binding local Historic Districts / Protected Landmarks ->
 *   `suggestionKind: "closed_vacant"` (strictly unconfirmed until a human clicks Confirm).
 * - Confirmed vacant parcel INSIDE a binding City Historic District or Protected Landmark
 *   (e.g. 1807 Crockett St infill/lot-split archetype) -> `suggestionKind: "vacant_binding_hd"`.
 * - Non-binding NRHP / Potential districts are distinguished from binding City Historic Districts.
 */
export function classifyUnscreenedPlatSuggestion({
  oldestYr = 0,
  designations = [],
  historicDistrict = "",
  protectionLevel = "",
  isConfirmedVacant = false,
} = {}) {
  const yr = Number(oldestYr) || 0;
  if (!isConfirmedVacant || yr > 0) {
    return { suggestedTier: "", suggestionKind: "none", reason: "" };
  }
  const desigList = Array.isArray(designations)
    ? designations.map((d) => sanitizeMonitoringText(d)).filter(Boolean)
    : parseDelimitedList(designations);
  const cleanHd = sanitizeMonitoringText(historicDistrict);
  const cleanHdLow = cleanHd.toLowerCase();
  const isBareCoHHistoricDistrict = Boolean(
    !isPlaceholderOrEmptyDesignation(cleanHd) &&
      !DESIGNATION_PATTERNS.potentialDistrict.test(cleanHdLow) &&
      !DESIGNATION_PATTERNS.nrhpGeneric.test(cleanHdLow)
  );
  const combined = [...desigList, ...(cleanHd ? [cleanHd] : [])].join("; ");
  const hasBindingHd = Boolean(
    isBareCoHHistoricDistrict ||
      isBindingHistoricDistrictText(cleanHd) ||
      isBindingHistoricDistrictText(combined)
  );
  const explicitProt = sanitizeMonitoringText(protectionLevel).toLowerCase();
  const prot =
    explicitProt === "binding"
      ? "binding"
      : classifyProtectionLevel(combined, { inHistoricDistrict: hasBindingHd });
  if (prot === "binding") {
    return {
      suggestedTier: "",
      suggestionKind: "vacant_binding_hd",
      reason:
        "Vacant lot in binding Historic District or Protected Landmark (infill / lot-split review).",
    };
  }
  return {
    suggestedTier: "",
    suggestionKind: "closed_vacant",
    reason: "Confirmed vacant lot outside binding Historic Districts (suggested Closed / Not Relevant).",
  };
}

/**
 * Normalize multi-select threat category keys (migrating legacy single-select display labels cleanly).
 */
export function normalizeThreatCategoryKeys(rawVal) {
  const out = [];
  for (const tok of parseDelimitedList(rawVal, { splitArrayElements: true })) {
    const low = tok.toLowerCase();
    const mapped = VALID_THREAT_CATEGORY_SET.has(low)
      ? low
      : Object.prototype.hasOwnProperty.call(THREAT_CATEGORY_LEGACY_ALIASES, low)
      ? THREAT_CATEGORY_LEGACY_ALIASES[low]
      : "";
    if (mapped && !out.includes(mapped)) {
      out.push(mapped);
    }
  }
  return out;
}

export function normalizeWaitingStateJson(rawVal) {
  if (!rawVal) return "";
  let obj = rawVal;
  if (typeof rawVal === "string") {
    const trimmed = sanitizeMonitoringText(rawVal);
    if (!trimmed) return "";
    try {
      obj = JSON.parse(trimmed);
    } catch (_e) {
      return "";
    }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return "";
  const waitingForDocs = Boolean(obj.waitingForDocs);
  if (!waitingForDocs) return "";
  const snap =
    obj.waitingDocSnapshot && typeof obj.waitingDocSnapshot === "object"
      ? obj.waitingDocSnapshot
      : {};
  const outObj = {
    waitingForDocs: true,
    waitingSinceIso: sanitizeMonitoringText(obj.waitingSinceIso || ""),
    waitingDocSnapshot: {
      hasPlatPdf: Boolean(snap.hasPlatPdf),
      hasNoticePdf: Boolean(snap.hasNoticePdf),
    },
  };
  const heldCycleKey = sanitizeMonitoringText(obj.heldCycleKey || "");
  const heldAppNo = sanitizeMonitoringText(obj.heldAppNo || "");
  if (heldCycleKey) outObj.heldCycleKey = heldCycleKey;
  if (heldAppNo) outObj.heldAppNo = heldAppNo;
  return JSON.stringify(outObj);
}

/**
 * Derive Staff-confirmed unified disposition (`"" | "act" | "watch" | "record" | "closed_not_relevant" | "closed_lost"`)
 * strictly from Staff-confirmed fields (never from unconfirmed Screener `recommended_*` fields).
 */
export function resolveConfirmedUnifiedOutcome(parcel = {}) {
  if (!parcel || typeof parcel !== "object") return "";
  const outcome = sanitizeMonitoringText(parcel.outcome).toLowerCase();
  const adv = sanitizeMonitoringText(parcel.advocacy_status).toLowerCase();
  const sig = sanitizeMonitoringText(parcel.significance_level).toLowerCase();
  const attOv = sanitizeMonitoringText(parcel.attention_override).toLowerCase();
  const hasStaffConfirmation = Boolean(
    sig || outcome || attOv || adv === "active_advocacy" || adv === "recording_only" || adv === "closed"
  );
  if (!hasStaffConfirmation) return "";
  if (outcome === "lost" || outcome === "lost_before_review") return "closed_lost";
  if (outcome === "not_relevant" || adv === "closed") return "closed_not_relevant";
  if (adv === "recording_only") return "record";
  if (attOv === "act" || adv === "active_advocacy") return "act";
  if (attOv === "watch") return "watch";
  if (attOv === "record") return "record";
  const att = computeAttentionLevel({
    ...parcel,
    recommended_significance: "",
  });
  if (att === "act") {
    return sig === "moderate" && adv !== "active_advocacy" ? "watch" : "act";
  }
  if (att === "watch") return "watch";
  return "record";
}

/**
 * Return `true` when a Screener has submitted a significance or outcome recommendation that
 * has not yet been confirmed or superseded by Preservation Staff.
 */
export function hasPendingScreenerRecommendation(parcel = {}) {
  if (!parcel || typeof parcel !== "object") return false;
  const recSig = sanitizeMonitoringText(parcel.recommended_significance).toLowerCase();
  const confSig = sanitizeMonitoringText(parcel.significance_level).toLowerCase();
  const recOut = sanitizeMonitoringText(parcel.recommended_outcome).toLowerCase();
  const confOut = resolveConfirmedUnifiedOutcome(parcel);
  if (recSig && recSig !== confSig) return true;
  if (recOut && recOut !== confOut) return true;
  return false;
}

/**
 * Resolve the canonical upcoming hearing date (YYYY-MM-DD in America/Chicago CST) across Agenda
 * plat items and Watchlist dossiers using one shared precedence rule.
 */
export function resolveNextHearingDateCst({ platItem = null, watchProp = null } = {}) {
  const candidates = [
    platItem?.hearingDateIso,
    platItem?.pcDateIso,
    watchProp?.hearingDateIso,
    watchProp?.pcMeetingDate,
  ];
  for (const raw of candidates) {
    const ymd = toChicagoCalendarDate(raw);
    if (ymd) return ymd;
  }
  return "";
}

/**
 * Map a unified Phase 0 Decision (`act`, `watch`, `record`, `closed_not_relevant`, `closed_lost`,
 * or `closed`) onto canonical `Parcels`/`Decisions` fields and backward-compatible Sheet Tier 1-4.
 * Explicitly clears `attention_override` on `Record` and `Closed` transitions and reconciles
 * explicit Staff `Act` / `Watch` overrides by delegating to `computeAttentionLevel`.
 */
export function mapUnifiedDecisionToParcelFields({
  decision = "",
  closedOutcome = "",
  significance = "",
  isWatchlist = false,
  protectionLevel = "none",
  threatStage = 3,
  nextHearingDateCst = "",
  asOfDateCst = "",
} = {}) {
  const dec = sanitizeMonitoringText(decision).toLowerCase();
  const rawClosedOut = sanitizeMonitoringText(closedOutcome).toLowerCase();
  const sig = VALID_SIGNIFICANCE_SET.has(sanitizeMonitoringText(significance).toLowerCase())
    ? sanitizeMonitoringText(significance).toLowerCase()
    : "";
  const prot = sanitizeMonitoringText(protectionLevel).toLowerCase() || "none";
  const stage = Math.max(0, Math.min(6, Math.trunc(Number(threatStage) || 0)));
  const cleanNextHearing = sanitizeMonitoringText(nextHearingDateCst);
  const effectiveAsOf =
    sanitizeMonitoringText(asOfDateCst) ||
    (cleanNextHearing ? toChicagoCalendarDate(new Date().toISOString()) : "");
  const watchAttOpts = cleanNextHearing
    ? { asOfDateCst: effectiveAsOf, nextHearingDateCst: cleanNextHearing }
    : {};

  if (dec === "act") {
    const effSig = sig && sig !== "not_significant" ? sig : "high";
    // Intentionally omit temporary urgent-hearing options on `act` so an explicit Staff `Act`
    // confirmation on a `threat_stage === 0` parcel persists `attention_override: "act"` durably
    // rather than silently downgrading to `"watch"` once the upcoming hearing date passes.
    const naturalAtt = computeAttentionLevel({
      review_status: "assessed",
      significance_level: effSig,
      protection_level: prot,
      threat_stage: stage,
      advocacy_status: "active_advocacy",
      outcome: "",
      attention_override: "",
    });
    return {
      review_status: "assessed",
      significance_level: effSig,
      advocacy_status: "active_advocacy",
      outcome: "",
      attention_override: naturalAtt === "act" ? "" : "act",
      recommended_outcome: "",
      legacyTier: "1",
    };
  }
  if (dec === "watch") {
    const effSig = sig && sig !== "not_significant" ? sig : "moderate";
    // Include urgent-hearing context on `watch` so Staff's explicit `Watch` decision persists
    // `attention_override: "watch"` when an upcoming hearing within `hearingUrgentWindowDays`
    // (14 days) would otherwise elevate a `threat_stage === 0` parcel back to `"act"`.
    const naturalAtt = computeAttentionLevel(
      {
        review_status: "assessed",
        significance_level: effSig,
        protection_level: prot,
        threat_stage: stage,
        advocacy_status: "monitoring",
        outcome: "",
        attention_override: "",
      },
      watchAttOpts
    );
    return {
      review_status: "assessed",
      significance_level: effSig,
      advocacy_status: "monitoring",
      outcome: "",
      attention_override: naturalAtt === "watch" ? "" : "watch",
      recommended_outcome: "",
      legacyTier: "2",
    };
  }
  if (dec === "record") {
    return {
      review_status: "assessed",
      significance_level: sig || "not_significant",
      advocacy_status: "recording_only",
      outcome: "",
      attention_override: "",
      recommended_outcome: "",
      legacyTier: "3",
    };
  }
  if (dec === "closed_lost" || (dec === "closed" && isClosedOutcomeCompatibleWithDecision("closed_lost", rawClosedOut))) {
    const effLostOutcome = resolveDefaultClosedOutcome({
      decision: "closed_lost",
      existingOutcome: rawClosedOut,
      isWatchlist,
    });
    return {
      review_status: "assessed",
      significance_level: sig || "",
      advocacy_status: "closed",
      outcome: effLostOutcome,
      attention_override: "",
      recommended_outcome: "",
      legacyTier: "4",
    };
  }
  if (dec === "closed_not_relevant" || dec === "closed") {
    const effOut = resolveDefaultClosedOutcome({
      decision: dec,
      existingOutcome: rawClosedOut,
      isWatchlist,
    });
    const legacyTier = TIER3_CLOSED_OUTCOMES_SET.has(effOut) ? "3" : "4";
    return {
      review_status: "assessed",
      significance_level: sig || (effOut === "not_relevant" ? "not_significant" : ""),
      advocacy_status: "closed",
      outcome: effOut,
      attention_override: "",
      recommended_outcome: "",
      legacyTier,
    };
  }
  return {
    review_status: "not_reviewed",
    significance_level: sig,
    advocacy_status: "monitoring",
    outcome: "",
    attention_override: "",
    recommended_outcome: "",
    legacyTier: "",
  };
}

/**
 * Enforce Staff-only Watchlist dossier field preservation on Screener client sync payloads
 * so client-side serialization matches `Code.cjs` `STAFF_ONLY_WATCHLIST_DOSSIER_KEYS`.
 */
export function preserveStaffOnlyWatchlistFields(rawSerialized, prevCloudRow = null, role = "staff") {
  if (!rawSerialized || typeof rawSerialized !== "object" || role !== "screener") {
    return rawSerialized;
  }
  const out = { ...rawSerialized };
  const baseline = prevCloudRow && typeof prevCloudRow === "object" ? prevCloudRow : {};
  for (const staffKey of MONITORING_SCHEMA_CONTRACT.columnOwnership.staffOnlyWatchlistDossierKeys) {
    if (baseline[staffKey] !== undefined) {
      out[staffKey] = baseline[staffKey];
    } else {
      delete out[staffKey];
    }
  }
  return out;
}

/**
 * Normalize an ISO timestamp or date string into a `YYYY-MM-DD` calendar date in `America/Chicago`
 * so 14-day hearing windows and 180-day historical baseline checks evaluate identically on browsers
 * in any timezone and UTC GitHub Actions runners.
 */
export function toChicagoCalendarDate(rawTsOrDate) {
  const s = sanitizeMonitoringText(rawTsOrDate);
  if (!s) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const slashMatch = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slashMatch) {
    const mm = String(Number(slashMatch[1])).padStart(2, "0");
    const dd = String(Number(slashMatch[2])).padStart(2, "0");
    return `${slashMatch[3]}-${mm}-${dd}`;
  }
  const ms = Date.parse(s);
  if (!Number.isFinite(ms)) {
    const prefixMatch = s.match(/^(\d{4}-\d{2}-\d{2})/);
    return prefixMatch ? prefixMatch[1] : "";
  }
  const parts = CHICAGO_DATE_FMT.formatToParts(new Date(ms));
  const y = parts.find((p) => p.type === "year")?.value || "";
  const m = parts.find((p) => p.type === "month")?.value || "";
  const d = parts.find((p) => p.type === "day")?.value || "";
  return y && m && d ? `${y}-${m}-${d}` : "";
}

/**
 * Pure calendar-day delta (`endYmd - startYmd`) immune to DST hour shifts.
 */
export function calendarDaysBetween(startRaw, endRaw) {
  const startYmd = toChicagoCalendarDate(startRaw);
  const endYmd = toChicagoCalendarDate(endRaw);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startYmd) || !/^\d{4}-\d{2}-\d{2}$/.test(endYmd)) {
    return null;
  }
  const [sy, sm, sd] = startYmd.split("-").map(Number);
  const [ey, em, ed] = endYmd.split("-").map(Number);
  const startUtc = Date.UTC(sy, sm - 1, sd);
  const endUtc = Date.UTC(ey, em - 1, ed);
  return Math.round((endUtc - startUtc) / 86400000);
}

export function normalizeHcad13(rawVal) {
  const base = sanitizeMonitoringText(rawVal).split("#")[0].replace(/[\s-]+/g, "");
  if (!/^\d{10,13}$/.test(base)) return "";
  return base.padStart(13, "0");
}

export function parseDelimitedList(rawVal, { splitArrayElements = false } = {}) {
  if (Array.isArray(rawVal)) {
    const items = splitArrayElements
      ? rawVal.flatMap((v) => parseDelimitedList(v, { splitArrayElements: true }))
      : rawVal.map((v) => sanitizeMonitoringText(v));
    return Array.from(new Set(items.filter(Boolean)));
  }
  const s = sanitizeMonitoringText(rawVal);
  if (!s) return [];
  return Array.from(
    new Set(
      s
        .split(/[;|,]+/)
        .map((part) => part.trim())
        .filter(Boolean)
    )
  );
}

export function parseRelatedHcads(rawVal) {
  const out = [];
  const pushNormalized = (candidate) => {
    const norm = normalizeHcad13(candidate);
    if (norm && !out.includes(norm)) out.push(norm);
  };
  const visit = (val) => {
    if (Array.isArray(val) || val instanceof Set) {
      for (const item of val) visit(item);
      return;
    }
    const text = sanitizeMonitoringText(val);
    if (!text) return;
    for (const rawPart of text.split(/[;|,]+/)) {
      const part = rawPart.trim();
      if (!part) continue;
      // Accept a single space-grouped 10-13 digit HCAD directly (e.g. "011 111 111 1111")
      // while still splitting multi-HCAD whitespace lists or "#suffix <next>" strings.
      const hasHashSpace = /#.*\s/.test(part);
      const direct = hasHashSpace ? "" : normalizeHcad13(part);
      if (direct) {
        if (!out.includes(direct)) out.push(direct);
        continue;
      }
      const beforeLen = out.length;
      for (const tok of part.split(/\s+/)) {
        pushNormalized(tok);
      }
      if (hasHashSpace && out.length === beforeLen) {
        pushNormalized(part);
      }
    }
  };
  visit(rawVal);
  return out;
}

export function isCampusParcelId(rawVal) {
  return /^campus:/i.test(sanitizeMonitoringText(rawVal));
}

export function isUnparceledParcelId(rawVal) {
  return /^unparceled:/i.test(sanitizeMonitoringText(rawVal));
}

function slugifyToken(rawVal, fallback = "UNKNOWN") {
  const slug = sanitizeMonitoringText(rawVal)
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64);
  return slug || fallback;
}

/**
 * Mint a deterministic synthetic `parcel_id` for ETJ tracts, street dedications, or unplatted
 * reserves lacking an HCAD account so zero-HCAD Plat Reviews never collide or drop during migration.
 */
export function mintSyntheticUnparceledId({ appNo = "", address = "", name = "" } = {}) {
  const cleanApp = sanitizeMonitoringText(appNo);
  if (cleanApp) {
    return `UNPARCELED:APP_${slugifyToken(cleanApp)}`;
  }
  const cleanAddr = sanitizeMonitoringText(address);
  if (cleanAddr) {
    return `UNPARCELED:ADDR_${slugifyToken(cleanAddr)}`;
  }
  return `UNPARCELED:NAME_${slugifyToken(name, "ITEM")}`;
}

/**
 * Build a secondary lookup index mapping any member 13-digit `hcad_num` (and normalized perimeter
 * address) to its parent `CAMPUS:<slug>` or canonical `parcel_id` so multi-parcel church, school,
 * and commercial assemblage filings roll up onto one record instead of spawning orphan rows.
 */
export function canonicalizeCampusId(rawVal, fallback = "UNKNOWN") {
  const cleaned = sanitizeMonitoringText(rawVal).replace(/^campus:/i, "").trim();
  return `CAMPUS:${slugifyToken(cleaned, fallback)}`;
}

export function buildCampusParcelIndex(parcels = []) {
  const byParcelId = new Map();
  const byMemberHcad = new Map();
  const byNormalizedAddress = new Map();

  const normAddrKey = (addr) =>
    sanitizeMonitoringText(addr)
      .toUpperCase()
      .replace(/[.,#]/g, " ")
      .replace(/\s+/g, " ")
      .trim();

  const list = Array.isArray(parcels)
    ? parcels
    : parcels && typeof parcels === "object"
    ? Object.values(parcels)
    : [];

  // Index explicit CAMPUS:<slug> records first so multi-parcel assemblages win over single-member rows.
  const sorted = list.slice().sort((a, b) => {
    const aCampus =
      isCampusParcelId(a?.parcel_id) ||
      Boolean(sanitizeMonitoringText(a?.campus_group_id))
        ? 0
        : 1;
    const bCampus =
      isCampusParcelId(b?.parcel_id) ||
      Boolean(sanitizeMonitoringText(b?.campus_group_id))
        ? 0
        : 1;
    if (aCampus !== bCampus) return aCampus - bCampus;
    return String(a?.parcel_id || "").localeCompare(String(b?.parcel_id || ""));
  });

  for (const p of sorted) {
    if (!p || typeof p !== "object") continue;
    const rawPid = sanitizeMonitoringText(p.parcel_id);
    const rawCamp = sanitizeMonitoringText(p.campus_group_id);
    const pid = rawCamp
      ? canonicalizeCampusId(rawCamp)
      : isCampusParcelId(rawPid)
      ? canonicalizeCampusId(rawPid)
      : isUnparceledParcelId(rawPid)
      ? `UNPARCELED:${rawPid.slice(11).trim()}`
      : normalizeHcad13(rawPid || p.hcad_num) || rawPid;
    if (!pid) continue;
    byParcelId.set(pid, p);
    const hcads = parseRelatedHcads([
      p.hcad_num || "",
      ...(Array.isArray(p.related_hcads) ? p.related_hcads : parseDelimitedList(p.related_hcads)),
    ]);
    for (const hid of hcads) {
      if (!byMemberHcad.has(hid)) {
        byMemberHcad.set(hid, pid);
      }
    }
    const addrs = [
      p.primary_address || "",
      ...parseDelimitedList(p.perimeter_addresses),
    ];
    for (const rawA of addrs) {
      const ak = normAddrKey(rawA);
      if (ak && !byNormalizedAddress.has(ak)) {
        byNormalizedAddress.set(ak, pid);
      }
    }
  }

  return { byParcelId, byMemberHcad, byNormalizedAddress };
}

export function resolveCanonicalParcelId(
  { parcelId = "", campusGroupId = "", hcadIds = [], appNo = "", address = "", name = "" } = {},
  campusIndex = null
) {
  const explicitCampus = sanitizeMonitoringText(campusGroupId);
  if (explicitCampus) {
    return canonicalizeCampusId(explicitCampus);
  }
  const explicitPid = sanitizeMonitoringText(parcelId);
  if (isCampusParcelId(explicitPid)) {
    return canonicalizeCampusId(explicitPid);
  }
  if (isUnparceledParcelId(explicitPid)) {
    return `UNPARCELED:${explicitPid.slice(11).trim()}`;
  }
  const explicitHcad13 = explicitPid ? normalizeHcad13(explicitPid) : "";
  const normHcads = parseRelatedHcads(
    explicitPid
      ? [explicitHcad13 || explicitPid, ...(Array.isArray(hcadIds) ? hcadIds : [hcadIds])]
      : hcadIds
  );
  if (campusIndex && campusIndex.byMemberHcad) {
    if (explicitHcad13) {
      const explicitMapped = campusIndex.byMemberHcad.get(explicitHcad13);
      if (explicitMapped) return explicitMapped;
      // An uncached replacement 13-digit parcelId may still roll up into a CAMPUS:* assemblage
      // via a secondary member HCAD, but must never be hijacked by a stale single-parcel row.
      for (const hid of normHcads) {
        if (hid === explicitHcad13) continue;
        const mapped = campusIndex.byMemberHcad.get(hid);
        if (isCampusParcelId(mapped)) return mapped;
      }
    } else {
      for (const hid of normHcads) {
        const mapped = campusIndex.byMemberHcad.get(hid);
        if (mapped) return mapped;
      }
    }
  }
  if (normHcads.length > 0) {
    return normHcads[0];
  }
  if (campusIndex && campusIndex.byNormalizedAddress && address) {
    const ak = sanitizeMonitoringText(address)
      .toUpperCase()
      .replace(/[.,#]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const mappedByAddr = campusIndex.byNormalizedAddress.get(ak);
    if (mappedByAddr) return mappedByAddr;
  }
  return mintSyntheticUnparceledId({ appNo, address, name });
}

function lookupAreaRecord(areasById, areaId) {
  if (!areasById || !areaId) return null;
  if (areasById instanceof Map) return areasById.get(areaId) || null;
  if (Array.isArray(areasById)) {
    return areasById.find((a) => a && a.area_id === areaId) || null;
  }
  if (typeof areasById === "object") {
    return Object.prototype.hasOwnProperty.call(areasById, areaId)
      ? areasById[areaId] || null
      : null;
  }
  return null;
}

function normalizeAreaMatchKey(rawVal) {
  const cleaned = sanitizeMonitoringText(rawVal)
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  return cleaned
    .replace(/^(?:GREATER|THE)\s+/, "")
    .replace(/\s+AREA$/, "")
    .trim();
}

/**
 * Infer canonical `area_ids` from a parcel's Super Neighborhood or subdivision against
 * `MONITORING_SCHEMA_CONTRACT.priorityAreaSeeds` (including contract-declared `aliases`)
 * and hydrated `areasById` when no cloud `Parcels.area_ids` assignment has been stored yet.
 */
export function inferTrackedAreaIds({
  superNeighborhood = "",
  subdivisionName = "",
  areasById = null,
} = {}) {
  const keysByAreaId = new Map();
  const pushRec = (rec) => {
    if (!rec || typeof rec !== "object") return;
    const aid = sanitizeMonitoringText(rec.area_id || "");
    if (!aid) return;
    const labels = [rec.name, ...(Array.isArray(rec.aliases) ? rec.aliases : [])];
    let keySet = keysByAreaId.get(aid);
    for (const label of labels) {
      const key = normalizeAreaMatchKey(label || "");
      if (!key) continue;
      if (!keySet) {
        keySet = new Set();
        keysByAreaId.set(aid, keySet);
      }
      keySet.add(key);
    }
  };
  if (areasById instanceof Map) {
    for (const rec of areasById.values()) pushRec(rec);
  } else if (Array.isArray(areasById)) {
    for (const rec of areasById) pushRec(rec);
  } else if (areasById && typeof areasById === "object") {
    for (const rec of Object.values(areasById)) pushRec(rec);
  }
  for (const seed of MONITORING_SCHEMA_CONTRACT.priorityAreaSeeds || []) {
    pushRec(seed);
  }
  if (!keysByAreaId.size) return [];

  const candidateTokens = [
    ...parseDelimitedList(superNeighborhood, { splitArrayElements: true }),
    ...parseDelimitedList(subdivisionName, { splitArrayElements: true }),
  ];
  const candidateKeys = new Set(candidateTokens.map(normalizeAreaMatchKey).filter(Boolean));
  if (!candidateKeys.size) return [];

  const matched = [];
  for (const [areaId, keySet] of keysByAreaId.entries()) {
    for (const ck of candidateKeys) {
      if (keySet.has(ck)) {
        matched.push(areaId);
        break;
      }
    }
  }
  return matched;
}

export const CLEARED_AREA_IDS_SENTINEL = "none";

export function isExplicitClearedAreaIds(areaIdsRaw = "") {
  const tokens = parseDelimitedList(areaIdsRaw);
  return tokens.length === 1 && tokens[0].toLowerCase() === CLEARED_AREA_IDS_SENTINEL;
}

function filterActiveAreaIds(areaIdsRaw = "") {
  return parseDelimitedList(areaIdsRaw).filter(
    (aid) => aid.toLowerCase() !== CLEARED_AREA_IDS_SENTINEL
  );
}

/**
 * Aggregate multi-area rules across `parcel.area_ids`: highest `priority_status` rank
 * (`priority > candidate > standard`) and the most inclusive (`Math.max`) `age_rule_cutoff_year`.
 * Explicit `CLEARED_AREA_IDS_SENTINEL` (`"none"`) tokens are treated as empty (outside tracked areas).
 */
export function resolveEffectiveAreaContext(
  areaIdsRaw,
  areasById = null,
  defaultCutoffYear = MONITORING_SCHEMA_CONTRACT.defaultAgeCutoffYear
) {
  const areaIds = filterActiveAreaIds(areaIdsRaw);
  const ranks = MONITORING_SCHEMA_CONTRACT.enums.priorityStatusRanks;
  let bestStatus = "outside";
  let bestRank = 0;
  let maxCutoff = Number(defaultCutoffYear) || MONITORING_SCHEMA_CONTRACT.defaultAgeCutoffYear;
  const matchedAreas = [];

  for (const aid of areaIds) {
    const rec = lookupAreaRecord(areasById, aid);
    if (!rec) {
      // Infer priority/candidate prefix if area metadata map was not yet hydrated
      if (aid.startsWith("area:priority:") && bestRank < ranks.priority) {
        bestStatus = "priority";
        bestRank = ranks.priority;
      } else if (aid.startsWith("area:candidate:") && bestRank < ranks.candidate) {
        bestStatus = "candidate";
        bestRank = ranks.candidate;
      } else if (bestRank < ranks.standard) {
        bestStatus = "standard";
        bestRank = ranks.standard;
      }
      continue;
    }
    matchedAreas.push(rec);
    const st = String(rec.priority_status || "standard").trim().toLowerCase();
    const r = ranks[st] || ranks.standard;
    if (r > bestRank) {
      bestRank = r;
      bestStatus = st;
    }
    const cutoff = Number(rec.age_rule_cutoff_year) || 0;
    const devEnd = Number(rec.dev_period_end) || 0;
    const effAreaCutoff = Math.max(cutoff, devEnd);
    if (effAreaCutoff > maxCutoff) {
      maxCutoff = effAreaCutoff;
    }
  }

  return {
    areaIds,
    matchedAreas,
    inTrackedArea: bestRank > 0,
    priorityStatus: bestStatus,
    ageRuleCutoffYear: maxCutoff,
  };
}

export const DESIGNATION_PATTERNS = Object.freeze({
  protectedLandmark: /\bprotected\s+landmark\b|\bplm\b/,
  cityLandmark: /\bcity\s+landmark\b/,
  cityHistoricDistrictExplicit: /\bcity\s+historic\s+district\b|\bcoh\s+historic\s+district\b/,
  historicDistrictGeneric: /\bhistoric\s+district\b/,
  potentialDistrict: /\bpotential\b/,
  nrhpGeneric: /\bnational\s+register\b|\bnrhp\b/,
  rthl: /\brecorded\s+texas\s+historic\s+landmark\b|\brthl\b/,
  sal: /\bstate\s+antiquities\b|\bsal\b/,
});

export const PROTECTION_LEVEL_RANKS = Object.freeze({
  none: 0,
  limited: 1,
  binding: 2,
});

/**
 * Evaluate binding City of Houston Historic District patterns per delimited segment to prevent
 * cross-segment bleed (e.g. NRHP or potential districts combined with binding districts).
 * Keep in parity with `is_binding_historic_district_text` (parcel_monitoring_model.py) and
 * `isBindingHistoricDistrictTextServer_` (apps_script/Code.cjs).
 */
export function isBindingHistoricDistrictText(rawText = "") {
  const segments = parseDelimitedList(rawText).map((seg) => seg.toLowerCase());
  return segments.some((seg) => {
    if (DESIGNATION_PATTERNS.potentialDistrict.test(seg)) return false;
    return (
      DESIGNATION_PATTERNS.cityHistoricDistrictExplicit.test(seg) ||
      (DESIGNATION_PATTERNS.historicDistrictGeneric.test(seg) &&
        !DESIGNATION_PATTERNS.nrhpGeneric.test(seg))
    );
  });
}

/**
 * Classify municipal/statutory protection under COH Code of Ordinances Ch. 33:
 * - "binding": Protected Landmarks (PLM) and City of Houston Historic Districts require binding
 *   HAHC Certificate of Appropriateness review without a 90-day demolition waiver.
 * - "limited": Regular City Landmarks (90-day waiver), National Register (NRHP), RTHL, and SAL.
 * - "none": Unprotected parcels (including honorary Good Brick or archival 1915 Red Book sites).
 */
export function classifyProtectionLevel(
  designationSummary = "",
  {
    inHistoricDistrict = false,
    isProtectedLandmark = false,
    isCityLandmark = false,
    isNrhp = false,
  } = {}
) {
  const s = sanitizeMonitoringText(designationSummary).toLowerCase();
  if (
    isProtectedLandmark ||
    DESIGNATION_PATTERNS.protectedLandmark.test(s) ||
    inHistoricDistrict ||
    isBindingHistoricDistrictText(s)
  ) {
    return "binding";
  }
  if (
    isCityLandmark ||
    isNrhp ||
    DESIGNATION_PATTERNS.cityLandmark.test(s) ||
    DESIGNATION_PATTERNS.nrhpGeneric.test(s) ||
    DESIGNATION_PATTERNS.rthl.test(s) ||
    DESIGNATION_PATTERNS.sal.test(s)
  ) {
    return "limited";
  }
  return "none";
}

export function computeContributingStatus(parcel = {}, areaContext = null) {
  const ov = sanitizeMonitoringText(parcel.contributing_override).toLowerCase();
  if (ov && VALID_CONTRIBUTING_SET.has(ov)) {
    return ov;
  }
  const outcome = sanitizeMonitoringText(parcel.outcome).toLowerCase();
  if (outcome === "lost" || outcome === "lost_before_review" || outcome === "not_relevant") {
    return "non_contributing";
  }
  const ctx =
    areaContext ||
    resolveEffectiveAreaContext(parcel.area_ids, null, MONITORING_SCHEMA_CONTRACT.defaultAgeCutoffYear);
  const desig = sanitizeMonitoringText(parcel.designation_summary).toLowerCase();
  const inDistrict = DESIGNATION_PATTERNS.historicDistrictGeneric.test(desig);
  if (!ctx.inTrackedArea && !inDistrict) {
    return "outside_area";
  }
  const yr = Number(parcel.year_built) || 0;
  if (
    yr >= MONITORING_SCHEMA_CONTRACT.minStandingYear &&
    yr <= ctx.ageRuleCutoffYear
  ) {
    return "contributing";
  }
  return "non_contributing";
}

export function normalizePartyComparisonKey(rawName) {
  const cleaned = sanitizeMonitoringText(rawName)
    .toUpperCase()
    .replace(/[.,'"()/-]+/g, " ")
    .replace(CORP_NOISE_TOKENS_RE, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned;
}

/**
 * Detect non-obvious early warning signals from cross-source party and land-use mismatches:
 * 1. `owner_applicant_mismatch`: Replat/TDLR/TABC filing names an applicant/tenant/developer
 *    distinct from HCAD `owner_of_record`, signaling a pending sale or ground lease before deed recording.
 * 2. `commercial_on_residential`: Commercial filings (TABC, TDLR commercial/new construction,
 *    unrestricted reserve replat) targeting an HCAD single-family/residential (`A*`/`B*`) parcel.
 */
export function detectParcelSignalFlags({
  ownerOfRecord = "",
  partyNames = [],
  landUseClass = "",
  eventKinds = [],
} = {}) {
  const flags = [];
  const ownerKey = normalizePartyComparisonKey(ownerOfRecord);
  const ownerTokens = new Set(ownerKey.split(" ").filter((t) => t.length >= 3));
  const parties = parseDelimitedList(partyNames);

  if (ownerTokens.size > 0 && parties.length > 0) {
    let hasDisjointNamedParty = false;
    for (const p of parties) {
      const pk = normalizePartyComparisonKey(p);
      if (!pk || pk.length < 3) continue;
      // Ignore surveying/platting consultants when checking buyer/tenant mismatch if marked as surveyor
      if (/\b(?:SURVEY|SURVEYING|ENGINEERING|ENGINEERS|PLATTING)\b/.test(p.toUpperCase())) {
        continue;
      }
      const pTokens = pk.split(" ").filter((t) => t.length >= 3);
      if (pTokens.length === 0) continue;
      const sharesToken = pTokens.some((tok) => ownerTokens.has(tok));
      if (!sharesToken) {
        hasDisjointNamedParty = true;
        break;
      }
    }
    if (hasDisjointNamedParty) {
      flags.push("owner_applicant_mismatch");
    }
  }

  const luUpper = sanitizeMonitoringText(landUseClass).toUpperCase();
  const isResidentialClass =
    /^(?:A\d|B\d|RESIDENTIAL|SINGLE[-\s]*FAMILY)/.test(luUpper);
  if (isResidentialClass) {
    const kindsJoined = parseDelimitedList(eventKinds).join(" ").toLowerCase();
    if (
      /\b(?:tabc|liquor|tdlr|commercial|unrestricted_reserve|change_of_use|comptroller|tceq)\b/.test(
        kindsJoined
      )
    ) {
      flags.push("commercial_on_residential");
    }
  }

  return flags;
}

/**
 * Return true when an agency record predates parcel onboarding (`filingDate < parcelAddedAt`)
 * or exceeds the 180-day baseline cutoff in `America/Chicago` calendar days so historical
 * filings populate parcel timelines without firing false net-new critical alerts.
 */
export function evaluateHistoricalBaselineEvent({
  filingDate = "",
  parcelAddedAt = "",
  asOfDateCst = "",
  maxAgeDays = MONITORING_SCHEMA_CONTRACT.historicalBaselineMaxAgeDays,
} = {}) {
  const filingYmd = toChicagoCalendarDate(filingDate);
  if (!filingYmd) return false;
  const addedYmd = toChicagoCalendarDate(parcelAddedAt);
  if (addedYmd && filingYmd < addedYmd) {
    return true;
  }
  const refYmd = toChicagoCalendarDate(asOfDateCst);
  if (refYmd) {
    const ageDays = calendarDaysBetween(filingYmd, refYmd);
    if (ageDays !== null && ageDays > maxAgeDays) {
      return true;
    }
  }
  return false;
}

export function mapAgencyOrPermitToThreatStage({
  sourceAgency = "",
  eventKind = "",
  summaryText = "",
  adverse = true,
} = {}) {
  if (adverse === false) return 0;
  const agencyKey = sanitizeMonitoringText(sourceAgency).toLowerCase();
  const kindLower = sanitizeMonitoringText(eventKind).toLowerCase();
  const textLower = `${kindLower} ${sanitizeMonitoringText(summaryText).toLowerCase()}`;

  if (
    /\b(?:building\s+demolition|type\s+sd\b|dangerous\s+building\s+demolition|type\s+4d\b|active\s+teardown|demolished\s+on\s+site|stage\s*5)\b/.test(
      textLower
    )
  ) {
    return 5;
  }
  if (
    /\b(?:sewer\s+disconnect|12\/4p|asbestos|dshs|dangerous\s+building|dondb|311\s+dangerous|stage\s*4)\b/.test(
      textLower
    )
  ) {
    return 4;
  }
  if (
    /\b(?:replat|plat|variance|dpv|tabc|liquor|tdlr|tabs|plan\s+review|ilms|abandonment|tceq|comptroller|stage\s*3)\b/.test(
      textLower
    )
  ) {
    return 3;
  }
  if (/\b(?:deed|ownership\s+change|recent\s+sale|new\s+llc|sos|stage\s*2)\b/.test(textLower)) {
    return 2;
  }
  if (/\b(?:for\s+sale|loopnet|listing|broker\s+sign|surplus|escrow|stage\s*1)\b/.test(textLower)) {
    return 1;
  }
  const mapped = MONITORING_SCHEMA_CONTRACT.agencyThreatStageMap[agencyKey];
  return Number.isInteger(mapped) ? mapped : 0;
}

export function computeThreatStageFromEvents(events = [], parcel = {}) {
  const adv = sanitizeMonitoringText(parcel.advocacy_status).toLowerCase();
  const out = sanitizeMonitoringText(parcel.outcome).toLowerCase();
  if (adv === "closed" || TERMINAL_OUTCOMES_SET.has(out)) {
    return 6;
  }
  let maxStage = 0;
  for (const ev of Array.isArray(events) ? events : []) {
    if (!ev || typeof ev !== "object") continue;
    if (ev.is_historical_baseline === true || ev.is_historical_baseline === "true") {
      continue;
    }
    const st = Number(ev.threat_stage) || 0;
    if (st >= 1 && st <= 5 && st > maxStage) {
      maxStage = st;
    }
  }
  return maxStage;
}

export function advanceSweepThreatStage(parcel = {}, candidateStage = 0) {
  const p = parcel && typeof parcel === "object" ? parcel : {};
  const adv = sanitizeMonitoringText(p.advocacy_status).toLowerCase();
  const out = sanitizeMonitoringText(p.outcome).toLowerCase();
  const cand = Math.trunc(Number(candidateStage) || 0);
  if (adv === "closed" || TERMINAL_OUTCOMES_SET.has(out) || cand === 6) {
    return 6;
  }
  const prev = Math.trunc(Number(p.threat_stage) || 0);
  const activePrev = prev >= 1 && prev <= 5 ? prev : 0;
  const activeCand = cand >= 1 && cand <= 5 ? cand : 0;
  return Math.max(activePrev, activeCand);
}

function evaluateAttention(
  parcel = {},
  { asOfDateCst = "", nextHearingDateCst = "", areasById = null } = {}
) {
  const override = sanitizeMonitoringText(parcel.attention_override).toLowerCase();
  if (override && VALID_ATTENTION_SET.has(override)) {
    return { level: override, explanation: `${override.toUpperCase()} (Staff override)` };
  }

  const advocacyStatus = sanitizeMonitoringText(parcel.advocacy_status).toLowerCase();
  const outcome = sanitizeMonitoringText(parcel.outcome).toLowerCase();

  if (advocacyStatus === "closed" || TERMINAL_OUTCOMES_SET.has(outcome)) {
    return {
      level: "record",
      explanation: `Record: Case closed${outcome ? ` (${outcome.replace(/_/g, " ")})` : ""}`,
    };
  }
  if (advocacyStatus === "recording_only") {
    return { level: "record", explanation: "Record: Placed in Recording Only mode" };
  }

  const rawStage = Number(parcel.threat_stage);
  const stage = Number.isFinite(rawStage) ? Math.max(0, Math.min(6, Math.trunc(rawStage))) : 0;
  const hasActiveStage = stage >= 1 && stage <= 5;
  const activeStage = hasActiveStage ? stage : 0;
  const stageLabel = MONITORING_SCHEMA_CONTRACT.enums.threatStages[String(stage)] || "None";

  let hasUrgentHearing = false;
  if (stage !== 6 && asOfDateCst && nextHearingDateCst) {
    const deltaDays = calendarDaysBetween(asOfDateCst, nextHearingDateCst);
    if (
      deltaDays !== null &&
      deltaDays >= 0 &&
      deltaDays <= MONITORING_SCHEMA_CONTRACT.hearingUrgentWindowDays
    ) {
      hasUrgentHearing = true;
    }
  }
  const hasActiveThreat = hasActiveStage || hasUrgentHearing;

  const sigConfirmed = sanitizeMonitoringText(parcel.significance_level).toLowerCase();
  const sigRecommended = sanitizeMonitoringText(parcel.recommended_significance).toLowerCase();
  const revStatus = sanitizeMonitoringText(parcel.review_status).toLowerCase();
  const effSig =
    sigConfirmed ||
    sigRecommended ||
    (revStatus === "needs_research" ? "needs_research" : "");
  const effSigLabel = effSig.replace(/_/g, " ");

  const protection =
    sanitizeMonitoringText(parcel.protection_level).toLowerCase() ||
    classifyProtectionLevel(parcel.designation_summary || "");

  if (effSig === "high" || effSig === "moderate" || effSig === "needs_research") {
    if (hasActiveThreat) {
      if (protection === "binding" && activeStage <= 3) {
        return {
          level: "watch",
          explanation:
            activeStage >= 1
              ? `Watch: Binding HAHC review moderates Stage ${activeStage} (${stageLabel})`
              : `Watch: Binding HAHC review moderates upcoming hearing (${nextHearingDateCst})`,
        };
      }
      return {
        level: "act",
        explanation:
          activeStage === 0 && hasUrgentHearing
            ? `Act: ${effSigLabel} significance + upcoming hearing (${nextHearingDateCst})`
            : `Act: ${effSigLabel} significance + Stage ${activeStage} (${stageLabel})`,
      };
    }
    return {
      level: "watch",
      explanation: `Watch: ${effSigLabel} significance with no active threat filing yet`,
    };
  }

  const areaCtx = resolveEffectiveAreaContext(parcel.area_ids, areasById);
  const contributing =
    sanitizeMonitoringText(parcel.contributing_status).toLowerCase() ||
    computeContributingStatus(parcel, areaCtx);

  if (protection === "binding" && contributing === "contributing" && hasActiveThreat) {
    const bindingScopeLabel = isBindingHistoricDistrictText(parcel.designation_summary || "")
      ? "in binding COH Historic District"
      : "with binding Ch. 33 protection";
    if (activeStage >= 4) {
      return {
        level: "act",
        explanation: `Act: Contributing parcel ${bindingScopeLabel} facing Stage ${activeStage} (${stageLabel})`,
      };
    }
    return {
      level: "watch",
      explanation:
        activeStage >= 1
          ? `Watch: Contributing parcel ${bindingScopeLabel} facing Stage ${activeStage} (${stageLabel})`
          : `Watch: Contributing parcel ${bindingScopeLabel} with upcoming hearing (${nextHearingDateCst})`,
    };
  }

  if (
    areaCtx.priorityStatus === "priority" &&
    contributing === "contributing" &&
    activeStage >= 3 &&
    activeStage <= 5
  ) {
    return {
      level: "watch",
      explanation: `Watch: Contributing parcel in Priority Area facing Stage ${activeStage} (${stageLabel})`,
    };
  }

  return {
    level: "record",
    explanation: "Record: Logged for citywide survey and neighborhood metrics",
  };
}

/**
 * Deterministic Attention Level (`"act"` | `"watch"` | `"record"`) implementing Section 2.B:
 * - Stage `6` (`Outcome`) is strictly non-active (`1 <= threat_stage <= 5` bounds active threats).
 * - Binding COH Ch. 33 HAHC review (`protection_level === "binding"`) downgrades Stage `1..3`
 *   threats on rated parcels one notch from `"act"` to `"watch"`, while Stage `4..5` emergency
 *   bypasses stay `"act"`.
 * - Unreviewed contributing parcels inside binding COH Historic Districts facing an active threat
 *   escalate to `"act"` at Stage `4..5` and `"watch"` at Stage `0..3` (evaluated before Priority
 *   Area rules so overlapping Priority Area + Historic District Stage `4..5` threats stay `"act"`).
 * - Priority-area contributing buildings facing Stage `3..5` replats/splits elevate to `"watch"`
 *   unless closed or explicitly placed in `"recording_only"`.
 */
export function computeAttentionLevel(parcel = {}, opts = {}) {
  return evaluateAttention(parcel, opts).level;
}

export function explainAttentionLevel(parcel = {}, opts = {}) {
  return evaluateAttention(parcel, opts).explanation;
}

/**
 * Migrate a legacy `Tier 1..4` Plat Review or Watchlist dossier into normalized parcel fields,
 * separating historic demolitions (`lost` / `lost_before_review`) from non-historic `not_relevant`.
 */
export function migrateLegacyTierToParcelFields(
  legacy = {},
  {
    isWatchlist = false,
    atlasKnownHigh = false,
    areaContext = null,
    defaultThreatStage = 0,
  } = {}
) {
  const tier = sanitizeMonitoringText(legacy.tier || "");
  const trackerStatus = sanitizeMonitoringText(legacy.trackerStatus || "");
  const notesText = [
    legacy.why || "",
    legacy.notes || "",
    legacy.removalReason || "",
    legacy.followup || "",
  ]
    .map(sanitizeMonitoringText)
    .join(" ")
    .toLowerCase();
  const yr = Number(legacy.yearBuilt ?? legacy.year_built ?? legacy.oldestYearBuilt ?? 0) || 0;
  const isTombstone =
    legacy.removedFromWatchlist === true ||
    trackerStatus === "Removed from Watchlist" ||
    trackerStatus === "Removed (Tier 3)" ||
    trackerStatus === "Removed (Tier 4)";

  let reviewStatus = "not_reviewed";
  let significanceLevel = "";
  let advocacyStatus = "monitoring";
  let outcome = "";
  let threatStage = Number(legacy.threatStage ?? defaultThreatStage) || 0;

  const needsResearchCue = /\b(?:needs\s+research|check\s+architect|story\s+check|verify\s+history|possible\s+landmark)\b/.test(
    notesText
  );
  const demolishedCue =
    Boolean(legacy.graduateToLost) ||
    trackerStatus === "Lost" ||
    /\b(?:demolished|already\s+gone|torn\s+down|razed|cleared\s+lot)\b/.test(notesText);
  const vacantNonHistoricCue =
    /\b(?:vacant\s+lot|never\s+historic|parking\s+lot|post[-\s]*1976|new\s+construction\s+only|irrelevant|mismatched)\b/.test(
      notesText
    );

  if (atlasKnownHigh) {
    reviewStatus = "assessed";
    significanceLevel = "high";
  }

  if (isTombstone) {
    advocacyStatus = "closed";
    const effCutoff =
      areaContext?.ageRuleCutoffYear || MONITORING_SCHEMA_CONTRACT.defaultAgeCutoffYear;
    outcome =
      demolishedCue && yr >= MONITORING_SCHEMA_CONTRACT.minStandingYear && yr <= effCutoff
        ? "lost"
        : "not_relevant";
    threatStage = 6;
  } else if (trackerStatus === "Lost" || legacy.graduateToLost === true) {
    reviewStatus = reviewStatus === "not_reviewed" ? "assessed" : reviewStatus;
    if (!significanceLevel && (tier === "1" || tier === "2")) {
      significanceLevel = tier === "1" ? "high" : "moderate";
    }
    advocacyStatus = "closed";
    outcome = isWatchlist ? "lost" : "lost_before_review";
    threatStage = 6;
  } else if (trackerStatus === "Saved") {
    reviewStatus = "assessed";
    significanceLevel = significanceLevel || (tier === "2" ? "moderate" : "high");
    advocacyStatus = "closed";
    outcome = "saved";
    threatStage = 6;
  } else if (tier === "1") {
    reviewStatus = needsResearchCue && !atlasKnownHigh ? "needs_research" : "assessed";
    significanceLevel = significanceLevel || "high";
    advocacyStatus =
      trackerStatus === "Monitoring" || trackerStatus === "For Sale"
        ? "monitoring"
        : "active_advocacy";
    if (threatStage === 0) threatStage = isWatchlist ? 3 : 3;
  } else if (tier === "2") {
    reviewStatus = needsResearchCue && !atlasKnownHigh ? "needs_research" : "assessed";
    significanceLevel = significanceLevel || "moderate";
    advocacyStatus = "monitoring";
    if (threatStage === 0 && !isWatchlist) threatStage = 3;
  } else if (tier === "3" || trackerStatus === "Archived (Tier 3)") {
    reviewStatus = "assessed";
    significanceLevel = significanceLevel || "not_significant";
    advocacyStatus = trackerStatus === "Archived (Tier 3)" ? "closed" : "recording_only";
    if (trackerStatus === "Archived (Tier 3)") {
      outcome = "no_longer_threatened";
      threatStage = 6;
    }
  } else if (tier === "4" || trackerStatus === "Archived (Tier 4)") {
    reviewStatus = "assessed";
    significanceLevel = significanceLevel || "not_significant";
    advocacyStatus = "closed";
    if (
      demolishedCue &&
      !vacantNonHistoricCue &&
      yr >= MONITORING_SCHEMA_CONTRACT.minStandingYear &&
      yr <= (areaContext?.ageRuleCutoffYear || MONITORING_SCHEMA_CONTRACT.defaultAgeCutoffYear)
    ) {
      outcome = isWatchlist ? "lost" : "lost_before_review";
    } else {
      outcome = "not_relevant";
    }
    threatStage = 6;
  } else if (trackerStatus === "For Sale" && threatStage === 0) {
    threatStage = 1;
  }

  const protectionLevel = classifyProtectionLevel(legacy.designation || "");
  const partialParcel = {
    year_built: yr || "",
    designation_summary: sanitizeMonitoringText(legacy.designation || ""),
    area_ids: areaContext?.areaIds || [],
    review_status: reviewStatus,
    recommended_significance: "",
    significance_level: significanceLevel,
    protection_level: protectionLevel,
    threat_stage: threatStage,
    advocacy_status: advocacyStatus,
    outcome,
    attention_override: "",
  };
  const contributingStatus = computeContributingStatus(partialParcel, areaContext);
  partialParcel.contributing_status = contributingStatus;
  const attentionLevel = computeAttentionLevel(partialParcel);

  return {
    review_status: reviewStatus,
    recommended_significance: "",
    significance_level: significanceLevel,
    contributing_status: contributingStatus,
    protection_level: protectionLevel,
    threat_stage: threatStage,
    advocacy_status: advocacyStatus,
    outcome,
    attention_level: attentionLevel,
  };
}

/**
 * Compute a read-only legacy `Tier 1..4` string (`""` if unreviewed) from normalized parcel fields
 * so `.docx`/`.csv` exports, legacy `t1..t4` URL parameters, and transition views stay 100% compatible.
 */
export function deriveLegacyTierFromParcel(parcel = {}) {
  if (!parcel || typeof parcel !== "object") return "";
  const outcome = sanitizeMonitoringText(parcel.outcome).toLowerCase();
  const adv = sanitizeMonitoringText(parcel.advocacy_status).toLowerCase();
  const rev = sanitizeMonitoringText(parcel.review_status).toLowerCase();
  const confSig = sanitizeMonitoringText(parcel.significance_level).toLowerCase();
  const recSig = sanitizeMonitoringText(parcel.recommended_significance).toLowerCase();
  const recOutcome = sanitizeMonitoringText(parcel.recommended_outcome).toLowerCase();
  const attOv = sanitizeMonitoringText(parcel.attention_override).toLowerCase();
  const sig = confSig || recSig;
  const att =
    sanitizeMonitoringText(parcel.attention_level).toLowerCase() ||
    computeAttentionLevel(parcel);

  if (
    outcome === "not_relevant" ||
    outcome === "lost" ||
    outcome === "lost_before_review" ||
    (adv === "closed" && !TIER3_CLOSED_OUTCOMES_SET.has(outcome))
  ) {
    return "4";
  }
  if (adv === "recording_only") {
    return "3";
  }
  // Never coerce any unconfirmed Screener recommendation (outcome or significance) into confirmed Tier 1-4
  // when Preservation Staff has not confirmed yet.
  const isUnconfirmedScreenerOnly =
    !confSig &&
    !outcome &&
    !attOv &&
    adv !== "active_advocacy" &&
    Boolean(recOutcome || recSig);
  if (isUnconfirmedScreenerOnly) {
    return "";
  }
  if (att === "act") {
    return sig === "moderate" && adv !== "active_advocacy" ? "2" : "1";
  }
  if (att === "watch") {
    return "2";
  }
  if (rev === "assessed" || TIER3_CLOSED_OUTCOMES_SET.has(outcome)) {
    return "3";
  }
  return "";
}

/**
 * Compact a `Decisions.history_json` array FIFO so serialized cell text stays strictly below
 * Google Sheets' safe `48,000`-character cell ceiling while preserving valid JSON and latest entries.
 */
export function compactHistoryJsonFifo(
  entries = [],
  maxChars = MONITORING_SCHEMA_CONTRACT.safeSheetCellCharLimit
) {
  const list = Array.isArray(entries)
    ? entries.map((e) => sanitizePayloadDashes(e)).filter((e) => e && typeof e === "object")
    : [];
  let kept = list.slice();
  let truncatedCount = 0;

  const encode = (items, dropped) =>
    JSON.stringify(
      dropped > 0 ? { truncatedCount: dropped, entries: items } : { entries: items }
    );

  let serialized = encode(kept, truncatedCount);
  while (serialized.length > maxChars && kept.length > 1) {
    kept.shift();
    truncatedCount += 1;
    serialized = encode(kept, truncatedCount);
  }
  if (serialized.length > maxChars && kept.length === 1) {
    const last = { ...kept[0] };
    if (typeof last.note === "string") {
      last.note = last.note.slice(0, Math.max(120, maxChars - 512));
    }
    kept = [last];
    serialized = encode(kept, truncatedCount);
  }
  return serialized;
}

/**
 * Compact a `Watchlist_Dossiers.dossier_json` payload FIFO below Google Sheets' safe `48,000`-char
 * cell limit while guaranteeing 100% valid JSON (never slicing raw JSON text mid-token).
 */
export function compactWatchlistDossierJson(
  dossierObj = {},
  maxChars = MONITORING_SCHEMA_CONTRACT.safeSheetCellCharLimit
) {
  const clean =
    dossierObj && typeof dossierObj === "object" && !Array.isArray(dossierObj)
      ? sanitizePayloadDashes(JSON.parse(JSON.stringify(dossierObj)))
      : {};
  let serialized = JSON.stringify(clean);
  if (serialized.length <= maxChars) return serialized;

  if (clean.photoDataUrl) {
    clean.photoDataUrl = "";
    clean.photoDataUrlOmittedInCompactCell = true;
    serialized = JSON.stringify(clean);
    if (serialized.length <= maxChars) return serialized;
  }

  if (Array.isArray(clean.findingsLog) && clean.findingsLog.length > 0) {
    clean.findingsLog = [];
    serialized = JSON.stringify(clean);
    if (serialized.length <= maxChars) return serialized;
  }

  let droppedChecks = Number(clean.truncatedCheckCount) || 0;
  while (serialized.length > maxChars && Array.isArray(clean.checklist)) {
    let targetRow = null;
    let maxLen = 1;
    for (const row of clean.checklist) {
      if (row && Array.isArray(row.checks) && row.checks.length > maxLen) {
        maxLen = row.checks.length;
        targetRow = row;
      }
    }
    if (!targetRow) break;
    targetRow.checks.shift();
    droppedChecks += 1;
    clean.truncatedCheckCount = droppedChecks;
    serialized = JSON.stringify(clean);
  }

  if (serialized.length > maxChars) {
    const textKeys = ["notes", "buildingHistory", "phPastActions"];
    for (const tk of textKeys) {
      if (serialized.length <= maxChars) break;
      if (typeof clean[tk] === "string" && clean[tk].length > 200) {
        const excess = serialized.length - maxChars + 256;
        clean[tk] = clean[tk].slice(0, Math.max(200, clean[tk].length - excess));
        serialized = JSON.stringify(clean);
      }
    }
  }
  return serialized;
}

function sanitizePayloadDashes(val) {
  if (typeof val === "string") return sanitizeMonitoringText(val);
  if (Array.isArray(val)) return val.map(sanitizePayloadDashes);
  if (val && typeof val === "object") {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = sanitizePayloadDashes(v);
    }
    return out;
  }
  return val;
}

export function normalizeParcelRecord(raw = {}, { asOfDateCst = "", areasById = null } = {}) {
  const cleanHcad = normalizeHcad13(raw.hcad_num || raw.hcad || "");
  const relatedHcads = parseRelatedHcads([
    cleanHcad,
    ...(Array.isArray(raw.related_hcads) ? raw.related_hcads : parseDelimitedList(raw.related_hcads)),
  ]);
  const parcelId = resolveCanonicalParcelId({
    parcelId: raw.parcel_id,
    campusGroupId: raw.campus_group_id,
    hcadIds: relatedHcads,
    appNo: raw.latest_app_no || raw.app_no || "",
    address: raw.primary_address || raw.address || "",
    name: raw.building_name || "",
  });
  const isClearedAreas = isExplicitClearedAreaIds(raw.area_ids);
  const activeAreaIds = filterActiveAreaIds(raw.area_ids);
  const areaCtx = resolveEffectiveAreaContext(activeAreaIds, areasById);

  const reviewStatusRaw = sanitizeMonitoringText(raw.review_status).toLowerCase();
  const reviewStatus = VALID_REVIEW_STATUS_SET.has(reviewStatusRaw)
    ? reviewStatusRaw
    : "not_reviewed";

  const recSigRaw = sanitizeMonitoringText(raw.recommended_significance).toLowerCase();
  const recSig = VALID_SIGNIFICANCE_SET.has(recSigRaw) ? recSigRaw : "";

  const confSigRaw = sanitizeMonitoringText(raw.significance_level).toLowerCase();
  const confSig = VALID_SIGNIFICANCE_SET.has(confSigRaw) ? confSigRaw : "";

  const bases = parseDelimitedList(raw.significance_basis)
    .map((b) => b.toLowerCase())
    .filter((b) => VALID_BASIS_SET.has(b));

  const contribOvRaw = sanitizeMonitoringText(raw.contributing_override).toLowerCase();
  const contribOv = VALID_CONTRIBUTING_SET.has(contribOvRaw) ? contribOvRaw : "";

  const integrityRaw = sanitizeMonitoringText(raw.integrity).toLowerCase();
  const integrity = VALID_INTEGRITY_SET.has(integrityRaw) ? integrityRaw : "";

  const desigSummary = sanitizeMonitoringText(raw.designation_summary || "");
  const protRaw = sanitizeMonitoringText(raw.protection_level).toLowerCase();
  const protectionLevel =
    protRaw && VALID_PROTECTION_SET.has(protRaw)
      ? protRaw
      : classifyProtectionLevel(desigSummary);

  const advRaw = sanitizeMonitoringText(raw.advocacy_status).toLowerCase();
  const advocacyStatus = VALID_ADVOCACY_SET.has(advRaw) ? advRaw : "monitoring";

  const outRaw = sanitizeMonitoringText(raw.outcome).toLowerCase();
  const outcome = VALID_OUTCOME_SET.has(outRaw) ? outRaw : "";

  const attOvRaw = sanitizeMonitoringText(raw.attention_override).toLowerCase();
  const attentionOverride = VALID_ATTENTION_SET.has(attOvRaw) ? attOvRaw : "";

  let threatStage = Math.max(0, Math.min(6, Math.trunc(Number(raw.threat_stage) || 0)));
  if (advocacyStatus === "closed" || TERMINAL_OUTCOMES_SET.has(outcome)) {
    threatStage = 6;
  } else if (threatStage === 6) {
    threatStage = 0;
  }

  // Tri-state year_built contract: standing year (1836..2035), explicit 0 (human-cleared /
  // demolished lot suppressing HCAD fallback), or "" (unset). hcad_year_built stays two-state.
  const isExplicitClearedYear = isExplicitClearedYearBuilt(raw.year_built);
  const yrNum = parseStandingYear(raw.year_built);
  const hcadYrNum = parseStandingYear(raw.hcad_year_built);

  const recOutRaw = sanitizeMonitoringText(raw.recommended_outcome).toLowerCase();
  const recOutcome = VALID_RECOMMENDED_OUTCOME_SET.has(recOutRaw) ? recOutRaw : "";
  const noHistoricImpact = parseMonitoringBool(raw.no_historic_impact);
  const threatCats = noHistoricImpact ? [] : normalizeThreatCategoryKeys(raw.threat_categories);
  const buildingSummary = sanitizeMonitoringText(raw.building_summary || "").slice(
    0,
    BUILDING_SUMMARY_MAX_CHARS
  );
  const designationNote = sanitizeMonitoringText(raw.designation_note || "").slice(
    0,
    DESIGNATION_NOTE_MAX_CHARS
  );
  const waitingStateJson = normalizeWaitingStateJson(raw.waiting_state_json);

  const normalized = {
    parcel_id: parcelId,
    hcad_num: cleanHcad || relatedHcads[0] || "",
    campus_group_id: parcelId.startsWith("CAMPUS:")
      ? parcelId
      : sanitizeMonitoringText(raw.campus_group_id || ""),
    related_hcads: relatedHcads.join("; "),
    primary_address: sanitizeMonitoringText(raw.primary_address || raw.address || ""),
    perimeter_addresses: parseDelimitedList(raw.perimeter_addresses).join("; "),
    building_name: sanitizeMonitoringText(raw.building_name || ""),
    year_built: yrNum || (isExplicitClearedYear ? CLEARED_YEAR_BUILT_SENTINEL : ""),
    hcad_year_built: hcadYrNum || "",
    subdivision_name: sanitizeMonitoringText(raw.subdivision_name || ""),
    area_ids: activeAreaIds.length > 0 ? activeAreaIds.join("; ") : isClearedAreas ? CLEARED_AREA_IDS_SENTINEL : "",
    owner_of_record: sanitizeMonitoringText(raw.owner_of_record || ""),
    land_use_class: sanitizeMonitoringText(raw.land_use_class || ""),
    review_status: reviewStatus,
    recommended_significance: recSig,
    significance_level: confSig,
    significance_basis: bases.join("; "),
    contributing_status: "",
    contributing_override: contribOv,
    integrity,
    protection_level: protectionLevel,
    designation_summary: desigSummary,
    threat_stage: threatStage,
    signal_flags: parseDelimitedList(raw.signal_flags).join("; "),
    advocacy_status: advocacyStatus,
    outcome,
    attention_level: "",
    attention_override: attentionOverride,
    watch_property_id: sanitizeMonitoringText(raw.watch_property_id || ""),
    added_at: sanitizeMonitoringText(raw.added_at || ""),
    updated_by: sanitizeMonitoringText(raw.updated_by || ""),
    updated_at: sanitizeMonitoringText(raw.updated_at || ""),
    recommended_outcome: recOutcome,
    threat_categories: threatCats.join("; "),
    no_historic_impact: noHistoricImpact,
    building_summary: buildingSummary,
    designation_note: designationNote,
    waiting_state_json: waitingStateJson,
  };

  normalized.contributing_status = computeContributingStatus(normalized, areaCtx);
  normalized.attention_level = computeAttentionLevel(normalized, {
    asOfDateCst,
    nextHearingDateCst: raw.next_hearing_date_cst || "",
    areasById,
  });

  return normalized;
}

/**
 * Resolve merged `area_ids` across existing parcel state, incoming patch, and Priority Area
 * neighborhood/subdivision inference in one pure helper:
 * - Pipeline sweeps (`preserveExistingOverPatch: true`) keep existing curated `area_ids`
 *   (including explicit `CLEARED_AREA_IDS_SENTINEL = "none"`) first and ignore `replaceAreaIds`.
 * - Staff/Screener upserts (`preserveExistingOverPatch: false`) prefer a non-empty incoming
 *   `patchAreaIds`, falling back to `existingAreaIds` (preserving `"none"` so subsequent unrelated
 *   saves never resurrect exited Priority Areas from `subdivision_name`).
 * - Explicit replacement (`replaceAreaIds === true` with `!preserveExistingOverPatch`) suppresses
 *   both `existingAreaIds` and `existingSubdivisionName`, recomputing strictly from `patchAreaIds`,
 *   `superNeighborhood`, and `patchSubdivisionName`, and returning `CLEARED_AREA_IDS_SENTINEL`
 *   (`"none"`) when no tracked area matches so future saves and daily sweeps keep the exit durable.
 */
export function resolveMergedAreaIds({
  existingAreaIds = "",
  patchAreaIds = "",
  superNeighborhood = "",
  existingSubdivisionName = "",
  patchSubdivisionName = "",
  areasById = null,
  preserveExistingOverPatch = false,
  replaceAreaIds = false,
} = {}) {
  const effectiveReplace = Boolean(!preserveExistingOverPatch && replaceAreaIds === true);
  const existingIsCleared = !effectiveReplace && isExplicitClearedAreaIds(existingAreaIds);
  const patchIsCleared = isExplicitClearedAreaIds(patchAreaIds);
  const cleanExisting =
    effectiveReplace || existingIsCleared ? "" : filterActiveAreaIds(existingAreaIds).join("; ");
  const cleanPatch = patchIsCleared ? "" : filterActiveAreaIds(patchAreaIds).join("; ");
  if (preserveExistingOverPatch) {
    if (existingIsCleared) return CLEARED_AREA_IDS_SENTINEL;
    if (cleanExisting) return cleanExisting;
    if (patchIsCleared) return CLEARED_AREA_IDS_SENTINEL;
    if (cleanPatch) return cleanPatch;
  } else {
    if (cleanPatch) return cleanPatch;
    if (patchIsCleared) return CLEARED_AREA_IDS_SENTINEL;
    if (cleanExisting) return cleanExisting;
    if (existingIsCleared) return CLEARED_AREA_IDS_SENTINEL;
  }
  const cleanPatchSub = sanitizeMonitoringText(patchSubdivisionName || "");
  const cleanExistingSub = effectiveReplace
    ? ""
    : sanitizeMonitoringText(existingSubdivisionName || "");
  const effectiveSub = cleanPatchSub || cleanExistingSub;
  const inferred = inferTrackedAreaIds({
    superNeighborhood,
    subdivisionName: effectiveSub,
    areasById,
  });
  if (inferred.length > 0) return inferred.join("; ");
  return effectiveReplace ? CLEARED_AREA_IDS_SENTINEL : "";
}

/**
 * Column-partitioned row merger preventing concurrent daily sweeps (`actorRole === "pipeline"`)
 * or `Screener` recommendations from clobbering `Staff`-confirmed parcel judgments.
 *
 * For human merges (`actorRole` in `["screener", "staff"]`), passing
 * `patch.replace_area_ids === true` invokes replacement semantics in `resolveMergedAreaIds`:
 * both `existingParcel.area_ids` and `existingParcel.subdivision_name` are suppressed so exiting
 * a Priority Area clears stale tracked areas and recomputes cleanly from the incoming patch alone.
 * Pipeline sweeps always ignore `replace_area_ids`.
 */
function validateParcelDecisionRbac(role, patch) {
  for (const staffCol of STAFF_ONLY_DECISION_COLS) {
    if (patch[staffCol] !== undefined && role !== "staff") {
      return {
        ok: false,
        conflict: false,
        forbiddenField: staffCol,
        error: `Role '${role}' cannot modify staff-only field '${staffCol}'.`,
      };
    }
  }
  if (role === "screener") {
    for (const metaCol of STAFF_ONLY_PARCEL_META_COLS) {
      if (patch[metaCol] !== undefined) {
        return {
          ok: false,
          conflict: false,
          forbiddenField: metaCol,
          error: `Role '${role}' cannot modify staff-only parcel field '${metaCol}'.`,
        };
      }
    }
    for (const pk of Object.keys(patch)) {
      if (patch[pk] === undefined) continue;
      if (
        !SCREENER_DECISION_COLS.has(pk) &&
        !SCREENER_WRITABLE_PARCEL_META_COLS.has(pk) &&
        !SCREENER_ALLOWED_ROUTING_PATCH_KEYS.has(pk)
      ) {
        return {
          ok: false,
          conflict: false,
          forbiddenField: pk,
          error: `Role '${role}' is not allowed to write field '${pk}'.`,
        };
      }
    }
  }
  if (patch.recommended_outcome !== undefined) {
    const rawRecOut = sanitizeMonitoringText(patch.recommended_outcome).toLowerCase();
    if (!VALID_RECOMMENDED_OUTCOME_SET.has(rawRecOut)) {
      return {
        ok: false,
        conflict: false,
        error: `Invalid recommended_outcome: '${patch.recommended_outcome}'.`,
      };
    }
  }
  return null;
}

function validateScreenerCampusGuard(role, existingParcel, existingDecision, patch) {
  if (role !== "screener") return null;
  const curCanonPid = existingParcel
    ? resolveCanonicalParcelId({
        parcelId: existingParcel.parcel_id || "",
        campusGroupId: existingParcel.campus_group_id || "",
        hcadIds: [existingParcel.hcad_num || ""],
      })
    : "";
  const curDecPid = existingDecision?.parcel_id
    ? resolveCanonicalParcelId({ parcelId: existingDecision.parcel_id })
    : "";
  const patchSpecifiesId = Boolean(patch.parcel_id || patch.campus_group_id);
  const targetPid = resolveCanonicalParcelId({
    parcelId: patch.parcel_id || existingParcel?.parcel_id || "",
    campusGroupId:
      patch.campus_group_id || (patchSpecifiesId ? "" : existingParcel?.campus_group_id || ""),
    hcadIds: [patch.hcad_num || existingParcel?.hcad_num || ""],
  });
  const explicitReplacePid = patch.replace_parcel_id
    ? resolveCanonicalParcelId({ parcelId: patch.replace_parcel_id })
    : "";
  const touchesCampus =
    isCampusParcelId(targetPid) ||
    isCampusParcelId(explicitReplacePid) ||
    isCampusParcelId(curCanonPid) ||
    isCampusParcelId(curDecPid);
  if (
    touchesCampus &&
    (!existingParcel ||
      curCanonPid !== targetPid ||
      (explicitReplacePid && explicitReplacePid !== targetPid) ||
      (curDecPid && curDecPid !== targetPid))
  ) {
    return {
      ok: false,
      conflict: false,
      forbiddenField: "campus_group_id",
      error: "Screener role cannot create, dismantle, or re-key CAMPUS parcel assemblages.",
    };
  }
  return null;
}

export function mergeParcelAndDecisionConcurrent({
  existingParcel = null,
  existingDecision = null,
  patch = {},
  actorRole = "screener",
  actorLabel = "Preservation Staff",
  expectedUpdatedAt = "",
  nowIso = "",
  asOfDateCst = "",
  areasById = null,
} = {}) {
  const role = sanitizeMonitoringText(actorRole).toLowerCase();
  if (!["pipeline", "screener", "staff"].includes(role)) {
    return { ok: false, error: `Unauthorized actorRole: ${actorRole}`, conflict: false };
  }

  const ts = sanitizeMonitoringText(nowIso) || new Date().toISOString();
  const baseParcel = existingParcel ? { ...existingParcel } : {};
  const baseDecision = existingDecision ? { ...existingDecision } : {};

  if (
    expectedUpdatedAt &&
    baseDecision.decided_at &&
    sanitizeMonitoringText(expectedUpdatedAt) !== sanitizeMonitoringText(baseDecision.decided_at) &&
    role !== "pipeline"
  ) {
    return {
      ok: false,
      conflict: true,
      error: "Parcel decision was updated in another session; reload or merge latest changes.",
      currentParcel: normalizeParcelRecord(baseParcel, { asOfDateCst, areasById }),
      currentDecision: baseDecision,
    };
  }

  if (role === "pipeline") {
    const mergedRaw = { ...baseParcel };
    if (!existingParcel) {
      for (const [k, v] of Object.entries(patch)) {
        if (v !== undefined) mergedRaw[k] = v;
      }
      mergedRaw.added_at = mergedRaw.added_at || ts;
    } else {
      for (const col of PIPELINE_MACHINE_PARCEL_COLS) {
        if (patch[col] !== undefined) {
          mergedRaw[col] = patch[col];
        }
      }
    }
    mergedRaw.area_ids = resolveMergedAreaIds({
      existingAreaIds: baseParcel.area_ids || "",
      patchAreaIds: patch.area_ids || "",
      superNeighborhood: patch.super_neighborhood || patch.neighborhood || "",
      existingSubdivisionName: baseParcel.subdivision_name || "",
      patchSubdivisionName: patch.subdivision_name || "",
      areasById,
      preserveExistingOverPatch: Boolean(existingParcel),
    });
    mergedRaw.updated_at = ts;
    const nextParcel = normalizeParcelRecord(mergedRaw, {
      asOfDateCst: asOfDateCst || toChicagoCalendarDate(ts),
      areasById,
    });
    return {
      ok: true,
      conflict: false,
      parcel: nextParcel,
      decision: existingDecision ? { ...baseDecision } : null,
    };
  }

  // Human ("screener" or "staff") decision merge
  const rbacErr = validateParcelDecisionRbac(role, patch);
  if (rbacErr) return rbacErr;
  const campusErr = validateScreenerCampusGuard(role, existingParcel, existingDecision, patch);
  if (campusErr) return campusErr;

  const staffPatch = role === "staff" ? patch : null;
  const patchSpecifiesId = Boolean(patch.parcel_id || patch.campus_group_id);
  const nextParcelId = resolveCanonicalParcelId({
    parcelId: patch.parcel_id || baseParcel.parcel_id || baseDecision.parcel_id || "",
    campusGroupId:
      patch.campus_group_id || (patchSpecifiesId ? "" : baseParcel.campus_group_id || ""),
    hcadIds: [patch.hcad_num || baseDecision.hcad_num || baseParcel.hcad_num || ""],
    appNo: patch.latest_app_no || baseDecision.latest_app_no || "",
    address: patch.primary_address || baseParcel.primary_address || "",
  });

  const nextNoHistoricImpact = pickMergedBoolValue(
    patch,
    baseDecision,
    baseParcel,
    "no_historic_impact",
    false
  );
  const nextThreatCategories = nextNoHistoricImpact
    ? ""
    : normalizeThreatCategoryKeys(
        pickMergedDecisionValue(patch, baseDecision, baseParcel, "threat_categories", "")
      ).join("; ");
  const nextBuildingSummary = sanitizeMonitoringText(
    pickMergedDecisionValue(patch, baseDecision, baseParcel, "building_summary", "")
  ).slice(0, BUILDING_SUMMARY_MAX_CHARS);
  const nextDesignationNote = sanitizeMonitoringText(
    pickMergedDecisionValue(staffPatch, baseDecision, baseParcel, "designation_note", "")
  ).slice(0, DESIGNATION_NOTE_MAX_CHARS);
  const nextWaitingStateJson = normalizeWaitingStateJson(
    pickMergedDecisionValue(patch, baseDecision, baseParcel, "waiting_state_json", "")
  );
  const nextRecOutcome = sanitizeMonitoringText(
    pickMergedDecisionValue(patch, baseDecision, baseParcel, "recommended_outcome", "")
  ).toLowerCase();

  const nextDecision = {
    decision_id: nextParcelId ? `DEC:${nextParcelId}` : baseDecision.decision_id || "",
    parcel_id: nextParcelId,
    hcad_num: normalizeHcad13(
      pickMergedDecisionValue(patch, baseDecision, baseParcel, "hcad_num", "")
    ),
    latest_app_no: sanitizeMonitoringText(
      pickMergedDecisionValue(patch, baseDecision, null, "latest_app_no", "")
    ),
    latest_cycle_key: sanitizeMonitoringText(
      pickMergedDecisionValue(patch, baseDecision, null, "latest_cycle_key", "")
    ),
    actor_role: role,
    review_status: sanitizeMonitoringText(
      pickMergedDecisionValue(patch, baseDecision, baseParcel, "review_status", "not_reviewed")
    ),
    recommended_significance: sanitizeMonitoringText(
      pickMergedDecisionValue(patch, baseDecision, baseParcel, "recommended_significance", "")
    ),
    significance_level: sanitizeMonitoringText(
      pickMergedDecisionValue(staffPatch, baseDecision, baseParcel, "significance_level", "")
    ),
    significance_basis:
      patch.significance_basis !== undefined && patch.significance_basis !== null
        ? parseDelimitedList(patch.significance_basis).join("; ")
        : sanitizeMonitoringText(
            pickMergedDecisionValue(null, baseDecision, baseParcel, "significance_basis", "")
          ),
    contributing_override: sanitizeMonitoringText(
      pickMergedDecisionValue(staffPatch, baseDecision, baseParcel, "contributing_override", "")
    ),
    integrity: sanitizeMonitoringText(
      pickMergedDecisionValue(patch, baseDecision, baseParcel, "integrity", "")
    ),
    standing_status: sanitizeMonitoringText(
      pickMergedDecisionValue(patch, baseDecision, null, "standing_status", "")
    ),
    advocacy_status: sanitizeMonitoringText(
      pickMergedDecisionValue(staffPatch, baseDecision, baseParcel, "advocacy_status", "monitoring")
    ),
    outcome: sanitizeMonitoringText(
      pickMergedDecisionValue(staffPatch, baseDecision, baseParcel, "outcome", "")
    ),
    attention_override: sanitizeMonitoringText(
      pickMergedDecisionValue(staffPatch, baseDecision, baseParcel, "attention_override", "")
    ),
    screening_notes: sanitizeMonitoringText(
      pickMergedDecisionValue(patch, baseDecision, null, "screening_notes", "")
    ),
    story_check_json:
      typeof patch.story_check_json === "object" && patch.story_check_json !== null
        ? JSON.stringify(sanitizePayloadDashes(patch.story_check_json))
        : sanitizeMonitoringText(
            pickMergedDecisionValue(patch, baseDecision, null, "story_check_json", "")
          ),
    atlas_writeback_summary: sanitizeMonitoringText(
      pickMergedDecisionValue(staffPatch, baseDecision, null, "atlas_writeback_summary", "")
    ),
    decided_by: sanitizeMonitoringText(actorLabel || "Preservation Staff"),
    decided_at: ts,
    history_json: "",
    recommended_outcome: VALID_RECOMMENDED_OUTCOME_SET.has(nextRecOutcome) ? nextRecOutcome : "",
    threat_categories: nextThreatCategories,
    no_historic_impact: nextNoHistoricImpact,
    building_summary: nextBuildingSummary,
    designation_note: nextDesignationNote,
    waiting_state_json: nextWaitingStateJson,
  };

  let priorHistory = [];
  if (baseDecision.history_json) {
    try {
      const parsedHist = JSON.parse(baseDecision.history_json);
      if (Array.isArray(parsedHist)) priorHistory = parsedHist;
      else if (Array.isArray(parsedHist?.entries)) priorHistory = parsedHist.entries;
    } catch (_e) {
      priorHistory = [];
    }
  }
  priorHistory.push({
    at: ts,
    role,
    by: nextDecision.decided_by,
    review_status: nextDecision.review_status,
    recommended_significance: nextDecision.recommended_significance,
    recommended_outcome: nextDecision.recommended_outcome,
    significance_level: nextDecision.significance_level,
    advocacy_status: nextDecision.advocacy_status,
    outcome: nextDecision.outcome,
    note: nextDecision.screening_notes.slice(0, 280),
  });
  nextDecision.history_json = compactHistoryJsonFifo(priorHistory);

  const mergedParcelRaw = {
    ...baseParcel,
    ...Object.fromEntries(
      Object.entries(patch).filter(
        ([k, v]) =>
          v !== undefined &&
          !STAFF_ONLY_DECISION_COLS.has(k) &&
          !SCREENER_DECISION_COLS.has(k) &&
          (role === "staff" ||
            SCREENER_WRITABLE_PARCEL_META_COLS.has(k) ||
            SCREENER_ALLOWED_ROUTING_PATCH_KEYS.has(k)) &&
          k !== "area_ids" &&
          k !== "replace_area_ids"
      )
    ),
    parcel_id: nextDecision.parcel_id || baseParcel.parcel_id || patch.parcel_id || "",
    hcad_num: nextDecision.hcad_num || baseParcel.hcad_num || "",
    ...(!existingParcel && patch.threat_stage === undefined && nextDecision.latest_app_no
      ? { threat_stage: 3 }
      : {}),
    area_ids: resolveMergedAreaIds({
      existingAreaIds: baseParcel.area_ids || "",
      patchAreaIds: patch.area_ids || "",
      superNeighborhood: patch.super_neighborhood || patch.neighborhood || "",
      existingSubdivisionName: baseParcel.subdivision_name || "",
      patchSubdivisionName: patch.subdivision_name || "",
      areasById,
      preserveExistingOverPatch: false,
      replaceAreaIds: patch.replace_area_ids === true,
    }),
    review_status: nextDecision.review_status,
    recommended_significance: nextDecision.recommended_significance,
    recommended_outcome: nextDecision.recommended_outcome,
    significance_level: nextDecision.significance_level,
    significance_basis: nextDecision.significance_basis,
    contributing_override: nextDecision.contributing_override,
    integrity: nextDecision.integrity,
    advocacy_status: nextDecision.advocacy_status,
    outcome: nextDecision.outcome,
    attention_override: nextDecision.attention_override,
    threat_categories: nextDecision.threat_categories,
    no_historic_impact: nextDecision.no_historic_impact,
    building_summary: nextDecision.building_summary,
    designation_note: nextDecision.designation_note,
    waiting_state_json: nextDecision.waiting_state_json,
    added_at: baseParcel.added_at || ts,
    updated_by: nextDecision.decided_by,
    updated_at: ts,
  };

  const nextParcel = normalizeParcelRecord(mergedParcelRaw, {
    asOfDateCst: asOfDateCst || toChicagoCalendarDate(ts),
    areasById,
  });
  nextDecision.parcel_id = nextParcel.parcel_id;
  nextDecision.decision_id = `DEC:${nextParcel.parcel_id}`;

  return {
    ok: true,
    conflict: false,
    parcel: nextParcel,
    decision: nextDecision,
  };
}
