const fs = require('node:fs');
const path = require('node:path');
for (const directory of ['.', 'backend', 'frontend', 'admin']) {
  fs.rmSync(path.join(__dirname, '..', directory, 'node_modules'), { recursive: true, force: true });
}
