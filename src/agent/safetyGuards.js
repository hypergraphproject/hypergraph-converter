export const CONFIRMATION_REQUIRED_ACTIONS = new Set([
  "clear_graph",
  "replace_graph",
  "run_custom_parser",
  "apply_custom_parser_result",
  "parse_uploaded_files",
  "apply_batch_updates",
  "download_file",
  "export_training_full_files",
  "export_mapping_training_full_files",
]);

const CONFIRMATION_COPY = {
  clear_graph: {
    title: "Clear current graph?",
    message: "This action removes the parsed graph and resets its visualization state. Your pasted or uploaded input stays in place.",
  },
  run_custom_parser: {
    title: "Run local parser code?",
    message: "Custom parser code will run locally against the selected files. Continue?",
  },
  apply_custom_parser_result: {
    title: "Apply parser result?",
    message: "This action may replace the current graph with the custom parser preview. Continue?",
  },
  parse_uploaded_files: {
    title: "Parse attached file?",
    message: "Parsing this upload may replace the current graph. Continue?",
  },
  apply_batch_updates: {
    title: "Apply batch updates?",
    message: "This action may modify the current graph. Continue?",
  },
  download_file: {
    title: "Download file?",
    message: "This action will create a local download. Continue?",
  },
  export_training_full_files: {
    title: "Include full uploaded files?",
    message: "This training export will include the complete text of every file in the active batch. Confirm only if you intend to save that data locally.",
  },
  export_mapping_training_full_files: {
    title: "Include full files in mapping example?",
    message: "This mapping fine-tuning export will include the complete text of every file in the active batch. Confirm only if you intend to save that data locally.",
  },
};

export function requiresConfirmation(actionType) {
  return CONFIRMATION_REQUIRED_ACTIONS.has(actionType);
}

export function getConfirmationCopy(actionType) {
  return CONFIRMATION_COPY[actionType] ?? {
    title: "Confirm action",
    message: "This action may replace or modify the current graph. Continue?",
  };
}
