// Adds the VMP signature that streaming services require before they serve
// DRM-protected audio, using castlabs' EVS service (see the README).
//
// `npm run vmp-sign` signs the Electron copy used by `npm start`. When
// building installers, the electron-builder hooks sign the app if VMP_SIGN=1.
const { spawnSync } = require('node:child_process');
const path = require('node:path');

function sign(directory) {
  const python = process.platform === 'win32' ? ['py', '-3'] : ['python3'];
  const [command, ...args] = [...python, '-m', 'castlabs_evs.vmp', 'sign-pkg', directory];
  const { status, error } = spawnSync(command, args, { stdio: 'inherit' });
  if (error || status !== 0) {
    throw new Error('VMP signing failed. Is castlabs-evs installed and signed in? See the README.');
  }
}

exports.signPackage = (directory) => {
  if (process.env.VMP_SIGN === '1') sign(directory);
  else console.log('  • VMP signing skipped (VMP_SIGN is not 1): the built-in player will not work');
};

if (require.main === module) {
  if (process.platform === 'linux') {
    console.log('Linux builds do not need a VMP signature.');
    process.exit(0);
  }
  try {
    // Electron downloads its binary on first use, so make sure it is there.
    const electron = path.dirname(require.resolve('electron/package.json'));
    const install = spawnSync(process.execPath, [path.join(electron, 'install.js')], { stdio: 'inherit' });
    if (install.status !== 0) throw new Error('Could not download Electron');
    sign(path.join(electron, 'dist'));
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
