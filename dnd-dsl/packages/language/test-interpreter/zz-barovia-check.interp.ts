import { readFileSync } from "node:fs";
import { it, expect } from "vitest";
import { loadWorld } from "./harness";

it.skipIf(!process.env.DND_FILE)("Barovia.dnd parses and validates", async () => {
    const src = readFileSync(process.env.DND_FILE!, "utf8");
    const { worldState } = await loadWorld(src);
    expect(worldState.World.locations.length).toBeGreaterThan(0);
});
