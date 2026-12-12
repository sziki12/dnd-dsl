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
   * Moves the clock to the earliest reminder due by `until` and fires every reminder of that round, in
   * scheduling order (effectRan starts false: CommandService flips it after running the effect, since only
   * it has interpreter access). Returns nothing, and leaves the clock alone, when none is due.
   */
  fireNext(until: number): FiredReminder[] {
    const due = this.reminders.filter(r => r.fireAtRound <= until);
    if (due.length === 0) return [];
    const round = Math.min(...due.map(r => r.fireAtRound));
    this.now = Math.max(this.now, round);
    const batch = due.filter(r => r.fireAtRound === round);
    this.reminders = this.reminders.filter(r => !batch.includes(r));
    const justFired: FiredReminder[] = batch.map(r => ({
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
