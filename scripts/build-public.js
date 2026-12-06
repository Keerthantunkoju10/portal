const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'public');

// Strictly copy ONLY safe frontend public assets into public/
// Never copy .env, *.xlsx, data/, db/, server.js, or credentials!
const SAFE_FILES = ['index.html', 'app.js', 'styles.css'];
const SAFE_DIRS = ['assets'];

if (fs.existsSync(OUT)) {
  fs.rmSync(OUT, { recursive: true, force: true });
}
fs.mkdirSync(OUT, { recursive: true });

for (const file of SAFE_FILES) {
  const src = path.join(ROOT, file);
  const dst = path.join(OUT, file);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, dst);
  }
}

for (const dir of SAFE_DIRS) {
  const srcDir = path.join(ROOT, dir);
  const dstDir = path.join(OUT, dir);
  if (fs.existsSync(srcDir)) {
    fs.cpSync(srcDir, dstDir, { recursive: true });
  }
}

console.log('Built clean public/ output directory with strictly frontend assets.');
