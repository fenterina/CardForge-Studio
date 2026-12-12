const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { AppUpdates } = require('../src/main/appUpdates');

function fixture(portable = false) {
  const engine = new EventEmitter();
  engine.checkForUpdates = async () => ({ isUpdateAvailable: true, updateInfo: { version: '2.0.0' } });
  const states = [];
  const updates = new AppUpdates(engine, portable, (state) => states.push(state));
  return { engine, states, updates };
}

test('a verified download waits for an explicit restart, even across repeated clicks or periodic checks', async () => {
  const { updates, states, engine } = fixture();
  let finish;
  engine.downloadUpdate = () => new Promise((resolve) => { finish = resolve; });
  let installs = 0;
  engine.quitAndInstall = (silent, relaunch) => { assert.ok(silent && relaunch); installs++; };
  assert.equal(engine.autoDownload, false);
  assert.equal(engine.autoInstallOnAppQuit, false);
  await updates.check();
  const pending = updates.download();
  await updates.download();
  await updates.check();
  engine.emit('download-progress', { percent: 39.8 });
  assert.equal(updates.state.percent, 39);
  finish(['verified-installer.exe']);
  await pending;
  await updates.check();
  await updates.install(async () => false);
  assert.equal(installs, 0);
  assert.equal(updates.state.phase, 'ready');
  const confirmed = updates.install(async () => true);
  await updates.install(() => assert.fail('duplicate confirmation'));
  await confirmed;
  assert.equal(installs, 1);
  assert.deepEqual(states.map((s) => s.phase), [
    'checking', 'available', 'downloading', 'downloading', 'ready', 'confirming', 'ready', 'confirming', 'installing',
  ]);
});

test('offline checks and failed downloads are retryable without offering an unverified installer', async () => {
  const { updates, engine } = fixture();
  const check = engine.checkForUpdates;
  engine.checkForUpdates = async () => { throw new Error('offline'); };
  await updates.check();
  assert.equal(updates.state.phase, 'check-failed');
  engine.checkForUpdates = check;
  await updates.check();
  engine.downloadUpdate = async () => { throw new Error('checksum mismatch'); };
  await updates.download();
  assert.equal(updates.state.phase, 'download-failed');
  await updates.install(() => assert.fail('must not install'));
  engine.downloadUpdate = async () => ['verified-installer.exe'];
  await updates.download();
  assert.equal(updates.state.phase, 'ready');
});

test('portable users get release notifications and current or development builds stay quiet', async () => {
  const { updates, engine } = fixture(true);
  engine.downloadUpdate = () => assert.fail('installer invoked by portable build');
  await updates.check();
  await updates.download();
  assert.equal(updates.state.phase, 'available');
  engine.checkForUpdates = async () => ({ isUpdateAvailable: false });
  await updates.check();
  assert.equal(updates.state.phase, 'current');
  assert.equal(updates.state.version, '');
  const dev = new AppUpdates(null, false, () => assert.fail('development build checked for updates'));
  await dev.check();
  assert.equal(dev.state.phase, 'disabled');
});
test('automatic checks recover from offline and keep an available update visible', async () => {
  const { updates, engine } = fixture();
  const check = engine.checkForUpdates;
  engine.checkForUpdates = async () => { throw new Error('offline'); };
  await updates.checkAutomatically();
  engine.checkForUpdates = check;
  await updates.checkAutomatically();
  engine.checkForUpdates = () => assert.fail('already offered');
  await updates.checkAutomatically();
  assert.equal(updates.state.phase, 'available');
});
