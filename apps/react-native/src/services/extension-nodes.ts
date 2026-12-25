import type { Server } from '@/features/server/types';
import { buildServerUrl, fetchWithAuth } from './network';

/** A node loaded by an extension in a single, user-selected server's catalogue. */
export interface ExtensionNode {
  classType: string;
  title: string;
}

/**
 * The nodes of `/object_info` loaded from `custom_nodes/<folder>`. ComfyUI writes the module as
 * `custom_nodes.<folder>`, sometimes with a submodule or an `@version` after it; folders compare
 * case-insensitively, as a registry install may lowercase them.
 */
export function extensionNodes(objectInfo: Record<string, any>, folder: string): ExtensionNode[] {
  const prefix = `custom_nodes.${folder.toLowerCase()}`;
  return Object.entries(objectInfo)
    .filter(([, node]) => {
      const module = typeof node?.python_module === 'string' ? node.python_module.toLowerCase() : '';
      if (!module.startsWith(prefix)) return false;
      const rest = module.slice(prefix.length);
      return rest === '' || rest.startsWith('.') || rest.startsWith('@');
    })
    .map(([classType, node]) => ({
      classType,
      title: typeof node?.display_name === 'string' && node.display_name ? node.display_name : classType,
    }))
    .sort((a, b) => a.title.localeCompare(b.title));
}

/** One read of a server's whole catalogue, and when it was read. */
export interface ObjectInfoRead {
  info: Record<string, any>;
  readAt: number;
}

/** Always read the source the user just chose. A saved ID can outlive the address and token. */
export async function readObjectInfo(server: Server, signal: AbortSignal): Promise<ObjectInfoRead> {
  const path = server.token ? `/object_info?token=${encodeURIComponent(server.token)}` : '/object_info';
  const url = await buildServerUrl(server.useSSL, server.host, server.port, path);
  if (signal.aborted) throw new Error('Read canceled.');
  const response = await fetchWithAuth(url, server.token, { signal });
  if (!response.ok) throw new Error(`${server.name} answered ${response.status}`);
  const info = await response.json();
  if (signal.aborted) throw new Error('Read canceled.');
  if (!info || typeof info !== 'object' || Array.isArray(info)) throw new Error('Invalid node catalogue.');
  return { info, readAt: Date.now() };
}
