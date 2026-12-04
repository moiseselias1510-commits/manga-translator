// src/queue.js — fila de tarefas com pausar/continuar/cancelar e cancelamento
// que também interrompe esperas em andamento (o motivo de "Cancelar" não
// responder durante a tradução).
// Sem SharedArrayBuffer (GitHub Pages não define COOP/COEP): só mensagens e flags.

export class CancelledError extends Error {
  constructor() {
    super("cancelled");
    this.name = "CancelledError";
  }
}

export class TaskQueue {
  constructor() {
    this.paused = false;
    this.cancelled = false;
    this._waiters = [];
    this._aborters = new Set();
  }

  pause() { this.paused = true; }

  resume() {
    this.paused = false;
    const waiters = this._waiters;
    this._waiters = [];
    for (const wake of waiters) wake();
  }

  /** Cancela: acorda quem está pausado E aborta esperas de worker em curso. */
  cancel() {
    this.cancelled = true;
    this.resume();
    for (const abort of [...this._aborters]) {
      try { abort(new CancelledError()); } catch {}
    }
    this._aborters.clear();
  }

  reset() {
    this.cancelled = false;
    this.paused = false;
    this._waiters = [];
    this._aborters.clear();
  }

  get isCancelled() { return this.cancelled; }

  throwIfCancelled() { if (this.cancelled) throw new CancelledError(); }

  /** Espera enquanto pausado; lança CancelledError se cancelado. */
  async gate() {
    this.throwIfCancelled();
    if (!this.paused) return;
    await new Promise(resolve => this._waiters.push(resolve));
    this.throwIfCancelled();
  }

  /**
   * Registra uma promessa que deve ser abortada quando cancel() for chamado.
   * Usado para não ficar preso esperando um Worker que nunca responde.
   */
  race(promise) {
    this.throwIfCancelled();
    return new Promise((resolve, reject) => {
      const abort = err => reject(err);
      this._aborters.add(abort);
      const done = fn => value => { this._aborters.delete(abort); fn(value); };
      promise.then(done(resolve), done(reject));
      if (this.cancelled) abort(new CancelledError());
    });
  }
}
