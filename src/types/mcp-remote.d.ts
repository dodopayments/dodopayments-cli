// mcp-remote ships dist/proxy.d.ts as an empty script (a shebang and no
// exports), so TypeScript rejects importing it as a module. The CLI only
// imports it for its side effect: starting the stdio proxy.
declare module "mcp-remote/dist/proxy.js";
