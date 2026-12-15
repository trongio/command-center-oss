/**
 * Text on its way from a clipboard into a terminal, without control characters (tabs and line breaks stay).
 * An escape in it could end the bracketed paste early, and what follows would run without Enter.
 */
export const cleanPaste = (text: string) => text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, "");
