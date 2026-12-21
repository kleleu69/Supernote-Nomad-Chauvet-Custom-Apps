const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const script = fs.readFileSync(
    path.join(__dirname, '..', 'app', 'src', 'main', 'assets', 'github-compat.js'),
    'utf8'
);
const context = vm.createContext({});
vm.runInContext('delete Promise.withResolvers; delete Array.prototype.toSorted;', context);
vm.runInContext(script, context);

async function main() {
    const result = vm.runInContext(`(() => {
        const deferred = Promise.withResolvers();
        const subclassDeferred = class CustomPromise extends Promise {};
        const custom = subclassDeferred.withResolvers();
        const input = [3, , 1];
        const sorted = input.toSorted((a, b) => a - b);
        const arrayLike = {0: 2, 1: 1, length: 2, [Symbol.iterator]: function* () { yield 99; }};
        return {
            deferred, custom, subclassDeferred, input, sorted,
            generic: Array.prototype.toSorted.call(arrayLike),
            invalid: (() => { try { [].toSorted(null); return false; } catch (e) { return e instanceof TypeError; } })()
        };
    })()`, context);
    result.deferred.resolve('ok');
    assert.equal(await result.deferred.promise, 'ok');
    result.custom.resolve('custom');
    assert.equal(await result.custom.promise, 'custom');
    assert.ok(result.custom.promise instanceof result.subclassDeferred);
    assert.deepEqual(Array.from(result.sorted), [1, 3, undefined]);
    assert.equal(1 in result.input, false);
    assert.equal(2 in result.sorted, true);
    assert.deepEqual(Array.from(result.generic), [1, 2]);
    assert.equal(result.invalid, true);
    console.log('GitHub WebView compatibility checks passed.');
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
