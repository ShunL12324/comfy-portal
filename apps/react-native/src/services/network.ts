import { Server } from '@/features/server/types';
import { fetch } from 'expo/fetch';
import { resolveScheme } from './server-scheme';

/**
 * Helper function to make authenticated fetch requests.
 * Adds Authorization header if a token is provided.
 */
export async function fetchWithAuth(url: string, token: string | undefined, options?: RequestInit): Promise<Response> {
  const headers = new Headers(options?.headers);
  if (token) {
    headers.append('Authorization', `Bearer ${token}`);
  }
  return fetch(url, {
    ...options,
    headers,
  } as any) as Promise<any>;
}

/**
 * Builds a server URL. `Always`/`Never` fix the scheme; `Auto` uses the scheme
 * this address was found to speak (see `services/server-scheme`).
 */
export async function buildServerUrl(
  useSSL: Server['useSSL'],
  host: string,
  port: string | number,
  path: string,
): Promise<string> {
  const scheme = await resolveScheme(useSSL, host, port);
  return `${scheme}://${host}:${port}${path}`;
}

const MIN_PORT = 1;
const MAX_PORT = 65535;

/**
 * Validates a hostname or IP address.
 * Accepts IP addresses, domain names, and 'localhost'.
 *
 * @param {string} host - The hostname or IP address to validate
 * @returns {string} Error message if invalid, empty string if valid
 */
export function validateHost(host: string): string {
  if (host.length === 0) {
    return 'Host is required';
  }

  const ipRegex = /^(\d+\.){3}\d+$/;
  // Single labels are valid on a LAN. Every DNS label must start and end with a letter or digit.
  const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

  if (host.length > 253 || !host.split('.').every((part) => label.test(part))) {
    return 'Invalid host or IP address';
  }

  if (ipRegex.test(host)) {
    const parts = host.split('.');
    for (const part of parts) {
      const num = parseInt(part, 10);
      if (part.length > 3 || num < 0 || num > 255) {
        return 'Invalid IP address';
      }
    }
  }
  return '';
}

/**
 * Validates a port number.
 * Port must be between 1 and 65535.
 *
 * @param {string} port - The port number to validate
 * @returns {string} Error message if invalid, empty string if valid
 */
export function validatePort(port: string): string {
  if (port.length === 0) {
    return 'Port is required';
  }
  const portNum = Number(port);
  if (!/^\d+$/.test(port)) {
    return 'Port must be a number';
  }
  if (portNum < MIN_PORT || portNum > MAX_PORT) {
    return `Port must be between ${MIN_PORT} and ${MAX_PORT}`;
  }
  return '';
}
