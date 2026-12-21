// macOS: the VMP signature must be added before code signing.
const { signPackage } = require('./vmp-sign.cjs');

exports.default = async (context) => {
  if (context.electronPlatformName === 'darwin') signPackage(context.appOutDir);
};
