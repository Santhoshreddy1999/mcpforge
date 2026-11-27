import type { AssistTask } from '../../core/models/api';
import type { IconName } from '../../shared/ui/icon/icons';

export type AssistContextField = 'code' | 'error' | 'schema';

export interface AssistPreset {
  task: AssistTask;
  label: string;
  icon: IconName;
  description: string;
  placeholder: string;
  /** Sent when the user starts the task without typing anything. */
  defaultPrompt?: string;
  /** Works best with a tool selected (its definition is sent along). */
  usesTool?: boolean;
  /** Needs a project for context. */
  usesProject?: boolean;
  context?: AssistContextField[];
}

export const ASSIST_PRESETS: AssistPreset[] = [
  {
    task: 'chat',
    label: 'Ask anything',
    icon: 'message-square',
    description: 'Questions about MCP, your manifest or MCPForge.',
    placeholder: 'How do resource templates differ from tools?',
  },
  {
    task: 'generate_tool',
    label: 'Generate a tool',
    icon: 'wrench',
    description: 'Describe what it should do; review the definition before it’s added.',
    placeholder:
      'A read tool that lists overdue bike rentals with the customer’s phone number, newest first.',
    usesProject: true,
  },
  {
    task: 'generate_schema',
    label: 'Generate an input schema',
    icon: 'braces',
    description: 'Turn a parameter description into JSON Schema.',
    placeholder:
      'Station id (required), a date range, and an optional list of bike types (city, e-bike, cargo).',
    usesTool: true,
    context: ['schema'],
  },
  {
    task: 'improve_description',
    label: 'Improve a description',
    icon: 'pencil',
    description: 'Clearer tool descriptions help models pick the right tool.',
    placeholder: 'Make it explain when to use this tool and what it returns.',
    defaultPrompt:
      'Rewrite the description of this tool so a model knows when to use it, what it needs and what it returns.',
    usesTool: true,
  },
  {
    task: 'generate_tests',
    label: 'Generate tests',
    icon: 'flask-conical',
    description: 'Test cases with inputs and expected outcomes for a tool.',
    placeholder: 'Cover the happy path, a missing required field and an unknown station.',
    defaultPrompt:
      'Generate test cases for this tool: happy path, validation failures and edge cases.',
    usesTool: true,
  },
  {
    task: 'suggest_integrations',
    label: 'Suggest integrations',
    icon: 'plug',
    description: 'Which systems the project should connect to next.',
    placeholder: 'We also track repairs in Jira and send reminders by SMS.',
    defaultPrompt: 'Which integrations would make this MCP server more useful?',
    usesProject: true,
  },
  {
    task: 'review',
    label: 'Review the project',
    icon: 'list-checks',
    description: 'Naming, descriptions, schemas and handler choices.',
    placeholder: 'Focus on whether the tool set is complete for a support agent.',
    defaultPrompt:
      'Review this project’s tools, resources and prompts and list the most important improvements.',
    usesProject: true,
  },
  {
    task: 'security',
    label: 'Security review',
    icon: 'shield-check',
    description: 'Write access, approvals, auth, network and secrets.',
    placeholder: 'Anything risky about exposing this to an external AI client?',
    defaultPrompt:
      'Do a security review: risky tools, missing approvals, auth, network access and secret handling.',
    usesProject: true,
    usesTool: true,
  },
  {
    task: 'find_bugs',
    label: 'Find bugs',
    icon: 'bug',
    description: 'Paste handler code or SQL; get concrete problems back.',
    placeholder: 'This query sometimes returns duplicates.',
    defaultPrompt: 'Find bugs in this code and suggest fixes.',
    usesTool: true,
    context: ['code'],
  },
  {
    task: 'explain_error',
    label: 'Explain an error',
    icon: 'circle-alert',
    description: 'Paste an error from a test, the server log or a client.',
    placeholder: 'It happens when I call the tool from Claude Desktop.',
    defaultPrompt: 'Explain this error and how to fix it.',
    usesTool: true,
    context: ['error'],
  },
  {
    task: 'explain',
    label: 'Explain code or config',
    icon: 'book-open',
    description: 'What a handler, manifest section or schema does.',
    placeholder: 'What does this handler do with pagination?',
    defaultPrompt: 'Explain what this does, step by step.',
    usesTool: true,
    context: ['code'],
  },
  {
    task: 'docs',
    label: 'Write documentation',
    icon: 'file-text',
    description: 'README sections and usage docs for the server.',
    placeholder: 'A README section for support agents using Claude.',
    defaultPrompt:
      'Write user documentation for this MCP server: what it offers, setup and example prompts.',
    usesProject: true,
  },
];

export function presetFor(task: string | null | undefined): AssistPreset {
  return ASSIST_PRESETS.find((p) => p.task === task) ?? ASSIST_PRESETS[0];
}
