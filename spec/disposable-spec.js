const assert = require("node:assert/strict");
const { describe, it } = require("node:test");

const Disposable = require("../lib/disposable");

describe("Disposable", function () {
  it("does not try to execute disposalAction when it is not a function", function () {
    const disposalAction = {};
    const disposable = new Disposable(disposalAction);
    assert.equal(disposable.disposalAction, disposalAction);

    disposable.dispose();
    assert.equal(disposable.disposalAction, null);
  });

  it("dereferences the disposalAction once dispose() is invoked", function ({ mock }) {
    const disposalAction = mock.fn();
    const disposable = new Disposable(disposalAction);
    assert.equal(disposable.disposalAction, disposalAction);

    disposable.dispose();
    assert.equal(disposalAction.mock.callCount(), 1);
    assert.equal(disposable.disposalAction, null);

    disposable.dispose();
    assert.equal(disposalAction.mock.callCount(), 1);
  });

  it("can be extended by a subclass", function () {
    class MyDisposable extends Disposable {}

    let actionCalled = false;
    const disposable = new MyDisposable(() => {
      actionCalled = true;
    });
    disposable.dispose();
    assert.equal(actionCalled, true);
  });

  describe(".isDisposable(object)", function () {
    it("true if the object implements the ::dispose function", function () {
      assert.equal(Disposable.isDisposable(new Disposable(function () {})), true);
      assert.equal(Disposable.isDisposable({ dispose() {} }), true);

      assert.equal(Disposable.isDisposable(null), false);
      assert.equal(Disposable.isDisposable(undefined), false);
      assert.equal(Disposable.isDisposable({ foo() {} }), false);
      assert.equal(Disposable.isDisposable({ dispose: 1 }), false);
    });
  });
});
