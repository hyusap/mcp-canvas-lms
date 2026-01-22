#!/usr/bin/env node

/**
 * Canvas MCP SSE Server
 * 
 * This server uses Streamable HTTP transport for SSE-based communication.
 * Authentication is via Bearer token in the format: domain|apikey
 * This allows the server to support multiple tenants.
 */

import express, { Request, Response, NextFunction } from "express";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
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
  SubmitAssignmentArgs,
  CreateUserArgs,
  ListAccountCoursesArgs,
  ListAccountUsersArgs,
  CreateReportArgs
} from "./types.js";
import { randomUUID } from "node:crypto";

// Tools definition (same as in index.ts)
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
    description: "List all courses for the current user",
    inputSchema: {
      type: "object",
      properties: {
        include_ended: { type: "boolean", description: "Include ended courses" }
      },
      required: []
    }
  },
  {
    name: "canvas_get_course",
    description: "Get detailed information about a specific course",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" }
      },
      required: ["course_id"]
    }
  },
  {
    name: "canvas_create_course",
    description: "Create a new course in Canvas",
    inputSchema: {
      type: "object",
      properties: {
        account_id: { type: "number", description: "ID of the account to create the course in" },
        name: { type: "string", description: "Name of the course" },
        course_code: { type: "string", description: "Course code (e.g., CS101)" },
        start_at: { type: "string", description: "Course start date (ISO format)" },
        end_at: { type: "string", description: "Course end date (ISO format)" },
        license: { type: "string", description: "Course license" },
        is_public: { type: "boolean", description: "Whether the course is public" },
        is_public_to_auth_users: { type: "boolean", description: "Whether the course is public to authenticated users" },
        public_syllabus: { type: "boolean", description: "Whether the syllabus is public" },
        public_syllabus_to_auth: { type: "boolean", description: "Whether the syllabus is public to authenticated users" },
        public_description: { type: "string", description: "Public description of the course" },
        allow_student_wiki_edits: { type: "boolean", description: "Whether students can edit the wiki" },
        allow_wiki_comments: { type: "boolean", description: "Whether wiki comments are allowed" },
        allow_student_forum_attachments: { type: "boolean", description: "Whether students can add forum attachments" },
        open_enrollment: { type: "boolean", description: "Whether the course has open enrollment" },
        self_enrollment: { type: "boolean", description: "Whether the course allows self enrollment" },
        restrict_enrollments_to_course_dates: { type: "boolean", description: "Whether to restrict enrollments to course start/end dates" },
        term_id: { type: "number", description: "ID of the enrollment term" },
        sis_course_id: { type: "string", description: "SIS course ID" },
        integration_id: { type: "string", description: "Integration ID for the course" },
        hide_final_grades: { type: "boolean", description: "Whether to hide final grades" },
        apply_assignment_group_weights: { type: "boolean", description: "Whether to apply assignment group weights" },
        time_zone: { type: "string", description: "Course time zone" },
        syllabus_body: { type: "string", description: "Course syllabus content" }
      },
      required: ["account_id", "name"]
    }
  },
  {
    name: "canvas_update_course",
    description: "Update an existing course in Canvas",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course to update" },
        name: { type: "string", description: "New name for the course" },
        course_code: { type: "string", description: "New course code" },
        start_at: { type: "string", description: "New start date (ISO format)" },
        end_at: { type: "string", description: "New end date (ISO format)" },
        license: { type: "string", description: "Course license" },
        is_public: { type: "boolean", description: "Whether the course is public" },
        is_public_to_auth_users: { type: "boolean", description: "Whether the course is public to authenticated users" },
        public_syllabus: { type: "boolean", description: "Whether the syllabus is public" },
        public_syllabus_to_auth: { type: "boolean", description: "Whether the syllabus is public to authenticated users" },
        public_description: { type: "string", description: "Public description of the course" },
        allow_student_wiki_edits: { type: "boolean", description: "Whether students can edit the wiki" },
        allow_wiki_comments: { type: "boolean", description: "Whether wiki comments are allowed" },
        allow_student_forum_attachments: { type: "boolean", description: "Whether students can add forum attachments" },
        open_enrollment: { type: "boolean", description: "Whether the course has open enrollment" },
        self_enrollment: { type: "boolean", description: "Whether the course allows self enrollment" },
        restrict_enrollments_to_course_dates: { type: "boolean", description: "Whether to restrict enrollments to course start/end dates" },
        hide_final_grades: { type: "boolean", description: "Whether to hide final grades" },
        apply_assignment_group_weights: { type: "boolean", description: "Whether to apply assignment group weights" },
        time_zone: { type: "string", description: "Course time zone" },
        syllabus_body: { type: "string", description: "Updated syllabus content" }
      },
      required: ["course_id"]
    }
  },

  // Assignment management
  {
    name: "canvas_list_assignments",
    description: "List assignments for a course",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" },
        include_submissions: { type: "boolean", description: "Include submission data" }
      },
      required: ["course_id"]
    }
  },
  {
    name: "canvas_get_assignment",
    description: "Get detailed information about a specific assignment",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" },
        assignment_id: { type: "number", description: "ID of the assignment" },
        include_submission: { type: "boolean", description: "Include user's submission data" }
      },
      required: ["course_id", "assignment_id"]
    }
  },
  {
    name: "canvas_create_assignment",
    description: "Create a new assignment in a Canvas course",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" },
        name: { type: "string", description: "Name of the assignment" },
        description: { type: "string", description: "Assignment description/instructions" },
        due_at: { type: "string", description: "Due date (ISO format)" },
        points_possible: { type: "number", description: "Maximum points possible" },
        submission_types: { 
          type: "array", 
          items: { type: "string" },
          description: "Allowed submission types"
        },
        allowed_extensions: {
          type: "array",
          items: { type: "string" },
          description: "Allowed file extensions for submissions"
        },
        published: { type: "boolean", description: "Whether the assignment is published" }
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
        assignment_id: { type: "number", description: "ID of the assignment to update" },
        name: { type: "string", description: "New name for the assignment" },
        description: { type: "string", description: "New assignment description" },
        due_at: { type: "string", description: "New due date (ISO format)" },
        points_possible: { type: "number", description: "New maximum points" },
        published: { type: "boolean", description: "Whether the assignment is published" }
      },
      required: ["course_id", "assignment_id"]
    }
  },

  // Assignment groups
  {
    name: "canvas_list_assignment_groups",
    description: "List assignment groups for a course",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" }
      },
      required: ["course_id"]
    }
  },

  // Submissions and grading
  {
    name: "canvas_get_submission",
    description: "Get submission details for an assignment",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" },
        assignment_id: { type: "number", description: "ID of the assignment" },
        user_id: { type: "number", description: "ID of the user (optional, defaults to self)" }
      },
      required: ["course_id", "assignment_id"]
    }
  },
  {
    name: "canvas_submit_assignment",
    description: "Submit work for an assignment",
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
        body: { type: "string", description: "Text content for text submissions" },
        url: { type: "string", description: "URL for URL submissions" },
        file_ids: { 
          type: "array", 
          items: { type: "number" },
          description: "File IDs for file submissions" 
        }
      },
      required: ["course_id", "assignment_id", "submission_type"]
    }
  },
  {
    name: "canvas_submit_grade",
    description: "Submit a grade for a student's assignment (teacher only)",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" },
        assignment_id: { type: "number", description: "ID of the assignment" },
        user_id: { type: "number", description: "ID of the student" },
        grade: { 
          oneOf: [
            { type: "number" },
            { type: "string" }
          ],
          description: "Grade to submit (number or letter grade)"
        },
        comment: { type: "string", description: "Optional comment on the submission" }
      },
      required: ["course_id", "assignment_id", "user_id", "grade"]
    }
  },

  // Files and uploads
  {
    name: "canvas_list_files",
    description: "List files in a course or folder",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" },
        folder_id: { type: "number", description: "ID of the folder (optional)" }
      },
      required: ["course_id"]
    }
  },
  {
    name: "canvas_get_file",
    description: "Get information about a specific file",
    inputSchema: {
      type: "object",
      properties: {
        file_id: { type: "number", description: "ID of the file" }
      },
      required: ["file_id"]
    }
  },
  {
    name: "canvas_list_folders",
    description: "List folders in a course",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" }
      },
      required: ["course_id"]
    }
  },

  // Pages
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
    name: "canvas_get_page",
    description: "Get content of a specific page",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" },
        page_url: { type: "string", description: "URL slug of the page" }
      },
      required: ["course_id", "page_url"]
    }
  },

  // Calendar and due dates
  {
    name: "canvas_list_calendar_events",
    description: "List calendar events",
    inputSchema: {
      type: "object",
      properties: {
        start_date: { type: "string", description: "Start date (ISO format)" },
        end_date: { type: "string", description: "End date (ISO format)" }
      },
      required: []
    }
  },
  {
    name: "canvas_get_upcoming_assignments",
    description: "Get upcoming assignment due dates",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "number", description: "Maximum number of assignments to return" }
      },
      required: []
    }
  },

  // Dashboard
  {
    name: "canvas_get_dashboard",
    description: "Get user's dashboard information",
    inputSchema: {
      type: "object",
      properties: {},
      required: []
    }
  },
  {
    name: "canvas_get_dashboard_cards",
    description: "Get dashboard course cards",
    inputSchema: {
      type: "object",
      properties: {},
      required: []
    }
  },

  // Grades
  {
    name: "canvas_get_course_grades",
    description: "Get grades for a course",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" }
      },
      required: ["course_id"]
    }
  },
  {
    name: "canvas_get_user_grades",
    description: "Get all grades for the current user",
    inputSchema: {
      type: "object",
      properties: {},
      required: []
    }
  },

  // User management
  {
    name: "canvas_get_user_profile",
    description: "Get current user's profile",
    inputSchema: {
      type: "object",
      properties: {},
      required: []
    }
  },
  {
    name: "canvas_update_user_profile",
    description: "Update current user's profile",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "User's name" },
        short_name: { type: "string", description: "User's short name" },
        bio: { type: "string", description: "User's bio" },
        title: { type: "string", description: "User's title" },
        time_zone: { type: "string", description: "User's time zone" }
      },
      required: []
    }
  },
  {
    name: "canvas_enroll_user",
    description: "Enroll a user in a course",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" },
        user_id: { type: "number", description: "ID of the user to enroll" },
        role: { 
          type: "string", 
          description: "Role for the enrollment (StudentEnrollment, TeacherEnrollment, etc.)" 
        },
        enrollment_state: { 
          type: "string",
          description: "State of the enrollment (active, invited, etc.)"
        }
      },
      required: ["course_id", "user_id"]
    }
  },

  // Modules
  {
    name: "canvas_list_modules",
    description: "List all modules in a course",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" }
      },
      required: ["course_id"]
    }
  },
  {
    name: "canvas_get_module",
    description: "Get details of a specific module",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" },
        module_id: { type: "number", description: "ID of the module" }
      },
      required: ["course_id", "module_id"]
    }
  },
  {
    name: "canvas_list_module_items",
    description: "List all items in a module",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" },
        module_id: { type: "number", description: "ID of the module" }
      },
      required: ["course_id", "module_id"]
    }
  },
  {
    name: "canvas_get_module_item",
    description: "Get details of a specific module item",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" },
        module_id: { type: "number", description: "ID of the module" },
        item_id: { type: "number", description: "ID of the module item" }
      },
      required: ["course_id", "module_id", "item_id"]
    }
  },
  {
    name: "canvas_mark_module_item_complete",
    description: "Mark a module item as complete",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" },
        module_id: { type: "number", description: "ID of the module" },
        item_id: { type: "number", description: "ID of the module item" }
      },
      required: ["course_id", "module_id", "item_id"]
    }
  },

  // Discussions
  {
    name: "canvas_list_discussion_topics",
    description: "List all discussion topics in a course",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" }
      },
      required: ["course_id"]
    }
  },
  {
    name: "canvas_get_discussion_topic",
    description: "Get details of a specific discussion topic",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" },
        topic_id: { type: "number", description: "ID of the discussion topic" }
      },
      required: ["course_id", "topic_id"]
    }
  },
  {
    name: "canvas_post_to_discussion",
    description: "Post a message to a discussion topic",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" },
        topic_id: { type: "number", description: "ID of the discussion topic" },
        message: { type: "string", description: "Message content" }
      },
      required: ["course_id", "topic_id", "message"]
    }
  },

  // Announcements
  {
    name: "canvas_list_announcements",
    description: "List all announcements in a course",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" }
      },
      required: ["course_id"]
    }
  },

  // Quizzes
  {
    name: "canvas_list_quizzes",
    description: "List all quizzes in a course",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" }
      },
      required: ["course_id"]
    }
  },
  {
    name: "canvas_get_quiz",
    description: "Get details of a specific quiz",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" },
        quiz_id: { type: "number", description: "ID of the quiz" }
      },
      required: ["course_id", "quiz_id"]
    }
  },
  {
    name: "canvas_create_quiz",
    description: "Create a new quiz in a course",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" },
        title: { type: "string", description: "Title of the quiz" },
        quiz_type: { type: "string", description: "Type of the quiz (e.g., graded)" },
        time_limit: { type: "number", description: "Time limit in minutes" },
        published: { type: "boolean", description: "Is the quiz published" },
        description: { type: "string", description: "Description of the quiz" },
        due_at: { type: "string", description: "Due date (ISO format)" }
      },
      required: ["course_id", "title"]
    }
  },
  {
    name: "canvas_start_quiz_attempt",
    description: "Start a new quiz attempt",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" },
        quiz_id: { type: "number", description: "ID of the quiz" }
      },
      required: ["course_id", "quiz_id"]
    }
  },

  // Rubrics
  {
    name: "canvas_list_rubrics",
    description: "List rubrics for a course",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" }
      },
      required: ["course_id"]
    }
  },
  {
    name: "canvas_get_rubric",
    description: "Get details of a specific rubric",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" },
        rubric_id: { type: "number", description: "ID of the rubric" }
      },
      required: ["course_id", "rubric_id"]
    }
  },

  // Conversations
  {
    name: "canvas_list_conversations",
    description: "List user's conversations",
    inputSchema: {
      type: "object",
      properties: {},
      required: []
    }
  },
  {
    name: "canvas_get_conversation",
    description: "Get details of a specific conversation",
    inputSchema: {
      type: "object",
      properties: {
        conversation_id: { type: "number", description: "ID of the conversation" }
      },
      required: ["conversation_id"]
    }
  },
  {
    name: "canvas_create_conversation",
    description: "Create a new conversation",
    inputSchema: {
      type: "object",
      properties: {
        recipients: { 
          type: "array", 
          items: { type: "string" },
          description: "Recipient user IDs or email addresses" 
        },
        body: { type: "string", description: "Message body" },
        subject: { type: "string", description: "Message subject" }
      },
      required: ["recipients", "body"]
    }
  },

  // Notifications
  {
    name: "canvas_list_notifications",
    description: "List user's notifications",
    inputSchema: {
      type: "object",
      properties: {},
      required: []
    }
  },

  // Syllabus
  {
    name: "canvas_get_syllabus",
    description: "Get course syllabus",
    inputSchema: {
      type: "object",
      properties: {
        course_id: { type: "number", description: "ID of the course" }
      },
      required: ["course_id"]
    }
  },

  // Account Management
  {
    name: "canvas_get_account",
    description: "Get account details",
    inputSchema: {
      type: "object",
      properties: {
        account_id: { type: "number", description: "ID of the account" }
      },
      required: ["account_id"]
    }
  },
  {
    name: "canvas_list_account_courses",
    description: "List courses for an account",
    inputSchema: {
      type: "object",
      properties: {
        account_id: { type: "number", description: "ID of the account" },
        with_enrollments: { type: "boolean", description: "Include enrollment data" },
        published: { type: "boolean", description: "Only include published courses" },
        completed: { type: "boolean", description: "Include completed courses" },
        search_term: { type: "string", description: "Search term to filter courses" },
        sort: { type: "string", enum: ["course_name", "sis_course_id", "teacher", "account_name"], description: "Sort order" },
        order: { type: "string", enum: ["asc", "desc"], description: "Sort direction" }
      },
      required: ["account_id"]
    }
  },
  {
    name: "canvas_list_account_users",
    description: "List users for an account",
    inputSchema: {
      type: "object",
      properties: {
        account_id: { type: "number", description: "ID of the account" },
        search_term: { type: "string", description: "Search term to filter users" },
        sort: { type: "string", enum: ["username", "email", "sis_id", "last_login"], description: "Sort order" },
        order: { type: "string", enum: ["asc", "desc"], description: "Sort direction" }
      },
      required: ["account_id"]
    }
  },
  {
    name: "canvas_create_user",
    description: "Create a new user in an account",
    inputSchema: {
      type: "object",
      properties: {
        account_id: { type: "number", description: "ID of the account" },
        user: {
          type: "object",
          properties: {
            name: { type: "string", description: "Full name of the user" },
            short_name: { type: "string", description: "Short name of the user" },
            sortable_name: { type: "string", description: "Sortable name (Last, First)" },
            time_zone: { type: "string", description: "User's time zone" }
          },
          required: ["name"]
        },
        pseudonym: {
          type: "object",
          properties: {
            unique_id: { type: "string", description: "Unique login ID (email or username)" },
            password: { type: "string", description: "User's password" },
            sis_user_id: { type: "string", description: "SIS ID for the user" },
            send_confirmation: { type: "boolean", description: "Send confirmation email" }
          },
          required: ["unique_id"]
        }
      },
      required: ["account_id", "user", "pseudonym"]
    }
  },
  {
    name: "canvas_list_sub_accounts",
    description: "List sub-accounts for an account",
    inputSchema: {
      type: "object",
      properties: {
        account_id: { type: "number", description: "ID of the parent account" }
      },
      required: ["account_id"]
    }
  },
  {
    name: "canvas_get_account_reports",
    description: "List available reports for an account",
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

/**
 * Parse bearer token in format: domain|apikey
 * The domain can be a full hostname or just the base (e.g., "bcourses.berkeley.edu" or "school.instructure.com")
 */
function parseBearerToken(authHeader: string | undefined): { domain: string; token: string } | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }

  const bearerToken = authHeader.slice(7).trim();
  const pipeIndex = bearerToken.indexOf('|');
  
  if (pipeIndex === -1) {
    return null;
  }

  const domain = bearerToken.slice(0, pipeIndex).trim();
  const token = bearerToken.slice(pipeIndex + 1).trim();

  if (!domain || !token) {
    return null;
  }

  return { domain, token };
}

/**
 * Create and configure an MCP server with a specific Canvas client
 */
function createMCPServer(client: CanvasClient): Server {
  const server = new Server(
    {
      name: "canvas-mcp-server",
      version: "2.3.0"
    },
    {
      capabilities: {
        resources: {},
        tools: {}
      }
    }
  );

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
            name: "All Courses",
            description: "List of all available Canvas courses",
            mimeType: "application/json"
          },
          ...courses.map((course: CanvasCourse) => ({
            uri: `course://${course.id}`,
            name: `Course: ${course.name}`,
            description: `${course.course_code} - ${course.name}`,
            mimeType: "application/json"
          })),
          ...courses.map((course: CanvasCourse) => ({
            uri: `assignments://${course.id}`,
            name: `Assignments: ${course.name}`,
            description: `Assignments for ${course.name}`,
            mimeType: "application/json"
          })),
          {
            uri: "dashboard://user",
            name: "User Dashboard",
            description: "User's Canvas dashboard information",
            mimeType: "application/json"
          },
          {
            uri: "profile://user",
            name: "User Profile",
            description: "Current user's profile information",
            mimeType: "application/json"
          },
          {
            uri: "calendar://upcoming",
            name: "Upcoming Events",
            description: "Upcoming assignments and events",
            mimeType: "application/json"
          }
        ]
      };
    } catch (error) {
      console.error('Error listing resources:', error);
      return { resources: [] };
    }
  });

  // Read resource content
  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    const uri = request.params.uri;
    const [type, id] = uri.split("://");
    
    try {
      let content;
      
      switch (type) {
        case "canvas":
          if (id === "health") {
            content = await client.healthCheck();
          }
          break;
          
        case "courses":
          content = await client.listCourses();
          break;
          
        case "course":
          content = await client.getCourse(parseInt(id));
          break;
        
        case "assignments":
          content = await client.listAssignments(parseInt(id), true);
          break;
        
        case "modules":
          content = await client.listModules(parseInt(id));
          break;

        case "discussions":
          content = await client.listDiscussionTopics(parseInt(id));
          break;

        case "announcements":
          content = await client.listAnnouncements(id);
          break;
        
        case "quizzes":
          content = await client.listQuizzes(id);
          break;

        case "pages":
          content = await client.listPages(parseInt(id));
          break;

        case "files":
          content = await client.listFiles(parseInt(id));
          break;

        case "dashboard":
          if (id === "user") {
            content = await client.getDashboard();
          }
          break;

        case "profile":
          if (id === "user") {
            content = await client.getUserProfile();
          }
          break;

        case "calendar":
          if (id === "upcoming") {
            content = await client.getUpcomingAssignments();
          }
          break;
        
        default:
          throw new Error(`Unknown resource type: ${type}`);
      }

      return {
        contents: [{
          uri: request.params.uri,
          mimeType: "application/json",
          text: JSON.stringify(content, null, 2)
        }]
      };
    } catch (error) {
      console.error(`Error reading resource ${uri}:`, error);
      return {
        contents: [{
          uri: request.params.uri,
          mimeType: "application/json",
          text: JSON.stringify({ error: error instanceof Error ? error.message : String(error) }, null, 2)
        }]
      };
    }
  });

  // List available tools
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOLS
  }));

  // Handle tool calls
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    try {
      const args = request.params.arguments || {};
      const toolName = request.params.name;
      
      console.error(`[Canvas MCP] Executing tool: ${toolName}`);
      
      switch (toolName) {
        // Health check
        case "canvas_health_check": {
          const health = await client.healthCheck();
          return {
            content: [{ type: "text", text: JSON.stringify(health, null, 2) }]
          };
        }

        // Course management
        case "canvas_list_courses": {
          const { include_ended = false } = args as { include_ended?: boolean };
          const courses = await client.listCourses(include_ended);
          return {
            content: [{ type: "text", text: JSON.stringify(courses, null, 2) }]
          };
        }

        case "canvas_get_course": {
          const { course_id } = args as { course_id: number };
          if (!course_id) throw new Error("Missing required field: course_id");
          
          const course = await client.getCourse(course_id);
          return {
            content: [{ type: "text", text: JSON.stringify(course, null, 2) }]
          };
        }
        
        case "canvas_create_course": {
          const courseArgs = args as unknown as CreateCourseArgs;
          if (!courseArgs.account_id || !courseArgs.name) {
            throw new Error("Missing required fields: account_id and name");
          }
          const course = await client.createCourse(courseArgs);
          return {
            content: [{ type: "text", text: JSON.stringify(course, null, 2) }]
          };
        }
        
        case "canvas_update_course": {
          const updateArgs = args as unknown as UpdateCourseArgs;
          if (!updateArgs.course_id) {
            throw new Error("Missing required field: course_id");
          }
          const updatedCourse = await client.updateCourse(updateArgs);
          return {
            content: [{ type: "text", text: JSON.stringify(updatedCourse, null, 2) }]
          };
        }

        // Assignment management
        case "canvas_list_assignments": {
          const { course_id, include_submissions = false } = args as { 
            course_id: number; 
            include_submissions?: boolean 
          };
          if (!course_id) throw new Error("Missing required field: course_id");
          
          const assignments = await client.listAssignments(course_id, include_submissions);
          return {
            content: [{ type: "text", text: JSON.stringify(assignments, null, 2) }]
          };
        }

        case "canvas_get_assignment": {
          const { course_id, assignment_id, include_submission = false } = args as { 
            course_id: number; 
            assignment_id: number;
            include_submission?: boolean;
          };
          if (!course_id || !assignment_id) {
            throw new Error("Missing required fields: course_id and assignment_id");
          }
          
          const assignment = await client.getAssignment(course_id, assignment_id, include_submission);
          return {
            content: [{ type: "text", text: JSON.stringify(assignment, null, 2) }]
          };
        }
        
        case "canvas_create_assignment": {
          const assignmentArgs = args as unknown as CreateAssignmentArgs;
          if (!assignmentArgs.course_id || !assignmentArgs.name) {
            throw new Error("Missing required fields: course_id and name");
          }
          const assignment = await client.createAssignment(assignmentArgs);
          return {
            content: [{ type: "text", text: JSON.stringify(assignment, null, 2) }]
          };
        }
        
        case "canvas_update_assignment": {
          const updateAssignmentArgs = args as unknown as UpdateAssignmentArgs;
          if (!updateAssignmentArgs.course_id || !updateAssignmentArgs.assignment_id) {
            throw new Error("Missing required fields: course_id and assignment_id");
          }
          const updatedAssignment = await client.updateAssignment(updateAssignmentArgs);
          return {
            content: [{ type: "text", text: JSON.stringify(updatedAssignment, null, 2) }]
          };
        }

        case "canvas_list_assignment_groups": {
          const { course_id } = args as { course_id: number };
          if (!course_id) throw new Error("Missing required field: course_id");
          
          const groups = await client.listAssignmentGroups(course_id);
          return {
            content: [{ type: "text", text: JSON.stringify(groups, null, 2) }]
          };
        }

        // Submissions
        case "canvas_get_submission": {
          const { course_id, assignment_id, user_id } = args as { 
            course_id: number; 
            assignment_id: number;
            user_id?: number;
          };
          if (!course_id || !assignment_id) {
            throw new Error("Missing required fields: course_id and assignment_id");
          }
          
          const submission = await client.getSubmission(course_id, assignment_id, user_id || 'self');
          return {
            content: [{ type: "text", text: JSON.stringify(submission, null, 2) }]
          };
        }

        case "canvas_submit_assignment": {
          const submitArgs = args as unknown as SubmitAssignmentArgs;
          const { course_id, assignment_id, submission_type } = submitArgs;

          if (!course_id || !assignment_id || !submission_type) {
            throw new Error("Missing required fields: course_id, assignment_id, and submission_type");
          }

          const submission = await client.submitAssignment(submitArgs);
          return {
            content: [{ type: "text", text: JSON.stringify(submission, null, 2) }]
          };
        }
        
        case "canvas_submit_grade": {
          const gradeArgs = args as unknown as SubmitGradeArgs;
          if (!gradeArgs.course_id || !gradeArgs.assignment_id || 
              !gradeArgs.user_id || gradeArgs.grade === undefined) {
            throw new Error("Missing required fields for grade submission");
          }
          const submission = await client.submitGrade(gradeArgs);
          return {
            content: [{ type: "text", text: JSON.stringify(submission, null, 2) }]
          };
        }

        // Files
        case "canvas_list_files": {
          const { course_id, folder_id } = args as { course_id: number; folder_id?: number };
          if (!course_id) throw new Error("Missing required field: course_id");
          
          const files = await client.listFiles(course_id, folder_id);
          return {
            content: [{ type: "text", text: JSON.stringify(files, null, 2) }]
          };
        }

        case "canvas_get_file": {
          const { file_id } = args as { file_id: number };
          if (!file_id) throw new Error("Missing required field: file_id");
          
          const file = await client.getFile(file_id);
          return {
            content: [{ type: "text", text: JSON.stringify(file, null, 2) }]
          };
        }

        case "canvas_list_folders": {
          const { course_id } = args as { course_id: number };
          if (!course_id) throw new Error("Missing required field: course_id");
          
          const folders = await client.listFolders(course_id);
          return {
            content: [{ type: "text", text: JSON.stringify(folders, null, 2) }]
          };
        }

        // Pages
        case "canvas_list_pages": {
          const { course_id } = args as { course_id: number };
          if (!course_id) throw new Error("Missing required field: course_id");
          
          const pages = await client.listPages(course_id);
          return {
            content: [{ type: "text", text: JSON.stringify(pages, null, 2) }]
          };
        }

        case "canvas_get_page": {
          const { course_id, page_url } = args as { course_id: number; page_url: string };
          if (!course_id || !page_url) {
            throw new Error("Missing required fields: course_id and page_url");
          }
          
          const page = await client.getPage(course_id, page_url);
          return {
            content: [{ type: "text", text: JSON.stringify(page, null, 2) }]
          };
        }

        // Calendar
        case "canvas_list_calendar_events": {
          const { start_date, end_date } = args as { start_date?: string; end_date?: string };
          const events = await client.listCalendarEvents(start_date, end_date);
          return {
            content: [{ type: "text", text: JSON.stringify(events, null, 2) }]
          };
        }

        case "canvas_get_upcoming_assignments": {
          const { limit = 10 } = args as { limit?: number };
          const assignments = await client.getUpcomingAssignments(limit);
          return {
            content: [{ type: "text", text: JSON.stringify(assignments, null, 2) }]
          };
        }

        // Dashboard
        case "canvas_get_dashboard": {
          const dashboard = await client.getDashboard();
          return {
            content: [{ type: "text", text: JSON.stringify(dashboard, null, 2) }]
          };
        }

        case "canvas_get_dashboard_cards": {
          const cards = await client.getDashboardCards();
          return {
            content: [{ type: "text", text: JSON.stringify(cards, null, 2) }]
          };
        }

        // User management
        case "canvas_get_user_profile": {
          const profile = await client.getUserProfile();
          return {
            content: [{ type: "text", text: JSON.stringify(profile, null, 2) }]
          };
        }

        case "canvas_update_user_profile": {
          const profileData = args as Partial<{ name: string; short_name: string; bio: string; title: string; time_zone: string }>;
          const updatedProfile = await client.updateUserProfile(profileData);
          return {
            content: [{ type: "text", text: JSON.stringify(updatedProfile, null, 2) }]
          };
        }

        case "canvas_enroll_user": {
          const enrollArgs = args as unknown as EnrollUserArgs;
          if (!enrollArgs.course_id || !enrollArgs.user_id) {
            throw new Error("Missing required fields: course_id and user_id");
          }
          const enrollment = await client.enrollUser(enrollArgs);
          return {
            content: [{ type: "text", text: JSON.stringify(enrollment, null, 2) }]
          };
        }

        // Grades
        case "canvas_get_course_grades": {
          const { course_id } = args as { course_id: number };
          if (!course_id) throw new Error("Missing required field: course_id");
          
          const grades = await client.getCourseGrades(course_id);
          return {
            content: [{ type: "text", text: JSON.stringify(grades, null, 2) }]
          };
        }

        case "canvas_get_user_grades": {
          const grades = await client.getUserGrades();
          return {
            content: [{ type: "text", text: JSON.stringify(grades, null, 2) }]
          };
        }

        // Modules
        case "canvas_list_modules": {
          const { course_id } = args as { course_id: number };
          if (!course_id) throw new Error("Missing required field: course_id");
          
          const modules = await client.listModules(course_id);
          return {
            content: [{ type: "text", text: JSON.stringify(modules, null, 2) }]
          };
        }

        case "canvas_get_module": {
          const { course_id, module_id } = args as { course_id: number; module_id: number };
          if (!course_id || !module_id) {
            throw new Error("Missing required fields: course_id and module_id");
          }
          
          const module = await client.getModule(course_id, module_id);
          return {
            content: [{ type: "text", text: JSON.stringify(module, null, 2) }]
          };
        }

        case "canvas_list_module_items": {
          const { course_id, module_id } = args as { course_id: number; module_id: number };
          if (!course_id || !module_id) {
            throw new Error("Missing required fields: course_id and module_id");
          }
          
          const items = await client.listModuleItems(course_id, module_id);
          return {
            content: [{ type: "text", text: JSON.stringify(items, null, 2) }]
          };
        }

        case "canvas_get_module_item": {
          const { course_id, module_id, item_id } = args as { course_id: number; module_id: number; item_id: number };
          if (!course_id || !module_id || !item_id) {
            throw new Error("Missing required fields: course_id, module_id, and item_id");
          }
          
          const item = await client.getModuleItem(course_id, module_id, item_id);
          return {
            content: [{ type: "text", text: JSON.stringify(item, null, 2) }]
          };
        }

        case "canvas_mark_module_item_complete": {
          const { course_id, module_id, item_id } = args as { course_id: number; module_id: number; item_id: number };
          if (!course_id || !module_id || !item_id) {
            throw new Error("Missing required fields: course_id, module_id, and item_id");
          }
          
          await client.markModuleItemComplete(course_id, module_id, item_id);
          return {
            content: [{ type: "text", text: "Module item marked as complete" }]
          };
        }

        // Discussions
        case "canvas_list_discussion_topics": {
          const { course_id } = args as { course_id: number };
          if (!course_id) throw new Error("Missing required field: course_id");
          
          const topics = await client.listDiscussionTopics(course_id);
          return {
            content: [{ type: "text", text: JSON.stringify(topics, null, 2) }]
          };
        }

        case "canvas_get_discussion_topic": {
          const { course_id, topic_id } = args as { course_id: number; topic_id: number };
          if (!course_id || !topic_id) {
            throw new Error("Missing required fields: course_id and topic_id");
          }
          
          const topic = await client.getDiscussionTopic(course_id, topic_id);
          return {
            content: [{ type: "text", text: JSON.stringify(topic, null, 2) }]
          };
        }

        case "canvas_post_to_discussion": {
          const { course_id, topic_id, message } = args as { course_id: number; topic_id: number; message: string };
          if (!course_id || !topic_id || !message) {
            throw new Error("Missing required fields: course_id, topic_id, and message");
          }
          
          const post = await client.postToDiscussion(course_id, topic_id, message);
          return {
            content: [{ type: "text", text: JSON.stringify(post, null, 2) }]
          };
        }

        // Announcements
        case "canvas_list_announcements": {
          const { course_id } = args as { course_id: number };
          if (!course_id) throw new Error("Missing required field: course_id");
          
          const announcements = await client.listAnnouncements(String(course_id));
          return {
            content: [{ type: "text", text: JSON.stringify(announcements, null, 2) }]
          };
        }

        // Quizzes
        case "canvas_list_quizzes": {
          const { course_id } = args as { course_id: number };
          if (!course_id) throw new Error("Missing required field: course_id");
          
          const quizzes = await client.listQuizzes(String(course_id));
          return {
            content: [{ type: "text", text: JSON.stringify(quizzes, null, 2) }]
          };
        }

        case "canvas_get_quiz": {
          const { course_id, quiz_id } = args as { course_id: number; quiz_id: number };
          if (!course_id || !quiz_id) {
            throw new Error("Missing required fields: course_id and quiz_id");
          }
          
          const quiz = await client.getQuiz(String(course_id), quiz_id);
          return {
            content: [{ type: "text", text: JSON.stringify(quiz, null, 2) }]
          };
        }

        case "canvas_create_quiz": {
          const { course_id, title, quiz_type, time_limit, published, description, due_at } = args as {
            course_id: number;
            title: string;
            quiz_type?: string;
            time_limit?: number;
            published?: boolean;
            description?: string;
            due_at?: string;
          };
          if (!course_id || !title) {
            throw new Error("Missing required fields: course_id and title");
          }
          
          const quiz = await client.createQuiz(course_id, { 
            title, 
            quiz_type: quiz_type as any, 
            time_limit, 
            published, 
            description, 
            due_at 
          });
          return {
            content: [{ type: "text", text: JSON.stringify(quiz, null, 2) }]
          };
        }

        case "canvas_start_quiz_attempt": {
          const { course_id, quiz_id } = args as { course_id: number; quiz_id: number };
          if (!course_id || !quiz_id) {
            throw new Error("Missing required fields: course_id and quiz_id");
          }
          
          const attempt = await client.startQuizAttempt(course_id, quiz_id);
          return {
            content: [{ type: "text", text: JSON.stringify(attempt, null, 2) }]
          };
        }

        // Rubrics
        case "canvas_list_rubrics": {
          const { course_id } = args as { course_id: number };
          if (!course_id) throw new Error("Missing required field: course_id");
          
          const rubrics = await client.listRubrics(course_id);
          return {
            content: [{ type: "text", text: JSON.stringify(rubrics, null, 2) }]
          };
        }

        case "canvas_get_rubric": {
          const { course_id, rubric_id } = args as { course_id: number; rubric_id: number };
          if (!course_id || !rubric_id) {
            throw new Error("Missing required fields: course_id and rubric_id");
          }
          
          const rubric = await client.getRubric(course_id, rubric_id);
          return {
            content: [{ type: "text", text: JSON.stringify(rubric, null, 2) }]
          };
        }

        // Conversations
        case "canvas_list_conversations": {
          const conversations = await client.listConversations();
          return {
            content: [{ type: "text", text: JSON.stringify(conversations, null, 2) }]
          };
        }

        case "canvas_get_conversation": {
          const { conversation_id } = args as { conversation_id: number };
          if (!conversation_id) throw new Error("Missing required field: conversation_id");
          
          const conversation = await client.getConversation(conversation_id);
          return {
            content: [{ type: "text", text: JSON.stringify(conversation, null, 2) }]
          };
        }

        case "canvas_create_conversation": {
          const { recipients, body, subject } = args as { recipients: string[]; body: string; subject?: string };
          if (!recipients || !body) {
            throw new Error("Missing required fields: recipients and body");
          }
          
          const conversation = await client.createConversation(recipients, body, subject);
          return {
            content: [{ type: "text", text: JSON.stringify(conversation, null, 2) }]
          };
        }

        // Notifications
        case "canvas_list_notifications": {
          const notifications = await client.listNotifications();
          return {
            content: [{ type: "text", text: JSON.stringify(notifications, null, 2) }]
          };
        }

        // Syllabus
        case "canvas_get_syllabus": {
          const { course_id } = args as { course_id: number };
          if (!course_id) throw new Error("Missing required field: course_id");
          
          const syllabus = await client.getSyllabus(course_id);
          return {
            content: [{ type: "text", text: JSON.stringify(syllabus, null, 2) }]
          };
        }

        // Account Management
        case "canvas_get_account": {
          const { account_id } = args as { account_id: number };
          if (!account_id) throw new Error("Missing required field: account_id");
          
          const account = await client.getAccount(account_id);
          return {
            content: [{ type: "text", text: JSON.stringify(account, null, 2) }]
          };
        }

        case "canvas_list_account_courses": {
          const accountCoursesArgs = args as unknown as ListAccountCoursesArgs;
          if (!accountCoursesArgs.account_id) {
            throw new Error("Missing required field: account_id");
          }
          
          const courses = await client.listAccountCourses(accountCoursesArgs);
          return {
            content: [{ type: "text", text: JSON.stringify(courses, null, 2) }]
          };
        }

        case "canvas_list_account_users": {
          const accountUsersArgs = args as unknown as ListAccountUsersArgs;
          if (!accountUsersArgs.account_id) {
            throw new Error("Missing required field: account_id");
          }
          
          const users = await client.listAccountUsers(accountUsersArgs);
          return {
            content: [{ type: "text", text: JSON.stringify(users, null, 2) }]
          };
        }

        case "canvas_create_user": {
          const createUserArgs = args as unknown as CreateUserArgs;
          if (!createUserArgs.account_id || !createUserArgs.user || !createUserArgs.pseudonym) {
            throw new Error("Missing required fields: account_id, user, and pseudonym");
          }
          
          const user = await client.createUser(createUserArgs);
          return {
            content: [{ type: "text", text: JSON.stringify(user, null, 2) }]
          };
        }

        case "canvas_list_sub_accounts": {
          const { account_id } = args as { account_id: number };
          if (!account_id) throw new Error("Missing required field: account_id");
          
          const subAccounts = await client.listSubAccounts(account_id);
          return {
            content: [{ type: "text", text: JSON.stringify(subAccounts, null, 2) }]
          };
        }

        case "canvas_get_account_reports": {
          const { account_id } = args as { account_id: number };
          if (!account_id) throw new Error("Missing required field: account_id");
          
          const reports = await client.getAccountReports(account_id);
          return {
            content: [{ type: "text", text: JSON.stringify(reports, null, 2) }]
          };
        }

        case "canvas_create_account_report": {
          const createReportArgs = args as unknown as CreateReportArgs;
          if (!createReportArgs.account_id || !createReportArgs.report) {
            throw new Error("Missing required fields: account_id and report");
          }
          
          const report = await client.createAccountReport(createReportArgs);
          return {
            content: [{ type: "text", text: JSON.stringify(report, null, 2) }]
          };
        }
        
        default:
          throw new Error(`Unknown tool: ${toolName}`);
      }
    } catch (error) {
      console.error(`Error executing tool ${request.params.name}:`, error);
      return {
        content: [{
          type: "text",
          text: `Error: ${error instanceof Error ? error.message : String(error)}`
        }],
        isError: true
      };
    }
  });

  return server;
}

// Express app setup
const app = express();
app.use(express.json());

// Store transports by session ID for stateful connections
const transports: { [sessionId: string]: StreamableHTTPServerTransport } = {};
const servers: { [sessionId: string]: Server } = {};

// Legacy SSE transports for backwards compatibility
const sseTransports: { [sessionId: string]: SSEServerTransport } = {};

// Middleware to validate bearer token
function validateBearerToken(req: Request, res: Response, next: NextFunction) {
  const credentials = parseBearerToken(req.headers.authorization);
  
  if (!credentials) {
    res.status(401).json({
      jsonrpc: '2.0',
      error: {
        code: -32001,
        message: 'Unauthorized: Invalid or missing Bearer token. Token format: Bearer domain|apikey'
      },
      id: null
    });
    return;
  }

  // Store credentials in request for later use
  (req as any).canvasCredentials = credentials;
  next();
}

// Health check endpoint (no auth required)
app.get('/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    version: '2.3.0',
    transport: 'streamable-http'
  });
});

// Main MCP endpoint - handles POST requests for client-to-server communication
app.post('/mcp', validateBearerToken, async (req: Request, res: Response) => {
  const credentials = (req as any).canvasCredentials as { domain: string; token: string };
  
  // Check for existing session ID
  const sessionId = req.headers['mcp-session-id'] as string | undefined;
  let transport: StreamableHTTPServerTransport;

  if (sessionId && transports[sessionId]) {
    // Reuse existing transport
    transport = transports[sessionId];
  } else if (!sessionId && isInitializeRequest(req.body)) {
    // New initialization request - create new transport and server
    transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      onsessioninitialized: (newSessionId) => {
        // Store the transport by session ID
        transports[newSessionId] = transport;
        
        // Create Canvas client with credentials from bearer token
        const canvasClient = new CanvasClient(credentials.token, credentials.domain);
        
        // Create and store the MCP server
        const mcpServer = createMCPServer(canvasClient);
        servers[newSessionId] = mcpServer;
        
        // Connect server to transport
        mcpServer.connect(transport).catch(console.error);
        
        console.error(`[Canvas MCP] New session initialized: ${newSessionId} for domain: ${credentials.domain}`);
      }
    });

    // Clean up transport when closed
    transport.onclose = () => {
      if (transport.sessionId) {
        console.error(`[Canvas MCP] Session closed: ${transport.sessionId}`);
        delete transports[transport.sessionId];
        
        // Close and remove the server
        const server = servers[transport.sessionId];
        if (server) {
          server.close().catch(console.error);
          delete servers[transport.sessionId];
        }
      }
    };
  } else {
    // Invalid request - no session and not an init request
    res.status(400).json({
      jsonrpc: '2.0',
      error: {
        code: -32000,
        message: 'Bad Request: No valid session ID provided',
      },
      id: null,
    });
    return;
  }

  // Handle the request
  await transport.handleRequest(req, res, req.body);
});

// Handler for GET and DELETE requests (SSE notifications and session termination)
const handleSessionRequest = async (req: Request, res: Response) => {
  const sessionId = req.headers['mcp-session-id'] as string | undefined;
  if (!sessionId || !transports[sessionId]) {
    res.status(400).send('Invalid or missing session ID');
    return;
  }
  
  const transport = transports[sessionId];
  await transport.handleRequest(req, res);
};

// Handle GET requests for server-to-client notifications via SSE
app.get('/mcp', validateBearerToken, handleSessionRequest);

// Handle DELETE requests for session termination
app.delete('/mcp', validateBearerToken, handleSessionRequest);

// Legacy SSE endpoint for backwards compatibility with older clients
app.get('/sse', validateBearerToken, async (req: Request, res: Response) => {
  const credentials = (req as any).canvasCredentials as { domain: string; token: string };
  
  // Create SSE transport for legacy clients
  const transport = new SSEServerTransport('/messages', res);
  sseTransports[transport.sessionId] = transport;
  
  // Create Canvas client with credentials from bearer token
  const canvasClient = new CanvasClient(credentials.token, credentials.domain);
  
  // Create MCP server
  const mcpServer = createMCPServer(canvasClient);
  
  console.error(`[Canvas MCP] Legacy SSE session started: ${transport.sessionId} for domain: ${credentials.domain}`);
  
  res.on("close", () => {
    console.error(`[Canvas MCP] Legacy SSE session closed: ${transport.sessionId}`);
    delete sseTransports[transport.sessionId];
    mcpServer.close().catch(console.error);
  });
  
  await mcpServer.connect(transport);
});

// Legacy message endpoint for older clients
app.post('/messages', validateBearerToken, async (req: Request, res: Response) => {
  const sessionId = req.query.sessionId as string;
  const transport = sseTransports[sessionId];
  
  if (transport) {
    await transport.handlePostMessage(req, res, req.body);
  } else {
    res.status(400).send('No transport found for sessionId');
  }
});

// Start the server
const PORT = parseInt(process.env.PORT || '3000');

app.listen(PORT, () => {
  console.error(`
╔══════════════════════════════════════════════════════════════╗
║                 Canvas MCP SSE Server                        ║
╠══════════════════════════════════════════════════════════════╣
║  Version: 2.3.0                                              ║
║  Port: ${PORT}                                                   ║
║                                                              ║
║  Endpoints:                                                  ║
║    POST /mcp     - MCP Streamable HTTP (initialize + calls)  ║
║    GET  /mcp     - SSE notifications                         ║
║    DELETE /mcp   - Session termination                       ║
║    GET  /sse     - Legacy SSE endpoint                       ║
║    POST /messages - Legacy message endpoint                  ║
║    GET  /health  - Health check                              ║
║                                                              ║
║  Authentication:                                             ║
║    Bearer token format: domain|apikey                        ║
║    Example: Bearer bcourses.berkeley.edu|abc123...           ║
║                                                              ║
╚══════════════════════════════════════════════════════════════╝
  `);
});

export { app, createMCPServer, parseBearerToken };
