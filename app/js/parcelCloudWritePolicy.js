/**
 * Pure, Stateless Cloud `Parcels` Write Policy & Commit Planners (`parcelCloudWritePolicy.js`).
 *
 * Lower-layer zero-DOM, zero-HTML policy module depending strictly downward on
 * `parcelMonitoringModel.js`, `parcelDesignationPolicy.js`, `yearBuiltStateHelpers.js`, and
 * `parcelIdentityPolicy.js` (mirroring `parcelDesignationPolicy.js`).
 *
 * Isolates all shared-parcel (`CAMPUS:*` and non-campus multi-HCAD assemblage), pre-hydration
 * (`!rawCloud`), construction-year, designation, Priority Area (`replace_area_ids`), threat-stage,
 * and optimistic-cache commit guards so both `monitoringSyncOrchestrator.js` and
 * `app/plat-monitor.html` share one auditable stateless contract.
 */

import {
  CLEARED_YEAR_BUILT_SENTINEL,
  classifyProtectionLevel,
  deriveLegacyTierFromParcel,
  isCampusParcelId,
  isExplicitClearedAreaIds,
  isExplicitClearedYearBuilt,
  normalizeHcad13,
  parseRelatedHcads,
  parseStandingYear,
  PROTECTION_LEVEL_RANKS,
  resolveMergedAreaIds,
  sanitizeMonitoringText,
} from "./parcelMonitoringModel.js?v=20261209a";
import {
  isUncheckedDesignation,
  resolveParcelDesignationState,
} from "./parcelDesignationPolicy.js?v=20261209a";
import {
  extractStandingYear,
  extractStandingYearOrDecade,
  extractWatchPropUnblockedStandingYear,
  isReviewYearCleared,
  isWatchPropertyYearCleared,
  normalizeNonZeroYearText,
} from "./yearBuiltStateHelpers.js?v=20261209a";
import {
  asPlainObject,
  canReuseWatchlistMetadataForAgenda,
  cloudParcelHasSiblingHcadsOutsideWatch,
  doesHcadSetCover,
  getCloudParcelMemberHcads,
  hasHcadsOutsideSet,
  hasOverlappingHcads,
  hasUncoveredSiblingHcads,
  isExplicitCampusIdentity,
  resolveAgendaEffectiveHcads,
  resolveCloudSyncHcadFields,
  resolveWatchPropParcelId,
  resolveWatchlistMemberHcads,
  resolveWatchlistSpatialAreaInputs,
} from "./parcelIdentityPolicy.js?v=20261209a";

/**
 * Resolve orthogonal cloud/campus member HCADs and standing construction-year primitives for
 * `parcelId` so callers can compose campus-only vs. non-campus Watchlist fallback without
 * control flags or duplicate extraction.
 */
function resolveParcelStandingContext({
  parcelId = "",
  rawCloudParcel = null,
  watchProp = null,
  campusIndex = null,
} = {}) {
  const isCampus = isCampusParcelId(parcelId);
  const cloudMembers = isCampus
    ? resolveWatchlistMemberHcads(parcelId, watchProp?.hcadAccount || "", campusIndex, rawCloudParcel)
    : getCloudParcelMemberHcads(rawCloudParcel);
  return {
    isCampus,
    cloudMembers,
    cloudStandingYr: parseStandingYear(rawCloudParcel?.year_built),
    unhydratedWatchStandingYr: !rawCloudParcel
      ? extractWatchPropUnblockedStandingYear(watchProp, null)
      : 0,
  };
}

function doesWatchPropTargetSameParcelId(
  watchProp = null,
  parcelId = "",
  { campusIndex = null } = {}
) {
  if (!watchProp || !parcelId) return false;
  const cleanPid = sanitizeMonitoringText(parcelId);
  const pidHcad13 = normalizeHcad13(cleanPid);
  const watchHcads = parseRelatedHcads(watchProp.hcadAccount || "");
  const watchPid = resolveWatchPropParcelId(watchProp, campusIndex);
  return Boolean(watchPid === cleanPid || (pidHcad13 && watchHcads.includes(pidHcad13)));
}

function shouldPreserveNarrowerHydratedCloudYear({
  rawCloud,
  parcelMembers,
  agendaHcads,
  existingStandingYear,
  patchYear,
  review,
  siteDemo,
}) {
  if (!rawCloud || existingStandingYear <= 0 || patchYear === undefined) return false;
  const fallbackStandingPatchYear = parseStandingYear(patchYear);
  const patchWouldRegress =
    fallbackStandingPatchYear === 0 || fallbackStandingPatchYear > existingStandingYear;
  const provenDemolished = Boolean(
    siteDemo?.anyDemolished && doesHcadSetCover(siteDemo.demolishedIds, parcelMembers)
  );
  return (
    patchWouldRegress &&
    !provenDemolished &&
    !isReviewYearCleared(review) &&
    !normalizeNonZeroYearText(review?.yearBuilt) &&
    !doesHcadSetCover(parcelMembers, agendaHcads) &&
    hasOverlappingHcads(parcelMembers, agendaHcads)
  );
}

/**
 * Guard Agenda-mode cloud `Parcels.year_built` writes against two cross-lot corruption cases:
 *   1. Uncovered members on `CAMPUS:*` (including 0-HCAD, 1-HCAD, unparceled, disjoint, or
 *      unhydrated campus targets) or shared non-campus multi-HCAD cloud rows: prevents single-lot
 *      or unparceled plats from wiping, unsetting, or overwriting an older historic year while
 *      still permitting older-year restorations or writing a standing year onto an unset/cleared
 *      cloud row.
 *   2. Multi-HCAD Agenda expansion overlapping a narrower already-researched hydrated cloud parcel:
 *      prevents an unedited, non-cleared review from erasing or regressing the narrower parcel's
 *      standing `year_built` unless `siteDemo` proves every member of the narrower cloud row is
 *      demolished.
 *
 * @returns {(number|string|undefined)} Returns `undefined` for unhydrated shared targets whose
 *   live server year cannot be safely overwritten so callers omit `year_built` from cloud patches.
 */
export function resolveSafeAgendaCloudPatchYear({
  platItem = null,
  review = null,
  assessment = null,
  patchYear = "",
  linkedWatchProp = null,
  siteDemo = null,
  campusIndex = null,
} = {}) {
  const pid = sanitizeMonitoringText(assessment?.parcelId || "");
  if (!pid) return patchYear;
  const rawCloud = assessment?.rawCloudParcel || null;
  const agendaHcads = platItem ? resolveAgendaEffectiveHcads(platItem, review) : [];
  const rawLinkedWatch = linkedWatchProp || assessment?.linkedWatchProp || null;
  const effectiveStandingWatch = doesWatchPropTargetSameParcelId(rawLinkedWatch, pid, {
    campusIndex,
  })
    ? rawLinkedWatch
    : null;
  const { isCampus, cloudMembers, cloudStandingYr, unhydratedWatchStandingYr } =
    resolveParcelStandingContext({
      parcelId: pid,
      rawCloudParcel: rawCloud,
      watchProp: effectiveStandingWatch,
      campusIndex,
    });
  const parcelMembers =
    !isCampus && !rawCloud
      ? parseRelatedHcads(effectiveStandingWatch?.hcadAccount || "")
      : cloudMembers;
  const existingStandingYear = cloudStandingYr || unhydratedWatchStandingYr;
  if (isCampus && !rawCloud && parcelMembers.length === 0) {
    return undefined;
  }
  // Unlike isAgendaCloudParcelSharedWithSiblings (which unconditionally protects CAMPUS:*
  // address/designation/area metadata), year_built evaluates strict HCAD coverage so wider
  // Agenda demolitions covering every narrower hydrated CAMPUS:* member can update the standing
  // year while unhydrated, 0-HCAD, unparceled, and disjoint CAMPUS:* rows remain protected.
  const hasUncoveredMembers = isCampus
    ? !rawCloud ||
      parcelMembers.length === 0 ||
      hasHcadsOutsideSet(parcelMembers, agendaHcads, { treatEmptyCoveredAsUncovered: true })
    : hasUncoveredSiblingHcads(parcelMembers, agendaHcads, {
        treatEmptyCoveredAsUncovered: true,
      });
  if (!hasUncoveredMembers) {
    if (
      shouldPreserveNarrowerHydratedCloudYear({
        rawCloud,
        parcelMembers,
        agendaHcads,
        existingStandingYear,
        patchYear,
        review,
        siteDemo,
      })
    ) {
      return rawCloud.year_built;
    }
    return patchYear;
  }
  const preservedParcelYear = rawCloud ? rawCloud.year_built : existingStandingYear || "";
  const standingPatchYear = parseStandingYear(patchYear);
  if (standingPatchYear > 0) {
    const watchDecadeStartYr =
      isCampus ||
      !rawCloud ||
      !cloudParcelHasSiblingHcadsOutsideWatch(rawCloud, effectiveStandingWatch)
        ? extractWatchPropUnblockedStandingYear(effectiveStandingWatch, rawCloud, {
            includeDecades: true,
          })
        : 0;
    const effectiveStandingFloor = existingStandingYear || watchDecadeStartYr;
    if (!effectiveStandingFloor && !rawCloud) {
      return undefined;
    }
    if (!effectiveStandingFloor || standingPatchYear <= effectiveStandingFloor) {
      return patchYear;
    }
    return preservedParcelYear;
  }
  return !rawCloud && !existingStandingYear ? undefined : preservedParcelYear;
}

function formatNormalizedCloudDesignationFields(parcel = null) {
  const derivedSummary = sanitizeMonitoringText(parcel?.designation_summary || "");
  const derivedProtRaw = sanitizeMonitoringText(parcel?.protection_level || "").toLowerCase();
  const derivedProt = Object.prototype.hasOwnProperty.call(PROTECTION_LEVEL_RANKS, derivedProtRaw)
    ? derivedProtRaw
    : classifyProtectionLevel(derivedSummary);
  return {
    designation_summary: derivedSummary,
    protection_level: derivedProt,
  };
}

function formatAssessmentCloudAreaFields(assessment = null, { omitAreaIds = false } = {}) {
  const resolvedSuperN = sanitizeMonitoringText(assessment?.superNeighborhood || "");
  const parcelAreaIds = omitAreaIds ? "" : sanitizeMonitoringText(assessment?.parcel?.area_ids || "");
  const parcelSubdiv = sanitizeMonitoringText(assessment?.parcel?.subdivision_name || "");
  return {
    ...(parcelSubdiv ? { subdivision_name: parcelSubdiv } : {}),
    ...(parcelAreaIds ? { area_ids: parcelAreaIds } : {}),
    ...(resolvedSuperN ? { super_neighborhood: resolvedSuperN } : {}),
  };
}

function isAgendaCloudParcelSharedWithSiblings({
  platItem = null,
  review = null,
  assessment = null,
  linkedWatchProp = null,
  campusIndex = null,
} = {}) {
  const rawCloud = assessment?.rawCloudParcel || null;
  const pid = sanitizeMonitoringText(assessment?.parcelId || rawCloud?.parcel_id || "");
  const agendaHcads = platItem ? resolveAgendaEffectiveHcads(platItem, review) : [];
  // CAMPUS:* rows stay unconditionally shared for single-lot address, designation, and area
  // metadata (unlike resolveSafeAgendaCloudPatchYear, which uses strict HCAD coverage for year_built).
  if (isCampusParcelId(pid)) return true;
  if (rawCloud) {
    return hasUncoveredSiblingHcads(getCloudParcelMemberHcads(rawCloud), agendaHcads, {
      treatEmptyCoveredAsUncovered: true,
    });
  }
  const candWatch =
    linkedWatchProp || assessment?.linkedWatchProp || assessment?.compatibleWatchProp || null;
  if (
    candWatch &&
    doesWatchPropTargetSameParcelId(candWatch, pid, {
      campusIndex,
    })
  ) {
    const watchHcads = parseRelatedHcads(candWatch.hcadAccount || "");
    if (
      watchHcads.length > 0 &&
      hasUncoveredSiblingHcads(watchHcads, agendaHcads, {
        treatEmptyCoveredAsUncovered: true,
      })
    ) {
      return true;
    }
  }
  return false;
}

function isWatchlistCloudParcelSharedWithSiblings({
  watchProp = null,
  parcelId = "",
  rawCloudParcel = null,
} = {}) {
  const pid = sanitizeMonitoringText(parcelId || rawCloudParcel?.parcel_id || "");
  const isNonCampusTargetingCampus = Boolean(
    isCampusParcelId(pid) && !isExplicitCampusIdentity(watchProp || {})
  );
  const hasUncoveredSiblings = Boolean(
    rawCloudParcel && cloudParcelHasSiblingHcadsOutsideWatch(rawCloudParcel, watchProp)
  );
  return isNonCampusTargetingCampus || hasUncoveredSiblings;
}

function isSharedParcelTarget({
  platItem = null,
  review = null,
  watchProp = null,
  linkedWatchProp = null,
  assessment = null,
  parcelId = "",
  rawCloudParcel = null,
  campusIndex = null,
} = {}) {
  const rawCloud = rawCloudParcel || assessment?.rawCloudParcel || null;
  const pid = sanitizeMonitoringText(parcelId || assessment?.parcelId || rawCloud?.parcel_id || "");
  return platItem
    ? isAgendaCloudParcelSharedWithSiblings({
        platItem,
        review,
        assessment: assessment || { parcelId: pid, rawCloudParcel: rawCloud },
        linkedWatchProp: linkedWatchProp || watchProp || assessment?.linkedWatchProp || null,
        campusIndex,
      })
    : isWatchlistCloudParcelSharedWithSiblings({
        watchProp: watchProp || linkedWatchProp || null,
        parcelId: pid,
        rawCloudParcel: rawCloud,
      });
}

function hasActiveCloudAreaIds(rawCloud = null) {
  const raw = sanitizeMonitoringText(rawCloud?.area_ids || "");
  return Boolean(raw && !isExplicitClearedAreaIds(raw));
}

function shouldAllowPersistedNeighborhoodReplace(watchProp = null, rawCloud = null) {
  return Boolean(watchProp?.neighborhoodEditedByHuman && rawCloud && !hasActiveCloudAreaIds(rawCloud));
}

const SHARED_PARCEL_SINGLE_LOT_KEYS = Object.freeze([
  "year_built",
  "hcad_num",
  "related_hcads",
  "primary_address",
  "building_name",
  "designation_summary",
  "protection_level",
  "area_ids",
  "super_neighborhood",
  "neighborhood",
  "subdivision_name",
  "replace_area_ids",
]);

/**
 * Canonical single-lot and threat-stage keys stripped from caller-supplied patches targeting an
 * unhydrated shared parcel (`CAMPUS:*` or multi-HCAD assemblage) so `Code.cjs` preserves live
 * server rows before hydration.
 */
const UNHYDRATED_SHARED_PARCEL_STRIP_KEYS = Object.freeze([
  "threat_stage",
  ...SHARED_PARCEL_SINGLE_LOT_KEYS,
]);

function redactSharedParcelPatchKeys(patch = {}, keys = UNHYDRATED_SHARED_PARCEL_STRIP_KEYS) {
  const out = { ...asPlainObject(patch) };
  for (const k of keys) {
    delete out[k];
  }
  return out;
}

/**
 * Narrow shared-parcel (`CAMPUS:*`, multi-HCAD uncovered sibling, and pre-hydration) guard and
 * HCAD/address resolver shared across cloud `Parcels` write and cache paths.
 *
 * Computes `isShared` once without constructing designation or Priority Area payloads. When
 * `isSharedUnhydrated` is true (`isShared && !rawCloud`), returns blank `hcad_num`,
 * `related_hcads`, and `primary_address` so callers omit single-lot columns or short-circuit.
 */
export function resolveSharedParcelHcadGuard({
  platItem = null,
  review = null,
  watchProp = null,
  linkedWatchProp = null,
  assessment = null,
  effectiveHcads = null,
  campusIndex = null,
} = {}) {
  const rawCloud = assessment?.rawCloudParcel || null;
  const parcelId = sanitizeMonitoringText(assessment?.parcelId || rawCloud?.parcel_id || "");
  const isAgenda = Boolean(platItem);
  const isShared = isSharedParcelTarget({
    platItem,
    review,
    watchProp,
    linkedWatchProp,
    assessment,
    parcelId,
    rawCloudParcel: rawCloud,
    campusIndex,
  });
  const isSharedUnhydrated = Boolean(isShared && !rawCloud);
  if (isSharedUnhydrated) {
    return {
      parcelId,
      rawCloud: null,
      isShared: true,
      isSharedUnhydrated: true,
      hcad_num: "",
      related_hcads: "",
      primary_address: "",
    };
  }
  const resolvedEffectiveHcads = Array.isArray(effectiveHcads)
    ? effectiveHcads
    : isAgenda
      ? resolveAgendaEffectiveHcads(platItem, review)
      : parseRelatedHcads(watchProp?.hcadAccount || "");
  const { hcad_num, related_hcads } = resolveCloudSyncHcadFields({
    parcelId,
    effectiveHcads: resolvedEffectiveHcads,
    rawCloudParcel: rawCloud,
    fallbackHcadNum: assessment?.parcel?.hcad_num || "",
    fallbackRelatedHcads: assessment?.parcel?.related_hcads || "",
    campusIndex,
  });
  const primary_address = isAgenda
    ? isShared
      ? sanitizeMonitoringText(rawCloud?.primary_address || "")
      : sanitizeMonitoringText(
          review?.address ||
            rawCloud?.primary_address ||
            platItem?.atlas?.primaryAddress ||
            assessment?.parcel?.primary_address ||
            ""
        )
    : isShared
      ? sanitizeMonitoringText(rawCloud?.primary_address || "")
      : sanitizeMonitoringText(watchProp?.address || assessment?.parcel?.primary_address || "");
  return {
    parcelId,
    rawCloud,
    isShared,
    isSharedUnhydrated: false,
    hcad_num,
    related_hcads,
    primary_address,
  };
}

function assertValidCloudYearPolicy(yearPolicy) {
  if (yearPolicy === null || yearPolicy === undefined) return;
  if (
    typeof yearPolicy !== "object" ||
    Array.isArray(yearPolicy) ||
    (yearPolicy.mode !== "trusted" && yearPolicy.mode !== "guarded")
  ) {
    const detail =
      yearPolicy && typeof yearPolicy === "object" && !Array.isArray(yearPolicy)
        ? `mode ${String(yearPolicy.mode)}`
        : typeof yearPolicy;
    throw new RangeError(`Unsupported cloud yearPolicy: ${detail}`);
  }
}

function resolveGuardedCloudPatchYear({
  isAgenda,
  isShared,
  rawCloud,
  platItem,
  review,
  assessment,
  linkedWatchProp,
  campusIndex,
  yearPolicy,
}) {
  if (yearPolicy === null || yearPolicy === undefined) {
    return undefined;
  }
  if (yearPolicy.mode === "trusted") {
    return !rawCloud && yearPolicy.year === "" ? undefined : yearPolicy.year;
  }
  const inputYear =
    yearPolicy.year !== undefined
      ? yearPolicy.year
      : typeof yearPolicy.resolveFallbackYear === "function"
        ? yearPolicy.resolveFallbackYear()
        : undefined;
  let safeYear = inputYear;
  if (rawCloud && inputYear !== undefined) {
    if (isAgenda) {
      safeYear = resolveSafeAgendaCloudPatchYear({
        platItem,
        review,
        assessment,
        patchYear: inputYear,
        siteDemo: yearPolicy.siteDemo || null,
        linkedWatchProp,
        campusIndex,
      });
    } else if (isShared) {
      safeYear = rawCloud.year_built;
    }
  }
  return !rawCloud && safeYear === "" ? undefined : safeYear;
}

/**
 * Plan safe cloud `Parcels` write fields for Agenda (`Boolean(platItem)`) or Watchlist mode.
 *
 * - Validates `yearPolicy` eagerly (before any short-circuit): any non-null/non-undefined value
 *   must be a plain object with `mode: "trusted"` or `mode: "guarded"`.
 * - On unhydrated shared rows (`isSharedUnhydrated`), strips single-lot, area, designation, and
 *   `threat_stage` keys from `extraPatch` and short-circuits before evaluating `yearPolicy`.
 * - Resolves construction year strictly through `yearPolicy` (always redacting `year_built` from
 *   `extraPatch`): `{ mode: "trusted", year }` for pre-guarded writes, or
 *   `{ mode: "guarded", year, resolveFallbackYear, siteDemo }` for guarded writes. Omitting
 *   `yearPolicy` or resolving `undefined` omits `year_built` from `patchFields`.
 * - On hydrated shared rows, preserves cloud `primary_address` and `building_name` and redacts
 *   single-lot overrides from `extraPatch`. On unhydrated non-shared rows, omits blank `year_built`,
 *   fallback `threatStage`, client-inferred `area_ids`, and unedited empty designations.
 * - Emits authoritative `parcel_id` whenever `extraPatch` is provided and returns post-redaction
 *   `effectiveExtraPatch` for downstream commit planning.
 *
 * @param {Object} [params]
 * @param {Object|null} [params.platItem=null] Agenda plat item (presence selects Agenda mode).
 * @param {Object|null} [params.review=null] Agenda review paired with `platItem`.
 * @param {Object|null} [params.watchProp=null] Standalone Watchlist dossier (Watchlist mode only).
 * @param {Object|null} [params.linkedWatchProp=null] Linked Watchlist dossier for Agenda shared-row checks.
 * @param {Object|null} [params.assessment=null] Resolved effective parcel assessment.
 * @param {string[]|null} [params.effectiveHcads=null] Optional pre-parsed effective HCAD list.
 * @param {({ mode: "trusted", year?: (number|string) }|{ mode: "guarded", year?: (number|string), resolveFallbackYear?: Function, siteDemo?: Object|null }|null)} [params.yearPolicy=null]
 *   Explicit construction-year write policy; `null`/omitted omits `year_built`.
 * @param {(number|undefined)} [params.threatStage=undefined] Fallback `threat_stage` emitted only when hydrated.
 * @param {boolean} [params.includeWatchProp=true] Whether compatible Watchlist area metadata may apply in Agenda mode.
 * @param {boolean} [params.replaceAreaIds=false] Explicit human neighborhood replacement flag.
 * @param {boolean} [params.designationEdited=false] Whether the caller edited designation/protection fields.
 * @param {Map<string, Object>|Object|null} [params.areasById=null] Priority/Candidate Areas lookup map.
 * @param {Object|null} [params.campusIndex=null] Indexed campus parcel lookup map.
 * @param {boolean} [params.includeBuildingName=true] Whether to include `building_name` in `patchFields`.
 * @param {Object|null} [params.extraPatch=null] Caller decision/pointer/override fields to redact and merge.
 * @returns {{ isShared: boolean, isSharedUnhydrated: boolean, effectiveExtraPatch: Object, patchFields: Object, existingParcelBaseline: Object|null }}
 * @throws {RangeError} When `yearPolicy` is non-null/non-undefined and not a plain object with `mode` `"trusted"` or `"guarded"`.
 */
export function resolveSafeParcelCloudWriteFields({
  platItem = null,
  review = null,
  watchProp = null,
  linkedWatchProp = null,
  assessment = null,
  effectiveHcads = null,
  yearPolicy = null,
  threatStage = undefined,
  includeWatchProp = true,
  replaceAreaIds = false,
  designationEdited = false,
  areasById = null,
  campusIndex = null,
  includeBuildingName = true,
  actorRole = "staff",
  extraPatch = null,
} = {}) {
  assertValidCloudYearPolicy(yearPolicy);
  const isAgenda = Boolean(platItem);
  const includeParcelId = Boolean(extraPatch);
  const resolvedLinkedWatch = isAgenda
    ? linkedWatchProp || assessment?.linkedWatchProp || null
    : null;
  const guard = resolveSharedParcelHcadGuard({
    platItem: isAgenda ? platItem : null,
    review: isAgenda ? review : null,
    watchProp: isAgenda ? null : watchProp,
    linkedWatchProp: resolvedLinkedWatch,
    assessment,
    effectiveHcads,
    campusIndex,
  });
  if (guard.isSharedUnhydrated) {
    const baseline = redactSharedParcelPatchKeys(assessment?.parcel, SHARED_PARCEL_SINGLE_LOT_KEYS);
    baseline.parcel_id = guard.parcelId || baseline.parcel_id || "";
    baseline.campus_group_id =
      baseline.campus_group_id || (isCampusParcelId(guard.parcelId) ? guard.parcelId : "");
    const safeExtra = extraPatch
      ? redactSharedParcelPatchKeys(extraPatch, UNHYDRATED_SHARED_PARCEL_STRIP_KEYS)
      : {};
    return {
      isShared: true,
      isSharedUnhydrated: true,
      effectiveExtraPatch: safeExtra,
      patchFields: {
        ...safeExtra,
        ...(includeParcelId && guard.parcelId ? { parcel_id: guard.parcelId } : {}),
      },
      existingParcelBaseline: baseline,
    };
  }
  const { rawCloud, isShared, hcad_num, related_hcads, primary_address: safeAddr } = guard;
  const safeBldName = includeBuildingName
    ? isShared
      ? sanitizeMonitoringText(rawCloud?.building_name || "")
      : sanitizeMonitoringText(assessment?.parcel?.building_name || "")
    : "";
  const safePatchYear = resolveGuardedCloudPatchYear({
    isAgenda,
    isShared,
    rawCloud,
    platItem,
    review,
    assessment,
    linkedWatchProp: resolvedLinkedWatch,
    campusIndex,
    yearPolicy,
  });
  // Omit fallback threat_stage when !rawCloud so unhydrated decision edits cannot downgrade a live
  // higher server threat_stage (e.g. Stage 5 demolition); server merges initialize brand-new Agenda
  // rows to Stage 3 when latest_app_no is present while preserving live rows intact.
  // Never auto-inject Staff-only parcel metaCols (threat_stage, designation_summary,
  // protection_level) when actorRole === "screener", matching Code.cjs Version 13 allowlists.
  const isScreenerRole = sanitizeMonitoringText(actorRole).toLowerCase() === "screener";
  const safeThreatStage = !isScreenerRole && rawCloud ? threatStage : undefined;
  const candidateDesigFields =
    isShared || isScreenerRole ? {} : formatNormalizedCloudDesignationFields(assessment?.parcel);
  const safeDesigFields =
    isScreenerRole ||
    (!isShared && !rawCloud && !designationEdited && !candidateDesigFields.designation_summary)
      ? {}
      : candidateDesigFields;
  let safeAreaFields = {};
  if (!isShared) {
    const areaOverrideWatchProp = isAgenda
      ? includeWatchProp &&
        assessment?.compatibleWatchProp &&
        canReuseWatchlistMetadataForAgenda(assessment.parcelRelation)
        ? assessment.compatibleWatchProp
        : null
      : watchProp;
    safeAreaFields =
      resolveWatchlistNeighborhoodPatchForCloudRow({
        saved: areaOverrideWatchProp,
        rawCloud,
        explicitReplace: replaceAreaIds,
        areasById,
        seedWhenUnhydrated: false,
      }) || formatAssessmentCloudAreaFields(assessment, { omitAreaIds: !rawCloud });
  }
  const safeExtra = extraPatch
    ? isShared
      ? redactSharedParcelPatchKeys(extraPatch, SHARED_PARCEL_SINGLE_LOT_KEYS)
      : redactSharedParcelPatchKeys(extraPatch, ["year_built"])
    : null;
  return {
    isShared,
    isSharedUnhydrated: false,
    effectiveExtraPatch: safeExtra || {},
    patchFields: {
      hcad_num,
      related_hcads,
      ...(safeAddr ? { primary_address: safeAddr } : {}),
      ...(safeBldName ? { building_name: safeBldName } : {}),
      ...(safePatchYear !== undefined ? { year_built: safePatchYear } : {}),
      ...(safeThreatStage !== undefined ? { threat_stage: safeThreatStage } : {}),
      ...safeAreaFields,
      ...safeDesigFields,
      ...(safeExtra || {}),
      ...(includeParcelId && guard.parcelId ? { parcel_id: guard.parcelId } : {}),
    },
    existingParcelBaseline: rawCloud || assessment?.parcel || null,
  };
}

/**
 * Plan passive Agenda designation sync and optimistic parcel-cache updates when an Agenda review
 * edits or resets its designation (including `"Not checked yet"` and `"None found"`).
 *
 * Emits `cloudCachePatch` for non-shared edited parcels so sibling cycle occurrences stay
 * synchronized while cloud sync is pending or offline.
 */
export function planAgendaPassiveDesignationSync({
  platItem = null,
  review = null,
  assessment = null,
  existingWatchProp = null,
  designationEdited = false,
  campusIndex = null,
} = {}) {
  const revDesig = sanitizeMonitoringText(review?.designation || "");
  const isUnchecked = !revDesig || isUncheckedDesignation(revDesig);
  const isExplicitResetToUnchecked = Boolean(designationEdited && isUnchecked);
  const assessmentCloudParcel = assessment?.rawCloudParcel || null;
  const allowWatchMetadata = Boolean(
    existingWatchProp && canReuseWatchlistMetadataForAgenda(assessment?.parcelRelation)
  );
  const gatedWatchProp = allowWatchMetadata ? existingWatchProp : null;

  const designationState = isExplicitResetToUnchecked
    ? resolveParcelDesignationState({
        platItem,
        review: null,
        cloudParcel: null,
        watchProp: null,
        defaultDesignation: "",
      })
    : !isUnchecked
      ? resolveParcelDesignationState({
          platItem,
          review,
          cloudParcel: assessmentCloudParcel,
          watchProp: gatedWatchProp,
          defaultDesignation: revDesig,
        })
      : null;

  const canUpdateCloudCache = Boolean(
    designationEdited &&
      designationState &&
      assessment?.parcelId &&
      !isAgendaCloudParcelSharedWithSiblings({
        platItem,
        review,
        assessment,
        linkedWatchProp: existingWatchProp || assessment?.linkedWatchProp || null,
        campusIndex,
      })
  );

  const cloudCachePatch = canUpdateCloudCache
    ? {
        designation_summary: designationState.designationSummary || "",
        protection_level: designationState.protectionLevel || "none",
      }
    : null;

  return {
    isExplicitResetToUnchecked,
    designationState,
    shouldUpdateCloudCache: canUpdateCloudCache,
    cloudCachePatch,
  };
}

const TIER_DRIVING_ASSESSMENT_PATCH_KEYS = Object.freeze([
  "significance_level",
  "review_status",
  "protection_level",
  "threat_stage",
  "advocacy_status",
  "outcome",
  "attention_override",
  "contributing_status",
]);

const OUTCOME_TO_WATCHLIST_TRACKER_STATUS = Object.freeze({
  lost: "Lost",
  lost_before_review: "Lost",
  saved: "Saved",
  not_relevant: "Archived (Tier 4)",
});

/**
 * Pure zero-DOM commit planner for parcel assessment updates: consolidates multi-store
 * `isSharedUnhydrated` and `!isParcelHydrated` gating (parcel/decision cache eligibility,
 * `threat_stage` wire backfill and pending optimistic UI retention, Agenda derived-tier updates,
 * and linked Watchlist shared-field/status updates).
 *
 * @param {Object} [params]
 * @param {Object|null} [params.mergedParcel=null] Merged parcel from `mergeParcelAndDecisionConcurrent`.
 * @param {Object} [params.effectivePatch={}] Post-redaction caller patch (`effectiveExtraPatch` from
 *   `resolveSafeParcelCloudWriteFields`) so keys stripped by shared-parcel guards (such as
 *   `protection_level` on hydrated shared rows or `threat_stage` on unhydrated shared rows) cannot
 *   falsely trigger `touchesTierFields` or pending `threat_stage` retention.
 * @param {Object|null} [params.platItem=null] Active Agenda plat item, if editing in Agenda mode.
 * @param {Object|null} [params.review=null] Active Agenda review record, if editing in Agenda mode.
 * @param {Object|null} [params.linkedWp=null] Linked Watchlist dossier, if any.
 * @param {boolean} [params.linkedWpCompatible=false] Whether `linkedWp` targets the same parcel scope.
 * @param {boolean} [params.isSharedUnhydrated=false] Whether the target is an unhydrated shared row.
 * @param {boolean} [params.isParcelHydrated=false] Whether a hydrated cloud `Parcels` row exists.
 * @param {boolean} [params.hasExistingDecision=false] Whether a cloud `Decisions` row already exists.
 * @param {"staff"|"screener"} [params.actorRole="staff"] Active monitoring RBAC role.
 * @returns {{ shouldBackfillThreatStage: boolean, shouldRecordPendingThreatStage: boolean, shouldCacheParcel: boolean, shouldCacheDecision: boolean, nextDerivedTier: string, shouldUpdateAgendaTier: boolean, nextAgendaTierConfirmed: boolean, shouldSyncLinkedWatchlist: boolean, shouldSyncLinkedWatchlistSharedFields: boolean, nextLinkedWatchlistTrackerStatus: string }}
 */
export function planParcelAssessmentCommit({
  mergedParcel = null,
  effectivePatch = {},
  platItem = null,
  review = null,
  linkedWp = null,
  linkedWpCompatible = false,
  isSharedUnhydrated = false,
  isParcelHydrated = false,
  hasExistingDecision = false,
  actorRole = "staff",
} = {}) {
  const safePatch = asPlainObject(effectivePatch);
  const callerProvidedThreatStage = safePatch.threat_stage !== undefined;
  const touchesTierFields = TIER_DRIVING_ASSESSMENT_PATCH_KEYS.some(
    (k) => safePatch[k] !== undefined
  );
  const nextDerivedTier = mergedParcel ? deriveLegacyTierFromParcel(mergedParcel) : "";
  const prevTier = review?.tier || "";
  const wasConfirmed = review?.tierConfirmed === true;
  const isExplicitResetToUnreviewed = Boolean(
    touchesTierFields &&
      !nextDerivedTier &&
      mergedParcel?.review_status === "not_reviewed" &&
      !mergedParcel?.significance_level &&
      !mergedParcel?.outcome
  );
  const shouldUpdateAgendaTier = Boolean(
    platItem &&
      review &&
      !isSharedUnhydrated &&
      (isExplicitResetToUnreviewed ||
        (nextDerivedTier && (touchesTierFields || !prevTier || review.derivedFromParcel)))
  );
  const isStaff = actorRole === "staff";
  const outcome = mergedParcel?.outcome || "";
  const nextLinkedWatchlistTrackerStatus = isStaff
    ? OUTCOME_TO_WATCHLIST_TRACKER_STATUS[outcome] || ""
    : "";

  return {
    shouldBackfillThreatStage: Boolean(
      isStaff && !isSharedUnhydrated && isParcelHydrated && !callerProvidedThreatStage
    ),
    shouldRecordPendingThreatStage: Boolean(
      !isSharedUnhydrated && !isParcelHydrated && callerProvidedThreatStage
    ),
    shouldCacheParcel: !isSharedUnhydrated && Boolean(isParcelHydrated),
    shouldCacheDecision: !isSharedUnhydrated || Boolean(hasExistingDecision),
    nextDerivedTier,
    shouldUpdateAgendaTier,
    nextAgendaTierConfirmed: Boolean(wasConfirmed && prevTier === nextDerivedTier),
    shouldSyncLinkedWatchlist: Boolean(linkedWp && linkedWpCompatible),
    shouldSyncLinkedWatchlistSharedFields: Boolean(
      linkedWp && linkedWpCompatible && isStaff && !isSharedUnhydrated
    ),
    nextLinkedWatchlistTrackerStatus,
  };
}

/**
 * Collect deduplicated optimistic parcel-cache designation updates across a primary Agenda entry
 * and its cross-cycle peer entries, prioritizing any precomputed `primaryPatch` and delegating
 * each distinct peer `parcelId` to `planAgendaPassiveDesignationSync`.
 */
export function collectOptimisticPeerDesignationUpdates({
  primaryParcelId = "",
  primaryPatch = null,
  primaryUpdatedAt = "",
  affectedEntries = [],
  resolveEntryContext = null,
  campusIndex = null,
} = {}) {
  const updates = [];
  const seenDesigPids = new Set();
  const cleanPrimaryPid = sanitizeMonitoringText(primaryParcelId);
  if (primaryPatch && cleanPrimaryPid) {
    seenDesigPids.add(cleanPrimaryPid);
    updates.push({
      parcelId: cleanPrimaryPid,
      patch: primaryPatch,
      updatedAt: primaryUpdatedAt || "",
    });
  }
  if (typeof resolveEntryContext !== "function") return updates;
  for (const entry of affectedEntries || []) {
    const pCtx = resolveEntryContext(entry);
    const pPid = sanitizeMonitoringText(pCtx?.assessment?.parcelId || "");
    if (!pCtx || !pPid || seenDesigPids.has(pPid)) continue;
    seenDesigPids.add(pPid);
    const peerPlan = planAgendaPassiveDesignationSync({
      platItem: pCtx.it,
      review: pCtx.r,
      assessment: pCtx.assessment,
      existingWatchProp: pCtx.existingWatchProp || pCtx.assessment?.linkedWatchProp || null,
      designationEdited: true,
      campusIndex,
    });
    if (peerPlan.shouldUpdateCloudCache && peerPlan.cloudCachePatch) {
      updates.push({
        parcelId: pPid,
        patch: peerPlan.cloudCachePatch,
        updatedAt: pCtx.r?.updated || "",
      });
    }
  }
  return updates;
}

/**
 * Build Watchlist-derived `designation_summary` and `protection_level` cloud patch fields from a
 * saved Watchlist dossier. When `onlyIfNonEmpty` is true (used when seeding an uncached parcel),
 * returns `{}` if the dossier carries no designation or explicit-none choice.
 */
function buildWatchlistDesignationCloudPatch({
  saved = null,
  onlyIfNonEmpty = false,
} = {}) {
  if (!saved) return {};
  const watchDesigState = resolveParcelDesignationState({
    platItem: null,
    review: null,
    cloudParcel: null,
    watchProp: saved,
    defaultDesignation: "",
  });
  if (onlyIfNonEmpty && !watchDesigState.designationSummary && !watchDesigState.isExplicitNone) {
    return {};
  }
  return {
    designation_summary: watchDesigState.designationSummary,
    protection_level: watchDesigState.protectionLevel,
  };
}

/**
 * Build Watchlist-derived `area_ids`, `super_neighborhood`, and `subdivision_name` cloud patch
 * fields from a saved Watchlist dossier in one of two explicit modes:
 * - `"replace"`: explicit human neighborhood edit (or hydrated post-exit sync) deriving
 *   `super_neighborhood` strictly from `saved.neighborhood` without stale static fallbacks and
 *   emitting `replace_area_ids: true` so cloud and cache clear exited Priority Areas.
 * - `"seed_unhydrated"`: non-destructive pre-hydration seed omitting client-inferred `area_ids`
 *   (preserving any live server `"none"` exit or custom area) and returning `{}` when empty.
 */
function buildWatchlistNeighborhoodCloudPatch({
  saved = null,
  areasById = null,
  mode = "replace",
} = {}) {
  if (!saved) return {};
  if (mode !== "replace" && mode !== "seed_unhydrated") {
    throw new RangeError(`Unsupported Watchlist neighborhood patch mode: ${mode}`);
  }
  const isReplace = mode === "replace";
  const {
    superNeighborhood: watchSuperN,
    subdivisionName: watchSubdiv,
    explicitAreaIds: explicitWatchAreaIds,
  } = resolveWatchlistSpatialAreaInputs(saved, { forceSuppressStatic: isReplace });
  const watchAreaIds = isReplace
    ? resolveMergedAreaIds({
        existingAreaIds: explicitWatchAreaIds,
        patchAreaIds: "",
        superNeighborhood: watchSuperN,
        patchSubdivisionName: watchSubdiv,
        areasById,
        preserveExistingOverPatch: false,
        replaceAreaIds: true,
      })
    : explicitWatchAreaIds;
  if (!isReplace && !watchAreaIds && !watchSuperN && !watchSubdiv) {
    return {};
  }
  const out = {};
  if (watchSubdiv) out.subdivision_name = watchSubdiv;
  if (isReplace) {
    // Send "" rather than pre-baking "none" when client-side inference found no area match so the
    // server can still infer custom non-seed rows from the live Areas table under replace_area_ids,
    // while both optimistic cache and server mergers emit "none" if no tracked area matches.
    out.area_ids = isExplicitClearedAreaIds(watchAreaIds) ? "" : watchAreaIds;
    out.replace_area_ids = true;
    out.super_neighborhood = watchSuperN;
  } else {
    if (watchAreaIds && !isExplicitClearedAreaIds(watchAreaIds)) out.area_ids = watchAreaIds;
    if (watchSuperN) out.super_neighborhood = watchSuperN;
  }
  return out;
}

function resolveWatchlistNeighborhoodPatchForCloudRow({
  saved = null,
  rawCloud = null,
  explicitReplace = false,
  areasById = null,
  seedWhenUnhydrated = false,
} = {}) {
  if (!saved) return null;
  const useReplace = Boolean(
    explicitReplace || shouldAllowPersistedNeighborhoodReplace(saved, rawCloud)
  );
  if (useReplace) {
    return buildWatchlistNeighborhoodCloudPatch({ saved, areasById, mode: "replace" });
  }
  if (!rawCloud && (seedWhenUnhydrated || saved.neighborhoodEditedByHuman)) {
    return buildWatchlistNeighborhoodCloudPatch({
      saved,
      areasById,
      mode: "seed_unhydrated",
    });
  }
  return null;
}

/**
 * Build the optimistic local parcel-cache metadata patch after a Watchlist designation or
 * neighborhood edit, returning `null` when nothing changed, the cloud parcel is unhydrated, or
 * the target cloud parcel is shared with sibling parcels outside the dossier.
 */
export function planWatchlistOptimisticMetadataPatch({
  saved = null,
  parcelId = "",
  rawCloudParcel = null,
  designationChanged = false,
  neighborhoodChanged = false,
  areasById = null,
} = {}) {
  if (
    !saved ||
    (!designationChanged && !neighborhoodChanged) ||
    !parcelId ||
    !rawCloudParcel ||
    isWatchlistCloudParcelSharedWithSiblings({
      watchProp: saved,
      parcelId,
      rawCloudParcel,
    })
  ) {
    return null;
  }
  const patch = {
    ...(designationChanged ? buildWatchlistDesignationCloudPatch({ saved }) : {}),
    ...(neighborhoodChanged
      ? buildWatchlistNeighborhoodCloudPatch({
          saved,
          areasById,
          mode: "replace",
        })
      : {}),
  };
  return Object.keys(patch).length > 0 ? patch : null;
}

function resolveWatchlistOnlyPatchYearDecision({
  shouldWriteYear,
  cloudHasUncoveredSiblings,
  cloudRowCoversWatchParcel,
  blockYearForNarrowerAgenda,
  nextPatchMembersKey,
  rawCloudMembersKey,
  saved,
  yearPlan,
  rawCloud,
  cachedParcelYear,
}) {
  if (shouldWriteYear) {
    return {
      includeYear: true,
      yearBuilt: yearPlan?.nextParcelYear,
      shouldUpdateYearCache: true,
    };
  }
  // Omit year_built on unseeded metadata-only syncs so the cloud patch cannot clobber a
  // concurrent server row with "" or undefined before local cache hydration.
  if (!rawCloud && cachedParcelYear === undefined) {
    return {
      includeYear: false,
      yearBuilt: undefined,
      shouldUpdateYearCache: false,
    };
  }
  // Expanding a narrower single-lot cleared (0) cloud row to cover wider Watchlist HCADs must
  // never promote the stale 0 sentinel onto standing sibling lots: unset ("") when a narrower
  // Agenda sync blocks Watchlist year writes or when the Watchlist holds only a decade/blank
  // value, otherwise promote the Watchlist's exact/circa standing year.
  const expandingNarrowerClearedCloud = Boolean(
    !cloudHasUncoveredSiblings &&
      rawCloud &&
      !cloudRowCoversWatchParcel &&
      nextPatchMembersKey !== rawCloudMembersKey &&
      isExplicitClearedYearBuilt(rawCloud.year_built) &&
      !isWatchPropertyYearCleared(saved)
  );
  if (expandingNarrowerClearedCloud) {
    return {
      includeYear: true,
      yearBuilt: blockYearForNarrowerAgenda
        ? ""
        : extractWatchPropUnblockedStandingYear(saved, null) || "",
      shouldUpdateYearCache: true,
    };
  }
  return {
    includeYear: true,
    yearBuilt: rawCloud ? rawCloud.year_built : cachedParcelYear,
    shouldUpdateYearCache: false,
  };
}

/**
 * Plan a Watchlist-only cloud `Parcels` patch for a saved Watchlist dossier when its target
 * parcel was not already fully synced by a linked Agenda review.
 *
 * - Skips parcels in `syncedParcelIds` unless also listed in `narrowerAgendaSyncedParcelIds`.
 * - Returns `null` on unhydrated shared targets (`isSharedUnhydrated`) or when neither year nor
 *   metadata changed.
 * - Preserves uncovered sibling HCADs on hydrated shared rows and prevents narrower single-lot
 *   cleared (`0`) cloud rows from promoting `0` onto wider standing Watchlist assemblages.
 *
 * @returns {({ parcelId: string, shouldUpdateYearCache: boolean, decidedAt: string, patch: Object }|null)}
 *   `patch.year_built` is intentionally omitted on unseeded metadata-only patches when `!rawCloud && cachedParcelYear === undefined`.
 */
export function planWatchlistOnlyCloudParcelPatch({
  saved = null,
  yearPlan = null,
  watchParcelAssess = null,
  syncedParcelIds = null,
  narrowerAgendaSyncedParcelIds = null,
  cachedParcelYear = undefined,
  campusIndex = null,
  areasById = null,
  designationChanged = false,
  neighborhoodChanged = false,
} = {}) {
  if (!saved || !watchParcelAssess?.parcelId) return null;
  const pid = watchParcelAssess.parcelId;
  const syncedByNarrowerAgenda = Boolean(
    narrowerAgendaSyncedParcelIds && narrowerAgendaSyncedParcelIds.has(pid)
  );
  if (syncedParcelIds && syncedParcelIds.has(pid) && !syncedByNarrowerAgenda) return null;

  const watchHcads = parseRelatedHcads(saved.hcadAccount || "");
  const sharedGuard = resolveSharedParcelHcadGuard({
    watchProp: saved,
    assessment: watchParcelAssess,
    effectiveHcads: watchHcads,
    campusIndex,
  });
  // Never emit single-lot/partial HCAD membership or metadata onto an unhydrated shared CAMPUS:*
  // row (including narrower-Agenda fallback triggers), or Code.cjs would overwrite live campus rows.
  if (sharedGuard.isSharedUnhydrated) return null;

  const watchPatchHcadNum = sharedGuard.hcad_num || "";
  const watchPatchRelatedHcads = sharedGuard.related_hcads || "";
  const rawCloud = sharedGuard.rawCloud;
  const watchIsExplicitCampus = isExplicitCampusIdentity(saved);
  const isSharedCloudParcel = sharedGuard.isShared;
  const watchNextAddress = sharedGuard.primary_address;
  const rawCloudMembers = getCloudParcelMemberHcads(rawCloud);
  const rawCloudMembersKey = rawCloudMembers.join("; ");
  const nextPatchMembersKey = parseRelatedHcads([
    watchPatchHcadNum,
    watchPatchRelatedHcads,
  ]).join("; ");
  const cloudRowCoversWatchParcel = Boolean(
    (Boolean(rawCloud) && isCampusParcelId(pid) && watchIsExplicitCampus) ||
      doesHcadSetCover(rawCloudMembers, watchHcads)
  );
  const needsNarrowerAgendaMetadataPatch = Boolean(
    syncedByNarrowerAgenda && !cloudRowCoversWatchParcel
  );
  const blockYearForNarrowerAgenda = Boolean(
    needsNarrowerAgendaMetadataPatch && !yearPlan?.watchYearInputChanged
  );
  const addressChanged = Boolean(
    !isSharedCloudParcel &&
      rawCloud &&
      saved.address &&
      sanitizeMonitoringText(watchNextAddress).toUpperCase() !==
        sanitizeMonitoringText(rawCloud.primary_address || "").toUpperCase()
  );
  const shouldWriteDesignation = Boolean(!isSharedCloudParcel && designationChanged);
  const shouldWriteNeighborhood = Boolean(!isSharedCloudParcel && neighborhoodChanged);
  const watchMetadataChanged = Boolean(
    (needsNarrowerAgendaMetadataPatch && !rawCloud) ||
      (rawCloud && (nextPatchMembersKey !== rawCloudMembersKey || addressChanged)) ||
      shouldWriteDesignation ||
      shouldWriteNeighborhood
  );
  const shouldWriteYear = Boolean(
    yearPlan?.shouldSyncParcel && !isSharedCloudParcel && !blockYearForNarrowerAgenda
  );
  if (!shouldWriteYear && !watchMetadataChanged) return null;

  const yearDecision = resolveWatchlistOnlyPatchYearDecision({
    shouldWriteYear,
    cloudHasUncoveredSiblings: isSharedCloudParcel,
    cloudRowCoversWatchParcel,
    blockYearForNarrowerAgenda,
    nextPatchMembersKey,
    rawCloudMembersKey,
    saved,
    yearPlan,
    rawCloud,
    cachedParcelYear,
  });
  const desigMetadata =
    shouldWriteDesignation || (!rawCloud && !isSharedCloudParcel)
      ? buildWatchlistDesignationCloudPatch({
          saved,
          onlyIfNonEmpty: !shouldWriteDesignation,
        })
      : {};
  const nbMetadata = !isSharedCloudParcel
    ? resolveWatchlistNeighborhoodPatchForCloudRow({
        saved,
        rawCloud,
        explicitReplace: shouldWriteNeighborhood,
        areasById,
        seedWhenUnhydrated: true,
      }) || {}
    : {};
  return {
    parcelId: pid,
    shouldUpdateYearCache: yearDecision.shouldUpdateYearCache,
    decidedAt: watchParcelAssess.decidedAt || "",
    patch: {
      parcel_id: pid,
      hcad_num: watchPatchHcadNum,
      related_hcads: watchPatchRelatedHcads,
      ...(watchNextAddress ? { primary_address: watchNextAddress } : {}),
      ...(yearDecision.includeYear ? { year_built: yearDecision.yearBuilt } : {}),
      ...desigMetadata,
      ...nbMetadata,
    },
  };
}

/**
 * Determine whether a single-lot or partial `Approved_Edits` publish must preserve an existing
 * standing construction year because uncovered sibling HCADs remain on the parcel (unless
 * `postSiteDemo` inspected every member HCAD and proved the oldest year belonged to a demolished lot).
 */
export function shouldPreserveExistingStandingForUncoveredSiblings({
  hasUncoveredSiblings = false,
  existingStandingYr = 0,
  standingPublishedYear = 0,
  effectiveVacant = false,
  memberHcads = [],
  postSiteDemo = null,
} = {}) {
  if (!hasUncoveredSiblings || existingStandingYr <= 0) return false;
  const provenOldestLotDemolition = Boolean(
    effectiveVacant &&
      doesHcadSetCover(postSiteDemo?.hcadIds, memberHcads) &&
      Array.isArray(postSiteDemo?.demolishedYears) &&
      postSiteDemo.demolishedYears.includes(existingStandingYr)
  );
  if (provenOldestLotDemolition) return false;
  return !standingPublishedYear || standingPublishedYear > existingStandingYr;
}

/**
 * Resolve the cloud `Parcels.year_built` value produced by an `Approved_Edits` override publish,
 * returning `publishedParcelYear: undefined` for unhydrated shared parcels (`CAMPUS:*` or
 * multi-HCAD assemblages) and preserving older sibling standing years across multi-lot sites.
 *
 * @param {Object} [params]
 * @param {string} [params.resolvedTargetPid=""] Target parcel ID being updated by the publish.
 * @param {Object|null} [params.rawCloudParcel=null] Hydrated cloud `Parcels` row, if loaded.
 * @param {Object|null} [params.watchPropForTargetParcel=null] Compatible Watchlist dossier targeting
 *   `resolvedTargetPid` (used for standing-year and member HCAD resolution).
 * @param {Object|null} [params.linkedWatchPropForGuard=null] Unfiltered linked Watchlist dossier
 *   retained solely so unhydrated shared-parcel detection sees multi-HCAD sibling parcels.
 * @param {Object|null} [params.capturedIt=null] Captured Agenda plat item, if publishing in Agenda mode.
 * @param {Object|null} [params.activeRev=null] Active Agenda review record, if publishing in Agenda mode.
 * @param {Object|null} [params.campusIndex=null] Campus parcel lookup index.
 * @param {string[]} [params.publishCoveredHcads=[]] HCAD IDs covered by the published override.
 * @param {(number|string)} [params.basePublishedParcelYear=""] Baseline year_built emitted by the override.
 * @param {number} [params.standingPublishedYear=0] Positive numeric year if override is standing.
 * @param {boolean} [params.effectiveVacant=false] Whether the override marks the lot vacant/demolished.
 * @param {Object|null} [params.postSiteDemo=null] Site demolition inspection summary after publish.
 * @returns {{ cloudMembers: string[], existingParcelStandingYr: number, publishedParcelYear: (number|string|undefined) }}
 */
export function resolvePublishedOverrideParcelYear({
  resolvedTargetPid = "",
  rawCloudParcel = null,
  watchPropForTargetParcel = null,
  linkedWatchPropForGuard = null,
  capturedIt = null,
  activeRev = null,
  campusIndex = null,
  publishCoveredHcads = [],
  basePublishedParcelYear = "",
  standingPublishedYear = 0,
  effectiveVacant = false,
  postSiteDemo = null,
} = {}) {
  const {
    isCampus,
    cloudMembers,
    cloudStandingYr,
    unhydratedWatchStandingYr,
  } = resolveParcelStandingContext({
    parcelId: resolvedTargetPid,
    rawCloudParcel,
    watchProp: watchPropForTargetParcel,
    campusIndex,
  });
  const existingParcelStandingYr = cloudStandingYr || (isCampus ? unhydratedWatchStandingYr : 0);
  // Never overwrite an unhydrated shared parcel (CAMPUS:* or multi-HCAD assemblage) cloud row's
  // authoritative standing year_built with a single-lot Approved_Edits override (e.g. demolition/
  // vacant 0 or newer annex year).
  const isUnhydratedSharedParcel =
    !rawCloudParcel &&
    isSharedParcelTarget({
      platItem: capturedIt,
      review: activeRev,
      watchProp: capturedIt ? null : watchPropForTargetParcel,
      linkedWatchProp: capturedIt ? watchPropForTargetParcel || linkedWatchPropForGuard : null,
      parcelId: resolvedTargetPid,
      campusIndex,
    });
  if (isUnhydratedSharedParcel) {
    return { cloudMembers, existingParcelStandingYr, publishedParcelYear: undefined };
  }
  const agendaMembers = capturedIt ? resolveAgendaEffectiveHcads(capturedIt, activeRev) : [];
  const effectiveParcelMembers = parseRelatedHcads([
    ...cloudMembers,
    ...(watchPropForTargetParcel ? [watchPropForTargetParcel.hcadAccount || ""] : []),
    ...agendaMembers,
  ]);
  const hasUncoveredSiblings = hasUncoveredSiblingHcads(effectiveParcelMembers, publishCoveredHcads, {
    treatEmptyCoveredAsUncovered: true,
  });
  const cloudExplicitCleared = isExplicitClearedYearBuilt(rawCloudParcel?.year_built);
  const minPositiveYear = (...years) => {
    const positive = years.filter((yr) => yr > 0);
    return positive.length ? Math.min(...positive) : 0;
  };
  const extractReviewUnblockedStandingYear = ({ includeDecades = false } = {}) => {
    if (cloudExplicitCleared || !activeRev || isReviewYearCleared(activeRev)) return 0;
    return includeDecades
      ? extractStandingYearOrDecade(activeRev.yearBuilt)
      : extractStandingYear(activeRev.yearBuilt);
  };
  const effectiveExistingStandingYr =
    existingParcelStandingYr ||
    (!rawCloudParcel
      ? minPositiveYear(unhydratedWatchStandingYr, extractReviewUnblockedStandingYear())
      : 0);
  const preservesCloudStanding = (existingStandingYr) =>
    shouldPreserveExistingStandingForUncoveredSiblings({
      hasUncoveredSiblings,
      existingStandingYr,
      standingPublishedYear,
      effectiveVacant,
      memberHcads: effectiveParcelMembers,
      postSiteDemo,
    });
  let publishedParcelYear = basePublishedParcelYear;
  if (preservesCloudStanding(effectiveExistingStandingYr)) {
    publishedParcelYear = effectiveExistingStandingYr;
  } else if (hasUncoveredSiblings && effectiveExistingStandingYr <= 0) {
    if (!rawCloudParcel) {
      publishedParcelYear = undefined;
    } else if (cloudExplicitCleared && effectiveVacant) {
      publishedParcelYear = CLEARED_YEAR_BUILT_SENTINEL;
    } else if (isExplicitClearedYearBuilt(basePublishedParcelYear)) {
      publishedParcelYear = "";
    } else {
      const targetWpDecadeStartYr = extractWatchPropUnblockedStandingYear(
        watchPropForTargetParcel,
        rawCloudParcel,
        { includeDecades: true }
      );
      const agendaDecadeStartYr = extractReviewUnblockedStandingYear({ includeDecades: true });
      const comparisonDecadeYr = minPositiveYear(targetWpDecadeStartYr, agendaDecadeStartYr);
      if (preservesCloudStanding(comparisonDecadeYr)) {
        publishedParcelYear = "";
      }
    }
  }
  return { cloudMembers, existingParcelStandingYr, publishedParcelYear };
}
