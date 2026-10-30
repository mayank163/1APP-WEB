const fs = require('node:fs');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const path = require('node:path');
module.exports = function loadWithMocks(relative, mocks = {}, globals = {}) {
    const filename = path.resolve(__dirname, relative);
    const localRequire = createRequire(filename);
    const module = { exports: {} };
    const context = vm.createContext({ module, exports: module.exports, process, console, Buffer, URL,
        setTimeout, clearTimeout, setInterval, clearInterval,
        require: name => Object.hasOwn(mocks, name) ? mocks[name] : localRequire(name), ...globals });
    new vm.Script(fs.readFileSync(filename, 'utf8'), { filename }).runInContext(context);
    return module.exports;
};
