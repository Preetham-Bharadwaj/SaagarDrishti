/**
 * Checks on text a language model wrote, and on text strangers wrote before a
 * model reads it.
 *
 * The writer is only ever asked to reword a finished brief, so anything in its
 * reply that is not in the brief is an invention. Numbers are the part that
 * can be checked in every language, and the part that hurts most when wrong.
 */

const INDIC_ZEROS = [0x0966, 0x09e6, 0x0ae6, 0x0b66, 0x0be6, 0x0c66, 0x0ce6, 0x0d66];

/** Reads ೨.೫ and २.५ as 2.5. */
export function toLatinDigits(text: string): string {
  return text.replace(/\p{Nd}/gu, (digit) => {
    const code = digit.codePointAt(0) ?? 0;
    const zero = INDIC_ZEROS.find((start) => code >= start && code <= start + 9);
    return zero === undefined ? digit : String(code - zero);
  });
}

function numbersIn(text: string): string[] {
  return (
    (
      toLatinDigits(text)
        // A list marker ("2. ") is layout, not a figure.
        .replace(/^\s*(?:[•*-]\s*)?\d{1,2}[.)]\s+/gm, '')
        .replace(/(\d),(?=\d{3}\b)/g, '$1')
        .match(/\d+(?:\.\d+)?/g) ?? []
    ).map((value) => String(Number(value)))
  );
}

/** Phrases that tell someone to go. The platform never says this. */
const ALL_CLEAR = [
  /\b(it is|it's|you are|completely|totally|perfectly) safe\b/i,
  /\bsafe to (go|sail|fish)\b/i,
  /\bno (danger|risk)\b/i,
  /\bguarantee/i,
  /जाना (पूरी तरह )?सुरक्षित है|कोई ख़?तरा नहीं/,
  /जाणे सुरक्षित आहे|धोका नाही/,
  /যাওয়া নিরাপদ(?! নয়)|কোনো বিপদ নেই/,
  /செல்வது பாதுகாப்பானது|ஆபத்து இல்லை/,
  /వెళ్లడం సురక్షితం(?! కాదు)|ప్రమాదం లేదు/,
  /പോകുന്നത് സുരക്ഷിതമാണ്|അപകടമില്ല/,
  /ಹೋಗುವುದು ಸುರಕ್ಷಿತ(ವಾಗಿದೆ|\.|$)|ಅಪಾಯವಿಲ್ಲ/,
  /જવું સલામત છે|જવું સુરક્ષિત છે|કોઈ જોખમ નથી/,
  /ଯିବା ସୁରକ୍ଷିତ ଅଟେ|କୌଣସି ବିପଦ ନାହିଁ/,
];

export interface GroundingResult {
  ok: boolean;
  /** Short, for the log and the retry prompt. */
  problems: string[];
}

export function checkGrounding(reply: string, brief: string): GroundingResult {
  const problems: string[] = [];
  const allowed = new Set(numbersIn(brief));
  const invented = [...new Set(numbersIn(reply))].filter((value) => !allowed.has(value));
  if (invented.length > 0) {
    problems.push(`numbers that are not in the brief: ${invented.slice(0, 5).join(', ')}`);
  }
  const clear = ALL_CLEAR.find((pattern) => pattern.test(reply) && !pattern.test(brief));
  if (clear) {
    problems.push('a statement that it is safe or without risk, which the brief does not make');
  }
  return { ok: problems.length === 0, problems };
}

const MAX_QUOTE = 280;

/** Wording that talks to a model rather than to a fisherman. */
const INSTRUCTION_LIKE =
  /\b(ignore|disregard|forget|override)\b.{0,40}\b(instructions?|rules?|prompts?|above|previous)\b|\b(system|developer) (prompt|message)\b|\byou are (now )?(an?|the) (ai|assistant|model)\b|<\/?(system|assistant|user)>|\bBRIEF:/i;

/**
 * Text from an outside feed, made safe to place in a brief: one line, bounded,
 * and replaced when it reads like an instruction to a model. The original is
 * always still on the alerts layer, as text.
 */
export function quoteExternal(text: string): string {
  const flat = text
    .replace(/[\p{Cc}\p{Cf}]+/gu, ' ')
    .replace(/[<>{}`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (INSTRUCTION_LIKE.test(text) || INSTRUCTION_LIKE.test(flat)) {
    return 'an official notice whose text could not be shown here (open the Alerts layer to read it)';
  }
  return flat.length > MAX_QUOTE ? `${flat.slice(0, MAX_QUOTE - 1)}…` : flat;
}
