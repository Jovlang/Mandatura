import { DesktopVault } from '@test/helpers/core/DesktopVault';

const MANDATURA_SETTINGS_PATH = '.mandatura/mandatura-settings.json';
let vault: DesktopVault;
const platform = process.platform;
let originalSeed: string | null;

beforeEach(async () => {
  originalSeed = window.localStorage.getItem('mandatura.deviceSettingsKey');
  window.localStorage.setItem('mandatura.deviceSettingsKey', 'device:legacy');
  vi.resetModules();
  vault = await DesktopVault.create();
});
afterEach(async () => {
  Object.defineProperty(process, 'platform', { value: platform });
  if (originalSeed === null) window.localStorage.removeItem('mandatura.deviceSettingsKey');
  else window.localStorage.setItem('mandatura.deviceSettingsKey', originalSeed);
  vi.resetModules();
  await vault.dispose();
});

async function migrationFixture() {
  await import('@test/helpers/registeredCodex');
  const identity = await import('@/core/device/InstallationKey');
  const { MandaturaSettingsStorage } = await import('@/app/settings/MandaturaSettingsStorage');
  const { DEFAULT_MANDATURA_SETTINGS } = await import('@test/helpers/defaultSettings');
  const { getCodexProviderSettings } = await import('@/providers/codex/settings');
  return { identity, storage: new MandaturaSettingsStorage(vault.files, DEFAULT_MANDATURA_SETTINGS), getCodexProviderSettings };
}

it('migrates the real persisted legacy seed to its portable key without overwriting existing settings', async () => {
  const { identity, storage, getCodexProviderSettings } = await migrationFixture();
      Object.defineProperty(process, 'platform', { value: 'win32' });
      const portableKey = identity.getInstallationKey();
      expect(portableKey).toBe('device-4f4ce3d74445ceee8c159e76a40da475ce1db9742019ba1d6f35f0142b99671b');
      expect(identity.getLegacyDeviceSettingsKey()).toBe('device:legacy');
      await vault.write(MANDATURA_SETTINGS_PATH, JSON.stringify({
        lastSelectedChatModel: null,
        providerConfigs: {
          codex: {
            cliPathsByHost: {
              'device:legacy': '/legacy/codex',
              [portableKey]: '/portable/codex',
            },
            installationMethodsByHost: {
              'device:legacy': 'wsl',
            },
          },
        },
      }));

      const result = await storage.load();
      const codexSettings = getCodexProviderSettings(result);
      const persisted = JSON.parse(await vault.read(MANDATURA_SETTINGS_PATH));

      expect(codexSettings.cliPathsByHost).toEqual({
        [portableKey]: '/portable/codex',
      });
      expect(codexSettings.installationMethodsByHost).toEqual({
        [portableKey]: 'wsl',
      });
      expect(persisted.providerConfigs.codex.cliPathsByHost)
        .toEqual(codexSettings.cliPathsByHost);
    });
