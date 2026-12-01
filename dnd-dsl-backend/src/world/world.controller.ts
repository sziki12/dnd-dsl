import { Controller, Get, Post, Query, BadRequestException } from '@nestjs/common';
import { DndDslParseError } from '@dnd-cli/main.js';
import { WorldStateService } from '../world-state/world-state.service.js';
import { AdventureService } from '../adventure/adventure.service.js';
import { AdventureError } from '../adventure/adventure-store.js';

@Controller()
export class WorldController {
  constructor(
    private readonly worldStateService: WorldStateService,
    private readonly adventureService: AdventureService,
  ) {}

  @Post('/parse')
  async parseLanguage(@Query('adventure') adventure: string, @Query('world') world: string) {
    try {
      await this.adventureService.reload(adventure, world)
      return 'Model generated successfully'
    } catch (e) {
      if (e instanceof DndDslParseError) {
        throw new BadRequestException({ success: false, errors: e.diagnostics.map(d => d.message) })
      }
      if (e instanceof AdventureError) {
        throw new BadRequestException({ success: false, errors: [e.message] })
      }
      throw e
    }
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
