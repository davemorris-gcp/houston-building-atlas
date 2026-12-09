import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..", "..");
const requireCjs = createRequire(import.meta.url);
const CODE_CJS_PATH = path.join(REPO_ROOT, "pipeline", "atlas_pipeline", "apps_script", "Code.cjs");
let cachedAppsScriptExports = null;
let verifiedAppsScriptSource = false;

export function verifyPhase1AppsScriptSource() {
  if (verifiedAppsScriptSource) return;
  const codeSrc = fs.readFileSync(CODE_CJS_PATH, "utf8");
  // Confirm single-quote invariant and zero typographic dashes on standalone Apps Script module
  assert.equal(codeSrc.includes('"'), false, "Code.cjs must contain zero literal double quotes");
  assert.equal(/[\u2013\u2014]/.test(codeSrc), false, "Code.cjs must contain zero en/em dashes");
  // Also verify Code.cjs evaluates cleanly inside an isolated Node vm context (matching Apps Script V8 globals)
  const vmSandbox = { console };
  vm.createContext(vmSandbox);
  vm.runInContext(codeSrc, vmSandbox);
  assert.equal(typeof vmSandbox.doGet, "function");
  assert.equal(typeof vmSandbox.doPost, "function");
  verifiedAppsScriptSource = true;
}

export function loadPhase1AppsScriptExports() {
  if (!cachedAppsScriptExports) {
    cachedAppsScriptExports = requireCjs(CODE_CJS_PATH);
  }
  return cachedAppsScriptExports;
}

export function createPhase1AppsScriptHarness({
  staffPasskey = "staff-passkey-phase1",
  screenerPasskey = "screener-passkey-phase1",
  pipelineToken = "pipeline-secret-token-phase1",
  oauthClientId = "atlas-client-id.apps.googleusercontent.com",
  ownerEmail = "owner@preservation.example.org",
  editors = ["staff@preservation.example.org"],
  tokenDirectory = {},
  nowMs = 1795440000000,
} = {}) {
  const exported = loadPhase1AppsScriptExports();

  const workbooks = new Map();
  const cacheMap = new Map([["PLAT_SYNC_CSV_V1", "STALE_PRIVATE_PLAT_SYNC_ROW"]]);
  const propMap = new Map([
    ["GOOGLE_OAUTH_CLIENT_ID", oauthClientId],
    ["PIPELINE_SYNC_TOKEN", pipelineToken],
    ["STAFF_SYNC_PASSKEY", staffPasskey],
    ["SCREENER_SYNC_PASSKEY", screenerPasskey],
  ]);
  const driveFolders = new Map();
  let lockAcquisitions = 0;
  let currentNowMs = nowMs;

  function makeWorkbook(wbId, wbName) {
    const sheets = new Map();

    function createSheet(name, initialRows = [], hidden = false) {
      const grid = initialRows.map((r) => r.slice());
      const formulas = new Map();
      const notes = new Map();
      const styles = new Map();
      const validations = [];
      const colWidths = new Map();
      let conditionalFormatRules = [];
      let frozenRows = 0;
      let tabColor = null;
      let isHidden = Boolean(hidden);

      function ensureBounds(rCount, cCount) {
        while (grid.length < rCount) grid.push([]);
        for (let r = 0; r < grid.length; r += 1) {
          while (grid[r].length < cCount) grid[r].push("");
        }
      }

      function parseA1Range(a1) {
        const s = String(a1).trim().replace(/\$/g, "");
        const colIdx = (letters) => {
          let n = 0;
          for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
          return n;
        };
        const single = s.match(/^([A-Z]+)(\d+)$/i);
        if (single) {
          return { r1: Number(single[2]), c1: colIdx(single[1]), numRows: 1, numCols: 1 };
        }
        const openEndCol = s.match(/^([A-Z]+)(\d+):([A-Z]+)$/i);
        if (openEndCol) {
          const r1 = Number(openEndCol[2]);
          const c1 = colIdx(openEndCol[1]);
          const c2 = colIdx(openEndCol[3]);
          return {
            r1,
            c1,
            numRows: Math.max(1, Math.max(grid.length, 200) - r1 + 1),
            numCols: c2 - c1 + 1,
          };
        }
        const rect = s.match(/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/i);
        if (rect) {
          const r1 = Number(rect[2]);
          const r2 = Number(rect[4]);
          const c1 = colIdx(rect[1]);
          const c2 = colIdx(rect[3]);
          return {
            r1,
            c1,
            numRows: Math.max(1, r2 - r1 + 1),
            numCols: Math.max(1, c2 - c1 + 1),
          };
        }
        const fullCol = s.match(/^([A-Z]+):([A-Z]+)$/i);
        if (fullCol) {
          const c1 = colIdx(fullCol[1]);
          const c2 = colIdx(fullCol[2]);
          return {
            r1: 1,
            c1,
            numRows: Math.max(1, grid.length),
            numCols: c2 - c1 + 1,
          };
        }
        throw new Error(`Unsupported A1 range in mock sheet: ${a1}`);
      }

      function getRangeObj(r1, c1, numRows = 1, numCols = 1) {
        ensureBounds(r1 + numRows - 1, c1 + numCols - 1);
        return {
          _sheetName: name,
          _r1: r1,
          _c1: c1,
          _numRows: numRows,
          _numCols: numCols,
          getRow: () => r1,
          getColumn: () => c1,
          getNumRows: () => numRows,
          getNumColumns: () => numCols,
          getValue() {
            return grid[r1 - 1][c1 - 1];
          },
          setValue(v) {
            formulas.delete(`${r1}:${c1}`);
            grid[r1 - 1][c1 - 1] = v;
          },
          getDisplayValue() {
            return String(grid[r1 - 1][c1 - 1] ?? "");
          },
          getFormula() {
            return formulas.get(`${r1}:${c1}`) || "";
          },
          setFormula(fStr) {
            formulas.set(`${r1}:${c1}`, String(fStr));
            grid[r1 - 1][c1 - 1] = String(fStr);
          },
          getValues() {
            const out = [];
            for (let r = 0; r < numRows; r += 1) {
              out.push(grid[r1 - 1 + r].slice(c1 - 1, c1 - 1 + numCols));
            }
            return out;
          },
          setValues(vals) {
            ensureBounds(r1 + vals.length - 1, c1 + (vals[0]?.length || 1) - 1);
            for (let r = 0; r < vals.length; r += 1) {
              for (let c = 0; c < vals[r].length; c += 1) {
                const rr = r1 + r;
                const cc = c1 + c;
                formulas.delete(`${rr}:${cc}`);
                grid[rr - 1][cc - 1] = vals[r][c];
              }
            }
          },
          setNote(noteText) {
            notes.set(`${r1}:${c1}`, String(noteText));
          },
          getNote() {
            return notes.get(`${r1}:${c1}`) || "";
          },
          setBackground(bg) {
            styles.set(`${r1}:${c1}:bg`, String(bg));
          },
          setFontColor(fg) {
            styles.set(`${r1}:${c1}:fg`, String(fg));
          },
          setFontWeight(fw) {
            styles.set(`${r1}:${c1}:fw`, String(fw));
          },
          setDataValidation(rule) {
            const key = `${r1}:${c1}:${numRows}:${numCols}`;
            const idx = validations.findIndex((v) => v.key === key);
            const entry = { key, r1, c1, numRows, numCols, rule };
            if (idx >= 0) validations[idx] = entry;
            else validations.push(entry);
          },
        };
      }

      let activeRangeRef = null;
      const sheetApi = {
        getName: () => name,
        isSheetHidden: () => isHidden,
        showSheet: () => {
          isHidden = false;
        },
        hideSheet: () => {
          // Enforce real Google Sheets invariant: cannot hide the last remaining visible sheet.
          const visibleOthers = Array.from(sheets.values()).filter(
            (s) => s !== sheetApi && !s.isSheetHidden()
          );
          if (visibleOthers.length === 0) {
            throw new Error("You can't hide all the sheets in a document.");
          }
          isHidden = true;
        },
        setTabColor: (c) => {
          tabColor = c;
        },
        getTabColor: () => tabColor,
        setFrozenRows: (n) => {
          frozenRows = Number(n) || 0;
        },
        getFrozenRows: () => frozenRows,
        setColumnWidth: (col, w) => {
          colWidths.set(col, w);
        },
        getColumnWidth: (col) => colWidths.get(col) || null,
        getLastRow: () => grid.length,
        getLastColumn: () => grid.reduce((m, r) => Math.max(m, r.length), 0),
        getMaxRows: () => Math.max(grid.length, 250),
        setConditionalFormatRules: (rules) => {
          conditionalFormatRules = Array.isArray(rules) ? rules.slice() : [];
        },
        getConditionalFormatRules: () => conditionalFormatRules.slice(),
        getActiveRange: () => activeRangeRef || getRangeObj(2, 1, 1, 1),
        _setActiveRange: (r1, c1 = 1) => {
          activeRangeRef = getRangeObj(r1, c1, 1, 1);
        },
        deleteRow: (rowOneBased) => {
          if (rowOneBased >= 1 && rowOneBased <= grid.length) {
            grid.splice(rowOneBased - 1, 1);
          }
        },
        getDataRange: () => {
          const maxCols = grid.reduce((m, r) => Math.max(m, r.length), 1);
          return getRangeObj(1, 1, Math.max(1, grid.length), maxCols);
        },
        getRange: (...args) => {
          if (args.length === 1 && typeof args[0] === "string") {
            const p = parseA1Range(args[0]);
            return getRangeObj(p.r1, p.c1, p.numRows, p.numCols);
          }
          return getRangeObj(args[0], args[1], args[2] || 1, args[3] || 1);
        },
        _grid: grid,
        _formulas: formulas,
        _notes: notes,
        _styles: styles,
        _validations: validations,
        _colWidths: colWidths,
      };
      sheets.set(name, sheetApi);
      return sheetApi;
    }

    let activeSheetName = null;
    const wbApi = {
      getId: () => wbId,
      getName: () => wbName,
      getSheetByName: (n) => sheets.get(n) || null,
      getActiveSheet: () =>
        (activeSheetName ? sheets.get(activeSheetName) : null) || Array.from(sheets.values())[0] || null,
      _setActiveSheetName: (n) => {
        activeSheetName = n;
      },
      insertSheet: (n) => createSheet(n, []),
      deleteSheet: (sh) => {
        if (sh && typeof sh.getName === "function") sheets.delete(sh.getName());
      },
      getSheets: () => Array.from(sheets.values()),
      getOwner: () => ({ getEmail: () => ownerEmail }),
      getEditors: () => editors.map((em) => ({ getEmail: () => em })),
      _createSheet: createSheet,
    };
    workbooks.set(wbId, wbApi);
    return wbApi;
  }

  const coreWb = makeWorkbook("core-wb-id", "Monitoring_Core");
  const cfgSheet = coreWb._createSheet("Instructions_&_Apps_Script", []);
  cfgSheet.getRange("B6").setValues([[staffPasskey]]);

  const pendingHeaders = [
    "status", "hcad_num", "address", "suggested_year_built", "original_hcad_year",
    "historic_district", "contributing", "source_type", "source_citation", "source_url",
    "reviewed_by", "submitted_by", "submitted_at", "moderation_notes", "building_name",
    "alt_names", "bld_style", "architect",
    "triage_bucket_formula", "map_link_formula", "hcad_link_formula", "row_num_formula",
    "geometry_geojson",
  ];
  const pendingSheet = coreWb._createSheet("Pending_Submissions", [pendingHeaders]);
  // Seed ARRAYFORMULAs in S1:V1 (cols 19..22) that must NEVER be overwritten!
  pendingSheet.getRange(1, 19).setFormula("=ARRAYFORMULA(S_TRIAGE_FORMULA)");
  pendingSheet.getRange(1, 20).setFormula("=ARRAYFORMULA(T_MAP_FORMULA)");
  pendingSheet.getRange(1, 21).setFormula("=ARRAYFORMULA(U_HCAD_FORMULA)");
  pendingSheet.getRange(1, 22).setFormula("=ARRAYFORMULA(V_ROW_FORMULA)");

  coreWb._createSheet("Approved_Edits", [
    ["status", "hcad_num", "address", "suggested_year_built"],
    ["Approved", "0621100000014", "1127 KEY ST", 1925],
  ]);

  const surveyHeaders = [
    "survey_id", "surveyed_at", "review_status", "hcad_num", "address",
    "district_or_corridor", "integrity_grade", "condition_rating", "suggested_contributing",
    "windows_status", "cladding_material", "porch_integrity", "atlas_year_built",
    "observed_year_or_demo_note", "photo_url", "field_notes", "surveyor_name", "gps_lat_lng_acc",
  ];
  coreWb._createSheet("Field_Surveys", [surveyHeaders]);

  const rolesSpec = exported.TABLE_REGISTRY._Monitoring_Roles;
  coreWb._createSheet(
    "_Monitoring_Roles",
    [
      rolesSpec.headers,
      ["staff@preservation.example.org", "staff", "all", "Preservation Staff", "true", "2026-11-23T00:00:00Z"],
      ["screener@preservation.example.org", "screener", "area:priority:sunnyside", "Screener", "true", "2026-11-23T00:00:00Z"],
      ["inactive@preservation.example.org", "staff", "all", "Preservation Staff", "false", "2026-11-23T00:00:00Z"],
    ],
    true
  );

  let createdWbSeq = 1;
  const driveFiles = [];
  driveFolders.set("drive-backup-folder-1", {
    createFile(fileName, content, mimeType) {
      const f = {
        fileName,
        content,
        mimeType,
        trashed: false,
        getName: () => fileName,
        getContent: () => content,
        isTrashed: () => f.trashed,
        setTrashed: (val) => {
          f.trashed = Boolean(val);
        },
      };
      driveFiles.push(f);
      return f;
    },
    getFiles() {
      const active = driveFiles.filter((f) => !f.trashed);
      let idx = 0;
      return {
        hasNext: () => idx < active.length,
        next: () => active[idx++],
      };
    },
  });

  const env = {
    nowMs: () => currentNowMs,
    spreadsheetApp: {
      getActiveSpreadsheet: () => coreWb,
      openById: (id) => {
        const wb = workbooks.get(id);
        if (!wb) throw new Error(`Workbook not found: ${id}`);
        return wb;
      },
      create: (title) => {
        const id = `created-wb-${createdWbSeq++}`;
        const wb = makeWorkbook(id, title);
        wb._createSheet("Sheet1", [[""]]);
        return wb;
      },
      newDataValidation: () => {
        const spec = { type: "", values: null, range: null, showDropdown: true, allowInvalid: true };
        const builder = {
          requireCheckbox() {
            spec.type = "checkbox";
            return builder;
          },
          requireValueInList(values, showDropdown = true) {
            spec.type = "list";
            spec.values = Array.isArray(values) ? values.slice() : [];
            spec.showDropdown = Boolean(showDropdown);
            return builder;
          },
          requireValueInRange(range, showDropdown = true) {
            spec.type = "range";
            spec.range = range;
            spec.showDropdown = Boolean(showDropdown);
            return builder;
          },
          setAllowInvalid(flag) {
            spec.allowInvalid = Boolean(flag);
            return builder;
          },
          build() {
            return { ...spec };
          },
        };
        return builder;
      },
      newConditionalFormatRule: () => {
        const rule = { ranges: [], conditionType: "", value: "", bg: "", fg: "", bold: null };
        const builder = {
          setRanges(ranges) {
            rule.ranges = Array.isArray(ranges) ? ranges.slice() : [];
            return builder;
          },
          whenTextEqualTo(v) {
            rule.conditionType = "TEXT_EQ";
            rule.value = String(v);
            return builder;
          },
          whenTextContains(v) {
            rule.conditionType = "TEXT_CONTAINS";
            rule.value = String(v);
            return builder;
          },
          setBackground(bg) {
            rule.bg = String(bg);
            return builder;
          },
          setFontColor(fg) {
            rule.fg = String(fg);
            return builder;
          },
          setBold(b) {
            rule.bold = Boolean(b);
            return builder;
          },
          build() {
            return { ...rule };
          },
        };
        return builder;
      },
    },
    driveApp: {
      getFolderById: (id) => {
        const folder = driveFolders.get(id);
        if (!folder) throw new Error(`Drive folder not found: ${id}`);
        return folder;
      },
    },
    cacheService: {
      getScriptCache: () => ({
        get: (k) => (cacheMap.has(k) ? cacheMap.get(k) : null),
        put: (k, v) => cacheMap.set(k, String(v)),
        remove: (k) => cacheMap.delete(k),
      }),
    },
    propertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (propMap.has(k) ? propMap.get(k) : null),
        setProperty: (k, v) => propMap.set(k, String(v)),
      }),
    },
    lockService: {
      getScriptLock: () => ({
        waitLock: () => {
          lockAcquisitions += 1;
        },
        releaseLock: () => {},
      }),
    },
    urlFetchApp: {
      fetch: (url) => {
        const u = new URL(url);
        const tok = u.searchParams.get("id_token") || "";
        const entry = tokenDirectory[tok];
        if (!entry) {
          return {
            getResponseCode: () => 400,
            getContentText: () => JSON.stringify({ error_description: "Invalid Value" }),
          };
        }
        return {
          getResponseCode: () => entry.status || 200,
          getContentText: () => JSON.stringify(entry.claims),
        };
      },
    },
    contentService: null,
  };

  const controller = exported.createAppsScriptController(env);

  return {
    TABLE_REGISTRY: exported.TABLE_REGISTRY,
    controller,
    coreWb,
    workbooks,
    cacheMap,
    propMap,
    driveFiles,
    getLockAcquisitions: () => lockAcquisitions,
    setNowMs: (ms) => {
      currentNowMs = ms;
    },
    callGet(params = {}) {
      const resp = controller.doGet({ parameter: params });
      return { mime: resp.getMimeType(), text: resp.getContent() };
    },
    callPost(bodyObj) {
      const resp = controller.doPost({
        postData: { contents: JSON.stringify(bodyObj) },
      });
      return JSON.parse(resp.getContent());
    },
  };
}

