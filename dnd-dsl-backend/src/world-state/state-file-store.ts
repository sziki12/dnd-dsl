import fs from 'fs';
import type { StateOverlayFile } from './state-overlay.types.js';

// The `<world>.state.json` sidecar. These functions only touch the disk; the path comes from `sidecarPath`.

/** The saved state, or undefined when the world has none yet. */
export function readStateFile(file: string): StateOverlayFile | undefined {
    return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf-8')) as StateOverlayFile) : undefined;
}

export function writeStateFile(file: string, state: StateOverlayFile): void {
    fs.writeFileSync(file, JSON.stringify(state, null, 2), 'utf-8');
}

export function deleteStateFile(file: string): void {
    if (fs.existsSync(file)) fs.unlinkSync(file);
}
