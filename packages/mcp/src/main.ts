#!/usr/bin/env node
// Runs the Ripa MCP server over stdio. Settings: RIPA_ENGINE_URL (the engine's API root).
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server.js";

await createServer().connect(new StdioServerTransport());
