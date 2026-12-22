// Windows: the VMP signature must be added after code signing.
const { signPackage } = require('./vmp-sign.cjs');

exports.default = async (context) => {
  if (context.electronPlatformName === 'win32') signPackage(context.appOutDir);
};
