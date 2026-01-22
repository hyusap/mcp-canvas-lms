#!/usr/bin/env node

// src/http-server.ts - HTTP/SSE MCP Server for Canvas LMS with multi-tenant support

import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import { v4 as uuidv4 } from 'uuid';
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
  Tool
} from "@modelcontextprotocol/sdk/types.js";
import { CanvasClient } from "./client.js";
import {
  CreateCourseArgs,
  UpdateCourseArgs,
  CreateAssignmentArgs,
  UpdateAssignmentArgs,
  SubmitGradeArgs,
  EnrollUserArgs,
  CanvasCourse,
  CanvasAssignmentSubmission,
  SubmitAssignmentArgs,
  FileUploadArgs,
  CreateUserArgs,
  ListAccountCoursesArgs,
  ListAccountUsersArgs,
  CreateReportArgs
} from "./types.js";

// Bearer token format: url|apikey
interface BearerTokenData {
  domain: string;
  apiKey: string;
}

interface SessionData {
  transport: StreamableHTTPServerTransport;
  server: Server;
  client: CanvasClient;
  tenantId: string;
  domain: string;
  createdAt: number;
}

// Parse bearer token in format: url|apikey
function parseBearerToken(token: string): BearerTokenData | null {
  try {
    const parts = token.split('|');
    if (parts.length !== 2) {
      return null;
    }

    const [domain, apiKey] = parts;

    // Validate domain (remove protocol if provided)
    const cleanDomain = domain.replace(/^https?:\/\//, '').trim();
    if (!cleanDomain || !apiKey) {
      return null;
    }

    return {
      domain: cleanDomain,
      apiKey: apiKey.trim()
    };
  } catch (error) {
    console.error('Error parsing bearer token:', error);
    return null;
  }
}

// Authentication middleware
function authenticateBearer(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      error: 'Unauthorized',
      message: 'Bearer token required in format: Bearer <canvas_domain>|<api_key>'
    });
    return;
  }

  const token = authHeader.substring(7); // Remove 'Bearer ' prefix
  const tokenData = parseBearerToken(token);

  if (!tokenData) {
    res.status(401).json({
      error: 'Invalid token format',
      message: 'Token must be in format: <canvas_domain>|<api_key>'
    });
    return;
  }

  // Attach tenant data to request
  (req as any).tenantData = tokenData;
  next();
}

// Import tool definitions from index.ts
const TOOLS: Tool[] = [
  // Health and system tools
  {
    name: "canvas_health_check",
    description: "Check the health and connectivity of the Canvas API",
    inputSchema: {
      type: "object",
      properties: {},
      required: []
    }
  },

  // Course management
  {
    name: "canvas_list_courses",
    description: "List all courses available to the user",
    inputSchema: {
      type: "object",
      properties: {
        enrollment_state: {
          type: "string",
          enum: ["active", "invited_or_pending", "completed"],
          description: "Filter by enrollment state"
        },
        include: {
          type: "array",
          items: { type: "string" },
          description: "Additional data to include (e.g., 'total_students', 'teachers')"
        }
      }
    }
  },
  {
    name: "canvas_get_course",
    description: "Get detailed information about a specific course",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" },
        include: {
          type: "array",
          items: { type: "string" },
          description: "Additional data to include"
        }
      },
      required: ["course_id"]
    }
  },
  {
    name: "canvas_create_course",
    description: "Create a new course (admin only)",
    inputSchema: {
      type: "object",
      properties: {
        account_id: { type: "number", description: "Account ID for the course" },
        name: { type: "string", description: "Course name" },
        course_code: { type: "string", description: "Course code" },
        start_at: { type: "string", description: "Course start date (ISO 8601)" },
        end_at: { type: "string", description: "Course end date (ISO 8601)" }
      },
      required: ["account_id", "name"]
    }
  },
  {
    name: "canvas_update_course",
    description: "Update course information",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" },
        name: { type: "string", description: "New course name" },
        course_code: { type: "string", description: "New course code" },
        start_at: { type: "string", description: "New start date (ISO 8601)" },
        end_at: { type: "string", description: "New end date (ISO 8601)" }
      },
      required: ["course_id"]
    }
  },

  // Assignment tools
  {
    name: "canvas_list_assignments",
    description: "List all assignments in a course",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" }
      },
      required: ["course_id"]
    }
  },
  {
    name: "canvas_get_assignment",
    description: "Get details of a specific assignment",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" },
        assignment_id: { type: "number", description: "ID of the assignment" }
      },
      required: ["course_id", "assignment_id"]
    }
  },
  {
    name: "canvas_create_assignment",
    description: "Create a new assignment in a course",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" },
        name: { type: "string", description: "Assignment name" },
        description: { type: "string", description: "Assignment description" },
        due_at: { type: "string", description: "Due date (ISO 8601)" },
        points_possible: { type: "number", description: "Points possible" },
        submission_types: {
          type: "array",
          items: { type: "string" },
          description: "Allowed submission types"
        }
      },
      required: ["course_id", "name"]
    }
  },
  {
    name: "canvas_update_assignment",
    description: "Update an existing assignment",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" },
        assignment_id: { type: "number", description: "ID of the assignment" },
        name: { type: "string", description: "New assignment name" },
        description: { type: "string", description: "New assignment description" },
        due_at: { type: "string", description: "New due date (ISO 8601)" },
        points_possible: { type: "number", description: "New points possible" }
      },
      required: ["course_id", "assignment_id"]
    }
  },
  {
    name: "canvas_delete_assignment",
    description: "Delete an assignment from a course",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" },
        assignment_id: { type: "number", description: "ID of the assignment" }
      },
      required: ["course_id", "assignment_id"]
    }
  },

  // Submission tools
  {
    name: "canvas_list_submissions",
    description: "List all submissions for an assignment",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" },
        assignment_id: { type: "number", description: "ID of the assignment" }
      },
      required: ["course_id", "assignment_id"]
    }
  },
  {
    name: "canvas_get_submission",
    description: "Get a specific submission",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" },
        assignment_id: { type: "number", description: "ID of the assignment" },
        user_id: { type: "number", description: "ID of the user" }
      },
      required: ["course_id", "assignment_id", "user_id"]
    }
  },
  {
    name: "canvas_submit_assignment",
    description: "Submit an assignment as a student",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" },
        assignment_id: { type: "number", description: "ID of the assignment" },
        submission_type: {
          type: "string",
          enum: ["online_text_entry", "online_url", "online_upload"],
          description: "Type of submission"
        },
        body: { type: "string", description: "Submission text (for text entries)" },
        url: { type: "string", description: "Submission URL (for URL submissions)" }
      },
      required: ["course_id", "assignment_id", "submission_type"]
    }
  },
  {
    name: "canvas_grade_submission",
    description: "Grade a student's submission",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" },
        assignment_id: { type: "number", description: "ID of the assignment" },
        user_id: { type: "number", description: "ID of the user" },
        grade: { type: "string", description: "Grade to assign" },
        comment: { type: "string", description: "Comment for the student" }
      },
      required: ["course_id", "assignment_id", "user_id", "grade"]
    }
  },

  // User and enrollment tools
  {
    name: "canvas_get_user_profile",
    description: "Get the current user's profile",
    inputSchema: {
      type: "object",
      properties: {},
      required: []
    }
  },
  {
    name: "canvas_list_enrollments",
    description: "List enrollments for a course",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" }
      },
      required: ["course_id"]
    }
  },
  {
    name: "canvas_enroll_user",
    description: "Enroll a user in a course",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" },
        user_id: { type: "number", description: "ID of the user" },
        enrollment_type: {
          type: "string",
          enum: ["StudentEnrollment", "TeacherEnrollment", "TaEnrollment", "ObserverEnrollment"],
          description: "Type of enrollment"
        },
        enrollment_state: {
          type: "string",
          enum: ["active", "invited", "inactive"],
          description: "State of enrollment"
        }
      },
      required: ["course_id", "user_id", "enrollment_type"]
    }
  },

  // File operations
  {
    name: "canvas_list_course_files",
    description: "List files in a course",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" }
      },
      required: ["course_id"]
    }
  },
  {
    name: "canvas_upload_file",
    description: "Upload a file to Canvas",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" },
        name: { type: "string", description: "File name" },
        content_type: { type: "string", description: "MIME type" },
        size: { type: "number", description: "File size in bytes" }
      },
      required: ["course_id", "name", "content_type", "size"]
    }
  },

  // Additional tools
  {
    name: "canvas_list_modules",
    description: "List modules in a course",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" }
      },
      required: ["course_id"]
    }
  },
  {
    name: "canvas_list_pages",
    description: "List pages in a course",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" }
      },
      required: ["course_id"]
    }
  },
  {
    name: "canvas_list_discussions",
    description: "List discussions in a course",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" }
      },
      required: ["course_id"]
    }
  },
  {
    name: "canvas_list_announcements",
    description: "List announcements in a course",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" }
      },
      required: ["course_id"]
    }
  },
  {
    name: "canvas_list_calendar_events",
    description: "List calendar events",
    inputSchema: {
      type: "object",
      properties: {
        start_date: { type: "string", description: "Start date (ISO 8601)" },
        end_date: { type: "string", description: "End date (ISO 8601)" }
      }
    }
  },
  {
    name: "canvas_get_todo_items",
    description: "Get todo items for the current user",
    inputSchema: {
      type: "object",
      properties: {},
      required: []
    }
  },
  {
    name: "canvas_list_quizzes",
    description: "List quizzes in a course",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" }
      },
      required: ["course_id"]
    }
  },
  {
    name: "canvas_get_dashboard",
    description: "Get the user's dashboard data",
    inputSchema: {
      type: "object",
      properties: {},
      required: []
    }
  },

  // Account management tools
  {
    name: "canvas_list_accounts",
    description: "List all accounts the user has access to",
    inputSchema: {
      type: "object",
      properties: {}
    }
  },
  {
    name: "canvas_get_account",
    description: "Get details of a specific account",
    inputSchema: {
      type: "object",
      properties: {
        account_id: { type: "number", description: "ID of the account" }
      },
      required: ["account_id"]
    }
  },
  {
    name: "canvas_create_account_report",
    description: "Generate a report for an account",
    inputSchema: {
      type: "object",
      properties: {
        account_id: { type: "number", description: "ID of the account" },
        report: { type: "string", description: "Type of report to generate" },
        parameters: { type: "object", description: "Report parameters" }
      },
      required: ["account_id", "report"]
    }
  }
];

// Create MCP server for a specific tenant
function createTenantServer(client: CanvasClient, domain: string): Server {
  const server = new Server(
    {
      name: "canvas-mcp-server",
      version: "2.2.3"
    },
    {
      capabilities: {
        resources: {},
        tools: {}
      }
    }
  );

  // Setup handlers (same logic as stdio version but with per-tenant client)
  setupServerHandlers(server, client, domain);

  return server;
}

// Setup MCP server handlers
function setupServerHandlers(server: Server, client: CanvasClient, domain: string): void {
  // List available resources
  server.setRequestHandler(ListResourcesRequestSchema, async () => {
    try {
      const courses = await client.listCourses();

      return {
        resources: [
          {
            uri: "canvas://health",
            name: "Canvas Health Status",
            description: "Health check and API connectivity status",
            mimeType: "application/json"
          },
          {
            uri: "courses://list",
            name: "My Courses",
            description: "List of all accessible courses",
            mimeType: "application/json"
          },
          ...courses.map((course: CanvasCourse) => ({
            uri: `course://${course.id}`,
            name: course.name || `Course ${course.id}`,
            description: `Canvas course: ${course.course_code || course.name}`,
            mimeType: "application/json"
          }))
        ]
      };
    } catch (error) {
      console.error('Error listing resources:', error);
      return { resources: [] };
    }
  });

  // Read a specific resource
  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    const uri = request.params.uri;

    try {
      if (uri === "canvas://health") {
        const health = await client.healthCheck();
        return {
          contents: [{
            uri,
            mimeType: "application/json",
            text: JSON.stringify(health, null, 2)
          }]
        };
      } else if (uri === "courses://list") {
        const courses = await client.listCourses();
        return {
          contents: [{
            uri,
            mimeType: "application/json",
            text: JSON.stringify(courses, null, 2)
          }]
        };
      } else if (uri.startsWith("course://")) {
        const courseId = parseInt(uri.replace("course://", ""));
        const course = await client.getCourse(courseId);
        return {
          contents: [{
            uri,
            mimeType: "application/json",
            text: JSON.stringify(course, null, 2)
          }]
        };
      }

      throw new Error(`Unknown resource URI: ${uri}`);
    } catch (error) {
      console.error(`Error reading resource ${uri}:`, error);
      throw error;
    }
  });

  // List available tools
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return { tools: TOOLS };
  });

  // Handle tool calls (simplified version - implement full logic as in index.ts)
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const toolName = request.params.name;
    const args: any = request.params.arguments || {};

    try {
      // Health check
      if (toolName === "canvas_health_check") {
        const health = await client.healthCheck();
        return {
          content: [{
            type: "text",
            text: JSON.stringify(health, null, 2)
          }]
        };
      }

      // Course operations
      if (toolName === "canvas_list_courses") {
        const courses = await client.listCourses();
        return {
          content: [{
            type: "text",
            text: JSON.stringify(courses, null, 2)
          }]
        };
      }

      if (toolName === "canvas_get_course") {
        const course = await client.getCourse(args.course_id);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(course, null, 2)
          }]
        };
      }

      if (toolName === "canvas_create_course") {
        const courseArgs: CreateCourseArgs = {
          account_id: args.account_id,
          name: args.name,
          course_code: args.course_code,
          start_at: args.start_at,
          end_at: args.end_at
        };
        const course = await client.createCourse(courseArgs);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(course, null, 2)
          }]
        };
      }

      if (toolName === "canvas_update_course") {
        const updateArgs: UpdateCourseArgs = {
          course_id: args.course_id,
          name: args.name,
          course_code: args.course_code,
          start_at: args.start_at,
          end_at: args.end_at
        };
        const course = await client.updateCourse(updateArgs);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(course, null, 2)
          }]
        };
      }

      // Assignment operations
      if (toolName === "canvas_list_assignments") {
        const assignments = await client.listAssignments(args.course_id);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(assignments, null, 2)
          }]
        };
      }

      if (toolName === "canvas_get_assignment") {
        const assignment = await client.getAssignment(args.course_id, args.assignment_id);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(assignment, null, 2)
          }]
        };
      }

      if (toolName === "canvas_create_assignment") {
        const assignmentArgs: CreateAssignmentArgs = {
          course_id: args.course_id,
          name: args.name,
          description: args.description,
          due_at: args.due_at,
          points_possible: args.points_possible,
          submission_types: args.submission_types
        };
        const assignment = await client.createAssignment(assignmentArgs);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(assignment, null, 2)
          }]
        };
      }

      if (toolName === "canvas_update_assignment") {
        const updateArgs: UpdateAssignmentArgs = {
          course_id: args.course_id,
          assignment_id: args.assignment_id,
          name: args.name,
          description: args.description,
          due_at: args.due_at,
          points_possible: args.points_possible
        };
        const assignment = await client.updateAssignment(updateArgs);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(assignment, null, 2)
          }]
        };
      }

      if (toolName === "canvas_delete_assignment") {
        await client.deleteAssignment(args.course_id, args.assignment_id);
        return {
          content: [{
            type: "text",
            text: `Assignment ${args.assignment_id} deleted successfully`
          }]
        };
      }

      // Submission operations
      if (toolName === "canvas_list_submissions") {
        const submissions = await client.getSubmissions(args.course_id, args.assignment_id);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(submissions, null, 2)
          }]
        };
      }

      if (toolName === "canvas_get_submission") {
        const submission = await client.getSubmission(args.course_id, args.assignment_id, args.user_id);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(submission, null, 2)
          }]
        };
      }

      if (toolName === "canvas_submit_assignment") {
        const submitArgs: SubmitAssignmentArgs = {
          course_id: args.course_id,
          assignment_id: args.assignment_id,
          submission_type: args.submission_type,
          body: args.body,
          url: args.url
        };
        const submission = await client.submitAssignment(submitArgs);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(submission, null, 2)
          }]
        };
      }

      if (toolName === "canvas_grade_submission") {
        const gradeArgs: SubmitGradeArgs = {
          course_id: args.course_id,
          assignment_id: args.assignment_id,
          user_id: args.user_id,
          grade: args.grade,
          comment: args.comment
        };
        const submission = await client.submitGrade(gradeArgs);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(submission, null, 2)
          }]
        };
      }

      // User operations
      if (toolName === "canvas_get_user_profile") {
        const profile = await client.getUserProfile();
        return {
          content: [{
            type: "text",
            text: JSON.stringify(profile, null, 2)
          }]
        };
      }

      if (toolName === "canvas_list_enrollments") {
        const enrollments = await client.getEnrollments(args.course_id);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(enrollments, null, 2)
          }]
        };
      }

      if (toolName === "canvas_enroll_user") {
        const enrollArgs: EnrollUserArgs = {
          course_id: args.course_id,
          user_id: args.user_id,
          role: args.enrollment_type, // Map enrollment_type to role
          enrollment_state: args.enrollment_state
        };
        const enrollment = await client.enrollUser(enrollArgs);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(enrollment, null, 2)
          }]
        };
      }

      // File operations
      if (toolName === "canvas_list_course_files") {
        const files = await client.listFiles(args.course_id);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(files, null, 2)
          }]
        };
      }

      if (toolName === "canvas_upload_file") {
        const uploadArgs: FileUploadArgs = {
          course_id: args.course_id,
          name: args.name,
          content_type: args.content_type,
          size: args.size
        };
        const file = await client.uploadFile(uploadArgs);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(file, null, 2)
          }]
        };
      }

      // Additional operations
      if (toolName === "canvas_list_modules") {
        const modules = await client.listModules(args.course_id);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(modules, null, 2)
          }]
        };
      }

      if (toolName === "canvas_list_pages") {
        const pages = await client.listPages(args.course_id);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(pages, null, 2)
          }]
        };
      }

      if (toolName === "canvas_list_discussions") {
        const discussions = await client.listDiscussionTopics(args.course_id);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(discussions, null, 2)
          }]
        };
      }

      if (toolName === "canvas_list_announcements") {
        const announcements = await client.listAnnouncements(args.course_id);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(announcements, null, 2)
          }]
        };
      }

      if (toolName === "canvas_list_calendar_events") {
        const events = await client.listCalendarEvents(args.start_date, args.end_date);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(events, null, 2)
          }]
        };
      }

      if (toolName === "canvas_get_todo_items") {
        // Note: getTodoItems not yet implemented in CanvasClient
        return {
          content: [{
            type: "text",
            text: "Todo items feature not yet implemented"
          }]
        };
      }

      if (toolName === "canvas_list_quizzes") {
        const quizzes = await client.listQuizzes(args.course_id);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(quizzes, null, 2)
          }]
        };
      }

      if (toolName === "canvas_get_dashboard") {
        const dashboard = await client.getDashboard();
        return {
          content: [{
            type: "text",
            text: JSON.stringify(dashboard, null, 2)
          }]
        };
      }

      // Account operations
      if (toolName === "canvas_list_accounts") {
        // Note: Canvas API requires a parent account ID to list sub-accounts
        // For now, return a helpful message
        return {
          content: [{
            type: "text",
            text: "To list accounts, use canvas_get_account with a specific account_id or listSubAccounts"
          }]
        };
      }

      if (toolName === "canvas_get_account") {
        const account = await client.getAccount(args.account_id);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(account, null, 2)
          }]
        };
      }

      if (toolName === "canvas_create_account_report") {
        const reportArgs: CreateReportArgs = {
          account_id: args.account_id,
          report: args.report,
          parameters: args.parameters
        };
        const report = await client.createAccountReport(reportArgs);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(report, null, 2)
          }]
        };
      }

      throw new Error(`Unknown tool: ${toolName}`);
    } catch (error) {
      console.error(`Error executing tool ${toolName}:`, error);
      return {
        content: [{
          type: "text",
          text: `Error: ${error instanceof Error ? error.message : String(error)}`
        }],
        isError: true
      };
    }
  });
}

// Session management
const sessions = new Map<string, SessionData>();

// Session cleanup - remove sessions older than 1 hour
setInterval(() => {
  const now = Date.now();
  const oneHour = 60 * 60 * 1000;

  for (const [sessionId, session] of sessions.entries()) {
    if (now - session.createdAt > oneHour) {
      console.error(`Cleaning up expired session: ${sessionId}`);
      sessions.delete(sessionId);
    }
  }
}, 5 * 60 * 1000); // Check every 5 minutes

// Create Express app
const app = express();

// Middleware
app.use(cors({
  origin: '*', // For MCP clients, can be restricted based on needs
  methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'Mcp-Session-Id']
}));

app.use(express.json());

// Health check endpoint (no auth required)
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'canvas-mcp-server',
    version: '2.2.3',
    transport: 'sse',
    activeSessions: sessions.size
  });
});

// MCP endpoint - handles both GET and POST requests for MCP protocol
app.all('/mcp', authenticateBearer, async (req, res) => {
  const tenantData = (req as any).tenantData as BearerTokenData;
  const sessionIdHeader = req.headers['mcp-session-id'];
  const sessionId = (Array.isArray(sessionIdHeader) ? sessionIdHeader[0] : sessionIdHeader) || uuidv4();

  console.error(`MCP ${req.method} request - Session: ${sessionId}, Domain: ${tenantData.domain}`);

  try {
    // Get or create session
    let session = sessions.get(sessionId);

    if (!session) {
      // Create new Canvas client for this tenant
      const client = new CanvasClient(tenantData.apiKey, tenantData.domain, {
        maxRetries: 3,
        retryDelay: 1000
      });

      // Create tenant-specific MCP server
      const server = createTenantServer(client, tenantData.domain);

      // Create Streamable HTTP transport
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => sessionId
      });

      // Connect server to transport
      await server.connect(transport);

      session = {
        transport,
        server,
        client,
        tenantId: sessionId,
        domain: tenantData.domain,
        createdAt: Date.now()
      };

      sessions.set(sessionId, session);
      console.error(`Created new session: ${sessionId} for domain: ${tenantData.domain}`);
    }

    // Handle the request using the transport
    await session.transport.handleRequest(req, res, req.body);

  } catch (error) {
    console.error('Error in MCP endpoint:', error);
    if (!res.headersSent) {
      res.status(500).json({
        error: 'Internal server error',
        message: error instanceof Error ? error.message : String(error)
      });
    }
  }
});

// Session cleanup endpoint
app.delete('/sessions/:sessionId', authenticateBearer, (req, res) => {
  const sessionIdParam = req.params.sessionId;
  const sessionId = Array.isArray(sessionIdParam) ? sessionIdParam[0] : sessionIdParam;

  if (sessions.has(sessionId)) {
    sessions.delete(sessionId);
    console.error(`Deleted session: ${sessionId}`);
    res.json({ success: true });
  } else {
    res.status(404).json({
      error: 'Session not found',
      message: `Session ${sessionId} does not exist`
    });
  }
});

// List active sessions (for debugging)
app.get('/sessions', (req, res) => {
  const sessionList = Array.from(sessions.entries()).map(([id, session]) => ({
    sessionId: id,
    domain: session.domain,
    createdAt: new Date(session.createdAt).toISOString(),
    age: Math.floor((Date.now() - session.createdAt) / 1000) + 's'
  }));

  res.json({
    count: sessions.size,
    sessions: sessionList
  });
});

// Error handling middleware
app.use((err: Error, req: Request, res: Response, next: NextFunction) => {
  console.error('Unhandled error:', err);
  res.status(500).json({
    error: 'Internal server error',
    message: err.message
  });
});

// Start server
const PORT = parseInt(process.env.PORT || '3000');
const HOST = process.env.HOST || 'localhost';

app.listen(PORT, HOST, () => {
  console.error(`Canvas MCP Server (SSE) running on http://${HOST}:${PORT}`);
  console.error(`Authentication: Bearer <canvas_domain>|<api_key>`);
  console.error(`Example: Bearer bcourses.berkeley.edu|1072~abc123...`);
});

// Graceful shutdown
process.on('SIGINT', async () => {
  console.error('\nReceived SIGINT, shutting down gracefully...');

  // Close all sessions
  for (const [sessionId, session] of sessions.entries()) {
    try {
      await session.server.close();
      console.error(`Closed session: ${sessionId}`);
    } catch (error) {
      console.error(`Error closing session ${sessionId}:`, error);
    }
  }

  sessions.clear();
  process.exit(0);
});

process.on('SIGTERM', async () => {
  console.error('\nReceived SIGTERM, shutting down gracefully...');

  // Close all sessions
  for (const [sessionId, session] of sessions.entries()) {
    try {
      await session.server.close();
      console.error(`Closed session: ${sessionId}`);
    } catch (error) {
      console.error(`Error closing session ${sessionId}:`, error);
    }
  }

  sessions.clear();
  process.exit(0);
});
