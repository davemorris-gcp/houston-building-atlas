/**
 * Pure, zero-HTML parcel-identity, Watchlist/Agenda compatibility, and cloud-HCAD sync policy
 * (`parcelIdentityPolicy.js`).
 *
 * Depends strictly on `parcelMonitoringModel.js` so domain helpers (`platMonitorHelpers.js`),
 * sync orchestrators (`monitoringSyncOrchestrator.js`), and UI builders (`monitoringWorkbenchUi.js`)
 * all import downward from one single source of truth with zero UI-layer coupling.
 */

import {
  canonicalizeCampusId,
  isCampusParcelId,
  isUnparceledParcelId,
  normalizeHcad13,
  parseRelatedHcads,
  resolveCanonicalParcelId,
  sanitizeMonitoringText,
} from "./parcelMonitoringModel.js?v=20261210a";

/**
 * Return `true` when `v` is a non-null, non-array plain object.
 */
export function isPlainObject(v) {
  return Boolean(v && typeof v === "object" && !Array.isArray(v));
}

/**
 * Return `v` when it is a plain object, otherwise `{}`.
 */
export function asPlainObject(v) {
  return isPlainObject(v) ? v : {};
}

/**
 * Unwrap either a `{ overrides: { ... } }` envelope or a flat `curatedOverrides` map into a plain
 * object map, returning `{}` for non-object / array inputs.
 */
export function unwrapCuratedOverridesMap(curatedOverrides) {
  if (!isPlainObject(curatedOverrides)) return {};
  return isPlainObject(curatedOverrides.overrides)
    ? curatedOverrides.overrides
    : curatedOverrides;
}

/**
 * Return `true` when a Watchlist dossier or stored parcel record explicitly identifies a
 * `CAMPUS:*` record via either `parcelId` or `campusGroupId` (as opposed to a non-campus
 * single-lot record that only resolves to `CAMPUS:*` dynamically through `campusIndex`).
 */
export function isExplicitCampusIdentity({ parcelId = "", campusGroupId = "" } = {}) {
  return Boolean(isCampusParcelId(parcelId) || sanitizeMonitoringText(campusGroupId));
}

function hasReviewFieldTag(review, listKey, fieldKey) {
  const target = String(fieldKey ?? "");
  const list = review?.[listKey];
  return Boolean(target && Array.isArray(list) && list.some((f) => String(f) === target));
}

/**
 * Return `true` when non-empty `fieldKey` matches an entry in `review.humanEditedFields`
 * (comparing entries after string coercion); returns `false` when `review` or the list is absent.
 */
export function hasHumanEditedField(review, fieldKey) {
  return hasReviewFieldTag(review, "humanEditedFields", fieldKey);
}

/**
 * Return `true` when non-empty `fieldKey` matches an entry in `review.carriedFields`
 * (comparing entries after string coercion); returns `false` when `review` or the list is absent.
 */
export function hasCarriedField(review, fieldKey) {
  return hasReviewFieldTag(review, "carriedFields", fieldKey);
}

/**
 * Deduplicate and coerce `review[listKey]` into a string array in place (defaulting absent/invalid
 * lists to `[]`). Returns the normalized array.
 */
export function normalizeReviewFieldTags(review, listKey) {
  if (!isPlainObject(review)) return [];
  review[listKey] = Array.isArray(review[listKey])
    ? Array.from(new Set(review[listKey].map(String)))
    : [];
  return review[listKey];
}

/**
 * Removes stale `review.carriedFromCycle` whenever no non-empty carried fields and no
 * `carriedConfirmedFromCycle` remain on the review. Returns `true` if removed.
 */
export function pruneStaleCarriedFromCycle(review) {
  if (!isPlainObject(review) || !review.carriedFromCycle) return false;
  const hasCarriedFields =
    Array.isArray(review.carriedFields) &&
    review.carriedFields.some((f) => String(f || "").trim().length > 0);
  if (hasCarriedFields || String(review.carriedConfirmedFromCycle || "").trim()) {
    return false;
  }
  delete review.carriedFromCycle;
  return true;
}

/**
 * Mutate a review field-tag list (`humanEditedFields` or `carriedFields`) in place to add or
 * remove `fieldKey` (deduplicated as strings). When removing from `carriedFields`, also prunes
 * stale `carriedFromCycle` via `pruneStaleCarriedFromCycle`. Returns `true` if the list changed.
 */
export function mutateReviewFieldTag(review, listKey, fieldKey, action) {
  if (action !== "add" && action !== "remove") {
    throw new TypeError(`mutateReviewFieldTag: invalid action "${action}"`);
  }
  const target = String(fieldKey ?? "");
  if (!isPlainObject(review) || !target) return false;
  const set = new Set(Array.isArray(review[listKey]) ? review[listKey].map(String) : []);
  const changed =
    action === "add" ? !set.has(target) && (set.add(target), true) : set.delete(target);
  if (!changed) return false;
  review[listKey] = Array.from(set);
  if (listKey === "carriedFields" && action === "remove") {
    pruneStaleCarriedFromCycle(review);
  }
  return true;
}

/**
 * Return `true` when `candidateIso` parses to a finite timestamp strictly newer than `baselineIso`
 * (or when `baselineIso` is blank/unparseable).
 */
export function isIsoTimestampStrictlyNewer(candidateIso, baselineIso) {
  const candMs = Date.parse(sanitizeMonitoringText(candidateIso));
  if (!Number.isFinite(candMs)) return false;
  const baseMs = Date.parse(sanitizeMonitoringText(baselineIso));
  return !Number.isFinite(baseMs) || candMs > baseMs;
}

/**
 * Preserve explicit `CAMPUS:*` IDs (when `preserveCampus` is true) and still-present 13-digit
 * HCAD `parcelId`s while clearing stale `UNPARCELED:*`, replaced/removed 13-digit `parcelId`s,
 * or non-owned `CAMPUS:*` IDs (`preserveCampus: false` for Agenda reviews) so
 * `resolveCanonicalParcelId` resolves newly edited HCAD accounts cleanly on lookup and save.
 */
export function resolveParcelIdForHcadEdit(
  prevParcelId = "",
  nextHcadIds = [],
  { preserveCampus = true } = {}
) {
  const pid = sanitizeMonitoringText(prevParcelId);
  if (!pid) return "";
  const normNext = parseRelatedHcads(nextHcadIds);
  if (isCampusParcelId(pid)) {
    return preserveCampus ? canonicalizeCampusId(pid) : "";
  }
  const pidHcad13 = normalizeHcad13(pid);
  if (normNext.length > 0) {
    return pidHcad13 && normNext.includes(pidHcad13) ? pidHcad13 : "";
  }
  return pidHcad13 ? "" : pid;
}

/**
 * Resolve the parcel ID to persist onto a Watchlist dossier or Agenda review so index-derived
 * `CAMPUS:*` lookups remain dynamic (computed via `campusIndex` on demand) rather than locking a
 * non-campus record onto an old campus across subsequent HCAD edits or detachments.
 *
 * Returns `""` when an index-derived `CAMPUS:*` ID should not overwrite the stored `parcelId`
 * (for example, when `hcadIds` is empty on a non-campus record). Callers must treat `""` as
 * "do not overwrite stored `parcelId` with an index-derived `CAMPUS:*` ID" rather than falling
 * back to the rejected `resolvedParcelId`.
 */
export function resolvePersistedParcelId(
  resolvedParcelId = "",
  { prevStoredParcelId = "", campusGroupId = "", hcadIds = [] } = {}
) {
  const cleanResolved = sanitizeMonitoringText(resolvedParcelId);
  const isExplicitCampus = isExplicitCampusIdentity({
    parcelId: prevStoredParcelId,
    campusGroupId,
  });
  if (isExplicitCampus) return cleanResolved;
  if (cleanResolved && !isCampusParcelId(cleanResolved)) return cleanResolved;
  return parseRelatedHcads(hcadIds)[0] || "";
}

/**
 * Resolve the effective 13-digit HCAD list for an Agenda item, preferring explicit non-empty
 * `review.hcad` edits over static `platItem.hcad` so an HCAD replacement does not re-attach
 * stale static plat HCADs onto parcel resolution, compatibility checks, or cloud syncs.
 */
export function resolveAgendaEffectiveHcads(platItem = null, review = null) {
  const reviewHcads = parseRelatedHcads(review?.hcad || "");
  return reviewHcads.length > 0 ? reviewHcads : parseRelatedHcads(platItem?.hcad || "");
}

/**
 * Choose the highest-precedence explicit parcel ID (`CAMPUS:*` > parceled Watchlist > sanitized
 * parceled review > real HCADs resolved downstream > `UNPARCELED:*` fallback).
 */
export function selectEffectiveExplicitParcelId({
  watchPid = "",
  reviewPid = "",
  rawHcads = [],
} = {}) {
  const cleanWatchPid = sanitizeMonitoringText(watchPid);
  const normHcads = parseRelatedHcads(rawHcads);
  // Sanitize reviewPid against normHcads (dropping index-derived CAMPUS:* on review HCAD edits)
  // so a replaced review.parcelId never overrides a newer review.hcad edit; campus membership
  // still resolves dynamically downstream through resolveCanonicalParcelId + campusIndex.
  const cleanReviewPid =
    normHcads.length > 0
      ? resolveParcelIdForHcadEdit(reviewPid, normHcads, { preserveCampus: false })
      : sanitizeMonitoringText(reviewPid);
  if (isCampusParcelId(cleanWatchPid)) return cleanWatchPid;
  if (isCampusParcelId(cleanReviewPid)) return cleanReviewPid;
  if (cleanWatchPid && !isUnparceledParcelId(cleanWatchPid)) return cleanWatchPid;
  if (cleanReviewPid && !isUnparceledParcelId(cleanReviewPid)) return cleanReviewPid;
  if (normHcads.length > 0) return "";
  return cleanWatchPid || cleanReviewPid;
}

/**
 * Resolve the canonical parcel ID for a Watchlist property dossier through
 * `selectEffectiveExplicitParcelId` and `resolveCanonicalParcelId`. By default returns `""` when
 * the dossier carries no parcel ID, campus group ID, or HCAD account; pass
 * `{ allowUnparceledFallback: true }` to fall through to `resolveCanonicalParcelId` for
 * `UNPARCELED:*` address/name synthesis.
 */
export function resolveWatchPropParcelId(
  watchProp = null,
  campusIndex = null,
  { allowUnparceledFallback = false } = {}
) {
  if (!watchProp || typeof watchProp !== "object") return "";
  const watchRawPid = sanitizeMonitoringText(watchProp.parcelId || "");
  const watchRawCampus = sanitizeMonitoringText(watchProp.campusGroupId || "");
  const watchHcads = parseRelatedHcads(watchProp.hcadAccount || "");
  if (!allowUnparceledFallback && !watchRawPid && !watchRawCampus && watchHcads.length === 0) {
    return "";
  }
  const watchExplicitPid = selectEffectiveExplicitParcelId({
    watchPid: watchRawPid,
    rawHcads: watchHcads,
  });
  return resolveCanonicalParcelId(
    {
      parcelId: watchExplicitPid,
      campusGroupId: watchRawCampus,
      hcadIds: watchHcads,
      appNo: sanitizeMonitoringText(watchProp.appNo || ""),
      address: sanitizeMonitoringText(watchProp.address || ""),
      name: sanitizeMonitoringText(watchProp.propertyName || ""),
    },
    campusIndex
  );
}

function isUnparceledWatchPropMatchingAgendaApp(watchProp = null, agendaAppNo = "") {
  if (!watchProp || watchProp.parcelDetachedByHuman === true) return false;
  const cleanAgendaApp = sanitizeMonitoringText(agendaAppNo);
  const cleanWatchApp = sanitizeMonitoringText(watchProp.appNo || watchProp.sourcePlatApp || "");
  return Boolean(cleanAgendaApp && cleanWatchApp && cleanAgendaApp === cleanWatchApp);
}

/**
 * Return the union of explicit Watchlist HCAD accounts and `CAMPUS:*` member HCADs from both
 * `campusIndex` and an optional hydrated `rawCloudParcel` (when `effectiveWatchPid` is a campus
 * parcel).
 */
export function resolveWatchlistMemberHcads(
  effectiveWatchPid,
  watchHcads,
  campusIndex,
  rawCloudParcel = null
) {
  const isCampus = isCampusParcelId(effectiveWatchPid);
  const campusRow = isCampus ? campusIndex?.byParcelId?.get(effectiveWatchPid) || null : null;
  return parseRelatedHcads([
    ...parseRelatedHcads(watchHcads),
    ...getCloudParcelMemberHcads(campusRow),
    ...(isCampus ? getCloudParcelMemberHcads(rawCloudParcel) : []),
  ]);
}

/**
 * Resolve a Watchlist dossier's scoped member HCADs: explicit `CAMPUS:*` dossiers expand across
 * `campusIndex` and `rawCloudParcel`, whereas non-campus dossiers keep strictly their own
 * `watchProp.hcadAccount` list.
 */
export function resolveScopedWatchlistMemberHcads(
  watchProp,
  effectiveWatchPid = "",
  campusIndex = null,
  rawCloudParcel = null
) {
  if (!watchProp || typeof watchProp !== "object") return [];
  return isExplicitCampusIdentity(watchProp)
    ? resolveWatchlistMemberHcads(
        effectiveWatchPid,
        watchProp.hcadAccount || "",
        campusIndex,
        rawCloudParcel
      )
    : parseRelatedHcads(watchProp.hcadAccount || "");
}

/**
 * Returns `true` when two HCAD inputs normalize to the exact same non-empty set of 13-digit
 * HCAD account numbers (independent of order or formatting).
 */
export function hasExactHcadSetMatch(a = [], b = []) {
  const normA = parseRelatedHcads(a);
  const normB = parseRelatedHcads(b);
  return normA.length > 0 && normA.length === normB.length && normA.every((hid) => normB.includes(hid));
}

/**
 * Returns `true` when `candidateHcads` is non-empty and contains at least one 13-digit HCAD
 * absent from `coveredHcads`. When `coveredHcads` normalizes to empty, returns `false` by default
 * unless `{ treatEmptyCoveredAsUncovered: true }` is passed.
 */
export function hasHcadsOutsideSet(
  candidateHcads = [],
  coveredHcads = [],
  { treatEmptyCoveredAsUncovered = false } = {}
) {
  const normCandidate = parseRelatedHcads(candidateHcads);
  if (normCandidate.length === 0) return false;
  const normCovered = parseRelatedHcads(coveredHcads);
  if (normCovered.length === 0) return Boolean(treatEmptyCoveredAsUncovered);
  return normCandidate.some((hid) => !normCovered.includes(hid));
}

/**
 * Returns `true` when two HCAD inputs share at least one normalized 13-digit HCAD account.
 */
export function hasOverlappingHcads(a = [], b = []) {
  const normA = parseRelatedHcads(a);
  const normB = parseRelatedHcads(b);
  return normA.length > 0 && normB.length > 0 && normA.some((hid) => normB.includes(hid));
}

/**
 * Returns `true` when both HCAD inputs normalize to non-empty lists and every HCAD in
 * `requiredHcads` is present in `coveredHcads`.
 */
export function doesHcadSetCover(coveredHcads = [], requiredHcads = []) {
  const normCovered = parseRelatedHcads(coveredHcads);
  const normRequired = parseRelatedHcads(requiredHcads);
  return (
    normCovered.length > 0 &&
    normRequired.length > 0 &&
    normRequired.every((hid) => normCovered.includes(hid))
  );
}

const PARCEL_RELATION_CAPABILITIES = Object.freeze({
  same_parcel: Object.freeze({
    isCompatible: true,
    allowTierSync: true,
    allowMetadataAndYearSync: true,
  }),
  both_unparceled: Object.freeze({
    isCompatible: true,
    allowTierSync: true,
    allowMetadataAndYearSync: true,
  }),
  unparceled_agenda: Object.freeze({
    isCompatible: true,
    allowTierSync: true,
    allowMetadataAndYearSync: true,
  }),
  blank_watch: Object.freeze({
    isCompatible: true,
    allowTierSync: true,
    allowMetadataAndYearSync: true,
  }),
  pre_hcad_same_app: Object.freeze({
    isCompatible: true,
    allowTierSync: true,
    allowMetadataAndYearSync: false,
    allowAgendaToWatchYearSync: true,
  }),
  campus_contains_agenda: Object.freeze({
    isCompatible: true,
    allowTierSync: true,
    allowMetadataAndYearSync: false,
  }),
  reassigned_prev_parcel: Object.freeze({
    isCompatible: false,
    allowTierSync: true,
    allowMetadataAndYearSync: true,
  }),
  shared_hcad_assemblage: Object.freeze({
    isCompatible: false,
    allowTierSync: true,
    allowMetadataAndYearSync: false,
  }),
  distinct_parcel: Object.freeze({
    isCompatible: false,
    allowTierSync: false,
    allowMetadataAndYearSync: false,
  }),
  distinct_campus: Object.freeze({
    isCompatible: false,
    allowTierSync: false,
    allowMetadataAndYearSync: false,
  }),
  detached_single_hcad: Object.freeze({
    isCompatible: false,
    allowTierSync: false,
    allowMetadataAndYearSync: false,
  }),
  human_detached_unparceled: Object.freeze({
    isCompatible: false,
    allowTierSync: false,
    allowMetadataAndYearSync: false,
  }),
  unparceled_watch_vs_parceled_agenda: Object.freeze({
    isCompatible: false,
    allowTierSync: false,
    allowMetadataAndYearSync: false,
  }),
});

function buildParcelRelation(relation, { allowAgendaToWatchYearSync } = {}) {
  const caps = PARCEL_RELATION_CAPABILITIES[relation];
  const agendaToWatch =
    allowAgendaToWatchYearSync ?? caps.allowAgendaToWatchYearSync ?? caps.allowMetadataAndYearSync;
  return {
    relation,
    isCompatible: caps.isCompatible,
    allowTierSync: caps.allowTierSync,
    allowMetadataAndYearSync: caps.allowMetadataAndYearSync,
    allowAgendaToWatchYearSync: agendaToWatch,
    isDistinct: !caps.allowMetadataAndYearSync,
  };
}

function classifySharedOrDistinct(watchHcads, normAgendaHcads) {
  return buildParcelRelation(
    hasOverlappingHcads(watchHcads, normAgendaHcads) ? "shared_hcad_assemblage" : "distinct_parcel"
  );
}

function classifySameParcelIdRelation({
  effectiveWatchPid,
  watchIsExplicitCampus,
  watchHcads,
  watchMembers,
  normAgendaHcads,
  blockUnparceledAgendaOntoMultiWatch,
}) {
  if (normAgendaHcads.length === 0) {
    return buildParcelRelation("same_parcel", {
      allowAgendaToWatchYearSync: !blockUnparceledAgendaOntoMultiWatch,
    });
  }
  // Explicit campus dossiers covering additional member HCADs beyond a single-lot Agenda plat
  // keep compatibility and tier sync while isolating metadata/year. Non-campus dossiers
  // dynamically indexed under CAMPUS:* compare their own HCAD set directly (returning same_parcel
  // on exact single-lot matches while isolating overlapping or disjoint siblings).
  if (isCampusParcelId(effectiveWatchPid)) {
    if (!watchIsExplicitCampus && watchHcads.length > 0) {
      return hasExactHcadSetMatch(watchHcads, normAgendaHcads)
        ? buildParcelRelation("same_parcel")
        : classifySharedOrDistinct(watchHcads, normAgendaHcads);
    }
    if (watchMembers.length > 0 && !hasExactHcadSetMatch(watchMembers, normAgendaHcads)) {
      return buildParcelRelation("campus_contains_agenda");
    }
    return buildParcelRelation("same_parcel");
  }
  // Non-campus multi-HCAD mismatch on either side: classify identically regardless of HCAD
  // ordering ([A, B] vs [B, A]) so overlapping assemblages isolate metadata/year while disjoint
  // sibling lots under a shared parent parcel isolate tiers as distinct_parcel.
  if (watchHcads.length > 0 && !hasExactHcadSetMatch(watchHcads, normAgendaHcads)) {
    return classifySharedOrDistinct(watchHcads, normAgendaHcads);
  }
  return buildParcelRelation("same_parcel");
}

function classifyReassignedPrevParcelRelation({
  cleanPrevPid,
  cleanEntryPid,
  prevHcads,
  watchHcads,
  normAgendaHcads,
}) {
  const prevHcad13 = normalizeHcad13(cleanPrevPid);
  const normPrevHcads = parseRelatedHcads(prevHcads);
  const retainsPriorWithMismatch = (priorHcads) =>
    hasOverlappingHcads(watchHcads, priorHcads) &&
    !hasExactHcadSetMatch(watchHcads, normAgendaHcads);

  // Reassigning away from a CAMPUS:* parcel must isolate distinct sibling lots on that campus
  // unless the Agenda plat matches the exact prior HCAD subset; even on an exact subset match,
  // retaining a prior lot while expanding or narrowing HCADs isolates as a shared assemblage.
  if (isCampusParcelId(cleanPrevPid)) {
    if (cleanEntryPid !== cleanPrevPid) return null;
    if (!hasExactHcadSetMatch(normPrevHcads, normAgendaHcads)) {
      return classifySharedOrDistinct(watchHcads, normAgendaHcads);
    }
    if (retainsPriorWithMismatch(normPrevHcads)) {
      return buildParcelRelation("shared_hcad_assemblage");
    }
    return buildParcelRelation("reassigned_prev_parcel");
  }

  const effectivePrevHcads =
    normPrevHcads.length > 0 ? normPrevHcads : prevHcad13 ? [prevHcad13] : [];
  // When the previous multi-HCAD Watchlist dossier covered sibling lots absent from the Agenda
  // entry, narrowing or reassigning away from it must never overwrite the Agenda parcel.
  const prevWatchHadSiblingOutsideAgenda =
    effectivePrevHcads.length > 1 &&
    hasHcadsOutsideSet(effectivePrevHcads, normAgendaHcads, {
      treatEmptyCoveredAsUncovered: true,
    });
  const exactPrevNonCampusSetMatch = hasExactHcadSetMatch(effectivePrevHcads, normAgendaHcads);

  if (exactPrevNonCampusSetMatch || cleanEntryPid === cleanPrevPid) {
    if (
      effectivePrevHcads.length > 0 &&
      normAgendaHcads.length > 0 &&
      !hasOverlappingHcads(effectivePrevHcads, normAgendaHcads)
    ) {
      return classifySharedOrDistinct(watchHcads, normAgendaHcads);
    }
    if (prevWatchHadSiblingOutsideAgenda) {
      return classifySharedOrDistinct(watchHcads, normAgendaHcads);
    }
    // Retaining at least one prior HCAD while expanding onto extra siblings outside the Agenda OR
    // narrowing to drop a sibling present on the Agenda isolates metadata/year sync symmetrically
    // across [A, B] -> [A] vs [A, B] -> [B] and [A] -> [A, B] vs [A] -> [B, A].
    if (retainsPriorWithMismatch(effectivePrevHcads)) {
      return buildParcelRelation("shared_hcad_assemblage");
    }
    // Agenda plat covering additional sibling HCADs beyond the prior Watchlist set and outside
    // the new Watchlist set isolates metadata while permitting tier sync on the assemblage.
    const agendaHasSiblingBeyondPrev = hasHcadsOutsideSet(normAgendaHcads, effectivePrevHcads);
    const agendaHasHcadOutsideWatch = hasHcadsOutsideSet(normAgendaHcads, watchHcads, {
      treatEmptyCoveredAsUncovered: true,
    });
    if (agendaHasSiblingBeyondPrev && agendaHasHcadOutsideWatch) {
      return buildParcelRelation("shared_hcad_assemblage");
    }
    return buildParcelRelation("reassigned_prev_parcel");
  }

  // Reversed-order fallback when cleanEntryPid is a secondary sibling on a wider Agenda plat
  // containing the prior Watchlist HCAD(s) alongside uncovered siblings outside the new Watchlist.
  if (
    !prevWatchHadSiblingOutsideAgenda &&
    hasOverlappingHcads(effectivePrevHcads, normAgendaHcads) &&
    normAgendaHcads.some((hid) => !effectivePrevHcads.includes(hid) && !watchHcads.includes(hid))
  ) {
    return buildParcelRelation("shared_hcad_assemblage");
  }
  return null;
}

/**
 * Single source of truth for parcel compatibility and distinctness between a Watchlist dossier
 * (or explicit `watchParcelId`) and an Agenda entry.
 *
 * @param {Object} [params]
 * @param {Object|null} [params.watchProp=null] Watchlist property dossier (with `parcelId`,
 *   `campusGroupId`, `hcadAccount`, `appNo`, and optional `parcelDetachedByHuman`).
 * @param {string} [params.watchParcelId=""] Explicit Watchlist parcel ID override.
 * @param {string} [params.prevParcelId=""] Prior canonical parcel ID before an HCAD reassignment.
 * @param {string[]|string} [params.prevHcads=[]] Prior 13-digit HCAD accounts before an HCAD
 *   reassignment (required for symmetric multi-HCAD and `CAMPUS:*` sibling isolation).
 * @param {string} [params.agendaOwnParcelId=""] Agenda item's own canonical parcel ID.
 * @param {string[]|string|undefined} [params.agendaHcads=undefined] Agenda item's effective HCAD
 *   accounts; omit (`undefined` / `null`) for parcel-ID-only lookups, or pass an explicit string
 *   or array (`""` or `[]` when the Agenda filing is unparceled) to enforce multi-member
 *   Watchlist directional sync guards.
 * @param {string} [params.agendaAppNo=""] Agenda filing application number for `pre_hcad_same_app`.
 * @param {boolean} [params.detachedSingleHcad=false] True when the Watchlist edit explicitly
 *   stripped its last HCAD to detach into an unparceled dossier.
 * @param {Object|null} [params.campusIndex=null] Indexed `CAMPUS:*` / member HCAD map.
 * @returns {{
 *   relation: string,
 *   isCompatible: boolean,
 *   allowTierSync: boolean,
 *   allowMetadataAndYearSync: boolean,
 *   allowAgendaToWatchYearSync: boolean,
 *   isDistinct: boolean
 * }} Structured capability flags (`allowAgendaToWatchYearSync` encodes directional Agenda-to-
 *   Watchlist year/HCAD sync eligibility, permitting `pre_hcad_same_app` while blocking zero-HCAD
 *   Agenda filings from overwriting multi-HCAD or multi-member `CAMPUS:*` Watchlist dossiers).
 */
export function classifyWatchlistAgendaParcelRelation({
  watchProp = null,
  watchParcelId = "",
  prevParcelId = "",
  prevHcads = [],
  agendaOwnParcelId = "",
  agendaHcads = undefined,
  agendaAppNo = "",
  detachedSingleHcad = false,
  campusIndex = null,
} = {}) {
  if (detachedSingleHcad) {
    return buildParcelRelation("detached_single_hcad");
  }

  const cleanEntryPid = sanitizeMonitoringText(agendaOwnParcelId);
  const agendaHcadsExplicit = agendaHcads !== undefined && agendaHcads !== null;
  const normAgendaHcads = parseRelatedHcads(agendaHcads);
  const cleanPrevPid = sanitizeMonitoringText(prevParcelId);
  const watchRawPid = sanitizeMonitoringText(watchParcelId || watchProp?.parcelId || "");
  const watchRawCampus = sanitizeMonitoringText(watchProp?.campusGroupId || "");
  const watchHcads = parseRelatedHcads(watchProp?.hcadAccount || "");
  const watchOwnPid =
    sanitizeMonitoringText(watchParcelId) ||
    (watchProp ? resolveWatchPropParcelId(watchProp, campusIndex) : "");
  const effectiveWatchPid = watchOwnPid || watchRawPid;
  const watchMembers = resolveWatchlistMemberHcads(effectiveWatchPid, watchHcads, campusIndex);
  const blockUnparceledAgendaOntoMultiWatch =
    agendaHcadsExplicit && normAgendaHcads.length === 0 && watchMembers.length > 1;
  const watchIsExplicitUnparceled =
    isUnparceledParcelId(effectiveWatchPid) && watchHcads.length === 0 && !watchRawCampus;
  const entryIsUnparceledOrEmpty = !cleanEntryPid || isUnparceledParcelId(cleanEntryPid);

  if (entryIsUnparceledOrEmpty) {
    return buildParcelRelation(
      watchIsExplicitUnparceled ? "both_unparceled" : "unparceled_agenda",
      { allowAgendaToWatchYearSync: watchMembers.length <= 1 }
    );
  }

  if (watchProp?.parcelDetachedByHuman === true && (watchIsExplicitUnparceled || !effectiveWatchPid)) {
    return buildParcelRelation("human_detached_unparceled");
  }

  if (watchIsExplicitUnparceled) {
    if (watchProp && isUnparceledWatchPropMatchingAgendaApp(watchProp, agendaAppNo)) {
      return buildParcelRelation("pre_hcad_same_app");
    }
    return buildParcelRelation("unparceled_watch_vs_parceled_agenda");
  }

  if (!effectiveWatchPid && !watchRawCampus && watchHcads.length === 0) {
    return buildParcelRelation("blank_watch");
  }

  const effectiveWatchHcad13 = normalizeHcad13(effectiveWatchPid);
  const entryHcad13 = normalizeHcad13(cleanEntryPid);
  const exactNonCampusHcadSetMatch =
    !isCampusParcelId(effectiveWatchPid) &&
    !isCampusParcelId(cleanEntryPid) &&
    Boolean(effectiveWatchHcad13 && entryHcad13) &&
    watchHcads.includes(effectiveWatchHcad13) &&
    normAgendaHcads.includes(entryHcad13) &&
    hasExactHcadSetMatch(watchHcads, normAgendaHcads);
  if (exactNonCampusHcadSetMatch) {
    return buildParcelRelation("same_parcel");
  }

  const watchIsExplicitCampus = watchProp
    ? isExplicitCampusIdentity(watchProp)
    : isCampusParcelId(watchParcelId);
  if (effectiveWatchPid === cleanEntryPid) {
    const normPrevHcads = parseRelatedHcads(prevHcads);
    if (
      cleanPrevPid &&
      !watchIsExplicitCampus &&
      normPrevHcads.length > 0 &&
      normAgendaHcads.length > 0 &&
      !hasExactHcadSetMatch(normPrevHcads, watchHcads) &&
      !hasExactHcadSetMatch(watchHcads, normAgendaHcads)
    ) {
      const reassignedSameParent = classifyReassignedPrevParcelRelation({
        cleanPrevPid,
        cleanEntryPid,
        prevHcads: normPrevHcads,
        watchHcads,
        normAgendaHcads,
      });
      if (reassignedSameParent) return reassignedSameParent;
    }
    return classifySameParcelIdRelation({
      effectiveWatchPid,
      watchIsExplicitCampus,
      watchHcads,
      watchMembers,
      normAgendaHcads,
      blockUnparceledAgendaOntoMultiWatch,
    });
  }

  if (cleanPrevPid) {
    const reassignedRelation = classifyReassignedPrevParcelRelation({
      cleanPrevPid,
      cleanEntryPid,
      prevHcads,
      watchHcads,
      normAgendaHcads,
    });
    if (reassignedRelation) return reassignedRelation;
  }

  if (isCampusParcelId(effectiveWatchPid) && isCampusParcelId(cleanEntryPid)) {
    return buildParcelRelation("distinct_campus");
  }

  if (watchIsExplicitCampus && isCampusParcelId(effectiveWatchPid)) {
    const containsMember = normAgendaHcads.some(
      (hid) => watchHcads.includes(hid) || campusIndex?.byMemberHcad?.get(hid) === effectiveWatchPid
    );
    return buildParcelRelation(containsMember ? "campus_contains_agenda" : "distinct_campus");
  }

  // Shared-HCAD assemblage overlap (e.g. single-parcel Watchlist dossier overlapping a multi-HCAD
  // Agenda plat): allow tier sync while keeping parcel metadata and year writes isolated.
  return classifySharedOrDistinct(watchHcads, normAgendaHcads);
}

/**
 * Shared Agenda-vs-Watchlist relation gate for reusing Watchlist designation/neighborhood metadata
 * on an Agenda item: requires both `allowMetadataAndYearSync` and `allowAgendaToWatchYearSync !== false`
 * so `pre_hcad_same_app`, `campus_contains_agenda`, `shared_hcad_assemblage`, and zero-HCAD
 * `unparceled_agenda` filings targeting multi-HCAD dossiers stay isolated symmetrically.
 */
export function canReuseWatchlistMetadataForAgenda(parcelRelation = null) {
  return Boolean(
    !parcelRelation ||
      (parcelRelation.allowMetadataAndYearSync &&
        parcelRelation.allowAgendaToWatchYearSync !== false)
  );
}

/**
 * Extract the deduplicated list of 13-digit member HCAD accounts represented by a cloud
 * `Parcels` record (`hcad_num` + `related_hcads`).
 */
export function getCloudParcelMemberHcads(rawCloudParcel = null) {
  if (!rawCloudParcel || typeof rawCloudParcel !== "object") return [];
  return parseRelatedHcads([rawCloudParcel.hcad_num || "", rawCloudParcel.related_hcads || ""]);
}

/**
 * Return `true` when `memberHcads` represents a multi-HCAD assemblage (> 1 canonical 13-digit
 * HCADs) containing at least one sibling HCAD absent from `coveredHcads`. Normalizes both inputs
 * via `parseRelatedHcads`. When `coveredHcads` normalizes to empty, returns `false` by default
 * unless `{ treatEmptyCoveredAsUncovered: true }` is passed (used to block unparceled zero-HCAD
 * Agenda filings from overwriting multi-HCAD cloud rows).
 */
export function hasUncoveredSiblingHcads(
  memberHcads = [],
  coveredHcads = [],
  { treatEmptyCoveredAsUncovered = false } = {}
) {
  const normMembers = parseRelatedHcads(memberHcads);
  if (normMembers.length <= 1) return false;
  return hasHcadsOutsideSet(normMembers, coveredHcads, { treatEmptyCoveredAsUncovered });
}

/**
 * Return `true` when `rawCloudParcel` covers every HCAD account in `siteHcads` (or is a
 * `CAMPUS:*` record, single-HCAD site, or missing HCAD metadata). Returns `false` when a
 * non-campus single-lot cloud parcel represents only a strict subset of a multi-HCAD site,
 * preventing single-lot clears, standing years, or blank-year resets from overwriting standing
 * sibling lots or human-cleared locks on the multi-HCAD site.
 */
export function doesCloudParcelCoverSiteHcads(rawCloudParcel = null, siteHcads = []) {
  if (!rawCloudParcel || typeof rawCloudParcel !== "object") return true;
  if (isCampusParcelId(rawCloudParcel.parcel_id)) return true;
  const normSite = parseRelatedHcads(siteHcads);
  if (normSite.length <= 1) return true;
  const cloudMembers = getCloudParcelMemberHcads(rawCloudParcel);
  if (cloudMembers.length === 0) return true;
  return doesHcadSetCover(cloudMembers, normSite);
}

/**
 * Return `true` when a multi-HCAD cloud `Parcels` row contains sibling HCAD accounts outside the
 * Watchlist dossier's `hcadAccount` list. Only exempts `CAMPUS:*` cloud rows when the Watchlist
 * dossier itself is an explicit campus card (`parcelId` is `CAMPUS:*` or `campusGroupId` is set),
 * preventing non-campus single-lot Watchlist cards indexed under a campus from wiping or
 * overwriting `CAMPUS:*.year_built`.
 */
export function cloudParcelHasSiblingHcadsOutsideWatch(rawCloudParcel = null, watchProp = null) {
  if (!rawCloudParcel || typeof rawCloudParcel !== "object") return false;
  const watchIsExplicitCampus = isExplicitCampusIdentity(watchProp || {});
  if (isCampusParcelId(rawCloudParcel.parcel_id) && watchIsExplicitCampus) return false;
  const watchHcads = parseRelatedHcads(watchProp?.hcadAccount || "");
  return hasUncoveredSiblingHcads(getCloudParcelMemberHcads(rawCloudParcel), watchHcads, {
    treatEmptyCoveredAsUncovered: true,
  });
}

/**
 * Compute the safe `extraHcads` list passed to `computeSiteDemolitionOverrideState` for an Agenda
 * plat. Excludes cloud `CAMPUS:*` and wider multi-HCAD `hcad_num` / `related_hcads` whenever the
 * plat has its own HCAD(s) (or `review.hcad` was human-edited) so demolished single-lot plats
 * never inherit standing sibling years from other campus lots, and gates Watchlist `hcadAccount`
 * inclusion strictly on non-distinct / full-metadata parcel compatibility.
 */
export function resolveAgendaSiteDemoExtraHcads({
  platItem = null,
  review = null,
  assessment = null,
  watchProp = null,
  agendaOwnParcelId = "",
  parcelRelation = null,
  extraHcads = [],
  campusIndex = null,
} = {}) {
  const out = [];
  const agendaHcads = platItem ? resolveAgendaEffectiveHcads(platItem, review) : [];
  const hcadHumanEdited = hasHumanEditedField(review, "hcad");
  const isCampus = isCampusParcelId(assessment?.parcelId || "");
  const cloudHasExtraNonCampusSiblings = Boolean(
    !isCampus &&
      agendaHcads.length > 0 &&
      hasUncoveredSiblingHcads(
        getCloudParcelMemberHcads(assessment?.rawCloudParcel || assessment?.parcel),
        agendaHcads
      )
  );
  const allowCloudHcads =
    !hcadHumanEdited &&
    !(isCampus && agendaHcads.length > 0) &&
    !cloudHasExtraNonCampusSiblings;
  if (allowCloudHcads && assessment?.parcel) {
    if (assessment.parcel.hcad_num) out.push(assessment.parcel.hcad_num);
    if (assessment.parcel.related_hcads) out.push(assessment.parcel.related_hcads);
  }
  if (watchProp?.hcadAccount) {
    const rel =
      parcelRelation ||
      (platItem
        ? classifyWatchlistAgendaParcelRelation({
            watchProp,
            agendaOwnParcelId: agendaOwnParcelId || assessment?.agendaOwnParcelId || "",
            agendaHcads,
            agendaAppNo: platItem.app || "",
            campusIndex,
          })
        : null);
    if (!platItem || Boolean(rel?.allowMetadataAndYearSync)) {
      out.push(watchProp.hcadAccount);
    }
  }
  for (const extra of Array.isArray(extraHcads) ? extraHcads : []) {
    if (extra) out.push(extra);
  }
  return out;
}

/**
 * Watchlist parcel continuity predicate: returns `true` when `nextParcelId` still identifies the
 * same Watchlist parcel as `prevParcelId` (including promoting a non-detached blank or
 * `UNPARCELED:*` card to its first HCAD), and `false` when switching to a different parcel,
 * crossing an explicit human-detachment boundary (`crossedDetachmentBoundary`), or when a
 * non-campus card (`prevIsExplicitCampus: false`) switches between distinct `prevHcads` and
 * `nextHcads` sets (symmetrically across HCAD order and shared `CAMPUS:*` or non-campus
 * multi-HCAD parent IDs), or transitions from non-empty `prevHcads` onto a `CAMPUS:*`
 * `nextParcelId` with empty/omitted `nextHcads` (whereas non-campus targets with omitted
 * `nextHcads` fall back to `prevParcelId === nextParcelId`), so stale local `yearClearedByHuman`
 * flags do not carry onto the replacement or expanded parcel.
 *
 * @param {Object} [params]
 * @param {string} [params.prevParcelId=""] Prior canonical Watchlist parcel ID.
 * @param {string} [params.nextParcelId=""] Candidate canonical Watchlist parcel ID.
 * @param {boolean} [params.crossedDetachmentBoundary=false] True when detaching or re-parceling
 *   across an explicit human-detachment boundary.
 * @param {boolean} [params.prevIsExplicitCampus=false] True only when the prior Watchlist record
 *   was explicitly a `CAMPUS:*` dossier (`isExplicitCampusIdentity`).
 * @param {string[]|string} [params.prevHcads=[]] Prior Watchlist 13-digit HCAD accounts.
 * @param {string[]|string} [params.nextHcads=[]] Candidate Watchlist 13-digit HCAD accounts.
 * @returns {boolean}
 */
export function isSameWatchlistParcelIdentity({
  prevParcelId = "",
  nextParcelId = "",
  crossedDetachmentBoundary = false,
  prevIsExplicitCampus = false,
  prevHcads = [],
  nextHcads = [],
} = {}) {
  if (crossedDetachmentBoundary) return false;
  const cleanPrev = sanitizeMonitoringText(prevParcelId);
  const cleanNext = sanitizeMonitoringText(nextParcelId);
  if (!cleanPrev || isUnparceledParcelId(cleanPrev)) return true;
  if (!cleanNext || isUnparceledParcelId(cleanNext)) return false;
  if (!prevIsExplicitCampus) {
    const normPrev = parseRelatedHcads(prevHcads);
    const normNext = parseRelatedHcads(nextHcads);
    if (normPrev.length > 0) {
      if (normNext.length > 0) {
        return hasExactHcadSetMatch(normPrev, normNext);
      }
      if (isCampusParcelId(cleanNext)) {
        return false;
      }
    }
  }
  return cleanPrev === cleanNext;
}

function selectCloudSyncRelatedHcads({
  isCloudCampus,
  isMultiMemberCloudRow,
  hasOverlappingEffectiveMember,
  rawCloudParcel,
  rawCloudMembers,
  eligibleEffective,
  normEffective,
  fallbackRelatedHcads,
}) {
  if (isCloudCampus) return rawCloudParcel.related_hcads;
  if (isMultiMemberCloudRow && eligibleEffective.length > 0) {
    if (hasOverlappingEffectiveMember) {
      return parseRelatedHcads([...rawCloudMembers, ...eligibleEffective]).join("; ");
    }
    return rawCloudParcel.related_hcads || rawCloudMembers.join("; ");
  }
  return (
    eligibleEffective.join("; ") ||
    rawCloudParcel?.related_hcads ||
    fallbackRelatedHcads ||
    normEffective.join("; ")
  );
}

/**
 * Resolve Watchlist spatial area inputs (`superNeighborhood`, `subdivisionName`,
 * `explicitAreaIds`, and `suppressStatic`) with consistent `neighborhoodEditedByHuman`
 * fallback suppression across normalization, read-time assessment, and cloud patch builders.
 */
export function resolveWatchlistSpatialAreaInputs(
  watchProp = null,
  { forceSuppressStatic = false } = {}
) {
  const suppressStatic = Boolean(forceSuppressStatic || watchProp?.neighborhoodEditedByHuman);
  return {
    suppressStatic,
    superNeighborhood: sanitizeMonitoringText(
      suppressStatic
        ? watchProp?.neighborhood || ""
        : watchProp?.neighborhood || watchProp?.superNeighborhoodMatch || ""
    ),
    subdivisionName: suppressStatic
      ? ""
      : sanitizeMonitoringText(watchProp?.subdivisionMatch || ""),
    explicitAreaIds: sanitizeMonitoringText(watchProp?.areaIds || watchProp?.area_ids || ""),
  };
}

/**
 * Compute canonical `hcad_num` and `related_hcads` fields for a cloud `Parcels` patch so
 * `queueCloudSyncPlatReview`, `applyParcelAssessmentPatch`, and Watchlist-only parcel syncs share
 * one source of truth: preserves an existing cloud row's established primary `hcad_num`, keeps
 * `CAMPUS:*` memberships authoritative, unions unowned sibling members on overlapping non-campus
 * multi-HCAD cloud rows, and never absorbs HCADs already owned by a distinct canonical parcel in
 * `campusIndex`.
 */
export function resolveCloudSyncHcadFields({
  parcelId = "",
  effectiveHcads = [],
  rawCloudParcel = null,
  fallbackHcadNum = "",
  fallbackRelatedHcads = "",
  campusIndex = null,
} = {}) {
  const rawPid = sanitizeMonitoringText(parcelId);
  const cleanParcelId = isCampusParcelId(rawPid)
    ? canonicalizeCampusId(rawPid)
    : normalizeHcad13(rawPid) || rawPid;
  const normEffective = parseRelatedHcads(effectiveHcads);
  const ownedByOtherParcel = (hid) => {
    const mapped = campusIndex?.byMemberHcad?.get(hid);
    return Boolean(mapped && cleanParcelId && mapped !== cleanParcelId);
  };
  const eligibleEffective = normEffective.filter((hid) => !ownedByOtherParcel(hid));
  const rawCloudMembers = getCloudParcelMemberHcads(rawCloudParcel);
  const rawCloudPrimaryHcad = normalizeHcad13(
    rawCloudParcel?.parcel_id || rawCloudParcel?.hcad_num || ""
  );
  const isCloudCampus = Boolean(
    rawCloudParcel && isCampusParcelId(cleanParcelId) && rawCloudParcel.related_hcads
  );
  const isMultiMemberCloudRow = Boolean(rawCloudParcel && rawCloudMembers.length > 1);
  const hasOverlappingEffectiveMember = hasOverlappingHcads(eligibleEffective, rawCloudMembers);
  const hcad_num =
    rawCloudParcel && (isCloudCampus || isMultiMemberCloudRow || rawCloudPrimaryHcad)
      ? rawCloudParcel.hcad_num ||
        rawCloudPrimaryHcad ||
        eligibleEffective[0] ||
        normEffective[0] ||
        fallbackHcadNum
      : eligibleEffective[0] || normEffective[0] || fallbackHcadNum;
  const related_hcads = selectCloudSyncRelatedHcads({
    isCloudCampus,
    isMultiMemberCloudRow,
    hasOverlappingEffectiveMember,
    rawCloudParcel,
    rawCloudMembers,
    eligibleEffective,
    normEffective,
    fallbackRelatedHcads,
  });
  return { hcad_num, related_hcads };
}
