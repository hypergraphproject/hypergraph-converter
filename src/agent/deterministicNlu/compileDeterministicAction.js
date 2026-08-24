import { compileDatasetMappingGrammar } from "./domains/datasetMappingGrammar.js";
import { compileDatasetGroupingGrammar } from "./domains/datasetGroupingGrammar.js";
import { compileParserWorkflowGrammar } from "./domains/parserWorkflowGrammar.js";
import { compileGraphMutationGrammar } from "./domains/graphMutationGrammar.js";
import { compileDashboardActionGrammar } from "./domains/dashboardActionGrammar.js";
import { compileGroundedQuestionGrammar } from "./domains/groundedQuestionGrammar.js";
import { compileHelpGrammar } from "./domains/helpGrammar.js";
import { compileLegacyActionGrammar } from "./domains/legacyActionGrammar.js";
import { semanticConfidenceFromCompilation } from "./semanticConfidence.js";
import { classifySpeechAct, speechActIsReadOnly } from "./speechActClassifier.js";
import { authorizeSpeechActSideEffect, classifyCompiledSideEffect } from "./sideEffectPolicy.js";

const COMPILER_BY_DOMAIN = Object.freeze({
  dataset_mapping: "dataset_mapping_v1",
  dataset_grouping: "dataset_grouping_v1",
  parser_workflow: "parser_workflow_v1",
  graph_mutation: "graph_mutation_v1",
  dashboard_control: "dashboard_control_v1",
  grounded_question: "grounded_question_v1",
  help_query: "help_query_v1",
  legacy_action: "legacy_action_registry_v1",
});

export function compileDeterministicAction(nlu, context = {}) {
  const lexicalDomain = nlu?.primaryDomain ?? "unknown";
  const speech = nlu?.speechAct
    ? { speechAct: nlu.speechAct, reasons: nlu.speechActReasons ?? [] }
    : classifySpeechAct(nlu?.rawText ?? "", { domain: lexicalDomain, mode: nlu?.mode });
  const compiled = compileForDomain(lexicalDomain, nlu, context);
  if (!compiled || compiled.noMatch) {
    if (speech.speechAct === "cancellation") {
      const intent = "cancel_without_pending_action";
      return {
        ok: true,
        handled: true,
        domain: lexicalDomain,
        intent,
        mode: "cancellation",
        speechAct: speech.speechAct,
        sideEffectClass: "read_only",
        dispatchAuthorized: true,
        dispatchBlockReason: null,
        typedKind: "GroundedQuestion",
        typedValue: { intent, topicDomain: lexicalDomain },
        semanticConfidence: semanticConfidenceFromCompilation(nlu, { validatorStatus: "cancellation_noop" }),
        ambiguities: nlu?.ambiguities ?? [],
        unresolvedReferences: nlu?.unresolvedReferences ?? [],
        compiled: { ok: true, domain: "grounded_question", intent, diagnostics: { plannerPath: "deterministic_nlu_cancellation_noop", speechAct: speech.speechAct } },
        diagnostics: baseDiagnostics(nlu, lexicalDomain, { validatorStatus: "cancellation_noop", speechAct: speech.speechAct, sideEffectClass: "read_only" }),
      };
    }
    const readOnlyQuestion = ["informational_question", "help_seeking_question", "hypothetical_question", "status_question", "explanation_question", "reported_command", "quoted_command"].includes(speech.speechAct)
      && lexicalDomain !== "unknown";
    if (readOnlyQuestion) {
      const intent = questionIntentFor(lexicalDomain, speech.speechAct);
      return {
        ok: true,
        handled: true,
        domain: lexicalDomain,
        intent,
        mode: "question",
        speechAct: speech.speechAct,
        sideEffectClass: "read_only",
        dispatchAuthorized: true,
        dispatchBlockReason: null,
        typedKind: "GroundedQuestion",
        typedValue: { intent, topicDomain: lexicalDomain },
        semanticConfidence: semanticConfidenceFromCompilation(nlu, { validatorStatus: "question_fallback" }),
        ambiguities: nlu?.ambiguities ?? [],
        unresolvedReferences: nlu?.unresolvedReferences ?? [],
        compiled: {
          ok: true,
          domain: "grounded_question",
          intent,
          diagnostics: {
            plannerPath: "deterministic_nlu_question_fallback",
            sourceDomain: lexicalDomain,
            speechAct: speech.speechAct,
          },
        },
        diagnostics: baseDiagnostics(nlu, lexicalDomain, {
          validatorStatus: "question_fallback",
          speechAct: speech.speechAct,
          sideEffectClass: "read_only",
        }),
      };
    }
    return {
      ok: false,
      handled: false,
      domain: lexicalDomain,
      intent: nlu?.primaryIntent ?? "unknown",
      mode: nlu?.mode ?? "unknown",
      speechAct: speech.speechAct,
      sideEffectClass: "read_only",
      dispatchAuthorized: true,
      dispatchBlockReason: null,
      typedKind: null,
      typedValue: null,
      semanticConfidence: semanticConfidenceFromCompilation(nlu),
      ambiguities: nlu?.ambiguities ?? [],
      unresolvedReferences: nlu?.unresolvedReferences ?? [],
      diagnostics: baseDiagnostics(nlu, lexicalDomain, {
        validatorStatus: "not_run",
        speechAct: speech.speechAct,
        sideEffectClass: "read_only",
      }),
    };
  }

  const operations = compiled.draft?.operations ?? compiled.operations ?? compiled.plan?.operations ?? [];
  const resolvedEntities = compiled.diagnostics?.resolvedEntities
    ?? compiled.diagnostics?.resolvedEntityIds
    ?? compiled.diagnostics?.filesResolved
    ?? [];
  const validatorStatus = compiled.diagnostics?.validatorStatus ?? (compiled.ok ? "compiled" : "not_run");
  const semanticConfidence = compiled.diagnostics?.semanticConfidence ?? semanticConfidenceFromCompilation(nlu, {
    operationCount: operations.length,
    resolvedEntityCount: resolvedEntities.length,
    ambiguityCount: compiled.ambiguities?.length ?? 0,
    validatorStatus,
  });

  const initial = {
    ok: Boolean(compiled.ok),
    handled: true,
    domain: lexicalDomain,
    intent: compiled.authoritativeIntent ?? compiled.intent ?? nlu?.primaryIntent ?? lexicalDomain,
    mode: nlu?.mode ?? "action",
    speechAct: speech.speechAct,
    typedKind: compiled.typedKind ?? typedKindForDomain(lexicalDomain),
    typedValue: typedValueForDomain(lexicalDomain, compiled),
    semanticConfidence,
    ambiguities: compiled.ambiguities ?? nlu?.ambiguities ?? [],
    unresolvedReferences: compiled.unresolvedReferences ?? nlu?.unresolvedReferences ?? [],
    compiled,
  };
  const sideEffectClass = classifyCompiledSideEffect(initial);
  const authorization = authorizeSpeechActSideEffect({ speechAct: speech.speechAct, sideEffectClass });

  const preserveReadOnlyTypedKind = initial.typedKind === "DeterministicHelpQuery"
    || (initial.typedKind === "ParserWorkflowOperation" && sideEffectClass === "read_only");
  if (speechActIsReadOnly(speech.speechAct) && initial.typedKind !== "GroundedQuestion" && !preserveReadOnlyTypedKind) {
    const blockedCompilation = compiled;
    const questionIntent = questionIntentFor(lexicalDomain, speech.speechAct);
    return {
      ...initial,
      ok: true,
      handled: true,
      mode: speech.speechAct === "status_question" ? "status_request" : "question",
      typedKind: "GroundedQuestion",
      typedValue: {
        intent: questionIntent,
        topicDomain: lexicalDomain,
        blockedSideEffect: sideEffectClass === "read_only" ? null : sideEffectClass,
        originalIntent: initial.intent,
      },
      sideEffectClass: "read_only",
      dispatchAuthorized: true,
      dispatchBlockReason: sideEffectClass === "read_only" ? "read_only_speech_act" : authorization.reason,
      compiled: {
        ok: true,
        domain: "grounded_question",
        intent: questionIntent,
        blockedCompilation,
        blockedSideEffect: sideEffectClass === "read_only" ? null : sideEffectClass,
        speechAct: speech.speechAct,
        diagnostics: {
          plannerPath: "deterministic_nlu_speech_act_gate",
          authoritativeCompiler: COMPILER_BY_DOMAIN[lexicalDomain] ?? "unknown",
          blockedSideEffect: sideEffectClass === "read_only" ? null : sideEffectClass,
          blockReason: sideEffectClass === "read_only" ? "read_only_speech_act" : authorization.reason,
          speechAct: speech.speechAct,
          sourceDomain: lexicalDomain,
        },
      },
      diagnostics: {
        ...baseDiagnostics(nlu, lexicalDomain, {
          validatorStatus,
          speechAct: speech.speechAct,
          sideEffectClass: "read_only",
        }),
        semanticConfidence,
        blockedSideEffect: sideEffectClass === "read_only" ? null : sideEffectClass,
        dispatchBlockReason: sideEffectClass === "read_only" ? "read_only_speech_act" : authorization.reason,
        safetyConvertedToQuestion: true,
      },
    };
  }

  if (!authorization.allowed && sideEffectClass !== "read_only") {
    const blockedCompilation = compiled;
    const questionIntent = questionIntentFor(lexicalDomain, speech.speechAct);
    return {
      ...initial,
      ok: true,
      handled: true,
      mode: "question",
      typedKind: "GroundedQuestion",
      typedValue: {
        intent: questionIntent,
        topicDomain: lexicalDomain,
        blockedSideEffect: sideEffectClass,
        originalIntent: initial.intent,
      },
      sideEffectClass: "read_only",
      dispatchAuthorized: true,
      dispatchBlockReason: authorization.reason,
      compiled: {
        ok: true,
        domain: "grounded_question",
        intent: questionIntent,
        blockedCompilation,
        blockedSideEffect: sideEffectClass,
        speechAct: speech.speechAct,
        diagnostics: {
          plannerPath: "deterministic_nlu_safety_gate",
          authoritativeCompiler: COMPILER_BY_DOMAIN[lexicalDomain] ?? "unknown",
          blockedSideEffect: sideEffectClass,
          blockReason: authorization.reason,
          speechAct: speech.speechAct,
          sourceDomain: lexicalDomain,
        },
      },
      diagnostics: {
        ...baseDiagnostics(nlu, lexicalDomain, {
          validatorStatus,
          speechAct: speech.speechAct,
          sideEffectClass: "read_only",
        }),
        ...(compiled.diagnostics ?? {}),
        semanticConfidence,
        blockedSideEffect: sideEffectClass,
        dispatchBlockReason: authorization.reason,
        safetyConvertedToQuestion: true,
      },
    };
  }

  return {
    ...initial,
    sideEffectClass,
    dispatchAuthorized: authorization.allowed,
    dispatchBlockReason: authorization.allowed ? null : authorization.reason,
    diagnostics: {
      ...baseDiagnostics(nlu, lexicalDomain, {
        validatorStatus,
        speechAct: speech.speechAct,
        sideEffectClass,
      }),
      ...(compiled.diagnostics ?? {}),
      semanticConfidence,
      speechAct: speech.speechAct,
      sideEffectClass,
      dispatchAuthorized: authorization.allowed,
      dispatchBlockReason: authorization.allowed ? null : authorization.reason,
    },
  };
}

function compileForDomain(domain, nlu, context) {
  if (domain === "dataset_grouping") {
    return compileDatasetGroupingGrammar(nlu.rawText, {
      nlu,
      batch: context.batch,
      mappingSpec: context.mappingSpec,
      datasetProfile: context.datasetProfile,
    });
  }
  if (domain === "dataset_mapping") {
    return compileDatasetMappingGrammar(nlu.rawText, {
      nlu,
      batch: context.batch,
      mappingSpec: context.mappingSpec,
      datasetProfile: context.datasetProfile,
    });
  }
  if (domain === "parser_workflow") return compileParserWorkflowGrammar(nlu.rawText, { nlu, state: context.state });
  if (domain === "graph_mutation") {
    return compileGraphMutationGrammar(nlu.rawText, {
      nlu,
      hyperedges: context.hyperedges,
      graphIdentity: context.graphIdentity,
      graphHistory: context.graphHistory,
      selectedEntity: context.selectedEntity,
      recentReferences: context.recentReferences,
      pendingAction: context.pendingAction,
    });
  }
  if (domain === "dashboard_control") return compileDashboardActionGrammar(nlu.rawText, { nlu, state: context.state });
  if (domain === "grounded_question") return compileGroundedQuestionGrammar(nlu.rawText, { nlu, state: context.state });
  if (domain === "help_query") return compileHelpGrammar(nlu.rawText, { nlu, state: context.state });
  if (domain === "legacy_action") return compileLegacyActionGrammar(nlu.rawText, { nlu, state: context.state });
  return { ok: false, noMatch: true };
}

function typedValueForDomain(domain, compiled) {
  if (domain === "graph_mutation") return compiled.plan ?? compiled.draft ?? compiled;
  if (domain === "dataset_mapping" || domain === "dataset_grouping") return compiled.draft ?? compiled;
  if (domain === "parser_workflow") return compiled.operations ?? compiled;
  if (domain === "dashboard_control") return {
    canonicalIntent: compiled.canonicalIntent ?? compiled.intent,
    slots: compiled.slots ?? {},
  };
  if (domain === "grounded_question") return { intent: compiled.intent };
  if (domain === "help_query") return compiled.query ?? { intent: compiled.intent };
  if (domain === "legacy_action") return compiled.action ?? { intent: compiled.intent };
  return compiled.draft ?? compiled.plan ?? compiled.operations ?? compiled;
}

function typedKindForDomain(domain) {
  if (domain === "dataset_mapping" || domain === "dataset_grouping") return "DatasetMappingPatch";
  if (domain === "parser_workflow") return "ParserWorkflowOperation";
  if (domain === "graph_mutation") return "GraphMutationPlan";
  if (domain === "dashboard_control") return "DashboardControlIntent";
  if (domain === "grounded_question") return "GroundedQuestion";
  if (domain === "help_query") return "DeterministicHelpQuery";
  if (domain === "legacy_action") return "LegacyActionIntent";
  return null;
}

function baseDiagnostics(nlu, domain, {
  validatorStatus = "not_run",
  speechAct = "unknown",
  sideEffectClass = "read_only",
} = {}) {
  return {
    lexicalDomain: nlu?.primaryDomain ?? "unknown",
    lexicalIntent: nlu?.primaryIntent ?? "unknown",
    authoritativeDomain: domain,
    authoritativeIntent: nlu?.primaryIntent ?? "unknown",
    authoritativeCompiler: COMPILER_BY_DOMAIN[domain] ?? "unknown",
    lexicalConfidence: nlu?.confidence ?? null,
    validatorStatus,
    speechAct,
    sideEffectClass,
    legacyParserCalled: false,
    modelCalled: false,
    genericActionPlannerCalled: false,
  };
}

function questionIntentFor(domain, speechAct) {
  if (speechAct === "hypothetical_question") return `explain_hypothetical_${domain}`;
  if (speechAct === "reported_command") return `explain_reported_${domain}`;
  if (speechAct === "quoted_command") return `explain_quoted_${domain}`;
  if (domain === "parser_workflow" && speechAct === "status_question") return "parser_workflow";
  return `explain_${domain}`;
}
