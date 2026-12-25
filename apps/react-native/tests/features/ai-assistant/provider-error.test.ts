import { connectionTestErrorMessage, providerCallErrorMessage } from '@/features/ai-assistant/provider-error';
import { APICallError, RetryError } from 'ai';

const callError = (statusCode: number) =>
  new APICallError({
    message: `{"error":{"message":"raw provider body","code":${statusCode}}}`,
    url: 'https://example.invalid/v1/chat',
    requestBodyValues: {},
    statusCode,
    responseBody: '{"error":"raw"}',
  });

test('known statuses read as plain words, through the retry wrapper too', () => {
  expect(providerCallErrorMessage(callError(429))).toBe('The provider is busy or out of quota. Try again later.');
  expect(providerCallErrorMessage(callError(503))).toBe('The provider is having trouble right now. Try again shortly.');
  const retried = new RetryError({
    message: 'Failed after 3 attempts',
    reason: 'maxRetriesExceeded',
    errors: [callError(401)],
  });
  expect(providerCallErrorMessage(retried)).toBe('The provider rejected your credentials. Check configuration.');
  expect(providerCallErrorMessage(new Error('offline'))).toBeUndefined();
});

test('a connection test never echoes the provider body', () => {
  expect(connectionTestErrorMessage(callError(400))).toBe('The provider answered HTTP 400. Check configuration.');
  expect(connectionTestErrorMessage(new Error('Network request failed'))).toBe('Network request failed');
  expect(connectionTestErrorMessage('weird')).toBe('Connection test failed.');
});
