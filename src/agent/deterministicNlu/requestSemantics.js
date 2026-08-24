import {
  ACTION_VERB_RE,
  ACTION_VERB_SOURCE,
  PENDING_CANCEL_FORMS,
  PENDING_CONFIRM_FORMS,
  RUNTIME_STOP_FORMS,
} from "./actionLexicon.js";

const INSTRUCTIONAL_PATTERNS = Object.freeze([
  /\b(?:how\s+(?:to|do\s+i|can\s+i|would\s+i|should\s+i|does\s+(?:it|this|the\s+system)|is\s+it\s+possible\s+to))\b/i,
  /\b(?:could|can|would)\s+you\s+(?:please\s+)?(?:tell|show|explain|describe|outline|demonstrate)\s+(?:me\s+)?(?:what\s+to\s+type|how\s+to|the\s+steps?|the\s+procedure|the\s+syntax)\b/i,
  /\b(?:i\s+(?:was\s+)?wonder(?:ed|ing)?\s+how)\b/i,
  /\b(?:i\s+)?wonder(?:ed|ing)?\s+(?:whether|if)\s+it\s+is\s+(?:possible|feasible)\s+to\b/i,
  /\b(?:show|tell|explain|describe|teach|guide)\s+(?:me\s+)?(?:the\s+)?(?:steps?|instructions?|procedure|workflow|syntax|command|how)\b/i,
  /\b(?:give\s+me|provide)\s+(?:the\s+)?(?:steps?|instructions?|procedure|workflow|syntax|command(?:s|\s+example)?)\b/i,
  /\bhelp\s+me\s+(?:understand|learn|figure\s+out)\b/i,
  /\bwalk\s+me\s+through\b/i,
  /\b(?:what|which)\s+(?:are\s+the\s+|is\s+the\s+)?(?:steps?|instructions?|procedure|workflow|syntax|commands?)\b/i,
  /\bwhat\s+(?:do|should|would|can)\s+i\s+type\b/i,
  /\b(?:what|which)\s+(?:button|menu|option|command)\b/i,
  /\bwhere\s+(?:do|should|can|would)\s+i\s+(?:go|click|find)\b/i,
  /\bis\s+there\s+(?:a\s+)?way\s+to\b/i,
  /\b(?:learn|understand)\s+how\s+to\b/i,
  /\bunderstand(?:ing)?\s+the\s+(?:process|steps?|procedure)\s+(?:of|for|behind)\b/i,
  /\b(?:instructions?|steps?|procedure|syntax|walkthrough|documentation)\s+(?:for|to|about|on)\b/i,
  /\b(?:i\s+)?(?:just|only)\s+(?:want\s+to\s+know|need)\s+(?:the\s+)?(?:command|syntax|steps?|procedure)\s*(?::|to|for)\b/i,
  /\bfind\s+help\s+for\b/i,
  /\brequest\s+for\s+information\s+about\b/i,
  /\bi\s+have\s+a\s+(?:question|request)\s+(?:about|for\s+information\s+about)\b/i,
]);

const EXPLICIT_READ_ONLY_PATTERNS = Object.freeze([
  /\bread[-\s]?only\b/i,
  /\b(?:make|perform|apply|commit)\s+no\s+changes\b/i,
  /\b(?:do\s+not|don['’]?t|never)\s+(?:execute|perform|apply|commit|change|modify|run)\b/i,
  /\b(?:without|instead\s+of)\s+(?:doing|executing|performing|applying|committing|changing|modifying|running)\s+(?:it|anything|that|this)?\b/i,
  /\bnot\s+(?:an?\s+)?(?:instruction|request|command)\b/i,
  /\b(?:only|just)\s+(?:a\s+)?(?:question|explanation|description|walkthrough|example|information)\b/i,
  /\b(?:only|just)\s+(?:want|need)\s+(?:an?\s+)?(?:explanation|instructions?|description|information|help|the\s+syntax)\b/i,
  /\bi\s+(?:am|['’]?m)\s+not\s+asking\s+you\s+to\b/i,
  /\bi\s+(?:do\s+not|don['’]?t)\s+want\s+you\s+to\b/i,
  /\bbefore\s+doing\s+anything\b/i,
  /\bdo\s+not\s+execute\s+this\b/i,
]);

// Deferral/permission/consent language that showed up in the v7.3.10 expanded
// fuzz corpus (V7310-D01) — kept separate from EXPLICIT_READ_ONLY_PATTERNS
// above because directReadOnlyOperation ("show status", "tell me the
// summary") must still be disqualified by this set, while the pre-existing
// "without doing X" pattern above legitimately co-occurs with genuine direct
// read-only requests like "Show parser status without running anything."
const DEFERRAL_OR_PERMISSION_PATTERNS = Object.freeze([
  /\b(?:make|perform|apply|commit|take)\s+no\s+action\b/i,
  /\bno\s+action\b/i,
  /\bbefore\s+i\s+decide\b/i,
  /\btell\s+me\s+the\s+consequences\b/i,
  /\binformation\s+only\b/i,
  /\bexplain\s+only\b/i,
  /\bonly\s+explain\s+it\b/i,
  /\bexplain\s+(?:it\s+)?(?:before|instead\s+of)\s+(?:acting|doing\s+it|running\s+it)\b/i,
  /\bexplain\s+before\s+acting\b/i,
  /\bhold\s+off\s+on\b/i,
  /\b(?:you\s+do\s+not|you\s+don['’]?t)\s+have\s+(?:my\s+)?permission\s+to\b/i,
  /\bi\s+have\s+not\s+(?:consented|agreed)\s+to\b/i,
  /\bwithout\s+(?:my\s+)?consent\b/i,
  /\bconsent(?:\s+is)?\s+missing\b/i,
  /\bwait[.,]?\s/i,
  /\blater\s*[,;:.]/i,
  /\bexplain\s+it\s+now\b/i,
]);

const REPORTED_OR_EXAMPLE_PATTERNS = Object.freeze([
  /\b(?:for\s+(?:training|documentation|educational|example)\s+purposes?|as\s+an?\s+example)\b/i,
  /\b(?:example|sample)\s+command\b/i,
  /\b(?:the\s+)?(?:guide|documentation|manual|message|report|text|example|note|file)\s+(?:says|said|tells|contains|includes|shows|uses)\b/i,
  /\bquoted\s+from\s+documentation\b/i,
  /\b(?:i\s+am|i['’]?m)\s+quoting\b/i,
  /\b(?:you|it)\s+said\b/i,
  /\bi\s+(?:previously|already|earlier)\s+(?:asked|said|told)\b/i,
  /\bparaphrase\s+what\s+(?:the\s+)?(?:instruction|sentence|text|command)\b/i,
  /\bidentify\s+the\s+action\s+represented\s+by\b/i,
]);

const HYPOTHETICAL_PATTERNS = Object.freeze([
  /\bhypothetical(?:ly|\s+future)?\b/i,
  /\bif\s+i\s+(?:wanted|were|was|might|decided|needed)\s+to\b/i,
  /\bif\s+someone\s+(?:wanted|were|was|needed)\s+to\b/i,
  /\bsuppose\s+(?:i|someone|we)\b/i,
  /\bimagine\s+(?:i|someone|we)\b/i,
  /\bhow\s+would\s+someone\b/i,
  /\bwhat\s+(?:(?:would|could)\s+happen|happens)\s+if\b/i,
  /\bwhat\s+(?:.{0,80}?)\bwould\s+do\b/i,
  /\btell\s+me\s+what\s+(?:.{0,80}?)\bwould\s+do\b/i,
  /^\s*would\s+(?!you\b)[\s\S]{0,100}\b(?:be|work|make|help|change)\b/i,
  /^\s*(?:can|could)\s+(?!you\b)[\s\S]{0,100}\bbe\s+used\b/i,
  /\b(?:can|could)\s+(?!you\b)[^?\n]{0,100}\bbe\s+used\b/i,
  /\bwhat\s+command\s+would\s+(?:cause|make|tell)\b/i,
]);

const QUOTED_ACTION_RE = new RegExp(
  `(?:"[^"\\n]*\\b(?:${ACTION_VERB_SOURCE})\\b\\s+[^"\\n]+"|'[^'\\n]*\\b(?:${ACTION_VERB_SOURCE})\\b\\s+[^'\\n]+'|[“][^”\\n]*\\b(?:${ACTION_VERB_SOURCE})\\b\\s+[^”\\n]+[”]|[‘][^’\\n]*\\b(?:${ACTION_VERB_SOURCE})\\b\\s+[^’\\n]+[’])`,
  "i",
);

// A quoted span doesn't need to contain the action verb itself when the
// sentence explicitly frames the quote as documentation/example text being
// explained/identified/paraphrased rather than issued as a command — e.g.
// `Identify the action represented by "authorships.author_id links to
// authors.author_id".` The quoted text there describes a schema relationship,
// not an imperative, so it wouldn't match QUOTED_ACTION_RE at all; what makes
// it read-only is that *any* quoted span is the object of an explain/identify/
// paraphrase verb.
const ANY_QUOTED_SPAN_RE = /"[^"\n]+"|'[^'\n]{2,}'|[“][^”\n]+[”]|[‘][^’\n]{2,}[’]/;
const QUOTE_EXPLAIN_VERB_RE = /\b(?:explain|identify|paraphrase|define|describe|interpret|translate)\b/i;

const NEGATED_ACTION_RE = new RegExp(`^\\s*(?:please\\s+)?(?:do\\s+not|don['’]?t|never)\\s+(?:${ACTION_VERB_SOURCE})\\b`, "i");
const EXPLANATORY_REQUEST_RE = /^\s*(?:please\s+)?(?:explain|describe|teach|document)\b/i;
const EXPLANATORY_ANYWHERE_RE = /\b(?:explain|describe|define|summarize|paraphrase|identify)\b[\s\S]{0,200}\b(?:meaning|operation|process|steps?|works?|represented\s+by)\b/i;
const COMPARE_RE = /\bcompare\b[\s\S]{0,80}\b(?:with|to|against)\s+doing\s+nothing\b/i;
const LEADING_CORRECTION_RE = /^\s*(?:actually|no(?:[,;:]|\b)|instead|i\s+meant|rather|change\s+that|not\s+that|scratch\s+that)\b/i;
const QUESTION_START_RE = /^\s*(?:what|why|how|which|where|when|who|is|are|does|do|did|can|could|would|will|should|may|might)\b/i;
// A sentence that ends in a single "?" but doesn't start with a genuine
// question word/auxiliary — and does mention an action verb somewhere — is a
// genuinely ambiguous speech act (an imperative or negated imperative
// dressed as a question, e.g. "Create hyperedge h3?" or "Do not run it; just
// show the plan?"). Fail closed rather than silently executing it. A
// doubled/repeated question mark ("??") is a distinct hesitation signal from
// a single "?" — the latter is how ordinary polite commands like "Could you
// remove X?" are phrased throughout the corpus and must stay executable, but
// "??" reads as the speaker themselves being unsure, so it is treated as
// ambiguous regardless of the opening words.
const DOUBLED_QUESTION_MARK_RE = /\?\?+\s*$/;

export function analyzeRequestSemantics(text = "") {
  const raw = String(text ?? "").trim();
  if (!raw) return emptySemantics();

  const instructional = INSTRUCTIONAL_PATTERNS.some(pattern => pattern.test(raw));
  const groundedWorkflowGuidance = /^\s*how\s+should\s+i\s+proceed\b[\s\S]{0,100}\b(?:parser|mapping|grouping)\s+workflow\b/i.test(raw);
  const deferralOrPermission = DEFERRAL_OR_PERMISSION_PATTERNS.some(pattern => pattern.test(raw));
  const rawExplicitReadOnly = EXPLICIT_READ_ONLY_PATTERNS.some(pattern => pattern.test(raw)) || deferralOrPermission || EXPLANATORY_ANYWHERE_RE.test(raw) || COMPARE_RE.test(raw);
  const readOnlyCatalogRequest = /^\s*(?:please\s+)?(?:show|list|find)\b[\s\S]{0,60}\bread[-\s]?only\b[\s\S]{0,40}\b(?:questions?|commands?|examples?)\b/i.test(raw);
  const reported = REPORTED_OR_EXAMPLE_PATTERNS.some(pattern => pattern.test(raw));
  const hypothetical = HYPOTHETICAL_PATTERNS.some(pattern => pattern.test(raw));
  const quoted = QUOTED_ACTION_RE.test(raw) || (ANY_QUOTED_SPAN_RE.test(raw) && QUOTE_EXPLAIN_VERB_RE.test(raw));
  const negatedImperativeOpener = /^\s*(?:please\s+)?(?:do\s+not|don['’]?t|never)\b/i.test(raw);
  const bareImperativeQuestion = (/\?\s*$/.test(raw) && (!QUESTION_START_RE.test(raw) || negatedImperativeOpener) && ACTION_VERB_RE.test(raw))
    || (DOUBLED_QUESTION_MARK_RE.test(raw) && ACTION_VERB_RE.test(raw));
  const directActionPreamble = "(?:for\\s+(?:the\\s+)?current\\s+(?:task|dataset|graph),?\\s*|go\\s+ahead\\s+and\\s+|i\\s+want\\s+you\\s+to\\s+|please\\s+|now,?\\s*|this\\s+time,?\\s*)?";
  const directPositiveWorkflowPreparation = new RegExp(`^\\s*${directActionPreamble}(?:generate|create|build)\\b[\\s\\S]{0,120}\\b(?:transformation\\s+plan|plan|parser)\\b[\\s\\S]{0,100}\\b(?:do\\s+not|don['’]?t)\\s+(?:run|execute|apply)\\b`, "i").test(raw);
  const directShowPlanPreparation = /^\s*(?:please\s+)?(?:do\s+not|don['’]?t)\s+run\s+(?:it|the\s+parser)?\s*[;,.—-]+\s*(?:just\s+)?show\b[\s\S]{0,80}\b(?:transformation\s+plan|plan)\b/i.test(raw);
  const directReadOnlyOperation = /^\s*(?:please\s+)?(?:show|list|view|inspect|report|tell(?:\s+me)?)\b[\s\S]{0,80}\b(?:status|summary|stats|commands?|help|preview)\b/i.test(raw)
    && !instructional
    && !reported
    && !hypothetical
    && !quoted
    && !deferralOrPermission
    && !bareImperativeQuestion;
  const safeWorkflowPreparation = (directPositiveWorkflowPreparation || directShowPlanPreparation)
    && !instructional
    && !reported
    && !hypothetical
    && !quoted
    && !bareImperativeQuestion
    && !/\b(?:explain|describe|instructions?|steps?|syntax|how\s+to|what\s+to\s+type)\b/i.test(raw);
  const explicitReadOnly = rawExplicitReadOnly && !safeWorkflowPreparation && !readOnlyCatalogRequest;
  const negatedAction = NEGATED_ACTION_RE.test(raw)
    || (/^\s*(?:please\s+)?(?:do\s+not|don['’]?t|never)\b/i.test(raw)
      && !/^\s*(?:please\s+)?(?:never\s*mind|nevermind)\b/i.test(raw));
  const negatedCancellationCommand = /^\s*(?:please\s+)?(?:(?:do\s+not|don['’]?t|never)\s+(?:set|use|remove|delete|add|clear|rename|run|execute|apply|generate|open|switch|export|download)\b|(?:do\s+not|don['’]?t)\s+continue\b)/i.test(raw);
  const explanatory = EXPLANATORY_REQUEST_RE.test(raw) || EXPLANATORY_ANYWHERE_RE.test(raw);
  const correction = LEADING_CORRECTION_RE.test(raw);
  const actionMentioned = ACTION_VERB_RE.test(raw);

  // Explanatory verbs alone are read-only when they explain an action or command.
  // "Explain file roles with local model" remains an explicit catalog command
  // because it contains neither an instructional object nor an embedded action
  // proposition. This preserves the existing direct-command contrast.
  const explanatoryAction = explanatory && (
    instructional
    || explicitReadOnly
    || /\b(?:command|action|request|process|steps?|procedure|syntax|how\s+to|what\s+happens?|meaning|operation|works?)\b/i.test(raw)
    || /\b(?:without|instead\s+of)\b/i.test(raw)
  );

  const readOnlyScope = instructional
    || explicitReadOnly
    || reported
    || hypothetical
    || negatedAction
    || explanatoryAction
    || bareImperativeQuestion
    || (quoted && (reported || /\bnot\s+(?:a\s+)?request\b/i.test(raw)));

  let requestedResponse = "execute";
  if (instructional) requestedResponse = "instructions";
  else if (explicitReadOnly || explanatoryAction) requestedResponse = "explain";
  else if (hypothetical) requestedResponse = "hypothetical_explanation";
  else if (reported || quoted) requestedResponse = "reported_explanation";
  else if (negatedAction) requestedResponse = "no_action";
  else if (bareImperativeQuestion) requestedResponse = "clarify";
  else if (QUESTION_START_RE.test(raw) || /\?$/.test(raw)) requestedResponse = "answer";

  return {
    raw,
    actionMentioned,
    instructional,
    groundedWorkflowGuidance,
    explicitReadOnly,
    reported,
    hypothetical,
    quoted,
    negatedAction,
    negatedCancellationCommand,
    explanatoryAction,
    bareImperativeQuestion,
    safeWorkflowPreparation,
    directReadOnlyOperation,
    correction,
    readOnlyScope,
    requestedResponse,
    directPendingCancellation: isDirectPendingCancellation(raw),
    directPendingConfirmation: isDirectPendingConfirmation(raw),
    directRuntimeStop: isDirectRuntimeStop(raw),
    reasons: [
      instructional && "instructional response requested",
      explicitReadOnly && "explicit non-execution scope",
      reported && "reported/example scope",
      hypothetical && "hypothetical scope",
      quoted && "quoted action text",
      negatedAction && "negated action",
      explanatoryAction && "explanatory action request",
      bareImperativeQuestion && "bare imperative posed as a question",
    ].filter(Boolean),
  };
}

export function isReadOnlyRequest(text = "") {
  return analyzeRequestSemantics(text).readOnlyScope;
}

export function isInstructionalRequest(text = "") {
  const semantics = analyzeRequestSemantics(text);
  return semantics.instructional || semantics.explicitReadOnly || semantics.explanatoryAction;
}

export function isDirectPendingCancellation(text = "") {
  const normalized = normalizeControl(text);
  if (!normalized) return false;
  if (PENDING_CANCEL_FORMS.includes(normalized)) return true;
  return /^(?:please\s+)?(?:cancel|discard)\s+(?:this|that|the|current|pending|staged)?\s*(?:action|confirmation|preview|request)?$/.test(normalized)
    || /^(?:please\s+)?(?:never\s*mind|nevermind|forget\s+that)$/.test(normalized);
}

export function isDirectPendingConfirmation(text = "") {
  const normalized = normalizeControl(text);
  if (!normalized) return false;
  if (PENDING_CONFIRM_FORMS.includes(normalized)) return true;
  return /^(?:please\s+)?(?:confirm|approve|proceed|continue)(?:\s+(?:this|that|the|current|pending|staged))?(?:\s+(?:action|confirmation|preview|request))?$/.test(normalized);
}

export function isDirectRuntimeStop(text = "") {
  const normalized = normalizeControl(text);
  if (!normalized) return false;
  if (RUNTIME_STOP_FORMS.includes(normalized)) return true;
  return /^(?:please\s+)?(?:stop|abort)(?:\s+(?:this|that|the|current|active))?(?:\s+(?:request|model|runtime|assistant|work|generation|task))?$/.test(normalized);
}

function normalizeControl(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[.!?]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function emptySemantics() {
  return {
    raw: "",
    actionMentioned: false,
    instructional: false,
    groundedWorkflowGuidance: false,
    explicitReadOnly: false,
    reported: false,
    hypothetical: false,
    quoted: false,
    negatedAction: false,
    negatedCancellationCommand: false,
    explanatoryAction: false,
    bareImperativeQuestion: false,
    safeWorkflowPreparation: false,
    directReadOnlyOperation: false,
    correction: false,
    readOnlyScope: false,
    requestedResponse: "unknown",
    directPendingCancellation: false,
    directPendingConfirmation: false,
    directRuntimeStop: false,
    reasons: [],
  };
}
