import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

import { isConfidentialOwnerName } from "../../app/js/clerkSearchHelpers.js";
import {
  extractHttpUrlsFromText,
  validateExternalAtlasUrl,
} from "../../app/js/urlValidators.js";
import { parseHashToState } from "../../app/js/filterStore.js";
import { ORGANIZER_CACHE_BUST } from "../../app/js/preservationOrganizer.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..");
const APP_DIR = path.join(REPO_ROOT, "app");
const DATA_DIR = path.join(APP_DIR, "public", "data");
const ARCHETYPES_PATH = path.join(REPO_ROOT, "tests", "fixtures", "stratified_archetypes.json");

function readDataJson(name) {
  const fullPath = path.join(DATA_DIR, name);
  assert.ok(fs.existsSync(fullPath), `Expected data file to exist: ${fullPath}`);
  return JSON.parse(fs.readFileSync(fullPath, "utf8"));
}

function walkFiles(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, acc);
    } else if (entry.isFile()) {
      acc.push(full);
    }
  }
  return acc;
}

test("GitHub Pages bundle size limits (every file < 95 MB, total app/ < 980 MB)", () => {
  const files = walkFiles(APP_DIR);
  assert.ok(files.length >= 25, `Expected at least 25 files in app/, found ${files.length}`);

  const MAX_SINGLE_FILE_BYTES = 95 * 1024 * 1024;
  const MAX_TOTAL_BUNDLE_BYTES = 980 * 1024 * 1024;

  let totalBytes = 0;
  const oversized = [];
  for (const file of files) {
    const sz = fs.statSync(file).size;
    totalBytes += sz;
    if (sz >= MAX_SINGLE_FILE_BYTES) {
      oversized.push(`${path.relative(REPO_ROOT, file)} (${(sz / (1024 * 1024)).toFixed(2)} MB)`);
    }
  }

  assert.deepEqual(
    oversized,
    [],
    `Files exceeding GitHub Pages 95 MB single-file guardrail: ${oversized.join(", ")}`
  );
  assert.ok(
    totalBytes < MAX_TOTAL_BUNDLE_BYTES,
    `Total app/ bundle size ${(totalBytes / (1024 * 1024)).toFixed(2)} MB exceeds 980 MB GitHub Pages limit`
  );

  // Guardrail against local vs. GitHub Actions divergence:
  // 1) Zero git-ignored static assets inside app/public/ (which pass local Playwright but 404 on CI/Pages).
  const ignoredOut = execFileSync(
    "git",
    ["ls-files", "--others", "-i", "--exclude-standard", "app/public"],
    { cwd: REPO_ROOT, encoding: "utf8" }
  )
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  assert.deepEqual(
    ignoredOut,
    [],
    `Git-ignored static files detected inside app/public/ (causes local-vs-CI HTTP 404 skew): ${ignoredOut.join(", ")}`
  );

  // 2) Exact 1:1 parity between HoustonAtlasApp.SHIPPED_EXPORT_CACHE_SLUGS and app/public/data/export_cache/*.json
  const appJsRaw = fs.readFileSync(path.join(APP_DIR, "js", "app.js"), "utf8");
  const slugBlockMatch = appJsRaw.match(/_shippedExportCacheSlugs\s*=\s*new Set\(\[([\s\S]*?)\]\)/);
  assert.ok(slugBlockMatch, "Expected HoustonAtlasApp.SHIPPED_EXPORT_CACHE_SLUGS Set definition in app/js/app.js");
  const declaredSlugs = Array.from(slugBlockMatch[1].matchAll(/"([a-z0-9_]+)"/g), (m) => m[1]).sort();
  assert.equal(declaredSlugs.length, 24, `Expected 24 shipped COH Historic/Heritage District export_cache slugs, got ${declaredSlugs.length}`);

  const exportCacheDir = path.join(DATA_DIR, "export_cache");
  assert.ok(fs.existsSync(exportCacheDir), "app/public/data/export_cache directory must exist");
  const onDiskSlugs = fs
    .readdirSync(exportCacheDir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.slice(0, -5))
    .sort();
  assert.deepEqual(
    onDiskSlugs,
    declaredSlugs,
    "app/public/data/export_cache/*.json files must match HoustonAtlasApp.SHIPPED_EXPORT_CACHE_SLUGS 1:1"
  );

  // 3) Lockstep ES module cache-buster token (?v=...) across all app/*.html and app/js/*.js imports
  const moduleSources = [
    ...fs
      .readdirSync(APP_DIR)
      .filter((f) => f.endsWith(".html"))
      .map((f) => path.join(APP_DIR, f)),
    ...fs
      .readdirSync(path.join(APP_DIR, "js"))
      .filter((f) => f.endsWith(".js"))
      .map((f) => path.join(APP_DIR, "js", f)),
  ];
  const versionTokensByToken = new Map();
  const unversionedSpecs = [];
  const relModuleSpecRe = /(?:from|import)\s*(?:\(\s*)?["'](\.\.?\/[^"']*?\.js)(?:\?v=([^"']+))?["']/g;
  const scriptSrcRe = /<script[^>]+src=["'](\.\.?\/[^"']*?\.js)(?:\?v=([^"']+))?["']/gi;
  for (const srcPath of moduleSources) {
    const srcText = fs.readFileSync(srcPath, "utf8");
    const relPath = path.relative(REPO_ROOT, srcPath);
    for (const re of [relModuleSpecRe, scriptSrcRe]) {
      for (const m of srcText.matchAll(re)) {
        const tok = m[2];
        if (!tok) {
          unversionedSpecs.push(`${relPath} -> ${m[1]}`);
          continue;
        }
        if (!versionTokensByToken.has(tok)) versionTokensByToken.set(tok, []);
        versionTokensByToken.get(tok).push(`${relPath} -> ${m[1]}?v=${tok}`);
      }
    }
  }
  assert.deepEqual(
    unversionedSpecs,
    [],
    `Relative .js imports missing ?v= cache-buster: ${unversionedSpecs.join(", ")}`
  );
  assert.equal(
    versionTokensByToken.size,
    1,
    `All relative .js?v= specifiers across app/*.html and app/js/*.js must share one lockstep cache-buster token; found: ${JSON.stringify(
      Object.fromEntries(versionTokensByToken)
    )}`
  );
});

test("overlays.json contains all 23 GeoJSON FeatureCollections + HOLC grade summary with valid Harris County coordinates", () => {
  const overlays = readDataJson("overlays.json");
  const expectedFeatureCollections = [
    "landmarks",
    "historic_districts",
    "heritage_districts",
    "nrhp_districts",
    "thc_markers",
    "annexations",
    "good_brick_awards",
    "neighborhoods",
    "super_neighborhoods",
    "council_districts",
    "historic_wards",
    "platted_subdivisions",
    "land_use_protections",
    "historical_waterways",
    "historical_railroads",
    "lost_houston",
    "relocated_structures",
    "potential_historic_districts",
    "nrhp_properties",
    "cultural_districts",
    "red_book_1915",
    "holc_1937_zones",
    "hahc_coa_filings",
  ];

  for (const key of expectedFeatureCollections) {
    const fc = overlays[key];
    assert.ok(fc && fc.type === "FeatureCollection", `overlays.${key} must be a GeoJSON FeatureCollection`);
    assert.ok(
      Array.isArray(fc.features) && fc.features.length > 0,
      `overlays.${key} must contain at least 1 feature`
    );
  }
  assert.ok(
    overlays.holc_1937_grade_summary && typeof overlays.holc_1937_grade_summary === "object",
    "overlays.holc_1937_grade_summary must exist"
  );

  // Check COH Landmarks 3-tier classification integrity
  const landmarks = overlays.landmarks.features;
  assert.ok(landmarks.length >= 500, `Expected >= 500 COH landmarks, found ${landmarks.length}`);
  for (const feat of landmarks) {
    const tier = feat.properties?.protection_tier;
    assert.ok(
      tier === "plm" ||
        tier === "lm_in_hd" ||
        tier === "lm_waiver_vulnerable" ||
        tier === "waiver_lm" ||
        (tier === "lm_demolished" && feat.properties?.demolished === true),
      `Unexpected landmark protection_tier '${tier}' on ${feat.properties?.name}`
    );
  }
});

test("sanborn_catalog.json schema, volume_boundaries array contract, and local UT PCL WebP plate mirrors", () => {
  const catalog = readDataJson("sanborn_catalog.json");
  assert.ok(Array.isArray(catalog.volumes) && catalog.volumes.length === 16, "Expected 16 Sanborn volumes");
  assert.ok(
    Array.isArray(catalog.volume_boundaries) && catalog.volume_boundaries.length >= 20,
    "volume_boundaries must be a non-empty Array (prevents TypeError on .find/.filter)"
  );

  let verifiedLocalPlates = 0;
  for (const vol of catalog.volumes) {
    assert.ok(vol.id && (vol.era || vol.date), "Each Sanborn volume requires id and era/date");
    for (const sheet of vol.sheets || []) {
      for (const field of ["thumb_url", "preview_url"]) {
        const relImg = String(sheet[field] || "");
        if (relImg && !relImg.startsWith("http")) {
          const cleanRel = relImg.replace(/^\/+/, "");
          const candidateA = path.join(APP_DIR, cleanRel);
          const candidateB = path.join(APP_DIR, "public", cleanRel);
          assert.ok(
            fs.existsSync(candidateA) || fs.existsSync(candidateB),
            `Missing local UT PCL Sanborn WebP plate on disk (${field}): ${relImg}`
          );
          verifiedLocalPlates += 1;
        }
      }
    }
  }
  assert.ok(
    verifiedLocalPlates >= 500,
    `Expected >= 500 locally mirrored UT PCL Sanborn WebP files (252 thumbs + 252 plates), verified ${verifiedLocalPlates}`
  );
});

test("deed_restrictions_catalog.json local PDFs exist on disk", () => {
  const deeds = readDataJson("deed_restrictions_catalog.json");
  const subEntries = Array.isArray(deeds.subdivisions)
    ? deeds.subdivisions
    : Object.values(deeds.subdivisions || {});
  assert.ok(subEntries.length >= 25, `Expected >= 25 deed restriction subdivisions, got ${subEntries.length}`);

  let verifiedPdfs = 0;
  for (const sub of subEntries) {
    for (const doc of sub.documents || []) {
      const localUrl = String(doc.local_url || "");
      if (localUrl) {
        const cleanRel = localUrl.replace(/^\/+/, "");
        const candidateA = path.join(APP_DIR, cleanRel);
        const candidateB = path.join(APP_DIR, "public", cleanRel);
        assert.ok(
          fs.existsSync(candidateA) || fs.existsSync(candidateB),
          `Missing mirrored deed restriction PDF on disk: ${localUrl}`
        );
        verifiedPdfs += 1;
      }
    }
  }
  assert.ok(verifiedPdfs >= 60, `Expected >= 60 verified local deed PDFs, found ${verifiedPdfs}`);
});

test("hahc_coa_tracker.json, active_permit_alerts.json, plat_agenda_monitor.json, property_watchlist.json, and monitor_activity_log.json schemas", () => {
  const hahc = readDataJson("hahc_coa_tracker.json");
  assert.ok(hahc.current_cycle && hahc.current_cycle.agenda_pdf_url, "hahc_coa_tracker current_cycle.agenda_pdf_url required");
  assert.ok(Array.isArray(hahc.filings) && hahc.filings.length >= 300, "Expected >= 300 HAHC filings");
  assert.ok(
    hahc.district_precedents && Object.keys(hahc.district_precedents).length >= 15,
    "Expected >= 15 district precedent summaries"
  );

  const permits = readDataJson("active_permit_alerts.json");
  assert.ok(Array.isArray(permits.alerts) && permits.alerts.length >= 1, "active_permit_alerts.alerts must be non-empty");

  const plat = readDataJson("plat_agenda_monitor.json");
  assert.ok(Array.isArray(plat.items), "plat_agenda_monitor.items must be an Array");
  assert.deepEqual(plat.reviews || {}, {}, "public plat_agenda_monitor.json must not leak top-level reviews");

  const watchlist = readDataJson("property_watchlist.json");
  assert.equal(watchlist.schemaVersion, "2.0-public-stub", "public property_watchlist.json must use 2.0-public-stub schema");
  assert.equal(watchlist.requiresAuth, true, "public property_watchlist.json must declare requiresAuth: true");
  assert.equal(watchlist.primaryProperty, null, "public property_watchlist.json must not leak primaryProperty");
  assert.deepEqual(watchlist.watchedProperties, [], "public property_watchlist.json must ship empty watchedProperties stub");
  assert.ok(
    watchlist.lastSweepHealth &&
      typeof watchlist.lastSweepHealth === "object" &&
      Number.isInteger(watchlist.lastSweepHealth.totalAgencies) &&
      Array.isArray(watchlist.lastSweepHealth.failedAgencies),
    "property_watchlist.lastSweepHealth telemetry object required"
  );

  const actLog = readDataJson("monitor_activity_log.json");
  assert.equal(actLog.version, 1, "monitor_activity_log.version must be 1");
  assert.equal(actLog.retentionDays, 90, "monitor_activity_log.retentionDays must be 90");
  assert.equal(actLog.timezone, "America/Chicago", "monitor_activity_log.timezone must be America/Chicago");
  assert.match(String(actLog.generatedAt || ""), /^\d{4}-\d{2}-\d{2}T/, "monitor_activity_log.generatedAt ISO string required");
  assert.ok(Array.isArray(actLog.dailyRuns) && actLog.dailyRuns.length >= 1, "monitor_activity_log.dailyRuns must be non-empty");
  assert.ok(Array.isArray(actLog.events) && actLog.events.length >= 10, "monitor_activity_log.events must be populated");

  const validPublicStreams = new Set(["agenda", "permits"]);
  const seenEventIds = new Set();
  for (const ev of actLog.events) {
    assert.ok(ev.id && typeof ev.id === "string", "Every activity event requires string id");
    assert.equal(seenEventIds.has(ev.id), false, `Duplicate event id in monitor_activity_log.json: ${ev.id}`);
    seenEventIds.add(ev.id);
    if (ev.kind !== "watchlist_sweep_degraded") {
      assert.equal(
        validPublicStreams.has(ev.stream),
        true,
        `Private or unexpected activity event stream '${ev.stream}' leaked in public monitor_activity_log.json on ${ev.id}`
      );
    }
    assert.match(String(ev.localDate || ""), /^\d{4}-\d{2}-\d{2}$/, `Invalid localDate on ${ev.id}`);
    assert.notEqual(
      ev.watchPropertyId,
      "plat-DPV-26073533",
      `Retracted unconfirmed seed plat-DPV-26073533 must not appear in monitor_activity_log.json (${ev.id})`
    );
    const evAddrUp = String(ev.address || "").toUpperCase();
    assert.equal(
      evAddrUp.includes("2603 MILAM"),
      false,
      `Misattributed 2603 MILAM seed address must not appear in monitor_activity_log.json (${ev.id})`
    );
    assert.equal(
      evAddrUp.includes("1226 W CLAY"),
      false,
      `Retracted 1226 W CLAY seed address must not appear in monitor_activity_log.json (${ev.id})`
    );
  }
});

test("Stratified 45-Archetype Matrix covers all 15 equivalence classes with valid Harris County WGS84 coordinates", () => {
  assert.ok(fs.existsSync(ARCHETYPES_PATH), "tests/fixtures/stratified_archetypes.json must exist");
  const matrix = JSON.parse(fs.readFileSync(ARCHETYPES_PATH, "utf8"));
  assert.equal(matrix.totalClasses, 15);
  assert.equal(matrix.archetypes.length, 45);

  const byClass = new Map();
  const seenIds = new Set();
  for (const arch of matrix.archetypes) {
    assert.ok(!seenIds.has(arch.archetypeId), `Duplicate archetypeId: ${arch.archetypeId}`);
    seenIds.add(arch.archetypeId);
    byClass.set(arch.classId, (byClass.get(arch.classId) || 0) + 1);

    assert.ok(
      arch.lng >= -96.2 && arch.lng <= -94.8,
      `Archetype ${arch.archetypeId} longitude ${arch.lng} out of Harris County bounds`
    );
    assert.ok(
      arch.lat >= 29.3 && arch.lat <= 30.3,
      `Archetype ${arch.archetypeId} latitude ${arch.lat} out of Harris County bounds`
    );
    assert.ok(
      arch.deepLinkHash && arch.deepLinkHash.startsWith("#"),
      `Archetype ${arch.archetypeId} missing deepLinkHash`
    );
  }

  assert.equal(byClass.size, 15, "All 15 equivalence classes must be represented");
  for (const [cls, count] of byClass.entries()) {
    assert.equal(count, 3, `Equivalence class ${cls} must have exactly 3 archetypes, got ${count}`);
  }
});

test("All static external URLs across HTML, JS, and authoritative data catalogs pass validateExternalAtlasUrl", () => {
  const filesToScan = [
    path.join(APP_DIR, "index.html"),
    path.join(APP_DIR, "plat-monitor.html"),
    ...fs
      .readdirSync(path.join(APP_DIR, "js"))
      .filter((f) => f.endsWith(".js") && f !== "urlValidators.js")
      .map((f) => path.join(APP_DIR, "js", f)),
    path.join(DATA_DIR, "overlays.json"),
    path.join(DATA_DIR, "sanborn_catalog.json"),
    path.join(DATA_DIR, "deed_restrictions_catalog.json"),
    path.join(DATA_DIR, "hahc_coa_tracker.json"),
    path.join(DATA_DIR, "active_permit_alerts.json"),
    path.join(DATA_DIR, "plat_agenda_monitor.json"),
    path.join(DATA_DIR, "property_watchlist.json"),
    path.join(DATA_DIR, "monitor_activity_log.json"),
    path.join(DATA_DIR, "citydir_index.json"),
    path.join(DATA_DIR, "hpo_district_surveys.json"),
    path.join(DATA_DIR, "neighborhood_scorecards.json"),
    path.join(DATA_DIR, "historical_audit_queue.json"),
  ];

  const violations = [];
  let totalChecked = 0;

  for (const file of filesToScan) {
    const rel = path.relative(REPO_ROOT, file);
    const urls = extractHttpUrlsFromText(fs.readFileSync(file, "utf8"));
    for (const u of urls) {
      totalChecked += 1;
      const res = validateExternalAtlasUrl(u);
      if (!res.valid) {
        violations.push(`${rel} -> ${u} :: ${res.reason}`);
      }
    }
  }

  assert.ok(totalChecked >= 250, `Expected to scan >= 250 static external URLs, scanned ${totalChecked}`);
  assert.deepEqual(
    violations,
    [],
    `Found static external URL pattern violations:\n${violations.slice(0, 20).join("\n")}`
  );
});

test("Repository contains zero internal corporate proxy URLs, workstation paths, or non-PyPI lockfile mirrors", () => {
  const uvLockPath = path.join(REPO_ROOT, "pipeline", "uv.lock");
  assert.ok(fs.existsSync(uvLockPath), "pipeline/uv.lock must exist");
  const uvLockText = fs.readFileSync(uvLockPath, "utf8");
  const lockUrls = extractHttpUrlsFromText(uvLockText);
  assert.ok(lockUrls.length >= 25, `Expected >= 25 package URLs in pipeline/uv.lock, found ${lockUrls.length}`);
  const nonPublicLockUrls = lockUrls.filter(
    (u) =>
      !u.startsWith("https://pypi.org/") &&
      !u.startsWith("https://files.pythonhosted.org/")
  );
  assert.deepEqual(
    nonPublicLockUrls,
    [],
    `pipeline/uv.lock contains non-public PyPI mirror/proxy URLs (use 'uv lock --no-config --default-index https://pypi.org/simple'):\n${nonPublicLockUrls.slice(0, 10).join("\n")}`
  );

  const binaryExts = new Set([".pmtiles", ".webp", ".pdf", ".png", ".jpg", ".jpeg", ".ico", ".gif", ".woff", ".woff2", ".gz"]);
  const selfRelPath = path.relative(REPO_ROOT, fileURLToPath(import.meta.url));
  const allGitPaths = execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard"],
    { cwd: REPO_ROOT, encoding: "utf8" }
  )
    .split("\n")
    .map((s) => s.trim())
    .filter((s) => s && s !== selfRelPath);
  const trackedFiles = allGitPaths.filter((s) => !binaryExts.has(path.extname(s).toLowerCase()));
  const trackedJsonGzFiles = allGitPaths.filter((s) => s.toLowerCase().endsWith(".json.gz"));

  const forbiddenRules = [
    { label: "internal .goog host/proxy URL", regex: /https?:\/\/[^\s"'<>]*\.goog\b/i },
    { label: "internal corporate domain", regex: /\b(?:corp\.google\.com|googleplex\.com|googlers\.com|internal\.google\.com|prod\.google\.com|uplink\.goog)\b/i },
    { label: "internal package proxy or redirector", regex: /\b(?:airlock-proxy|artifact-foundry|python-3p-limited|uberproxy|grounding-api-redirect|vertexaisearch\.cloud\.google\.com)\b/i },
    { label: "workstation or internal tool path", regex: /\/usr\/local\/google\b|\/google\/(?:bin|src|data)\b|\.gemini\/jetski\b|\b(?:gemini-agents|blaze-for-agents)\b/i },
    { label: "legacy sandbox asset path", regex: /\bph-ee-sandbox\b/i },
  ];

  const violations = [];
  for (const rel of trackedFiles) {
    const full = path.join(REPO_ROOT, rel);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) continue;
    const content = fs.readFileSync(full, "utf8");
    for (const rule of forbiddenRules) {
      const m = content.match(rule.regex);
      if (m) {
        violations.push(`${rel} [${rule.label}]: ${m[0]}`);
      }
    }
  }
  for (const relGz of trackedJsonGzFiles) {
    const fullGz = path.join(REPO_ROOT, relGz);
    if (!fs.existsSync(fullGz) || !fs.statSync(fullGz).isFile()) continue;
    const inflated = zlib.gunzipSync(fs.readFileSync(fullGz)).toString("utf8");
    for (const rule of forbiddenRules) {
      const m = inflated.match(rule.regex);
      if (m) {
        violations.push(`${relGz} (inflated) [${rule.label}]: ${m[0]}`);
      }
    }
  }

  assert.ok(trackedFiles.length >= 180, `Expected to scan >= 180 tracked text files, scanned ${trackedFiles.length}`);
  assert.ok(trackedJsonGzFiles.length >= 390, `Expected to inflate >= 390 tracked .json.gz shards, scanned ${trackedJsonGzFiles.length}`);
  assert.ok(
    trackedFiles.length + trackedJsonGzFiles.length >= 580,
    `Expected >= 580 combined tracked text + .json.gz files, scanned ${trackedFiles.length + trackedJsonGzFiles.length}`
  );
  assert.deepEqual(
    violations,
    [],
    `Found internal/non-public corporate references in tracked repository files:\n${violations.slice(0, 25).join("\n")}`
  );
});

test("Historic subdivision de-replatting reconstructs pre-replat parent footprints and calibrates Harris County plat years", () => {
  const overlays = readDataJson("overlays.json");
  const searchIndex = readDataJson("search_index.json");
  const plats = overlays.platted_subdivisions?.features || [];
  assert.ok(plats.length >= 4500, `Expected >= 4,500 platted subdivisions, found ${plats.length}`);

  const byId = new Map(plats.map((f) => [f.properties.id, f]));

  const countInteriorHoles = (geom) => {
    if (!geom || !Array.isArray(geom.coordinates)) return 0;
    if (geom.type === "Polygon") {
      return Math.max(0, geom.coordinates.length - 1);
    }
    if (geom.type === "MultiPolygon") {
      return geom.coordinates.reduce(
        (acc, polyCoords) => acc + Math.max(0, polyCoords.length - 1),
        0
      );
    }
    return 0;
  };

  // 1. Fairview Addition (c. 1893, Harris County Deed Records Vol. 69, Pg. 368, HCAD 014-053)
  const fairview = byId.get("plat_1908_fairview");
  assert.ok(fairview, "plat_1908_fairview must exist in overlays.platted_subdivisions");
  const fProps = fairview.properties;
  assert.equal(fProps.is_historic_plat, true);
  assert.equal(fProps.estimated_plat_year, 1893);
  assert.equal(fProps.plat_year_label, "c. 1893");
  assert.equal(fProps.deed_citation, "Harris County Deed Records Vol. 69, Pg. 368");
  assert.equal(fProps.record_series, "Pre-1905 Harris County Deed Records (DR)");
  assert.ok(
    fProps.reconstructed_acres > fProps.surviving_acres + 2.0,
    `Expected Fairview reconstructed_acres (${fProps.reconstructed_acres}) > surviving_acres (${fProps.surviving_acres}) + 2.0`
  );
  assert.ok(
    fProps.healed_replat_count >= 25,
    `Expected Fairview healed_replat_count >= 25, got ${fProps.healed_replat_count}`
  );
  assert.equal(
    countInteriorHoles(fairview.geometry),
    0,
    "Expected reconstructed Fairview Addition polygon to have 0 interior replat doughnut holes"
  );
  assert.equal(
    fProps.bracey_1922_url,
    "https://cdm17006.contentdm.oclc.org/digital/collection/books/id/21604"
  );

  // 2. Iconic Montrose, Heights, and inner-loop historic parent additions
  const expectedHistoricPlats = [
    { id: "plat_3791_montrose", year: 1911, zeroHoles: false, minHealed: 50 },
    { id: "plat_2751_hyde_park", year: 1895, zeroHoles: true, minHealed: 40 },
    { id: "plat_2756_hyde_park_main", year: 1923, zeroHoles: true, minHealed: 80 },
    { id: "plat_6366_westmoreland", year: 1902, zeroHoles: true, minHealed: 5 },
    { id: "plat_0272_avondale", year: 1907, zeroHoles: true, minHealed: 12 },
    { id: "plat_1316_courtlandt_place", year: 1906, zeroHoles: true, minHealed: 0 },
    { id: "plat_6592_woodland_heights", year: 1907, zeroHoles: true, minHealed: 5 },
    { id: "plat_3902_norhill", year: 1920, zeroHoles: true, minHealed: 1 },
    { id: "plat_2683_houston_heights", year: 1892, zeroHoles: false, minHealed: 500 },
    { id: "plat_1725_eastwood", year: 1911, zeroHoles: true, minHealed: 4 },
  ];
  for (const exp of expectedHistoricPlats) {
    const feat = byId.get(exp.id);
    assert.ok(feat, `${exp.id} must exist in overlays.platted_subdivisions`);
    const p = feat.properties;
    assert.equal(p.is_historic_plat, true, `${exp.id} must have is_historic_plat === true`);
    assert.equal(p.estimated_plat_year, exp.year, `${exp.id} expected year ${exp.year}, got ${p.estimated_plat_year}`);
    assert.ok(
      p.reconstructed_acres >= p.surviving_acres,
      `${exp.id} reconstructed_acres (${p.reconstructed_acres}) must be >= surviving_acres (${p.surviving_acres})`
    );
    assert.ok(
      p.healed_replat_count >= exp.minHealed,
      `${exp.id} expected healed_replat_count >= ${exp.minHealed}, got ${p.healed_replat_count}`
    );
    if (exp.zeroHoles) {
      assert.equal(
        countInteriorHoles(feat.geometry),
        0,
        `${exp.id} expected 0 interior replat doughnut holes`
      );
    }
  }

  // 3. Absorbed modern townhome cutouts and ROW/alley cadastral artifacts are suppressed
  for (const suppressedId of [
    "plat_1909_fairview_collective",
    "plat_1502_dedicated_per_plat",
    "plat_0006_aband_alley",
    "plat_0007_abandon_alley",
  ]) {
    assert.equal(
      byId.has(suppressedId),
      false,
      `Expected ${suppressedId} to be suppressed from overlays.platted_subdivisions`
    );
    assert.equal(
      searchIndex.some((row) => row.id === suppressedId),
      false,
      `Expected ${suppressedId} to be suppressed from search_index.json`
    );
  }

  // 4. Search index & URL deep-link resolution for Fairview Addition
  const fvSearchRow = searchIndex.find((row) => row.id === "plat_1908_fairview");
  assert.ok(fvSearchRow, "plat_1908_fairview must exist in search_index.json");
  assert.match(fvSearchRow.building_name, /Fairview.*1893/i);
  assert.match(fvSearchRow.address, /Deed Records Vol\. 69, Pg\. 368/i);

  const parsedUrl = parseHashToState("plats=1&bnd=plats:plat_1908_fairview");
  assert.equal(parsedUrl.patch.layers?.plattedSubdivisions, true);
  assert.equal(parsedUrl.selection?.boundaryLayer, "plattedSubdivisions");
  assert.equal(parsedUrl.selection?.boundaryId, "plat_1908_fairview");
});

test("UT-4, MOD-3 & MOD-4: compact curated_overrides.json schema, shard-primary campus # overrides, and uniform cache-buster parity", () => {
  const ovPath = path.join(DATA_DIR, "curated_overrides.json");
  const rawOv = fs.readFileSync(ovPath, "utf8");
  const ovBytes = Buffer.byteLength(rawOv, "utf8");
  assert.ok(
    ovBytes < 8_000_000,
    `curated_overrides.json (${ovBytes} bytes) must stay below 8,000,000-byte GitHub Pages budget`
  );
  assert.equal(
    rawOv.trimEnd().includes("\n"),
    false,
    "curated_overrides.json must remain single-line compact JSON"
  );

  const ovDoc = JSON.parse(rawOv);
  const overrides = ovDoc.overrides || ovDoc;
  const validContributing = new Set([
    "Contributing",
    "Non-Contributing",
    "Outside Historic District",
    "Tax-Exempt Campus Structure",
  ]);

  const splitCampusHcads = new Set([
    "1223580020001",
    "1468640010001",
    "0451440030163",
    "0500610000001",
    "0500620000001",
    "0500580000001",
    "0500500000006",
    "1378920010001",
    "0451440050245",
    "0410210010510",
  ]);
  const campusCountsByHcad = new Map();

  for (const [key, rec] of Object.entries(overrides)) {
    if (!rec || typeof rec !== "object") continue;
    if ("decade" in rec && rec.decade !== null && rec.decade !== undefined) {
      assert.equal(
        typeof rec.decade === "number" && Number.isInteger(rec.decade),
        true,
        `Override ${key} has non-integer decade: ${JSON.stringify(rec.decade)}`
      );
    }
    if ("contributing" in rec && rec.contributing !== null && rec.contributing !== undefined) {
      assert.equal(
        validContributing.has(rec.contributing),
        true,
        `Override ${key} has invalid contributing value: ${JSON.stringify(rec.contributing)}`
      );
    }

    const prefix = key.split("#")[0];
    if (splitCampusHcads.has(prefix)) {
      assert.equal(
        key.includes("#"),
        true,
        `Split campus parcel ${prefix} must use #<slug> sub-building keys, found bare key ${key}`
      );
      assert.equal(rec.is_building_override, true, `${key} must set is_building_override === true`);
      assert.equal(rec.replace_parcel_shards, false, `${key} must set replace_parcel_shards === false`);
      if (!rec.geometry) {
        assert.equal(rec.keep_shard_footprints, true, `${key} must set keep_shard_footprints === true`);
      } else {
        assert.ok(
          rec.geometry.type === "Polygon" || rec.geometry.type === "MultiPolygon",
          `Custom campus geometry override ${key} must be Polygon/MultiPolygon`
        );
      }
      assert.equal(
        Number.isFinite(Number(rec.lon)) && Number.isFinite(Number(rec.lat)),
        true,
        `Campus override ${key} must carry finite lon/lat coordinates for #id= deep-link flight`
      );
      campusCountsByHcad.set(prefix, (campusCountsByHcad.get(prefix) || 0) + 1);
    }
  }

  for (const hcad of splitCampusHcads) {
    assert.ok(
      (campusCountsByHcad.get(hcad) || 0) >= 1,
      `Expected at least 1 #<slug> override on campus parcel ${hcad}`
    );
  }

  // MOD-4 & UT-4: Uniform cache-buster parity across pmtiles_manifest.json, schema.py, ORGANIZER_CACHE_BUST, mapController fallback, HTML asset tags, ES imports, and public/data fetches
  const manifest = readDataJson("pmtiles_manifest.json");
  const expectedVer = String(manifest.cache_bust || "").trim();
  assert.equal(
    expectedVer,
    "20261210a",
    `Expected active pmtiles_manifest.json cache_bust '20261210a', got '${expectedVer}'`
  );
  assert.equal(
    ORGANIZER_CACHE_BUST,
    expectedVer,
    `ORGANIZER_CACHE_BUST ('${ORGANIZER_CACHE_BUST}') in preservationOrganizer.js must match pmtiles_manifest.json ('${expectedVer}')`
  );

  const mapControllerRaw = fs.readFileSync(path.join(APP_DIR, "js", "mapController.js"), "utf8");
  const mcFallbackMatch = mapControllerRaw.match(
    /this\.pmtilesManifest\.cache_bust\)\s*\|\|\s*["']([^"']+)["']/
  );
  assert.ok(mcFallbackMatch, "mapController.js must declare a cache_bust fallback literal");
  assert.equal(
    mcFallbackMatch[1],
    expectedVer,
    `mapController.js cache_bust fallback ('${mcFallbackMatch[1]}') must match pmtiles_manifest.json ('${expectedVer}')`
  );

  const schemaPyRaw = fs.readFileSync(path.join(REPO_ROOT, "pipeline", "atlas_pipeline", "schema.py"), "utf8");
  const schemaVerMatch = schemaPyRaw.match(/^\s*ACTIVE_CACHE_BUST\s*=\s*["']([^"']+)["']/m);
  assert.ok(schemaVerMatch, "pipeline/atlas_pipeline/schema.py must declare ACTIVE_CACHE_BUST");
  assert.equal(
    schemaVerMatch[1],
    expectedVer,
    `pipeline/atlas_pipeline/schema.py ACTIVE_CACHE_BUST ('${schemaVerMatch[1]}') must match pmtiles_manifest.json ('${expectedVer}')`
  );

  const topLevelHtmlFiles = fs
    .readdirSync(APP_DIR)
    .filter((f) => f.endsWith(".html"))
    .sort()
    .map((f) => path.join(APP_DIR, f));
  assert.ok(
    topLevelHtmlFiles.some((f) => path.basename(f) === "data-ecosystem.html"),
    "Expected auto-discovered top-level app/*.html list to include data-ecosystem.html"
  );
  const sourceFiles = [
    ...topLevelHtmlFiles,
    ...fs
      .readdirSync(path.join(APP_DIR, "js"))
      .filter((f) => f.endsWith(".js"))
      .map((f) => path.join(APP_DIR, "js", f)),
  ];
  assert.ok(
    sourceFiles.some((f) => path.basename(f) === "platCardFlowHelpers.js"),
    "Expected lockstep cache-bust check to cover app/js/platCardFlowHelpers.js"
  );

  const verMatches = [];
  for (const file of sourceFiles) {
    const rel = path.relative(REPO_ROOT, file);
    const content = fs.readFileSync(file, "utf8");

    // 1. Every ?v=<token> literal must match manifest.cache_bust
    for (const m of content.matchAll(/\?v=([A-Za-z0-9._-]+)/g)) {
      verMatches.push(m[1]);
      assert.equal(
        m[1],
        expectedVer,
        `Stale cache-buster '?v=${m[1]}' in ${rel} (expected '?v=${expectedVer}')`
      );
    }

    // 2. Every relative ES module import (both static from "..." and dynamic import("...")) must carry ?v=<expectedVer> (DF-12)
    for (const m of content.matchAll(/\bfrom\s+["'](\.[^"']+)["']/g)) {
      assert.equal(
        m[1].endsWith(`?v=${expectedVer}`),
        true,
        `Relative static ES module import '${m[1]}' in ${rel} is missing '?v=${expectedVer}'`
      );
    }
    for (const m of content.matchAll(/\bimport\(\s*["'](\.[^"']+)["']\s*\)/g)) {
      assert.equal(
        m[1].endsWith(`?v=${expectedVer}`),
        true,
        `Relative dynamic import('${m[1]}') in ${rel} is missing '?v=${expectedVer}'`
      );
    }

    // 2b. Zero cold-load overhead invariant: staffWorkbench.js must ONLY be dynamically imported, never statically imported by boot modules
    if (rel === "app/js/app.js" || rel === "app/js/mapController.js") {
      assert.equal(
        /\bfrom\s+["'][^"']*staffWorkbench\.js/.test(content),
        false,
        `${rel} must not statically import staffWorkbench.js (lazy-load on workbench launch only)`
      );
    }

    // 3. Every fetch(...) of public/data/ JSON/GeoJSON (except dynamic + cacheQ expressions) must carry ?v=<expectedVer>
    for (const m of content.matchAll(/fetch\(\s*[`"'](\.?\/?public\/data\/[^`"']+\.(?:json|geojson)[^`"']*)[`"']/g)) {
      const urlStr = m[1];
      const afterIdx = (m.index || 0) + m[0].length;
      const trailing = content.slice(afterIdx, afterIdx + 24);
      if (/^\s*\+\s*cacheQ\b/.test(trailing)) continue;
      assert.equal(
        urlStr.includes(`?v=${expectedVer}`),
        true,
        `Data fetch '${urlStr}' in ${rel} is missing cache-buster '?v=${expectedVer}'`
      );
    }
  }
  for (const htmlRel of ["index.html", "plat-monitor.html"]) {
    const htmlSrc = fs.readFileSync(path.join(APP_DIR, htmlRel), "utf8");
    for (const m of htmlSrc.matchAll(/<(?:link|script)\b[^>]+(?:href|src)=["']((?:styles|js)\/[^"']+)["']/g)) {
      assert.equal(
        m[1].endsWith(`?v=${expectedVer}`),
        true,
        `${htmlRel} local asset '${m[1]}' must end with '?v=${expectedVer}'`
      );
    }
  }
  assert.ok(verMatches.length >= 40, `Expected >= 40 verified ?v=${expectedVer} tokens, found ${verMatches.length}`);

  // Typography hygiene: zero U+2014 em-dashes in curated_overrides.json, search_index.json, and all address_shards/*.json
  assert.equal(
    rawOv.includes("\u2014"),
    false,
    "curated_overrides.json must contain zero U+2014 em-dashes"
  );
  const rawSearchIndex = fs.readFileSync(path.join(DATA_DIR, "search_index.json"), "utf8");
  assert.equal(
    rawSearchIndex.includes("\u2014"),
    false,
    "search_index.json must contain zero U+2014 em-dashes"
  );
  const manifestForAddrShards = readDataJson("pmtiles_manifest.json");
  const addrShardsDir = path.join(DATA_DIR, "address_shards");
  const addrEntries = fs.readdirSync(addrShardsDir).sort();
  assert.deepEqual(
    addrEntries.filter((f) => f.endsWith(".json")),
    [],
    "address_shards/ must contain zero legacy uncompressed .json files"
  );
  const addrGzFiles = addrEntries.filter((f) => /^addr_[0-9A-Z_]+\.json\.gz$/.test(f)).sort();
  assert.equal(addrGzFiles.length, 90, `Expected 90 addr_*.json.gz shards, found ${addrGzFiles.length}`);
  assert.equal(
    Array.isArray(manifestForAddrShards.address_shard_prefixes) &&
      manifestForAddrShards.address_shard_prefixes.length,
    90,
    "pmtiles_manifest.json address_shard_prefixes must contain 90 prefixes"
  );
  assert.deepEqual(
    addrGzFiles.map((f) => f.slice(5, -8)),
    manifestForAddrShards.address_shard_prefixes,
    "address_shards/addr_<key>.json.gz must match pmtiles_manifest.address_shard_prefixes 1:1"
  );
  for (const fn of addrGzFiles) {
    const rawAddrGz = fs.readFileSync(path.join(addrShardsDir, fn));
    assert.equal(rawAddrGz[0], 0x1f, `address_shards/${fn} missing gzip magic byte 0 (0x1f)`);
    assert.equal(rawAddrGz[1], 0x8b, `address_shards/${fn} missing gzip magic byte 1 (0x8b)`);
    assert.equal(
      rawAddrGz[3] & 0x08,
      0,
      `address_shards/${fn} must omit embedded RFC 1952 FNAME header`
    );
    assert.equal(
      rawAddrGz.readUInt32LE(4),
      0,
      `address_shards/${fn} must set RFC 1952 mtime=0`
    );
    const shardRaw = zlib.gunzipSync(rawAddrGz).toString("utf8");
    assert.equal(
      shardRaw.trimEnd().includes("\n"),
      false,
      `address_shards/${fn} inflated payload must remain single-line compact JSON`
    );
    assert.equal(
      shardRaw.includes("\u2014"),
      false,
      `address_shards/${fn} must contain zero U+2014 em-dashes`
    );
    assert.equal(
      shardRaw.includes("\u2013"),
      false,
      `address_shards/${fn} must contain zero U+2013 en-dashes`
    );
  }

  for (const relCheck of [
    "app/public/data/monitor_activity_log.json",
    "app/public/data/property_watchlist.json",
    "app/public/data/neighborhood_scorecards.json",
    "app/public/data/ownership_portfolios.json",
    "app/public/data/active_permit_alerts.json",
    "app/public/data/overlays.json",
    "app/public/data/hpo_district_surveys.json",
    "app/public/data/building_photos.json",
    "app/public/data/historical_audit_queue.json",
    "app/index.html",
    "app/plat-monitor.html",
    "app/styles/index.css",
    "app/js/activityLogHelpers.js",
    "app/js/app.js",
    "app/js/clerkSearchHelpers.js",
    "app/js/curatedEdits.js",
    "app/js/filterStore.js",
    "app/js/guidedChaptersAndPortfolios.js",
    "app/js/hpoSurveyHelpers.js",
    "app/js/mapController.js",
    "app/js/palettes.js",
    "app/js/preservationOrganizer.js",
    "app/js/urlValidators.js",
    "app/js/watchlistSyncHelpers.js",
    "app/js/staffWorkbench.js",
    "pipeline/atlas_pipeline/build_monitor_activity_log.py",
    "pipeline/atlas_pipeline/build_neighborhood_scorecards.py",
    "pipeline/atlas_pipeline/build_ownership_and_history.py",
    "pipeline/atlas_pipeline/build_historical_ownership_2005_2026.py",
    "pipeline/atlas_pipeline/build_house_history_index.py",
    "pipeline/atlas_pipeline/enrich_deed_chains.py",
    "pipeline/atlas_pipeline/fetch_live_permits.py",
    "pipeline/atlas_pipeline/fetch_plat_and_watchlist.py",
    "pipeline/atlas_pipeline/harvest_coh_hpo_surveys_and_landmarks.py",
    "pipeline/atlas_pipeline/ingest_tpia_clerk_and_hcad.py",
    "pipeline/atlas_pipeline/schema.py",
    "pipeline/atlas_pipeline/setup_admin_sheet.py",
    "pipeline/atlas_pipeline/sync_curated_edits.py",
    "pipeline/atlas_pipeline/lost_houston_expansion.py",
    "pipeline/atlas_pipeline/build_lost_houston_and_sanborn.py",
    "pipeline/atlas_pipeline/sync_lost_houston_sheet.py",
    "pipeline/atlas_pipeline/sync_field_surveys_sheet.py",
    "pipeline/atlas_pipeline/build_social_history_layers.py",
    "pipeline/atlas_pipeline/audit_historical_accuracy.py",
    "pipeline/atlas_pipeline/update_annual_hcad_roll.py",
    "pipeline/atlas_pipeline/cli.py",
    "pipeline/tests/test_milestone3_workbench.py",
    "tests/unit/milestone3_staff_workbench.test.mjs",
    "tests/e2e/test_milestone3_staff_workbench.py",
    "pipeline/tests/test_milestone4_annual_refresh.py",
    "tests/unit/milestone4_annual_refresh.test.mjs",
    "tests/e2e/test_milestone4_annual_refresh.py",
    "pipeline/tests/test_milestone5_ownership_stewardship.py",
    "tests/unit/milestone5_ownership_stewardship.test.mjs",
    "tests/e2e/test_milestone5_ownership_stewardship.py",
    "pipeline/tests/test_milestone8_historical_ownership.py",
    "tests/unit/milestone8_historical_ownership.test.mjs",
    "tests/e2e/test_milestone8_historical_ownership.py",
    "pipeline/tests/test_milestone9_tpia_and_gzip.py",
    "tests/unit/milestone9_gzip_and_tpia.test.mjs",
    "tests/e2e/test_milestone9_gzip_and_tpia.py",
    "pipeline/tests/test_milestone12_hpo_backfill.py",
    "tests/unit/milestone12_hpo_backfill.test.mjs",
    "tests/e2e/test_milestone12_hpo_backfill.py",
    "README.md",
    "docs/01-architecture-and-rendering.md",
    "docs/06-sanborn-maps-and-lost-houston.md",
    "docs/07-waterways-railroads-permits-and-contractors.md",
    "docs/08-crowdsourcing-and-admin-operations.md",
    "docs/09-preservation-practice-social-history-and-hahc.md",
    "docs/10-sources-integrations-and-curation-workflows.md",
    "docs/GOOGLE_SHEETS_AND_CITY_DIRECTORY_GUIDE.md",
    ".github/workflows/update_live_permits.yml",
    "docs/PRESERVATION_MONITORING_AUTOMATION_ARCHITECTURE.md",
  ]) {
    const rawTxt = fs.readFileSync(path.join(REPO_ROOT, relCheck), "utf8");
    assert.equal(rawTxt.includes("\u2014"), false, `${relCheck} must contain zero U+2014 em-dashes`);
  }

  for (const relStrictNoDash of [
    "app/public/data/overlays.json",
    "app/public/data/hpo_district_surveys.json",
    "app/public/data/search_index.json",
    "app/public/data/building_photos.json",
    "app/public/data/neighborhood_scorecards.json",
    "app/public/data/ownership_portfolios.json",
    "app/public/data/active_permit_alerts.json",
    "app/public/data/historical_audit_queue.json",
    "app/index.html",
    "app/styles/index.css",
    "app/js/app.js",
    "app/js/clerkSearchHelpers.js",
    "app/js/curatedEdits.js",
    "app/js/filterStore.js",
    "app/js/guidedChaptersAndPortfolios.js",
    "app/js/hpoSurveyHelpers.js",
    "app/js/mapController.js",
    "app/js/palettes.js",
    "app/js/preservationOrganizer.js",
    "app/js/urlValidators.js",
    "app/js/staffWorkbench.js",
    "pipeline/atlas_pipeline/schema.py",
    "pipeline/atlas_pipeline/build_ownership_and_history.py",
    "pipeline/atlas_pipeline/build_historical_ownership_2005_2026.py",
    "pipeline/atlas_pipeline/build_house_history_index.py",
    "pipeline/atlas_pipeline/enrich_deed_chains.py",
    "pipeline/atlas_pipeline/fetch_live_permits.py",
    "pipeline/atlas_pipeline/harvest_coh_hpo_surveys_and_landmarks.py",
    "pipeline/atlas_pipeline/ingest_tpia_clerk_and_hcad.py",
    "pipeline/atlas_pipeline/setup_admin_sheet.py",
    "pipeline/atlas_pipeline/sync_curated_edits.py",
    "pipeline/atlas_pipeline/lost_houston_expansion.py",
    "pipeline/atlas_pipeline/build_lost_houston_and_sanborn.py",
    "pipeline/atlas_pipeline/sync_lost_houston_sheet.py",
    "pipeline/atlas_pipeline/sync_field_surveys_sheet.py",
    "pipeline/atlas_pipeline/build_social_history_layers.py",
    "pipeline/atlas_pipeline/build_neighborhood_scorecards.py",
    "pipeline/atlas_pipeline/audit_historical_accuracy.py",
    "pipeline/atlas_pipeline/update_annual_hcad_roll.py",
    "pipeline/atlas_pipeline/cli.py",
    "pipeline/tests/test_milestone3_workbench.py",
    "tests/unit/milestone3_staff_workbench.test.mjs",
    "tests/e2e/test_milestone3_staff_workbench.py",
    "pipeline/tests/test_milestone4_annual_refresh.py",
    "tests/unit/milestone4_annual_refresh.test.mjs",
    "tests/e2e/test_milestone4_annual_refresh.py",
    "pipeline/tests/test_milestone5_ownership_stewardship.py",
    "tests/unit/milestone5_ownership_stewardship.test.mjs",
    "tests/e2e/test_milestone5_ownership_stewardship.py",
    "pipeline/tests/test_milestone8_historical_ownership.py",
    "tests/unit/milestone8_historical_ownership.test.mjs",
    "tests/e2e/test_milestone8_historical_ownership.py",
    "pipeline/tests/test_milestone9_tpia_and_gzip.py",
    "tests/unit/milestone9_gzip_and_tpia.test.mjs",
    "tests/e2e/test_milestone9_gzip_and_tpia.py",
    "pipeline/tests/test_milestone12_hpo_backfill.py",
    "tests/unit/milestone12_hpo_backfill.test.mjs",
    "tests/e2e/test_milestone12_hpo_backfill.py",
    "README.md",
    "docs/01-architecture-and-rendering.md",
    "docs/06-sanborn-maps-and-lost-houston.md",
    "docs/07-waterways-railroads-permits-and-contractors.md",
    "docs/08-crowdsourcing-and-admin-operations.md",
    "docs/09-preservation-practice-social-history-and-hahc.md",
    "docs/10-sources-integrations-and-curation-workflows.md",
    "docs/GOOGLE_SHEETS_AND_CITY_DIRECTORY_GUIDE.md",
  ]) {
    const rawTxt = fs.readFileSync(path.join(REPO_ROOT, relStrictNoDash), "utf8");
    assert.equal(
      rawTxt.includes("\u2013"),
      false,
      `${relStrictNoDash} must contain zero U+2013 en-dashes (UT-7 / SA-2)`
    );
  }

  for (const compactRel of [
    "overlays.json",
    "hpo_district_surveys.json",
    "search_index.json",
    "building_photos.json",
    "historical_audit_queue.json",
    "ownership_portfolios.json",
  ]) {
    const rawCompact = fs.readFileSync(path.join(DATA_DIR, compactRel), "utf8");
    assert.equal(
      rawCompact.trimEnd().includes("\n"),
      false,
      `${compactRel} must remain single-line compact JSON`
    );
  }

  const aqPath = path.join(DATA_DIR, "historical_audit_queue.json");
  const rawAq = fs.readFileSync(aqPath, "utf8");
  const aqBytes = Buffer.byteLength(rawAq, "utf8");
  assert.ok(
    aqBytes < 1_048_576,
    `historical_audit_queue.json (${aqBytes} bytes) must stay strictly below 1.0 MiB (1,048,576 bytes)`
  );
  const aqDoc = JSON.parse(rawAq);
  const summaryDoc = JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, "historical_audit_summary.json"), "utf8")
  );
  assert.ok(
    aqDoc.total >= 2600,
    `Expected >= 2,600 items in historical_audit_queue.json, got ${aqDoc.total}`
  );
  assert.equal(
    aqDoc.items?.length,
    aqDoc.total,
    "historical_audit_queue.json items.length must equal aqDoc.total"
  );
  assert.equal(
    aqDoc.total,
    summaryDoc.total_queued_contradictions,
    "historical_audit_queue.json total must match historical_audit_summary.json"
  );
  assert.ok(
    aqDoc.categories &&
      typeof aqDoc.categories === "object" &&
      Object.keys(aqDoc.categories).length === 7,
    "Expected 7 audit contradiction categories"
  );
  assert.equal(
    aqDoc.defaults?.district,
    "Undesignated / Outside HD",
    "historical_audit_queue.json defaults.district must declare explicit 'Undesignated / Outside HD' bucket"
  );
  for (const row of aqDoc.items) {
    assert.ok(
      Array.isArray(row.ll) &&
        row.ll[0] >= -96.2 &&
        row.ll[0] <= -94.8 &&
        row.ll[1] >= 29.3 &&
        row.ll[1] <= 30.3,
      `Audit row ${row.fid} coordinates (${JSON.stringify(row.ll)}) outside Harris County bounds`
    );
  }

  const scPath = path.join(DATA_DIR, "neighborhood_scorecards.json");
  const rawSc = fs.readFileSync(scPath, "utf8");
  assert.ok(
    Buffer.byteLength(rawSc, "utf8") < 2_500_000,
    `neighborhood_scorecards.json (${Buffer.byteLength(rawSc, "utf8")} bytes) must stay below 2,500,000-byte budget`
  );
  assert.equal(
    rawSc.trimEnd().includes("\n"),
    false,
    "neighborhood_scorecards.json must remain single-line compact JSON"
  );

  const overlaysDoc = readDataJson("overlays.json");
  assert.ok(
    overlaysDoc?.tirz_districts && Array.isArray(overlaysDoc.tirz_districts.features),
    "overlays.json must include a tirz_districts FeatureCollection"
  );
  assert.equal(
    overlaysDoc.tirz_districts.features.length,
    27,
    `Expected 27 active tirz_districts features in overlays.json, found ${overlaysDoc.tirz_districts.features.length}`
  );
  const tirzOverlayBytes = Buffer.byteLength(JSON.stringify(overlaysDoc.tirz_districts), "utf8");
  assert.ok(
    tirzOverlayBytes < 500_000,
    `overlays.json["tirz_districts"] (${tirzOverlayBytes} bytes) must stay below 500,000-byte ceiling`
  );

  // SA-3: Print Stylesheet & Media-Query Cascade Ordering in app/styles/index.css
  const cssRaw = fs.readFileSync(path.join(APP_DIR, "styles", "index.css"), "utf8");
  const printBlockMatch = cssRaw.match(/@media\s+print\s*\{([\s\S]*?)\n\}/);
  assert.ok(printBlockMatch, "app/styles/index.css must declare an @media print block");
  for (const wbSel of [
    "#historian-audit-modal",
    "#polygon-editor-dock",
    "#field-survey-sheet",
    "#field-survey-crosshair",
    "#field-survey-toast",
  ]) {
    assert.equal(
      printBlockMatch[1].includes(wbSel),
      true,
      `@media print block in app/styles/index.css must hide Milestone 3 surface '${wbSel}'`
    );
  }
  const m3CssStart = cssRaw.indexOf("Milestone 3: Preservation Staff & Field Workbench");
  assert.ok(m3CssStart > 0, "Expected Milestone 3 section marker in app/styles/index.css");
  const m3Css = cssRaw.slice(m3CssStart);
  const m3MediaRules = [...m3Css.matchAll(/^[ \t]*@media\b[^{]+\{/gm)].map((m) => m[0].trim());
  assert.ok(m3MediaRules.length >= 3, `Expected >= 3 Milestone 3 @media rules, found ${m3MediaRules.length}`);
  for (const ruleHead of m3MediaRules) {
    assert.match(
      ruleHead,
      /^@media\s+screen\s+and\s*\(/,
      `Milestone 3 responsive CSS rule '${ruleHead}' below @media print must use '@media screen and (...)' so it never overrides print layout (SA-3)`
    );
  }

  // SA-4: 13-Tab Workbook Documentation Parity in docs/GOOGLE_SHEETS_AND_CITY_DIRECTORY_GUIDE.md
  const sheetsGuideRaw = fs.readFileSync(
    path.join(REPO_ROOT, "docs", "GOOGLE_SHEETS_AND_CITY_DIRECTORY_GUIDE.md"),
    "utf8"
  );
  for (const requiredToken of [
    "13-Tab",
    "Field_Surveys",
    "913405001",
    "SOP 15",
    "1927_Cutoff_Triage",
    "927192701",
    "SOP 16",
    "geometry_geojson",
    "sync_field_surveys_sheet.py",
  ]) {
    assert.equal(
      sheetsGuideRaw.includes(requiredToken),
      true,
      `docs/GOOGLE_SHEETS_AND_CITY_DIRECTORY_GUIDE.md must document '${requiredToken}' (SA-4)`
    );
  }

  // Zero positional checklist[N] indexing across watchlist/activity pipeline & UI code
  for (const relNoPos of [
    "app/plat-monitor.html",
    "app/js/activityLogHelpers.js",
    "app/js/watchlistSyncHelpers.js",
    "pipeline/atlas_pipeline/fetch_plat_and_watchlist.py",
    "pipeline/atlas_pipeline/build_monitor_activity_log.py",
  ]) {
    const rawTxt = fs.readFileSync(path.join(REPO_ROOT, relNoPos), "utf8");
    assert.equal(
      /\bchecklist\[\s*\d+\s*\]/.test(rawTxt),
      false,
      `${relNoPos} must address watchlist checkpoints by row.id ('chk-01'..'chk-15'), never positional checklist[N]`
    );
  }

  // Ensure every unit test suite in tests/unit/*.test.mjs is registered in tests/unit/run_all.mjs
  const runAllRaw = fs.readFileSync(path.join(REPO_ROOT, "tests", "unit", "run_all.mjs"), "utf8");
  const testFiles = fs
    .readdirSync(path.join(REPO_ROOT, "tests", "unit"))
    .filter((f) => f.endsWith(".test.mjs"))
    .sort();
  assert.ok(testFiles.length >= 6, `Expected >= 6 unit test files, found ${testFiles.length}`);
  for (const tf of testFiles) {
    assert.equal(
      runAllRaw.includes(`./${tf}`),
      true,
      `tests/unit/${tf} is missing from tests/unit/run_all.mjs imports`
    );
  }
});

test("Milestone 8 owner_history/*.json.gz shards: 1:1 manifest parity, deterministic RFC 1952 headers, single-line JSON hygiene, and zero confidential leaks", () => {
  const pyModPath = path.join(REPO_ROOT, "pipeline", "atlas_pipeline", "build_historical_ownership_2005_2026.py");
  const schemaModPath = path.join(REPO_ROOT, "pipeline", "atlas_pipeline", "schema.py");
  assert.equal(fs.existsSync(pyModPath), true, "build_historical_ownership_2005_2026.py must exist");
  assert.equal(fs.existsSync(schemaModPath), true, "schema.py must exist");
  const pyModSrc = fs.readFileSync(pyModPath, "utf8");
  const schemaModSrc = fs.readFileSync(schemaModPath, "utf8");
  assert.equal(
    schemaModSrc.includes("def compress_deterministic_gzip_json("),
    true,
    "schema.py must define 'def compress_deterministic_gzip_json('"
  );
  assert.equal(
    pyModSrc.includes("compress_deterministic_gzip_json"),
    true,
    "build_historical_ownership_2005_2026.py must import 'compress_deterministic_gzip_json'"
  );
  for (const requiredFn of [
    "def consolidate_account_tenures(",
    "def encode_compact_owner_history(",
    "def build_owner_history_shards(",
    "def maybe_rebuild_owner_history_for_staged_roll(",
  ]) {
    assert.equal(
      pyModSrc.includes(requiredFn),
      true,
      `build_historical_ownership_2005_2026.py must define '${requiredFn}'`
    );
  }

  const manifest = readDataJson("pmtiles_manifest.json");
  assert.ok(
    Array.isArray(manifest.owner_history_prefixes) && manifest.owner_history_prefixes.length === 152,
    `Expected 152 owner_history_prefixes in pmtiles_manifest.json, got ${manifest.owner_history_prefixes?.length}`
  );
  assert.deepEqual(
    manifest.owner_history_span,
    [2005, manifest.data_tax_year],
    `Expected owner_history_span [2005, ${manifest.data_tax_year}] in pmtiles_manifest.json`
  );
  assert.ok(
    Number.isInteger(manifest.owner_history_accounts) && manifest.owner_history_accounts >= 1_200_000,
    `Expected >= 1,200,000 owner_history_accounts in pmtiles_manifest.json, got ${manifest.owner_history_accounts}`
  );

  const ohDir = path.join(DATA_DIR, "owner_history");
  assert.equal(fs.existsSync(ohDir), true, "app/public/data/owner_history directory must exist");
  const ohFiles = fs
    .readdirSync(ohDir)
    .filter((f) => f.endsWith(".json.gz"))
    .sort();
  const onDiskPrefixes = ohFiles.map((f) => {
    const m = f.match(/^owners_(\d{3})\.json\.gz$/);
    assert.ok(m, `Unexpected filename in app/public/data/owner_history: ${f}`);
    return m[1];
  });
  assert.deepEqual(
    onDiskPrefixes,
    manifest.owner_history_prefixes,
    "app/public/data/owner_history/owners_<prefix3>.json.gz must match pmtiles_manifest.owner_history_prefixes 1:1"
  );

  const MAX_SHARD_COMPRESSED_BYTES = 10 * 1024 * 1024;
  const confWireLeakRe =
    /~\s*(?:CURRENT\s+OWNER|CONFIDENTIAL(?:\s+OWNER)?|PROTECTED(?:\s+OWNER)?|WITHHELD|REDACTED)\s*(?:[|"]|$)/i;

  let totalAccounts = 0;
  let totalCompressedBytes = 0;
  const benchmarkSamples = new Map();
  const ownerHistoryByAcct = new Map();

  for (const fn of ohFiles) {
    const pfx = fn.slice(7, 10);
    const fullPath = path.join(ohDir, fn);
    const rawGz = fs.readFileSync(fullPath);
    assert.ok(rawGz.length >= 20, `${fn} is unexpectedly empty (${rawGz.length} bytes)`);
    assert.ok(
      rawGz.length < MAX_SHARD_COMPRESSED_BYTES,
      `${fn} (${rawGz.length} bytes) exceeds 10 MiB shard ceiling`
    );
    totalCompressedBytes += rawGz.length;

    // RFC 1952 deterministic header invariants (TST-2): magic 0x1f 0x8b, mtime=0, no embedded FNAME flag (0x08)
    assert.equal(rawGz[0], 0x1f, `${fn} missing gzip magic byte 0 (0x1f)`);
    assert.equal(rawGz[1], 0x8b, `${fn} missing gzip magic byte 1 (0x8b)`);
    assert.equal(rawGz[3] & 0x08, 0, `${fn} must omit embedded RFC 1952 FNAME header for deterministic builds`);
    assert.equal(rawGz.readUInt32LE(4), 0, `${fn} must set RFC 1952 mtime=0 for deterministic builds`);

    const inflated = zlib.gunzipSync(rawGz).toString("utf8");
    assert.equal(
      inflated.trimEnd().includes("\n"),
      false,
      `${fn} inflated payload must be single-line compact JSON`
    );
    assert.equal(inflated.includes("\u2014"), false, `${fn} inflated payload contains forbidden U+2014 em-dash`);
    assert.equal(inflated.includes("\u2013"), false, `${fn} inflated payload contains forbidden U+2013 en-dash`);
    assert.equal(
      confWireLeakRe.test(inflated),
      false,
      `${fn} inflated payload contains unredacted TX Tax Code Sec. 25.025 confidential owner token`
    );

    const parsed = JSON.parse(inflated);
    assert.equal(
      Boolean(parsed) && typeof parsed === "object" && !Array.isArray(parsed),
      true,
      `${fn} must decode to a top-level JSON object`
    );
    const keys = Object.keys(parsed);
    assert.ok(keys.length >= 1, `${fn} must contain at least 1 parcel account`);
    totalAccounts += keys.length;
    for (const [ohAcct, ohWire] of Object.entries(parsed)) {
      if (ohWire) ownerHistoryByAcct.set(ohAcct, ohWire);
    }

    if (pfx === "001") {
      if ("0010020000001" in parsed) {
        assert.match(
          parsed["0010020000001"],
          /^2005-2011~20010117~[A-Z0-9:-]*~MOSEMAN ESTHER TRUST$/,
          "Sec. 25.025 confidential account 0010020000001 must retain only its pre-confidential prior tenure (2005-2011 MOSEMAN ESTHER TRUST) while redacting the 2012-2026 confidential tenure"
        );
      }
      benchmarkSamples.set("0010020000016", parsed["0010020000016"] || "");
    } else if (pfx === "015") {
      benchmarkSamples.set("0152300000001", parsed["0152300000001"] || "");
    } else if (pfx === "062") {
      benchmarkSamples.set("0621100000014", parsed["0621100000014"] || "");
    }
  }

  assert.equal(
    totalAccounts,
    manifest.owner_history_accounts,
    `Sum of accounts across 152 owners_*.json.gz shards (${totalAccounts}) must equal manifest.owner_history_accounts (${manifest.owner_history_accounts})`
  );
  assert.ok(
    totalCompressedBytes < 60 * 1024 * 1024,
    `Total compressed owner_history/ size (${totalCompressedBytes} bytes) must stay below 60 MiB`
  );

  for (const [hcad, wire] of [
    ["0621100000014", benchmarkSamples.get("0621100000014")],
    ["0010020000016", benchmarkSamples.get("0010020000016")],
    ["0152300000001", benchmarkSamples.get("0152300000001")],
  ]) {
    assert.ok(wire && wire.length > 0, `Expected benchmark parcel ${hcad} in owner_history shard`);
    const tenures = wire.split("|");
    assert.ok(tenures.length >= 1 && tenures.length <= 16, `Unexpected tenure count on ${hcad}: ${tenures.length}`);
    for (const seg of tenures) {
      const fields = seg.split("~");
      assert.ok(fields.length >= 4, `Malformed compact tenure '${seg}' on ${hcad}`);
      const ownerName = fields.slice(3).join("~");
      assert.equal(
        isConfidentialOwnerName(ownerName),
        false,
        `Confidential owner name leaked on ${hcad}: '${ownerName}'`
      );
    }
  }

  // Verify static `conf: 1` marker, RFC 1952 deterministic gzip headers, and zero Sec. 25.025 PII/deed/flip/TPIA leakage across all 152 permits_*.json.gz shards
  const permitsDir = path.join(DATA_DIR, "permits");
  const permitsEntries = fs.readdirSync(permitsDir).sort();
  assert.deepEqual(
    permitsEntries.filter((f) => f.endsWith(".json")),
    [],
    "permits/ must contain zero legacy uncompressed .json files"
  );
  const permitFiles = permitsEntries
    .filter((f) => /^permits_\d{3}\.json\.gz$/.test(f))
    .sort();
  assert.equal(permitFiles.length, 152, `Expected 152 permits_*.json.gz shards, found ${permitFiles.length}`);
  assert.equal(
    Array.isArray(manifest.permit_shard_prefixes) && manifest.permit_shard_prefixes.length,
    152,
    "pmtiles_manifest.json permit_shard_prefixes must contain 152 prefixes"
  );
  assert.deepEqual(
    permitFiles.map((f) => f.slice(8, 11)),
    manifest.permit_shard_prefixes,
    "permits/permits_<prefix3>.json.gz must match pmtiles_manifest.permit_shard_prefixes 1:1"
  );
  let totalConfRecords = 0;
  let checked0071270000013 = false;
  let checked0071300000001 = false;
  for (const pf of permitFiles) {
    const rawPermitGz = fs.readFileSync(path.join(permitsDir, pf));
    assert.equal(rawPermitGz[0], 0x1f, `permits/${pf} missing gzip magic byte 0 (0x1f)`);
    assert.equal(rawPermitGz[1], 0x8b, `permits/${pf} missing gzip magic byte 1 (0x8b)`);
    assert.equal(
      rawPermitGz[3] & 0x08,
      0,
      `permits/${pf} must omit embedded RFC 1952 FNAME header`
    );
    assert.equal(
      rawPermitGz.readUInt32LE(4),
      0,
      `permits/${pf} must set RFC 1952 mtime=0`
    );
    const pRaw = zlib.gunzipSync(rawPermitGz).toString("utf8");
    assert.equal(
      pRaw.trimEnd().includes("\n"),
      false,
      `permits/${pf} inflated payload must remain single-line compact JSON`
    );
    assert.equal(
      pRaw.includes("\u2014"),
      false,
      `permits/${pf} must contain zero U+2014 em-dashes`
    );
    assert.equal(
      pRaw.includes("\u2013"),
      false,
      `permits/${pf} must contain zero U+2013 en-dashes`
    );
    const pShard = JSON.parse(pRaw);
    for (const [acct, rec] of Object.entries(pShard)) {
      if (!rec || typeof rec !== "object") continue;
      if (rec.conf) {
        totalConfRecords += 1;
        assert.equal(rec.conf, 1, `Expected canonical conf === 1 on ${acct}`);
        for (const forbiddenKey of ["ot", "flip", "pid", "m", "co", "dt_lender"]) {
          assert.equal(
            forbiddenKey in rec,
            false,
            `Sec. 25.025 confidential account ${acct} in ${pf} leaked forbidden key '${forbiddenKey}'`
          );
        }
        if ("d" in rec || "ml" in rec) {
          const ohWire = ownerHistoryByAcct.get(acct) || "";
          assert.ok(
            ohWire.length > 0,
            `Confidential account ${acct} in ${pf} has pre-acquisition 'd'/'ml' without verified prior tenures in owners_${pf.slice(8, 11)}.json.gz`
          );
          const maxPriorEndYear = Math.max(
            ...ohWire.split("|").map((seg) => {
              const span = seg.split("~")[0] || "";
              const parts = span.split("-");
              return Number(parts[parts.length - 1]) || 0;
            })
          );
          assert.ok(
            maxPriorEndYear > 0 && maxPriorEndYear < 2026,
            `Confidential account ${acct} maxPriorEndYear (${maxPriorEndYear}) must be < 2026`
          );
          if ("d" in rec) {
            for (const dSeg of String(rec.d).split("|")) {
              const dYr = Number(dSeg.slice(0, 4)) || 0;
              assert.ok(
                dYr > 0 && dYr <= maxPriorEndYear,
                `Confidential account ${acct} leaked post-prior-tenure deed '${dSeg}' (maxPriorEndYear=${maxPriorEndYear})`
              );
              assert.equal(
                isConfidentialOwnerName(dSeg),
                false,
                `Confidential token in deed '${dSeg}' on ${acct}`
              );
            }
          }
          if ("ml" in rec) {
            for (const mlSeg of String(rec.ml).split("|")) {
              const mlYr = Number(mlSeg.slice(0, 4)) || 0;
              assert.ok(
                mlYr > 0 && mlYr <= maxPriorEndYear,
                `Confidential account ${acct} leaked post-prior-tenure mechanic's lien '${mlSeg}' (maxPriorEndYear=${maxPriorEndYear})`
              );
            }
          }
        }
      }
      if (acct === "0071270000013") {
        assert.equal(rec.conf, 1, "Expected conf === 1 on confidential PO-Box A1 account 0071270000013");
        checked0071270000013 = true;
      } else if (acct === "0071300000001") {
        assert.equal(rec.conf, 1, "Expected conf === 1 on confidential homestead account 0071300000001");
        checked0071300000001 = true;
      }
    }
  }
  // Improved + permitted confidential parcels in 2026 roll = 33,183 (unimproved unpermitted vacant parcels are omitted from permits_*.json.gz)
  assert.ok(
    totalConfRecords >= 30_000,
    `Expected >= 30,000 confidential records flagged with conf === 1 across permits_*.json.gz, got ${totalConfRecords}`
  );
  assert.equal(checked0071270000013, true, "Missing benchmark confidential account 0071270000013 in permits_007.json.gz");
  assert.equal(checked0071300000001, true, "Missing benchmark confidential account 0071300000001 in permits_007.json.gz");
});
