import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfig } from "./config.ts";
import { PanikStore } from "./db.ts";
import { createPanikMcpServer } from "./mcp.ts";

const config = loadConfig();
const store = new PanikStore(config.dbPath, {
  defaultLeaseMinutes: config.defaultLeaseMinutes,
});
const server = createPanikMcpServer(store, config);
const transport = new StdioServerTransport();

await server.connect(transport);
