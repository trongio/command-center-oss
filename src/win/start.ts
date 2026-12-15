// What the scheduled task runs: bun src/win/start.ts [config folder]
// The folder is an argument because a task knows nothing of the variables of the window it was set up from.
const dir = process.argv[2];
if (dir) process.env.COMMAND_CENTER_DIR = dir;
await (await import("./supervisor")).main();
export {};
