// Windows portable edition as a plain folder in a .zip instead of electron-builder's "portable" target.
// That target is a self-extracting NSIS archive which unpacks the whole app (~100 MB) to %TEMP% on EVERY launch
// (plus a Defender scan) before any app code runs; the unpacked folder starts immediately.
// portable.txt next to MonoBrowser.exe switches portable mode on (see src/main/portable-paths.ts).
const base = require("../package.json").build;

module.exports = {
  ...base,
  win: {
    ...base.win,
    target: [{ target: "zip", arch: ["x64"] }],
    artifactName: "${productName}-${version}-portable.${ext}",
    extraFiles: [{ from: "assets/portable.txt", to: "portable.txt" }],
  },
};
