// Spotyamp runs on the castlabs build of Electron, which can play DRM-protected
// audio for the built-in player. castlabs doesn't publish it to npm, and npm
// blocks packages from GitHub by default, so it is downloaded here instead. The
// `electron` package is only used for its download tools.
//
//   start   run Spotyamp, downloading castlabs' Electron first if necessary
//   sign    add the VMP signature that streaming services check for
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const { electronVersion: VERSION, electronDownload: { mirror: MIRROR } } = require('../package.json').build;
// From checksums.json in the castlabs release; update along with
// electronVersion in package.json.
const CHECKSUMS = {
  'darwin-arm64': '5c711801edb571493a88c7810496b7c0fbf7b17d190abfc473fd60ca19e6134e',
  'darwin-x64': '6e864854a9690ff4f21af9592f70ba7fa87ac9e1e9110bffa6eab18ace78ab3f',
  'linux-x64': 'e935b347a661ad4f12714fae91bdc63d3be650bc2742d20485114f13a600914f',
  'win32-arm64': '281619847d6d4bb07a42024ffd2a31405d0a739cf27348a842c383200e64860c',
  'win32-x64': '395da63f026e8327dee5dde28f493290ffd8ef6fa7b428dc46fbcd5ab9913dc5',
};
const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'castlabs');
const BINARY = path.join(DIST, {
  darwin: 'Electron.app/Contents/MacOS/Electron', win32: 'electron.exe',
}[process.platform] ?? 'electron');

function run(command, args, options) {
  const { status, error } = spawnSync(command, args, { stdio: 'inherit', cwd: ROOT, ...options });
  if (error) throw error;
  return status ?? 1;
}

function sign(directory) {
  const [python, ...flags] = process.platform === 'win32' ? ['py', '-3'] : ['python3'];
  let status = 1;
  try {
    status = run(python, [...flags, '-m', 'castlabs_evs.vmp', 'sign-pkg', directory]);
  } catch { /* Python is missing; explained below */ }
  if (status !== 0) {
    throw new Error('VMP signing failed. Is castlabs-evs installed and signed in? See the README.');
  }
}

// Used by the electron-builder hooks.
exports.signPackage = (directory) => {
  if (process.env.VMP_SIGN === '1') sign(directory);
  else console.log('  • VMP signing skipped (VMP_SIGN is not 1): the built-in player will not work');
};

function installedVersion() {
  try {
    return fs.readFileSync(path.join(DIST, 'version'), 'utf8').trim().replace(/^v/, '');
  } catch {
    return null;
  }
}

async function download() {
  const target = `${process.platform}-${process.arch}`;
  if (!CHECKSUMS[target]) throw new Error(`There is no castlabs Electron for ${target}`);
  console.log(`Downloading castlabs Electron ${VERSION}...`);
  // Borrow the tools that Electron installs itself with.
  const electron = path.dirname(require.resolve('electron/package.json'));
  // import() rather than require(), which can't load them before Node 22.12.
  const tool = (name) => import(pathToFileURL(require.resolve(name, { paths: [electron] })));
  const zip = await (await tool('@electron/get')).downloadArtifact({
    version: VERSION,
    artifactName: 'electron',
    platform: process.platform,
    arch: process.arch,
    mirrorOptions: { mirror: MIRROR },
    checksums: { [`electron-v${VERSION}-${target}.zip`]: CHECKSUMS[target] },
  });
  fs.rmSync(DIST, { recursive: true, force: true });
  await (await tool('@electron-internal/extract-zip')).extract(zip, { dir: DIST });
}

async function ensureInstalled() {
  if (installedVersion() !== VERSION || !fs.existsSync(BINARY)) await download();
}

const commands = {
  async start(args) {
    await ensureInstalled();
    return run(BINARY, ['.', ...args]);
  },
  async sign() {
    if (process.platform === 'linux') {
      console.log('Linux builds do not need a VMP signature.');
      return;
    }
    await ensureInstalled();
    sign(DIST);
  },
};

if (require.main === module) {
  const [name, ...args] = process.argv.slice(2);
  (async () => {
    if (!Object.hasOwn(commands, name)) throw new Error('Usage: castlabs.cjs start | sign');
    process.exitCode = (await commands[name](args)) ?? 0;
  })().catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
}
