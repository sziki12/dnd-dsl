import { Injectable, NotFoundException, PayloadTooLargeException, UnsupportedMediaTypeException } from '@nestjs/common';
import { createReadStream, type ReadStream } from 'fs';
import type { IncomingMessage } from 'http';
import { adventureDir } from '../adventure/adventure-store.js';
import { SettingsService } from '../settings/settings.service.js';
import { MAX_IMAGE_BYTES, contentTypeFor, isImageUploadType, readBody, resolveMapImage, saveMapImage } from './map-image-store.js';

@Injectable()
export class ImageService {
    constructor(private readonly settingsService: SettingsService) {}

    private adventurePath(adventure: string): string {
        return adventureDir(this.settingsService.requireSourceFolder(), adventure);
    }

    /** The location's map image as a stream with its content type. */
    open(adventure: string, location: string): { stream: ReadStream; type: string } {
        const image = resolveMapImage(this.adventurePath(adventure), location);
        if (!image) throw new NotFoundException(`No map image for location "${location}"`);
        return { stream: createReadStream(image.path), type: contentTypeFor(image.fileName) };
    }

    /** The request body is the image itself (not multipart). Replaces the location's image and deletes the old file. */
    async upload(adventure: string, location: string, request: IncomingMessage): Promise<{ file: string }> {
        const adventurePath = this.adventurePath(adventure);
        if (!isImageUploadType(request.headers['content-type'])) {
            throw new UnsupportedMediaTypeException('Send the image itself as the request body, with an image content type.');
        }
        const declared = Number(request.headers['content-length']);
        if (Number.isFinite(declared) && declared > MAX_IMAGE_BYTES) {
            throw new PayloadTooLargeException('The image is larger than 25 MB.');
        }
        const bytes = await readBody(request, MAX_IMAGE_BYTES);
        return { file: saveMapImage(adventurePath, location, bytes) };
    }
}
