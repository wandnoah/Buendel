import { IN_PREVIEW } from './ai/client.ts';
import { demoFolders, setDemoFolder } from './vault-demo.ts';
import type { Folder } from './ai/vault.ts';
import { post } from './server.ts';

/** `folders` ist null, wenn auf dem Server kein Vault eingerichtet ist. */
export interface VaultInfo {
  folders: Folder[] | null;
}

export const loadVault = async (): Promise<VaultInfo> => (IN_PREVIEW ? { folders: demoFolders() } : post<VaultInfo>('/api/vault'));

export const allowFolder = async (folder: string, allowed: boolean): Promise<VaultInfo> =>
  IN_PREVIEW ? { folders: setDemoFolder(folder, allowed) } : post<VaultInfo>('/api/vault/folder', { folder, allowed });
