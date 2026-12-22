// Finds the VMP signature that `npm run vmp-sign` adds to Electron.
import fs from 'node:fs';
import path from 'node:path';

export function isSigned(execPath = process.execPath, platform = process.platform) {
  const file = {
    win32: `${execPath}.sig`,
    darwin: path.join(path.dirname(execPath),
      '../Frameworks/Electron Framework.framework/Versions/A/Resources/Electron Framework.sig'),
  }[platform];
  return !file || fs.existsSync(file); // Linux doesn't use signatures
}
