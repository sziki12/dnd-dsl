import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { LoopbackGuard } from '../common/loopback.guard.js';
import { AdventureService } from './adventure.service.js';
import type { WorldRef } from './adventure-store.js';

@Controller('adventure')
export class AdventureController {
    constructor(private readonly adventureService: AdventureService) {}

    @Get('active')
    active() {
        return this.adventureService.active();
    }

    @Get('list')
    list() {
        return this.run(() => this.adventureService.list());
    }

    // The two folder requests touch the server machine's own disk, so only that machine may make them.
    @Get('folders')
    @UseGuards(LoopbackGuard)
    folders(@Query('path') path?: string) {
        return this.run(() => this.adventureService.folders(path));
    }

    @Post('source-folder')
    @UseGuards(LoopbackGuard)
    sourceFolder(@Body() body: { path: string; create?: boolean }) {
        return this.run(() => this.adventureService.setSourceFolder(body?.path, body?.create === true));
    }

    @Post('open')
    open(@Query('adventure') adventure: string, @Query('world') world?: string) {
        return this.run(() => this.adventureService.open(adventure, world || undefined));
    }

    @Get('outline')
    outline(@Query('adventure') adventure: string, @Query('skip') skip?: string) {
        return this.run(async () => ({ worlds: await this.adventureService.outline(adventure, skip || undefined) }));
    }

    @Post('new')
    create(@Body() body: WorldRef) {
        return this.run(() => this.adventureService.create({ adventure: body?.adventure, world: body?.world }));
    }

    @Post('save-as')
    saveAs(@Body() body: WorldRef) {
        return this.run(() => this.adventureService.saveAs({ adventure: body?.adventure, world: body?.world }));
    }

    @Get('states')
    states() {
        return this.run(() => this.adventureService.listStates());
    }

    @Post('states/save')
    saveState(@Body() body: { name: string }) {
        return this.run(() => this.adventureService.saveState(body?.name));
    }

    @Post('states/load')
    loadState(@Body() body: { name: string }) {
        return this.run(() => this.adventureService.loadState(body?.name));
    }

    @Post('reveal')
    @UseGuards(LoopbackGuard)
    reveal() {
        return this.run(() => this.adventureService.reveal());
    }

    // An AdventureError is already a 400 and ParseErrorFilter answers a world that does not parse; anything else stays a 500.
    private async run<T>(action: () => T | Promise<T>): Promise<T | { success: true }> {
        return (await action()) ?? { success: true };
    }
}
