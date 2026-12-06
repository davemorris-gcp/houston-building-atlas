import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  createPhase1AppsScriptHarness,
  loadPhase1AppsScriptExports,
} from "./_phase1_apps_script_harness.mjs";
import {
  CLEARED_AREA_IDS_SENTINEL,
  classifyProtectionLevel,
  computeAttentionLevel,
  explainAttentionLevel,
  inferTrackedAreaIds,
  isExplicitClearedAreaIds,
  mergeParcelAndDecisionConcurrent,
  normalizeParcelRecord,
  resolveEffectiveAreaContext,
  resolveMergedAreaIds,
} from "../../app/js/parcelMonitoringModel.js";
import {
  DESIGNATION_OPTIONS,
  resolveDesignationSelectOption,
  resolveEffectiveDesignationAndProtection,
} from "../../app/js/parcelDesignationPolicy.js";
import { resolveWatchlistSpatialAreaInputs } from "../../app/js/parcelIdentityPolicy.js";
import { resolveEffectiveParcelAssessment } from "../../app/js/monitoringWorkbenchUi.js";
import { normalizeWatchProperty } from "../../app/js/watchlistSyncHelpers.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..", "..");
const CODE_CJS = loadPhase1AppsScriptExports();
const PARITY_VECTORS = JSON.parse(
  fs.readFileSync(
    path.join(REPO_ROOT, "tests", "fixtures", "phase1_monitoring_parity_vectors.json"),
    "utf8"
  )
);

test("P0-4: shared areaInferenceVectors and resolveEffectiveParcelAssessment map Priority Area and Binding HD parcels", () => {
  const suite = PARITY_VECTORS;
  for (const vec of suite.areaInferenceVectors) {
    const areasArg = vec.useSuiteAreasById ? suite.areasById : null;
    assert.deepEqual(
      inferTrackedAreaIds({
        superNeighborhood: vec.superNeighborhood || "",
        subdivisionName: vec.subdivisionName || "",
        areasById: areasArg,
      }),
      vec.expectedAreaIds,
      `JS inferTrackedAreaIds mismatch on ${vec.id}`
    );
  }

  const thirdWardAssess = resolveEffectiveParcelAssessment({
    platItem: {
      app: "2026-9901",
      name: "Sample Third Ward Replat",
      superN: "GREATER THIRD WARD",
      hcad: "1172400000002",
      atlas: {
        primaryAddress: "3300 SAMPLE ALABAMA ST",
        earliestYearBuilt: 1955,
        superNeighborhoodMatch: "Greater Third Ward",
        designations: [],
      },
    },
    review: {},
  });
  assert.equal(thirdWardAssess.areaContext.priorityStatus, "priority");
  assert.equal(thirdWardAssess.parcel.contributing_status, "contributing");
  assert.equal(thirdWardAssess.attentionLevel, "watch");
  assert.equal(thirdWardAssess.parcel.area_ids, "area:priority:third_ward");

  const hdStandingAssess = resolveEffectiveParcelAssessment({
    platItem: {
      app: "DPV-26083840",
      name: "1323 Sample Blvd",
      hcad: "0530390000003",
      atlas: {
        primaryAddress: "1323 SAMPLE BLVD",
        earliestYearBuilt: 1923,
        designations: ["City historic district (Sample Historic District)"],
      },
    },
    review: {},
  });
  assert.equal(hdStandingAssess.parcel.protection_level, "binding");
  assert.equal(hdStandingAssess.parcel.contributing_status, "contributing");
  assert.equal(hdStandingAssess.attentionLevel, "watch");
  assert.match(hdStandingAssess.attentionExplanation, /binding COH Historic District/i);

  const hdVacantAssess = resolveEffectiveParcelAssessment({
    platItem: {
      app: "2026-9902",
      name: "Sample Vacant District Lot",
      hd: "Sample Historic District",
      hcad: "0051290000009",
      atlas: {
        primaryAddress: "1807 SAMPLE ST",
        earliestYearBuilt: 0,
        designations: ["City historic district (Sample Historic District)"],
      },
    },
    review: {},
  });
  assert.equal(hdVacantAssess.parcel.protection_level, "binding");
  assert.equal(hdVacantAssess.parcel.contributing_status, "non_contributing");
  assert.equal(hdVacantAssess.attentionLevel, "record");
});

test("Attention evaluator: Binding HD beats Priority Area at Stage 4-5, Stage 0 urgent hearing watches, and explainAttentionLevel normalizes casing/needs_research", () => {
  const suite = PARITY_VECTORS;

  const overlapStage5 = {
    parcel_id: "0530390000005",
    year_built: 1925,
    area_ids: "area:priority:third_ward",
    designation_summary: "City historic district (Sample Historic District)",
    review_status: "not_reviewed",
    significance_level: "",
    protection_level: "binding",
    threat_stage: 5,
    advocacy_status: "monitoring",
    outcome: "",
  };
  assert.equal(computeAttentionLevel(overlapStage5, { areasById: suite.areasById }), "act");
  assert.match(
    explainAttentionLevel(overlapStage5, { areasById: suite.areasById }),
    /^Act: Contributing parcel in binding COH Historic District facing Stage 5/
  );

  const stage0Hearing = {
    parcel_id: "0530390000010",
    year_built: 1923,
    designation_summary: "City historic district (Sample Historic District)",
    review_status: "not_reviewed",
    significance_level: "",
    protection_level: "binding",
    threat_stage: 0,
    advocacy_status: "monitoring",
    outcome: "",
  };
  assert.equal(
    computeAttentionLevel(stage0Hearing, {
      asOfDateCst: "2026-11-23",
      nextHearingDateCst: "2026-12-03",
    }),
    "watch"
  );
  assert.equal(
    explainAttentionLevel(stage0Hearing, {
      asOfDateCst: "2026-11-23",
      nextHearingDateCst: "2026-12-03",
    }),
    "Watch: Contributing parcel in binding COH Historic District with upcoming hearing (2026-12-03)"
  );

  assert.equal(
    explainAttentionLevel({
      parcel_id: "0530390000006",
      year_built: 1938,
      review_status: "assessed",
      significance_level: "needs_research",
      protection_level: "none",
      threat_stage: 0,
      advocacy_status: "monitoring",
    }),
    "Watch: needs research significance with no active threat filing yet"
  );
  assert.match(
    explainAttentionLevel({
      parcel_id: "0530390000007",
      year_built: 1925,
      review_status: "assessed",
      significance_level: "HIGH",
      protection_level: "BINDING",
      threat_stage: 3,
      advocacy_status: "monitoring",
    }),
    /^Watch: Binding HAHC review moderates Stage 3/
  );
});

test("Code.cjs upsert_parcel_decision infers Priority Area from super_neighborhood and preserves custom area_ids on blank follow-up", () => {
  const h = createPhase1AppsScriptHarness();
  const staffAuth = {
    admin_email: "staff@preservation.example.org",
    admin_passkey: "staff-passkey-phase1",
  };

  const inferredRes = h.callPost({
    action: "upsert_parcel_decision",
    ...staffAuth,
    patch: {
      parcel_id: "1172400000002",
      hcad_num: "1172400000002",
      primary_address: "3300 SAMPLE ALABAMA ST",
      year_built: 1955,
      super_neighborhood: "ACRES HOME",
      threat_stage: 3,
      screening_notes: "Server-inferred Priority Area check",
    },
  });
  assert.equal(inferredRes.ok, true);
  assert.equal(inferredRes.parcel.area_ids, "area:priority:acres_homes");
  assert.equal(inferredRes.parcel.contributing_status, "contributing");
  assert.equal(inferredRes.parcel.attention_level, "watch");

  const customAreaRes = h.callPost({
    action: "upsert_parcel_decision",
    ...staffAuth,
    patch: {
      parcel_id: "1172400000003",
      hcad_num: "1172400000003",
      primary_address: "3400 SAMPLE ALABAMA ST",
      year_built: 1952,
      area_ids: "area:priority:third_ward",
      threat_stage: 3,
      screening_notes: "Initial custom Priority Area assignment",
    },
  });
  assert.equal(customAreaRes.ok, true);
  assert.equal(customAreaRes.parcel.area_ids, "area:priority:third_ward");

  const blankAreaFollowup = h.callPost({
    action: "upsert_parcel_decision",
    ...staffAuth,
    patch: {
      parcel_id: "1172400000003",
      hcad_num: "1172400000003",
      area_ids: "",
      screening_notes: "Follow-up note with blank client area_ids",
    },
  });
  assert.equal(blankAreaFollowup.ok, true);
  assert.equal(blankAreaFollowup.parcel.area_ids, "area:priority:third_ward");
  assert.equal(blankAreaFollowup.parcel.contributing_status, "contributing");
  assert.equal(blankAreaFollowup.parcel.attention_level, "watch");
});

test("JS mergeParcelAndDecisionConcurrent preserves custom area_ids on blank patches and infers Priority Areas from super_neighborhood", () => {
  const jsPreserved = mergeParcelAndDecisionConcurrent({
    existingParcel: {
      parcel_id: "1172400000003",
      hcad_num: "1172400000003",
      year_built: 1952,
      area_ids: "area:priority:third_ward",
      threat_stage: 3,
    },
    patch: { parcel_id: "1172400000003", area_ids: "", screening_notes: "Keep area_ids" },
    actorRole: "staff",
    nowIso: "2026-12-06T00:00:00Z",
  });
  assert.equal(jsPreserved.ok, true);
  assert.equal(jsPreserved.parcel.area_ids, "area:priority:third_ward");

  const jsInferred = mergeParcelAndDecisionConcurrent({
    patch: {
      parcel_id: "1172400000004",
      hcad_num: "1172400000004",
      year_built: 1955,
      super_neighborhood: "ACRES HOME",
      threat_stage: 3,
    },
    actorRole: "staff",
    nowIso: "2026-12-06T00:00:00Z",
  });
  assert.equal(jsInferred.ok, true);
  assert.equal(jsInferred.parcel.area_ids, "area:priority:acres_homes");
});

test("Pipeline-role Priority Area backfill matches across JS mergeParcelAndDecisionConcurrent and Code.cjs pipeline_push_sweep_results", () => {
  const jsPipeBackfill = mergeParcelAndDecisionConcurrent({
    existingParcel: {
      parcel_id: "1172400000005",
      hcad_num: "1172400000005",
      year_built: 1950,
      area_ids: "",
      threat_stage: 2,
    },
    patch: {
      parcel_id: "1172400000005",
      super_neighborhood: "GREATER THIRD WARD",
      threat_stage: 3,
    },
    actorRole: "pipeline",
    nowIso: "2026-12-06T00:00:00Z",
  });
  assert.equal(jsPipeBackfill.ok, true);
  assert.equal(jsPipeBackfill.parcel.area_ids, "area:priority:third_ward");
  assert.equal(jsPipeBackfill.parcel.contributing_status, "contributing");
  assert.equal(jsPipeBackfill.parcel.attention_level, "watch");

  const h = createPhase1AppsScriptHarness();
  const cjsPipeRes = h.callPost({
    action: "pipeline_push_sweep_results",
    pipeline_token: "pipeline-secret-token-phase1",
    parcels: [
      {
        parcel_id: "1172400000005",
        hcad_num: "1172400000005",
        year_built: 1950,
        super_neighborhood: "GREATER THIRD WARD",
        threat_stage: 3,
      },
    ],
  });
  assert.equal(cjsPipeRes.ok, true);
  const cjsPulled = h.callPost({
    action: "pull_monitoring_state",
    admin_email: "staff@preservation.example.org",
    admin_passkey: "staff-passkey-phase1",
  });
  const pipeParcel = cjsPulled.parcels.find((p) => p.parcel_id === "1172400000005");
  assert.equal(pipeParcel.area_ids, "area:priority:third_ward");
  assert.equal(pipeParcel.contributing_status, "contributing");
  assert.equal(pipeParcel.attention_level, "watch");
});

test("Co-designated NRHP + Historic District evaluates per delimited segment across JS protectionVectors and resolveDesignationSelectOption", () => {
  for (const vec of PARITY_VECTORS.protectionVectors) {
    assert.equal(
      classifyProtectionLevel(vec.designationSummary),
      vec.expectedProtection,
      `JS classifyProtectionLevel mismatch on ${vec.id}`
    );
  }
  assert.equal(
    resolveDesignationSelectOption({
      reviewDesignation: "",
      designationState: resolveEffectiveDesignationAndProtection({
        cloudDesignation: "National Register (individual), Heights Historic District",
      }),
      validOptions: DESIGNATION_OPTIONS,
    }),
    "City historic district"
  );
  // Substantive reviewDesignation short-circuits even under custom validOptions ordering
  assert.equal(
    resolveDesignationSelectOption({
      reviewDesignation: "Good Brick Award",
      designationState: resolveEffectiveDesignationAndProtection({
        historicDistrict: "Old Sixth Ward",
      }),
      validOptions: ["Good Brick Award", "City historic district", "None found"],
    }),
    "Good Brick Award"
  );
});

test("resolveMergedAreaIds normalizes array/empty inputs across JS and Code.cjs and aligns resolveEffectiveParcelAssessment with Watchlist areaIds", () => {
  const exported = CODE_CJS;

  assert.equal(
    resolveMergedAreaIds({
      existingAreaIds: "area:priority:third_ward",
      patchAreaIds: "area:priority:sunnyside",
      preserveExistingOverPatch: true,
    }),
    "area:priority:third_ward"
  );
  assert.equal(
    exported.resolveMergedAreaIdsServer_({
      existingAreaIds: "area:priority:third_ward",
      patchAreaIds: "area:priority:sunnyside",
      preserveExistingOverPatch: true,
    }),
    "area:priority:third_ward"
  );
  assert.equal(
    resolveMergedAreaIds({
      existingAreaIds: ["area:priority:third_ward", "area:priority:third_ward"],
      patchAreaIds: ["area:priority:sunnyside"],
      preserveExistingOverPatch: false,
    }),
    "area:priority:sunnyside"
  );
  assert.equal(
    exported.resolveMergedAreaIdsServer_({
      existingAreaIds: ["area:priority:third_ward"],
      patchAreaIds: ["area:priority:sunnyside"],
      preserveExistingOverPatch: false,
    }),
    "area:priority:sunnyside"
  );
  assert.equal(
    resolveMergedAreaIds({
      existingAreaIds: [],
      patchAreaIds: [],
      superNeighborhood: "ACRES HOME",
      preserveExistingOverPatch: true,
    }),
    "area:priority:acres_homes"
  );
  assert.equal(
    exported.resolveMergedAreaIdsServer_({
      existingAreaIds: [],
      patchAreaIds: [],
      superNeighborhood: "ACRES HOME",
      preserveExistingOverPatch: true,
    }),
    "area:priority:acres_homes"
  );

  // resolveEffectiveParcelAssessment reuses Watchlist areaIds and superNeighborhoodMatch when cloudParcel is absent
  const wlCustomArea = normalizeWatchProperty({
    id: "wl-custom-area-assess",
    parcelId: "0530390000098",
    address: "1498 SAMPLE AREA ST",
    hcadAccount: "0530390000098",
    yearBuilt: "1955",
    areaIds: "area:priority:third_ward",
    neighborhood: "",
    superNeighborhoodMatch: "",
    tier: "2",
    tierConfirmed: true,
  });
  const assessCustomArea = resolveEffectiveParcelAssessment({
    platItem: null,
    watchProp: wlCustomArea,
    review: {},
  });
  assert.equal(assessCustomArea.parcel.area_ids, "area:priority:third_ward");
  assert.equal(assessCustomArea.parcel.contributing_status, "contributing");
  assert.equal(assessCustomArea.attentionLevel, "watch");

  const wlSnMatchOnly = normalizeWatchProperty({
    id: "wl-snmatch-assess",
    parcelId: "0530390000099",
    address: "1499 SAMPLE SN ST",
    hcadAccount: "0530390000099",
    yearBuilt: "1955",
    neighborhood: "",
    superNeighborhoodMatch: "GREATER THIRD WARD",
    tier: "2",
    tierConfirmed: true,
  });
  const assessSnMatch = resolveEffectiveParcelAssessment({
    platItem: null,
    watchProp: { ...wlSnMatchOnly, areaIds: "" },
    review: {},
  });
  assert.equal(assessSnMatch.parcel.area_ids, "area:priority:third_ward");
  assert.equal(assessSnMatch.parcel.contributing_status, "contributing");
});

test("Code.cjs inferTrackedAreaIdsServer_ matches JS inferTrackedAreaIds across delimited strings and arrays", () => {
  const exported = CODE_CJS;

  assert.deepEqual(
    exported.inferTrackedAreaIdsServer_(["ACRES HOME", "GREATER HEIGHTS"], "", null),
    inferTrackedAreaIds({ superNeighborhood: ["ACRES HOME", "GREATER HEIGHTS"] })
  );
  assert.deepEqual(
    exported.inferTrackedAreaIdsServer_(["ACRES HOME", "GREATER HEIGHTS"], "", null),
    ["area:priority:acres_homes"]
  );
  assert.deepEqual(
    exported.inferTrackedAreaIdsServer_("ACRES HOME,Acres Home", "", null),
    ["area:priority:acres_homes"]
  );
  assert.deepEqual(
    inferTrackedAreaIds({ superNeighborhood: "ACRES HOME,Acres Home" }),
    ["area:priority:acres_homes"]
  );
  assert.deepEqual(
    exported.inferTrackedAreaIdsServer_(["ACRES HOME,Acres Home"], "", null),
    ["area:priority:acres_homes"]
  );
  assert.deepEqual(
    inferTrackedAreaIds({ superNeighborhood: ["ACRES HOME,Acres Home"] }),
    ["area:priority:acres_homes"]
  );
  assert.deepEqual(
    exported.inferTrackedAreaIdsServer_(["toString", "constructor", "__proto__"], "", null),
    []
  );
  assert.deepEqual(exported.parseDelimitedListServer_("toString, constructor, toString"), [
    "toString",
    "constructor",
  ]);
});

test("Code.cjs CLEARED_AREA_IDS_SENTINEL and isExplicitClearedAreaIdsServer_ match parcelMonitoringModel.js 1:1", () => {
  const exported = CODE_CJS;
  assert.equal(exported.CLEARED_AREA_IDS_SENTINEL, CLEARED_AREA_IDS_SENTINEL);
  assert.equal(exported.CLEARED_AREA_IDS_SENTINEL, "none");
  for (const sample of [
    "none",
    " NONE ",
    "",
    "area:priority:third_ward",
    "area:priority:third_ward; none",
    null,
    undefined,
  ]) {
    assert.equal(
      exported.isExplicitClearedAreaIdsServer_(sample),
      isExplicitClearedAreaIds(sample),
      `isExplicitClearedAreaIds parity mismatch for ${JSON.stringify(sample)}`
    );
  }
});

test("shared areaMergeVectors maintain 1:1 parity across JS resolveMergedAreaIds and Code.cjs resolveMergedAreaIdsServer_", () => {
  const exported = CODE_CJS;
  for (const vec of PARITY_VECTORS.areaMergeVectors) {
    assert.equal(
      resolveMergedAreaIds({
        existingAreaIds: vec.existingAreaIds,
        patchAreaIds: vec.patchAreaIds,
        superNeighborhood: vec.superNeighborhood,
        existingSubdivisionName: vec.existingSubdivisionName || "",
        patchSubdivisionName: vec.patchSubdivisionName || "",
        preserveExistingOverPatch: vec.preserveExistingOverPatch,
        replaceAreaIds: vec.replaceAreaIds,
      }),
      vec.expectedAreaIds,
      `JS resolveMergedAreaIds mismatch on ${vec.id}`
    );
    assert.equal(
      exported.resolveMergedAreaIdsServer_({
        existingAreaIds: vec.existingAreaIds,
        patchAreaIds: vec.patchAreaIds,
        superNeighborhood: vec.superNeighborhood,
        existingSubdivisionName: vec.existingSubdivisionName || "",
        patchSubdivisionName: vec.patchSubdivisionName || "",
        areasById: null,
        preserveExistingOverPatch: vec.preserveExistingOverPatch,
        replaceAreaIds: vec.replaceAreaIds,
      }),
      vec.expectedAreaIds,
      `Code.cjs resolveMergedAreaIdsServer_ mismatch on ${vec.id}`
    );
  }
});

test("replace_area_ids persists none sentinel across unrelated saves, daily sweeps, and Code.cjs computeAttentionServer_", () => {
  const exported = CODE_CJS;

  const clearedSubdivMerge = mergeParcelAndDecisionConcurrent({
    existingParcel: normalizeParcelRecord({
      parcel_id: "0530390000507",
      hcad_num: "0530390000507",
      year_built: 1948,
      subdivision_name: "Sunnyside",
      area_ids: "area:priority:sunnyside",
      threat_stage: 3,
    }),
    patch: {
      parcel_id: "0530390000507",
      area_ids: "",
      replace_area_ids: true,
      super_neighborhood: "Midtown",
    },
    actorRole: "staff",
    nowIso: "2026-12-06T12:10:00Z",
  });
  assert.equal(clearedSubdivMerge.ok, true);
  assert.equal(clearedSubdivMerge.parcel.area_ids, "none");
  assert.equal(clearedSubdivMerge.parcel.contributing_status, "outside_area");

  const unrelatedAfterExit = mergeParcelAndDecisionConcurrent({
    existingParcel: clearedSubdivMerge.parcel,
    existingDecision: clearedSubdivMerge.decision,
    patch: { parcel_id: "0530390000507", screening_notes: "Follow-up note" },
    actorRole: "staff",
    nowIso: "2026-12-06T13:00:00Z",
  });
  assert.equal(unrelatedAfterExit.parcel.area_ids, "none");

  const sweepAfterExit = mergeParcelAndDecisionConcurrent({
    existingParcel: unrelatedAfterExit.parcel,
    existingDecision: unrelatedAfterExit.decision,
    patch: {
      parcel_id: "0530390000507",
      subdivision_name: "Sunnyside",
      super_neighborhood: "Sunnyside",
      threat_stage: 4,
    },
    actorRole: "pipeline",
    nowIso: "2026-12-07T12:00:00Z",
  });
  assert.equal(sweepAfterExit.parcel.area_ids, "none");
  assert.equal(sweepAfterExit.parcel.contributing_status, "outside_area");
  assert.equal(sweepAfterExit.parcel.attention_level, "record");

  assert.equal(
    exported.computeAttentionServer_(
      {
        parcel_id: "0530390000507",
        year_built: 1948,
        area_ids: "area:priority:third_ward",
        threat_stage: 3,
      },
      { "area:priority:third_ward": { area_id: "area:priority:third_ward", priority_status: "standard" } },
      "2026-12-06",
      ""
    ),
    "record"
  );
  assert.equal(
    exported.computeAttentionServer_(
      { parcel_id: "0530390000507", year_built: 1948, area_ids: "none", threat_stage: 4 },
      {},
      "2026-12-06",
      ""
    ),
    "record"
  );
});

test("resolveEffectiveAreaContext and Code.cjs area lookups stay prototype-safe and honor splitDelimiters", () => {
  const exported = CODE_CJS;

  assert.equal(
    resolveEffectiveAreaContext("toString; constructor", { "area:priority:third_ward": { priority_status: "priority" } }).priorityStatus,
    "standard"
  );
  assert.equal(
    exported.computeAttentionServer_(
      {
        parcel_id: "0530390000506",
        year_built: 1950,
        area_ids: "toString",
        threat_stage: 3,
      },
      {},
      "2026-12-06",
      ""
    ),
    "record"
  );
  assert.deepEqual(exported.parseDelimitedListServer_(["ACRES HOME,Acres Home"], false), [
    "ACRES HOME,Acres Home",
  ]);
  assert.deepEqual(exported.parseDelimitedListServer_(["ACRES HOME,Acres Home"], true), [
    "ACRES HOME",
    "Acres Home",
  ]);
});

test("explainAttentionLevel distinguishes binding COH Historic District from non-district Protected Landmark in Priority Area", () => {
  const plmInPriority = explainAttentionLevel(
    normalizeParcelRecord({
      parcel_id: "0530390000599",
      hcad_num: "0530390000599",
      year_built: 1935,
      area_ids: "area:priority:third_ward",
      designation_summary: "Protected Landmark (Sample Historic Hall)",
      protection_level: "binding",
      threat_stage: 3,
    })
  );
  assert.match(plmInPriority, /with binding Ch\. 33 protection/);
  assert.equal(/in binding COH Historic District/.test(plmInPriority), false);

  const hdParcel = explainAttentionLevel(
    normalizeParcelRecord({
      parcel_id: "0530390000598",
      hcad_num: "0530390000598",
      year_built: 1925,
      designation_summary: "City historic district (Old Sixth Ward)",
      protection_level: "binding",
      threat_stage: 3,
    })
  );
  assert.match(hdParcel, /in binding COH Historic District/);
});

test("Watchlist neighborhoodEditedByHuman suppresses static subdivisionMatch across spatial helper, normalizeWatchProperty, and resolveEffectiveParcelAssessment", () => {
  const rawProp = {
    id: "w-nb-exit-1",
    parcelId: "0530390000801",
    hcadAccount: "0530390000801",
    tier: "3",
    neighborhood: "Midtown",
    superNeighborhoodMatch: "SUNNYSIDE",
    subdivisionMatch: "SUNNYSIDE PLACE",
    neighborhoodEditedByHuman: true,
    areaIds: "area:priority:sunnyside",
    yearBuilt: "1940",
    threatStage: 3,
  };
  const spatial = resolveWatchlistSpatialAreaInputs(rawProp);
  assert.equal(spatial.suppressStatic, true);
  assert.equal(spatial.superNeighborhood, "Midtown");
  assert.equal(spatial.subdivisionName, "");
  assert.equal(spatial.explicitAreaIds, "area:priority:sunnyside");

  const norm = normalizeWatchProperty(rawProp);
  assert.equal(norm.contributingStatus, "outside_area");
  assert.equal(norm.attentionLevel, "record");

  const assess = resolveEffectiveParcelAssessment({
    watchProp: rawProp,
    parcelsById: new Map(),
  });
  assert.equal(assess.parcel.subdivision_name, "");
  assert.equal(assess.parcel.area_ids, "none");
  assert.equal(assess.parcel.contributing_status, "outside_area");
});
