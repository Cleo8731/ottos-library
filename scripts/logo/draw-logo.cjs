// Draws the app's logo and icon from scripts/logo/logo.html in a hidden Electron window and writes them to build/:
//   icon.ico       the Windows icon (the taskbar, the window, and later the installer), one picture per size
//   icon.png       the icon at 1024 pixels
//   logo-mark.png  the logo alone on a clear background, at 1024 pixels
// and to src/renderer/:
//   logo-mark.png  the same mark at 112 pixels, which the collapsed side bar draws in place of the app's name (styles.css, .brand-mark)
// Run with `npm run logo` after changing the logo.
const { app, BrowserWindow } = require("electron");
const { mkdirSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

const OUT = join(__dirname, "..", "..", "build");
const APP = join(__dirname, "..", "..", "src", "renderer");
// The side bar's mark is drawn 28 pixels wide; 112 keeps it sharp on a screen scaled up to 400%.
const SIDE_BAR_MARK = 112;
// The sizes Windows asks an icon file for, at 100% to 200% display scaling; 256 is the largest an .ico holds.
const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256];

const png = (dataUrl) => Buffer.from(dataUrl.split(",")[1], "base64");

// An .ico file whose pictures are PNGs (Windows reads these since Vista): a 6-byte header, a 16-byte entry per picture, then the pictures.
function ico(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  const entries = [];
  let offset = 6 + 16 * images.length;
  for (const { size, data } of images) {
    const e = Buffer.alloc(16);
    e.writeUInt8(size >= 256 ? 0 : size, 0); // 0 means 256
    e.writeUInt8(size >= 256 ? 0 : size, 1);
    e.writeUInt16LE(1, 4); // colour planes
    e.writeUInt16LE(32, 6); // bits per pixel
    e.writeUInt32LE(data.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += data.length;
    entries.push(e);
  }
  return Buffer.concat([header, ...entries, ...images.map((i) => i.data)]);
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false });
  await win.loadFile(join(__dirname, "logo.html"));
  const js = (code) => win.webContents.executeJavaScript(code);
  if (!(await js("window.ready"))) throw new Error("Newsreader did not load; run npm install first");
  mkdirSync(OUT, { recursive: true });
  const images = [];
  for (const size of ICO_SIZES) images.push({ size, data: png(await js(`makeIcon(${size})`)) });
  writeFileSync(join(OUT, "icon.ico"), ico(images));
  writeFileSync(join(OUT, "icon.png"), png(await js("makeIcon(1024)")));
  writeFileSync(join(OUT, "logo-mark.png"), png(await js("makeMark(1024)")));
  writeFileSync(join(APP, "logo-mark.png"), png(await js(`makeMark(${SIDE_BAR_MARK})`)));
  console.log(`Wrote icon.ico (${ICO_SIZES.join(", ")} px), icon.png and logo-mark.png to ${OUT}, and logo-mark.png (${SIDE_BAR_MARK} px) to ${APP}`);
  app.exit(0);
});
