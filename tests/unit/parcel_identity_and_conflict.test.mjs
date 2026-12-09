import test from "node:test";
import assert from "node:assert/strict";

import {
  buildCampusParcelIndex,
  isCampusParcelId,
  isUnparceledParcelId,
  mergeParcelAndDecisionConcurrent,
  normalizeParcelRecord,
  parseRelatedHcads,
  parseStandingYear,
  resolveCanonicalParcelId,
} from "../../app/js/parcelMonitoringModel.js";
import { resolveEffectiveParcelYearLabel } from "../../app/js/yearBuiltStateHelpers.js";
import {
  asPlainObject,
  classifyWatchlistAgendaParcelRelation,
  cloudParcelHasSiblingHcadsOutsideWatch,
  doesCloudParcelCoverSiteHcads,
  doesHcadSetCover,
  hasCarriedField,
  hasExactHcadSetMatch,
  hasHcadsOutsideSet,
  hasHumanEditedField,
  hasOverlappingHcads,
  hasUncoveredSiblingHcads,
  isExplicitCampusIdentity,
  isIsoTimestampStrictlyNewer,
  isPlainObject,
  isSameWatchlistParcelIdentity,
  mutateReviewFieldTag,
  normalizeReviewFieldTags,
  pruneStaleCarriedFromCycle,
  resolveAgendaEffectiveHcads,
  resolveAgendaSiteDemoExtraHcads,
  resolveCloudSyncHcadFields,
  resolveParcelIdForHcadEdit,
  resolvePersistedParcelId,
  resolveScopedWatchlistMemberHcads,
  resolveWatchlistMemberHcads,
  resolveWatchPropParcelId,
  selectEffectiveExplicitParcelId,
  unwrapCuratedOverridesMap,
} from "../../app/js/parcelIdentityPolicy.js";
import {
  buildApprovedOverrideWritebackPayload,
  buildCuratedOverrideCacheEntry,
  detectParcelSourceConflicts,
} from "../../app/js/sourceConflictResolver.js";
import {
  formatWatchlistHcadFetchToast,
  renderSourceConflictWritebackCardHtml,
  resolveEffectiveParcelAssessment,
} from "../../app/js/monitoringWorkbenchUi.js";

test("normalizeParcelRecord and mergeParcelAndDecisionConcurrent preserve tri-state year_built=0 and two-state hcad_year_built", () => {
  const standing = normalizeParcelRecord({ parcel_id: "0332280550022", hcad_num: "0332280550022", year_built: 1949 });
  assert.equal(normalizeParcelRecord({ parcel_id: "0332280550022", year_built: 0, hcad_year_built: 0 }).year_built, 0);
  assert.equal(normalizeParcelRecord({ parcel_id: "0332280550022", year_built: " 0 ", hcad_year_built: "0" }).hcad_year_built, "");
  assert.equal(normalizeParcelRecord({ parcel_id: "0332280550022", year_built: false }).year_built, "");

  const cleared = mergeParcelAndDecisionConcurrent({ existingParcel: standing, patch: { parcel_id: "0332280550022", year_built: 0 }, actorRole: "staff" });
  assert.equal(cleared.parcel.year_built, 0);
  const restored = mergeParcelAndDecisionConcurrent({ existingParcel: cleared.parcel, patch: { parcel_id: "0332280550022", year_built: 1925 }, actorRole: "staff" });
  assert.equal(restored.parcel.year_built, 1925);
  const unset = mergeParcelAndDecisionConcurrent({ existingParcel: cleared.parcel, patch: { parcel_id: "0332280550022", year_built: "" }, actorRole: "staff" });
  assert.equal(unset.parcel.year_built, "");
});

test("parseStandingYear enforces exact standing year bounds and float truncation parity", () => {
  assert.equal(parseStandingYear(1835), 0);
  assert.equal(parseStandingYear(1836), 1836);
  assert.equal(parseStandingYear(" 1925 "), 1925);
  assert.equal(parseStandingYear(1949.5), 1949);
  assert.equal(parseStandingYear(2035.5), 2035);
  assert.equal(parseStandingYear(2036), 0);
  assert.equal(parseStandingYear(0), 0);
  assert.equal(parseStandingYear(false), 0);
});

test("resolveEffectiveParcelAssessment preserves cleared year_built=0 and ignores single-lot cloud rows on multi-HCAD sites", () => {
  const clearedCloud = normalizeParcelRecord({ parcel_id: "0332280550022", hcad_num: "0332280550022", related_hcads: "0332280550022", year_built: 0 });
  const singleAssess = resolveEffectiveParcelAssessment({
    platItem: { app: "2026-1522", hcad: "0332280550022", name: "Sample", atlas: { earliestYearBuilt: 1949 } },
    review: { yearBuilt: "1949" },
    parcelsById: new Map([["0332280550022", clearedCloud]]),
  });
  assert.equal(singleAssess.parcel.year_built, 0);

  // Single-lot cloud year_built=0 must NOT override standing 1925 on a multi-HCAD Agenda plat
  const multiAssess = resolveEffectiveParcelAssessment({
    platItem: { app: "2026-1523", hcad: "0332280550022, 0999999000099", name: "Multi Lot", atlas: { earliestYearBuilt: 1925 } },
    review: {},
    parcelsById: new Map([["0332280550022", clearedCloud]]),
  });
  assert.equal(multiAssess.parcel.year_built, 1925);

  const unsyncedCleared = resolveEffectiveParcelAssessment({
    platItem: { app: "2026-9901", hcad: "0445560000001", name: "Unsynced", atlas: { earliestYearBuilt: 1949 } },
    review: { yearBuilt: "", humanEditedFields: ["yearBuilt"] },
  });
  assert.equal(unsyncedCleared.parcel.year_built, 0);

  const watchCleared = resolveEffectiveParcelAssessment({
    watchProp: { id: "wl-c", parcelId: "0445560000003", hcadAccount: "0445560000003", yearBuilt: "", yearClearedByHuman: true },
  });
  assert.equal(watchCleared.parcel.year_built, 0);
});

test("resolveEffectiveParcelAssessment handles circa labels, whitespace skips, decades, and rawCloudParcel exposure", () => {
  assert.equal(
    resolveEffectiveParcelAssessment({ platItem: { app: "2026-9903", hcad: "0445560000004", atlas: { earliestYearBuilt: 1949 } }, review: { yearBuilt: "c. 1925" } }).parcel.year_built,
    1925
  );
  assert.equal(
    resolveEffectiveParcelAssessment({ platItem: { app: "2026-9904", hcad: "0445560000005" }, review: { yearBuilt: "   " }, watchProp: { parcelId: "0445560000005", hcadAccount: "0445560000005", yearBuilt: "1922" } }).parcel.year_built,
    1922
  );
  assert.equal(
    resolveEffectiveParcelAssessment({ platItem: { app: "2026-9905", hcad: "0445560000006", atlas: { earliestYearBuilt: 1949 } }, review: { yearBuilt: "1920s" } }).parcel.year_built,
    ""
  );

  const rawCloud = normalizeParcelRecord({ parcel_id: "0999999000001", hcad_num: "0999999000001", year_built: "" });
  const withCloud = resolveEffectiveParcelAssessment({
    watchProp: { parcelId: "0999999000001", hcadAccount: "0999999000001", yearBuilt: 1925 },
    parcelsById: new Map([["0999999000001", rawCloud]]),
  });
  assert.equal(withCloud.rawCloudParcel, rawCloud);
  assert.equal(withCloud.rawCloudParcel.year_built, "");
  assert.equal(withCloud.parcel.year_built, 1925);
});

test("detectParcelSourceConflicts surfaces cleared years, circa labels, and Plat Review priority", () => {
  const clearedConflict = detectParcelSourceConflicts({
    parcelRecord: { hcad_num: "0332280550022", hcad_year_built: 1949, year_built: 0 },
  });
  assert.ok(
    clearedConflict.fields.find((f) => f.fieldKey === "year_built")?.valuesBySource.some((v) => v.value === "Demolished / Vacant (0)")
  );

  const reviewWins = detectParcelSourceConflicts({
    hcadNum: "0999999000001",
    parcelRecord: { year_built: 1949 },
    review: { yearBuilt: "c. 1925" },
  });
  assert.equal(reviewWins.fields.find((f) => f.fieldKey === "year_built")?.recommendedValue, "1925");

  const humanCleared = detectParcelSourceConflicts({
    hcadNum: "0332280550022",
    parcelRecord: { hcad_num: "0332280550022", year_built: 1949 },
    review: { yearBuilt: "", humanEditedFields: ["yearBuilt"] },
  });
  assert.equal(humanCleared.fields.find((f) => f.fieldKey === "year_built")?.recommendedValue, "Demolished / Vacant (0)");
});

test("detectParcelSourceConflicts blocks authoritative cleared and decade fallthrough while letting Unknown fall through", () => {
  const humanClearedNoAtlas = detectParcelSourceConflicts({
    hcadNum: "0332280550022",
    platItem: { atlas: { earliestYearBuilt: 1949 } },
    atlasParcelMeta: { oldestYearBuilt: "Demolished" },
    parcelRecord: { year_built: 0 },
    review: { yearBuilt: "", humanEditedFields: ["yearBuilt"] },
  });
  assert.equal(humanClearedNoAtlas.needsAtlasSync, false);

  const decadeReviewNoAtlas = detectParcelSourceConflicts({
    hcadNum: "0332280550022",
    platItem: { atlas: { earliestYearBuilt: 1949 } },
    atlasParcelMeta: { oldestYearBuilt: "1920s" },
    parcelRecord: { year_built: "" },
    review: { yearBuilt: "1920s" },
  });
  assert.equal(decadeReviewNoAtlas.needsAtlasSync, false);

  const decadeParcelNoAtlas = detectParcelSourceConflicts({
    hcadNum: "0332280550022",
    platItem: { atlas: { earliestYearBuilt: 1949 } },
    atlasParcelMeta: { oldestYearBuilt: "1920s" },
    parcelRecord: { year_built: "1920s" },
    review: { yearBuilt: "" },
  });
  assert.equal(decadeParcelNoAtlas.needsAtlasSync, false);

  const unknownFallsThrough = detectParcelSourceConflicts({
    hcadNum: "0332280550022",
    platItem: { atlas: { earliestYearBuilt: 0 } },
    parcelRecord: { year_built: 1928 },
    review: { yearBuilt: "Unknown" },
  });
  assert.equal(unknownFallsThrough.needsAtlasSync, true);
});

test("detectParcelSourceConflicts evaluates confirmedVacant against verified years, cleared flags, and placeholders", () => {
  assert.equal(
    detectParcelSourceConflicts({ hcadNum: "0999999000001", platItem: { atlas: { confirmedVacant: true } }, parcelRecord: { year_built: 1926 } }).isDemolishedWriteback,
    false
  );
  assert.equal(
    detectParcelSourceConflicts({ hcadNum: "0999999000001", platItem: { atlas: { confirmedVacant: true } }, review: { yearBuilt: "", humanEditedFields: ["yearBuilt"] }, parcelRecord: { year_built: 1949 }, curatedOverride: { year_built: 1949 } }).isDemolishedWriteback,
    true
  );
  assert.equal(
    detectParcelSourceConflicts({ hcadNum: "0999999000001", platItem: { atlas: { confirmedVacant: true } }, parcelRecord: { year_built: 0 }, curatedOverride: { year_built: 1949 } }).isDemolishedWriteback,
    true
  );
  for (const placeholder of ["Demolished", "Vacant", "Unknown"]) {
    assert.equal(
      detectParcelSourceConflicts({ hcadNum: "0999999000001", platItem: { atlas: { confirmedVacant: true } }, review: { yearBuilt: placeholder }, parcelRecord: { year_built: "" } }).isDemolishedWriteback,
      true,
      `expected isDemolishedWriteback=true for placeholder=${JSON.stringify(placeholder)}`
    );
  }
  assert.equal(detectParcelSourceConflicts({ hcadNum: "0332280550022", review: { yearBuilt: "1925" }, curatedOverride: { year_built: "c. 1925" } }).needsAtlasSync, false);
  assert.equal(detectParcelSourceConflicts({ hcadNum: "0332280550022", parcelRecord: { year_built: "1920s" }, review: { yearBuilt: "1920S" } }).hasConflicts, false);
});

test("chaining resolveEffectiveParcelAssessment -> resolveEffectiveParcelYearLabel -> detectParcelSourceConflicts preserves confirmedVacant writeback", () => {
  const plat = { app: "2026-9599", hcad: "0999999000001", superN: "GREATER EASTWOOD", atlas: { confirmedVacant: true, earliestYearBuilt: 1949, superNeighborhoodMatch: "GREATER EASTWOOD" } };
  const assess = resolveEffectiveParcelAssessment({
    platItem: plat,
    review: {},
    areasById: new Map([["area:priority:eastwood", { area_id: "area:priority:eastwood", name: "Greater Eastwood", priority_status: "priority", age_rule_cutoff_year: 1976 }]]),
  });
  assert.equal(assess.parcel.year_built, "");
  assert.notEqual(assess.attentionLevel, "watch");
  const conflict = detectParcelSourceConflicts({
    hcadNum: "0999999000001",
    platItem: plat,
    review: {},
    parcelRecord: { ...assess.parcel, year_built: resolveEffectiveParcelYearLabel({ rawCloudParcelYear: "", watchProp: null }) },
  });
  assert.equal(conflict.isDemolishedWriteback, true);
  assert.equal(conflict.needsAtlasSync, true);
});

test("buildApprovedOverrideWritebackPayload and buildCuratedOverrideCacheEntry preserve metadata and strip vacant geometry", () => {
  assert.equal(buildApprovedOverrideWritebackPayload({ hcadNum: "0332280550022", primaryAddress: "100 ST", chosenYearBuilt: "c. 1925" }).suggested_year_built, 1925);
  assert.throws(() => buildApprovedOverrideWritebackPayload({ hcadNum: "0332280550022", primaryAddress: "100 ST", chosenYearBuilt: "1920s" }), /verified construction year/i);

  const standingPayload = buildApprovedOverrideWritebackPayload({
    hcadNum: "0999999000001",
    primaryAddress: "7108 Sample Smoke St",
    buildingName: "Sample Historic House",
    chosenYearBuilt: "1925",
    hcadYearBuilt: 1949,
    historicDistrict: "Heights East",
    architect: "J. Doe",
    existingOverride: { geometry: { type: "Polygon", coordinates: [[[-95.4, 29.7], [-95.39, 29.7], [-95.39, 29.71], [-95.4, 29.7]]] } },
  });
  const standingEntry = buildCuratedOverrideCacheEntry(standingPayload, "0999999000001");
  assert.equal(standingEntry.year_built, 1925);
  assert.equal(standingEntry.geometry?.type, "Polygon");

  const vacantEntry = buildCuratedOverrideCacheEntry(
    buildApprovedOverrideWritebackPayload({ hcadNum: "0999999000001", isDemolishedVacant: true, sourceCitation: "Demolished" }),
    "0999999000001"
  );
  assert.equal(vacantEntry.suppress_only, true);
  assert.equal(vacantEntry.year_built, 0);
  assert.equal("geometry" in vacantEntry, false);
});

test("parseRelatedHcads splits delimited strings inside nested arrays in 1:1 parity with Python", () => {
  assert.deepEqual(parseRelatedHcads(["", "0999999000002, 0999999000099", "0999999000099; 0999999000003"]), ["0999999000002", "0999999000099", "0999999000003"]);
  assert.deepEqual(parseRelatedHcads("011 111 111 1111"), ["0111111111111"]);
  assert.deepEqual(parseRelatedHcads("0111111111111#1 0222222222222#2"), ["0111111111111", "0222222222222"]);
  assert.deepEqual(parseRelatedHcads([["0111111111111, 0222222222222"], ["033 333 333 3333; 0444444444444"]]), ["0111111111111", "0222222222222", "0333333333333", "0444444444444"]);
});

test("parcel identity helpers guard HCAD replacements and campus lookups", async (t) => {
  await t.test("resolveParcelIdForHcadEdit preserves campuses or retained HCADs and clears replaced IDs", () => {
    assert.equal(resolveParcelIdForHcadEdit("campus:oakdale", ["0999999000001"]), "CAMPUS:OAKDALE");
    assert.equal(resolveParcelIdForHcadEdit("CAMPUS:OLD", ["0555555000005"], { preserveCampus: false }), "");
    assert.equal(resolveParcelIdForHcadEdit("0999999000001", "0999999000099, 0999999000001"), "0999999000001");
    assert.equal(resolveParcelIdForHcadEdit("0111111111111", ["0999999000002"]), "");
    assert.equal(resolveParcelIdForHcadEdit("UNPARCELED:ADDR_1200_MAIN_ST", []), "UNPARCELED:ADDR_1200_MAIN_ST");
    assert.equal(resolveParcelIdForHcadEdit("0111111111111", ["TBD"]), "");
  });

  await t.test("resolveAgendaEffectiveHcads prefers explicit review HCAD edits over static plat HCADs", () => {
    assert.deepEqual(resolveAgendaEffectiveHcads({ hcad: "0111111111111" }, { hcad: "0999999000088" }), ["0999999000088"]);
    assert.deepEqual(resolveAgendaEffectiveHcads({ hcad: "0111111111111" }, {}), ["0111111111111"]);
  });

  await t.test("resolveCanonicalParcelId prioritizes explicit parcel IDs except indexed CAMPUS members", () => {
    const campusIdx = buildCampusParcelIndex([
      normalizeParcelRecord({ parcel_id: "0111111111111", hcad_num: "0111111111111" }),
      normalizeParcelRecord({ parcel_id: "CAMPUS:OAKDALE", hcad_num: "0999999000002", related_hcads: "0999999000002; 0999999000099" }),
    ]);
    assert.equal(resolveCanonicalParcelId({ parcelId: "0999999000088", hcadIds: ["0111111111111", "0999999000088"] }, campusIdx), "0999999000088");
    assert.equal(resolveCanonicalParcelId({ parcelId: "0999999000088", hcadIds: ["0999999000002", "0999999000088"] }, campusIdx), "CAMPUS:OAKDALE");
  });

  await t.test("resolveWatchPropParcelId promotes HCADs, honors campusGroupId, and gates UNPARCELED fallback", () => {
    const campusIdx = buildCampusParcelIndex([
      normalizeParcelRecord({ parcel_id: "CAMPUS:OAKDALE", hcad_num: "0999999000002", related_hcads: "0999999000002; 0999999000099" }),
    ]);
    assert.equal(resolveWatchPropParcelId({ parcelId: "UNPARCELED:APP_2026_1000", hcadAccount: "0999999000088" }, campusIdx), "0999999000088");
    assert.equal(resolveWatchPropParcelId({ campusGroupId: "oakdale", hcadAccount: "" }, campusIdx), "CAMPUS:OAKDALE");
    assert.equal(resolveWatchPropParcelId({ address: "100 Main St" }), "");
    assert.match(resolveWatchPropParcelId({ address: "100 Main St" }, null, { allowUnparceledFallback: true }), /^UNPARCELED:/);
  });
});

test("resolveEffectiveParcelAssessment isolates distinct Watchlist dossiers and replaced review HCADs", () => {
  const campusIdx = buildCampusParcelIndex([
    normalizeParcelRecord({ parcel_id: "CAMPUS:OAKDALE", hcad_num: "0999999000002", related_hcads: "0999999000002; 0999999000099" }),
  ]);
  const cloudA = normalizeParcelRecord({ parcel_id: "0111111111111", hcad_num: "0111111111111", year_built: 1928 });
  const cloudB = normalizeParcelRecord({ parcel_id: "0999999000088", hcad_num: "0999999000088", year_built: 1962 });

  const distinct = resolveEffectiveParcelAssessment({
    platItem: { app: "2026-1001", hcad: "0111111111111" },
    review: { parcelId: "0111111111111", hcad: "0111111111111" },
    watchProp: { id: "wl-b", parcelId: "0999999000088", hcadAccount: "0999999000088", yearBuilt: "1962" },
    parcelsById: new Map([["0111111111111", cloudA], ["0999999000088", cloudB]]),
    campusIndex: campusIdx,
  });
  assert.equal(distinct.compatibleWatchProp, null);
  assert.equal(distinct.parcel.year_built, 1928);

  const replacedHcad = resolveEffectiveParcelAssessment({
    platItem: { app: "2026-1006", hcad: "0111111111111" },
    review: { parcelId: "0111111111111", hcad: "0999999000088" },
    parcelsById: new Map([["0111111111111", cloudA], ["0999999000088", cloudB]]),
    campusIndex: campusIdx,
  });
  assert.equal(replacedHcad.parcelId, "0999999000088");
  assert.equal(replacedHcad.parcel.year_built, 1962);

  const campusWatch = { id: "wl-oakdale", parcelId: "CAMPUS:OAKDALE", hcadAccount: "0999999000002, 0999999000099" };
  const matchedCampus = resolveEffectiveParcelAssessment({
    platItem: { app: "2026-1003", hcad: "0999999000002" },
    watchProp: campusWatch,
    campusIndex: campusIdx,
  });
  assert.equal(matchedCampus.parcelId, "CAMPUS:OAKDALE");
  assert.equal(matchedCampus.compatibleWatchProp, campusWatch);
});

test("classifyWatchlistAgendaParcelRelation handles pre_hcad_same_app, detached, and disjoint parcels", () => {
  assert.equal(isCampusParcelId("campus:oakdale"), true);
  assert.equal(isUnparceledParcelId("unparceled:app_1"), true);
  assert.equal(classifyWatchlistAgendaParcelRelation({ watchParcelId: "0999999000088", agendaOwnParcelId: "0999999000088" }).isDistinct, false);
  assert.equal(classifyWatchlistAgendaParcelRelation({ watchParcelId: "UNPARCELED:ADDR_1", prevParcelId: "0111111111111", agendaOwnParcelId: "0111111111111", detachedSingleHcad: true }).isDistinct, true);

  assert.deepEqual(
    classifyWatchlistAgendaParcelRelation({
      watchProp: { parcelId: "UNPARCELED:APP_2026_9501", appNo: "2026-9501", hcadAccount: "", parcelDetachedByHuman: false },
      agendaOwnParcelId: "0111111111111",
      agendaHcads: ["0111111111111"],
      agendaAppNo: "2026-9501",
    }),
    { relation: "pre_hcad_same_app", isCompatible: true, allowTierSync: true, allowMetadataAndYearSync: false, allowAgendaToWatchYearSync: true, isDistinct: true }
  );
  // Directional Agenda->Watchlist year sync allows single-HCAD unparceled Agenda sync while
  // blocking zero-HCAD Agenda filings from overwriting multi-HCAD or multi-member CAMPUS:* dossiers
  assert.equal(
    classifyWatchlistAgendaParcelRelation({
      watchProp: { parcelId: "0111111111111", hcadAccount: "0111111111111" },
      agendaOwnParcelId: "UNPARCELED:APP_2026_9502",
      agendaHcads: [],
    }).allowAgendaToWatchYearSync,
    true
  );
  assert.equal(
    classifyWatchlistAgendaParcelRelation({
      watchProp: { parcelId: "0111111111111", hcadAccount: "0111111111111, 0222222222222" },
      agendaOwnParcelId: "UNPARCELED:APP_2026_9502",
      agendaHcads: [],
    }).allowAgendaToWatchYearSync,
    false
  );
  assert.equal(
    classifyWatchlistAgendaParcelRelation({
      watchProp: { parcelId: "CAMPUS:ST_LUKE", hcadAccount: "0111111111111, 0222222222222" },
      agendaOwnParcelId: "CAMPUS:ST_LUKE",
      agendaHcads: [],
    }).allowAgendaToWatchYearSync,
    false
  );
  assert.equal(
    classifyWatchlistAgendaParcelRelation({
      watchProp: { parcelId: "UNPARCELED:APP_2026_9501", appNo: "2026-9501", hcadAccount: "", parcelDetachedByHuman: true },
      agendaOwnParcelId: "0111111111111",
      agendaAppNo: "2026-9501",
    }).isCompatible,
    false
  );
  assert.equal(
    classifyWatchlistAgendaParcelRelation({
      watchProp: { parcelId: "0999999000088", hcadAccount: "0999999000088" },
      agendaOwnParcelId: "0444444444444",
      agendaHcads: ["0333333333333", "0444444444444"],
    }).allowTierSync,
    false
  );
});

test("classifyWatchlistAgendaParcelRelation enforces HCAD-order symmetry across assemblages, reassignments, and campuses", async (t) => {
  const expectedAssemblage = { relation: "shared_hcad_assemblage", isCompatible: false, allowTierSync: true, allowMetadataAndYearSync: false, allowAgendaToWatchYearSync: false, isDistinct: true };
  const expectedCampus = { relation: "campus_contains_agenda", isCompatible: true, allowTierSync: true, allowMetadataAndYearSync: false, allowAgendaToWatchYearSync: false, isDistinct: true };
  const campusIdx = buildCampusParcelIndex([
    normalizeParcelRecord({ parcel_id: "CAMPUS:ST_LUKE", hcad_num: "0111111111111", related_hcads: "0111111111111; 0222222222222" }),
    normalizeParcelRecord({ parcel_id: "CAMPUS:OAKDALE", hcad_num: "0999999000002", related_hcads: "0999999000002" }),
  ]);

  await t.test("non-campus assemblage overlaps and reversed exact sets are order-symmetric", () => {
    assert.deepEqual(classifyWatchlistAgendaParcelRelation({ watchProp: { parcelId: "0111111111111", hcadAccount: "0111111111111" }, agendaOwnParcelId: "0111111111111", agendaHcads: ["0111111111111", "0222222222222"] }), expectedAssemblage);
    assert.deepEqual(classifyWatchlistAgendaParcelRelation({ watchProp: { parcelId: "0111111111111", hcadAccount: "0111111111111" }, agendaOwnParcelId: "0222222222222", agendaHcads: ["0222222222222", "0111111111111"] }), expectedAssemblage);
    assert.deepEqual(classifyWatchlistAgendaParcelRelation({ watchProp: { parcelId: "0111111111111", hcadAccount: "0111111111111, 0222222222222" }, agendaOwnParcelId: "0111111111111", agendaHcads: ["0111111111111"] }), expectedAssemblage);

    const separateLotIndex = buildCampusParcelIndex([
      normalizeParcelRecord({ parcel_id: "0111111111111", hcad_num: "0111111111111" }),
      normalizeParcelRecord({ parcel_id: "0222222222222", hcad_num: "0222222222222" }),
    ]);
    for (const [label, idx] of [["null", null], ["separateLotIndex", separateLotIndex]]) {
      const revMatch = classifyWatchlistAgendaParcelRelation({
        watchProp: { parcelId: "0222222222222", hcadAccount: "0222222222222, 0111111111111", appNo: "2026-500" },
        agendaOwnParcelId: "0111111111111",
        agendaHcads: ["0111111111111", "0222222222222"],
        agendaAppNo: "2026-500",
        campusIndex: idx,
      });
      assert.deepEqual(
        revMatch,
        { relation: "same_parcel", isCompatible: true, allowTierSync: true, allowMetadataAndYearSync: true, allowAgendaToWatchYearSync: true, isDistinct: false },
        `reversed set match failed for campusIndex=${label}`
      );
    }
  });

  await t.test("single-lot reassignments against multi-HCAD plats classify symmetrically", () => {
    assert.deepEqual(classifyWatchlistAgendaParcelRelation({ watchProp: { parcelId: "0333333333333", hcadAccount: "0333333333333" }, watchParcelId: "0333333333333", prevParcelId: "0111111111111", agendaOwnParcelId: "0111111111111", agendaHcads: ["0111111111111", "0222222222222"] }), expectedAssemblage);
    assert.deepEqual(classifyWatchlistAgendaParcelRelation({ watchProp: { parcelId: "0333333333333", hcadAccount: "0333333333333" }, watchParcelId: "0333333333333", prevParcelId: "0111111111111", agendaOwnParcelId: "0222222222222", agendaHcads: ["0222222222222", "0111111111111"] }), expectedAssemblage);
    assert.deepEqual(classifyWatchlistAgendaParcelRelation({ watchProp: { parcelId: "0222222222222", hcadAccount: "0222222222222" }, watchParcelId: "0222222222222", prevParcelId: "0111111111111", agendaOwnParcelId: "0111111111111", agendaHcads: ["0111111111111", "0222222222222"] }), expectedAssemblage);
    assert.deepEqual(classifyWatchlistAgendaParcelRelation({ watchProp: { parcelId: "0222222222222", hcadAccount: "0222222222222" }, watchParcelId: "0222222222222", prevParcelId: "0111111111111", agendaOwnParcelId: "0222222222222", agendaHcads: ["0222222222222", "0111111111111"] }), expectedAssemblage);
    assert.equal(classifyWatchlistAgendaParcelRelation({ watchProp: { parcelId: "0333333333333", hcadAccount: "0333333333333" }, watchParcelId: "0333333333333", prevParcelId: "0111111111111", agendaOwnParcelId: "0111111111111", agendaHcads: ["0111111111111"] }).relation, "reassigned_prev_parcel");
  });

  await t.test("reassignment permutations isolate uncovered prior siblings symmetrically", () => {
    assert.equal(
      classifyWatchlistAgendaParcelRelation({
        watchProp: { parcelId: "0222222222222", hcadAccount: "0222222222222, 0333333333333" },
        watchParcelId: "0222222222222",
        prevParcelId: "0111111111111",
        prevHcads: ["0111111111111", "0333333333333"],
        agendaOwnParcelId: "0111111111111",
        agendaHcads: ["0111111111111"],
      }).relation,
      "distinct_parcel"
    );
    const prevPerms = [
      ["0111111111111", "0222222222222"],
      ["0222222222222", "0111111111111"],
    ];
    const agendaPerms = [
      ["0222222222222", "0333333333333"],
      ["0333333333333", "0222222222222"],
    ];
    for (const pHcads of prevPerms) {
      for (const aHcads of agendaPerms) {
        const permRel = classifyWatchlistAgendaParcelRelation({
          watchProp: { parcelId: "0444444444444", hcadAccount: "0444444444444", appNo: "2026-100" },
          prevParcelId: pHcads[0],
          prevHcads: pHcads,
          agendaOwnParcelId: aHcads[0],
          agendaHcads: aHcads,
          agendaAppNo: "2026-100",
        });
        const ctx = `prev=${pHcads.join(",")} agenda=${aHcads.join(",")}`;
        assert.equal(permRel.relation, "distinct_parcel", ctx);
        assert.equal(permRel.allowTierSync, false, ctx);
      }
    }
  });

  await t.test("exact-set multi-HCAD reassignment, narrowing, and expansion classify symmetrically", () => {
    for (const aHcads of [
      ["0111111111111", "0222222222222"],
      ["0222222222222", "0111111111111"],
    ]) {
      const multiReassign = classifyWatchlistAgendaParcelRelation({
        watchProp: { parcelId: "0333333333333", hcadAccount: "0333333333333, 0444444444444" },
        watchParcelId: "0333333333333",
        prevParcelId: "0111111111111",
        prevHcads: ["0111111111111", "0222222222222"],
        agendaOwnParcelId: aHcads[0],
        agendaHcads: aHcads,
      });
      assert.equal(multiReassign.relation, "reassigned_prev_parcel", `agenda=${aHcads.join(",")}`);
      assert.equal(multiReassign.allowMetadataAndYearSync, true, `agenda=${aHcads.join(",")}`);
    }
    // Narrowing [A, B] -> [A] and [A, B] -> [B] both isolate as shared_hcad_assemblage
    for (const keptHcad of ["0111111111111", "0222222222222"]) {
      const narrowed = classifyWatchlistAgendaParcelRelation({
        watchProp: { parcelId: keptHcad, hcadAccount: keptHcad, appNo: "2026-100" },
        prevParcelId: "0111111111111",
        prevHcads: ["0111111111111", "0222222222222"],
        agendaOwnParcelId: "0111111111111",
        agendaHcads: ["0111111111111", "0222222222222"],
        agendaAppNo: "2026-100",
      });
      assert.deepEqual(narrowed, expectedAssemblage, `narrowed keptHcad=${keptHcad}`);
    }
    // Expanding [A, B] -> [C, A, B] and [A] -> [B, A] both isolate as shared_hcad_assemblage
    assert.deepEqual(
      classifyWatchlistAgendaParcelRelation({
        watchProp: { parcelId: "0333333333333", hcadAccount: "0333333333333, 0111111111111, 0222222222222" },
        watchParcelId: "0333333333333",
        prevParcelId: "0111111111111",
        prevHcads: ["0111111111111", "0222222222222"],
        agendaOwnParcelId: "0222222222222",
        agendaHcads: ["0222222222222", "0111111111111"],
      }),
      expectedAssemblage
    );
    assert.deepEqual(
      classifyWatchlistAgendaParcelRelation({
        watchProp: { parcelId: "0222222222222", hcadAccount: "0222222222222, 0111111111111" },
        watchParcelId: "0222222222222",
        prevParcelId: "0111111111111",
        prevHcads: ["0111111111111"],
        agendaOwnParcelId: "0111111111111",
        agendaHcads: ["0111111111111"],
      }),
      expectedAssemblage
    );
  });

  await t.test("CAMPUS:* containment, reassignment, and cross-campus expansion isolate siblings", () => {
    assert.deepEqual(classifyWatchlistAgendaParcelRelation({ watchProp: { parcelId: "CAMPUS:ST_LUKE", hcadAccount: "" }, agendaOwnParcelId: "CAMPUS:ST_LUKE", agendaHcads: ["0111111111111"], campusIndex: campusIdx }), expectedCampus);
    assert.deepEqual(classifyWatchlistAgendaParcelRelation({ watchProp: { parcelId: "CAMPUS:OAKDALE", hcadAccount: "0999999000002" }, agendaOwnParcelId: "CAMPUS:OAKDALE", agendaHcads: ["0999999000002", "0999999000099"], campusIndex: campusIdx }), expectedCampus);

    const campusSiblingIsolated = classifyWatchlistAgendaParcelRelation({
      watchProp: { parcelId: "0999999999999", hcadAccount: "0999999999999" },
      watchParcelId: "0999999999999",
      prevParcelId: "CAMPUS:ST_LUKE",
      prevHcads: ["0111111111111"],
      agendaOwnParcelId: "CAMPUS:ST_LUKE",
      agendaHcads: ["0222222222222"],
      campusIndex: campusIdx,
    });
    assert.equal(campusSiblingIsolated.relation, "distinct_parcel");
    assert.equal(campusSiblingIsolated.allowTierSync, false);
    assert.equal(campusSiblingIsolated.allowMetadataAndYearSync, false);

    const campusExactLotReassign = classifyWatchlistAgendaParcelRelation({
      watchProp: { parcelId: "0999999999999", hcadAccount: "0999999999999" },
      watchParcelId: "0999999999999",
      prevParcelId: "CAMPUS:ST_LUKE",
      prevHcads: ["0111111111111"],
      agendaOwnParcelId: "CAMPUS:ST_LUKE",
      agendaHcads: ["0111111111111"],
      campusIndex: campusIdx,
    });
    assert.equal(campusExactLotReassign.relation, "reassigned_prev_parcel");
    assert.equal(campusExactLotReassign.allowMetadataAndYearSync, true);

    const campusMultiToSingleIsolated = classifyWatchlistAgendaParcelRelation({
      watchProp: { parcelId: "0999999999999", hcadAccount: "0999999999999" },
      watchParcelId: "0999999999999",
      prevParcelId: "CAMPUS:ST_LUKE",
      prevHcads: ["0111111111111", "0222222222222"],
      agendaOwnParcelId: "CAMPUS:ST_LUKE",
      agendaHcads: ["0222222222222"],
      campusIndex: campusIdx,
    });
    assert.equal(campusMultiToSingleIsolated.relation, "distinct_parcel");

    // Cross-campus expansion [A] -> [B, A] isolates as shared_hcad_assemblage rather than reassigned_prev_parcel
    const crossCampusExpansion = classifyWatchlistAgendaParcelRelation({
      watchProp: { parcelId: "CAMPUS:OAKDALE", hcadAccount: "0999999000002, 0111111111111" },
      prevParcelId: "CAMPUS:ST_LUKE",
      prevHcads: ["0111111111111"],
      agendaOwnParcelId: "CAMPUS:ST_LUKE",
      agendaHcads: ["0111111111111"],
      campusIndex: campusIdx,
    });
    assert.deepEqual(crossCampusExpansion, expectedAssemblage);
  });
});

test("doesCloudParcelCoverSiteHcads guards multi-HCAD sites against single-lot cloud rows", () => {
  const singleCloud = { parcel_id: "0111111111111", hcad_num: "0111111111111", related_hcads: "0111111111111", year_built: 0 };
  const multiCloud = { parcel_id: "0111111111111", hcad_num: "0111111111111", related_hcads: "0111111111111; 0222222222222", year_built: 0 };
  const campusCloud = { parcel_id: "CAMPUS:OAKDALE", hcad_num: "0111111111111", related_hcads: "0111111111111", year_built: 0 };

  assert.equal(doesCloudParcelCoverSiteHcads(singleCloud, ["0111111111111"]), true);
  assert.equal(doesCloudParcelCoverSiteHcads(singleCloud, ["0111111111111", "0222222222222"]), false);
  assert.equal(doesCloudParcelCoverSiteHcads(multiCloud, ["0111111111111", "0222222222222"]), true);
  assert.equal(doesCloudParcelCoverSiteHcads(campusCloud, ["0111111111111", "0222222222222"]), true);
});

test("uncovered-sibling and dynamic CAMPUS persistence helpers isolate non-campus dossiers", async (t) => {
  await t.test("hasUncoveredSiblingHcads honors treatEmptyCoveredAsUncovered option", () => {
    assert.equal(hasUncoveredSiblingHcads("0111111111111; 0222222222222", "0111111111111"), true);
    assert.equal(hasUncoveredSiblingHcads("0111111111111; 0222222222222", ""), false);
    assert.equal(hasUncoveredSiblingHcads("0111111111111; 0222222222222", "", { treatEmptyCoveredAsUncovered: true }), true);
  });

  await t.test("selectEffectiveExplicitParcelId drops stale CAMPUS reviewPid when review HCADs exist", () => {
    assert.equal(selectEffectiveExplicitParcelId({ reviewPid: "CAMPUS:OLD", rawHcads: ["0555555000005"] }), "");
    assert.equal(selectEffectiveExplicitParcelId({ watchPid: "CAMPUS:OLD", rawHcads: ["0555555000005"] }), "CAMPUS:OLD");
  });

  await t.test("resolvePersistedParcelId keeps index-derived CAMPUS dynamic and returns empty string when HCADs are absent", () => {
    assert.equal(resolvePersistedParcelId("CAMPUS:OLD", { prevStoredParcelId: "0999999000001", campusGroupId: "", hcadIds: ["0999999000001"] }), "0999999000001");
    assert.equal(resolvePersistedParcelId("CAMPUS:OLD", { prevStoredParcelId: "", campusGroupId: "", hcadIds: [] }), "");
    assert.equal(resolvePersistedParcelId("CAMPUS:OLD", { prevStoredParcelId: "CAMPUS:OLD", campusGroupId: "", hcadIds: ["0999999000001"] }), "CAMPUS:OLD");
    assert.equal(resolvePersistedParcelId("CAMPUS:OLD", { prevStoredParcelId: "", campusGroupId: "CAMPUS:OLD", hcadIds: ["0999999000001"] }), "CAMPUS:OLD");
    assert.equal(resolvePersistedParcelId("UNPARCELED:APP_2026_1001", { prevStoredParcelId: "", campusGroupId: "", hcadIds: [] }), "UNPARCELED:APP_2026_1001");
  });

  await t.test("cloudParcelHasSiblingHcadsOutsideWatch protects CAMPUS:* rows from non-campus single-lot dossiers", () => {
    const campusCloud = {
      parcel_id: "CAMPUS:ST_THOMAS",
      hcad_num: "0011111111111",
      related_hcads: "0011111111111; 0022222222222",
      year_built: 1920,
    };
    assert.equal(
      cloudParcelHasSiblingHcadsOutsideWatch(campusCloud, {
        parcelId: "0022222222222",
        campusGroupId: "",
        hcadAccount: "0022222222222",
      }),
      true
    );
    assert.equal(
      cloudParcelHasSiblingHcadsOutsideWatch(campusCloud, {
        parcelId: "CAMPUS:ST_THOMAS",
        campusGroupId: "",
        hcadAccount: "0022222222222",
      }),
      false
    );
    assert.equal(
      cloudParcelHasSiblingHcadsOutsideWatch(campusCloud, {
        parcelId: "",
        campusGroupId: "CAMPUS:ST_THOMAS",
        hcadAccount: "",
      }),
      false
    );
    assert.equal(
      cloudParcelHasSiblingHcadsOutsideWatch(campusCloud, {
        parcelId: "0022222222222",
        campusGroupId: "",
        hcadAccount: "0011111111111, 0022222222222",
      }),
      false
    );
  });

  await t.test("classifyWatchlistAgendaParcelRelation isolates non-campus single-lot Watchlist card indexed under CAMPUS:* or multi-HCAD parent", () => {
    const campusIdx = buildCampusParcelIndex([
      normalizeParcelRecord({
        parcel_id: "CAMPUS:ST_THOMAS",
        hcad_num: "0011111111111",
        related_hcads: "0011111111111; 0022222222222",
      }),
      normalizeParcelRecord({
        parcel_id: "0111111111111",
        hcad_num: "0111111111111",
        related_hcads: "0111111111111; 0222222222222; 0333333333333",
      }),
    ]);
    // Overlapping wider Agenda plat -> shared_hcad_assemblage (tier sync allowed, metadata isolated)
    const overlapRel = classifyWatchlistAgendaParcelRelation({
      watchProp: { parcelId: "0022222222222", campusGroupId: "", hcadAccount: "0022222222222" },
      watchParcelId: "CAMPUS:ST_THOMAS",
      agendaOwnParcelId: "CAMPUS:ST_THOMAS",
      agendaHcads: ["0011111111111", "0022222222222"],
      campusIndex: campusIdx,
    });
    assert.equal(overlapRel.relation, "shared_hcad_assemblage");
    assert.equal(overlapRel.allowTierSync, true);
    assert.equal(overlapRel.allowMetadataAndYearSync, false);

    // Exact single-lot match under CAMPUS:* -> same_parcel (bidirectional lot sync enabled)
    const exactSingleInCampusRel = classifyWatchlistAgendaParcelRelation({
      watchProp: { parcelId: "0011111111111", campusGroupId: "", hcadAccount: "0011111111111" },
      agendaOwnParcelId: "CAMPUS:ST_THOMAS",
      agendaHcads: ["0011111111111"],
      campusIndex: campusIdx,
    });
    assert.equal(exactSingleInCampusRel.relation, "same_parcel");
    assert.equal(exactSingleInCampusRel.allowMetadataAndYearSync, true);
    assert.equal(exactSingleInCampusRel.allowAgendaToWatchYearSync, true);
    assert.equal(exactSingleInCampusRel.isDistinct, false);

    // Disjoint sibling lots under CAMPUS:* -> distinct_parcel (allowTierSync: false)
    const disjointCampusRel = classifyWatchlistAgendaParcelRelation({
      watchProp: { parcelId: "0011111111111", campusGroupId: "", hcadAccount: "0011111111111" },
      agendaOwnParcelId: "CAMPUS:ST_THOMAS",
      agendaHcads: ["0022222222222"],
      campusIndex: campusIdx,
    });
    assert.equal(disjointCampusRel.relation, "distinct_parcel");
    assert.equal(disjointCampusRel.allowTierSync, false);

    // Disjoint sibling lots under non-campus multi-HCAD parent -> distinct_parcel (allowTierSync: false)
    const disjointMultiRel = classifyWatchlistAgendaParcelRelation({
      watchProp: { parcelId: "0222222222222", campusGroupId: "", hcadAccount: "0222222222222" },
      agendaOwnParcelId: "0111111111111",
      agendaHcads: ["0333333333333"],
      campusIndex: campusIdx,
    });
    assert.equal(disjointMultiRel.relation, "distinct_parcel");
    assert.equal(disjointMultiRel.allowTierSync, false);
  });

  await t.test("isExplicitCampusIdentity, hasHumanEditedField, hasCarriedField, resolveWatchlistMemberHcads, and string agendaHcads behave consistently", () => {
    assert.equal(isExplicitCampusIdentity({ parcelId: "CAMPUS:RICE", campusGroupId: "" }), true);
    assert.equal(isExplicitCampusIdentity({ parcelId: "0111111111111", campusGroupId: "RICE" }), true);
    assert.equal(isExplicitCampusIdentity({ parcelId: "0111111111111", campusGroupId: "" }), false);

    assert.equal(hasHumanEditedField({ humanEditedFields: ["yearBuilt", "hcad"] }, "hcad"), true);
    assert.equal(hasHumanEditedField({ humanEditedFields: ["yearBuilt"] }, "hcad"), false);
    assert.equal(hasHumanEditedField(null, "hcad"), false);
    assert.equal(hasCarriedField({ carriedFields: ["yearBuilt"] }, "yearBuilt"), true);
    assert.equal(hasCarriedField({ carriedFields: ["tier"] }, "yearBuilt"), false);
    assert.equal(hasCarriedField(null, "yearBuilt"), false);

    const campusIdx = buildCampusParcelIndex([
      normalizeParcelRecord({ parcel_id: "CAMPUS:CHURCH", hcad_num: "0111111111111", related_hcads: "0111111111111; 0222222222222" }),
    ]);
    assert.deepEqual(
      resolveWatchlistMemberHcads("CAMPUS:CHURCH", ["0111111111111"], campusIdx, {
        parcel_id: "CAMPUS:CHURCH",
        hcad_num: "0111111111111",
        related_hcads: "0111111111111; 0333333333333",
      }),
      ["0111111111111", "0222222222222", "0333333333333"]
    );

    const emptyStrRel = classifyWatchlistAgendaParcelRelation({
      watchProp: { parcelId: "CAMPUS:CHURCH", hcadAccount: "0111111111111, 0222222222222" },
      agendaOwnParcelId: "CAMPUS:CHURCH",
      agendaHcads: "",
      campusIndex: campusIdx,
    });
    const emptyArrRel = classifyWatchlistAgendaParcelRelation({
      watchProp: { parcelId: "CAMPUS:CHURCH", hcadAccount: "0111111111111, 0222222222222" },
      agendaOwnParcelId: "CAMPUS:CHURCH",
      agendaHcads: [],
      campusIndex: campusIdx,
    });
    assert.deepEqual(emptyStrRel, emptyArrRel);
    assert.equal(emptyStrRel.allowAgendaToWatchYearSync, false);
  });
});

test("resolveAgendaSiteDemoExtraHcads excludes CAMPUS:* and wider Watchlist siblings from single-lot Agenda plats", () => {
  const campusAssess = {
    parcelId: "CAMPUS:ST_LUKE",
    agendaOwnParcelId: "CAMPUS:ST_LUKE",
    parcel: { parcel_id: "CAMPUS:ST_LUKE", hcad_num: "0111111111111", related_hcads: "0111111111111; 0222222222222" },
    rawCloudParcel: { parcel_id: "CAMPUS:ST_LUKE", hcad_num: "0111111111111", related_hcads: "0111111111111; 0222222222222" },
  };
  const campusWp = { parcelId: "CAMPUS:ST_LUKE", hcadAccount: "0111111111111, 0222222222222" };
  assert.deepEqual(
    resolveAgendaSiteDemoExtraHcads({
      platItem: { app: "2026-9501", hcad: "0111111111111" },
      review: { hcad: "0111111111111" },
      assessment: campusAssess,
      watchProp: campusWp,
    }),
    []
  );
  // Unparceled Agenda plat still hydrates cloud HCADs when review.hcad was not human-edited
  assert.deepEqual(
    resolveAgendaSiteDemoExtraHcads({
      platItem: { app: "2026-9502", hcad: "" },
      review: {},
      assessment: campusAssess,
    }),
    ["0111111111111", "0111111111111; 0222222222222"]
  );
  // Same-parcel Watchlist HCAD is included when Agenda and Watchlist match
  assert.deepEqual(
    resolveAgendaSiteDemoExtraHcads({
      platItem: { app: "2026-9503", hcad: "0111111111111" },
      review: {},
      assessment: { parcelId: "0111111111111", agendaOwnParcelId: "0111111111111", parcel: { hcad_num: "0111111111111" } },
      watchProp: { parcelId: "0111111111111", hcadAccount: "0111111111111" },
    }),
    ["0111111111111", "0111111111111"]
  );
});

test("isSameWatchlistParcelIdentity isolates detached cards, replacements, and unparceled lookups", () => {
  assert.equal(isSameWatchlistParcelIdentity({ prevParcelId: "0111111111111", nextParcelId: "0111111111111" }), true);
  assert.equal(isSameWatchlistParcelIdentity({ prevParcelId: "UNPARCELED:APP_2026_1001", nextParcelId: "0111111111111" }), true);
  assert.equal(isSameWatchlistParcelIdentity({ prevParcelId: "", nextParcelId: "0111111111111" }), true);
  assert.equal(isSameWatchlistParcelIdentity({ prevParcelId: "0111111111111", nextParcelId: "0222222222222" }), false);
  assert.equal(isSameWatchlistParcelIdentity({ prevParcelId: "0111111111111", nextParcelId: "UNPARCELED:ADDR_1" }), false);
  assert.equal(isSameWatchlistParcelIdentity({ prevParcelId: "UNPARCELED:APP_2026_1001", nextParcelId: "0111111111111", crossedDetachmentBoundary: true }), false);
  // Fail-closed default prevIsExplicitCampus = false isolates sibling switches under both CAMPUS:* and non-campus multi-HCAD parents
  assert.equal(
    isSameWatchlistParcelIdentity({
      prevParcelId: "CAMPUS:RICE",
      nextParcelId: "CAMPUS:RICE",
      prevHcads: ["0111111111111"],
      nextHcads: ["0222222222222"],
    }),
    false
  );
  assert.equal(
    isSameWatchlistParcelIdentity({
      prevParcelId: "0111111111111",
      nextParcelId: "0111111111111",
      prevHcads: ["0222222222222"],
      nextHcads: ["0333333333333"],
    }),
    false
  );
  // Order-symmetric multi-HCAD expansion ([A] -> [A, B] vs [A] -> [B, A]) both return false; pure reorder returns true
  assert.equal(
    isSameWatchlistParcelIdentity({
      prevParcelId: "0111111111111",
      nextParcelId: "0111111111111",
      prevHcads: ["0111111111111"],
      nextHcads: ["0111111111111", "0222222222222"],
    }),
    false
  );
  assert.equal(
    isSameWatchlistParcelIdentity({
      prevParcelId: "0111111111111",
      nextParcelId: "0222222222222",
      prevHcads: ["0111111111111"],
      nextHcads: ["0222222222222", "0111111111111"],
    }),
    false
  );
  assert.equal(
    isSameWatchlistParcelIdentity({
      prevParcelId: "0111111111111",
      nextParcelId: "0222222222222",
      prevHcads: ["0111111111111", "0222222222222"],
      nextHcads: ["0222222222222", "0111111111111"],
    }),
    true
  );
  assert.equal(
    isSameWatchlistParcelIdentity({
      prevParcelId: "CAMPUS:RICE",
      nextParcelId: "CAMPUS:RICE",
      prevIsExplicitCampus: false,
      prevHcads: ["0111111111111"],
      nextHcads: [],
    }),
    false
  );
  assert.equal(
    isSameWatchlistParcelIdentity({
      prevParcelId: "CAMPUS:RICE",
      nextParcelId: "CAMPUS:RICE",
      prevIsExplicitCampus: true,
      prevHcads: ["0111111111111"],
      nextHcads: ["0222222222222"],
    }),
    true
  );
});

test("resolveCloudSyncHcadFields preserves CAMPUS membership, unions unowned siblings, and guards owned parcels", () => {
  assert.deepEqual(
    resolveCloudSyncHcadFields({
      parcelId: "CAMPUS:OAKDALE",
      effectiveHcads: ["0999999000002", "0999999000088"],
      rawCloudParcel: { parcel_id: "CAMPUS:OAKDALE", hcad_num: "0999999000002", related_hcads: "0999999000002" },
    }),
    { hcad_num: "0999999000002", related_hcads: "0999999000002" }
  );
  assert.deepEqual(
    resolveCloudSyncHcadFields({
      parcelId: "0444444444444",
      effectiveHcads: ["0333333333333", "0444444444444"],
      rawCloudParcel: { parcel_id: "0444444444444", hcad_num: "0444444444444", related_hcads: "0444444444444; 0222222222222" },
    }),
    { hcad_num: "0444444444444", related_hcads: "0444444444444; 0222222222222; 0333333333333" }
  );
  const ownedIdx = buildCampusParcelIndex([
    normalizeParcelRecord({ parcel_id: "0999999000002", hcad_num: "0999999000002" }),
    normalizeParcelRecord({ parcel_id: "0999999000099", hcad_num: "0999999000099" }),
  ]);
  assert.deepEqual(
    resolveCloudSyncHcadFields({
      parcelId: "0999999000002",
      effectiveHcads: ["0999999000002", "0999999000099"],
      rawCloudParcel: { parcel_id: "0999999000002", hcad_num: "0999999000002", related_hcads: "0999999000002" },
      campusIndex: ownedIdx,
    }),
    { hcad_num: "0999999000002", related_hcads: "0999999000002" }
  );
  // Canonicalizes unformatted/lowercase parcelId before comparing against campusIndex
  assert.deepEqual(
    resolveCloudSyncHcadFields({
      parcelId: " 999999000002 ",
      effectiveHcads: ["0999999000002", "0999999000099"],
      rawCloudParcel: { parcel_id: "0999999000002", hcad_num: "0999999000002", related_hcads: "0999999000002" },
      campusIndex: ownedIdx,
    }),
    { hcad_num: "0999999000002", related_hcads: "0999999000002" }
  );
});

test("selectEffectiveExplicitParcelId, hasExactHcadSetMatch, and hasHcadsOutsideSet normalize dirty/non-array HCAD inputs", () => {
  assert.equal(
    selectEffectiveExplicitParcelId({
      watchPid: "UNPARCELED:APP_2026_1001",
      reviewPid: "",
      rawHcads: ["", "   "],
    }),
    "UNPARCELED:APP_2026_1001"
  );
  assert.equal(
    selectEffectiveExplicitParcelId({
      watchPid: "",
      reviewPid: "0111111111111",
      rawHcads: "0222222222222",
    }),
    ""
  );
  assert.equal(
    selectEffectiveExplicitParcelId({
      watchPid: "",
      reviewPid: "0111111111111",
      rawHcads: new Set(["0222222222222"]),
    }),
    ""
  );
  assert.equal(hasExactHcadSetMatch("0111111111111, 0222222222222", ["0222222222222", "0111111111111"]), true);
  assert.equal(hasExactHcadSetMatch([], []), false);
  assert.equal(hasHcadsOutsideSet(["0111111111111", "0222222222222"], ["0111111111111"]), true);
  assert.equal(hasHcadsOutsideSet(["0111111111111"], ["0111111111111", "0222222222222"]), false);
  assert.equal(hasHcadsOutsideSet(["0111111111111"], []), false);
  assert.equal(hasHcadsOutsideSet(["0111111111111"], [], { treatEmptyCoveredAsUncovered: true }), true);
  assert.equal(hasOverlappingHcads("0111111111111, 0222222222222", ["0222222222222"]), true);
  assert.equal(hasOverlappingHcads(["0111111111111"], ["0333333333333"]), false);
  assert.equal(doesHcadSetCover("0111111111111; 0222222222222", ["0222222222222"]), true);
  assert.equal(doesHcadSetCover(["0111111111111"], ["0111111111111", "0222222222222"]), false);
  assert.equal(doesHcadSetCover([], ["0111111111111"]), false);
});

test("resolveScopedWatchlistMemberHcads, mutateReviewFieldTag, and isIsoTimestampStrictlyNewer enforce shared contracts", () => {
  const campusRow = normalizeParcelRecord({
    parcel_id: "CAMPUS:RICE",
    hcad_num: "0111111111111",
    related_hcads: "0111111111111; 0222222222222",
  });
  const campusIdx = buildCampusParcelIndex([campusRow]);
  assert.deepEqual(
    resolveScopedWatchlistMemberHcads(
      { parcelId: "0111111111111", hcadAccount: "0111111111111" },
      "CAMPUS:RICE",
      campusIdx
    ),
    ["0111111111111"]
  );
  assert.deepEqual(
    resolveScopedWatchlistMemberHcads(
      { parcelId: "CAMPUS:RICE", hcadAccount: "0111111111111" },
      "CAMPUS:RICE",
      campusIdx
    ),
    ["0111111111111", "0222222222222"]
  );

  const rev = { carriedFields: ["yearBuilt"], carriedFromCycle: "2026-10-01" };
  assert.equal(mutateReviewFieldTag(rev, "humanEditedFields", "tier", "add"), true);
  assert.equal(mutateReviewFieldTag(rev, "humanEditedFields", "tier", "add"), false);
  assert.deepEqual(rev.humanEditedFields, ["tier"]);
  assert.equal(mutateReviewFieldTag(rev, "carriedFields", "yearBuilt", "remove"), true);
  assert.equal("carriedFromCycle" in rev, false);
  assert.equal(pruneStaleCarriedFromCycle(rev), false);
  assert.throws(() => mutateReviewFieldTag(rev, "humanEditedFields", "tier", "bogus"), TypeError);

  assert.equal(isIsoTimestampStrictlyNewer("2026-12-05T10:00:01Z", "2026-12-05T10:00:00Z"), true);
  assert.equal(isIsoTimestampStrictlyNewer("2026-12-05T10:00:00Z", "2026-12-05T10:00:00Z"), false);
  assert.equal(isIsoTimestampStrictlyNewer("2026-12-05T10:00:00Z", ""), true);
  assert.equal(isIsoTimestampStrictlyNewer("", "2026-12-05T10:00:00Z"), false);

  assert.equal(isPlainObject({ a: 1 }), true);
  assert.equal(isPlainObject([]), false);
  assert.deepEqual(asPlainObject([]), {});
  assert.deepEqual(unwrapCuratedOverridesMap({ overrides: { "0111111111111": { year_built: 1920 } } }), {
    "0111111111111": { year_built: 1920 },
  });
  assert.deepEqual(unwrapCuratedOverridesMap({ overrides: [] }), { overrides: [] });
  assert.deepEqual(unwrapCuratedOverridesMap(["bad"]), {});
  const tagRev = { humanEditedFields: ["tier", "tier", 1] };
  assert.deepEqual(normalizeReviewFieldTags(tagRev, "humanEditedFields"), ["tier", "1"]);
});

test("non-campus straddling Watchlist card partially overlapping CAMPUS:* does not hijack external sibling Agenda plat onto CAMPUS:*", () => {
  const riceCampus = normalizeParcelRecord({
    parcel_id: "CAMPUS:RICE",
    campus_group_id: "RICE",
    hcad_num: "0111111111111",
    related_hcads: "0111111111111; 0333333333333",
    year_built: 1920,
  });
  const campusIdx = buildCampusParcelIndex([riceCampus]);
  const straddlingWp = {
    id: "wl-straddle",
    parcelId: "0111111111111",
    campusGroupId: "",
    hcadAccount: "0111111111111, 0222222222222",
    yearBuilt: "1940",
  };
  const rel = classifyWatchlistAgendaParcelRelation({
    watchProp: straddlingWp,
    agendaOwnParcelId: "0222222222222",
    agendaHcads: ["0222222222222"],
    campusIndex: campusIdx,
  });
  assert.equal(rel.relation, "shared_hcad_assemblage");
  assert.equal(rel.isCompatible, false);
  assert.equal(rel.allowTierSync, true);
  assert.equal(rel.allowMetadataAndYearSync, false);

  const assess = resolveEffectiveParcelAssessment({
    platItem: { app: "2026-200", hcad: "0222222222222", atlas: { primaryAddress: "200 External St" } },
    review: {},
    watchProp: straddlingWp,
    parcelsById: new Map([["CAMPUS:RICE", riceCampus]]),
    campusIndex: campusIdx,
  });
  assert.equal(assess.parcelId, "0222222222222");
  assert.equal(assess.compatibleWatchProp, null);
});

test("formatWatchlistHcadFetchToast renders clear staff copy for each statusReason", () => {
  assert.match(formatWatchlistHcadFetchToast({ statusReason: "populated_verified", targetYr: "c. 1928", shouldPopulate: true }), /verified parcel year: c\. 1928/);
  assert.match(formatWatchlistHcadFetchToast({ statusReason: "suppressed_cleared", shouldPopulate: false }), /kept cleared construction year suppressed/);
  assert.match(formatWatchlistHcadFetchToast({ statusReason: "vacant", shouldPopulate: false }), /vacant \/ unimproved parcel on tax roll/);
});

test("classifyWatchlistAgendaParcelRelation handles same-parent non-campus HCAD reassignments and isolates disjoint siblings", () => {
  const campusRow = normalizeParcelRecord({
    parcel_id: "CAMPUS:OAKDALE",
    campus_group_id: "OAKDALE",
    hcad_num: "0111111111111",
    related_hcads: "0111111111111; 0222222222222; 0333333333333",
    year_built: 1915,
  });
  const campusIdx = buildCampusParcelIndex([campusRow]);
  const campusReassignedWp = {
    id: "wl-campus-reassign",
    parcelId: "0222222222222",
    hcadAccount: "0222222222222",
  };
  const campusPrevMatch = classifyWatchlistAgendaParcelRelation({
    watchProp: campusReassignedWp,
    prevParcelId: "CAMPUS:OAKDALE",
    prevHcads: ["0111111111111"],
    agendaOwnParcelId: "CAMPUS:OAKDALE",
    agendaHcads: ["0111111111111"],
    campusIndex: campusIdx,
  });
  assert.equal(campusPrevMatch.relation, "reassigned_prev_parcel");
  assert.equal(campusPrevMatch.allowTierSync, true);
  assert.equal(campusPrevMatch.allowMetadataAndYearSync, true);

  const campusSibling = classifyWatchlistAgendaParcelRelation({
    watchProp: campusReassignedWp,
    prevParcelId: "CAMPUS:OAKDALE",
    prevHcads: ["0111111111111"],
    agendaOwnParcelId: "CAMPUS:OAKDALE",
    agendaHcads: ["0333333333333"],
    campusIndex: campusIdx,
  });
  assert.equal(campusSibling.relation, "distinct_parcel");
  assert.equal(campusSibling.allowTierSync, false);

  const multiRow = normalizeParcelRecord({
    parcel_id: "0111111111111",
    hcad_num: "0111111111111",
    related_hcads: "0111111111111; 0222222222222; 0333333333333",
    year_built: 1920,
  });
  const multiIdx = buildCampusParcelIndex([multiRow]);
  // Reassigning [LOT_A] -> [LOT_B] under same non-campus multi-HCAD parent updates LOT_A and isolates LOT_C
  assert.equal(
    classifyWatchlistAgendaParcelRelation({
      watchProp: { parcelId: "0222222222222", hcadAccount: "0222222222222" },
      prevParcelId: "0111111111111",
      prevHcads: ["0111111111111"],
      agendaOwnParcelId: "0111111111111",
      agendaHcads: ["0111111111111"],
      campusIndex: multiIdx,
    }).relation,
    "reassigned_prev_parcel"
  );
  assert.equal(
    classifyWatchlistAgendaParcelRelation({
      watchProp: { parcelId: "0222222222222", hcadAccount: "0222222222222" },
      prevParcelId: "0111111111111",
      prevHcads: ["0111111111111"],
      agendaOwnParcelId: "0111111111111",
      agendaHcads: ["0333333333333"],
      campusIndex: multiIdx,
    }).relation,
    "distinct_parcel"
  );
  // Reassigning [LOT_A] -> external [LOT_X] must also isolate disjoint sibling [LOT_C] sharing parent LOT_A
  const externalSibling = classifyWatchlistAgendaParcelRelation({
    watchProp: { parcelId: "0999999999999", hcadAccount: "0999999999999" },
    prevParcelId: "0111111111111",
    prevHcads: ["0111111111111"],
    agendaOwnParcelId: "0111111111111",
    agendaHcads: ["0333333333333"],
    campusIndex: multiIdx,
  });
  assert.equal(externalSibling.relation, "distinct_parcel");
  assert.equal(externalSibling.allowTierSync, false);

  // Unchanged HCADs with empty agendaHcads still resolve via classifySameParcelIdRelation
  assert.equal(
    classifyWatchlistAgendaParcelRelation({
      watchProp: { parcelId: "0111111111111", hcadAccount: "0111111111111" },
      prevParcelId: "0111111111111",
      prevHcads: ["0111111111111"],
      agendaOwnParcelId: "0111111111111",
      agendaHcads: [],
      campusIndex: multiIdx,
    }).relation,
    "same_parcel"
  );
});

test("Phase 0 UT-4 & UT-5: actionable-only conflict filtering (7108 Eastwood, vacant lot guard, designation_note) and permanent Corrections card role/zero-HCAD rendering", () => {
  // 7108 Eastwood archetype: subdivision mismatch (Foster Place vs. EASTWOOD) is strictly passive, zero false alert
  const eastwood = detectParcelSourceConflicts({
    hcadNum: "0710800000001",
    platItem: {
      prevSub: "Foster Place",
      atlas: { earliestYearBuilt: 1949, subdivisionMatch: "EASTWOOD" },
    },
    parcelRecord: {
      hcad_num: "0710800000001",
      year_built: 1949,
      hcad_year_built: 1949,
      subdivision_name: "EASTWOOD",
    },
  });
  assert.equal(eastwood.hasConflicts, false);
  assert.equal(eastwood.hasActionableConflicts, false);
  assert.deepEqual(eastwood.fields, []);
  assert.equal(eastwood.passiveFacts.length, 1);
  assert.equal(eastwood.passiveFacts[0].fieldKey, "neighborhood_or_subdivision");
  const eastwoodSynced = detectParcelSourceConflicts({
    hcadNum: "0710800000001",
    platItem: {
      prevSub: "Foster Place",
      atlas: { earliestYearBuilt: 1949, subdivisionMatch: "EASTWOOD" },
    },
    parcelRecord: {
      hcad_num: "0710800000001",
      year_built: 1949,
      hcad_year_built: 1949,
      subdivision_name: "EASTWOOD",
    },
    curatedOverride: { hcad_num: "0710800000001", year_built: 1949 },
  });
  assert.equal(eastwoodSynced.hasConflicts, false);
  assert.equal(eastwoodSynced.needsAtlasSync, false);

  // Naturally vacant lot with confirmedVacant=true and zero Atlas standing footprint must NOT emit false standing_status conflict
  const vacantNatural = detectParcelSourceConflicts({
    hcadNum: "0180700000001",
    platItem: { atlas: { confirmedVacant: true, earliestYearBuilt: 0 } },
    parcelRecord: { hcad_num: "0180700000001", year_built: 0 },
  });
  assert.equal(vacantNatural.hasConflicts, false);
  assert.equal(vacantNatural.fieldsByKey.standing_status, undefined);

  // Standing Atlas footprint + demolished parcel DOES emit actionable standing_status conflict
  const unrecordedDemo = detectParcelSourceConflicts({
    hcadNum: "0180700000002",
    platItem: { atlas: { confirmedVacant: false, earliestYearBuilt: 1924 } },
    parcelRecord: { hcad_num: "0180700000002", outcome: "lost" },
  });
  assert.equal(unrecordedDemo.hasConflicts, true);
  assert.ok(unrecordedDemo.fieldsByKey.standing_status);

  // Equivalent designation phrasing ("City historic district (Old Sixth Ward)" vs "Old Sixth Ward") emits zero conflict
  const equivDesig = detectParcelSourceConflicts({
    hcadNum: "0180700000003",
    parcelRecord: {
      hcad_num: "0180700000003",
      designation_summary: "City historic district (Old Sixth Ward)",
      designation_note: "Old Sixth Ward",
    },
  });
  assert.equal(equivDesig.fieldsByKey.designation_note, undefined);

  // True designation_note discrepancy emits actionable designation_note conflict
  const mismatchDesig = detectParcelSourceConflicts({
    hcadNum: "0180700000003",
    parcelRecord: {
      hcad_num: "0180700000003",
      designation_summary: "City historic district (Old Sixth Ward)",
      designation_note: "Protected Landmark pending HAHC vote",
    },
  });
  assert.equal(mismatchDesig.hasActionableConflicts, true);
  assert.ok(mismatchDesig.fieldsByKey.designation_note);

  // Permanent Corrections card renders for zero-HCAD filings & Screeners while gating Publish, Publish-only inputs, and designation_note to Staff
  const zeroHcadReport = detectParcelSourceConflicts({ hcadNum: "" });
  assert.equal(zeroHcadReport.canWritebackToAtlas, false);
  const screenerZeroHcadHtml = renderSourceConflictWritebackCardHtml({
    conflictReport: zeroHcadReport,
    role: "screener",
    contextMode: "agenda",
    defaults: {
      address: "506 E 31ST ST",
      yearBuilt: "1920s",
    },
  });
  assert.match(screenerZeroHcadHtml, /Suggested Corrections/);
  assert.match(screenerZeroHcadHtml, /\bid="wb-hcad-input"/);
  assert.match(screenerZeroHcadHtml, /\bdata-lookup-multi-hcad="1"/);
  assert.match(screenerZeroHcadHtml, /\bid="wb-year"[^>]*\bvalue="1920s"/, "Agenda Corrections must preserve decade labels");
  assert.match(screenerZeroHcadHtml, /\bid="wb-name"/);
  assert.doesNotMatch(screenerZeroHcadHtml, /\bid="wb-arch"/, "Screener drawer must omit Staff Publish-only Architect input");
  assert.doesNotMatch(screenerZeroHcadHtml, /\bid="wb-cite"/, "Screener drawer must omit Staff Publish-only Citation input");
  assert.doesNotMatch(screenerZeroHcadHtml, /\bid="publishApprovedOverrideBtn"/);
  assert.doesNotMatch(screenerZeroHcadHtml, /\bid="wb-designation-note"/);
  assert.doesNotMatch(screenerZeroHcadHtml, /<details[^>]*\bdata-drawer-key="corrections"[^>]*\bopen\b/);

  // Actionable conflict auto-opens drawer with inline amber highlight + 1-click pick buttons for Staff
  const staffConflictHtml = renderSourceConflictWritebackCardHtml({
    conflictReport: mismatchDesig,
    role: "staff",
    contextMode: "agenda",
    defaults: {
      designationNote: "Protected Landmark pending HAHC vote",
    },
  });
  assert.match(staffConflictHtml, /<details[^>]*\bdata-drawer-key="corrections"[^>]*\bopen\b/);
  assert.match(staffConflictHtml, /\bid="wb-designation-note"/);
  assert.match(staffConflictHtml, /\bdata-pick-conflict-field="designation_note"/);
  assert.match(staffConflictHtml, /\bid="publishApprovedOverrideBtn"/);
});

