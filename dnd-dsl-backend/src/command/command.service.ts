import type { AstNode } from 'langium';
import { Injectable } from '@nestjs/common';
import { WorldStateService } from '../world-state/world-state.service.js';
import { LangiumInterpreterService, type EvalContext, type InterpreterEvent } from '../langium-interpreter/langium-interpreter.service.js';
import { StateSyncGateway } from '../state-sync/state-sync.gateway.js';

import { isVariableDeclaration, type Model } from '@dnd-language/index.js';
import { canonicalStatePath, encodeStatePath, resolveVariableContainer, statePathToNode } from '@dnd-language/evaluation/dnd-dsl-state-path.js';
import { durationToRounds } from '@dnd-language/evaluation/dnd-dsl-clock.js';
import { foreignWorldNames } from '@dnd-language/evaluation/dnd-dsl-foreign.js';
import { assertValidStatusWrite } from '@dnd-language/evaluation/dnd-dsl-status.js';
import { resolveRemindBodyLocator, type FiredReminder, type ScheduledReminder } from '@dnd-language/evaluation/dnd-dsl-reminders.js';
import {
  AckReminderCommand,
  AdvanceTimeCommand,
  AssignRuntimeVariableCommand,
  AssignVariableCommand,
  CallFunctionCommand,
  Command,
  CommandResponse,
  RunScriptCommand,
  ScriptEvent,
  TriggerEventCommand,
} from '@dnd-language/evaluation/dnd-dsl-commands.js';

/** The most due rounds one ADVANCE_TIME runs reminders for. */
export const MAX_REMINDER_STEPS = 10_000;

/** Represents the state of the world at a specific point in time. */
type RuntimeStateSnapshot = {
  overlay: Record<string, unknown>;
  runtimeVars: Record<string, unknown>;
  clock: number;
  reminders: ScheduledReminder[];
  firedReminders: FiredReminder[];
};

const nonEmpty = <T,>(arr: T[]): T[] | undefined => (arr.length ? arr : undefined);

/** Represents a single command execution in the history, including the state before and after execution. */
type HistoryEntry = {
  command: Command;
  previous: RuntimeStateSnapshot;
  /**
   *  Captured for every command. Redo restores it instead of re-running the command, which
   *  could be non-deterministic (a random predefined function, or handlers that roll dice).
   **/
  post: RuntimeStateSnapshot;
};

@Injectable()
export class CommandService {
  private readonly history: HistoryEntry[] = [];
  private readonly future: HistoryEntry[] = [];

  constructor(
    private readonly worldStateService: WorldStateService,
    private readonly interpreterService: LangiumInterpreterService,
    private readonly stateSyncGateway: StateSyncGateway,
  ) {}

  private queue: Promise<unknown> = Promise.resolve();

  /** Commands run one at a time: a script awaits mid-command, and another command must not slip into that gap. */
  execute(cmd: Command, before?: () => void): Promise<CommandResponse> {
    // `before` runs in the command's own queue slot, so it sees exactly the state the command starts from.
    const run = this.queue.then(() => { before?.(); return this.runCommand(cmd); });
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** A command that throws leaves the world as it was: nothing half-applied, no history step. */
  private async runCommand(cmd: Command): Promise<CommandResponse> {
    const previous = this.snapshotRuntimeState();
    let response: CommandResponse;
    try {
      response = await this.dispatch(cmd, previous);
    } catch (e) {
      this.restoreRuntimeState(previous);
      throw e;
    }
    this.stateSyncGateway.broadcastState(response);
    return response;
  }

  private async dispatch(cmd: Command, previous: RuntimeStateSnapshot): Promise<CommandResponse> {
    switch (cmd.type) {
      case 'CALL_FUNCTION': return this.executeCallFunction(cmd, previous);
      case 'TRIGGER_EVENT': return this.executeTriggerEvent(cmd, previous);
      case 'ADVANCE_TIME': return this.executeAdvanceTime(cmd, previous);
      case 'RUN_SCRIPT': return this.executeRunScript(cmd, previous);
      case 'RESET_STATE': this.worldStateService.resetOverlay(); this.commit(cmd, previous); return this.buildResponse();
      default: return this.executePlainCommand(cmd, previous);
    }
  }

  // Only the page StateSyncGateway currently considers "in control" may rewind the shared history.
  undo(clientId: string): CommandResponse {
    this.assertController(clientId);
    const entry = this.history.pop();
    if (entry) {
      this.future.unshift(entry);
      this.restoreRuntimeState(entry.previous);
      this.worldStateService.persistOverlay();
    }
    const response = this.buildResponse();
    this.stateSyncGateway.broadcastState(response);
    return response;
  }

  redo(clientId: string): CommandResponse {
    this.assertController(clientId);
    const entry = this.future.shift();
    if (entry) {
      this.restoreRuntimeState(entry.post);
      this.worldStateService.persistOverlay();
      this.history.push(entry);
    }
    const response = this.buildResponse();
    this.stateSyncGateway.broadcastState(response);
    return response;
  }

  private assertController(clientId: string): void {
    if (!this.stateSyncGateway.isController(clientId)) {
      throw new Error('Only the page currently in control may undo/redo.');
    }
  }

  /** Forgets every undo and redo step: they describe a world or state that is no longer loaded. */
  resetHistory(): void {
    this.history.length = 0;
    this.future.length = 0;
  }

  /**
   *  Pushes the current state to every connected page with no change of its own.
   *  Used after a POST /parse reparse, which doesn't go through execute().
   **/
  notifyWorldReloaded(): void {
    this.stateSyncGateway.broadcastState(this.buildResponse());
  }

  /** ASSIGN_VARIABLE, ASSIGN_RUNTIME_VARIABLE, ACK_REMINDER. A write can still fire `on change` handlers and finish a quest. */
  private executePlainCommand(cmd: Command, previous: RuntimeStateSnapshot): CommandResponse {
    const model = this.worldStateService.getModel();
    if (!model) {
      // Runtime variables and reminder acks need no world; ASSIGN_VARIABLE reports the missing model itself.
      this.applyCommand(cmd);
      this.commit(cmd, previous);
      return this.buildResponse();
    }

    const state = this.worldStateService.getWorldState();
    state.runtimeVariables ??= {};
    const ctx = this.newEvalContext(model, state.runtimeVariables);
    this.applyCommand(cmd, ctx);
    return this.finish(cmd, previous, ctx);
  }

  private executeCallFunction(cmd: CallFunctionCommand, previous: RuntimeStateSnapshot): CommandResponse {
    const model = this.worldStateService.getModel();
    if (!model) throw new Error('No model loaded');

    const state = this.worldStateService.getWorldState();
    const ctx = this.newEvalContext(model, { ...(state.runtimeVariables ?? {}) });
    const result = this.interpreterService.callFunctionByName(model, cmd.functionName, cmd.args, ctx);
    return this.finish(cmd, previous, ctx, { result });
  }

  private executeTriggerEvent(cmd: TriggerEventCommand, previous: RuntimeStateSnapshot): CommandResponse {
    const model = this.worldStateService.getModel();
    if (!model) throw new Error('No model loaded');

    const state = this.worldStateService.getWorldState();
    state.runtimeVariables ??= {};

    // Pass runtimeVariables directly so in-place mutations from VariableAssignment
    // and VariableDeclaration statements inside the event body persist.
    // fireEvent marks the event as running, so a self-`trigger` is guarded too.
    const ctx = this.newEvalContext(model, state.runtimeVariables);
    this.interpreterService.fireEvent(ctx, cmd.eventName);
    return this.finish(cmd, previous, ctx);
  }

  private executeAdvanceTime(cmd: AdvanceTimeCommand, previous: RuntimeStateSnapshot): CommandResponse {
    const model = this.worldStateService.getModel();
    if (!model) throw new Error('No model loaded');

    const clock = this.worldStateService.clock;
    const until = clock.now + durationToRounds(cmd.amount, cmd.unit);

    const state = this.worldStateService.getWorldState();
    state.runtimeVariables ??= {};
    const justFired: FiredReminder[] = [];
    const firedFromBodies: FiredReminder[] = [];
    const allEvents: InterpreterEvent[] = [];
    const warnedNodes = new Set<AstNode>();
    // Due round by due round, so each body runs at its own time and a reminder a body schedules within the span fires too.
    for (let steps = 0, batch = clock.fireNext(until); batch.length > 0; batch = clock.fireNext(until)) {
      if (++steps > MAX_REMINDER_STEPS) {
        throw new Error(`More than ${MAX_REMINDER_STEPS} reminder rounds in one time step: a reminder probably keeps scheduling itself without delay.`);
      }
      justFired.push(...batch);
      for (const reminder of batch) {
        if (!reminder.bodyLocator) continue;
        const codeBlock = resolveRemindBodyLocator(model, reminder.bodyLocator);
        if (!codeBlock) {
          console.warn(`Reminder '${reminder.id}' effect body no longer resolves - skipping.`);
          continue;
        }
        // The saved locals are laid over the runtime variables, cloned so a run cannot change what undo restores.
        const scope = reminder.locals
          ? Object.assign(Object.create(state.runtimeVariables), structuredClone(reminder.locals))
          : state.runtimeVariables;
        const ctx = this.newEvalContext(model, scope, { firedReminders: firedFromBodies, events: allEvents, warnedNodes });
        try {
          this.interpreterService.runCodeBlock(ctx, codeBlock);
          this.flushPendingWrites(ctx);
          reminder.effectRan = true;
        } catch (e) {
          console.error(`Reminder '${reminder.id}' effect body threw:`, e);
        }
      }

      // A reminder body may have satisfied a quest condition, which the next round's bodies should see.
      this.recheckAfterTime(model, state.runtimeVariables, firedFromBodies, allEvents, warnedNodes);
    }
    clock.now = until;
    // Time passing can satisfy a quest condition too.
    this.recheckAfterTime(model, state.runtimeVariables, firedFromBodies, allEvents, warnedNodes);
    clock.addFired(firedFromBodies);

    this.commit(cmd, previous);
    return { ...this.buildResponse(), firedReminders: [...justFired, ...firedFromBodies], events: this.encodeEvents(allEvents) };
  }

  /**
   *  Parses + links the script against the loaded world, runs it in isolation
   *  (scope/reminders are copies, entity writes are deferred), then commits
   *  everything as one HistoryEntry. A parse or runtime failure commits nothing.
   **/
  private recheckAfterTime(model: Model, scope: Record<string, unknown>, firedReminders: FiredReminder[], events: InterpreterEvent[], warnedNodes: Set<AstNode>): void {
    const ctx = this.newEvalContext(model, scope, { firedReminders, events, warnedNodes });
    this.interpreterService.recheckQuestStatuses(ctx);
    this.flushPendingWrites(ctx);
  }

  private async executeRunScript(cmd: RunScriptCommand, previous: RuntimeStateSnapshot): Promise<CommandResponse> {
    const model = this.worldStateService.getModel();
    if (!model) throw new Error('No world is loaded');

    const { codeBlock, errors } = await this.worldStateService.parseScript(cmd.source);
    if (errors.length || !codeBlock) {
      throw new Error(errors.map(e => `line ${e.line + 1}: ${e.message}`).join('\n') || 'Empty script');
    }
    await this.worldStateService.prepareForeign(foreignWorldNames(codeBlock, model.World.name));

    const state = this.worldStateService.getWorldState();
    const ctx = this.newEvalContext(model, { ...(state.runtimeVariables ?? {}) }, {
      reminders: structuredClone(this.worldStateService.clock.reminders),
    });

    let returnValue: unknown;
    try {
      returnValue = this.interpreterService.runScript(ctx, codeBlock);
    } catch (e) {
      throw new Error(`Script failed: ${e instanceof Error ? e.message : String(e)}`);
    }
    this.interpreterService.recheckQuestStatuses(ctx);

    // The script's own scope and reminders replace the world's, so they are installed before the shared end.
    state.runtimeVariables = ctx.scope;
    this.worldStateService.clock.reminders = ctx.reminders;
    return this.finish(cmd, previous, ctx, { scriptResult: { returnValue } }, false);
  }

  /**
   *  The end shared by every command that runs on an EvalContext: the automatic quest pass (unless the caller
   *  already ran it), fired reminders and queued writes into the world, then the commit and the response.
   **/
  private finish(cmd: Command, previous: RuntimeStateSnapshot, ctx: EvalContext, extra: Partial<CommandResponse> = {}, recheck = true): CommandResponse {
    if (recheck) this.interpreterService.recheckQuestStatuses(ctx);
    this.worldStateService.clock.addFired(ctx.firedReminders!);
    this.flushPendingWrites(ctx);
    this.commit(cmd, previous);
    return { ...this.buildResponse(), ...extra, firedReminders: nonEmpty(ctx.firedReminders!), events: this.encodeEvents(ctx.events!) };
  }

  /** One user action is one history entry: its `post` snapshot, a cleared redo stack, and the overlay on disk. */
  private commit(cmd: Command, previous: RuntimeStateSnapshot): void {
    const post = this.snapshotRuntimeState();
    this.worldStateService.persistOverlay();
    this.history.push({ command: cmd, previous, post });
    this.future.splice(0);
  }

  /**
   *  The one place the interpreter context is built, so every command path gets the same
   *  capabilities: `trigger` needs `model`, and entity writes need `pendingOverlayWrites` plus a flush
   **/
  private newEvalContext(model: Model, scope: Record<string, unknown>, extras: Partial<EvalContext> = {}): EvalContext {
    const { changeHandlers, triggerHandlers } = this.worldStateService.getHandlerIndex();
    return {
      scope,
      worldState: this.worldStateService.getWorldState(),
      clock: this.worldStateService.clock.now,
      reminders: this.worldStateService.clock.reminders,
      model,
      pendingOverlayWrites: [],
      triggeredEvents: new Set(),
      firedReminders: [],
      events: [],
      changeHandlers,
      triggerHandlers,
      firedHandlers: new Set(),
      foreign: this.worldStateService.getForeignWorlds(),
      locate: node => this.worldStateService.locate(node),
      warnedNodes: new Set(),
      knownRecheckWarnings: this.worldStateService.knownRecheckWarnings,
      ...extras,
    };
  }

  private flushPendingWrites(ctx: EvalContext): void {
    for (const w of ctx.pendingOverlayWrites ?? []) {
      this.worldStateService.setOverlayEntry(w.path, w.value);
    }
  }

  /** Encodes an interpreter-side event log (StatePath writes) into the wire shape
   *  (string paths) every command response shares, or undefined when nothing ran. */
  private encodeEvents(events: InterpreterEvent[]): ScriptEvent[] | undefined {
    return nonEmpty(events)?.map(e => e.kind === 'write' ? { ...e, path: encodeStatePath(e.path) } : e);
  }

  private applyCommand(cmd: Command, ctx?: EvalContext): void {
    switch (cmd.type) {
      case 'ASSIGN_VARIABLE': this.applyAssignVariable(cmd, ctx); break;
      case 'ASSIGN_RUNTIME_VARIABLE': this.applyAssignRuntimeVariable(cmd); break;
      case 'ACK_REMINDER': this.applyAckReminder(cmd); break;
    }
  }

  private applyAckReminder(cmd: AckReminderCommand): void {
    if (!this.worldStateService.clock.ack(cmd.reminderId)) {
      throw new Error(`No fired reminder with id '${cmd.reminderId}' to acknowledge`);
    }
  }

  private applyAssignRuntimeVariable(cmd: AssignRuntimeVariableCommand): void {
    const state = this.worldStateService.getWorldState();
    state.runtimeVariables ??= {};
    state.runtimeVariables[cmd.variableName] = cmd.newValue;
  }

  /**
   *  If the leaf variable itself doesn't exist yet, that's not an error as long as its parent container does.
   *  ASSIGN_VARIABLE creates it in that case using WorldStateService.setOverlayEntry()
   **/
  private applyAssignVariable(cmd: AssignVariableCommand, ctx?: EvalContext): void {
    const model = this.worldStateService.getModel();
    if (!model) throw new Error('No model loaded');

    // A client may still send a sublocation by its own name alone; the overlay is keyed by the full path.
    const path = canonicalStatePath(model, cmd.path);
    if (!path) throw new Error(`Unresolved state path for ASSIGN_VARIABLE: ${JSON.stringify(cmd.path)}`);

    const node = statePathToNode(model, path);
    if (node) {
      if (!isVariableDeclaration(node)) {
        throw new Error(`Path does not point to a variable: ${JSON.stringify(cmd.path)}`);
      }
      if (node.isComputed === 'computed') {
        throw new Error(`Cannot assign to computed variable at path: ${JSON.stringify(cmd.path)}`);
      }
    } else if (!resolveVariableContainer(model, path)) {
      throw new Error(`Unresolved state path for ASSIGN_VARIABLE: ${JSON.stringify(cmd.path)}`);
    }

    assertValidStatusWrite(path, cmd.newValue);
    // Through the interpreter so `on change` handlers fire; the caller flushes the queued writes.
    if (ctx) this.interpreterService.pushWrite(ctx, path, cmd.newValue);
    else this.worldStateService.setOverlayEntry(path, cmd.newValue);
  }

  private getRuntimeVariables(): Record<string, unknown> {
    return this.worldStateService.getWorldState().runtimeVariables ?? {};
  }

  private setRuntimeVariables(vars: Record<string, unknown>): void {
    this.worldStateService.getWorldState().runtimeVariables = vars;
  }

  private snapshotRuntimeState(): RuntimeStateSnapshot {
    return {
      overlay: structuredClone(this.worldStateService.getOverlay()),
      runtimeVars: structuredClone(this.getRuntimeVariables()),
      clock: this.worldStateService.clock.now,
      reminders: structuredClone(this.worldStateService.clock.reminders),
      firedReminders: structuredClone(this.worldStateService.clock.fired),
    };
  }

  private restoreRuntimeState(snapshot: RuntimeStateSnapshot): void {
    this.worldStateService.restoreOverlay(structuredClone(snapshot.overlay));
    this.setRuntimeVariables(structuredClone(snapshot.runtimeVars));
    this.worldStateService.clock.now = snapshot.clock;
    this.worldStateService.clock.reminders = structuredClone(snapshot.reminders);
    this.worldStateService.clock.fired = structuredClone(snapshot.firedReminders);
  }

  private buildResponse(): CommandResponse {
    return {
      worldState: this.worldStateService.getWorldState(),
      canUndo: this.history.length > 0,
      canRedo: this.future.length > 0,
    };
  }
}
