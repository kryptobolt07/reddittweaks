import { syncDependencies } from './dependencies';
import { env } from './env';
import { settled } from './navigation';
import { applySettingsToUI, mergeStored, setStatus, writeMirror } from './settings';
import { syncSummary } from './summary';

export function disarmImport() {
  if (!env.pendingImport) return;
  clearTimeout(env.pendingImport.timer);
  if (env.importBtn) {
    env.importBtn.classList.remove('confirming');
    env.importBtn.textContent = env.pendingImport.label;
  }
  if (env.backupStatus?.dataset.confirming) {
    env.backupStatus.textContent = '';
    delete env.backupStatus.dataset.confirming;
  }
  env.pendingImport = null;
}

export function setBackupStatus(text: string, { error = false } = {}) {
  if (!env.backupStatus) return;
  env.backupStatus.classList.toggle('error', error);
  delete env.backupStatus.dataset.confirming;
  env.backupStatus.textContent = text;
}

export function installBackup() {
  // Data tab: allowlisted Settings JSON Export/Import (never touches saved accounts/cookies or chat messages).
  env.exportBtn = document.getElementById('export-settings') as HTMLButtonElement | null;
  env.importBtn = document.getElementById('import-settings') as HTMLButtonElement | null;
  env.importFile = document.getElementById('import-settings-file') as HTMLInputElement | null;
  env.backupStatus = document.getElementById('backup-status');
  env.pendingImport = null;

  env.exportBtn?.addEventListener('click', async () => {
    disarmImport();
    if (!env.storage?.get) {
      setBackupStatus('Settings storage unavailable.', { error: true });
      return;
    }
    env.exportBtn!.disabled = true;
    try {
      const muteKey =
        (globalThis.RTMuteModel as { STORAGE_KEY?: string } | undefined)?.STORAGE_KEY || 'rt-mute-rules-v1';
      const stored = await env.storage.get(env.SETTINGS_KEY);
      const muteStored = await env.storage.get(muteKey).catch(() => null);
      const version = globalThis.chrome?.runtime?.getManifest?.()?.version || '';
      const payload = env.Model.exportSettingsPayload(stored?.[env.SETTINGS_KEY], version, {
        muteRules: muteStored?.[muteKey]
      });
      const json = JSON.stringify(payload, null, 2);
      if (typeof URL.createObjectURL === 'function') {
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'reddit-tweaks-settings.json';
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => {
          try {
            URL.revokeObjectURL(url);
          } catch {}
        }, 1000);
      }
      setBackupStatus('Settings exported to JSON.');
    } catch {
      setBackupStatus('Could not export settings.', { error: true });
    } finally {
      env.exportBtn!.disabled = false;
    }
  });
  env.importBtn?.addEventListener('click', async () => {
    if (
      !(env.storage as Partial<RTStorageArea> | undefined)?.get ||
      !(env.storage as Partial<RTStorageArea> | undefined)?.set
    ) {
      setBackupStatus('Settings storage unavailable.', { error: true });
      return;
    }
    if (!env.pendingImport) {
      if (env.importFile) {
        env.importFile.value = '';
        env.importFile.click();
      }
      return;
    }
    const { settings: imported, keyCount, muteRules } = env.pendingImport;
    disarmImport();
    env.importBtn!.disabled = true;
    setBackupStatus('Importing settings…');
    env.settingsWrite = env.settingsWrite
      .catch(() => {})
      .then(async () => {
        const latest = await env.storage!.get(env.SETTINGS_KEY);
        const merged = mergeStored(latest?.[env.SETTINGS_KEY], imported);
        await env.storage!.set({ [env.SETTINGS_KEY]: merged });
        if (muteRules && (globalThis.chrome?.runtime as { sendMessage?: unknown } | undefined)?.sendMessage) {
          await Promise.resolve(
            chrome.runtime.sendMessage({ scope: 'rt-mutes', action: 'save-store', store: muteRules })
          ).catch(() => {});
          globalThis.RTPopupMutes?.reload?.();
        }
        const normalized = env.normalizeSettings(merged);
        applySettingsToUI(normalized, { enable: true });
        writeMirror(normalized);
        syncDependencies();
        syncSummary();
        settled();
        const muteNote = muteRules?.rules?.length
          ? ` and ${muteRules.rules.length} mute rule${muteRules.rules.length === 1 ? '' : 's'}`
          : '';
        setBackupStatus('Imported ' + keyCount + ' settings' + muteNote + '.');
        setStatus('Settings imported.');
      })
      .catch(() => {
        setBackupStatus('Could not import settings. Please retry.', { error: true });
      })
      .finally(() => {
        env.importBtn!.disabled = false;
      });
  });
  env.importFile?.addEventListener('change', async () => {
    disarmImport();
    const file = env.importFile!.files?.[0];
    if (!file) return;
    let text = '';
    try {
      if (typeof file.text === 'function') text = await file.text();
      else if (typeof FileReader === 'function')
        text = await new Promise<string>((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(String(r.result || ''));
          r.onerror = () => reject(r.error);
          r.readAsText(file);
        });
    } catch {
      setBackupStatus('Could not read the selected file.', { error: true });
      return;
    }
    const parsed = env.Model.parseSettingsBackup(text);
    if (!parsed.ok) {
      setBackupStatus((parsed as { error: string }).error, { error: true });
      return;
    }
    env.pendingImport = {
      settings: parsed.settings as unknown as Record<string, unknown>,
      keyCount: parsed.keyCount,
      muteRules: parsed.muteRules || null,
      label: env.importBtn!.textContent,
      timer: setTimeout(disarmImport, 10000)
    };
    env.importBtn!.classList.add('confirming');
    env.importBtn!.textContent = 'Confirm import (' + parsed.keyCount + ')';
    env.backupStatus!.classList.remove('error');
    env.backupStatus!.dataset.confirming = '1';
    const muteNote = parsed.muteRules?.rules?.length
      ? ` + ${parsed.muteRules.rules.length} mute rule${parsed.muteRules.rules.length === 1 ? '' : 's'}`
      : '';
    env.backupStatus!.textContent =
      'Ready to apply ' +
      parsed.keyCount +
      ' settings' +
      muteNote +
      ' from backup. Click Confirm import to proceed.';
  });
}
