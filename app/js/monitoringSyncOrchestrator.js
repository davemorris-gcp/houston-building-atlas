/**
 * Zero-DOM in-memory multi-store synchronization orchestrators shared by `app/plat-monitor.html`
 * (`monitoringSyncOrchestrator.js`).
 *
 * Depends strictly downward on `parcelMonitoringModel.js`, `parcelIdentityPolicy.js`,
 * `yearBuiltStateHelpers.js`, `platMonitorHelpers.js`, and `watchlistSyncHelpers.js` (never on UI
 * rendering modules) so every parcel-isolation, HCAD-reassignment, cloud-hydration, tier-sync,
 * Agenda confirmation, Watchlist-only parcel-patch, optimistic cache update, and `Approved_Edits`
 * publish invariant is directly unit-testable in Node without DOM or network I/O. Several
 * orchestrators mutate caller-owned `cycles`, review, Watchlist, or `parcelsById` structures in
 * place as documented on each function.
 */

import {
  buildCampusParcelIndex,
  CLEARED_YEAR_BUILT_SENTINEL,
  isCampusParcelId,
  isExplicitClearedYearBuilt,
  isUnparceledParcelId,
  normalizeHcad13,
  normalizeParcelRecord,
  parseRelatedHcads,
  parseStandingYear,
  resolveCanonicalParcelId,
  sanitizeMonitoringText,
} from "./parcelMonitoringModel.js?v=20261204a";
import {
  applyReviewYearTransition,
  applyWatchPropertyYearTransition,
  extractStandingYear,
  extractStandingYearOrDecade,
  isReviewYearCleared,
  isWatchPropertyYearCleared,
  normalizeNonZeroYearText,
  resolveLinkedReviewPatchYear,
  resolvePublishedOverrideYear,
} from "./yearBuiltStateHelpers.js?v=20261204a";
import {
  asPlainObject,
  classifyWatchlistAgendaParcelRelation,
  cloudParcelHasSiblingHcadsOutsideWatch,
  doesCloudParcelCoverSiteHcads,
  doesHcadSetCover,
  getCloudParcelMemberHcads,
  hasCarriedField,
  hasHcadsOutsideSet,
  hasHumanEditedField,
  hasOverlappingHcads,
  hasUncoveredSiblingHcads,
  isExplicitCampusIdentity,
  isIsoTimestampStrictlyNewer,
  isPlainObject,
  mutateReviewFieldTag,
  normalizeReviewFieldTags,
  pruneStaleCarriedFromCycle,
  resolveAgendaEffectiveHcads,
  resolveCloudSyncHcadFields,
  resolveParcelIdForHcadEdit,
  resolvePersistedParcelId,
  resolveScopedWatchlistMemberHcads,
  resolveWatchPropParcelId,
  resolveWatchlistMemberHcads,
} from "./parcelIdentityPolicy.js?v=20261204a";
import {
  propagatePlatReviewFieldsAcrossCycles,
  stripCorporateSuffixCommas,
} from "./platMonitorHelpers.js?v=20261204a";
import {
  findLinkedPlatReviewsForWatchProperty,
  isArchivedWatchlistStatus,
  syncWatchlistTierToPlatReviews,
  syncWatchlistYearToPlatReviews,
} from "./watchlistSyncHelpers.js?v=20261204a";

/**
 * Returns `true` when a Watchlist dossier's `ownerOfRecord` is blank, a placeholder (`See HCAD` /
 * `Pending HCAD`), or appears copied from the plat developer/design firm.
 */
export function isOwnerMissingOrCopiedFromApplicant(prop = null) {
  const own = stripCorporateSuffixCommas(String(prop?.ownerOfRecord || "").trim());
  if (!own || /^see hcad|^pending hcad/i.test(own)) return true;
  const dev = stripCorporateSuffixCommas(String(prop?.developer || "").trim());
  const des = stripCorporateSuffixCommas(String(prop?.designFirm || "").trim());
  if (dev && own.toUpperCase() === dev.toUpperCase()) return true;
  if (des && des.toUpperCase().includes(own.toUpperCase())) return true;
  return false;
}

/**
 * Returns `true` when a linked Watchlist dossier is active, confirmed, and not flagged for
 * material-change re-review on the Agenda filing.
 */
export function hasActiveConfirmedWatchlistLink(review = null, watchProp = null) {
  return Boolean(
    watchProp &&
      watchProp.tierConfirmed &&
      !isArchivedWatchlistStatus(watchProp.trackerStatus) &&
      !review?.reReviewReason
  );
}

/**
 * Returns `true` when a Tier 3 Agenda review should keep its linked active Tier 3 Watchlist card
 * rather than archiving it during passive edits or tier selections.
 */
export function shouldKeepLinkedWatchlistOnTier3(review = null, watchProp = null) {
  return Boolean(
    review?.tier === "3" &&
      String(watchProp?.tier || "") === "3" &&
      !isArchivedWatchlistStatus(watchProp?.trackerStatus)
  );
}

/**
 * Compute parcel-ID transition and explicit human-detachment state for Watchlist HCAD edits
 * strictly from the Watchlist card's stored identity (`prevStoredParcelId`, `prevHcads`,
 * `prevCampusGroupId`), preventing index-derived `CAMPUS:*` lookups from locking a non-campus
 * card onto an old campus on HCAD replacement or causing unrelated blank-HCAD saves to detach.
 *
 * @returns {{
 *   detachedSingleHcad: boolean,
 *   nextParcelId: string,
 *   nextParcelDetachedByHuman: (boolean|undefined)
 * }} `nextParcelDetachedByHuman` is `undefined` when the edit should preserve the card's existing
 *   `parcelDetachedByHuman` value (e.g. unrelated saves on an already blank-HCAD card).
 */
export function planWatchlistHcadReassignment({
  prevStoredParcelId = "",
  prevHcads = [],
  prevCampusGroupId = "",
  nextHcadIds = [],
} = {}) {
  const cleanStoredPid = sanitizeMonitoringText(prevStoredParcelId);
  const normPrevHcads = parseRelatedHcads(prevHcads);
  const normNextHcads = parseRelatedHcads(nextHcadIds);
  const isExplicitCampusCard = isExplicitCampusIdentity({
    parcelId: cleanStoredPid,
    campusGroupId: prevCampusGroupId,
  });
  const detachedSingleHcad = Boolean(
    !isExplicitCampusCard && normPrevHcads.length > 0 && normNextHcads.length === 0
  );
  const nextParcelId = resolveParcelIdForHcadEdit(cleanStoredPid, normNextHcads);
  let nextParcelDetachedByHuman;
  if (detachedSingleHcad) {
    nextParcelDetachedByHuman = true;
  } else if (normNextHcads.length > 0 || isCampusParcelId(nextParcelId)) {
    nextParcelDetachedByHuman = false;
  }
  return {
    detachedSingleHcad,
    nextParcelId,
    nextParcelDetachedByHuman,
  };
}

function canAgendaSyncYearAndHcadToWatchProperty({
  watchProp = null,
  platItem = null,
  review = null,
  agendaOwnParcelId = "",
  campusIndex = null,
  parcelRelation = null,
} = {}) {
  if (!watchProp) return false;
  if (!platItem && !parcelRelation) return true;
  const agendaHcads = platItem ? resolveAgendaEffectiveHcads(platItem, review) : [];
  const rel =
    parcelRelation ||
    classifyWatchlistAgendaParcelRelation({
      watchProp,
      agendaOwnParcelId,
      agendaHcads,
      agendaAppNo: platItem?.app || "",
      campusIndex,
    });
  return Boolean(rel.allowAgendaToWatchYearSync);
}

function createAgendaEntryClassifier({
  watchProp = null,
  watchParcelId = "",
  prevParcelId = "",
  prevHcads = [],
  detachedSingleHcad = false,
  resolveAgendaContext = () => null,
  campusIndex = null,
} = {}) {
  const cleanPrevPid = sanitizeMonitoringText(prevParcelId);
  const normPrevHcads = parseRelatedHcads(prevHcads);
  const cache = new Map();
  return (cycleKey, appNo) => {
    const entryKey = `${cycleKey}::${appNo}`;
    if (!cache.has(entryKey)) {
      const ctx =
        resolveAgendaContext(cycleKey, appNo, {
          includeWatchProp: false,
          allowMissingReview: true,
        }) || null;
      const relation = classifyWatchlistAgendaParcelRelation({
        watchProp,
        watchParcelId,
        prevParcelId: cleanPrevPid,
        prevHcads: normPrevHcads,
        agendaOwnParcelId: ctx?.assessment?.parcelId || "",
        agendaHcads: ctx ? resolveAgendaEffectiveHcads(ctx.it, ctx.r) : [],
        agendaAppNo: appNo,
        detachedSingleHcad,
        campusIndex,
      });
      cache.set(entryKey, { ctx, relation });
    }
    return cache.get(entryKey);
  };
}

function resolveWatchScopedAgendaContext(
  resolveAgendaContext,
  cycleKey,
  appNo,
  fallbackCtx = null
) {
  if (typeof resolveAgendaContext !== "function") return fallbackCtx;
  return (
    resolveAgendaContext(cycleKey, appNo, {
      includeWatchProp: true,
      allowMissingReview: true,
    }) || fallbackCtx
  );
}

function createTierOnlyReviewSyncOptionsResolver(classify, resolveAgendaContext = () => null) {
  return (entry) => {
    const { ctx, relation } = classify(entry.cycleKey, entry.appNo);
    const includeWatchProp = !relation.isDistinct;
    const entryAssess = includeWatchProp
      ? resolveWatchScopedAgendaContext(resolveAgendaContext, entry.cycleKey, entry.appNo, ctx)
          ?.assessment || null
      : ctx?.assessment || null;
    return {
      includeWatchProp,
      overridePatchYear: entryAssess?.rawCloudParcel
        ? entryAssess.rawCloudParcel.year_built
        : undefined,
    };
  };
}

function extractWatchPropUnblockedStandingYear(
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

// Resolves parcel members and standing construction year for a target parcelId, optionally
// falling back to an unhydrated non-campus Watchlist dossier when `includeNonCampusWatchFallback`
// is enabled (default keeps fallback campus-scoped for `resolvePublishedOverrideParcelYear`).
function resolveCampusAwareParcelStandingContext({
  parcelId = "",
  rawCloudParcel = null,
  watchProp = null,
  campusIndex = null,
  includeNonCampusWatchFallback = false,
} = {}) {
  const isCampus = isCampusParcelId(parcelId);
  const useWatchFallback = !rawCloudParcel && (isCampus || includeNonCampusWatchFallback);
  const parcelMembers = isCampus
    ? resolveWatchlistMemberHcads(parcelId, watchProp?.hcadAccount || "", campusIndex, rawCloudParcel)
    : useWatchFallback
      ? parseRelatedHcads(watchProp?.hcadAccount || "")
      : getCloudParcelMemberHcads(rawCloudParcel);
  const existingCloudStanding = parseStandingYear(rawCloudParcel?.year_built);
  const fallbackWatchStanding = useWatchFallback
    ? extractWatchPropUnblockedStandingYear(watchProp, rawCloudParcel)
    : 0;
  return {
    isCampus,
    parcelMembers,
    existingStandingYear: existingCloudStanding || fallbackWatchStanding,
  };
}

/**
 * Guard Agenda-mode cloud `Parcels.year_built` writes against two cross-lot corruption cases:
 *   1. Uncovered siblings on `CAMPUS:*` or shared non-campus multi-HCAD cloud rows (including
 *      unset `CAMPUS:*` rows backed by a standing-decade Watchlist dossier): prevents single-lot
 *      or unparceled plats from wiping, unsetting, or overwriting an older historic year while
 *      still permitting older-year restorations or writing a standing year onto an unset/cleared
 *      cloud row.
 *   2. Multi-HCAD Agenda expansion overlapping a narrower already-researched cloud parcel:
 *      prevents an unedited, non-cleared review from erasing the narrower parcel's standing
 *      `year_built` to `""` or replacing it with a newer unverified HCAD/Atlas fallback year,
 *      while still permitting older sibling years, explicit human edits, demolition clears (`0`),
 *      or partial-demolition precedence when `siteDemo` proves every member of the narrower cloud
 *      row is demolished.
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
  const agendaHcads = platItem ? resolveAgendaEffectiveHcads(platItem, review) : [];
  const { isCampus, parcelMembers, existingStandingYear } = resolveCampusAwareParcelStandingContext({
    parcelId: pid,
    rawCloudParcel: assessment?.rawCloudParcel,
    watchProp: linkedWatchProp,
    campusIndex,
    includeNonCampusWatchFallback: true,
  });
  if (
    !hasUncoveredSiblingHcads(parcelMembers, agendaHcads, {
      treatEmptyCoveredAsUncovered: true,
    })
  ) {
    // Expanding a non-cleared, non-demolished Agenda review onto a wider multi-HCAD list that
    // overlaps an already-researched narrower cloud parcel must not erase that parcel's standing
    // year_built to "" or overwrite it with a newer unverified HCAD/Atlas fallback when the review
    // carries no local year text (unless siteDemo proves every narrower cloud member demolished).
    const rawCloud = assessment?.rawCloudParcel || null;
    const fallbackStandingPatchYear = parseStandingYear(patchYear);
    const narrowerCloudProvenDemolished = Boolean(
      siteDemo?.anyDemolished && doesHcadSetCover(siteDemo.demolishedIds, parcelMembers)
    );
    const patchWouldRegressNarrowerCloud =
      patchYear === "" ||
      isExplicitClearedYearBuilt(patchYear) ||
      fallbackStandingPatchYear > existingStandingYear;
    if (
      rawCloud &&
      existingStandingYear > 0 &&
      patchWouldRegressNarrowerCloud &&
      !narrowerCloudProvenDemolished &&
      !isReviewYearCleared(review) &&
      !normalizeNonZeroYearText(review?.yearBuilt) &&
      !doesCloudParcelCoverSiteHcads(rawCloud, agendaHcads) &&
      hasOverlappingHcads(parcelMembers, agendaHcads)
    ) {
      return rawCloud.year_built;
    }
    return patchYear;
  }
  const preservedParcelYear = assessment?.rawCloudParcel
    ? assessment.rawCloudParcel.year_built
    : existingStandingYear || "";
  const standingPatchYear = parseStandingYear(patchYear);
  if (standingPatchYear > 0) {
    const watchDecadeStartYr =
      isCampus ||
      !assessment?.rawCloudParcel ||
      !cloudParcelHasSiblingHcadsOutsideWatch(assessment?.rawCloudParcel, linkedWatchProp)
        ? extractWatchPropUnblockedStandingYear(linkedWatchProp, assessment?.rawCloudParcel, {
            includeDecades: true,
          })
        : 0;
    const effectiveStandingFloor = existingStandingYear || watchDecadeStartYr;
    if (!effectiveStandingFloor || standingPatchYear <= effectiveStandingFloor) {
      return patchYear;
    }
    return preservedParcelYear;
  }
  return preservedParcelYear;
}

/**
 * Resolve a safe `primary_address` for Agenda-mode cloud `Parcels` patches and optimistic cache
 * updates: preserves an established `rawCloudParcel.primary_address` whenever `assessment.parcelId`
 * is a `CAMPUS:*` record or `rawCloudParcel` has uncovered sibling HCADs outside the Agenda plat,
 * and otherwise prefers an explicit `review.address` before falling back to cloud, Atlas, or
 * assessment addresses.
 */
export function resolveSafeAgendaCloudPrimaryAddress({
  platItem = null,
  review = null,
  assessment = null,
} = {}) {
  const rawCloud = assessment?.rawCloudParcel || null;
  const agendaHcads = platItem ? resolveAgendaEffectiveHcads(platItem, review) : [];
  const preserveSharedAddress = Boolean(
    rawCloud?.primary_address &&
      (isCampusParcelId(assessment?.parcelId || "") ||
        hasUncoveredSiblingHcads(getCloudParcelMemberHcads(rawCloud), agendaHcads, {
          treatEmptyCoveredAsUncovered: true,
        }))
  );
  if (preserveSharedAddress) return rawCloud.primary_address;
  return (
    review?.address ||
    rawCloud?.primary_address ||
    platItem?.atlas?.primaryAddress ||
    assessment?.parcel?.primary_address ||
    ""
  );
}

/**
 * Zero-DOM in-memory orchestrator for Watchlist-to-Agenda tier-only, archive, removal, and
 * startup reconciliation syncs. Mutates linked review entries inside `cycles` in place and returns
 * touched entries plus a `resolveReviewSyncOptions(entry)` callback that keeps distinct parcels
 * (`pre_hcad_same_app`, `campus_contains_agenda`, `shared_hcad_assemblage`) isolated
 * (`includeWatchProp: false`) and preserves authoritative cloud `Parcels.year_built` (including
 * `""`).
 */
export function syncWatchlistTierOnlyToCycles({
  prop = null,
  newTier = "",
  cycles = null,
  cycleOrder = [],
  reviewer = "",
  nowIso = "",
  respectNewerReviews = false,
  resolveAgendaContext = () => null,
  campusIndex = null,
} = {}) {
  if (!prop || !isPlainObject(cycles)) {
    return {
      touched: [],
      touchedCycles: new Set(),
      resolveReviewSyncOptions: () => ({}),
    };
  }
  const classify = createAgendaEntryClassifier({
    watchProp: prop,
    resolveAgendaContext,
    campusIndex,
  });
  const syncRes = syncWatchlistTierToPlatReviews({
    prop,
    newTier,
    cycles,
    cycleOrder,
    reviewer,
    nowIso,
    respectNewerReviews,
    shouldSyncItem: ({ cycleKey, item }) => classify(cycleKey, item.app).relation.allowTierSync,
  });
  const touched = Array.isArray(syncRes?.touched) ? syncRes.touched : [];
  return {
    touched,
    touchedCycles: new Set(touched.map((t) => t.cycleKey)),
    resolveReviewSyncOptions: createTierOnlyReviewSyncOptionsResolver(
      classify,
      resolveAgendaContext
    ),
  };
}

/**
 * Mint a collision-safe Watchlist dossier ID (`plat-<app>`, or `plat-<app>-<parcelSlug>[-N]`
 * when `baseId` is already held by another live Watchlist dossier).
 */
export function mintUniqueWatchlistId({
  baseId = "",
  parcelId = "",
  existingIds = null,
  fallbackToken = "",
} = {}) {
  const cleanBase = sanitizeMonitoringText(baseId) || "plat-item";
  const taken = existingIds instanceof Set ? existingIds : new Set(existingIds || []);
  if (!taken.has(cleanBase)) return cleanBase;
  const parcelSlug =
    sanitizeMonitoringText(parcelId).replace(/[^A-Za-z0-9_-]+/g, "_") ||
    sanitizeMonitoringText(fallbackToken) ||
    String(Date.now());
  let candidate = `${cleanBase}-${parcelSlug}`;
  let suffix = 2;
  while (taken.has(candidate)) {
    candidate = `${cleanBase}-${parcelSlug}-${suffix++}`;
  }
  return candidate;
}

/**
 * Compute non-shrinking cloud HCAD hydration for an unedited Agenda review: returns the unioned
 * `"; "` HCAD string only when cloud supplies accounts missing from `staticHcad`, or `""` when
 * cloud adds nothing new, when `parcelId` is a `CAMPUS:*` rollup (even on unparceled plats), when
 * `isDistinctParcel` is true, or when a wider multi-HCAD cloud row has uncovered siblings and the
 * review is unparceled or carries a human-edited, carried, or cleared construction year.
 */
export function planCloudHydrationReviewHcad({
  parcelId = "",
  staticHcad = "",
  cloudHcadNum = "",
  cloudRelatedHcads = "",
  review = null,
  isDistinctParcel = false,
} = {}) {
  if (isCampusParcelId(parcelId) || isDistinctParcel) {
    return "";
  }
  const staticItemHcads = parseRelatedHcads(staticHcad);
  const cloudParcelHcads = parseRelatedHcads([cloudHcadNum, cloudRelatedHcads]);
  if (
    !hasHcadsOutsideSet(cloudParcelHcads, staticItemHcads, {
      treatEmptyCoveredAsUncovered: true,
    })
  ) {
    return "";
  }
  if (
    hasUncoveredSiblingHcads(cloudParcelHcads, staticItemHcads, {
      treatEmptyCoveredAsUncovered: true,
    }) &&
    (staticItemHcads.length === 0 ||
      hasHumanEditedField(review, "yearBuilt") ||
      isReviewYearCleared(review) ||
      hasCarriedField(review, "yearBuilt"))
  ) {
    return "";
  }
  return parseRelatedHcads([...staticItemHcads, ...cloudParcelHcads]).join("; ");
}

function applyAgendaSiteYearToWatchProperty(watchProp, siteYearState) {
  if (!watchProp || !siteYearState) return false;
  if (siteYearState.yearSuppressed) {
    return applyWatchPropertyYearTransition(watchProp, { mode: "clear" });
  }
  if (siteYearState.effectiveYear) {
    return applyWatchPropertyYearTransition(watchProp, {
      mode: "set",
      yearText: siteYearState.effectiveYear,
    });
  }
  if (siteYearState.siteDemo?.anyDemolished) {
    return applyWatchPropertyYearTransition(watchProp, { mode: "unset" });
  }
  return false;
}

function mergeAgendaMetadataIntoWatchProperty(
  existing,
  {
    siteYearState = null,
    resolvedAddress = "",
    resolvedHcad = "",
    resolvedDesignation = "",
    resolvedThreat = "",
    campusIndex = null,
  } = {}
) {
  if (!existing) return false;
  let changed = siteYearState
    ? applyAgendaSiteYearToWatchProperty(existing, siteYearState)
    : false;
  if (resolvedAddress && (!existing.address || existing.address === existing.propertyName)) {
    if (existing.address !== resolvedAddress) {
      existing.address = resolvedAddress;
      changed = true;
    }
  }
  if (resolvedHcad) {
    const mergedHcads = parseRelatedHcads([existing.hcadAccount || "", resolvedHcad]);
    const nextHcad = mergedHcads.length ? mergedHcads.join(", ") : resolvedHcad;
    if (nextHcad && nextHcad !== existing.hcadAccount) {
      existing.hcadAccount = nextHcad;
      changed = true;
    }
    if (mergedHcads.length && isUnparceledParcelId(existing.parcelId)) {
      const promotedPid = resolveCanonicalParcelId(
        {
          parcelId: resolveParcelIdForHcadEdit(existing.parcelId, mergedHcads),
          campusGroupId: existing.campusGroupId || "",
          hcadIds: mergedHcads,
          appNo: existing.appNo || "",
          address: existing.address || resolvedAddress || "",
          name: existing.propertyName || "",
        },
        campusIndex
      );
      const storedPromotedPid = resolvePersistedParcelId(promotedPid, {
        prevStoredParcelId: existing.parcelId || "",
        campusGroupId: existing.campusGroupId || "",
        hcadIds: mergedHcads,
      });
      if (storedPromotedPid && storedPromotedPid !== existing.parcelId) {
        existing.parcelId = storedPromotedPid;
        existing.parcelDetachedByHuman = false;
        changed = true;
      }
    }
  }
  if (
    resolvedDesignation &&
    (!existing.designation || existing.designation === "None" || existing.designation === "None found")
  ) {
    if (existing.designation !== resolvedDesignation) {
      existing.designation = resolvedDesignation;
      changed = true;
    }
  }
  if (resolvedThreat && !existing.threatCategory) {
    existing.threatCategory = resolvedThreat;
    changed = true;
  }
  return changed;
}

/**
 * Apply a flushed Agenda construction-year edit onto a linked Watchlist dossier only when the
 * Watchlist-vs-Agenda relation allows parcel year sync (`same_parcel`, single-HCAD
 * `unparceled_agenda`, or `pre_hcad_same_app`; zero-HCAD plats are blocked from overwriting
 * multi-HCAD or multi-member `CAMPUS:*` dossiers), preventing single-lot Agenda edits from
 * overwriting a `CAMPUS:*` dossier.
 */
export function applyAgendaFlushedYearToWatchProperty({
  watchProp = null,
  siteYearState = null,
  platItem = null,
  review = null,
  agendaOwnParcelId = "",
  campusIndex = null,
} = {}) {
  if (
    !watchProp ||
    !siteYearState ||
    !canAgendaSyncYearAndHcadToWatchProperty({
      watchProp,
      platItem,
      review,
      agendaOwnParcelId,
      campusIndex,
    })
  ) {
    return false;
  }
  return applyAgendaSiteYearToWatchProperty(watchProp, siteYearState);
}

/**
 * Apply a passive Agenda metadata/year edit onto an existing Watchlist dossier in place while
 * honoring `allowAgendaToWatchYearSync` (`same_parcel`, single-HCAD `unparceled_agenda`, and
 * `pre_hcad_same_app` sync, whereas `campus_contains_agenda`, `shared_hcad_assemblage`, and
 * zero-HCAD Agenda filings targeting multi-HCAD or multi-member `CAMPUS:*` dossiers preserve the
 * dossier's construction year and member HCAD list).
 */
export function applyAgendaPassiveEditToWatchProperty({
  existing = null,
  platItem = null,
  review = null,
  siteYearState = null,
  resolvedAddress = "",
  resolvedHcad = "",
  resolvedDesignation = "",
  resolvedThreat = "",
  agendaOwnParcelId = "",
  campusIndex = null,
} = {}) {
  if (!existing) return false;
  const allowYearAndHcadSync = canAgendaSyncYearAndHcadToWatchProperty({
    watchProp: existing,
    platItem,
    review,
    agendaOwnParcelId,
    campusIndex,
  });
  return mergeAgendaMetadataIntoWatchProperty(existing, {
    siteYearState: allowYearAndHcadSync ? siteYearState : null,
    resolvedAddress,
    resolvedHcad: allowYearAndHcadSync ? resolvedHcad : "",
    resolvedDesignation,
    resolvedThreat,
    campusIndex,
  });
}

function markReviewExplicitTierConfirmation(review, { clearReReviewReason = true } = {}) {
  mutateReviewFieldTag(review, "humanEditedFields", "tier", "add");
  delete review.derivedFromParcel;
  delete review.carriedConfirmedFromCycle;
  pruneStaleCarriedFromCycle(review);
  if (clearReReviewReason) {
    delete review.reReviewReason;
  }
}

/**
 * Apply Tier 1/2/3-keep confirmation transitions to an Agenda review (and optionally an existing
 * compatible Watchlist dossier) in place while enforcing `campus_contains_agenda` year/HCAD
 * isolation.
 *
 * @param {Object} [params]
 * @param {Object|null} [params.review=null] Mutable Agenda review object.
 * @param {Object|null} [params.platItem=null] Static Agenda plat record.
 * @param {Object|null} [params.existing=null] Optional compatible Watchlist dossier.
 * @param {string} [params.tier=""] Target priority tier (`"1"`, `"2"`, or `"3"`).
 * @param {boolean} [params.explicitConfirm=false] True when staff explicitly confirmed the tier.
 * @param {Object|null} [params.siteYearState=null] Resolved site construction-year state.
 * @param {Object} [params.resolvedMeta={}] Optional pre-resolved metadata bag:
 *   `{ resolvedAddress="", resolvedHcad="", resolvedDesig="", resolvedThreat="", resolvedNb="",
 *      cleanHcadOwner="", cleanDeveloper="", cleanDesignFirm="", pcIso="", hearingIso="" }`.
 * @param {string} [params.agendaOwnParcelId=""] Agenda item's own canonical parcel ID.
 * @param {string} [params.nowIso=""] ISO-8601 timestamp for updated fields.
 * @param {string} [params.reviewerId=""] Reviewer display label.
 * @param {Object|null} [params.campusIndex=null] Indexed `CAMPUS:*` / member HCAD map.
 * @returns {{ tierConfirmedFlipped: boolean, reviewClearedDuringPromote: boolean, confirmFields: string[] }}
 */
export function applyAgendaConfirmToReviewAndWatchProperty({
  review = null,
  platItem = null,
  existing = null,
  tier = "",
  explicitConfirm = false,
  siteYearState = null,
  resolvedMeta = {},
  agendaOwnParcelId = "",
  nowIso = "",
  reviewerId = "",
  campusIndex = null,
} = {}) {
  if (!review) {
    return {
      tierConfirmedFlipped: false,
      reviewClearedDuringPromote: false,
      confirmFields: [],
    };
  }
  const meta = asPlainObject(resolvedMeta);
  const tierConfirmedFlipped = review.tierConfirmed !== true;
  review.tierConfirmed = true;
  if (explicitConfirm) {
    markReviewExplicitTierConfirmation(review, { clearReReviewReason: true });
  } else {
    delete review.reReviewReason;
    normalizeReviewFieldTags(review, "humanEditedFields");
  }
  if (nowIso) review.updated = nowIso;

  const promoteYearSuppressed = Boolean(siteYearState?.yearSuppressed);
  const reviewClearedDuringPromote = Boolean(
    promoteYearSuppressed &&
      !isReviewYearCleared(review) &&
      applyReviewYearTransition(review, { mode: "clear", carriedTag: "clear" })
  );

  if (existing) {
    existing.tier = tier;
    if (explicitConfirm) {
      existing.tierConfirmed = true;
      existing.humanEdited = true;
    }
    if (isArchivedWatchlistStatus(existing.trackerStatus) && explicitConfirm) {
      existing.trackerStatus = tier === "1" ? "Active / High Priority" : "Monitoring";
      existing.archivedAt = "";
    } else if (tier === "1" && existing.trackerStatus === "Monitoring") {
      existing.trackerStatus = "Active / High Priority";
    } else if ((tier === "2" || tier === "3") && existing.trackerStatus === "Active / High Priority") {
      existing.trackerStatus = "Monitoring";
    }

    const allowYearAndHcadSync = canAgendaSyncYearAndHcadToWatchProperty({
      watchProp: existing,
      platItem,
      review,
      agendaOwnParcelId,
      campusIndex,
    });
    mergeAgendaMetadataIntoWatchProperty(existing, {
      siteYearState: allowYearAndHcadSync ? siteYearState : null,
      resolvedAddress: meta.resolvedAddress || "",
      resolvedHcad: allowYearAndHcadSync ? meta.resolvedHcad || "" : "",
      resolvedDesignation: meta.resolvedDesig || "",
      resolvedThreat: meta.resolvedThreat || "",
      campusIndex,
    });

    const at = platItem?.atlas || {};
    if (!existing.propertyName) existing.propertyName = platItem?.name || meta.resolvedAddress || "";
    existing.platProjectName = platItem?.name || existing.platProjectName || "";
    if (meta.resolvedNb && !existing.neighborhood) existing.neighborhood = meta.resolvedNb;
    const ownerMissing = isOwnerMissingOrCopiedFromApplicant(existing);
    if (meta.cleanHcadOwner && ownerMissing) {
      existing.ownerOfRecord = meta.cleanHcadOwner;
    } else {
      existing.ownerOfRecord = stripCorporateSuffixCommas(existing.ownerOfRecord || "");
    }
    existing.legalDescription = existing.legalDescription || at.legalDescription || "";
    existing.developer = meta.cleanDeveloper || stripCorporateSuffixCommas(existing.developer || "");
    if (meta.cleanDesignFirm && !existing.designFirm) {
      existing.designFirm = meta.cleanDesignFirm;
    }
    existing.appNo = existing.appNo || platItem?.app || "";
    existing.linkedAppNo = platItem?.linkedAppNo || existing.linkedAppNo || "";
    existing.section = platItem?.section || existing.section || "";
    existing.source = existing.source || "plat_confirmed";
    existing.sourceCycleKey = platItem?._cycleKey || existing.sourceCycleKey || "";
    existing.pcMeetingDate = meta.pcIso || "";
    if (meta.hearingIso) existing.hearingDateIso = meta.hearingIso;
    if (platItem?.pdf) existing.platPdf = platItem.pdf;
    if (platItem?.noticePdf) existing.noticePdf = platItem.noticePdf;
    existing.priorCycles =
      Array.isArray(platItem?.priorCycles) && platItem.priorCycles.length
        ? platItem.priorCycles
        : existing.priorCycles || [];
    existing.keyDates = {
      ...(existing.keyDates || {}),
      monitoringStarted: existing.keyDates?.monitoringStarted || String(nowIso || "").slice(0, 10),
      planningCommission: meta.pcIso || existing.keyDates?.planningCommission || "",
      publicHearingDate: meta.hearingIso || existing.keyDates?.publicHearingDate || "",
    };
    if (review.why && (!existing.notes || existing.notes.startsWith("Flagged on Planning Commission"))) {
      existing.notes = review.why;
    }
    if (nowIso) existing.updatedAt = nowIso;
    if (reviewerId) existing.updatedBy = reviewerId;
  }

  const confirmFields = [
    ...(explicitConfirm || tierConfirmedFlipped ? ["tier"] : []),
    ...(reviewClearedDuringPromote ? ["yearBuilt"] : []),
  ];
  return {
    tierConfirmedFlipped,
    reviewClearedDuringPromote,
    confirmFields,
  };
}

/**
 * Apply Tier 3 (plat log only), Tier 4, or blank-tier downgrade state transitions to an Agenda
 * review in place.
 */
export function applyAgendaDowngradeReviewState({
  review = null,
  tier = "",
  explicitConfirm = false,
  nowIso = "",
} = {}) {
  if (!review) return;
  review.tierConfirmed =
    tier === "3" || tier === "4"
      ? Boolean(explicitConfirm || review.tierConfirmed)
      : false;
  if (explicitConfirm) {
    markReviewExplicitTierConfirmation(review, {
      clearReReviewReason: Boolean(review.tierConfirmed),
    });
  }
  if (nowIso) review.updated = nowIso;
}

function createNonDistinctReviewMetadataSyncer({
  saved,
  watchOwnParcelId,
  isParcelReassigned,
  cycles,
  classifyEntry,
  resolveAgendaContext = null,
  nowIso = "",
}) {
  const metadataSyncedKeys = new Set();
  return (cycleKey, appNo, { createIfMissing = false } = {}) => {
    const entryKey = `${cycleKey}::${appNo}`;
    if (metadataSyncedKeys.has(entryKey)) return false;
    const cyc = cycles[cycleKey];
    if (!cyc) return false;
    if (!cyc.reviews || typeof cyc.reviews !== "object") cyc.reviews = {};
    const existingRev = cyc.reviews[appNo];
    if (!existingRev && !createIfMissing) return false;
    metadataSyncedKeys.add(entryKey);

    if (classifyEntry(cycleKey, appNo).relation.isDistinct) return false;
    const baseRev = existingRev || {};
    const prevHcad = baseRev.hcad || "";
    let nextHcad = prevHcad;
    if (saved.hcadAccount) {
      if (isParcelReassigned) {
        nextHcad = saved.hcadAccount;
      } else {
        const prevHcads = parseRelatedHcads(prevHcad);
        const savedHcads = parseRelatedHcads(saved.hcadAccount);
        const addsNew = hasHcadsOutsideSet(savedHcads, prevHcads, {
          treatEmptyCoveredAsUncovered: true,
        });
        nextHcad = addsNew
          ? parseRelatedHcads([...prevHcads, ...savedHcads]).join(", ")
          : prevHcad || saved.hcadAccount;
      }
    }
    const persistedWatchPid = resolvePersistedParcelId(watchOwnParcelId, {
      prevStoredParcelId: isCampusParcelId(baseRev.parcelId) ? "" : baseRev.parcelId || "",
      hcadIds: parseRelatedHcads(nextHcad),
    });
    const nextParcelId = persistedWatchPid || baseRev.parcelId;
    const nextAddress = saved.address || baseRev.address;
    const nextThreat = saved.threatCategory || baseRev.threatCategory;
    const parcelIdentityChanged = nextParcelId !== baseRev.parcelId || nextHcad !== prevHcad;
    const changed =
      !existingRev ||
      parcelIdentityChanged ||
      nextAddress !== baseRev.address ||
      nextThreat !== baseRev.threatCategory;
    if (changed) {
      const shouldAdvanceUpdated = Boolean(
        nowIso && isIsoTimestampStrictlyNewer(nowIso, baseRev.updated)
      );
      cyc.reviews[appNo] = {
        ...baseRev,
        parcelId: nextParcelId,
        address: nextAddress,
        hcad: nextHcad,
        threatCategory: nextThreat,
        ...(shouldAdvanceUpdated ? { updated: nowIso } : {}),
      };
    }
    if (parcelIdentityChanged && typeof resolveAgendaContext === "function") {
      // When an HCAD-only promotion or reassignment attaches a review with an existing local
      // year or explicit clear to a wider CAMPUS/multi-HCAD cloud row, lock yearBuilt so
      // subsequent cloud reloads cannot overwrite it with a sibling parcel's standing year.
      const targetRev = cyc.reviews[appNo];
      const hasLocalYear = Boolean(normalizeNonZeroYearText(targetRev?.yearBuilt));
      const hasLocalClear = isReviewYearCleared(targetRev);
      if (
        (hasLocalYear || hasLocalClear) &&
        hasWiderCloudSiblingsOutsideWatch(resolveAgendaContext, cycleKey, appNo, saved)
      ) {
        mutateReviewFieldTag(targetRev, "humanEditedFields", "yearBuilt", "add");
      }
    }
    return changed;
  };
}

function hasWiderCloudSiblingsOutsideWatch(resolveAgendaContext, cycleKey, appNo, watchProp) {
  const entryRawCloud = resolveAgendaContext(cycleKey, appNo, {
    includeWatchProp: false,
    allowMissingReview: true,
  })?.assessment?.rawCloudParcel;
  return cloudParcelHasSiblingHcadsOutsideWatch(entryRawCloud, watchProp);
}

function syncWatchlistYearWithWiderCloudLock({
  prop,
  cycles,
  cycleOrder,
  transitionArgs,
  nowIso,
  classifyEntry,
  resolveAgendaContext,
}) {
  return syncWatchlistYearToPlatReviews({
    prop,
    cycles,
    cycleOrder,
    ...transitionArgs,
    nowIso,
    shouldSyncItem: ({ cycleKey, item }) =>
      classifyEntry(cycleKey, item.app).relation.allowMetadataAndYearSync,
    resolveHumanLock: ({ cycleKey, item }) =>
      transitionArgs.mode !== "unset" &&
      hasWiderCloudSiblingsOutsideWatch(resolveAgendaContext, cycleKey, item.app, prop)
        ? "mark"
        : "clear",
  });
}

function syncLinkedReviewMetadataForWatchlist({
  saved,
  cycles,
  cycleOrder,
  classifyEntry,
  syncMetadata,
  touchedCycles,
  syncedReviews,
  createIfMissing = false,
}) {
  // Match strictly via `saved` (appNo, normalized address, or new HCAD; never injecting the prior
  // parcel ID into `hcadAccount`) so unrelated plats on a mistyped prior HCAD are never hijacked.
  // Running metadata sync before year sync ensures post-reassignment `review.hcad` is written
  // before `syncWatchlistYearWithWiderCloudLock` / `hasWiderCloudSiblingsOutsideWatch` resolves
  // cloud rows.
  const matches = findLinkedPlatReviewsForWatchProperty({
    prop: saved,
    cycles,
    cycleOrder,
    shouldIncludeItem: ({ cycleKey, item }) =>
      classifyEntry(cycleKey, item.app).relation.allowMetadataAndYearSync,
  });
  for (const m of matches) {
    if (syncMetadata(m.cycleKey, m.appNo, { createIfMissing })) {
      touchedCycles.add(m.cycleKey);
      syncedReviews.set(`${m.cycleKey}::${m.appNo}`, {
        cycleKey: m.cycleKey,
        appNo: m.appNo,
      });
    }
  }
}

function buildWatchlistSaveReviewSyncOptionsResolver({
  saved,
  watchOwnParcelId,
  yearPlan,
  classifyEntry,
  resolveAgendaContext,
  campusIndex,
}) {
  const watchHcads = parseRelatedHcads(saved?.hcadAccount || "");
  const savedIsExplicitCampus = isExplicitCampusIdentity(saved || {});
  return (entry) => {
    const { ctx, relation } = classifyEntry(entry.cycleKey, entry.appNo);
    if (relation.isDistinct) {
      // Even when a Watchlist dossier and Agenda review have distinct metadata scopes, an Agenda
      // entry resolving to the same canonical parcelId (e.g. an explicit CAMPUS:* card whose
      // HCADs are covered by the synced parcel) may carry the Watchlist year edit so long as
      // neither side leaves uncovered siblings; narrower Agenda subsets keep the existing cloud
      // year here and rely on narrowerAgendaSyncedParcelIds -> planWatchlistOnlyCloudParcelPatch.
      const agendaHcads = ctx ? resolveAgendaEffectiveHcads(ctx.it, ctx.r) : [];
      const watchHasExtraSiblings = hasHcadsOutsideSet(watchHcads, agendaHcads);
      const sameParcelAsWatch = Boolean(
        watchOwnParcelId && ctx?.assessment?.parcelId === watchOwnParcelId
      );
      let canApplyWatchYear = Boolean(
        sameParcelAsWatch && yearPlan?.watchYearInputChanged && !watchHasExtraSiblings
      );
      if (
        canApplyWatchYear &&
        ctx?.assessment?.parcelId &&
        (!isCampusParcelId(ctx.assessment.parcelId) || !savedIsExplicitCampus)
      ) {
        const syncedFields = resolveCloudSyncHcadFields({
          parcelId: ctx.assessment.parcelId,
          effectiveHcads: agendaHcads,
          rawCloudParcel: ctx.assessment.rawCloudParcel,
          fallbackHcadNum: ctx.assessment.parcel?.hcad_num || "",
          fallbackRelatedHcads: ctx.assessment.parcel?.related_hcads || "",
          campusIndex,
        });
        const syncedMembers = parseRelatedHcads([
          syncedFields.hcad_num,
          syncedFields.related_hcads,
        ]);
        if (
          hasUncoveredSiblingHcads(syncedMembers, watchHcads, {
            treatEmptyCoveredAsUncovered: true,
          })
        ) {
          canApplyWatchYear = false;
        }
      }
      return {
        includeWatchProp: false,
        overridePatchYear: canApplyWatchYear
          ? yearPlan.nextParcelYear
          : ctx?.assessment?.rawCloudParcel
            ? ctx.assessment.rawCloudParcel.year_built
            : undefined,
      };
    }
    const entryAssess =
      resolveWatchScopedAgendaContext(resolveAgendaContext, entry.cycleKey, entry.appNo, ctx)
        ?.assessment || null;
    if (
      yearPlan?.watchYearInputChanged &&
      watchOwnParcelId &&
      entryAssess?.parcelId === watchOwnParcelId
    ) {
      const hasUncoveredCloudSiblings = cloudParcelHasSiblingHcadsOutsideWatch(
        entryAssess?.rawCloudParcel,
        saved
      );
      return {
        includeWatchProp: true,
        overridePatchYear: hasUncoveredCloudSiblings
          ? entryAssess.rawCloudParcel.year_built
          : yearPlan.nextParcelYear,
      };
    }
    return {
      includeWatchProp: true,
      overridePatchYear: yearPlan?.watchYearInputChanged
        ? undefined
        : resolveLinkedReviewPatchYear({
            watchOwnParcelId,
            entryParcelId: entryAssess?.parcelId || "",
            yearPlan,
            cachedEntryParcelYear: entryAssess?.rawCloudParcel
              ? entryAssess.rawCloudParcel.year_built
              : undefined,
          }),
    };
  };
}

function collectNarrowerAgendaSyncedParcelIds({
  orderedSyncedReviews,
  saved,
  watchOwnParcelId,
  classifyEntry,
  resolveAgendaContext,
  campusIndex,
}) {
  const narrowerPids = new Set();
  const watchMembers = resolveScopedWatchlistMemberHcads(saved, watchOwnParcelId, campusIndex);
  const savedIsExplicitCampus = isExplicitCampusIdentity(saved);
  if (watchMembers.length === 0 && !savedIsExplicitCampus) return narrowerPids;

  const fullyCoveredNonDistinctPids = new Set();
  for (const entry of orderedSyncedReviews) {
    const { ctx, relation } = classifyEntry(entry.cycleKey, entry.appNo);
    // Re-resolve non-distinct entries after syncMetadata: classifyEntry caches the pre-metadata
    // ctx snapshot, while queueCloudSyncPlatReview syncs non-distinct reviews with includeWatchProp: true.
    const effectiveCtx = relation.isDistinct
      ? ctx
      : resolveWatchScopedAgendaContext(resolveAgendaContext, entry.cycleKey, entry.appNo, ctx);
    const entryPid = effectiveCtx?.assessment?.parcelId || ctx?.assessment?.parcelId || "";
    if (!entryPid) continue;
    const effectiveHcads = effectiveCtx
      ? resolveAgendaEffectiveHcads(effectiveCtx.it, effectiveCtx.r)
      : [];
    const agendaNarrowerThanWatch =
      watchMembers.length > 0 &&
      hasHcadsOutsideSet(watchMembers, effectiveHcads, {
        treatEmptyCoveredAsUncovered: true,
      });
    // Explicit CAMPUS:* Agenda syncs preserve shared cloud primary_address, and narrower Agenda
    // HCAD subsets omit wider Watchlist members; keep both eligible for Watchlist-only fallback.
    const needsWatchFallback =
      agendaNarrowerThanWatch || (savedIsExplicitCampus && isCampusParcelId(entryPid));
    if (needsWatchFallback) {
      narrowerPids.add(entryPid);
    } else if (!relation.isDistinct) {
      fullyCoveredNonDistinctPids.add(entryPid);
    }
  }
  for (const pid of fullyCoveredNonDistinctPids) {
    narrowerPids.delete(pid);
  }
  return narrowerPids;
}

/**
 * Synchronize a saved Watchlist property edit onto linked Biweekly Plat Review cycles in place
 * using unified parcel-relation classification, returning exact cycle keys to persist,
 * ordered review entries to cloud-sync, parcel IDs requiring a Watchlist-only fallback patch
 * (`narrowerAgendaSyncedParcelIds`: narrower Agenda subsets omitting wider Watchlist HCADs and
 * explicit `CAMPUS:*` parcels whose Agenda sync preserves shared cloud `primary_address`), and a
 * per-entry sync option resolver.
 *
 * @param {Object} [params]
 * @param {Object|null} [params.saved] Saved Watchlist dossier record.
 * @param {Object|null} [params.yearPlan] Planned construction-year transition and cloud-sync flags.
 * @param {string} [params.watchOwnParcelId=""] Canonical parcel ID resolved for `saved`.
 * @param {string} [params.prevParcelId=""] Prior parcel ID before this Watchlist edit.
 * @param {Array<string>|string} [params.prevHcads=[]] Prior HCAD accounts before this edit.
 * @param {boolean} [params.detachedSingleHcad=false] True when a non-campus card explicitly cleared its HCADs.
 * @param {Object|null} [params.cycles=null] Mutable cycle map updated in place.
 * @param {Array<string>} [params.cycleOrder=[]] Ordered cycle keys to scan.
 * @param {string} [params.reviewerId=""] Reviewer label for tier-sync updates.
 * @param {string} [params.nowIso=""] Candidate ISO-8601 timestamp (monotonically advances metadata-synced `review.updated`).
 * @param {function(string, string, { includeWatchProp?: boolean, allowMissingReview?: boolean }=): ({ it: Object, r: Object, assessment: Object }|null)} [params.resolveAgendaContext]
 *   Resolves an Agenda entry's context; when `includeWatchProp` is `true`, `assessment` must incorporate `saved`.
 * @param {Object|null} [params.campusIndex=null] Indexed `CAMPUS:*` / member HCAD map.
 * @returns {{
 *   touchedCycles: Set<string>,
 *   orderedSyncedReviews: Array<{ cycleKey: string, appNo: string }>,
 *   narrowerAgendaSyncedParcelIds: Set<string>,
 *   resolveReviewSyncOptions: function({ cycleKey: string, appNo: string }): { includeWatchProp?: boolean, overridePatchYear?: (number|string|undefined) }
 * }}
 */
export function syncWatchlistPropertySaveToCycles({
  saved,
  yearPlan,
  watchOwnParcelId = "",
  prevParcelId = "",
  prevHcads = [],
  detachedSingleHcad = false,
  cycles = null,
  cycleOrder = [],
  reviewerId = "",
  nowIso = "",
  resolveAgendaContext = () => null,
  campusIndex = null,
} = {}) {
  const touchedCycles = new Set();
  const syncedReviews = new Map();
  if (!saved || !isPlainObject(cycles)) {
    return {
      touchedCycles,
      orderedSyncedReviews: [],
      narrowerAgendaSyncedParcelIds: new Set(),
      resolveReviewSyncOptions: () => ({}),
    };
  }

  const cleanPrevPid = sanitizeMonitoringText(prevParcelId);
  const normPrevHcads = parseRelatedHcads(prevHcads);
  const normSavedHcads = parseRelatedHcads(saved.hcadAccount || "");
  const nonCampusSiblingReassigned = Boolean(
    !isExplicitCampusIdentity(saved) &&
      normPrevHcads.length > 0 &&
      normSavedHcads.length > 0 &&
      !hasOverlappingHcads(normPrevHcads, normSavedHcads)
  );
  const isParcelReassigned = Boolean(
    !detachedSingleHcad &&
      ((watchOwnParcelId && cleanPrevPid && watchOwnParcelId !== cleanPrevPid) ||
        nonCampusSiblingReassigned)
  );
  const classifyEntry = createAgendaEntryClassifier({
    watchProp: saved,
    watchParcelId: watchOwnParcelId,
    prevParcelId: cleanPrevPid,
    prevHcads,
    detachedSingleHcad,
    resolveAgendaContext,
    campusIndex,
  });

  const syncRes = syncWatchlistTierToPlatReviews({
    prop: saved,
    newTier: saved.tier,
    cycles,
    cycleOrder,
    reviewer: reviewerId,
    nowIso,
    shouldSyncItem: ({ cycleKey, item }) => classifyEntry(cycleKey, item.app).relation.allowTierSync,
  });

  const syncMetadata = createNonDistinctReviewMetadataSyncer({
    saved,
    watchOwnParcelId,
    isParcelReassigned,
    cycles,
    classifyEntry,
    resolveAgendaContext,
    nowIso,
  });

  for (const t of syncRes.touched) {
    syncMetadata(t.cycleKey, t.appNo);
    touchedCycles.add(t.cycleKey);
    syncedReviews.set(`${t.cycleKey}::${t.appNo}`, { cycleKey: t.cycleKey, appNo: t.appNo });
  }

  const hasAddedHcads = hasHcadsOutsideSet(normSavedHcads, normPrevHcads, {
    treatEmptyCoveredAsUncovered: true,
  });
  if (isParcelReassigned || hasAddedHcads) {
    syncLinkedReviewMetadataForWatchlist({
      saved,
      cycles,
      cycleOrder,
      classifyEntry,
      syncMetadata,
      touchedCycles,
      syncedReviews,
      createIfMissing: isParcelReassigned,
    });
  }

  if (yearPlan?.watchYearInputChanged && yearPlan?.transitionArgs) {
    const yrSyncRes = syncWatchlistYearWithWiderCloudLock({
      prop: saved,
      cycles,
      cycleOrder,
      transitionArgs: yearPlan.transitionArgs,
      nowIso,
      classifyEntry,
      resolveAgendaContext,
    });
    for (const t of yrSyncRes.touched) {
      syncMetadata(t.cycleKey, t.appNo);
      touchedCycles.add(t.cycleKey);
      syncedReviews.set(`${t.cycleKey}::${t.appNo}`, { cycleKey: t.cycleKey, appNo: t.appNo });
    }
  }

  // Order full-scope non-distinct reviews ahead of narrower distinct reviews (cycleKey descending
  // within each group) so queueCloudSyncPlatReviews's first-entry-wins skipParcelIds deduplication
  // always syncs the full Watchlist parcel before any narrower sibling sharing the same parcelId.
  const orderedSyncedReviews = Array.from(syncedReviews.values()).sort((a, b) => {
    const aDistinct = classifyEntry(a.cycleKey, a.appNo).relation.isDistinct ? 1 : 0;
    const bDistinct = classifyEntry(b.cycleKey, b.appNo).relation.isDistinct ? 1 : 0;
    if (aDistinct !== bDistinct) return aDistinct - bDistinct;
    return String(b.cycleKey || "").localeCompare(String(a.cycleKey || ""));
  });
  const narrowerAgendaSyncedParcelIds = collectNarrowerAgendaSyncedParcelIds({
    orderedSyncedReviews,
    saved,
    watchOwnParcelId,
    classifyEntry,
    resolveAgendaContext,
    campusIndex,
  });

  const resolveReviewSyncOptions = buildWatchlistSaveReviewSyncOptionsResolver({
    saved,
    watchOwnParcelId,
    yearPlan,
    classifyEntry,
    resolveAgendaContext,
    campusIndex,
  });

  return {
    touchedCycles,
    orderedSyncedReviews,
    narrowerAgendaSyncedParcelIds,
    resolveReviewSyncOptions,
  };
}

function resolveWatchlistOnlyPatchYearDecision({
  shouldWriteYear,
  syncedByNarrowerAgenda,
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
  // Omit year_built on unseeded narrower-Agenda syncs so the metadata-only cloud patch cannot
  // clobber a concurrent server row with "" before local cache hydration.
  if (syncedByNarrowerAgenda && !rawCloud && cachedParcelYear === undefined) {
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
 * Pure planner for Watchlist-only cloud `Parcels` patches when a Watchlist save did not already
 * sync `watchParcelAssess.parcelId` through a non-distinct linked Agenda review, or when the
 * parcel remains in `narrowerAgendaSyncedParcelIds` (narrower Agenda HCAD subsets omitting wider
 * Watchlist members, or explicit `CAMPUS:*` parcels whose Agenda sync preserves shared cloud
 * `primary_address`). Persists new parcel rows, year edits, and HCAD-membership / address metadata
 * changes while guarding both multi-HCAD cloud rows with uncovered siblings and narrower
 * single-lot Agenda rows against cross-lot year leaks.
 *
 * @returns {({ parcelId: string, shouldUpdateYearCache: boolean, decidedAt: string, patch: Object }|null)}
 *   `patch.year_built` is intentionally omitted on unseeded narrower-Agenda metadata-only patches.
 */
export function planWatchlistOnlyCloudParcelPatch({
  saved = null,
  yearPlan = null,
  watchParcelAssess = null,
  syncedParcelIds = null,
  narrowerAgendaSyncedParcelIds = null,
  cachedParcelYear = undefined,
  campusIndex = null,
} = {}) {
  if (!saved || !watchParcelAssess?.parcelId) return null;
  const pid = watchParcelAssess.parcelId;
  const syncedByNarrowerAgenda = Boolean(
    narrowerAgendaSyncedParcelIds && narrowerAgendaSyncedParcelIds.has(pid)
  );
  if (syncedParcelIds && syncedParcelIds.has(pid) && !syncedByNarrowerAgenda) return null;

  const watchHcads = parseRelatedHcads(saved.hcadAccount || "");
  const { hcad_num: watchPatchHcadNum, related_hcads: watchPatchRelatedHcads } =
    resolveCloudSyncHcadFields({
      parcelId: pid,
      effectiveHcads: watchHcads,
      rawCloudParcel: watchParcelAssess.rawCloudParcel,
      fallbackHcadNum: watchParcelAssess.parcel?.hcad_num || "",
      fallbackRelatedHcads: watchParcelAssess.parcel?.related_hcads || "",
      campusIndex,
    });
  const rawCloud = watchParcelAssess.rawCloudParcel || null;
  const watchIsExplicitCampus = isExplicitCampusIdentity(saved);
  const cloudHasUncoveredSiblings = cloudParcelHasSiblingHcadsOutsideWatch(rawCloud, saved);
  const watchNextAddress =
    cloudHasUncoveredSiblings && rawCloud?.primary_address
      ? rawCloud.primary_address
      : saved.address || watchParcelAssess.parcel?.primary_address || "";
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
    !cloudHasUncoveredSiblings &&
      rawCloud &&
      saved.address &&
      sanitizeMonitoringText(watchNextAddress).toUpperCase() !==
        sanitizeMonitoringText(rawCloud.primary_address || "").toUpperCase()
  );
  const watchMetadataChanged = Boolean(
    (needsNarrowerAgendaMetadataPatch && !rawCloud) ||
      (rawCloud && (nextPatchMembersKey !== rawCloudMembersKey || addressChanged))
  );
  const shouldWriteYear = Boolean(
    yearPlan?.shouldSyncParcel && !cloudHasUncoveredSiblings && !blockYearForNarrowerAgenda
  );
  if (!shouldWriteYear && !watchMetadataChanged) return null;

  const yearDecision = resolveWatchlistOnlyPatchYearDecision({
    shouldWriteYear,
    syncedByNarrowerAgenda,
    cloudHasUncoveredSiblings,
    cloudRowCoversWatchParcel,
    blockYearForNarrowerAgenda,
    nextPatchMembersKey,
    rawCloudMembersKey,
    saved,
    yearPlan,
    rawCloud,
    cachedParcelYear,
  });
  return {
    parcelId: pid,
    shouldUpdateYearCache: yearDecision.shouldUpdateYearCache,
    decidedAt: watchParcelAssess.decidedAt || "",
    patch: {
      parcel_id: pid,
      hcad_num: watchPatchHcadNum,
      related_hcads: watchPatchRelatedHcads,
      primary_address: watchNextAddress,
      ...(yearDecision.includeYear ? { year_built: yearDecision.yearBuilt } : {}),
    },
  };
}

function syncPublishedOverrideToLinkedCycles({
  syncProp,
  publishedWatchParcelId = "",
  publishedTransition = null,
  cycles = null,
  cycleOrder = [],
  publishNowIso = "",
  resolveAgendaContext = () => null,
  campusIndex = null,
} = {}) {
  if (!syncProp || !publishedTransition || !isPlainObject(cycles)) {
    return { touchedCycles: new Set(), touchedReviews: [] };
  }
  const classifyEntry = createAgendaEntryClassifier({
    watchProp: syncProp,
    watchParcelId: publishedWatchParcelId,
    resolveAgendaContext,
    campusIndex,
  });
  const yearSyncRes = syncWatchlistYearWithWiderCloudLock({
    prop: syncProp,
    cycles,
    cycleOrder,
    transitionArgs: publishedTransition,
    nowIso: publishNowIso,
    classifyEntry,
    resolveAgendaContext,
  });
  return {
    touchedCycles: new Set(yearSyncRes.touched.map((t) => t.cycleKey)),
    touchedReviews: yearSyncRes.touched,
  };
}

/**
 * Compute Watchlist-vs-Agenda compatibility, site-demolition Watchlist-HCAD inclusion,
 * `agendaOwnParcelId`, and `parcelRelation` once for an `Approved_Edits` override publish so
 * `app/plat-monitor.html` reuses `targetAssess` without re-running assessment or parcel-relation
 * classification.
 */
export function resolveOverridePublishWatchContext({
  capturedIt = null,
  activeRev = null,
  targetWp = null,
  targetAssess = null,
  agendaOwnParcelId = "",
  campusIndex = null,
} = {}) {
  const effectiveAgendaOwnPid =
    sanitizeMonitoringText(agendaOwnParcelId) ||
    sanitizeMonitoringText(targetAssess?.agendaOwnParcelId || "") ||
    (capturedIt && !targetWp ? sanitizeMonitoringText(targetAssess?.parcelId || "") : "");
  if (!targetWp) {
    return {
      targetWpCompatible: false,
      parcelRelation: null,
      agendaOwnParcelId: effectiveAgendaOwnPid,
      includeWatchHcadsInSiteDemo: false,
    };
  }
  if (!capturedIt) {
    return {
      targetWpCompatible: true,
      parcelRelation: null,
      agendaOwnParcelId: "",
      includeWatchHcadsInSiteDemo: true,
    };
  }
  const parcelRelation =
    targetAssess?.parcelRelation ||
    classifyWatchlistAgendaParcelRelation({
      watchProp: targetWp,
      agendaOwnParcelId: effectiveAgendaOwnPid,
      agendaHcads: resolveAgendaEffectiveHcads(capturedIt, activeRev),
      agendaAppNo: capturedIt.app || "",
      campusIndex,
    });
  const targetWpCompatible = Boolean(
    targetAssess ? targetAssess.compatibleWatchProp === targetWp : parcelRelation.isCompatible
  );
  return {
    targetWpCompatible,
    parcelRelation,
    agendaOwnParcelId: effectiveAgendaOwnPid,
    includeWatchHcadsInSiteDemo: Boolean(
      targetWpCompatible && parcelRelation.allowMetadataAndYearSync
    ),
  };
}

function shouldPreserveExistingStandingForUncoveredSiblings({
  hasUncoveredSiblings = false,
  existingStandingYr = 0,
  standingPublishedYear = 0,
  effectiveVacant = false,
  memberHcads = [],
  postSiteDemo = null,
}) {
  if (!hasUncoveredSiblings || existingStandingYr <= 0) return false;
  // When postSiteDemo inspected every member HCAD and proved existingStandingYr belonged to a
  // demolished lot, allow the site year to advance (to oldestRemainingYear) or unset (to "" when
  // the remaining standing sibling has an unknown build year).
  const provenOldestLotDemolition = Boolean(
    effectiveVacant &&
      doesHcadSetCover(postSiteDemo?.hcadIds, memberHcads) &&
      Array.isArray(postSiteDemo?.demolishedYears) &&
      postSiteDemo.demolishedYears.includes(existingStandingYr)
  );
  if (provenOldestLotDemolition) return false;
  return !standingPublishedYear || standingPublishedYear > existingStandingYr;
}

function syncPublishedOverrideAgendaReview({ override, store, publishState }) {
  const { postSiteDemo, publishNowIso } = override;
  const { capturedIt, activeRev, cycles, cycleOrder, sourceCycleKey, reviewerId } = store;
  const {
    publishCoveredHcads,
    publishedTransition,
    standingPublishedYear,
    effectiveVacant,
    existingParcelStandingYr,
    cloudMembers,
  } = publishState;
  const touchedPeerReviews = [];
  const touchedCycles = new Set();
  if (!capturedIt || !activeRev || !publishedTransition) {
    return { reviewChanged: false, touchedCycles, touchedPeerReviews };
  }
  const agendaMembers = resolveAgendaEffectiveHcads(capturedIt, activeRev);
  const agendaOwnStandingYr = !isReviewYearCleared(activeRev)
    ? extractStandingYearOrDecade(activeRev.yearBuilt)
    : 0;
  const cloudHasSiblingsOutsideAgenda = hasUncoveredSiblingHcads(cloudMembers, agendaMembers, {
    treatEmptyCoveredAsUncovered: true,
  });
  const agendaStandingYr =
    (!cloudHasSiblingsOutsideAgenda && existingParcelStandingYr) || agendaOwnStandingYr;
  const agendaHasUncoveredSiblings = hasUncoveredSiblingHcads(agendaMembers, publishCoveredHcads, {
    treatEmptyCoveredAsUncovered: true,
  });
  const agendaPreservesExistingStanding = shouldPreserveExistingStandingForUncoveredSiblings({
    hasUncoveredSiblings: agendaHasUncoveredSiblings,
    existingStandingYr: agendaStandingYr,
    standingPublishedYear,
    effectiveVacant,
    memberHcads: agendaMembers,
    postSiteDemo,
  });
  if (
    agendaPreservesExistingStanding ||
    (agendaHasUncoveredSiblings && publishedTransition.mode === "clear")
  ) {
    return { reviewChanged: false, touchedCycles, touchedPeerReviews };
  }
  const reviewChanged = applyReviewYearTransition(activeRev, {
    ...publishedTransition,
    humanLock: publishedTransition.mode === "unset" ? "clear" : "mark",
    carriedTag: "clear",
  });
  if (reviewChanged && publishNowIso) {
    activeRev.updated = publishNowIso;
  }
  const srcCycle = sourceCycleKey || capturedIt._cycleKey || "";
  if (cycles && typeof cycles === "object" && srcCycle) {
    const propagatedPeers = propagatePlatReviewFieldsAcrossCycles(
      cycles,
      cycleOrder,
      srcCycle,
      capturedIt,
      ["yearBuilt"],
      { reviewer: reviewerId, nowIso: publishNowIso }
    );
    for (const peer of propagatedPeers) {
      if (peer?.cycleKey) touchedCycles.add(peer.cycleKey);
    }
    touchedPeerReviews.push(...propagatedPeers);
  }
  return { reviewChanged, touchedCycles, touchedPeerReviews };
}

function syncPublishedOverrideWatchProperty({ override, store, parcelContext, publishState }) {
  const { hcadNum, postSiteDemo, publishNowIso } = override;
  const { capturedIt, targetWp, cycles, cycleOrder } = store;
  const { watchAssessParcelId, rawCloudParcel, campusIndex, resolveAgendaContext } = parcelContext;
  const {
    allowWatchYearSync,
    resolvedTargetPid,
    publishCoveredHcads,
    publishedTransition,
    standingPublishedYear,
    effectiveVacant,
    existingParcelStandingYr,
  } = publishState;
  const touchedCycles = new Set();
  const touchedPeerReviews = [];
  if (!allowWatchYearSync || !publishedTransition) {
    return { watchChanged: false, touchedCycles, touchedPeerReviews };
  }
  const cloudHasSiblingsOutsideWatch = cloudParcelHasSiblingHcadsOutsideWatch(
    rawCloudParcel,
    targetWp
  );
  const watchMembers = resolveScopedWatchlistMemberHcads(
    targetWp,
    resolvedTargetPid,
    campusIndex,
    rawCloudParcel
  );
  // Compute Watchlist-scoped standing year so non-campus multi-HCAD Watchlist dossiers without a
  // hydrated or set cloud Parcels row still preserve their existing standing year (including circa
  // labels like "c. 1920" and decades like "1920s") against single-lot publishes while non-campus
  // cards indexed under a wider CAMPUS:* or multi-HCAD cloud row never inherit an external sibling's year.
  const scopedCloudForWatch = cloudHasSiblingsOutsideWatch ? null : rawCloudParcel;
  const watchExistingStandingYr =
    (!cloudHasSiblingsOutsideWatch && existingParcelStandingYr) ||
    extractWatchPropUnblockedStandingYear(targetWp, scopedCloudForWatch);
  const watchComparisonStandingYr =
    watchExistingStandingYr ||
    extractWatchPropUnblockedStandingYear(targetWp, scopedCloudForWatch, { includeDecades: true });
  const watchHasUncoveredSiblings = hasUncoveredSiblingHcads(watchMembers, publishCoveredHcads, {
    treatEmptyCoveredAsUncovered: true,
  });
  const watchPreservesExistingStanding = Boolean(
    shouldPreserveExistingStandingForUncoveredSiblings({
      hasUncoveredSiblings: watchHasUncoveredSiblings,
      existingStandingYr: watchComparisonStandingYr,
      standingPublishedYear,
      effectiveVacant,
      memberHcads: watchMembers,
      postSiteDemo,
    })
  );
  if (
    watchPreservesExistingStanding ||
    (watchHasUncoveredSiblings && publishedTransition.mode === "clear")
  ) {
    // Reject the single-lot override, but still backfill a blank or stale Watchlist year
    // from the preserved authoritative cloud standing year when one exists.
    const watchChanged =
      watchExistingStandingYr > 0 &&
      extractStandingYear(targetWp.yearBuilt) !== watchExistingStandingYr
        ? applyWatchPropertyYearTransition(targetWp, {
            mode: "set",
            yearText: String(watchExistingStandingYr),
          })
        : false;
    return { watchChanged, touchedCycles, touchedPeerReviews };
  }
  const watchChanged = applyWatchPropertyYearTransition(targetWp, publishedTransition);
  if (!capturedIt && cycles && typeof cycles === "object") {
    const publishedWatchParcelId =
      sanitizeMonitoringText(watchAssessParcelId) || normalizeHcad13(hcadNum) || "";
    const linkedSync = syncPublishedOverrideToLinkedCycles({
      syncProp: targetWp,
      publishedWatchParcelId,
      publishedTransition,
      cycles,
      cycleOrder,
      publishNowIso,
      resolveAgendaContext,
      campusIndex,
    });
    for (const ck of linkedSync.touchedCycles) touchedCycles.add(ck);
    touchedPeerReviews.push(...linkedSync.touchedReviews);
  }
  return { watchChanged, touchedCycles, touchedPeerReviews };
}

function resolvePublishedOverrideParcelYear({
  resolvedTargetPid,
  rawCloudParcel,
  watchPropForTargetParcel,
  capturedIt,
  activeRev,
  campusIndex,
  publishCoveredHcads,
  basePublishedParcelYear,
  standingPublishedYear,
  effectiveVacant,
  postSiteDemo,
}) {
  const { parcelMembers: cloudMembers, existingStandingYear: existingParcelStandingYr } =
    resolveCampusAwareParcelStandingContext({
      parcelId: resolvedTargetPid,
      rawCloudParcel,
      watchProp: watchPropForTargetParcel,
      campusIndex,
    });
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
  let effectiveExistingStandingYr = existingParcelStandingYr;
  if (!effectiveExistingStandingYr && !rawCloudParcel) {
    const watchExactStandingYr = extractWatchPropUnblockedStandingYear(
      watchPropForTargetParcel,
      null
    );
    const agendaExactStandingYr = extractReviewUnblockedStandingYear();
    effectiveExistingStandingYr = minPositiveYear(watchExactStandingYr, agendaExactStandingYr);
  }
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
    if (cloudExplicitCleared && effectiveVacant) {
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

/**
 * Zero-DOM in-memory multi-store mutation orchestrator for `Approved_Edits` override publishes
 * across Agenda and Watchlist modes. Mutates `store.activeRev`, `store.targetWp`, and linked peer
 * cycle reviews in `store.cycles` in place while:
 *   - Separating Watchlist parcel compatibility (`parcelContext.targetWpCompatible`) from
 *     directional Agenda-to-Watchlist construction-year sync eligibility (`allowWatchYearSync`),
 *   - Evaluating single-HCAD override coverage consistently from `override.hcadNum` across both
 *     Agenda and Watchlist modes (expanding to `postSiteDemo.hcadIds` / `postSiteDemo.demolishedIds`
 *     when `override.postSiteDemo.allDemolished` proves every site member demolished/vacant, or
 *     advancing when `postSiteDemo` proves the oldest year belonged to a demolished lot and
 *     supplies `oldestRemainingYear`),
 *   - Protecting `CAMPUS:*` and shared non-campus multi-HCAD cloud `Parcels` rows (plus multi-HCAD
 *     Watchlist dossiers and Agenda reviews, even before cloud hydration or with decade labels)
 *     against single-lot wipes or newer-annex overwrites,
 *   - Returning a declarative mutation/patch plan for downstream persistence and cloud RPCs.
 *
 * @param {Object} [params]
 * @param {Object} [params.override] Published override payload:
 *   `{ hcadNum="", isVacant=false, suggestedYearBuilt="", postSiteDemo=null, publishNowIso="" }`.
 * @param {Object} [params.store] Mutable in-memory store targets:
 *   `{ capturedIt=null, activeRev=null, targetWp=null, cycles=null, cycleOrder=[], sourceCycleKey="", reviewerId="" }`.
 * @param {Object} [params.parcelContext] Resolved parcel and compatibility context:
 *   `{ targetWpCompatible=false, parcelRelation=null, agendaOwnParcelId="", watchAssessParcelId="", targetParcelId="", rawCloudParcel=null, campusIndex=null, resolveAgendaContext=()=>null }`.
 * @returns {{
 *   effectiveVacant: boolean,
 *   standingPublishedYear: number,
 *   publishedParcelYear: (number|string),
 *   publishedTransition: (Object|null),
 *   allowWatchYearSync: boolean,
 *   reviewChanged: boolean,
 *   watchChanged: boolean,
 *   touchedCycles: Set<string>,
 *   touchedPeerReviews: Array<Object>,
 *   patchPayload: { year_built: (number|string), atlas_writeback_summary: string }
 * }}
 */
export function applyPublishedOverrideYearSyncToStores({
  override = {},
  store = {},
  parcelContext = {},
} = {}) {
  const rawOverride = asPlainObject(override);
  const normOverride = {
    hcadNum: rawOverride.hcadNum ?? "",
    isVacant: Boolean(rawOverride.isVacant),
    suggestedYearBuilt: rawOverride.suggestedYearBuilt ?? "",
    postSiteDemo: rawOverride.postSiteDemo ?? null,
    publishNowIso: rawOverride.publishNowIso ?? "",
  };
  const rawStore = asPlainObject(store);
  const normStore = {
    capturedIt: rawStore.capturedIt ?? null,
    activeRev: rawStore.activeRev ?? null,
    targetWp: rawStore.targetWp ?? null,
    cycles: rawStore.cycles ?? null,
    cycleOrder: Array.isArray(rawStore.cycleOrder) ? rawStore.cycleOrder : [],
    sourceCycleKey: rawStore.sourceCycleKey ?? "",
    reviewerId: rawStore.reviewerId ?? "",
  };
  const rawParcelContext = asPlainObject(parcelContext);
  const normParcelContext = {
    targetWpCompatible: Boolean(rawParcelContext.targetWpCompatible),
    parcelRelation: rawParcelContext.parcelRelation ?? null,
    agendaOwnParcelId: rawParcelContext.agendaOwnParcelId ?? "",
    watchAssessParcelId: rawParcelContext.watchAssessParcelId ?? "",
    targetParcelId: rawParcelContext.targetParcelId ?? "",
    rawCloudParcel: rawParcelContext.rawCloudParcel ?? null,
    campusIndex: rawParcelContext.campusIndex ?? null,
    resolveAgendaContext:
      typeof rawParcelContext.resolveAgendaContext === "function"
        ? rawParcelContext.resolveAgendaContext
        : () => null,
  };

  const {
    effectiveVacant,
    standingYear: standingPublishedYear,
    parcelYearBuilt: basePublishedParcelYear,
    transitionArgs: publishedTransition,
  } = resolvePublishedOverrideYear({
    isVacantFlag: normOverride.isVacant,
    suggestedYearBuilt: normOverride.suggestedYearBuilt,
    siteDemo: normOverride.postSiteDemo,
  });

  const resolvedTargetPid =
    sanitizeMonitoringText(normParcelContext.targetParcelId) ||
    sanitizeMonitoringText(normParcelContext.watchAssessParcelId) ||
    sanitizeMonitoringText(normParcelContext.agendaOwnParcelId) ||
    normalizeHcad13(normOverride.hcadNum) ||
    "";
  const publishCoveredHcads = normOverride.postSiteDemo?.allDemolished
    ? parseRelatedHcads([
        normOverride.hcadNum,
        normOverride.postSiteDemo.hcadIds?.length
          ? normOverride.postSiteDemo.hcadIds
          : normOverride.postSiteDemo.demolishedIds,
      ])
    : parseRelatedHcads(normOverride.hcadNum);
  const compatibleWatchProp = normParcelContext.targetWpCompatible ? normStore.targetWp : null;
  const allowWatchYearSync = Boolean(
    compatibleWatchProp &&
      (!normStore.capturedIt ||
        canAgendaSyncYearAndHcadToWatchProperty({
          watchProp: compatibleWatchProp,
          platItem: normStore.capturedIt,
          review: normStore.activeRev,
          agendaOwnParcelId: normParcelContext.agendaOwnParcelId,
          campusIndex: normParcelContext.campusIndex,
          parcelRelation: normParcelContext.parcelRelation,
        }))
  );
  const watchPropForTargetParcel =
    compatibleWatchProp &&
    (allowWatchYearSync ||
      isCampusParcelId(resolvedTargetPid) ||
      resolveWatchPropParcelId(compatibleWatchProp, normParcelContext.campusIndex) ===
        resolvedTargetPid)
      ? compatibleWatchProp
      : null;
  const { cloudMembers, existingParcelStandingYr, publishedParcelYear } =
    resolvePublishedOverrideParcelYear({
      resolvedTargetPid,
      rawCloudParcel: normParcelContext.rawCloudParcel,
      watchPropForTargetParcel,
      capturedIt: normStore.capturedIt,
      activeRev: normStore.activeRev,
      campusIndex: normParcelContext.campusIndex,
      publishCoveredHcads,
      basePublishedParcelYear,
      standingPublishedYear,
      effectiveVacant,
      postSiteDemo: normOverride.postSiteDemo,
    });

  const publishState = {
    allowWatchYearSync,
    resolvedTargetPid,
    publishCoveredHcads,
    publishedTransition,
    standingPublishedYear,
    effectiveVacant,
    existingParcelStandingYr,
    cloudMembers,
  };
  const agendaSync = syncPublishedOverrideAgendaReview({
    override: normOverride,
    store: normStore,
    publishState,
  });
  const watchSync = syncPublishedOverrideWatchProperty({
    override: normOverride,
    store: normStore,
    parcelContext: normParcelContext,
    publishState,
  });

  const touchedCycles = new Set([...agendaSync.touchedCycles, ...watchSync.touchedCycles]);
  const touchedPeerReviews = [...agendaSync.touchedPeerReviews, ...watchSync.touchedPeerReviews];
  const patchPayload = {
    year_built: publishedParcelYear,
    atlas_writeback_summary: effectiveVacant
      ? `Published Vacant/Demolished suppression on ${normOverride.hcadNum}`
      : `Published Year ${standingPublishedYear || normOverride.suggestedYearBuilt} on ${normOverride.hcadNum}`,
  };

  return {
    effectiveVacant,
    standingPublishedYear,
    publishedParcelYear,
    publishedTransition,
    allowWatchYearSync,
    reviewChanged: agendaSync.reviewChanged,
    watchChanged: watchSync.watchChanged,
    touchedCycles,
    touchedPeerReviews,
    patchPayload,
  };
}

/**
 * Zero-DOM in-memory optimistic `parcelsById` cache updater. Mutates `parcelsById` in place only
 * when `parcelId` already exists in the map (missing keys are a no-op) and at least one of
 * `hcad_num`, `related_hcads`, `primary_address`, `year_built` (when `updateYear` is true and
 * `patch.year_built !== undefined`), or monotonic `updatedAt` changes; returns a rebuilt
 * `campusIndex` whenever HCAD membership changes.
 *
 * @param {Object} [params]
 * @param {Map<string, Object>|null} [params.parcelsById=null] Mutable cloud `Parcels` map.
 * @param {Map<string, Object>|null} [params.areasById=null] Optional priority areas lookup map.
 * @param {string} [params.parcelId=""] Target parcel key in `parcelsById`.
 * @param {Object} [params.patch={}] Partial cloud parcel patch (`hcad_num`, `related_hcads`,
 *   `primary_address`, `year_built`).
 * @param {boolean} [params.updateYear=false] Whether defined `patch.year_built` should replace cached year.
 * @param {string} [params.updatedAt=""] Candidate ISO-8601 timestamp (advances monotonically).
 * @param {Object|null} [params.currentCampusIndex=null] Existing indexed campus lookup map.
 * @returns {{ changed: boolean, membershipChanged: boolean, campusIndex: Object|null }}
 */
export function applyOptimisticParcelCacheUpdate({
  parcelsById = null,
  areasById = null,
  parcelId = "",
  patch = {},
  updateYear = false,
  updatedAt = "",
  currentCampusIndex = null,
} = {}) {
  if (!parcelId || !(parcelsById instanceof Map)) {
    return { changed: false, membershipChanged: false, campusIndex: currentCampusIndex };
  }
  const cachedParcel = parcelsById.get(parcelId);
  if (!cachedParcel) {
    return { changed: false, membershipChanged: false, campusIndex: currentCampusIndex };
  }
  const safePatch = asPlainObject(patch);
  const cleanUpdatedAt = sanitizeMonitoringText(updatedAt);
  const shouldAdvanceTs = Boolean(
    cleanUpdatedAt && isIsoTimestampStrictlyNewer(cleanUpdatedAt, cachedParcel.updated_at)
  );
  const nextHcadNum =
    safePatch.hcad_num !== undefined ? safePatch.hcad_num : cachedParcel.hcad_num;
  const nextRelatedHcads =
    safePatch.related_hcads !== undefined ? safePatch.related_hcads : cachedParcel.related_hcads;
  const nextAddress =
    safePatch.primary_address !== undefined
      ? safePatch.primary_address
      : cachedParcel.primary_address;
  const nextYear =
    updateYear && safePatch.year_built !== undefined
      ? safePatch.year_built
      : cachedParcel.year_built;
  const membershipChanged =
    nextHcadNum !== cachedParcel.hcad_num || nextRelatedHcads !== cachedParcel.related_hcads;
  if (
    !membershipChanged &&
    nextAddress === cachedParcel.primary_address &&
    cachedParcel.year_built === nextYear &&
    !shouldAdvanceTs
  ) {
    return { changed: false, membershipChanged: false, campusIndex: currentCampusIndex };
  }
  parcelsById.set(
    parcelId,
    normalizeParcelRecord(
      {
        ...cachedParcel,
        hcad_num: nextHcadNum,
        related_hcads: nextRelatedHcads,
        primary_address: nextAddress,
        year_built: nextYear,
        ...(shouldAdvanceTs ? { updated_at: cleanUpdatedAt } : {}),
      },
      { areasById }
    )
  );
  const campusIndex = membershipChanged
    ? buildCampusParcelIndex(Array.from(parcelsById.values()))
    : currentCampusIndex;
  return { changed: true, membershipChanged, campusIndex };
}
