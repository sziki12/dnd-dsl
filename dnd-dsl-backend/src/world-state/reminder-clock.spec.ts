import { ReminderClock } from './reminder-clock';

const reminder = (id: string, fireAtRound: number) =>
    ({ id, label: id, severity: 'info', createdAtRound: 0, fireAtRound }) as any;

describe('ReminderClock', () => {
    it('fires the earliest due round only, and moves the clock to it', () => {
        const clock = new ReminderClock();
        clock.reminders = [reminder('later', 20), reminder('soon', 5), reminder('past', 30)];

        const fired = clock.fireNext(25);

        expect(clock.now).toBe(5);
        expect(fired.map(f => f.id)).toEqual(['soon']);
        expect(fired[0]).toMatchObject({ firedAtRound: 5, effectRan: false });
        expect(clock.reminders.map(r => r.id)).toEqual(['later', 'past']);
        expect(clock.fired).toEqual(fired);
    });

    it('fires one round after the other in due order, equal times together in scheduling order', () => {
        const clock = new ReminderClock();
        clock.reminders = [reminder('day', 14400), reminder('hour', 600), reminder('hour-too', 600)];

        expect(clock.fireNext(14400).map(f => f.id)).toEqual(['hour', 'hour-too']);
        expect(clock.fireNext(14400).map(f => f.id)).toEqual(['day']);
        expect(clock.fireNext(14400)).toEqual([]);
        expect(clock.now).toBe(14400);
    });

    it('leaves the clock alone when nothing is due', () => {
        const clock = new ReminderClock();
        clock.now = 3;
        clock.reminders = [reminder('a', 50)];

        expect(clock.fireNext(10)).toEqual([]);
        expect(clock.now).toBe(3);
    });

    it('acks one fired reminder and reports a missing one', () => {
        const clock = new ReminderClock();
        clock.reminders = [reminder('a', 1)];
        clock.fireNext(1);

        expect(clock.ack('a')).toBe(true);
        expect(clock.ack('a')).toBe(false);
        expect(clock.fired).toEqual([]);
    });

    it('resets to the start', () => {
        const clock = new ReminderClock();
        clock.reminders = [reminder('a', 1)];
        clock.fireNext(3);
        clock.reset();

        expect([clock.now, clock.reminders, clock.fired]).toEqual([0, [], []]);
    });
});
