import { describe, expect, test } from "vitest";
import { durationToRounds, formatClock, type ClockUnit } from "../../src/evaluation/dnd-dsl-clock.js";

describe('durationToRounds / formatClock', () => {

    test.each<[number, ClockUnit, number]>([
        [1, 'round', 1],
        [3, 'rounds', 3],
        [1, 'minute', 10],
        [2, 'minutes', 20],
        [1, 'hour', 600],
        [2, 'hours', 1200],
        [1, 'day', 14400],
        [2, 'days', 28800],
    ])('%i %s -> %i rounds', (amount, unit, expectedRounds) => {
        expect(durationToRounds(amount, unit)).toBe(expectedRounds);
    });

    test('formatClock round-trips a day', () => {
        const rounds = durationToRounds(1, 'day');
        expect(formatClock(rounds)).toEqual({ totalRounds: 14400, days: 1, hours: 0, minutes: 0, rounds: 0 });
    });

    test('formatClock splits a mixed value across all four fields', () => {
        const total = durationToRounds(2, 'days') + durationToRounds(3, 'hours') + durationToRounds(5, 'minutes') + 7;
        expect(formatClock(total)).toEqual({ totalRounds: total, days: 2, hours: 3, minutes: 5, rounds: 7 });
    });

});
