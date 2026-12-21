(function () {
    'use strict';

    if (!Promise.withResolvers) {
        Object.defineProperty(Promise, 'withResolvers', {
            configurable: true,
            writable: true,
            value: function withResolvers() {
                var resolve;
                var reject;
                var promise = new this(function (res, rej) {
                    if (resolve !== undefined || reject !== undefined) {
                        throw new TypeError('Promise executor called more than once');
                    }
                    resolve = res;
                    reject = rej;
                });
                if (typeof resolve !== 'function' || typeof reject !== 'function') {
                    throw new TypeError('Invalid promise constructor');
                }
                return { promise: promise, resolve: resolve, reject: reject };
            }
        });
    }

    if (!Array.prototype.toSorted) {
        Object.defineProperty(Array.prototype, 'toSorted', {
            configurable: true,
            writable: true,
            value: function toSorted(compareFn) {
                if (this == null) throw new TypeError('Array.prototype.toSorted called on null or undefined');
                if (compareFn !== undefined && typeof compareFn !== 'function') {
                    throw new TypeError('Comparator must be a function');
                }
                var source = Object(this);
                return Array.from({ length: source.length }, function (_, index) {
                    return source[index];
                }).sort(compareFn);
            }
        });
    }
})();
