import { scrubText } from '@/utils/sentry-scrub';

/**
 * Plain wording for ComfyUI's error responses. The raw bodies are JSON (a
 * rejected prompt lists every node's errors, with the full list of valid
 * values) or a proxy's HTML page; neither belongs in a toast.
 */

const DETAIL_LIMIT = 120;

function clip(text: string, limit: number) {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > limit ? flat.slice(0, limit - 1).trimEnd() + '…' : flat;
}

// Compare whole fields before clipping, never substrings: a repeated
// sentence may also be the start of a longer, actionable explanation.
function sameReason(a: string, b: string) {
  const key = (value: string) =>
    value
      .replace(/[.!?。！？]+$/u, '')
      .trimEnd()
      .toLowerCase();
  return key(a) === key(b);
}

function sentence(value: string) {
  return /[.!?。！？…]$/u.test(value) ? value : value + '.';
}

/**
 * `POST /prompt` rejected the workflow. ComfyUI answers
 * `{ error: { message, details }, node_errors: { [id]: { class_type, errors: [{ message, details }] } } }`;
 * this names the first failing node and its first error. A `value_not_in_list`
 * detail carries every valid value, so details are cut short.
 */
export function promptRejectionMessage(body: string, privateValues: readonly string[] = []): string {
  let json: any;
  try {
    json = JSON.parse(body);
  } catch {
    return 'The server rejected the workflow.';
  }
  // A validation detail can include an authenticated input URL. Scrub it
  // before clipping so a truncated credential cannot escape as a prefix.
  const str = (value: unknown) => {
    if (typeof value !== 'string') return;
    const text = value
      .replace(/\b(?:https?|wss?):\/\/[^\s"'<>]+/gi, '[redacted]')
      .replace(/\b(authorization\s*:\s*(?:Bearer|Basic|Token))\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [redacted]');
    return (
      scrubText(text, privateValues)
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/[.。]+$/u, '') || undefined
    );
  };
  const summary = str(json?.error?.message) ?? str(json?.error) ?? 'The server rejected the workflow';
  const summaryDetail = str(json?.error?.details);
  const nodes = json?.node_errors && typeof json.node_errors === 'object' ? Object.values<any>(json.node_errors) : [];
  const failing = nodes.find((node) => Array.isArray(node?.errors) && node.errors.length);
  if (!failing) {
    return sentence(
      summaryDetail && !sameReason(summary, summaryDetail)
        ? `${summary}: ${clip(summaryDetail, DETAIL_LIMIT)}`
        : summary,
    );
  }
  const first = failing.errors[0];
  const node = str(failing.class_type) ?? 'A node';
  const problem = str(first?.message) ?? 'invalid input';
  // "ckpt_name: 'x.safetensors' not in ['a', 'b', …]": the value matters, the list doesn't.
  const details = str(first?.details)?.replace(/\s+not in \[.*$/s, ' is not available on the server');
  const more = nodes.filter((entry) => Array.isArray(entry?.errors) && entry.errors.length).length - 1;
  const extra = failing.errors.length - 1;
  const prefix = sameReason(summary, problem) ? '' : sentence(summary) + ' ';
  const reasons = [summary, problem];
  const notes: string[] = [];
  for (const reason of [details, summaryDetail]) {
    if (!reason || reasons.some((seen) => sameReason(seen, reason))) continue;
    reasons.push(reason);
    notes.push(clip(reason, DETAIL_LIMIT));
  }
  const detail = notes.length ? ` (${notes.join(' · ')})` : '';
  const message = `${prefix}${node}: ${problem}${detail}`;
  const others = more ? `${more} more node${more === 1 ? '' : 's'}` : '';
  if (!extra) return sentence(others ? `${message}, and ${others}` : message);
  const errors = `${extra} more error${extra === 1 ? '' : 's'} on this node`;
  return `${sentence(message)} ${errors}${others ? ' and ' + others : ''}.`;
}

/**
 * An upload the server refused, by status. ComfyUI's own refusals are short
 * plain text ("Bad request: invalid image") and are kept; JSON and HTML pages
 * (a proxy's 413 or 502) are left out.
 */
export function uploadFailureMessage(status: number | undefined, body?: string): string {
  if (status === 413) return 'The image is too large for the server or its proxy to accept.';
  if (status === 401 || status === 403) return 'The server refused the upload. Check the server token.';
  if (status === undefined) return 'The server did not answer the upload.';
  const text = body?.trim();
  const plain = text && text.length <= DETAIL_LIMIT && !/[<{[]/.test(text) ? `: ${text}` : '.';
  return `The server could not take the image (HTTP ${status})${plain}`;
}
