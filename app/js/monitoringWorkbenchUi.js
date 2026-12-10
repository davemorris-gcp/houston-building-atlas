/**
 * Pure, Zero-DOM HTML Builders & Parcel-to-Workbench State Mappers for Phase 1 Monitoring
 * (`monitoringWorkbenchUi.js`).
 *
 * Powers:
 *   1. Once-Per-Parcel Significance & Calculated `Act / Watch / Record` Assessment Card
 *      (with role-scoped `Screener` recommendation vs. `Staff` confirmation & 10-Minute Story Check).
 *   2. Side-by-Side Source Conflict Resolver & 1-Click `Approved_Edits` Public Atlas Writeback Card.
 *   3. Strictly `Staff`-gated Strategy, Outreach & 1-Click Watch Person/Firm Card (returns `""`
 *      with zero DOM nodes for `Screener` and unauthenticated visitors).
 *   4. In-App Community Moderation Queue (`Pending_Submissions` + Walk-the-Block `Field_Surveys`).
 *   5. Calm Signed-Out Privacy Gate on the Watchlist tab.
 */

import {
  MONITORING_SCHEMA_CONTRACT,
  buildCampusParcelIndex,
  deriveLegacyTierFromParcel,
  explainAttentionLevel,
  hasPendingScreenerRecommendation,
  isCampusParcelId,
  migrateLegacyTierToParcelFields,
  normalizeParcelRecord,
  parseRelatedHcads,
  pickMergedBoolValue,
  pickMergedDecisionValue,
  resolveCanonicalParcelId,
  resolveConfirmedUnifiedOutcome,
  resolveDefaultClosedOutcome,
  resolveEffectiveAreaContext,
  resolveMergedAreaIds,
  resolveNextHearingDateCst,
  sanitizeMonitoringText,
  toChicagoCalendarDate,
} from "./parcelMonitoringModel.js?v=20261210a";
import { resolveParcelDesignationState } from "./parcelDesignationPolicy.js?v=20261210a";
import {
  canReuseWatchlistMetadataForAgenda,
  classifyWatchlistAgendaParcelRelation,
  cloudParcelHasSiblingHcadsOutsideWatch,
  doesCloudParcelCoverSiteHcads,
  resolveAgendaEffectiveHcads,
  resolveWatchlistSpatialAreaInputs,
  selectEffectiveExplicitParcelId,
} from "./parcelIdentityPolicy.js?v=20261210a";
import { resolveAssessmentYearBuilt } from "./yearBuiltStateHelpers.js?v=20261210a";
import { isArchivedWatchlistStatus } from "./watchlistSyncHelpers.js?v=20261210a";
import { MODERATION_CATEGORIES, classifyModerationQueueItem } from "./communityModerationQueue.js?v=20261210a";
import { groupConflictValuesByDistinct } from "./sourceConflictResolver.js?v=20261210a";
import {
  PHASE0_THREAT_CATEGORY_OPTIONS,
  UNIFIED_DECISION_OPTIONS,
  buildScreenerSuggestionFingerprint,
  computeStaffScreenerActionState,
  deriveScreenerSendState,
  formatFoldedDecisionSummaryLine,
  formatRecommendedOutcomeLabel,
  isAgendaDecisionConfirmed,
  isConfirmedRecordOrClosedFoldable,
  isItemWaitingForDocs,
  isOccKeyPinned,
  parseDatedScreeningNotes,
  resolveActiveDecisionSelection,
  resolveAgendaFormSnapshot,
  resolveEffectiveThreatCategories,
  resolveScreenerAttributionLabel,
} from "./platCardFlowHelpers.js?v=20261210a";

function renderConflictDiffPillsHtml(field) {
  const grouped =
    Array.isArray(field?.distinctValues) && field.distinctValues.length
      ? field.distinctValues
      : groupConflictValuesByDistinct(field?.valuesBySource || []);
  return grouped
    .map((grp) => {
      const srcList = (grp.sources || []).join(", ");
      const pickVal = grp.numericYear !== undefined ? String(grp.numericYear) : grp.value;
      return `<button type="button" class="assist-pill" data-pick-conflict-field="${esc(field.fieldKey)}" data-pick-conflict-val="${esc(pickVal)}" title="Click to use value from ${esc(srcList)}"><b>${esc(grp.value)}</b> <span style="color:var(--muted)">(${esc(srcList)})</span></button>`;
    })
    .join(`<span style="font-size:11px;font-weight:700;color:var(--muted);padding:0 2px">vs.</span>`);
}

export { MODERATION_CATEGORIES };

export const STORY_CHECK_STEPS = Object.freeze([
  {
    key: "city_directories_1866_1926",
    legacyKeys: ["city_directories"],
    label: "1. Houston City Directories (1866-1926)",
    placeholder: "e.g. Listed by 1926 Morrison & Fourmy directory with early resident / grocer",
  },
  {
    key: "red_book_1915",
    legacyKeys: ["sanborn_footprint"],
    label: "2. 1915 Red Book & Sanborn Maps",
    placeholder: "e.g. Documented on 1924 Sanborn Vol. 3 Sheet 312 or 1915 Red Book of Houston",
  },
  {
    key: "hcad_deed_history",
    legacyKeys: ["architect_permit"],
    label: "3. Deed Chain, Architect & Original Permit",
    placeholder: "e.g. Pre-2004 Clerk deed chain, Mechanic's Lien, or original architect attribution",
  },
  {
    key: "local_partner_check",
    legacyKeys: ["neighborhood_context"],
    label: "4. Local Partner & Streetscape Context",
    placeholder: "e.g. Intact anchor corner on blockface; neighborhood civic or cultural history",
  },
]);

export const SIGNIFICANCE_BASIS_LABELS = Object.freeze({
  architecture: "Architecture / Style & Integrity",
  person_org_event: "Person, Organization / Architect or Event",
  community_cultural: "Community, Cultural & Streetscape Context",
});

export const INTEGRITY_LABELS = Object.freeze({
  good: "Good (Intact original form & openings)",
  fair: "Fair (Minor / reversible alterations)",
  poor: "Poor (Substantially altered)",
});

export const ADVOCACY_STATUS_LABELS = Object.freeze({
  monitoring: "Monitoring (Active Automated Sweeps)",
  active_advocacy: "Active Advocacy / Outreach & Escalation",
  recording_only: "Recording Only (Survey & Metrics)",
  closed: "Closed Case (Stage 6)",
});

export const OUTCOME_LABELS = Object.freeze({
  "": "(Open / No Terminal Outcome)",
  lost: "Lost - Historic Structure Demolished",
  lost_before_review: "Lost Before Review (Demolished Prior to Assessment)",
  saved: "Saved / Preserved",
  moved: "Relocated / Moved",
  altered: "Substantially Altered",
  no_longer_threatened: "No Longer Threatened / Filing Withdrawn",
  not_relevant: "Not Relevant (Vacant Lot / Post-Cutoff / Mismatched)",
});

function esc(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function parseStoryCheckJson(raw) {
  const base = {};
  for (const st of STORY_CHECK_STEPS) {
    base[st.key] = { checked: false, note: "" };
  }
  if (!raw) return base;
  try {
    const obj = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (obj && typeof obj === "object") {
      for (const st of STORY_CHECK_STEPS) {
        let entry = obj[st.key];
        if (entry === undefined && Array.isArray(st.legacyKeys)) {
          for (const lk of st.legacyKeys) {
            if (obj[lk] !== undefined) {
              entry = obj[lk];
              break;
            }
          }
        }
        if (entry && typeof entry === "object") {
          base[st.key] = {
            checked: Boolean(entry.checked),
            note: sanitizeMonitoringText(entry.note || ""),
          };
        } else if (typeof entry === "string" && entry.trim()) {
          base[st.key] = { checked: true, note: sanitizeMonitoringText(entry) };
        }
      }
    }
  } catch (_e) {}
  return base;
}

export function serializeStoryCheck(storyObj = {}) {
  const clean = {};
  for (const st of STORY_CHECK_STEPS) {
    const item = storyObj[st.key] || {};
    const note = sanitizeMonitoringText(item.note || "");
    const checked = Boolean(item.checked || note);
    clean[st.key] = { checked, note };
  }
  return JSON.stringify(clean);
}

/**
 * Format user-facing Watchlist HCAD fetch toast copy from `resolveFetchedWatchlistYearAutofill`.
 */
export function formatWatchlistHcadFetchToast(autofillResult = {}) {
  const { statusReason = "vacant", targetYr = "", shouldPopulate = false } = autofillResult || {};
  const metaLabel = shouldPopulate ? "HCAD metadata" : "HCAD parcel metadata";
  let statusDetail = "vacant / unimproved parcel on tax roll";
  if (statusReason === "populated_verified") {
    statusDetail = `verified parcel year: ${targetYr}`;
  } else if (statusReason === "populated_oldest") {
    statusDetail = `oldest standing year: ${targetYr}`;
  } else if (statusReason === "suppressed_cleared") {
    statusDetail = "kept cleared construction year suppressed";
  } else if (statusReason === "kept_existing") {
    statusDetail = "kept existing construction year";
  }
  return `Populated ${metaLabel} (${statusDetail}). Click Save Property Details to apply.`;
}

/**
 * Resolve a unified parcel + decision view-model for any Agenda item or Watchlist dossier,
 * merging authenticated cloud `Parcels`/`Decisions` with legacy Tier 1..4 fallback so the
 * `Act / Watch / Record` badge and Once-Per-Parcel controls always stay synchronized.
 *
 * Returns `{ parcelId, agendaOwnParcelId, parcelRelation, parcel, rawCloudParcel,
 * compatibleWatchProp, decision, areaContext, attentionLevel, attentionExplanation, derivedTier,
 * screeningNotes, storyCheck, decidedAt }`:
 *   - `agendaOwnParcelId`: canonical parcel ID resolved strictly from `platItem` + `review`
 *     without `watchProp` (empty string when `platItem` is absent).
 *   - `parcelRelation`: `classifyWatchlistAgendaParcelRelation` capability record when both
 *     `platItem` and `watchProp` are supplied, or `null` otherwise.
 *   - `parcel`: normalized effective view-model (includes Atlas/Watchlist/review fallbacks such
 *     as `year_built` derived via `resolveAssessmentYearBuilt`).
 *   - `rawCloudParcel`: the exact hydrated cloud `Parcels` row from `parcelsById` or `null` when
 *     no cloud row exists; callers that must distinguish an authoritative cloud unset (`""`) or
 *     cleared (`0`) year from local fallbacks should inspect `rawCloudParcel` directly.
 *   - `compatibleWatchProp`: the supplied `watchProp` when parcel-compatible (or in Watchlist
 *     mode without `platItem`), or `null` when excluded as detached/distinct from `platItem`.
 */
function resolveAssessmentIdentityAndRelation({
  platItem = null,
  review = null,
  watchProp = null,
  campusIndex = null,
}) {
  const agendaHcads = resolveAgendaEffectiveHcads(platItem, review);
  let effectiveWatchProp = watchProp || null;
  let agendaOwnParcelId = "";
  let parcelRelation = null;
  if (platItem) {
    const agendaExplicitPid = selectEffectiveExplicitParcelId({
      reviewPid: review?.parcelId || "",
      rawHcads: agendaHcads,
    });
    agendaOwnParcelId = resolveCanonicalParcelId(
      {
        parcelId: agendaExplicitPid,
        hcadIds: agendaHcads,
        appNo: sanitizeMonitoringText(platItem?.app || ""),
        address: sanitizeMonitoringText(
          review?.address || platItem?.atlas?.primaryAddress || platItem?.noticeLocation || ""
        ),
        name: sanitizeMonitoringText(platItem?.name || ""),
      },
      campusIndex
    );
    if (watchProp) {
      parcelRelation = classifyWatchlistAgendaParcelRelation({
        watchProp,
        agendaOwnParcelId,
        agendaHcads,
        agendaAppNo: platItem?.app || "",
        campusIndex,
      });
      if (!parcelRelation.isCompatible) {
        effectiveWatchProp = null;
      }
    }
  }
  const rawHcads = platItem
    ? parseRelatedHcads([...agendaHcads, effectiveWatchProp?.hcadAccount || ""])
    : parseRelatedHcads([review?.hcad || "", effectiveWatchProp?.hcadAccount || ""]);
  const primaryAddress = sanitizeMonitoringText(
    review?.address ||
      effectiveWatchProp?.address ||
      platItem?.atlas?.primaryAddress ||
      platItem?.noticeLocation ||
      ""
  );
  const appNo = sanitizeMonitoringText(platItem?.app || effectiveWatchProp?.appNo || "");
  const fallbackName = sanitizeMonitoringText(
    effectiveWatchProp?.propertyName || platItem?.name || primaryAddress
  );
  const effectiveExplicitPid = selectEffectiveExplicitParcelId({
    watchPid: effectiveWatchProp?.parcelId || "",
    reviewPid: review?.parcelId || "",
    rawHcads,
  });
  const parcelId = resolveCanonicalParcelId(
    {
      parcelId: effectiveExplicitPid,
      campusGroupId: effectiveWatchProp?.campusGroupId || "",
      hcadIds: rawHcads,
      appNo,
      address: primaryAddress,
      name: fallbackName,
    },
    campusIndex
  );
  const allowWatchMetadata = Boolean(
    effectiveWatchProp && (!platItem || canReuseWatchlistMetadataForAgenda(parcelRelation))
  );
  return {
    parcelId,
    agendaOwnParcelId,
    parcelRelation,
    effectiveWatchProp,
    metadataWatchProp: allowWatchMetadata ? effectiveWatchProp : null,
    rawHcads,
    primaryAddress,
  };
}

function resolveAssessmentSpatialContext({
  platItem = null,
  metadataWatchProp = null,
  cloudParcel = null,
  areasById = null,
}) {
  const watchSpatialInputs = metadataWatchProp
    ? resolveWatchlistSpatialAreaInputs(metadataWatchProp)
    : null;
  const watchNeighborhoodAuthoritative = Boolean(watchSpatialInputs?.suppressStatic);
  const resolvedSuperNeighborhood = sanitizeMonitoringText(
    watchNeighborhoodAuthoritative
      ? watchSpatialInputs.superNeighborhood
      : (metadataWatchProp ? metadataWatchProp.neighborhood : "") ||
          platItem?.superN ||
          platItem?.atlas?.superNeighborhoodMatch ||
          watchSpatialInputs?.superNeighborhood ||
          ""
  );
  const inferredSubdivisionForArea = watchNeighborhoodAuthoritative
    ? ""
    : platItem?.atlas?.subdivisionMatch ||
      platItem?.prevSub ||
      watchSpatialInputs?.subdivisionName ||
      "";
  // Read-time precedence: pass cloudParcel.area_ids as patchAreaIds (preserveExistingOverPatch: false)
  // so cloud-confirmed tracked areas take precedence over Watchlist defaults, while honoring an
  // unhydrated Watchlist human neighborhood edit (replaceAreaIds when !cloudParcel). Intentionally
  // omit cloudParcel.subdivision_name from inference so explicitly cleared Priority Areas are never
  // resurrected from static subdivision metadata.
  const resolvedAreaIds = resolveMergedAreaIds({
    existingAreaIds: watchSpatialInputs?.explicitAreaIds || "",
    patchAreaIds: cloudParcel?.area_ids || "",
    superNeighborhood: resolvedSuperNeighborhood,
    patchSubdivisionName: inferredSubdivisionForArea,
    areasById,
    preserveExistingOverPatch: false,
    replaceAreaIds: watchNeighborhoodAuthoritative && !cloudParcel,
  });
  return { watchSpatialInputs, resolvedAreaIds, resolvedSuperNeighborhood };
}

function assembleRawMergedParcel({
  parcelId,
  rawHcads,
  primaryAddress,
  platItem,
  review,
  effectiveWatchProp,
  metadataWatchProp,
  cloudParcel,
  cloudDecision,
  pendingThreatStage,
  yrBuilt,
  desigState,
  migratedFallback,
  resolvedAreaIds,
  watchSpatialInputs,
  nextHearingDateCst,
}) {
  const hasAuthoritativeCloudRow = Boolean(cloudDecision || cloudParcel);
  const pickDecisionField = (key, fallback = "") =>
    pickMergedDecisionValue(null, cloudDecision, cloudParcel, key, fallback);
  const resolvedNoHistoricImpact = pickMergedBoolValue(
    null,
    cloudDecision,
    cloudParcel,
    "no_historic_impact",
    Boolean(review?.noHistoricImpact)
  );
  return {
    parcel_id: parcelId,
    hcad_num: cloudParcel?.hcad_num || rawHcads[0] || "",
    campus_group_id: cloudParcel?.campus_group_id || (isCampusParcelId(parcelId) ? parcelId : ""),
    related_hcads: cloudParcel?.related_hcads || rawHcads.join("; "),
    primary_address: cloudParcel?.primary_address || primaryAddress,
    building_name:
      cloudParcel?.building_name || effectiveWatchProp?.propertyName || platItem?.name || "",
    year_built: yrBuilt,
    hcad_year_built:
      Number(cloudParcel?.hcad_year_built || platItem?.atlas?.earliestYearBuilt || 0) || "",
    subdivision_name:
      cloudParcel?.subdivision_name ||
      platItem?.atlas?.subdivisionMatch ||
      platItem?.prevSub ||
      watchSpatialInputs?.subdivisionName ||
      "",
    area_ids: resolvedAreaIds,
    owner_of_record:
      cloudParcel?.owner_of_record ||
      effectiveWatchProp?.ownerOfRecord ||
      platItem?.atlas?.owner ||
      "",
    land_use_class: cloudParcel?.land_use_class || platItem?.landUse || "",
    review_status: pickDecisionField(
      "review_status",
      effectiveWatchProp?.reviewStatus || migratedFallback.review_status
    ),
    recommended_significance: pickDecisionField(
      "recommended_significance",
      migratedFallback.recommended_significance
    ),
    recommended_outcome: pickDecisionField(
      "recommended_outcome",
      review?.recommendedOutcome || ""
    ),
    significance_level: hasAuthoritativeCloudRow
      ? pickDecisionField("significance_level", "")
      : effectiveWatchProp?.significanceLevel || migratedFallback.significance_level,
    significance_basis: pickDecisionField(
      "significance_basis",
      Array.isArray(effectiveWatchProp?.significanceBasis)
        ? effectiveWatchProp.significanceBasis.join("; ")
        : ""
    ),
    contributing_override: pickDecisionField(
      "contributing_override",
      metadataWatchProp?.contributingOverride || ""
    ),
    integrity: pickDecisionField("integrity", ""),
    protection_level: desigState.protectionLevel,
    designation_summary: desigState.designationSummary,
    designation_note: pickDecisionField("designation_note", review?.designationNote || ""),
    threat_stage:
      cloudParcel?.threat_stage !== undefined && cloudParcel?.threat_stage !== ""
        ? Number(cloudParcel.threat_stage)
        : pendingThreatStage !== null &&
            pendingThreatStage !== undefined &&
            pendingThreatStage !== ""
        ? Number(pendingThreatStage)
        : effectiveWatchProp?.threatStage !== undefined
        ? Number(effectiveWatchProp.threatStage)
        : migratedFallback.threat_stage,
    threat_categories: pickDecisionField(
      "threat_categories",
      review?.threatCategories || review?.threatCategory || effectiveWatchProp?.threatCategory || ""
    ),
    no_historic_impact: resolvedNoHistoricImpact,
    building_summary: pickDecisionField("building_summary", review?.buildingSummary || ""),
    waiting_state_json: pickDecisionField("waiting_state_json", review?.waitingState || ""),
    signal_flags: cloudParcel?.signal_flags || "",
    advocacy_status: pickDecisionField(
      "advocacy_status",
      effectiveWatchProp?.advocacyStatus || migratedFallback.advocacy_status
    ),
    outcome: pickDecisionField("outcome", effectiveWatchProp?.outcome || migratedFallback.outcome),
    attention_override: pickDecisionField("attention_override", ""),
    watch_property_id: cloudParcel?.watch_property_id || effectiveWatchProp?.id || "",
    next_hearing_date_cst: nextHearingDateCst,
    added_at: cloudParcel?.added_at || "",
    updated_by: cloudDecision?.decided_by || cloudParcel?.updated_by || "",
    updated_at: cloudDecision?.decided_at || cloudParcel?.updated_at || "",
  };
}

export function resolveEffectiveParcelAssessment({
  platItem = null,
  review = null,
  watchProp = null,
  parcelsById = null,
  decisionsByParcelId = null,
  pendingThreatStageByParcelId = null,
  campusIndex = null,
  areasById = null,
  asOfDateCst = "",
} = {}) {
  const {
    parcelId,
    agendaOwnParcelId,
    parcelRelation,
    effectiveWatchProp,
    metadataWatchProp,
    rawHcads,
    primaryAddress,
  } = resolveAssessmentIdentityAndRelation({ platItem, review, watchProp, campusIndex });

  const lookupMap = (m, k) => {
    if (!m || !k) return null;
    if (m instanceof Map) return m.get(k) || null;
    if (typeof m === "object") return m[k] || null;
    return null;
  };
  const cloudParcel = lookupMap(parcelsById, parcelId);
  const cloudDecision = lookupMap(decisionsByParcelId, parcelId);
  const pendingThreatStage = lookupMap(pendingThreatStageByParcelId, parcelId);

  const desigState = resolveParcelDesignationState({
    platItem,
    review,
    cloudParcel,
    watchProp: metadataWatchProp,
    defaultDesignation: "",
  });
  const desigText = desigState.designationSummary;
  const cloudParcelForYear =
    doesCloudParcelCoverSiteHcads(cloudParcel, rawHcads) &&
    !(
      effectiveWatchProp &&
      !platItem &&
      cloudParcelHasSiblingHcadsOutsideWatch(cloudParcel, effectiveWatchProp)
    )
      ? cloudParcel
      : null;
  const yrBuilt = resolveAssessmentYearBuilt({
    cloudParcel: cloudParcelForYear,
    review,
    watchProp: effectiveWatchProp,
    atlasFallbackYear: platItem?.atlas?.confirmedVacant
      ? ""
      : platItem?.atlas?.earliestYearBuilt || "",
  });

  const atlasKnownHigh = Boolean(
    /\b(?:landmark|good\s+brick|national\s+register|rthl|state\s+antiquities)\b/i.test(desigText)
  );
  const legacyReviewTier = review?.derivedFromParcel ? "" : review?.tier || "";
  const legacySource = effectiveWatchProp
    ? {
        tier: effectiveWatchProp.tier || legacyReviewTier,
        trackerStatus: effectiveWatchProp.trackerStatus || "",
        why: review?.why || "",
        notes: effectiveWatchProp.notes || "",
        designation: desigText,
        yearBuilt: yrBuilt,
        graduateToLost: Boolean(
          effectiveWatchProp.lostHoustonId || effectiveWatchProp.trackerStatus === "Lost"
        ),
      }
    : {
        tier: legacyReviewTier,
        trackerStatus: "",
        why: review?.why || "",
        followup: review?.followup || "",
        designation: desigText,
        yearBuilt: yrBuilt,
      };
  const migratedFallback = migrateLegacyTierToParcelFields(legacySource, {
    isWatchlist: Boolean(effectiveWatchProp),
    atlasKnownHigh,
    defaultThreatStage: platItem ? 3 : effectiveWatchProp ? 3 : 0,
  });
  const nextHearingDateCst = resolveNextHearingDateCst({
    platItem,
    watchProp: effectiveWatchProp,
  });
  const { watchSpatialInputs, resolvedAreaIds, resolvedSuperNeighborhood } =
    resolveAssessmentSpatialContext({
    platItem,
    metadataWatchProp,
    cloudParcel,
    areasById,
  });
  const rawMerged = assembleRawMergedParcel({
    parcelId,
    rawHcads,
    primaryAddress,
    platItem,
    review,
    effectiveWatchProp,
    metadataWatchProp,
    cloudParcel,
    cloudDecision,
    pendingThreatStage,
    yrBuilt,
    desigState,
    migratedFallback,
    resolvedAreaIds,
    watchSpatialInputs,
    nextHearingDateCst,
  });

  const parcel = normalizeParcelRecord(rawMerged, { asOfDateCst, areasById });
  const areaContext = resolveEffectiveAreaContext(parcel.area_ids, areasById);
  const attentionExplanation = explainAttentionLevel(parcel, {
    asOfDateCst,
    nextHearingDateCst,
    areasById,
  });
  const derivedTier = deriveLegacyTierFromParcel(parcel);
  const screeningNotes = sanitizeMonitoringText(
    cloudDecision?.screening_notes || review?.why || effectiveWatchProp?.notes || ""
  );
  const storyCheck = parseStoryCheckJson(cloudDecision?.story_check_json || "");
  const decidedAt = sanitizeMonitoringText(cloudDecision?.decided_at || "");
  const pendingScreenerRec = hasPendingScreenerRecommendation(parcel);
  const confirmedUnifiedOutcome = resolveConfirmedUnifiedOutcome(parcel);

  return {
    parcelId,
    agendaOwnParcelId,
    parcelRelation,
    parcel,
    designationState: desigState,
    rawCloudParcel: cloudParcel || null,
    compatibleWatchProp: effectiveWatchProp,
    linkedWatchProp: watchProp || null,
    decision: cloudDecision || null,
    superNeighborhood: resolvedSuperNeighborhood,
    areaContext,
    attentionLevel: parcel.attention_level,
    attentionExplanation,
    derivedTier,
    screeningNotes,
    storyCheck,
    decidedAt,
    hasPendingScreenerRecommendation: pendingScreenerRec,
    confirmedUnifiedOutcome,
  };
}

export function renderAttentionBadgeHtml(
  attentionLevel,
  { compact = false, overridden = false } = {}
) {
  const lvl = String(attentionLevel || "record").toLowerCase();
  const label =
    lvl === "act"
      ? compact
        ? "ACT"
        : "ACT · Escalate"
      : lvl === "watch"
      ? compact
        ? "WATCH"
        : "WATCH · Monitor"
      : compact
      ? "RECORD"
      : "RECORD · Log";
  const cls = lvl === "act" ? "att-act" : lvl === "watch" ? "att-watch" : "att-record";
  return `<span class="att-badge ${cls}${compact ? " compact" : ""}" data-attention-badge="${esc(lvl)}">${esc(label)}${overridden ? " *" : ""}</span>`;
}

export function renderThreatStagePillHtml(threatStage) {
  const st = Math.max(0, Math.min(6, Math.trunc(Number(threatStage) || 0)));
  const stageName = MONITORING_SCHEMA_CONTRACT.enums.threatStages[String(st)] || "None";
  const cls = st >= 4 && st <= 5 ? "critical" : st === 3 ? "strong" : st === 6 ? "" : "watch";
  return `<span class="chip ${cls}" title="Canonical Threat Escalation Ladder Stage ${st} of 6">Stage ${st}: ${esc(stageName)}</span>`;
}

export function renderProtectionPillHtml(protectionLevel) {
  const p = String(protectionLevel || "none").toLowerCase();
  if (p === "binding") {
    return `<span class="chip ok" title="Protected Landmark or COH Historic District - binding HAHC Certificate of Appropriateness review">Protection: Binding (Ch. 33 HAHC)</span>`;
  }
  if (p === "limited") {
    return `<span class="chip watch" title="City Landmark (90-day waiver), National Register, or RTHL - non-binding or time-limited delay">Protection: Limited / Advisory</span>`;
  }
  return `<span class="chip" title="No municipal demolition review protection">Protection: Unprotected</span>`;
}

const SIGNIFICANCE_CHOICE_TUPLES = Object.freeze([
  ["high", "High"],
  ["moderate", "Moderate"],
  ["needs_research", "Needs Research"],
  ["not_significant", "Not Significant"],
]);

function renderSignificanceControlsHtml({
  p,
  isStaff,
  isTrackedArea,
  contribLabel,
  activeStaffSigVal,
  activeScreenerSigVal,
  activeIntegrityVal = null,
  basesSelected,
  sigLabelHtml,
  gridMarginBottom = "10px",
}) {
  const integrityVal = activeIntegrityVal !== null ? activeIntegrityVal : (p.integrity || "");
  return `
    <div class="field" style="margin-bottom:10px">
      <label>${sigLabelHtml}</label>
      <div class="psc-sig-btns" role="group" aria-label="Parcel significance">
        ${SIGNIFICANCE_CHOICE_TUPLES.map(([val, lbl]) => {
          const isOn = isStaff ? activeStaffSigVal === val : activeScreenerSigVal === val;
          const attr = isStaff ? `data-parcel-conf-sig="${val}"` : `data-parcel-rec-sig="${val}"`;
          return `<button type="button" class="psc-sig-btn ${isOn ? "on" : ""} sig-${val}" ${attr}>${esc(lbl)}</button>`;
        }).join("")}
      </div>
    </div>

    <div class="grid3" style="margin-bottom:${gridMarginBottom}">
      <div class="field" style="margin-bottom:4px">
        <label>Significance Basis</label>
        <div class="psc-basis-wrap">
          ${Object.entries(SIGNIFICANCE_BASIS_LABELS)
            .map(
              ([bk, blbl]) =>
                `<label class="psc-basis-chip ${basesSelected.has(bk) ? "on" : ""}">
                  <input type="checkbox" data-parcel-basis="${bk}" ${basesSelected.has(bk) ? "checked" : ""}>
                  <span>${esc(blbl)}</span>
                </label>`
            )
            .join("")}
        </div>
      </div>
      <div class="field" style="margin-bottom:4px">
        <label for="psc-integrity">Physical Integrity</label>
        <select id="psc-integrity" data-parcel-field="integrity">
          <option value="">(Not graded yet)</option>
          ${Object.entries(INTEGRITY_LABELS)
            .map(
              ([ik, ilbl]) =>
                `<option value="${ik}" ${integrityVal === ik ? "selected" : ""}>${esc(ilbl)}</option>`
            )
            .join("")}
        </select>
      </div>
      ${
        isStaff && isTrackedArea
          ? `<div class="field" style="margin-bottom:4px">
              <label for="psc-contrib-ov">Original to priority area block</label>
              <select id="psc-contrib-ov" data-parcel-field="contributing_override">
                <option value="" ${!p.contributing_override ? "selected" : ""}>Auto (${esc(contribLabel)})</option>
                <option value="contributing" ${p.contributing_override === "contributing" ? "selected" : ""}>Original to priority area block</option>
                <option value="non_contributing" ${p.contributing_override === "non_contributing" ? "selected" : ""}>Not original to block</option>
                <option value="outside_area" ${p.contributing_override === "outside_area" ? "selected" : ""}>Outside tracked area</option>
              </select>
            </div>`
          : ""
      }
    </div>
  `;
}

function renderStoryCheckDrawerHtml({ storySteps, storyCompletedCount, extraStyle = "" }) {
  const styleAttr = extraStyle ? ` style="${extraStyle}"` : "";
  return `
    <details class="psc-story-drawer" id="storyCheckDrawer" data-drawer-key="story-check"${styleAttr} ${storyCompletedCount > 0 ? "open" : ""}>
      <summary>
        <span style="display:inline-flex;align-items:center;gap:6px">
          <span class="drawer-chev" aria-hidden="true">&#9656;</span>
          <span>⏱ 10-Minute Story Check (${storyCompletedCount}/4 steps checked)</span>
        </span>
        <span style="display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap">
          <span style="font-size:12px;color:var(--muted);font-weight:400">Sanborn · City Directories · Architect/Permit · Blockface</span>
          <span class="drawer-toggle-pill"><span class="toggle-when-closed">Open</span><span class="toggle-when-open">Hide</span></span>
        </span>
      </summary>
      <div class="psc-story-grid">
        ${storySteps
          .map(
            (st) => `
            <div class="psc-story-row">
              <label class="psc-story-chk">
                <input type="checkbox" data-story-check="${esc(st.key)}" ${st.checked ? "checked" : ""}>
                <span>${esc(st.label)}</span>
              </label>
              <input type="text" data-story-note="${esc(st.key)}" value="${esc(st.note)}" placeholder="${esc(st.placeholder)}">
            </div>`
          )
          .join("")}
      </div>
    </details>
  `;
}

function renderFoldedPlatDecisionCardHtml({ assessment, p, review }) {
  const summaryLine = formatFoldedDecisionSummaryLine({
    parcel: p,
    review,
    decidedAt: assessment.decidedAt,
  });
  return `
    <section class="parcel-sig-card folded-decision-card" id="parcelSignificanceCard" data-parcel-id="${esc(assessment.parcelId)}" data-folded-decision-card="1">
      <div class="psc-folded-row">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0">
          ${renderAttentionBadgeHtml(assessment.attentionLevel, {
            compact: true,
            overridden: Boolean(p.attention_override),
          })}
          <span class="psc-folded-summary">${esc(summaryLine)}</span>
        </div>
        <button type="button" class="btn sm" id="expandFoldedCardBtn">Expand full card</button>
      </div>
    </section>
  `;
}

function renderWatchlistParcelAssessmentCardHtml(vm) {
  const { assessment, parcel: p, roleState, areaMeta, story, banners } = vm;
  const { isStaff, isSignedIn, activeStaffSigVal, activeScreenerSigVal } = roleState;
  const { areaPill, isTrackedArea, contribLabel } = areaMeta;
  const { basesSelected, storySteps, storyCompletedCount } = story;
  const { recheckBannerHtml, screenerBannerHtml } = banners;
  const sigLabelHtml = isStaff
    ? `Parcel Significance <span class="hint">assessed once per parcel; carries across future plat cycles</span>`
    : `Recommend Parcel Significance <span class="hint">Screener recommendation${p.significance_level ? ` · Staff confirmed: ${esc(p.significance_level.replace(/_/g, " "))}` : ""}</span>`;
  return `
    <section class="parcel-sig-card" id="parcelSignificanceCard" data-parcel-id="${esc(assessment.parcelId)}">
      <div class="psc-head">
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          ${renderAttentionBadgeHtml(assessment.attentionLevel, {
            overridden: Boolean(p.attention_override),
          })}
          <span class="psc-explain">${esc(assessment.attentionExplanation)}</span>
        </div>
        <div class="chips" style="margin-top:0">
          ${renderThreatStagePillHtml(p.threat_stage)}
          ${renderProtectionPillHtml(p.protection_level)}
          ${areaPill}
          ${isTrackedArea ? `<span class="chip">${esc(contribLabel)}</span>` : ""}
          <span class="chip" title="Canonical Parcel / Campus Key">${esc(assessment.parcelId)}</span>
        </div>
      </div>

      ${recheckBannerHtml}

      ${
        !isSignedIn
          ? `<div class="psc-public-note">
              <span><b>Once-Per-Parcel Significance &amp; Story Check:</b> Sign in as Preservation Staff or Screener to record parcel significance and 10-minute story checks.</span>
              <button type="button" class="btn sm primary" data-open-staff-auth="1">🔒 Sign In</button>
            </div>`
          : `
            ${screenerBannerHtml}
            <div class="psc-body">
              ${renderSignificanceControlsHtml({
                p,
                isStaff,
                isTrackedArea,
                contribLabel,
                activeStaffSigVal,
                activeScreenerSigVal,
                basesSelected,
                sigLabelHtml,
                gridMarginBottom: "8px",
              })}

              ${
                isStaff
                  ? `<div class="grid3" style="margin-bottom:8px">
                      <div class="field" style="margin-bottom:4px">
                        <label for="psc-advocacy">Advocacy Status</label>
                        <select id="psc-advocacy" data-parcel-field="advocacy_status">
                          ${Object.entries(ADVOCACY_STATUS_LABELS)
                            .map(
                              ([ak, albl]) =>
                                `<option value="${ak}" ${p.advocacy_status === ak ? "selected" : ""}>${esc(albl)}</option>`
                            )
                            .join("")}
                        </select>
                      </div>
                      <div class="field" style="margin-bottom:4px">
                        <label for="psc-outcome">Case Outcome <span class="hint">separates Lost vs. Not Relevant</span></label>
                        <select id="psc-outcome" data-parcel-field="outcome">
                          ${Object.entries(OUTCOME_LABELS)
                            .map(
                              ([ok, olbl]) =>
                                `<option value="${ok}" ${p.outcome === ok ? "selected" : ""}>${esc(olbl)}</option>`
                            )
                            .join("")}
                        </select>
                      </div>
                      <div class="field" style="margin-bottom:4px">
                        <label for="psc-att-override">Attention Override</label>
                        <select id="psc-att-override" data-parcel-field="attention_override">
                          <option value="" ${!p.attention_override ? "selected" : ""}>Auto-Calculated (${esc(assessment.attentionLevel.toUpperCase())})</option>
                          <option value="act" ${p.attention_override === "act" ? "selected" : ""}>Force ACT</option>
                          <option value="watch" ${p.attention_override === "watch" ? "selected" : ""}>Force WATCH</option>
                          <option value="record" ${p.attention_override === "record" ? "selected" : ""}>Force RECORD</option>
                        </select>
                      </div>
                    </div>`
                  : ""
              }

              ${renderStoryCheckDrawerHtml({ storySteps, storyCompletedCount })}
            </div>
          `
      }
    </section>
  `;
}

function renderAgendaDecisionHeaderHtml(vm) {
  const { assessment, parcel: p, areaMeta, agenda } = vm;
  const { areaPill, isTrackedArea, contribLabel } = areaMeta;
  const {
    isConfirmed,
    isWaitingForDocs,
    hasPendingScreenerRec,
    linkedActiveWatch,
    linkedWatch,
    canCollapseFoldedCard,
  } = agenda;
  return `
      <div class="psc-head">
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          ${
            isConfirmed || p.significance_level || p.recommended_significance || p.recommended_outcome
              ? renderAttentionBadgeHtml(assessment.attentionLevel, {
                  overridden: Boolean(p.attention_override),
                })
              : `<span class="chip">Unscreened</span>`
          }
          <span class="psc-explain">${esc(
            hasPendingScreenerRec
              ? "Screener suggestion ready for Staff review"
              : isConfirmed
              ? assessment.attentionExplanation
              : isWaitingForDocs
              ? "Paused in Waiting for Docs until Plat or Notice PDF posts"
              : "Choose a decision below"
          )}</span>
        </div>
        <div class="chips" style="margin-top:0">
          ${renderProtectionPillHtml(p.protection_level)}
          ${areaPill}
          ${isTrackedArea ? `<span class="chip">${esc(contribLabel)}</span>` : ""}
          ${
            linkedActiveWatch
              ? `<button type="button" class="assist-pill ok" id="viewLinkedWatchBtn" data-watch-id="${esc(linkedWatch.id)}">✓ On Watchlist · Open Dossier -></button>`
              : ""
          }
          ${
            canCollapseFoldedCard
              ? `<button type="button" class="btn sm" id="collapseFoldedCardBtn">&#9652; Collapse card</button>`
              : ""
          }
        </div>
      </div>
  `;
}

function renderAgendaDecisionControlsHtml(vm) {
  const { parcel: p, roleState, areaMeta, story, agenda } = vm;
  const { isStaff, activeStaffSigVal, activeScreenerSigVal } = roleState;
  const { isTrackedArea, contribLabel } = areaMeta;
  const { basesSelected } = story;
  const { activeDecisionVal, activeClosedOutcome, sigLabelHtml, isNoHistoricImpact, activeThreatSet } = agenda;
  const closedOutcomeHtml =
    isStaff &&
    (activeDecisionVal === "closed_not_relevant" ||
      activeDecisionVal === "closed_lost" ||
      p.advocacy_status === "closed")
      ? `<div class="field" style="margin-bottom:10px;max-width:340px">
          <label for="psc-outcome">Closed Outcome Detail <span class="hint">separates Lost vs. Not Relevant</span></label>
          <select id="psc-outcome" data-parcel-field="outcome">
            ${Object.entries(OUTCOME_LABELS)
              .map(
                ([ok, olbl]) =>
                  `<option value="${ok}" ${activeClosedOutcome === ok ? "selected" : ""}>${esc(olbl)}</option>`
              )
              .join("")}
          </select>
        </div>`
      : "";

  return `
              <div class="field" style="margin-bottom:10px">
                <label>
                  ${
                    isStaff
                      ? `Decision <span class="hint">choose outcome, then click Confirm below</span>`
                      : `Recommended Outcome <span class="hint">Screener suggestion; Preservation Staff confirms final status</span>`
                  }
                </label>
                <div class="p0-decision-btns" role="group" aria-label="Parcel decision">
                  ${UNIFIED_DECISION_OPTIONS.map((opt) => {
                    const isOn = activeDecisionVal === opt.key;
                    return `<button type="button" class="p0-dec-btn ${isOn ? "on" : ""} dec-${esc(opt.key)}" data-unified-decision="${esc(opt.key)}" title="${esc(opt.desc)}">${esc(opt.label)} <span class="p0-tier-sub">${esc(opt.tierHint)}</span></button>`;
                  }).join("")}
                </div>
              </div>

              ${closedOutcomeHtml}

              ${renderSignificanceControlsHtml({
                p,
                isStaff,
                isTrackedArea,
                contribLabel,
                activeStaffSigVal,
                activeScreenerSigVal,
                activeIntegrityVal: roleState.activeIntegrityVal ?? p.integrity ?? "",
                basesSelected,
                sigLabelHtml,
                gridMarginBottom: "10px",
              })}

              <div class="field" style="margin-bottom:10px">
                <label>Threat Categories <span class="hint">select all that apply, or choose No historic impact</span></label>
                <div class="p0-threat-row">
                  <div class="p0-threat-pills" role="group" aria-label="Threat categories">
                    ${PHASE0_THREAT_CATEGORY_OPTIONS.map((opt) => {
                      const isOn = !isNoHistoricImpact && activeThreatSet.has(opt.key);
                      return `<button type="button" class="p0-threat-pill ${isOn ? "on" : ""}" data-threat-cat-toggle="${esc(opt.key)}" aria-pressed="${isOn ? "true" : "false"}" title="${esc(opt.hint)}">${esc(opt.label)}</button>`;
                    }).join("")}
                  </div>
                  <button type="button" class="p0-no-impact-btn ${isNoHistoricImpact ? "on" : ""}" id="noHistoricImpactToggle" data-no-historic-impact-toggle="1" aria-pressed="${isNoHistoricImpact ? "true" : "false"}" title="Clears threat categories for this filing while preserving parcel significance">
                    ${isNoHistoricImpact ? "✓ No historic impact" : "No historic impact"}
                  </button>
                </div>
              </div>
  `;
}

function renderAgendaNotesAndActionsHtml(vm) {
  const { assessment, parcel: p, roleState, story, agenda } = vm;
  const { isStaff } = roleState;
  const { storySteps, storyCompletedCount } = story;
  const {
    platItem,
    review,
    sourcesOpen,
    followupOpen,
    isWaitingForDocs,
    preferWatchlistPrimary,
    showAddWatchlistBtn,
    isSavedSyncedText,
    staffActionState,
    screenerSendState,
    buildingSummaryValue,
    screeningNotesValue,
  } = agenda;
  const buildingSummaryStamp =
    p.building_summary && p.updated_at ? `Last updated ${toChicagoCalendarDate(p.updated_at)}` : "";
  const confirmDisabledAttr = staffActionState?.confirmDisabled ? " disabled" : "";
  const confirmLabel = staffActionState?.confirmLabel || "✓ Confirm";
  const confirmHelperText = staffActionState?.confirmHelperText || "";
  const watchlistBtnVisible = staffActionState
    ? staffActionState.watchlistBtnMode !== "hidden"
    : showAddWatchlistBtn;
  const watchlistBtnLabel =
    staffActionState?.watchlistBtnLabel || "+ Confirm & Add to Watchlist";
  const scrBtnState = screenerSendState || {
    status: "idle",
    disabled: false,
    label: "✓ Send Suggestion",
    cssModifier: "",
    errorMessage: "",
  };
  return `
              ${renderStoryCheckDrawerHtml({
                storySteps,
                storyCompletedCount,
                extraStyle: "margin-bottom:10px",
              })}

              <div class="grid2" style="margin-bottom:8px">
                <div class="field" style="margin-bottom:4px">
                  <label for="parcelBuildingSummaryInput">
                    Building Summary
                    <span class="hint">${buildingSummaryStamp ? esc(buildingSummaryStamp) : "parcel-level description; editable in place"}</span>
                  </label>
                  <textarea id="parcelBuildingSummaryInput" rows="2" placeholder="Describe the structure, style, architect, or blockface context...">${esc(buildingSummaryValue)}</textarea>
                </div>
                <div class="field" style="margin-bottom:4px">
                  <label for="parcelScreeningNotesInput">
                    Filing Decision Notes
                    <span class="hint">dated log across cycles (stamped on ${isStaff ? "Confirm" : "Send Suggestion"})</span>
                  </label>
                  <textarea id="parcelScreeningNotesInput" rows="2" placeholder="Why this filing is Act, Watch, Record, or Closed...">${esc(screeningNotesValue)}</textarea>
                </div>
              </div>

              <div class="p0-optional-meta-bar">
                <button type="button" class="p0-inline-toggle" id="toggleSourcesFieldBtn" aria-expanded="${sourcesOpen ? "true" : "false"}">${sourcesOpen ? "− Sources" : "+ Add source"}</button>
                <button type="button" class="p0-inline-toggle" id="toggleFollowupFieldBtn" aria-expanded="${followupOpen ? "true" : "false"}">${followupOpen ? "− Follow-up date" : "+ Add follow-up date"}</button>
              </div>
              ${
                sourcesOpen
                  ? `<div class="field" style="margin-top:6px;margin-bottom:6px">
                      <label for="r-src">Sources <span class="hint">links or citations, one per line</span></label>
                      <textarea id="r-src" data-k="sources" rows="2">${esc(review?.sources || "")}</textarea>
                    </div>`
                  : ""
              }
              ${
                followupOpen
                  ? `<div class="field" style="margin-top:6px;margin-bottom:6px">
                      <label for="r-fu">Follow-up <span class="hint">next check date or decision needed</span></label>
                      <input id="r-fu" data-k="followup" value="${esc(review?.followup || "")}" placeholder="e.g. Check after 12/17 hearing">
                    </div>`
                  : ""
              }

              <div class="p0-action-bar">
                <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
                  <button type="button" class="btn sm ${isWaitingForDocs ? "watch-active" : ""}" id="markWaitingForDocsBtn" data-occ="${esc(platItem?._occKey || "")}">
                    ${isWaitingForDocs ? "↩ Return from Waiting for Docs" : "⏳ Waiting for documents"}
                  </button>
                </div>
                <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:flex-end">
                  ${
                    isStaff
                      ? `
                        ${confirmHelperText ? `<span class="p0-confirm-hint" data-staff-adjust-hint="1">${esc(confirmHelperText)}</span>` : ""}
                        <button type="button" class="btn sm ${preferWatchlistPrimary || staffActionState?.confirmDisabled ? "" : "primary"}" id="confirmUnifiedDecisionBtn" data-occ="${esc(platItem?._occKey || "")}" data-staff-adjusted="${staffActionState?.isAdjusted ? "1" : "0"}"${confirmDisabledAttr}>
                          ${esc(confirmLabel)}
                        </button>
                        ${
                          watchlistBtnVisible
                            ? `<button type="button" class="btn sm ${preferWatchlistPrimary ? "primary" : ""}" id="confirmAddWatchlistBtn" data-occ="${esc(platItem?._occKey || "")}">
                                ${esc(watchlistBtnLabel)}
                              </button>`
                            : ""
                        }
                      `
                      : `
                        ${scrBtnState.errorMessage ? `<span class="p0-send-error" role="alert" data-screener-send-error="1">${esc(scrBtnState.errorMessage)}</span>` : ""}
                        <button type="button" class="btn sm ${scrBtnState.status === "sent" ? "ok" : "primary"} ${esc(scrBtnState.cssModifier)}" id="sendScreenerSuggestionBtn" data-occ="${esc(platItem?._occKey || "")}" data-send-state="${esc(scrBtnState.status)}"${scrBtnState.disabled ? " disabled" : ""}>
                          ${esc(scrBtnState.label)}
                        </button>
                      `
                  }
                </div>
              </div>
              <div class="saved" id="savedNote">${esc(isSavedSyncedText)}</div>
  `;
}

function renderAgendaUnifiedDecisionPanelHtml(vm) {
  const { assessment, roleState, agenda, banners } = vm;
  const { isStaff, isSignedIn } = roleState;
  const { isPinned, pinState, hasNextUnscreened, isConfirmed, activeDecisionVal, unscreenedSuggestion } = agenda;
  const { recheckBannerHtml, screenerBannerHtml } = banners;

  const vacantSuggestionBannerHtml =
    !isConfirmed &&
    !activeDecisionVal &&
    unscreenedSuggestion?.suggestionKind === "closed_vacant"
      ? `<div class="psc-vacant-suggestion" data-vacant-suggestion="1">
          <span><b>Suggested: Closed / Not Relevant (Vacant Lot)</b> · Unconfirmed until you click ${isStaff ? "Confirm" : "Send Suggestion"}.</span>
          ${
            isSignedIn
              ? `<button type="button" class="btn sm" id="applyVacantSuggestionBtn">Select Closed - Not Relevant</button>`
              : ""
          }
        </div>`
      : "";
  const pinnedBarHtml = isPinned
    ? `<div class="psc-pinned-bar" id="postActionPinnedBar" data-pinned-occ="${esc(pinState.pinnedOccKey)}">
        <div class="psc-pinned-msg">✓ ${esc(pinState.actionLabel)}</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
          <button type="button" class="btn sm primary" id="nextUnscreenedParcelBtn" ${hasNextUnscreened ? "" : "disabled"}>
            ${hasNextUnscreened ? "Next Unscreened Parcel ->" : "All items screened"}
          </button>
          <button type="button" class="btn sm" id="undoPinnedActionBtn">Undo</button>
        </div>
      </div>`
    : "";

  return `
    <section class="parcel-sig-card phase0-decision-panel" id="parcelSignificanceCard" data-parcel-id="${esc(assessment.parcelId)}">
      ${pinnedBarHtml}
      ${renderAgendaDecisionHeaderHtml(vm)}
      ${recheckBannerHtml}
      ${vacantSuggestionBannerHtml}
      ${
        !isSignedIn
          ? `<div class="psc-public-note">
              <span><b>Screening Decision:</b> Public filing signals are visible below. Sign in as Preservation Staff or Screener to screen parcels and sync decisions.</span>
              <button type="button" class="btn sm primary" data-open-staff-auth="1">🔒 Sign In</button>
            </div>`
          : `
            ${screenerBannerHtml}
            <div class="psc-body">
              ${renderAgendaDecisionControlsHtml(vm)}
              ${renderAgendaNotesAndActionsHtml(vm)}
            </div>
          `
      }
    </section>
  `;
}

function buildAgendaDecisionViewModel({
  assessment,
  parcel,
  role,
  isStaff,
  platItem,
  review,
  linkedWatch,
  pinState,
  isPinned,
  hasNextUnscreened,
  hasPendingScreenerRec,
  unscreenedSuggestion,
  isSavedSyncedText,
  resolvedDraft,
  hasUnconfirmedMaterialChanges,
}) {
  const activeDecisionVal =
    resolvedDraft.decision ||
    resolveActiveDecisionSelection({ parcel, review, role });
  const activeClosedOutcome =
    resolvedDraft.closedOutcome !== undefined && resolvedDraft.closedOutcome !== ""
      ? resolvedDraft.closedOutcome
      : resolveDefaultClosedOutcome({
          decision: activeDecisionVal,
          existingOutcome: parcel.outcome,
          isWatchlist: Boolean(linkedWatch),
        });
  const effectiveThreats = resolveEffectiveThreatCategories({
    parcel,
    platItem,
    review,
    draft: {
      threatCategories: resolvedDraft.threatCategories,
      noHistoricImpact: resolvedDraft.noHistoricImpact,
    },
  });
  const isWaitingForDocs = isItemWaitingForDocs({
    parcel,
    review,
    hasAuthoritativeCloud: Boolean(assessment.rawCloudParcel || assessment.decision),
  });
  const isConfirmed = isAgendaDecisionConfirmed({
    parcel,
    review,
    tier: review?.tier || assessment.derivedTier || "",
    hasUnconfirmedMaterialChanges,
  });
  const linkedActiveWatch = Boolean(
    linkedWatch && !isArchivedWatchlistStatus(linkedWatch.trackerStatus)
  );
  const showAddWatchlistBtn =
    isStaff &&
    (activeDecisionVal === "act" ||
      activeDecisionVal === "watch" ||
      activeDecisionVal === "record" ||
      !activeDecisionVal);
  const preferWatchlistPrimary =
    showAddWatchlistBtn && (activeDecisionVal === "act" || activeDecisionVal === "watch");
  const hasSourcesVal = Boolean(sanitizeMonitoringText(review?.sources || ""));
  const hasFollowupVal = Boolean(sanitizeMonitoringText(review?.followup || ""));
  const sigLabelHtml = isStaff
    ? `Parcel Significance <span class="hint">carries across future plat cycles</span>`
    : `Recommended Significance <span class="hint">${parcel.significance_level ? `Staff confirmed: ${esc(parcel.significance_level.replace(/_/g, " "))}` : "optional"}</span>`;

  return {
    platItem,
    review,
    linkedWatch,
    linkedActiveWatch,
    pinState,
    isPinned,
    hasNextUnscreened,
    hasPendingScreenerRec,
    unscreenedSuggestion,
    isSavedSyncedText,
    activeDecisionVal,
    activeClosedOutcome,
    isNoHistoricImpact: effectiveThreats.noHistoricImpact,
    activeThreatSet: new Set(effectiveThreats.threatCategories),
    isWaitingForDocs,
    isConfirmed,
    showAddWatchlistBtn,
    preferWatchlistPrimary,
    sourcesOpen: Boolean(resolvedDraft.showSources || hasSourcesVal),
    followupOpen: Boolean(resolvedDraft.showFollowup || hasFollowupVal),
    screeningNotesDraft: resolvedDraft.screeningNotesDraft,
    buildingSummaryDraft: resolvedDraft.buildingSummaryDraft,
    sigLabelHtml,
  };
}

export function renderParcelSignificanceCardHtml({
  assessment,
  role = "public",
  materialChanges = [],
  contextMode = "agenda",
  agenda = {},
  dismissError = "",
} = {}) {
  if (!assessment || !assessment.parcel) return "";
  const {
    platItem = null,
    review = null,
    linkedWatch = null,
    pinState = null,
    draftState = null,
    isFoldedExpanded = false,
    hasNextUnscreened = true,
    unscreenedSuggestion = null,
    isSavedSyncedText = "",
  } = agenda || {};
  const p = assessment.parcel;
  const isStaff = role === "staff";
  const isScreener = role === "screener";
  const isSignedIn = isStaff || isScreener;
  const isAgenda = contextMode !== "watchlist";
  const resolvedDraft = {
    decision: draftState?.decision || "",
    significance: draftState?.significance || "",
    basis: Array.isArray(draftState?.basis) ? draftState.basis : null,
    integrity: draftState?.integrity !== undefined ? draftState.integrity : null,
    closedOutcome: draftState?.closedOutcome || "",
    threatCategories: draftState?.threatCategories ?? null,
    noHistoricImpact: draftState?.noHistoricImpact ?? null,
    showSources: Boolean(draftState?.showSources),
    showFollowup: Boolean(draftState?.showFollowup),
    screeningNotesDraft: draftState?.screeningNotesDraft,
    buildingSummaryDraft: draftState?.buildingSummaryDraft,
  };

  const formSnap = resolveAgendaFormSnapshot({
    assessment,
    platItem,
    review,
    role,
    draft: resolvedDraft,
  });
  const basesSelected = new Set(formSnap.basis);
  const activeIntegrityVal = formSnap.integrity;
  const storySteps = STORY_CHECK_STEPS.map((st) => ({
    ...st,
    ...(assessment.storyCheck?.[st.key] || { checked: false, note: "" }),
  }));
  const storyCompletedCount = storySteps.filter((s) => s.checked || s.note).length;

  const areaStatus = assessment.areaContext?.priorityStatus || "outside";
  const areaCutoff =
    assessment.areaContext?.ageRuleCutoffYear || MONITORING_SCHEMA_CONTRACT.defaultAgeCutoffYear;
  const isTrackedArea = areaStatus === "priority" || areaStatus === "candidate";
  const areaPill =
    areaStatus === "priority"
      ? `<span class="chip strong">Priority Area (&lt;= ${areaCutoff})</span>`
      : areaStatus === "candidate"
      ? `<span class="chip watch">Candidate Area (&lt;= ${areaCutoff})</span>`
      : "";
  const contribLabel =
    p.contributing_status === "contributing"
      ? "Original to priority area block"
      : p.contributing_status === "non_contributing"
      ? "Not original to block"
      : "Outside tracked area";

  const hasPendingScreenerRec = hasPendingScreenerRecommendation(p);
  const recSigText = p.recommended_significance
    ? p.recommended_significance.replace(/_/g, " ")
    : "";
  const recOutText = p.recommended_outcome
    ? formatRecommendedOutcomeLabel(p.recommended_outcome)
    : "";
  const parsedNotes = parseDatedScreeningNotes(assessment.screeningNotes || "");
  const latestNotePreview = parsedNotes[0]?.body || "";

  const isPinned = Boolean(isAgenda && isOccKeyPinned(pinState, platItem?._occKey));
  const hasUnconfirmedMaterialChanges =
    review?.tierConfirmed !== true && Array.isArray(materialChanges) && materialChanges.length > 0;
  const isFoldableRecordOrClosed =
    isAgenda &&
    !hasUnconfirmedMaterialChanges &&
    !hasPendingScreenerRec &&
    isConfirmedRecordOrClosedFoldable({
      parcel: p,
      review,
      isPinned,
      isExpanded: false,
    });
  const isFolded = Boolean(isFoldableRecordOrClosed && !isFoldedExpanded);

  if (isFolded) {
    return renderFoldedPlatDecisionCardHtml({ assessment, p, review });
  }

  const activeScreenerSigVal = isScreener
    ? formSnap.significance
    : resolvedDraft.significance ||
      (p.review_status === "needs_research" && !p.recommended_significance
        ? "needs_research"
        : p.recommended_significance || "");
  const activeStaffSigVal = isStaff
    ? formSnap.significance
    : resolvedDraft.significance ||
      (p.review_status === "needs_research" && !p.significance_level && !p.recommended_significance
        ? "needs_research"
        : p.significance_level || (hasPendingScreenerRec ? p.recommended_significance || "" : ""));

  const agendaVm = isAgenda
    ? buildAgendaDecisionViewModel({
        assessment,
        parcel: p,
        role,
        isStaff,
        platItem,
        review,
        linkedWatch,
        pinState,
        isPinned,
        hasNextUnscreened,
        hasPendingScreenerRec,
        unscreenedSuggestion,
        isSavedSyncedText,
        resolvedDraft,
        hasUnconfirmedMaterialChanges,
      })
    : null;

  if (agendaVm) {
    agendaVm.canCollapseFoldedCard = Boolean(isFoldableRecordOrClosed && isFoldedExpanded);
    agendaVm.buildingSummaryValue = formSnap.buildingSummary;
    agendaVm.screeningNotesValue = formSnap.screeningNotes;
  }

  const staffActionState = isStaff
    ? computeStaffScreenerActionState({
        parcel: p,
        decision: assessment.decision,
        draft: resolvedDraft,
        contextMode: isAgenda ? "agenda" : "watchlist",
        linkedActiveWatch: Boolean(agendaVm?.linkedActiveWatch),
        hasPendingRec: hasPendingScreenerRec,
        activeDecisionVal: agendaVm ? formSnap.decision : "",
        activeSigVal: activeStaffSigVal,
        activeThreats: agendaVm ? formSnap.threatCategories : [],
        activeNoImpact: Boolean(agendaVm && formSnap.noHistoricImpact),
        baselineDecision: isAgenda ? formSnap.baselineDecision : null,
        baselineThreats: isAgenda ? formSnap.baselineThreatCategories : null,
        baselineNoImpact: isAgenda ? formSnap.baselineNoImpact : null,
        baselineScreeningNotes: isAgenda ? formSnap.baselineScreeningNotes : null,
        activeBasis: formSnap.basis,
        activeIntegrity: activeIntegrityVal,
        activeSummary: formSnap.buildingSummary,
        activeNotes: formSnap.screeningNotes,
      })
    : null;

  if (agendaVm) {
    agendaVm.staffActionState = staffActionState;
    if (isScreener) {
      const currentFp = buildScreenerSuggestionFingerprint({
        decision: formSnap.decision,
        significance: activeScreenerSigVal,
        basis: formSnap.basis,
        integrity: activeIntegrityVal,
        threatCategories: formSnap.threatCategories,
        noHistoricImpact: formSnap.noHistoricImpact,
        storyCheck: formSnap.storyCheck,
        buildingSummary: formSnap.buildingSummary,
        screeningNotes: formSnap.screeningNotes,
        sources: formSnap.sources,
        followup: formSnap.followup,
      });
      agendaVm.screenerSendState = deriveScreenerSendState({
        submissionState: agenda?.screenerSubmissionState || null,
        currentFingerprint: currentFp,
        hasRecommendationChoice: formSnap.hasRecommendationChoice,
      });
    }
  }

  const screenerAuthorLabel = resolveScreenerAttributionLabel({
    parcel: p,
    decision: assessment.decision,
  });

  const approveDisabledAttr = staffActionState && !staffActionState.canApproveAsIs ? " disabled" : "";
  const approveTitleAttr = ` title="${esc(staffActionState?.approveTitle || "Accept this Screener suggestion as-is")}"`;

  const screenerBannerHtml =
    isStaff && hasPendingScreenerRec
      ? `<div class="psc-screener-rec-banner" id="screenerRecBanner" data-pending-screener-rec="1">
          <div style="flex:1;min-width:220px">
            <b>Screener Suggestion Pending Review:</b>
            ${recOutText ? `Decision <b>${esc(recOutText)}</b>` : ""}
            ${recOutText && recSigText ? " · " : ""}
            ${recSigText ? `Significance <b>${esc(recSigText)}</b>` : ""}
            ${screenerAuthorLabel ? ` <span style="color:#3B5998">(${esc(screenerAuthorLabel)})</span>` : ""}
            ${latestNotePreview ? `<div style="margin-top:3px;font-size:12px;color:#1E3A8A">Note: ${esc(latestNotePreview.length > 140 ? latestNotePreview.slice(0, 137) + "..." : latestNotePreview)}</div>` : ""}
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
            <button type="button" class="btn sm ok" id="approveScreenerSigBtn" data-approve-rec-sig="${esc(p.recommended_significance || "")}" data-approve-rec-outcome="${esc(p.recommended_outcome || "")}"${approveDisabledAttr}${approveTitleAttr}>✓ Approve Suggestion</button>
            <button type="button" class="btn sm" id="dismissScreenerRecBtn" data-parcel-id="${esc(assessment.parcelId)}" title="Clear this Screener suggestion without locking in a tier">✕ Dismiss Suggestion</button>
          </div>
          ${dismissError ? `<div class="p0-send-error" data-dismiss-error="1" role="alert">${esc(dismissError)}</div>` : ""}
        </div>`
      : "";

  const recheckBannerHtml =
    Array.isArray(materialChanges) && materialChanges.length > 0
      ? `<div class="psc-recheck-banner" data-parcel-recheck-banner="1">
          <b>⚡ Needs Re-Check Since Prior Cycle:</b> ${esc(materialChanges.join("; "))}. Parcel significance carries forward automatically; confirm whether the decision should change.
        </div>`
      : "";

  const viewModel = {
    assessment,
    parcel: p,
    roleState: {
      isStaff,
      isSignedIn,
      activeStaffSigVal,
      activeScreenerSigVal,
      activeIntegrityVal,
    },
    areaMeta: {
      areaPill,
      isTrackedArea,
      contribLabel,
    },
    story: {
      basesSelected,
      storySteps,
      storyCompletedCount,
    },
    banners: {
      recheckBannerHtml,
      screenerBannerHtml,
    },
  };

  if (!isAgenda) {
    return renderWatchlistParcelAssessmentCardHtml(viewModel);
  }

  viewModel.agenda = agendaVm;
  return renderAgendaUnifiedDecisionPanelHtml(viewModel);
}

function renderInlineConflictBoxHtml(fieldObj) {
  if (!fieldObj) return "";
  return `<div class="wb-inline-conflict" data-conflict-field="${esc(fieldObj.fieldKey)}">
    <span class="wb-conflict-lbl">${esc(fieldObj.label)}:</span>
    <span class="cc-diff-pills">${renderConflictDiffPillsHtml(fieldObj)}</span>
  </div>`;
}

function renderCorrectionActionFooterHtml({
  report,
  defaultAddress,
  defaultDistrict,
  caps,
  isStaff,
  isAgenda,
}) {
  const statusCopy = caps.canPublishApprovedEdits
    ? "Monitoring edits save to the shared workbook; Publish writes directly to Approved_Edits."
    : isStaff
    ? "Add a 13-digit HCAD account number above to enable publishing to the Public Atlas."
    : "Changes save to the parcel monitoring record for Staff review.";
  return `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-top:6px">
      ${
        isAgenda
          ? ""
          : `<input type="hidden" id="wb-hcad" value="${esc(report.hcadNum || "")}">
      <input type="hidden" id="wb-addr" value="${esc(defaultAddress)}">`
      }
      <input type="hidden" id="wb-dist" value="${esc(defaultDistrict)}">
      <span id="wb-status-msg" style="font-size:12px;color:var(--muted)">${statusCopy}</span>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        ${
          isAgenda && caps.canEditParcelCorrections
            ? `<button type="button" class="btn sm" id="saveParcelCorrectionsBtn">Save Parcel Data</button>`
            : ""
        }
        ${
          caps.canPublishApprovedEdits
            ? `<button type="button" class="btn sm primary" id="publishApprovedOverrideBtn">✓ Publish to Public Atlas (Approved_Edits)</button>`
            : ""
        }
      </div>
    </div>
  `;
}

export function renderSourceConflictWritebackCardHtml({
  conflictReport,
  role = "public",
  contextMode = "agenda",
  defaults = {},
  correctionsDraft = null,
  parcelBreakdownHtml = "",
  capabilities = null,
} = {}) {
  const defaultAddress = defaults?.address ?? "";
  const defaultHcad = defaults?.hcad ?? "";
  const defaultBuildingName = defaults?.buildingName ?? "";
  const defaultArchitect = defaults?.architect ?? "";
  const defaultDistrict = defaults?.district ?? "";
  const defaultYearBuilt = defaults?.yearBuilt ?? "";
  const defaultDesignationNote = defaults?.designationNote ?? "";
  const corrDraft = correctionsDraft && typeof correctionsDraft === "object" ? correctionsDraft : {};
  const isStaff = role === "staff";
  const isScreener = role === "screener";
  const isSignedIn = isStaff || isScreener;
  const report = conflictReport || {};
  const actionableFields = Array.isArray(report.actionableFields)
    ? report.actionableFields
    : Array.isArray(report.fields)
    ? report.fields
    : [];
  const hasActionable = Boolean(
    report.hasActionableConflicts !== undefined
      ? report.hasActionableConflicts
      : report.hasConflicts || actionableFields.length > 0
  );
  const caps = {
    canEditParcelCorrections:
      capabilities?.canEditParcelCorrections !== undefined
        ? Boolean(capabilities.canEditParcelCorrections)
        : isSignedIn,
    canPublishApprovedEdits:
      capabilities?.canPublishApprovedEdits !== undefined
        ? Boolean(capabilities.canPublishApprovedEdits)
        : Boolean(isStaff && report.canWritebackToAtlas),
  };

  if (!caps.canEditParcelCorrections && !hasActionable) return "";

  const fieldsByKey =
    report.fieldsByKey && typeof report.fieldsByKey === "object"
      ? report.fieldsByKey
      : Object.fromEntries(actionableFields.map((f) => [f.fieldKey, f]));
  const yearConflict = fieldsByKey.year_built || null;
  const standingConflict = fieldsByKey.standing_status || null;
  const designationConflict = fieldsByKey.designation_note || null;

  const isAgenda = contextMode !== "watchlist";
  const baselineWbYear = isAgenda
    ? String(defaultYearBuilt || "")
    : (() => {
        const recYr = report.isDemolishedWriteback
          ? ""
          : yearConflict?.recommendedValue || defaultYearBuilt || "";
        return /^\d{4}$/.test(String(recYr)) ? String(recYr) : "";
      })();
  const baselineVacant = Boolean(report.isDemolishedWriteback);
  const shownAddress = corrDraft.address !== undefined ? String(corrDraft.address) : String(defaultAddress);
  const shownHcad = corrDraft.hcad !== undefined ? String(corrDraft.hcad) : String(defaultHcad);
  const shownYear = corrDraft.yearBuilt !== undefined ? String(corrDraft.yearBuilt) : baselineWbYear;
  const shownBuildingName =
    corrDraft.buildingName !== undefined ? String(corrDraft.buildingName) : String(defaultBuildingName);
  const shownArchitect =
    corrDraft.architect !== undefined ? String(corrDraft.architect) : String(defaultArchitect);
  const shownCitation =
    corrDraft.citation !== undefined ? String(corrDraft.citation) : "";
  const shownDesignationNote =
    corrDraft.designationNote !== undefined
      ? String(corrDraft.designationNote)
      : String(defaultDesignationNote);
  const shownVacant = corrDraft.vacant !== undefined ? Boolean(corrDraft.vacant) : baselineVacant;

  const drawerTitle = isStaff ? "Corrections" : "Suggested Corrections";
  const drawerSub = isStaff
    ? "Public Atlas & parcel data updates"
    : "Update parcel address, HCAD account numbers, building name, or year";

  // F5 strict anonymous read-only boundary: never emit editable inputs/buttons when signed out
  if (role === "public") {
    if (!hasActionable) return "";
    return `
    <section class="conflict-card has-conflict" id="sourceConflictWritebackCard" data-has-actionable-conflict="1" data-readonly-conflict="1">
      <details data-drawer-key="corrections" open>
        <summary class="cc-summary">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <span class="drawer-chev" aria-hidden="true">&#9656;</span>
            <b>Data Discrepancies Across Public Records</b>
            <span style="font-size:12px;color:var(--muted);font-weight:400">Read-only comparison · Sign in as Staff or Screener to submit corrections</span>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <span class="chip strong" data-conflict-count="${actionableFields.length}">⚠ ${actionableFields.length} discrepanc${actionableFields.length === 1 ? "y" : "ies"}</span>
            <span class="drawer-toggle-pill"><span class="toggle-when-closed">Show</span><span class="toggle-when-open">Hide</span></span>
          </div>
        </summary>
        <div class="cc-drawer-body" style="display:flex;flex-direction:column;gap:6px;margin-top:8px">
          ${actionableFields.map((f) => renderInlineConflictBoxHtml(f)).join("")}
        </div>
      </details>
    </section>
  `;
  }

  const roDisabled = caps.canEditParcelCorrections ? "" : " disabled";

  return `
    <section class="conflict-card ${hasActionable ? "has-conflict" : ""}" id="sourceConflictWritebackCard" data-has-actionable-conflict="${hasActionable ? "1" : "0"}">
      <details data-drawer-key="corrections" ${hasActionable ? "open" : ""}>
        <summary class="cc-summary">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <span class="drawer-chev" aria-hidden="true">&#9656;</span>
            <b>${esc(drawerTitle)}</b>
            <span style="font-size:12px;color:var(--muted);font-weight:400">${esc(drawerSub)}</span>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            ${
              hasActionable
                ? `<span class="chip strong" data-conflict-count="${actionableFields.length}">⚠ ${actionableFields.length} discrepanc${actionableFields.length === 1 ? "y" : "ies"}</span>`
                : `<span class="chip">No data conflicts</span>`
            }
            <span class="drawer-toggle-pill"><span class="toggle-when-closed">Open</span><span class="toggle-when-open">Hide</span></span>
          </div>
        </summary>

        <div class="cc-drawer-body">
          ${
            isAgenda
              ? `<div class="grid2" style="margin-top:8px">
                  <div class="field" style="margin-bottom:6px">
                    <label for="wb-addr-input">Street Address <span class="hint">primary display title</span></label>
                    <input id="wb-addr-input" type="text" value="${esc(shownAddress)}" placeholder="Street address"${roDisabled}>
                  </div>
                  <div class="field" style="margin-bottom:6px">
                    <label for="wb-hcad-input">HCAD Account #(s) <span class="hint">comma-separate multiple 13-digit parcels</span></label>
                    <div style="display:flex;gap:6px">
                      <input id="wb-hcad-input" type="text" style="flex:1" value="${esc(shownHcad)}" placeholder="e.g. 0621100000014, 0621100000015"${roDisabled}>
                      <button type="button" class="btn sm" data-lookup-multi-hcad="1"${roDisabled}>Lookup Ages</button>
                    </div>
                  </div>
                </div>
                ${parcelBreakdownHtml || ""}`
              : ""
          }

          <div class="${isStaff ? "grid3" : "grid2"}" style="margin-top:8px">
            <div class="field wb-field-box ${yearConflict ? "has-field-conflict" : ""}" style="margin-bottom:6px">
              <label for="wb-year">Verified Year Built <span class="hint">blank if vacant/unknown</span></label>
              <input id="wb-year" type="text" inputmode="numeric" value="${esc(shownYear)}" placeholder="e.g. 1928"${roDisabled}>
              ${renderInlineConflictBoxHtml(yearConflict)}
            </div>
            <div class="field" style="margin-bottom:6px">
              <label for="wb-name">Building / Historic Name</label>
              <input id="wb-name" type="text" value="${esc(shownBuildingName)}" placeholder="Optional historic name"${roDisabled}>
            </div>
            ${
              isStaff
                ? `<div class="field" style="margin-bottom:6px">
                    <label for="wb-arch">Architect / Style <span class="hint">Public Atlas publish</span></label>
                    <input id="wb-arch" type="text" value="${esc(shownArchitect)}" placeholder="Optional architect"${roDisabled}>
                  </div>`
                : ""
            }
          </div>

          <div class="${isStaff ? "grid2" : ""}" style="margin-top:4px">
            ${
              isStaff
                ? `<div class="field" style="margin-bottom:6px">
                    <label for="wb-cite">Verification Citation <span class="hint">Public Atlas publish</span></label>
                    <input id="wb-cite" type="text" value="${esc(shownCitation)}" placeholder="e.g. Verified via 1928 Houston City Directory &amp; Sanborn Vol. 3"${roDisabled}>
                  </div>`
                : ""
            }
            <div class="field wb-field-box ${standingConflict ? "has-field-conflict" : ""}" style="margin-bottom:6px;justify-content:center">
              <label style="display:inline-flex;gap:6px;align-items:center;cursor:pointer;margin-top:8px">
                <input id="wb-suppress-vacant" type="checkbox" ${shownVacant ? "checked" : ""}${roDisabled}>
                <span>Demolished / Vacant Lot (clears stale footprint on Public Map)</span>
              </label>
              ${renderInlineConflictBoxHtml(standingConflict)}
            </div>
          </div>

          ${
            isStaff
              ? `<div class="field wb-field-box ${designationConflict ? "has-field-conflict" : ""}" style="margin-top:4px;margin-bottom:8px">
                  <label for="wb-designation-note">Internal Historic Designation Note <span class="hint">Staff-only; preserved across nightly sweeps</span></label>
                  <input id="wb-designation-note" type="text" value="${esc(shownDesignationNote)}" placeholder="Optional internal designation or district note (auto-detected designations stay in header)">
                  ${renderInlineConflictBoxHtml(designationConflict)}
                </div>`
              : ""
          }

          ${renderCorrectionActionFooterHtml({
            report,
            defaultAddress,
            defaultDistrict,
            caps,
            isStaff,
            isAgenda,
          })}
        </div>
      </details>
    </section>
  `;
}

/**
 * Strictly `Staff`-only Strategy, Outreach & 1-Click Watch Person / Firm Card.
 * Returns `""` (zero DOM nodes) whenever `role !== "staff"` or `hideStaffNotes === true`.
 * Collapses by default when empty; auto-opens when notes exist.
 */
export function renderStaffOnlyStrategyCardHtml({
  parcelId = "",
  strategyRecord = null,
  candidateEntities = [],
  watchedEntities = [],
  role = "public",
  hideStaffNotes = false,
} = {}) {
  if (role !== "staff" || !parcelId || hideStaffNotes) return "";
  const st = strategyRecord || {};
  const stratNotes = sanitizeMonitoringText(st.strategy_notes ?? st.private_strategy_notes ?? "");
  const outreachNotes = sanitizeMonitoringText(
    st.owner_relationship_notes ?? st.owner_outreach_log ?? ""
  );
  const contactNotes = sanitizeMonitoringText(st.contact_notes ?? st.sensitive_contacts ?? "");
  const hasExistingNotes = Boolean(stratNotes || outreachNotes || contactNotes);

  const watchedKeys = new Set(
    (Array.isArray(watchedEntities) ? watchedEntities : [])
      .filter((w) => w && w.active !== false && String(w.active).toLowerCase() !== "false")
      .map((w) => sanitizeMonitoringText(w.entity_name || "").toUpperCase())
      .filter(Boolean)
  );
  const cleanCandidates = Array.from(
    new Set(
      (Array.isArray(candidateEntities) ? candidateEntities : [])
        .map((c) => sanitizeMonitoringText(typeof c === "object" ? c?.name || "" : c))
        .filter((c) => c && c.length >= 3 && !/^see hcad|^not recorded|^none/i.test(c))
    )
  );
  const activeWatched = (Array.isArray(watchedEntities) ? watchedEntities : []).filter(
    (w) => w && w.active !== false && String(w.active).toLowerCase() !== "false"
  );

  return `
    <section class="staff-strategy-card" id="staffOnlyStrategyCard" data-staff-only-card="1" data-parcel-id="${esc(parcelId)}">
      <details data-drawer-key="staff-notes" ${hasExistingNotes ? "open" : ""}>
        <summary class="ssc-head">
          <div style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap">
            <span class="drawer-chev" aria-hidden="true">&#9656;</span>
            <b>🔒 Staff-Only Notes &amp; Watched Entities</b>
            <span class="chip" style="background:#FEF3C7;color:#92400E;border:1px solid #FDE68A;margin-left:4px">Staff Restricted Vault</span>
          </div>
          <div style="display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap">
            <span style="font-size:11.5px;color:var(--muted)">${hasExistingNotes ? "Notes recorded · " : ""}Isolated Staff_Only workbook · Hidden from Screeners</span>
            <span class="drawer-toggle-pill"><span class="toggle-when-closed">Show</span><span class="toggle-when-open">Hide</span></span>
          </div>
        </summary>
        <div class="grid2" style="margin-top:8px">
          <div class="field" style="margin-bottom:6px">
            <label for="so-strategy-notes">Private Advocacy Strategy &amp; Negotiation Notes</label>
            <textarea id="so-strategy-notes" rows="2" placeholder="Confidential partner notes, acquisition leads, council office discussions...">${esc(stratNotes)}</textarea>
          </div>
          <div class="field" style="margin-bottom:6px">
            <label for="so-outreach-log">Owner / Partner Outreach &amp; Relationship Notes</label>
            <textarea id="so-outreach-log" rows="2" placeholder="Direct owner/attorney contacts, outreach dates, confidential status...">${esc(outreachNotes)}</textarea>
          </div>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">
          <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
            <label for="so-contacts" style="font-size:12px;font-weight:600">Key Contact Phone / Email:</label>
            <input id="so-contacts" type="text" value="${esc(contactNotes)}" placeholder="Optional private contact info" style="padding:4px 8px;font-size:12.5px;border:1px solid var(--line);border-radius:4px;min-width:210px;background:#fff">
          </div>
          <button type="button" class="btn sm primary" id="saveStaffStrategyBtn" data-parcel-id="${esc(parcelId)}">💾 Save Staff-Only Notes</button>
        </div>

        <div class="ssc-entities-bar">
          <div style="font-size:12px;font-weight:600;margin-bottom:4px">
            👁️ 1-Click Watch Repeat Developer / Firm / Principal (Flags Future Plat &amp; Permit Filings)
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
            ${
              cleanCandidates.length > 0
                ? cleanCandidates
                    .map((ent) => {
                      const isWatched = watchedKeys.has(ent.toUpperCase());
                      return `<button type="button" class="assist-pill ${isWatched ? "ok" : ""}" data-watch-entity-toggle="${esc(ent)}" title="${isWatched ? "Already on Staff Watched Entities list" : "Click to flag future filings by this developer/firm"}">${isWatched ? "✓ Watching: " : "+ Watch Firm: "}${esc(ent)}</button>`;
                    })
                    .join("")
                : `<span style="font-size:12px;color:var(--muted)">Add developer, owner, or applicant names to enable 1-click firm watch.</span>`
            }
            <input id="so-custom-entity-input" type="text" placeholder="Add developer / LLC / architect..." style="padding:4px 8px;font-size:12px;border:1px solid var(--line);border-radius:4px;width:205px;background:#fff">
            <button type="button" class="btn sm" id="addCustomWatchedEntityBtn">+ Watch</button>
          </div>
          ${
            activeWatched.length > 0
              ? `<div style="margin-top:6px;display:flex;gap:5px;flex-wrap:wrap;align-items:center">
                  <span style="font-size:11.5px;color:var(--muted)">Active Watched Firms (${activeWatched.length}):</span>
                  ${activeWatched
                    .slice(0, 18)
                    .map(
                      (w) =>
                        `<span class="doc-pill" style="font-size:11.5px"><span>${esc(w.entity_name)}</span><button type="button" data-remove-watched-entity="${esc(w.entity_id || w.entity_name)}" title="Stop watching ${esc(w.entity_name)}" aria-label="Remove ${esc(w.entity_name)}">×</button></span>`
                    )
                    .join("")}
                </div>`
              : ""
          }
        </div>
      </details>
    </section>
  `;
}

export function renderSignedOutWatchlistGateHtml() {
  return `
    <div class="wl-card" id="watchlistSignedOutGate" data-signed-out-watchlist-gate="1" style="max-width:680px;margin:18px auto;padding:22px 24px">
      <h2 style="font-size:19px;margin:0 0 8px">🔒 Staff &amp; Screener Sign-In Required for Investigative Watchlist Dossiers</h2>
      <p style="font-size:13.5px;color:var(--muted);margin:0 0 14px;line-height:1.55">
        Raw municipal and state public filings remain openly accessible without signing in across the
        <b>Biweekly Plat &amp; Variance Review</b> tab, the <b>What's New &amp; Daily Log</b> briefing, and the
        <b>Active Permit &amp; Demolition Alerts</b> layer on the main Houston Building Atlas map.
        Internal Preservation Houston Watchlist dossiers, parcel significance assessments, and screening notes
        are synced privately through Google Workspace for authorized Staff and Screeners.
      </p>
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
        <button type="button" class="btn primary" data-open-staff-auth="1">🔒 Sign In as Staff or Screener</button>
        <button type="button" class="btn" data-switch-public-mode="agenda">Browse Public Plat Agendas</button>
        <a class="btn" href="index.html#layers=permit_watch,plat_watch,hahc_coa">Open Public Permit Alerts Map ↗</a>
      </div>
    </div>
  `;
}

export function renderModerationQueueListHtml(items = [], selectedQueueId = "") {
  if (!Array.isArray(items) || items.length === 0) {
    return `<div class="list-empty">✓ Zero pending community submissions or field surveys match this filter.</div>`;
  }
  return items
    .map((raw) => {
      const it = raw && raw.queueId && raw.category ? raw : classifyModerationQueueItem(raw);
      const title = it.address || it.buildingName || (it.hcadNum ? `HCAD ${it.hcadNum}` : it.surveyId || "Submission");
      const badgeCls = it.isDisputeFlag
        ? "strong"
        : it.isVacantReport
        ? "critical"
        : it.isFieldSurvey
        ? "ok"
        : "hearing";
      return `<button type="button" class="row" data-mod-queue-id="${esc(it.queueId)}" aria-current="${String(it.queueId === selectedQueueId)}">
        <div class="top">
          <span class="nm">${esc(title)}</span>
          <span class="app">${esc(it.submittedAt ? it.submittedAt.slice(0, 10) : it.sourceTab)}</span>
        </div>
        <div class="sub">${esc([it.buildingName, it.hcadNum ? `HCAD ${it.hcadNum}` : "", it.historicDistrict].filter(Boolean).join(" · ") || it.sourceType)}</div>
        <div class="chips">
          <span class="chip ${badgeCls}">${esc(it.categoryBadge)}</span>
          ${it.suggestedYearBuilt !== "" ? `<span class="chip">Year: ${esc(it.suggestedYearBuilt === "0" ? "Vacant (0)" : it.suggestedYearBuilt)}</span>` : ""}
          ${it.hasCustomGeom ? `<span class="chip watch">Custom Polygon</span>` : ""}
        </div>
      </button>`;
    })
    .join("");
}

export function renderModerationQueueDetailHtml(rawItem) {
  if (!rawItem) {
    return `<div class="list-empty">Select a pending community submission or Walk-the-Block survey on the left to review and publish without opening Google Sheets.</div>`;
  }
  const it = rawItem.queueId && rawItem.category ? rawItem : classifyModerationQueueItem(rawItem);
  const mapHref = it.hcadNum
    ? `index.html?hcad=${encodeURIComponent(it.hcadNum.split("#")[0])}&q=${encodeURIComponent(it.address || it.hcadNum)}`
    : "";

  return `
    <div class="wl-card mod-queue-card" id="moderationDetailCard" data-mod-queue-id="${esc(it.queueId)}">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;margin-bottom:10px">
        <div>
          <h2 style="margin:0 0 4px">${esc(it.address || it.buildingName || it.hcadNum || "Community Submission")}</h2>
          <div class="chips">
            <span class="chip hearing">${esc(it.sourceTab)} · Row #${esc(it.rowNumber)}</span>
            <span class="chip strong">${esc(it.categoryBadge)}</span>
            ${it.submittedBy ? `<span class="chip">Submitted by: ${esc(it.submittedBy)}</span>` : ""}
            ${it.submittedAt ? `<span class="chip">${esc(it.submittedAt)}</span>` : ""}
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          ${mapHref ? `<a class="btn sm" href="${esc(mapHref)}" target="_blank" rel="noopener">🗺️ Inspect Parcel on Atlas Map ↗</a>` : ""}
          ${it.sourceUrl && /^https?:\/\//i.test(it.sourceUrl) ? `<a class="btn sm" href="${esc(it.sourceUrl)}" target="_blank" rel="noopener">🔗 Open Submitted Source Link ↗</a>` : ""}
        </div>
      </div>

      ${
        it.isDisputeFlag
          ? `<div class="history-note" style="background:#FFF8EB;border-color:#E7C68E;color:#784C07;margin-bottom:12px">
              <b>⚑ Dispute / Misattribution Flag (${esc(it.sourceType)}):</b> Clicking <b>${esc(it.primaryApproveLabel)}</b> marks this flag <code>Resolved</code> in <code>Pending_Submissions</code> without writing a blank construction year into <code>Approved_Edits</code> (unless you enter a verified standing year 1836-2035 or check Vacant Lot below).
            </div>`
          : ""
      }

      <div class="grid3">
        <div class="field">
          <label for="mq-hcad">HCAD Account # / Building ID</label>
          <input id="mq-hcad" value="${esc(it.hcadNum)}">
        </div>
        <div class="field">
          <label for="mq-address">Street Address</label>
          <input id="mq-address" value="${esc(it.address)}">
        </div>
        <div class="field">
          <label for="mq-year">Suggested Year Built <span class="hint">(original HCAD: ${esc(it.originalHcadYear || "N/A")})</span></label>
          <input id="mq-year" value="${esc(it.suggestedYearBuilt)}" placeholder="e.g. 1924 (or 0 for Vacant)">
        </div>
      </div>

      <div class="grid3">
        <div class="field">
          <label for="mq-name">Building Name</label>
          <input id="mq-name" value="${esc(it.buildingName)}">
        </div>
        <div class="field">
          <label for="mq-district">Historic District</label>
          <input id="mq-district" value="${esc(it.historicDistrict)}">
        </div>
        <div class="field">
          <label for="mq-contributing">Contributing Status</label>
          <input id="mq-contributing" value="${esc(it.contributing)}">
        </div>
      </div>

      <div class="grid2">
        <div class="field">
          <label for="mq-style">Architectural Style</label>
          <input id="mq-style" value="${esc(it.bldStyle)}">
        </div>
        <div class="field">
          <label for="mq-arch">Architect / Builder</label>
          <input id="mq-arch" value="${esc(it.architect)}">
        </div>
      </div>

      ${
        it.isFieldSurvey
          ? `<div class="history-note" style="margin-bottom:10px">
              <b>🚶 Walk-the-Block Field Survey Metadata:</b>
              Integrity: <b>${esc(it.integrityGrade || "N/A")}</b> · Condition: <b>${esc(it.conditionRating || "N/A")}</b>
              ${it.notes ? `<div style="margin-top:4px">${esc(it.notes)}</div>` : ""}
            </div>`
          : ""
      }

      <div class="field">
        <label for="mq-citation">Evidence / Source Citation (${esc(it.sourceType || "Community")})</label>
        <textarea id="mq-citation" rows="3">${esc(it.sourceCitation)}</textarea>
      </div>

      <div class="grid2">
        <div class="field">
          <label for="mq-url">Evidence URL</label>
          <input id="mq-url" value="${esc(it.sourceUrl)}">
        </div>
        <div class="field">
          <label for="mq-note">Staff Moderation Note (Optional)</label>
          <input id="mq-note" placeholder="Optional internal review note...">
        </div>
      </div>

      <div style="margin:6px 0 12px">
        <label style="display:inline-flex;gap:6px;align-items:center;cursor:pointer;font-size:13px">
          <input type="checkbox" id="mq-suppress-vacant" ${it.isVacantReport ? "checked" : ""}>
          <span>Demolished / Vacant Lot Suppression (sets Year = 0 and strips any stale custom polygon)</span>
        </label>
      </div>

      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;padding-top:10px;border-top:1px solid var(--line-soft)">
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <button type="button" class="btn ok" data-mod-decision="Approved">✓ ${esc(it.primaryApproveLabel)}</button>
          <button type="button" class="btn" data-mod-decision="Needs Info">Needs Info</button>
          <button type="button" class="btn" data-mod-decision="On Hold">On Hold</button>
          <button type="button" class="btn" data-mod-decision="Duplicate">Duplicate</button>
        </div>
        <button type="button" class="btn" style="color:var(--t1);border-color:#E5B4B0" data-mod-decision="${it.isFieldSurvey ? "Dismissed" : "Rejected"}">✕ ${it.isFieldSurvey ? "Dismiss Survey" : "Reject"}</button>
      </div>
    </div>
  `;
}

/**
 * Pure, unit-testable Phase 1 map hydration helper for `Areas`, `Parcels`, and `Decisions`.
 * Preserves optimistic dirty entries (`hasPendingOrInFlight`) and prevents background cloud
 * pulls from resurrecting pre-promotion single-parcel keys during in-place `CAMPUS:<SLUG>`
 * promotion.
 */
export function hydrateMonitoringParcelAndDecisionMaps({
  payload = {},
  areasById,
  parcelsById,
  decisionsByParcelId,
  syncCoordinator,
  fromCloud = false,
  currentCampusIndex = null,
} = {}) {
  let campusIndex = currentCampusIndex;
  if (Array.isArray(payload.areas) && areasById) {
    areasById.clear();
    for (const a of payload.areas) {
      if (a && a.area_id) areasById.set(String(a.area_id), a);
    }
  }

  if (Array.isArray(payload.parcels) && parcelsById) {
    const dirtyOptimisticParcels = new Map();
    for (const [pid, curP] of parcelsById.entries()) {
      if (syncCoordinator?.hasPendingOrInFlight(pid)) {
        dirtyOptimisticParcels.set(pid, curP);
      }
    }
    const dirtyCampusIndex = buildCampusParcelIndex(Array.from(dirtyOptimisticParcels.values()));
    parcelsById.clear();
    for (const rawP of payload.parcels) {
      if (!rawP) continue;
      const normP = normalizeParcelRecord(rawP, { areasById });
      if (!normP.parcel_id) continue;
      const promotedPid = syncCoordinator?.getPromotedTarget
        ? syncCoordinator.getPromotedTarget(normP.parcel_id)
        : normP.parcel_id;
      if (
        promotedPid &&
        promotedPid !== normP.parcel_id &&
        (dirtyOptimisticParcels.has(promotedPid) ||
          syncCoordinator?.hasPendingOrInFlight(promotedPid))
      ) {
        continue;
      }
      const canonicalAgainstDirty = resolveCanonicalParcelId(
        { parcelId: normP.parcel_id, hcadIds: [normP.hcad_num || ""] },
        dirtyCampusIndex
      );
      if (
        dirtyOptimisticParcels.has(normP.parcel_id) ||
        (canonicalAgainstDirty && dirtyOptimisticParcels.has(canonicalAgainstDirty))
      ) {
        continue;
      }
      parcelsById.set(normP.parcel_id, normP);
    }
    for (const [pid, curP] of dirtyOptimisticParcels.entries()) {
      parcelsById.set(pid, curP);
    }
    campusIndex = buildCampusParcelIndex(Array.from(parcelsById.values()));
  }

  let appliedDecisions = 0;
  if (Array.isArray(payload.decisions) && decisionsByParcelId) {
    const dirtyDecisions = new Map();
    for (const [pid, curDec] of decisionsByParcelId.entries()) {
      if (syncCoordinator?.hasPendingOrInFlight(pid)) {
        dirtyDecisions.set(pid, curDec);
      }
    }
    decisionsByParcelId.clear();
    for (const dec of payload.decisions) {
      if (!dec || !dec.parcel_id) continue;
      const rawDecPid = resolveCanonicalParcelId(
        {
          parcelId: dec.parcel_id,
          hcadIds: [dec.hcad_num || ""],
          appNo: dec.latest_app_no || "",
        },
        campusIndex
      );
      if (!rawDecPid) continue;
      const promotedDecPid = syncCoordinator?.getPromotedTarget
        ? syncCoordinator.getPromotedTarget(rawDecPid)
        : rawDecPid;
      const decPid =
        promotedDecPid &&
        promotedDecPid !== rawDecPid &&
        (dirtyDecisions.has(promotedDecPid) ||
          (parcelsById && parcelsById.has(promotedDecPid)) ||
          syncCoordinator?.hasPendingOrInFlight(promotedDecPid))
          ? promotedDecPid
          : rawDecPid;
      syncCoordinator?.recordHydratedTimestamp(decPid, dec.decided_at, { fromCloud });
      if (!dirtyDecisions.has(decPid)) {
        decisionsByParcelId.set(decPid, { ...dec, parcel_id: decPid });
      }
      appliedDecisions++;
    }
    for (const [pid, curDec] of dirtyDecisions.entries()) {
      decisionsByParcelId.set(pid, curDec);
    }
  }

  return { campusIndex, appliedDecisions };
}
