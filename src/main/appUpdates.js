class AppUpdates {
  constructor(updater, portable, onChange) {
    this.updater = updater;
    this.onChange = onChange;
    this.state = { phase: updater ? 'idle' : 'disabled', version: '', percent: 0, portable };
    if (!updater) return;

    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.disableWebInstaller = true;
    updater.allowPrerelease = false;
    updater.allowDowngrade = false;
    updater.on('download-progress', ({ percent }) => {
      const progress = Math.max(0, Math.min(100, Math.floor(percent)));
      if (this.state.phase === 'downloading' && Number.isFinite(progress) && this.state.percent !== progress) {
        this.set('downloading', this.state.version, progress);
      }
    });
    updater.on('error', (error) => {
      console.warn('CardForge update:', error.message);
      if (this.state.phase === 'installing') this.set('install-failed');
    });
  }

  set(phase, version = this.state.version, percent = 0) {
    this.state = { ...this.state, phase, version, percent };
    this.onChange(this.state);
  }

  checkAutomatically() {
    if (['idle', 'current', 'check-failed'].includes(this.state.phase)) return this.check();
  }

  async check() {
    if (!['idle', 'current', 'check-failed', 'available', 'download-failed'].includes(this.state.phase)) return;
    this.set('checking');
    try {
      const result = await this.updater.checkForUpdates();
      if (result?.isUpdateAvailable) this.set('available', result.updateInfo.version);
      else this.set(result ? 'current' : 'disabled', '');
    } catch {
      this.set('check-failed', '');
    }
  }

  async download() {
    if (this.state.portable || !['available', 'download-failed'].includes(this.state.phase)) return;
    this.set('downloading');
    try {
      await this.updater.downloadUpdate();
      this.set('ready');
    } catch {
      this.set('download-failed');
    }
  }

  async install(confirmRestart) {
    if (!['ready', 'install-failed'].includes(this.state.phase)) return;
    this.set('confirming');
    try {
      if (!(await confirmRestart())) {
        this.set('ready');
        return;
      }
      this.set('installing');
      this.updater.quitAndInstall(true, true);
    } catch {
      this.set('install-failed');
    }
  }
}

module.exports = { AppUpdates };
