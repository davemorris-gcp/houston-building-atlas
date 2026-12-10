/**
 * Pure, Zero-DOM Source Conflict Resolver & 1-Click `Approved_Edits` Writeback Builder.
 *
 * Surfaces side-by-side disagreements across HCAD, Planning Commission Plat filings,
 * Atlas dated building footprints, Curated Overrides (`Approved_Edits`), and Staff/Screener
 * parcel reviews (e.g. `1928 Washington Terrace` vs. `1940 Riverside` on `2802 Wheeler`),
 * and builds formula-safe, ghost-polygon-free `submitAdminApprovedOverride` payloads.
 */

import {
  MONITORING_SCHEMA_CONTRACT,
  isExplicitClearedYearBuilt,
  isPlaceholderOrEmptyDesignation,
  normalizeHcad13,
  sanitizeMonitoringText,
  stripEmbeddedGeometryTag,
} from "./parcelMonitoringModel.js?v=20261210a";
import {
  extractStandingYear,
  extractStandingYearOrDecade,
  hasStandingYearText,
  isDemolishedOrVacantOverride,
  isReviewYearCleared,
  normalizeNonZeroYearText,
} from "./yearBuiltStateHelpers.js?v=20261210a";

function validHistoricYearOrZero(val) {
  if (val === null || val === undefined || typeof val === "boolean") return null;
  const s = String(val).trim();
  if (!s) return null;
  if (isExplicitClearedYearBuilt(s) || /^(?:vacant|demolished)/i.test(s)) return 0;
  const yr = extractStandingYear(s);
  return yr || null;
}

/**
 * Module-private standing-year authority helper composed by `detectParcelSourceConflicts`:
 * resolves the highest-authority 4-digit standing construction year (`>= minStandingYear`) for
 * Atlas writeback sync checks, returning `null` whenever an authoritative source explicitly
 * cleared/demolished the parcel, recorded a non-numeric standing decade label (e.g. `"1920s"`),
 * or flagged an unreviewed site as `confirmedVacant`.
 */
function resolveAuthoritativeStandingYear({
  overrideIsDemolished = false,
  review = null,
  parcelRecord = null,
  platItem = null,
} = {}) {
  if (overrideIsDemolished || isReviewYearCleared(review)) return null;
  const reviewYr = validHistoricYearOrZero(review?.yearBuilt);
  if (reviewYr !== null) {
    return reviewYr >= MONITORING_SCHEMA_CONTRACT.minStandingYear ? reviewYr : null;
  }
  if (hasStandingYearText(review?.yearBuilt)) return null;
  const parcelYr = validHistoricYearOrZero(parcelRecord?.year_built);
  if (parcelYr !== null) {
    return parcelYr >= MONITORING_SCHEMA_CONTRACT.minStandingYear ? parcelYr : null;
  }
  if (hasStandingYearText(parcelRecord?.year_built)) return null;
  if (platItem?.atlas?.confirmedVacant) return null;
  const atlasYr = validHistoricYearOrZero(platItem?.atlas?.earliestYearBuilt);
  return atlasYr !== null && atlasYr >= MONITORING_SCHEMA_CONTRACT.minStandingYear
    ? atlasYr
    : null;
}

/**
 * Resolve a safe default building/historic name for the Corrections writeback box.
 * Never falls back to the plat filing or subdivision name so publishing an override
 * cannot accidentally copy a subdivision name (e.g. "Melanie Court") onto a building.
 */
export function resolveDefaultWritebackBuildingName({
  curatedOverride = null,
  localMeta = null,
  platItem = null,
  linkedWatch = null,
} = {}) {
  const norm = (v) =>
    sanitizeMonitoringText(v || "")
      .toUpperCase()
      .replace(/\s+/g, " ")
      .trim();
  const platNameNorm = norm(platItem?.name);
  const prevSubNorm = norm(platItem?.prevSub);
  const isSubdivisionLike = (cand) => {
    const cn = norm(cand);
    if (!cn) return true;
    if (platNameNorm && (cn === platNameNorm || platNameNorm.startsWith(`${cn} `))) {
      return true;
    }
    if (prevSubNorm && cn === prevSubNorm) {
      return true;
    }
    return false;
  };
  const at = platItem?.atlas || {};
  const breakdownName = Array.isArray(at.parcelBreakdown)
    ? at.parcelBreakdown.find((pb) => pb && sanitizeMonitoringText(pb.buildingName))?.buildingName || ""
    : "";
  const directCandidates = [
    curatedOverride?.building_name,
    curatedOverride?.landmark_name,
    localMeta?.buildingName,
    localMeta?.landmarkName,
    at.buildingName,
    breakdownName,
    linkedWatch?.buildingName,
  ];
  for (const cand of directCandidates) {
    const cleaned = sanitizeMonitoringText(cand || "");
    if (cleaned) return cleaned;
  }
  const watchPropName = sanitizeMonitoringText(linkedWatch?.propertyName || "");
  if (watchPropName && !isSubdivisionLike(watchPropName)) {
    return watchPropName;
  }
  return "";
}

/**
 * Group matching source values together so conflict cards clearly separate agreeing sources
 * from the distinct values that actually disagree.
 */
export function groupConflictValuesByDistinct(valuesBySource = []) {
  const groups = [];
  const byKey = new Map();
  for (const item of Array.isArray(valuesBySource) ? valuesBySource : []) {
    if (!item || typeof item !== "object") continue;
    const rawVal = String(item.value ?? "").trim();
    if (!rawVal) continue;
    const normKey =
      item.numericYear !== undefined
        ? `yr:${item.numericYear}`
        : `txt:${rawVal.toUpperCase().replace(/\s+/g, " ")}`;
    let grp = byKey.get(normKey);
    if (!grp) {
      grp = {
        value: rawVal,
        sources: [],
        ...(item.numericYear !== undefined ? { numericYear: item.numericYear } : {}),
      };
      byKey.set(normKey, grp);
      groups.push(grp);
    }
    const src = String(item.source || "").trim();
    if (src && !grp.sources.includes(src)) {
      grp.sources.push(src);
    }
  }
  return groups;
}

/**
 * Detect side-by-side metadata disagreements across HCAD, Plat, Atlas Footprint,
 * `Approved_Edits`, and active Monitoring Parcel/Review records.
 */
export function detectParcelSourceConflicts({
  hcadNum = "",
  platItem = null,
  review = null,
  parcelRecord = null,
  atlasParcelMeta = null,
  curatedOverride = null,
} = {}) {
  const cleanHcad = normalizeHcad13(
    hcadNum ||
      parcelRecord?.hcad_num ||
      review?.hcad ||
      platItem?.hcad ||
      curatedOverride?.hcad_num ||
      ""
  );
  const overrideIsDemolished = isDemolishedOrVacantOverride(curatedOverride);

  const yearCandidates = [];
  const pushYear = (source, rawVal) => {
    const yr = validHistoricYearOrZero(rawVal);
    if (yr !== null) {
      yearCandidates.push({
        source,
        value: yr === 0 ? "Demolished / Vacant (0)" : String(yr),
        numericYear: yr,
      });
      return;
    }
    if (extractStandingYearOrDecade(rawVal)) {
      const decadeLabel = normalizeNonZeroYearText(rawVal);
      if (decadeLabel) {
        yearCandidates.push({ source, value: decadeLabel });
      }
    }
  };

  const ovStandingRaw =
    curatedOverride && !overrideIsDemolished
      ? validHistoricYearOrZero(curatedOverride.year_built)
      : null;
  const ovStandingYr = ovStandingRaw && ovStandingRaw > 0 ? ovStandingRaw : null;

  if (curatedOverride) {
    if (overrideIsDemolished) {
      pushYear("Approved_Edits Override", 0);
    } else if (ovStandingYr !== null) {
      pushYear("Approved_Edits Override", ovStandingYr);
    }
  }
  if (atlasParcelMeta?.oldestYearBuilt) {
    pushYear("Atlas Footprint", atlasParcelMeta.oldestYearBuilt);
  } else if (platItem?.atlas?.earliestYearBuilt) {
    pushYear("Atlas Pre-Screen", platItem.atlas.earliestYearBuilt);
  }
  if (parcelRecord?.hcad_year_built) {
    pushYear("HCAD Roll", parcelRecord.hcad_year_built);
  } else if (curatedOverride?.original_hcad_year) {
    pushYear("HCAD Roll", curatedOverride.original_hcad_year);
  }
  if (
    parcelRecord?.year_built !== undefined &&
    parcelRecord?.year_built !== null &&
    parcelRecord?.year_built !== ""
  ) {
    pushYear("Monitoring Parcel", parcelRecord.year_built);
  }
  if (isReviewYearCleared(review)) {
    pushYear("Plat Review", 0);
  } else if (
    review?.yearBuilt !== undefined &&
    review?.yearBuilt !== null &&
    review?.yearBuilt !== ""
  ) {
    pushYear("Plat Review", review.yearBuilt);
  }

  const distinctYearGroups = groupConflictValuesByDistinct(yearCandidates);

  // Subdivision / historic district sources (COH Super Neighborhood is intentionally excluded
  // because it is a broad multi-neighborhood region rather than a competing subdivision name).
  const areaCandidates = [];
  const pushArea = (source, rawVal) => {
    const s = sanitizeMonitoringText(rawVal);
    if (!isPlaceholderOrEmptyDesignation(s)) {
      areaCandidates.push({ source, value: s });
    }
  };
  if (platItem?.prevSub) pushArea("Plat Previous Subdiv", platItem.prevSub);
  if (parcelRecord?.subdivision_name) pushArea("HCAD / Historic Subdiv", parcelRecord.subdivision_name);
  if (curatedOverride?.historic_district) pushArea("Approved_Edits District", curatedOverride.historic_district);

  const distinctAreaNorms = new Set(
    areaCandidates.map((c) => c.value.toUpperCase().replace(/\s+/g, " "))
  );

  // Standing vs. Demolished / Vacant conflict: gate `unrecordedDemolition` on the actual presence
  // of an unsuppressed Public Atlas standing footprint or standing curated override so naturally
  // vacant lots (`confirmedVacant: true` with no standing Atlas building) never emit false alerts.
  const outcome = String(parcelRecord?.outcome || "").trim().toLowerCase();
  const overrideStillStanding = ovStandingYr !== null;
  const atlasFootprintYr =
    validHistoricYearOrZero(atlasParcelMeta?.oldestYearBuilt) ||
    validHistoricYearOrZero(platItem?.atlas?.earliestYearBuilt) ||
    0;
  const hasUnsuppressedAtlasStanding = Boolean(
    overrideStillStanding || (atlasFootprintYr > 0 && !overrideIsDemolished)
  );
  const reviewYr = validHistoricYearOrZero(review?.yearBuilt);
  const parcelYr = validHistoricYearOrZero(parcelRecord?.year_built);
  const reviewClearedOrDemolished = isReviewYearCleared(review) || reviewYr === 0;
  const parcelClearedOrDemolished = parcelYr === 0;
  const hasVerifiedStandingYear = Boolean(
    hasStandingYearText(review?.yearBuilt) ||
      (!reviewClearedOrDemolished &&
        (hasStandingYearText(parcelRecord?.year_built) ||
          (!parcelClearedOrDemolished && overrideStillStanding)))
  );
  const parcelMarkedDemolished =
    outcome === "lost" ||
    outcome === "lost_before_review" ||
    (Boolean(platItem?.atlas?.confirmedVacant) && !hasVerifiedStandingYear);
  const unrecordedDemolition =
    parcelMarkedDemolished &&
    hasUnsuppressedAtlasStanding &&
    (!curatedOverride || !overrideIsDemolished);

  const actionableFields = [];
  const passiveFacts = [];
  if (distinctYearGroups.length > 1) {
    const preferredYr = overrideIsDemolished
      ? yearCandidates.find((c) => c.numericYear === 0) || yearCandidates[0]
      : yearCandidates.find((c) => c.source === "Plat Review") ||
        yearCandidates.find((c) => c.source === "Monitoring Parcel") ||
        yearCandidates[0];
    actionableFields.push({
      fieldKey: "year_built",
      label: "Year Built",
      valuesBySource: yearCandidates,
      distinctValues: distinctYearGroups,
      recommendedValue: preferredYr ? preferredYr.value : "",
    });
  }

  // Subdivision-name differences (e.g. Foster Place vs. EASTWOOD on 7108 Eastwood) are passive
  // context shown in Evidence and NEVER trigger actionable conflict alerts or drawer auto-open.
  if (distinctAreaNorms.size > 1) {
    passiveFacts.push({
      fieldKey: "neighborhood_or_subdivision",
      label: "Subdivision / District Naming Note",
      valuesBySource: areaCandidates,
      distinctValues: groupConflictValuesByDistinct(areaCandidates),
      recommendedValue: areaCandidates[0]?.value || "",
    });
  }

  if (unrecordedDemolition || (parcelMarkedDemolished && overrideStillStanding)) {
    const standingVals = [
      {
        source: "Monitoring Outcome",
        value: outcome ? outcome.replace(/_/g, " ") : "Confirmed Vacant / Demolished",
      },
      {
        source: "Public Atlas Map",
        value: overrideStillStanding
          ? `Standing Override (${curatedOverride.year_built}${
              curatedOverride.geometry ? ", custom polygon" : ""
            })`
          : "Unsuppressed Footprint on Map",
      },
    ];
    actionableFields.push({
      fieldKey: "standing_status",
      label: "Standing vs. Demolished Status",
      valuesBySource: standingVals,
      distinctValues: groupConflictValuesByDistinct(standingVals),
      recommendedValue: "Suppress Demolished / Vacant Lot on Public Atlas",
    });
  }

  // Actionable Staff Designation Note vs. auto-detected Designation Summary discrepancy
  const normDesigToken = (s) =>
    sanitizeMonitoringText(s)
      .toLowerCase()
      .replace(/^city historic district\s*\((.*)\)$/i, "$1")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const desigSummaryClean = sanitizeMonitoringText(parcelRecord?.designation_summary || "");
  const desigNoteClean = sanitizeMonitoringText(parcelRecord?.designation_note || "");
  if (
    !isPlaceholderOrEmptyDesignation(desigSummaryClean) &&
    !isPlaceholderOrEmptyDesignation(desigNoteClean) &&
    normDesigToken(desigSummaryClean) !== normDesigToken(desigNoteClean)
  ) {
    const desigVals = [
      { source: "Auto-Detected Designation", value: desigSummaryClean },
      { source: "Staff Designation Note", value: desigNoteClean },
    ];
    actionableFields.push({
      fieldKey: "designation_note",
      label: "Historic Designation Note",
      valuesBySource: desigVals,
      distinctValues: groupConflictValuesByDistinct(desigVals),
      recommendedValue: desigNoteClean,
    });
  }

  const resolvedYr = resolveAuthoritativeStandingYear({
    overrideIsDemolished,
    review,
    parcelRecord,
    platItem,
  });

  const needsYearSync = Boolean(
    cleanHcad &&
      resolvedYr !== null &&
      ovStandingYr !== resolvedYr
  );

  const fieldsByKey = {};
  for (const af of actionableFields) {
    fieldsByKey[af.fieldKey] = af;
  }
  const hasActionableConflicts = actionableFields.length > 0;

  return {
    hcadNum: cleanHcad,
    canWritebackToAtlas: Boolean(cleanHcad),
    hasActionableConflicts,
    hasConflicts: hasActionableConflicts,
    needsAtlasSync: hasActionableConflicts || needsYearSync || unrecordedDemolition,
    isDemolishedWriteback: parcelMarkedDemolished || overrideIsDemolished,
    fields: actionableFields,
    actionableFields,
    passiveFacts,
    fieldsByKey,
  };
}

/**
 * Build a clean `submitAdminApprovedOverride` payload for 1-click Public Atlas writeback.
 * Automatically strips stale `geometry_geojson` and `[GEOMETRY_GEOJSON:...]` tags when
 * suppressing a `Lost` / `Vacant Lot` parcel so ghost polygons never survive on the map.
 */
export function buildApprovedOverrideWritebackPayload({
  hcadNum = "",
  overrideKey = "",
  primaryAddress = "",
  buildingName = "",
  chosenYearBuilt = "",
  hcadYearBuilt = "",
  historicDistrict = "",
  contributing = "",
  architect = "",
  bldStyle = "",
  isDemolishedVacant = false,
  sourceType = "Preservation Houston Archival Review",
  sourceCitation = "",
  sourceUrl = "",
  existingOverride = null,
} = {}) {
  const cleanBaseHcad = normalizeHcad13(hcadNum || String(overrideKey).split("#")[0]);
  const targetKey =
    overrideKey && String(overrideKey).includes("#")
      ? sanitizeMonitoringText(overrideKey)
      : cleanBaseHcad;
  if (!targetKey) {
    throw new Error("A valid 13-digit HCAD account is required to update Approved_Edits.");
  }

  const parsedYr = validHistoricYearOrZero(chosenYearBuilt);
  const suppressVacant = Boolean(isDemolishedVacant || parsedYr === 0);

  if (!suppressVacant && (!parsedYr || parsedYr < MONITORING_SCHEMA_CONTRACT.minStandingYear)) {
    throw new Error(
      `Enter a verified construction year (${MONITORING_SCHEMA_CONTRACT.minStandingYear}-${MONITORING_SCHEMA_CONTRACT.maxStandingYear}) or select Demolished / Vacant Lot before publishing to the Public Atlas.`
    );
  }

  let cleanCitation = sanitizeMonitoringText(
    sourceCitation || existingOverride?.source_citation || "Verified during Preservation Monitoring review."
  );
  if (suppressVacant) {
    cleanCitation = stripEmbeddedGeometryTag(cleanCitation);
  }

  const payload = {
    hcad_num: targetKey,
    address: sanitizeMonitoringText(primaryAddress || existingOverride?.address || "").toUpperCase(),
    building_name: sanitizeMonitoringText(buildingName || existingOverride?.building_name || ""),
    historic_district: sanitizeMonitoringText(
      historicDistrict || existingOverride?.historic_district || ""
    ),
    contributing: suppressVacant
      ? "Non-Contributing"
      : sanitizeMonitoringText(contributing || existingOverride?.contributing || ""),
    hcad_year_built: validHistoricYearOrZero(hcadYearBuilt ?? existingOverride?.original_hcad_year) || 0,
    suggested_year_built: suppressVacant ? 0 : parsedYr,
    suppress_only: suppressVacant,
    bld_style: sanitizeMonitoringText(bldStyle || existingOverride?.bld_style || ""),
    architect: sanitizeMonitoringText(architect || existingOverride?.architect || ""),
    footprint_issue: suppressVacant ? "Building demolished - lot currently vacant" : "",
    footprint_notes: suppressVacant
      ? "Confirmed demolished or vacant during Preservation Monitoring review."
      : "",
    geometry_geojson: suppressVacant
      ? ""
      : existingOverride?.geometry
      ? JSON.stringify(existingOverride.geometry)
      : "",
    source_type: sanitizeMonitoringText(sourceType),
    source_citation: cleanCitation,
    source_url: sanitizeMonitoringText(sourceUrl || existingOverride?.source_url || ""),
  };

  return payload;
}

/**
 * Map a `buildApprovedOverrideWritebackPayload` wire payload into the client-side
 * `curated_overrides.json` cache schema read by `sourceConflictResolver.js` and
 * `yearBuiltStateHelpers.js` whenever a webhook response omits `res.override`.
 */
export function buildCuratedOverrideCacheEntry(wbPayload, overrideKey = "") {
  if (!wbPayload || typeof wbPayload !== "object") return null;
  const suppress = Boolean(wbPayload.suppress_only);
  const hcadNum = sanitizeMonitoringText(wbPayload.hcad_num || overrideKey || "");
  let geometry = null;
  if (!suppress && wbPayload.geometry_geojson) {
    if (typeof wbPayload.geometry_geojson === "string") {
      try {
        geometry = JSON.parse(wbPayload.geometry_geojson);
      } catch (_e) {
        geometry = null;
      }
    } else if (typeof wbPayload.geometry_geojson === "object") {
      geometry = wbPayload.geometry_geojson;
    }
  }
  return {
    hcad_num: hcadNum,
    address: sanitizeMonitoringText(wbPayload.address || ""),
    building_name: sanitizeMonitoringText(wbPayload.building_name || ""),
    historic_district: sanitizeMonitoringText(wbPayload.historic_district || ""),
    contributing: sanitizeMonitoringText(wbPayload.contributing || ""),
    original_hcad_year: validHistoricYearOrZero(wbPayload.hcad_year_built) || 0,
    year_built: suppress ? 0 : validHistoricYearOrZero(wbPayload.suggested_year_built) ?? 0,
    suppress_only: suppress,
    is_demolished: suppress,
    bld_style: sanitizeMonitoringText(wbPayload.bld_style || ""),
    architect: sanitizeMonitoringText(wbPayload.architect || ""),
    footprint_issue: sanitizeMonitoringText(wbPayload.footprint_issue || ""),
    footprint_notes: sanitizeMonitoringText(wbPayload.footprint_notes || ""),
    source_type: sanitizeMonitoringText(wbPayload.source_type || ""),
    source_citation: sanitizeMonitoringText(wbPayload.source_citation || ""),
    source_url: sanitizeMonitoringText(wbPayload.source_url || ""),
    ...(geometry ? { geometry } : {}),
  };
}
