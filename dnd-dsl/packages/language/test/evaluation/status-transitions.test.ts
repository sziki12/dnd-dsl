import { describe, expect, test } from "vitest";
import {
    OBJECTIVE_STATUSES,
    QUEST_STATUSES,
    STATUS_VARIABLE,
    objectiveStatusPath,
    questStatusPath,
    statusOrDefault,
    statusTransition,
    type StatusAction,
    type StatusTransition,
} from "../../src/evaluation/dnd-dsl-status.js";

const ACTIONS: StatusAction[] = ["enable", "accept", "complete", "fail"];

// Every (action, status) pair that applies; anything not listed must be a no-op.
const QUEST_APPLIES: Record<string, StatusTransition> = {
    "enable:Unavailable": { to: "Available" },
    "accept:Available": { to: "Started" },
    "complete:Started": { to: "Completed", runs: "completed" },
    "fail:Started": { to: "Failed", runs: "failed" },
};
const OBJECTIVE_APPLIES: Record<string, StatusTransition> = {
    "complete:Incomplete": { to: "Completed", runs: "completed" },
    "fail:Incomplete": { to: "Failed", runs: "failed" },
};

describe("statusTransition - quest", () => {
    for (const action of ACTIONS) {
        for (const status of QUEST_STATUSES) {
            const expected = QUEST_APPLIES[`${action}:${status}`];
            test(`${action} on ${status} ${expected ? `-> ${expected.to}` : "is a no-op"}`, () => {
                expect(statusTransition("quest", action, status)).toEqual(expected);
            });
        }
    }

    test("only a Started quest can succeed or fail, and `accept` needs Available", () => {
        expect(statusTransition("quest", "complete", "Available")).toBeUndefined();
        expect(statusTransition("quest", "fail", "Unavailable")).toBeUndefined();
        expect(statusTransition("quest", "accept", "Unavailable")).toBeUndefined();
    });

    test("a finished quest accepts nothing", () => {
        for (const finished of ["Completed", "Failed"]) {
            for (const action of ACTIONS) {
                expect(statusTransition("quest", action, finished)).toBeUndefined();
            }
        }
    });
});

describe("statusTransition - objective", () => {
    for (const action of ACTIONS) {
        for (const status of OBJECTIVE_STATUSES) {
            const expected = OBJECTIVE_APPLIES[`${action}:${status}`];
            test(`${action} on ${status} ${expected ? `-> ${expected.to}` : "is a no-op"}`, () => {
                expect(statusTransition("objective", action, status)).toEqual(expected);
            });
        }
    }

    test("there is no `accept` or `enable` for an objective", () => {
        for (const status of OBJECTIVE_STATUSES) {
            expect(statusTransition("objective", "accept", status)).toBeUndefined();
            expect(statusTransition("objective", "enable", status)).toBeUndefined();
        }
    });
});

describe("statusOrDefault", () => {
    test("keeps a stored string and falls back to the kind's default otherwise", () => {
        expect(statusOrDefault("quest", "Started")).toBe("Started");
        expect(statusOrDefault("quest", undefined)).toBe("Unavailable");
        expect(statusOrDefault("objective", undefined)).toBe("Incomplete");
        expect(statusOrDefault("objective", 3)).toBe("Incomplete");
    });
});

describe("statusTransition - a Status that was never seeded", () => {
    test("a missing or non-string current value counts as the default", () => {
        expect(statusTransition("quest", "accept", undefined)).toBeUndefined(); // Unavailable
        expect(statusTransition("objective", "complete", undefined)).toEqual({ to: "Completed", runs: "completed" });
        expect(statusTransition("objective", "fail", 42)).toEqual({ to: "Failed", runs: "failed" });
    });
});

describe("status paths", () => {
    test("a quest's Status lives under its quest segment", () => {
        expect(questStatusPath("Rising Dead")).toEqual([
            { kind: "quest", name: "Rising Dead" },
            { kind: "variable", target: STATUS_VARIABLE },
        ]);
    });

    test("an objective's Status carries its parent quest's name", () => {
        expect(objectiveStatusPath("Rising Dead", "Find the tomb")).toEqual([
            { kind: "objective", questName: "Rising Dead", name: "Find the tomb" },
            { kind: "variable", target: STATUS_VARIABLE },
        ]);
    });
});
