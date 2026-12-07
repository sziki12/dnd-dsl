import { ReminderClock } from './reminder-clock';

const reminder = (id: string, fireAtRound: number) =>
    ({ id, label: id, severity: 'info', createdAtRound: 0, fireAtRound }) as any;

describe('ReminderClock', () => {
    it('moves only the due reminders into fired when time advances', () => {
        const clock = new ReminderClock();
        clock.reminders = [reminder('soon', 5), reminder('later', 20)];

        const fired = clock.advance(10);

        expect(clock.now).toBe(10);
        expect(fired.map(f => f.id)).toEqual(['soon']);
        expect(fired[0]).toMatchObject({ firedAtRound: 10, effectRan: false });
        expect(clock.reminders.map(r => r.id)).toEqual(['later']);
        expect(clock.fired).toEqual(fired);
    });

    it('acks one fired reminder and reports a missing one', () => {
        const clock = new ReminderClock();
        clock.reminders = [reminder('a', 1)];
        clock.advance(1);

        expect(clock.ack('a')).toBe(true);
        expect(clock.ack('a')).toBe(false);
        expect(clock.fired).toEqual([]);
    });

    it('resets to the start', () => {
        const clock = new ReminderClock();
        clock.reminders = [reminder('a', 1)];
        clock.advance(3);
        clock.reset();

        expect([clock.now, clock.reminders, clock.fired]).toEqual([0, [], []]);
    });
});
