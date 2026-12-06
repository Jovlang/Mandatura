import { Notice, type Plugin } from 'obsidian';

import type { SharedAppStorage } from '@/core/bootstrap/storage';
import { getInstallationKey, type InstallationKey } from '@/core/device/InstallationKey';
import { VaultFileAdapter } from '@/core/storage/VaultFileAdapter';
import type { MandaturaSettings } from '@/core/types';

import { MandaturaSettingsStorage, type StoredMandaturaSettings } from '../settings/MandaturaSettingsStorage';
import { ConversationPersistenceStore } from './ConversationPersistenceStore';
import { migrateSessionSidecars } from './migrateSessionSidecars';
import { SessionStorage } from './SessionStorage';

export class SharedStorageService implements SharedAppStorage {
  readonly installationKey: InstallationKey;
  readonly mandaturaSettings: MandaturaSettingsStorage;
  readonly sessions: SessionStorage;
  readonly conversationPersistence: ConversationPersistenceStore;

  private adapter: VaultFileAdapter;
  private obsoleteSessionInputs: string[] = [];

  constructor(plugin: Plugin, defaultSettings: Readonly<MandaturaSettings>) {
    this.adapter = new VaultFileAdapter(plugin.app);
    const deviceKey = this.installationKey = getInstallationKey();
    this.mandaturaSettings = new MandaturaSettingsStorage(this.adapter, defaultSettings);
    this.sessions = new SessionStorage(this.adapter, deviceKey);
    this.conversationPersistence = new ConversationPersistenceStore(this.adapter, deviceKey);
  }

  async initialize(): Promise<{ mandatura: Record<string, unknown> }> {
    // Settings and session recovery touch separate files. Join both even if settings fail.
    const [settings] = await Promise.allSettled([
      this.mandaturaSettings.load(),
      migrateSessionSidecars(this.adapter).then(paths => {
        this.obsoleteSessionInputs = paths;
      }).catch(() => {
        new Notice('Failed to clean up obsolete session files; will retry next launch');
      }),
    ]);
    if (settings.status === 'rejected') throw settings.reason;
    return { mandatura: settings.value };
  }

  async cleanupObsoleteSessionInputs(signal: AbortSignal): Promise<void> {
    try {
      for (const file of this.obsoleteSessionInputs) {
        if (signal.aborted) return;
        await this.adapter.delete(file);
      }
      this.obsoleteSessionInputs = [];
    } catch {
      new Notice('Failed to clean up obsolete session files; will retry next launch');
    }
  }

  async saveMandaturaSettings(settings: Record<string, unknown>): Promise<void> {
    await this.mandaturaSettings.save(settings as StoredMandaturaSettings);
  }

  getAdapter(): VaultFileAdapter {
    return this.adapter;
  }
}
