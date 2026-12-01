/** A path segment (adventure or world name) that cannot leave its folder. */
export function isSafeSegment(value: unknown): value is string {
    return typeof value === 'string' && value.length > 0 && value !== '.' && value !== '..' && !/[\\/\0]/.test(value);
}

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/** A name that can be a folder name on every platform the app runs on. */
export function isUsableFolderName(name: unknown): name is string {
    return (
        isSafeSegment(name) &&
        name.length <= 120 &&
        !/[<>:"|?*\x00-\x1f]/.test(name) &&
        !/[. ]$/.test(name) &&
        !WINDOWS_RESERVED.test(name)
    );
}
