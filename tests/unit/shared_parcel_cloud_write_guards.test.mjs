import test from "node:test";
import assert from "node:assert/strict";

import {
  buildCampusParcelIndex,
  mergeParcelAndDecisionConcurrent,
  normalizeParcelRecord,
} from "../../app/js/parcelMonitoringModel.js";
import { UNCHECKED_DESIGNATION } from "../../app/js/parcelDesignationPolicy.js";
import {
  collectOptimisticPeerDesignationUpdates,
  planAgendaPassiveDesignationSync,
  planParcelAssessmentCommit,
  planWatchlistOnlyCloudParcelPatch,
  planWatchlistOptimisticMetadataPatch,
  resolveSafeAgendaCloudPatchYear,
  resolveSafeParcelCloudWriteFields,
  resolveSharedParcelHcadGuard,
} from "../../app/js/parcelCloudWritePolicy.js";
import {
  applyOptimisticParcelCacheUpdate,
  applyPublishedOverrideYearSyncToStores,
  syncWatchlistPropertySaveToCycles,
} from "../../app/js/monitoringSyncOrchestrator.js";
import { resolveEffectiveParcelAssessment } from "../../app/js/monitoringWorkbenchUi.js";
import {
  createPhase1AppsScriptHarness,
  loadPhase1AppsScriptExports,
} from "./_phase1_apps_script_harness.mjs";

const CODE_CJS = loadPhase1AppsScriptExports();

function makeUnhydratedCampusFixture() {
  return {
    platItem: {
      app: "2026-9965",
      hcad: "0111111111111",
      atlas: { primaryAddress: "111 SINGLE LOT ST" },
    },
    review: {
      hcad: "0111111111111",
      address: "111 SINGLE LOT ST",
      designation: "None found",
    },
    parcel: {
      parcel_id: "CAMPUS:UNHYDRATED_SCHOOL",
      campus_group_id: "CAMPUS:UNHYDRATED_SCHOOL",
      hcad_num: "0111111111111",
      related_hcads: "0111111111111",
      primary_address: "111 SINGLE LOT ST",
      building_name: "Single Lot Outbuilding",
      designation_summary: "Good Brick Award",
      protection_level: "none",
      area_ids: "area:priority:third_ward",
      subdivision_name: "SUNNYSIDE",
      year_built: 1952,
      threat_stage: 3,
    },
  };
}

test("resolveSafeAgendaCloudPatchYear returns undefined on unhydrated CAMPUS:* with empty members", () => {
  const { platItem, review } = makeUnhydratedCampusFixture();
  assert.equal(
    resolveSafeAgendaCloudPatchYear({
      platItem,
      review,
      assessment: { parcelId: "CAMPUS:UNHYDRATED_SCHOOL", rawCloudParcel: null },
      patchYear: 1952,
    }),
    undefined
  );
});

test("resolveSafeParcelCloudWriteFields omits all single-lot columns including threat_stage on unhydrated Agenda CAMPUS:* rows", () => {
  const { platItem, review, parcel } = makeUnhydratedCampusFixture();
  const res = resolveSafeParcelCloudWriteFields({
    platItem,
    review,
    assessment: {
      parcelId: "CAMPUS:UNHYDRATED_SCHOOL",
      rawCloudParcel: null,
      superNeighborhood: "GREATER THIRD WARD",
      parcel,
    },
    yearPolicy: { mode: "guarded", year: 1952 },
    threatStage: 3,
    includeBuildingName: true,
  });
  assert.equal(res.isShared, true);
  assert.equal(res.isSharedUnhydrated, true);
  assert.deepEqual(res.patchFields, {});
  for (const key of [
    "hcad_num",
    "related_hcads",
    "year_built",
    "threat_stage",
    "primary_address",
    "building_name",
    "designation_summary",
    "protection_level",
    "area_ids",
    "super_neighborhood",
    "subdivision_name",
    "replace_area_ids",
  ]) {
    assert.equal(key in res.patchFields, false, `patchFields must omit ${key}`);
  }
  for (const key of [
    "hcad_num",
    "related_hcads",
    "year_built",
    "primary_address",
    "building_name",
    "designation_summary",
    "protection_level",
    "area_ids",
    "subdivision_name",
  ]) {
    assert.equal(key in res.existingParcelBaseline, false, `baseline must omit ${key}`);
  }
  assert.equal(res.existingParcelBaseline.parcel_id, "CAMPUS:UNHYDRATED_SCHOOL");
  assert.equal(res.existingParcelBaseline.campus_group_id, "CAMPUS:UNHYDRATED_SCHOOL");
});

test("unhydrated CAMPUS:* decision write omitting threat_stage preserves server Parcels threat_stage=5 and attention_level=act in Code.cjs", () => {
  const h = createPhase1AppsScriptHarness();
  const staffAuth = { admin_email: "staff@preservation.example.org", admin_passkey: "staff-passkey-phase1" };

  // Seed an authoritative multi-parcel CAMPUS:* row on the server with Stage 5 demolition threat -> act
  const seedResp = h.callPost({
    action: "upsert_parcel_decision",
    ...staffAuth,
    patch: {
      parcel_id: "CAMPUS:UNHYDRATED_SCHOOL",
      campus_group_id: "CAMPUS:UNHYDRATED_SCHOOL",
      hcad_num: "0111111111111",
      related_hcads: "0111111111111; 0222222222222",
      primary_address: "100 MAIN CAMPUS BLVD",
      year_built: 1924,
      designation_summary: "Protected Landmark",
      protection_level: "binding",
      significance_level: "high",
      threat_stage: 5,
      review_status: "assessed",
      advocacy_status: "active",
    },
  });
  assert.equal(seedResp.ok, true);
  assert.equal(Number(seedResp.parcel.threat_stage), 5);
  assert.equal(seedResp.parcel.attention_level, "act");

  // Simulate an unhydrated Agenda client sending a decision note via resolveSafeParcelCloudWriteFields
  const { platItem, review, parcel } = makeUnhydratedCampusFixture();
  const safe = resolveSafeParcelCloudWriteFields({
    platItem,
    review,
    assessment: { parcelId: "CAMPUS:UNHYDRATED_SCHOOL", rawCloudParcel: null, parcel },
    yearPolicy: { mode: "guarded", year: 1952 },
    threatStage: 3,
    includeBuildingName: true,
  });
  assert.equal(safe.isSharedUnhydrated, true);
  const patchToServer = {
    parcel_id: "CAMPUS:UNHYDRATED_SCHOOL",
    ...safe.patchFields,
    screening_notes: "Single-lot annex note before cloud hydration",
  };
  assert.equal("threat_stage" in patchToServer, false);
  const updateResp = h.callPost({
    action: "upsert_parcel_decision",
    ...staffAuth,
    patch: patchToServer,
  });
  assert.equal(updateResp.ok, true);
  assert.equal(Number(updateResp.parcel.threat_stage), 5);
  assert.equal(updateResp.parcel.attention_level, "act");
  assert.equal(updateResp.parcel.related_hcads, "0111111111111; 0222222222222");
  assert.equal(Number(updateResp.parcel.year_built), 1924);
  assert.equal(updateResp.parcel.primary_address, "100 MAIN CAMPUS BLVD");
});

test("resolveSafeParcelCloudWriteFields isolates non-campus Watchlist writes on unhydrated CAMPUS:* while permitting explicit campus dossiers", () => {
  const { parcel } = makeUnhydratedCampusFixture();
  const watchUnhydrated = resolveSafeParcelCloudWriteFields({
    watchProp: {
      id: "wl-single-in-unhydrated-campus",
      parcelId: "0111111111111",
      hcadAccount: "0111111111111",
      neighborhood: "Midtown",
      neighborhoodEditedByHuman: true,
    },
    assessment: {
      parcelId: "CAMPUS:UNHYDRATED_SCHOOL",
      rawCloudParcel: null,
      superNeighborhood: "Midtown",
      parcel,
    },
    yearPolicy: { mode: "guarded", year: 1952 },
    threatStage: 3,
    includeBuildingName: true,
  });
  assert.equal(watchUnhydrated.isShared, true);
  assert.equal(watchUnhydrated.isSharedUnhydrated, true);
  assert.deepEqual(watchUnhydrated.patchFields, {});
  assert.equal("hcad_num" in watchUnhydrated.existingParcelBaseline, false);

  const explicitCampusRes = resolveSafeParcelCloudWriteFields({
    watchProp: {
      id: "wl-explicit-campus-meta",
      parcelId: "CAMPUS:UNHYDRATED_SCHOOL",
      campusGroupId: "UNHYDRATED_SCHOOL",
      hcadAccount: "0111111111111, 0222222222222",
    },
    assessment: {
      parcelId: "CAMPUS:UNHYDRATED_SCHOOL",
      rawCloudParcel: null,
      parcel: { ...parcel, designation_summary: "Protected Landmark", protection_level: "binding" },
    },
    yearPolicy: { mode: "guarded", year: 1928 },
    threatStage: 4,
    includeBuildingName: true,
  });
  assert.equal(explicitCampusRes.isShared, false);
  assert.equal(explicitCampusRes.isSharedUnhydrated, false);
  assert.equal(explicitCampusRes.patchFields.primary_address, "111 SINGLE LOT ST");
  assert.equal(explicitCampusRes.patchFields.building_name, "Single Lot Outbuilding");
  assert.equal(explicitCampusRes.patchFields.year_built, 1928);
  assert.equal("threat_stage" in explicitCampusRes.patchFields, false);
  assert.equal(explicitCampusRes.patchFields.designation_summary, "Protected Landmark");
});

test("resolveSafeParcelCloudWriteFields preserves hydrated shared CAMPUS:* and uncovered-sibling cloud fields", () => {
  const hydratedCampusCloud = {
    parcel_id: "CAMPUS:SAMPLE_SCHOOL",
    hcad_num: "0111111111111",
    related_hcads: "0111111111111; 0222222222222",
    primary_address: "100 MAIN CAMPUS BLVD",
    building_name: "Historic Campus Hall",
    year_built: 1924,
    designation_summary: "Protected Landmark",
    protection_level: "binding",
  };
  const hydratedAgendaRes = resolveSafeParcelCloudWriteFields({
    platItem: { app: "2026-9901", hcad: "0111111111111" },
    review: { hcad: "0111111111111", address: "111 ANNEX LOT ST", designation: "None found" },
    assessment: {
      parcelId: "CAMPUS:SAMPLE_SCHOOL",
      rawCloudParcel: hydratedCampusCloud,
      superNeighborhood: "GREATER THIRD WARD",
      parcel: {
        designation_summary: "None found",
        protection_level: "none",
        area_ids: "area:priority:third_ward",
        subdivision_name: "SUNNYSIDE",
      },
    },
    yearPolicy: { mode: "guarded", year: 1924 },
    includeBuildingName: true,
  });
  assert.equal(hydratedAgendaRes.isShared, true);
  assert.equal(hydratedAgendaRes.isSharedUnhydrated, false);
  assert.equal(hydratedAgendaRes.patchFields.primary_address, "100 MAIN CAMPUS BLVD");
  assert.equal(hydratedAgendaRes.patchFields.building_name, "Historic Campus Hall");
  assert.equal("designation_summary" in hydratedAgendaRes.patchFields, false);
  assert.equal("area_ids" in hydratedAgendaRes.patchFields, false);

  const hydratedWatchSibling = resolveSafeParcelCloudWriteFields({
    watchProp: {
      id: "wl-single-in-sibling",
      parcelId: "0111111111111",
      hcadAccount: "0111111111111",
      neighborhood: "Midtown",
      neighborhoodEditedByHuman: true,
    },
    assessment: {
      parcelId: "0111111111111",
      rawCloudParcel: {
        parcel_id: "0111111111111",
        hcad_num: "0111111111111",
        related_hcads: "0111111111111; 0222222222222",
        primary_address: "100 MULTI LOT BLVD",
        year_built: 1920,
        designation_summary: "City historic district (Old Sixth Ward)",
        protection_level: "binding",
      },
      parcel: { designation_summary: "Good Brick Award", protection_level: "none" },
    },
    yearPolicy: { mode: "guarded", year: 1955 },
    includeBuildingName: true,
  });
  assert.equal(hydratedWatchSibling.isShared, true);
  assert.equal(hydratedWatchSibling.patchFields.year_built, 1920);
  assert.equal("designation_summary" in hydratedWatchSibling.patchFields, false);
  assert.equal("area_ids" in hydratedWatchSibling.patchFields, false);
});

test("resolveSafeParcelCloudWriteFields emits designation, area, and replace_area_ids fields on non-shared single-lot rows", () => {
  const singleLotRes = resolveSafeParcelCloudWriteFields({
    platItem: { app: "2026-9903", hcad: "0111111111111" },
    review: { hcad: "0111111111111", designation: "Good Brick Award" },
    assessment: {
      parcelId: "0111111111111",
      rawCloudParcel: {
        parcel_id: "0111111111111",
        hcad_num: "0111111111111",
        related_hcads: "0111111111111",
        designation_summary: "City historic district (Old Sixth Ward)",
        protection_level: "binding",
      },
      superNeighborhood: "OLD SIXTH WARD",
      parcel: {
        designation_summary: "Good Brick Award; City historic district (Old Sixth Ward)",
        protection_level: "binding",
        area_ids: "",
      },
    },
    yearPolicy: { mode: "guarded", year: 1923 },
    includeBuildingName: false,
  });
  assert.equal(singleLotRes.isShared, false);
  assert.equal(
    singleLotRes.patchFields.designation_summary,
    "Good Brick Award; City historic district (Old Sixth Ward)"
  );
  assert.equal(singleLotRes.patchFields.protection_level, "binding");
  assert.equal(singleLotRes.patchFields.super_neighborhood, "OLD SIXTH WARD");

  const exitedWatchRes = resolveSafeParcelCloudWriteFields({
    watchProp: {
      id: "wl-exited-area",
      parcelId: "0530390000801",
      hcadAccount: "0530390000801",
      neighborhood: "Midtown",
      neighborhoodEditedByHuman: true,
      subdivisionMatch: "SUNNYSIDE",
    },
    assessment: {
      parcelId: "0530390000801",
      rawCloudParcel: { parcel_id: "0530390000801", hcad_num: "0530390000801", subdivision_name: "SUNNYSIDE" },
      superNeighborhood: "Midtown",
      parcel: {
        hcad_num: "0530390000801",
        area_ids: "none",
        subdivision_name: "SUNNYSIDE",
        designation_summary: "",
        protection_level: "none",
      },
    },
    yearPolicy: { mode: "guarded", year: 1945 },
    includeBuildingName: true,
  });
  assert.equal(exitedWatchRes.isShared, false);
  assert.equal(exitedWatchRes.patchFields.area_ids, "");
  assert.equal(exitedWatchRes.patchFields.replace_area_ids, true);
  assert.equal(exitedWatchRes.patchFields.super_neighborhood, "Midtown");
  assert.equal("subdivision_name" in exitedWatchRes.patchFields, false);
});

test("planWatchlistOnlyCloudParcelPatch and applyOptimisticParcelCacheUpdate propagate designation downgrades and Priority Area entry/exit", () => {
  const rawCloud = normalizeParcelRecord({
    parcel_id: "0530390000301",
    hcad_num: "0530390000301",
    primary_address: "301 SAMPLE WATCH ST",
    year_built: 1935,
    designation_summary: "Protected Landmark",
    protection_level: "binding",
    area_ids: "",
  });
  const downgradedWatch = {
    id: "wl-desig-nb-edit",
    parcelId: "0530390000301",
    hcadAccount: "0530390000301",
    address: "301 SAMPLE WATCH ST",
    yearBuilt: "1935",
    designation: "Good Brick Award",
    historicDistrict: "",
    protectionLevel: "none",
    designationExplicitNone: false,
    neighborhood: "Acres Home",
  };
  const enterPlan = planWatchlistOnlyCloudParcelPatch({
    saved: downgradedWatch,
    yearPlan: { shouldSyncParcel: false, watchYearInputChanged: false, nextParcelYear: 1935 },
    watchParcelAssess: { parcelId: "0530390000301", rawCloudParcel: rawCloud, parcel: rawCloud },
    syncedParcelIds: new Set(),
    designationChanged: true,
    neighborhoodChanged: true,
  });
  assert.equal(enterPlan.patch.designation_summary, "Good Brick Award");
  assert.equal(enterPlan.patch.protection_level, "none");
  assert.equal(enterPlan.patch.area_ids, "area:priority:acres_homes");
  assert.equal(enterPlan.patch.replace_area_ids, true);

  const parcelsById = new Map([["0530390000301", rawCloud]]);
  applyOptimisticParcelCacheUpdate({
    parcelsById,
    parcelId: "0530390000301",
    patch: enterPlan.patch,
    updateYear: false,
    updatedAt: "2026-12-06T12:00:00Z",
  });
  assert.equal(parcelsById.get("0530390000301").area_ids, "area:priority:acres_homes");

  const exitPlan = planWatchlistOnlyCloudParcelPatch({
    saved: { ...downgradedWatch, neighborhood: "Midtown" },
    yearPlan: { shouldSyncParcel: false, watchYearInputChanged: false, nextParcelYear: 1935 },
    watchParcelAssess: {
      parcelId: "0530390000301",
      rawCloudParcel: parcelsById.get("0530390000301"),
      parcel: parcelsById.get("0530390000301"),
    },
    syncedParcelIds: new Set(),
    designationChanged: false,
    neighborhoodChanged: true,
  });
  assert.equal(exitPlan.patch.area_ids, "");
  assert.equal(exitPlan.patch.replace_area_ids, true);
  assert.equal(exitPlan.patch.super_neighborhood, "Midtown");

  applyOptimisticParcelCacheUpdate({
    parcelsById,
    parcelId: "0530390000301",
    patch: exitPlan.patch,
    updateYear: false,
    updatedAt: "2026-12-06T12:05:00Z",
  });
  assert.equal(parcelsById.get("0530390000301").area_ids, "none");
  assert.equal(parcelsById.get("0530390000301").contributing_status, "outside_area");
});

test("applyOptimisticParcelCacheUpdate persists none over cached subdivision_name and honors neighborhood fallback", async (t) => {
  await t.test("persists explicit none when clearing subdivision-backed tracked area", () => {
    const subdivCloud = normalizeParcelRecord({
      parcel_id: "0530390000309",
      hcad_num: "0530390000309",
      primary_address: "309 SAMPLE SUBDIV ST",
      year_built: 1948,
      subdivision_name: "Sunnyside",
      area_ids: "area:priority:sunnyside",
    });
    const subdivMap = new Map([["0530390000309", subdivCloud]]);
    applyOptimisticParcelCacheUpdate({
      parcelsById: subdivMap,
      parcelId: "0530390000309",
      patch: { area_ids: "", replace_area_ids: true, super_neighborhood: "Midtown" },
      updateYear: false,
      updatedAt: "2026-12-06T12:10:00Z",
    });
    assert.equal(subdivMap.get("0530390000309").area_ids, "none");
    assert.equal(subdivMap.get("0530390000309").contributing_status, "outside_area");
  });

  await t.test("infers tracked area from neighborhood fallback when area_ids is blank", () => {
    const cacheMap = new Map([
      [
        "0530390000802",
        normalizeParcelRecord({
          parcel_id: "0530390000802",
          hcad_num: "0530390000802",
          year_built: 1940,
          area_ids: "",
        }),
      ],
    ]);
    const nbCacheRes = applyOptimisticParcelCacheUpdate({
      parcelsById: cacheMap,
      parcelId: "0530390000802",
      patch: { neighborhood: "Acres Home" },
    });
    assert.equal(nbCacheRes.changed, true);
    assert.equal(cacheMap.get("0530390000802").area_ids, "area:priority:acres_homes");
  });
});

test("planWatchlistOnlyCloudParcelPatch omits year_built on uncached metadata edits and forwards replace_area_ids on subsequent year edits", async (t) => {
  await t.test("omits year_built on uncached metadata-only Watchlist edits", () => {
    const uncachedPlan = planWatchlistOnlyCloudParcelPatch({
      saved: {
        id: "wl-uncached",
        parcelId: "0530390000301",
        hcadAccount: "0530390000301",
        address: "301 SAMPLE WATCH ST",
        designation: "Good Brick Award",
        protectionLevel: "none",
        neighborhood: "Acres Home",
      },
      yearPlan: { shouldSyncParcel: false, watchYearInputChanged: false, nextParcelYear: 1935 },
      watchParcelAssess: {
        parcelId: "0530390000301",
        rawCloudParcel: null,
        parcel: {
          hcad_num: "0530390000301",
          related_hcads: "0530390000301",
          primary_address: "301 SAMPLE WATCH ST",
        },
      },
      syncedParcelIds: new Set(),
      designationChanged: true,
      neighborhoodChanged: true,
    });
    assert.equal("year_built" in uncachedPlan.patch, false);
    assert.equal(uncachedPlan.patch.area_ids, "area:priority:acres_homes");
  });

  await t.test("forwards replace_area_ids on subsequent year edits after human area exit", () => {
    const exitedCloud = normalizeParcelRecord({
      parcel_id: "0530390000801",
      hcad_num: "0530390000801",
      primary_address: "801 SAMPLE EXIT ST",
      year_built: 1945,
      subdivision_name: "SUNNYSIDE",
      area_ids: "none",
    });
    const subsequentYearPlan = planWatchlistOnlyCloudParcelPatch({
      saved: {
        id: "wl-exited-area",
        parcelId: "0530390000801",
        hcadAccount: "0530390000801",
        address: "801 SAMPLE EXIT ST",
        yearBuilt: "1942",
        neighborhood: "Midtown",
        neighborhoodEditedByHuman: true,
        subdivisionMatch: "SUNNYSIDE",
      },
      yearPlan: { shouldSyncParcel: true, watchYearInputChanged: true, nextParcelYear: 1942 },
      watchParcelAssess: { parcelId: "0530390000801", rawCloudParcel: exitedCloud, parcel: exitedCloud },
      syncedParcelIds: new Set(),
      designationChanged: false,
      neighborhoodChanged: false,
    });
    assert.equal(subsequentYearPlan.patch.year_built, 1942);
    assert.equal(subsequentYearPlan.patch.replace_area_ids, true);
    assert.equal(subsequentYearPlan.patch.area_ids, "");
    assert.equal("subdivision_name" in subsequentYearPlan.patch, false);
  });
});

test("Watchlist #we-nb replacement leaves area_ids empty so Code.cjs infers custom non-seed Areas rows while non-tracked exits resolve to none", () => {
  const exported = CODE_CJS;
  const customAreasById = {
    "area:priority:custom_east_end": {
      area_id: "area:priority:custom_east_end",
      name: "Custom East End",
      priority_status: "priority",
    },
  };
  const existingCloud = normalizeParcelRecord({
    parcel_id: "0530390000811",
    hcad_num: "0530390000811",
    year_built: 1945,
    subdivision_name: "Sunnyside",
    area_ids: "area:priority:acres_homes",
  });

  const customNbPlan = planWatchlistOnlyCloudParcelPatch({
    saved: {
      id: "wl-custom-area",
      parcelId: "0530390000811",
      hcadAccount: "0530390000811",
      neighborhood: "Custom East End",
      areaIds: "area:priority:acres_homes",
    },
    yearPlan: { shouldSyncParcel: false, watchYearInputChanged: false, nextParcelYear: 1945 },
    watchParcelAssess: { parcelId: "0530390000811", rawCloudParcel: existingCloud, parcel: existingCloud },
    syncedParcelIds: new Set(),
    areasById: null,
    neighborhoodChanged: true,
  });
  assert.equal(customNbPlan.patch.area_ids, "");
  assert.equal(customNbPlan.patch.replace_area_ids, true);
  assert.equal(customNbPlan.patch.super_neighborhood, "Custom East End");
  assert.equal(
    exported.resolveMergedAreaIdsServer_({
      existingAreaIds: "area:priority:acres_homes",
      patchAreaIds: customNbPlan.patch.area_ids,
      superNeighborhood: customNbPlan.patch.super_neighborhood,
      existingSubdivisionName: "Sunnyside",
      patchSubdivisionName: "",
      areasById: customAreasById,
      preserveExistingOverPatch: false,
      replaceAreaIds: customNbPlan.patch.replace_area_ids,
    }),
    "area:priority:custom_east_end"
  );

  const nonTrackedPlan = planWatchlistOnlyCloudParcelPatch({
    saved: {
      id: "wl-custom-area",
      parcelId: "0530390000811",
      hcadAccount: "0530390000811",
      neighborhood: "Midtown",
      areaIds: "area:priority:acres_homes",
    },
    yearPlan: { shouldSyncParcel: false, watchYearInputChanged: false, nextParcelYear: 1945 },
    watchParcelAssess: { parcelId: "0530390000811", rawCloudParcel: existingCloud, parcel: existingCloud },
    syncedParcelIds: new Set(),
    areasById: null,
    neighborhoodChanged: true,
  });
  assert.equal(
    exported.resolveMergedAreaIdsServer_({
      existingAreaIds: "area:priority:acres_homes",
      patchAreaIds: nonTrackedPlan.patch.area_ids,
      superNeighborhood: nonTrackedPlan.patch.super_neighborhood,
      existingSubdivisionName: "Sunnyside",
      patchSubdivisionName: "",
      areasById: customAreasById,
      preserveExistingOverPatch: false,
      replaceAreaIds: nonTrackedPlan.patch.replace_area_ids,
    }),
    "none"
  );
});

test("planWatchlistOnlyCloudParcelPatch blocks unhydrated CAMPUS:* even when narrowerAgendaSyncedParcelIds includes the parcel", () => {
  const nonCampusWatch = {
    id: "wl-noncampus-child",
    parcelId: "0111111111111",
    hcadAccount: "0111111111111",
    address: "111 SAMPLE SINGLE LOT ST",
    yearBuilt: "1945",
    designation: "Good Brick Award",
    protectionLevel: "none",
    neighborhood: "Midtown",
    neighborhoodEditedByHuman: true,
  };
  assert.equal(
    planWatchlistOnlyCloudParcelPatch({
      saved: nonCampusWatch,
      yearPlan: { shouldSyncParcel: true, watchYearInputChanged: true, nextParcelYear: 1945 },
      watchParcelAssess: {
        parcelId: "CAMPUS:SAMPLE_SCHOOL",
        rawCloudParcel: null,
        parcel: { parcel_id: "CAMPUS:SAMPLE_SCHOOL", hcad_num: "0111111111111" },
      },
      syncedParcelIds: new Set(["CAMPUS:SAMPLE_SCHOOL"]),
      narrowerAgendaSyncedParcelIds: new Set(["CAMPUS:SAMPLE_SCHOOL"]),
      designationChanged: true,
      neighborhoodChanged: true,
    }),
    null
  );
});

test("planWatchlistOnlyCloudParcelPatch and planWatchlistOptimisticMetadataPatch guard hydrated shared rows while permitting explicit campus sync", async (t) => {
  const makeCampusWatchFixture = () => ({
    singleHcadCampusCloud: normalizeParcelRecord({
      parcel_id: "CAMPUS:SAMPLE_SCHOOL",
      campus_group_id: "CAMPUS:SAMPLE_SCHOOL",
      hcad_num: "0111111111111",
      related_hcads: "0111111111111",
      primary_address: "100 MAIN CAMPUS BLVD",
      year_built: 1928,
      designation_summary: "Protected Landmark",
      protection_level: "binding",
      area_ids: "area:priority:third_ward",
    }),
    nonCampusWatch: {
      id: "wl-noncampus-child",
      parcelId: "0111111111111",
      hcadAccount: "0111111111111",
      designation: "Good Brick Award",
      protectionLevel: "none",
      neighborhood: "Midtown",
    },
  });

  await t.test("blocks non-campus Watchlist cloud parcel patch against hydrated CAMPUS:* row", () => {
    const { singleHcadCampusCloud, nonCampusWatch } = makeCampusWatchFixture();
    assert.equal(
      planWatchlistOnlyCloudParcelPatch({
        saved: nonCampusWatch,
        yearPlan: { shouldSyncParcel: true, watchYearInputChanged: true, nextParcelYear: 1945 },
        watchParcelAssess: {
          parcelId: "CAMPUS:SAMPLE_SCHOOL",
          rawCloudParcel: singleHcadCampusCloud,
          parcel: singleHcadCampusCloud,
        },
        syncedParcelIds: new Set(),
        designationChanged: true,
        neighborhoodChanged: true,
      }),
      null
    );
  });

  await t.test("blocks non-campus Watchlist optimistic metadata patch against hydrated CAMPUS:* row", () => {
    const { singleHcadCampusCloud, nonCampusWatch } = makeCampusWatchFixture();
    assert.equal(
      planWatchlistOptimisticMetadataPatch({
        saved: nonCampusWatch,
        parcelId: "CAMPUS:SAMPLE_SCHOOL",
        rawCloudParcel: singleHcadCampusCloud,
        designationChanged: true,
        neighborhoodChanged: true,
      }),
      null
    );
  });

  await t.test("permits explicit CAMPUS:* Watchlist metadata sync against hydrated CAMPUS:* row", () => {
    const { singleHcadCampusCloud, nonCampusWatch } = makeCampusWatchFixture();
    const explicitCampusPlan = planWatchlistOnlyCloudParcelPatch({
      saved: {
        ...nonCampusWatch,
        id: "wl-explicit-campus",
        parcelId: "CAMPUS:SAMPLE_SCHOOL",
        campusGroupId: "SAMPLE_SCHOOL",
      },
      yearPlan: { shouldSyncParcel: false, watchYearInputChanged: false, nextParcelYear: 1928 },
      watchParcelAssess: {
        parcelId: "CAMPUS:SAMPLE_SCHOOL",
        rawCloudParcel: singleHcadCampusCloud,
        parcel: singleHcadCampusCloud,
      },
      syncedParcelIds: new Set(),
      designationChanged: true,
      neighborhoodChanged: true,
    });
    assert.equal(explicitCampusPlan.patch.designation_summary, "Good Brick Award");
    assert.equal(explicitCampusPlan.patch.replace_area_ids, true);
    assert.equal(explicitCampusPlan.patch.area_ids, "");
  });

  await t.test("builds optimistic metadata patch for exited-area single-lot Watchlist parcel", () => {
    const optMetaPatch = planWatchlistOptimisticMetadataPatch({
      saved: {
        id: "wl-exited-area",
        parcelId: "0530390000801",
        hcadAccount: "0530390000801",
        neighborhood: "Midtown",
        designation: "Good Brick Award",
        protectionLevel: "none",
      },
      parcelId: "0530390000801",
      rawCloudParcel: normalizeParcelRecord({
        parcel_id: "0530390000801",
        hcad_num: "0530390000801",
        year_built: 1945,
        area_ids: "none",
      }),
      designationChanged: true,
      neighborhoodChanged: true,
    });
    assert.deepEqual(optMetaPatch, {
      designation_summary: "Good Brick Award",
      protection_level: "none",
      area_ids: "",
      replace_area_ids: true,
      super_neighborhood: "Midtown",
    });
  });
});

test("resolveSharedParcelHcadGuard isolates unhydrated CAMPUS:* rows without building designation or area payloads", () => {
  const { platItem, review, parcel } = makeUnhydratedCampusFixture();
  const unhydratedGuard = resolveSharedParcelHcadGuard({
    platItem,
    review,
    assessment: { parcelId: "CAMPUS:UNHYDRATED_SCHOOL", rawCloudParcel: null, parcel },
  });
  assert.equal(unhydratedGuard.isShared, true);
  assert.equal(unhydratedGuard.isSharedUnhydrated, true);
  assert.equal(unhydratedGuard.hcad_num, "");
  assert.equal(unhydratedGuard.related_hcads, "");
  assert.equal(unhydratedGuard.primary_address, "");

  const hydratedGuard = resolveSharedParcelHcadGuard({
    platItem,
    review,
    assessment: {
      parcelId: "CAMPUS:UNHYDRATED_SCHOOL",
      rawCloudParcel: {
        parcel_id: "CAMPUS:UNHYDRATED_SCHOOL",
        hcad_num: "0111111111111",
        related_hcads: "0111111111111; 0222222222222",
        primary_address: "100 MAIN CAMPUS BLVD",
      },
      parcel,
    },
  });
  assert.equal(hydratedGuard.isShared, true);
  assert.equal(hydratedGuard.isSharedUnhydrated, false);
  assert.equal(hydratedGuard.hcad_num, "0111111111111");
  assert.equal(hydratedGuard.related_hcads, "0111111111111; 0222222222222");
  assert.equal(hydratedGuard.primary_address, "100 MAIN CAMPUS BLVD");
});

test("applyPublishedOverrideYearSyncToStores omits year_built on unhydrated shared CAMPUS:* targets while allowing explicit campus overrides", async (t) => {
  const assertUnhydratedCampusOmitsYear = (isVacant, suggestedYearBuilt) => {
    const agendaPlan = applyPublishedOverrideYearSyncToStores({
      override: { hcadNum: "0111111111111", isVacant, suggestedYearBuilt },
      store: {
        capturedIt: { app: "2026-9991", hcad: "0111111111111", _cycleKey: "2026-10-15" },
        activeRev: { hcad: "0111111111111" },
        cycles: {
          "2026-10-15": {
            items: [{ app: "2026-9991", hcad: "0111111111111" }],
            reviews: { "2026-9991": { hcad: "0111111111111" } },
          },
        },
        cycleOrder: ["2026-10-15"],
        publishNowIso: "2026-12-06T12:00:00Z",
      },
      parcelContext: {
        targetParcelId: "CAMPUS:UNHYDRATED_SCHOOL",
        rawCloudParcel: null,
        agendaOwnParcelId: "0111111111111",
      },
    });
    assert.equal(agendaPlan.publishedParcelYear, undefined);
    assert.equal("year_built" in agendaPlan.patchPayload, false);

    const nonCampusWatchPlan = applyPublishedOverrideYearSyncToStores({
      override: { hcadNum: "0111111111111", isVacant, suggestedYearBuilt },
      store: {
        capturedIt: null,
        targetWp: {
          id: "wl-single-under-unhydrated-campus",
          parcelId: "0111111111111",
          hcadAccount: "0111111111111",
        },
        cycles: {},
        cycleOrder: [],
        publishNowIso: "2026-12-06T12:00:00Z",
      },
      parcelContext: {
        targetWpCompatible: true,
        targetParcelId: "CAMPUS:UNHYDRATED_SCHOOL",
        watchAssessParcelId: "CAMPUS:UNHYDRATED_SCHOOL",
        rawCloudParcel: null,
      },
    });
    assert.equal(nonCampusWatchPlan.publishedParcelYear, undefined);
    assert.equal("year_built" in nonCampusWatchPlan.patchPayload, false);
  };

  await t.test("vacant override omits year_built on unhydrated Agenda and non-campus Watchlist targets", () => {
    assertUnhydratedCampusOmitsYear(true, "");
  });

  await t.test("newer annex-year override omits year_built on unhydrated Agenda and non-campus Watchlist targets", () => {
    assertUnhydratedCampusOmitsYear(false, "1962");
  });

  await t.test("explicit campus Watchlist override on its own unhydrated CAMPUS:* row still emits year_built", () => {
    const explicitCampusPlan = applyPublishedOverrideYearSyncToStores({
      override: { hcadNum: "0111111111111", isVacant: false, suggestedYearBuilt: "1924" },
      store: {
        capturedIt: null,
        targetWp: {
          id: "wl-explicit-campus-override",
          parcelId: "CAMPUS:UNHYDRATED_SCHOOL",
          campusGroupId: "UNHYDRATED_SCHOOL",
          hcadAccount: "0111111111111",
        },
        cycles: {},
        cycleOrder: [],
        publishNowIso: "2026-12-06T12:00:00Z",
      },
      parcelContext: {
        targetWpCompatible: true,
        targetParcelId: "CAMPUS:UNHYDRATED_SCHOOL",
        watchAssessParcelId: "CAMPUS:UNHYDRATED_SCHOOL",
        rawCloudParcel: null,
      },
    });
    assert.equal(explicitCampusPlan.publishedParcelYear, 1924);
    assert.equal(explicitCampusPlan.patchPayload.year_built, 1924);
  });
});

test("unhydrated CAMPUS:* existingParcelBaseline preserves Watchlist decision columns through mergeParcelAndDecisionConcurrent", () => {
  const { platItem, review, parcel } = makeUnhydratedCampusFixture();
  const assessedCampusParcel = {
    ...parcel,
    review_status: "assessed",
    recommended_significance: "high",
    significance_level: "high",
    significance_basis: "architectural; cultural",
    contributing_override: "contributing",
    integrity: "high",
    advocacy_status: "active_advocacy",
    outcome: "",
    attention_override: "act",
    threat_stage: 5,
  };
  const safe = resolveSafeParcelCloudWriteFields({
    platItem,
    review,
    assessment: {
      parcelId: "CAMPUS:UNHYDRATED_SCHOOL",
      rawCloudParcel: null,
      parcel: assessedCampusParcel,
    },
    yearPolicy: { mode: "guarded", year: 1952 },
    threatStage: 5,
    includeBuildingName: true,
  });
  assert.equal(safe.isSharedUnhydrated, true);
  assert.deepEqual(safe.patchFields, {});
  assert.equal(safe.existingParcelBaseline.review_status, "assessed");
  assert.equal(safe.existingParcelBaseline.significance_level, "high");
  assert.equal(safe.existingParcelBaseline.advocacy_status, "active_advocacy");
  assert.equal(safe.existingParcelBaseline.attention_override, "act");
  assert.equal("hcad_num" in safe.existingParcelBaseline, false);
  assert.equal("protection_level" in safe.existingParcelBaseline, false);

  const merged = mergeParcelAndDecisionConcurrent({
    existingParcel: safe.existingParcelBaseline,
    existingDecision: null,
    patch: {
      parcel_id: "CAMPUS:UNHYDRATED_SCHOOL",
      screening_notes: "Annex note before cloud hydration",
    },
    actorRole: "staff",
    actorLabel: "Preservation Staff",
    nowIso: "2026-12-06T12:00:00Z",
  });
  assert.equal(merged.ok, true);
  assert.equal(merged.parcel.review_status, "assessed");
  assert.equal(merged.parcel.significance_level, "high");
  assert.equal(merged.parcel.advocacy_status, "active_advocacy");
  assert.equal(merged.parcel.attention_override, "act");
  assert.equal(merged.decision.screening_notes, "Annex note before cloud hydration");
});

test("unrelated Watchlist and Agenda saves preserve hydrated curated cloud area_ids despite neighborhoodEditedByHuman", () => {
  const curatedCloud = {
    parcel_id: "0530390000801",
    hcad_num: "0530390000801",
    related_hcads: "0530390000801",
    primary_address: "801 SAMPLE BLVD",
    year_built: 1954,
    area_ids: "area:candidate:boom_subdiv",
    subdivision_name: "POST OAK SECTION",
  };
  const editedWatch = {
    id: "wl-curated-area",
    parcelId: "0530390000801",
    hcadAccount: "0530390000801",
    address: "801 SAMPLE BLVD",
    yearBuilt: "1954",
    neighborhood: "Midtown",
    neighborhoodEditedByHuman: true,
    areaIds: "",
  };
  const assessment = {
    parcelId: "0530390000801",
    rawCloudParcel: curatedCloud,
    compatibleWatchProp: editedWatch,
    superNeighborhood: "Midtown",
    parcel: { ...curatedCloud, designation_summary: "", protection_level: "none" },
  };

  // Unrelated Watchlist assessment save must NOT emit replace_area_ids or wipe curated cloud area_ids
  const watchUnrelated = resolveSafeParcelCloudWriteFields({
    watchProp: editedWatch,
    assessment,
    yearPolicy: { mode: "guarded", year: 1954 },
    replaceAreaIds: false,
  });
  assert.equal(watchUnrelated.patchFields.area_ids, "area:candidate:boom_subdiv");
  assert.equal("replace_area_ids" in watchUnrelated.patchFields, false);

  // Unrelated Agenda note save must NOT emit replace_area_ids or wipe curated cloud area_ids
  const agendaUnrelated = resolveSafeParcelCloudWriteFields({
    platItem: { app: "2026-9801", hcad: "0530390000801" },
    review: { hcad: "0530390000801" },
    assessment,
    yearPolicy: { mode: "guarded", year: 1954 },
    includeWatchProp: true,
    replaceAreaIds: false,
  });
  assert.equal(agendaUnrelated.patchFields.area_ids, "area:candidate:boom_subdiv");
  assert.equal("replace_area_ids" in agendaUnrelated.patchFields, false);

  // Unrelated Watchlist-only year edit must NOT wipe curated cloud area_ids
  const watchOnlyUnrelated = planWatchlistOnlyCloudParcelPatch({
    saved: { ...editedWatch, yearBuilt: "1955" },
    yearPlan: { shouldSyncParcel: true, watchYearInputChanged: true, nextParcelYear: 1955 },
    watchParcelAssess: assessment,
    syncedParcelIds: new Set(),
    designationChanged: false,
    neighborhoodChanged: false,
  });
  assert.equal(watchOnlyUnrelated.patch.year_built, 1955);
  assert.equal("area_ids" in watchOnlyUnrelated.patch, false);
  assert.equal("replace_area_ids" in watchOnlyUnrelated.patch, false);

  // Explicit neighborhood replacement still replaces cloud area_ids cleanly
  const watchExplicitReplace = planWatchlistOnlyCloudParcelPatch({
    saved: editedWatch,
    yearPlan: { shouldSyncParcel: false, watchYearInputChanged: false, nextParcelYear: 1954 },
    watchParcelAssess: assessment,
    syncedParcelIds: new Set(),
    designationChanged: false,
    neighborhoodChanged: true,
  });
  assert.equal(watchExplicitReplace.patch.area_ids, "");
  assert.equal(watchExplicitReplace.patch.replace_area_ids, true);
});

test("unhydrated unrelated saves with neighborhoodEditedByHuman omit replace_area_ids and preserve live curated server area_ids", () => {
  const editedWatch = {
    id: "wl-unhydrated-curated",
    parcelId: "0530390000801",
    hcadAccount: "0530390000801",
    address: "801 SAMPLE BLVD",
    yearBuilt: "1955",
    neighborhood: "Midtown",
    neighborhoodEditedByHuman: true,
    subdivisionMatch: "SUNNYSIDE",
    superNeighborhoodMatch: "SUNNYSIDE",
    areaIds: "",
  };
  const unhydratedAssess = {
    parcelId: "0530390000801",
    rawCloudParcel: null,
    compatibleWatchProp: editedWatch,
    superNeighborhood: "Midtown",
    parcel: {
      parcel_id: "0530390000801",
      hcad_num: "0530390000801",
      primary_address: "801 SAMPLE BLVD",
      area_ids: "none",
      subdivision_name: "SUNNYSIDE",
      designation_summary: "",
      protection_level: "none",
    },
  };

  const watchWrite = resolveSafeParcelCloudWriteFields({
    watchProp: editedWatch,
    assessment: unhydratedAssess,
    yearPolicy: { mode: "guarded", year: 1955 },
    replaceAreaIds: false,
  });
  assert.equal("replace_area_ids" in watchWrite.patchFields, false);
  assert.equal("area_ids" in watchWrite.patchFields, false);
  assert.equal("subdivision_name" in watchWrite.patchFields, false);

  const watchOnly = planWatchlistOnlyCloudParcelPatch({
    saved: editedWatch,
    yearPlan: { shouldSyncParcel: true, watchYearInputChanged: true, nextParcelYear: 1955 },
    watchParcelAssess: unhydratedAssess,
    syncedParcelIds: new Set(),
    designationChanged: false,
    neighborhoodChanged: false,
  });
  assert.equal(watchOnly.patch.year_built, 1955);
  assert.equal("replace_area_ids" in watchOnly.patch, false);
  assert.equal("area_ids" in watchOnly.patch, false);
  assert.equal("subdivision_name" in watchOnly.patch, false);

  // Round-trip against Code.cjs confirms curated server area_ids survives while new rows avoid Sunnyside resurrection
  const existingCuratedResult = CODE_CJS.resolveMergedAreaIdsServer_({
    existingAreaIds: "area:candidate:boom_subdiv",
    patchAreaIds: watchOnly.patch.area_ids || "",
    superNeighborhood: watchOnly.patch.super_neighborhood || "",
    existingSubdivisionName: "POST OAK SECTION",
    patchSubdivisionName: watchOnly.patch.subdivision_name || "",
    areasById: null,
    preserveExistingOverPatch: false,
    replaceAreaIds: Boolean(watchOnly.patch.replace_area_ids),
  });
  assert.equal(existingCuratedResult, "area:candidate:boom_subdiv");

  const brandNewRowResult = CODE_CJS.resolveMergedAreaIdsServer_({
    existingAreaIds: "",
    patchAreaIds: watchOnly.patch.area_ids || "",
    superNeighborhood: watchOnly.patch.super_neighborhood || "",
    existingSubdivisionName: "",
    patchSubdivisionName: watchOnly.patch.subdivision_name || "",
    areasById: null,
    preserveExistingOverPatch: false,
    replaceAreaIds: Boolean(watchOnly.patch.replace_area_ids),
  });
  assert.equal(brandNewRowResult, "");
});

const EXPECTED_SHARED_SINGLE_LOT_KEYS = Object.freeze([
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
const EXPECTED_UNHYDRATED_SHARED_STRIP_KEYS = Object.freeze([
  "threat_stage",
  ...EXPECTED_SHARED_SINGLE_LOT_KEYS,
]);

test("resolveSafeParcelCloudWriteFields redacts extraPatch single-lot keys on unhydrated and hydrated shared rows and keeps guard.parcelId authoritative", () => {
  const { platItem, review, parcel } = makeUnhydratedCampusFixture();
  const noisyExtra = {
    parcel_id: "SPOOFED_PARCEL_ID",
    screening_notes: "Annex observation",
    atlas_writeback_summary: "Override published",
    review_status: "assessed",
    significance_level: "high",
    year_built: 1962,
    threat_stage: 5,
    hcad_num: "0111111111111",
    related_hcads: "0111111111111",
    primary_address: "111 ANNEX ST",
    building_name: "Annex",
    designation_summary: "None found",
    protection_level: "none",
    area_ids: "area:priority:third_ward",
    super_neighborhood: "GREATER THIRD WARD",
    neighborhood: "GREATER THIRD WARD",
    subdivision_name: "SUNNYSIDE",
    replace_area_ids: true,
  };
  const unhydratedRes = resolveSafeParcelCloudWriteFields({
    platItem,
    review,
    assessment: {
      parcelId: "CAMPUS:UNHYDRATED_SCHOOL",
      rawCloudParcel: null,
      parcel,
    },
    yearPolicy: { mode: "guarded", year: 1962 },
    threatStage: 3,
    extraPatch: noisyExtra,
  });
  assert.equal(unhydratedRes.isSharedUnhydrated, true);
  for (const k of EXPECTED_UNHYDRATED_SHARED_STRIP_KEYS) {
    assert.equal(k in unhydratedRes.patchFields, false, `unhydrated extraPatch must omit ${k}`);
  }
  assert.equal(unhydratedRes.patchFields.parcel_id, "CAMPUS:UNHYDRATED_SCHOOL");
  assert.equal(unhydratedRes.patchFields.screening_notes, "Annex observation");
  assert.equal(unhydratedRes.patchFields.atlas_writeback_summary, "Override published");
  assert.equal(unhydratedRes.patchFields.review_status, "assessed");
  assert.equal(unhydratedRes.patchFields.significance_level, "high");

  const hydratedCampus = normalizeParcelRecord({
    parcel_id: "CAMPUS:HYDRATED_SCHOOL",
    campus_group_id: "CAMPUS:HYDRATED_SCHOOL",
    hcad_num: "0111111111111",
    related_hcads: "0111111111111; 0222222222222",
    primary_address: "100 MAIN CAMPUS BLVD",
    building_name: "Historic Main Campus",
    designation_summary: "Protected Landmark",
    protection_level: "binding",
    year_built: 1924,
    threat_stage: 3,
  });
  const hydratedRes = resolveSafeParcelCloudWriteFields({
    platItem,
    review,
    assessment: {
      parcelId: "CAMPUS:HYDRATED_SCHOOL",
      rawCloudParcel: hydratedCampus,
      parcel: hydratedCampus,
    },
    yearPolicy: { mode: "guarded", year: 1924 },
    threatStage: 3,
    extraPatch: noisyExtra,
  });
  assert.equal(hydratedRes.isShared, true);
  assert.equal(hydratedRes.isSharedUnhydrated, false);
  assert.equal(hydratedRes.patchFields.parcel_id, "CAMPUS:HYDRATED_SCHOOL");
  assert.equal(hydratedRes.patchFields.primary_address, "100 MAIN CAMPUS BLVD");
  assert.equal(hydratedRes.patchFields.building_name, "Historic Main Campus");
  assert.equal(hydratedRes.patchFields.year_built, 1924);
  assert.equal("designation_summary" in hydratedRes.patchFields, false);
  assert.equal("area_ids" in hydratedRes.patchFields, false);
  assert.equal("super_neighborhood" in hydratedRes.patchFields, false);
  assert.equal("neighborhood" in hydratedRes.patchFields, false);
  assert.equal("replace_area_ids" in hydratedRes.patchFields, false);
  assert.equal(hydratedRes.patchFields.threat_stage, 5);
  assert.equal(hydratedRes.patchFields.significance_level, "high");
});

test("unhydrated non-shared Agenda and Watchlist cloud writes omit blank year_built, primary_address, and unedited empty designation", () => {
  const h = createPhase1AppsScriptHarness();
  const staffAuth = {
    admin_email: "staff@preservation.example.org",
    admin_passkey: "staff-passkey-phase1",
  };
  const seed = h.callPost({
    action: "upsert_parcel_decision",
    ...staffAuth,
    patch: {
      parcel_id: "0421000000101",
      hcad_num: "0421000000101",
      primary_address: "101 PROTECTED MAIN ST",
      year_built: 1924,
      designation_summary: "Protected Landmark (Sample House)",
      protection_level: "binding",
      threat_stage: 4,
    },
  });
  assert.equal(seed.ok, true);
  assert.equal(seed.parcel.protection_level, "binding");

  // Unhydrated Agenda note save with blank local designation and blank local year omits those fields
  const agendaUnhydrated = resolveSafeParcelCloudWriteFields({
    platItem: { app: "2026-9920", hcad: "0421000000101" },
    review: { hcad: "0421000000101", designation: UNCHECKED_DESIGNATION, yearBuilt: "" },
    assessment: {
      parcelId: "0421000000101",
      rawCloudParcel: null,
      parcel: {
        parcel_id: "0421000000101",
        hcad_num: "0421000000101",
        designation_summary: "",
        protection_level: "none",
        year_built: "",
      },
    },
    yearPolicy: { mode: "guarded", year: "" },
    designationEdited: false,
    includeBuildingName: false,
  });
  assert.equal("year_built" in agendaUnhydrated.patchFields, false);
  assert.equal("designation_summary" in agendaUnhydrated.patchFields, false);
  assert.equal("protection_level" in agendaUnhydrated.patchFields, false);

  const noteResp = h.callPost({
    action: "upsert_parcel_decision",
    ...staffAuth,
    patch: {
      parcel_id: "0421000000101",
      ...agendaUnhydrated.patchFields,
      screening_notes: "Pre-hydration note must not wipe landmark",
    },
  });
  assert.equal(noteResp.ok, true);
  assert.equal(noteResp.parcel.designation_summary, "Protected Landmark (Sample House)");
  assert.equal(noteResp.parcel.protection_level, "binding");
  assert.equal(Number(noteResp.parcel.year_built), 1924);
  assert.equal(noteResp.parcel.primary_address, "101 PROTECTED MAIN ST");

  // Explicit designation edit (including reset to "") and explicit year_built: 0 still emit
  const explicitReset = resolveSafeParcelCloudWriteFields({
    platItem: { app: "2026-9920", hcad: "0421000000101" },
    review: { hcad: "0421000000101", designation: UNCHECKED_DESIGNATION, yearBuilt: "" },
    assessment: {
      parcelId: "0421000000101",
      rawCloudParcel: null,
      parcel: { parcel_id: "0421000000101", hcad_num: "0421000000101", designation_summary: "", protection_level: "none" },
    },
    yearPolicy: { mode: "guarded", year: 0 },
    designationEdited: true,
    includeBuildingName: false,
  });
  assert.equal(explicitReset.patchFields.year_built, 0);
  assert.equal(explicitReset.patchFields.designation_summary, "");
  assert.equal(explicitReset.patchFields.protection_level, "none");

  // Unhydrated Watchlist-only patch with blank saved.address omits primary_address
  const watchNoAddr = planWatchlistOnlyCloudParcelPatch({
    saved: {
      id: "wl-no-addr",
      parcelId: "0421000000101",
      hcadAccount: "0421000000101",
      address: "",
      yearBuilt: "1925",
    },
    yearPlan: { shouldSyncParcel: true, watchYearInputChanged: true, nextParcelYear: 1925 },
    watchParcelAssess: { parcelId: "0421000000101", rawCloudParcel: null, parcel: {} },
    syncedParcelIds: new Set(),
    designationChanged: false,
    neighborhoodChanged: false,
  });
  assert.equal("primary_address" in watchNoAddr.patch, false);
});

test("unhydrated non-shared Agenda and Watchlist saves omit client-inferred area_ids so Code.cjs preserves server exits and custom areas", async (t) => {
  await t.test("Agenda unrelated save omits area_ids while preserving super_neighborhood for new-row inference", () => {
    const agendaPlan = resolveSafeParcelCloudWriteFields({
      platItem: { app: "2026-9930", hcad: "0530390000100", superN: "SUNNYSIDE" },
      review: { hcad: "0530390000100", designation: UNCHECKED_DESIGNATION },
      assessment: {
        parcelId: "0530390000100",
        rawCloudParcel: null,
        superNeighborhood: "SUNNYSIDE",
        parcel: {
          parcel_id: "0530390000100",
          hcad_num: "0530390000100",
          area_ids: "area:priority:sunnyside",
          subdivision_name: "SUNNYSIDE",
          designation_summary: "",
          protection_level: "none",
        },
      },
      yearPolicy: { mode: "guarded", year: "" },
      replaceAreaIds: false,
      includeBuildingName: false,
    });
    assert.equal("area_ids" in agendaPlan.patchFields, false);
    assert.equal(agendaPlan.patchFields.super_neighborhood, "SUNNYSIDE");
    // Code.cjs preserves live "none" exit and custom corridor while inferring Priority Area on brand-new rows
    assert.equal(
      CODE_CJS.resolveMergedAreaIdsServer_({
        existingAreaIds: "none",
        patchAreaIds: agendaPlan.patchFields.area_ids || "",
        superNeighborhood: agendaPlan.patchFields.super_neighborhood || "",
        patchSubdivisionName: agendaPlan.patchFields.subdivision_name || "",
        preserveExistingOverPatch: false,
        replaceAreaIds: false,
      }),
      "none"
    );
    assert.equal(
      CODE_CJS.resolveMergedAreaIdsServer_({
        existingAreaIds: "area:candidate:custom_corridor",
        patchAreaIds: agendaPlan.patchFields.area_ids || "",
        superNeighborhood: agendaPlan.patchFields.super_neighborhood || "",
        patchSubdivisionName: agendaPlan.patchFields.subdivision_name || "",
        preserveExistingOverPatch: false,
        replaceAreaIds: false,
      }),
      "area:candidate:custom_corridor"
    );
    assert.equal(
      CODE_CJS.resolveMergedAreaIdsServer_({
        existingAreaIds: "",
        patchAreaIds: agendaPlan.patchFields.area_ids || "",
        superNeighborhood: agendaPlan.patchFields.super_neighborhood || "",
        patchSubdivisionName: agendaPlan.patchFields.subdivision_name || "",
        preserveExistingOverPatch: false,
        replaceAreaIds: false,
      }),
      "area:priority:sunnyside"
    );
  });

  await t.test("Watchlist unrelated year save omits client-inferred area_ids while keeping explicit saved.areaIds", () => {
    const inferredOnly = planWatchlistOnlyCloudParcelPatch({
      saved: {
        id: "wl-sunnyside-unhydrated",
        parcelId: "0530390000100",
        hcadAccount: "0530390000100",
        neighborhood: "Sunnyside",
        areaIds: "",
        yearBuilt: "1949",
      },
      yearPlan: { shouldSyncParcel: true, watchYearInputChanged: true, nextParcelYear: 1949 },
      watchParcelAssess: { parcelId: "0530390000100", rawCloudParcel: null, parcel: {} },
      syncedParcelIds: new Set(),
      designationChanged: false,
      neighborhoodChanged: false,
    });
    assert.equal("area_ids" in inferredOnly.patch, false);
    assert.equal(inferredOnly.patch.super_neighborhood, "Sunnyside");

    const explicitCustom = planWatchlistOnlyCloudParcelPatch({
      saved: {
        id: "wl-custom-unhydrated",
        parcelId: "0530390000101",
        hcadAccount: "0530390000101",
        neighborhood: "Midtown",
        areaIds: "area:candidate:custom_corridor",
        yearBuilt: "1949",
      },
      yearPlan: { shouldSyncParcel: true, watchYearInputChanged: true, nextParcelYear: 1949 },
      watchParcelAssess: { parcelId: "0530390000101", rawCloudParcel: null, parcel: {} },
      syncedParcelIds: new Set(),
      designationChanged: false,
      neighborhoodChanged: false,
    });
    assert.equal(explicitCustom.patch.area_ids, "area:candidate:custom_corridor");
  });

  await t.test("unparceled_agenda targeting multi-HCAD Watchlist dossier does not inherit Watchlist neighborhoodEditedByHuman override", () => {
    const res = resolveSafeParcelCloudWriteFields({
      platItem: { app: "2026-9935", hcad: "", superN: "SUNNYSIDE" },
      review: { hcad: "" },
      assessment: {
        parcelId: "UNPARCELED:APP_2026_9935",
        rawCloudParcel: { parcel_id: "UNPARCELED:APP_2026_9935", area_ids: "" },
        compatibleWatchProp: {
          id: "wl-multi-hcad",
          hcadAccount: "0530390000101, 0530390000102",
          neighborhood: "Midtown",
          neighborhoodEditedByHuman: true,
        },
        parcelRelation: {
          relation: "unparceled_agenda",
          isDistinct: false,
          allowMetadataAndYearSync: true,
          allowAgendaToWatchYearSync: false,
        },
        superNeighborhood: "SUNNYSIDE",
        parcel: {
          parcel_id: "UNPARCELED:APP_2026_9935",
          area_ids: "area:priority:sunnyside",
          designation_summary: "",
          protection_level: "none",
        },
      },
      includeWatchProp: true,
      replaceAreaIds: false,
    });
    assert.equal("replace_area_ids" in res.patchFields, false);
    assert.equal(res.patchFields.super_neighborhood, "SUNNYSIDE");
    assert.equal(res.patchFields.area_ids, "area:priority:sunnyside");
  });
});

test("unhydrated non-campus multi-HCAD assemblages block single-lot Agenda overwrites across all write guards", async (t) => {
  const makeAssemblageFixture = () => {
    const multiWatchProp = {
      id: "wl-assemblage-noncampus",
      parcelId: "0111111000001",
      propertyName: "Sample Multi-Lot Block",
      address: "100 MAIN ST",
      hcadAccount: "0111111000001, 0111111000002",
      designation: "Protected Landmark",
      yearBuilt: "1920",
    };
    const singleLotPlat = {
      app: "2026-9901",
      hcad: "0111111000001",
      superN: "MONTROSE",
      atlas: { primaryAddress: "102 MAIN ST REAR", earliestYearBuilt: 1995 },
    };
    const singleLotReview = {
      hcad: "0111111000001",
      designation: "None found",
    };
    const assessment = resolveEffectiveParcelAssessment({
      platItem: singleLotPlat,
      review: singleLotReview,
      watchProp: multiWatchProp,
      parcelsById: new Map(),
      decisionsByParcelId: new Map(),
    });
    return { multiWatchProp, singleLotPlat, singleLotReview, assessment };
  };

  await t.test("resolveEffectiveParcelAssessment retains linkedWatchProp while keeping compatibleWatchProp null", () => {
    const { multiWatchProp, assessment } = makeAssemblageFixture();
    assert.equal(assessment.parcelId, "0111111000001");
    assert.equal(assessment.rawCloudParcel, null);
    assert.equal(assessment.parcelRelation?.relation, "shared_hcad_assemblage");
    assert.equal(assessment.compatibleWatchProp, null);
    assert.equal(assessment.linkedWatchProp, multiWatchProp);
  });

  await t.test("resolveSharedParcelHcadGuard and resolveSafeParcelCloudWriteFields treat unhydrated assemblage as shared", () => {
    const { singleLotPlat, singleLotReview, assessment } = makeAssemblageFixture();
    const guard = resolveSharedParcelHcadGuard({
      platItem: singleLotPlat,
      review: singleLotReview,
      assessment,
    });
    assert.equal(guard.isShared, true);
    assert.equal(guard.isSharedUnhydrated, true);
    assert.equal(guard.hcad_num, "");
    assert.equal(guard.related_hcads, "");
    assert.equal(guard.primary_address, "");

    const write = resolveSafeParcelCloudWriteFields({
      platItem: singleLotPlat,
      review: singleLotReview,
      assessment,
      yearPolicy: { mode: "guarded", year: 1995 },
      threatStage: 3,
      designationEdited: true,
    });
    assert.equal(write.isShared, true);
    assert.equal(write.isSharedUnhydrated, true);
    assert.deepEqual(write.patchFields, {});
    for (const key of EXPECTED_UNHYDRATED_SHARED_STRIP_KEYS) {
      assert.equal(key in write.patchFields, false);
    }
  });

  await t.test("resolveSafeAgendaCloudPatchYear and planAgendaPassiveDesignationSync protect sibling year and designation before hydration", () => {
    const { multiWatchProp, singleLotPlat, singleLotReview, assessment } = makeAssemblageFixture();
    assert.equal(
      resolveSafeAgendaCloudPatchYear({
        platItem: singleLotPlat,
        review: singleLotReview,
        assessment,
        patchYear: 1995,
      }),
      1920
    );
    const noYearWatch = { ...multiWatchProp, yearBuilt: "" };
    const noYearAssess = resolveEffectiveParcelAssessment({
      platItem: singleLotPlat,
      review: singleLotReview,
      watchProp: noYearWatch,
      parcelsById: new Map(),
      decisionsByParcelId: new Map(),
    });
    assert.equal(
      resolveSafeAgendaCloudPatchYear({
        platItem: singleLotPlat,
        review: singleLotReview,
        assessment: noYearAssess,
        patchYear: 1995,
      }),
      undefined
    );

    const desigPlan = planAgendaPassiveDesignationSync({
      platItem: singleLotPlat,
      review: singleLotReview,
      assessment,
      existingWatchProp: multiWatchProp,
      designationEdited: true,
    });
    assert.equal(desigPlan.shouldUpdateCloudCache, false);
    assert.equal(desigPlan.cloudCachePatch, null);
  });

  await t.test("full-site multi-HCAD Agenda filing covering all assemblage HCADs is not blocked as shared", () => {
    const { multiWatchProp, singleLotPlat } = makeAssemblageFixture();
    const fullSitePlat = {
      ...singleLotPlat,
      hcad: "0111111000001, 0111111000002",
    };
    const fullSiteAssess = resolveEffectiveParcelAssessment({
      platItem: fullSitePlat,
      review: { hcad: "0111111000001, 0111111000002" },
      watchProp: multiWatchProp,
      parcelsById: new Map(),
      decisionsByParcelId: new Map(),
    });
    const guard = resolveSharedParcelHcadGuard({
      platItem: fullSitePlat,
      review: { hcad: "0111111000001, 0111111000002" },
      assessment: fullSiteAssess,
    });
    assert.equal(guard.isShared, false);
    assert.equal(guard.isSharedUnhydrated, false);
    assert.equal(guard.related_hcads, "0111111000001; 0111111000002");
  });
});

test("planParcelAssessmentCommit and collectOptimisticPeerDesignationUpdates enforce store-write gating and dedup", async (t) => {
  await t.test("planParcelAssessmentCommit blocks parcel, decision, tier, and shared-field writes on unhydrated shared row without existing decision", () => {
    const sharedUnhydrated = planParcelAssessmentCommit({
      mergedParcel: { significance_level: "high", threat_stage: 3, outcome: "" },
      effectivePatch: { significance_level: "high" },
      platItem: { app: "2026-9901" },
      review: { tier: "2", tierConfirmed: true },
      linkedWp: { id: "wl-1" },
      linkedWpCompatible: true,
      isSharedUnhydrated: true,
      isParcelHydrated: false,
      hasExistingDecision: false,
      actorRole: "staff",
    });
    assert.equal(sharedUnhydrated.shouldBackfillThreatStage, false);
    assert.equal(sharedUnhydrated.shouldCacheParcel, false);
    assert.equal(sharedUnhydrated.shouldCacheDecision, false);
    assert.equal(sharedUnhydrated.shouldUpdateAgendaTier, false);
    assert.equal(sharedUnhydrated.shouldSyncLinkedWatchlistSharedFields, false);
  });

  await t.test("planParcelAssessmentCommit caches decision and maps lost outcome on unhydrated shared row with existing decision", () => {
    const sharedWithExistingDec = planParcelAssessmentCommit({
      mergedParcel: { significance_level: "moderate", threat_stage: 3, outcome: "lost" },
      effectivePatch: { outcome: "lost" },
      linkedWp: { id: "wl-1" },
      linkedWpCompatible: true,
      isSharedUnhydrated: true,
      isParcelHydrated: false,
      hasExistingDecision: true,
      actorRole: "staff",
    });
    assert.equal(sharedWithExistingDec.shouldCacheParcel, false);
    assert.equal(sharedWithExistingDec.shouldCacheDecision, true);
    assert.equal(sharedWithExistingDec.nextLinkedWatchlistTrackerStatus, "Lost");
  });

  await t.test("planParcelAssessmentCommit caches decision and unconfirms changed derived tier on unhydrated non-shared row", () => {
    const unhydratedNonShared = planParcelAssessmentCommit({
      mergedParcel: { significance_level: "high", threat_stage: 3, outcome: "" },
      effectivePatch: { significance_level: "high" },
      platItem: { app: "2026-9902" },
      review: { tier: "2", tierConfirmed: true },
      isSharedUnhydrated: false,
      isParcelHydrated: false,
      hasExistingDecision: false,
      actorRole: "staff",
    });
    assert.equal(unhydratedNonShared.shouldBackfillThreatStage, false);
    assert.equal(unhydratedNonShared.shouldRecordPendingThreatStage, false);
    assert.equal(unhydratedNonShared.shouldCacheParcel, false);
    assert.equal(unhydratedNonShared.shouldCacheDecision, true);
    assert.equal(unhydratedNonShared.shouldUpdateAgendaTier, true);
    assert.equal(unhydratedNonShared.nextDerivedTier, "1");
    assert.equal(unhydratedNonShared.nextAgendaTierConfirmed, false);
  });

  await t.test("planParcelAssessmentCommit records pending threat_stage when explicitly edited on unhydrated non-shared row", () => {
    const unhydratedExplicitThreat = planParcelAssessmentCommit({
      mergedParcel: { significance_level: "high", threat_stage: 5, outcome: "" },
      effectivePatch: { threat_stage: 5 },
      platItem: { app: "2026-9902" },
      review: { tier: "1", tierConfirmed: false },
      isSharedUnhydrated: false,
      isParcelHydrated: false,
      hasExistingDecision: false,
      actorRole: "staff",
    });
    assert.equal(unhydratedExplicitThreat.shouldBackfillThreatStage, false);
    assert.equal(unhydratedExplicitThreat.shouldRecordPendingThreatStage, true);
    assert.equal(unhydratedExplicitThreat.shouldCacheParcel, false);
  });

  await t.test("planParcelAssessmentCommit backfills threat_stage and preserves confirmation on hydrated same-tier edit", () => {
    const hydratedSameTier = planParcelAssessmentCommit({
      mergedParcel: { significance_level: "high", threat_stage: 3, outcome: "" },
      effectivePatch: { significance_level: "high" },
      platItem: { app: "2026-9903" },
      review: { tier: "1", tierConfirmed: true },
      linkedWp: { id: "wl-2" },
      linkedWpCompatible: true,
      isSharedUnhydrated: false,
      isParcelHydrated: true,
      hasExistingDecision: true,
      actorRole: "staff",
    });
    assert.equal(hydratedSameTier.shouldBackfillThreatStage, true);
    assert.equal(hydratedSameTier.shouldCacheParcel, true);
    assert.equal(hydratedSameTier.shouldCacheDecision, true);
    assert.equal(hydratedSameTier.nextAgendaTierConfirmed, true);
    assert.equal(hydratedSameTier.shouldSyncLinkedWatchlistSharedFields, true);
    assert.equal(hydratedSameTier.nextLinkedWatchlistTrackerStatus, "");
  });

  await t.test("planParcelAssessmentCommit skips Agenda tier update when post-redaction patch touches only notes", () => {
    const hydratedRedactedProtection = planParcelAssessmentCommit({
      mergedParcel: { significance_level: "high", threat_stage: 3, outcome: "" },
      effectivePatch: { screening_notes: "notes only after redaction" },
      platItem: { app: "2026-9903" },
      review: { tier: "2", tierConfirmed: true, derivedFromParcel: false },
      isSharedUnhydrated: false,
      isParcelHydrated: true,
      hasExistingDecision: true,
      actorRole: "staff",
    });
    assert.equal(hydratedRedactedProtection.shouldUpdateAgendaTier, false);
  });

  await t.test("planParcelAssessmentCommit maps saved outcome to Tier 3 and Saved tracker status", () => {
    const savedOutcome = planParcelAssessmentCommit({
      mergedParcel: { significance_level: "high", threat_stage: 6, outcome: "saved" },
      effectivePatch: { outcome: "saved" },
      linkedWp: { id: "wl-2" },
      linkedWpCompatible: true,
      isSharedUnhydrated: false,
      isParcelHydrated: true,
      hasExistingDecision: true,
      actorRole: "staff",
    });
    assert.equal(savedOutcome.nextDerivedTier, "3");
    assert.equal(savedOutcome.nextLinkedWatchlistTrackerStatus, "Saved");
  });

  await t.test("planParcelAssessmentCommit maps not_relevant outcome to Tier 4 and Archived tracker status", () => {
    const notRelevantOutcome = planParcelAssessmentCommit({
      mergedParcel: { significance_level: "not_significant", threat_stage: 6, outcome: "not_relevant" },
      effectivePatch: { outcome: "not_relevant" },
      linkedWp: { id: "wl-2" },
      linkedWpCompatible: true,
      isSharedUnhydrated: false,
      isParcelHydrated: true,
      hasExistingDecision: true,
      actorRole: "staff",
    });
    assert.equal(notRelevantOutcome.nextDerivedTier, "4");
    assert.equal(notRelevantOutcome.nextLinkedWatchlistTrackerStatus, "Archived (Tier 4)");
  });

  await t.test("collectOptimisticPeerDesignationUpdates deduplicates by parcelId and skips shared unhydrated peers", () => {
    const entries = [
      { cycleKey: "2026-10-15", appNo: "2026-9910" },
      { cycleKey: "2026-10-01", appNo: "2026-9910" },
      { cycleKey: "2026-09-17", appNo: "2026-9910" },
    ];
    const contexts = {
      "2026-10-15": {
        it: { app: "2026-9910", hcad: "0530390000101" },
        r: { hcad: "0530390000101", designation: "City Landmark", updated: "2026-12-06T12:00:00Z" },
        assessment: { parcelId: "0530390000101", rawCloudParcel: null },
      },
      "2026-10-01": {
        it: { app: "2026-9910", hcad: "" },
        r: { hcad: "", designation: "City Landmark", updated: "2026-12-06T12:00:00Z" },
        assessment: { parcelId: "UNPARCELED:APP_2026_9910", rawCloudParcel: null },
      },
      "2026-09-17": {
        it: { app: "2026-9910", hcad: "0111111000001" },
        r: { hcad: "0111111000001", designation: "None found", updated: "2026-12-06T12:00:00Z" },
        assessment: {
          parcelId: "0111111000001",
          rawCloudParcel: null,
          linkedWatchProp: { parcelId: "0111111000001", hcadAccount: "0111111000001, 0111111000002" },
        },
      },
    };
    const updates = collectOptimisticPeerDesignationUpdates({
      primaryParcelId: "0530390000101",
      primaryPatch: { designation_summary: "City Landmark", protection_level: "limited" },
      primaryUpdatedAt: "2026-12-06T12:00:00Z",
      affectedEntries: entries,
      resolveEntryContext: (e) => contexts[e.cycleKey],
    });
    assert.equal(updates.length, 2);
    assert.equal(updates[0].parcelId, "0530390000101");
    assert.equal(updates[1].parcelId, "UNPARCELED:APP_2026_9910");
    assert.equal(updates[1].patch.designation_summary, "City Landmark");
    assert.equal(updates[1].patch.protection_level, "limited");
  });
});

test("applyPublishedOverrideYearSyncToStores omits year_built on unhydrated non-campus multi-HCAD Agenda publishes", async (t) => {
  const runPublish = ({ suggestedYearBuilt = "", isVacant = false }) => {
    const capturedIt = {
      app: "2026-9940",
      hcad: "0100000000001",
      atlas: { primaryAddress: "100 MAIN ST" },
    };
    const activeRev = { hcad: "0100000000001", yearBuilt: "" };
    const multiWatch = {
      id: "wl-noncampus-assemblage",
      parcelId: "0100000000001",
      hcadAccount: "0100000000001, 0200000000002",
      yearBuilt: "",
    };
    return applyPublishedOverrideYearSyncToStores({
      override: {
        hcadNum: "0100000000001",
        isVacant,
        suggestedYearBuilt,
        publishNowIso: "2026-12-06T14:50:00Z",
      },
      store: {
        capturedIt,
        activeRev,
        targetWp: multiWatch,
        cycles: {
          "2026-10-15": {
            items: [capturedIt],
            reviews: { "2026-9940": activeRev },
          },
        },
        cycleOrder: ["2026-10-15"],
        parcelsById: new Map(),
      },
      parcelContext: {
        targetWpCompatible: false,
        agendaOwnParcelId: "0100000000001",
        targetParcelId: "0100000000001",
        rawCloudParcel: null,
      },
    });
  };

  await t.test("standing newer single-lot override omits year_built before hydration", () => {
    const res = runPublish({ suggestedYearBuilt: "1995", isVacant: false });
    assert.equal("year_built" in res.patchPayload, false);
  });

  await t.test("demolished/vacant single-lot override omits year_built before hydration", () => {
    const res = runPublish({ suggestedYearBuilt: "", isVacant: true });
    assert.equal("year_built" in res.patchPayload, false);
  });
});

test("unhydrated non-shared threat_stage omits fallback 3, retains pending explicit stage, and preserves live server Stage 5 across JS and Code.cjs", async (t) => {
  await t.test("resolveSafeParcelCloudWriteFields omits threat_stage when !rawCloud", () => {
    const unhydratedWrite = resolveSafeParcelCloudWriteFields({
      platItem: { app: "2026-9950", hcad: "0530390000501", superN: "MONTROSE" },
      review: { hcad: "0530390000501" },
      assessment: {
        parcelId: "0530390000501",
        rawCloudParcel: null,
        superNeighborhood: "MONTROSE",
        parcel: { parcel_id: "0530390000501", threat_stage: 3 },
      },
      threatStage: 3,
    });
    assert.equal(unhydratedWrite.isSharedUnhydrated, false);
    assert.equal("threat_stage" in unhydratedWrite.patchFields, false);

    const hydratedWrite = resolveSafeParcelCloudWriteFields({
      platItem: { app: "2026-9950", hcad: "0530390000501", superN: "MONTROSE" },
      review: { hcad: "0530390000501" },
      assessment: {
        parcelId: "0530390000501",
        rawCloudParcel: { parcel_id: "0530390000501", threat_stage: 5 },
        superNeighborhood: "MONTROSE",
        parcel: { parcel_id: "0530390000501", threat_stage: 5 },
      },
      threatStage: 5,
    });
    assert.equal(hydratedWrite.patchFields.threat_stage, 5);
  });

  await t.test("resolveEffectiveParcelAssessment retains pendingThreatStageByParcelId before hydration and yields to hydrated cloudParcel", () => {
    const pendingMap = new Map([["0530390000501", 5]]);
    const unhydratedAssess = resolveEffectiveParcelAssessment({
      platItem: { app: "2026-9950", hcad: "0530390000501" },
      review: { hcad: "0530390000501" },
      parcelsById: new Map(),
      decisionsByParcelId: new Map(),
      pendingThreatStageByParcelId: pendingMap,
    });
    assert.equal(unhydratedAssess.parcel.threat_stage, 5);

    const hydratedAssess = resolveEffectiveParcelAssessment({
      platItem: { app: "2026-9950", hcad: "0530390000501" },
      review: { hcad: "0530390000501" },
      parcelsById: new Map([["0530390000501", { parcel_id: "0530390000501", threat_stage: 4 }]]),
      decisionsByParcelId: new Map(),
      pendingThreatStageByParcelId: pendingMap,
    });
    assert.equal(hydratedAssess.parcel.threat_stage, 4);
  });

  await t.test("JS mergeParcelAndDecisionConcurrent and Code.cjs initialize new Agenda rows to Stage 3 and preserve existing live Stage 5", () => {
    const jsNew = mergeParcelAndDecisionConcurrent({
      existingParcel: null,
      existingDecision: null,
      patch: {
        parcel_id: "0530390000501",
        hcad_num: "0530390000501",
        latest_app_no: "2026-9950",
        significance_level: "high",
      },
      actorRole: "staff",
      nowIso: "2026-12-06T14:50:00Z",
    });
    assert.equal(jsNew.ok, true);
    assert.equal(jsNew.parcel.threat_stage, 3);

    const jsExisting = mergeParcelAndDecisionConcurrent({
      existingParcel: normalizeParcelRecord({
        parcel_id: "0530390000501",
        hcad_num: "0530390000501",
        designation_summary: "City historic district (Old Sixth Ward)",
        protection_level: "binding",
        threat_stage: 5,
      }),
      existingDecision: null,
      patch: {
        parcel_id: "0530390000501",
        latest_app_no: "2026-9950",
        significance_level: "high",
      },
      actorRole: "staff",
      nowIso: "2026-12-06T14:51:00Z",
    });
    assert.equal(jsExisting.ok, true);
    assert.equal(jsExisting.parcel.threat_stage, 5);
    assert.equal(jsExisting.parcel.attention_level, "act");

    const h = createPhase1AppsScriptHarness();
    const staffAuth = {
      admin_email: "staff@preservation.example.org",
      admin_passkey: "staff-passkey-phase1",
    };
    const seedStage5 = h.callPost({
      action: "upsert_parcel_decision",
      ...staffAuth,
      patch: {
        parcel_id: "0530390000502",
        hcad_num: "0530390000502",
        designation_summary: "City historic district (Old Sixth Ward)",
        protection_level: "binding",
        threat_stage: 5,
      },
    });
    assert.equal(seedStage5.ok, true);
    assert.equal(Number(seedStage5.parcel.threat_stage), 5);

    const gasNewBody = h.callPost({
      action: "upsert_parcel_decision",
      ...staffAuth,
      patch: {
        parcel_id: "0530390000501",
        hcad_num: "0530390000501",
        latest_app_no: "2026-9950",
        significance_level: "high",
      },
    });
    assert.equal(gasNewBody.ok, true);
    assert.equal(Number(gasNewBody.parcel.threat_stage), 3);

    const gasExistingBody = h.callPost({
      action: "upsert_parcel_decision",
      ...staffAuth,
      patch: {
        parcel_id: "0530390000502",
        latest_app_no: "2026-9950",
        significance_level: "high",
      },
    });
    assert.equal(gasExistingBody.ok, true);
    assert.equal(Number(gasExistingBody.parcel.threat_stage), 5);
    assert.equal(gasExistingBody.parcel.attention_level, "act");
  });
});

test("resolveSafeAgendaCloudPatchYear enforces parcel ownership when linkedWatchProp targets a distinct parcel", () => {
  const distinctWatch = {
    id: "wl-distinct-owner",
    parcelId: "0111111111111",
    hcadAccount: "0111111111111",
    appNo: "2026-1001",
    yearBuilt: "1920",
  };
  const unparceledPlat = { app: "2026-1001", hcad: "" };
  const unparceledAssessment = {
    parcelId: "UNPARCELED:APP_2026_1001",
    rawCloudParcel: null,
    parcelRelation: null,
  };
  assert.equal(
    resolveSafeAgendaCloudPatchYear({
      platItem: unparceledPlat,
      review: { hcad: "", yearBuilt: "1960" },
      assessment: unparceledAssessment,
      patchYear: 1960,
      linkedWatchProp: distinctWatch,
    }),
    1960
  );
  assert.equal(
    resolveSafeAgendaCloudPatchYear({
      platItem: unparceledPlat,
      review: { hcad: "", yearBuilt: "", humanEditedFields: ["yearBuilt"] },
      assessment: unparceledAssessment,
      patchYear: 0,
      linkedWatchProp: distinctWatch,
    }),
    0
  );
});

test("shared_hcad_assemblage Watchlist fallback blocks narrower/overlapping dossiers from overwriting wider Agenda parcels while permitting wider Watchlist metadata", async (t) => {
  const makeAgendaContextResolver =
    (cycles, watchProp) =>
    (ck, appNo, { includeWatchProp = false } = {}) => {
      const it = cycles[ck]?.items.find((x) => x.app === appNo);
      const r = cycles[ck]?.reviews?.[appNo];
      if (!it || !r) return null;
      return {
        it,
        r,
        assessment: resolveEffectiveParcelAssessment({
          platItem: it,
          review: r,
          watchProp: includeWatchProp ? watchProp : null,
          parcelsById: new Map(),
        }),
      };
    };

  await t.test("wider Agenda [A, B] excludes narrower Watchlist [A] from narrowerAgendaSyncedParcelIds so related_hcads and year_built are never clobbered", () => {
    const narrowerWatch = {
      id: "wl-single-111",
      parcelId: "0111111111111",
      hcadAccount: "0111111111111",
      appNo: "2026-1001",
      address: "111 Historic Ave",
      tier: "1",
      tierConfirmed: true,
      yearBuilt: "",
      yearClearedByHuman: true,
      designation: "None found",
      designationExplicitNone: true,
      neighborhood: "Montrose",
      neighborhoodEditedByHuman: true,
    };
    const widerPlat = {
      app: "2026-1001",
      hcad: "0111111111111, 0222222222222",
      superN: "SUNNYSIDE",
      atlas: { primaryAddress: "111 Historic Ave" },
    };
    const cycles = {
      "2026-12-03": {
        items: [widerPlat],
        reviews: {
          "2026-1001": {
            tier: "2",
            tierConfirmed: true,
            hcad: "0111111111111, 0222222222222",
          },
        },
      },
    };

    const syncRes = syncWatchlistPropertySaveToCycles({
      saved: narrowerWatch,
      yearPlan: { shouldSyncParcel: true, watchYearInputChanged: true, nextParcelYear: 0 },
      watchOwnParcelId: "0111111111111",
      designationChanged: true,
      cycles,
      cycleOrder: ["2026-12-03"],
      reviewerId: "Preservation Staff",
      nowIso: "2026-12-06T15:30:00Z",
      resolveAgendaContext: makeAgendaContextResolver(cycles, narrowerWatch),
    });

    assert.equal(cycles["2026-12-03"].reviews["2026-1001"].tier, "1");
    assert.equal(syncRes.narrowerAgendaSyncedParcelIds.has("0111111111111"), false);
    assert.equal(
      syncRes.resolveReviewSyncOptions({ cycleKey: "2026-12-03", appNo: "2026-1001" })
        .includeWatchProp,
      false
    );
    assert.equal(
      planWatchlistOnlyCloudParcelPatch({
        saved: narrowerWatch,
        yearPlan: { shouldSyncParcel: true, watchYearInputChanged: true, nextParcelYear: 0 },
        watchParcelAssess: resolveEffectiveParcelAssessment({
          watchProp: narrowerWatch,
          parcelsById: new Map(),
        }),
        syncedParcelIds: new Set(["0111111111111"]),
        narrowerAgendaSyncedParcelIds: syncRes.narrowerAgendaSyncedParcelIds,
        designationChanged: true,
        neighborhoodChanged: true,
      }),
      null
    );
  });

  await t.test("overlapping Agenda [A, C] excludes Watchlist [A, B] from narrowerAgendaSyncedParcelIds", () => {
    const overlapWatch = {
      id: "wl-ab",
      parcelId: "0111111111111",
      hcadAccount: "0111111111111, 0222222222222",
      appNo: "2026-1002",
      tier: "1",
      tierConfirmed: true,
      yearBuilt: "",
      yearClearedByHuman: true,
    };
    const overlapPlat = {
      app: "2026-1002",
      hcad: "0111111111111, 0333333333333",
    };
    const cycles = {
      "2026-12-03": {
        items: [overlapPlat],
        reviews: {
          "2026-1002": {
            tier: "2",
            tierConfirmed: true,
            hcad: "0111111111111, 0333333333333",
          },
        },
      },
    };
    const syncRes = syncWatchlistPropertySaveToCycles({
      saved: overlapWatch,
      yearPlan: { shouldSyncParcel: true, watchYearInputChanged: true, nextParcelYear: 0 },
      watchOwnParcelId: "0111111111111",
      cycles,
      cycleOrder: ["2026-12-03"],
      reviewerId: "Preservation Staff",
      nowIso: "2026-12-06T15:30:00Z",
      resolveAgendaContext: makeAgendaContextResolver(cycles, overlapWatch),
    });
    assert.equal(syncRes.narrowerAgendaSyncedParcelIds.has("0111111111111"), false);
  });

  await t.test("narrower single-lot Agenda [A] keeps wider Watchlist [A, B] eligible for Watchlist-only #we-desig and #we-nb fallback", () => {
    const widerWatch = {
      id: "wl-multi-ab",
      parcelId: "0111111111111",
      hcadAccount: "0111111111111, 0222222222222",
      appNo: "2026-1003",
      address: "111 Historic Block",
      tier: "1",
      tierConfirmed: true,
      designation: "None found",
      designationExplicitNone: true,
      historicDistrictClearedByHuman: true,
      neighborhood: "Montrose",
      neighborhoodEditedByHuman: true,
    };
    const narrowerPlat = {
      app: "2026-1003",
      hcad: "0111111111111",
      superN: "SUNNYSIDE",
    };
    const cycles = {
      "2026-12-03": {
        items: [narrowerPlat],
        reviews: {
          "2026-1003": { tier: "2", tierConfirmed: true, hcad: "0111111111111" },
        },
      },
    };
    const syncRes = syncWatchlistPropertySaveToCycles({
      saved: widerWatch,
      yearPlan: { shouldSyncParcel: false, watchYearInputChanged: false },
      watchOwnParcelId: "0111111111111",
      designationChanged: true,
      cycles,
      cycleOrder: ["2026-12-03"],
      reviewerId: "Preservation Staff",
      nowIso: "2026-12-06T15:30:00Z",
      resolveAgendaContext: makeAgendaContextResolver(cycles, widerWatch),
    });
    assert.equal(syncRes.narrowerAgendaSyncedParcelIds.has("0111111111111"), true);
    const plan = planWatchlistOnlyCloudParcelPatch({
      saved: widerWatch,
      yearPlan: { shouldSyncParcel: false, watchYearInputChanged: false },
      watchParcelAssess: resolveEffectiveParcelAssessment({
        watchProp: widerWatch,
        parcelsById: new Map(),
      }),
      syncedParcelIds: new Set(["0111111111111"]),
      narrowerAgendaSyncedParcelIds: syncRes.narrowerAgendaSyncedParcelIds,
      designationChanged: true,
      neighborhoodChanged: true,
    });
    assert.ok(plan);
    assert.equal(plan.patch.related_hcads, "0111111111111; 0222222222222");
    assert.equal(plan.patch.designation_summary, "None found");
    assert.equal(plan.patch.protection_level, "none");
    assert.equal(plan.patch.super_neighborhood, "Montrose");
    assert.equal(plan.patch.replace_area_ids, true);
    assert.equal(plan.patch.area_ids, "");
  });
});

test("overlapping Watchlist [B, C] on distinct parcelId B neither leaks year_built onto unhydrated parcel A [A, B] nor triggers isSharedUnhydrated redaction", () => {
  const watchBC = {
    id: "wl-bc",
    parcelId: "0000000000002",
    hcadAccount: "0000000000002, 0000000000003",
    yearBuilt: "1918",
  };
  const platAB = {
    app: "2026-9999",
    hcad: "0000000000001, 0000000000002",
    atlas: { primaryAddress: "100 LOT A ST" },
  };
  const reviewAB = {
    hcad: "0000000000001, 0000000000002",
    address: "100 LOT A ST",
    yearBuilt: "1955",
  };
  const assessA = resolveEffectiveParcelAssessment({
    platItem: platAB,
    review: reviewAB,
    watchProp: watchBC,
    parcelsById: new Map(),
  });
  assert.equal(assessA.parcelId, "0000000000001");
  assert.equal(assessA.parcelRelation?.relation, "shared_hcad_assemblage");
  assert.equal(
    resolveSafeAgendaCloudPatchYear({
      platItem: platAB,
      review: reviewAB,
      assessment: assessA,
      patchYear: 1955,
      linkedWatchProp: watchBC,
    }),
    1955
  );
  assert.equal(
    resolveSafeAgendaCloudPatchYear({
      platItem: platAB,
      review: { ...reviewAB, yearBuilt: "", humanEditedFields: ["yearBuilt"] },
      assessment: assessA,
      patchYear: 0,
      linkedWatchProp: watchBC,
    }),
    0
  );
  const guardA = resolveSharedParcelHcadGuard({
    platItem: platAB,
    review: reviewAB,
    assessment: assessA,
    linkedWatchProp: watchBC,
  });
  assert.equal(guardA.isShared, false);
  assert.equal(guardA.isSharedUnhydrated, false);
  assert.equal(guardA.related_hcads, "0000000000001; 0000000000002");

  const writeA = resolveSafeParcelCloudWriteFields({
    platItem: platAB,
    review: reviewAB,
    assessment: assessA,
    linkedWatchProp: watchBC,
    yearPolicy: { mode: "guarded", year: 1955 },
    extraPatch: { latest_app_no: "2026-9999", significance_level: "moderate" },
  });
  assert.equal(writeA.isSharedUnhydrated, false);
  assert.equal(writeA.patchFields.parcel_id, "0000000000001");
  assert.equal(writeA.patchFields.related_hcads, "0000000000001; 0000000000002");
  assert.equal(writeA.patchFields.year_built, 1955);
  assert.equal(writeA.patchFields.primary_address, "100 LOT A ST");
});

test("unhydrated non-shared year_built omission guards across write planner and Approved_Edits", async (t) => {
  const makeMultiWatch = (yearBuilt = "") => ({
    id: "wl-multi-unhyd",
    parcelId: "0111111111111",
    hcadAccount: "0111111111111, 0222222222222",
    yearBuilt,
  });

  await t.test("redacts extraPatch.year_built so blank yearPolicy stays omitted when unhydrated", () => {
    const nonSharedWrite = resolveSafeParcelCloudWriteFields({
      watchProp: {
        id: "wl-unhyd-nonshared",
        parcelId: "0111111111111",
        hcadAccount: "0111111111111, 0222222222222",
        address: "100 MULTI LOT ST",
      },
      assessment: {
        parcelId: "0111111111111",
        rawCloudParcel: null,
        parcel: { parcel_id: "0111111111111", hcad_num: "0111111111111" },
      },
      yearPolicy: { mode: "guarded", year: "" },
      extraPatch: {
        year_built: "",
        atlas_writeback_summary: "Published Vacant/Demolished suppression on 0111111111111",
      },
    });
    assert.equal(nonSharedWrite.isShared, false);
    assert.equal("year_built" in nonSharedWrite.patchFields, false);
    assert.equal(
      nonSharedWrite.patchFields.atlas_writeback_summary,
      "Published Vacant/Demolished suppression on 0111111111111"
    );
  });

  await t.test("omits year_built on unhydrated multi-HCAD standing Approved_Edits publish", () => {
    const watchMultiBlank = makeMultiWatch("");
    const pubNewerPlan = applyPublishedOverrideYearSyncToStores({
      override: {
        hcadNum: "0111111111111",
        isVacant: false,
        suggestedYearBuilt: "1955",
        publishNowIso: "2026-12-06T16:15:00Z",
      },
      store: { targetWp: watchMultiBlank },
      parcelContext: {
        targetWpCompatible: true,
        targetParcelId: "0111111111111",
        rawCloudParcel: null,
      },
    });
    assert.equal(pubNewerPlan.publishedParcelYear, undefined);
    assert.equal("year_built" in pubNewerPlan.patchPayload, false);
  });

  await t.test("omits year_built on unhydrated multi-HCAD decade-backed vacant publish", () => {
    const watchMultiDecade = makeMultiWatch("1920s");
    const pubVacantPlan = applyPublishedOverrideYearSyncToStores({
      override: {
        hcadNum: "0111111111111",
        isVacant: true,
        suggestedYearBuilt: "",
        publishNowIso: "2026-12-06T16:16:00Z",
      },
      store: { targetWp: watchMultiDecade },
      parcelContext: {
        targetWpCompatible: true,
        targetParcelId: "0111111111111",
        rawCloudParcel: null,
      },
    });
    assert.equal(pubVacantPlan.publishedParcelYear, undefined);
    assert.equal("year_built" in pubVacantPlan.patchPayload, false);
  });
});

test("resolveSafeParcelCloudWriteFields yearPolicy lazy fallback, omission, extraPatch redaction, and mode validation", async (t) => {
  await t.test("skips lazy resolveFallbackYear on isSharedUnhydrated short-circuit", () => {
    let fallbackCalled = false;
    const { platItem, review, parcel } = makeUnhydratedCampusFixture();
    const write = resolveSafeParcelCloudWriteFields({
      platItem,
      review,
      assessment: { parcelId: "CAMPUS:UNHYDRATED_SCHOOL", rawCloudParcel: null, parcel },
      yearPolicy: {
        mode: "guarded",
        resolveFallbackYear: () => {
          fallbackCalled = true;
          return 1965;
        },
      },
      extraPatch: { parcel_id: "CAMPUS:UNHYDRATED_SCHOOL", significance_level: "high" },
    });
    assert.equal(write.isSharedUnhydrated, true);
    assert.equal(fallbackCalled, false);
    assert.equal("year_built" in write.patchFields, false);
  });

  await t.test("evaluates resolveFallbackYear lazily in guarded mode when explicit year is omitted", () => {
    let fallbackCalls = 0;
    const write = resolveSafeParcelCloudWriteFields({
      watchProp: {
        id: "wl-lazy-fb",
        parcelId: "0530390000101",
        hcadAccount: "0530390000101",
        address: "101 SAMPLE ST",
      },
      assessment: {
        parcelId: "0530390000101",
        rawCloudParcel: normalizeParcelRecord({
          parcel_id: "0530390000101",
          hcad_num: "0530390000101",
          year_built: 1931,
        }),
        parcel: { parcel_id: "0530390000101", hcad_num: "0530390000101" },
      },
      yearPolicy: {
        mode: "guarded",
        resolveFallbackYear: () => {
          fallbackCalls += 1;
          return 1931;
        },
      },
      extraPatch: { parcel_id: "0530390000101", significance_level: "high" },
    });
    assert.equal(fallbackCalls, 1);
    assert.equal(write.patchFields.year_built, 1931);
  });

  await t.test("omits year_built on hydrated Agenda row when yearPolicy is omitted or resolveFallbackYear returns undefined", () => {
    const hydratedCloud = normalizeParcelRecord({
      parcel_id: "0530390000102",
      hcad_num: "0530390000102",
      primary_address: "102 HYDRATED ST",
      year_built: 1928,
    });
    const baseArgs = {
      platItem: { app: "2026-9960", hcad: "0530390000102" },
      review: { hcad: "0530390000102", yearBuilt: "" },
      assessment: {
        parcelId: "0530390000102",
        rawCloudParcel: hydratedCloud,
        parcel: hydratedCloud,
      },
      extraPatch: { parcel_id: "0530390000102", significance_level: "high" },
    };

    const omittedPolicy = resolveSafeParcelCloudWriteFields(baseArgs);
    assert.equal("year_built" in omittedPolicy.patchFields, false);

    const undefinedFallback = resolveSafeParcelCloudWriteFields({
      ...baseArgs,
      yearPolicy: { mode: "guarded", resolveFallbackYear: () => undefined },
    });
    assert.equal("year_built" in undefinedFallback.patchFields, false);
  });

  await t.test("redacts extraPatch.year_built even when yearPolicy is omitted", () => {
    const hydratedCloud = normalizeParcelRecord({
      parcel_id: "0530390000103",
      hcad_num: "0530390000103",
      year_built: 1925,
    });
    const write = resolveSafeParcelCloudWriteFields({
      platItem: { app: "2026-9961", hcad: "0530390000103" },
      review: { hcad: "0530390000103" },
      assessment: {
        parcelId: "0530390000103",
        rawCloudParcel: hydratedCloud,
        parcel: hydratedCloud,
      },
      extraPatch: { parcel_id: "0530390000103", year_built: 1999, significance_level: "high" },
    });
    assert.equal("year_built" in write.patchFields, false);
    assert.equal("year_built" in write.effectiveExtraPatch, false);
  });

  await t.test("rejects unsupported yearPolicy values eagerly including non-objects and unhydrated shared rows", () => {
    const hydratedCloud = normalizeParcelRecord({
      parcel_id: "0530390000103",
      hcad_num: "0530390000103",
      year_built: 1925,
    });
    const baseHydratedArgs = {
      platItem: { app: "2026-9961", hcad: "0530390000103" },
      review: { hcad: "0530390000103" },
      assessment: {
        parcelId: "0530390000103",
        rawCloudParcel: hydratedCloud,
        parcel: hydratedCloud,
      },
    };
    for (const invalidPolicy of [{ mode: "raw", year: 1999 }, 1950, "guarded", []]) {
      assert.throws(
        () =>
          resolveSafeParcelCloudWriteFields({
            ...baseHydratedArgs,
            yearPolicy: invalidPolicy,
          }),
        RangeError,
        `expected RangeError for invalid yearPolicy ${JSON.stringify(invalidPolicy)}`
      );
    }

    const { platItem, review, parcel } = makeUnhydratedCampusFixture();
    assert.throws(
      () =>
        resolveSafeParcelCloudWriteFields({
          platItem,
          review,
          assessment: { parcelId: "CAMPUS:UNHYDRATED_SCHOOL", rawCloudParcel: null, parcel },
          yearPolicy: { mode: "raw", year: 1965 },
        }),
      RangeError
    );
  });
});

test("resolveSafeAgendaCloudPatchYear and resolveSafeParcelCloudWriteFields guard hydrated and unhydrated CAMPUS:* years", async (t) => {
  const makeHydratedSharedCampusFixture = () => {
    const cloudShared = normalizeParcelRecord({
      parcel_id: "CAMPUS:TEST_BLOCK",
      campus_group_id: "CAMPUS:TEST_BLOCK",
      hcad_num: "0111111111111",
      related_hcads: "0111111111111; 0222222222222",
      primary_address: "100 CAMPUS WAY",
      year_built: 1920,
    });
    return {
      singleLotPlat: {
        app: "2026-9955",
        hcad: "0111111111111",
        atlas: { primaryAddress: "102 ANNEX ST", earliestYearBuilt: 1965 },
      },
      singleLotRev: { hcad: "0111111111111", yearBuilt: "" },
      assessment: {
        parcelId: "CAMPUS:TEST_BLOCK",
        rawCloudParcel: cloudShared,
        parcel: cloudShared,
      },
    };
  };

  await t.test("guarded Agenda newer standing year (1965) cannot overwrite older hydrated shared CAMPUS:* row", () => {
    const { singleLotPlat, singleLotRev, assessment } = makeHydratedSharedCampusFixture();
    let fallbackCalled = false;
    const write = resolveSafeParcelCloudWriteFields({
      platItem: singleLotPlat,
      review: singleLotRev,
      assessment,
      yearPolicy: {
        mode: "guarded",
        year: 1965,
        resolveFallbackYear: () => {
          fallbackCalled = true;
          return 1920;
        },
      },
      extraPatch: {
        parcel_id: "CAMPUS:TEST_BLOCK",
        year_built: 1965,
        significance_level: "high",
        protection_level: "none",
      },
    });
    assert.equal(fallbackCalled, false);
    assert.equal(write.isShared, true);
    assert.equal(write.patchFields.year_built, 1920);
    assert.equal("protection_level" in write.effectiveExtraPatch, false);
    assert.equal("year_built" in write.effectiveExtraPatch, false);
    assert.equal(write.effectiveExtraPatch.significance_level, "high");
  });

  await t.test("guarded Agenda explicit demolition clear (0) cannot overwrite older hydrated shared CAMPUS:* row", () => {
    const { singleLotPlat, singleLotRev, assessment } = makeHydratedSharedCampusFixture();
    let fallbackCalled = false;
    const write = resolveSafeParcelCloudWriteFields({
      platItem: singleLotPlat,
      review: singleLotRev,
      assessment,
      yearPolicy: {
        mode: "guarded",
        year: 0,
        resolveFallbackYear: () => {
          fallbackCalled = true;
          return 1920;
        },
      },
      extraPatch: {
        parcel_id: "CAMPUS:TEST_BLOCK",
        year_built: 0,
        significance_level: "high",
        protection_level: "none",
      },
    });
    assert.equal(fallbackCalled, false);
    assert.equal(write.isShared, true);
    assert.equal(write.patchFields.year_built, 1920);
    assert.equal("protection_level" in write.effectiveExtraPatch, false);
    assert.equal(write.effectiveExtraPatch.significance_level, "high");
  });

  await t.test("0-HCAD hydrated CAMPUS:* row preserves standing year against unparceled and parceled Agenda overwrites", () => {
    const zeroHcadCampus = normalizeParcelRecord({
      parcel_id: "CAMPUS:UNPARCELED_CHURCH",
      campus_group_id: "CAMPUS:UNPARCELED_CHURCH",
      hcad_num: "",
      related_hcads: "",
      primary_address: "200 CAMPUS PL",
      year_built: 1924,
    });
    const assessment = {
      parcelId: "CAMPUS:UNPARCELED_CHURCH",
      rawCloudParcel: zeroHcadCampus,
      parcel: zeroHcadCampus,
    };
    assert.equal(
      resolveSafeAgendaCloudPatchYear({
        platItem: { app: "2026-9970", hcad: "" },
        review: { hcad: "", yearBuilt: "" },
        assessment,
        patchYear: 1965,
      }),
      1924
    );
    assert.equal(
      resolveSafeAgendaCloudPatchYear({
        platItem: { app: "2026-9970", hcad: "0111111111111" },
        review: { hcad: "0111111111111", yearBuilt: "" },
        assessment,
        patchYear: 0,
      }),
      1924
    );
  });

  await t.test("1-HCAD hydrated CAMPUS:* row preserves standing year against unparceled and disjoint Agenda filings", () => {
    const oneHcadCampus = normalizeParcelRecord({
      parcel_id: "CAMPUS:SINGLE_MEMBER",
      campus_group_id: "CAMPUS:SINGLE_MEMBER",
      hcad_num: "0111111111111",
      related_hcads: "0111111111111",
      primary_address: "300 CAMPUS PL",
      year_built: 1924,
    });
    const assessment = {
      parcelId: "CAMPUS:SINGLE_MEMBER",
      rawCloudParcel: oneHcadCampus,
      parcel: oneHcadCampus,
    };
    assert.equal(
      resolveSafeAgendaCloudPatchYear({
        platItem: { app: "2026-9971", hcad: "" },
        review: { hcad: "", yearBuilt: "" },
        assessment,
        patchYear: 1965,
      }),
      1924
    );
    assert.equal(
      resolveSafeAgendaCloudPatchYear({
        platItem: { app: "2026-9972", hcad: "0222222222222" },
        review: { hcad: "0222222222222", yearBuilt: "" },
        assessment,
        patchYear: 0,
      }),
      1924
    );
  });

  await t.test("1-HCAD unhydrated CAMPUS:* row returns undefined from resolveSafeAgendaCloudPatchYear", () => {
    const campusIndex = buildCampusParcelIndex(
      new Map([
        [
          "CAMPUS:ONE_UNHYDRATED",
          {
            parcel_id: "CAMPUS:ONE_UNHYDRATED",
            campus_group_id: "CAMPUS:ONE_UNHYDRATED",
            hcad_num: "0111111111111",
            related_hcads: "0111111111111",
          },
        ],
      ])
    );
    const assessment = {
      parcelId: "CAMPUS:ONE_UNHYDRATED",
      rawCloudParcel: null,
      parcel: { parcel_id: "CAMPUS:ONE_UNHYDRATED" },
    };
    assert.equal(
      resolveSafeAgendaCloudPatchYear({
        platItem: { app: "2026-9973", hcad: "0111111111111" },
        review: { hcad: "0111111111111", yearBuilt: "" },
        assessment,
        patchYear: 1965,
        campusIndex,
      }),
      undefined
    );
    assert.equal(
      resolveSafeAgendaCloudPatchYear({
        platItem: { app: "2026-9973", hcad: "0111111111111" },
        review: { hcad: "0111111111111", yearBuilt: "" },
        assessment,
        patchYear: 0,
        campusIndex,
      }),
      undefined
    );
  });
});

test("resolveSafeParcelCloudWriteFields preserves narrower hydrated cloud years unless siteDemo proves demolition", async (t) => {
  const makeNarrowerHydratedCampusFixture = () => {
    const narrowerCampusCloud = normalizeParcelRecord({
      parcel_id: "CAMPUS:EXAMPLE",
      campus_group_id: "CAMPUS:EXAMPLE",
      hcad_num: "0111111111111",
      related_hcads: "0111111111111",
      primary_address: "100 DEMOLISHED CAMPUS ST",
      year_built: 1924,
    });
    return {
      widerPlat: {
        app: "2026-9950",
        hcad: "0111111111111, 0222222222222",
        atlas: { primaryAddress: "100 DEMOLISHED CAMPUS ST", earliestYearBuilt: 1955 },
      },
      uneditedRev: { hcad: "0111111111111, 0222222222222", yearBuilt: "" },
      assessment: {
        parcelId: "CAMPUS:EXAMPLE",
        rawCloudParcel: narrowerCampusCloud,
        parcel: narrowerCampusCloud,
      },
    };
  };

  const makeNarrowerNonCampusFixture = () => {
    const narrowerCloud = normalizeParcelRecord({
      parcel_id: "0111111111111",
      hcad_num: "0111111111111",
      related_hcads: "0111111111111",
      primary_address: "100 SINGLE LOT ST",
      year_built: 1924,
    });
    return {
      widerPlat: {
        app: "2026-9952",
        hcad: "0111111111111, 0222222222222",
        atlas: { primaryAddress: "100 SINGLE LOT ST", earliestYearBuilt: 1965 },
      },
      uneditedRev: { hcad: "0111111111111, 0222222222222", yearBuilt: "" },
      assessment: {
        parcelId: "0111111111111",
        rawCloudParcel: narrowerCloud,
        parcel: narrowerCloud,
      },
    };
  };

  await t.test("preserves narrower hydrated CAMPUS:* year when siteDemo is absent", () => {
    const { widerPlat, uneditedRev, assessment } = makeNarrowerHydratedCampusFixture();
    const write = resolveSafeParcelCloudWriteFields({
      platItem: widerPlat,
      review: uneditedRev,
      assessment,
      yearPolicy: {
        mode: "guarded",
        resolveFallbackYear: () => 1955,
        siteDemo: null,
      },
      extraPatch: { parcel_id: "CAMPUS:EXAMPLE", significance_level: "high" },
    });
    assert.equal(write.patchFields.year_built, 1924);
  });

  await t.test("preserves narrower hydrated CAMPUS:* year against non-standing strings and null when siteDemo is absent", () => {
    const { widerPlat, uneditedRev, assessment } = makeNarrowerHydratedCampusFixture();
    for (const nonStandingYear of ["1960s", "   ", "Unknown", null]) {
      const write = resolveSafeParcelCloudWriteFields({
        platItem: widerPlat,
        review: uneditedRev,
        assessment,
        yearPolicy: {
          mode: "guarded",
          year: nonStandingYear,
          siteDemo: null,
        },
        extraPatch: { parcel_id: "CAMPUS:EXAMPLE", significance_level: "high" },
      });
      assert.equal(
        write.patchFields.year_built,
        1924,
        `expected non-standing year ${JSON.stringify(nonStandingYear)} to clamp to 1924`
      );
    }
  });

  await t.test("forwards partial-demolition siteDemo on wider Agenda overlapping demolished narrower hydrated CAMPUS:* row", () => {
    const { widerPlat, uneditedRev, assessment } = makeNarrowerHydratedCampusFixture();
    const partialDemoWrite = resolveSafeParcelCloudWriteFields({
      platItem: widerPlat,
      review: uneditedRev,
      assessment,
      yearPolicy: {
        mode: "guarded",
        resolveFallbackYear: () => 1955,
        siteDemo: {
          anyDemolished: true,
          allDemolished: false,
          demolishedIds: ["0111111111111"],
          oldestRemainingYear: 1955,
        },
      },
      extraPatch: { parcel_id: "CAMPUS:EXAMPLE", significance_level: "high" },
    });
    assert.equal(partialDemoWrite.patchFields.year_built, 1955);
  });

  await t.test("forwards full-demolition siteDemo on wider Agenda overlapping demolished narrower hydrated CAMPUS:* row", () => {
    const { widerPlat, uneditedRev, assessment } = makeNarrowerHydratedCampusFixture();
    const fullDemoWrite = resolveSafeParcelCloudWriteFields({
      platItem: widerPlat,
      review: uneditedRev,
      assessment,
      yearPolicy: {
        mode: "guarded",
        resolveFallbackYear: () => 0,
        siteDemo: {
          anyDemolished: true,
          allDemolished: true,
          demolishedIds: ["0111111111111", "0222222222222"],
          oldestRemainingYear: 0,
        },
      },
      extraPatch: { parcel_id: "CAMPUS:EXAMPLE", significance_level: "high" },
    });
    assert.equal(fullDemoWrite.patchFields.year_built, 0);
  });

  await t.test("preserves narrower non-campus hydrated cloud year against guarded Agenda year when siteDemo is absent", () => {
    const { widerPlat, uneditedRev, assessment } = makeNarrowerNonCampusFixture();
    const write = resolveSafeParcelCloudWriteFields({
      platItem: widerPlat,
      review: uneditedRev,
      assessment,
      yearPolicy: {
        mode: "guarded",
        year: 1965,
        siteDemo: null,
      },
      extraPatch: {
        parcel_id: "0111111111111",
        significance_level: "high",
      },
    });
    assert.equal(write.isShared, false);
    assert.equal(write.patchFields.year_built, 1924);
  });

  await t.test("permits guarded Agenda year on narrower non-campus hydrated cloud row when siteDemo proves demolition", () => {
    const { widerPlat, uneditedRev, assessment } = makeNarrowerNonCampusFixture();
    const write = resolveSafeParcelCloudWriteFields({
      platItem: widerPlat,
      review: uneditedRev,
      assessment,
      yearPolicy: {
        mode: "guarded",
        year: 1965,
        siteDemo: {
          anyDemolished: true,
          allDemolished: false,
          demolishedIds: ["0111111111111"],
          oldestRemainingYear: 1965,
        },
      },
      extraPatch: {
        parcel_id: "0111111111111",
        significance_level: "high",
      },
    });
    assert.equal(write.isShared, false);
    assert.equal(write.patchFields.year_built, 1965);
  });
});

test("unhydrated Approved_Edits publishes omit year_built end-to-end with trusted yearPolicy", async (t) => {
  await t.test("unhydrated non-campus 2-HCAD Agenda publish omits year_built end-to-end instead of re-injecting fallback year", () => {
    const platItem = {
      app: "2026-9951",
      hcad: "0111111111111; 0222222222222",
      atlas: { primaryAddress: "100 SAMPLE BLOCK", earliestYearBuilt: 1965 },
    };
    const activeRev = { hcad: "0111111111111; 0222222222222", yearBuilt: "" };
    const assessment = resolveEffectiveParcelAssessment({
      platItem,
      review: activeRev,
      watchProp: null,
      parcelsById: new Map(),
      decisionsByParcelId: new Map(),
    });
    const plan = applyPublishedOverrideYearSyncToStores({
      override: {
        hcadNum: "0111111111111",
        isVacant: false,
        suggestedYearBuilt: "1965",
        publishNowIso: "2026-12-06T16:40:00Z",
      },
      store: { capturedIt: platItem, activeRev },
      parcelContext: {
        targetParcelId: assessment.parcelId,
        rawCloudParcel: null,
      },
    });
    assert.equal(plan.publishedParcelYear, undefined);
    assert.equal("year_built" in plan.patchPayload, false);

    const write = resolveSafeParcelCloudWriteFields({
      platItem,
      review: activeRev,
      assessment,
      effectiveHcads: ["0111111111111", "0222222222222"],
      yearPolicy: { mode: "trusted", year: plan.patchPayload.year_built },
      extraPatch: {
        parcel_id: assessment.parcelId,
        ...plan.patchPayload,
      },
    });
    assert.equal("year_built" in write.patchFields, false);
  });

  await t.test("unhydrated Watchlist multi-HCAD publish omits year_built end-to-end with trusted yearPolicy", () => {
    const watchProp = {
      id: "wl-multi-unhyd-pub",
      parcelId: "0111111111111",
      hcadAccount: "0111111111111, 0222222222222",
      yearBuilt: "",
    };
    const assessment = resolveEffectiveParcelAssessment({
      watchProp,
      parcelsById: new Map(),
      decisionsByParcelId: new Map(),
    });
    const plan = applyPublishedOverrideYearSyncToStores({
      override: {
        hcadNum: "0111111111111",
        isVacant: false,
        suggestedYearBuilt: "1965",
        publishNowIso: "2026-12-06T16:41:00Z",
      },
      store: { targetWp: watchProp },
      parcelContext: {
        targetWpCompatible: true,
        targetParcelId: assessment.parcelId,
        rawCloudParcel: null,
      },
    });
    assert.equal(plan.publishedParcelYear, undefined);
    const write = resolveSafeParcelCloudWriteFields({
      watchProp,
      assessment,
      effectiveHcads: ["0111111111111", "0222222222222"],
      yearPolicy: { mode: "trusted", year: plan.patchPayload.year_built },
      extraPatch: {
        parcel_id: assessment.parcelId,
        ...plan.patchPayload,
      },
    });
    assert.equal("year_built" in write.patchFields, false);
  });
});

test("Phase 0 Screener cloud write guards never auto-inject Staff-only parcel metaCols or backfill threat_stage", () => {
  const hydratedCloud = normalizeParcelRecord({
    parcel_id: "0180700000001",
    hcad_num: "0180700000001",
    related_hcads: "0180700000001",
    primary_address: "1807 CROCKETT ST",
    year_built: 0,
    designation_summary: "City historic district (High First Ward Historic District)",
    protection_level: "binding",
    threat_stage: 3,
  });
  const assess = resolveEffectiveParcelAssessment({
    platItem: {
      app: "2026-1760",
      hcad: "0180700000001",
      hd: "High First Ward Historic District",
      atlas: { primaryAddress: "1807 CROCKETT ST", designations: ["City historic district (High First Ward Historic District)"] },
    },
    review: { hcad: "0180700000001" },
    parcelsById: new Map([["0180700000001", hydratedCloud]]),
  });

  const scrWrite = resolveSafeParcelCloudWriteFields({
    platItem: { app: "2026-1760", hcad: "0180700000001" },
    review: { hcad: "0180700000001" },
    assessment: assess,
    yearPolicy: { mode: "trusted", year: undefined },
    threatStage: 3,
    actorRole: "screener",
    extraPatch: {
      parcel_id: "0180700000001",
      review_status: "assessed",
      recommended_outcome: "watch",
      recommended_significance: "moderate",
    },
  });
  assert.equal("threat_stage" in scrWrite.patchFields, false);
  assert.equal("designation_summary" in scrWrite.patchFields, false);
  assert.equal("protection_level" in scrWrite.patchFields, false);

  const merged = mergeParcelAndDecisionConcurrent({
    existingParcel: hydratedCloud,
    patch: scrWrite.patchFields,
    actorRole: "screener",
    actorLabel: "Screener",
    nowIso: "2026-12-08T19:00:00Z",
  });
  assert.equal(merged.ok, true, merged.error);
  assert.equal(merged.parcel.recommended_outcome, "watch");

  const scrPlan = planParcelAssessmentCommit({
    mergedParcel: merged.parcel,
    effectivePatch: scrWrite.effectiveExtraPatch,
    platItem: { app: "2026-1760" },
    review: {},
    isParcelHydrated: true,
    actorRole: "screener",
  });
  assert.equal(scrPlan.shouldBackfillThreatStage, false);

  // Explicit Undo reset to not_reviewed clears derived Agenda tier cleanly
  const resetPlan = planParcelAssessmentCommit({
    mergedParcel: { review_status: "not_reviewed", significance_level: "", outcome: "", advocacy_status: "monitoring" },
    effectivePatch: { review_status: "not_reviewed", significance_level: "", outcome: "" },
    platItem: { app: "2026-1760" },
    review: { tier: "4", tierConfirmed: true },
    isParcelHydrated: true,
    actorRole: "staff",
  });
  assert.equal(resetPlan.shouldUpdateAgendaTier, true);
  assert.equal(resetPlan.nextDerivedTier, "");
});

