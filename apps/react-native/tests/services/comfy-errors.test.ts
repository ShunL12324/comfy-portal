import { promptRejectionMessage, uploadFailureMessage } from '@/services/comfy-errors';

const REJECTED = JSON.stringify({
  error: { type: 'prompt_outputs_failed_validation', message: 'Prompt outputs failed validation', details: '' },
  node_errors: {
    '4': {
      class_type: 'CheckpointLoaderSimple',
      errors: [
        {
          type: 'value_not_in_list',
          message: 'Value not in list',
          details: "ckpt_name: 'missing.safetensors' not in ['a.safetensors', 'b.safetensors', 'c.safetensors']",
        },
      ],
    },
    '9': { class_type: 'SaveImage', errors: [{ message: 'Required input is missing', details: 'images' }] },
  },
});

test('a rejected prompt names the first failing node without the list of valid values', () => {
  const message = promptRejectionMessage(REJECTED);
  expect(message).toBe(
    "Prompt outputs failed validation. CheckpointLoaderSimple: Value not in list (ckpt_name: 'missing.safetensors' is not available on the server), and 1 more node.",
  );
  expect(message).not.toContain('{');
  expect(message).not.toContain('b.safetensors');
});

test('a rejection without node errors uses the summary and its details', () => {
  expect(promptRejectionMessage('{"error":{"message":"Prompt has no outputs","details":""},"node_errors":{}}')).toBe(
    'Prompt has no outputs.',
  );
  expect(
    promptRejectionMessage(
      '{"error":{"message":"Invalid prompt","details":"Cannot execute because node X does not exist."}}',
    ),
  ).toBe('Invalid prompt: Cannot execute because node X does not exist.');
});

const refusal = (message: string, details: string, summary = 'Sample rejected') =>
  JSON.stringify({
    error: { message: summary },
    node_errors: { '5': { class_type: 'KSampler', errors: [{ message, details }] } },
  });

test('the illustrated sampler rejection keeps the cause once and still names the affected node', () => {
  expect(promptRejectionMessage(refusal('Check sampler settings', 'Sample rejected'))).toBe(
    'Sample rejected. KSampler: Check sampler settings.',
  );
  expect(
    promptRejectionMessage(refusal('Check sampler settings.', ' check   SAMPLER settings! ', 'Sample rejected.')),
  ).toBe('Sample rejected. KSampler: Check sampler settings.');
  expect(promptRejectionMessage(refusal('Sample rejected', 'Steps must be positive.'))).toBe(
    'KSampler: Sample rejected (Steps must be positive).',
  );
});

test('distinct details stay visible even if they share a prefix, and global errors do not echo themselves', () => {
  expect(promptRejectionMessage(refusal('Check sampler settings', 'Sample rejected because steps = 0'))).toBe(
    'Sample rejected. KSampler: Check sampler settings (Sample rejected because steps = 0).',
  );
  expect(promptRejectionMessage(JSON.stringify({ error: { message: 'No outputs.', details: ' No  outputs ' } }))).toBe(
    'No outputs.',
  );
});

test('a distinct server detail is retained alongside a node error, and repeated details appear just once', () => {
  const payload = JSON.parse(refusal('Check sampler settings', 'Steps must be positive'));
  payload.error.details = 'Review #5';
  expect(promptRejectionMessage(JSON.stringify(payload))).toBe(
    'Sample rejected. KSampler: Check sampler settings (Steps must be positive · Review #5).',
  );
  payload.error.details = 'Steps must be positive.';
  expect(promptRejectionMessage(JSON.stringify(payload))).toBe(
    'Sample rejected. KSampler: Check sampler settings (Steps must be positive).',
  );
  payload.error.details = 'Authorization: Basic demo';
  expect(promptRejectionMessage(JSON.stringify(payload))).not.toContain('demo');
});

test('removed duplicates do not hide other affected nodes or valid details', () => {
  const payload = JSON.parse(refusal('Check sampler settings', 'Sample rejected'));
  payload.node_errors[8] = { class_type: 'KSampler', errors: [{ message: 'Size mismatch' }] };
  payload.node_errors[9] = { class_type: 'SaveImage', errors: [{ message: 'Missing path' }] };
  expect(promptRejectionMessage(JSON.stringify(payload))).toBe(
    'Sample rejected. KSampler: Check sampler settings, and 2 more nodes.',
  );
  payload.node_errors[5].errors.push({ message: 'Steps missing' });
  expect(promptRejectionMessage(JSON.stringify(payload))).toContain('1 more error on this node and 2 more nodes.');
});

test('URLs and credentials are removed before any message or detail is shortened', () => {
  const message = promptRejectionMessage(
    refusal(
      'Authorization: Bearer sample-secret-2',
      'input https://private.example/view?token=sample-secret-1',
      'Verify ?token=sample-secret-3',
    ),
  );
  expect(message).not.toMatch(/private\.example|sample-secret/);
  expect(message).toContain('KSampler');
  expect(message).toContain('input');
});

test('a non-JSON rejection never shows the page', () => {
  expect(promptRejectionMessage('<html><body>502 Bad Gateway</body></html>')).toBe('The server rejected the workflow.');
});

test('an upload refusal keeps short plain text and drops pages', () => {
  expect(uploadFailureMessage(400, 'Bad request: invalid image')).toBe(
    'The server could not take the image (HTTP 400): Bad request: invalid image',
  );
  expect(uploadFailureMessage(502, '<html>Bad Gateway</html>')).toBe('The server could not take the image (HTTP 502).');
  expect(uploadFailureMessage(413, '<html>Request Entity Too Large</html>')).toBe(
    'The image is too large for the server or its proxy to accept.',
  );
  expect(uploadFailureMessage(undefined)).toBe('The server did not answer the upload.');
});
