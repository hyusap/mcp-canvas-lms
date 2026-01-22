#!/usr/bin/env npx ts-node

/**
 * MCP Client Test Script
 * Tests the SSE MCP server with bearer token authentication
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const SERVER_URL = process.env.MCP_SERVER_URL || "http://localhost:3000/mcp";
const BEARER_TOKEN = process.env.MCP_BEARER_TOKEN || "bcourses.berkeley.edu|1072~ctvexXFHkTkKAwAk8GFTFMYn8YmeuL6cL87L929zNerRDuDvyWZNXKJ4TJ2MYW9r";

async function main() {
  console.log("=== MCP Client Test ===");
  console.log(`Server URL: ${SERVER_URL}`);
  console.log(`Bearer Token: ${BEARER_TOKEN.substring(0, 30)}...`);
  console.log("");

  // Create client
  const client = new Client({
    name: "test-client",
    version: "1.0.0"
  });

  // Create transport with bearer token authentication
  const transport = new StreamableHTTPClientTransport(
    new URL(SERVER_URL),
    {
      requestInit: {
        headers: {
          "Authorization": `Bearer ${BEARER_TOKEN}`
        }
      }
    }
  );

  try {
    console.log("1. Connecting to server...");
    await client.connect(transport);
    console.log("   ✓ Connected successfully!");
    console.log("");

    // List tools
    console.log("2. Listing tools...");
    const tools = await client.listTools();
    console.log(`   ✓ Found ${tools.tools.length} tools`);
    console.log("   First 5 tools:");
    tools.tools.slice(0, 5).forEach(tool => {
      console.log(`     - ${tool.name}: ${tool.description?.substring(0, 50)}...`);
    });
    console.log("");

    // Call health check
    console.log("3. Calling canvas_health_check...");
    const healthResult = await client.callTool({
      name: "canvas_health_check",
      arguments: {}
    });
    const healthContent = healthResult.content[0];
    if (healthContent.type === "text") {
      const health = JSON.parse(healthContent.text);
      console.log(`   ✓ Health status: ${health.status}`);
      console.log(`   ✓ User: ${health.user?.name || "N/A"}`);
    }
    console.log("");

    // List courses
    console.log("4. Calling canvas_list_courses...");
    const coursesResult = await client.callTool({
      name: "canvas_list_courses",
      arguments: {}
    });
    const coursesContent = coursesResult.content[0];
    if (coursesContent.type === "text") {
      const courses = JSON.parse(coursesContent.text);
      console.log(`   ✓ Found ${courses.length} courses`);
      console.log("   First 3 courses:");
      courses.slice(0, 3).forEach((course: any) => {
        console.log(`     - ${course.name} (ID: ${course.id})`);
      });
    }
    console.log("");

    // Get user profile
    console.log("5. Calling canvas_get_user_profile...");
    const profileResult = await client.callTool({
      name: "canvas_get_user_profile",
      arguments: {}
    });
    const profileContent = profileResult.content[0];
    if (profileContent.type === "text") {
      const profile = JSON.parse(profileContent.text);
      console.log(`   ✓ Name: ${profile.name}`);
      console.log(`   ✓ Email: ${profile.primary_email || profile.login_id}`);
    }
    console.log("");

    // List resources
    console.log("6. Listing resources...");
    const resources = await client.listResources();
    console.log(`   ✓ Found ${resources.resources.length} resources`);
    console.log("   First 5 resources:");
    resources.resources.slice(0, 5).forEach(resource => {
      console.log(`     - ${resource.name} (${resource.uri})`);
    });
    console.log("");

    console.log("=== All tests passed! ===");

  } catch (error) {
    console.error("Error:", error);
    process.exit(1);
  } finally {
    await client.close();
  }
}

main().catch(console.error);
