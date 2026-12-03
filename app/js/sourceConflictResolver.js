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
  normalizeHcad13,
  sanitizeMonitoringText,
  stripEmbeddedGeometryTag,
} from "./parcelMonitoringModel.js?v=20261203a";

function validHistoricYearOrZero(val) {
  if (val === null || val === undefined || val === "") return null;
  const s = String(val).trim();
  if (s === "0" || /^(?:vacant|demolished)/i.test(s)) return 0;
  const m = s.match(/^(\d{4})/);
  if (!m) return null;
  const yr = Number(m[1]);
  return yr >= MONITORING_SCHEMA_CONTRACT.minStandingYear &&
    yr <= MONITORING_SCHEMA_CONTRACT.maxStandingYear
    ? yr
    : null;
}

/**
 * Return true when a curated override represents a confirmed demolished or vacant lot
 * (including raw Approved_Edits rows exported with year_built = "0" plus demolition markers,
 * without treating unknown-year standing campus buildings as demolished).
 */
export function isDemolishedOrVacantOverride(ov) {
  if (!ov || typeof ov !== "object") return false;
  if (ov.suppress_only === true || ov.is_demolished === true) return true;
  if (String(ov.demolished_date || "").trim()) return true;
  const yrRaw = String(ov.year_built ?? "").trim();
  if (yrRaw !== "0") return false;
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
    }
  };

  if (curatedOverride) {
    if (overrideIsDemolished) {
      pushYear("Approved_Edits Override", 0);
    } else {
      const ovStandingYr = validHistoricYearOrZero(curatedOverride.year_built);
      if (ovStandingYr !== null && ovStandingYr >= MONITORING_SCHEMA_CONTRACT.minStandingYear) {
        pushYear("Approved_Edits Override", ovStandingYr);
      }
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
  if (parcelRecord?.year_built) {
    pushYear("Monitoring Parcel", parcelRecord.year_built);
  }
  if (review?.yearBuilt) {
    pushYear("Plat Review", review.yearBuilt);
  }

  const distinctYearVals = Array.from(new Set(yearCandidates.map((c) => c.value)));

  // Subdivision / historic district sources (COH Super Neighborhood is intentionally excluded
  // because it is a broad multi-neighborhood region rather than a competing subdivision name).
  const areaCandidates = [];
  const pushArea = (source, rawVal) => {
    const s = sanitizeMonitoringText(rawVal);
    if (s && s.toLowerCase() !== "none" && s.toLowerCase() !== "not checked yet") {
      areaCandidates.push({ source, value: s });
    }
  };
  if (platItem?.prevSub) pushArea("Plat Previous Subdiv", platItem.prevSub);
  if (parcelRecord?.subdivision_name) pushArea("HCAD / Historic Subdiv", parcelRecord.subdivision_name);
  if (curatedOverride?.historic_district) pushArea("Approved_Edits District", curatedOverride.historic_district);

  const distinctAreaNorms = new Set(
    areaCandidates.map((c) => c.value.toUpperCase().replace(/\s+/g, " "))
  );

  // Standing vs. Demolished / Vacant conflict
  const outcome = String(parcelRecord?.outcome || "").trim().toLowerCase();
  const parcelMarkedDemolished =
    outcome === "lost" ||
    outcome === "lost_before_review" ||
    Boolean(platItem?.atlas?.confirmedVacant);
  const overrideStillStanding = Boolean(
    curatedOverride &&
      !overrideIsDemolished &&
      Number(curatedOverride.year_built) >= MONITORING_SCHEMA_CONTRACT.minStandingYear
  );
  const unrecordedDemolition =
    parcelMarkedDemolished && (!curatedOverride || !overrideIsDemolished);

  const fields = [];
  if (distinctYearVals.length > 1) {
    const preferredYr = overrideIsDemolished
      ? yearCandidates.find((c) => c.numericYear === 0) || yearCandidates[0]
      : yearCandidates.find((c) => c.source === "Plat Review" || c.source === "Monitoring Parcel") ||
        yearCandidates[0];
    fields.push({
      fieldKey: "year_built",
      label: "Year Built",
      valuesBySource: yearCandidates,
      distinctValues: groupConflictValuesByDistinct(yearCandidates),
      recommendedValue: preferredYr ? preferredYr.value : "",
    });
  }

  if (distinctAreaNorms.size > 1) {
    fields.push({
      fieldKey: "neighborhood_or_subdivision",
      label: "Subdivision / District",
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
    fields.push({
      fieldKey: "standing_status",
      label: "Standing vs. Demolished Status",
      valuesBySource: standingVals,
      distinctValues: groupConflictValuesByDistinct(standingVals),
      recommendedValue: "Suppress Demolished / Vacant Lot on Public Atlas",
    });
  }

  const resolvedYr = overrideIsDemolished
    ? 0
    : validHistoricYearOrZero(review?.yearBuilt) ??
      validHistoricYearOrZero(parcelRecord?.year_built) ??
      validHistoricYearOrZero(platItem?.atlas?.earliestYearBuilt);

  const needsYearSync = Boolean(
    cleanHcad &&
      !overrideIsDemolished &&
      resolvedYr &&
      resolvedYr >= MONITORING_SCHEMA_CONTRACT.minStandingYear &&
      (!curatedOverride || Number(curatedOverride.year_built) !== resolvedYr)
  );

  return {
    hcadNum: cleanHcad,
    canWritebackToAtlas: Boolean(cleanHcad),
    hasConflicts: fields.length > 0,
    needsAtlasSync: fields.length > 0 || needsYearSync || unrecordedDemolition,
    isDemolishedWriteback: parcelMarkedDemolished || overrideIsDemolished,
    fields,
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
