/** Closed-set input features for the pre-n8n internal contract. Raw text/callback never leave the gateway. */

export const KNOWN_COMMANDS = Object.freeze(['start', 'help', 'payment', 'pay', 'status']);
export const CALLBACK_CATEGORIES = Object.freeze(['pay', 'approve', 'order']);
export const TEXT_CATEGORIES = Object.freeze(['payment', 'order', 'support']);

const KNOWN_COMMAND_SET = new Set(KNOWN_COMMANDS);
const CALLBACK_SET = new Set(CALLBACK_CATEGORIES);
const TEXT_SET = new Set(TEXT_CATEGORIES);

export function emptyFeatures() {
  return {
    command: null,
    unknown_command: false,
    callback_category: null,
    unknown_callback: false,
    text_category: null,
    free_text: false,
  };
}

/**
 * Derive routing features from optional text / callback_data.
 * Mirrors WF-04 priority for command → callback → deterministic text → free text.
 */
export function classifyInput({ text, callback_data } = {}) {
  const features = emptyFeatures();
  const rawText = typeof text === 'string' ? text : '';
  const normalized = rawText.trim().toLowerCase();
  const callback = typeof callback_data === 'string' ? callback_data : '';
  const command = normalized.match(/^\/([a-z_]+)(?:@[a-z0-9_]+)?(?:\s|$)/)?.[1];

  if (command) {
    if (KNOWN_COMMAND_SET.has(command)) features.command = command;
    else features.unknown_command = true;
    return features;
  }

  if (callback) {
    if (callback.startsWith('pay:')) features.callback_category = 'pay';
    else if (callback.startsWith('approve:')) features.callback_category = 'approve';
    else if (callback.startsWith('order:')) features.callback_category = 'order';
    else features.unknown_callback = true;
    return features;
  }

  if (normalized) {
    if (/оплат|payment|счет|счёт/.test(normalized)) features.text_category = 'payment';
    else if (/заказ|заявк|order/.test(normalized)) features.text_category = 'order';
    else if (/ошиб|не работает|проблем|support|помощ/.test(normalized)) features.text_category = 'support';
    else features.free_text = true;
  }

  return features;
}

export function deriveEventType(features, hint) {
  if (hint === 'callback_query' || features?.callback_category || features?.unknown_callback) {
    return 'callback_query';
  }
  if (
    hint === 'message' ||
    features?.command ||
    features?.unknown_command ||
    features?.text_category ||
    features?.free_text
  ) {
    return 'message';
  }
  return 'webhook';
}

/** Allowlist + type-coerce features from an untrusted object. */
export function sanitizeFeatures(value) {
  const src = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const features = emptyFeatures();
  if (KNOWN_COMMAND_SET.has(src.command)) features.command = src.command;
  features.unknown_command = Boolean(src.unknown_command);
  if (CALLBACK_SET.has(src.callback_category)) features.callback_category = src.callback_category;
  features.unknown_callback = Boolean(src.unknown_callback);
  if (TEXT_SET.has(src.text_category)) features.text_category = src.text_category;
  features.free_text = Boolean(src.free_text);
  // Mutual exclusivity: prefer command, then callback, then text signals.
  if (features.command || features.unknown_command) {
    features.callback_category = null;
    features.unknown_callback = false;
    features.text_category = null;
    features.free_text = false;
  } else if (features.callback_category || features.unknown_callback) {
    features.text_category = null;
    features.free_text = false;
  } else if (features.text_category) {
    features.free_text = false;
  }
  return features;
}

/** Explicit field list for the signed gateway → n8n contract. */
export function buildInternalContract({
  event_id,
  external_event_id,
  channel,
  project_id,
  bot_id,
  source_id,
  user_id,
  dialogue_id,
  event_type,
  features,
  ingress,
}) {
  return {
    event_id,
    external_event_id: String(external_event_id),
    channel,
    project_id,
    bot_id,
    source_id,
    user_id: String(user_id),
    dialogue_id: String(dialogue_id),
    event_type,
    features: sanitizeFeatures(features),
    ingress: {
      authenticated_source: true,
      end_user_authenticated: false,
      note:
        ingress?.note ??
        'Service/webhook credential verifies the trusted sender endpoint, not end-user identity.',
    },
  };
}
