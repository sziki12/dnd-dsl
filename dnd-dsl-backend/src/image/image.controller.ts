import { Controller, Get, Header, Post, Query, Req, StreamableFile } from '@nestjs/common';
import type { IncomingMessage } from 'http';
import { ImageService } from './image.service.js';

@Controller('image')
export class ImageController {

    constructor(private readonly imageService: ImageService) {}

    // no-cache: a replaced image keeps its URL, so it has to be re-checked every time.
    @Get('load')
    @Header('Cache-Control', 'no-cache')
    loadImage(@Query('adventure') adventure: string, @Query('location') location: string): StreamableFile {
        const { stream, type } = this.imageService.open(adventure, location);
        const response = new StreamableFile(stream);
        response.options.type = type;
        return response;
    }

    @Post('upload')
    uploadImage(
        @Query('adventure') adventure: string,
        @Query('location') location: string,
        @Req() request: IncomingMessage,
    ): Promise<{ file: string }> {
        return this.imageService.upload(adventure, location, request);
    }
}
