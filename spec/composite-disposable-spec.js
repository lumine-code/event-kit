const assert = require("node:assert/strict");
const { beforeEach, describe, it } = require("node:test");

const CompositeDisposable = require("../lib/composite-disposable");
const Disposable = require("../lib/disposable");

describe("CompositeDisposable", function () {
  let disposable1, disposable2, disposable3;

  beforeEach(function () {
    disposable1 = new Disposable();
    disposable2 = new Disposable();
    disposable3 = new Disposable();
  });

  it("can be constructed with multiple disposables", function () {
    const composite = new CompositeDisposable(disposable1, disposable2);
    composite.dispose();

    assert.equal(composite.disposed, true);
    assert.equal(disposable1.disposed, true);
    assert.equal(disposable2.disposed, true);
  });

  it("allows disposables to be added and removed", function () {
    const composite = new CompositeDisposable();
    composite.add(disposable1);
    composite.add(disposable2, disposable3);
    composite.delete(disposable1);
    composite.remove(disposable3);

    composite.dispose();

    assert.equal(composite.disposed, true);
    assert.equal(disposable1.disposed, false);
    assert.equal(disposable2.disposed, true);
    assert.equal(disposable3.disposed, false);
  });

  it("clears disposables without disposing them", function () {
    const composite = new CompositeDisposable(disposable1, disposable2);
    composite.clear();
    composite.dispose();

    assert.equal(composite.disposed, true);
    assert.equal(disposable1.disposed, false);
    assert.equal(disposable2.disposed, false);
  });

  it("has no effect once disposed", function () {
    const composite = new CompositeDisposable(disposable1);
    composite.dispose();

    // add/remove/clear must not throw on a disposed composite, and must not
    // resurrect the null disposables set.
    composite.add(disposable2);
    composite.remove(disposable1);
    composite.clear();

    assert.equal(composite.disposables, null);
    assert.equal(disposable2.disposed, false);
  });

  it("attempts every disposable and preserves one frozen failure unchanged", function ({ mock }) {
    const failure = Object.freeze(new Error("First resource failed"));
    const first = mock.fn(() => {
      throw failure;
    });
    const second = mock.fn();
    const composite = new CompositeDisposable({ dispose: first }, { dispose: second });

    let actual;
    try {
      composite.dispose();
    } catch (error) {
      actual = error;
    }
    assert.equal(actual, failure);

    assert.equal(first.mock.callCount(), 1);
    assert.equal(second.mock.callCount(), 1);
    assert.equal(composite.disposed, true);
    assert.equal(composite.disposables, null);
    assert.doesNotThrow(() => composite.dispose());
    assert.equal(first.mock.callCount(), 1);
    assert.equal(second.mock.callCount(), 1);
  });

  it("collects multiple failures in disposal order after attempting successful resources too", function () {
    const firstFailure = Object.freeze(new Error("First resource failed"));
    const lastFailure = new Error("Last resource failed");
    const disposed = [];
    const composite = new CompositeDisposable(
      {
        dispose() {
          disposed.push("first");
          throw firstFailure;
        },
      },
      { dispose: () => disposed.push("middle") },
      {
        dispose() {
          disposed.push("last");
          throw lastFailure;
        },
      },
    );
    let failure;
    try {
      composite.dispose();
    } catch (error) {
      failure = error;
    }

    assert.equal(failure instanceof AggregateError, true);
    assert.deepEqual(failure.errors, [firstFailure, lastFailure]);
    assert.equal(failure.cause, firstFailure);
    assert.deepEqual(disposed, ["first", "middle", "last"]);
    assert.equal(composite.disposables, null);
    assert.doesNotThrow(() => composite.dispose());
    assert.deepEqual(disposed, ["first", "middle", "last"]);
  });

  it("detaches the owned group before callbacks and remains inert during reentrant disposal", function () {
    const failure = new Error("Reentrant resource failed");
    const addedDuringCleanup = new Disposable();
    const disposed = [];
    let previousGroup;
    const first = new Disposable(() => {
      disposed.push("first");
      assert.equal(composite.disposed, true);
      assert.equal(composite.disposables, null);
      assert.equal(previousGroup.size, 0);
      composite.dispose();
      composite.add(addedDuringCleanup);
      composite.remove(second);
      composite.clear();
      throw failure;
    });
    const second = new Disposable(() => disposed.push("second"));
    const composite = new CompositeDisposable(first, second);
    previousGroup = composite.disposables;

    let actual;
    try {
      composite.dispose();
    } catch (error) {
      actual = error;
    }
    assert.equal(actual, failure);

    assert.deepEqual(disposed, ["first", "second"]);
    assert.equal(first.disposed, true);
    assert.equal(second.disposed, true);
    assert.equal(addedDuringCleanup.disposed, false);
    assert.equal(composite.disposables, null);
  });

  it("preserves a nested aggregate while still disposing the parent's remaining resources", function ({
    mock,
  }) {
    const firstFailure = new Error("Nested first failed");
    const secondFailure = new Error("Nested second failed");
    const parentFailure = new Error("Parent resource failed");
    const nested = new CompositeDisposable(
      {
        dispose: () => {
          throw firstFailure;
        },
      },
      {
        dispose: () => {
          throw secondFailure;
        },
      },
    );
    const disposed = mock.fn();
    const parent = new CompositeDisposable(
      nested,
      {
        dispose: () => {
          throw parentFailure;
        },
      },
      { dispose: disposed },
    );
    let failure;
    try {
      parent.dispose();
    } catch (error) {
      failure = error;
    }

    assert.equal(failure instanceof AggregateError, true);
    assert.equal(failure.errors[0] instanceof AggregateError, true);
    assert.deepEqual(failure.errors[0].errors, [firstFailure, secondFailure]);
    assert.equal(failure.errors[0].cause, firstFailure);
    assert.equal(failure.errors[1], parentFailure);
    assert.equal(failure.cause, failure.errors[0]);
    assert.equal(disposed.mock.callCount(), 1);
    assert.equal(nested.disposables, null);
    assert.equal(parent.disposables, null);
  });

  for (const failure of [undefined, null, false]) {
    it(`preserves a single ${String(failure)} exception without skipping cleanup`, function ({
      mock,
    }) {
      const disposed = mock.fn();
      const composite = new CompositeDisposable(
        {
          dispose: () => {
            throw failure;
          },
        },
        { dispose: disposed },
      );
      let thrown = false;
      let actual;
      try {
        composite.dispose();
      } catch (error) {
        thrown = true;
        actual = error;
      }

      assert.equal(thrown, true);
      assert.equal(actual, failure);
      assert.equal(disposed.mock.callCount(), 1);
      assert.equal(composite.disposables, null);
    });
  }

  describe("Adding non disposables", function () {
    it("throws a TypeError when undefined", function () {
      const composite = new CompositeDisposable();
      const nonDisposable = undefined;
      assert.throws(() => composite.add(nonDisposable), TypeError);
    });

    it("throws a TypeError when object missing .dispose()", function () {
      const composite = new CompositeDisposable();
      const nonDisposable = {};
      assert.throws(() => composite.add(nonDisposable), TypeError);
    });

    it("throws a TypeError when object with non-function dispose", function () {
      const composite = new CompositeDisposable();
      const nonDisposable = { dispose: "not a function" };
      assert.throws(() => composite.add(nonDisposable), TypeError);
    });

    it("throws a TypeError when constructed with one", function () {
      assert.throws(() => new CompositeDisposable({}), TypeError);
    });
  });
});
