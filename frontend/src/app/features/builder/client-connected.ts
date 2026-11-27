import { readStored, writeStored } from '../../core/util/storage';

/**
 * Whether the user has connected an MCP client to this project. The API has no signal for
 * this, so it is remembered locally once a client configuration was copied or downloaded.
 */
export function isClientConnected(projectId: string): boolean {
  return readStored(`mcpforge.clientConnected.${projectId}`) === '1';
}

export function markClientConnected(projectId: string): void {
  writeStored(`mcpforge.clientConnected.${projectId}`, '1');
}
