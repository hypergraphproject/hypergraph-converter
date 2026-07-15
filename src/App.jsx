import { useState, useCallback, useMemo, useRef, useEffect } from "react";
import { T, inputSt } from "./theme.js";
import ErrorBoundary from "./components/ErrorBoundary.jsx";
import BarChart from "./components/BarChart.jsx";
import Viz from "./components/Viz.jsx";
import { Pill, StatCard, MappingBox } from "./components/ui.jsx";
import { useUpload, useMultiUpload } from "./hooks/useFileUpload.js";
import { normalizeHyperedges, autoDetect, parseInputFormat } from "./utils/parsers.js";
import { parseBatchUpdates, applyBatchUpdates } from "./utils/batchUpdates.js";
import {
  buildH2V, buildV2H, buildH2H, buildV2V, buildCSR,
  expH2V, expV2H, expH2H, expIncidence, expBipartite, expClique, expMatrix, expCSRCsv, expCanonicalJSON,
  computeStats, countTriads, validateHes,
} from "./utils/mappings.js";
import {
  buildAiPrompt, DEFAULT_CUSTOM_PARSER, runCustomParser,
  buildBatchCustomParserTemplate, normalizeCustomParserOutput,
} from "./utils/customParser.js";
import AlgorithmsPanel from "./components/AlgorithmsPanel.jsx";
import { useAlgorithms } from "./hooks/useAlgorithms.js";
import AgentChatPanel from "./components/AgentChatPanel.jsx";
import {
  analyzeUploadBatch,
  detectUploadedFiles,
  findSuspiciousOutputWarnings,
  getFormatDetails,
  readUploadedTextFiles,
} from "./agent/fileDetection.js";
import {
  defaultBaseUrlForProvider,
  listLocalModels,
  testLocalModelConnection,
} from "./agent/localModelClient.js";
import {
  RECOMMENDED_OLLAMA_MODEL, LOCAL_MODEL_DISABLED_MESSAGE,
  isEmptyOrPlaceholderModel, loadLocalModelConfig, saveLocalModelConfig,
} from "./agent/localModelSettings.js";
import { buildLocalModelRequest, buildSafeModelPreview } from "./agent/modelPromptBuilder.js";
import { generateValidatedModelResponse, rawResponsePreview } from "./agent/modelReliability.js";
import { validateParserBatchBinding } from "./agent/parserBinding.js";
import { buildParserTrainingExample, downloadParserTrainingExample } from "./agent/trainingExampleBuilder.js";
import { generateParserFromMappingSpec } from "./agent/mappingSpecParserGenerator.js";
import { compareWithExpectedOutput, parseExpectedOutputText } from "./agent/expectedOutputComparison.js";
import { buildMappingFineTuneExample, downloadMappingArtifact } from "./agent/mappingSpecTrainingBuilder.js";
import { buildDeterministicPreMapping } from "./agent/deterministicPreMapping.js";
import { autoRepairMappingSpec } from "./agent/mappingSpecAutoRepair.js";
import { validateMappingWithSeverity } from "./agent/mappingSpecValidationSeverity.js";

const FMTS = [
  { id: "simple", label: "H2V / Simple", sub: "h0: A, B @time=2024", group: "core" },
  { id: "cornell", label: "Cornell / SNAP", sub: "nverts + simplices + times", group: "core" },
  { id: "incidence", label: "Incidence Edge List", sub: "hid, vid, time, weight per row", group: "core" },
  { id: "csv", label: "CSV", sub: "each row = one hyperedge", group: "core" },
  { id: "edgelist", label: "Edge List", sub: "v1 v2 per row", group: "core" },
  { id: "json", label: "JSON", sub: "[{id, vertices}] or canonical object", group: "core" },
  { id: "v2h", label: "V2H", sub: "A: h0, h2", group: "core" },
  { id: "h2h", label: "H2H", sub: "h0: h1[shared: A,B]", group: "core" },
  { id: "csr_json", label: "CSR JSON", sub: "{vertexIds, h2vCSR:{offsets,indices}}", group: "core" },
  { id: "csr_csv", label: "CSR / CSC CSV", sub: "vertexIds, rowOffsets, columnIndices…", group: "core" },
  { id: "adjlist", label: "Adjacency List", sub: "node: neighbor neighbor …", group: "core" },
  { id: "freeform", label: "Freeform / NLP", sub: "natural language → auto extract", group: "advanced" },
  { id: "ai_prompt", label: "AI Prompt", sub: "generate prompt for Claude / GPT", group: "advanced" },
  { id: "custom", label: "Custom Parser", sub: "write your own JS parser", group: "advanced" },
  { id: "batch", label: "Batch Updates", sub: "ADD_HYPEREDGE · REMOVE_VERTEX · …", group: "advanced" },
];

const EX = {
  simple: "h0 [t=10]: 1, 2, 3\nh1 [t=15]: 2, 4 @weight=2\nh2 [t=21]: 1, 3, 4, 5",
  cornell: { nv: "3\n2\n4", sv: "1\n2\n3\n2\n4\n1\n3\n4\n5", tv: "10\n15\n21" },
  incidence: "h0,1,10,1\nh0,2,10,1\nh0,3,10,1\nh1,2,15,2\nh1,4,15,2\nh2,1,21,1\nh2,3,21,1\nh2,4,21,1\nh2,5,21,1",
  csv: "1 2 3\n2 4\n1 3 4 5",
  edgelist: "1 2\n2 3\n1 3\n3 4",
  json: JSON.stringify([{ id: "h0", vertices: [1, 2, 3], time: 10 }, { id: "h1", vertices: [2, 4], time: 15, weight: 2 }, { id: "h2", vertices: [1, 3, 4, 5], time: 21 }], null, 2),
  v2h: "1: h0, h2\n2: h0, h1\n3: h0, h2\n4: h1, h2\n5: h2",
  h2h: "h0: h1[shared: 2], h2[shared: 1,3]\nh1: h0[shared: 2], h2[shared: 4]\nh2: h0[shared: 1,3], h1[shared: 4]",
  csr_json: JSON.stringify({ vertexIds: ["1", "2", "3", "4", "5"], hyperedgeIds: ["h0", "h1", "h2"], hyperedgeTimes: [10, 15, 21], h2vCSR: { offsets: [0, 3, 5, 9], indices: [0, 1, 2, 1, 3, 0, 2, 3, 4] } }, null, 2),
  csr_csv: "vertexIds,1,2,3,4,5\nhyperedgeIds,h0,h1,h2\nrowOffsets,0,3,5,9\ncolumnIndices,0,1,2,1,3,0,2,3,4\nhyperedgeTimes,10,15,21",
  adjlist: "1: 2 3\n2: 1 4\n3: 1 4\n4: 2 3",
  freeform: "Paper 1 has Alice, Bob, and Charlie as co-authors. Paper 2 involves Bob, Charlie, and David. Paper 3 was written by Alice and David together.",
  ai_prompt: "Paper 1 has Alice, Bob, and Charlie as co-authors.\nPaper 2 involves Bob, Charlie, and David.\nTransaction T10 includes Milk, Bread, Eggs.\nEvent EV1 includes P01, P02, P03.",
  custom: DEFAULT_CUSTOM_PARSER,
  batch: "ADD_HYPEREDGE h5: A, B, C\nREMOVE_HYPEREDGE h1\nADD_VERTEX h0: D\nREMOVE_VERTEX h2: A\nUPDATE_WEIGHT h0: 2.5\nUPDATE_TIME h0: 2027\nSET_ATTR h0: priority=high",
};

// ── App ───────────────────────────────────────────────────────────────────────
function AppCore() {
  const [fmt, setFmt] = useState("simple");
  const [texts, setTexts] = useState({});
  const [nv, setNv] = useState(""); const [sv, setSv] = useState(""); const [tv, setTv] = useState("");
  // Custom parser state
  const [customCode, setCustomCode] = useState(DEFAULT_CUSTOM_PARSER);
  const [customCodeVersion, setCustomCodeVersion] = useState(0);
  const [customCodeSource, setCustomCodeSource] = useState("default");
  const [customCodeBinding, setCustomCodeBinding] = useState(null);
  const [customFiles, setCustomFiles] = useState([]);
  const [customResult, setCustomResult] = useState(null);
  const [customErr, setCustomErr] = useState("");
  const [customRunning, setCustomRunning] = useState(false);
  const [customLogs, setCustomLogs] = useState([]);
  const [customResultId, setCustomResultId] = useState(null);
  // Optional local-model assist. Settings contain no keys and requests remain local-only.
  const [localModelConfig, setLocalModelConfig] = useState(loadLocalModelConfig);
  const [localModelStatus, setLocalModelStatus] = useState("disconnected");
  const [localModelMessage, setLocalModelMessage] = useState(
    localModelConfig.provider === "none" ? LOCAL_MODEL_DISABLED_MESSAGE : "Settings loaded. Start the external local runtime, then test the connection.",
  );
  const [localModelModels, setLocalModelModels] = useState([]);
  const [localModelBusy, setLocalModelBusy] = useState(false);
  const [lastModelAssist, setLastModelAssist] = useState(null);
  const [modelDebug, setModelDebug] = useState(null);
  // Agent uploads are isolated by event; file actions always use the active batch.
  const [agentFileBatches, setAgentFileBatches] = useState([]);
  const [activeBatchId, setActiveBatchId] = useState(null);
  const [lastTouchedBatchId, setLastTouchedBatchId] = useState(null);
  const [batchVersion, setBatchVersion] = useState(0);
  const batchCounterRef = useRef(0);
  const uploadNonceRef = useRef(0);
  const customResultCounterRef = useRef(0);
  const modelRunCounterRef = useRef(0);
  const starterCounterRef = useRef(0);
  // Batch state
  const [applyBatch, setApplyBatch] = useState(false);
  // (batchWarnings is derived below, together with finalHes)
  // Output state
  const [hes, setHes] = useState(null); const [warnings, setWarnings] = useState([]); const [err, setErr] = useState(""); const [loading, setLoading] = useState(false);
  const [vizLimit, setVizLimit] = useState(50); const [activeSection, setActiveSection] = useState("mappings");
  const [graphVersion, setGraphVersion] = useState(0);
  const [notice, setNotice] = useState("");
  const vizRef = useRef(null);
  const showNotice = msg => { setNotice(msg); setTimeout(() => setNotice(""), 3500); };
  const activeAgentBatch = useMemo(
    () => agentFileBatches.find(batch => batch.id === activeBatchId) ?? null,
    [activeBatchId, agentFileBatches],
  );
  const agentFiles = activeAgentBatch?.files ?? [];
  const agentDetection = activeAgentBatch?.detectedFormat ?? null;
  const activeBatchRef = useRef({ id: activeBatchId, version: activeAgentBatch?.version ?? 0 });

  useEffect(() => {
    activeBatchRef.current = { id: activeBatchId, version: activeAgentBatch?.version ?? 0 };
  }, [activeAgentBatch?.version, activeBatchId]);

  useEffect(() => {
    saveLocalModelConfig({
      provider: localModelConfig.provider,
      baseUrl: localModelConfig.baseUrl,
      model: localModelConfig.model,
      temperature: localModelConfig.temperature,
      timeoutMs: localModelConfig.timeoutMs,
      maxPreviewFiles: localModelConfig.maxPreviewFiles,
      maxPreviewLinesPerFile: localModelConfig.maxPreviewLinesPerFile,
    });
  }, [localModelConfig]);

  const txt = texts[fmt] ?? "";
  const setTxt = useCallback(v => {
    if (fmt === "batch" && applyBatch && hes?.length) setGraphVersion(version => version + 1);
    setTexts(previous => ({ ...previous, [fmt]: v }));
  }, [applyBatch, fmt, hes]);

  function updateCustomCode(code, source = "user", binding = undefined) {
    setCustomCode(code);
    setCustomCodeSource(source);
    if (binding !== undefined) setCustomCodeBinding(binding);
    else if (source === "default" || source === "example") setCustomCodeBinding(null);
    setCustomCodeVersion(version => version + 1);
  }

  const [fEl, fGo] = useUpload((c, f) => { setTxt(c); showNotice("Loaded: " + f.name); });
  const [nvEl, nvGo] = useUpload(c => setNv(c));
  const [svEl, svGo] = useUpload(c => setSv(c));
  const [tvEl, tvGo] = useUpload(c => setTv(c));
  const [cfEl, cfGo] = useMultiUpload(files => { setCustomFiles(files); setCustomCodeBinding(null); setCustomResult(null); setCustomResultId(null); setCustomErr(""); setCustomLogs([]); showNotice(files.length + " file(s) loaded."); });

  function loadEx() {
    if (fmt === "cornell") { setNv(EX.cornell.nv); setSv(EX.cornell.sv); setTv(EX.cornell.tv); }
    else if (fmt === "custom") { updateCustomCode(EX.custom, "example"); }
    else setTxt(EX[fmt] || "");
  }
  function sw(f) {
    setFmt(f);
    if (hes?.length) setGraphVersion(version => version + 1);
    setHes(null); setErr(""); setWarnings([]);
  }

  function copyAiPrompt() {
    const rawText = txt || "(paste your text above first)";
    const prompt = buildAiPrompt(rawText);
    navigator.clipboard.writeText(prompt)
      .then(() => showNotice("AI prompt copied! Paste into Claude or ChatGPT, then paste the returned JSON into the JSON tab."))
      .catch(() => showNotice("Copy failed — please copy manually from the preview below."));
  }

  function autoDetectFmt() {
    const t = fmt === "cornell" ? sv : txt;
    if (!t.trim()) { setErr("No text to auto-detect."); return; }
    const detected = autoDetect(t.trim());
    sw(detected); setTexts(p => ({ ...p, [detected]: t }));
    showNotice("Auto-detected format: " + detected);
  }

  const parseAndCommit = useCallback((targetFormat, payload, { preserveOnError = false } = {}) => {
    setErr(""); setLoading(true);
    if (!preserveOnError) { setHes(null); setWarnings([]); }
    return new Promise(resolve => setTimeout(() => {
      try {
        const raw = parseInputFormat(targetFormat, payload);
        if (!raw || !raw.length) throw new Error("No hyperedges found. Check your input.");
        const { hyperedges: norm, warnings: w } = normalizeHyperedges(raw);
        setHes(norm); setWarnings(w); setActiveSection("mappings");
        setGraphVersion(version => version + 1);
        const vertices = new Set(norm.flatMap(hyperedge => hyperedge.vertices.map(String))).size;
        const incidences = norm.reduce((sum, hyperedge) => sum + hyperedge.vertices.length, 0);
        resolve({ ok: true, hyperedgeCount: norm.length, vertexCount: vertices, incidenceCount: incidences, parsedHyperedges: norm });
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        setErr(message);
        resolve({ ok: false, error: message });
      }
      finally { setLoading(false); }
    }, 10));
  }, []);

  const parse = useCallback(() => {
    if (fmt === "custom" || fmt === "ai_prompt") {
      return Promise.resolve({ ok: false, error: "This route does not use the standard parser." });
    }
    return parseAndCommit(fmt, { text: txt, nverts: nv, simplices: sv, times: tv }, { preserveOnError: true });
  }, [fmt, nv, parseAndCommit, sv, tv, txt]);

  function payloadForAgentFiles(files, targetFormat) {
    if (targetFormat === "cornell") {
      const byName = fragment => files.find(file => file.name.toLowerCase().includes(fragment))?.text ?? "";
      return { nverts: byName("nverts"), simplices: byName("simplices"), times: byName("times") };
    }
    return { text: files[0]?.text ?? "" };
  }

  function stageAgentFiles(files, targetFormat) {
    if (!files.length) return { ok: false, error: "Upload at least one file first." };
    if (targetFormat === "custom") {
      setCustomFiles(files);
      setCustomResult(null); setCustomResultId(null); setCustomErr(""); setCustomLogs([]);
      setFmt("custom"); setErr("");
      return { ok: true, formatId: "custom", label: "Custom Parser" };
    }
    if (targetFormat === "cornell") {
      const payload = payloadForAgentFiles(files, targetFormat);
      if (!payload.nverts || !payload.simplices) {
        return { ok: false, error: "Cornell / SNAP routing needs both nverts and simplices files." };
      }
      setNv(payload.nverts); setSv(payload.simplices); setTv(payload.times);
      setFmt("cornell"); setErr("");
      return { ok: true, formatId: "cornell", label: "Cornell / SNAP" };
    }
    if (files.length !== 1) {
      return { ok: false, error: "Multiple files need Cornell / SNAP or Custom Parser routing." };
    }
    const details = getFormatDetails(targetFormat);
    if (!details) return { ok: false, error: "That uploaded-file route is not supported." };
    setTexts(previous => ({ ...previous, [targetFormat]: files[0].text }));
    setFmt(targetFormat); setErr("");
    return { ok: true, formatId: targetFormat, label: details.label };
  }

  function buildAgentBatch(files, id, label, existingMode = null) {
    const analysis = analyzeUploadBatch(files, autoDetect);
    const parseMode = analysis.detectedFormat.formatId === "cornell"
      ? "together"
      : existingMode ?? (files.length === 1 ? "together" : "unknown");
    return {
      id,
      label,
      version: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      files,
      fileSummaries: analysis.fileSummaries,
      detectedFormat: analysis.detectedFormat,
      detectedRoles: analysis.detectedRoles,
      parseMode,
      metadataOnly: analysis.metadataOnly,
      batchUpdate: analysis.batchUpdate,
      separateGraphFiles: analysis.separateGraphFiles,
      mixedFormats: analysis.mixedFormats,
      modelStatus: "none",
      parserStatus: "none",
      modelRuns: [],
      statsSnapshot: null,
      mappingSpec: null,
      mappingSource: "none",
      mappingRevision: 0,
      mappingSpecStatus: "none",
      mappingSpecValidationErrors: [],
      mappingValidationWarnings: [],
      mappingRepairNotes: [],
      mappingInformationalNotes: [],
      deterministicDraftMapping: null,
      modelRefinedMapping: null,
      repairedMapping: null,
      mappingValidation: null,
      selectedMappingForParser: null,
      preMappingDiagnostics: null,
      mappingSpecAccepted: false,
      mappingFeedback: {
        accepted: false,
        rejected: false,
        corrected: false,
        parserWorked: null,
        notes: "",
      },
      mappingPreview: null,
      mappingUserIntent: "",
      generatedParserFromMapping: "",
      expectedOutputComparison: null,
      fineTuneExamples: [],
      status: "active",
    };
  }

  function recordBatchModelRun(batchId, run) {
    setAgentFileBatches(current => current.map(batch => {
      if (batch.id !== batchId) return batch;
      const modelRuns = [...(batch.modelRuns ?? []), run].slice(-8);
      const modelStatus = run.status === "generated"
        ? "generated"
        : run.status === "repaired"
          ? "repaired"
          : run.status === "failed"
            ? "failed"
            : batch.modelStatus;
      return {
        ...batch,
        modelRuns,
        modelStatus,
        parserStatus: run.parserInserted ? "inserted" : batch.parserStatus,
        updatedAt: new Date().toISOString(),
      };
    }));
  }

  function updateBatchParserStatus(batchId, parserStatus, statsSnapshot = undefined) {
    if (!batchId) return;
    setAgentFileBatches(current => current.map(batch => batch.id === batchId ? {
      ...batch,
      parserStatus,
      ...(statsSnapshot === undefined ? {} : { statsSnapshot }),
      updatedAt: new Date().toISOString(),
    } : batch));
  }

  function updateBatchMapping(batchId, patch) {
    if (!batchId) return;
    setAgentFileBatches(current => current.map(batch => batch.id === batchId ? {
      ...batch,
      ...patch,
      updatedAt: new Date().toISOString(),
    } : batch));
    setBatchVersion(version => version + 1);
  }

  function mappingPreviewFor(batch) {
    return buildSafeModelPreview(batch, {
      maxPreviewFiles: localModelConfig.maxPreviewFiles,
      maxPreviewLinesPerFile: localModelConfig.maxPreviewLinesPerFile,
    });
  }

  function buildMappingWorkflow(batch, candidate = null, {
    preview = null,
    deterministicDraft = null,
    diagnostics = null,
    expectedOutputComparison = null,
  } = {}) {
    const safePreview = preview ?? mappingPreviewFor(batch);
    const preMapping = deterministicDraft && diagnostics
      ? { spec: deterministicDraft, diagnostics }
      : buildDeterministicPreMapping(batch, safePreview);
    const repair = autoRepairMappingSpec(candidate ?? preMapping.spec, {
      batch,
      preview: safePreview,
      deterministicDraft: preMapping.spec,
      diagnostics: preMapping.diagnostics,
    });
    const repairedCandidate = candidate !== null && repair.originalSpec == null ? null : repair.spec;
    const validation = validateMappingWithSeverity(repairedCandidate, {
      batch,
      preview: safePreview,
      repairNotes: repair.repairNotes,
      autoRepairWarnings: repair.warnings,
      expectedOutputComparison,
    });
    return { preview: safePreview, preMapping, repair, validation };
  }

  function mappingPatchFromWorkflow(workflow, source, userIntent, extra = {}) {
    return {
      mappingSpec: workflow.validation.spec,
      mappingSource: source,
      mappingSpecStatus: workflow.validation.status,
      mappingSpecValidationErrors: workflow.validation.fatalErrors,
      mappingValidationWarnings: workflow.validation.warnings,
      mappingRepairNotes: workflow.validation.repairNotes,
      mappingInformationalNotes: workflow.validation.informationalNotes,
      deterministicDraftMapping: workflow.preMapping.spec,
      repairedMapping: workflow.validation.spec,
      mappingValidation: {
        fatalErrors: workflow.validation.fatalErrors,
        repairableErrors: workflow.validation.repairableErrors,
        repairNotes: workflow.validation.repairNotes,
        warnings: workflow.validation.warnings,
        informationalNotes: workflow.validation.informationalNotes,
        status: workflow.validation.status,
      },
      selectedMappingForParser: workflow.validation.canGenerateParser ? "repairedMapping" : null,
      preMappingDiagnostics: workflow.preMapping.diagnostics,
      mappingPreview: workflow.preview,
      mappingUserIntent: userIntent,
      ...extra,
    };
  }

  function generateDeterministicMapping(userIntent = "Infer a mapping without a model") {
    if (!activeAgentBatch) return { ok: false, error: "Upload an active file batch first." };
    const workflow = buildMappingWorkflow(activeAgentBatch);
    updateBatchMapping(activeAgentBatch.id, mappingPatchFromWorkflow(
      workflow,
      workflow.repair.changed ? "deterministic repaired" : "deterministic draft",
      userIntent,
      {
        mappingRevision: (activeAgentBatch.mappingRevision ?? 0) + 1,
        modelRefinedMapping: null,
        mappingSpecAccepted: false,
        generatedParserFromMapping: "",
        mappingFeedback: {
          ...(activeAgentBatch.mappingFeedback ?? {}),
          accepted: false,
          rejected: false,
        },
      },
    ));
    return workflow.validation.canGenerateParser
      ? {
        ok: true,
        spec: workflow.validation.spec,
        validation: workflow.validation,
        message: workflow.repair.repairNotes.length
          ? `Created and auto-repaired a deterministic draft mapping. ${workflow.repair.repairNotes.join(" ")}`
          : "Created and validated a deterministic draft mapping. Review it or generate parser code from it.",
      }
      : { ok: false, spec: workflow.validation.spec, validation: workflow.validation, error: workflow.validation.message };
  }

  function validateActiveMappingSpec(candidate = activeAgentBatch?.mappingSpec) {
    if (!activeAgentBatch) return { ok: false, error: "Upload an active file batch first." };
    const workflow = buildMappingWorkflow(activeAgentBatch, candidate, {
      preview: activeAgentBatch.mappingPreview,
      deterministicDraft: activeAgentBatch.deterministicDraftMapping,
      diagnostics: activeAgentBatch.preMappingDiagnostics,
      expectedOutputComparison: activeAgentBatch.expectedOutputComparison,
    });
    updateBatchMapping(activeAgentBatch.id, mappingPatchFromWorkflow(
      workflow,
      workflow.repair.changed ? "repaired" : activeAgentBatch.mappingSource,
      activeAgentBatch.mappingUserIntent,
      {
        mappingRevision: (activeAgentBatch.mappingRevision ?? 0) + (workflow.repair.changed ? 1 : 0),
        modelRefinedMapping: activeAgentBatch.modelRefinedMapping,
      },
    ));
    return workflow.validation.canGenerateParser
      ? { ok: true, spec: workflow.validation.spec, validation: workflow.validation, message: `Mapping status: ${workflow.validation.status.replaceAll("_", " ")}.` }
      : { ok: false, spec: workflow.validation.spec, validation: workflow.validation, error: workflow.validation.message };
  }

  function applyEditedMappingSpec(jsonText, source = "user edited") {
    if (!activeAgentBatch) return { ok: false, error: "Upload an active file batch first." };
    const workflow = buildMappingWorkflow(activeAgentBatch, jsonText, {
      preview: activeAgentBatch.mappingPreview,
      deterministicDraft: activeAgentBatch.deterministicDraftMapping,
      diagnostics: activeAgentBatch.preMappingDiagnostics,
      expectedOutputComparison: activeAgentBatch.expectedOutputComparison,
    });
    updateBatchMapping(activeAgentBatch.id, mappingPatchFromWorkflow(
      workflow,
      workflow.repair.changed ? `${source} + repaired` : source,
      activeAgentBatch.mappingUserIntent,
      {
        mappingRevision: (activeAgentBatch.mappingRevision ?? 0) + 1,
        modelRefinedMapping: activeAgentBatch.modelRefinedMapping,
        mappingSpecAccepted: false,
        mappingFeedback: {
          ...(activeAgentBatch.mappingFeedback ?? {}),
          accepted: false,
          rejected: false,
          corrected: source === "user edited" ? true : activeAgentBatch.mappingFeedback?.corrected,
        },
      },
    ));
    return workflow.validation.canGenerateParser
      ? { ok: true, spec: workflow.validation.spec, validation: workflow.validation, message: "Your edited mapping was auto-repaired where safe, validated, and stored only with this batch." }
      : { ok: false, spec: workflow.validation.spec, validation: workflow.validation, error: workflow.validation.message };
  }

  function autoRepairActiveMapping() {
    if (!activeAgentBatch?.mappingSpec) return { ok: false, error: "There is no active mapping to repair." };
    return applyEditedMappingSpec(activeAgentBatch.mappingSpec, "auto repaired");
  }

  function useDeterministicDraftMapping() {
    if (!activeAgentBatch?.deterministicDraftMapping) return generateDeterministicMapping("Use deterministic draft");
    const workflow = buildMappingWorkflow(activeAgentBatch, activeAgentBatch.deterministicDraftMapping, {
      preview: activeAgentBatch.mappingPreview,
      deterministicDraft: activeAgentBatch.deterministicDraftMapping,
      diagnostics: activeAgentBatch.preMappingDiagnostics,
      expectedOutputComparison: activeAgentBatch.expectedOutputComparison,
    });
    updateBatchMapping(activeAgentBatch.id, mappingPatchFromWorkflow(
      workflow,
      workflow.repair.changed ? "deterministic repaired" : "deterministic draft",
      activeAgentBatch.mappingUserIntent,
      { mappingRevision: (activeAgentBatch.mappingRevision ?? 0) + 1 },
    ));
    return workflow.validation.canGenerateParser
      ? { ok: true, spec: workflow.validation.spec, message: "The deterministic draft is selected after auto-repair and validation." }
      : { ok: false, error: workflow.validation.message };
  }

  function useRepairedMapping() {
    if (!activeAgentBatch?.repairedMapping) return { ok: false, error: "There is no repaired mapping available." };
    return validateActiveMappingSpec(activeAgentBatch.repairedMapping);
  }

  function generateParserFromActiveMapping() {
    const candidate = activeAgentBatch?.repairedMapping ?? activeAgentBatch?.mappingSpec;
    if (!candidate) return { ok: false, error: "Generate or enter a mapping spec first." };
    const workflow = buildMappingWorkflow(activeAgentBatch, candidate, {
      preview: activeAgentBatch.mappingPreview,
      deterministicDraft: activeAgentBatch.deterministicDraftMapping,
      diagnostics: activeAgentBatch.preMappingDiagnostics,
      expectedOutputComparison: activeAgentBatch.expectedOutputComparison,
    });
    if (!workflow.validation.canGenerateParser) return { ok: false, error: workflow.validation.message, validation: workflow.validation };
    const generated = generateParserFromMappingSpec(workflow.validation.spec);
    if (!generated.ok) {
      if (generated.builtinRoute) {
        return { ok: false, error: generated.error, builtinRoute: generated.builtinRoute };
      }
      return generated;
    }
    const generatedAt = new Date().toISOString();
    const mappingRevision = (activeAgentBatch.mappingRevision ?? 0) + (workflow.repair.changed ? 1 : 0);
    const repairComment = workflow.validation.repairNotes.length
      ? `// Mapping auto-repair notes:\n${workflow.validation.repairNotes.map(note => `// - ${note}`).join("\n")}\n`
      : "";
    const generatedCode = `${repairComment}${generated.code}`;
    const modelRunId = `mapping-parser-${++starterCounterRef.current}`;
    const binding = {
      batchId: activeAgentBatch.id,
      batchVersion: activeAgentBatch.version ?? 1,
      parseMode: activeAgentBatch.parseMode,
      mappingRevision,
      modelRunId,
      generatedAt,
      modelProvider: "deterministic-mapping",
      modelName: "",
    };
    setCustomFiles(activeAgentBatch.files);
    updateCustomCode(generatedCode, "mapping", binding);
    setCustomResult(null); setCustomResultId(null); setCustomErr(""); setCustomLogs([]);
    setFmt("custom"); setErr("");
    updateBatchMapping(activeAgentBatch.id, {
      ...mappingPatchFromWorkflow(workflow, activeAgentBatch.mappingSource, activeAgentBatch.mappingUserIntent, {
        mappingRevision,
        modelRefinedMapping: activeAgentBatch.modelRefinedMapping,
      }),
      generatedParserFromMapping: generatedCode,
      selectedMappingForParser: "repairedMapping",
      parserStatus: "inserted",
    });
    setLastModelAssist(current => ({
      ...(current?.batchId === activeAgentBatch.id ? current : {}),
      task: "generate_parser_from_mapping",
      batchId: activeAgentBatch.id,
      batchVersion: activeAgentBatch.version ?? 1,
      userIntent: activeAgentBatch.mappingUserIntent ?? "",
      modelOutput: workflow.validation.spec,
      validationResult: { passed: true, warnings: workflow.validation.warnings, errors: [] },
      preview: activeAgentBatch.mappingPreview,
      parserRunResult: { passed: false, stats: null },
      userAccepted: Boolean(activeAgentBatch.mappingFeedback?.accepted),
      localRuntime: { provider: "deterministic-mapping", baseUrlType: "local", model: "" },
      finalParserInserted: true,
      fallbackUsed: false,
      binding,
      createdAt: generatedAt,
    }));
    return {
      ok: true,
      code: generatedCode,
      kind: generated.kind,
      binding,
      message: "Parser generated from the validated mapping and inserted into Custom Parser Studio. It has not been run yet.",
    };
  }

  function setActiveMappingFeedback(patch) {
    if (!activeAgentBatch?.mappingSpec) return { ok: false, error: "There is no active mapping spec to review." };
    const feedback = { ...(activeAgentBatch.mappingFeedback ?? {}), ...patch };
    updateBatchMapping(activeAgentBatch.id, {
      mappingFeedback: feedback,
      mappingSpecAccepted: Boolean(feedback.accepted),
    });
    return { ok: true, feedback };
  }

  function exportActiveMappingSpec() {
    if (!activeAgentBatch?.mappingSpec) return { ok: false, error: "There is no mapping spec to export." };
    downloadMappingArtifact(activeAgentBatch.mappingSpec, `${activeAgentBatch.id}-dataset-mapping-spec.json`);
    return { ok: true };
  }

  function exportMappingFineTuneExample(includeFullFiles = false) {
    if (!activeAgentBatch?.mappingSpec) return { ok: false, error: "Generate and validate a mapping spec first." };
    const example = buildMappingFineTuneExample({
      batch: activeAgentBatch,
      preview: activeAgentBatch.mappingPreview ?? mappingPreviewFor(activeAgentBatch),
      userIntent: activeAgentBatch.mappingUserIntent,
      mappingSpec: activeAgentBatch.mappingSpec,
      deterministicDraftMapping: activeAgentBatch.deterministicDraftMapping,
      modelRefinedMapping: activeAgentBatch.modelRefinedMapping,
      repairedMapping: activeAgentBatch.repairedMapping,
      mappingValidation: activeAgentBatch.mappingValidation,
      selectedMappingForParser: activeAgentBatch.selectedMappingForParser,
      parserCode: activeAgentBatch.generatedParserFromMapping,
      parserRunStats: activeAgentBatch.statsSnapshot,
      expectedOutputComparison: activeAgentBatch.expectedOutputComparison,
      feedback: activeAgentBatch.mappingFeedback,
      includeFullFiles,
    });
    updateBatchMapping(activeAgentBatch.id, {
      fineTuneExamples: [...(activeAgentBatch.fineTuneExamples ?? []), example].slice(-20),
    });
    downloadMappingArtifact(example, `${activeAgentBatch.id}-mapping-finetune-example.json`);
    return { ok: true, includeFullFiles, fileCount: example.input.filePreviews.length };
  }

  function exportMappingFineTuneJsonl() {
    const examples = agentFileBatches.flatMap(batch => batch.fineTuneExamples ?? []);
    if (!examples.length) return { ok: false, error: "Export at least one mapping fine-tuning example first." };
    downloadMappingArtifact(examples.map(example => JSON.stringify(example)).join("\n"), "hypergraph-mapping-finetune-examples.jsonl", "application/x-ndjson");
    return { ok: true, count: examples.length };
  }

  function compareActiveExpectedOutput() {
    if (!activeAgentBatch?.mappingSpec) return { ok: false, error: "Generate a mapping spec first." };
    if (!customResult?.hyperedges?.length) return { ok: false, error: "Run the generated parser first so there is an actual result to compare." };
    const expectedMapping = activeAgentBatch.mappingSpec.files?.find(file => file.role === "validation_expected_output" && file.useAsInput === false);
    if (!expectedMapping) return { ok: false, error: "The mapping does not identify an expected-output validation file." };
    const expectedFile = activeAgentBatch.files.find(file => file.name === expectedMapping.fileName);
    if (!expectedFile) return { ok: false, error: "The mapped expected-output file is no longer in the active batch." };
    const expectedValue = parseExpectedOutputText(expectedFile.text, expectedFile.name);
    const comparison = compareWithExpectedOutput(customResult.hyperedges, expectedValue);
    updateBatchMapping(activeAgentBatch.id, { expectedOutputComparison: comparison });
    return comparison.ok
      ? { ok: true, comparison, message: `Compared parser output with ${expectedFile.name}: ${comparison.vertexSetsMatched}/${comparison.vertexSetsTotal} hyperedge vertex sets matched.` }
      : { ok: false, comparison, error: comparison.warnings.join(" ") };
  }

  function renameAgentBatch(batchId, label) {
    const nextLabel = String(label ?? "").trim().slice(0, 80);
    if (!nextLabel) return { ok: false, error: "Enter a non-empty batch name." };
    const batch = agentFileBatches.find(item => item.id === batchId);
    if (!batch) return { ok: false, error: "That batch no longer exists." };
    setAgentFileBatches(current => current.map(item => item.id === batchId
      ? { ...item, label: nextLabel, updatedAt: new Date().toISOString() }
      : item));
    setBatchVersion(version => version + 1);
    return { ok: true, batch: { ...batch, label: nextLabel } };
  }

  function duplicateAgentBatch(batchId) {
    const source = agentFileBatches.find(item => item.id === batchId);
    if (!source) return { ok: false, error: "That batch no longer exists." };
    const batchNumber = ++batchCounterRef.current;
    const nonce = `duplicate-${Date.now()}-${batchNumber}`;
    const files = source.files.map((file, index) => ({ ...file, id: `${nonce}-${index}` }));
    const duplicate = {
      ...buildAgentBatch(files, `batch-${batchNumber}`, `${source.label} copy`, source.parseMode),
      status: "active",
    };
    setAgentFileBatches(current => [
      ...current.map(batch => ({ ...batch, status: "inactive" })),
      duplicate,
    ]);
    setActiveBatchId(duplicate.id);
    setLastTouchedBatchId(duplicate.id);
    setBatchVersion(version => version + 1);
    setCustomFiles([]);
    setCustomResult(null); setCustomResultId(null); setCustomErr(""); setCustomLogs([]);
    return { ok: true, batch: duplicate };
  }

  function deleteAgentBatch(batchId) {
    const batch = agentFileBatches.find(item => item.id === batchId);
    if (!batch) return { ok: false, error: "That batch no longer exists." };
    if (batchId === activeBatchId) return clearAgentFiles();
    setAgentFileBatches(current => current.filter(item => item.id !== batchId));
    setBatchVersion(version => version + 1);
    return { ok: true, removedBatch: batch };
  }

  function previousAgentBatch() {
    const activeIndex = agentFileBatches.findIndex(batch => batch.id === activeBatchId);
    if (activeIndex > 0) return agentFileBatches[activeIndex - 1];
    if (activeIndex === 0) return null;
    return agentFileBatches.at(-1) ?? null;
  }

  async function uploadAgentFiles(rawFiles) {
    try {
      const uploadNonce = `${Date.now()}-${++uploadNonceRef.current}`;
      const files = await readUploadedTextFiles(rawFiles, uploadNonce);
      const batchNumber = ++batchCounterRef.current;
      const batch = buildAgentBatch(files, `batch-${batchNumber}`, `Batch ${batchNumber}`);
      const previousBatchId = activeBatchId;
      setAgentFileBatches(previous => [
        ...previous.map(item => ({ ...item, status: "inactive" })),
        batch,
      ]);
      setActiveBatchId(batch.id); setLastTouchedBatchId(batch.id);
      setBatchVersion(version => version + 1);
      setCustomResult(null); setCustomResultId(null); setCustomErr(""); setCustomLogs([]);
      if (batch.detectedFormat.formatId === "custom") setCustomFiles(files);
      const names = files.map(file => file.name).join(", ");
      return {
        ok: true,
        count: files.length,
        names,
        batch,
        batchId: batch.id,
        hadPreviousBatch: Boolean(previousBatchId),
        previousBatchId,
        detection: batch.detectedFormat,
        message: previousBatchId
          ? `Uploaded ${files.length} new file${files.length === 1 ? "" : "s"} as ${batch.label}, a new dataset batch. Do you want to parse this new batch or add it to the previous batch?`
          : `Uploaded ${files.length} file${files.length === 1 ? "" : "s"} as ${batch.label}: ${names}.`,
      };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  function clearAgentFiles() {
    if (!activeAgentBatch) return { ok: false, error: "There is no active upload batch." };
    const remaining = agentFileBatches.filter(batch => batch.id !== activeBatchId);
    const nextActive = remaining.at(-1) ?? null;
    setAgentFileBatches(remaining.map(batch => ({ ...batch, status: batch.id === nextActive?.id ? "active" : "inactive" })));
    setActiveBatchId(nextActive?.id ?? null); setLastTouchedBatchId(nextActive?.id ?? null);
    setBatchVersion(version => version + 1);
    setCustomFiles(customCodeBinding?.batchId === nextActive?.id ? nextActive.files : []);
    setCustomResult(null); setCustomErr(""); setCustomLogs([]);
    setCustomResultId(null);
    return { ok: true, remaining: nextActive?.files.length ?? 0, activeBatch: nextActive };
  }

  function clearAllAgentBatches() {
    setAgentFileBatches([]); setActiveBatchId(null); setLastTouchedBatchId(null);
    setBatchVersion(version => version + 1);
    setCustomFiles([]); setCustomResult(null); setCustomResultId(null); setCustomErr(""); setCustomLogs([]);
    return { ok: true };
  }

  function setActiveAgentBatch(batchId) {
    const batch = agentFileBatches.find(item => item.id === batchId);
    if (!batch) return { ok: false, error: "That upload batch no longer exists." };
    setAgentFileBatches(previous => previous.map(item => ({ ...item, status: item.id === batchId ? "active" : "inactive" })));
    setActiveBatchId(batchId); setLastTouchedBatchId(batchId);
    setBatchVersion(version => version + 1);
    setCustomFiles(customCodeBinding?.batchId === batchId ? batch.files : []);
    setCustomResult(null); setCustomResultId(null); setCustomErr(""); setCustomLogs([]);
    return { ok: true, batch };
  }

  function viewPreviousAgentBatch() {
    const previous = previousAgentBatch();
    return previous ? setActiveAgentBatch(previous.id) : { ok: false, error: "There is no previous upload batch." };
  }

  function clearPreviousAgentBatch() {
    const previous = previousAgentBatch();
    if (!previous) return { ok: false, error: "There is no previous upload batch." };
    setAgentFileBatches(current => current.filter(batch => batch.id !== previous.id));
    setBatchVersion(version => version + 1);
    return { ok: true, removedBatch: previous };
  }

  function addActiveFilesToPreviousBatch() {
    const previous = previousAgentBatch();
    if (!previous || !activeAgentBatch) return { ok: false, error: "A previous and active batch are both required." };
    const merged = {
      ...buildAgentBatch(
        [...previous.files, ...activeAgentBatch.files],
        previous.id,
        previous.label,
        "unknown",
      ),
      version: (previous.version ?? 1) + 1,
      createdAt: previous.createdAt,
      modelRuns: previous.modelRuns ?? [],
    };
    const currentId = activeAgentBatch.id;
    setAgentFileBatches(current => current
      .filter(batch => batch.id !== currentId)
      .map(batch => batch.id === previous.id ? merged : { ...batch, status: "inactive" }));
    setActiveBatchId(previous.id); setLastTouchedBatchId(previous.id);
    setBatchVersion(version => version + 1);
    setCustomFiles([]); setCustomResult(null); setCustomResultId(null); setCustomErr(""); setCustomLogs([]);
    return { ok: true, batch: merged };
  }

  function setAgentBatchParseMode(mode) {
    if (!activeAgentBatch) return { ok: false, error: "There is no active upload batch." };
    if (!["unknown", "together", "separate"].includes(mode)) return { ok: false, error: "Unsupported parse mode." };
    const updated = {
      ...activeAgentBatch,
      parseMode: mode,
      ...(activeAgentBatch.mappingSpec ? {
        mappingSpecStatus: "invalid",
        mappingSpecValidationErrors: [`Batch parse mode changed to ${mode}. Update and validate the mapping before generating a new parser.`],
      } : {}),
      version: (activeAgentBatch.version ?? 1) + 1,
      updatedAt: new Date().toISOString(),
    };
    setAgentFileBatches(current => current.map(batch => batch.id === updated.id ? updated : batch));
    setLastTouchedBatchId(updated.id); setBatchVersion(version => version + 1);
    setCustomResult(null); setCustomResultId(null);
    return { ok: true, batch: updated };
  }

  function removeAgentFile(fileId) {
    const next = agentFiles.filter(file => file.id !== fileId);
    if (!next.length) return clearAgentFiles();
    const updated = {
      ...buildAgentBatch(next, activeAgentBatch.id, activeAgentBatch.label, next.length === 1 ? "together" : activeAgentBatch.parseMode),
      version: (activeAgentBatch.version ?? 1) + 1,
      createdAt: activeAgentBatch.createdAt,
      modelRuns: activeAgentBatch.modelRuns ?? [],
      modelStatus: activeAgentBatch.modelStatus ?? "none",
      parserStatus: activeAgentBatch.parserStatus ?? "none",
      statsSnapshot: activeAgentBatch.statsSnapshot ?? null,
    };
    setAgentFileBatches(current => current.map(batch => batch.id === updated.id ? updated : batch));
    setLastTouchedBatchId(updated.id); setBatchVersion(version => version + 1);
    setCustomFiles(current => current.filter(file => file.id !== fileId));
    setCustomResult(null); setCustomResultId(null);
    return { ok: true, remaining: next.length, detection: updated.detectedFormat, batch: updated };
  }

  function autoDetectAgentFiles() {
    if (!agentFiles.length) return { ok: false, error: "Upload at least one file first." };
    const analysis = analyzeUploadBatch(agentFiles, autoDetect);
    const detection = analysis.detectedFormat;
    const updated = {
      ...activeAgentBatch,
      ...analysis,
      detectedFormat: detection,
      version: (activeAgentBatch.version ?? 1) + 1,
      updatedAt: new Date().toISOString(),
    };
    setAgentFileBatches(current => current.map(batch => batch.id === updated.id ? updated : batch));
    setBatchVersion(version => version + 1);
    if (!detection.formatId) return { ok: false, error: detection.reason, detection };
    const staged = stageAgentFiles(agentFiles, detection.formatId);
    return { ...staged, detection };
  }

  function routeAgentFiles(targetFormat) {
    const staged = stageAgentFiles(agentFiles, targetFormat);
    if (!staged.ok) return staged;
    const details = getFormatDetails(targetFormat);
    const detection = {
      formatId: targetFormat,
      routeId: details?.routeId ?? null,
      label: staged.label,
      confidence: "user-selected",
      reason: `You selected the ${staged.label} route for the attached file${agentFiles.length === 1 ? "" : "s"}.`,
    };
    const updated = {
      ...activeAgentBatch,
      detectedFormat: detection,
      version: (activeAgentBatch.version ?? 1) + 1,
      updatedAt: new Date().toISOString(),
    };
    setAgentFileBatches(current => current.map(batch => batch.id === updated.id ? updated : batch));
    setBatchVersion(version => version + 1);
    return { ...staged, detection };
  }

  function useAgentFilesWithCustomParser() {
    return routeAgentFiles("custom");
  }

  function prepareCustomParserForActiveBatch() {
    if (!activeAgentBatch) return { ok: false, error: "Upload files first." };
    if (agentFiles.length > 1 && activeAgentBatch.parseMode === "unknown") {
      return { ok: false, error: "Confirm whether these files should be parsed together or separately first." };
    }
    const generatedAt = new Date().toISOString();
    const modelRunId = `starter-${++starterCounterRef.current}`;
    const binding = {
      batchId: activeAgentBatch.id,
      batchVersion: activeAgentBatch.version ?? 1,
      parseMode: activeAgentBatch.parseMode,
      modelRunId,
      generatedAt,
      modelProvider: "deterministic",
      modelName: "",
    };
    setCustomFiles(agentFiles);
    updateCustomCode(buildBatchCustomParserTemplate(activeAgentBatch), "deterministic", binding);
    setCustomResult(null); setCustomResultId(null); setCustomErr(""); setCustomLogs([]);
    setFmt("custom"); setErr("");
    updateBatchParserStatus(activeAgentBatch.id, "inserted");
    setLastModelAssist(current => ({
      task: "deterministic_starter",
      batchId: activeAgentBatch.id,
      batchVersion: activeAgentBatch.version ?? 1,
      userIntent: "Generate deterministic starter parser",
      modelOutput: null,
      validationResult: { passed: true, warnings: ["Deterministic starter requires user review and column adjustments."] },
      preview: current?.batchId === activeAgentBatch.id ? current.preview : null,
      modelAttempts: current?.batchId === activeAgentBatch.id ? current.modelAttempts ?? [] : [],
      parserRunResult: { passed: false, stats: null },
      userAccepted: false,
      localRuntime: { provider: "deterministic", baseUrlType: "local", model: "" },
      finalParserInserted: true,
      fallbackUsed: true,
      createdAt: generatedAt,
    }));
    return {
      ok: true,
      formatId: "custom",
      mode: activeAgentBatch.parseMode,
      binding,
      message: activeAgentBatch.parseMode === "separate"
        ? "Generated a separate-file starter. The dashboard displays one active graph at a time, so select one file per run."
        : "Generated a deterministic combined starter for the active batch. It is commented, safe, and has not been run.",
    };
  }

  async function parseAgentFiles(targetFormat) {
    if (!agentFiles.length) return { ok: false, error: "Upload at least one file first." };
    if (activeAgentBatch.metadataOnly) return { ok: false, error: "This looks like metadata only. I need an edge, incidence, or hyperedge membership file to build a graph." };
    if (agentFiles.length > 1 && activeAgentBatch.parseMode === "unknown" && agentDetection?.formatId !== "cornell") {
      return { ok: false, error: "Confirm whether the active files should be parsed together or separately first." };
    }
    if (activeAgentBatch.parseMode === "separate") {
      return { ok: false, error: "The dashboard displays one active graph at a time. Choose one file or parse the batch together as a temporal dataset." };
    }
    const detection = agentDetection ?? detectUploadedFiles(agentFiles, autoDetect);
    const formatToUse = targetFormat || detection.formatId;
    if (!formatToUse) return { ok: false, error: detection.reason };
    if (formatToUse === "custom") return { ok: false, error: "Use Custom Parser, then run its code with confirmation." };
    const staged = stageAgentFiles(agentFiles, formatToUse);
    if (!staged.ok) return staged;
    const result = await parseAndCommit(formatToUse, payloadForAgentFiles(agentFiles, formatToUse), { preserveOnError: true });
    if (!result.ok) return result;
    const suspiciousWarnings = findSuspiciousOutputWarnings(result.parsedHyperedges, activeAgentBatch);
    if (suspiciousWarnings.length) setWarnings(current => [...current, ...suspiciousWarnings]);
    const statsSnapshot = {
      vertices: result.vertexCount,
      hyperedges: result.hyperedgeCount,
      incidences: result.incidenceCount,
    };
    setAgentFileBatches(current => current.map(batch => batch.id === activeAgentBatch.id
      ? { ...batch, statsSnapshot, updatedAt: new Date().toISOString() }
      : batch));
    const safeResult = { ...result };
    delete safeResult.parsedHyperedges;
    return { ...safeResult, suspiciousWarnings };
  }

  function updateLocalModelSettings(patch) {
    setLocalModelConfig(current => {
      const providerChanged = patch.provider !== undefined && patch.provider !== current.provider;
      const nextProvider = patch.provider ?? current.provider;
      const next = {
        ...current,
        ...patch,
        provider: nextProvider,
      };
      if (providerChanged && patch.baseUrl === undefined) next.baseUrl = defaultBaseUrlForProvider(nextProvider);
      if (providerChanged
        && nextProvider === "ollama"
        && patch.model === undefined
        && isEmptyOrPlaceholderModel(current.model)) {
        next.model = RECOMMENDED_OLLAMA_MODEL;
      }
      next.temperature = Math.max(0, Math.min(1, Number(next.temperature ?? 0.1)));
      next.timeoutMs = Math.max(1000, Math.min(120000, Number(next.timeoutMs ?? 60000)));
      next.maxPreviewFiles = Math.max(1, Math.min(10, Number(next.maxPreviewFiles ?? 10)));
      next.maxPreviewLinesPerFile = Math.max(1, Math.min(50, Number(next.maxPreviewLinesPerFile ?? 50)));
      return next;
    });
    setLocalModelStatus("disconnected");
    if (patch.provider === "none") {
      setLocalModelMessage(LOCAL_MODEL_DISABLED_MESSAGE);
    } else if (patch.provider === "ollama") {
      setLocalModelMessage(`Ollama selected. Start the external runtime and ensure ${RECOMMENDED_OLLAMA_MODEL} (or your chosen model) is pulled, then test the connection.`);
    } else if (patch.provider === "llama-cpp") {
      setLocalModelMessage("llama.cpp selected. Start llama-server with a GGUF model, enter its served model name, then test the connection.");
    } else {
      setLocalModelMessage("Settings changed. Start the external local runtime, then test the connection.");
    }
    setLocalModelModels([]);
    return { ok: true };
  }

  function effectiveLocalModelConfig(overrides = {}) {
    const provider = overrides.provider ?? localModelConfig.provider;
    const providerChanged = provider !== localModelConfig.provider;
    let model = overrides.model ?? localModelConfig.model;
    if (providerChanged && provider === "ollama" && isEmptyOrPlaceholderModel(model)) {
      model = RECOMMENDED_OLLAMA_MODEL;
    }
    return {
      ...localModelConfig,
      ...overrides,
      provider,
      model,
      baseUrl: overrides.baseUrl ?? (providerChanged ? defaultBaseUrlForProvider(provider) : localModelConfig.baseUrl),
    };
  }

  async function testConfiguredLocalModel(overrides = {}) {
    const effective = effectiveLocalModelConfig(overrides);
    if (Object.keys(overrides).length) setLocalModelConfig(effective);
    setLocalModelBusy(true);
    setLocalModelStatus("connecting");
    setLocalModelMessage("Testing local connection…");
    try {
      const result = await testLocalModelConnection(effective);
      setLocalModelStatus("connected");
      setLocalModelMessage(result.message);
      setLocalModelModels(result.models);
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setLocalModelStatus("error");
      setLocalModelMessage(message);
      return { ok: false, error: message };
    } finally {
      setLocalModelBusy(false);
    }
  }

  async function listConfiguredLocalModels(overrides = {}) {
    const effective = effectiveLocalModelConfig(overrides);
    if (Object.keys(overrides).length) setLocalModelConfig(effective);
    setLocalModelBusy(true);
    try {
      const result = await listLocalModels(effective, { details: true });
      setLocalModelModels(result.models);
      setLocalModelStatus("connected");
      const message = result.listingAvailable
        ? `Found ${result.models.length} local model${result.models.length === 1 ? "" : "s"}.`
        : result.message;
      setLocalModelMessage(message);
      return { ok: true, ...result, message };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setLocalModelStatus("error");
      setLocalModelMessage(message);
      return { ok: false, error: message };
    } finally {
      setLocalModelBusy(false);
    }
  }

  async function runMappingSpecAssist(userIntent = "", repair = false) {
    if (!activeAgentBatch) return { ok: false, error: "Upload an active file batch first." };
    const batchSnapshot = activeAgentBatch;
    const versionSnapshot = batchSnapshot.version ?? 1;
    const task = repair ? "repair_mapping_spec" : "generate_mapping_spec";
    const modelRunId = `mapping-run-${++modelRunCounterRef.current}`;
    const generatedAt = new Date().toISOString();
    const previewLimits = {
      maxPreviewFiles: localModelConfig.maxPreviewFiles,
      maxPreviewLinesPerFile: localModelConfig.maxPreviewLinesPerFile,
    };
    const preview = buildSafeModelPreview(batchSnapshot, previewLimits);
    const preMapping = buildDeterministicPreMapping(batchSnapshot, preview);
    const draftWorkflow = buildMappingWorkflow(batchSnapshot, preMapping.spec, {
      preview,
      deterministicDraft: preMapping.spec,
      diagnostics: preMapping.diagnostics,
      expectedOutputComparison: batchSnapshot.expectedOutputComparison,
    });
    const saveDraftFallback = (reason, validationErrors = []) => {
      updateBatchMapping(batchSnapshot.id, mappingPatchFromWorkflow(
        draftWorkflow,
        draftWorkflow.repair.changed ? "deterministic repaired" : "deterministic draft",
        userIntent,
        {
          mappingRevision: (batchSnapshot.mappingRevision ?? 0) + 1,
          modelRefinedMapping: null,
          mappingSpecAccepted: false,
          generatedParserFromMapping: "",
          expectedOutputComparison: null,
        },
      ));
      if (!draftWorkflow.validation.canGenerateParser) {
        return { ok: false, error: `${reason} The deterministic draft is also invalid. ${draftWorkflow.validation.message}`, validationErrors };
      }
      return {
        ok: true,
        task,
        data: draftWorkflow.validation.spec,
        mappingSpec: draftWorkflow.validation.spec,
        mappingOnly: true,
        insertedParser: false,
        fallbackUsed: true,
        batchLabel: batchSnapshot.label,
        repairAttempts: 0,
        message: `The local model could not refine the mapping, but the deterministic draft mapping is valid after auto-repair. ${reason}`,
      };
    };

    if (localModelConfig.provider === "none") return saveDraftFallback(LOCAL_MODEL_DISABLED_MESSAGE);
    if (!localModelConfig.model.trim()) return saveDraftFallback("No local model name is selected.");
    if (localModelStatus !== "connected") return saveDraftFallback("The local model connection is not ready.");
    if (repair && !batchSnapshot.mappingSpec) return saveDraftFallback("There was no prior model mapping to repair.");

    let request = null;
    setLocalModelBusy(true);
    setLocalModelMessage(`Refining the deterministic DatasetMappingSpec for ${batchSnapshot.label} with schema enforcement…`);
    try {
      request = buildLocalModelRequest(task, {
        batch: batchSnapshot,
        userIntent,
        mappingSpec: repair ? batchSnapshot.mappingSpec : null,
        deterministicDraftMapping: preMapping.spec,
        preMappingDiagnostics: preMapping.diagnostics,
        previewLimits,
      });
      const result = await generateValidatedModelResponse({
        config: localModelConfig,
        request,
        expectedTask: task,
        expectedParseMode: batchSnapshot.parseMode,
        activeFileNames: batchSnapshot.files.map(file => file.name),
        validate: raw => {
          const autoRepair = autoRepairMappingSpec(raw, {
            batch: batchSnapshot,
            preview: request.preview,
            deterministicDraft: preMapping.spec,
            diagnostics: preMapping.diagnostics,
          });
          if (!autoRepair.originalSpec) {
            return {
              ok: false,
              data: null,
              errors: ["Model response did not contain a DatasetMappingSpec JSON object."],
              message: "The model response could not be extracted as mapping JSON.",
            };
          }
          const validation = validateMappingWithSeverity(autoRepair.spec, {
            batch: batchSnapshot,
            preview: request.preview,
            repairNotes: autoRepair.repairNotes,
            autoRepairWarnings: autoRepair.warnings,
            expectedOutputComparison: batchSnapshot.expectedOutputComparison,
          });
          return {
            ok: validation.canGenerateParser,
            data: validation.spec,
            errors: [...validation.fatalErrors, ...validation.repairableErrors],
            message: validation.message,
            modelRefinedSpec: autoRepair.originalSpec,
            repairNotes: autoRepair.repairNotes,
            severity: validation,
          };
        },
      });
      const validationErrors = result.validation?.errors ?? [];
      setModelDebug({
        batchId: batchSnapshot.id,
        batchVersion: versionSnapshot,
        task,
        modelRunId,
        modelProvider: localModelConfig.provider,
        modelName: localModelConfig.model,
        promptSummary: {
          filesIncluded: request.preview.files.length,
          promptChars: result.request?.promptChars ?? request.promptChars,
          previewIsPartial: request.previewIsPartial,
          mappingOnly: true,
          deterministicDraftIncluded: true,
          validationFiles: preMapping.diagnostics.validationFiles.map(file => file.fileName),
          sharedKeys: preMapping.diagnostics.sharedKeys,
        },
        lastRawResponse: rawResponsePreview(result.rawResponse),
        parsedJsonPreview: result.data,
        validationErrors,
        repairAttempts: result.repairAttempts,
        attempts: result.attempts,
      });
      if (!result.ok) {
        recordBatchModelRun(batchSnapshot.id, {
          id: modelRunId,
          task,
          provider: localModelConfig.provider,
          model: localModelConfig.model,
          status: "failed",
          createdAt: generatedAt,
          summary: result.error,
          validationErrors,
          parserInserted: false,
        });
        setLocalModelStatus("error");
        setLocalModelMessage("The model refinement failed; the deterministic draft remains available.");
        return { ...saveDraftFallback(result.error, validationErrors), repairAttempts: result.repairAttempts, offerFallback: true };
      }
      if (activeBatchRef.current.id !== batchSnapshot.id || activeBatchRef.current.version !== versionSnapshot) {
        return { ok: false, error: "The active batch changed while the local model was working. I discarded the response." };
      }
      const spec = result.data;
      const severity = result.validation?.severity ?? validateMappingWithSeverity(spec, {
        batch: batchSnapshot,
        preview: request.preview,
        repairNotes: result.validation?.repairNotes ?? [],
      });
      const refinedWorkflow = {
        preview: request.preview,
        preMapping,
        repair: {
          spec,
          originalSpec: result.validation?.modelRefinedSpec ?? spec,
          repairNotes: result.validation?.repairNotes ?? [],
          warnings: [],
          changed: Boolean(result.validation?.repairNotes?.length),
        },
        validation: severity,
      };
      updateBatchMapping(batchSnapshot.id, mappingPatchFromWorkflow(
        refinedWorkflow,
        severity.repairNotes.length ? "model refined + repaired" : "model refined",
        userIntent,
        {
          mappingRevision: (batchSnapshot.mappingRevision ?? 0) + 1,
          modelRefinedMapping: result.validation?.modelRefinedSpec ?? spec,
          mappingSpecAccepted: false,
          generatedParserFromMapping: "",
          expectedOutputComparison: null,
          mappingFeedback: {
            accepted: false,
            rejected: false,
            corrected: false,
            parserWorked: null,
            notes: "",
          },
        },
      ));
      const assist = {
        task,
        batchId: batchSnapshot.id,
        batchVersion: versionSnapshot,
        modelRunId,
        modelProvider: localModelConfig.provider,
        modelName: localModelConfig.model,
        userIntent,
        modelOutput: spec,
        validationResult: { passed: true, warnings: severity.warnings, errors: [] },
        preview: request.preview,
        modelAttempts: result.attempts,
        parserRunResult: { passed: false, stats: null },
        userAccepted: false,
        localRuntime: { provider: localModelConfig.provider, baseUrlType: "local", model: localModelConfig.model },
        finalParserInserted: false,
        fallbackUsed: false,
        createdAt: generatedAt,
      };
      setLastModelAssist(assist);
      recordBatchModelRun(batchSnapshot.id, {
        id: modelRunId,
        task,
        provider: localModelConfig.provider,
        model: localModelConfig.model,
        status: result.repairAttempts > 0 || severity.repairNotes.length ? "repaired" : "generated",
        createdAt: generatedAt,
        summary: spec.summary,
        validationErrors: [],
        parserInserted: false,
      });
      setLocalModelStatus("connected");
      setLocalModelMessage(`The deterministic draft was refined, auto-repaired, and validated for ${batchSnapshot.label}.`);
      return {
        ok: true,
        task,
        data: spec,
        mappingSpec: spec,
        mappingOnly: true,
        insertedParser: false,
        batchLabel: batchSnapshot.label,
        repairAttempts: result.repairAttempts,
        message: severity.repairNotes.length
          ? `I created a deterministic draft first, refined it with the local model, and auto-repaired the result. ${severity.repairNotes.join(" ")}`
          : "I created a deterministic draft mapping first and used the local model only to refine it. You can review it or generate parser code from it.",
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setLocalModelStatus("error");
      setLocalModelMessage("The model refinement failed; the deterministic draft remains available.");
      recordBatchModelRun(batchSnapshot.id, {
        id: modelRunId,
        task,
        provider: localModelConfig.provider,
        model: localModelConfig.model,
        status: "failed",
        createdAt: generatedAt,
        summary: message,
        validationErrors: [message],
        parserInserted: false,
      });
      return { ...saveDraftFallback(message, [message]), offerFallback: true };
    } finally {
      setLocalModelBusy(false);
    }
  }

  async function runLocalModelAssist(task, userIntent = "") {
    if (task === "generate_custom_parser" || task === "generate_mapping_spec") {
      return runMappingSpecAssist(userIntent, false);
    }
    if (task === "repair_mapping_spec") return runMappingSpecAssist(userIntent, true);
    if (!activeAgentBatch) return { ok: false, error: "Upload an active file batch first." };
    if (localModelConfig.provider === "none") return { ok: false, error: LOCAL_MODEL_DISABLED_MESSAGE };
    if (!localModelConfig.model.trim()) {
      return {
        ok: false,
        error: localModelConfig.provider === "llama-cpp"
          ? "Please enter the local model name served by llama.cpp before generating parser code."
          : "Enter or select a local model name first.",
      };
    }
    if (localModelStatus !== "connected") return { ok: false, error: "Test the local model connection before requesting model assistance." };
    if (["generate_custom_parser", "repair_custom_parser"].includes(task)
      && agentFiles.length > 1
      && activeAgentBatch.parseMode === "unknown") {
      return { ok: false, error: "Choose whether the active files should be parsed together or separately first." };
    }
    if (task === "generate_custom_parser" && activeAgentBatch.parseMode === "separate" && agentFiles.length > 1) {
      return { ok: false, error: "This batch is set to separate datasets. The dashboard visualizes one active graph at a time. Put each file in its own batch or activate one file before generating a parser." };
    }
    if (task === "repair_custom_parser" && !customCode.trim()) return { ok: false, error: "There is no current parser code to repair." };
    if (task === "repair_custom_parser" && !customErr.trim()) return { ok: false, error: "There is no latest custom parser error to repair." };

    const batchSnapshot = activeAgentBatch;
    const versionSnapshot = batchSnapshot.version ?? 1;
    const modelRunId = `model-run-${++modelRunCounterRef.current}`;
    const generatedAt = new Date().toISOString();
    const modelIdentity = {
      batchId: batchSnapshot.id,
      batchVersion: versionSnapshot,
      parseMode: batchSnapshot.parseMode,
      modelRunId,
      generatedAt,
      modelProvider: localModelConfig.provider,
      modelName: localModelConfig.model,
    };
    const activeFileNames = batchSnapshot.files.map(file => file.name);
    const previewLimits = {
      maxPreviewFiles: localModelConfig.maxPreviewFiles,
      maxPreviewLinesPerFile: localModelConfig.maxPreviewLinesPerFile,
    };
    const allAttempts = [];
    let roleAnalysis = null;
    let finalRequest = null;
    setLocalModelBusy(true);
    setLocalModelMessage(`Running ${task.replaceAll("_", " ")} with schema enforcement and active-batch previews…`);
    try {
      if (task === "generate_custom_parser") {
        const analysisRequest = buildLocalModelRequest("analyze_file_roles", {
          batch: batchSnapshot,
          userIntent,
          previewLimits,
        });
        const analysisResult = await generateValidatedModelResponse({
          config: localModelConfig,
          request: analysisRequest,
          expectedTask: "analyze_file_roles",
          expectedParseMode: batchSnapshot.parseMode,
          activeFileNames,
        });
        allAttempts.push(...analysisResult.attempts);
        finalRequest = analysisResult.request;
        if (!analysisResult.ok) {
          const validationErrors = analysisResult.validation?.errors ?? [];
          setModelDebug({
            ...modelIdentity,
            task: "analyze_file_roles",
            batchId: batchSnapshot.id,
            batchVersion: versionSnapshot,
            promptSummary: {
              filesIncluded: analysisRequest.preview.files.length,
              promptChars: analysisRequest.promptChars,
              previewIsPartial: analysisRequest.previewIsPartial,
            },
            lastRawResponse: rawResponsePreview(analysisResult.rawResponse),
            parsedJsonPreview: analysisResult.data,
            validationErrors,
            repairAttempts: analysisResult.repairAttempts,
            attempts: allAttempts,
          });
          recordBatchModelRun(batchSnapshot.id, {
            id: modelRunId,
            task,
            provider: localModelConfig.provider,
            model: localModelConfig.model,
            status: "failed",
            createdAt: generatedAt,
            summary: analysisResult.error,
            validationErrors,
            parserInserted: false,
          });
          setLocalModelStatus("error");
          setLocalModelMessage(analysisResult.error);
          setLastModelAssist({
            ...modelIdentity,
            task,
            batchId: batchSnapshot.id,
            batchVersion: versionSnapshot,
            userIntent,
            modelOutput: null,
            validationResult: { passed: false, warnings: [], errors: validationErrors },
            preview: analysisRequest.preview,
            modelAttempts: allAttempts,
            parserRunResult: { passed: false, stats: null },
            userAccepted: false,
            localRuntime: { provider: localModelConfig.provider, baseUrlType: "local", model: localModelConfig.model },
            finalParserInserted: false,
            fallbackUsed: false,
            createdAt: generatedAt,
          });
          return {
            ok: false,
            error: analysisResult.error,
            validationErrors,
            repairAttempts: analysisResult.repairAttempts,
            offerFallback: true,
          };
        }
        roleAnalysis = analysisResult.data;
        setLocalModelMessage(`File-role analysis validated for ${batchSnapshot.label}. Generating parser code with the confirmed ${batchSnapshot.parseMode} mode…`);
      }

      if (activeBatchRef.current.id !== batchSnapshot.id || activeBatchRef.current.version !== versionSnapshot) {
        return { ok: false, error: "The active batch changed while the local model was working. I discarded the response." };
      }

      const request = buildLocalModelRequest(task, {
        batch: batchSnapshot,
        currentParserCode: customCode,
        parserError: customErr,
        parserSource: customCodeSource,
        userIntent,
        previewLimits,
        fileRoleAnalysis: roleAnalysis,
      });
      const result = await generateValidatedModelResponse({
        config: localModelConfig,
        request,
        expectedTask: task,
        expectedParseMode: batchSnapshot.parseMode,
        activeFileNames,
      });
      allAttempts.push(...result.attempts);
      finalRequest = result.request;
      const validationErrors = result.validation?.errors ?? [];
      setModelDebug({
        ...modelIdentity,
        task,
        batchId: batchSnapshot.id,
        batchVersion: versionSnapshot,
        promptSummary: {
          filesIncluded: request.preview.files.length,
          promptChars: finalRequest?.promptChars ?? request.promptChars,
          previewIsPartial: request.previewIsPartial,
          twoStepAnalysis: Boolean(roleAnalysis),
        },
        lastRawResponse: rawResponsePreview(result.rawResponse),
        parsedJsonPreview: result.data,
        validationErrors,
        repairAttempts: result.repairAttempts,
        attempts: allAttempts,
        roleAnalysis,
      });
      if (!result.ok) {
        recordBatchModelRun(batchSnapshot.id, {
          id: modelRunId,
          task,
          provider: localModelConfig.provider,
          model: localModelConfig.model,
          status: "failed",
          createdAt: generatedAt,
          summary: result.error,
          validationErrors,
          parserInserted: false,
        });
        setLocalModelStatus("error");
        setLocalModelMessage(result.error);
        setLastModelAssist({
          ...modelIdentity,
          task,
          batchId: batchSnapshot.id,
          batchVersion: versionSnapshot,
          userIntent,
          modelOutput: result.data,
          validationResult: { passed: false, warnings: [], errors: validationErrors },
          preview: request.preview,
          modelAttempts: allAttempts,
          parserRunResult: { passed: false, stats: null },
          userAccepted: false,
          localRuntime: { provider: localModelConfig.provider, baseUrlType: "local", model: localModelConfig.model },
          finalParserInserted: false,
          fallbackUsed: false,
          createdAt: generatedAt,
        });
        return {
          ok: false,
          error: result.error,
          validationErrors,
          repairAttempts: result.repairAttempts,
          offerFallback: true,
        };
      }
      if (activeBatchRef.current.id !== batchSnapshot.id || activeBatchRef.current.version !== versionSnapshot) {
        return { ok: false, error: "The active batch changed while the local model was working. I discarded the response." };
      }

      const data = result.data;
      const insertsParser = task === "generate_custom_parser" || task === "repair_custom_parser";
      const binding = modelIdentity;
      if (insertsParser) {
        setCustomFiles(batchSnapshot.files);
        updateCustomCode(data.parserCode, "model", binding);
        setCustomResult(null); setCustomResultId(null); setCustomErr(""); setCustomLogs([]);
        setFmt("custom"); setErr("");
      }
      const assist = {
        ...modelIdentity,
        task,
        batchId: batchSnapshot.id,
        batchVersion: versionSnapshot,
        userIntent,
        modelOutput: data,
        validationResult: { passed: true, warnings: data.warnings ?? [], errors: [] },
        preview: request.preview,
        promptChars: finalRequest?.promptChars ?? request.promptChars,
        previewIsPartial: request.previewIsPartial,
        roleAnalysis,
        modelAttempts: allAttempts,
        parserRunResult: { passed: false, stats: null },
        userAccepted: false,
        localRuntime: {
          provider: localModelConfig.provider,
          baseUrlType: "local",
          model: localModelConfig.model,
        },
        finalParserInserted: insertsParser,
        fallbackUsed: false,
        binding,
        createdAt: generatedAt,
      };
      setLastModelAssist(assist);
      recordBatchModelRun(batchSnapshot.id, {
        id: modelRunId,
        task,
        provider: localModelConfig.provider,
        model: localModelConfig.model,
        status: result.repairAttempts > 0 || allAttempts.some(attempt => attempt.repaired) ? "repaired" : "generated",
        createdAt: generatedAt,
        summary: data.summary,
        validationErrors: [],
        parserInserted: insertsParser,
      });
      setLocalModelStatus("connected");
      setLocalModelMessage(`Local model returned a valid ${task.replaceAll("_", " ")} response for ${batchSnapshot.label}.`);
      return {
        ok: true,
        task,
        data,
        roleAnalysis,
        batchLabel: batchSnapshot.label,
        binding,
        insertedParser: insertsParser,
        promptChars: finalRequest?.promptChars ?? request.promptChars,
        previewIsPartial: request.previewIsPartial,
        repairAttempts: allAttempts.filter(attempt => attempt.repaired).length,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      recordBatchModelRun(batchSnapshot.id, {
        id: modelRunId,
        task,
        provider: localModelConfig.provider,
        model: localModelConfig.model,
        status: "failed",
        createdAt: generatedAt,
        summary: message,
        validationErrors: [message],
        parserInserted: false,
      });
      setModelDebug({
        ...modelIdentity,
        task,
        batchId: batchSnapshot.id,
        batchVersion: versionSnapshot,
        promptSummary: finalRequest ? { promptChars: finalRequest.promptChars } : null,
        lastRawResponse: "",
        parsedJsonPreview: null,
        validationErrors: [message],
        repairAttempts: allAttempts.filter(attempt => attempt.repaired).length,
        attempts: allAttempts,
        roleAnalysis,
      });
      setLocalModelStatus("error");
      setLocalModelMessage(message);
      return { ok: false, error: message, offerFallback: true };
    } finally {
      setLocalModelBusy(false);
    }
  }

  function exportParserTrainingExample(includeFullFiles = false) {
    if (!lastModelAssist) return { ok: false, error: "Generate or analyze a valid local-model response first." };
    if (!activeAgentBatch || activeAgentBatch.id !== lastModelAssist.batchId) {
      return { ok: false, error: "Reactivate the batch used for the latest model response before exporting its training example." };
    }
    const example = buildParserTrainingExample({
      batch: activeAgentBatch,
      preview: lastModelAssist.preview,
      userIntent: lastModelAssist.userIntent,
      modelOutput: lastModelAssist.modelOutput,
      validationResult: lastModelAssist.validationResult,
      parserRunResult: lastModelAssist.parserRunResult,
      userAccepted: lastModelAssist.userAccepted,
      includeFullFiles,
      localRuntime: lastModelAssist.localRuntime,
      modelAttempts: lastModelAssist.modelAttempts ?? [],
      finalParserInserted: Boolean(lastModelAssist.finalParserInserted),
      fallbackUsed: Boolean(lastModelAssist.fallbackUsed),
    });
    downloadParserTrainingExample(example);
    return { ok: true, includeFullFiles, fileCount: example.activeBatchSummary.files.length };
  }

  async function copyModelDebug(kind) {
    if (!modelDebug) return { ok: false, error: "No model debug information is available yet." };
    const text = kind === "prompt"
      ? JSON.stringify(modelDebug.promptSummary ?? {}, null, 2)
      : String(modelDebug.lastRawResponse ?? "");
    try {
      await navigator.clipboard.writeText(text);
      return { ok: true };
    } catch {
      return { ok: false, error: "The browser could not copy that debug text." };
    }
  }

  function exportModelDebugExample() {
    if (!modelDebug) return { ok: false, error: "No model debug information is available yet." };
    const payload = {
      version: 1,
      setupVersion: "v6-premapping-repair",
      exportedAt: new Date().toISOString(),
      includesFullFiles: false,
      modelSetup: { bundledModel: false, runtimeExternal: true },
      localRuntime: {
        provider: localModelConfig.provider,
        baseUrlType: "local",
        model: localModelConfig.model,
      },
      ...modelDebug,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `hypergraph-model-debug-${Date.now()}.json`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
    return { ok: true };
  }

  async function runCustom() {
    const bindingCheck = validateParserBatchBinding(customCodeBinding, activeAgentBatch, agentFileBatches);
    if (!bindingCheck.ok) return bindingCheck;
    const activeIds = new Set(agentFiles.map(file => file.id));
    const usesActiveBatch = customFiles.length > 0 && customFiles.every(file => activeIds.has(file.id));
    if (usesActiveBatch && customFiles.length > 1 && activeAgentBatch?.parseMode === "unknown") {
      return { ok: false, error: "Confirm whether the active files should be parsed together or separately before running Custom Parser." };
    }
    setCustomErr(""); setCustomResult(null); setCustomResultId(null); setCustomLogs([]); setCustomRunning(true);
    try {
      const raw = await runCustomParser(customCode, customFiles);
      setCustomLogs(raw.logs ?? []);
      const normalized = normalizeCustomParserOutput(raw.result);
      setCustomResult(normalized);
      const nextResultId = `result-${++customResultCounterRef.current}`;
      setCustomResultId(nextResultId);
      setCustomLogs(prev => [...prev, `✓ ${normalized.hyperedges.length} hyperedges parsed from ${normalized.source}.`]);
      if (normalized.warnings?.length) setCustomLogs(prev => [...prev, ...normalized.warnings.map(w => "⚠ " + w)]);
      if (normalized.hyperedges.length === 0) {
        updateBatchParserStatus(customCodeBinding?.batchId, "failed");
        return { ok: false, error: "Custom parser returned no hyperedges." };
      }
      const suspiciousWarnings = findSuspiciousOutputWarnings(normalized.hyperedges, usesActiveBatch ? activeAgentBatch : null);
      if (suspiciousWarnings.length) {
        setCustomLogs(prev => [...prev, ...suspiciousWarnings.map(warning => `⚠ ${warning}`)]);
      }
      const vertices = new Set(normalized.hyperedges.flatMap(hyperedge => hyperedge.vertices.map(String))).size;
      const incidences = normalized.hyperedges.reduce((sum, hyperedge) => sum + hyperedge.vertices.length, 0);
      let expectedOutputComparison = null;
      const expectedMapping = activeAgentBatch?.mappingSpec?.files?.find(file => file.role === "validation_expected_output" && file.useAsInput === false);
      const expectedFile = expectedMapping
        ? activeAgentBatch.files.find(file => file.name === expectedMapping.fileName)
        : null;
      if (expectedFile) {
        const expectedValue = parseExpectedOutputText(expectedFile.text, expectedFile.name);
        expectedOutputComparison = compareWithExpectedOutput(normalized.hyperedges, expectedValue);
        const comparisonLine = expectedOutputComparison.ok
          ? `Expected-output comparison: ${expectedOutputComparison.vertexSetsMatched}/${expectedOutputComparison.vertexSetsTotal} hyperedge vertex sets matched.`
          : `Expected-output comparison warning: ${expectedOutputComparison.warnings.join(" ")}`;
        setCustomLogs(prev => [...prev, comparisonLine]);
      }
      if (["model", "deterministic", "mapping"].includes(customCodeSource)) {
        setLastModelAssist(current => current ? {
          ...current,
          parserRunResult: {
            passed: true,
            stats: { vertices, hyperedges: normalized.hyperedges.length, incidences },
            warnings: [...(normalized.warnings ?? []), ...suspiciousWarnings],
          },
        } : current);
      }
      updateBatchParserStatus(customCodeBinding?.batchId, "ran", {
        vertices,
        hyperedges: normalized.hyperedges.length,
        incidences,
      });
      if (customCodeSource === "mapping" && customCodeBinding?.batchId) {
        const batch = agentFileBatches.find(item => item.id === customCodeBinding.batchId);
        updateBatchMapping(customCodeBinding.batchId, {
          expectedOutputComparison,
          mappingFeedback: { ...(batch?.mappingFeedback ?? {}), parserWorked: true },
        });
      }
      return { ok: true, hyperedgeCount: normalized.hyperedges.length, resultId: nextResultId, suspiciousWarnings, expectedOutputComparison };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setCustomErr(message); setCustomResultId(null); setCustomLogs(e.logs ?? []);
      if (["model", "deterministic", "mapping"].includes(customCodeSource)) {
        setLastModelAssist(current => current ? {
          ...current,
          parserRunResult: { passed: false, stats: null, error: message },
        } : current);
      }
      updateBatchParserStatus(customCodeBinding?.batchId, "failed");
      if (customCodeSource === "mapping" && customCodeBinding?.batchId) {
        const batch = agentFileBatches.find(item => item.id === customCodeBinding.batchId);
        updateBatchMapping(customCodeBinding.batchId, {
          mappingFeedback: { ...(batch?.mappingFeedback ?? {}), parserWorked: false },
        });
      }
      return { ok: false, error: message };
    }
    finally { setCustomRunning(false); }
  }

  function applyCustomResult() {
    if (!customResult?.hyperedges?.length) return { ok: false, error: "Run the custom parser and validate a non-empty preview first." };
    const bindingCheck = validateParserBatchBinding(customCodeBinding, activeAgentBatch, agentFileBatches);
    if (!bindingCheck.ok) return bindingCheck;
    try {
      setHes(customResult.hyperedges);
      setWarnings(customResult.warnings ?? []);
      setActiveSection("mappings");
      setGraphVersion(version => version + 1);
      if (["model", "deterministic", "mapping"].includes(customCodeSource)) {
        setLastModelAssist(current => current ? { ...current, userAccepted: true } : current);
      }
      updateBatchParserStatus(customCodeBinding?.batchId, "applied");
      showNotice(`Custom parser applied — ${customResult.hyperedges.length} hyperedges loaded.`);
      return { ok: true, hyperedgeCount: customResult.hyperedges.length };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setCustomErr(message);
      return { ok: false, error: message };
    }
  }

  function clearGraph() {
    if (!hes?.length) return { ok: false, error: "No graph is currently loaded." };
    setGraphVersion(version => version + 1);
    setHes(null);
    setWarnings([]);
    setErr("");
    setApplyBatch(false);
    setActiveSection("mappings");
    setVizLimit(50);
    return { ok: true };
  }

  function changeBatchApplication(nextValue) {
    if (nextValue !== applyBatch && hes?.length) setGraphVersion(version => version + 1);
    setApplyBatch(nextValue);
  }

  function scrollToVisualization() {
    if (!vizRef.current) return false;
    vizRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
    return true;
  }

  // Batch updates applied on top of existing hes
  const batchUpdates = useMemo(() => {
    const batchText = texts["batch"] ?? "";
    if (!batchText.trim()) return [];
    return parseBatchUpdates(batchText);
  }, [texts]);

  const batchApplication = useMemo(() => {
    if (!hes || !applyBatch || batchUpdates.length === 0) return { hyperedges: hes, warnings: [] };
    return applyBatchUpdates(hes, batchUpdates);
  }, [hes, applyBatch, batchUpdates]);
  const finalHes = batchApplication.hyperedges;
  const batchWarnings = batchApplication.warnings;

  const algo = useAlgorithms(finalHes);

  const h2v = useMemo(() => finalHes ? buildH2V(finalHes) : [], [finalHes]);
  const v2h = useMemo(() => finalHes ? buildV2H(finalHes) : [], [finalHes]);
  const h2h = useMemo(() => finalHes ? buildH2H(finalHes) : [], [finalHes]);
  const v2v = useMemo(() => finalHes ? buildV2V(finalHes) : [], [finalHes]);
  const csr = useMemo(() => finalHes ? buildCSR(finalHes) : null, [finalHes]);
  const st = useMemo(() => finalHes ? computeStats(finalHes) : null, [finalHes]);
  const ht = useMemo(() => expH2V(h2v), [h2v]);
  const vt = useMemo(() => expV2H(v2h), [v2h]);
  const ht2 = useMemo(() => expH2H(h2h), [h2h]);

  const h2vRows = h2v.map(r => [r.hid, r.time ?? "—", r.vertices.join(", "), r.weight && r.weight !== 1 ? r.weight : "1", String(r.vertices.length)]);
  const v2hRows = v2h.map(r => [String(r.vid), r.hyperedges.join(", "), String(r.hyperedges.length)]);
  const h2hRows = h2h.map(r => [r.hid, r.neighbors.length ? r.neighbors.map((n, i) => n + "[" + r.sharedVertices[i].join(",") + "]").join("  ") : "—", String(r.neighbors.length)]);
  const v2vRows = v2v.map(r => [String(r.src), String(r.dst), r.hyperedges.join(", "), String(r.weight)]);

  function dl(name, content) { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([content], { type: "text/plain" })); a.download = name; a.click(); }

  const EXPORTS = [
    { id: "h2v_txt", label: "h2v text", fn: "h2v.txt", text: () => ht },
    { id: "v2h_txt", label: "v2h text", fn: "v2h.txt", text: () => vt },
    { id: "h2h_txt", label: "h2h text", fn: "h2h.txt", text: () => ht2 },
    { id: "canonical", label: "Canonical JSON", fn: "canonical.json", text: () => expCanonicalJSON(finalHes ?? [], { fmt }) },
    { id: "incidence", label: "Incidence CSV", fn: "incidence.csv", text: () => expIncidence(finalHes ?? []) },
    { id: "bipartite", label: "Bipartite CSV", fn: "bipartite.csv", text: () => expBipartite(finalHes ?? []) },
    { id: "clique", label: "Clique CSV", fn: "clique.csv", text: () => expClique(finalHes ?? []) },
    { id: "matrix", label: "Matrix CSV", fn: "incidence_matrix.csv", text: () => expMatrix(finalHes ?? []) },
    { id: "csr_json", label: "CSR JSON", fn: "csr.json", text: () => JSON.stringify(csr, null, 2) },
    { id: "csr_csv", label: "CSR CSV", fn: "csr.csv", text: () => expCSRCsv(csr) },
    { id: "full_json", label: "Full JSON", fn: "hypergraph.json", text: () => JSON.stringify({ metadata: { E: st?.E, V: st?.V }, hyperedges: finalHes, h2v, v2h, h2h }, null, 2) },
    { id: "all_txt", label: "All mappings", fn: "all_mappings.txt", text: () => [ht, vt, ht2].join("\n\n---\n\n") },
  ];
  const [expId, setExpId] = useState("h2v_txt");
  const curExp = EXPORTS.find(e => e.id === expId) ?? EXPORTS[0];

  const SECTIONS = [
    { id: "mappings", label: "Mappings", color: T.accent },
    { id: "stats", label: "Statistics", color: T.teal },
    { id: "export", label: "Export", color: T.amber },
  ];

  const isCornell = fmt === "cornell";
  const isCustom = fmt === "custom";
  const isBatch = fmt === "batch";
  const isFreeform = fmt === "freeform";
  const isAiPrompt = fmt === "ai_prompt";
  const isNormalInput = !isCornell && !isCustom && !isBatch && !isFreeform && !isAiPrompt;

  // Derived batch preview
  const batchParsedCount = batchUpdates.length;
  const batchUnknownCount = batchUpdates.filter(u => u.op === "UNKNOWN").length;

  // Generated AI prompt preview (for copy-within-UI)
  const aiPromptText = useMemo(() => buildAiPrompt(txt || "(paste your messy data above)"), [txt]);
  const agentSummaryById = new Map((activeAgentBatch?.fileSummaries ?? []).map(summary => [summary.id, summary]));
  const previousBatch = previousAgentBatch();

  const agentState = {
    fmt,
    formatLabel: FMTS.find(f => f.id === fmt)?.label ?? fmt,
    activeSection,
    expId,
    vizLimit,
    stats: st,
    hasGraph: Boolean(finalHes?.length),
    hyperedgeCount: finalHes?.length ?? 0,
    vertexCount: st?.V ?? 0,
    incidenceCount: finalHes?.reduce((sum, hyperedge) => sum + hyperedge.vertices.length, 0) ?? 0,
    graphVersion,
    batchVersion,
    customResultId,
    agentFiles: agentFiles.map(({ id, name, size, type, extension }) => ({
      id, name, size, type, extension, role: agentSummaryById.get(id)?.role ?? "unknown",
    })),
    agentFileCount: agentFiles.length,
    agentDetection,
    agentBatches: agentFileBatches.map(batch => ({
      id: batch.id,
      label: batch.label,
      version: batch.version ?? 1,
      fileCount: batch.files.length,
      fileNames: batch.files.map(file => file.name),
      parseMode: batch.parseMode,
      detectedLabel: batch.detectedFormat?.label ?? "Unknown",
      rolesSummary: (batch.fileSummaries ?? []).slice(0, 4).map(file => `${file.name}: ${file.role}`),
      modelStatus: batch.modelStatus ?? "none",
      parserStatus: batch.parserStatus ?? "none",
      mappingSpecStatus: batch.mappingSpecStatus ?? "none",
      mappingDatasetType: batch.mappingSpec?.datasetType ?? null,
      mappingConfidence: batch.mappingSpec?.confidence ?? null,
      mappingRevision: batch.mappingRevision ?? 0,
      mappingRepairCount: batch.mappingRepairNotes?.length ?? 0,
      mappingWarningCount: batch.mappingValidationWarnings?.length ?? 0,
      statsSnapshot: batch.statsSnapshot ?? null,
      modelRuns: (batch.modelRuns ?? []).slice(-4),
      status: batch.status,
      createdAt: batch.createdAt,
    })),
    activeBatchId,
    lastTouchedBatchId,
    previousBatchId: previousBatch?.id ?? null,
    activeBatch: activeAgentBatch ? {
      id: activeAgentBatch.id,
      label: activeAgentBatch.label,
      version: activeAgentBatch.version ?? 1,
      fileNames: activeAgentBatch.files.map(file => file.name),
      parseMode: activeAgentBatch.parseMode,
      detectedFormat: activeAgentBatch.detectedFormat,
      fileSummaries: activeAgentBatch.fileSummaries,
      metadataOnly: activeAgentBatch.metadataOnly,
      batchUpdate: activeAgentBatch.batchUpdate,
      separateGraphFiles: activeAgentBatch.separateGraphFiles,
      mixedFormats: activeAgentBatch.mixedFormats,
      mappingSpec: activeAgentBatch.mappingSpec,
      mappingSource: activeAgentBatch.mappingSource ?? "none",
      mappingRevision: activeAgentBatch.mappingRevision ?? 0,
      mappingSpecStatus: activeAgentBatch.mappingSpecStatus ?? "none",
      mappingSpecValidationErrors: activeAgentBatch.mappingSpecValidationErrors ?? [],
      mappingValidationWarnings: activeAgentBatch.mappingValidationWarnings ?? [],
      mappingRepairNotes: activeAgentBatch.mappingRepairNotes ?? [],
      mappingInformationalNotes: activeAgentBatch.mappingInformationalNotes ?? [],
      deterministicDraftMapping: activeAgentBatch.deterministicDraftMapping,
      modelRefinedMapping: activeAgentBatch.modelRefinedMapping,
      repairedMapping: activeAgentBatch.repairedMapping,
      mappingValidation: activeAgentBatch.mappingValidation,
      selectedMappingForParser: activeAgentBatch.selectedMappingForParser,
      preMappingDiagnostics: activeAgentBatch.preMappingDiagnostics,
      mappingSpecAccepted: Boolean(activeAgentBatch.mappingSpecAccepted),
      mappingFeedback: activeAgentBatch.mappingFeedback,
      generatedParserFromMapping: activeAgentBatch.generatedParserFromMapping,
      expectedOutputComparison: activeAgentBatch.expectedOutputComparison,
      fineTuneExampleCount: activeAgentBatch.fineTuneExamples?.length ?? 0,
    } : null,
    customFileCount: customFiles.length,
    customCodeVersion,
    customCodeExists: Boolean(customCode.trim()),
    customCodeSource,
    customCodeBinding,
    customResultCount: customResult?.hyperedges?.length ?? 0,
    customErr,
    customRunning,
    loading,
    warningCount: warnings.length + batchWarnings.length,
    err,
    localModel: {
      config: localModelConfig,
      status: localModelStatus,
      message: localModelMessage,
      models: localModelModels,
      busy: localModelBusy,
      lastTask: lastModelAssist?.task ?? null,
      hasTrainingExample: Boolean(lastModelAssist),
      debug: modelDebug,
    },
  };

  const agentActions = {
    uploadAgentFiles,
    clearAgentFiles,
    clearAllAgentBatches,
    clearPreviousAgentBatch,
    viewPreviousAgentBatch,
    addActiveFilesToPreviousBatch,
    setActiveAgentBatch,
    renameAgentBatch,
    duplicateAgentBatch,
    deleteAgentBatch,
    setAgentBatchParseMode,
    removeAgentFile,
    autoDetectUploadedFiles: autoDetectAgentFiles,
    parseUploadedFiles: parseAgentFiles,
    routeUploadedFiles: routeAgentFiles,
    useUploadedFilesWithCustomParser: useAgentFilesWithCustomParser,
    prepareCustomParserForActiveBatch,
    generateDeterministicStarterParser: prepareCustomParserForActiveBatch,
    generateDeterministicMapping,
    validateActiveMappingSpec,
    applyEditedMappingSpec,
    autoRepairActiveMapping,
    useDeterministicDraftMapping,
    useRepairedMapping,
    generateParserFromActiveMapping,
    setActiveMappingFeedback,
    exportActiveMappingSpec,
    exportMappingFineTuneExample,
    exportMappingFineTuneJsonl,
    compareActiveExpectedOutput,
    updateLocalModelSettings,
    testConfiguredLocalModel,
    listConfiguredLocalModels,
    runLocalModelAssist,
    exportParserTrainingExample,
    copyModelDebug,
    exportModelDebugExample,
    switchInputFormat: sw,
    parseCurrentInput: parse,
    runCustomParser: runCustom,
    applyCustomParserResult: applyCustomResult,
    setVisualLimit: setVizLimit,
    setActiveSection,
    selectExportPreview: setExpId,
    clearGraph,
    scrollToVisualization,
  };

  return (
    <div style={{ background: T.bg, minHeight: "100vh", width: "100%", color: T.text, fontFamily: "-apple-system,BlinkMacSystemFont,'Segoe UI',system-ui,sans-serif" }}>
      {fEl}{nvEl}{svEl}{tvEl}{cfEl}

      {/* Nav */}
      <div style={{ background: T.surface, borderBottom: "1px solid " + T.border, display: "flex", alignItems: "center", gap: 16, height: 62, padding: "0 40px", boxSizing: "border-box", boxShadow: "0 1px 4px rgba(0,0,0,0.06)" }}>
        <div style={{ width: 34, height: 34, background: T.accent, borderRadius: 9, display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", fontSize: 18, flexShrink: 0 }}>⬡</div>
        <span style={{ fontWeight: 800, fontSize: 20, letterSpacing: -.5, color: T.text }}>Hypergraph Converter Studio</span>
        <div style={{ flex: 1 }} />
        {notice && <span style={{ fontSize: 13, color: T.green, fontWeight: 500, padding: "4px 12px", background: T.greenLt, borderRadius: 6, border: "1px solid " + T.green + "44" }}>{notice}</span>}
        <span style={{ fontSize: 13, color: T.textFaint, fontFamily: "monospace" }}>h2v · v2h · h2h</span>
      </div>

      <div style={{ padding: "32px 40px 100px", width: "100%", boxSizing: "border-box" }}>

        {/* Format pills — grouped */}
        <div style={{ marginBottom: 24 }}>
          <div style={{ fontSize: 12, color: T.textFaint, textTransform: "uppercase", letterSpacing: 1.2, marginBottom: 8, fontWeight: 700 }}>Input Format</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
            {FMTS.filter(f => f.group === "core").map(f => <Pill key={f.id} label={f.label} sub={f.sub} active={fmt === f.id} onClick={() => sw(f.id)} />)}
          </div>
          <div style={{ fontSize: 11, color: T.textFaint, textTransform: "uppercase", letterSpacing: 1, marginBottom: 8, fontWeight: 600 }}>Advanced</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {FMTS.filter(f => f.group === "advanced").map(f => {
              const colorMap = { freeform: T.purple, ai_prompt: T.purple, custom: T.teal, batch: T.amber };
              return <Pill key={f.id} label={f.label} sub={f.sub} active={fmt === f.id} onClick={() => sw(f.id)} color={colorMap[f.id]} />;
            })}
          </div>
        </div>

        {/* Input card */}
        <div style={{ background: T.surface, border: "1px solid " + T.border, borderRadius: 14, padding: 28, marginBottom: 20, boxShadow: "0 2px 8px rgba(0,0,0,0.06)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 18, flexWrap: "wrap", gap: 8 }}>
            <span style={{ fontSize: 16, fontWeight: 700, color: T.text }}>{FMTS.find(f => f.id === fmt)?.label}</span>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {!isCustom && !isBatch && !isAiPrompt && <button onClick={loadEx} style={{ padding: "6px 14px", borderRadius: 8, border: "1px solid " + T.border, background: T.card, color: T.textDim, fontSize: 13, cursor: "pointer", fontWeight: 500 }}>Load Example</button>}
              {!isCustom && !isBatch && !isCornell && !isAiPrompt && <button onClick={autoDetectFmt} style={{ padding: "6px 14px", borderRadius: 8, border: "1px solid " + T.teal, background: T.tealLt, color: T.teal, fontSize: 13, cursor: "pointer", fontWeight: 600 }}>Auto-detect</button>}
            </div>
          </div>

          {/* Cornell 3-panel */}
          {isCornell && (
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 16 }}>
              {[{ label: "nverts.txt", val: nv, set: setNv, ph: "3\n2\n4", go: nvGo }, { label: "simplices.txt", val: sv, set: setSv, ph: "1\n2\n3\n2\n4", go: svGo }, { label: "times.txt (opt)", val: tv, set: setTv, ph: "10\n15\n21", go: tvGo }].map(({ label, val, set, ph, go }) => (
                <div key={label}>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 7 }}><span style={{ fontSize: 13, color: T.textDim, fontFamily: "monospace", fontWeight: 600 }}>{label}</span><button onClick={go} style={{ fontSize: 13, color: T.accent, background: "none", border: "none", cursor: "pointer", padding: 0, fontWeight: 600 }}>↑ upload</button></div>
                  <textarea rows={8} placeholder={ph} value={val} onChange={e => set(e.target.value)} style={inputSt} />
                </div>
              ))}
            </div>
          )}

          {/* AI Prompt panel */}
          {isAiPrompt && (
            <div>
              <div style={{ fontSize: 13, color: T.purple, marginBottom: 12, padding: "10px 14px", background: T.purpleLt, borderRadius: 8, border: "1px solid " + T.purple + "33", lineHeight: 1.7 }}>
                <strong>How it works:</strong> Paste any messy or natural-language graph data below. Click <strong>Copy AI Prompt</strong> and paste it into Claude, ChatGPT, or Gemini. The LLM will return canonical JSON — paste that into the <strong>JSON</strong> tab and click Convert.
              </div>
              <textarea
                rows={9}
                value={txt}
                onChange={e => setTxt(e.target.value)}
                placeholder={EX.ai_prompt}
                style={inputSt}
              />
              <div style={{ display: "flex", gap: 10, marginTop: 14, alignItems: "center", flexWrap: "wrap" }}>
                <button
                  onClick={copyAiPrompt}
                  style={{ padding: "10px 24px", borderRadius: 9, background: T.purple, border: "none", color: "#fff", fontWeight: 700, fontSize: 14, cursor: "pointer", boxShadow: "0 3px 10px rgba(109,40,217,0.3)" }}
                >
                  ⬡ Copy AI Prompt
                </button>
                <span style={{ fontSize: 13, color: T.textDim }}>→ paste result into the <strong>JSON</strong> tab</span>
              </div>
              {txt.trim() && (
                <div style={{ marginTop: 16 }}>
                  <div style={{ fontSize: 12, color: T.textFaint, textTransform: "uppercase", letterSpacing: .7, fontWeight: 600, marginBottom: 8 }}>Generated prompt preview</div>
                  <div style={{ background: "#1E1E2E", borderRadius: 10, padding: 14, maxHeight: 200, overflowY: "auto", border: "1px solid " + T.border }}>
                    <pre style={{ margin: 0, fontSize: 11, fontFamily: "monospace", color: "#A0C0FF", whiteSpace: "pre-wrap", lineHeight: 1.7 }}>{aiPromptText}</pre>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Custom Parser panel */}
          {isCustom && (
            <div>
              <div style={{ fontSize: 13, color: T.textDim, marginBottom: 10, padding: "8px 12px", background: T.card, borderRadius: 8, border: "1px solid " + T.border, lineHeight: 1.7 }}>
                Define <code>async function parseHypergraph(files, helpers)</code>. Return an array, <code>{"{ canonicalHyperedges }"}</code>, <code>{"{ h2v }"}</code>, or <code>{"{ incidences }"}</code>.
                <br />Helpers available: <code>splitLines</code> · <code>parseCSV</code> · <code>unique</code> · <code>groupBy</code> · <code>toCanonical</code> · <code>buildFromIncidence</code>
              </div>
              <div style={{ display: "flex", gap: 8, marginBottom: 12, flexWrap: "wrap", alignItems: "center" }}>
                <button onClick={cfGo} style={{ padding: "6px 14px", borderRadius: 8, border: "1px solid " + T.accent, background: T.accentLt, color: T.accent, fontSize: 13, cursor: "pointer", fontWeight: 600 }}>↑ Upload files</button>
                {customFiles.length > 0 && <span style={{ fontSize: 13, color: T.textDim }}>{customFiles.length} file(s): {customFiles.map(f => f.name).join(", ")}</span>}
                {customFiles.length > 0 && <button onClick={() => { setCustomFiles([]); setCustomResult(null); setCustomResultId(null); }} style={{ fontSize: 12, color: T.textDim, background: "none", border: "none", cursor: "pointer" }}>clear</button>}
              </div>
              <textarea rows={14} value={customCode} onChange={e => updateCustomCode(e.target.value, "user")} style={{ ...inputSt, fontFamily: "monospace", fontSize: 12 }} />
              <div style={{ display: "flex", gap: 10, marginTop: 12, alignItems: "center", flexWrap: "wrap" }}>
                <button onClick={runCustom} disabled={customRunning} style={{ padding: "9px 24px", borderRadius: 8, background: customRunning ? T.textFaint : T.teal, border: "none", color: "#fff", fontWeight: 700, fontSize: 14, cursor: customRunning ? "not-allowed" : "pointer" }}>
                  {customRunning ? "Running…" : "▶ Run Parser"}
                </button>
                {customResult && (
                  <button onClick={applyCustomResult} style={{ padding: "9px 20px", borderRadius: 8, background: T.green, border: "none", color: "#fff", fontWeight: 700, fontSize: 13, cursor: "pointer" }}>
                    Apply to graph →
                  </button>
                )}
                {customErr && <span style={{ fontSize: 13, color: T.rose }}>⚠ {customErr}</span>}
              </div>
              {customLogs.length > 0 && (
                <div style={{ marginTop: 12, background: "#1E1E2E", borderRadius: 8, padding: 12, maxHeight: 140, overflowY: "auto" }}>
                  <div style={{ fontSize: 10, color: "#888", textTransform: "uppercase", letterSpacing: .6, marginBottom: 6 }}>Console output</div>
                  {customLogs.map((l, i) => <div key={i} style={{ fontSize: 12, fontFamily: "monospace", color: l.startsWith("⚠") ? "#FFB347" : l.startsWith("✓") ? "#7CFC00" : "#A0C0FF", lineHeight: 1.6 }}>{l}</div>)}
                </div>
              )}
              {customResult && (
                <div style={{ marginTop: 12, background: T.greenLt, border: "1px solid " + T.green + "44", borderRadius: 8, padding: 12 }}>
                  <div style={{ fontSize: 12, color: T.green, fontWeight: 600, marginBottom: 4 }}>
                    Preview — {customResult.hyperedges.length} hyperedges · source: {customResult.source}
                  </div>
                  <pre style={{ fontSize: 11, fontFamily: "monospace", color: T.text, margin: 0, whiteSpace: "pre-wrap", maxHeight: 120, overflowY: "auto" }}>
                    {JSON.stringify(customResult.hyperedges.slice(0, 3), null, 2)}
                    {customResult.hyperedges.length > 3 ? "\n…" : ""}
                  </pre>
                </div>
              )}
            </div>
          )}

          {/* Batch Updates panel */}
          {isBatch && (
            <div>
              <div style={{ fontSize: 13, color: T.textDim, marginBottom: 10, padding: "10px 14px", background: T.card, borderRadius: 8, border: "1px solid " + T.border, lineHeight: 1.8 }}>
                <strong>Supported commands</strong><br />
                <code>ADD_HYPEREDGE h5: A, B, C</code> · <code>REMOVE_HYPEREDGE h2</code><br />
                <code>ADD_VERTEX h1: D</code> · <code>REMOVE_VERTEX h3: A</code><br />
                <code>UPDATE_WEIGHT h4: 2.5</code> · <code>UPDATE_TIME h4: 2027</code> · <code>SET_ATTR h1: priority=high</code><br />
                <span style={{ color: T.amber }}>Convert a base dataset first, then enable Apply below.</span>
              </div>
              <textarea rows={9} value={txt} onChange={e => setTxt(e.target.value)} placeholder={EX.batch} style={inputSt} />
              <div style={{ marginTop: 14, display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
                <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, color: T.textDim, cursor: "pointer" }}>
                  <input type="checkbox" checked={applyBatch} onChange={e => changeBatchApplication(e.target.checked)} style={{ width: 16, height: 16, accentColor: T.accent }} />
                  Apply batch commands to current hypergraph
                </label>
                {batchParsedCount > 0 && (
                  <span style={{ fontSize: 13, color: T.textDim }}>
                    {batchParsedCount} command{batchParsedCount !== 1 ? "s" : ""} parsed
                    {batchUnknownCount > 0 ? <span style={{ color: T.amber }}> · {batchUnknownCount} unknown</span> : ""}
                  </span>
                )}
              </div>
              {batchWarnings.length > 0 && applyBatch && (
                <div style={{ marginTop: 12, padding: "10px 14px", background: T.amberLt, border: "1px solid " + T.amber + "55", borderRadius: 8 }}>
                  <div style={{ fontSize: 12, color: T.amber, fontWeight: 600, marginBottom: 6 }}>Batch warnings</div>
                  {batchWarnings.map((w, i) => <div key={i} style={{ fontSize: 12, color: T.amber, lineHeight: 1.6 }}>⚠ {w}</div>)}
                </div>
              )}
            </div>
          )}

          {/* Freeform panel */}
          {isFreeform && (
            <div>
              <div style={{ fontSize: 13, color: T.purple, marginBottom: 10, padding: "10px 14px", background: T.purpleLt, borderRadius: 8, border: "1px solid " + T.purple + "33", lineHeight: 1.7 }}>
                <strong>How it works:</strong> Paste natural language text. Each sentence becomes a hyperedge; capitalized proper nouns become vertices.
                <br />For better accuracy, use the <strong>AI Prompt</strong> tab instead — it sends your text to an external LLM and returns clean canonical JSON.
              </div>
              <textarea rows={9} value={txt} onChange={e => setTxt(e.target.value)} placeholder={EX.freeform} style={inputSt} />
            </div>
          )}

          {/* Normal single textarea */}
          {isNormalInput && (
            <div>
              <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 8 }}>
                <button onClick={fGo} style={{ fontSize: 13, color: T.accent, background: "none", border: "none", cursor: "pointer", padding: 0, fontWeight: 600 }}>↑ upload file</button>
              </div>
              <textarea rows={fmt === "json" || fmt === "csr_json" ? 12 : 9} value={txt} onChange={e => setTxt(e.target.value)} placeholder={typeof EX[fmt] === "string" ? EX[fmt] : ""} style={inputSt} />
            </div>
          )}

          {/* Convert button — not shown for custom/ai_prompt */}
          {!isCustom && !isAiPrompt && (
            <div style={{ marginTop: 20, display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
              {!isBatch && (
                <button onClick={parse} disabled={loading} style={{ padding: "12px 36px", borderRadius: 10, background: loading ? T.textFaint : T.accent, border: "none", color: "#fff", fontWeight: 700, fontSize: 16, cursor: loading ? "not-allowed" : "pointer", boxShadow: loading ? "none" : "0 3px 12px rgba(79,62,232,0.4)", transition: "all .2s" }}>
                  {loading ? "Converting…" : "Convert →"}
                </button>
              )}
              {err && <span style={{ fontSize: 14, color: T.rose, fontWeight: 500 }}>⚠ {err}</span>}
              {warnings.length > 0 && <span style={{ fontSize: 13, color: T.amber }}>⚠ {warnings.length} warning{warnings.length !== 1 ? "s" : ""}: {warnings[0]}{warnings.length > 1 ? " …" : ""}</span>}
            </div>
          )}
        </div>

        {/* Stats bar */}
        {st && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7,1fr)", gap: 10, marginBottom: 24 }}>
            <StatCard label="Hyperedges" value={st.E} color={T.accent} />
            <StatCard label="Vertices" value={st.V} color={T.teal} />
            <StatCard label="Min card" value={st.min} color={T.textDim} />
            <StatCard label="Max card" value={st.max} color={T.amber} />
            <StatCard label="Avg card" value={st.avg} color={T.textDim} />
            <StatCard label="Timestamps" value={st.hasT ? "yes" : "no"} color={st.hasT ? T.green : T.textFaint} />
            <StatCard label="Weights" value={st.hasW ? "yes" : "no"} color={st.hasW ? T.purple : T.textFaint} />
          </div>
        )}

        {/* Section tabs */}
        {finalHes && (
          <>
            <div style={{ display: "flex", gap: 4, marginBottom: 20, borderBottom: "1px solid " + T.border }}>
              {SECTIONS.map(sec => (
                <button key={sec.id} onClick={() => setActiveSection(sec.id)} style={{ padding: "10px 24px", border: "none", cursor: "pointer", background: "transparent", borderBottom: "3px solid " + (activeSection === sec.id ? sec.color : "transparent"), color: activeSection === sec.id ? sec.color : T.textDim, fontSize: 15, fontWeight: activeSection === sec.id ? 700 : 500, transition: "all .15s", marginBottom: -1 }}>
                  {sec.label}
                </button>
              ))}
            </div>

            {/* Mappings tab */}
            {activeSection === "mappings" && (
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 16, marginBottom: 16 }}>
                <MappingBox title="h2v" color={T.accent} text={ht} rows={h2vRows} cols={["ID", "Time", "Vertices", "Weight", "Card."]} />
                <MappingBox title="v2h" color={T.teal} text={vt} rows={v2hRows} cols={["Vertex", "Hyperedges", "Degree"]} />
                <MappingBox title="h2h" color={T.amber} text={ht2} rows={h2hRows} cols={["Hyperedge", "Neighbors [shared]", "Degree"]} />
              </div>
            )}
            {activeSection === "mappings" && v2v.length > 0 && (
              <div style={{ marginTop: 12 }}>
                <div style={{ fontSize: 14, fontWeight: 700, color: T.purple, marginBottom: 8, fontFamily: "monospace" }}>v2v (co-membership projection)</div>
                <div style={{ border: "1px solid " + T.border, borderRadius: 10, overflow: "hidden" }}>
                  <div style={{ overflowX: "auto", maxHeight: 200 }}>
                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, fontFamily: "monospace" }}>
                      <thead><tr>{["Vertex A", "Vertex B", "Shared Hyperedges", "Co-weight"].map(c => (<th key={c} style={{ textAlign: "left", padding: "8px 12px", background: T.card, color: T.textDim, fontWeight: 600, fontSize: 11, textTransform: "uppercase", borderBottom: "1px solid " + T.border }}>{c}</th>))}</tr></thead>
                      <tbody>{v2vRows.slice(0, 50).map((row, i) => (<tr key={i} style={{ background: i % 2 ? T.card : T.surface }}>{row.map((cell, j) => (<td key={j} style={{ padding: "6px 12px", color: j < 2 ? T.purple : T.text, fontWeight: j < 2 ? 700 : 400, borderBottom: "1px solid " + T.border + "44" }}>{cell}</td>))}</tr>))}</tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* Stats tab */}
            {activeSection === "stats" && (() => {
              const triads = countTriads(finalHes);
              const issues = validateHes(finalHes);
              return (
                <div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 16, marginBottom: 16 }}>
                    <div style={{ background: T.surface, border: "1px solid " + T.border, borderRadius: 12, padding: 18, boxShadow: "0 2px 6px rgba(0,0,0,0.05)" }}>
                      <BarChart data={st.cards} color={T.accent} label="Cardinality Distribution" />
                      <div style={{ marginTop: 8, fontSize: 12, color: T.textDim }}>Vertices per hyperedge</div>
                    </div>
                    <div style={{ background: T.surface, border: "1px solid " + T.border, borderRadius: 12, padding: 18, boxShadow: "0 2px 6px rgba(0,0,0,0.05)" }}>
                      <BarChart data={st.degs} color={T.teal} label="Degree Distribution" />
                      <div style={{ marginTop: 8, fontSize: 12, color: T.textDim }}>Hyperedges per vertex</div>
                    </div>
                    <div style={{ background: T.surface, border: "1px solid " + T.border, borderRadius: 12, padding: 18, boxShadow: "0 2px 6px rgba(0,0,0,0.05)" }}>
                      <div style={{ fontSize: 11, color: T.textFaint, textTransform: "uppercase", letterSpacing: .6, fontWeight: 600, marginBottom: 8 }}>Hyperedge Triads</div>
                      {triads != null ? <div style={{ fontSize: 32, fontWeight: 800, color: T.amber, fontFamily: "monospace", marginBottom: 4 }}>{triads.toLocaleString()}</div> : <div style={{ fontSize: 13, color: T.textDim, marginBottom: 4 }}>Too large to count in browser</div>}
                      <div style={{ fontSize: 12, color: T.textDim, marginBottom: 14 }}>Triangles in the line graph</div>
                      <div style={{ fontSize: 11, color: T.textFaint, textTransform: "uppercase", letterSpacing: .6, fontWeight: 600, marginBottom: 8 }}>
                        Validation {issues.length === 0 ? <span style={{ color: T.green }}>✓ Clean</span> : <span style={{ color: T.rose }}>{issues.length} issue{issues.length !== 1 ? "s" : ""}</span>}
                      </div>
                      {issues.map((iss, i) => (<div key={i} style={{ fontSize: 12, color: T.rose, marginBottom: 4, lineHeight: 1.5 }}>⚠ {iss.msg}</div>))}
                      {issues.length === 0 && <div style={{ fontSize: 12, color: T.green }}>No duplicates or self-loops found.</div>}
                    </div>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 12 }}>
                    {[
                      { label: "Density", value: ((finalHes.length / Math.max(1, st.V * (st.V - 1) / 2)) * 100).toFixed(3) + "%", color: T.accent, desc: "Hyperedges / possible pairs" },
                      { label: "Max Degree", value: Math.max(...st.degs), color: T.teal, desc: "Most-connected vertex" },
                      { label: "Avg Degree", value: (st.degs.reduce((a, b) => a + b, 0) / Math.max(1, st.degs.length)).toFixed(2), color: T.amber, desc: "Average vertex degree" },
                      { label: "V2V Edges", value: v2v.length, color: T.purple, desc: "Co-membership graph edges" },
                    ].map(({ label, value, desc, color }) => (
                      <div key={label} style={{ background: T.surface, border: "1px solid " + T.border, borderRadius: 10, padding: "14px 16px", boxShadow: "0 2px 4px rgba(0,0,0,0.04)" }}>
                        <div style={{ fontSize: 10, color: T.textFaint, textTransform: "uppercase", letterSpacing: .8, marginBottom: 4, fontWeight: 600 }}>{label}</div>
                        <div style={{ fontSize: 22, fontWeight: 800, color, fontFamily: "monospace", lineHeight: 1, marginBottom: 4 }}>{value}</div>
                        <div style={{ fontSize: 11, color: T.textFaint }}>{desc}</div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}

            {/* Export tab */}
            {activeSection === "export" && (
              <div style={{ background: T.surface, border: "1px solid " + T.border, borderRadius: 12, overflow: "hidden", boxShadow: "0 2px 8px rgba(0,0,0,0.06)" }}>
                <div style={{ display: "flex", borderBottom: "1px solid " + T.border, overflowX: "auto" }}>
                  {EXPORTS.map(ex => (<button key={ex.id} onClick={() => setExpId(ex.id)} style={{ padding: "10px 16px", border: "none", cursor: "pointer", background: expId === ex.id ? T.card : "transparent", borderBottom: "2px solid " + (expId === ex.id ? T.accent : "transparent"), color: expId === ex.id ? T.accent : T.textDim, fontSize: 13, fontWeight: expId === ex.id ? 700 : 400, whiteSpace: "nowrap", transition: "all .15s" }}>{ex.label}</button>))}
                </div>
                <div style={{ padding: 20 }}>
                  <div style={{ display: "flex", gap: 8, marginBottom: 14, flexWrap: "wrap" }}>
                    <button onClick={() => dl(curExp.fn, curExp.text())} style={{ padding: "8px 20px", borderRadius: 8, background: T.accent, border: "none", color: "#fff", fontWeight: 700, fontSize: 13, cursor: "pointer" }}>↓ Download {curExp.fn}</button>
                    <button onClick={() => { navigator.clipboard.writeText(curExp.text()); showNotice("Copied " + curExp.fn); }} style={{ padding: "8px 16px", borderRadius: 8, border: "1px solid " + T.border, background: "transparent", color: T.textDim, fontSize: 13, cursor: "pointer" }}>Copy</button>
                  </div>
                  <div style={{ background: T.card, borderRadius: 8, padding: 14, border: "1px solid " + T.border }}>
                    <div style={{ fontSize: 10, color: T.textFaint, textTransform: "uppercase", letterSpacing: .7, marginBottom: 6, fontWeight: 600 }}>Preview</div>
                    <pre style={{ margin: 0, fontSize: 12, fontFamily: "monospace", color: T.accent, whiteSpace: "pre-wrap", maxHeight: 200, overflowY: "auto", lineHeight: 1.6 }}>{curExp.text().slice(0, 800)}{curExp.text().length > 800 ? "\n..." : ""}</pre>
                  </div>
                </div>
              </div>
            )}
          </>
        )}

        {/* Visualization */}
        {finalHes && finalHes.length > 0 && (
          <div ref={vizRef} style={{ marginTop: 40, scrollMarginTop: 20 }}>
            <Viz hyperedges={finalHes} vizLimit={vizLimit} setVizLimit={setVizLimit} algoHighlight={algo.highlight} componentColors={algo.componentColors} />
          </div>
        )}

        {/* Algorithms */}
        {finalHes && finalHes.length > 0 && (
          <div style={{ marginTop: 40 }}>
            <AlgorithmsPanel algo={algo} />
          </div>
        )}

        {/* Dashboard Route Agent */}
        <div style={{ marginTop: 40 }}>
          <AgentChatPanel agentState={agentState} agentActions={agentActions} />
        </div>

        {/* Legend */}
        <div style={{ marginTop: 48, display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", gap: 12 }}>
          {[
            { label: "h2v", color: T.accent, desc: "Hyperedge → vertex list." },
            { label: "v2h", color: T.teal, desc: "Vertex → hyperedge list." },
            { label: "h2h", color: T.amber, desc: "Hyperedge → neighbors. " },
            { label: "v2v", color: T.purple, desc: "Vertex → vertex." },
          ].map(({ label, color, desc }) => (
            <div key={label} style={{ padding: 16, background: T.surface, border: "1px solid " + T.border, borderRadius: 12, boxShadow: "0 2px 6px rgba(0,0,0,0.05)" }}>
              <div style={{ fontFamily: "monospace", fontWeight: 800, color, fontSize: 15, marginBottom: 6 }}>{label}</div>
              <div style={{ fontSize: 13, color: T.textDim, lineHeight: 1.6 }}>{desc}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function App() { return <ErrorBoundary><AppCore /></ErrorBoundary>; }
