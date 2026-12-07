import { describe, expect, test } from 'vitest';
import { ALLOWED_IMAGE_TYPES, IMAGE_ACCEPT, MAX_IMAGE_BYTES, errorMessageOf, validateImageFile } from './map-image';

describe('validateImageFile', () => {
  test('accepts each allowed type', () => {
    for (const type of ALLOWED_IMAGE_TYPES) expect(validateImageFile({ type, size: 1000 })).toBeUndefined();
  });

  test('accepts a file exactly at the size limit, rejects one byte more', () => {
    expect(validateImageFile({ type: 'image/png', size: MAX_IMAGE_BYTES })).toBeUndefined();
    expect(validateImageFile({ type: 'image/png', size: MAX_IMAGE_BYTES + 1 })).toBe('The image is larger than 25 MB.');
  });

  test('rejects an empty file', () => {
    expect(validateImageFile({ type: 'image/png', size: 0 })).toBe('The file is empty.');
  });

  test('rejects other types, SVG included', () => {
    for (const type of ['image/svg+xml', 'application/pdf', 'text/plain', 'image/tiff']) {
      expect(validateImageFile({ type, size: 10 })).toBe('Use a PNG, JPEG, WebP or GIF image.');
    }
  });

  test('a file with no reported type is left for the server to judge by its content', () => {
    expect(validateImageFile({ type: '', size: 10 })).toBeUndefined();
  });

  test('the picker only offers the allowed types', () => {
    expect(IMAGE_ACCEPT.split(',')).toEqual([...ALLOWED_IMAGE_TYPES]);
  });
});

describe('errorMessageOf', () => {
  test('uses the message of a Nest error body', () => {
    expect(errorMessageOf({ statusCode: 415, message: 'Only PNG, JPEG, WebP and GIF images can be used.', error: 'Unsupported Media Type' }, 415))
      .toBe('Only PNG, JPEG, WebP and GIF images can be used.');
  });

  test('joins a list of messages', () => {
    expect(errorMessageOf({ message: ['a', 'b'] }, 400)).toBe('a b');
  });

  test('falls back to a generic message with the status for anything else', () => {
    for (const body of [null, undefined, 'oops', 42, {}, { message: '' }, { message: [] }, { message: [1] }]) {
      expect(errorMessageOf(body, 500)).toBe('The upload failed (500).');
    }
  });
});
