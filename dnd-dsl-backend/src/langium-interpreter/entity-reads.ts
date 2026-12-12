import { isLocation, isFaction, isParty, isRelation, isNpc, isObjectDeclaration, isObjective, isQuest, isWorld, Model } from '@dnd-language/index.js';
import { encodeStatePath, statePathToNode, type StatePath } from '@dnd-language/evaluation/dnd-dsl-state-path.js';
import { buildVariablesRecord, evaluateSerializedExpression } from '@dnd-language/evaluation/dnd-dsl-value-evaluator.js';
import type { SerializedModel } from '@dnd-language/evaluation/dnd-dsl-serialized-types.js';
import type { AstNode } from 'langium';
import { EvalContext, warn } from './eval-context.js';

/** A persistent read that sees this run's own not-yet-flushed writes: the newest
 *  pending write to exactly this path wins, else the served state is read. Without
 *  it a second `append` on a persistent list would start from the old value and
 *  lose the first. An entity read as a whole (`print quest "Q"`) is the served record
 *  with every pending write to one of its variables laid over it, in order. */
export function readPath(ctx: EvalContext, path: StatePath): any {
    const pending = ctx.pendingOverlayWrites;
    if (pending?.length) {
        const key = encodeStatePath(path);
        for (let i = pending.length - 1; i >= 0; i--) {
            if (encodeStatePath(pending[i].path) === key) return structuredClone(pending[i].value);
        }
    }
    const value = readPersistentValue(ctx.worldState, path, reason => warnComputed(ctx, path, reason));
    const isEntity = path[path.length - 1]?.kind !== 'variable';
    if (!pending?.length || !isEntity || value === null || typeof value !== 'object' || Array.isArray(value)) return value;
    return overlayPendingOnto(structuredClone(value), path, pending);
}

/** Lays the pending writes under `entityPath` onto a copy of that entity's variables record. */
export function overlayPendingOnto(record: Record<string, any>, entityPath: StatePath, pending: { path: StatePath; value: unknown }[]): Record<string, any> {
    const prefix = encodeStatePath(entityPath);
    for (const write of pending) {
        if (write.path.length <= entityPath.length || encodeStatePath(write.path.slice(0, entityPath.length)) !== prefix) continue;
        const rest = write.path.slice(entityPath.length);
        if (!rest.every(segment => segment.kind === 'variable')) continue;
        const keys = rest.map(segment => (segment as { target: string }).target);
        let holder: any = record;
        for (const key of keys.slice(0, -1)) {
            holder = holder?.[key];
            if (holder === null || typeof holder !== 'object') { holder = undefined; break; }
        }
        if (holder) holder[keys[keys.length - 1]] = structuredClone(write.value);
    }
    return record;
}

/** Reads the current (overlay-applied) value a persistent StatePath addresses, from
 *  the served worldState JSON - never the live AST, whose VariableDeclaration.value
 *  nodes are never touched post-parse (see WorldStateService.spliceOverlayValue). */
export function readPersistentValue(worldState: SerializedModel, path: StatePath, onUndefined?: (reason: string) => void): any {
    const node = statePathToNode(worldState as unknown as Model, path) as any;
    if (!node) return undefined; // renamed/removed since linking - soft-fail
    if (isLocation(node) || isObjectDeclaration(node) || isNpc(node) || isFaction(node) || isParty(node) || isRelation(node) || isQuest(node) || isObjective(node) || isWorld(node)) {
        return buildVariablesRecord(worldState, node.variables as any);
    }
    return evaluateSerializedExpression(worldState, node.value, { onUndefined });
}

/** A computed variable is evaluated off the served state, which has no positions: the warning points at its declaration. */
function warnComputed(ctx: EvalContext, path: StatePath, reason: string): void {
    const declaration = ctx.model ? statePathToNode(ctx.model, path) as { value?: AstNode } | undefined : undefined;
    if (declaration?.value) warn(ctx, declaration.value, reason);
}
