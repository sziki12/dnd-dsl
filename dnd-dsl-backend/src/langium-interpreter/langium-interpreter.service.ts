import { randomUUID } from 'crypto';
import { AstUtils, type AstNode } from 'langium';
import { ChangeOccurrence, Code, CodeBlock, ChainTail, ConditionalBlock, ConstantExpression, StateValueDecl, Expression, ForStatement, FunctionCall, FunctionDeclaration, isBoolExpression, isBoolVal, isConstantExpression, isStateRefItem, isStateValueRef, isEvent, isEventRefItem, isFunctionCall, isGroupedExpression, isIntExpression, isIntToBoolExpression, isIntVal, isListLiteral, isMinusExpression, isNotExpression, isLocationRefItem, isCurrentPartyRefItem, isForeignRefItem, type ForeignRefItem, isFactionRefItem, isPartyRefItem, isRelationRefItem, isNpcRefItem, isObjectDeclaration, isObjectiveRefItem, isParentRefItem, isQuestExpressions, isQuestRef, isQuestRefItem, isRefChain, isReferenceExpression, isStringVal, isThisRefItem, isVariableRef, isVariableRefItem,isWorldRefItem, LocationExit, Model, Objective, OnBlock, PrintStatement, Quest, QuestStatements, RefChain, ReferenceExpression, ReferenceKind, RemindStatement, ReturnStatement, SetStatement, VariableDeclaration } from '@dnd-language/index.js';
import { Injectable } from '@nestjs/common';
import { describeEntity, describeItem, indexInto } from './item-access.js';
import { readPath, readPersistentValue } from './entity-reads.js';
import { statusKindOf, statusOf, statusOwner, statusPathOf } from './status-access.js';
import { currentPartyMemberPath, currentPartyNode, entityNameOf, hasVariableEnd, isCurrentPartyPointer, namedParty, readCurrentParty, relationExists, relationFactPath, relationMatches } from './entity-queries.js';
import { EvalContext, LoopEntityHandle, MAX_CASCADE_DEPTH, ReturnSignal, RuntimeScope, cascadeDepth, isLoopEntityHandle, makeEntityHandle, warn } from './eval-context.js';
export type { EvalContext, InterpreterEvent } from './eval-context.js';
import { predefinedFunctionsAsMap } from '../predefined/predefined-functions';
import { foreignEntityText, foreignPath } from '@dnd-language/evaluation/dnd-dsl-foreign.js';
import { currentPartyPath, isHiddenVariable } from '@dnd-language/evaluation/dnd-dsl-party.js';
import { chainHead, encodeStatePath, nodeToStatePath, parentOwningObject, statePathToNode, unwrapExpression, type ChainHead, type OwningObject, type StatePath } from '@dnd-language/evaluation/dnd-dsl-state-path.js';
import { getPredefinedSignature } from '@dnd-language/evaluation/dnd-dsl-predefined-signatures.js';
import { durationToRounds } from '@dnd-language/evaluation/dnd-dsl-clock.js';
import { applyArithmetic, applyComparison, applyLogical, applyMinus, applyNot, minusUndefinedReason, negatableBool, replaceAtIndexes, signedInt, undefinedReason } from '@dnd-language/evaluation/dnd-dsl-expression-operations.js';
import { computeRemindBodyLocator, type FiredReminder } from '@dnd-language/evaluation/dnd-dsl-reminders.js';
import { assertValidStatusWrite, statusBlockFor, statusExpressionHolds, statusTransition, type StatusAction, type StatusBlock } from '@dnd-language/evaluation/dnd-dsl-status.js';

/** The address of `x . a . b` when `x` refers to the entity at `entity`. */
function memberPath(entity: StatePath, chain: RefChain): StatePath {
    return [...entity, ...chain.rest.map(item => ({ kind: 'variable' as const, target: item.val.val.$refText }))];
}

/** A copy of each local a delayed body names: values stay as they are now, references (`: npc`, loop entities) stay live. */
function capturedLocals(ctx: EvalContext, body: CodeBlock): Record<string, unknown> | undefined {
    const locals: Record<string, unknown> = {};
    for (const node of AstUtils.streamAllContents(body)) {
        if (!isVariableRef(node)) continue;
        const decl = node.val.ref;
        const name = decl?.target ?? decl?.name ?? '';
        // A world or entity variable is read from the saved state when the body runs.
        if (decl && !nodeToStatePath(decl) && name in ctx.scope) locals[name] = structuredClone(ctx.scope[name]);
    }
    return Object.keys(locals).length ? locals : undefined;
}

/** A store into a member of a variable that holds a copy; `set` must not swallow it as "not an address". */
class CopyWriteError extends Error {}

@Injectable()
export class LangiumInterpreterService {

    evaluateExpression(ctx: EvalContext, expression: Expression): any {
        if(isConstantExpression(expression)){
            return this.evaluateConstantExpression(ctx, expression);
        }

        if(isReferenceExpression(expression)){
            return this.evaluateReferenceExpression(ctx, expression);
        }

        if (isStateValueRef(expression)) {
            // Runtime value of a state reference is its value name 
            // Keeps comparison as plain string comparison
            return expression.value.ref?.name ?? expression.value.$refText;
        }
        
        if (isGroupedExpression(expression)) {
            return this.evaluateExpression(ctx, expression.exp);
        }
        if (isNotExpression(expression)) {
            return applyNot(this.evaluateExpression(ctx, expression.exp));
        }
        if (isMinusExpression(expression)) {
            const value = this.evaluateExpression(ctx, expression.exp);
            return this.reported(ctx, expression, applyMinus(value), () => minusUndefinedReason(value));
        }
        if (isIntExpression(expression)) {
            const left = this.evaluateExpression(ctx, expression.left);
            const right = this.evaluateExpression(ctx, expression.right);
            return this.reported(ctx, expression, applyArithmetic(expression.operator, left, right), () => undefinedReason(expression.operator, left, right));
        }
        if (isIntToBoolExpression(expression)) {
            const left = this.evaluateExpression(ctx, expression.left);
            const right = this.evaluateExpression(ctx, expression.right);
            return this.reported(ctx, expression, applyComparison(expression.operator, left, right, expression.negated), () => undefinedReason(expression.operator, left, right));
        }
        if (isBoolExpression(expression)) {
            return applyLogical(
                expression.operator,
                this.evaluateExpression(ctx, expression.left),
                () => this.evaluateExpression(ctx, expression.right),
            );
        }

        if(expression.$type === 'Expression'){
            return this.evaluateExpression(ctx, expression.exp);
        }

        throw new Error(`Unhandled expression type: ${expression.$type}`);
    }

    /** Passes `value` on, warning first when it is nothing for a reason the operator can name. */
    private reported(ctx: EvalContext, node: AstNode, value: any, reason: () => string | undefined): any {
        if (value === undefined) {
            const why = reason();
            if (why) warn(ctx, node, why);
        }
        return value;
    }

    /** 
     *  Resolves a RefChain to its StatePath using only its own AST structure, no EvalContext needed.
     *  Everything resolveRefChainToStatePath does except the for-loop-bound-entity runtime fallback, 
     *  which a declaration-time target (an OnClause's, resolved once when the handler index is built) can never hit.
     *  It's never inside a for loops body. 
     **/
    resolveStaticRefChainToStatePath(chain: RefChain): StatePath {
        const head = chainHead(chain);
        if (isEventRefItem(head)) {
            throw new Error(`Cannot resolve a '${head.$type}' reference to a StatePath`);
        }
        if (isForeignRefItem(head)) throw new Error(`Another world can only be read for now.`);
        if (isCurrentPartyRefItem(head)) {
            // Only the pointer has a fixed address; which party the rest names is only known when the code runs.
            if (isCurrentPartyPointer(chain)) return currentPartyPath();
            throw new Error(`The current party has no fixed address; name the party: party "Name"`);
        }
        if (chain.rest.length === 0
            && (isLocationRefItem(head) || isQuestRefItem(head) || isObjectiveRefItem(head) || isNpcRefItem(head) || isFactionRefItem(head) || isPartyRefItem(head))) {
            const node = head.val.val.ref;
            if (!node) throw new Error(`Unresolved ref: ${head.val.val.$refText}`);
            return nodeToStatePath(node)!;
        }

        const tail = chain.rest.length > 0 ? chain.rest[chain.rest.length - 1] : head;
        if (!isVariableRefItem(tail)) throw new Error(`Unsupported target: ${tail.$type}`);
        const decl = tail.val.val.ref;
        if (!decl) throw new Error(`Unresolved variable ref: ${tail.val.val.$refText}`);
        const path = nodeToStatePath(decl);
        if (!path) throw new Error(`Cannot resolve a local/non-persistent variable to a StatePath`);
        return path;
    }

    private evaluateReferenceExpression(ctx: EvalContext, expression: ReferenceExpression): any {
        if (isFunctionCall(expression)) {
            return this.executeFunctionCall(ctx, expression);
        }
        if (isRefChain(expression)) {
            return this.evaluateRefChain(ctx, expression);
        }
        if (isQuestExpressions(expression)) {
            const entity = expression.target.val.ref;
            if (!entity) throw new Error(`Unresolved quest/objective ref: ${expression.target.val.$refText}`);
            return statusExpressionHolds(expression.$type, statusOf(ctx, entity));
        }
    /*
        TODO LocationChain
        if (isLocationChain(expression)) {
            return this.evaluateLocationChain(ctx, expression);
        }

        TODO EventCalledExpression
        if (isEventCalledExpression(expression)) {
            return this.evaluateEventCalledExpression(ctx, expression);
        } 
    */
        throw new Error(`Unhandled reference expression type: ${expression}`);
    }

    private evaluateConstantExpression(ctx: EvalContext, expression: ConstantExpression): any {
        if (isIntVal(expression)) {
            return signedInt(expression);
        }
        if (isBoolVal(expression)) {
            return negatableBool(expression);
        }
        if (isStringVal(expression)) {
            return expression.val;
        }
        if (isListLiteral(expression)) {
            return expression.elements.map(element => this.evaluateExpression(ctx, element));
        }
        if (isObjectDeclaration(expression)) {
            return expression.variables.reduce((obj: RuntimeScope, v) => {
                const name = v.target ?? v.name ?? '';
                obj[name] = v.value ? this.evaluateExpression(ctx, v.value) : undefined;
                return obj;
            }, {});
        }

        throw new Error(`Unhandled constant expression type: ${expression}`);

    }

    /** The chain's value: its first segment, then each segment that follows an index. */
    private evaluateRefChain(ctx: EvalContext, chain: RefChain): any {
        let value = this.evaluateFirstSegment(ctx, chain);
        for (let tail = chain.next; tail; tail = tail.next) value = this.evaluateTail(ctx, value, tail);
        // A bare entity item (`quest "Q" . objectives[0]`) reads as that entity's variables, as `quest "Q"` does.
        return isLoopEntityHandle(value) ? readPath(ctx, value.path) : value;
    }

    /** The head, members and field, then the indexes that follow them. */
    private evaluateFirstSegment(ctx: EvalContext, chain: RefChain): unknown {
        return this.applyIndexes(ctx, this.evaluateRefChainBase(ctx, chain), chain.indexes, chain.field);
    }

    /** One segment after an index: members read off the item, a field of it, then more indexes. */
    private evaluateTail(ctx: EvalContext, item: unknown, tail: ChainTail): unknown {
        const field: string | undefined = tail.field;
        let value = item;
        if (tail.rest.length > 0) value = this.readMembers(ctx, value, tail.rest.map(member => member.val.val.$refText));
        if (field) value = this.readField(ctx, value, field);
        return this.applyIndexes(ctx, value, tail.indexes, field);
    }

    /** `.a . b` off an item: an entity's variables by their address, or a plain record's properties. */
    private readMembers(ctx: EvalContext, item: unknown, names: string[]): unknown {
        if (isLoopEntityHandle(item)) {
            const path: StatePath = [...item.path, ...names.map(target => ({ kind: 'variable' as const, target }))];
            const value = readPath(ctx, path);
            if (value === undefined && !statePathToNode(ctx.worldState as unknown as Model, path)) {
                throw new Error(`'${names.join('.')}' is not a variable of ${describeEntity(item)}.`);
            }
            return value;
        }
        let current = item;
        for (const name of names) {
            if (typeof current !== 'object' || current === null) {
                throw new Error(`Cannot read '.${name}' of ${describeItem(current)}.`);
            }
            current = (current as Record<string, unknown>)[name];
        }
        return current;
    }

    /** `. field` off an entity item (`.name`, `.objectives`, ...). */
    private readField(ctx: EvalContext, item: unknown, field: string): unknown {
        if (!isLoopEntityHandle(item)) throw new Error(`'.${field}' can only be read off an entity, not ${describeItem(item)}.`);
        const node = ctx.model ? statePathToNode(ctx.model, item.path) : undefined;
        if (!node) throw new Error(`Cannot find ${describeEntity(item)} to read '.${field}' from.`);
        return this.fieldValueOf(ctx, node as AstNode, field);
    }

    /** Each `[index]` in turn. Only the first can follow a collection field, so only it may pick by name. */
    private applyIndexes(ctx: EvalContext, value: unknown, indexes: Expression[], field?: string): unknown {
        let current = value;
        indexes.forEach((expression, position) => {
            current = indexInto(current, this.evaluateExpression(ctx, expression), position === 0 ? field : undefined);
        });
        return current;
    }

    private evaluateRefChainBase(ctx: EvalContext, chain: RefChain): any {
        const head = chainHead(chain);
        if (isForeignRefItem(head)) return this.readForeign(ctx, head, chain);
        if (chain.field) 
            return this.resolveFieldValue(ctx, chain);

        if (isEventRefItem(head)) {
            //TODO EventRefItem
            throw new Error(`RefChain heads of kind '${head.$type}' are not supported yet`);
        }

        if (isCurrentPartyRefItem(head)) return readCurrentParty(ctx, chain);

        if (chain.rest.length === 0) {
            if (isLocationRefItem(head)) {
                const loc = head.val.val.ref;
                if (!loc) throw new Error(`Unresolved location ref: ${head.val.val.$refText}`);
                return readPath(ctx, nodeToStatePath(loc)!);
            }
            if (isQuestRefItem(head)) {
                const q = head.val.val.ref;
                if (!q) throw new Error(`Unresolved quest ref: ${head.val.val.$refText}`);
                return readPath(ctx, [{ kind: 'quest', name: q.name }]);
            }
            if (isObjectiveRefItem(head)) {
                const o = head.val.val.ref;
                if (!o) throw new Error(`Unresolved objective ref: ${head.val.val.$refText}`);
                return readPath(ctx, nodeToStatePath(o)!);
            }
            if (isNpcRefItem(head)) {
                const n = head.val.val.ref;
                if (!n) throw new Error(`Unresolved npc ref: ${head.val.val.$refText}`);
                return readPath(ctx, [{ kind: 'npc', name: n.name }]);
            }
            if (isFactionRefItem(head)) {
                const f = head.val.val.ref;
                if (!f) throw new Error(`Unresolved faction ref: ${head.val.val.$refText}`);
                return readPath(ctx, [{ kind: 'faction', name: f.name }]);
            }
            if (isPartyRefItem(head)) {
                const p = head.val.val.ref;
                if (!p) throw new Error(`Unresolved party ref: ${head.val.val.$refText}`);
                return readPath(ctx, [{ kind: 'party', name: p.name }]);
            }
            if (isRelationRefItem(head)) return relationExists(ctx, head);
            if (isThisRefItem(head)) {
                if (!ctx.thisEntity) throw new Error(`'this' is not available here`);
                if (isEvent(ctx.thisEntity)) throw new Error(`Cannot read 'this' as a value when it refers to an Event`);
                const path = nodeToStatePath(ctx.thisEntity);
                if (!path) throw new Error(`'this' has no persistent address here`);
                return readPath(ctx, path);
            }
            if (isParentRefItem(head)) {
                if (!ctx.parentEntity) throw new Error(`'parent' is not available here`);
                if (isEvent(ctx.parentEntity)) throw new Error(`Cannot read 'parent' as a value when it refers to an Event`);
                const path = nodeToStatePath(ctx.parentEntity);
                if (!path) throw new Error(`'parent' has no persistent address here`);
                return readPath(ctx, path);
            }
        }

        if (isRelationRefItem(head) && chain.rest.length === 1 && hasVariableEnd(head)) {
            return readPath(ctx, [...relationFactPath(ctx, head), { kind: 'variable', target: chain.rest[0].val.val.$refText }]);
        }

        // Every remaining shape ends in a VariableRefItem - either head itself
        // (a bare or location-qualified-with-rest variable chain) or the last chain.rest
        // item. Once scoping links each segment directly to its target, no per-segment
        // key-walk is needed for the persistent case - nodeToStatePath on the tail alone
        // recovers the full path back to the syntactic root.
        const tail = chain.rest.length > 0 ? chain.rest[chain.rest.length - 1] : head;
        if (!isVariableRefItem(tail)) {
            throw new Error(`Unsupported RefChain tail: ${tail.$type}`);
        }
        const decl = tail.val.val.ref;
        if (!decl) throw new Error(`Unresolved variable ref in chain: ${tail.val.val.$refText}`);

        // A loop variable's member links to a placeholder, not a declaration: walking up from it would end at the
        // enclosing event and read that, so it is read through the loop variable's own value below.
        // A member of a local variable (`let n = npc "A"` then `n . x`) links to the entity's declaration so it can be
        // completed, but the variable holds a copy: it is read off that copy, not off the entity.
        const path = (decl.$type as string) === 'DynamicMember' || this.localHeadDecl(chain) ? undefined : nodeToStatePath(decl);
        if (path) return readPath(ctx, path);

        // Local/function-scoped - nodeToStatePath only returns a path for a
        // Location-rooted declaration, so head can't be a LocationRefItem here;
        // it must itself be a VariableRefItem. No StatePath bridge exists for it - walk
        // ctx.scope by name instead.
        if (!isVariableRefItem(head)) {
            throw new Error(`Unsupported RefChain head: ${head.$type}`);
        }
        const headDecl = head.val.val.ref;
        if (!headDecl) throw new Error(`Unresolved variable ref: ${head.val.val.$refText}`);
        const headValue = ctx.scope[headDecl.target ?? headDecl.name ?? ''];

        // A for-loop-bound entity (see LoopEntityHandle) - read through its real
        // persistent StatePath, not by walking ctx.scope as a plain object. Only one
        // level of member access is supported (chain.rest[0]) - a loop variable's
        // member access links to a permissive placeholder (see the scope provider),
        // so a second dot (`x.a.b`) fails to link before this code ever runs.
        if (isLoopEntityHandle(headValue)) return readPath(ctx, memberPath(headValue.path, chain));

        let current: any = headValue;
        for (const item of chain.rest) {
            const d = item.val.val.ref;
            if (!d) throw new Error(`Unresolved variable ref in chain: ${item.val.val.$refText}`);
            const name = (d.$type as string) === 'DynamicMember' ? item.val.val.$refText : (d.target ?? d.name ?? '');
            current = current?.[name];
        }
        return current;
    }

    /** `world "Other" . npc "Ann" . Gold`: read off the state the other world had when this one loaded. */
    private readForeign(ctx: EvalContext, head: ForeignRefItem, chain: RefChain): unknown {
        if (chain.field) throw new Error(`Only the variables of another world can be read, not its collections.`);
        const read = ctx.foreign?.read(head.world);
        if (!read) throw new Error(`The world "${head.world}" cannot be read here.`);
        if ('problem' in read) throw new Error(read.problem);

        const members = chain.rest.map(item => item.val.val.$refText);
        const path = foreignPath(head, members);
        if (!statePathToNode(read.served as unknown as Model, path)) {
            throw new Error(`The ${foreignEntityText(head)} of world "${head.world}" has no variable ${members.join(' . ')}.`);
        }
        return readPersistentValue(read.served, path);
    }

    executeFunctionCall(ctx: EvalContext, call: FunctionCall): any {
        if (call.predefined) {
            const fn = predefinedFunctionsAsMap[call.predefinedTarget!];
            if (!fn) throw new Error(`Unknown predefined function: ${call.predefinedTarget}`);
            return fn(...call.params.map(p => this.evaluateExpression(ctx, p)));
        }

        const decl = call.target?.val.ref;
        if (!decl) throw new Error(`Unresolved function ref: ${call.target?.val.$refText}`);
        const args = call.params.map((p, i) => {
            const kind = decl.params[i]?.entityType;
            return kind ? this.referenceTo(ctx, p, kind) : this.evaluateExpression(ctx, p);
        });
        return this.callFunctionDecl(ctx, decl, args);
    }

    triggerEventByName(model: Model, eventName: string, ctx: EvalContext) {
        const eventDecl = model.World.events.find(e => e.name === eventName);
        if (!eventDecl) throw new Error(`Event '${eventName}' not found`);
        if(!eventDecl.codeBlock) return;
        this.runCodeBlock(ctx, eventDecl.codeBlock);
    }

    /**
     * Look up a function by name in the parsed model and execute it.
     * Returns the function's return value, or undefined if the function has no return statement.
     */
    callFunctionByName(model: Model, functionName: string, args: any[], ctx: EvalContext): any {
        const decl = model.World.functions.find(f => f.name === functionName);
        if (decl) return this.callFunctionDecl(ctx, decl, args);

        const predefined = predefinedFunctionsAsMap[functionName];
        if (!predefined) throw new Error(`Function '${functionName}' not found`);
        return predefined(...args);
    }

    private callFunctionDecl(callerCtx: EvalContext, decl: FunctionDeclaration, args: any[]): any {
        // A spread, so a field added to EvalContext later reaches the callee without touching this.
        const localCtx: EvalContext = { ...callerCtx, scope: Object.create(callerCtx.scope) };

        decl.params.forEach((param, i) => {
            const name = param.name ?? param.target ?? '';
            if (param.entityType && !isLoopEntityHandle(args[i])) {
                throw new Error(`'${decl.name}' needs a ${param.entityType} for '${name}'; call it from code with one, e.g. ${param.entityType} "Name".`);
            }
            localCtx.scope[name] = args[i];
        });

        if (!decl.codeBlock) return undefined;

        const result = this.runCodeBlock(localCtx, decl.codeBlock);
        return result instanceof ReturnSignal ? result.value : undefined;
    }

    runCodeBlock(ctx: EvalContext, codeBlock: CodeBlock): ReturnSignal | undefined {
        for (const code of codeBlock.code) {
            const result = this.runCode(ctx, code);
            if (result instanceof ReturnSignal) return result;
        }
        return undefined;
    }

    /** 
     *  Runs a script body and returns its `return` value (or undefined). 
     *  Entity writes land in `ctx.pendingOverlayWrites` for the caller to flush. 
     **/
    runScript(ctx: EvalContext, codeBlock: CodeBlock): unknown {
        const result = this.runCodeBlock(ctx, codeBlock);
        return result instanceof ReturnSignal ? result.value : undefined;
    }

    runCode(ctx: EvalContext, code: Code): ReturnSignal | undefined {
        switch (code.$type) {
            case 'VariableDeclaration': {
                const c = code as VariableDeclaration;
                const name = c.target ?? '';
                ctx.scope[name] = c.entityType ? this.referenceTo(ctx, c.value!, c.entityType) : c.value ? this.evaluateExpression(ctx, c.value) : undefined;
                break;
            }
            case 'SetStatement': {
                const c = code as unknown as SetStatement;
                // `set n = npc "Bob"` on a typed variable re-points it.
                const typed = this.typedLocal(c.target);
                if (typed) {
                    ctx.scope[typed.target ?? typed.name ?? ''] = this.referenceTo(ctx, c.value, typed.entityType!);
                    break;
                }
                const value = isCurrentPartyPointer(c.target) ? namedParty(ctx, c.value) : this.evaluateExpression(ctx, c.value);
                const { path, indexes } = this.resolveSetTarget(ctx, c.target);
                if (path[path.length - 1]?.kind !== 'variable') {
                    const local = indexes.length === 0 ? this.localVariableName(c.target) : undefined;
                    if (local === undefined) {
                        throw new Error('`set` needs an entity variable target, e.g. `set npc "X" . mood = ...`');
                    }
                    ctx.scope[local] = value;
                    break;
                }
                if (indexes.length > 0) {
                    this.pushWrite(ctx, path, replaceAtIndexes(readPath(ctx, path), indexes, value));
                    break;
                }
                const owner = statusOwner(ctx, path);
                if (owner) this.setStatus(ctx, owner, value);
                else this.pushWrite(ctx, path, value);
                break;
            }
            case 'FunctionCall': {
                const c = code as unknown as FunctionCall;
                const result = this.executeFunctionCall(ctx, c);
                this.writeBackIfRequested(ctx, c, result);
                break;
            }
            case 'ReturnStatement': {
                const c = code as unknown as ReturnStatement;
                const value = c.returnValue ? this.evaluateExpression(ctx, c.returnValue) : undefined;
                return new ReturnSignal(value);
            }
            case 'PrintStatement': {
                const c = code as unknown as PrintStatement;
                const evaluated = this.evaluateExpression(ctx, c.value);
                const name = typeof evaluated === 'object' && evaluated !== null && !Array.isArray(evaluated) ? entityNameOf(ctx, c.value) : undefined;
                const value = name === undefined ? evaluated : { name, ...evaluated };
                console.log('[script print]', value);
                ctx.events?.push({ kind: 'print', value, depth: cascadeDepth(ctx) });
                break;
            }
            case 'ConditionalBlock': {
                const c = code as unknown as ConditionalBlock;
                const condition = this.evaluateExpression(ctx, c.condition);
                for (const block of condition ? c.body : c.otherwise) {
                    const result = this.runCodeBlock(ctx, block);
                    if (result instanceof ReturnSignal) return result;
                }
                break;
            }
            case 'EventTrigger': {
                const name = code.target.val.ref?.name;
                if (name) this.fireEvent(ctx, name);
                break;
            }
            case 'QuestStatements': {
                const stmt = code as unknown as QuestStatements;
                const entity = stmt.target.val.ref;
                if (!entity) throw new Error(`Unresolved ${isQuestRef(stmt.target) ? 'quest' : 'objective'} ref: ${stmt.target.val.$refText}`);
                this.applyStatusAction(ctx, entity, stmt.status);
                break;
            }
            case 'ForStatement': {
                const c = code as unknown as ForStatement;
                const loopVarName = c.loopVar.name ?? '';
                const values = this.iterationValues(ctx, c.source);
                for (const value of values) {
                    ctx.scope[loopVarName] = value;
                    for (const block of c.body) {
                        const result = this.runCodeBlock(ctx, block);
                        if (result instanceof ReturnSignal) return result;
                    }
                }
                break;
            }
            case 'RemindStatement': {
                const c = code as unknown as RemindStatement;
                const pin = c.pin ? this.resolveRefChainToStatePath(ctx, c.pin) : undefined;

                // No `after`: fire the instant this statement runs - record it and run
                // any effect body in this same context. It never enters the time queue.
                if (!c.delay) {
                    const fired: FiredReminder = {
                        id: randomUUID(),
                        label: c.label,
                        severity: c.severity ?? 'info',
                        createdAtRound: ctx.clock,
                        firedAtRound: ctx.clock,
                        pin,
                        effectRan: false,
                    };
                    ctx.firedReminders?.push(fired);
                    if (c.body) {
                        this.runCodeBlock(ctx, c.body);
                        fired.effectRan = true;
                    }
                    break;
                }

                const amount = this.evaluateExpression(ctx, c.delay.amount);
                if (typeof amount !== 'number') throw new Error(`Duration amount must evaluate to a number`);
                const delayRounds = durationToRounds(amount, c.delay.unit);
                const bodyLocator = c.body ? computeRemindBodyLocator(c) : undefined;
                ctx.reminders.push({
                    id: randomUUID(),
                    label: c.label,
                    severity: c.severity ?? 'info',
                    createdAtRound: ctx.clock,
                    fireAtRound: ctx.clock + delayRounds,
                    pin,
                    bodyLocator,
                    locals: c.body ? capturedLocals(ctx, c.body) : undefined,
                });
                break;
            }
        }
        return undefined;
    }

    /** Runs an event's body and then its `on trigger` handlers; shared by the `trigger` statement and the UI's TRIGGER_EVENT. */
    fireEvent(ctx: EvalContext, name: string): void {
        if (!ctx.model) return;
        const seen = (ctx.triggeredEvents ??= new Set());
        // re-entrancy guard
        if (seen.has(name)) return;
        seen.add(name);
        ctx.events?.push({ kind: 'trigger', eventName: name, depth: cascadeDepth(ctx) });
        try {
            this.triggerEventByName(ctx.model, name, ctx);
            this.dispatchTriggerHandlers(ctx, name);
        } finally {
            seen.delete(name);
        }
    }

    private dispatchTriggerHandlers(ctx: EvalContext, eventName: string): void {
        const handlers = ctx.triggerHandlers?.get(eventName);
        if (!handlers?.length) return;
        for (const block of handlers) {
            if (ctx.firedHandlers?.has(block)) continue;
            this.fireHandler(ctx, block, `on trigger ${eventName}`);
        }
    }

    /**
     *  Runs a matched handler's body as its own cascade frame: marked fired before the
     *  body runs (so a write inside it can't re-trigger itself), and handlerDepth is
     *  incremented for the body's duration so nested writes/prints/triggers nest
     *  correctly under it in the events tree.
     **/
    private fireHandler(ctx: EvalContext, block: OnBlock, label: string): void {
        (ctx.firedHandlers ??= new Set()).add(block);
        this.runInFrame(ctx, block.$container, label, () => this.runCodeBlock(ctx, block.body));
    }

    /**
     *  One cascade frame: `this`/`parent` bound to `owner`, a `handler` event logged, and
     *  everything `run` does nested under it. Shared by change/trigger handlers and a
     *  quest or objective's `on completed` / `on failed` blocks.
     **/
    private runInFrame(ctx: EvalContext, owner: OwningObject, label: string, run: () => void): void {
        if ((ctx.handlerDepth ?? 0) >= MAX_CASCADE_DEPTH) {
            throw new Error(`Handlers and quest blocks are nested more than ${MAX_CASCADE_DEPTH} deep; they probably set each other off in a loop.`);
        }
        ctx.handlerDepth = (ctx.handlerDepth ?? 0) + 1;
        const previousThis = ctx.thisEntity;
        const previousParent = ctx.parentEntity;
        ctx.thisEntity = owner;
        ctx.parentEntity = parentOwningObject(owner);
        ctx.events?.push({ kind: 'handler', label, depth: cascadeDepth(ctx) });
        try {
            run();
        } finally {
            ctx.handlerDepth = (ctx.handlerDepth ?? 1) - 1;
            ctx.thisEntity = previousThis;
            ctx.parentEntity = previousParent;
        }
    }

    /**
     *  `accept` / `complete` / `fail` on a quest or objective. Returns whether it applied:
     *  an action that does not fit the current Status (`accept` on a quest that is not
     *  Available, anything on a finished one) is a silent no-op, so a script or handler can
     *  call these defensively. The new Status is written first, so the `on completed` /
     *  `on failed` blocks it then runs, and any action they take, already see it,
     *  which also stops a block from re-firing its own transition.
     **/
    applyStatusAction(ctx: EvalContext, entity: Quest | Objective, action: StatusAction): boolean {
        const transition = statusTransition(statusKindOf(entity), action, readPath(ctx, statusPathOf(entity)));
        if (!transition) return false;

        this.enterStatus(ctx, entity, transition.to, transition.runs);
        return true;
    }

    /**
     *  `set quest "X" . Status = ...`. Unlike the statements it does not check the transition
     *  rules, so it can jump anywhere and move backwards, but arriving at Completed/Completed
     *  or Failed runs the matching block just like `complete` / `fail` would. Setting the
     *  status it already has runs nothing, so a block that sets its own quest does not loop.
     **/
    private setStatus(ctx: EvalContext, entity: Quest | Objective, value: unknown): void {
        const arrived = typeof value === 'string' && value !== statusOf(ctx, entity);
        const runs = arrived ? statusBlockFor(statusKindOf(entity), value) : undefined;
        this.enterStatus(ctx, entity, value as string, runs);
    }

    /** Writes the new status first, then runs the block it triggers, so both already see it. */
    private enterStatus(ctx: EvalContext, entity: Quest | Objective, to: string, runs: StatusBlock | undefined): void {
        this.pushWrite(ctx, statusPathOf(entity), to);
        const blocks = runs ? entity[runs] : [];
        if (blocks.length > 0) {
            this.runInFrame(ctx, entity, `on ${runs} ${statusKindOf(entity)} "${entity.name}"`, () => {
                for (const block of blocks) this.runCodeBlock(ctx, block);
            });
        }
    }

    /**
     *  The automatic half of the status machine. Every command ends with this, so a quest
     *  unlocks (`enabled`) and a started quest or an objective finishes (`requirement`) the
     *  moment its condition becomes true, whatever caused it.
     *
     *  Repeated until nothing changes, so a transition made during the pass (a quest that
     *  completes, and the `on completed` block that unlocks another one declared earlier in
     *  the file) is picked up in the same command regardless of declaration order. Unlike
     *  `on change` handlers this cannot loop: a status only ever moves forward, so each
     *  entity transitions at most once and the pass count is bounded by their number.
     *
     *  An objective is only checked while its quest is Started, so a `requirement true`
     *  does not finish it before the quest has even been accepted. The explicit
     *  `complete objective` statement is not gated.
     **/
    recheckQuestStatuses(ctx: EvalContext): void {
        const quests = ctx.model?.World?.quests;
        if (!quests?.length) return;
        const maxPasses = quests.reduce((total, quest) => total + 1 + quest.objectives.length, 1);
        ctx.questRecheck = true;
        try {
            for (let pass = 0; pass < maxPasses && this.recheckPass(ctx, quests); pass++) { /* until stable */ }
        } finally {
            ctx.questRecheck = false;
        }
    }

    private recheckPass(ctx: EvalContext, quests: Quest[]): boolean {
        let changed = false;
        for (const quest of quests) {
            const status = statusOf(ctx, quest);
            if (status === 'Unavailable') {
                // No `enabled` clause means nothing gates it: with no statement that could
                // make it Available by hand, it would otherwise never be startable.
                changed = this.autoTransition(ctx, quest, quest.enabled[0], 'enable', true) || changed;
            } else if (status === 'Started') {
                changed = this.autoTransition(ctx, quest, quest.requirement[0], 'complete', false) || changed;
            }
            // Read again: the quest may just have finished above.
            if (statusOf(ctx, quest) !== 'Started') continue;
            for (const objective of quest.objectives) {
                if (statusOf(ctx, objective) === 'Incomplete') {
                    changed = this.autoTransition(ctx, objective, objective.requirement[0], 'complete', false) || changed;
                }
            }
        }
        return changed;
    }

    /**
     *  Applies `action` if `condition` holds now. `whenMissing` is the answer when there is
     *  no condition: `enabled` defaults to open, `requirement` to "only by hand".
     **/
    private autoTransition(ctx: EvalContext, entity: Quest | Objective, condition: Expression | undefined, action: StatusAction, whenMissing: boolean): boolean {
        return this.guarded(ctx, `${statusKindOf(entity)} "${entity.name}" ${action}`, () =>
            (condition ? Boolean(this.evaluateExpression(ctx, condition)) : whenMissing) && this.applyStatusAction(ctx, entity, action));
    }

    private readonly warnedAutoTransitions = new Set<string>();

    /**
     *  Runs one automatic transition so that a broken condition or `on completed` block
     *  cannot take every later command down with it - this pass runs on all of them, and a
     *  throw would otherwise repeat forever. On an error it undoes whatever the attempt
     *  queued, reports it once to the console, and counts as "did not apply"; that entity
     *  is simply tried again on the next command.
     **/
    private guarded(ctx: EvalContext, label: string, run: () => boolean): boolean {
        const mark = {
            writes: ctx.pendingOverlayWrites?.length ?? 0,
            events: ctx.events?.length ?? 0,
            reminders: ctx.reminders.length,
            fired: ctx.firedReminders?.length ?? 0,
        };
        try {
            return run();
        } catch (e) {
            ctx.pendingOverlayWrites?.splice(mark.writes);
            ctx.events?.splice(mark.events);
            ctx.reminders.splice(mark.reminders);
            ctx.firedReminders?.splice(mark.fired);
            const message = e instanceof Error ? e.message : String(e);
            const key = `${label}: ${message}`;
            if (!this.warnedAutoTransitions.has(key)) {
                this.warnedAutoTransitions.add(key);
                console.warn(`[quest status] ${label} skipped: ${message}`);
            }
            return false;
        }
    }

    /** 
     *  Resolves a RefChain to its StatePath address rather than its value 
     *  Used by RemindStatement's `show on <chain>` pin and by `set <chain> = <expr>`.
     **/
    private resolveRefChainToStatePath(ctx: EvalContext, chain: RefChain): StatePath {
        const head = chainHead(chain);
        if (isForeignRefItem(head)) throw new Error(`Another world can only be read for now.`);
        if (this.isItemChain(chain)) return this.resolveItemTarget(ctx, chain).path;
        if (isCurrentPartyRefItem(head)) {
            if (isCurrentPartyPointer(chain)) return currentPartyPath();
            return currentPartyMemberPath(ctx, chain);
        }
        // A for-loop-bound entity - same shortcut evaluateRefChain's fallback uses.
        if (isVariableRefItem(head)) {
            const headDecl = head.val.val.ref;
            const headValue = headDecl ? ctx.scope[headDecl.target ?? headDecl.name ?? ''] : undefined;
            if (isLoopEntityHandle(headValue)) return memberPath(headValue.path, chain);
            const local = this.localHeadDecl(chain);
            if (local) throw new CopyWriteError(`'${local.target ?? local.name}' holds a copy, so '${chain.$cstNode?.text ?? 'a member of it'}' cannot be stored into; write to the entity itself.`);
        }
        if (chain.rest.length === 0 && isThisRefItem(head)) {
            if (!ctx.thisEntity) throw new Error(`'this' is not available here`);
            const path = nodeToStatePath(ctx.thisEntity);
            if (!path) throw new Error(`'this' has no persistent address here`);
            return path;
        }
        if (chain.rest.length === 0 && isParentRefItem(head)) {
            if (!ctx.parentEntity) throw new Error(`'parent' is not available here`);
            const path = nodeToStatePath(ctx.parentEntity);
            if (!path) throw new Error(`'parent' has no persistent address here`);
            return path;
        }
        if (isRelationRefItem(head) && chain.rest.length === 1 && hasVariableEnd(head)) {
            return [...relationFactPath(ctx, head), { kind: 'variable', target: chain.rest[0].val.val.$refText }];
        }
        return this.resolveStaticRefChainToStatePath(chain);
    }

    /** What a `: npc` (etc.) variable or parameter holds: the entity's address, never a copy of it. */
    private referenceTo(ctx: EvalContext, expression: Expression, kind: ReferenceKind): LoopEntityHandle {
        const chain = unwrapExpression(expression);
        const expected = `Expected an entity of kind '${kind}'`;
        if (!isRefChain(chain)) throw new Error(`${expected}.`);
        // An untyped local or parameter holds a copy, which has no address to refer to.
        const local = this.localVariableName(chain);
        if (local !== undefined && local in ctx.scope && !isLoopEntityHandle(ctx.scope[local])) {
            throw new Error(`${expected}, but '${local}' holds a value.`);
        }
        const path = this.resolveRefChainToStatePath(ctx, chain);
        if (path[path.length - 1]?.kind !== kind) throw new Error(`${expected}, not '${chain.$cstNode?.text}'.`);
        return { __loopEntity: true, path };
    }

    /** The declaration `set n = ...` re-points, when the target is just a typed local. */
    private typedLocal(chain: RefChain): VariableDeclaration | undefined {
        const head = chainHead(chain);
        if (chain.rest.length > 0 || chain.indexes.length > 0 || chain.next || chain.field || !isVariableRefItem(head)) return undefined;
        const decl = head.val.val.ref;
        return decl?.entityType ? decl : undefined;
    }

    /** The local (function, event or script) variable a `x . member` chain starts from, else undefined. Its members are read off its own value. */
    private localHeadDecl(chain: RefChain): VariableDeclaration | undefined {
        const head = chainHead(chain);
        if (chain.rest.length === 0 || !isVariableRefItem(head)) return undefined;
        const decl = head.val.val.ref;
        return decl && !nodeToStatePath(decl) ? decl : undefined;
    }

    /** A chain that picks an item of an entity collection, or carries on after an index: its address is only known when it runs. */
    private isItemChain(chain: RefChain): boolean {
        return !!chain.next || (!!chain.field && chain.indexes.length > 0);
    }

    /** The scope key of a chain that is just one local (function or script scope) variable, else undefined. */
    private localVariableName(chain: RefChain): string | undefined {
        const head = chainHead(chain);
        if (chain.rest.length > 0 || this.isItemChain(chain) || !isVariableRefItem(head)) return undefined;
        const decl = head.val.val.ref;
        return decl ? (decl.target ?? decl.name ?? '') : head.val.val.$refText;
    }

    /** Where `set` stores: the variable's address, plus the list indexes (`Items[1]`) when it replaces one item of a list. */
    private resolveSetTarget(ctx: EvalContext, chain: RefChain): { path: StatePath; indexes: unknown[] } {
        if (this.isItemChain(chain)) return this.resolveItemTarget(ctx, chain);
        let path: StatePath;
        try {
            path = this.resolveRefChainToStatePath(ctx, chain);
        } catch (error) {
            if (error instanceof CopyWriteError) throw error;
            path = [];
        }
        return { path, indexes: chain.indexes.map(index => this.evaluateExpression(ctx, index)) };
    }

    /**
     *  The address a chain through an indexed entity item names (`quest "Q" . objectives[0] . Status`), found by
     *  walking to the item at run time, then appending the members after it. Any indexes on that last segment
     *  are returned, not applied: they pick an item of the list the variable holds.
     **/
    private resolveItemTarget(ctx: EvalContext, chain: RefChain): { path: StatePath; indexes: unknown[] } {
        let item = this.evaluateFirstSegment(ctx, chain);
        let tail = chain.next;
        if (!tail) {
            if (!isLoopEntityHandle(item)) throw new Error(`Expected an entity item, not ${describeItem(item)}.`);
            return { path: item.path, indexes: [] };
        }
        while (tail.next) {
            item = this.evaluateTail(ctx, item, tail);
            tail = tail.next;
        }
        if (!isLoopEntityHandle(item)) throw new Error(`Cannot store through ${describeItem(item)}; it needs an item of a collection of entities.`);
        const field: string | undefined = tail.field;
        if (field) throw new Error(`'.${field}' is read-only.`);
        const members: StatePath = tail.rest.map(member => ({ kind: 'variable' as const, target: member.val.val.$refText }));
        return { path: [...item.path, ...members], indexes: tail.indexes.map(index => this.evaluateExpression(ctx, index)) };
    }

    /** What a `for` iterates: a collection field straight off its head, or any chain that evaluates to a list. */
    private iterationValues(ctx: EvalContext, source: RefChain): unknown[] {
        const head = chainHead(source);
        if (isRelationRefItem(head)) return relationMatches(ctx, head);
        if (source.field && source.indexes.length === 0 && !source.next) return this.resolveFieldValue(ctx, source) as unknown[];
        return this.resolveListSource(ctx, source);
    }

    /** 
     * `for x in <variable holding a list>` - iterates a snapshot of the list, 
     * so a write-back to the same variable inside the body doesn't change what is iterated.
     **/
    private resolveListSource(ctx: EvalContext, source: RefChain): unknown[] {
        const value = this.evaluateRefChain(ctx, source);
        if (!Array.isArray(value)) {
            throw new Error(`'for ... in' needs a list, but ${source.$cstNode?.text ?? 'the source'} is not one`);
        }
        return [...value];
    }

    /** 
     *  A statement-position call of a predefined function flagged `writesBack` (see PREDEFINED_SIGNATURES) 
     *  also stores its result into its first argument, so:
     *  `call predefined append with inventory, "sword"` reads as a mutation while the function itself stays pure.
     *  The validator guarantees the first argument is a variable.
     *  In expression position nothing is written - only this statement case of `runCode` calls this.
     **/
    private writeBackIfRequested(ctx: EvalContext, call: FunctionCall, result: unknown): void {
        if (!call.predefined || !getPredefinedSignature(call.predefinedTarget ?? '')?.writesBack) return;
        const target = unwrapExpression(call.params[0]);
        if (!isRefChain(target)) throw new Error(`'${call.predefinedTarget}' needs a variable as its first argument`);
        this.writeValue(ctx, target, result);
    }

    /** 
     *  Records a persistent write: queues it for the caller to flush to the overlay,
     *  and logs it in `ctx.events` at the position it actually ran, so print output
     *  and writes can be rendered interleaved instead of grouped by kind. 
     **/
    pushWrite(ctx: EvalContext, path: StatePath, value: unknown): void {
        assertValidStatusWrite(path, value);
        const before = readPath(ctx, path);
        (ctx.pendingOverlayWrites ??= []).push({ path, value });
        ctx.events?.push({ kind: 'write', path, value, depth: cascadeDepth(ctx) });
        this.dispatchChangeHandlers(ctx, path, before, value);
    }

    private dispatchChangeHandlers(ctx: EvalContext, path: StatePath, before: unknown, after: unknown): void {
        const handlers = ctx.changeHandlers?.get(encodeStatePath(path));
        if (!handlers?.length) return;
        for (const block of handlers) {
            if (ctx.firedHandlers?.has(block)) continue;
            const occ = block.occurrence as ChangeOccurrence;
            if (this.changeHandlerMatches(ctx, occ, before, after)) {
                this.fireHandler(ctx, block, `on change ${occ.target.$cstNode?.text ?? ''}`);
            }
        }
    }

    /** 
     *  Edge-triggered on all three `ChangeOccurrence` shapes, not just the pre/post-value it's checked against
     *  otherwise fires on the write that actually caused it, 
     *  `firedHandlers` a no-op rewrite (same value written again) would spuriously refire it every time. 
     **/
    private changeHandlerMatches(ctx: EvalContext, occ: ChangeOccurrence, before: unknown, after: unknown): boolean {
        if (occ.toValue) {
            const target = this.evaluateExpression(ctx, occ.toValue);
            return !this.valuesEqual(before, target) && this.valuesEqual(after, target);
        }
        if (occ.guard) {
            const afterMatch = Boolean(this.evaluateExpression(ctx, occ.guard));
            if (!afterMatch) return false;
            const pending = ctx.pendingOverlayWrites!;
            const thisWrite = pending.pop()!;
            const beforeMatch = Boolean(this.evaluateExpression(ctx, occ.guard));
            pending.push(thisWrite);
            return !beforeMatch;
        }
        return !this.valuesEqual(before, after);
    }

    private valuesEqual(a: unknown, b: unknown): boolean {
        return JSON.stringify(a) === JSON.stringify(b);
    }

    /** 
     *  Stores `value` into the variable a chain names: a bare local variable lands in
     *  the scope, an entity- or world-owned one (or a loop entity's member) becomes a
     *  pending overlay write for the caller to flush. 
     **/
    private writeValue(ctx: EvalContext, chain: RefChain, value: unknown): void {
        const head = chainHead(chain);
        if (this.isItemChain(chain)) {
            const { path, indexes } = this.resolveItemTarget(ctx, chain);
            if (path[path.length - 1]?.kind !== 'variable') throw new Error('Cannot store into a target that is not a variable');
            this.pushWrite(ctx, path, indexes.length === 0 ? value : replaceAtIndexes(readPath(ctx, path), indexes, value));
            return;
        }
        const indexes = chain.indexes.map(index => this.evaluateExpression(ctx, index));
        // With `[i]` the value replaces one item of the list the variable holds, not the variable.
        const stored = (whole: unknown) => indexes.length === 0 ? value : replaceAtIndexes(whole, indexes, value);

        if (chain.rest.length === 0 && isVariableRefItem(head)) {
            const ref = head.val.val;
            const decl = ref.ref;
            const path = decl ? nodeToStatePath(decl) : undefined;
            if (path) {
                this.pushWrite(ctx, path, stored(readPath(ctx, path)));
            } else {
                const name = decl?.target ?? decl?.name ?? ref.$refText;
                ctx.scope[name] = stored(ctx.scope[name]);
            }
            return;
        }
        const path = this.resolveRefChainToStatePath(ctx, chain);
        if (path[path.length - 1]?.kind !== 'variable') {
            throw new Error('Cannot store into a target that is not a variable');
        }
        this.pushWrite(ctx, path, stored(readPath(ctx, path)));
    }

    /** 
     *  Resolves a `for`'s collection *source* to the values the loop variable takes on,
     *  one iteration each. `DndDslValidator.checkCollectionField` already rejects an
     *  unknown field at parse time, so `field` here is trusted to be legal for `head`'s
     *  resolved type - this only decides, per field, what an element becomes. 
     **/
    private resolveFieldValue(ctx: EvalContext, chain: RefChain): unknown {
        const start = chainHead(chain);
        if (isVariableRefItem(start)) {
            const decl = start.val.val.ref;
            const value = decl ? ctx.scope[decl.target ?? decl.name ?? ''] : undefined;
            // A loop variable over `exits` is a plain record, not an entity handle (see fieldValueOf).
            if (typeof value === 'object' && value !== null && !isLoopEntityHandle(value) && chain.field! in value) {
                return (value as Record<string, unknown>)[chain.field!];
            }
        }
        const head = this.resolveCollectionHead(ctx, start);
        if (!head) throw new Error(`Unresolved collection head: ${start.$type}`);
        return this.fieldValueOf(ctx, head, chain.field!);
    }

    /** What `<entity> . <field>` is: a scalar read straight off the node, or the collection with each item as its runtime shape. */
    private fieldValueOf(ctx: EvalContext, head: AstNode, field: string): unknown {
        // Scalar fields read straight off the entity node.
        if (field === 'name' || field === 'description') {
            return (head as unknown as Record<string, unknown>)[field];
        }

        const items = (head as unknown as Record<string, unknown>)[field];
        if (!Array.isArray(items)) throw new Error(`'${field}' is not a collection on ${head.$type}`);
        switch (field) {
            // Entities with their own `.variables` - bind a live handle so `x.member`
            // reads/writes persist through the entity's real StatePath.
            case 'npcs': case 'factions': case 'parties': case 'locations': case 'quests': case 'objectives': case 'sublocations':
                return (items as AstNode[])
                    .map(node => makeEntityHandle(node))
                    .filter((handle): handle is LoopEntityHandle => handle !== undefined);
            // Named, but no `.variables` of their own - bind the name only.
            case 'events': case 'functions': case 'states':
                return (items as { name: string }[]).map(node => node.name);
            // StateValueDecl - same runtime representation as a StateValueRef elsewhere
            // in the interpreter (a bare name string), not an entity.
            case 'values':
                return (items as StateValueDecl[]).map(v => v.name);
            // LocationExit - not StatePath-addressable, so a small plain record instead
            // of a live handle; `target` resolves the exit's own cross-reference.
            case 'exits':
                return (items as LocationExit[]).map(exit => ({
                    name: exit.name,
                    source: exit.$container.name,
                    target: exit.exit?.ref?.name,
                    // `["Locked"]` has no value, so it reads as true.
                    identifiers: exit.identifiers.map(i => ({ tag: i.tag, value: i.value ? this.evaluateExpression(ctx, i.value as unknown as Expression) : true })),
                }));
            // The VariableDeclarations themselves - bind each one's current value.
            case 'variables':
                return (items as VariableDeclaration[]).filter(v => !isHiddenVariable(v.target)).map(v => {
                    // The declaration's own value is the initial one; the current value is in the served state.
                    const path = nodeToStatePath(v);
                    return path ? readPath(ctx, path) : v.value ? this.evaluateExpression(ctx, v.value) : undefined;
                });
            default:
                throw new Error(`Unsupported collection field: ${field}`);
        }
    }

    /** 
     *  Resolves a CollectionRef's head to the concrete node its field is read off.
     *  Location/Quest/Npc/Faction/Party reuse their existing cross-reference; World has none 
     *  (only one per document); State's is a direct [State:ID] reference 
     *  (see the grammar comment on StateRefItem) resolved by Langium's own default scoping.
     *  A VariableRefItem head is only meaningful here when it's a `for`-loop variable
     *  bound to a LoopEntityHandle - its path is resolved back to the live node. 
     **/
    private resolveCollectionHead(ctx: EvalContext, start: ChainHead): AstNode | undefined {
        if (isLocationRefItem(start)) return start.val.val.ref;
        if (isQuestRefItem(start)) return start.val.val.ref;
        if (isObjectiveRefItem(start)) return start.val.val.ref;
        if (isNpcRefItem(start)) return start.val.val.ref;
        if (isFactionRefItem(start)) return start.val.val.ref;
        if (isPartyRefItem(start)) return start.val.val.ref;
        if (isCurrentPartyRefItem(start)) return currentPartyNode(ctx);
        if (isWorldRefItem(start)) return ctx.model?.World;
        if (isStateRefItem(start)) return start.val.ref;
        if (isThisRefItem(start)) return ctx.thisEntity;
        if (isParentRefItem(start)) return ctx.parentEntity;
        if (isVariableRefItem(start)) {
            const decl = start.val.val.ref;
            const value = decl ? ctx.scope[decl.target ?? decl.name ?? ''] : undefined;
            if (isLoopEntityHandle(value)) {
                if (!ctx.model) throw new Error(`No live model available to resolve '${decl?.name}'`);
                return statePathToNode(ctx.model, value.path) as AstNode | undefined;
            }
        }
        return undefined;
    }

}
