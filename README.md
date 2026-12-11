# event-kit

Provides Emitter, Disposable, and CompositeDisposable event primitives.

Fork of [pulsar-edit/event-kit](https://github.com/pulsar-edit/event-kit).

These are the building blocks applications and packages use to expose evented APIs: a subscription hands back a `Disposable`, related subscriptions are grouped into a `CompositeDisposable`, and a class that wants to notify observers keeps an `Emitter`. CommonJS remains the default entry point; the package also provides native browser-safe ES modules.

## Features

- **Disposable**: wraps a disposal action that runs at most once, and dereferences it afterward.
- **Composite disposal**: aggregates any number of disposables so a whole subscription group tears down together.
- **Duck-typed contract**: `Disposable.isDisposable()` accepts any object with a `dispose()` method, so disposables cross package boundaries without sharing a class.
- **Emitter**: registers handlers by event name and returns a disposable for each subscription.
- **Ordered delivery**: `preempt()` puts a handler ahead of the ones already registered, and `once()` unsubscribes after the first call.
- **Async emission**: `emitAsync()` starts all handlers in parallel and waits for them to settle. If a handler throws or returns a rejected promise, the emission rejects with the first failure after all handlers finish.
- **Exception handling**: `Emitter.onEventHandlerException()` reports synchronous exceptions from `emit()` while allowing the remaining handlers to run.

## Installation

```sh
npm install @lumine-code/event-kit
```

## Usage

CommonJS:

```js
const { Emitter, CompositeDisposable } = require("@lumine-code/event-kit");

class User {
  constructor() {
    this.emitter = new Emitter();
  }

  onDidChangeName(callback) {
    return this.emitter.on("did-change-name", callback);
  }

  setName(name) {
    if (name !== this.name) {
      this.name = name;
      this.emitter.emit("did-change-name", name);
    }
    return this.name;
  }

  destroy() {
    this.emitter.dispose();
  }
}

const subscriptions = new CompositeDisposable();
const user = new User();
subscriptions.add(user.onDidChangeName((name) => console.log(name)));

// Unsubscribes every handler added to the composite.
subscriptions.dispose();
```

ES modules expose the same API:

```js
import { CompositeDisposable, Emitter } from "@lumine-code/event-kit";
```

## Contributing

Got ideas to make this package better, found a bug, or want to help add new features? Just drop your thoughts on GitHub. Any feedback is welcome!
