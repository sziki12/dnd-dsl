import fs from 'fs';
import os from 'os';
import path from 'path';
import { AdventureService } from './adventure.service.js';
import { hasStateToKeep } from './adventure-store.js';
import { CommandService } from '../command/command.service.js';
import { readStateFile, writeStateFile } from '../world-state/state-file-store.js';

// Jest cannot load langium, so everything that reaches it is replaced; the files on disk are real.
jest.mock('langium', () => ({}), { virtual: true });
jest.mock('@dnd-language/index.js', () => ({}));
jest.mock('@dnd-language/world-files.js', () => ({}));
jest.mock('@dnd-language/evaluation/dnd-dsl-outline.js', () => ({}));
jest.mock('@dnd-language/evaluation/dnd-dsl-state-path.js', () => ({}));
jest.mock('@dnd-language/evaluation/dnd-dsl-clock.js', () => ({}));
jest.mock('@dnd-language/evaluation/dnd-dsl-foreign.js', () => ({}));
jest.mock('@dnd-language/evaluation/dnd-dsl-status.js', () => ({}));
jest.mock('@dnd-language/evaluation/dnd-dsl-reminders.js', () => ({}));
jest.mock('@dnd-cli/main.js', () => ({}));
jest.mock('./world-registry.service.js', () => ({ WorldRegistry: class {} }));
jest.mock('../file/file.service.js', () => ({ FileService: class {} }));
jest.mock('../settings/settings.service.js', () => ({ SettingsService: class {} }));
jest.mock('../world-state/world-state.service.js', () => ({ WorldStateService: class {} }));
jest.mock('../state-sync/state-sync.gateway.js', () => ({ StateSyncGateway: class {} }));
jest.mock('../langium-interpreter/langium-interpreter.service.js', () => ({ LangiumInterpreterService: class {} }));

describe('state reset', () => {
    let root: string;
    let statePath: string;
    let world: ReturnType<typeof fakeWorld>;
    let commands: CommandService;
    let service: AdventureService;

    const statesFolder = () => path.join(root, 'Adv', 'World.states');
    const backups = () => (fs.existsSync(statesFolder()) ? fs.readdirSync(statesFolder()) : []);

    function fakeWorld() {
        const clock = { now: 5, reminders: [] as unknown[], fired: [] as unknown[] };
        return {
            clock,
            overlay: { gold: 10 } as Record<string, unknown>,
            state: { runtimeVariables: { seen: true } } as { runtimeVariables?: Record<string, unknown> },
            getModel: () => ({}),
            getOverlay() { return this.overlay; },
            getWorldState() { return this.state; },
            snapshotOverlayFile() {
                return { version: 1 as const, entries: this.overlay, clock: clock.now, reminders: [], firedReminders: [] };
            },
            restoreOverlay(overlay: Record<string, unknown>) { this.overlay = overlay; this.state = {}; },
            resetOverlay() { this.overlay = {}; this.state = {}; clock.now = 0; },
            persistOverlay() { writeStateFile(statePath, this.snapshotOverlayFile()); },
        };
    }

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'reset-'));
        fs.mkdirSync(path.join(root, 'Adv'));
        statePath = path.join(root, 'Adv', 'World.state.json');
        world = fakeWorld();
        world.persistOverlay();
        const gateway = { broadcastState: () => undefined, isController: () => true };
        commands = new CommandService(world as never, {} as never, gateway as never);
        service = new AdventureService(
            { requireSourceFolder: () => root, setLastWorld: () => undefined } as never,
            { getStateFilePath: (_: string, name: string) => path.join(root, 'Adv', `${name}.state.json`) } as never,
            world as never, commands, gateway as never, {} as never,
        );
        service['markLoaded']('Adv', 'World');
    });

    afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

    it('resets the open world, keeping the old state as a named state and one undo step', async () => {
        await service.resetState('Adv', 'World');

        expect(readStateFile(statePath)).toMatchObject({ entries: {}, clock: 0 });
        expect(backups()).toHaveLength(1);
        expect(backups()[0]).toMatch(/^before reset /);
        expect(readStateFile(path.join(statesFolder(), backups()[0]))).toMatchObject({ entries: { gold: 10 }, clock: 5 });

        const undone = commands.undo('page');
        expect(undone.canUndo).toBe(false);
        expect(undone.worldState.runtimeVariables).toEqual({ seen: true });
        expect(readStateFile(statePath)).toMatchObject({ entries: { gold: 10 }, clock: 5 });

        commands.redo('page');
        expect(readStateFile(statePath)).toMatchObject({ entries: {}, clock: 0 });
    });

    it('adds no second backup when there is nothing left to keep', async () => {
        await service.resetState('Adv', 'World');
        await service.resetState('Adv', 'World');

        expect(backups()).toHaveLength(1);
    });

    it.each([
        ['an edited value', { entries: { gold: 1 } }],
        ['time passed', { clock: 1 }],
        ['a scheduled reminder', { reminders: [{}] }],
        ['a fired reminder', { firedReminders: [{}] }],
    ])('keeps a state that holds only %s', (_, part) => {
        expect(hasStateToKeep({ version: 1, entries: {}, ...part } as never)).toBe(true);
    });

    it('resets nothing when the backup cannot be written', async () => {
        fs.writeFileSync(statesFolder(), 'a file where the folder should be');

        await expect(service.resetState('Adv', 'World')).rejects.toThrow();

        expect(world.overlay).toEqual({ gold: 10 });
        expect(readStateFile(statePath)).toMatchObject({ entries: { gold: 10 } });
    });

    it('keeps a copy of a closed world state before deleting it, even an unreadable one', async () => {
        const closed = path.join(root, 'Adv', 'Other.state.json');
        fs.writeFileSync(closed, 'not json');

        await service.resetState('Adv', 'Other');

        const folder = path.join(root, 'Adv', 'Other.states');
        expect(fs.existsSync(closed)).toBe(false);
        expect(fs.readFileSync(path.join(folder, fs.readdirSync(folder)[0]), 'utf-8')).toBe('not json');
        expect(world.overlay).toEqual({ gold: 10 });
    });
});
