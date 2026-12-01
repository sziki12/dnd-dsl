import { Controller, Get, Post, Query } from '@nestjs/common';
import { WorldStateService } from '../world-state/world-state.service.js';
import { AdventureService } from '../adventure/adventure.service.js';

@Controller()
export class WorldController {
  constructor(
    private readonly worldStateService: WorldStateService,
    private readonly adventureService: AdventureService,
  ) {}

  @Post('/parse')
  async parseLanguage(@Query('adventure') adventure: string, @Query('world') world: string) {
    await this.adventureService.reload(adventure, world)
    return 'Model generated successfully'
  }

  @Get('/world')
  getWorldState() {
    return this.worldStateService.getWorldState()
  }

  @Get('/world/source')
  getWorldSource() {
    return this.worldStateService.getWorldSource()
  }

  @Get('/world/render')
  getRenderedWorld() {
    return this.worldStateService.getRenderedWorld().text
  }

  @Get('/world/agenda')
  getAgenda() {
    return {
      now: this.worldStateService.getClock(),
      upcoming: this.worldStateService.getReminders(),
      fired: this.worldStateService.getFiredReminders(),
    }
  }
}
