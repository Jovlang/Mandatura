import '@test/helpers/registeredCodex';

import { DesktopVault } from '@test/helpers/core/DesktopVault';
import { DEFAULT_MANDATURA_SETTINGS } from '@test/helpers/defaultSettings';
import type { Plugin } from 'obsidian';

import { SharedStorageService } from '@/app/storage/SharedStorageService';

let vault: DesktopVault;

beforeEach(async () => { vault = await DesktopVault.create(); });
afterEach(async () => { await vault.dispose(); });

function initializeStorage() {
  const plugin = { app: vault.app } as Plugin;
  return new SharedStorageService(plugin, DEFAULT_MANDATURA_SETTINGS).initialize();
}

it('initializes from Mandatura storage without changing either previous installation', async () => {
  await vault.write('.claudian/claudian-settings.json', '{"userName":"Claudian"}');
  await vault.write('.betteragent/claudian-settings.json', '{"userName":"BetterAgent"}');
  await vault.write('.claude/sessions/retired.meta.json', '{}');
  await vault.write('.mandatura/mandatura-settings.json', '{"userName":"Current"}');
  await vault.write('.mandatura/sessions/retired.deleted.json', '{}');
  const previousStorage = async () => [...await vault.snapshot()]
    .filter(([path]) => !path.startsWith('.mandatura'));
  const before = await previousStorage();

  await expect(initializeStorage()).resolves.toMatchObject({ mandatura: { userName: 'Current' } });
  expect(await vault.exists('.mandatura/sessions/retired.deleted.json')).toBe(false);
  expect(await previousStorage()).toEqual(before);
});

it('starts with defaults when only previous installations exist', async () => {
  await vault.write('.betteragent/claudian-settings.json', '{"userName":"BetterAgent"}');
  const before = await vault.snapshot();

  await expect(initializeStorage()).resolves.toMatchObject({
    mandatura: { userName: DEFAULT_MANDATURA_SETTINGS.userName },
  });
  expect(await vault.snapshot()).toEqual(before);
});
