#!/usr/bin/env node

// Simple test client for the MCP HTTP server

import http from 'http';

const SERVER_URL = 'http://localhost:3000';
const BEARER_TOKEN = 'bcourses.berkeley.edu|1072~ctvexXFHkTkKAwAk8GFTFMYn8YmeuL6cL87L929zNerRDuDvyWZNXKJ4TJ2MYW9r';

async function sendMcpRequest(method, params = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL('/mcp', SERVER_URL);
    const request = JSON.stringify({
      jsonrpc: '2.0',
      id: Date.now(),
      method,
      params
    });

    const options = {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json, text/event-stream',
        'Authorization': `Bearer ${BEARER_TOKEN}`,
        'Content-Length': Buffer.byteLength(request)
      }
    };

    const protocol = http;

    const req = protocol.request(url, options, (res) => {
      let data = '';

      res.on('data', (chunk) => {
        data += chunk;
      });

      res.on('end', () => {
        try {
          console.log(`Response status: ${res.statusCode}`);
          console.log(`Response headers:`, res.headers);
          console.log(`Response body:`, data);

          if (data) {
            const response = JSON.parse(data);
            resolve(response);
          } else {
            resolve({ status: res.statusCode });
          }
        } catch (error) {
          console.error('Error parsing response:', error);
          resolve({ error: error.message, raw: data });
        }
      });
    });

    req.on('error', (error) => {
      console.error('Request error:', error);
      reject(error);
    });

    req.write(request);
    req.end();
  });
}

async function testMcpServer() {
  console.log('Testing Canvas MCP HTTP Server...\n');

  // Test 1: Initialize connection
  console.log('1. Testing initialize...');
  try {
    const initResponse = await sendMcpRequest('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {
        roots: { listChanged: true },
        sampling: {}
      },
      clientInfo: {
        name: 'test-client',
        version: '1.0.0'
      }
    });
    console.log('Initialize response:', JSON.stringify(initResponse, null, 2));
    console.log('✓ Initialize successful\n');
  } catch (error) {
    console.error('✗ Initialize failed:', error.message);
    return;
  }

  // Test 2: List tools
  console.log('2. Testing tools/list...');
  try {
    const toolsResponse = await sendMcpRequest('tools/list');
    console.log('Tools response:', JSON.stringify(toolsResponse, null, 2));
    console.log(`✓ Found ${toolsResponse.result?.tools?.length || 0} tools\n`);
  } catch (error) {
    console.error('✗ List tools failed:', error.message);
  }

  // Test 3: Call a tool (health check)
  console.log('3. Testing tools/call (canvas_health_check)...');
  try {
    const callResponse = await sendMcpRequest('tools/call', {
      name: 'canvas_health_check',
      arguments: {}
    });
    console.log('Tool call response:', JSON.stringify(callResponse, null, 2));
    console.log('✓ Health check successful\n');
  } catch (error) {
    console.error('✗ Tool call failed:', error.message);
  }

  // Test 4: List resources
  console.log('4. Testing resources/list...');
  try {
    const resourcesResponse = await sendMcpRequest('resources/list');
    console.log('Resources response:', JSON.stringify(resourcesResponse, null, 2));
    console.log(`✓ Found ${resourcesResponse.result?.resources?.length || 0} resources\n`);
  } catch (error) {
    console.error('✗ List resources failed:', error.message);
  }

  console.log('Testing complete!');
}

testMcpServer().catch(console.error);
