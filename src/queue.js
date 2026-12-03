// src/queue.js — fila de tarefas com pausar/continuar/cancelar.
// Sem SharedArrayBuffer (GitHub Pages não define COOP/COEP): só mensagens e flags locais.

export class TaskQueue {
  constructor() { this.paused = false; this.cancelled = false; this._waiters = []; }

  pause() { this.paused = true; }
  resume() { this.paused = false; this._waiters.forEach(w => w()); this._waiters = []; }
  cancel() { this.cancelled = true; this.resume(); }

  /** Aguarda até que a fila não esteja pausada. Lança erro se cancelada. */
  async gate() {
    while (this.paused && !this.cancelled) {
      await new Promise(r => this._waiters.push(r));
    }
    if (this.cancelled) throw new Error("cancelled");
  }

  throwIfCancelled() { if (this.cancelled) throw new Error("cancelled"); }
}
