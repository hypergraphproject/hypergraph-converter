import { analyzeRequestSemantics } from "./deterministicNlu/requestSemantics.js";

export const PENDING_ROUTE = Object.freeze({
  DETERMINISTIC_CONTROL_OR_HELP: "deterministic_control_or_help",
  DATASET_MAPPING: "dataset_mapping",
  GRAPH_IMPACT: "graph_impact",
  GRAPH_REPLACEMENT: "graph_replacement",
  CONVERSATION_OR_BLOCK: "conversation_or_block",
});

/**
 * Pure ordering policy used by the production pending-action path and tests.
 * It deliberately gives read-only speech and exact pending controls priority
 * over cancellation/action phrase matchers.
 */
export function routePendingSubmission({
  query = "",
  pendingAction = null,
  mappingCandidate = false,
  graphMutationCandidate = false,
  impactQuestion = false,
} = {}) {
  const semantics = analyzeRequestSemantics(query);
  if (
    semantics.readOnlyScope
    || semantics.directPendingCancellation
    || semantics.directPendingConfirmation
    || semantics.directRuntimeStop
  ) {
    return { route: PENDING_ROUTE.DETERMINISTIC_CONTROL_OR_HELP, semantics };
  }
  if (mappingCandidate) return { route: PENDING_ROUTE.DATASET_MAPPING, semantics };
  if (pendingAction?.actionType === "apply_graph_mutation") {
    if (impactQuestion) return { route: PENDING_ROUTE.GRAPH_IMPACT, semantics };
    if (graphMutationCandidate || semantics.correction) return { route: PENDING_ROUTE.GRAPH_REPLACEMENT, semantics };
  }
  return { route: PENDING_ROUTE.CONVERSATION_OR_BLOCK, semantics };
}
