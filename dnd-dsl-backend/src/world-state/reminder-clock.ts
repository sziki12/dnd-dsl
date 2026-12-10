import type { FiredReminder, ScheduledReminder } from '@dnd-language/evaluation/dnd-dsl-reminders.js';

/** The game clock (in rounds) with its scheduled and already fired reminders. */
export class ReminderClock {
  now = 0;
  reminders: ScheduledReminder[] = [];
  fired: FiredReminder[] = [];

  reset(): void {
    this.now = 0;
    this.reminders = [];
    this.fired = [];
  }

  /**
   * Advances the clock and moves every now-due reminder into `fired` (effectRan starts false:
   * CommandService flips it after running the effect, since only it has interpreter access).
   * Returns the newly fired ones.
   */
  advance(deltaRounds: number): FiredReminder[] {
    this.now += deltaRounds;
    const due = this.reminders.filter(r => r.fireAtRound <= this.now);
    this.reminders = this.reminders.filter(r => r.fireAtRound > this.now);
    const justFired: FiredReminder[] = due.map(r => ({
      id: r.id,
      label: r.label,
      severity: r.severity,
      createdAtRound: r.createdAtRound,
      pin: r.pin,
      bodyLocator: r.bodyLocator,
      locals: r.locals,
      firedAtRound: this.now,
      effectRan: false,
    }));
    this.fired.push(...justFired);
    return justFired;
  }

  /** Appends reminders that fired outside a clock tick (a `remind` with no `after`). */
  addFired(fired: FiredReminder[]): void {
    this.fired.push(...fired);
  }

  /** Removes one fired reminder. Returns whether it was found. */
  ack(id: string): boolean {
    const index = this.fired.findIndex(r => r.id === id);
    if (index < 0) return false;
    this.fired.splice(index, 1);
    return true;
  }
}
