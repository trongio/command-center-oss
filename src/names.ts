/** Names Windows keeps for devices, with or without an ending: opening one never reaches a file. Shared with the page, no imports. */
const DEVICE = /^(con|prn|aux|nul|conin\$|conout\$|clock\$|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3])\s*([.:].*)?$/i;
/** Refused as a project name everywhere, so a project can move between computers. */
export const deviceName = (name: string) => DEVICE.test(name.trim());
