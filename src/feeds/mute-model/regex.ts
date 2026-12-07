import { MAX_PATTERN_LEN } from './constants';

export function escapeRegex(text: unknown): string {
  return String(text || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Static ReDoS safety validator. A pattern runs on the page's own thread, on every post and comment, and cannot be
// interrupted, so it must be unable to backtrack for long: no backreferences or lookarounds, no repeated group that
// itself repeats or branches, one open-ended repeat (plus runs of spaces between words), and a bounded number of ways
// to match the rest. Anything else is refused with the reason.
const MAX_CHOICES = 1000,
  MAX_CHOICES_WITH_REPEAT = 64;
export function validateSafeRegex(rawPattern: unknown): RTMuteRegexCheck {
  if (typeof rawPattern !== 'string') return { ok: false, error: 'Regex pattern must be text.' };
  let source = rawPattern.trim();
  if (!source) return { ok: false, error: 'Pattern cannot be empty.' };
  if (source.length > MAX_PATTERN_LEN) {
    return { ok: false, error: `Regex pattern must be ${MAX_PATTERN_LEN} characters or fewer.` };
  }
  // Strip optional /.../flags wrapper if user pasted regex literal syntax
  let inlineCaseInsensitive: boolean | null = null;
  const literal = /^\/([\s\S]+)\/([a-z]*)$/.exec(source);
  if (literal) {
    source = literal[1];
    if (/[^gimsuy]/.test(literal[2])) return { ok: false, error: 'Unsupported regex flags.' };
    if (literal[2].includes('i')) inlineCaseInsensitive = true;
  }
  if (!source) return { ok: false, error: 'Pattern cannot be empty.' };

  const fail = (error: string): RTMuteRegexCheck => ({ ok: false, error });
  interface Frame {
    group: boolean;
    quantified: boolean;
    alternatives: number;
  }
  const root: Frame = { group: false, quantified: false, alternatives: 1 };
  const stack: Frame[] = [root];
  const top = () => stack[stack.length - 1];
  let atom: { text: string; frame?: Frame } | null = null; // what a quantifier would apply to: {text, frame?}
  let choices = 1,
    openRepeats = 0,
    spaceRun = false,
    i = 0;

  while (i < source.length) {
    const ch = source[i];
    const startsAtom = !'|)*+?{'.includes(ch) || (ch === '{' && !/^\{\d+(?:,\d*)?\}/.test(source.slice(i)));
    let text = '';
    if (ch === '\\') {
      const next = source[i + 1];
      if (next === undefined) return fail('Regex ends with an unfinished escape.');
      if (/[1-9]/.test(next) || (next === 'k' && source[i + 2] === '<'))
        return fail('Backreferences are not allowed in mute regexes.');
      text = ch + next;
    } else if (ch === '[') {
      let j = i + 1;
      if (source[j] === '^') j++;
      while (j < source.length && source[j] !== ']') j += source[j] === '\\' ? 2 : 1;
      if (j >= source.length) return fail('Unclosed group or character class in regex.');
      text = source.slice(i, j + 1);
    } else if (startsAtom) text = ch;

    if (ch === '(') {
      const head = /^\((?:\?(?::|<[A-Za-z_]\w*>|<=|<!|=|!|))?/.exec(source.slice(i))![0];
      if (/^\(\?(?:<=|<!|=|!)$/.test(head))
        return fail('Lookahead and lookbehind assertions are not allowed in mute regexes.');
      if (head === '(?') return fail('Unsupported group in regex.');
      stack.push({ group: true, quantified: false, alternatives: 1 });
      atom = null;
      spaceRun = false;
      i += head.length;
      continue;
    }
    if (ch === ')') {
      if (stack.length === 1) return fail('Unbalanced parentheses in regex.');
      const frame = stack.pop()!;
      choices *= frame.alternatives;
      if (frame.quantified) top().quantified = true;
      atom = { text: ')', frame };
      spaceRun = false;
      i++;
      continue;
    }
    if (ch === '|') {
      top().alternatives++;
      atom = null;
      spaceRun = false;
      i++;
      continue;
    }
    if (text) {
      // Two runs of spaces next to each other can share one stretch of text in many ways.
      if (
        spaceRun &&
        (/^\\[sWD]$/.test(text) || text === '.' || /^\[(?:\^|.*(?: |\\[sWD]))/.test(text) || text === ' ')
      )
        openRepeats += 2;
      atom = { text };
      spaceRun = false;
      i += text.length;
      continue;
    }

    // A quantifier.
    const raw = ch === '{' ? /^\{(\d+)(?:,(\d*))?\}/.exec(source.slice(i)) : null;
    const min = raw ? Number(raw[1]) : ch === '+' ? 1 : 0;
    const max = raw
      ? raw[2] === undefined
        ? min
        : raw[2] === ''
          ? Infinity
          : Number(raw[2])
      : ch === '?'
        ? 1
        : Infinity;
    if (!atom) return fail('Nothing to repeat in regex.');
    if (min > 100 || (Number.isFinite(max) && max > 100))
      return fail('Quantifier repetition bounds cannot exceed 100.');
    i += raw ? raw[0].length : 1;
    if (source[i] === '?') i++;
    const repeats = max > 1;
    if (atom.frame && repeats) {
      if (atom.frame.quantified)
        return fail('Nested quantifiers are blocked to prevent slow matching (ReDoS).');
      if (atom.frame.alternatives > 1)
        return fail('Repeated alternation groups are blocked to prevent slow matching (ReDoS).');
    }
    top().quantified = true;
    if (max === Infinity) {
      if (atom.text === '\\s' || atom.text === ' ') spaceRun = true;
      else openRepeats++;
    } else choices *= max - min + 1;
    atom = null;
  }
  if (stack.length > 1) return fail('Unclosed group or character class in regex.');
  if (openRepeats > 1)
    return fail('More than one unbounded wildcard (like .* or \\w+) is blocked to prevent slow matching.');
  if (choices > (openRepeats ? MAX_CHOICES_WITH_REPEAT : MAX_CHOICES))
    return fail('This regex has too many optional or alternative parts to match quickly.');

  try {
    new RegExp(source, 'i');
  } catch (err) {
    return { ok: false, error: (err as Error | undefined)?.message || 'Invalid regular expression.' };
  }
  return { ok: true, source, inlineCaseInsensitive };
}

// Word-boundary regex that still works cleanly when a keyword starts/ends with punctuation (e.g. "C++", "$NVDA").
export function buildWordRegex(pattern: string, caseSensitive: boolean): RegExp {
  const escaped = escapeRegex(pattern);
  const startsWord = /^[A-Za-z0-9_]/.test(pattern);
  const endsWord = /[A-Za-z0-9_]$/.test(pattern);
  const left = startsWord ? '(?:^|[^A-Za-z0-9_])' : '(?:^|\\s|[^A-Za-z0-9_])';
  const right = endsWord ? '(?=$|[^A-Za-z0-9_])' : '(?=$|\\s|[^A-Za-z0-9_])';
  return new RegExp(left + escaped + right, caseSensitive ? '' : 'i');
}
