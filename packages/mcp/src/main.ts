#!/usr/bin/env node
// Runs the Ripa MCP server over stdio. Reads the public engine; RIPA_ENGINE_URL points it at another.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server.js";

await createServer().connect(new StdioServerTransport());
