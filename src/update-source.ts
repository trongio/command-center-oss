/**
 * WHERE UPDATES COME FROM. This is the one place that says so; nothing in config.json, the page or the
 * environment can change it.
 *
 * Maintainer, before publishing:
 *   1. set UPDATE_URL to the public repository (https, ending in .git), and
 *   2. put the public key release commits are signed with in `update-signers` (docs/UPDATES.md).
 * Until both are done the updater contacts nothing and Settings says it is not set up.
 */
export const UPDATE_URL = "https://github.com/trongio/command-center-oss.git";

export const UPDATE_SOURCE: Source = {
  url: UPDATE_URL,
  branch: "main",
  /** Transports git may use. Never add anything but https here: the test suite passes its own value. */
  protocols: ["https"],
  /**
   * Only run a commit signed with a key in `signersFile`, as that file stands in the version installed now.
   * Switching this off lets anyone who can push to the branch run code on every install.
   */
  requireSigned: true,
  signersFile: "update-signers",
};

export type Source = { url: string; branch: string; protocols: string[]; requireSigned: boolean; signersFile: string };
