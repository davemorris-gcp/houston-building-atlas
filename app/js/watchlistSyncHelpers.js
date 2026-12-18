/**
 * Pure, zero-DOM helper functions for the 15-Point Property Watchlist, Portal Copy Pills,
 * Dangerous Buildings (DONDB*.csv) Countywide Cross-Checker, Link Sanitization, and
 * Ownership-Partitioned 3-Way Watchlist State Reconciliation.
 *
 * Composes directly with:
 *   - ./clerkSearchHelpers.js for Harris County Clerk Legal Description & Grantee/Grantor tokens
 *   - ./platMonitorHelpers.js for HCAD account normalization, Threat Categories, and human-dossier guards
 */

import {
  parseClerkLegalTokens,
  formatClerkPartyTokens,
  cleanClerkSubdivisionDesc,
} from "./clerkSearchHelpers.js?v=20261218a";
import {
  THREAT_CATEGORIES,
  parseHcadAccountList,
  hasHumanDossierContributions,
  getCanonicalPlatAppIds,
  buildPlatMatchDescriptor,
  arePlatItemsCrossCycleMatch,
  classifyPlatItem,
  detectMaterialPlatChanges,
  stripCorporateSuffixCommas,
  cleanEntityListString,
  canonicalPropertyAddressKey,
} from "./platMonitorHelpers.js?v=20261218a";
import {
  canonicalizeCampusId,
  computeAttentionLevel,
  computeContributingStatus,
  deriveLegacyTierFromParcel,
  isBindingHistoricDistrictText,
  isCampusParcelId,
  migrateLegacyTierToParcelFields,
  parseDelimitedList,
  parseRelatedHcads,
  resolveCanonicalParcelId,
  resolveMergedAreaIds,
  sanitizeMonitoringText,
} from "./parcelMonitoringModel.js?v=20261218a";
import {
  EXPLICIT_NONE_DESIGNATION,
  extractSpecificHistoricDistrictName,
  hasBindingDistrictDesignation,
  isPlaceholderDesignation,
  isUncheckedDesignation,
  normalizeHumanWatchlistDesignationInput,
  resolveEffectiveDesignationAndProtection,
} from "./parcelDesignationPolicy.js?v=20261218a";
import {
  applyReviewYearTransition,
  applyWatchPropertyYearTransition,
  extractStandingYear,
  isWatchPropertyYearCleared,
  normalizeNonZeroYearText,
  resolveSyncYearTransitionArgs,
} from "./yearBuiltStateHelpers.js?v=20261218a";
import {
  hasOverlappingHcads,
  isIsoTimestampStrictlyNewer,
  mutateReviewFieldTag,
  resolveWatchlistSpatialAreaInputs,
  unwrapCuratedOverridesMap,
} from "./parcelIdentityPolicy.js?v=20261218a";

export {
  stripCorporateSuffixCommas,
  cleanEntityListString,
  canonicalPropertyAddressKey,
};

export const TRACKER_STATUSES = [
  "Active / High Priority",
  "Dormant / Medium Priority",
  "For Sale",
  "Monitoring",
  "Saved",
  "Lost",
  "Archived (Tier 3)",
  "Archived (Tier 4)",
];

export const ARCHIVED_TRACKER_STATUSES = [
  "Archived (Tier 3)",
  "Archived (Tier 4)",
];

export const REMOVED_TIER3_TOMBSTONE = "Removed (Tier 3)";
export const REMOVED_TIER4_TOMBSTONE = "Removed (Tier 4)";
export const REMOVED_WATCHLIST_TOMBSTONE = "Removed from Watchlist";
export const WATCHLIST_TOMBSTONE_STATUSES = [
  REMOVED_TIER3_TOMBSTONE,
  REMOVED_TIER4_TOMBSTONE,
  REMOVED_WATCHLIST_TOMBSTONE,
];

export const GOOGLE_SHEETS_SAFE_CELL_CHAR_LIMIT = 48000;

/**
 * Serialize a Watchlist sync object to a JSON string for the Google Sheets `source_citation`
 * cell, stripping `photoDataUrl` if the serialized payload exceeds the 48,000-character
 * cell safety limit.
 */
export function stringifyWatchPropertyForSheetCell(
  serialized,
  maxChars = GOOGLE_SHEETS_SAFE_CELL_CHAR_LIMIT
) {
  if (!serialized || typeof serialized !== "object") return "";
  const json = JSON.stringify(serialized);
  if (json.length <= maxChars || !serialized.photoDataUrl) return json;
  return JSON.stringify({ ...serialized, photoDataUrl: "" });
}

/**
 * Return true when a Watchlist property or trackerStatus string represents an archived dossier
 * (`"Archived (Tier 3)"` or `"Archived (Tier 4)"`).
 */
export function isArchivedWatchlistStatus(propOrStatus) {
  if (!propOrStatus) return false;
  const st =
    typeof propOrStatus === "string"
      ? propOrStatus.trim()
      : String(propOrStatus.trackerStatus || "").trim();
  return ARCHIVED_TRACKER_STATUSES.includes(st);
}

function isInactiveOrBlankWatchlistStatus(status) {
  const cur = String(status || "").trim();
  return (
    !cur ||
    isArchivedWatchlistStatus(cur) ||
    isRemovedWatchlistTombstone(cur) ||
    cur === "Lost" ||
    cur === "Saved"
  );
}

/**
 * Resolve the next Watchlist trackerStatus when a dossier's tier or terminal outcome changes.
 * Handles closed_lost ("Lost"), closed saved ("Saved"), Tier 4 archiving, Tier 3 demotion/un-archiving,
 * and Tier 1/2 reactivation from Archived, removal tombstones, Lost, Saved, or blank statuses without
 * clobbering active custom statuses.
 */
export function resolveNextWatchlistTrackerStatus({
  currentStatus = "",
  nextTier = "",
  outcome = "",
} = {}) {
  const cur = String(currentStatus || "").trim();
  const tier = String(nextTier || "").trim();
  const out = String(outcome || "").trim().toLowerCase();
  if (out === "lost" || out === "lost_before_review") {
    return "Lost";
  }
  if (out === "saved") {
    return "Saved";
  }
  if (tier === "4") {
    return "Archived (Tier 4)";
  }
  const isInactiveOrBlank = isInactiveOrBlankWatchlistStatus(cur);
  if (tier === "3") {
    if (isInactiveOrBlank || cur === "Active / High Priority") {
      return "Monitoring";
    }
    return cur;
  }
  if (tier === "1" || tier === "2") {
    if (isInactiveOrBlank) {
      return tier === "1" ? "Active / High Priority" : "Monitoring";
    }
    return cur;
  }
  return cur;
}

/**
 * Cohesive Watchlist lifecycle transition computing coupled `trackerStatus`, `archivedAt`,
 * and `removedFromWatchlist` fields together so archive, unarchive, and reactivation paths
 * stay synchronized across Watchlist tier changes and Screener recommendation confirmations.
 */
export function resolveWatchlistLifecycleTransition({
  currentStatus = "",
  currentArchivedAt = "",
  currentRemovedFromWatchlist = false,
  nextTier = "",
  outcome = "",
  nowIso = "",
} = {}) {
  const cur = String(currentStatus || "").trim();
  const prevArchivedAt = String(currentArchivedAt || "").trim();
  const ts = String(nowIso || "").trim() || new Date().toISOString();
  const wasArchived = isArchivedWatchlistStatus(cur);
  const trackerStatus = resolveNextWatchlistTrackerStatus({
    currentStatus: cur,
    nextTier,
    outcome,
  });
  const isNowArchived = isArchivedWatchlistStatus(trackerStatus);
  const isStillTombstone =
    isRemovedWatchlistTombstone(trackerStatus) ||
    (!trackerStatus && Boolean(currentRemovedFromWatchlist));
  const archivedAt = isNowArchived
    ? wasArchived && prevArchivedAt
      ? prevArchivedAt
      : ts
    : isStillTombstone
    ? prevArchivedAt
    : "";
  const removedFromWatchlist = isStillTombstone ? Boolean(currentRemovedFromWatchlist) : false;
  return {
    trackerStatus,
    archivedAt,
    removedFromWatchlist,
  };
}

/**
 * Resolve bidirectional Watchlist tier/status form coupling (`changedField: "tier" | "status"`).
 * Given `{ changedField, tier, status, existingOutcome, graduateToLost }`, returns `{ tier, status }`
 * restricting Tier 4 outcome carryover strictly to `lost`/`lost_before_review`, keeping explicit
 * Tier 3 statuses unaffected by stale outcomes, and promoting Tier 3/4 to Tier 1 on `Active / High Priority`.
 */
export function resolveWatchlistEditFormCoupling({
  changedField = "tier",
  tier = "",
  status = "",
  existingOutcome = "",
  graduateToLost = false,
} = {}) {
  const cleanTier = String(tier || "").trim();
  const cleanStatus = String(status || "").trim();
  const exOut = String(existingOutcome || "").trim().toLowerCase();

  if (changedField === "status") {
    if (cleanStatus === "Archived (Tier 4)" || cleanStatus === "Lost") {
      return { tier: "4", status: cleanStatus };
    }
    if (cleanStatus === "Archived (Tier 3)" || cleanStatus === "Saved") {
      return { tier: "3", status: cleanStatus };
    }
    if (cleanStatus === "Active / High Priority" && (cleanTier === "3" || cleanTier === "4")) {
      return { tier: "1", status: cleanStatus };
    }
    if (cleanTier === "4") {
      return { tier: "2", status: cleanStatus };
    }
    return { tier: cleanTier, status: cleanStatus };
  }

  let outcome = "";
  if (cleanTier === "4") {
    if (
      cleanStatus === "Lost" ||
      Boolean(graduateToLost) ||
      exOut === "lost" ||
      exOut === "lost_before_review"
    ) {
      outcome = exOut === "lost_before_review" ? "lost_before_review" : "lost";
    }
  } else if (cleanTier === "3" && cleanStatus === "Saved") {
    outcome = "saved";
  }

  const nextStatus =
    resolveNextWatchlistTrackerStatus({
      currentStatus: cleanStatus,
      nextTier: cleanTier,
      outcome,
    }) || cleanStatus;
  return { tier: cleanTier, status: nextStatus };
}

/**
 * Reconcile Watchlist Edit Form Save fields (`tier`, `trackerStatus`, `tierConfirmed`, `archivedAt`,
 * `removedFromWatchlist`) consistently with `resolveWatchlistLifecycleTransition`, preserving
 * explicit `Lost` on Tier 4, `Saved` / `Archived (Tier 3)` on Tier 3, and cleanly un-archiving
 * inactive statuses when promoted to Tier 1/2/3.
 */
export function resolveWatchlistEditFormSaveLifecycle({
  chosenTier = "",
  chosenStatus = "",
  previousTier = "",
  previousStatus = "",
  previousArchivedAt = "",
  previousRemovedFromWatchlist = false,
  existingOutcome = "",
  nowIso = "",
} = {}) {
  const tier = String(chosenTier || "").trim();
  const status = String(chosenStatus || "").trim();
  const prevTier = String(previousTier || "").trim();
  const prevStatus = String(previousStatus || "").trim();
  const exOut = String(existingOutcome || "").trim().toLowerCase();
  const ts = String(nowIso || "").trim() || new Date().toISOString();
  const prevWasArchived = isArchivedWatchlistStatus(prevStatus);
  const prevArchivedTs = prevWasArchived ? String(previousArchivedAt || "").trim() : "";

  if (tier === "3" && status === "Archived (Tier 3)") {
    return {
      tier,
      trackerStatus: "Archived (Tier 3)",
      tierConfirmed: false,
      archivedAt: prevArchivedTs || ts,
      removedFromWatchlist: false,
    };
  }

  let formOutcome = "";
  if (tier === "4" && status === "Lost") {
    formOutcome = exOut === "lost_before_review" ? "lost_before_review" : "lost";
  } else if (status === "Saved" && (tier === "3" || (tier === prevTier && status === prevStatus))) {
    // Preserve explicit Saved status on Tier 3 or on metadata-only saves where tier & status did not change.
    formOutcome = "saved";
  }

  const lifecycle = resolveWatchlistLifecycleTransition({
    currentStatus: status,
    currentArchivedAt: prevArchivedTs,
    currentRemovedFromWatchlist: previousRemovedFromWatchlist,
    nextTier: tier,
    outcome: formOutcome,
    nowIso: ts,
  });
  const tierConfirmed =
    tier === "1" ||
    tier === "2" ||
    (tier === "3" && !isArchivedWatchlistStatus(lifecycle.trackerStatus));
  return {
    tier,
    trackerStatus: lifecycle.trackerStatus,
    tierConfirmed,
    archivedAt: lifecycle.archivedAt,
    removedFromWatchlist: lifecycle.removedFromWatchlist,
  };
}

/**
 * Return true when a Watchlist property object represents a soft-delete removal tombstone (F2-02, DF-2).
 */
export function isRemovedWatchlistTombstone(prop) {
  if (!prop) return false;
  if (typeof prop === "string") return WATCHLIST_TOMBSTONE_STATUSES.includes(prop.trim());
  if (typeof prop !== "object") return false;
  if (prop.removedFromWatchlist === true) return true;
  const st = String(prop.trackerStatus || "").trim();
  return WATCHLIST_TOMBSTONE_STATUSES.includes(st);
}

/**
 * Create a durable timestamped tombstone record that cleanly suppresses a Watchlist property
 * across static JSON, browser localStorage, and Google Sheet sync while still allowing later
 * explicit re-promotion at T2 > T1.
 */
export function createWatchlistTombstone(
  prop = {},
  {
    status = REMOVED_WATCHLIST_TOMBSTONE,
    reason = "",
    updatedBy = "",
    nowIso = "",
    tier = "",
  } = {}
) {
  const ts = nowIso || new Date().toISOString();
  const fallbackTier = status === REMOVED_TIER4_TOMBSTONE ? "4" : "3";
  const resolvedTier = ["1", "2", "3", "4"].includes(String(tier || prop?.tier || ""))
    ? String(tier || prop?.tier)
    : fallbackTier;
  return normalizeWatchProperty({
    ...(prop && typeof prop === "object" ? prop : {}),
    tier: resolvedTier,
    tierConfirmed: false,
    removedFromWatchlist: status === REMOVED_WATCHLIST_TOMBSTONE,
    trackerStatus: WATCHLIST_TOMBSTONE_STATUSES.includes(status)
      ? status
      : REMOVED_WATCHLIST_TOMBSTONE,
    removalReason: String(reason || prop?.removalReason || "").trim(),
    archivedAt: ts,
    updatedAt: ts,
    updatedBy: String(updatedBy || prop?.updatedBy || "").trim(),
  });
}

// Rejects legacy pre-fix seeds where 4-5 digit subdivision plat AppNos (`2026-XXXX`) were
// mistakenly prefixed with `DPV-`; legitimate COH Section K DPVs use 8-digit ILMS project
// IDs (`DPV-26XXXXXX`). Mirrored 1:1 in `pipeline/atlas_pipeline/schema.py`.
export const BOGUS_DPV_SUBDIV_SEED_RE = /^(?:plat-)?DPV-20\d{2}-\d{3,5}$/i;

// Rejects unedited machine seeds from the phantom Friday `2026-10-16` cycle key created
// before fractional Excel 2:30 PM meeting serials (`0.604167`) were floored to Thursday
// `2026-10-15`. Mirrored 1:1 in `pipeline/atlas_pipeline/schema.py`.
export const RETRACTED_ROUNDED_CYCLE_KEY = "2026-10-16";

// Canonical age threshold (in days) beyond which backdated automated agency filings
// are treated as non-adverse historical baseline context rather than net-new escalations.
// Mirrored 1:1 with `HISTORICAL_AUTO_SWEEP_MAX_AGE_DAYS` in `pipeline/atlas_pipeline/schema.py`.
export const HISTORICAL_AUTO_SWEEP_MAX_AGE_DAYS = 180;

/**
 * Return true when a RAW (pre-normalization) Watchlist record is a legacy auto-dumped unconfirmed
 * plat seed or retracted pre-Pass-2 baseline mis-geocode without human dossier contributions (DF-1).
 */
export function isLegacyUnconfirmedPlatSeed(rawProp) {
  if (!rawProp || typeof rawProp !== "object") return false;
  const pid = String(rawProp.id || "").trim();
  const appRef = String(
    rawProp.appNo || rawProp.sourcePlatApp || (pid.startsWith("plat-") ? pid.slice(5) : "")
  ).trim();
  if (BOGUS_DPV_SUBDIV_SEED_RE.test(pid) || BOGUS_DPV_SUBDIV_SEED_RE.test(appRef)) {
    return true;
  }
  if (isRemovedWatchlistTombstone(rawProp)) return false;
  if (!pid.startsWith("plat-") && !appRef) return false;
  if (hasHumanDossierContributions(rawProp)) return false;
  const srcCycle = String(rawProp.sourceCycleKey || rawProp.cycleKey || "").trim();
  if (srcCycle === RETRACTED_ROUNDED_CYCLE_KEY) return true;
  if (rawProp.tierConfirmed !== true) return true;
  const updatedByLower = String(rawProp.updatedBy || "").trim().toLowerCase();
  if (updatedByLower.includes("houston building atlas") && rawProp.humanEdited !== true) {
    return true;
  }
  const appUpper = appRef.toUpperCase();
  const addrUpper = String(rawProp.address || "")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim();
  if (appUpper === "DPV-26073533" && (!rawProp.updatedAt || addrUpper.includes("2603 MILAM"))) {
    return true;
  }
  if (appUpper === "2026-1585" && (!rawProp.updatedAt || addrUpper.includes("1226 W CLAY"))) {
    return true;
  }
  return false;
}

export const SEARCH_TERM_CATEGORIES = [
  { key: "entities", label: "LLCs / Entities", placeholder: "e.g. Smith St C Store LLC" },
  { key: "dbas", label: "DBAs / Brands", placeholder: "e.g. Brake Time" },
  { key: "officers", label: "Officers / Agents", placeholder: "e.g. Omair Bashir" },
  { key: "legalKeywords", label: "Block / Subdiv Keywords", placeholder: "e.g. Block 12, Hadley" },
  { key: "altAddresses", label: "Perimeter / Alt Addresses", placeholder: "e.g. 530 Pierce St." },
  { key: "projectNumbers", label: "Permit / ILMS Project #s", placeholder: "e.g. 26052089" },
];

export const DEFAULT_KIRBY_SEARCH_TERMS = {
  entities: [
    "OB Texas Properties LLC",
    "Smith St C Store LLC",
    "BTCM National Retail Operations LLC",
    "Hi Tech Auto Realty LLC",
  ],
  dbas: ["Brake Time", "Braketime"],
  officers: ["Omair Bashir"],
  legalKeywords: ["Block 417", "SSBB", "Block 12", "Hadley"],
  altAddresses: ["530 Pierce St.", "2000 Brazos St.", "500 Gray St."],
  projectNumbers: ["26052089", "26090093", "TABS2026022839"],
};

const STREET_TYPE_SUFFIXES = new Set([
  "ST",
  "STREET",
  "AVE",
  "AVENUE",
  "RD",
  "ROAD",
  "DR",
  "DRIVE",
  "BLVD",
  "BOULEVARD",
  "LN",
  "LANE",
  "CT",
  "COURT",
  "PL",
  "PLACE",
  "WAY",
  "PKWY",
  "PARKWAY",
  "CIR",
  "CIRCLE",
  "TRL",
  "TRAIL",
  "TER",
  "TERRACE",
  "FWY",
  "FREEWAY",
  "EXPY",
  "EXPRESSWAY",
  "SQ",
  "SQUARE",
  "PLZ",
  "PLAZA",
  "ALY",
  "ALLEY",
  "PATH",
  "ROW",
  "WALK",
  "CV",
  "COVE",
  "PT",
  "POINT",
]);

const DIRECTIONAL_TOKENS = new Set([
  "N",
  "S",
  "E",
  "W",
  "NE",
  "NW",
  "SE",
  "SW",
  "NORTH",
  "SOUTH",
  "EAST",
  "WEST",
]);

const SUBDIVISION_LEADING_MODIFIERS = new Set([
  "NORTH",
  "SOUTH",
  "EAST",
  "WEST",
  "N",
  "S",
  "E",
  "W",
  "NE",
  "NW",
  "SE",
  "SW",
  "UPPER",
  "LOWER",
  "GREATER",
  "THE",
  "TRS",
  "TR",
  "TRACT",
  "TRACTS",
  "LT",
  "LTS",
  "LOT",
  "LOTS",
  "RES",
  "RESERVE",
  "BLK",
  "BLKS",
  "BLOCK",
  "BLOCKS",
]);

/**
 * Simplify a Houston situs street address for external municipal/state portal searches.
 *
 * Why positional tokenization: Municipal portals inconsistently abbreviate or omit street suffixes
 * ("3827 Broadway St" vs "3827 Broadway"), while HCAD appends bare condo unit numbers directly after
 * street suffixes ("909 TEXAS AVE 308", "1 MAIN ST 562"). Unanchored regex replacement would corrupt
 * Saint-prefixed streets ("2100 St Emanuel St"), East End lettered avenues ("1200 Ave A"), or leave
 * trailing bare unit numbers attached.
 */
export function simplifySearchAddress(rawAddr = "") {
  let s = String(rawAddr || "").trim();
  if (!s) return "";

  // Take first street segment before semicolon or city/state/zip tail
  s = s.split(";")[0].trim();
  s = s.replace(/,\s*Houston\b.*$/i, "");
  s = s.replace(/,\s*TX\b(?:\s+\d{5}(?:-\d{4})?)?$/i, "");
  s = s.replace(/\s+\bHouston\s*,?\s*TX\b(?:\s+\d{5}(?:-\d{4})?)?$/i, "");

  // Strip explicit #unit designators and named unit/suite/floor tails
  s = s.replace(/\s+#\s*[A-Za-z0-9-]+.*$/, "");
  s = s.replace(
    /\s*,?\s*\b(?:STE|SUITE|APT|APARTMENT|UNIT|BLDG|BUILDING|FL|FLOOR|RM|ROOM|DEPT|SPC|SPACE)\b\.?(?:\s+[A-Za-z0-9#-]+.*)?$/i,
    ""
  );

  const rawTokens = s
    .split(/\s+/)
    .map((tok) => tok.replace(/^[.,]+|[.,]+$/g, ""))
    .filter(Boolean);
  if (rawTokens.length === 0) return "";

  const tokens = rawTokens.slice();
  const hasLeadingNumber = /^\d+[A-Za-z]?(?:-\d+[A-Za-z]?)?$/.test(tokens[0]);
  let streetStartIdx = hasLeadingNumber ? 1 : 0;
  if (hasLeadingNumber && tokens[1] === "1/2") {
    streetStartIdx = 2;
  }

  // Protect East End lettered avenues ("1200 Ave A", "6500 Avenue J", "300 N Ave C")
  const streetSlice = tokens.slice(streetStartIdx);
  if (
    streetSlice.length >= 2 &&
    /^[A-Z]$/i.test(streetSlice[streetSlice.length - 1]) &&
    /^(?:AVE|AVENUE)$/i.test(streetSlice[streetSlice.length - 2])
  ) {
    const preAve = streetSlice.slice(0, -2);
    if (preAve.length === 0 || preAve.every((t) => DIRECTIONAL_TOKENS.has(t.toUpperCase()))) {
      return tokens.join(" ");
    }
  }

  // Strip bare HCAD trailing unit numbers after a recognized street-type suffix ("909 TEXAS AVE 308")
  if (tokens.length - streetStartIdx >= 3) {
    const penultUpper = tokens[tokens.length - 2].toUpperCase();
    const lastTok = tokens[tokens.length - 1];
    const coreBeforePenult = tokens
      .slice(streetStartIdx, tokens.length - 2)
      .filter((t) => !DIRECTIONAL_TOKENS.has(t.toUpperCase()));
    if (
      STREET_TYPE_SUFFIXES.has(penultUpper) &&
      coreBeforePenult.length >= 1 &&
      /^(?:\d+[A-Za-z]?|[A-Za-z]\d+)$/.test(lastTok)
    ) {
      tokens.pop();
    }
  }

  // Strip trailing street-type suffix only when preceded by >= 1 non-directional street-core token
  if (tokens.length - streetStartIdx >= 2) {
    const lastUpper = tokens[tokens.length - 1].toUpperCase();
    if (STREET_TYPE_SUFFIXES.has(lastUpper)) {
      const coreBeforeSuffix = tokens
        .slice(streetStartIdx, tokens.length - 1)
        .filter((t) => !DIRECTIONAL_TOKENS.has(t.toUpperCase()));
      if (coreBeforeSuffix.length >= 1) {
        tokens.pop();
      }
    }
  }

  return tokens.join(" ");
}

/**
 * Pre-segment single-line HCAD legal summary strings (e.g. "LT 12 BLK 34 HADLEY ADDITION",
 * "TRS 1-16 BLK 417 SSBB", "RES A BLK 1 NORTH NORHILL") into [lotBlockLine, additionLine]
 * before delegating tokenization to parseClerkLegalTokens() in clerkSearchHelpers.js.
 */
function preSegmentLegalInput(legalDescription = "") {
  if (Array.isArray(legalDescription)) return legalDescription;
  const raw = String(legalDescription || "").trim();
  if (!raw) return [];
  if (raw.includes("|") || raw.includes("·") || raw.includes("\n")) {
    return raw
      .split(/[|·\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }

  // Single-line legal string containing BLK <id> followed by an alphabetic subdivision/addition tail
  const postBlkMatch = raw.match(
    /^(.*?\b(?:BLKS?|BLOCKS?)\s+[0-9A-Z-]+(?:\s+(?:SEC|SECT|SECTION)\s+[0-9A-Z-]+)?)\s+([A-Z][A-Z0-9\s.'&-]{1,})$/i
  );
  if (postBlkMatch) {
    const candidateTail = postBlkMatch[2].trim();
    if (!/^(?:LT|LTS|LOT|LOTS|TR|TRS|TRACT|TRACTS|RES|RESERVE|ABST|ABSTRACT)\b/i.test(candidateTail)) {
      return [postBlkMatch[1].trim(), candidateTail];
    }
  }

  // Single-line Lot/Tract/Reserve without Block or Abstract (e.g. "RES B HYDE PARK ADDITION")
  if (!/\b(?:ABST|ABSTRACT|BLKS?|BLOCKS?)\b/i.test(raw)) {
    const postLotMatch = raw.match(
      /^((?:LTS?|LOTS?|TRS?|TRACTS?|RES|RESERVE)\s+(?:\d+[A-Z]?(?:-\d+[A-Z]?)?|[A-Z]\b)(?:\s*(?:&|,|THRU|TO)\s*(?:\d+[A-Z]?|[A-Z]\b))*)\s+([A-Z]{2,}[A-Z0-9\s.'&-]*)$/i
    );
    if (postLotMatch) {
      return [postLotMatch[1].trim(), postLotMatch[2].trim()];
    }
  }

  return [raw];
}

/**
 * Extract Harris County Clerk Real Property (RP.aspx) Block and distinctive Subdivision search
 * terms by composing directly with app/js/clerkSearchHelpers.js.
 */
export function extractClerkLegalCopyTerms(legalDescription = "", subdivisionFallback = "") {
  const legalLines = preSegmentLegalInput(legalDescription);
  const clerkTokens = parseClerkLegalTokens({
    legalLines,
    subdivision: subdivisionFallback,
  });

  const isPureAbstractWithoutPlat =
    Boolean(clerkTokens.abstract) && !clerkTokens.addition && !subdivisionFallback;

  const subdivisionFull = isPureAbstractWithoutPlat
    ? ""
    : clerkTokens.subdivisionDesc || cleanClerkSubdivisionDesc(subdivisionFallback || "");

  let subdivisionKeyword = "";
  if (subdivisionFull) {
    const words = subdivisionFull
      .split(/\s+/)
      .map((w) => w.replace(/[^A-Z0-9]/gi, "").toUpperCase())
      .filter(Boolean);
    const distinctive = words.find((w) => w.length >= 2 && !SUBDIVISION_LEADING_MODIFIERS.has(w));
    subdivisionKeyword = distinctive || words[0] || "";
  }

  return {
    block: clerkTokens.block || "",
    subdivisionFull,
    subdivisionKeyword,
    lot: clerkTokens.lot || "",
    tract: clerkTokens.tract || "",
    reserve: clerkTokens.reserve || "",
    section: clerkTokens.section || "",
    abstract: clerkTokens.abstract || "",
    abstractSurvey: clerkTokens.abstractSurvey || "",
    clerkTokens,
  };
}

export function escapeHtmlText(val = "") {
  return String(val ?? "").replace(
    /[&<>"']/g,
    (ch) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      }[ch])
  );
}

export function escapeXmlText(val = "") {
  return String(val ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(
      /[&<>"']/g,
      (ch) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&apos;",
        }[ch])
    );
}

/**
 * Validate an external result or Google Drive URL so only well-formed http: and https: URLs
 * are stored, synced, or rendered into HTML / WordprocessingML (.docx) sinks.
 */
export function sanitizeExternalUrl(rawUrl = "") {
  const trimmed = String(rawUrl ?? "").trim();
  if (!trimmed) return "";
  if (/[\u0000-\u001F\u007F]/.test(trimmed)) return "";
  if (!/^https?:\/\//i.test(trimmed)) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    if (!parsed.hostname || !parsed.hostname.includes(".")) {
      if (parsed.hostname !== "localhost") return "";
    }
    return parsed.href;
  } catch (_err) {
    return "";
  }
}

export function sanitizeExternalLink(entry) {
  if (!entry) return null;
  const rawUrl = typeof entry === "string" ? entry : entry.url;
  const safeUrl = sanitizeExternalUrl(rawUrl);
  if (!safeUrl) return null;

  let label =
    typeof entry === "object" && entry.label != null
      ? String(entry.label).replace(/[\u0000-\u001F]+/g, " ").trim()
      : "";
  if (!label) {
    try {
      const u = new URL(safeUrl);
      label = u.hostname.includes("drive.google.com") || u.hostname.includes("docs.google.com")
        ? "Google Drive Document"
        : u.hostname.replace(/^www\./i, "");
    } catch (_e) {
      label = "Linked Result";
    }
  }
  const out = { label, url: safeUrl };
  if (typeof entry === "object" && entry.addedAt) out.addedAt = String(entry.addedAt);
  if (typeof entry === "object" && entry.addedBy) out.addedBy = String(entry.addedBy);
  return out;
}

export function sanitizeExternalLinksList(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const clean = sanitizeExternalLink(item);
    if (clean && !seen.has(clean.url)) {
      seen.add(clean.url);
      out.push(clean);
    }
  }
  return out;
}

export function normalizeEmbeddablePhotoUrl(rawUrl = "") {
  const safe = sanitizeExternalUrl(rawUrl);
  if (!safe) return "";
  try {
    const u = new URL(safe);
    const host = u.hostname.toLowerCase();
    if ((host === "drive.google.com" || host === "docs.google.com") && !/\/folders\//i.test(u.pathname)) {
      const mFile = u.pathname.match(/\/file\/d\/([A-Za-z0-9_-]{10,})/);
      const qId = u.searchParams.get("id");
      const fileId = (mFile && mFile[1]) || (qId && /^[A-Za-z0-9_-]{10,}$/.test(qId) ? qId : "");
      if (fileId && !/\/thumbnail$/i.test(u.pathname)) {
        return `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w1200`;
      }
    }
  } catch (_e) {}
  return safe;
}

export function sanitizePhotoUrl(rawUrl = "") {
  const trimmed = String(rawUrl ?? "").trim();
  if (!trimmed) return "";
  if (/^(?:public\/|data\/|\.\/|\/)/i.test(trimmed) && !/^\/\//.test(trimmed)) {
    return trimmed.replace(/[\u0000-\u001F\u007F"<>]/g, "");
  }
  return normalizeEmbeddablePhotoUrl(trimmed);
}

export function sanitizePhotoDataUrl(rawDataUrl = "") {
  const trimmed = String(rawDataUrl ?? "").trim();
  if (!trimmed) return "";
  if (trimmed.length > 480000) return "";
  if (!/^data:image\/(?:jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i.test(trimmed)) {
    return "";
  }
  return trimmed.replace(/\s+/g, "");
}

export function buildDefaultChecklist(addr = "") {
  const qAddr = encodeURIComponent((String(addr || "").trim() || "Houston") + ", Houston, TX");
  return [
    {
      id: "chk-01",
      stage: "Every Check",
      activity: "Public Notices",
      whatToLookFor:
        "Search the simplified street address, owner, and buyer names for published legal notices, such as TABC application notices.",
      typicalTiming: "Any stage.",
      resourceLabel: "Texas Public Notices",
      resourceUrl: "https://www.texaspublicnotices.com/",
      additionalResourceLabel: "COH Planning Notices",
      additionalResourceUrl: "https://www.houstontx.gov/planning/notices/",
      status: "To Do",
      lastChecked: "",
      automated: false,
      checks: [],
    },
    {
      id: "chk-02",
      stage: "Every Check",
      activity: "Site Visit",
      whatToLookFor:
        "Drive by and photograph the site. Look for TABC 60-day signs, plat or variance notice signs, fencing, dumpsters, utility disconnections, and survey stakes.",
      typicalTiming: "Any stage. Posted signs can appear before records show up online.",
      resourceLabel: "Google Street View",
      resourceUrl: `https://www.google.com/maps/search/?api=1&query=${qAddr}`,
      additionalResourceLabel: "",
      additionalResourceUrl: "",
      status: "To Do",
      lastChecked: "",
      automated: false,
      checks: [],
    },
    {
      id: "chk-03",
      stage: "Sale & Ownership",
      activity: "Deed Transfers & Liens",
      whatToLookFor:
        "Search by Legal Description (Block + Subdivision keyword) and owner/buyer names for deeds, deeds of trust (naming the lender), and memorandums of contract.",
      typicalTiming: "Deeds usually record within days of closing.",
      resourceLabel: "HC Clerk Real Property",
      resourceUrl: "https://www.cclerk.hctx.net/applications/websearch/RP.aspx",
      additionalResourceLabel: "",
      additionalResourceUrl: "",
      status: "To Do",
      lastChecked: "",
      automated: false,
      checks: [],
    },
    {
      id: "chk-04",
      stage: "Sale & Ownership",
      activity: "Corporate Entity Verification",
      whatToLookFor:
        "Look up each LLC or trade entity across TX Comptroller (Taxpayer & Franchise Tax searches), Bizapedia, Google Search, and SOSDirect to find officers and related entities.",
      typicalTiming: "As soon as a new entity name surfaces.",
      resourceLabel: "Comptroller Taxpayer Search",
      resourceUrl: "https://comptroller.texas.gov/taxes/sales/taxpayer-search.php",
      additionalResourceLabel: "Comptroller Franchise Tax Search",
      additionalResourceUrl: "https://comptroller.texas.gov/taxes/franchise/account-status/search",
      status: "To Do",
      lastChecked: "",
      automated: true,
      checks: [],
    },
    {
      id: "chk-05",
      stage: "Sale & Ownership",
      activity: "HCAD Ownership & Classification",
      whatToLookFor:
        "Search the 13-digit HCAD account number to confirm the owner of record, acquisition date, legal description, and changes to land use, value, or improvements.",
      typicalTiming: "Owner updates lag the deed by weeks to months.",
      resourceLabel: "HCAD Property Search",
      resourceUrl: "https://search.hcad.org/",
      additionalResourceLabel: "",
      additionalResourceUrl: "",
      status: "To Do",
      lastChecked: "",
      automated: true,
      checks: [],
    },
    {
      id: "chk-06",
      stage: "Plans & Use",
      activity: "Liquor Licensing",
      whatToLookFor:
        "Search the simplified address and trade names for pending or issued permits. TABC applications often reveal the operator LLC and DBA.",
      typicalTiming: "After closing, once an operator has a lease or deed.",
      resourceLabel: "TABC Public Inquiry",
      resourceUrl: "https://apps.tabc.texas.gov/publicinquiry/",
      additionalResourceLabel: "",
      additionalResourceUrl: "",
      status: "To Do",
      lastChecked: "",
      automated: true,
      checks: [],
    },
    {
      id: "chk-07",
      stage: "Plans & Use",
      activity: "Hemp Licensing",
      whatToLookFor:
        "Search DSHS consumable hemp licenses by entity LLC name, DBA/trade name, or officer name (portal searches by name, not street address).",
      typicalTiming: "After closing, once an operator has a lease or deed.",
      resourceLabel: "DSHS License Search",
      resourceUrl: "https://vo.ras.dshs.state.tx.us/datamart/login.do",
      additionalResourceLabel: "",
      additionalResourceUrl: "",
      status: "To Do",
      lastChecked: "",
      automated: false,
      checks: [],
    },
    {
      id: "chk-14",
      stage: "Plans & Use",
      activity: "Demolition & Building Permits",
      whatToLookFor:
        "Search Houston Sold Permits by simplified address for building, remodeling, sewer disconnect, and demolition permits (and note 8-digit project numbers for ILMS below).",
      typicalTiming: "Design & permitting phase through final weeks before work starts.",
      resourceLabel: "Houston Sold Permits",
      resourceUrl: "https://cohtora.houstontx.gov/approot/soldpermits/online_permit.htm",
      additionalResourceLabel: "",
      additionalResourceUrl: "",
      status: "To Do",
      lastChecked: "",
      automated: true,
      checks: [],
    },
    {
      id: "chk-08",
      stage: "Plans & Use",
      activity: "Pending Plans (Open Records & ILMS)",
      whatToLookFor:
        "Look up 8-digit permit project numbers (from Houston Sold Permits above) in ILMS, or submit a GovQA open records request for unissued architectural plans.",
      typicalTiming: "Most useful after closing, once an architect or engineer is engaged.",
      resourceLabel: "Public Records (GovQA)",
      resourceUrl: "https://houstontx.govqa.us/WEBAPP/_rs/supporthome.aspx",
      additionalResourceLabel: "ILMS Project Status",
      additionalResourceUrl: "https://www.pdinet.pd.houstontx.gov/cohilms/webs/plan_lookup.asp",
      status: "To Do",
      lastChecked: "",
      automated: false,
      checks: [],
    },
    {
      id: "chk-09",
      stage: "Plans & Use",
      activity: "Replats & Variances",
      whatToLookFor:
        "Check the Biweekly Plat & Variance Review tab and COH biweekly Plat Agenda spreadsheets (PlatTracker portal login is restricted to official roles).",
      typicalTiming: "Can be filed before closing with the seller's consent.",
      resourceLabel: "COH Biweekly Plat Reports",
      resourceUrl: "https://www.houstontx.gov/planning/DevelopRegs/dev_reports.html",
      additionalResourceLabel: "COH Planning Notices",
      additionalResourceUrl: "https://www.houstontx.gov/planning/notices/",
      status: "To Do",
      lastChecked: "",
      automated: true,
      checks: [],
    },
    {
      id: "chk-10",
      stage: "Plans & Use",
      activity: "Accessibility Registration (TDLR TABS)",
      whatToLookFor:
        "Search simplified addresses and DBA/facility names in TABS. Registered projects list the owner, design firm, estimated cost, and scope.",
      typicalTiming: "Design phase, before construction starts.",
      resourceLabel: "TDLR TABS Search",
      resourceUrl: "https://www.tdlr.texas.gov/tabs/search",
      additionalResourceLabel: "",
      additionalResourceUrl: "",
      status: "To Do",
      lastChecked: "",
      automated: true,
      checks: [],
    },
    {
      id: "chk-11",
      stage: "Plans & Use",
      activity: "Easements, Abandonments & TIRZ",
      whatToLookFor:
        "Search City Council public agendas on NovusAgenda for street, alley, or utility easement abandonments and TIRZ actions near the property.",
      typicalTiming: "Design phase, usually after closing.",
      resourceLabel: "City Secretary (NovusAgenda)",
      resourceUrl: "https://houston.novusagenda.com/agendapublic/",
      additionalResourceLabel: "",
      additionalResourceUrl: "",
      status: "To Do",
      lastChecked: "",
      automated: false,
      checks: [],
    },
    {
      id: "chk-12",
      stage: "Plans & Use",
      activity: "Environmental Registrations",
      whatToLookFor:
        "Search the simplified address and entity names for regulated-entity records, such as construction stormwater coverage or storage tanks.",
      typicalTiming: "Shortly before construction.",
      resourceLabel: "TCEQ Central Registry",
      resourceUrl: "https://www.tceq.texas.gov/permitting/central_registry",
      additionalResourceLabel: "",
      additionalResourceUrl: "",
      status: "To Do",
      lastChecked: "",
      automated: false,
      checks: [],
    },
    {
      id: "chk-13",
      stage: "Demolition Signals",
      activity: "Code Complaints & Dangerous Buildings",
      whatToLookFor:
        "Check 311 code complaints and cross-check periodic City Dangerous Buildings (DONDB) CSV lists; notify the City coordinator if historic.",
      typicalTiming: "Any stage, especially while the building is vacant.",
      resourceLabel: "311 Service Request Viewer",
      resourceUrl: "https://experience.arcgis.com/experience/cf006ed734814cee9f5b9bcf7abc839f",
      additionalResourceLabel: "Community Code Enforcement",
      additionalResourceUrl: "https://www.houstonpermittingcenter.org/community-code-enforcement",
      status: "To Do",
      lastChecked: "",
      automated: true,
      checks: [],
    },
    {
      id: "chk-15",
      stage: "Demolition Signals",
      activity: "Asbestos & Demolition Notification (DSHS)",
      whatToLookFor:
        "DSHS must be notified at least 10 working days before any commercial or public building is demolished or abated.",
      typicalTiming: "At least 10 working days before demolition starts.",
      resourceLabel: "DSHS Notifications",
      resourceUrl: "https://vo.ras.dshs.state.tx.us/datamart/mainMenu.do",
      additionalResourceLabel: "",
      additionalResourceUrl: "",
      status: "To Do",
      lastChecked: "",
      automated: true,
      checks: [],
    },
  ];
}

export function extractHcadOwnerFromChecklist(checklist = []) {
  const chk05 = findChecklistRow(checklist, "chk-05");
  if (!chk05 || !Array.isArray(chk05.checks)) return "";
  for (const ch of chk05.checks) {
    const res = String(ch?.result || "");
    const m = res.match(
      /\bOwner\s+([^,.]+?)(?:,\s*Class\b|,\s*Legal\b|,\s*Acquired\b|\s*\(Acquired\b|\.\s*$|$)/i
    );
    if (m && m[1]) {
      const cand = stripCorporateSuffixCommas(
        m[1].replace(/\bMETHODISTCHURCH\b/gi, "METHODIST CHURCH").trim()
      );
      if (cand && !/^unknown$/i.test(cand)) return cand;
    }
  }
  return "";
}

/**
 * Look up a checklist row strictly by canonical row.id ("chk-01".."chk-15"), eliminating
 * fragile positional array indexing across deep-links, UI updates, and auto-sweep merges.
 */
export function findChecklistRow(checklist, checkId) {
  if (!Array.isArray(checklist) || !checkId) return null;
  const target = String(checkId).trim().toLowerCase();
  return checklist.find((r) => r && String(r.id || "").trim().toLowerCase() === target) || null;
}

function uniqueNonEmptyStrings(items = []) {
  const seen = new Set();
  const out = [];
  for (const raw of items) {
    const s = String(raw ?? "").trim();
    if (!s) continue;
    const key = s.toUpperCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(s);
    }
  }
  return out;
}

const BARE_CORP_SUFFIX_ONLY_RE =
  /^(?:p\.?\s*l\.?\s*l\.?\s*c\.?|l\.?\s*l\.?\s*c\.?|l\.?\s*l\.?\s*p\.?|l\.?\s*p\.?|inc(?:orporated)?\.?|corp(?:oration)?\.?|ltd\.?|limited|p\.?\s*c\.?|co(?:mpany)?\.?)$/i;

export function normalizeSearchTerms(rawTerms, propId = "", hasExplicitTimestamp = false) {
  const base = {
    entities: [],
    dbas: [],
    officers: [],
    legalKeywords: [],
    altAddresses: [],
    projectNumbers: [],
  };

  if (
    (!rawTerms || typeof rawTerms !== "object") &&
    propId === "prop-kirby-mansion" &&
    !hasExplicitTimestamp
  ) {
    for (const cat of SEARCH_TERM_CATEGORIES) {
      base[cat.key] = uniqueNonEmptyStrings(DEFAULT_KIRBY_SEARCH_TERMS[cat.key] || []);
    }
    return base;
  }

  if (rawTerms && typeof rawTerms === "object") {
    for (const cat of SEARCH_TERM_CATEGORIES) {
      if (Array.isArray(rawTerms[cat.key])) {
        const cleanedList =
          cat.key === "entities"
            ? rawTerms[cat.key]
                .map((e) => stripCorporateSuffixCommas(e))
                .filter((e) => e && !BARE_CORP_SUFFIX_ONLY_RE.test(e))
            : rawTerms[cat.key];
        base[cat.key] = uniqueNonEmptyStrings(cleanedList);
      }
    }
  }
  return base;
}

/**
 * Extract structured search tokens (simplified addresses, LLCs, DBAs, officers, Clerk legal
 * Block/Subdivision tokens, HCAD IDs, and 8-digit ILMS / TABS project numbers) from a watched property.
 */
export function extractWatchPropertySearchContext(prop = {}) {
  const rawPrimary = String(prop.address || "").trim();
  const simplifiedPrimary = simplifySearchAddress(rawPrimary);

  const st = normalizeSearchTerms(
    prop.searchTerms,
    prop.id,
    Boolean(prop.searchTermsUpdatedAt)
  );

  const rawSecondaries = uniqueNonEmptyStrings([
    ...(Array.isArray(prop.secondaryAddresses) ? prop.secondaryAddresses : []),
    ...st.altAddresses,
  ]);
  const simplifiedSecondaries = uniqueNonEmptyStrings(
    rawSecondaries
      .map((a) => simplifySearchAddress(a))
      .filter((a) => a && a.toUpperCase() !== simplifiedPrimary.toUpperCase())
  );

  const splitEntities = (raw) =>
    stripCorporateSuffixCommas(String(raw || ""))
      .split(/[,;/]+/)
      .map((s) => stripCorporateSuffixCommas(s.replace(/\([^)]*\)/g, "")).trim())
      .filter(
        (s) =>
          s &&
          !/^(?:not recorded|none|none found|unknown|n\/a|pending hcad lookup|see hcad property search)$/i.test(
            s
          ) &&
          !BARE_CORP_SUFFIX_ONLY_RE.test(s)
      );

  const ownerEntities = splitEntities(prop.ownerOfRecord);
  const buyerEntities = splitEntities(prop.buyerRelatedEntities);

  const entities = uniqueNonEmptyStrings([...st.entities, ...buyerEntities, ...ownerEntities]);
  const dbas = uniqueNonEmptyStrings(st.dbas);
  const officers = uniqueNonEmptyStrings(st.officers);

  const fullTextBlob = [
    prop.ilmsProjectNo || "",
    ...st.projectNumbers,
    prop.notes || "",
    ...((prop.checklist || []).flatMap((r) => (r.checks || []).map((c) => c.result || ""))),
  ].join(" ");

  const ilmsMatches = fullTextBlob.match(/\b(2\d{7})\b/g) || [];
  const explicitEightDigit = st.projectNumbers.filter((n) => /^\d{8}$/.test(n));
  const ilmsProjectNos = uniqueNonEmptyStrings([
    ...(prop.ilmsProjectNo && /^\d{8}$/.test(String(prop.ilmsProjectNo).trim())
      ? [String(prop.ilmsProjectNo).trim()]
      : []),
    ...explicitEightDigit,
    ...ilmsMatches,
  ]);

  const tabsMatches = fullTextBlob.match(/\b(TABS\d{8,12})\b/gi) || [];
  const explicitTabs = st.projectNumbers.filter((n) => /^TABS\d+/i.test(n));
  const tabsNos = uniqueNonEmptyStrings([...explicitTabs, ...tabsMatches]);

  const legal = extractClerkLegalCopyTerms(
    prop.legalDescription || "",
    prop.subdivisionMatch || ""
  );

  const clerkPartyTokens = [];
  const seenClerkCopies = new Set();
  for (const partyRaw of [...entities, ...officers, prop.ownerOfRecord || ""]) {
    for (const tok of formatClerkPartyTokens(partyRaw)) {
      if (tok.copy && !seenClerkCopies.has(tok.copy)) {
        seenClerkCopies.add(tok.copy);
        clerkPartyTokens.push(tok.copy);
      }
    }
  }

  const { hcadIds } = parseHcadAccountList(prop.hcadAccount || "");

  return {
    rawPrimary,
    simplifiedPrimary,
    rawSecondaries,
    simplifiedSecondaries,
    ownerEntities,
    buyerEntities,
    entities,
    dbas,
    officers,
    legal,
    legalKeywords: st.legalKeywords,
    clerkPartyTokens,
    hcadIds,
    ilmsProjectNos,
    tabsNos,
  };
}

/**
 * Build a pure, zero-DOM descriptor array of clean portal links and workflow actions for each
 * of the 15 checklist rows (chk-01..chk-15).
 *
 * Per Preservation Advocate Pass #2 field feedback (F2-11, DF-10), 1-click copy search pills are omitted so the
 * Portal Resources column stays compact and readable while keeping direct agency links and workflow tools.
 */
export function buildAssistedPortalPillsModel(prop = {}, row = {}) {
  const ctx = extractWatchPropertySearchContext(prop);
  const rowId = String(row.id || "").trim().toLowerCase();
  const pills = [];

  const pushLink = (label, href, extra = {}) => {
    const clean = String(href || "").trim();
    if (!clean) return;
    pills.push({
      kind: "link",
      label,
      href: clean,
      ...extra,
    });
  };
  const pushAction = (label, action, extra = {}) => {
    pills.push({
      kind: "action",
      label,
      action,
      ...extra,
    });
  };

  if (rowId === "chk-02") {
    const addrTerms = [ctx.simplifiedPrimary, ...ctx.simplifiedSecondaries]
      .filter(Boolean)
      .map((a) => `"${a}"`)
      .join(" OR ");
    if (addrTerms) {
      const marketUrl = `https://www.google.com/search?q=${encodeURIComponent(
        `(${addrTerms}) Houston (site:loopnet.com OR site:crexi.com OR site:houstonarchitecture.com)`
      )}`;
      pushLink("Search Listings & HAIF", marketUrl);
    }
    for (const sa of ctx.rawSecondaries) {
      pushLink(
        `Street View (${sa})`,
        `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(sa + ", Houston, TX")}`
      );
    }
  } else if (rowId === "chk-04") {
    const comptrollerUrl = "https://mycpa.cpa.state.tx.us/coa/";
    pushLink("Bizapedia Entity Lookup", "https://www.bizapedia.com/");
    const entityTargets = uniqueNonEmptyStrings([...ctx.entities, ...ctx.officers, ...ctx.dbas]);
    for (const ent of entityTargets.slice(0, 3)) {
      pushLink(
        `Bizapedia "${ent}"`,
        `https://www.google.com/search?q=${encodeURIComponent(`"${ent}" Texas site:bizapedia.com`)}`
      );
      pushLink(
        `Google "${ent}"`,
        `https://www.google.com/search?q=${encodeURIComponent(`"${ent}" Texas LLC`)}`
      );
    }
    pushLink("TX Comptroller Entity Search (Free)", comptrollerUrl);
  } else if (rowId === "chk-05") {
    for (const id of ctx.hcadIds) {
      pushLink(
        `Open HCAD GIS Parcel Map (${id})`,
        `https://arcweb.hcad.org/parcel-viewer-v2.0/?hcad_num=${encodeURIComponent(id)}`
      );
    }
  } else if (rowId === "chk-07") {
    const nameTargets = uniqueNonEmptyStrings([...ctx.entities, ...ctx.dbas, ...ctx.officers]);
    if (nameTargets.length === 0) {
      pushAction("+ Add Entity / DBA Search Term", "focus-snowball-entity");
    }
  } else if (rowId === "chk-08") {
    pushAction("Draft Ready-to-Send GovQA Request", "open-govqa-modal", { extraClass: "govqa" });
    pushLink(
      "Find Project # in Houston Sold Permits",
      "https://cohtora.houstontx.gov/approot/soldpermits/online_permit.htm"
    );
    pushAction("+ Add 8-Digit Project #", "focus-snowball-project");
  } else if (rowId === "chk-09") {
    pushAction("Open Biweekly Plat & Variance Review Tab", "switch-to-agenda");
  } else if (rowId === "chk-13") {
    pushAction("Import & Cross-Check Dangerous Buildings CSV", "open-dondb-modal", {
      extraClass: "govqa",
    });
  }

  return pills;
}

export function isAutoSweepCheck(checkEntry) {
  if (!checkEntry || typeof checkEntry !== "object") return false;
  if (String(checkEntry.source || "").trim().toLowerCase() === "auto-sweep") return true;
  if (checkEntry.automated === true) return true;
  return /^\[AUTO-SWEEP\]/i.test(String(checkEntry.result || "").trim());
}
/** @deprecated Use isAutoSweepCheck. */
export const isAutoSweepFinding = isAutoSweepCheck;

export function isHistoricalAutoSweepDate(
  filingDateIso,
  refDateIso,
  maxAgeDays = HISTORICAL_AUTO_SWEEP_MAX_AGE_DAYS
) {
  const fil = String(filingDateIso || "").trim().slice(0, 10);
  const ref = String(refDateIso || "").trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fil) || !/^\d{4}-\d{2}-\d{2}$/.test(ref)) return false;
  const filMs = Date.parse(`${fil}T00:00:00Z`);
  const refMs = Date.parse(`${ref}T00:00:00Z`);
  if (!Number.isFinite(filMs) || !Number.isFinite(refMs)) return false;
  return Math.round((refMs - filMs) / 86400000) > maxAgeDays;
}

export function isAdverseAutoSweepCheck(checkEntry) {
  if (!isAutoSweepCheck(checkEntry)) return false;
  if (checkEntry.historicalBaseline === true) return false;
  if (typeof checkEntry.adverse === "boolean") return checkEntry.adverse;
  const text = String(checkEntry.result || "");
  if (
    /\b(?:no new|0 active|no matching|none found|confirmed match to current owner)\b/i.test(text)
  ) {
    return false;
  }
  return true;
}
/** @deprecated Use isAdverseAutoSweepCheck. */
export const isAdverseAutoSweepFinding = isAdverseAutoSweepCheck;

export function getAutoSweepDedupeKey(rowId, checkEntry) {
  const rid = String(rowId || "").trim().toLowerCase();
  if (checkEntry?.agencyRecordId) {
    return `${rid}::id:${String(checkEntry.agencyRecordId).trim()}`;
  }
  const normText = String(checkEntry?.result || "")
    .trim()
    .replace(/\s+/g, " ")
    .toUpperCase();
  return `${rid}::txt:${normText}`;
}

/**
 * Rebuild chronological findingsLog from all 15 checklist rows, preserving sanitized links.
 */
export function rebuildFindingsLog(prop) {
  if (!prop || !Array.isArray(prop.checklist)) return [];
  const log = [];
  prop.checklist.forEach((row, idxRow) => {
    (row.checks || []).forEach((chk, idxChk) => {
      const cleanLinks = sanitizeExternalLinksList(chk.links);
      const entry = {
        date: chk.date || "",
        stage: row.stage,
        activity: row.activity,
        checkId: row.id || "",
        rowId: row.id || "",
        checkIndex: idxChk,
        result: chk.result || "",
        source: isAutoSweepCheck(chk) ? "auto-sweep" : "manual",
        automated: isAutoSweepCheck(chk) || Boolean(row.automated),
        links: cleanLinks,
        _order: `${chk.date || "9999-99-99"}-${String(idxRow).padStart(2, "0")}-${String(
          idxChk
        ).padStart(3, "0")}`,
      };
      if (chk.discoveredAt) entry.discoveredAt = String(chk.discoveredAt);
      if (chk.loggedAt) entry.loggedAt = String(chk.loggedAt);
      if (chk.agencyRecordId) entry.agencyRecordId = String(chk.agencyRecordId);
      if (typeof chk.adverse === "boolean") entry.adverse = chk.adverse;
      if (chk.historicalBaseline === true) entry.historicalBaseline = true;
      log.push(entry);
    });
  });
  log.sort((a, b) => a._order.localeCompare(b._order));
  log.forEach((e, i) => {
    e.entryNo = i + 1;
    delete e._order;
  });
  prop.findingsLog = log;
  return log;
}

export function buildCheckDeletionKey(rowId = "", chk = {}) {
  const rid = String(rowId || "").trim().toLowerCase();
  const dt = String(chk?.date || "").trim();
  const txt = String(chk?.result || "")
    .trim()
    .replace(/\s+/g, " ");
  return `${rid}::${dt}::${txt}`;
}

export function isCheckEntryDeleted(rowId = "", chk = {}, deletedCheckKeys = []) {
  if (!Array.isArray(deletedCheckKeys) || deletedCheckKeys.length === 0) return false;
  const delSet = new Set(deletedCheckKeys.map((k) => String(k || "").trim().toUpperCase()));
  const k1 = buildCheckDeletionKey(rowId, chk).toUpperCase();
  if (delSet.has(k1)) return true;
  if (isAutoSweepCheck(chk)) {
    const k2 = getAutoSweepDedupeKey(rowId, chk).toUpperCase();
    if (delSet.has(k2)) return true;
  }
  return false;
}

/**
 * Edit an existing logged checklist entry in place on `prop`, recording the old entry's
 * deletion key in `prop.deletedCheckKeys` if its date or result changed so 3-way reconciliation
 * never resurrects the old unedited entry from static/cloud snapshots.
 */
export function updateChecklistEntryInProperty(
  prop,
  rowId,
  checkIdx,
  { date = "", result = "", linkLabel = "", linkUrl = "", nowIso = "" } = {}
) {
  if (!prop || typeof prop !== "object") return { ok: false, error: "No property selected." };
  const row = findChecklistRow(prop.checklist, rowId);
  const idx = Number(checkIdx);
  if (!row || !Array.isArray(row.checks) || !Number.isInteger(idx) || idx < 0 || idx >= row.checks.length) {
    return { ok: false, error: "Check entry not found." };
  }
  const ts = String(nowIso || new Date().toISOString());
  const oldChk = row.checks[idx];
  const nextDate = String(date || oldChk?.date || ts.slice(0, 10)).trim();
  const nextResult = String(result ?? "").trim();
  const rawUrl = String(linkUrl ?? "").trim();
  const rawLbl = String(linkLabel ?? "").trim();

  let nextLinks = [];
  if (rawUrl) {
    const clean = sanitizeExternalLink({ label: rawLbl || "Reference Link", url: rawUrl });
    if (!clean) {
      return { ok: false, error: "Invalid link URL: only valid http:// or https:// links are allowed." };
    }
    nextLinks = [clean];
  }
  const finalResult = nextResult || (nextLinks.length ? `Attached link: ${nextLinks[0].label}` : "");
  if (!finalResult) {
    return { ok: false, error: "Enter a check result or attach a valid https:// link." };
  }

  const oldDelKey = buildCheckDeletionKey(row.id, oldChk);
  const updatedChk = {
    ...oldChk,
    date: nextDate,
    result: finalResult,
    source: "manual",
    automated: false,
    loggedAt: ts,
  };
  if (nextLinks.length) {
    updatedChk.links = nextLinks;
  } else {
    delete updatedChk.links;
  }
  const newDelKey = buildCheckDeletionKey(row.id, updatedChk);
  if (oldDelKey && oldDelKey.toUpperCase() !== newDelKey.toUpperCase()) {
    const extraDelKeys = [oldDelKey];
    if (isAutoSweepCheck(oldChk)) {
      extraDelKeys.push(getAutoSweepDedupeKey(row.id, oldChk));
    }
    prop.deletedCheckKeys = uniqueNonEmptyStrings([
      ...(prop.deletedCheckKeys || []),
      ...extraDelKeys,
    ]);
  }

  row.checks[idx] = updatedChk;
  row.lastChecked =
    row.checks
      .map((c) => c.date || "")
      .filter(Boolean)
      .sort()
      .slice(-1)[0] || nextDate;
  row.updatedAt = ts;
  row.humanStatusEdited = true;
  prop.updatedAt = ts;
  prop.humanEdited = true;
  rebuildFindingsLog(prop);
  return { ok: true, entry: updatedChk, row };
}

/**
 * Normalize a watched property object from static JSON, localStorage, or Google Sheet sync,
 * reconciling legacy aliases (architectEngineer <-> designFirm, documents <-> driveLinks,
 * name/title <-> propertyName) and upgrading all 15 checklist rows by row.id ("chk-01".."chk-15").
 */
export function normalizeWatchProperty(rawProp = {}) {
  if (!rawProp || typeof rawProp !== "object") return null;

  const id = String(rawProp.id || "").trim() || `prop-${Date.now()}`;
  const address = String(rawProp.address || "").trim();
  const propertyName = String(
    rawProp.propertyName || rawProp.name || rawProp.title || address || id
  ).trim();
  const designFirm = stripCorporateSuffixCommas(
    String(rawProp.designFirm ?? rawProp.architectEngineer ?? "").trim()
  );
  const tierRaw = String(rawProp.tier || "1").trim();
  const tier = ["1", "2", "3", "4"].includes(tierRaw) ? tierRaw : "1";

  const rawTrackerStatus = String(rawProp.trackerStatus || "").trim();
  const defaultStatus =
    tier === "4"
      ? "Archived (Tier 4)"
      : tier === "3" && Boolean(rawProp.archivedAt)
      ? "Archived (Tier 3)"
      : tier === "2" || tier === "3"
      ? "Monitoring"
      : "Active / High Priority";
  const isTombstone = isRemovedWatchlistTombstone(rawProp);
  let trackerStatus = defaultStatus;
  if (isTombstone) {
    trackerStatus = WATCHLIST_TOMBSTONE_STATUSES.includes(rawTrackerStatus)
      ? rawTrackerStatus
      : REMOVED_WATCHLIST_TOMBSTONE;
  } else if (TRACKER_STATUSES.includes(rawTrackerStatus)) {
    if (
      tier === "4" &&
      (rawTrackerStatus === "Active / High Priority" ||
        rawTrackerStatus === "Monitoring" ||
        rawTrackerStatus === "Dormant / Medium Priority" ||
        rawTrackerStatus === "Archived (Tier 3)")
    ) {
      trackerStatus = "Archived (Tier 4)";
    } else if (tier === "3" && rawTrackerStatus === "Active / High Priority") {
      trackerStatus = rawProp.archivedAt ? "Archived (Tier 3)" : "Monitoring";
    } else {
      trackerStatus = rawTrackerStatus;
    }
  }

  const rawThreat = String(rawProp.threatCategory || "").trim();
  const threatCategory = rawThreat && THREAT_CATEGORIES.includes(rawThreat) ? rawThreat : "";

  const rawDriveLinks = Array.isArray(rawProp.driveLinks)
    ? rawProp.driveLinks
    : Array.isArray(rawProp.documents)
    ? rawProp.documents
    : [];
  const driveLinks = sanitizeExternalLinksList(rawDriveLinks);
  const historyLinks = sanitizeExternalLinksList(
    Array.isArray(rawProp.historyLinks) ? rawProp.historyLinks : []
  );
  const historyFolderUrl = sanitizeExternalUrl(rawProp.historyFolderUrl || "");
  const buildingHistory = String(rawProp.buildingHistory || "");
  const historyUpdatedAt = String(rawProp.historyUpdatedAt || "");

  const photoUrl = sanitizePhotoUrl(rawProp.photoUrl || "");
  const photoDataUrl = sanitizePhotoDataUrl(rawProp.photoDataUrl || "");
  const photoCaption = String(rawProp.photoCaption || "").trim();
  const photoUpdatedAt = String(rawProp.photoUpdatedAt || "");

  const deletedCheckKeys = uniqueNonEmptyStrings(
    Array.isArray(rawProp.deletedCheckKeys) ? rawProp.deletedCheckKeys : []
  );
  const mergedDuplicateIds = uniqueNonEmptyStrings(
    Array.isArray(rawProp.mergedDuplicateIds) ? rawProp.mergedDuplicateIds : []
  );

  const searchTerms = normalizeSearchTerms(
    rawProp.searchTerms,
    id,
    Boolean(rawProp.searchTermsUpdatedAt)
  );

  // Merge incoming checklist strictly by row.id ("chk-01".."chk-15") onto canonical template
  const templateRows = buildDefaultChecklist(address || propertyName);
  const incomingList = Array.isArray(rawProp.checklist) ? rawProp.checklist : [];

  const checklist = templateRows.map((tpl, idx) => {
    const matched =
      findChecklistRow(incomingList, tpl.id) ||
      (!incomingList[idx]?.id && incomingList[idx] ? incomingList[idx] : null);
    if (!matched) return tpl;

    const checks = (Array.isArray(matched.checks) ? matched.checks : [])
      .map((c) => {
        const entry = {
          date: String(c?.date || ""),
          result: String(c?.result || ""),
        };
        if (c?.source) entry.source = String(c.source);
        if (c?.discoveredAt) entry.discoveredAt = String(c.discoveredAt);
        if (c?.loggedAt) entry.loggedAt = String(c.loggedAt);
        if (c?.agencyRecordId) entry.agencyRecordId = String(c.agencyRecordId);
        if (typeof c?.adverse === "boolean") entry.adverse = c.adverse;
        if (c?.historicalBaseline === true) entry.historicalBaseline = true;
        const cleanLinks = sanitizeExternalLinksList(c?.links);
        if (cleanLinks.length > 0) entry.links = cleanLinks;
        return entry;
      })
      .filter((entry) => !isCheckEntryDeleted(tpl.id, entry, deletedCheckKeys));

    const outRow = {
      ...tpl,
      status: ["To Do", "In Progress", "Flagged", "Complete", "N/A"].includes(matched.status)
        ? matched.status
        : tpl.status,
      lastChecked: String(matched.lastChecked || ""),
      checks,
    };
    if (matched.updatedAt) outRow.updatedAt = String(matched.updatedAt);
    if (typeof matched.statusChangedAt === "string") outRow.statusChangedAt = matched.statusChangedAt;
    if (matched.lastAutoSweepAt) outRow.lastAutoSweepAt = String(matched.lastAutoSweepAt);
    if (matched.humanStatusEdited === true) outRow.humanStatusEdited = true;
    if (
      tpl.id === "chk-15" &&
      String(matched.additionalResourceUrl || "").includes("notificationPrintAction.do")
    ) {
      outRow.additionalResourceLabel = String(
        matched.additionalResourceLabel || "DSHS Notification"
      );
      outRow.additionalResourceUrl = String(matched.additionalResourceUrl);
    }
    return outRow;
  });

  const rawKd = rawProp.keyDates && typeof rawProp.keyDates === "object" ? rawProp.keyDates : {};
  const keyDates = {
    monitoringStarted: String(rawKd.monitoringStarted || ""),
    targetClosing: String(rawKd.targetClosing || ""),
    planningCommission: String(rawKd.planningCommission || ""),
    publicHearingDate: String(rawKd.publicHearingDate || ""),
    asbestosAbatementWindow: String(rawKd.asbestosAbatementWindow || ""),
  };
  if (rawKd.expectedDemolition) {
    keyDates.expectedDemolition = String(rawKd.expectedDemolition);
  }

  const resolvedAppNo = String(
    rawProp.appNo || rawProp.sourcePlatApp || (id.startsWith("plat-") ? id.slice(5) : "")
  ).trim();
  const isPlatOriginated = id.startsWith("plat-") || Boolean(resolvedAppNo);

  const rawOwnerClean = stripCorporateSuffixCommas(
    String(rawProp.ownerOfRecord ?? rawProp.owner ?? "").trim()
  );
  const cleanDev = stripCorporateSuffixCommas(String(rawProp.developer || "").trim());
  const explicitHcadOwner = stripCorporateSuffixCommas(
    String(rawProp.hcadOwner || rawProp.atlas?.hcadOwner || "")
      .replace(/\bMETHODISTCHURCH\b/gi, "METHODIST CHURCH")
      .trim()
  );
  const ownerCopiedFromApplicant =
    !rawOwnerClean ||
    /^(?:see hcad|pending hcad|n\/a$)/i.test(rawOwnerClean) ||
    (Boolean(cleanDev) && rawOwnerClean.toUpperCase() === cleanDev.toUpperCase()) ||
    (Boolean(designFirm) &&
      designFirm.toUpperCase().includes(rawOwnerClean.toUpperCase()));
  const hcadOwnerResolved = ownerCopiedFromApplicant
    ? explicitHcadOwner || extractHcadOwnerFromChecklist(checklist)
    : "";
  const resolvedOwnerOfRecord = hcadOwnerResolved || rawOwnerClean;

  const hcadParsed = parseHcadAccountList(
    String(rawProp.hcadAccount ?? rawProp.hcad ?? rawProp.hcad_num ?? "").trim()
  );
  const resolvedParcelId = resolveCanonicalParcelId({
    parcelId: rawProp.parcelId || rawProp.parcel_id || "",
    campusGroupId: rawProp.campusGroupId || rawProp.campus_group_id || "",
    hcadIds: hcadParsed.hcadIds,
    appNo: resolvedAppNo,
    address,
    name: propertyName,
  });
  const rawDesig = String(rawProp.designation || "").trim();
  const desigState = resolveEffectiveDesignationAndProtection({
    watchDesignation: rawDesig,
    historicDistrict: String(rawProp.historicDistrict || "").trim(),
    storedProtectionLevel: rawProp.protectionLevel || rawProp.protection_level || "",
    explicitNone: Boolean(rawProp.designationExplicitNone),
    defaultDesignation: rawDesig,
  });
  const historicDistrict = desigState.historicDistrict;
  const effectiveDesigForRules = desigState.designationSummary;
  const protectionLevel = desigState.protectionLevel;
  const designationExplicitNone = desigState.isExplicitNone;
  const spatialInputs = resolveWatchlistSpatialAreaInputs(rawProp);
  const neighborhoodEditedByHuman = spatialInputs.suppressStatic;
  const resolvedNeighborhood = spatialInputs.superNeighborhood;
  // Keep explicit custom areaIds distinct from neighborhood-inferred effectiveAreaIds so later
  // Watchlist #we-nb neighborhood corrections are never shadowed by materialized derived areaIds,
  // and pass replaceAreaIds when neighborhoodEditedByHuman is true to match Python migration.
  const storedAreaIds = parseDelimitedList(spatialInputs.explicitAreaIds).join("; ");
  const effectiveAreaIds = resolveMergedAreaIds({
    existingAreaIds: storedAreaIds,
    superNeighborhood: resolvedNeighborhood,
    patchSubdivisionName: spatialInputs.subdivisionName,
    replaceAreaIds: neighborhoodEditedByHuman,
  });
  const historicDistrictClearedByHuman = Boolean(
    rawProp.historicDistrictClearedByHuman &&
      !hasBindingDistrictDesignation(effectiveDesigForRules, historicDistrict)
  );
  const watchYearCleared = isWatchPropertyYearCleared(rawProp);
  const effectiveYearBuiltRaw = watchYearCleared ? "" : (rawProp.yearBuilt ?? "");

  const migratedParcelDefaults = migrateLegacyTierToParcelFields(
    {
      tier,
      trackerStatus,
      removedFromWatchlist: isTombstone,
      yearBuilt: effectiveYearBuiltRaw,
      designation: effectiveDesigForRules,
      notes: rawProp.notes ?? "",
      removalReason: rawProp.removalReason ?? "",
      threatStage: rawProp.threatStage ?? rawProp.threat_stage,
    },
    { isWatchlist: true }
  );
  const reviewStatus = String(
    rawProp.reviewStatus || rawProp.review_status || migratedParcelDefaults.review_status
  ).trim();
  const recommendedSignificance = String(
    rawProp.recommendedSignificance ??
      rawProp.recommended_significance ??
      migratedParcelDefaults.recommended_significance
  ).trim();
  const recommendedOutcome = String(
    rawProp.recommendedOutcome ??
      rawProp.recommended_outcome ??
      migratedParcelDefaults.recommended_outcome ??
      ""
  ).trim();
  const significanceLevel = String(
    rawProp.significanceLevel ??
      rawProp.significance_level ??
      migratedParcelDefaults.significance_level
  ).trim();
  const significanceBasis = Array.isArray(rawProp.significanceBasis)
    ? rawProp.significanceBasis.join("; ")
    : String(rawProp.significanceBasis ?? rawProp.significance_basis ?? "").trim();
  const integrity = String(rawProp.integrity || "").trim();
  const advocacyStatus = String(
    rawProp.advocacyStatus || rawProp.advocacy_status || migratedParcelDefaults.advocacy_status
  ).trim();
  const outcome = String(
    rawProp.outcome !== undefined ? rawProp.outcome : migratedParcelDefaults.outcome
  ).trim();
  const attentionOverride = String(
    rawProp.attentionOverride ?? rawProp.attention_override ?? ""
  ).trim();
  const threatStage = Number.isFinite(Number(rawProp.threatStage ?? rawProp.threat_stage))
    ? Math.max(0, Math.min(6, Math.trunc(Number(rawProp.threatStage ?? rawProp.threat_stage))))
    : migratedParcelDefaults.threat_stage;
  const contributingOverride = String(
    rawProp.contributingOverride || rawProp.contributing_override || ""
  ).trim();
  const numericYearForRules = watchYearCleared ? 0 : extractStandingYear(effectiveYearBuiltRaw);
  const contributingStatus = computeContributingStatus({
    year_built: numericYearForRules,
    designation_summary: effectiveDesigForRules,
    area_ids: effectiveAreaIds,
    contributing_override: contributingOverride,
    outcome,
  });
  const attentionLevel = computeAttentionLevel({
    year_built: numericYearForRules,
    designation_summary: effectiveDesigForRules,
    area_ids: effectiveAreaIds,
    review_status: reviewStatus,
    recommended_significance: recommendedSignificance,
    significance_level: significanceLevel,
    contributing_status: contributingStatus,
    protection_level: protectionLevel,
    threat_stage: threatStage,
    advocacy_status: advocacyStatus,
    outcome,
    attention_override: attentionOverride,
  });
  const derivedTier =
    deriveLegacyTierFromParcel({
      review_status: reviewStatus,
      recommended_significance: recommendedSignificance,
      recommended_outcome: recommendedOutcome,
      significance_level: significanceLevel,
      advocacy_status: advocacyStatus,
      outcome,
      attention_override: attentionOverride,
      attention_level: attentionLevel,
    }) || tier;

  const rawHcadText = String(rawProp.hcadAccount ?? rawProp.hcad ?? rawProp.hcad_num ?? "").trim();
  const parcelDetachedByHuman = Boolean(
    rawProp.parcelDetachedByHuman &&
      parseRelatedHcads(rawHcadText).length === 0 &&
      !isCampusParcelId(resolvedParcelId)
  );
  const normalized = {
    id,
    parcelId: resolvedParcelId,
    parcelDetachedByHuman,
    propertyName,
    platProjectName: String(
      rawProp.platProjectName || (resolvedAppNo ? propertyName : "") || ""
    ).trim(),
    address,
    secondaryAddresses: uniqueNonEmptyStrings(
      Array.isArray(rawProp.secondaryAddresses) ? rawProp.secondaryAddresses : []
    ),
    hcadAccount: rawHcadText,
    legalDescription: String(rawProp.legalDescription || "").trim(),
    buildingId: String(rawProp.buildingId || "").trim(),
    yearBuilt: effectiveYearBuiltRaw,
    yearClearedByHuman: watchYearCleared,
    yearRemodeled: rawProp.yearRemodeled ?? "",
    architect: String(rawProp.architect || "").trim(),
    // Intentionally retain rawDesig on stored `designation` so normalization does not rewrite
    // legacy plain-text Watchlist labels, while `effectiveDesigForRules` drives derived
    // protectionLevel, contributingStatus, and attentionLevel.
    designation: designationExplicitNone ? EXPLICIT_NONE_DESIGNATION : rawDesig,
    historicDistrict,
    historicDistrictClearedByHuman,
    designationExplicitNone,
    areaIds: storedAreaIds,
    neighborhoodEditedByHuman,
    ownerOfRecord: resolvedOwnerOfRecord,
    developer: cleanDev,
    buyerRelatedEntities: cleanEntityListString(String(rawProp.buyerRelatedEntities || "").trim()),
    broker: stripCorporateSuffixCommas(String(rawProp.broker || "").trim()),
    lender: stripCorporateSuffixCommas(String(rawProp.lender || "").trim()),
    designFirm,
    architectEngineer: designFirm,
    tier,
    derivedTier,
    reviewStatus,
    recommendedSignificance,
    recommendedOutcome,
    significanceLevel,
    significanceBasis,
    contributingStatus,
    contributingOverride,
    integrity,
    protectionLevel,
    threatStage,
    advocacyStatus,
    outcome,
    attentionLevel,
    attentionOverride,
    tierConfirmed: isTombstone
      ? false
      : isPlatOriginated
      ? Boolean(rawProp.tierConfirmed)
      : rawProp.tierConfirmed !== false,
    removedFromWatchlist: isTombstone && trackerStatus === REMOVED_WATCHLIST_TOMBSTONE,
    removalReason: isTombstone ? String(rawProp.removalReason || "").trim() : "",
    threatCategory,
    trackerStatus,
    neighborhood: resolvedNeighborhood,
    reportedBy: String(rawProp.reportedBy || "").trim(),
    phPastActions: String(rawProp.phPastActions || "").trim(),
    ilmsProjectNo: String(rawProp.ilmsProjectNo || "").trim(),
    keyDates,
    notes: String(rawProp.notes || ""),
    buildingHistory,
    historyFolderUrl,
    historyLinks,
    historyUpdatedAt,
    photoUrl,
    photoDataUrl,
    photoCaption,
    photoUpdatedAt,
    deletedCheckKeys,
    mergedDuplicateIds,
    lng: rawProp.lng ?? null,
    lat: rawProp.lat ?? null,
    coordSource: String(rawProp.coordSource || ""),
    subdivisionMatch: String(rawProp.subdivisionMatch || ""),
    subdivisionId: String(rawProp.subdivisionId || ""),
    superNeighborhoodMatch: String(rawProp.superNeighborhoodMatch || ""),
    superNeighborhoodId: String(rawProp.superNeighborhoodId || ""),
    appNo: resolvedAppNo,
    sourcePlatApp: resolvedAppNo,
    linkedAppNo: String(rawProp.linkedAppNo || "").trim(),
    section: String(rawProp.section || ""),
    source: String(rawProp.source || ""),
    sourceCycleKey: String(rawProp.sourceCycleKey || ""),
    pcMeetingDate: String(rawProp.pcMeetingDate || ""),
    hearingDateIso: String(rawProp.hearingDateIso || ""),
    platPdf: String(rawProp.platPdf || ""),
    noticePdf: String(rawProp.noticePdf || ""),
    continuityKey: String(rawProp.continuityKey || ""),
    priorCycles: Array.isArray(rawProp.priorCycles) ? rawProp.priorCycles : [],
    searchTerms,
    searchTermsUpdatedAt: String(rawProp.searchTermsUpdatedAt || ""),
    driveLinks,
    documents: driveLinks,
    driveLinksUpdatedAt: String(rawProp.driveLinksUpdatedAt || ""),
    lastAutoSweepAt: String(rawProp.lastAutoSweepAt || ""),
    autoSweepSchedule: String(rawProp.autoSweepSchedule || "Daily at 7:00 AM CT"),
    autoSweepSummary:
      rawProp.autoSweepSummary && typeof rawProp.autoSweepSummary === "object"
        ? rawProp.autoSweepSummary
        : null,
    humanEdited: Boolean(rawProp.humanEdited),
    archivedAt: String(rawProp.archivedAt || ""),
    demolishedDate: String(rawProp.demolishedDate || ""),
    lostHoustonId: String(rawProp.lostHoustonId || ""),
    likelyDemolishedReviewNeeded: Boolean(rawProp.likelyDemolishedReviewNeeded),
    likelyDemolishedReason: String(rawProp.likelyDemolishedReason || ""),
    updatedAt: String(rawProp.updatedAt || ""),
    updatedBy: String(rawProp.updatedBy || ""),
    checklist,
  };

  rebuildFindingsLog(normalized);
  return normalized;
}

/**
 * Atomically apply all coupled Watchlist designation fields (`designation`, `historicDistrict`,
 * `protectionLevel`, `designationExplicitNone`, and `historicDistrictClearedByHuman`) from
 * `resolveEffectiveDesignationAndProtection`. Passing `clearHumanSuppression: true` (used when
 * staff explicitly resets Agenda `#r-des` back to `"Not checked yet"`) unlatches
 * `historicDistrictClearedByHuman` instead of locking it `true`.
 */
export function applyDesignationStateToWatchProperty(
  target,
  desigState,
  { clearHumanSuppression = false } = {}
) {
  if (!target || typeof target !== "object" || !desigState || typeof desigState !== "object") {
    return false;
  }
  const hadExplicitNone = Boolean(target.designationExplicitNone);
  const hadPriorDistrict = hasBindingDistrictDesignation(
    target.designation || "",
    target.historicDistrict || ""
  );
  const nextDesig = sanitizeMonitoringText(desigState.designationSummary || "");
  const nextHd = sanitizeMonitoringText(desigState.historicDistrict || "");
  const nextProt =
    sanitizeMonitoringText(desigState.protectionLevel || "none").toLowerCase() || "none";
  const nextExplicitNone = Boolean(desigState.isExplicitNone);
  let changed = false;
  if ((target.designation || "") !== nextDesig) {
    target.designation = nextDesig;
    changed = true;
  }
  if ((target.historicDistrict || "") !== nextHd) {
    target.historicDistrict = nextHd;
    changed = true;
  }
  if ((target.protectionLevel || "") !== nextProt) {
    target.protectionLevel = nextProt;
    changed = true;
  }
  if (Boolean(target.designationExplicitNone) !== nextExplicitNone) {
    target.designationExplicitNone = nextExplicitNone;
    changed = true;
  }
  const nextIsDistrict = hasBindingDistrictDesignation(nextDesig, nextHd);
  const nextHdCleared =
    clearHumanSuppression || nextIsDistrict
      ? false
      : Boolean(
          target.historicDistrictClearedByHuman ||
            (hadExplicitNone && !nextExplicitNone) ||
            hadPriorDistrict
        );
  if (Boolean(target.historicDistrictClearedByHuman) !== nextHdCleared) {
    target.historicDistrictClearedByHuman = nextHdCleared;
    changed = true;
  }
  return changed;
}

/**
 * Apply a direct human Watchlist Designation (`#we-desig`) edit onto `prop` in place:
 * - Compares raw sanitized input against `prop.designation` first so unchanged saves return
 *   `false` as a strict no-op (preserving legacy bare `"None"` dossiers saved untouched).
 * - Normalizes explicit human bare `"None"` input to `"None found"` via
 *   `normalizeHumanWatchlistDesignationInput` so typing `"None"` latches
 *   `designationExplicitNone: true` and suppresses Atlas/cloud resurrection.
 * - Clearing to `""` clears `designation`, `historicDistrict`, `protectionLevel`, and
 *   `designationExplicitNone` (while latching `historicDistrictClearedByHuman: true` when clearing a
 *   prior Historic District); explicitly resetting to `"Not checked yet"` additionally unlatches
 *   `historicDistrictClearedByHuman` (matching Agenda `#r-des` resets).
 * - Non-district edits (e.g. `"Good Brick Award"`, `"City Landmark"`) clear `historicDistrict`,
 *   latch `historicDistrictClearedByHuman` when clearing a prior district, and recalculate
 *   `protectionLevel`.
 * - District-mentioning edits synchronize `prop.historicDistrict` to any newly named specific
 *   district (or preserve the existing district name when staff enters bare `"City historic district"`).
 */
export function applyWatchlistDirectDesignationEdit(prop, editedText = "") {
  if (!prop || typeof prop !== "object") return false;
  const rawCleanEdited = sanitizeMonitoringText(editedText);
  const existingDesig = sanitizeMonitoringText(prop.designation || "");
  if (rawCleanEdited === existingDesig) {
    return false;
  }
  const cleanEdited = normalizeHumanWatchlistDesignationInput(rawCleanEdited);
  if (!cleanEdited || isUncheckedDesignation(cleanEdited)) {
    return applyDesignationStateToWatchProperty(
      prop,
      {
        designationSummary: cleanEdited,
        historicDistrict: "",
        protectionLevel: "none",
        isExplicitNone: false,
      },
      { clearHumanSuppression: isUncheckedDesignation(cleanEdited) }
    );
  }
  const prevHd = sanitizeMonitoringText(prop.historicDistrict || "");
  const editedIsSubstantive = !isPlaceholderDesignation(cleanEdited);
  const editedIsDistrict = editedIsSubstantive && isBindingHistoricDistrictText(cleanEdited);
  const explicitNewDistrict = editedIsDistrict ? extractSpecificHistoricDistrictName(cleanEdited) : "";
  const keepHistoricDistrict = editedIsDistrict ? explicitNewDistrict || prevHd : "";
  const desigState = resolveEffectiveDesignationAndProtection({
    reviewDesignation: cleanEdited,
    historicDistrict: keepHistoricDistrict,
    storedProtectionLevel: "",
    explicitNone: false,
    defaultDesignation: editedIsSubstantive ? cleanEdited : "",
  });
  return applyDesignationStateToWatchProperty(prop, desigState);
}

/**
 * Apply a direct human Watchlist Neighborhood (`#we-nb`) edit onto `prop` in place:
 * - Compares sanitized values so unchanged saves return `false` without latching human override.
 * - Normalizes `prop.neighborhood`, latches `prop.neighborhoodEditedByHuman = true`, clears
 *   cached `prop.areaIds`, and clears stale `superNeighborhoodMatch` / `superNeighborhoodId`
 *   derived from the prior location on any neighborhood change or clear.
 */
export function applyWatchlistDirectNeighborhoodEdit(prop, editedNeighborhood = "") {
  if (!prop || typeof prop !== "object") return false;
  const prevNb = sanitizeMonitoringText(prop.neighborhood || "");
  const nextNb = sanitizeMonitoringText(editedNeighborhood);
  if (nextNb === prevNb) {
    return false;
  }
  prop.neighborhood = nextNb;
  prop.neighborhoodEditedByHuman = true;
  prop.areaIds = "";
  prop.superNeighborhoodMatch = "";
  prop.superNeighborhoodId = "";
  return true;
}

/**
 * Serialize a watched property into a lossless payload for Plat_&_Watchlist_Sync and localStorage.
 */
export function serializeWatchPropertyForSync(prop, updatedBy = "", nowIso = "") {
  const norm = normalizeWatchProperty(prop);
  if (!norm) return null;
  const ts = nowIso || norm.updatedAt || new Date().toISOString();
  return {
    ...norm,
    designFirm: norm.designFirm,
    architectEngineer: norm.designFirm,
    documents: norm.driveLinks,
    updatedAt: ts,
    updatedBy: updatedBy || norm.updatedBy || "",
  };
}

function parseIsoMs(ts = "") {
  if (!ts) return 0;
  const ms = Date.parse(String(ts));
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Ownership-partitioned 3-way Watchlist state reconciliation across:
 *   1. staticProp (property_watchlist.json with daily 7:00 AM [AUTO-SWEEP] findings)
 *   2. cloudProp  (Plat_&_Watchlist_Sync Google Sheet CSV row)
 *   3. localProp  (browser localStorage)
 *
 * Guarantees:
 *   - Fresh [AUTO-SWEEP] findings union-merge idempotently by row.id ("chk-01".."chk-15") even
 *     when cloud CSV or localStorage holds an older checklist snapshot.
 *   - Human-edited metadata, deleted snowball terms, deleted Drive links, and deleted check entries
 *     follow monotonic timestamps and tombstones so deleted items never resurrect.
 *   - Manual "Complete" / "In Progress" / "N/A" row statuses survive non-adverse sweeps, escalating
 *     to "Flagged" only when an unseen adverse [AUTO-SWEEP] hit arrives after human lastChecked.
 */
export function reconcileWatchlistProperty(staticProp, cloudProp, localProp) {
  const sNorm = staticProp ? normalizeWatchProperty(staticProp) : null;
  const cNorm = cloudProp ? normalizeWatchProperty(cloudProp) : null;
  const lNorm = localProp ? normalizeWatchProperty(localProp) : null;

  const candidates = [sNorm, cNorm, lNorm].filter(Boolean);
  if (candidates.length === 0) return null;

  // Rank human-edit snapshots: explicit updatedAt wins; ties favor cloud > local > static
  const rankFor = (p, tsField = "updatedAt", tieBonus = 0) => {
    if (!p) return -1;
    const ms = parseIsoMs(p[tsField] || p.updatedAt);
    return ms > 0 ? ms * 10 + tieBonus : tieBonus;
  };

  const humanWinner = [
    { p: sNorm, r: rankFor(sNorm, "updatedAt", 1) },
    { p: lNorm, r: rankFor(lNorm, "updatedAt", 2) },
    { p: cNorm, r: rankFor(cNorm, "updatedAt", 3) },
  ]
    .filter((x) => x.p)
    .sort((a, b) => b.r - a.r)[0].p;

  if (isRemovedWatchlistTombstone(humanWinner)) {
    return null;
  }

  const hasExplicitSearchTerms = (raw) =>
    Boolean((raw && raw.searchTerms && typeof raw.searchTerms === "object") || raw?.searchTermsUpdatedAt);
  const hasExplicitDriveLinks = (raw) =>
    Boolean(Array.isArray(raw?.driveLinks) || Array.isArray(raw?.documents) || raw?.driveLinksUpdatedAt);
  const hasExplicitHistory = (raw) =>
    Boolean(
      raw?.buildingHistory ||
        raw?.historyFolderUrl ||
        (Array.isArray(raw?.historyLinks) && raw.historyLinks.length > 0) ||
        raw?.historyUpdatedAt
    );
  const hasExplicitPhoto = (raw) =>
    Boolean(raw?.photoUrl || raw?.photoDataUrl || raw?.photoCaption || raw?.photoUpdatedAt);

  const explicitTermsCandidates = [
    hasExplicitSearchTerms(staticProp) ? { p: sNorm, r: rankFor(sNorm, "searchTermsUpdatedAt", 1) } : null,
    hasExplicitSearchTerms(localProp) ? { p: lNorm, r: rankFor(lNorm, "searchTermsUpdatedAt", 2) } : null,
    hasExplicitSearchTerms(cloudProp) ? { p: cNorm, r: rankFor(cNorm, "searchTermsUpdatedAt", 3) } : null,
  ]
    .filter((x) => x && x.p)
    .sort((a, b) => b.r - a.r);

  const termsWinner =
    explicitTermsCandidates.length > 0
      ? explicitTermsCandidates[0].p
      : [
          { p: sNorm, r: rankFor(sNorm, "searchTermsUpdatedAt", 1) },
          { p: lNorm, r: rankFor(lNorm, "searchTermsUpdatedAt", 2) },
          { p: cNorm, r: rankFor(cNorm, "searchTermsUpdatedAt", 3) },
        ]
          .filter((x) => x.p)
          .sort((a, b) => b.r - a.r)[0].p;

  const explicitLinksCandidates = [
    hasExplicitDriveLinks(staticProp) ? { p: sNorm, r: rankFor(sNorm, "driveLinksUpdatedAt", 1) } : null,
    hasExplicitDriveLinks(localProp) ? { p: lNorm, r: rankFor(lNorm, "driveLinksUpdatedAt", 2) } : null,
    hasExplicitDriveLinks(cloudProp) ? { p: cNorm, r: rankFor(cNorm, "driveLinksUpdatedAt", 3) } : null,
  ]
    .filter((x) => x && x.p)
    .sort((a, b) => b.r - a.r);

  const linksWinner =
    explicitLinksCandidates.length > 0
      ? explicitLinksCandidates[0].p
      : [
          { p: sNorm, r: rankFor(sNorm, "driveLinksUpdatedAt", 1) },
          { p: lNorm, r: rankFor(lNorm, "driveLinksUpdatedAt", 2) },
          { p: cNorm, r: rankFor(cNorm, "driveLinksUpdatedAt", 3) },
        ]
          .filter((x) => x.p)
          .sort((a, b) => b.r - a.r)[0].p;

  const explicitHistoryCandidates = [
    hasExplicitHistory(staticProp) ? { p: sNorm, r: rankFor(sNorm, "historyUpdatedAt", 1) } : null,
    hasExplicitHistory(localProp) ? { p: lNorm, r: rankFor(lNorm, "historyUpdatedAt", 2) } : null,
    hasExplicitHistory(cloudProp) ? { p: cNorm, r: rankFor(cNorm, "historyUpdatedAt", 3) } : null,
  ]
    .filter((x) => x && x.p)
    .sort((a, b) => b.r - a.r);
  const historyWinner =
    explicitHistoryCandidates.length > 0 ? explicitHistoryCandidates[0].p : humanWinner;

  const explicitPhotoCandidates = [
    hasExplicitPhoto(staticProp) ? { p: sNorm, r: rankFor(sNorm, "photoUpdatedAt", 1) } : null,
    hasExplicitPhoto(localProp) ? { p: lNorm, r: rankFor(lNorm, "photoUpdatedAt", 2) } : null,
    hasExplicitPhoto(cloudProp) ? { p: cNorm, r: rankFor(cNorm, "photoUpdatedAt", 3) } : null,
  ]
    .filter((x) => x && x.p)
    .sort((a, b) => b.r - a.r);
  const photoWinner =
    explicitPhotoCandidates.length > 0 ? explicitPhotoCandidates[0].p : humanWinner;

  const sweepWinner = [sNorm, cNorm, lNorm]
    .filter(Boolean)
    .sort((a, b) => parseIsoMs(b.lastAutoSweepAt) - parseIsoMs(a.lastAutoSweepAt))[0];

  const base = normalizeWatchProperty(humanWinner);

  const unionDeletedCheckKeys = uniqueNonEmptyStrings([
    ...(sNorm?.deletedCheckKeys || []),
    ...(cNorm?.deletedCheckKeys || []),
    ...(lNorm?.deletedCheckKeys || []),
  ]);
  base.deletedCheckKeys = unionDeletedCheckKeys;

  base.mergedDuplicateIds = uniqueNonEmptyStrings([
    ...(sNorm?.mergedDuplicateIds || []),
    ...(cNorm?.mergedDuplicateIds || []),
    ...(lNorm?.mergedDuplicateIds || []),
  ]);

  // Enrich spatial/coordinate and HCAD owner fields from static pipeline output when missing or plat-applicant-copied
  if (sNorm) {
    if (!base.lat && sNorm.lat) base.lat = sNorm.lat;
    if (!base.lng && sNorm.lng) base.lng = sNorm.lng;
    if (!base.coordSource && sNorm.coordSource) base.coordSource = sNorm.coordSource;
    if (!base.buildingId && sNorm.buildingId) base.buildingId = sNorm.buildingId;
    let spatialOrDesigEnriched = false;
    if (!base.subdivisionMatch && sNorm.subdivisionMatch) {
      base.subdivisionMatch = sNorm.subdivisionMatch;
      if (!base.neighborhoodEditedByHuman) spatialOrDesigEnriched = true;
    }
    if (!base.subdivisionId && sNorm.subdivisionId) base.subdivisionId = sNorm.subdivisionId;
    if (
      !base.neighborhoodEditedByHuman &&
      !base.superNeighborhoodMatch &&
      sNorm.superNeighborhoodMatch
    ) {
      base.superNeighborhoodMatch = sNorm.superNeighborhoodMatch;
      spatialOrDesigEnriched = true;
    }
    if (
      !base.neighborhoodEditedByHuman &&
      !base.superNeighborhoodId &&
      sNorm.superNeighborhoodId
    ) {
      base.superNeighborhoodId = sNorm.superNeighborhoodId;
    }
    if (!base.neighborhoodEditedByHuman && !base.areaIds && sNorm.areaIds) {
      base.areaIds = sNorm.areaIds;
      spatialOrDesigEnriched = true;
    }
    if (
      !base.designationExplicitNone &&
      !base.historicDistrictClearedByHuman &&
      !base.historicDistrict &&
      sNorm.historicDistrict
    ) {
      base.historicDistrict = sNorm.historicDistrict;
      spatialOrDesigEnriched = true;
    }
    if (spatialOrDesigEnriched) {
      const reDerived = normalizeWatchProperty(base);
      if (!base.neighborhoodEditedByHuman) {
        base.neighborhood = reDerived.neighborhood;
      }
      base.areaIds = reDerived.areaIds;
      base.protectionLevel = reDerived.protectionLevel;
      base.contributingStatus = reDerived.contributingStatus;
      base.attentionLevel = reDerived.attentionLevel;
      base.derivedTier = reDerived.derivedTier;
    }
    if (!base.pcMeetingDate && sNorm.pcMeetingDate) base.pcMeetingDate = sNorm.pcMeetingDate;
    if (!base.sourceCycleKey && sNorm.sourceCycleKey) base.sourceCycleKey = sNorm.sourceCycleKey;
    if (!base.hearingDateIso && sNorm.hearingDateIso) base.hearingDateIso = sNorm.hearingDateIso;
    if (!base.demolishedDate && sNorm.demolishedDate) base.demolishedDate = sNorm.demolishedDate;
    if (!base.lostHoustonId && sNorm.lostHoustonId) base.lostHoustonId = sNorm.lostHoustonId;

    const sOwner = stripCorporateSuffixCommas(sNorm.ownerOfRecord || "");
    const baseOwner = stripCorporateSuffixCommas(base.ownerOfRecord || "");
    const baseDev = stripCorporateSuffixCommas(base.developer || "");
    const baseDesign = stripCorporateSuffixCommas(base.designFirm || "");
    if (
      sOwner &&
      !/^(?:see hcad|pending hcad|unknown)/i.test(sOwner) &&
      (!baseOwner ||
        /^(?:see hcad|pending hcad|unknown)/i.test(baseOwner) ||
        (baseOwner.toUpperCase() === baseDev.toUpperCase() &&
          sOwner.toUpperCase() !== baseDev.toUpperCase()) ||
        (baseOwner.toUpperCase() === baseDesign.toUpperCase() &&
          sOwner.toUpperCase() !== baseDesign.toUpperCase()))
    ) {
      base.ownerOfRecord = sOwner;
    }

    if (
      base.trackerStatus !== "Lost" &&
      base.trackerStatus !== "Saved" &&
      !isArchivedWatchlistStatus(base.trackerStatus) &&
      sNorm.likelyDemolishedReviewNeeded
    ) {
      base.likelyDemolishedReviewNeeded = true;
      base.likelyDemolishedReason = sNorm.likelyDemolishedReason || base.likelyDemolishedReason;
    }
  }
  const lostCandidate = [sNorm, lNorm, cNorm].find(
    (cand) =>
      cand &&
      (cand.trackerStatus === "Lost" ||
        Boolean(cand.demolishedDate && cand.lostHoustonId))
  );
  if (
    lostCandidate &&
    base.trackerStatus !== "Saved" &&
    !isArchivedWatchlistStatus(base.trackerStatus) &&
    !base.archivedAt
  ) {
    base.trackerStatus = "Lost";
    base.demolishedDate = lostCandidate.demolishedDate || base.demolishedDate;
    base.lostHoustonId = lostCandidate.lostHoustonId || base.lostHoustonId;
    if (parseIsoMs(lostCandidate.updatedAt) > parseIsoMs(base.updatedAt)) {
      base.updatedAt = lostCandidate.updatedAt;
    }
    if (base.demolishedDate) {
      base.keyDates = {
        ...(base.keyDates || {}),
        expectedDemolition:
          lostCandidate.keyDates?.expectedDemolition ||
          `Demolished ${base.demolishedDate} (Confirmed Lost)`,
      };
    }
  }
  if (["Lost", "Saved"].includes(base.trackerStatus) || isArchivedWatchlistStatus(base.trackerStatus)) {
    base.likelyDemolishedReviewNeeded = false;
    base.likelyDemolishedReason = "";
  }

  base.searchTerms = JSON.parse(JSON.stringify(termsWinner.searchTerms));
  base.searchTermsUpdatedAt = termsWinner.searchTermsUpdatedAt || termsWinner.updatedAt || "";

  // Preserve newly harvested 8-digit projectNumbers from newer automated pipeline sweeps
  if (
    sNorm &&
    termsWinner !== sNorm &&
    parseIsoMs(sNorm.lastAutoSweepAt) >
      parseIsoMs(termsWinner.searchTermsUpdatedAt || termsWinner.updatedAt)
  ) {
    base.searchTerms.projectNumbers = uniqueNonEmptyStrings([
      ...(base.searchTerms.projectNumbers || []),
      ...(sNorm.searchTerms?.projectNumbers || []),
    ]);
  }

  base.driveLinks = sanitizeExternalLinksList(linksWinner.driveLinks);
  base.documents = base.driveLinks;
  base.driveLinksUpdatedAt = linksWinner.driveLinksUpdatedAt || linksWinner.updatedAt || "";

  if (historyWinner) {
    base.buildingHistory = historyWinner.buildingHistory || base.buildingHistory || "";
    base.historyFolderUrl =
      sanitizeExternalUrl(historyWinner.historyFolderUrl) || base.historyFolderUrl || "";
    base.historyLinks = sanitizeExternalLinksList(
      historyWinner.historyLinks?.length ? historyWinner.historyLinks : base.historyLinks
    );
    base.historyUpdatedAt = historyWinner.historyUpdatedAt || historyWinner.updatedAt || "";
  }

  if (photoWinner) {
    base.photoUrl = sanitizePhotoUrl(photoWinner.photoUrl) || base.photoUrl || "";
    base.photoDataUrl = sanitizePhotoDataUrl(photoWinner.photoDataUrl) || base.photoDataUrl || "";
    base.photoCaption = photoWinner.photoCaption || base.photoCaption || "";
    base.photoUpdatedAt = photoWinner.photoUpdatedAt || photoWinner.updatedAt || "";
  }

  if (sweepWinner?.lastAutoSweepAt) {
    base.lastAutoSweepAt = sweepWinner.lastAutoSweepAt;
    base.autoSweepSchedule = sweepWinner.autoSweepSchedule || base.autoSweepSchedule;
    base.autoSweepSummary = sweepWinner.autoSweepSummary || base.autoSweepSummary;
  }

  // Reconcile all 15 checklist rows strictly by canonical row.id ("chk-01".."chk-15")
  const templateRows = buildDefaultChecklist(base.address || base.propertyName);
  base.checklist = templateRows.map((tpl) => {
    const sRow = findChecklistRow(sNorm?.checklist, tpl.id);
    const lRow = findChecklistRow(lNorm?.checklist, tpl.id);
    const cRow = findChecklistRow(cNorm?.checklist, tpl.id);

    const rowRank = (row, parent, bonus) => {
      if (!row) return -1;
      const ms = parseIsoMs(row.updatedAt || parent?.updatedAt);
      return ms > 0 ? ms * 10 + bonus : bonus;
    };

    const rowHumanWinner = [
      { row: sRow, r: rowRank(sRow, sNorm, 1) },
      { row: lRow, r: rowRank(lRow, lNorm, 2) },
      { row: cRow, r: rowRank(cRow, cNorm, 3) },
    ]
      .filter((x) => x.row)
      .sort((a, b) => b.r - a.r)[0]?.row;

    const humanStatus = rowHumanWinner?.status || "To Do";
    const humanLastChecked = String(rowHumanWinner?.lastChecked || "");
    const humanUpdatedAt = String(rowHumanWinner?.updatedAt || "");

    // Collect manual checks from winning human row + any non-duplicate manual checks,
    // retaining earliest explicit loggedAt timestamp when an identical manual entry appears across sources.
    const manualChecks = [];
    const manualByKey = new Map();
    const orderedManualSources = [rowHumanWinner, cRow, lRow, sRow].filter(Boolean);
    let lockedManualList = false;
    for (const srcRow of orderedManualSources) {
      for (const chk of srcRow.checks || []) {
        if (isAutoSweepCheck(chk)) continue;
        if (isCheckEntryDeleted(tpl.id, chk, unionDeletedCheckKeys)) continue;
        const mKey = `${chk.date || ""}::${String(chk.result || "").trim()}`;
        if (!manualByKey.has(mKey)) {
          if (lockedManualList) continue;
          const entry = {
            ...chk,
            ...(chk.links ? { links: sanitizeExternalLinksList(chk.links) } : {}),
          };
          manualByKey.set(mKey, entry);
          manualChecks.push(entry);
        } else if (chk.loggedAt) {
          const existing = manualByKey.get(mKey);
          if (!existing.loggedAt || String(chk.loggedAt) < String(existing.loggedAt)) {
            existing.loggedAt = String(chk.loggedAt);
          }
        }
      }
      // If winning human row carries an explicit row.updatedAt, treat its manual check list as authoritative
      // while still backfilling loggedAt metadata on matching entries from sibling snapshots.
      if (srcRow === rowHumanWinner && rowHumanWinner?.updatedAt) {
        lockedManualList = true;
      }
    }

    const latestRowSweep =
      [sRow, cRow, lRow]
        .map((r) => String(r?.lastAutoSweepAt || ""))
        .filter(Boolean)
        .sort()
        .pop() || "";
    const sRowSweepAt = String(sRow?.lastAutoSweepAt || "");
    const sRowTdlrIds =
      tpl.id === "chk-10" && sRow
        ? new Set(
            (sRow.checks || [])
              .map((c) => String(c?.agencyRecordId || "").trim())
              .filter((id) => id.startsWith("tdlr-tabs:"))
          )
        : null;

    // Union-merge all machine [AUTO-SWEEP] checks across static, cloud, and local idempotently,
    // retaining the earliest discoveredAt while pruning older cloud/local false-substring TDLR hits.
    const autoByKey = new Map();
    for (const srcRow of [sRow, cRow, lRow].filter(Boolean)) {
      const srcSweepAt = String(srcRow.lastAutoSweepAt || "");
      for (const chk of srcRow.checks || []) {
        if (!isAutoSweepCheck(chk)) continue;
        if (isCheckEntryDeleted(tpl.id, chk, unionDeletedCheckKeys)) continue;
        const recId = String(chk.agencyRecordId || "").trim();
        if (
          sRowTdlrIds &&
          srcRow !== sRow &&
          recId.startsWith("tdlr-tabs:") &&
          sRowSweepAt &&
          (!srcSweepAt || sRowSweepAt > srcSweepAt) &&
          !sRowTdlrIds.has(recId)
        ) {
          continue;
        }
        const aKey = getAutoSweepDedupeKey(tpl.id, chk);
        if (!autoByKey.has(aKey)) {
          autoByKey.set(aKey, {
            ...chk,
            source: "auto-sweep",
            ...(chk.links ? { links: sanitizeExternalLinksList(chk.links) } : {}),
          });
        } else {
          const prevEntry = autoByKey.get(aKey);
          const incDisc = String(chk.discoveredAt || "");
          const prevDisc = String(prevEntry.discoveredAt || "");
          if (incDisc && (!prevDisc || incDisc < prevDisc)) {
            prevEntry.discoveredAt = incDisc;
          }
        }
      }
    }
    const autoChecks = Array.from(autoByKey.values()).map((entry) => {
      const refDisc =
        entry.discoveredAt || base.keyDates?.monitoringStarted || latestRowSweep || "";
      if (entry.historicalBaseline === true || isHistoricalAutoSweepDate(entry.date, refDisc)) {
        return { ...entry, historicalBaseline: true, adverse: false };
      }
      return entry;
    });

    const combinedChecks = [...manualChecks, ...autoChecks].sort((a, b) =>
      String(a.date || "").localeCompare(String(b.date || ""))
    );

    // Keep row.lastChecked strictly for human check/acknowledgment dates (relying on
    // row.lastAutoSweepAt and chk.discoveredAt for machine sweeps) so backdated adverse
    // filings escalate to "Flagged" while manual "Complete"/"In Progress"/"N/A" resolutions persist.
    const isHumanAcknowledged = Boolean(
      rowHumanWinner?.humanStatusEdited === true ||
        humanStatus === "Complete" ||
        humanStatus === "N/A"
    );
    const humanAckDate = isHumanAcknowledged
      ? humanLastChecked || (humanUpdatedAt ? humanUpdatedAt.slice(0, 10) : "")
      : humanLastChecked;

    let nextStatus = humanStatus;
    const isTerminalStatus =
      ["Lost", "Saved"].includes(base.trackerStatus) || isArchivedWatchlistStatus(base.trackerStatus);
    const hasUnseenAdverseAutoHit =
      !isTerminalStatus &&
      autoChecks.some((chk) => {
        if (!isAdverseAutoSweepCheck(chk)) return false;
        const effectiveHitDate =
          [String(chk.discoveredAt || ""), String(chk.date || "")]
            .filter(Boolean)
            .sort()
            .pop() || "";
        if (!humanAckDate) return true;
        return effectiveHitDate > humanAckDate;
      });

    if (base.trackerStatus === "Lost") {
      if (["chk-13", "chk-14", "chk-15"].includes(tpl.id) || humanStatus === "Flagged") {
        nextStatus = "Complete";
      } else if (humanStatus === "To Do" && combinedChecks.length > 0) {
        nextStatus = "In Progress";
      }
    } else if (hasUnseenAdverseAutoHit && humanStatus !== "N/A") {
      nextStatus = "Flagged";
    } else if (
      humanStatus === "Flagged" &&
      !rowHumanWinner?.humanStatusEdited &&
      manualChecks.length === 0 &&
      !hasUnseenAdverseAutoHit
    ) {
      nextStatus = combinedChecks.length > 0 ? "In Progress" : "To Do";
    } else if (humanStatus === "To Do" && autoChecks.length > 0 && !hasUnseenAdverseAutoHit) {
      nextStatus = "In Progress";
    }

    const mergedRow = {
      ...tpl,
      status: nextStatus,
      lastChecked: humanLastChecked,
      checks: combinedChecks,
    };
    if (humanUpdatedAt) mergedRow.updatedAt = humanUpdatedAt;
    if (typeof rowHumanWinner?.statusChangedAt === "string") {
      mergedRow.statusChangedAt = rowHumanWinner.statusChangedAt;
    }
    if (rowHumanWinner?.humanStatusEdited === true) mergedRow.humanStatusEdited = true;
    if (latestRowSweep) mergedRow.lastAutoSweepAt = latestRowSweep;
    return mergedRow;
  });

  rebuildFindingsLog(base);
  return base;
}

function getMaxWatchlistSweepMs(prop) {
  if (!prop || typeof prop !== "object") return 0;
  let maxMs = parseIsoMs(prop.lastAutoSweepAt);
  for (const row of Array.isArray(prop.checklist) ? prop.checklist : []) {
    const rowMs = parseIsoMs(row?.lastAutoSweepAt);
    if (rowMs > maxMs) maxMs = rowMs;
  }
  return maxMs;
}

function hasNewerAutoSweepChecks(incomingProp, prevProp) {
  const prevKeys = new Set();
  for (const row of Array.isArray(prevProp?.checklist) ? prevProp.checklist : []) {
    const rid = String(row?.id || "");
    for (const chk of Array.isArray(row?.checks) ? row.checks : []) {
      if (isAutoSweepCheck(chk)) prevKeys.add(`${rid}::${getAutoSweepDedupeKey(rid, chk)}`);
    }
  }
  for (const row of Array.isArray(incomingProp?.checklist) ? incomingProp.checklist : []) {
    const rid = String(row?.id || "");
    for (const chk of Array.isArray(row?.checks) ? row.checks : []) {
      if (isAutoSweepCheck(chk) && !prevKeys.has(`${rid}::${getAutoSweepDedupeKey(rid, chk)}`)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Merge an authenticated cloud Watchlist dossier into a previously hydrated/cached cloud entry.
 * Nightly automated sweeps update `lastAutoSweepAt` and `[AUTO-SWEEP]` checklist entries in
 * Google Workspace without advancing human `updatedAt`, so a cached entry with a newer human
 * `updatedAt` must still absorb fresher cloud sweep telemetry rather than dropping the row.
 */
export function mergeHydratedCloudWatchlistEntry(prevCloud, incomingCloud) {
  if (!incomingCloud || typeof incomingCloud !== "object") {
    return { entry: prevCloud || null, updated: false };
  }
  if (!prevCloud || typeof prevCloud !== "object") {
    return { entry: incomingCloud, updated: true };
  }
  const prevMs = parseIsoMs(prevCloud.updatedAt);
  const nextMs = parseIsoMs(incomingCloud.updatedAt);
  const prevSweepMs = getMaxWatchlistSweepMs(prevCloud);
  const nextSweepMs = getMaxWatchlistSweepMs(incomingCloud);

  if (nextMs >= prevMs) {
    if (
      !isRemovedWatchlistTombstone(incomingCloud) &&
      !isRemovedWatchlistTombstone(prevCloud) &&
      prevSweepMs > nextSweepMs
    ) {
      const merged = reconcileWatchlistProperty(null, incomingCloud, prevCloud);
      return { entry: merged || incomingCloud, updated: true };
    }
    return { entry: incomingCloud, updated: true };
  }

  if (isRemovedWatchlistTombstone(prevCloud) || isRemovedWatchlistTombstone(incomingCloud)) {
    return { entry: prevCloud, updated: false };
  }

  if (nextSweepMs > prevSweepMs || hasNewerAutoSweepChecks(incomingCloud, prevCloud)) {
    const merged = reconcileWatchlistProperty(null, incomingCloud, prevCloud);
    return { entry: merged || prevCloud, updated: Boolean(merged) };
  }
  return { entry: prevCloud, updated: false };
}

/**
 * Return the newest valid ISO `lastAutoSweepAt` timestamp across `fallbackIso` and active
 * reconciled Watchlist dossiers so header sweep badges reflect fresh Workspace sweeps even
 * when the static public telemetry stub lags behind.
 */
export function resolveLatestWatchlistSweepTimestamp(watchedProperties = [], fallbackIso = "") {
  let bestIso = String(fallbackIso || "").trim();
  let bestMs = parseIsoMs(bestIso);
  for (const prop of Array.isArray(watchedProperties) ? watchedProperties : []) {
    if (!prop || typeof prop !== "object" || isRemovedWatchlistTombstone(prop)) continue;
    const candidates = [prop.lastAutoSweepAt];
    for (const row of Array.isArray(prop.checklist) ? prop.checklist : []) {
      if (row?.lastAutoSweepAt) candidates.push(row.lastAutoSweepAt);
    }
    for (const rawTs of candidates) {
      const iso = String(rawTs || "").trim();
      const ms = parseIsoMs(iso);
      if (ms > bestMs) {
        bestMs = ms;
        bestIso = iso;
      }
    }
  }
  return bestIso;
}

/**
 * Merge two Watchlist entries that refer to the same physical property (e.g. a manually added
 * prop-* record and a PC-review-promoted plat-* record, or two plat-* records across PC cycles).
 */
export function mergeDuplicateWatchlistPair(propA, propB) {
  const a = normalizeWatchProperty(propA);
  const b = normalizeWatchProperty(propB);
  if (!a) return b;
  if (!b) return a;

  // Prefer human-created prop-* IDs over plat-* IDs; if both are plat-*, prefer the earlier/established ID
  const aIsManual = a.id.startsWith("prop-");
  const bIsManual = b.id.startsWith("prop-");
  let primary = a;
  let secondary = b;
  if (!aIsManual && bIsManual) {
    primary = b;
    secondary = a;
  } else if (aIsManual === bIsManual) {
    const aHasHuman = hasHumanDossierContributions(a);
    const bHasHuman = hasHumanDossierContributions(b);
    const aIs8DigitDpv = /^plat-DPV-\d{6,}$/i.test(a.id);
    const bIs8DigitDpv = /^plat-DPV-\d{6,}$/i.test(b.id);
    if (!aHasHuman && bHasHuman) {
      primary = b;
      secondary = a;
    } else if (aHasHuman === bHasHuman && !aIs8DigitDpv && bIs8DigitDpv) {
      primary = b;
      secondary = a;
    } else if (aHasHuman === bHasHuman && aIs8DigitDpv === bIs8DigitDpv) {
      const cycA = String(a.sourceCycleKey || a.pcMeetingDate || a.keyDates?.monitoringStarted || "");
      const cycB = String(b.sourceCycleKey || b.pcMeetingDate || b.keyDates?.monitoringStarted || "");
      if (cycA && cycB && cycB < cycA) {
        primary = b;
        secondary = a;
      }
    }
  }

  const merged = reconcileWatchlistProperty(secondary, primary, primary) || normalizeWatchProperty(primary);
  merged.id = primary.id;

  // Preserve Descriptive Property Name (prefer non-address human name like "Park Place Methodist Church")
  const pName = String(primary.propertyName || "").trim();
  const sName = String(secondary.propertyName || "").trim();
  const pAddrKey = canonicalPropertyAddressKey(pName);
  const sAddrKey = canonicalPropertyAddressKey(sName);
  if (pAddrKey && !sAddrKey && sName) {
    merged.propertyName = sName;
  } else if (pName) {
    merged.propertyName = pName;
  }

  // Merge plat application numbers & PDF links
  const allApps = uniqueNonEmptyStrings([
    primary.appNo,
    primary.sourcePlatApp,
    primary.linkedAppNo,
    secondary.appNo,
    secondary.sourcePlatApp,
    secondary.linkedAppNo,
  ]);
  if (allApps.length > 0) {
    merged.appNo = primary.appNo || secondary.appNo || allApps[0];
    merged.sourcePlatApp = primary.sourcePlatApp || secondary.sourcePlatApp || merged.appNo;
    const otherApp = allApps.find((ap) => ap !== merged.appNo) || "";
    if (otherApp) merged.linkedAppNo = otherApp;
  }
  merged.platProjectName = primary.platProjectName || secondary.platProjectName || "";
  merged.platPdf = primary.platPdf || secondary.platPdf || "";
  merged.noticePdf = primary.noticePdf || secondary.noticePdf || "";
  merged.section = primary.section || secondary.section || "";
  merged.sourceCycleKey =
    [primary.sourceCycleKey, secondary.sourceCycleKey].filter(Boolean).sort().pop() || "";
  merged.pcMeetingDate =
    [primary.pcMeetingDate, secondary.pcMeetingDate].filter(Boolean).sort().pop() || "";
  merged.hearingDateIso =
    [primary.hearingDateIso, secondary.hearingDateIso].filter(Boolean).sort().pop() || "";

  // Merge HCAD accounts
  const mergedHcads = uniqueNonEmptyStrings([
    ...parseHcadAccountList(primary.hcadAccount || "").hcadIds,
    ...parseHcadAccountList(secondary.hcadAccount || "").hcadIds,
  ]);
  if (mergedHcads.length > 0) {
    merged.hcadAccount = mergedHcads.join(", ");
  } else {
    merged.hcadAccount = primary.hcadAccount || secondary.hcadAccount || "";
  }

  // Prefer real HCAD owner over plat developer/engineer name
  const isEngineerOrPlaceholderOwner = (p) => {
    const own = stripCorporateSuffixCommas(p.ownerOfRecord || "").toUpperCase();
    if (!own || /^(?:SEE HCAD|PENDING HCAD|UNKNOWN|NONE)/.test(own)) return true;
    const dev = stripCorporateSuffixCommas(p.developer || "").toUpperCase();
    const des = stripCorporateSuffixCommas(p.designFirm || "").toUpperCase();
    if (dev && own === dev && /\b(?:CONSULTANTS?|ENGINEERING|ENGINEERS?|SURVEYING|PLATTING)\b/i.test(own)) {
      return true;
    }
    if (des && own === des) return true;
    return false;
  };
  if (isEngineerOrPlaceholderOwner(primary) && !isEngineerOrPlaceholderOwner(secondary)) {
    merged.ownerOfRecord = secondary.ownerOfRecord;
  } else if (!isEngineerOrPlaceholderOwner(primary)) {
    merged.ownerOfRecord = primary.ownerOfRecord;
  } else {
    merged.ownerOfRecord = primary.ownerOfRecord || secondary.ownerOfRecord || "";
  }

  merged.developer = primary.developer || secondary.developer || "";
  merged.buyerRelatedEntities = cleanEntityListString(
    [primary.buyerRelatedEntities, secondary.buyerRelatedEntities].filter(Boolean).join(", ")
  );
  merged.designFirm = primary.designFirm || secondary.designFirm || "";
  merged.architectEngineer = merged.designFirm;
  merged.legalDescription = primary.legalDescription || secondary.legalDescription || "";
  const primaryYearCleared = isWatchPropertyYearCleared(primary);
  const primaryStanding = primaryYearCleared ? "" : normalizeNonZeroYearText(primary.yearBuilt);
  const secondaryYearCleared = isWatchPropertyYearCleared(secondary);
  const secondaryStanding = secondaryYearCleared
    ? ""
    : normalizeNonZeroYearText(secondary.yearBuilt);
  if (primaryYearCleared) {
    applyWatchPropertyYearTransition(merged, { mode: "clear" });
  } else if (primaryStanding) {
    applyWatchPropertyYearTransition(merged, { mode: "set", yearText: primaryStanding });
  } else if (secondaryStanding) {
    applyWatchPropertyYearTransition(merged, { mode: "set", yearText: secondaryStanding });
  } else if (secondaryYearCleared) {
    applyWatchPropertyYearTransition(merged, { mode: "clear" });
  } else {
    applyWatchPropertyYearTransition(merged, { mode: "unset" });
  }
  merged.designation = primary.designation || secondary.designation || "";
  merged.neighborhood = primary.neighborhood || secondary.neighborhood || "";
  merged.lat = primary.lat ?? secondary.lat ?? null;
  merged.lng = primary.lng ?? secondary.lng ?? null;
  merged.coordSource = primary.coordSource || secondary.coordSource || "";
  merged.buildingHistory = primary.buildingHistory || secondary.buildingHistory || "";
  merged.historyFolderUrl = primary.historyFolderUrl || secondary.historyFolderUrl || "";
  merged.historyLinks = sanitizeExternalLinksList([
    ...(primary.historyLinks || []),
    ...(secondary.historyLinks || []),
  ]);
  merged.photoUrl = primary.photoUrl || secondary.photoUrl || "";
  merged.photoDataUrl = primary.photoDataUrl || secondary.photoDataUrl || "";
  merged.photoCaption = primary.photoCaption || secondary.photoCaption || "";
  merged.driveLinks = sanitizeExternalLinksList([
    ...(primary.driveLinks || []),
    ...(secondary.driveLinks || []),
  ]);
  merged.documents = merged.driveLinks;

  for (const cat of SEARCH_TERM_CATEGORIES) {
    merged.searchTerms[cat.key] = uniqueNonEmptyStrings([
      ...(primary.searchTerms?.[cat.key] || []),
      ...(secondary.searchTerms?.[cat.key] || []),
    ]);
  }

  // Union-merge all 15 checklist rows' checks
  const unionDeleted = uniqueNonEmptyStrings([
    ...(primary.deletedCheckKeys || []),
    ...(secondary.deletedCheckKeys || []),
  ]);
  merged.deletedCheckKeys = unionDeleted;
  const statusRank = { Flagged: 4, "In Progress": 3, Complete: 2, "N/A": 1, "To Do": 0 };
  merged.checklist = (merged.checklist || []).map((row) => {
    const pRow = findChecklistRow(primary.checklist, row.id);
    const sRow = findChecklistRow(secondary.checklist, row.id);
    const seenCheckKeys = new Set();
    const combined = [];
    for (const src of [pRow, sRow].filter(Boolean)) {
      for (const c of src.checks || []) {
        if (isCheckEntryDeleted(row.id, c, unionDeleted)) continue;
        const k = isAutoSweepCheck(c)
          ? getAutoSweepDedupeKey(row.id, c)
          : buildCheckDeletionKey(row.id, c).toUpperCase();
        if (!seenCheckKeys.has(k)) {
          seenCheckKeys.add(k);
          combined.push(c);
        }
      }
    }
    combined.sort((x, y) => String(x.date || "").localeCompare(String(y.date || "")));
    const bestStatus =
      (statusRank[sRow?.status] || 0) > (statusRank[row.status] || 0) && !row.humanStatusEdited
        ? sRow.status
        : row.status;
    const bestLastChecked =
      String(sRow?.lastChecked || "") > String(row.lastChecked || "")
        ? sRow.lastChecked
        : row.lastChecked;
    return {
      ...row,
      status: bestStatus,
      lastChecked: bestLastChecked,
      checks: combined,
    };
  });

  const absorbedIds = uniqueNonEmptyStrings([
    ...(primary.mergedDuplicateIds || []),
    ...(secondary.mergedDuplicateIds || []),
    ...(secondary.id && secondary.id !== merged.id ? [secondary.id] : []),
  ]);
  merged.mergedDuplicateIds = absorbedIds;

  rebuildFindingsLog(merged);
  return merged;
}

/**
 * Deduplicate and merge Watchlist properties that share the same ID, 13-digit HCAD parcel,
 * canonical plat application number, or normalized street address (preventing duplicate entries
 * when a property is added manually and also promoted from PC review, or promoted across cycles).
 */
export function dedupeWatchlistProperties(list = []) {
  const items = (Array.isArray(list) ? list : [])
    .map((p) => normalizeWatchProperty(p))
    .filter((p) => p && !isRemovedWatchlistTombstone(p));

  const mergedList = [];
  for (const prop of items) {
    const propHcads = parseHcadAccountList(prop.hcadAccount || "").hcadIds;
    const propApps = getCanonicalPlatAppIds(prop);
    const propAddrKeys = [
      canonicalPropertyAddressKey(prop.address || ""),
      ...(prop.secondaryAddresses || []).map((a) => canonicalPropertyAddressKey(a)),
    ].filter(Boolean);

    const matchIdx = mergedList.findIndex((existing) => {
      if (existing.id === prop.id) return true;
      if (
        (existing.mergedDuplicateIds || []).includes(prop.id) ||
        (prop.mergedDuplicateIds || []).includes(existing.id)
      ) {
        return true;
      }
      const exHcads = parseHcadAccountList(existing.hcadAccount || "").hcadIds;
      const exCampus = isCampusParcelId(existing.parcelId)
        ? canonicalizeCampusId(existing.parcelId)
        : "";
      const propCampus = isCampusParcelId(prop.parcelId)
        ? canonicalizeCampusId(prop.parcelId)
        : "";
      if (exCampus && propCampus && exCampus !== propCampus) {
        return false;
      }
      const hcadsOverlap = hasOverlappingHcads(propHcads, exHcads);
      if (
        (exCampus && !propCampus && propHcads.length > 0 && !hcadsOverlap) ||
        (propCampus && !exCampus && exHcads.length > 0 && !hcadsOverlap)
      ) {
        return false;
      }
      const exHasParcel = exHcads.length > 0 || Boolean(exCampus);
      const propHasParcel = propHcads.length > 0 || Boolean(propCampus);
      if (
        (existing.parcelDetachedByHuman === true && propHasParcel) ||
        (prop.parcelDetachedByHuman === true && exHasParcel)
      ) {
        return false;
      }
      if (hcadsOverlap) {
        return true;
      }
      const hcadsConflict = propHcads.length > 0 && exHcads.length > 0 && !hcadsOverlap;
      const exApps = getCanonicalPlatAppIds(existing);
      if (
        !hcadsConflict &&
        propApps.length > 0 &&
        exApps.length > 0 &&
        propApps.some((a) => exApps.includes(a))
      ) {
        return true;
      }
      const exAddrKeys = [
        canonicalPropertyAddressKey(existing.address || ""),
        ...(existing.secondaryAddresses || []).map((a) => canonicalPropertyAddressKey(a)),
      ].filter(Boolean);
      if (
        !hcadsConflict &&
        propAddrKeys.length > 0 &&
        exAddrKeys.length > 0 &&
        propAddrKeys.some((ak) => exAddrKeys.includes(ak))
      ) {
        return true;
      }
      return false;
    });

    if (matchIdx < 0) {
      mergedList.push(prop);
    } else {
      mergedList[matchIdx] = mergeDuplicateWatchlistPair(mergedList[matchIdx], prop);
    }
  }

  return mergedList;
}

/**
 * Find all Biweekly Plat Review items across `cycles` linked to a Watchlist property dossier
 * (by exact `sourceCycleKey` + `appNo` or `arePlatItemsCrossCycleMatch`), filtered by an
 * optional `shouldIncludeItem({ cycleKey, item, review, exactSource })` predicate.
 */
export function findLinkedPlatReviewsForWatchProperty({
  prop = null,
  cycles = {},
  cycleOrder = [],
  sortCyclesChronologically = false,
  shouldIncludeItem = null,
} = {}) {
  if (!prop || typeof prop !== "object" || !cycles || typeof cycles !== "object") {
    return [];
  }
  const srcCycle = String(prop.sourceCycleKey || "").trim();
  const propApp = String(prop.appNo || prop.sourcePlatApp || "").trim();
  const propDesc = buildPlatMatchDescriptor(prop);
  const baseOrderedCycles =
    Array.isArray(cycleOrder) && cycleOrder.length > 0
      ? cycleOrder.filter((ck) => Object.prototype.hasOwnProperty.call(cycles, ck))
      : Object.keys(cycles);
  const orderedCycles = sortCyclesChronologically
    ? baseOrderedCycles.slice().sort()
    : baseOrderedCycles;
  const matches = [];
  for (const ck of orderedCycles) {
    const cyc = cycles[ck];
    if (!cyc || !Array.isArray(cyc.items)) continue;
    const reviews = cyc.reviews && typeof cyc.reviews === "object" ? cyc.reviews : {};
    for (const linkedIt of cyc.items) {
      const curLinkedRev = reviews[linkedIt.app] || {};
      const exactSource = Boolean(
        srcCycle && ck === srcCycle && propApp && linkedIt.app === propApp
      );
      if (!exactSource && !arePlatItemsCrossCycleMatch(propDesc, linkedIt, curLinkedRev)) continue;
      if (
        typeof shouldIncludeItem === "function" &&
        !shouldIncludeItem({ cycleKey: ck, item: linkedIt, review: curLinkedRev, exactSource })
      ) {
        continue;
      }
      matches.push({
        cycleKey: ck,
        appNo: linkedIt.app,
        item: linkedIt,
        review: curLinkedRev,
        exactSource,
      });
    }
  }
  return matches;
}

/**
 * Propagate Watchlist tier changes/removals onto matching active/recent Biweekly Plat Review items
 * on the Biweekly Plat Monitor (F2-01, DF-5) via shared `findLinkedPlatReviewsForWatchProperty`,
 * skipping post-anchor materially changed cycles across all tiers and honoring `shouldSyncItem`.
 */
export function syncWatchlistTierToPlatReviews({
  prop = {},
  newTier = "",
  cycles = {},
  cycleOrder = [],
  reviewer = "",
  nowIso = "",
  respectNewerReviews = false,
  shouldSyncItem = null,
} = {}) {
  const cleanTier = ["1", "2", "3", "4"].includes(String(newTier || "").trim())
    ? String(newTier).trim()
    : "";
  if (!prop || typeof prop !== "object" || !cleanTier || !cycles || typeof cycles !== "object") {
    return { touched: [], cycles };
  }
  const isCompletedWatchStatus = ["Lost", "Saved"].includes(String(prop.trackerStatus || "").trim());
  if (isCompletedWatchStatus && cleanTier !== "4") {
    return { touched: [], cycles };
  }

  const ts = nowIso || new Date().toISOString();
  const srcCycle = String(prop.sourceCycleKey || "").trim();
  const propDesc = buildPlatMatchDescriptor(prop);
  const wpMs = Date.parse(prop.updatedAt || prop.archivedAt || "") || 0;
  const wpAnchorDay =
    [
      String(prop.archivedAt || "").trim().slice(0, 10),
      String(prop.updatedAt || "").trim().slice(0, 10),
      srcCycle.slice(0, 10),
    ]
      .filter(Boolean)
      .sort()
      .pop() || "";

  const matches = findLinkedPlatReviewsForWatchProperty({
    prop,
    cycles,
    cycleOrder,
    sortCyclesChronologically: true,
    shouldIncludeItem: shouldSyncItem,
  });

  const touched = [];
  let priorMatchedItem = null;
  let divergedAfterAnchor = false;
  for (const { cycleKey: ck, item: it, review: rawRev, exactSource } of matches) {
    const cyc = cycles[ck];
    if (!cyc.reviews || typeof cyc.reviews !== "object") cyc.reviews = {};
    const curRev = rawRev ? { ...rawRev } : {};
    const sameTrackedPlatApp =
      propDesc.appIds.size > 0 &&
      getCanonicalPlatAppIds(it).some((id) => propDesc.appIds.has(id));
    if (
      !exactSource &&
      respectNewerReviews &&
      wpAnchorDay &&
      ck > wpAnchorDay &&
      (divergedAfterAnchor ||
        (!priorMatchedItem && !sameTrackedPlatApp) ||
        (priorMatchedItem && detectMaterialPlatChanges(it, priorMatchedItem).length > 0))
    ) {
      divergedAfterAnchor = true;
      continue;
    }
    priorMatchedItem = it;
    if (respectNewerReviews) {
      const revIsMachineOnly = Boolean(
        (curRev.autoEnriched === true || curRev.carriedConfirmedFromCycle) &&
          !curRev.reviewer &&
          !(Array.isArray(curRev.humanEditedFields) && curRev.humanEditedFields.length > 0) &&
          !(curRev.tierConfirmed && !curRev.carriedConfirmedFromCycle)
      );
      const revMs = revIsMachineOnly ? 0 : Date.parse(curRev.updated || "") || 0;
      if (revMs > 0 && (wpMs <= 0 || revMs >= wpMs)) {
        if (
          (curRev.tier === "1" || curRev.tier === "2") &&
          Boolean(prop.tierConfirmed) &&
          !isArchivedWatchlistStatus(prop) &&
          !isCompletedWatchStatus &&
          !curRev.tierConfirmed
        ) {
          curRev.tierConfirmed = true;
          cyc.reviews[it.app] = curRev;
        }
        continue;
      }
    }

    const prevTierConfirmed = Boolean(
      curRev.tierConfirmed && String(curRev.tier || "") === cleanTier
    );
    curRev.tier = cleanTier;
    delete curRev.derivedFromParcel;
    curRev.tierConfirmed =
      cleanTier === "1" ||
      cleanTier === "2" ||
      !respectNewerReviews ||
      ((cleanTier === "3" || cleanTier === "4") && (Boolean(prop.tierConfirmed) || prevTierConfirmed));
    if (isIsoTimestampStrictlyNewer(ts, curRev.updated)) curRev.updated = ts;
    if (reviewer) curRev.reviewer = reviewer;
    mutateReviewFieldTag(curRev, "humanEditedFields", "tier", "add");
    cyc.reviews[it.app] = curRev;
    it._c = classifyPlatItem(it, curRev);
    touched.push({ cycleKey: ck, appNo: it.app, review: curRev });
  }

  return { touched, cycles };
}

/**
 * Synchronize a tri-state construction year transition (`mode`: `"set"` | `"clear"` | `"unset"`)
 * from a Watchlist property dossier across all matching Biweekly Plat Review cycles without
 * modifying review tiers. Optional `shouldSyncItem({ cycleKey, item, review })` predicate lets
 * callers skip distinct-parcel Agenda items so Watchlist year edits stay parcel-isolated, and
 * optional `resolveHumanLock({ cycleKey, item, review })` lets callers override `humanLock` per
 * matched item (e.g. `"mark"` under wider `CAMPUS:*` / multi-HCAD cloud parcels) in one pass.
 */
export function syncWatchlistYearToPlatReviews({
  prop = null,
  cycles = {},
  cycleOrder = [],
  mode = "",
  yearText = "",
  nowIso = "",
  shouldSyncItem = null,
  resolveHumanLock = null,
} = {}) {
  if (!prop || typeof prop !== "object" || !cycles || typeof cycles !== "object" || !mode) {
    return { touched: [], cycles };
  }
  // resolveSyncYearTransitionArgs defaults both humanLock and carriedTag to "clear" because
  // Watchlist edits immediately sync to parcel-level Parcels.year_built, so future cloud
  // restorations or resets can reconcile onto linked Agenda cycle reviews and
  // linkCrossCycleHistory() will not mistake the synced year for a stale carried copy.
  const transitionArgs = resolveSyncYearTransitionArgs({ mode, yearText });
  if (!transitionArgs) {
    return { touched: [], cycles };
  }
  const ts = nowIso || new Date().toISOString();
  const matches = findLinkedPlatReviewsForWatchProperty({
    prop,
    cycles,
    cycleOrder,
    shouldIncludeItem: shouldSyncItem,
  });
  const touched = [];
  for (const { cycleKey: ck, item: linkedIt, review: curLinkedRev } of matches) {
    const cyc = cycles[ck];
    if (!cyc.reviews || typeof cyc.reviews !== "object") cyc.reviews = {};
    const nextLinkedRev = { ...curLinkedRev };
    const humanLock =
      typeof resolveHumanLock === "function"
        ? resolveHumanLock({ cycleKey: ck, item: linkedIt, review: curLinkedRev })
        : transitionArgs.humanLock;
    const changed = applyReviewYearTransition(nextLinkedRev, {
      ...transitionArgs,
      humanLock,
    });
    if (!changed) continue;
    if (isIsoTimestampStrictlyNewer(ts, nextLinkedRev.updated)) nextLinkedRev.updated = ts;
    cyc.reviews[linkedIt.app] = nextLinkedRev;
    linkedIt._c = classifyPlatItem(linkedIt, nextLinkedRev);
    touched.push({ cycleKey: ck, appNo: linkedIt.app, review: nextLinkedRev });
  }
  return { touched, cycles };
}

/**
 * Synchronize a tier change (including Tier 1/2/3/4 transitions) from Biweekly Plat Review
 * onto the Property Watchlist while protecting human-authored dossier research via soft-archiving.
 */
export function syncPlatTierToWatchlist(
  watchedProperties = [],
  {
    appNo = "",
    linkedAppNo = "",
    hcadAccount = "",
    address = "",
    newTier = "",
    keepOnWatchlist = false,
    platItem = null,
    nowIso = "",
  } = {}
) {
  const list = (Array.isArray(watchedProperties) ? watchedProperties : []).map((p) =>
    normalizeWatchProperty(p)
  );
  const ts = nowIso || new Date().toISOString();
  const cleanApp = String(appNo || platItem?.app || "").trim();
  const queryAppIds = new Set(getCanonicalPlatAppIds({ appNo: cleanApp, linkedAppNo }));
  const { hcadIds } = parseHcadAccountList(
    hcadAccount || platItem?.hcad || platItem?.atlas?.hcad_num || ""
  );
  const queryAddrKey = canonicalPropertyAddressKey(
    address || platItem?.atlas?.primaryAddress || platItem?.noticeLocation || ""
  );

  const idx = list.findIndex((p) => {
    if (!p || isRemovedWatchlistTombstone(p)) return false;
    if (cleanApp && (p.appNo === cleanApp || p.id === `plat-${cleanApp}`)) return true;
    if (queryAppIds.size > 0) {
      const pAppIds = getCanonicalPlatAppIds(p);
      if (pAppIds.some((id) => queryAppIds.has(id))) return true;
    }
    if (hcadIds.length > 0) {
      const pHcads = parseHcadAccountList(p.hcadAccount || "").hcadIds;
      if (pHcads.some((id) => hcadIds.includes(id))) {
        return true;
      }
    }
    if (queryAddrKey) {
      const pAddrKey = canonicalPropertyAddressKey(p.address || p.propertyName || "");
      if (pAddrKey && pAddrKey === queryAddrKey) return true;
    }
    return false;
  });

  if (idx < 0) {
    return { watchedProperties: list, action: "none", targetProp: null };
  }

  const target = list[idx];
  if (newTier === "4") {
    if (
      hasHumanDossierContributions(target) ||
      String(target.id || "").startsWith("prop-") ||
      target.source === "manual"
    ) {
      target.tier = "4";
      target.tierConfirmed = true;
      target.trackerStatus = "Archived (Tier 4)";
      target.archivedAt = ts;
      target.updatedAt = ts;
      return { watchedProperties: list, action: "archived", targetProp: target };
    }
    list.splice(idx, 1);
    return { watchedProperties: list, action: "removed", targetProp: target };
  }

  if ((newTier === "3" && !keepOnWatchlist) || newTier === "") {
    if (
      hasHumanDossierContributions(target) ||
      String(target.id || "").startsWith("prop-") ||
      target.source === "manual"
    ) {
      target.tier = "3";
      target.tierConfirmed = true;
      target.trackerStatus = "Archived (Tier 3)";
      target.archivedAt = ts;
      target.updatedAt = ts;
      return { watchedProperties: list, action: "archived", targetProp: target };
    }
    list.splice(idx, 1);
    return { watchedProperties: list, action: "removed", targetProp: target };
  }

  if (newTier === "1" || newTier === "2" || (newTier === "3" && keepOnWatchlist)) {
    target.tier = newTier;
    target.tierConfirmed = true;
    if (isArchivedWatchlistStatus(target.trackerStatus)) {
      target.trackerStatus = newTier === "1" ? "Active / High Priority" : "Monitoring";
      target.archivedAt = "";
    } else if (newTier === "1" && target.trackerStatus === "Monitoring") {
      target.trackerStatus = "Active / High Priority";
    } else if (
      (newTier === "2" || newTier === "3") &&
      target.trackerStatus === "Active / High Priority"
    ) {
      target.trackerStatus = "Monitoring";
    }
    if (platItem && typeof platItem === "object") {
      const platDev = stripCorporateSuffixCommas(String(platItem.developer || "").trim());
      if (!target.developer && platDev) target.developer = platDev;
      if (!target.appNo && cleanApp) target.appNo = cleanApp;
      if (!target.sourcePlatApp && cleanApp) target.sourcePlatApp = cleanApp;
      if (!target.platProjectName && platItem.name) {
        target.platProjectName = String(platItem.name).trim();
      }
    }
    target.updatedAt = ts;
    return { watchedProperties: list, action: "updated", targetProp: target };
  }

  return { watchedProperties: list, action: "none", targetProp: target };
}

/**
 * Build a deterministic default Lost Houston catalog ID (`lost_<slug>_<year>`) for a watched property.
 */
export function buildDefaultLostHoustonId(prop) {
  if (!prop || typeof prop !== "object") return "lost_building";
  if (prop.lostHoustonId) return String(prop.lostHoustonId).trim();
  const slugBase = String(prop.propertyName || prop.address || prop.id || "building")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const yrSuffix = prop.yearBuilt ? `_${prop.yearBuilt}` : "";
  return `lost_${slugBase}${yrSuffix}`;
}

/**
 * Evaluate whether a watched property shows strong multi-agency signals that physical
 * demolition is likely complete and needs staff confirmation to graduate to Lost Houston.
 */
export function evaluateWatchlistLikelyDemolished(prop, todayIso = "") {
  if (!prop || typeof prop !== "object") {
    return { likelyDemolished: false, reason: "" };
  }
  const status = String(prop.trackerStatus || "").trim();
  if (
    status === "Lost" ||
    status === "Saved" ||
    isArchivedWatchlistStatus(status) ||
    Boolean(prop.demolishedDate) ||
    Boolean(prop.lostHoustonId)
  ) {
    return { likelyDemolished: false, reason: "" };
  }
  const today = String(todayIso || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const reasons = [];
  const kd = prop.keyDates || {};
  const asbWin = String(kd.asbestosAbatementWindow || "");
  const asbMatches = [...(asbWin.match(/\b(20\d{2}-\d{2}-\d{2})\b/g) || [])];
  let hasStage1Or2 = false;
  let hasActiveDemo311 = false;
  const isNegatedCheck = (t) =>
    /^\s*NO\b|\bNO\s+(?:NEW\s+)?(?:DEMO|DEMOLITION|PERMIT|RESULT|FILING|VIOLATION|COMPLAINT)/i.test(t);
  for (const row of prop.checklist || []) {
    const rid = String(row?.id || "");
    for (const c of row?.checks || []) {
      const txt = String(c?.result || "").toUpperCase();
      if (!txt || isNegatedCheck(txt)) continue;
      if (rid === "chk-15" && asbMatches.length === 0) {
        const rowDates = txt.match(/\b(20\d{2}-\d{2}-\d{2})\b/g) || [];
        if (rowDates.length >= 2) {
          asbMatches.push(...rowDates);
        }
      }
      if (
        rid === "chk-14" &&
        (txt.includes("PLUMBING PMT") ||
          txt.includes("SEWER DISCONNECT") ||
          txt.includes("BLD DEMO") ||
          txt.includes("DEMOLITION") ||
          txt.includes("DEMO PERMIT"))
      ) {
        hasStage1Or2 = true;
      }
      if (
        rid === "chk-13" &&
        (txt.includes("DANGEROUS BUILDINGS") ||
          txt.includes("BUILDING CODE VIOLATION") ||
          txt.includes("DEMOLISH") ||
          txt.includes("UNPERMITTED DEMO"))
      ) {
        hasActiveDemo311 = true;
      }
    }
  }
  if (asbMatches.length > 0) {
    const asbEnd = asbMatches[asbMatches.length - 1];
    if (asbEnd < today) {
      reasons.push(`TX DSHS asbestos abatement window ended ${asbEnd}`);
    }
  }
  if (hasStage1Or2) {
    reasons.push("COH Sewer Disconnection / Demolition permit activity logged (chk-14)");
  }
  if (hasActiveDemo311) {
    reasons.push("Houston 311 Dangerous Buildings / Demolition complaint logged (chk-13)");
  }
  const likely = Boolean(
    (asbMatches.length > 0 && reasons.some((r) => r.includes("TX DSHS")) && (hasStage1Or2 || hasActiveDemo311)) ||
      (hasStage1Or2 && hasActiveDemo311)
  );
  return {
    likelyDemolished: likely,
    reason: likely ? reasons.join("; ") : "",
  };
}

/**
 * Graduate a watched property to `trackerStatus = "Lost"` and link its Lost Houston catalog ID,
 * stamping `chk-13`, `chk-14`, and `chk-15` as `"Complete"` and preserving its 15-point case history.
 */
export function graduateWatchlistPropertyToLost(
  prop,
  {
    demolishedDate = "",
    lostHoustonId = "",
    summaryNote = "",
    reviewer = "PH Staff",
    nowIso = "",
  } = {}
) {
  const norm = normalizeWatchProperty(prop);
  if (!norm) return null;
  const ts = nowIso || new Date().toISOString();
  const dDate = String(demolishedDate || norm.demolishedDate || ts.slice(0, 10)).trim();
  const resolvedLostId = String(
    lostHoustonId || norm.lostHoustonId || buildDefaultLostHoustonId(norm)
  ).trim();

  norm.trackerStatus = "Lost";
  norm.demolishedDate = dDate;
  norm.lostHoustonId = resolvedLostId;
  norm.likelyDemolishedReviewNeeded = false;
  norm.likelyDemolishedReason = "";
  norm.keyDates = {
    ...(norm.keyDates || {}),
    expectedDemolition: `Demolished ${dDate} (Confirmed Lost)`,
  };
  const checkNote =
    summaryNote ||
    `Confirmed demolished (${dDate}) by ${reviewer}; graduated from active Watchlist to Lost Houston catalog (${resolvedLostId}).`;

  for (const rowId of ["chk-13", "chk-14", "chk-15"]) {
    const row = findChecklistRow(norm.checklist, rowId);
    if (row) {
      row.checks = Array.isArray(row.checks) ? row.checks : [];
      row.checks.push({
        date: dDate,
        result: checkNote,
        source: "manual",
        loggedAt: ts,
      });
      row.lastChecked = dDate;
      row.status = "Complete";
      row.statusChangedAt = ts;
      row.updatedAt = ts;
      row.humanStatusEdited = true;
    }
  }
  norm.humanEdited = true;
  norm.updatedAt = ts;
  norm.updatedBy = reviewer;
  rebuildFindingsLog(norm);
  return norm;
}

/**
 * Sort Watchlist properties strictly Tier 1 -> Tier 2 -> Tier 3 -> Tier 4, keeping completed
 * (Lost / Saved) and Archived (Tier 3 / Tier 4) entries below active watched properties.
 */
export function sortWatchedProperties(list = []) {
  const attentionOrder = { act: 0, watch: 1, record: 2 };
  const tierOrder = { "1": 0, "2": 1, "3": 2, "4": 3 };
  const inactiveRank = (p) => {
    const st = String(p?.trackerStatus || "");
    const adv = String(p?.advocacyStatus || "");
    const out = String(p?.outcome || "");
    if (isArchivedWatchlistStatus(st) || out === "not_relevant" || out === "no_longer_threatened") {
      return 2;
    }
    if (st === "Lost" || st === "Saved" || adv === "closed" || out === "lost" || out === "saved") {
      return 1;
    }
    return 0;
  };
  return (Array.isArray(list) ? list : []).slice().sort((a, b) => {
    const aInact = inactiveRank(a);
    const bInact = inactiveRank(b);
    if (aInact !== bInact) return aInact - bInact;
    const attA = attentionOrder[String(a?.attentionLevel || "")] ?? 9;
    const attB = attentionOrder[String(b?.attentionLevel || "")] ?? 9;
    if (attA !== attB && attA < 9 && attB < 9) return attA - attB;
    const ta = tierOrder[String(a?.tier || "1")] ?? 2;
    const tb = tierOrder[String(b?.tier || "1")] ?? 2;
    if (ta !== tb) return ta - tb;
    const addrA = String(a?.address || a?.propertyName || "");
    const addrB = String(b?.address || b?.propertyName || "");
    return addrA.localeCompare(addrB);
  });
}

/* ---------- Dangerous Buildings (DONDB*.csv) 4-Stage Countywide Cross-Checker ---------- */

export function parseCsvRfc4180(csvText = "") {
  const text = String(csvText || "").replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(cell);
      if (row.some((c) => String(c).trim() !== "")) {
        rows.push(row);
      }
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    if (row.some((c) => String(c).trim() !== "")) {
      rows.push(row);
    }
  }
  return rows;
}

export function normalizeDondbHcadId(rawVal = "") {
  const raw = String(rawVal ?? "").trim();
  const base = raw.replace(/^#/, "").split("#")[0].trim();
  if (!base || base === "0") {
    return { hcad: "", raw, warning: "" };
  }
  if (/^[+-]?\d+(?:\.\d+)?E[+-]?\d+$/i.test(base)) {
    return {
      hcad: "",
      raw,
      warning: `Scientific notation '${raw}' corrupted 13-digit HCAD precision; re-export Parcel.ParcelID as text.`,
    };
  }
  const digits = base.replace(/[-\s]/g, "");
  if (/^\d+$/.test(digits)) {
    if (/^0+$/.test(digits)) return { hcad: "", raw, warning: "" };
    if (digits.length >= 10 && digits.length <= 13) {
      return { hcad: digits.padStart(13, "0"), raw, warning: "" };
    }
    if (digits.length > 13) {
      return {
        hcad: "",
        raw,
        warning: `Non-HCAD (${digits.length}-digit) parcel identifier '${raw}'.`,
      };
    }
    return {
      hcad: "",
      raw,
      warning: `Short (${digits.length}-digit) parcel identifier '${raw}'.`,
    };
  }
  return { hcad: "", raw, warning: `Unrecognized parcel ID format '${raw}'.` };
}

function pointInRing(lng, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect =
      yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi || 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointInPolygonRings(lng, lat, rings) {
  if (!Array.isArray(rings) || rings.length === 0) return false;
  if (!pointInRing(lng, lat, rings[0])) return false;
  for (let k = 1; k < rings.length; k += 1) {
    if (pointInRing(lng, lat, rings[k])) return false;
  }
  return true;
}

export function pointInGeoJsonGeometry(lng, lat, geometry) {
  if (!geometry || !Number.isFinite(lng) || !Number.isFinite(lat)) return false;
  if (geometry.type === "Polygon") {
    return pointInPolygonRings(lng, lat, geometry.coordinates);
  }
  if (geometry.type === "MultiPolygon") {
    return (geometry.coordinates || []).some((poly) => pointInPolygonRings(lng, lat, poly));
  }
  return false;
}

function collapseStreetWhitespace(str = "") {
  return String(str || "")
    .toUpperCase()
    .replace(/[.,#]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseHouseAndStreet(rawAddress = "") {
  const norm = collapseStreetWhitespace(rawAddress);
  const m = norm.match(/^(\d+[A-Z]?)\s+(?:1\/2\s+)?(.+)$/);
  if (!m) return null;
  const houseNum = m[1];
  const digits = houseNum.replace(/\D/g, "");
  if (!digits || /^0+$/.test(digits)) return null;
  const streetFull = m[2].trim();
  const streetSimplified = collapseStreetWhitespace(
    simplifySearchAddress(`${houseNum} ${streetFull}`)
  ).replace(/^\d+[A-Z]?\s+/, "");
  return {
    houseNum,
    digits,
    shardKey: digits.slice(0, 2).padEnd(2, "0"),
    streetFull,
    streetSimplified,
  };
}

/**
 * Parse and cross-check a City of Houston Dangerous Buildings CSV (DONDB*.csv) across:
 *   Stage 1: RFC-4180 CSV parsing + 13-digit leading-zero HCAD normalization & precision warnings
 *   Stage 2: Watched Properties + Curated Overrides + Pilot Core HCAD building/parcel maps
 *   Stage 3: Grouped countywide address_shards/addr_<prefix2>.json + optional HCAD ArcGIS fallback
 *   Stage 4: overlays.json point-in-polygon & landmark matching -> Tier 1 / Tier 2 / Non-Historic
 */
export async function parseAndMatchDangerousBuildingsCsv(csvText, ctx = {}) {
  const grid = parseCsvRfc4180(csvText);
  if (grid.length < 2) {
    return {
      totalRows: 0,
      tier1: [],
      tier2: [],
      nonHistoric: [],
      warnings: [],
    };
  }

  const rawHeaders = grid[0].map((h) => String(h || "").trim().toLowerCase());
  const findCol = (predicates) => {
    for (const pred of predicates) {
      const idx = rawHeaders.findIndex(pred);
      if (idx >= 0) return idx;
    }
    return -1;
  };

  const idxCase = findCol([(h) => h === "casenumber", (h) => h.includes("case")]);
  const idxParcel = findCol([
    (h) => h === "parcel.parcelid",
    (h) => h.includes("parcelid") || h.includes("hcad") || h.includes("account"),
  ]);
  const idxAddr = findCol([
    (h) => h === "parcel.parcelname",
    (h) => h.includes("parcelname") || h.includes("address") || h.includes("situs"),
  ]);
  const idxSec = findCol([(h) => h === "parcel.section", (h) => h.includes("section")]);
  const idxArea = findCol([(h) => h === "parcel.area.code", (h) => h.includes("area")]);
  const idxState = findCol([
    (h) => h === "processstate.code",
    (h) => h.includes("processstate") || h.includes("status") || h.includes("state"),
  ]);

  const watchedList = Array.isArray(ctx.watchedProperties) ? ctx.watchedProperties : [];
  const watchedByHcad = new Map();
  const watchedBySimpleAddr = new Map();
  for (const wp of watchedList) {
    for (const hid of parseHcadAccountList(wp.hcadAccount || "").hcadIds) {
      watchedByHcad.set(hid, wp);
    }
    for (const a of [wp.address, ...(wp.secondaryAddresses || [])]) {
      const sa = collapseStreetWhitespace(simplifySearchAddress(a || ""));
      if (sa) watchedBySimpleAddr.set(sa, wp);
    }
  }

  const overridesObj = unwrapCuratedOverridesMap(ctx.curatedOverrides);
  const localHcadMap = ctx.localHcadMap instanceof Map ? ctx.localHcadMap : new Map();

  // Index point-based landmarks, Good Brick Awards, NRHP properties, and THC markers from overlays
  const overlays = ctx.overlays || {};
  const pointDesignationsByHcad = new Map();
  const pointDesignationsByAddr = new Map();
  const addPointOverlay = (fc, labelFn) => {
    for (const feat of fc?.features || []) {
      const p = feat?.properties || {};
      const lbl = labelFn(p);
      if (!lbl) continue;
      const hid = normalizeDondbHcadId(p.hcad_num || p.hcad || "").hcad;
      if (hid) {
        if (!pointDesignationsByHcad.has(hid)) pointDesignationsByHcad.set(hid, []);
        pointDesignationsByHcad.get(hid).push({ label: lbl, props: p, coords: feat.geometry?.coordinates });
      }
      const sa = collapseStreetWhitespace(simplifySearchAddress(p.address || ""));
      if (sa) {
        if (!pointDesignationsByAddr.has(sa)) pointDesignationsByAddr.set(sa, []);
        pointDesignationsByAddr.get(sa).push({ label: lbl, props: p, coords: feat.geometry?.coordinates });
      }
    }
  };

  addPointOverlay(overlays.landmarks, (p) =>
    p.designation ? `${p.designation}${p.name ? ": " + p.name : ""}` : `City Landmark${p.name ? ": " + p.name : ""}`
  );
  addPointOverlay(overlays.good_brick_awards, (p) =>
    `Good Brick Award${p.name || p.landmark_name ? ": " + (p.name || p.landmark_name) : ""}`
  );
  addPointOverlay(overlays.nrhp_properties, (p) =>
    `NRHP Listed${p.name ? ": " + p.name : ""}`
  );
  addPointOverlay(overlays.thc_markers, (p) =>
    `THC Historic Marker${p.name ? ": " + p.name : ""}`
  );

  // Stage 1: Parse rows and group required address_shards
  const parsedRows = [];
  const warnings = [];
  const neededShards = new Set();

  for (let rIdx = 1; rIdx < grid.length; rIdx += 1) {
    const row = grid[rIdx];
    const caseNumber = idxCase >= 0 ? String(row[idxCase] || "").trim() : `ROW-${rIdx}`;
    const rawParcel = idxParcel >= 0 ? String(row[idxParcel] || "").trim() : "";
    const rawAddress = idxAddr >= 0 ? String(row[idxAddr] || "").trim() : "";
    const section = idxSec >= 0 ? String(row[idxSec] || "").trim() : "";
    const areaCode = idxArea >= 0 ? String(row[idxArea] || "").trim() : "";
    const processState = idxState >= 0 ? String(row[idxState] || "").trim() : "";

    const hcadNorm = normalizeDondbHcadId(rawParcel);
    if (hcadNorm.warning) {
      warnings.push({
        rowNumber: rIdx + 1,
        caseNumber,
        rawParcel,
        address: rawAddress,
        warning: hcadNorm.warning,
      });
    }

    const addrParts = parseHouseAndStreet(rawAddress);
    if (addrParts) {
      neededShards.add(addrParts.shardKey);
    }

    parsedRows.push({
      rowNumber: rIdx + 1,
      caseNumber,
      rawParcel,
      hcad: hcadNorm.hcad,
      hcadWarning: hcadNorm.warning,
      address: rawAddress,
      addrParts,
      section,
      areaCode,
      processState,
    });
  }

  // Stage 3a: Batch-load required countywide address_shards once per 2-digit prefix
  const shardIndexes = new Map();
  if (typeof ctx.loadAddressShard === "function") {
    await Promise.all(
      Array.from(neededShards).map(async (shardKey) => {
        try {
          const rawShard = (await ctx.loadAddressShard(shardKey)) || {};
          const byCollapsedStreet = new Map();
          const bySimplifiedStreet = new Map();
          const byHcadInShard = new Map();

          for (const [streetKey, entries] of Object.entries(rawShard)) {
            const normStreet = collapseStreetWhitespace(streetKey);
            const simpStreet = collapseStreetWhitespace(
              simplifySearchAddress(`100 ${normStreet}`)
            ).replace(/^100\s+/, "");

            if (!byCollapsedStreet.has(normStreet)) byCollapsedStreet.set(normStreet, []);
            if (simpStreet && !bySimplifiedStreet.has(simpStreet)) {
              bySimplifiedStreet.set(simpStreet, []);
            }

            for (const tuple of Array.isArray(entries) ? entries : []) {
              const rec = {
                houseNum: String(tuple[0] || "").toUpperCase(),
                lng: Number(tuple[1]),
                lat: Number(tuple[2]),
                yearBuilt: Number(tuple[3]) || 0,
                hcad: normalizeDondbHcadId(tuple[4] || "").hcad,
                street: normStreet,
              };
              byCollapsedStreet.get(normStreet).push(rec);
              if (simpStreet) bySimplifiedStreet.get(simpStreet).push(rec);
              if (rec.hcad) {
                if (!byHcadInShard.has(rec.hcad)) byHcadInShard.set(rec.hcad, []);
                byHcadInShard.get(rec.hcad).push(rec);
              }
            }
          }
          shardIndexes.set(shardKey, {
            byCollapsedStreet,
            bySimplifiedStreet,
            byHcadInShard,
          });
        } catch (_err) {
          shardIndexes.set(shardKey, {
            byCollapsedStreet: new Map(),
            bySimplifiedStreet: new Map(),
            byHcadInShard: new Map(),
          });
        }
      })
    );
  }

  // First pass enrichment across local maps + address_shards
  const unresolvedHcads = new Set();
  for (const item of parsedRows) {
    const validYears = [];
    const addYear = (y) => {
      const n = Number(y);
      if (Number.isFinite(n) && n >= 1836 && n <= 2035) validYears.push(Math.trunc(n));
    };

    let lng = null;
    let lat = null;
    let resolvedHcad = item.hcad;
    let resolvedAddr = item.address;
    let buildingName = "";
    const designations = [];

    const ov = resolvedHcad && overridesObj[resolvedHcad] ? overridesObj[resolvedHcad] : null;
    if (ov) {
      addYear(ov.year_built);
      if (ov.landmark_name) {
        buildingName = ov.landmark_name;
        designations.push(`City Landmark: ${ov.landmark_name}`);
      }
      if (ov.historic_district) {
        designations.push(`City Historic District: ${ov.historic_district}`);
      }
      if (ov.good_brick_summary) {
        designations.push("Good Brick Award");
      }
      if (ov.address && (!resolvedAddr || /^0\s+/i.test(resolvedAddr))) {
        resolvedAddr = ov.address;
      }
    }

    const loc = resolvedHcad ? localHcadMap.get(resolvedHcad) : null;
    if (loc) {
      for (const y of loc.allYears || [loc.yearBuilt]) addYear(y);
      if (Number.isFinite(loc.lng) && Number.isFinite(loc.lat)) {
        lng = loc.lng;
        lat = loc.lat;
      }
      if (loc.buildingName && !buildingName) buildingName = loc.buildingName;
      if (loc.historicDistrict) {
        designations.push(`City Historic District: ${loc.historicDistrict}`);
      }
      if (loc.landmarkName) {
        designations.push(`City Landmark: ${loc.landmarkName}`);
      }
      if (loc.address && (!resolvedAddr || /^0\s+/i.test(resolvedAddr))) {
        resolvedAddr = loc.address;
      }
    }

    if (item.addrParts && shardIndexes.has(item.addrParts.shardKey)) {
      const sIdx = shardIndexes.get(item.addrParts.shardKey);
      let candidates = [];
      if (resolvedHcad && sIdx.byHcadInShard.has(resolvedHcad)) {
        candidates = sIdx.byHcadInShard.get(resolvedHcad);
      } else {
        const exactStreet = sIdx.byCollapsedStreet.get(item.addrParts.streetFull) || [];
        candidates = exactStreet.filter((c) => c.houseNum === item.addrParts.houseNum);
        if (candidates.length === 0 && item.addrParts.streetSimplified) {
          const simpMatches =
            sIdx.bySimplifiedStreet.get(item.addrParts.streetSimplified) || [];
          candidates = simpMatches.filter((c) => c.houseNum === item.addrParts.houseNum);
        }
      }
      for (const c of candidates) {
        addYear(c.yearBuilt);
        if (!resolvedHcad && c.hcad) resolvedHcad = c.hcad;
        if (lng === null && Number.isFinite(c.lng) && Number.isFinite(c.lat)) {
          lng = c.lng;
          lat = c.lat;
        }
      }
    }

    if (resolvedHcad && validYears.length === 0 && lng === null) {
      unresolvedHcads.add(resolvedHcad);
    }

    item._Work = {
      resolvedHcad,
      resolvedAddr,
      buildingName,
      validYears,
      lng,
      lat,
      designations,
    };
  }

  // Stage 3b: Optional batched HCAD fallback for HCAD-only misses (e.g. "0 HARRIS ST")
  if (unresolvedHcads.size > 0 && typeof ctx.lookupHcadAccounts === "function") {
    try {
      const fallbackMap = (await ctx.lookupHcadAccounts(Array.from(unresolvedHcads))) || {};
      for (const item of parsedRows) {
        const w = item._Work;
        const fb = w.resolvedHcad ? fallbackMap[w.resolvedHcad] : null;
        if (!fb) continue;
        const n = Number(fb.yearBuilt);
        if (Number.isFinite(n) && n >= 1836 && n <= 2035) w.validYears.push(Math.trunc(n));
        if (w.lng === null && Number.isFinite(fb.lng) && Number.isFinite(fb.lat)) {
          w.lng = fb.lng;
          w.lat = fb.lat;
        }
        if (fb.address && (!w.resolvedAddr || /^0\s+/i.test(w.resolvedAddr))) {
          w.resolvedAddr = fb.address;
        }
      }
    } catch (_e) {
      // Graceful degradation when offline
    }
  }

  // Stage 4: Spatial overlay checks & priority tier classification
  const tier1 = [];
  const tier2 = [];
  const nonHistoric = [];

  const checkPolygonOverlay = (lng, lat, fc, prefix) => {
    if (!Number.isFinite(lng) || !Number.isFinite(lat) || !fc?.features) return [];
    const hits = [];
    for (const feat of fc.features) {
      if (pointInGeoJsonGeometry(lng, lat, feat.geometry)) {
        const nm = feat.properties?.name || feat.properties?.raw_name || "Unnamed";
        hits.push(`${prefix}: ${nm}`);
      }
    }
    return hits;
  };

  for (const item of parsedRows) {
    const w = item._Work;
    const simpAddr = collapseStreetWhitespace(simplifySearchAddress(w.resolvedAddr || ""));

    const watchedHit =
      (w.resolvedHcad && watchedByHcad.get(w.resolvedHcad)) ||
      (simpAddr && watchedBySimpleAddr.get(simpAddr)) ||
      null;

    const ptHits = [
      ...(w.resolvedHcad ? pointDesignationsByHcad.get(w.resolvedHcad) || [] : []),
      ...(simpAddr ? pointDesignationsByAddr.get(simpAddr) || [] : []),
    ];
    for (const ph of ptHits) {
      w.designations.push(ph.label);
      if (!w.buildingName && (ph.props?.name || ph.props?.landmark_name)) {
        w.buildingName = ph.props.name || ph.props.landmark_name;
      }
      if (ph.props?.year_built) {
        const py = Number(ph.props.year_built);
        if (Number.isFinite(py) && py >= 1836 && py <= 2035) w.validYears.push(Math.trunc(py));
      }
      if (w.lng === null && Array.isArray(ph.coords) && ph.coords.length >= 2) {
        w.lng = Number(ph.coords[0]);
        w.lat = Number(ph.coords[1]);
      }
    }

    const hdHits = checkPolygonOverlay(
      w.lng,
      w.lat,
      overlays.historic_districts,
      "City Historic District"
    );
    const herHits = checkPolygonOverlay(
      w.lng,
      w.lat,
      overlays.heritage_districts,
      "Heritage District"
    );
    const nrhpDistHits = checkPolygonOverlay(
      w.lng,
      w.lat,
      overlays.nrhp_districts,
      "NRHP Historic District"
    );
    const potDistHits = checkPolygonOverlay(
      w.lng,
      w.lat,
      overlays.potential_historic_districts,
      "Potential Historic District"
    );

    const hardDesignations = uniqueNonEmptyStrings([
      ...w.designations,
      ...hdHits,
      ...herHits,
      ...nrhpDistHits,
    ]);
    const potentialDesignations = uniqueNonEmptyStrings(potDistHits);

    const sortedYears = Array.from(new Set(w.validYears)).sort((a, b) => a - b);
    const yearBuilt = sortedYears.length > 0 ? sortedYears[0] : 0;

    let bucket = "nonHistoric";
    const reasons = [];
    if (watchedHit) {
      bucket = "tier1";
      reasons.push(`Active Watchlist Property (${watchedHit.propertyName})`);
    }
    if (hardDesignations.length > 0) {
      bucket = "tier1";
      reasons.push(...hardDesignations);
    }
    if (yearBuilt >= 1836 && yearBuilt <= 1940) {
      bucket = "tier1";
      reasons.push(`Pre-1940 structure (Built ${yearBuilt})`);
    }

    if (bucket !== "tier1") {
      if (potentialDesignations.length > 0) {
        bucket = "tier2";
        reasons.push(...potentialDesignations);
      }
      if (yearBuilt >= 1941 && yearBuilt <= 1976) {
        bucket = "tier2";
        reasons.push(`1941-1976 historic-age structure (Built ${yearBuilt})`);
      }
    } else if (potentialDesignations.length > 0) {
      reasons.push(...potentialDesignations);
    }

    const record = {
      rowNumber: item.rowNumber,
      caseNumber: item.caseNumber,
      hcad: w.resolvedHcad,
      rawParcel: item.rawParcel,
      hcadWarning: item.hcadWarning,
      address: w.resolvedAddr || item.address,
      buildingName: w.buildingName || watchedHit?.propertyName || "",
      yearBuilt,
      allYearsBuilt: sortedYears,
      section: item.section,
      areaCode: item.areaCode,
      processState: item.processState,
      watchedPropertyId: watchedHit?.id || "",
      designations: uniqueNonEmptyStrings([...hardDesignations, ...potentialDesignations]),
      reasons: uniqueNonEmptyStrings(reasons),
      lng: w.lng,
      lat: w.lat,
      tier: bucket === "tier1" ? "1" : bucket === "tier2" ? "2" : "",
    };

    if (bucket === "tier1") tier1.push(record);
    else if (bucket === "tier2") tier2.push(record);
    else nonHistoric.push(record);
  }

  const byAgeAsc = (a, b) =>
    (a.yearBuilt || 9999) - (b.yearBuilt || 9999) ||
    String(a.address).localeCompare(String(b.address));
  tier1.sort(byAgeAsc);
  tier2.sort(byAgeAsc);

  return {
    totalRows: parsedRows.length,
    tier1,
    tier2,
    nonHistoric,
    warnings,
  };
}

export function buildDangerousBuildingsNotificationText(matches = []) {
  const items = Array.isArray(matches) ? matches : [];
  const lines = [
    "City of Houston Department of Neighborhoods - Dangerous Buildings Team:",
    "",
    "Preservation Houston cross-checked the latest Dangerous Buildings (DONDB) case list against City Landmarks, Historic Districts, National Register listings, and pre-1976 historic structures. Please flag the following properties for historic-preservation review prior to any demolition order:",
    "",
  ];
  for (const m of items) {
    const parts = [
      `- Case ${m.caseNumber || "N/A"}: ${m.address || "Address N/A"}`,
      m.buildingName ? `(${m.buildingName})` : "",
      m.hcad ? `| HCAD ${m.hcad}` : "",
      m.yearBuilt ? `| Built ${m.yearBuilt}` : "",
      m.processState ? `| State: ${m.processState}` : "",
      m.reasons?.length ? `| Significance: ${m.reasons.join("; ")}` : "",
    ].filter(Boolean);
    lines.push(parts.join(" "));
  }
  lines.push("", "Thank you,", "Preservation Houston");
  return lines.join("\n");
}
