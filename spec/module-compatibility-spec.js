const assert = require("node:assert/strict");
const { afterEach, before, describe, it } = require("node:test");

const fs = require("node:fs");
const path = require("node:path");

const manifest = require("../package.json");
const packageName = manifest.name;
const commonjs = require(packageName);

describe("module compatibility", () => {
  let esm;

  before(async () => {
    esm = await import(packageName);
  });

  it("routes CommonJS to the established implementation", () => {
    assert.equal(manifest.main, "./lib/event-kit.js");
    assert.equal(manifest.exports["."].require, "./lib/event-kit.js");
    assert.equal(manifest.exports["."].default, "./lib/event-kit.js");
    assert.equal(commonjs.Disposable, require("../lib/disposable"));
    assert.equal(commonjs.CompositeDisposable, require("../lib/composite-disposable"));
    assert.equal(commonjs.Emitter, require("../lib/emitter"));
  });

  it("exposes equivalent named and default ES module exports", () => {
    assert.deepEqual(esm.default, {
      CompositeDisposable: esm.CompositeDisposable,
      Disposable: esm.Disposable,
      Emitter: esm.Emitter,
    });
  });

  it("exposes the same class surface in both formats", () => {
    for (const name of ["Disposable", "CompositeDisposable", "Emitter"]) {
      assert.deepEqual(ownNames(esm[name]), ownNames(commonjs[name]));
      assert.deepEqual(ownNames(esm[name].prototype), ownNames(commonjs[name].prototype));
    }
  });

  it("routes extensionless subpaths by module format", async () => {
    assert.equal(require(`${packageName}/lib/disposable`), commonjs.Disposable);
    assert.equal((await import(`${packageName}/lib/disposable`)).default, esm.Disposable);
  });

  for (const [format, load] of [
    ["CommonJS", async () => commonjs],
    ["ES modules", async () => esm],
  ]) {
    describe(format, () => {
      let eventKit;

      before(async () => {
        eventKit = await load();
      });

      afterEach(() => {
        eventKit.Emitter.exceptionHandlers.length = 0;
        eventKit.Emitter.dispatch = eventKit.Emitter.simpleDispatch;
      });

      it("provides idempotent duck-typed disposables", () => {
        let disposalCount = 0;
        const disposable = new eventKit.Disposable(() => disposalCount++);

        assert.equal(eventKit.Disposable.isDisposable(disposable), true);
        assert.equal(eventKit.Disposable.isDisposable({ dispose() {} }), true);
        assert.equal(eventKit.Disposable.isDisposable({}), false);

        disposable.dispose();
        disposable.dispose();

        assert.equal(disposalCount, 1);
        assert.equal(disposable.disposed, true);
        assert.equal(disposable.disposalAction, null);
      });

      it("groups, removes, clears, and disposes subscriptions", () => {
        const disposed = [];
        const first = new eventKit.Disposable(() => disposed.push("first"));
        const second = new eventKit.Disposable(() => disposed.push("second"));
        const third = new eventKit.Disposable(() => disposed.push("third"));
        const subscriptions = new eventKit.CompositeDisposable(first, second);

        subscriptions.remove(first);
        subscriptions.add(third);
        subscriptions.dispose();
        subscriptions.dispose();

        assert.deepEqual(disposed, ["second", "third"]);
        assert.equal(first.disposed, false);
        assert.equal(subscriptions.disposed, true);
      });

      it("rejects invalid subscriptions and remains inert after disposal", () => {
        const subscriptions = new eventKit.CompositeDisposable();
        assert.throws(() => subscriptions.add({}), TypeError);

        subscriptions.dispose();
        assert.doesNotThrow(() => subscriptions.add(new eventKit.Disposable()));
        assert.doesNotThrow(() => subscriptions.remove({}));
        assert.doesNotThrow(() => subscriptions.clear());
        assert.equal(subscriptions.disposables, null);
      });

      it("completes group cleanup before rethrowing an unchanged disposal failure", () => {
        const failure = Object.freeze(new Error("Resource failed"));
        const calls = [];
        const first = new eventKit.Disposable(() => {
          calls.push("first");
          assert.equal(subscriptions.disposables, null);
          subscriptions.dispose();
          throw failure;
        });
        const last = new eventKit.Disposable(() => calls.push("last"));
        const subscriptions = new eventKit.CompositeDisposable(first, last);

        let actual;
        try {
          subscriptions.dispose();
        } catch (error) {
          actual = error;
        }
        assert.equal(actual, failure);

        assert.deepEqual(calls, ["first", "last"]);
        assert.equal(first.disposed, true);
        assert.equal(last.disposed, true);
        assert.equal(subscriptions.disposables, null);
        assert.doesNotThrow(() => subscriptions.dispose());
      });

      it("reports multiple group cleanup errors in order with the first as cause", ({ mock }) => {
        const firstFailure = Object.freeze(new Error("First failed"));
        const lastFailure = new Error("Last failed");
        const clean = mock.fn();
        const subscriptions = new eventKit.CompositeDisposable(
          new eventKit.Disposable(() => {
            throw firstFailure;
          }),
          new eventKit.Disposable(clean),
          new eventKit.Disposable(() => {
            throw lastFailure;
          }),
        );
        let failure;
        try {
          subscriptions.dispose();
        } catch (error) {
          failure = error;
        }

        assert.equal(failure instanceof AggregateError, true);
        assert.deepEqual(failure.errors, [firstFailure, lastFailure]);
        assert.equal(failure.cause, firstFailure);
        assert.equal(clean.mock.callCount(), 1);
        assert.equal(subscriptions.disposables, null);
      });

      it("delivers ordered synchronous events and disposable subscriptions", () => {
        const emitter = new eventKit.Emitter();
        const received = [];
        const regular = emitter.on("change", (value) => received.push(`regular:${value}`));
        emitter.preempt("change", (value) => received.push(`preempt:${value}`));
        emitter.once("change", (value) => received.push(`once:${value}`));

        emitter.emit("change", 1);
        regular.dispose();
        emitter.emit("change", 2);

        assert.deepEqual(received, ["preempt:1", "regular:1", "once:1", "preempt:2"]);
        assert.equal(emitter.listenerCountForEventName("change"), 1);
        assert.deepEqual(emitter.getEventNames(), ["change"]);
      });

      it("uses an emission snapshot and rejects subscriptions after disposal", () => {
        const emitter = new eventKit.Emitter();
        const received = [];
        emitter.on("change", () => {
          received.push("existing");
          emitter.on("change", () => received.push("added"));
        });

        emitter.emit("change");
        assert.deepEqual(received, ["existing"]);

        emitter.dispose();
        assert.throws(
          () => emitter.on("change", () => {}),
          (error) => error instanceof Error && error.message === "Emitter has been disposed",
        );
      });

      it("routes handler exceptions only while an exception observer is present", () => {
        const emitter = new eventKit.Emitter();
        const errors = [];
        let continued = false;
        emitter.on("change", () => {
          throw new Error("broken handler");
        });
        emitter.on("change", () => {
          continued = true;
        });

        const subscription = eventKit.Emitter.onEventHandlerException((error) => {
          errors.push(error.message);
        });
        emitter.emit("change");

        assert.deepEqual(errors, ["broken handler"]);
        assert.equal(continued, true);

        subscription.dispose();
        assert.throws(
          () => emitter.emit("change"),
          (error) => error instanceof Error && error.message === "broken handler",
        );
      });

      it("waits for asynchronous handlers", async () => {
        const emitter = new eventKit.Emitter();
        const received = [];
        emitter.on("change", async (value) => {
          await Promise.resolve();
          received.push(value);
        });

        await emitter.emitAsync("change", "complete");

        assert.deepEqual(received, ["complete"]);
      });

      it("propagates asynchronous handler rejection", async () => {
        const emitter = new eventKit.Emitter();
        emitter.on("change", async () => {
          throw new Error("async failure");
        });

        await assert.rejects(
          emitter.emitAsync("change"),
          (error) => error instanceof Error && error.message === "async failure",
        );
      });

      it("waits for all started handlers before propagating the first rejection", async () => {
        const emitter = new eventKit.Emitter();
        const pending = Promise.withResolvers();
        const failing = Promise.withResolvers();
        const failure = new Error("first rejection");
        const received = [];
        emitter.on("change", () => {
          received.push("pending");
          return pending.promise;
        });
        emitter.on("change", () => {
          received.push("failing");
          return failing.promise;
        });

        let reported = false;
        const rejected = assert.rejects(
          emitter.emitAsync("change").catch((error) => {
            reported = true;
            throw error;
          }),
          (error) => error === failure,
        );
        failing.reject(failure);
        try {
          assert.deepEqual(received, ["pending", "failing"]);
          await new Promise(setImmediate);
          assert.equal(reported, false);
        } finally {
          pending.reject(new Error("second rejection"));
          await rejected;
        }
      });

      it("rejects a synchronous handler exception even with exception observers registered", async () => {
        const emitter = new eventKit.Emitter();
        const failure = new Error("sync failure");
        const errors = [];
        const received = [];
        const registration = eventKit.Emitter.onEventHandlerException((error) =>
          errors.push(error),
        );
        emitter.on("change", () => {
          emitter.clear();
          throw failure;
        });
        emitter.on("change", async (value) => {
          received.push(value);
          throw new Error("later failure");
        });

        try {
          await assert.rejects(
            emitter.emitAsync("change", "delivered"),
            (error) => error === failure,
          );
          assert.deepEqual(received, ["delivered"]);
          assert.deepEqual(errors, []);
        } finally {
          registration.dispose();
        }
      });
    });
  }

  it("keeps every ES module browser-safe", () => {
    const modulePaths = [
      "disposable.mjs",
      "composite-disposable.mjs",
      "emitter.mjs",
      "event-kit.mjs",
    ];

    for (const modulePath of modulePaths) {
      const source = fs.readFileSync(path.join(__dirname, "..", "lib", modulePath), "utf8");
      assert.doesNotMatch(source, /\brequire\s*\(/);
      assert.doesNotMatch(source, /\bmodule\.exports\b/);
      assert.doesNotMatch(source, /(?:from|import)\s+["']node:/);
      for (const match of source.matchAll(/from\s+["']([^"']+)["']/g)) {
        assert.match(match[1], /^\.\/.+\.mjs$/);
      }
    }
  });
});

function ownNames(value) {
  return Object.getOwnPropertyNames(value).sort();
}
