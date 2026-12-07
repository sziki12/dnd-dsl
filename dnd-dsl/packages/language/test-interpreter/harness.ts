import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import { createDndDslServices } from "@dnd-language/index.js";
import { registerBuiltinDocument } from "@dnd-language/builtin-documents.js";
import { spliceOverlayValue } from "@dnd-language/evaluation/dnd-dsl-overlay.js";
import { evaluateSerializedExpression } from "@dnd-language/evaluation/dnd-dsl-value-evaluator.js";
import { stringifyNode } from "@dnd-cli/main.js";
import { LangiumInterpreterService } from "../../../../dnd-dsl-backend/src/langium-interpreter/langium-interpreter.service";

// Shared helpers for the *.interp.ts files. See vitest.interpreter.config.ts.

export const interpreter = new LangiumInterpreterService();

/**
 * Parses a world (failing on any parse/link/validation error) and serializes it the way WorldStateService serves it.
 * Fresh services per call: an objective is not in its document's local scope, so its name resolves through the
 * global index, where a document from an earlier test would shadow this one.
 */
export async function loadWorld(source: string) {
    const services = createDndDslServices(EmptyFileSystem);
    await registerBuiltinDocument(services.shared);
    const document = await parseHelper<any>(services.DndDsl)(source, { validation: true });
    const problems = [
        ...document.parseResult.parserErrors.map((e: any) => e.message),
        ...(document.diagnostics ?? []).filter((d: any) => d.severity === 1).map((d: any) => d.message),
    ];
    if (problems.length) throw new Error("fixture problems: " + problems.join(" | "));
    const model = document.parseResult.value;
    const worldState = JSON.parse(stringifyNode(model, services.DndDsl));
    return { model, worldState, services };
}

export function newCtx(model: any, worldState: any): any {
    return {
        scope: {}, worldState, clock: 0, reminders: [], model,
        pendingOverlayWrites: [], triggeredEvents: new Set(), firedReminders: [], events: [],
        changeHandlers: new Map(), triggerHandlers: new Map(), firedHandlers: new Set(),
    };
}

/** What CommandService.flushPendingWrites + WorldStateService.setOverlayEntry do. */
export function flush(ctx: any, worldState: any) {
    for (const w of ctx.pendingOverlayWrites) {
        if (!spliceOverlayValue(worldState, w.path, w.value)) throw new Error("not written: " + JSON.stringify(w.path));
    }
}

const entities = (worldState: any, kind: "quest" | "objective") =>
    kind === "quest" ? worldState.World.quests : worldState.World.quests.flatMap((q: any) => q.objectives);

/** Evaluated, because until the first write the default is still the declaration's own `StringVal`. */
export const statusOf = (worldState: any, kind: "quest" | "objective", name: string): string =>
    evaluateSerializedExpression(worldState, entities(worldState, kind).find((n: any) => n.name === name).variables.find((v: any) => v.target === "Status").value) as string;

export const setStatus = (worldState: any, kind: "quest" | "objective", name: string, value: string) => {
    entities(worldState, kind).find((n: any) => n.name === name).variables.find((v: any) => v.target === "Status").value = value;
};

export const setVariable = (worldState: any, location: string, variable: string, value: unknown) => {
    const loc = worldState.World.locations.find((l: any) => l.name === location);
    loc.variables.find((v: any) => v.target === variable).value = value;
};

/** The variable's current value, whether it still holds its source expression or an overlaid primitive. */
export const variableOf = (worldState: any, location: string, variable: string) =>
    evaluateSerializedExpression(worldState, worldState.World.locations.find((l: any) => l.name === location).variables.find((v: any) => v.target === variable).value);

/** `quest Q.Status=Started`-style summary of a context's queued writes, in order. A sublocation shows its parents: `location A > B.Var=1`. */
export function writesOf(ctx: any): string[] {
    return ctx.pendingOverlayWrites.map((w: any) => {
        const head = w.path[0];
        const locations: string[] = [];
        for (const segment of w.path) {
            if (segment.kind !== "location") break;
            locations.push(segment.name);
        }
        const owner = head.kind === "objective" ? `objective ${head.name}` : head.kind === "location" ? `location ${locations.join(" > ")}` : `${head.kind} ${head.name}`;
        return `${owner}.${w.path[w.path.length - 1].target}=${w.value}`;
    });
}
