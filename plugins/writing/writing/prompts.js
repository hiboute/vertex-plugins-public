/**
 * writing: what each action asks the model, and how its answer is read back.
 *
 * Every action takes the person's text and gives back one rewritten text and a short note on
 * what changed. The model answers a JSON object {"text", "note"}; an answer that is not one is
 * taken as the text itself, so a small model that ignores the format still helps.
 */

/** The actions, as the keyboard names them. */
export const ACTIONS = ['fix', 'improve', 'rephrase', 'tone', 'fluent', 'translate', 'ask'];

/** The tones the keyboard offers; another word is refused. */
export const TONES = {
  formal: 'formal and professional',
  friendly: 'warm and friendly',
  confident: 'confident and direct',
  concise: 'shorter and to the point, keeping every fact',
  persuasive: 'persuasive',
  empathetic: 'kind and empathetic',
  casual: 'relaxed and casual',
  longer: 'more detailed, with a little more explanation, without inventing facts',
};

/** Thrown for a request the person can fix; `status` is the HTTP status. */
export class InputError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const SHARED = 'You help a person write. They typed the text below in another app and will paste your version back in place of theirs. '
  + 'Keep their meaning, their facts, names, numbers, links, emoji and line breaks. Never add a greeting, a signature or a comment that was not there. '
  + 'Answer with one JSON object and nothing else: {"text": "<the new version>", "note": "<one short sentence, in the language of the text, on what you changed>"}. '
  + 'When nothing needs changing, give the text back as it is and say so in the note.';

const ASK = {
  fix: 'Correct spelling, grammar, punctuation and capitals only. Change no word that is not wrong, and keep the language, tone and wording.',
  improve: 'Improve clarity and punctuation: fix every mistake, make unclear or clumsy sentences easy to read, keep the person\'s voice and the language of the text. Change as little as you can.',
  rephrase: 'Rewrite the text with different sentences that say the same thing more clearly and naturally. Keep the language and the tone.',
  fluent: 'Rewrite the text in fluent, natural English, as a native speaker would write it. If it is in another language, write it in English. Keep the tone.',
};

/**
 * Check a request and give what to send to the model.
 * @param {unknown} input - the body the keyboard sent: {action, text, tone?, language?, instruction?, provider?, model?}.
 * @param {{maxInputChars: number}} limits - how long a text may be.
 * @returns {{action: string, system: string, user: string, provider?: string, model?: string}}
 */
export function buildRequest(input, { maxInputChars }) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new InputError('Send a JSON object.');
  const action = input.action;
  if (!ACTIONS.includes(action)) throw new InputError(`Choose an action: ${ACTIONS.join(', ')}.`);
  const text = typeof input.text === 'string' ? input.text : '';
  const instruction = typeof input.instruction === 'string' ? input.instruction.trim() : '';
  if (action !== 'ask' && !text.trim()) throw new InputError('There is no text to work on. Type something first.');
  if (action === 'ask' && !instruction) throw new InputError('Say what you want written or changed.');
  if (text.length > maxInputChars) throw new InputError(`The text is too long: at most ${maxInputChars} characters at a time.`, 413);
  if (instruction.length > 2000) throw new InputError('The request is too long: at most 2000 characters.', 413);
  const provider = typeof input.provider === 'string' && input.provider ? input.provider : undefined;
  const model = typeof input.model === 'string' && input.model ? input.model : undefined;
  if (Boolean(provider) !== Boolean(model)) throw new InputError('Send provider and model together, or neither.');

  let task;
  switch (action) {
    case 'tone': {
      const tone = TONES[input.tone];
      if (!tone) throw new InputError(`Choose a tone: ${Object.keys(TONES).join(', ')}.`);
      task = `Rewrite the text so that it sounds ${tone}. Keep the language of the text.`;
      break;
    }
    case 'translate': {
      const language = typeof input.language === 'string' ? input.language.trim() : '';
      if (!language || language.length > 60) throw new InputError('Choose the language to translate into.');
      task = `Translate the text into ${language}, as a native speaker would write it. Keep the tone. Write the note in ${language} too.`;
      break;
    }
    case 'ask':
      task = text.trim()
        ? `Do what the person asks with the text: ${instruction}`
        : `Write what the person asks: ${instruction}. The note says in a few words what you wrote.`;
      break;
    default:
      task = ASK[action];
  }
  const user = text.trim() ? `${task}\n\nThe text:\n<<<\n${text}\n>>>` : task;
  return { action, system: SHARED, user, ...(provider ? { provider, model } : {}) };
}

/**
 * Read the model's answer.
 * @param {string} raw - the text blocks of the answer, joined.
 * @param {string} original - the person's text, kept when the answer is empty.
 * @returns {{text: string, note: string}}
 */
export function readAnswer(raw, original) {
  let s = String(raw ?? '').trim();
  // A reasoning model may leave its thinking in the text.
  s = s.replace(/^<think>[\s\S]*?<\/think>\s*/i, '');
  const fenced = /^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i.exec(s);
  if (fenced) s = fenced[1].trim();
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try {
      const v = JSON.parse(s.slice(start, end + 1));
      if (v && typeof v.text === 'string') return { text: v.text, note: typeof v.note === 'string' ? v.note.trim() : '' };
    } catch { /* not JSON: the whole answer is the text, below */ }
  }
  if (!s) throw new InputError('The model gave no answer. Try again.', 502);
  // Without JSON, drop quotes the model put around the text.
  const quoted = /^"([\s\S]*)"$/.exec(s);
  return { text: quoted ? quoted[1] : s, note: original === s ? 'Nothing to change.' : '' };
}
