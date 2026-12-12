import type { AstNode } from 'langium';
import { Model, OnBlock } from '@dnd-language/index.js';
import { type ForeignWorlds } from '@dnd-language/evaluation/dnd-dsl-foreign.js';
import { nodeToStatePath, type OwningObject, type StatePath } from '@dnd-language/evaluation/dnd-dsl-state-path.js';
import type { SerializedModel } from '@dnd-language/evaluation/dnd-dsl-serialized-types.js';
import { type FiredReminder, type ScheduledReminder } from '@dnd-language/evaluation/dnd-dsl-reminders.js';

export type RuntimeScope = Record<string, any>;

/** How many handler / quest-block frames may nest before it is treated as a loop. */
export const MAX_CASCADE_DEPTH = 50;

/** 
 * A `print` or a persistent write, recorded in `EvalContext.events` in the order it ran
 **/
export type InterpreterEvent =
    | { kind: 'print'; value: unknown; depth: number }
    | { kind: 'write'; path: StatePath; value: unknown; depth: number }
    | { kind: 'trigger'; eventName: string; depth: number }
    | { kind: 'handler'; label: string; depth: number }
    | { kind: 'warning'; message: string; expression: string; at?: string; depth: number };

/**
 * `worldState` is the current, overlay-applied JSON world state (WorldStateService.getWorldState()), used to resolve persistent RefChain-s
 * `scope` is the local/function runtime scope
 * `clock`/`reminders` back RemindStatement scheduling
 * `model` is the loaded live AST
 * `pendingOverlayWrites` collects entity-variable
 *  writes from `set` / assignment for the caller to flush
 * `triggeredEvents` guards against `trigger` recursion
 * `firedReminders` collects `remind` statements with no `after` clause, which fire the instant they run rather than entering the time queue
 * `events` collects `print`s and writes, in execution order, for the caller to surface.
 */
export type EvalContext = {
    scope: RuntimeScope;
    worldState: SerializedModel;
    clock: number;
    reminders: ScheduledReminder[];
    model?: Model;
    pendingOverlayWrites?: { path: StatePath; value: unknown }[];
    triggeredEvents?: Set<string>;
    firedReminders?: FiredReminder[];
    events?: InterpreterEvent[];
    changeHandlers?: Map<string, OnBlock[]>;
    triggerHandlers?: Map<string, OnBlock[]>;
    firedHandlers?: Set<OnBlock>;
    handlerDepth?: number;
    thisEntity?: OwningObject;
    parentEntity?: OwningObject;
    /** The other worlds of the adventure this world reads. */
    foreign?: ForeignWorlds;
    /** `file:line` (or `script:line`) of a node, for warnings. */
    locate?: (node: AstNode) => string | undefined;
    /** The nodes that already warned during this command. */
    warnedNodes?: Set<AstNode>;
    /** Set while the automatic quest pass runs; it runs after every command. */
    questRecheck?: boolean;
    /** The quest pass's warnings already shown since the world loaded, so a broken condition is reported once. */
    knownRecheckWarnings?: Set<string>;
};

export class ReturnSignal {
    constructor(public readonly value: any) {}
}

/**
 * What a `for x in <collection> do ... end` loop variable is bound to for one
 * ENTITY-collection element (npc/location/quest/objective/sublocation - anything with
 * its own `.variables`). Deliberately just a StatePath, not a live AST node reference:
 * the element is a real, normally-positioned node, so `nodeToStatePath` on it already
 * produces the correct persistent address - no new addressing scheme needed, and no
 * circular AST reference ends up in `ctx.scope`/`ctx.events` (which would break
 * `print x` - the frontend JSON.stringifies printed values). `x.member`'s member name
 * is read from the reference's raw `$refText`, never `.ref` - see
 * DndScopeProvider.getMemberScope's loop-variable branch, which links `.member` to a
 * permissive placeholder that carries no real information beyond letting the
 * reference resolve at all.
 */
export type LoopEntityHandle = { readonly __loopEntity: true; readonly path: StatePath };

export function isLoopEntityHandle(value: unknown): value is LoopEntityHandle {
    return typeof value === 'object' && value !== null && (value as { __loopEntity?: unknown }).__loopEntity === true;
}

/** 
 *  How deeply nested the current write/print/trigger is inside cascading effects
 *  Chained event triggers and handler firings both count as one frame each, 
 *  so the events tree renders them at consistent nesting regardless of which caused it. 
 **/
export function cascadeDepth(ctx: EvalContext): number {
    return (ctx.triggeredEvents?.size ?? 0) + (ctx.handlerDepth ?? 0);
}

/** Records that `node` gave nothing although its operands are values; once per node per command. */
export function warn(ctx: EvalContext, node: AstNode, message: string): void {
    if (!ctx.events || ctx.warnedNodes?.has(node)) return;
    ctx.warnedNodes?.add(node);
    const at = ctx.locate?.(node);
    if (ctx.questRecheck && ctx.knownRecheckWarnings) {
        const key = `${at}|${message}`;
        if (ctx.knownRecheckWarnings.has(key)) return;
        ctx.knownRecheckWarnings.add(key);
    }
    ctx.events.push({ kind: 'warning', message, expression: node.$cstNode?.text ?? '', at, depth: cascadeDepth(ctx) });
}

export function makeEntityHandle(node: AstNode): LoopEntityHandle | undefined {
    const path = nodeToStatePath(node);
    if (!path) return undefined;
    return { __loopEntity: true, path };
}
