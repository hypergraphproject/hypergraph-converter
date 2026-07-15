import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { classifyIntent } from "../src/agent/intentClassifier.js";
import { planAgentAction } from "../src/agent/actionPlanner.js";
import { createConfirmationSnapshot, isConfirmationStale } from "../src/agent/confirmationState.js";
import {
  generateWithLocalModel,
  listLocalModels,
  testLocalModelConnection,
  validateLocalModelBaseUrl,
} from "../src/agent/localModelClient.js";
import {
  buildLocalModelRequest,
  buildSafeModelPreview,
  MAX_MODEL_TOTAL_PROMPT_CHARS,
} from "../src/agent/modelPromptBuilder.js";
import { generateValidatedModelResponse, MAX_MODEL_RETRIES } from "../src/agent/modelReliability.js";
import { getModelResponseSchema } from "../src/agent/modelSchemas.js";
import { validateParserBatchBinding } from "../src/agent/parserBinding.js";
import {
  scanParserCodeSafety,
  validateLocalModelResponse,
} from "../src/agent/modelResponseValidator.js";
import { buildParserTrainingExample } from "../src/agent/trainingExampleBuilder.js";
import { buildDeterministicMappingSpec, isExpectedOutputFileName } from "../src/agent/datasetMappingSpec.js";
import { validateDatasetMappingSpec } from "../src/agent/mappingSpecValidator.js";
import { generateParserFromMappingSpec } from "../src/agent/mappingSpecParserGenerator.js";
import { compareWithExpectedOutput, parseExpectedOutputText } from "../src/agent/expectedOutputComparison.js";
import { buildMappingFineTuneExample } from "../src/agent/mappingSpecTrainingBuilder.js";
import { buildDeterministicPreMapping, detectValidationFiles } from "../src/agent/deterministicPreMapping.js";
import { autoRepairMappingSpec } from "../src/agent/mappingSpecAutoRepair.js";
import { validateMappingWithSeverity } from "../src/agent/mappingSpecValidationSeverity.js";

assert.equal(validateLocalModelBaseUrl("http://localhost:11434").ok, true);
assert.equal(validateLocalModelBaseUrl("http://192.168.1.4:8080").ok, true);
assert.equal(validateLocalModelBaseUrl("not-a-url").ok, false);
assert.equal(validateLocalModelBaseUrl("https://api.openai.com").ok, false);
const confirmationState = {
  activeBatchId: "b1",
  batchVersion: 1,
  customCodeVersion: 2,
  customResultId: null,
  graphVersion: 0,
};
const confirmation = createConfirmationSnapshot("run_custom_parser", confirmationState);
assert.equal(isConfirmationStale(confirmation, confirmationState), false);
assert.equal(isConfirmationStale(confirmation, { ...confirmationState, customCodeVersion: 3 }), true);
await assert.rejects(
  () => generateWithLocalModel(
    { provider: "ollama", baseUrl: "https://example.com", model: "x" },
    { messages: [{ role: "user", content: "x" }] },
  ),
  /local model use only/,
);

const secret = "FULL_FILE_SECRET_MUST_NOT_APPEAR";
const text = `edge,node
h1,A
h1,B
${"x".repeat(9000)}${secret}`;
const batch = {
  id: "b1",
  label: "Batch 1",
  parseMode: "together",
  detectedFormat: { formatId: "custom" },
  files: [{
    id: "f1",
    name: "edges.csv",
    extension: "csv",
    size: text.length,
    text,
  }],
  fileSummaries: [{
    id: "f1",
    name: "edges.csv",
    role: "incidence",
    rowCount: 3,
  }],
};

const preview = buildSafeModelPreview(batch);
assert.equal(preview.files.length, 1);
assert.equal(JSON.stringify(preview).includes(secret), false);
assert.equal(buildSafeModelPreview(batch, { maxPreviewFiles: 1, maxPreviewLinesPerFile: 2 }).limits.maxPreviewLinesPerFile, 2);

const request = buildLocalModelRequest("generate_custom_parser", {
  batch,
  userIntent: "generate",
});
assert.ok(request.promptChars <= MAX_MODEL_TOTAL_PROMPT_CHARS);
assert.equal(JSON.stringify(request.messages).includes(secret), false);
assert.match(request.messages[0].content, /Return only a JSON object/);
assert.match(request.messages[0].content, /Do not wrap in code fences/);
assert.equal(request.responseSchema, getModelResponseSchema("generate_custom_parser"));
const mappingRequest = buildLocalModelRequest("generate_mapping_spec", {
  batch,
  userIntent: "infer the dataset mapping",
});
assert.equal(mappingRequest.responseSchema, getModelResponseSchema("generate_mapping_spec"));
assert.match(mappingRequest.messages[0].content, /Do not return JavaScript or parserCode/i);
assert.doesNotMatch(mappingRequest.messages[1].content, /async function parseHypergraph/);

const badJson = validateLocalModelResponse("not json", {
  expectedTask: "generate_custom_parser",
  activeFileNames: ["edges.csv"],
});
assert.equal(badJson.ok, false);
const roleAnalysisOutput = {
  task: "analyze_file_roles",
  summary: "The incidence file contains edge and vertex memberships.",
  parseModeRecommendation: "together",
  fileRoles: [{ fileName: "edges.csv", role: "incidence", reason: "edge,node header", confidence: 0.95 }],
  joinKeys: [{ fileName: "edges.csv", column: "edge", reason: "Groups membership rows." }],
  hyperedgeIdColumns: ["edge"],
  vertexIdColumns: ["node"],
  metadataColumns: [],
  questionsForUser: [],
  warnings: [],
};
assert.equal(validateLocalModelResponse(JSON.stringify(roleAnalysisOutput), {
  expectedTask: "analyze_file_roles",
  activeFileNames: ["edges.csv"],
}).ok, true);
const twoStepRequest = buildLocalModelRequest("generate_custom_parser", {
  batch,
  userIntent: "generate",
  fileRoleAnalysis: roleAnalysisOutput,
});
assert.match(twoStepRequest.messages[1].content, /validatedFileRoleAnalysis/);

const missingFunction = validateLocalModelResponse(JSON.stringify({
  task: "generate_custom_parser",
  summary: "x",
  parseMode: "together",
  fileRoles: [{ fileName: "edges.csv", role: "incidence", reason: "header", confidence: 0.9 }],
  parserCode: "const x = 1;",
  expectedOutput: "canonicalHyperedges",
  warnings: [],
  assumptions: [],
  testPlan: [],
}), {
  expectedTask: "generate_custom_parser",
  expectedParseMode: "together",
  activeFileNames: ["edges.csv"],
});
assert.equal(missingFunction.ok, false);
assert.equal(
  scanParserCodeSafety("async function parseHypergraph(files, helpers) { return fetch('x'); }").ok,
  false,
);

const validOutput = {
  task: "generate_custom_parser",
  summary: "Build incidence groups.",
  parseMode: "together",
  fileRoles: [{ fileName: "edges.csv", role: "incidence", reason: "header", confidence: 0.9 }],
  parserCode: "async function parseHypergraph(files, helpers) { return { canonicalHyperedges: [] }; }",
  expectedOutput: "canonicalHyperedges",
  warnings: [],
  assumptions: [],
  testPlan: ["Run the normalized preview."],
};
const jsonAsParserCode = validateLocalModelResponse(JSON.stringify({
  ...validOutput,
  parserCode: JSON.stringify({ file: "edges.csv", role: "incidence" }),
}), {
  expectedTask: "generate_custom_parser",
  expectedParseMode: "together",
  activeFileNames: ["edges.csv"],
});
assert.equal(jsonAsParserCode.errors.some(error => /JSON\/config text instead of JavaScript/i.test(error)), true);
const valid = validateLocalModelResponse(JSON.stringify(validOutput), {
  expectedTask: "generate_custom_parser",
  expectedParseMode: "together",
  activeFileNames: ["edges.csv"],
});
assert.equal(valid.ok, true);
const fenced = validateLocalModelResponse(`Model response:\n\`\`\`json\n${JSON.stringify(validOutput)}\n\`\`\`\nDone.`, {
  expectedTask: "generate_custom_parser",
  expectedParseMode: "together",
  activeFileNames: ["edges.csv"],
});
assert.equal(fenced.ok, true);
assert.equal(fenced.extracted, true);
assert.equal(validateLocalModelResponse(JSON.stringify({
  ...validOutput,
  parserCode: "```js\nasync function parseHypergraph(files, helpers) { return []; }\n```",
}), {
  expectedTask: "generate_custom_parser",
  expectedParseMode: "together",
  activeFileNames: ["edges.csv"],
}).ok, false);
assert.equal(validateLocalModelResponse(JSON.stringify({
  ...validOutput,
  parserCode: "async function parseHypergraph(files, helpers) { return fetch('/x'); }",
}), {
  expectedTask: "generate_custom_parser",
  expectedParseMode: "together",
  activeFileNames: ["edges.csv"],
}).errors.some(error => /unsafe API detected: fetch/i.test(error)), true);
assert.equal(validateLocalModelResponse(JSON.stringify({
  ...validOutput,
  fileRoles: [{ fileName: "previous-batch.csv", role: "edges", reason: "wrong batch" }],
}), {
  expectedTask: "generate_custom_parser",
  expectedParseMode: "together",
  activeFileNames: ["edges.csv"],
}).ok, false);

let reliabilityCall = 0;
const reliabilityResult = await generateValidatedModelResponse({
  config: { provider: "ollama", baseUrl: "http://localhost:11434", model: "test" },
  request,
  expectedTask: "generate_custom_parser",
  expectedParseMode: "together",
  activeFileNames: ["edges.csv"],
  generate: async (_config, repairRequest) => {
    reliabilityCall += 1;
    if (reliabilityCall === 1) return "not json";
    if (reliabilityCall === 2) {
      assert.match(repairRequest.messages.at(-1).content, /not valid JSON/i);
      return JSON.stringify({ ...validOutput, parserCode: "async function parseHypergraph(files, helpers) { return fetch('/x'); }" });
    }
    assert.match(repairRequest.messages.at(-1).content, /parserCode was rejected/i);
    return JSON.stringify(validOutput);
  },
});
assert.equal(reliabilityResult.ok, true);
assert.equal(reliabilityResult.repairAttempts, MAX_MODEL_RETRIES);
assert.deepEqual(reliabilityResult.attempts.map(attempt => attempt.status), ["invalid_json", "invalid_parser_code", "valid"]);
const failedReliability = await generateValidatedModelResponse({
  config: { provider: "ollama", baseUrl: "http://localhost:11434", model: "test" },
  request,
  expectedTask: "generate_custom_parser",
  expectedParseMode: "together",
  activeFileNames: ["edges.csv"],
  generate: async () => "still not json",
});
assert.equal(failedReliability.ok, false);
assert.equal(failedReliability.attempts.length, MAX_MODEL_RETRIES + 1);
assert.match(failedReliability.error, /did not insert or run parser code/i);

const example = buildParserTrainingExample({
  batch,
  preview,
  userIntent: "generate",
  modelOutput: validOutput,
  validationResult: { passed: true, warnings: [] },
  includeFullFiles: false,
  localRuntime: { provider: "llama-cpp", model: "local-test-model" },
  modelAttempts: [{
    task: "generate_custom_parser",
    status: "invalid_parser_code",
    validationErrors: ["syntax error"],
    rawResponsePreview: "bad response",
  }],
  finalParserInserted: false,
  fallbackUsed: false,
});
assert.equal(JSON.stringify(example).includes(secret), false);
assert.deepEqual(example.localRuntime, {
  provider: "llama-cpp",
  baseUrlType: "local",
  model: "local-test-model",
});
assert.deepEqual(example.promptSummary, {
  filesIncluded: 1,
  previewLinesPerFile: 50,
  fullFilesIncluded: false,
});
assert.equal(example.setupVersion, "v6-premapping-repair");
assert.deepEqual(example.modelSetup, {
  bundledModel: false,
  runtimeExternal: true,
});
assert.equal(example.batchId, "b1");
assert.equal(example.batchVersion, 1);
assert.equal(example.parseMode, "together");
assert.equal(example.modelAttempts[0].status, "invalid_parser_code");
assert.equal(example.finalParserInserted, false);
assert.equal(example.fallbackUsed, false);
const fullExample = buildParserTrainingExample({
  batch,
  preview,
  userIntent: "generate",
  modelOutput: validOutput,
  validationResult: { passed: true, warnings: [] },
  includeFullFiles: true,
});
assert.equal(JSON.stringify(fullExample).includes(secret), true);

const originalFetch = globalThis.fetch;
const calls = [];
let llamaModelsUnavailable = false;
let llamaServerDown = false;
globalThis.fetch = async (url, options = {}) => {
  if (llamaServerDown) throw new TypeError("fetch failed");
  calls.push({ url: String(url), options });
  if (String(url).endsWith("/api/tags")) {
    return new Response(JSON.stringify({ models: [{ name: "local-test-model" }] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }
  if (String(url).endsWith("/api/chat")) {
    return new Response(JSON.stringify({ message: { content: JSON.stringify(validOutput) } }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }
  if (String(url).endsWith("/v1/models")) {
    if (llamaModelsUnavailable) {
      return new Response(JSON.stringify({ error: "Not implemented" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ data: [{ id: "llama-local-model" }] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }
  if (String(url).endsWith("/v1/chat/completions")) {
    const body = JSON.parse(options.body);
    const healthCheck = body.messages.some(message => message.content.includes("\"provider\":\"llama.cpp\""));
    return new Response(JSON.stringify({
      choices: [{
        message: {
          content: healthCheck
            ? "```json\n{\"status\":\"ok\",\"provider\":\"llama.cpp\"}\n```"
            : JSON.stringify(validOutput),
        },
      }],
    }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }
  throw new Error(`Unexpected test URL: ${url}`);
};
try {
  const localConfig = {
    provider: "ollama",
    baseUrl: "http://127.0.0.1:11434",
    model: "local-test-model",
    timeoutMs: 5000,
    temperature: 0.1,
  };
  assert.deepEqual(await listLocalModels(localConfig), ["local-test-model"]);
  assert.equal((await testLocalModelConnection(localConfig)).ok, true);
  assert.equal(await generateWithLocalModel(localConfig, request), JSON.stringify(validOutput));
  assert.equal(calls.some(call => call.url.endsWith("/api/chat")), true);
  assert.equal(calls.some(call => call.options?.headers?.Authorization), false);
  const ollamaChatCall = calls.find(call => call.url.endsWith("/api/chat"));
  const ollamaChatBody = JSON.parse(ollamaChatCall.options.body);
  assert.equal(ollamaChatBody.format.type, "object");
  assert.equal(ollamaChatBody.options.temperature, 0);

  const llamaConfig = {
    provider: "llama-cpp",
    baseUrl: "http://127.0.0.1:8080",
    model: "llama-local-model",
    timeoutMs: 5000,
    temperature: 0.1,
  };
  assert.deepEqual(await listLocalModels(llamaConfig), ["llama-local-model"]);
  const llamaConnection = await testLocalModelConnection(llamaConfig);
  assert.equal(llamaConnection.ok, true);
  assert.equal(llamaConnection.generationTested, true);
  assert.equal(llamaConnection.generationStructured, true);
  assert.equal(await generateWithLocalModel(llamaConfig, request), JSON.stringify(validOutput));
  const llamaChatCall = calls.find(call => call.url.endsWith("/v1/chat/completions"));
  assert.equal(JSON.parse(llamaChatCall.options.body).stream, false);
  assert.equal(llamaChatCall.options.headers.Authorization, undefined);

  llamaModelsUnavailable = true;
  const unavailableListing = await listLocalModels(llamaConfig, { details: true });
  assert.equal(unavailableListing.listingAvailable, false);
  assert.match(unavailableListing.message, /model listing is not available/i);
  const connectionWithoutListing = await testLocalModelConnection(llamaConfig);
  assert.equal(connectionWithoutListing.ok, true);
  assert.equal(connectionWithoutListing.generationTested, true);
  const noModelConnection = await testLocalModelConnection({ ...llamaConfig, model: "" });
  assert.equal(noModelConnection.ok, true);
  assert.match(noModelConnection.message, /enter the served model name/i);
  llamaModelsUnavailable = false;
  await assert.rejects(
    () => testLocalModelConnection({ ...llamaConfig, model: "missing-local-model" }),
    /selected model was not found/i,
  );
  llamaServerDown = true;
  await assert.rejects(
    () => testLocalModelConnection(llamaConfig),
    /could not connect to llama\.cpp at http:\/\/127\.0\.0\.1:8080/i,
  );
  await assert.rejects(
    () => testLocalModelConnection(localConfig),
    /could not connect to ollama at http:\/\/127\.0\.0\.1:11434/i,
  );
} finally {
  globalThis.fetch = originalFetch;
}

const baseState = {
  agentFileCount: 1,
  activeBatchId: "batch-1",
  activeBatch: { id: "batch-1", label: "Batch 1", parseMode: "together" },
  agentBatches: [
    { id: "batch-1", label: "Batch 1", fileNames: ["one.csv"], parseMode: "together" },
    { id: "batch-2", label: "Batch 2", fileNames: ["two.csv"], parseMode: "unknown" },
  ],
  localModel: {
    config: { provider: "none", model: "" },
    status: "disconnected",
  },
  customCodeExists: true,
  customErr: "boom",
};
assert.equal(classifyIntent("Generate parser with local model").intent, "local_model_generate_parser");
const disabledPlan = planAgentAction(classifyIntent("Generate parser with local model"), baseState);
assert.equal(disabledPlan.kind, "generate_deterministic_mapping");
assert.match(disabledPlan.message, /deterministic draft/i);
assert.equal(classifyIntent("Repair parser with local model").intent, "local_model_repair_parser");
assert.equal(classifyIntent("Use model qwen2.5-coder").modelName, "qwen2.5-coder");
assert.equal(classifyIntent("Turn on local model assist").intent, "local_model_enable");
assert.equal(classifyIntent("Test Ollama connection").intent, "local_model_test");
assert.equal(classifyIntent("List local models").intent, "local_model_list");
assert.equal(classifyIntent("Explain file roles with local model").intent, "local_model_analyze_roles");
assert.equal(classifyIntent("Disable local model").intent, "local_model_disable");
assert.equal(classifyIntent("Local model status").intent, "local_model_status");
assert.equal(classifyIntent("Use llama.cpp").intent, "local_model_use_llamacpp");
assert.equal(classifyIntent("Use llama cpp").intent, "local_model_use_llamacpp");
assert.equal(classifyIntent("Set provider to llama.cpp").intent, "local_model_use_llamacpp");
assert.equal(classifyIntent("Test llama.cpp connection").provider, "llama-cpp");
assert.equal(classifyIntent("List llama.cpp models").intent, "local_model_list");
assert.equal(classifyIntent("Generate parser with llama.cpp").intent, "local_model_generate_parser");
assert.equal(classifyIntent("Explain files with llama.cpp").intent, "local_model_analyze_roles");
assert.equal(classifyIntent("Repair parser with llama.cpp").intent, "local_model_repair_parser");
assert.equal(classifyIntent("llama.cpp status").intent, "local_model_status");
assert.equal(classifyIntent("together as one dataset").intent, "parse_together");
assert.equal(classifyIntent("these files belong together").intent, "parse_together");
assert.equal(classifyIntent("parse separately").intent, "parse_separately");
assert.equal(classifyIntent("each file is its own graph").intent, "parse_separately");
assert.deepEqual(
  { intent: classifyIntent("switch to batch 2").intent, batchNumber: classifyIntent("switch to batch 2").batchNumber },
  { intent: "activate_batch_number", batchNumber: 2 },
);
assert.equal(planAgentAction(classifyIntent("switch to batch 2"), baseState).kind, "activate_batch");
assert.equal(planAgentAction(classifyIntent("generate parser for batch 2"), baseState).generateAfter, true);
assert.match(planAgentAction(classifyIntent("together as one dataset"), baseState).message, /Batch 1 is now set to parse together/i);
assert.equal(
  planAgentAction(classifyIntent("Test llama.cpp connection"), baseState).configOverride.provider,
  "llama-cpp",
);
assert.equal(
  planAgentAction(classifyIntent("Generate parser with llama.cpp"), baseState).kind,
  "configure_local_model",
);
const llamaMissingModelState = {
  ...baseState,
  localModel: {
    config: { provider: "llama-cpp", model: "" },
    status: "connected",
  },
};
assert.match(
  planAgentAction(classifyIntent("Generate parser with llama.cpp"), llamaMissingModelState).message,
  /enter the local model name served by llama\.cpp/i,
);
const connectedState = {
  ...baseState,
  activeBatch: { parseMode: "together" },
  localModel: {
    config: { provider: "ollama", model: "local-test-model" },
    status: "connected",
  },
  customErr: "",
};
assert.match(
  planAgentAction(classifyIntent("Repair parser with local model"), connectedState).message,
  /no latest custom parser error/i,
);
const parserBinding = {
  batchId: "batch-1",
  batchVersion: 2,
  parseMode: "together",
  modelRunId: "model-run-1",
};
assert.equal(validateParserBatchBinding(parserBinding, {
  id: "batch-1",
  label: "Batch 1",
  version: 2,
  parseMode: "together",
}).ok, true);
assert.match(validateParserBatchBinding(parserBinding, {
  id: "batch-2",
  label: "Batch 2",
  version: 1,
  parseMode: "together",
}, [{ id: "batch-1", label: "Batch 1" }]).error, /generated for Batch 1, but Batch 2 is active/i);
assert.match(validateParserBatchBinding(parserBinding, {
  id: "batch-1",
  label: "Batch 1",
  version: 3,
  parseMode: "together",
}).error, /active batch changed after this parser was generated/i);
assert.match(validateParserBatchBinding({
  ...parserBinding,
  mappingRevision: 2,
}, {
  id: "batch-1",
  label: "Batch 1",
  version: 2,
  parseMode: "together",
  mappingRevision: 3,
}).error, /DatasetMappingSpec changed/i);

assert.equal(isExpectedOutputFileName("expected_output.json"), true);
assert.equal(isExpectedOutputFileName("ground-truth.csv"), true);
const mappingBatch = {
  id: "mapping-batch",
  label: "Events and participants",
  version: 1,
  parseMode: "together",
  files: [
    {
      id: "members",
      name: "participants.csv",
      extension: "csv",
      size: 53,
      text: "event_id,participant_id\ne1,A\ne1,B\ne2,B\ne2,C",
    },
    {
      id: "events",
      name: "events.csv",
      extension: "csv",
      size: 48,
      text: "event_id,time,label\ne1,2025,kickoff\ne2,2026,review",
    },
    {
      id: "expected",
      name: "expected_output.json",
      extension: "json",
      size: 100,
      text: JSON.stringify({ h2v: { e1: ["A", "B"], e2: ["B", "C"] } }),
    },
  ],
  fileSummaries: [
    { id: "members", name: "participants.csv", role: "incidence", rowCount: 4 },
    { id: "events", name: "events.csv", role: "metadata", rowCount: 2 },
    { id: "expected", name: "expected_output.json", role: "json", rowCount: 1 },
  ],
};
const mappingPreview = buildSafeModelPreview(mappingBatch);
const validationPatterns = detectValidationFiles({
  files: [
    "expected-output.json",
    "expected_output.json",
    "expected.json",
    "target.json",
    "answer.json",
    "answers.json",
    "validation.json",
    "ground-truth.json",
    "ground_truth.json",
    "truth.json",
    "gold.json",
    "reference-output.json",
    "reference.json",
  ].map(fileName => ({ fileName })),
});
assert.equal(validationPatterns.length, 13);
const deterministicPreMapping = buildDeterministicPreMapping(mappingBatch, mappingPreview);
assert.equal(deterministicPreMapping.spec.datasetType, "multi_file_hypergraph");
assert.equal(deterministicPreMapping.spec.files.find(file => file.fileName === "events.csv").role, "hyperedge_metadata");
assert.equal(deterministicPreMapping.spec.files.find(file => file.fileName === "participants.csv").role, "membership");
assert.equal(deterministicPreMapping.spec.files.find(file => file.fileName === "expected_output.json").role, "validation_expected_output");
assert.equal(deterministicPreMapping.spec.files.find(file => file.fileName === "expected_output.json").useAsInput, false);
assert.equal(deterministicPreMapping.spec.files.find(file => file.fileName === "participants.csv").join.leftKey, "event_id");
assert.equal(deterministicPreMapping.spec.files.find(file => file.fileName === "participants.csv").columns.vertexId, "participant_id");

const partialModelMapping = structuredClone(deterministicPreMapping.spec);
partialModelMapping.files = partialModelMapping.files.filter(file => file.fileName !== "expected_output.json");
const partialBeforeRepair = validateDatasetMappingSpec(partialModelMapping, { batch: mappingBatch, preview: mappingPreview });
assert.equal(partialBeforeRepair.errors.some(error => /expected_output/i.test(error)), false);
assert.equal(partialBeforeRepair.repairableErrors.some(error => /validation_expected_output/i.test(error)), true);
const repairedPartial = autoRepairMappingSpec(partialModelMapping, {
  batch: mappingBatch,
  preview: mappingPreview,
  deterministicDraft: deterministicPreMapping.spec,
  diagnostics: deterministicPreMapping.diagnostics,
});
assert.equal(repairedPartial.spec.files.find(file => file.fileName === "expected_output.json").role, "validation_expected_output");
assert.equal(repairedPartial.repairNotes.some(note => /Added expected_output\.json/i.test(note)), true);
const repairedSeverity = validateMappingWithSeverity(repairedPartial.spec, {
  batch: mappingBatch,
  preview: mappingPreview,
  repairNotes: repairedPartial.repairNotes,
});
assert.equal(repairedSeverity.canGenerateParser, true);
assert.match(repairedSeverity.status, /repaired/);

const missingGraphInput = structuredClone(deterministicPreMapping.spec);
missingGraphInput.files = missingGraphInput.files.filter(file => file.fileName !== "participants.csv");
const missingGraphRepair = autoRepairMappingSpec(missingGraphInput, {
  batch: mappingBatch,
  preview: mappingPreview,
  deterministicDraft: deterministicPreMapping.spec,
  diagnostics: deterministicPreMapping.diagnostics,
});
const missingGraphSeverity = validateMappingWithSeverity(missingGraphRepair.spec, {
  batch: mappingBatch,
  preview: mappingPreview,
  repairNotes: missingGraphRepair.repairNotes,
});
assert.equal(missingGraphSeverity.canGenerateParser, false);
assert.equal(missingGraphSeverity.fatalErrors.some(error => /Graph-input active-batch file is missing.*participants\.csv/i.test(error)), true);

const normalizationCandidate = structuredClone(partialModelMapping);
normalizationCandidate.datasetType = "single_file_hypergraph";
normalizationCandidate.files.find(file => file.fileName === "events.csv").role = "metadata";
const normalizedRepair = autoRepairMappingSpec(normalizationCandidate, {
  batch: mappingBatch,
  preview: mappingPreview,
  deterministicDraft: deterministicPreMapping.spec,
  diagnostics: deterministicPreMapping.diagnostics,
});
assert.equal(normalizedRepair.spec.datasetType, "multi_file_hypergraph");
assert.equal(normalizedRepair.spec.files.find(file => file.fileName === "events.csv").role, "hyperedge_metadata");
assert.equal(normalizedRepair.repairNotes.some(note => /Changed datasetType/i.test(note)), true);

const refinementRequest = buildLocalModelRequest("generate_mapping_spec", {
  batch: mappingBatch,
  userIntent: "refine the draft",
  deterministicDraftMapping: deterministicPreMapping.spec,
  preMappingDiagnostics: deterministicPreMapping.diagnostics,
});
const refinementPrompt = refinementRequest.messages[1].content;
assert.match(refinementPrompt, /deterministicDraftMapping/);
assert.match(refinementPrompt, /validationFileDetectorResults/);
assert.match(refinementPrompt, /knownSharedKeys/);
const partialRefinementResult = await generateValidatedModelResponse({
  config: { provider: "ollama", baseUrl: "http://localhost:11434", model: "test" },
  request: refinementRequest,
  expectedTask: "generate_mapping_spec",
  expectedParseMode: "together",
  activeFileNames: mappingBatch.files.map(file => file.name),
  generate: async () => JSON.stringify(partialModelMapping),
  validate: raw => {
    const repaired = autoRepairMappingSpec(raw, {
      batch: mappingBatch,
      preview: mappingPreview,
      deterministicDraft: deterministicPreMapping.spec,
      diagnostics: deterministicPreMapping.diagnostics,
    });
    const severity = validateMappingWithSeverity(repaired.spec, {
      batch: mappingBatch,
      preview: mappingPreview,
      repairNotes: repaired.repairNotes,
    });
    return {
      ok: severity.canGenerateParser,
      data: severity.spec,
      errors: [...severity.fatalErrors, ...severity.repairableErrors],
      repairNotes: repaired.repairNotes,
    };
  },
});
assert.equal(partialRefinementResult.ok, true);
assert.equal(partialRefinementResult.data.files.some(file => file.fileName === "expected_output.json"), true);
const deterministicMapping = buildDeterministicMappingSpec(mappingBatch, mappingPreview);
assert.equal(deterministicMapping.datasetType, "multi_file_hypergraph");
assert.equal(deterministicMapping.files.find(file => file.fileName === "expected_output.json").useAsInput, false);
const mappingValidation = validateDatasetMappingSpec(deterministicMapping, { batch: mappingBatch, preview: mappingPreview });
assert.equal(mappingValidation.ok, true, mappingValidation.message);
const generatedMembershipParser = generateParserFromMappingSpec(mappingValidation.spec);
assert.equal(generatedMembershipParser.ok, true);
const mappingHelpers = {
  splitLines: (value, options = {}) => String(value ?? "")
    .split(/\r?\n/)
    .map(line => options.comments ? line.replace(/#.*$/, "").trim() : line.trim())
    .filter(Boolean),
  unique: values => [...new Set(values)],
  parseCSV: value => {
    const lines = String(value ?? "").split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const headers = lines.shift().split(",").map(cell => cell.trim());
    return lines.map(line => {
      const cells = line.split(",").map(cell => cell.trim());
      return Object.fromEntries(headers.map((header, index) => [header, cells[index] ?? ""]));
    });
  },
};
const membershipParser = Function(`${generatedMembershipParser.code}; return parseHypergraph;`)();
const membershipResult = await membershipParser(mappingBatch.files, mappingHelpers);
assert.equal(membershipResult.canonicalHyperedges.length, 2);
assert.deepEqual(membershipResult.canonicalHyperedges[0].vertices, ["A", "B"]);
assert.equal(membershipResult.canonicalHyperedges[0].time, "2025");

const expectedValue = parseExpectedOutputText(mappingBatch.files[2].text, mappingBatch.files[2].name);
const comparison = compareWithExpectedOutput(membershipResult.canonicalHyperedges, expectedValue);
assert.equal(comparison.hyperedgeCountMatched, true);
assert.equal(comparison.allHyperedgeIdsMatched, true);
assert.equal(comparison.vertexSetsMatched, 2);

const outsideBatchMapping = structuredClone(deterministicMapping);
outsideBatchMapping.files[0].fileName = "not-in-active-batch.csv";
assert.equal(validateDatasetMappingSpec(outsideBatchMapping, { batch: mappingBatch, preview: mappingPreview }).ok, false);
const unsafeExpectedMapping = structuredClone(deterministicMapping);
unsafeExpectedMapping.files.find(file => file.fileName === "expected_output.json").useAsInput = true;
assert.equal(validateDatasetMappingSpec(unsafeExpectedMapping, { batch: mappingBatch, preview: mappingPreview }).repairableErrors.some(error => /must useAsInput=false/i.test(error)), true);

const matrixBatch = {
  id: "matrix-batch",
  label: "Matrix graph",
  version: 1,
  parseMode: "together",
  files: [
    { id: "matrix", name: "graph.mtx", extension: "mtx", size: 60, text: "%%MatrixMarket matrix coordinate real general\n2 2 2\n1 2 1.5\n2 1 2" },
    { id: "rows", name: "row_nodes.txt", extension: "txt", size: 14, text: "1 Alice\n2 Bob" },
    { id: "cols", name: "col_nodes.txt", extension: "txt", size: 16, text: "1 Carol\n2 Dana" },
  ],
  fileSummaries: [
    { id: "matrix", name: "graph.mtx", role: "matrix", rowCount: 4 },
    { id: "rows", name: "row_nodes.txt", role: "labels", rowCount: 2 },
    { id: "cols", name: "col_nodes.txt", role: "labels", rowCount: 2 },
  ],
};
const matrixPreview = buildSafeModelPreview(matrixBatch);
const matrixPreMapping = buildDeterministicPreMapping(matrixBatch, matrixPreview);
assert.equal(matrixPreMapping.spec.datasetType, "matrix_coordinate_graph");
assert.equal(matrixPreMapping.spec.files.find(file => file.fileName === "graph.mtx").role, "matrix_coordinate_list");
assert.equal(matrixPreMapping.spec.files.find(file => file.fileName === "row_nodes.txt").role, "vertex_metadata");
const matrixRoleRepairCandidate = structuredClone(matrixPreMapping.spec);
matrixRoleRepairCandidate.datasetType = "single_file_graph_edges";
matrixRoleRepairCandidate.files.find(file => file.fileName === "graph.mtx").role = "edges";
matrixRoleRepairCandidate.files.find(file => file.fileName === "row_nodes.txt").role = "nodes";
const matrixRoleRepair = autoRepairMappingSpec(matrixRoleRepairCandidate, {
  batch: matrixBatch,
  preview: matrixPreview,
  deterministicDraft: matrixPreMapping.spec,
  diagnostics: matrixPreMapping.diagnostics,
});
assert.equal(matrixRoleRepair.spec.datasetType, "matrix_coordinate_graph");
assert.equal(matrixRoleRepair.spec.files.find(file => file.fileName === "graph.mtx").role, "matrix_coordinate_list");
assert.equal(matrixRoleRepair.spec.files.find(file => file.fileName === "row_nodes.txt").role, "vertex_metadata");
const matrixMapping = buildDeterministicMappingSpec(matrixBatch, matrixPreview);
assert.equal(matrixMapping.datasetType, "matrix_coordinate_graph");
const matrixValidation = validateDatasetMappingSpec(matrixMapping, { batch: matrixBatch, preview: matrixPreview });
assert.equal(matrixValidation.ok, true, matrixValidation.message);
const generatedMatrixParser = generateParserFromMappingSpec(matrixMapping);
assert.equal(generatedMatrixParser.ok, true);
const matrixParser = Function(`${generatedMatrixParser.code}; return parseHypergraph;`)();
const matrixResult = await matrixParser(matrixBatch.files, mappingHelpers);
assert.equal(matrixResult.canonicalHyperedges.length, 2);
assert.deepEqual(matrixResult.canonicalHyperedges[0].vertices, ["Alice", "Dana"]);
assert.equal(matrixResult.canonicalHyperedges[0].weight, 1.5);

const mappingFineTune = buildMappingFineTuneExample({
  batch: mappingBatch,
  preview: mappingPreview,
  userIntent: "Map these files",
  mappingSpec: deterministicMapping,
  deterministicDraftMapping: deterministicPreMapping.spec,
  modelRefinedMapping: partialModelMapping,
  repairedMapping: repairedPartial.spec,
  mappingValidation: {
    fatalErrors: repairedSeverity.fatalErrors,
    repairableErrors: repairedSeverity.repairableErrors,
    repairNotes: repairedSeverity.repairNotes,
    warnings: repairedSeverity.warnings,
  },
  selectedMappingForParser: "repairedMapping",
  parserCode: generatedMembershipParser.code,
  parserRunStats: { vertices: 3, hyperedges: 2, incidences: 4 },
  expectedOutputComparison: comparison,
  feedback: { accepted: true, corrected: false, parserWorked: true, notes: "good" },
  includeFullFiles: false,
});
assert.equal(mappingFineTune.task, "file_previews_to_mapping_spec");
assert.equal(mappingFineTune.includesFullFiles, false);
assert.equal(mappingFineTune.acceptedByUser, true);
assert.equal(JSON.stringify(mappingFineTune).includes(mappingBatch.files[0].text), false);
assert.deepEqual(mappingFineTune.deterministicDraftMapping, deterministicPreMapping.spec);
assert.deepEqual(mappingFineTune.modelRefinedMapping, partialModelMapping);
assert.deepEqual(mappingFineTune.repairedMapping, repairedPartial.spec);
assert.equal(mappingFineTune.selectedMappingForParser, "repairedMapping");

assert.equal(classifyIntent("Generate mapping spec").intent, "generate_mapping_spec");
assert.equal(classifyIntent("Generate mapping").intent, "generate_mapping_spec");
assert.equal(classifyIntent("Create dataset mapping").intent, "generate_mapping_spec");
assert.equal(classifyIntent("Generate parser from mapping").intent, "generate_parser_from_mapping");
assert.equal(classifyIntent("Infer mapping without model").intent, "generate_deterministic_mapping");
assert.equal(classifyIntent("Generate deterministic mapping").intent, "generate_deterministic_mapping");
assert.equal(classifyIntent("Auto-repair mapping").intent, "auto_repair_mapping");
assert.equal(classifyIntent("Use deterministic draft").intent, "use_deterministic_draft");
assert.equal(classifyIntent("Use repaired mapping").intent, "use_repaired_mapping");
assert.equal(classifyIntent("Show repair notes").intent, "show_repair_notes");
assert.equal(classifyIntent("Validate mapping").intent, "validate_mapping");
assert.equal(classifyIntent("Explain mapping").intent, "explain_mapping");
assert.equal(classifyIntent("Compare expected output").intent, "compare_expected_output");
assert.equal(classifyIntent("Accept mapping").intent, "accept_mapping");
const mappingState = {
  ...connectedState,
  activeBatch: { ...connectedState.activeBatch, mappingSpec: deterministicMapping },
};
assert.equal(planAgentAction(classifyIntent("Generate mapping spec"), mappingState).task, "generate_mapping_spec");
assert.equal(planAgentAction(classifyIntent("Generate parser from mapping"), mappingState).kind, "generate_parser_from_mapping");
assert.equal(planAgentAction(classifyIntent("Generate mapping spec"), baseState).kind, "generate_deterministic_mapping");

const projectFile = relativePath => new URL(`../${relativePath}`, import.meta.url);
const requiredSetupFiles = [
  "setup-ollama-model.bat",
  "setup-ollama-model.sh",
  "run-with-ollama.bat",
  "run-with-ollama.sh",
  "run-llamacpp-server.example.bat",
  "run-llamacpp-server.example.sh",
  "run-dashboard-with-llamacpp.bat",
  "run-dashboard-with-llamacpp.sh",
  "MODEL_SETUP.md",
];
for (const relativePath of requiredSetupFiles) {
  const contents = await readFile(projectFile(relativePath), "utf8");
  assert.ok(contents.length > 40, `${relativePath} should contain setup guidance`);
}
const modelSetupGuide = await readFile(projectFile("MODEL_SETUP.md"), "utf8");
assert.match(modelSetupGuide, /does \*\*not\*\* include:[\s\S]*model weights/i);
assert.match(modelSetupGuide, /recommended path: ollama quick start/i);
assert.match(modelSetupGuide, /advanced path: llama\.cpp server/i);
const readme = await readFile(projectFile("README.md"), "utf8");
assert.match(readme, /Hypergraph Converter Studio/);
assert.match(readme, /dashboard itself does not include model weights/i);
const panelSource = await readFile(projectFile("src/components/AgentChatPanel.jsx"), "utf8");
assert.match(panelSource, /Local model runtime is external/);
assert.match(panelSource, /Batch Workspace/);
assert.match(panelSource, /Show model debug/);
const appSource = await readFile(projectFile("src/App.jsx"), "utf8");
assert.doesNotMatch(appSource, /ollama pull|llama-server\.exe/);
assert.match(appSource, /generateDeterministicStarterParser/);
assert.match(appSource, /Mapping auto-repair notes/);
const bindingSource = await readFile(projectFile("src/agent/parserBinding.js"), "utf8");
assert.match(bindingSource, /This parser was generated for/);
const llamaDashboardBat = await readFile(projectFile("run-dashboard-with-llamacpp.bat"), "utf8");
assert.doesNotMatch(llamaDashboardBat, /curl|wget|ollama pull/i);

console.log("Local model agent safety tests passed.");
