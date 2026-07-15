import { useEffect, useRef, useState } from "react";
import { planAgentAction } from "../agent/actionPlanner.js";
import { createConfirmationSnapshot, isConfirmationStale } from "../agent/confirmationState.js";
import { classifyIntent } from "../agent/intentClassifier.js";
import AgentActionCard from "./AgentActionCard.jsx";
import "./AgentChatPanel.css";

const SUGGESTIONS = [
  "Explain H2V",
  "Use CSR route",
  "Use Custom Parser",
  "Show graph stats",
  "Set visual limit to 100",
  "Export as CSR CSV",
  "Help me upload files",
  "Diagnose current issue",
  "Generate mapping spec",
  "Infer mapping without model",
  "Show repair notes",
];

const FILE_SUGGESTIONS = [
  "Auto-detect format",
  "Explain file roles",
  "Parse together as one dataset",
  "Parse separately",
  "Infer mapping without model",
];

const WELCOME_MESSAGE = {
  id: "welcome",
  role: "agent",
  text: "Offline route agent ready. I use deterministic rules to inspect the current dashboard state, route active upload batches, and stage protected actions for confirmation.",
};

function nextMessage(role, text, tone = "") {
  return {
    id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    role,
    text,
    tone,
  };
}

function formatFileSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function warningsText(warnings) {
  return warnings?.length ? ` Warning: ${warnings.join(" ")}` : "";
}

function modelResultText(result) {
  const data = result.data ?? {};
  if (result.mappingOnly) {
    const roles = (data.files ?? []).slice(0, 10)
      .map(item => `${item.fileName}: ${item.role}${item.useAsInput ? "" : " (validation/ignored)"}`)
      .join("; ");
    const repaired = result.repairAttempts ? ` It required ${result.repairAttempts} repair attempt${result.repairAttempts === 1 ? "" : "s"}.` : "";
    return `${result.message} Dataset type: ${data.datasetType}; confidence: ${Math.round((data.confidence ?? 0) * 100)}%. ${roles ? `Roles: ${roles}.` : ""}${repaired}`;
  }
  const roles = (data.fileRoles ?? []).slice(0, 10)
    .map(item => `${item.fileName}: ${item.role}`)
    .join("; ");
  const assumptions = data.assumptions?.length ? ` Assumptions: ${data.assumptions.join(" ")}` : "";
  const warnings = data.warnings?.length ? ` Warnings: ${data.warnings.join(" ")}` : "";
  const repaired = result.repairAttempts ? ` The structured response required ${result.repairAttempts} repair attempt${result.repairAttempts === 1 ? "" : "s"}.` : "";
  const partial = result.previewIsPartial ? " The model received partial previews, not full files." : " The model received bounded previews only.";
  if (result.insertedParser) {
    return `Parser generated for ${result.batchLabel ?? "the active batch"} and inserted into Custom Parser Studio. It has not been run yet; running requires confirmation. ${data.summary} ${roles ? `Roles: ${roles}.` : ""}${assumptions}${warnings}${repaired}${partial}`;
  }
  return `${data.summary}${roles ? ` Roles: ${roles}.` : ""}${warnings}${repaired}${partial}`;
}

export default function AgentChatPanel({ agentState, agentActions }) {
  const [messages, setMessages] = useState([WELCOME_MESSAGE]);
  const [input, setInput] = useState("");
  const [pendingAction, setPendingAction] = useState(null);
  const [busy, setBusy] = useState(false);
  const [includeFullTrainingFiles, setIncludeFullTrainingFiles] = useState(false);
  const [renamingBatchId, setRenamingBatchId] = useState(null);
  const [renameValue, setRenameValue] = useState("");
  const [mappingNotes, setMappingNotes] = useState("");
  const historyRef = useRef(null);
  const fileInputRef = useRef(null);
  const mappingEditorRef = useRef(null);
  const latestStateRef = useRef(agentState);
  const previousGraphRef = useRef({ version: agentState.graphVersion, hasGraph: agentState.hasGraph });
  const previousActiveBatchRef = useRef(agentState.activeBatchId);

  const append = (role, text, tone = "") => {
    setMessages(previous => [...previous, nextMessage(role, text, tone)]);
  };

  useEffect(() => {
    const node = historyRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [messages, pendingAction, busy]);

  useEffect(() => {
    latestStateRef.current = agentState;
  }, [agentState]);

  useEffect(() => {
    const previous = previousActiveBatchRef.current;
    previousActiveBatchRef.current = agentState.activeBatchId;
    if (!agentState.activeBatchId || agentState.activeBatchId === previous) return undefined;
    const activeId = agentState.activeBatchId;
    const timer = setTimeout(() => {
      const batch = latestStateRef.current.agentBatches.find(item => item.id === activeId);
      if (batch) {
        setMessages(current => [...current, nextMessage(
          "agent",
          `Active batch changed to ${batch.label}: ${batch.fileNames.join(", ")}.`,
          "status",
        )]);
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [agentState.activeBatchId]);

  useEffect(() => {
    const previous = previousGraphRef.current;
    if (agentState.graphVersion !== previous.version) {
      const text = agentState.hasGraph
        ? `Graph updated: ${agentState.hyperedgeCount.toLocaleString()} hyperedges, ${agentState.vertexCount.toLocaleString()} vertices. Earlier graph statistics in this chat are now outdated.`
        : "Graph cleared. Earlier graph statistics in this chat are now outdated.";
      setMessages(current => [...current, nextMessage("agent", text, "status")]);
      previousGraphRef.current = { version: agentState.graphVersion, hasGraph: agentState.hasGraph };
    }
  }, [agentState.graphVersion, agentState.hasGraph, agentState.hyperedgeCount, agentState.vertexCount]);

  async function verify(check) {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const current = latestStateRef.current;
    if (check.type === "fmt") return current.fmt === check.expected;
    if (check.type === "section") return current.activeSection === check.expected;
    if (check.type === "visual_limit") return current.vizLimit === check.expected;
    if (check.type === "export") return current.activeSection === "export" && current.expId === check.expected;
    if (check.type === "custom_result_id") return !current.customRunning && current.customResultId === check.expected;
    if (check.type === "custom_code_version") return current.customCodeVersion > check.previous && current.fmt === "custom";
    if (check.type === "graph_count") return current.hasGraph && current.hyperedgeCount === check.expected;
    if (check.type === "graph_version") return current.graphVersion > check.previous && (check.hasGraph === undefined || current.hasGraph === check.hasGraph);
    if (check.type === "batch_version") return current.batchVersion > check.previous;
    if (check.type === "batch_active") return current.activeBatchId === check.expected && current.batchVersion > check.previous;
    if (check.type === "agent_file_count") return current.agentFileCount === check.expected;
    if (check.type === "no_graph") return !current.hasGraph;
    return false;
  }

  async function handleFileInput(event) {
    const files = [...(event.target.files ?? [])];
    event.target.value = "";
    if (!files.length || busy) return;
    const previousVersion = latestStateRef.current.batchVersion;
    setBusy(true);
    try {
      const result = await agentActions.uploadAgentFiles(files);
      if (!result.ok) {
        append("agent", `Upload failed: ${result.error}`, "error");
        return;
      }
      const verified = await verify({ type: "batch_active", expected: result.batchId, previous: previousVersion });
      append("agent", verified ? result.message : "Files were read, but I could not verify the new active batch.", verified ? "status" : "error");
      if (verified && result.hadPreviousBatch) {
        append("agent", "The new files were not merged automatically. Choose “Use as new dataset,” “Add to previous batch,” or “View previous batch.”", "warning");
      }
      if (result.detection?.formatId === "custom") append("agent", result.detection.reason);
    } catch (error) {
      append("agent", `Upload failed: ${error instanceof Error ? error.message : String(error)}`, "error");
    } finally {
      setBusy(false);
    }
  }

  async function executeUploadedParse(formatId) {
    const previousGraphVersion = latestStateRef.current.graphVersion;
    const result = await agentActions.parseUploadedFiles(formatId);
    if (!result.ok) {
      append("agent", `I could not parse the active batch. The current graph was not replaced. ${result.error || "Try Auto-detect or use Custom Parser."}`, "error");
      return;
    }
    const graphChanged = await verify({ type: "graph_version", previous: previousGraphVersion, hasGraph: true });
    const countMatches = graphChanged && await verify({ type: "graph_count", expected: result.hyperedgeCount });
    append(
      "agent",
      countMatches
        ? `Parsed successfully. Current graph: ${result.vertexCount.toLocaleString()} vertices, ${result.hyperedgeCount.toLocaleString()} hyperedges, ${result.incidenceCount.toLocaleString()} incidences.${warningsText(result.suspiciousWarnings)}`
        : "Parsing returned successfully, but I could not verify both the graph version and resulting counts.",
      countMatches ? (result.suspiciousWarnings?.length ? "warning" : "status") : "error",
    );
  }

  async function removeAttachedFile(file) {
    if (busy) return;
    const previousVersion = latestStateRef.current.batchVersion;
    const result = agentActions.removeAgentFile(file.id);
    const verified = result.ok && await verify({ type: "batch_version", previous: previousVersion });
    append(
      "agent",
      verified
        ? `Removed ${file.name}. ${result.remaining ? `${result.remaining} file${result.remaining === 1 ? "" : "s"} remain in the active batch.` : "The active batch was removed."}`
        : `I could not verify removal of ${file.name}.`,
      verified ? "status" : "error",
    );
  }

  async function activateBatch(batchId) {
    if (busy || batchId === agentState.activeBatchId) return;
    const previousVersion = latestStateRef.current.batchVersion;
    const result = agentActions.setActiveAgentBatch(batchId);
    const verified = result.ok && await verify({ type: "batch_active", expected: batchId, previous: previousVersion });
    if (!verified) append("agent", `I could not activate that upload batch. ${result.error ?? ""}`, "error");
  }

  function beginRename(batch) {
    setRenamingBatchId(batch.id);
    setRenameValue(batch.label);
  }

  function saveRename(batchId) {
    const result = agentActions.renameAgentBatch(batchId, renameValue);
    append("agent", result.ok ? `Renamed batch to ${result.batch.label}.` : result.error, result.ok ? "status" : "error");
    if (result.ok) {
      setRenamingBatchId(null);
      setRenameValue("");
    }
  }

  function duplicateBatch(batchId) {
    const result = agentActions.duplicateAgentBatch(batchId);
    append("agent", result.ok ? `Created ${result.batch.label} as a separate active workspace.` : result.error, result.ok ? "status" : "error");
  }

  function deleteBatch(batchId) {
    const result = agentActions.deleteAgentBatch(batchId);
    append("agent", result.ok ? `Deleted ${result.removedBatch?.label ?? "the batch"}.` : result.error, result.ok ? "status" : "error");
  }

  function generateStarterParser() {
    const result = agentActions.generateDeterministicStarterParser();
    append("agent", result.ok
      ? `${result.message} It is bound to ${agentState.activeBatch?.label} and has not been run.`
      : result.error, result.ok ? "status" : "error");
  }

  async function dispatchPlan(plan) {
    if (plan.kind === "confirmation") {
      setPendingAction({ ...plan, confirmationToken: createConfirmationSnapshot(plan.actionType, latestStateRef.current) });
      append("agent", "I’ve staged this action but have not executed it.", "warning");
      return;
    }
    if (plan.kind === "respond") {
      append("agent", plan.message);
      return;
    }
    if (plan.kind === "activate_batch") {
      const previousVersion = latestStateRef.current.batchVersion;
      const result = agentActions.setActiveAgentBatch(plan.batchId);
      const verified = result.ok && await verify({ type: "batch_active", expected: plan.batchId, previous: previousVersion });
      if (!verified) {
        append("agent", `I could not activate that batch. ${result.error ?? ""}`, "error");
        return;
      }
      if (plan.generateAfter) await submit("Generate parser with local model");
      return;
    }
    if (plan.kind === "configure_local_model") {
      const result = agentActions.updateLocalModelSettings(plan.patch);
      append("agent", result.ok ? plan.message : `Local model settings were not updated: ${result.error}`, result.ok ? "status" : "error");
      return;
    }
    if (plan.kind === "set_local_model_name") {
      const result = agentActions.updateLocalModelSettings({ model: plan.modelName });
      append("agent", result.ok ? plan.message : `The local model name was not updated: ${result.error}`, result.ok ? "status" : "error");
      return;
    }
    if (plan.kind === "test_local_model") {
      setBusy(true);
      try {
        const result = await agentActions.testConfiguredLocalModel(plan.configOverride);
        append("agent", result.ok ? result.message : `Local connection failed: ${result.error}`, result.ok ? "status" : "error");
      } finally {
        setBusy(false);
      }
      return;
    }
    if (plan.kind === "list_local_models") {
      setBusy(true);
      try {
        const result = await agentActions.listConfiguredLocalModels(plan.configOverride);
        const list = result.models?.length ? result.models.slice(0, 20).join(", ") : "No local models were reported.";
        const message = result.ok
          ? (result.listingAvailable === false ? result.message : `Local models: ${list}`)
          : `Could not list local models: ${result.error}`;
        append("agent", message, result.ok ? (result.listingAvailable === false ? "warning" : "status") : "error");
      } finally {
        setBusy(false);
      }
      return;
    }
    if (plan.kind === "run_local_model_task") {
      const previousCodeVersion = latestStateRef.current.customCodeVersion;
      if (plan.task === "generate_mapping_spec") {
        append("agent", "I created a deterministic draft mapping first. I will use the local model only to refine it.", "status");
      }
      setBusy(true);
      try {
        const result = await agentActions.runLocalModelAssist(plan.task, plan.userIntent);
        if (!result.ok) {
          const details = result.validationErrors?.length ? ` ${result.validationErrors.join(" ")}` : "";
          const options = result.offerFallback
            ? " Options: retry with the stricter schema, use the deterministic starter parser, show Model Debug, try a larger local code model, or export a debug/training example."
            : "";
          append("agent", `${result.error}${details}${options}`, "error");
          return;
        }
        const verified = !result.insertedParser || await verify({ type: "custom_code_version", previous: previousCodeVersion });
        append("agent", verified ? modelResultText(result) : "The local model response validated, but I could not verify parser insertion.", verified ? (result.data?.warnings?.length ? "warning" : "status") : "error");
      } finally {
        setBusy(false);
      }
      return;
    }
    if (plan.kind === "generate_deterministic_mapping") {
      const previousVersion = latestStateRef.current.batchVersion;
      const result = agentActions.generateDeterministicMapping(plan.userIntent);
      const verified = result.ok && await verify({ type: "batch_version", previous: previousVersion });
      append("agent", verified ? `${plan.message ?? ""} ${result.message}`.trim() : (result.error ?? "I could not validate the deterministic mapping."), verified ? (result.validation?.warnings?.length ? "warning" : "status") : "error");
      return;
    }
    if (plan.kind === "auto_repair_mapping") {
      const result = agentActions.autoRepairActiveMapping();
      append("agent", result.ok ? result.message : result.error, result.ok ? (result.validation?.warnings?.length ? "warning" : "status") : "error");
      return;
    }
    if (plan.kind === "use_deterministic_draft") {
      const result = agentActions.useDeterministicDraftMapping();
      append("agent", result.ok ? result.message : result.error, result.ok ? "status" : "error");
      return;
    }
    if (plan.kind === "use_repaired_mapping") {
      const result = agentActions.useRepairedMapping();
      append("agent", result.ok ? result.message : result.error, result.ok ? "status" : "error");
      return;
    }
    if (plan.kind === "validate_mapping") {
      const result = agentActions.validateActiveMappingSpec();
      append("agent", result.ok ? result.message : result.error, result.ok ? "status" : "error");
      return;
    }
    if (plan.kind === "generate_parser_from_mapping") {
      const previousCodeVersion = latestStateRef.current.customCodeVersion;
      const result = agentActions.generateParserFromActiveMapping();
      const verified = result.ok && await verify({ type: "custom_code_version", previous: previousCodeVersion });
      append("agent", verified ? result.message : (result.error ?? "I could not verify deterministic parser insertion."), verified ? "status" : "error");
      return;
    }
    if (plan.kind === "focus_mapping_editor") {
      mappingEditorRef.current?.focus();
      append("agent", plan.message);
      return;
    }
    if (plan.kind === "compare_expected_output") {
      const result = agentActions.compareActiveExpectedOutput();
      append("agent", result.ok ? result.message : result.error, result.ok ? (result.comparison?.warnings?.length ? "warning" : "status") : "error");
      return;
    }
    if (plan.kind === "export_mapping_finetune") {
      const result = agentActions.exportMappingFineTuneExample(false);
      append("agent", result.ok ? "Exported a preview-only mapping fine-tuning example." : result.error, result.ok ? "status" : "error");
      return;
    }
    if (plan.kind === "mapping_feedback") {
      const result = agentActions.setActiveMappingFeedback(plan.patch);
      append("agent", result.ok
        ? (plan.patch.accepted ? "Mapping accepted and recorded for local fine-tuning export." : "Mapping rejected and recorded for local fine-tuning export.")
        : result.error, result.ok ? "status" : "error");
      return;
    }
    if (plan.kind === "open_file_picker") {
      fileInputRef.current?.click();
      return;
    }
    if (plan.kind === "clear_uploaded_files" || plan.kind === "clear_all_batches" || plan.kind === "clear_previous_batch") {
      const previousVersion = latestStateRef.current.batchVersion;
      const result = plan.kind === "clear_all_batches"
        ? agentActions.clearAllAgentBatches()
        : plan.kind === "clear_previous_batch"
          ? agentActions.clearPreviousAgentBatch()
          : agentActions.clearAgentFiles();
      const verified = result.ok && await verify({ type: "batch_version", previous: previousVersion });
      const message = plan.kind === "clear_all_batches"
        ? "All upload batches cleared. The parsed graph and dashboard inputs were not changed."
        : plan.kind === "clear_previous_batch"
          ? `Removed ${result.removedBatch?.label ?? "the previous batch"}.`
          : plan.message;
      append("agent", verified ? message : `I could not verify the batch change. ${result.error ?? ""}`, verified ? "status" : "error");
      return;
    }
    if (plan.kind === "view_previous_batch") {
      const previousVersion = latestStateRef.current.batchVersion;
      const result = agentActions.viewPreviousAgentBatch();
      const verified = result.ok && await verify({ type: "batch_active", expected: result.batch?.id, previous: previousVersion });
      append("agent", verified
        ? `${result.batch.label} is now active. File actions will use only this batch.`
        : `I could not switch to the previous batch. ${result.error ?? ""}`, verified ? "status" : "error");
      return;
    }
    if (plan.kind === "add_to_previous_batch") {
      const previousVersion = latestStateRef.current.batchVersion;
      const result = agentActions.addActiveFilesToPreviousBatch();
      const verified = result.ok && await verify({ type: "batch_active", expected: result.batch?.id, previous: previousVersion });
      append("agent", verified
        ? `Merged the files into ${result.batch.label}. Its parse mode is unresolved; choose whether the combined files belong together or are separate datasets.`
        : `I could not merge the batches. ${result.error ?? ""}`, verified ? "warning" : "error");
      return;
    }
    if (plan.kind === "set_batch_parse_mode") {
      const previousVersion = latestStateRef.current.batchVersion;
      const result = agentActions.setAgentBatchParseMode(plan.mode);
      const verified = result.ok && await verify({ type: "batch_version", previous: previousVersion });
      append("agent", verified ? plan.message : `I could not update the active batch mode. ${result.error ?? ""}`, verified ? "status" : "error");
      return;
    }
    if (plan.kind === "prepare_custom_parser_guidance") {
      const result = agentActions.prepareCustomParserForActiveBatch();
      if (!result.ok) {
        append("agent", result.error, "warning");
        return;
      }
      const verified = await verify({ type: "fmt", expected: "custom" });
      append("agent", verified ? `${result.message} ${plan.message}` : "I generated parser guidance but could not verify the Custom Parser route.", verified ? "status" : "error");
      return;
    }
    if (plan.kind === "auto_detect_uploaded_files") {
      const result = agentActions.autoDetectUploadedFiles();
      if (!result.ok) {
        append("agent", `I could not confidently match this to a built-in route. ${result.error}`, "warning");
        return;
      }
      const verified = await verify({ type: "fmt", expected: result.formatId });
      append("agent", verified
        ? `This looks like ${result.detection.label} because ${result.detection.reason.charAt(0).toLowerCase()}${result.detection.reason.slice(1)} I switched to that route.`
        : "I detected a format but could not verify the route change.", verified ? "status" : "error");
      const active = latestStateRef.current.activeBatch;
      if (verified && active?.parseMode === "unknown" && latestStateRef.current.agentFileCount > 1) {
        append("agent", active.separateGraphFiles
          ? "These look like separate graph files. Treat them as separate datasets, or combine them as one temporal dataset?"
          : "Should these files be parsed together as one dataset, or treated as separate datasets?", "warning");
      }
      return;
    }
    if (plan.kind === "route_uploaded_files") {
      const result = agentActions.routeUploadedFiles(plan.formatId);
      if (!result.ok) {
        append("agent", `I could not route the active batch: ${result.error}`, "error");
        return;
      }
      const verified = await verify({ type: "fmt", expected: result.formatId });
      append("agent", verified ? plan.message : "I could not verify the requested active-batch route.", verified ? "status" : "error");
      return;
    }
    if (plan.kind === "use_uploaded_files_with_custom_parser") {
      const result = agentActions.useUploadedFilesWithCustomParser();
      if (!result.ok) {
        append("agent", `I could not open the active batch in Custom Parser: ${result.error}`, "error");
        return;
      }
      const verified = await verify({ type: "fmt", expected: "custom" });
      append("agent", verified ? plan.message : "I could not verify the Custom Parser route.", verified ? "status" : "error");
      return;
    }
    if (plan.kind === "parse_uploaded_files") {
      setBusy(true);
      try {
        await executeUploadedParse(plan.formatId);
      } finally {
        setBusy(false);
      }
      return;
    }
    if (plan.kind === "switch_route") {
      agentActions.switchInputFormat(plan.formatId);
      const verified = await verify({ type: "fmt", expected: plan.formatId });
      append("agent", verified ? plan.message : "I could not verify that the requested input route became active.", verified ? "status" : "error");
      return;
    }
    if (plan.kind === "switch_section" || plan.kind === "show_stats") {
      agentActions.setActiveSection(plan.sectionId);
      const verified = await verify({ type: "section", expected: plan.sectionId });
      append("agent", verified ? plan.message : "I could not verify that the requested dashboard section became active.", verified ? "status" : "error");
      return;
    }
    if (plan.kind === "set_visual_limit") {
      agentActions.setVisualLimit(plan.value);
      const verified = await verify({ type: "visual_limit", expected: plan.value });
      append("agent", verified ? plan.message : "I could not verify the visualization limit change.", verified ? "status" : "error");
      return;
    }
    if (plan.kind === "select_export_preview") {
      agentActions.setActiveSection("export");
      agentActions.selectExportPreview(plan.exportId);
      const verified = await verify({ type: "export", expected: plan.exportId });
      append("agent", verified ? plan.message : "I could not verify the requested export preview selection.", verified ? "status" : "error");
      return;
    }
    if (plan.kind === "scroll_visualization") {
      const didScroll = agentActions.scrollToVisualization();
      append("agent", didScroll ? plan.message : "The graph preview is not available yet. Convert an input first.");
    }
  }

  function submit(text = input) {
    const query = text.trim();
    if (!query || busy) return;
    append("user", query);
    setInput("");
    if (pendingAction) {
      append("agent", "Confirm or cancel the pending action before starting another one.", "warning");
      return;
    }
    void dispatchPlan(planAgentAction(classifyIntent(query), latestStateRef.current));
  }

  async function confirmPending() {
    if (!pendingAction || busy) return;
    const action = pendingAction;
    if (isConfirmationStale(action.confirmationToken, latestStateRef.current)) {
      setPendingAction(null);
      append("agent", "This confirmation is outdated because the active batch, parser code, parser result, or graph changed. Please request the action again.", "warning");
      return;
    }
    setBusy(true);
    try {
      if (action.actionType === "run_custom_parser") {
        const result = await agentActions.runCustomParser();
        if (result.ok) {
          const verified = await verify({ type: "custom_result_id", expected: result.resultId });
          append("agent", verified
            ? `Custom parser finished successfully. Verified a preview with ${result.hyperedgeCount.toLocaleString()} hyperedges; it has not been applied to the graph.${warningsText(result.suspiciousWarnings)}`
            : "The parser returned, but I could not verify a fresh normalized result ID in app state.", verified ? (result.suspiciousWarnings?.length ? "warning" : "status") : "error");
        } else {
          append("agent", `Custom parser failed: ${result.error || "No parser result was produced."}`, "error");
        }
      } else if (action.actionType === "apply_custom_parser_result") {
        const previousGraphVersion = latestStateRef.current.graphVersion;
        const result = agentActions.applyCustomParserResult();
        if (result.ok) {
          const changed = await verify({ type: "graph_version", previous: previousGraphVersion, hasGraph: true });
          const counted = changed && await verify({ type: "graph_count", expected: result.hyperedgeCount });
          append("agent", counted
            ? `Custom parser result applied. Verified that the graph now has ${result.hyperedgeCount.toLocaleString()} hyperedges.`
            : "The apply action returned, but I could not verify a new graph version with the expected count.", counted ? "status" : "error");
        } else {
          append("agent", `Parser result was not applied: ${result.error || "No validated parser preview is available."}`, "error");
        }
      } else if (action.actionType === "clear_graph") {
        const previousGraphVersion = latestStateRef.current.graphVersion;
        const result = agentActions.clearGraph();
        if (result.ok) {
          const verified = await verify({ type: "graph_version", previous: previousGraphVersion, hasGraph: false });
          append("agent", verified
            ? "Graph cleared. Verified that no parsed graph remains; input text, files, and upload batches were left in place."
            : "The clear action returned, but I could not verify a newer empty graph state.", verified ? "status" : "error");
        } else {
          append("agent", `The graph could not be cleared. ${result.error ?? ""}`, "error");
        }
      } else if (action.actionType === "parse_uploaded_files") {
        await executeUploadedParse(action.formatId);
      } else if (action.actionType === "export_training_full_files") {
        const result = agentActions.exportParserTrainingExample(true);
        append("agent", result.ok
          ? `Exported a local training example with full text from ${result.fileCount} active-batch file${result.fileCount === 1 ? "" : "s"}.`
          : `Training export failed: ${result.error}`, result.ok ? "status" : "error");
      } else if (action.actionType === "export_mapping_training_full_files") {
        const result = agentActions.exportMappingFineTuneExample(true);
        append("agent", result.ok
          ? `Exported a mapping fine-tuning example with full text from ${result.fileCount} active-batch file${result.fileCount === 1 ? "" : "s"}.`
          : `Mapping fine-tuning export failed: ${result.error}`, result.ok ? "status" : "error");
      }
    } catch (error) {
      append("agent", `Action failed: ${error instanceof Error ? error.message : String(error)}`, "error");
    } finally {
      setBusy(false);
      setPendingAction(null);
    }
  }

  function cancelPending() {
    if (busy) return;
    setPendingAction(null);
    append("agent", "Action cancelled. No changes were made.", "status");
  }

  function clearChat() {
    if (busy) return;
    setMessages([WELCOME_MESSAGE]);
    setPendingAction(null);
    setInput("");
  }

  function exportTrainingExample() {
    if (busy || pendingAction) return;
    if (includeFullTrainingFiles) {
      setPendingAction({
        kind: "confirmation",
        actionType: "export_training_full_files",
        title: "Include full uploaded files?",
        message: "This training export will include the complete text of every file in the active batch. Confirm only if you intend to save that data locally.",
        confirmationToken: createConfirmationSnapshot("export_training_full_files", latestStateRef.current),
      });
      append("agent", "Full-file training export is staged but has not been created.", "warning");
      return;
    }
    const result = agentActions.exportParserTrainingExample(false);
    append("agent", result.ok
      ? `Exported a preview-only parser training example for ${result.fileCount} active-batch file${result.fileCount === 1 ? "" : "s"}.`
      : `Training export failed: ${result.error}`, result.ok ? "status" : "error");
  }

  function exportMappingTrainingExample() {
    if (busy || pendingAction) return;
    if (includeFullTrainingFiles) {
      setPendingAction({
        kind: "confirmation",
        actionType: "export_mapping_training_full_files",
        title: "Include full files in mapping example?",
        message: "This mapping fine-tuning export will include complete active-batch file text. Confirm only if you intend to save that data locally.",
        confirmationToken: createConfirmationSnapshot("export_mapping_training_full_files", latestStateRef.current),
      });
      append("agent", "Full-file mapping fine-tuning export is staged but has not been created.", "warning");
      return;
    }
    const result = agentActions.exportMappingFineTuneExample(false);
    append("agent", result.ok ? "Exported a preview-only mapping fine-tuning example." : result.error, result.ok ? "status" : "error");
  }

  async function copyDebug(kind) {
    const result = await agentActions.copyModelDebug(kind);
    append("agent", result.ok ? `Copied ${kind === "prompt" ? "the prompt summary" : "the raw model response"}.` : result.error, result.ok ? "status" : "error");
  }

  function exportDebug() {
    const result = agentActions.exportModelDebugExample();
    append("agent", result.ok ? "Exported a preview-only model debug example." : result.error, result.ok ? "status" : "error");
  }

  function applyMappingEditor() {
    const result = agentActions.applyEditedMappingSpec(mappingEditorRef.current?.value ?? "");
    append("agent", result.ok ? result.message : result.error, result.ok ? "status" : "error");
  }

  function mappingAction(action, successMessage) {
    const result = action();
    append("agent", result.ok ? (result.message ?? successMessage) : result.error, result.ok ? "status" : "error");
  }

  function saveMappingNotes() {
    const result = agentActions.setActiveMappingFeedback({ notes: mappingNotes });
    append("agent", result.ok ? "Mapping review notes saved with the active batch." : result.error, result.ok ? "status" : "error");
  }

  const displayedFiles = agentState.agentFiles.slice(0, 10);
  const hiddenFileCount = Math.max(0, agentState.agentFileCount - displayedFiles.length);
  const localProvider = agentState.localModel?.config?.provider ?? "none";

  return (
    <section className="agent-panel" aria-label="Offline route agent">
      <div className="agent-panel__header">
        <div>
          <div className="agent-panel__eyebrow"><span className="agent-panel__dot" /> deterministic · offline</div>
          <h2>Dashboard Route Agent</h2>
          <p>Deterministic controller with optional localhost-only model assistance.</p>
        </div>
        <button type="button" className="agent-clear" onClick={clearChat} disabled={busy}>Clear chat</button>
      </div>

      <div className="agent-panel__body">
        <div className="agent-history" ref={historyRef} aria-live="polite">
          {messages.map(message => (
            <div key={message.id} className={`agent-message agent-message--${message.role} ${message.tone ? `agent-message--${message.tone}` : ""}`}>
              <span className="agent-message__label">{message.role === "user" ? "You" : "Agent"}</span>
              <div>{message.text}</div>
            </div>
          ))}
          {pendingAction && <AgentActionCard action={pendingAction} busy={busy} onConfirm={confirmPending} onCancel={cancelPending} />}
        </div>

        <div className="agent-upload">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".txt,.csv,.tsv,.json,.dat,.edges,.mtx,text/*,application/json"
            onChange={handleFileInput}
            onClick={event => { event.currentTarget.value = ""; }}
            className="agent-upload__input"
            aria-label="Upload a new file batch to agent"
          />
          <div className="agent-upload__header">
            <div>
              <span className="agent-upload__title">{agentState.activeBatch?.label ? `Active batch: ${agentState.activeBatch.label}` : "Upload batches"}</span>
              <span className="agent-upload__count">{agentState.agentFileCount || "none"}</span>
            </div>
            <div className="agent-upload__buttons">
              <button type="button" className="agent-upload__button" onClick={() => fileInputRef.current?.click()} disabled={busy || Boolean(pendingAction)}>
                + New batch
              </button>
              {agentState.activeBatch && (
                <button type="button" className="agent-upload__clear" onClick={() => submit("Clear active batch")} disabled={busy || Boolean(pendingAction)}>
                  Clear active
                </button>
              )}
            </div>
          </div>

          {agentState.agentBatches?.length > 0 && (
            <div className="agent-batch-list" aria-label="Batch Workspace">
              {agentState.agentBatches.map(batch => (
                <div
                  key={batch.id}
                  className={batch.id === agentState.activeBatchId ? "agent-batch agent-batch--active" : "agent-batch"}
                >
                  <div className="agent-batch__heading">
                    {renamingBatchId === batch.id ? (
                      <div className="agent-batch__rename">
                        <input value={renameValue} onChange={event => setRenameValue(event.target.value)} aria-label={`Rename ${batch.label}`} />
                        <button type="button" onClick={() => saveRename(batch.id)}>Save</button>
                        <button type="button" onClick={() => setRenamingBatchId(null)}>Cancel</button>
                      </div>
                    ) : (
                      <>
                        <strong>{batch.label}</strong>
                        {batch.id === agentState.activeBatchId && <span className="agent-batch__active-label">active</span>}
                      </>
                    )}
                  </div>
                  <div className="agent-batch__identity">{batch.id} · v{batch.version} · {batch.fileCount} file{batch.fileCount === 1 ? "" : "s"}</div>
                  <div className="agent-batch__files" title={batch.fileNames.join(", ")}>{batch.fileNames.join(", ")}</div>
                  <div className="agent-batch__facts">
                    <span>Mode <strong>{batch.parseMode}</strong></span>
                    <span>Route <strong>{batch.detectedLabel}</strong></span>
                    <span>Model <strong>{batch.modelStatus}</strong></span>
                    <span>Mapping <strong>{batch.mappingSpecStatus}</strong></span>
                    <span>Parser <strong>{batch.parserStatus}</strong></span>
                  </div>
                  {batch.rolesSummary?.length > 0 && <div className="agent-batch__roles">{batch.rolesSummary.join(" · ")}</div>}
                  {batch.statsSnapshot && (
                    <div className="agent-batch__stats">
                      {batch.statsSnapshot.hyperedges} hyperedges · {batch.statsSnapshot.vertices} vertices · {batch.statsSnapshot.incidences} incidences
                    </div>
                  )}
                  <div className="agent-batch__time">Created {new Date(batch.createdAt).toLocaleString()}</div>
                  {batch.modelRuns?.length > 0 && (
                    <div className="agent-batch__runs">
                      {batch.modelRuns.map(run => (
                        <span key={run.id} title={run.summary}>{run.task.replaceAll("_", " ")}: {run.status}</span>
                      ))}
                    </div>
                  )}
                  <div className="agent-batch__actions">
                    <button type="button" onClick={() => activateBatch(batch.id)} disabled={busy || Boolean(pendingAction) || batch.id === agentState.activeBatchId}>Activate</button>
                    <button type="button" onClick={() => beginRename(batch)} disabled={busy || Boolean(pendingAction)}>Rename</button>
                    <button type="button" onClick={() => duplicateBatch(batch.id)} disabled={busy || Boolean(pendingAction)}>Duplicate</button>
                    <button type="button" onClick={() => deleteBatch(batch.id)} disabled={busy || Boolean(pendingAction)}>Delete</button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {agentState.agentFileCount === 0 ? (
            <div className="agent-upload__empty">Attach local data files. Each upload event creates a new active batch, and nothing leaves your browser.</div>
          ) : (
            <>
              <div className="agent-batch-summary">
                <span>Mode: <strong>{agentState.activeBatch?.parseMode ?? "unknown"}</strong></span>
                <span>Likely route: <strong>{agentState.agentDetection?.label ?? "Unknown"}</strong></span>
                {agentState.activeBatch?.metadataOnly && <span className="agent-batch-summary__warning">metadata only</span>}
                {agentState.activeBatch?.batchUpdate && <span className="agent-batch-summary__warning">update operations</span>}
              </div>
              <div className="agent-file-list">
                {displayedFiles.map(file => (
                  <div className="agent-file" key={file.id}>
                    <span className="agent-file__icon">{(file.extension || "file").slice(0, 4).toUpperCase()}</span>
                    <span className="agent-file__name" title={file.name}>{file.name}</span>
                    <span className="agent-file__role">{file.role.replaceAll("_", " ")}</span>
                    <span className="agent-file__meta">{formatFileSize(file.size)}</span>
                    <button type="button" onClick={() => removeAttachedFile(file)} disabled={busy || Boolean(pendingAction)} aria-label={`Remove ${file.name}`}>×</button>
                  </div>
                ))}
                {hiddenFileCount > 0 && <div className="agent-file-list__more">…and {hiddenFileCount} more files</div>}
              </div>
              <div className="agent-file-actions" aria-label="Active batch actions">
                {FILE_SUGGESTIONS.map(suggestion => (
                  <button key={suggestion} type="button" onClick={() => submit(suggestion)} disabled={busy || Boolean(pendingAction)}>
                    {suggestion}
                  </button>
                ))}
                <button type="button" onClick={() => submit("Generate mapping spec")} disabled={busy || Boolean(pendingAction)}>Generate mapping with local model</button>
                <button type="button" onClick={() => submit("Use mapping workflow")} disabled={busy || Boolean(pendingAction)}>Infer mapping without model</button>
                <button type="button" onClick={generateStarterParser} disabled={busy || Boolean(pendingAction)}>Generate deterministic starter parser</button>
                <button type="button" onClick={exportTrainingExample} disabled={busy || Boolean(pendingAction) || !agentState.localModel?.hasTrainingExample}>Export training example</button>
                {agentState.previousBatchId && (
                  <>
                    <button type="button" onClick={() => submit("Add to previous batch")} disabled={busy || Boolean(pendingAction)}>Add to previous</button>
                    <button type="button" onClick={() => submit("View previous batch")} disabled={busy || Boolean(pendingAction)}>View previous</button>
                    <button type="button" onClick={() => submit("Clear previous batch")} disabled={busy || Boolean(pendingAction)}>Clear previous</button>
                  </>
                )}
                <button type="button" onClick={() => submit("Clear all upload batches")} disabled={busy || Boolean(pendingAction)}>Clear all batches</button>
              </div>
            </>
          )}
        </div>

        <div className="agent-mapping" aria-label="Dataset mapping workflow">
          <div className="agent-mapping__header">
            <div>
              <span className="agent-mapping__title">Dataset Mapping Spec</span>
              <span className={`agent-mapping__status agent-mapping__status--${agentState.activeBatch?.mappingSpecStatus ?? "none"}`}>
                {(agentState.activeBatch?.mappingSpecStatus ?? "none").replaceAll("_", " ")}
              </span>
            </div>
            <span className="agent-mapping__badge">
              {agentState.activeBatch?.mappingSource ?? "mapping-first"}
            </span>
          </div>
          <p className="agent-mapping__intro">
            The app creates a deterministic draft first. A local model may refine it, then auto-repair and severity-aware validation select the mapping used for parser generation.
          </p>
          {!agentState.activeBatch ? (
            <div className="agent-mapping__empty">Upload and activate a file batch to begin.</div>
          ) : (
            <>
              <div className="agent-mapping__actions">
                <button type="button" onClick={() => submit("Generate mapping spec")} disabled={busy || Boolean(pendingAction)}>Generate with local model</button>
                <button type="button" onClick={() => mappingAction(
                  () => agentActions.generateDeterministicMapping("Infer mapping from filenames, headers, and previews"),
                  "Generated a deterministic mapping.",
                )} disabled={busy || Boolean(pendingAction)}>Infer without model</button>
                <button type="button" onClick={() => mappingAction(agentActions.validateActiveMappingSpec, "Mapping is valid.")} disabled={busy || Boolean(pendingAction) || !agentState.activeBatch.mappingSpec}>Validate mapping</button>
                <button type="button" onClick={() => mappingAction(agentActions.autoRepairActiveMapping, "Mapping auto-repaired.")} disabled={busy || Boolean(pendingAction) || !agentState.activeBatch.mappingSpec}>Auto-repair mapping</button>
                <button type="button" onClick={() => mappingAction(agentActions.useDeterministicDraftMapping, "Using deterministic draft.")} disabled={busy || Boolean(pendingAction) || !agentState.activeBatch.deterministicDraftMapping}>Use deterministic draft</button>
                <button type="button" onClick={() => mappingAction(agentActions.useRepairedMapping, "Using repaired mapping.")} disabled={busy || Boolean(pendingAction) || !agentState.activeBatch.repairedMapping}>Use repaired mapping</button>
                <button type="button" onClick={() => mappingAction(agentActions.generateParserFromActiveMapping, "Generated parser from repaired mapping.")} disabled={busy || Boolean(pendingAction) || !["valid", "valid_with_warnings", "repaired", "repaired_with_warnings"].includes(agentState.activeBatch.mappingSpecStatus)}>Generate parser from repaired mapping</button>
              </div>
              {agentState.activeBatch.mappingSpec && (
                <details className="agent-mapping__details" open>
                  <summary>
                    {agentState.activeBatch.mappingSpec.datasetType.replaceAll("_", " ")}
                    {" · "}{Math.round((agentState.activeBatch.mappingSpec.confidence ?? 0) * 100)}% confidence
                  </summary>
                  <div className="agent-mapping__summary">{agentState.activeBatch.mappingSpec.summary}</div>
                  <div className="agent-mapping__file-groups">
                    <div>
                      <strong>Graph input files</strong>
                      <span>{(agentState.activeBatch.mappingSpec.files ?? []).filter(file => file.useAsInput).map(file => file.fileName).join(", ") || "none"}</span>
                    </div>
                    <div>
                      <strong>Validation expected-output files</strong>
                      <span>{(agentState.activeBatch.mappingSpec.files ?? []).filter(file => file.role === "validation_expected_output").map(file => file.fileName).join(", ") || "none"}</span>
                    </div>
                  </div>
                  <div className="agent-mapping__roles">
                    {(agentState.activeBatch.mappingSpec.files ?? []).map(file => (
                      <div key={file.fileName}>
                        <strong>{file.fileName}</strong>
                        <span>{file.role.replaceAll("_", " ")}</span>
                        <span>{file.useAsInput ? "parser input" : "validation / ignored"}</span>
                        {file.join && <span>join {file.join.leftKey} → {file.join.rightFile}.{file.join.rightKey}</span>}
                      </div>
                    ))}
                  </div>
                  <div className="agent-mapping__output">
                    Output: <strong>{agentState.activeBatch.mappingSpec.output?.format}</strong>
                    {agentState.activeBatch.mappingSpec.output?.hyperedgeMode && <> · {agentState.activeBatch.mappingSpec.output.hyperedgeMode.replaceAll("_", " ")}</>}
                    {agentState.activeBatch.generatedParserFromMapping && <> · <strong>Parser generated from mapping</strong></>}
                  </div>
                  {(agentState.activeBatch.mappingSpec.warnings?.length > 0 || agentState.activeBatch.mappingSpec.questionsForUser?.length > 0) && (
                    <div className="agent-mapping__prompts">
                      {agentState.activeBatch.mappingSpec.warnings?.map((warning, index) => <div key={`warning-${index}`}>Warning: {warning}</div>)}
                      {agentState.activeBatch.mappingSpec.questionsForUser?.map((question, index) => <div key={`question-${index}`}>Question: {question}</div>)}
                    </div>
                  )}
                  {(agentState.activeBatch.mappingRepairNotes ?? []).length > 0 && (
                    <div className="agent-mapping__repairs">
                      <strong>Mapping auto-repaired</strong>
                      <ul>{agentState.activeBatch.mappingRepairNotes.map((note, index) => <li key={`${index}-${note}`}>{note}</li>)}</ul>
                    </div>
                  )}
                  {(agentState.activeBatch.mappingValidationWarnings ?? []).length > 0 && (
                    <div className="agent-mapping__warnings">
                      <strong>Validation warnings</strong>
                      <ul>{agentState.activeBatch.mappingValidationWarnings.map((warning, index) => <li key={`${index}-${warning}`}>{warning}</li>)}</ul>
                    </div>
                  )}
                  {(agentState.activeBatch.mappingInformationalNotes ?? []).length > 0 && (
                    <div className="agent-mapping__info">
                      {agentState.activeBatch.mappingInformationalNotes.map((note, index) => <div key={`${index}-${note}`}>{note}</div>)}
                    </div>
                  )}
                  {(agentState.activeBatch.mappingSpecValidationErrors ?? []).length > 0 && (
                    <ul className="agent-mapping__errors">
                      <strong>Fatal validation errors</strong>
                      {agentState.activeBatch.mappingSpecValidationErrors.map((error, index) => <li key={`${index}-${error}`}>{error}</li>)}
                    </ul>
                  )}
                  <label className="agent-mapping__editor">
                    <span>Editable JSON</span>
                    <textarea
                      key={`${agentState.activeBatchId}-${agentState.batchVersion}`}
                      ref={mappingEditorRef}
                      defaultValue={JSON.stringify(agentState.activeBatch.mappingSpec, null, 2)}
                      spellCheck="false"
                    />
                  </label>
                  <div className="agent-mapping__actions">
                    <button type="button" onClick={applyMappingEditor} disabled={busy || Boolean(pendingAction)}>Apply edited mapping</button>
                    <button type="button" onClick={() => mappingAction(agentActions.exportActiveMappingSpec, "Exported mapping spec.")} disabled={busy || Boolean(pendingAction)}>Export mapping JSON</button>
                    <button type="button" onClick={exportMappingTrainingExample} disabled={busy || Boolean(pendingAction)}>Export fine-tuning example</button>
                    <button type="button" onClick={() => mappingAction(agentActions.exportMappingFineTuneJsonl, "Exported mapping examples as JSONL.")} disabled={busy || Boolean(pendingAction) || !agentState.activeBatch.fineTuneExampleCount}>Export collected JSONL</button>
                    <button type="button" onClick={() => mappingAction(agentActions.compareActiveExpectedOutput, "Compared expected output.")} disabled={busy || Boolean(pendingAction)}>Compare expected output</button>
                  </div>
                  <label className="agent-mapping__full-export">
                    <input
                      type="checkbox"
                      checked={includeFullTrainingFiles}
                      onChange={event => setIncludeFullTrainingFiles(event.target.checked)}
                      disabled={busy || Boolean(pendingAction)}
                    />
                    Include full files in fine-tuning export (confirmation required)
                  </label>
                  <div className="agent-mapping__review">
                    <button type="button" onClick={() => mappingAction(() => agentActions.setActiveMappingFeedback({ accepted: true, rejected: false }), "Mapping accepted.")}>Accept</button>
                    <button type="button" onClick={() => mappingAction(() => agentActions.setActiveMappingFeedback({ accepted: false, rejected: true }), "Mapping rejected.")}>Reject</button>
                    <button type="button" onClick={() => mappingAction(() => agentActions.setActiveMappingFeedback({ corrected: true }), "Mapping marked corrected.")}>Mark corrected</button>
                    <button type="button" onClick={() => mappingAction(() => agentActions.setActiveMappingFeedback({ parserWorked: true }), "Parser marked as working.")}>Parser worked</button>
                    <button type="button" onClick={() => mappingAction(() => agentActions.setActiveMappingFeedback({ parserWorked: false }), "Parser marked as failed.")}>Parser failed</button>
                    <input value={mappingNotes} onChange={event => setMappingNotes(event.target.value)} placeholder="Optional review notes" />
                    <button type="button" onClick={saveMappingNotes}>Save notes</button>
                  </div>
                  {agentState.activeBatch.expectedOutputComparison && (
                    <pre className="agent-mapping__comparison">{JSON.stringify(agentState.activeBatch.expectedOutputComparison, null, 2)}</pre>
                  )}
                </details>
              )}
            </>
          )}
        </div>

        <div className="agent-model" aria-label="Local Model Assist">
          <div className="agent-model__header">
            <div>
              <span className="agent-model__title">Local Model Assist</span>
              <span className={`agent-model__status agent-model__status--${agentState.localModel?.status ?? "disconnected"}`}>
                {agentState.localModel?.status ?? "disconnected"}
              </span>
            </div>
            <span className="agent-model__future">external runtime required</span>
          </div>
          <div className="agent-model__grid">
            <label>
              <span>Provider</span>
              <select
                value={agentState.localModel?.config?.provider ?? "none"}
                onChange={event => agentActions.updateLocalModelSettings({ provider: event.target.value })}
                disabled={busy || Boolean(pendingAction)}
              >
                <option value="none">None</option>
                <option value="ollama">Ollama</option>
                <option value="llama-cpp">llama.cpp local server</option>
                <option value="openai-compatible-local">OpenAI-compatible local server</option>
              </select>
            </label>
            <label className="agent-model__wide">
              <span>Base URL</span>
              <input
                value={agentState.localModel?.config?.baseUrl ?? ""}
                onChange={event => agentActions.updateLocalModelSettings({ baseUrl: event.target.value })}
                placeholder={localProvider === "ollama" ? "http://localhost:11434" : "http://localhost:8080"}
                disabled={busy || Boolean(pendingAction) || agentState.localModel?.config?.provider === "none"}
              />
            </label>
            <label>
              <span>Model name</span>
              <input
                value={agentState.localModel?.config?.model ?? ""}
                onChange={event => agentActions.updateLocalModelSettings({ model: event.target.value })}
                list="agent-local-model-list"
                placeholder={localProvider === "ollama"
                  ? "qwen2.5-coder:1.5b"
                  : localProvider === "llama-cpp"
                    ? "Model name served by llama.cpp"
                    : "User-selected local model"}
                disabled={busy || Boolean(pendingAction) || agentState.localModel?.config?.provider === "none"}
              />
              <datalist id="agent-local-model-list">
                {(agentState.localModel?.models ?? []).map(model => <option value={model} key={model} />)}
              </datalist>
            </label>
            <label>
              <span>Temperature</span>
              <input
                type="number"
                min="0"
                max="1"
                step="0.1"
                value={agentState.localModel?.config?.temperature ?? 0.1}
                onChange={event => agentActions.updateLocalModelSettings({ temperature: event.target.value })}
                disabled={busy || Boolean(pendingAction) || agentState.localModel?.config?.provider === "none"}
              />
            </label>
            <label>
              <span>Timeout (ms)</span>
              <input
                type="number"
                min="1000"
                max="120000"
                step="1000"
                value={agentState.localModel?.config?.timeoutMs ?? 60000}
                onChange={event => agentActions.updateLocalModelSettings({ timeoutMs: event.target.value })}
                disabled={busy || Boolean(pendingAction) || agentState.localModel?.config?.provider === "none"}
              />
            </label>
          </div>
          <div className="agent-model__message">{agentState.localModel?.message}</div>
          <div className="agent-model__runtime-note">
            Local model runtime is external. The default workflow gives it a deterministic draft to refine; direct model-generated JavaScript is an advanced repair option.
          </div>
          {localProvider === "ollama" && (
            <details className="agent-model__help">
              <summary>Recommended Ollama quick start</summary>
              <ol>
                <li>Run <code>setup-ollama-model.bat</code> or <code>setup-ollama-model.sh</code>.</li>
                <li>Start with <code>run-with-ollama.bat</code> or <code>run-with-ollama.sh</code>.</li>
                <li>Use <code>qwen2.5-coder:1.5b</code> or your selected local model.</li>
              </ol>
            </details>
          )}
          {localProvider === "llama-cpp" && (
            <div className="agent-model__help">
              Start llama.cpp server with a GGUF model, then set Base URL to <code>http://localhost:8080</code>.
              Enter the model name served by your llama.cpp server, or leave blank only if your server ignores model name.
            </div>
          )}
          <div className="agent-model__actions">
            <button type="button" onClick={() => submit("Test local model connection")} disabled={busy || Boolean(pendingAction) || agentState.localModel?.config?.provider === "none"}>Test connection</button>
            <button type="button" onClick={() => submit("List local models")} disabled={busy || Boolean(pendingAction) || agentState.localModel?.config?.provider === "none"}>List local models</button>
            <button type="button" onClick={() => submit("Explain file roles with local model")} disabled={busy || Boolean(pendingAction)}>Explain file roles</button>
            <button type="button" onClick={() => submit("Generate mapping spec")} disabled={busy || Boolean(pendingAction)}>Generate mapping spec</button>
            <button type="button" onClick={() => submit("Repair mapping spec with local model")} disabled={busy || Boolean(pendingAction)}>Refine/repair mapping with model</button>
            <button type="button" onClick={() => submit("Repair parser with local model")} disabled={busy || Boolean(pendingAction)}>Advanced: repair parser JS</button>
          </div>
          <div className="agent-model__training">
            <label>
              <input
                type="checkbox"
                checked={includeFullTrainingFiles}
                onChange={event => setIncludeFullTrainingFiles(event.target.checked)}
                disabled={busy || Boolean(pendingAction)}
              />
              Include full files in training export
            </label>
            <button
              type="button"
              onClick={exportTrainingExample}
              disabled={busy || Boolean(pendingAction) || !agentState.localModel?.hasTrainingExample}
            >
              Export parser training example
            </button>
          </div>
          <div className="agent-model__privacy">Only bounded previews from the active batch are used by default. No cloud provider or API key support is included.</div>
          {agentState.localModel?.debug && (
            <details className="agent-model-debug">
              <summary>Show model debug</summary>
              <div className="agent-model-debug__grid">
                <div>
                  <strong>Last prompt summary</strong>
                  <pre>{JSON.stringify(agentState.localModel.debug.promptSummary ?? {}, null, 2)}</pre>
                </div>
                <div>
                  <strong>Validation errors</strong>
                  <ul>
                    {(agentState.localModel.debug.validationErrors ?? []).map((error, index) => <li key={`${index}-${error}`}>{error}</li>)}
                    {!(agentState.localModel.debug.validationErrors ?? []).length && <li>None</li>}
                  </ul>
                </div>
                <div>
                  <strong>Last raw response</strong>
                  <pre>{String(agentState.localModel.debug.lastRawResponse ?? "").slice(0, 2400) || "(no response body)"}</pre>
                </div>
                <div>
                  <strong>Parsed JSON preview</strong>
                  <pre>{JSON.stringify(agentState.localModel.debug.parsedJsonPreview ?? null, null, 2).slice(0, 2400)}</pre>
                </div>
              </div>
              <div className="agent-model-debug__attempts">
                Repair attempts: {agentState.localModel.debug.repairAttempts ?? 0}
                {(agentState.localModel.debug.attempts ?? []).map(attempt => (
                  <span key={`${attempt.task}-${attempt.attempt}`}>{attempt.task} #{attempt.attempt}: {attempt.status}</span>
                ))}
              </div>
              <div className="agent-model-debug__actions">
                <button type="button" onClick={() => copyDebug("raw")}>Copy raw response</button>
                <button type="button" onClick={() => copyDebug("prompt")}>Copy prompt summary</button>
                <button type="button" onClick={exportDebug}>Export debug example</button>
              </div>
            </details>
          )}
          {agentState.localModel?.status === "error" && agentState.activeBatch && (
            <div className="agent-model-recovery">
              <strong>Recovery options</strong>
              <div>
                <button type="button" onClick={() => submit("Generate mapping spec")} disabled={busy}>Retry mapping with stricter schema</button>
                <button type="button" onClick={() => submit("Repair mapping spec with local model")} disabled={busy}>Repair mapping response</button>
                <button type="button" onClick={generateStarterParser} disabled={busy}>Use deterministic starter parser</button>
                <button type="button" onClick={exportDebug} disabled={busy || !agentState.localModel?.debug}>Export debug example</button>
              </div>
              <span>Small 0.5B–1.5B models may struggle with complex JSON/code. Try a 3B or 7B local coder model if your hardware supports it.</span>
            </div>
          )}
        </div>

        <div className="agent-suggestions" aria-label="Suggested commands">
          {SUGGESTIONS.map(suggestion => (
            <button key={suggestion} type="button" onClick={() => submit(suggestion)} disabled={busy || Boolean(pendingAction)}>
              {suggestion}
            </button>
          ))}
        </div>

        <form className="agent-composer" onSubmit={event => { event.preventDefault(); submit(); }}>
          <input
            value={input}
            onChange={event => setInput(event.target.value)}
            placeholder="Try “Use CSR” or “Show graph stats”"
            aria-label="Message the route agent"
            disabled={busy}
          />
          <button type="submit" disabled={!input.trim() || busy}>Send</button>
        </form>
      </div>
    </section>
  );
}
