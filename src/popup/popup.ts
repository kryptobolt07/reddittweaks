import { installBackup } from './backup';
import { installDataPopover, installDataTab } from './data-tab';
import { installDependencies } from './dependencies';
import { env } from './env';
import { installNavigation, showTab } from './navigation';
import { installPermissions } from './permissions';
import { installPlatform } from './platform';
import { installSearch } from './search';
import { initChoices, installSettings, loadSettings, readVisualAccess } from './settings';

env.Runtime = globalThis.RTRuntime;
env.Model = globalThis.RTPostModel;
env.SETTINGS_KEY = env.Runtime.SETTINGS_STORAGE_KEY;
env.SETTINGS_DEFAULTS = (env.Model?.SETTINGS_DEFAULTS || env.Runtime.SETTINGS_DEFAULTS) as Readonly<
  Record<string, unknown>
>;
env.VIDEO_DEFAULTS = (env.Model?.VIDEO_DEFAULTS || env.Runtime.VIDEO_DEFAULTS) as Readonly<
  Record<string, unknown>
>;
env.normalizeSettings = (env.Model?.normalizeSettings || env.Runtime.normalizeSettings) as unknown as (
  raw?: unknown
) => Record<string, unknown>;

installPlatform();
installSettings();
installPermissions();
installDataTab();
installBackup();
installDataPopover();
installDependencies();
installSearch();
installNavigation();

initChoices();
readVisualAccess();
loadSettings();
// Always opens on Home. Versions up to 0.69.0 kept the last tab.
try {
  localStorage.removeItem('rt-popup-tab');
} catch {}
showTab('home');
