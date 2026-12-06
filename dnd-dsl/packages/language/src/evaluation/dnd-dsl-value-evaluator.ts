import type {
    SerializedExpression,
    SerializedFaction,
    SerializedLocation,
    SerializedModel,
    SerializedNpc,
    SerializedObjective,
    SerializedParty,
    SerializedQuest,
    SerializedRef,
    SerializedVariableDecl,
    SerializedRefChain,
} from './dnd-dsl-serialized-types.js';
import { isStatusExpressionType, STATUS_VARIABLE, statusExpressionHolds, type StatusExpressionType } from './dnd-dsl-status.js';
import { parseReferenceFromSerializedModel, serializedRefName } from './dnd-dsl-reference.js';
import { chainHead, unwrapExpression } from './dnd-dsl-state-path.js';
import { CURRENT_PARTY_MEMBER, CURRENT_PARTY_VARIABLE, resolveCurrentPartyName } from './dnd-dsl-party.js';
import { ENDPOINT_KIND, findRelation, refName } from './dnd-dsl-relations.js';
import type { Model } from '../generated/ast.js';
import {
    applyArithmetic,
    applyComparison,
    applyIndex,
    applyLogical,
    applyMinus,
    minusUndefinedReason,
    undefinedReason,
    applyNot,
    negatableBool,
    signedInt,
    type ArithmeticOperator,
    type ComparisonOperator,
    type LogicalOperator,
} from './dnd-dsl-expression-operations.js';
import { PREDEFINED_FUNCTIONS } from './dnd-dsl-predefined-functions.js';

// This file operates entirely on the JSON-serialized model - no Langium LSP-only
// services are touched - so it's safe to import from both the Node.js backend and the
// browser frontend, same as dnd-dsl-reference.ts / dnd-dsl-state-path.ts.

export type JsonRuntimeValue =
    | number
    | boolean
    | string
    | undefined
    | JsonRuntimeValue[]
    | { [key: string]: JsonRuntimeValue };

export type RefChainTarget =
    | { kind: 'location'; node: SerializedLocation }
    | { kind: 'entity'; node: SerializedNpc | SerializedFaction | SerializedParty | SerializedQuest | SerializedObjective }
    | { kind: 'variable'; node: SerializedVariableDecl };

/**
 * Resolves a JSON-serialized RefChain to the exact node it addresses, without
 * evaluating it - callers decide how to turn the result into a value. No StatePath
 * bridging is needed here: `$ref` strings are produced by Langium's own serializer from
 * an already-linked AST (post DndScopeProvider's member-access fix), so they already
 * encode the full resolved path, regardless of Location/ObjectDeclaration nesting depth.
 *
 * Quest/Event heads throw - synthetic members (status/fired) aren't backed by any
 * runtime state yet; deferred, not this MVP's scope.
 */
export function resolveSerializedRefChain(model: SerializedModel, chain: SerializedRefChain): RefChainTarget {
    const first = chainHead(chain) as { $type: string };

    if (first.$type === 'EventRefItem') {
        throw new Error(`RefChain heads of kind '${first.$type}' are not supported yet`);
    }

    if (first.$type === 'CurrentPartyRefItem') return resolveCurrentPartyChain(model, chain);

    if (first.$type === 'LocationRefItem' && chain.rest.length === 0) {
        const ref = (first as unknown as { val: { val: { $ref: string } } }).val.val;
        const loc = parseReferenceFromSerializedModel<SerializedLocation>(model, ref);
        if (!loc) throw new Error(`Unresolved location ref: ${ref.$ref}`);
        return { kind: 'location', node: loc };
    }

    if ((first.$type === 'QuestRefItem' || first.$type === 'ObjectiveRefItem' || first.$type === 'NpcRefItem' || first.$type === 'FactionRefItem' || first.$type === 'PartyRefItem') && chain.rest.length === 0) {
        const ref = (first as unknown as { val: { val: { $ref: string } } }).val.val;
        const node = parseReferenceFromSerializedModel<SerializedNpc | SerializedFaction | SerializedParty | SerializedQuest | SerializedObjective>(model, ref);
        if (!node) throw new Error(`Unresolved entity ref: ${ref.$ref}`);
        return { kind: 'entity', node };
    }

    // Every remaining shape ends in a VariableRefItem - either the head itself (a
    // bare or entity-qualified-with-rest variable chain) or the last chain.rest item.
    const tail = chain.rest.length > 0 ? chain.rest[chain.rest.length - 1] : chainHead(chain);
    const ref = (tail as unknown as { val: { val: { $ref: string } } }).val.val;
    const decl = parseReferenceFromSerializedModel<SerializedVariableDecl>(model, ref);
    if (!decl) throw new Error(`Unresolved variable ref in chain: ${ref.$ref}`);
    return { kind: 'variable', node: decl };
}

/** The party a bare `party` means in the served state: the one `$party.current` names, else the first. */
export function currentPartyOf(model: SerializedModel): SerializedParty | undefined {
    const parties = model.World.parties ?? [];
    const holder = model.World.variables.find(v => v.target === CURRENT_PARTY_VARIABLE);
    const stored = holder ? evaluateSerializedExpression(model, holder.value) : undefined;
    const name = resolveCurrentPartyName(parties.map(p => p.name), stored);
    return parties.find(p => p.name === name);
}

/** `party`, `party . current`, `party . Var` and `party . Obj . Var`, read by name off whichever party is current. */
function resolveCurrentPartyChain(model: SerializedModel, chain: SerializedRefChain): RefChainTarget {
    const party = currentPartyOf(model);
    if (!party) throw new Error('There is no party in this world.');
    if (chain.rest.length === 0) return { kind: 'entity', node: party };

    const names = chain.rest.map(item => (item as unknown as { val: { val: { $refText: string } } }).val.val.$refText);
    if (names.length === 1 && names[0] === CURRENT_PARTY_MEMBER) {
        const named = { $type: 'VariableDeclaration', target: CURRENT_PARTY_MEMBER, value: { $type: 'StringVal', val: party.name } };
        return { kind: 'variable', node: named as unknown as SerializedVariableDecl };
    }

    let variables = party.variables;
    let decl: SerializedVariableDecl | undefined;
    for (const name of names) {
        decl = variables.find(v => v.target === name);
        if (!decl) throw new Error(`The party '${party.name}' has no variable '${name}'.`);
        const value = unwrapExpression(decl.value as never) as unknown as { $type?: string; variables?: SerializedVariableDecl[] } | undefined;
        variables = value?.$type === 'ObjectDeclaration' ? value.variables ?? [] : [];
    }
    return { kind: 'variable', node: decl! };
}

/**
 * `relation npc "Ann" "Member of" faction "Guards"` with nothing after it: whether that fact is written in the world.
 * Undefined when `chain` is not such a query, so the caller falls through to the ordinary chain rules; a query that
 * continues (`. Standing`) is an ordinary variable read and goes through `resolveSerializedRefChain`.
 */
export function evaluateRelationQuery(model: SerializedModel, chain: SerializedRefChain): boolean | undefined {
    const head = chainHead(chain) as unknown as {
        $type: string;
        subject: { $type: string; val?: { val: SerializedRef } };
        predicate: SerializedRef;
        target: { $type: string; val?: { val: SerializedRef } };
    };
    if (head.$type !== 'RelationRefItem' || chain.rest.length > 0) return undefined;

    // A variable or open end is only bound while a script runs, which this pure evaluator never sees.
    if (!head.subject.val || !head.target.val) return undefined;

    const live = model as unknown as Model;
    const host = parseReferenceFromSerializedModel<SerializedNpc | SerializedFaction>(model, head.subject.val.val);
    const predicate = refName(live, head.predicate);
    const targetName = refName(live, head.target.val.val);
    const targetKind = ENDPOINT_KIND[head.target.$type];
    if (!host || predicate === undefined || targetName === undefined || !targetKind) return false;
    return findRelation(live, host as never, predicate, targetKind, targetName) !== undefined;
}

/**
 * Builds the plain-record representation of an object's/location's members - the same
 * `{ [target]: value }` shape LangiumInterpreterService.evaluateExpression already
 * produces for an ObjectDeclaration, so property access is uniform regardless of
 * whether a value originated from local scope or persistent (overlay-applied) state.
 */
export function buildVariablesRecord(model: SerializedModel, variables: SerializedVariableDecl[]): Record<string, JsonRuntimeValue> {
    return recordOf(variables, undefined, expr => evaluateSerializedExpression(model, expr)) as Record<string, JsonRuntimeValue>;
}

/** Evaluates a child node with the same options; a name given here replaces the current variable name. */
export type SerializedEvaluator = (expr: unknown, variableName?: string) => JsonRuntimeValue;

/** Turns an object's member declarations into its value; `variableName` is the variable that holds the object, if known. */
export type ObjectBuilder = (variables: SerializedVariableDecl[], variableName: string | undefined, evaluate: SerializedEvaluator) => JsonRuntimeValue;

export type SerializedEvaluationOptions = {
    /** A failing reference, function call or status expression becomes `undefined` instead of throwing. */
    lenient?: boolean;
    /** Builds every object result: declared objects, locations and entities, and records an overlay write stored. */
    objectOf?: ObjectBuilder;
    variableName?: string;
    /** Told why an operator gave nothing although its operands are values (see `undefinedReason`). */
    onUndefined?: (reason: string) => void;
};

const recordOf: ObjectBuilder = (variables, _variableName, evaluate) =>
    Object.fromEntries(variables.map(v => [v.target ?? v.name ?? '', evaluate(v.value)]));

/**
 * `quest completed "A"` and the other four status forms, against a served worldState. The
 * status is read from the target's `Status` variable, so it is the overlay-applied value
 * (every quest/objective has one, see builtin-status.ts); a target with none yet
 * counts as its default.
 */
export function evaluateStatusExpression(model: SerializedModel, expr: { $type: StatusExpressionType; target: { val: SerializedRef } }): boolean {
    const ref = expr.target.val;
    const entity = parseReferenceFromSerializedModel<SerializedQuest | SerializedObjective>(model, ref);
    if (!entity) throw new Error(`Unresolved quest/objective ref: ${ref.$ref}`);
    const status = entity.variables?.find(v => (v.target ?? v.name) === STATUS_VARIABLE);
    return statusExpressionHolds(expr.$type, status ? evaluateSerializedExpression(model, status.value) : undefined);
}

/**
 * JSON-native counterpart to LangiumInterpreterService.evaluateExpression, for reading
 * live (overlay-applied) values out of a served worldState. Used by the backend (strict,
 * plain records) and by the frontend pages (lenient, their own object shape, see the options).
 *
 * MUST short-circuit on a raw (non-`$type`-tagged) value first: an ASSIGN_VARIABLE
 * overlay write replaces a leaf VariableDeclaration.value with a bare JS value, no
 * `$type` at all (see WorldStateService.spliceOverlayValue) - without this check, every
 * overlaid leaf would silently evaluate to `undefined`.
 *
 * Without a model, references evaluate to `undefined` and everything else still evaluates.
 * Only predefined function calls are evaluated; user functions and events need the interpreter.
 */
export function evaluateSerializedExpression(model: SerializedModel | undefined, expr: unknown, options: SerializedEvaluationOptions = {}): JsonRuntimeValue {
    if (expr === undefined || expr === null) return undefined;
    if (typeof expr !== 'object') return expr as JsonRuntimeValue;

    const evaluate: SerializedEvaluator = (child, variableName = options.variableName) =>
        evaluateSerializedExpression(model, child, variableName === options.variableName ? options : { ...options, variableName });
    const objectOf = (variables: SerializedVariableDecl[]) => (options.objectOf ?? recordOf)(variables, options.variableName, evaluate);
    // Per node, not around the whole expression: one bad list element only blanks itself.
    const lenient = (read: () => JsonRuntimeValue): JsonRuntimeValue => {
        if (!options.lenient) return read();
        try { return read(); } catch { return undefined; }
    };

    const reported = (value: JsonRuntimeValue, reason: () => string | undefined): JsonRuntimeValue => {
        if (value === undefined && options.onUndefined) {
            const why = reason();
            if (why) options.onUndefined(why);
        }
        return value;
    };

    // A raw value an overlay write stored is already a value, not a node. Rebuilt rather than
    // returned, so nothing downstream can alias - and mutate - the served world state.
    if (!('$type' in expr)) {
        if (Array.isArray(expr)) return expr.map(item => evaluate(item));
        return objectOf(Object.entries(expr).map(([target, value]) => ({ $type: 'VariableDeclaration', target, value }) as unknown as SerializedVariableDecl));
    }

    const node = expr as SerializedExpression & { $type: string };

    switch (node.$type) {
        case 'ListLiteral':
            return (node as unknown as { elements: unknown[] }).elements.map(e => evaluate(e));

        case 'IntVal':
            return signedInt(node as unknown as { isNegative?: boolean; val: number });
        case 'BoolVal':
            return negatableBool(node as unknown as { isNegated?: boolean; val: boolean });
        case 'StringVal':
            return (node as unknown as { val: string }).val;

        case 'StateValueRef': {
            // The runtime value of a state reference is its value name - keeps `is` /
            // `==` as plain string comparison and matches what an ASSIGN_VARIABLE
            // overlay write stores (a bare name string).
            if (!model) return undefined;
            const ref = (node as unknown as { value: SerializedRef }).value;
            return serializedRefName(model, ref);
        }

        case 'Expression':
        case 'GroupedExpression':
            return evaluate((node as unknown as { exp: unknown }).exp);

        case 'IntExpression': {
            const e = node as unknown as { left: unknown; operator: ArithmeticOperator; right: unknown };
            const left = evaluate(e.left), right = evaluate(e.right);
            return reported(applyArithmetic(e.operator, left, right) as JsonRuntimeValue, () => undefinedReason(e.operator, left, right));
        }

        case 'BoolExpression': {
            const e = node as unknown as { left: unknown; operator: LogicalOperator; right: unknown };
            return applyLogical(e.operator, evaluate(e.left), () => evaluate(e.right));
        }

        case 'NotExpression':
            return applyNot(evaluate((node as unknown as { exp: unknown }).exp));

        case 'MinusExpression': {
            const value = evaluate((node as unknown as { exp: unknown }).exp);
            return reported(applyMinus(value), () => minusUndefinedReason(value));
        }

        case 'IntToBoolExpression': {
            const e = node as unknown as { left: unknown; operator: ComparisonOperator; right: unknown; negated?: boolean };
            const left = evaluate(e.left), right = evaluate(e.right);
            return reported(applyComparison(e.operator, left, right, e.negated), () => undefinedReason(e.operator, left, right));
        }

        case 'ObjectDeclaration':
            return objectOf((node as unknown as { variables: SerializedVariableDecl[] }).variables);

        case 'RefChain': {
            if (!model) return undefined;
            return lenient(() => {
                const chain = node as unknown as SerializedRefChain;
                const exists = evaluateRelationQuery(model, chain);
                if (exists !== undefined) return exists;
                const target = resolveSerializedRefChain(model, chain);
                const value = target.kind === 'location' || target.kind === 'entity'
                    ? objectOf(target.node.variables)
                    : evaluate(target.node.value, target.node.target);
                return (chain.indexes ?? []).reduce<JsonRuntimeValue>(
                    (list, index) => applyIndex(list, evaluate(index)) as JsonRuntimeValue,
                    value,
                );
            });
        }

        case 'FunctionCall': {
            const call = node as unknown as { predefined: boolean; predefinedTarget?: string; params: unknown[] };
            if (!call.predefined || !call.predefinedTarget) return undefined;
            const fn = PREDEFINED_FUNCTIONS[call.predefinedTarget];
            if (!fn) return undefined;
            return lenient(() => fn(...call.params.map(p => evaluate(p))) as JsonRuntimeValue);
        }

        default:
            if (isStatusExpressionType(node.$type)) {
                if (!model) return undefined;
                return lenient(() => evaluateStatusExpression(model, node as unknown as Parameters<typeof evaluateStatusExpression>[1]));
            }
            return undefined;
    }
}
