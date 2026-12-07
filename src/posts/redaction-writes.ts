// Redaction write requests and answers (docs/specs/redaction-spec.md, plan S10-S11). The page-world bridge owns the
// session (modhash, csrf_token cookie) and the fetch; this module only builds requests and reads Reddit's answers.
//
// Shreddit shapes, read from Reddit's own bundles and our test post's edit form on 2026-12-07:
// - DeletePost {input:{postId}}, DeleteComment {input:{commentId}}, UpdateComment {input:{commentId, content:{markdown}}}
//   on POST /svc/shreddit/graphql, answered by data.<operation>.{ok, errors[, fieldErrors]}.
// - Post edits: <edit-post-form> (a faceplate-form, URL-encoded) posts `content` and `mode` to
//   /svc/shreddit/edit-post/<t3_id>; the page adds `csrf_token`. The answer holds div[data-edit-post-result].

export type RedactStep = 'overwrite' | 'delete';
export type RedactResult = {
  written: boolean;
  rateLimited?: boolean;
  retryAfterMs?: number;
  reason?: string;
};
export type LegacyRedactRequest = { path: string; body: URLSearchParams };
export type NativeRedactRequest =
  | {
      kind: 'graphql';
      operation: 'DeletePost' | 'DeleteComment' | 'UpdateComment';
      key: 'deletePost' | 'deleteComment' | 'updateComment';
      variables: { input: Record<string, unknown> };
    }
  | { kind: 'edit-post'; path: string; fields: Record<'content' | 'mode', string> };

const FULLNAME = /^t[13]_[a-z0-9]{1,32}$/;
const MAX_TEXT = 1000;
const UNEXPECTED: RedactResult = { written: false, reason: 'Reddit returned an unexpected answer.' };

export const redactAccept = 'text/vnd.reddit.partial+html, application/json';

// 403/404/410 from a legacy endpoint mean it is gone for this page; the bridge then latches Shreddit writes.
export const redactGone = (status: number) => status === 403 || status === 404 || status === 410;

export function redactLimited(retryAfter: string | null | undefined): RedactResult {
  const seconds = Number(retryAfter);
  return {
    written: false,
    rateLimited: true,
    retryAfterMs: Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 60000,
    reason: 'Reddit is limiting requests.'
  };
}

export const redactRefused = (step: RedactStep, detail: string) =>
  'Reddit refused the ' + (step === 'overwrite' ? 'edit' : 'delete') + detail;

const refusedWith = (step: RedactStep, message: unknown): RedactResult => ({
  written: false,
  reason: redactRefused(step, ': ' + String(message || 'unknown error').slice(0, 200) + '.')
});

const httpRefused = (step: RedactStep, status: number): RedactResult => ({
  written: false,
  reason: redactRefused(step, ' (HTTP ' + status + ').')
});

// Request validation shared by both transports. Throws on anything the bridge must refuse before writing.
export function checkRedactInput(fullname: unknown, step: unknown, text: unknown) {
  if ((step !== 'overwrite' && step !== 'delete') || typeof fullname !== 'string' || !FULLNAME.test(fullname))
    throw Error('Invalid redaction request.');
  if (step === 'overwrite' && (typeof text !== 'string' || !text.trim() || text.length > MAX_TEXT))
    throw Error('Invalid replacement text.');
  return { fullname, step: step as RedactStep, text: step === 'overwrite' ? (text as string) : '' };
}

export function legacyRedactRequest(fullname: string, step: RedactStep, text: string): LegacyRedactRequest {
  return step === 'overwrite'
    ? {
        path: '/api/editusertext',
        body: new URLSearchParams({ thing_id: fullname, text, api_type: 'json' })
      }
    : { path: '/api/del', body: new URLSearchParams({ id: fullname }) };
}

// The legacy answer: 'gone' asks the bridge to switch to Shreddit for this item and every later one.
export function readLegacyRedactAnswer(
  step: RedactStep,
  status: number,
  text: string,
  retryAfter?: string | null
): RedactResult | 'gone' {
  if (status === 429) return redactLimited(retryAfter);
  if (redactGone(status)) return 'gone';
  if (status < 200 || status > 299) return httpRefused(step, status);
  let data: { json?: { errors?: unknown } } | null;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    return UNEXPECTED;
  }
  if (data == null || typeof data !== 'object') return UNEXPECTED;
  const errors = data.json?.errors;
  if (Array.isArray(errors) && errors.length) {
    const first = Array.isArray(errors[0]) ? errors[0] : [];
    return refusedWith(step, first[1] || first[0]);
  }
  return { written: true };
}

export function nativeRedactRequest(fullname: string, step: RedactStep, text: string): NativeRedactRequest {
  const comment = fullname.startsWith('t1_');
  if (step === 'delete')
    return comment
      ? {
          kind: 'graphql',
          operation: 'DeleteComment',
          key: 'deleteComment',
          variables: { input: { commentId: fullname } }
        }
      : {
          kind: 'graphql',
          operation: 'DeletePost',
          key: 'deletePost',
          variables: { input: { postId: fullname } }
        };
  if (comment)
    return {
      kind: 'graphql',
      operation: 'UpdateComment',
      key: 'updateComment',
      variables: { input: { commentId: fullname, content: { markdown: text } } }
    };
  return {
    kind: 'edit-post',
    path: '/svc/shreddit/edit-post/' + fullname,
    fields: { content: text, mode: 'markdown' }
  };
}

type GraphqlMessage = { message?: unknown };
type GraphqlAnswer = {
  data?: Record<string, { ok?: unknown; errors?: GraphqlMessage[]; fieldErrors?: GraphqlMessage[] } | null>;
  errors?: GraphqlMessage[];
};

// `doc` is the parsed edit-post answer (the bridge's inert parser); GraphQL answers are read from `text`.
export function readNativeRedactAnswer(
  request: NativeRedactRequest,
  step: RedactStep,
  status: number,
  text: string,
  { retryAfter, doc }: { retryAfter?: string | null; doc?: ParentNode | null } = {}
): RedactResult {
  if (status === 429) return redactLimited(retryAfter);
  if (status < 200 || status > 299) return httpRefused(step, status);
  if (request.kind === 'edit-post') {
    const result = doc?.querySelector('div[data-edit-post-result]');
    const verdict = result?.getAttribute('data-edit-post-result');
    if (verdict === 'success') return { written: true };
    if (verdict === 'error') return refusedWith(step, result!.textContent?.replace(/\s+/g, ' ').trim());
    return UNEXPECTED;
  }
  let data: GraphqlAnswer;
  try {
    data = JSON.parse(text);
  } catch {
    return UNEXPECTED;
  }
  if (data == null || typeof data !== 'object') return UNEXPECTED;
  const result = data.data?.[request.key];
  if (result?.ok === true) return { written: true };
  const error = data.errors?.[0] || result?.fieldErrors?.[0] || result?.errors?.[0];
  return refusedWith(step, error?.message);
}
