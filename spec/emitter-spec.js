const assert = require("node:assert/strict");
const { afterEach, describe, it } = require("node:test");

const Emitter = require("../lib/emitter");

describe("Emitter", function () {
  afterEach(function () {
    // The exception handlers and the dispatch they select live on the class, so
    // a spec that leaves one registered would change how every later spec
    // dispatches.
    Emitter.exceptionHandlers.length = 0;
    Emitter.dispatch = Emitter.simpleDispatch;
  });

  it("invokes the observer when the named event is emitted until disposed", function () {
    const emitter = new Emitter();

    const fooEvents = [];
    const barEvents = [];

    const sub1 = emitter.on("foo", (value) => fooEvents.push(["a", value]));
    const sub2 = emitter.on("bar", (value) => barEvents.push(["b", value]));
    emitter.preempt("bar", (value) => barEvents.push(["c", value]));

    emitter.emit("foo", 1);
    emitter.emit("foo", 2);
    emitter.emit("bar", 3);

    sub1.dispose();

    emitter.emit("foo", 4);
    emitter.emit("bar", 5);

    sub2.dispose();

    emitter.emit("bar", 6);

    assert.deepEqual(fooEvents, [
      ["a", 1],
      ["a", 2],
    ]);
    assert.deepEqual(barEvents, [
      ["c", 3],
      ["b", 3],
      ["c", 5],
      ["b", 5],
      ["c", 6],
    ]);
  });

  it("throws an exception when subscribing with a callback that isn't a function", function () {
    const emitter = new Emitter();
    assert.throws(() => emitter.on("foo", null));
    assert.throws(() => emitter.on("foo", "a"));
  });

  it("throws an exception when subscribing on a disposed emitter", function () {
    const emitter = new Emitter();
    emitter.dispose();
    assert.throws(
      () => emitter.on("foo", function () {}),
      (error) => error instanceof Error && error.message === "Emitter has been disposed",
    );
  });

  it("can register a function more than once, and therefore will call it multiple times", function () {
    const emitter = new Emitter();
    let callCount = 0;
    const fn = () => callCount++;

    emitter.on("foo", fn);
    emitter.on("foo", fn);
    emitter.emit("foo");

    assert.deepEqual(callCount, 2);
  });

  it("allows all subscribers to be cleared out at once", function () {
    const emitter = new Emitter();
    const events = [];

    emitter.on("foo", (value) => events.push(["a", value]));
    emitter.preempt("foo", (value) => events.push(["b", value]));
    emitter.clear();

    emitter.emit("foo", 1);
    emitter.emit("foo", 2);
    assert.deepEqual(events, []);
  });

  it("does not call handlers added during an emit for that same emit", function () {
    const emitter = new Emitter();
    const events = [];
    let added = false;

    emitter.on("foo", function () {
      events.push("first");
      if (!added) {
        added = true;
        emitter.on("foo", () => events.push("added-during-emit"));
      }
    });

    // The handler registered above joins the list, but not the copy this emit
    // is already iterating.
    emitter.emit("foo");
    assert.deepEqual(events, ["first"]);

    emitter.emit("foo");
    assert.deepEqual(events, ["first", "first", "added-during-emit"]);
  });

  it("allows the listeners to be inspected", function () {
    const emitter = new Emitter();

    const disposable1 = emitter.on("foo", function () {});
    assert.deepEqual(emitter.getEventNames(), ["foo"]);
    assert.equal(emitter.listenerCountForEventName("foo"), 1);
    assert.equal(emitter.listenerCountForEventName("bar"), 0);
    assert.equal(emitter.getTotalListenerCount(), 1);

    const disposable2 = emitter.on("bar", function () {});
    assert.deepEqual(emitter.getEventNames(), ["foo", "bar"]);
    assert.equal(emitter.listenerCountForEventName("foo"), 1);
    assert.equal(emitter.listenerCountForEventName("bar"), 1);
    assert.equal(emitter.getTotalListenerCount(), 2);

    emitter.preempt("foo", function () {});
    assert.deepEqual(emitter.getEventNames(), ["foo", "bar"]);
    assert.equal(emitter.listenerCountForEventName("foo"), 2);
    assert.equal(emitter.listenerCountForEventName("bar"), 1);
    assert.equal(emitter.getTotalListenerCount(), 3);

    disposable1.dispose();
    assert.deepEqual(emitter.getEventNames(), ["foo", "bar"]);
    assert.equal(emitter.listenerCountForEventName("foo"), 1);
    assert.equal(emitter.listenerCountForEventName("bar"), 1);
    assert.equal(emitter.getTotalListenerCount(), 2);

    disposable2.dispose();
    assert.deepEqual(emitter.getEventNames(), ["foo"]);
    assert.equal(emitter.listenerCountForEventName("foo"), 1);
    assert.equal(emitter.listenerCountForEventName("bar"), 0);
    assert.equal(emitter.getTotalListenerCount(), 1);

    emitter.clear();
    assert.equal(emitter.getTotalListenerCount(), 0);
  });

  describe("::once", function () {
    it("only invokes the handler once", function () {
      const emitter = new Emitter();
      let firedCount = 0;
      emitter.once("foo", () => (firedCount += 1));
      emitter.emit("foo");
      emitter.emit("foo");
      assert.equal(firedCount, 1);
    });

    it("invokes the handler with the emitted value", function () {
      const emitter = new Emitter();
      let emittedValue = null;
      emitter.once("foo", (value) => (emittedValue = value));
      emitter.emit("foo", "bar");
      assert.equal(emittedValue, "bar");
    });
  });

  describe("dispose", function () {
    it("disposes of all listeners", function () {
      const emitter = new Emitter();
      const disposable1 = emitter.on("foo", function () {});
      const disposable2 = emitter.once("foo", function () {});
      emitter.dispose();
      assert.equal(disposable1.disposed, true);
      assert.equal(disposable2.disposed, true);
    });

    it("doesn't keep track of disposed disposables", function () {
      const emitter = new Emitter();
      const disposable = emitter.on("foo", function () {});
      assert.equal(emitter.subscriptions.disposables.size, 1);
      disposable.dispose();
      assert.equal(emitter.subscriptions.disposables.size, 0);
    });
  });

  describe("when a handler throws an exception", function () {
    describe("when no exception handlers are registered on Emitter", function () {
      it("throws exceptions as normal, stopping subsequent handlers from firing", function () {
        const emitter = new Emitter();
        let handler2Fired = false;

        emitter.on("foo", function () {
          throw new Error();
        });
        emitter.on("foo", () => (handler2Fired = true));

        assert.throws(() => emitter.emit("foo"));
        assert.equal(handler2Fired, false);
      });
    });

    describe("when exception handlers are registered on Emitter", function () {
      it("invokes the exception handlers in the order they were registered and continues to fire subsequent event handlers", function () {
        const emitter = new Emitter();
        let handler2Fired = false;

        emitter.on("foo", function () {
          throw new Error("bar");
        });
        emitter.on("foo", () => (handler2Fired = true));

        let errorHandlerInvocations = [];
        const disposable1 = Emitter.onEventHandlerException(function (error) {
          assert.equal(error.message, "bar");
          errorHandlerInvocations.push(1);
        });

        const disposable2 = Emitter.onEventHandlerException(function (error) {
          assert.equal(error.message, "bar");
          errorHandlerInvocations.push(2);
        });

        emitter.emit("foo");

        assert.deepEqual(errorHandlerInvocations, [1, 2]);
        assert.equal(handler2Fired, true);

        errorHandlerInvocations = [];
        handler2Fired = false;

        disposable1.dispose();
        emitter.emit("foo");
        assert.deepEqual(errorHandlerInvocations, [2]);
        assert.equal(handler2Fired, true);

        errorHandlerInvocations = [];
        handler2Fired = false;

        disposable2.dispose();
        assert.throws(() => emitter.emit("foo"));
        assert.deepEqual(errorHandlerInvocations, []);
        assert.equal(handler2Fired, false);
      });
    });
  });

  describe("::emitAsync", function () {
    it("resolves when all of the promises returned by handlers have resolved", async function () {
      const emitter = new Emitter();

      let resolveHandler1 = null;
      let resolveHandler3 = null;
      emitter.on("foo", () => new Promise((resolve) => (resolveHandler1 = resolve)));
      emitter.on("foo", function () {});
      emitter.on("foo", () => new Promise((resolve) => (resolveHandler3 = resolve)));

      const promise = emitter.emitAsync("foo");

      resolveHandler3();
      resolveHandler1();

      assert.equal(await promise, undefined);
    });

    it("rejects if a handler fails and the remaining handlers succeed", async function () {
      const emitter = new Emitter();

      let rejectHandler1 = null;
      let resolveHandler3 = null;
      emitter.on("foo", () => new Promise((resolve, reject) => (rejectHandler1 = reject)));
      emitter.on("foo", function () {});
      emitter.on("foo", () => new Promise((resolve) => (resolveHandler3 = resolve)));

      const promise = emitter.emitAsync("foo");

      rejectHandler1(new Error("Something bad happened"));
      resolveHandler3();

      await assert.rejects(
        promise,
        (error) => error instanceof Error && error.message === "Something bad happened",
      );
    });

    it("resolves when the event has no handlers", async function () {
      const emitter = new Emitter();
      assert.equal(await emitter.emitAsync("nobody-listening"), undefined);
    });
  });
});
