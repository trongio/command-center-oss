/** What the page knows about the computer Command Center runs on. `windows`: the Windows build number; set from the server's state. */
export const host: { windows: number | undefined } = { windows: undefined };

/** A path as it is typed into a prompt: in quotes when a space would cut it in two. */
export const typedPath = (path: string) => (/\s/.test(path) ? `"${path}"` : path);
