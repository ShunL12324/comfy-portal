import { z } from 'zod';
import { hasLinkCredentials, LINK_CREDENTIAL_ERROR } from '@/utils/portable-link';
import type { Environment } from '../types';
import { parseWorkflowTemplate } from '@/features/workflow/utils/workflow-parser';

const storedModelSchema = z.object({
  url: z.url().refine((value) => /^https?:\/\//i.test(value), 'Use an HTTP or HTTPS model URL.'),
  type: z
    .string()
    .trim()
    .min(1)
    .regex(/^[a-zA-Z0-9_-]+$/, 'Invalid model folder.'),
  filename: z
    .string()
    .min(1)
    .refine((value) => !/[\\/]/.test(value) && value !== '..', 'Use a filename without a directory.')
    .optional(),
  sizeBytes: z.number().finite().nonnegative().optional(),
  label: z.string().optional(),
  pageUrl: z.url().optional(),
});

function isGitHubRepository(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' && url.hostname === 'github.com' && url.pathname.split('/').filter(Boolean).length === 2
    );
  } catch {
    return false;
  }
}

/** Read only during migration from the older on-device store. Previously saved links stay
 * available for local repair even when they cannot be shared or added again. */
export const storedEnvironmentContentSchema = z.object({
  name: z.string().trim().min(1, 'Enter an environment name.'),
  description: z.string().default(''),
  models: z.array(storedModelSchema).default([]),
  extensions: z.array(z.url().refine(isGitHubRepository, 'Use a GitHub repository URL.')).default([]),
  workflows: z
    .array(
      z.object({
        name: z.string().trim().min(1),
        source: z.enum(['file', 'clipboard', 'history']).optional().catch(undefined),
        sourceFile: z
          .string()
          .trim()
          .min(1)
          .max(255)
          .regex(/^[^\\/?#]+\.json$/i)
          .optional()
          .catch(undefined),
        data: z.record(z.string(), z.unknown()).transform((data, ctx) => {
          try {
            return parseWorkflowTemplate(data);
          } catch {
            ctx.addIssue({ code: 'custom', message: 'Invalid workflow node data.' });
            return z.NEVER;
          }
        }),
      }),
    )
    .default([]),
  ollamaModels: z.array(z.string().trim().min(1)).optional(),
});

const portableLink = z.url().refine((value) => !hasLinkCredentials(value), LINK_CREDENTIAL_ERROR);
const modelLink = portableLink.refine((value) => /^https?:\/\//i.test(value), 'Use an HTTP or HTTPS model URL.');
export const extensionLink = portableLink.refine(isGitHubRepository, 'Use a GitHub repository URL.');

/** Every new environment, imported file and exported copy crosses the same link boundary. */
export const environmentContentSchema = storedEnvironmentContentSchema.extend({
  models: z.array(storedModelSchema.extend({ url: modelLink, pageUrl: modelLink.optional() })).default([]),
  extensions: z.array(extensionLink).default([]),
});

export function linkValidationMessage(error: unknown): string | undefined {
  if (!(error instanceof z.ZodError)) return undefined;
  const issue = error.issues.find((item) => item.message === LINK_CREDENTIAL_ERROR);
  if (!issue) return undefined;
  const path = issue.path.filter((key) => key !== 'environment').join(' › ');
  return path ? `${path}: ${LINK_CREDENTIAL_ERROR}` : LINK_CREDENTIAL_ERROR;
}

export const ENVIRONMENT_FILE_VERSION = 2;
export function exportEnvironment(environment: Environment): string {
  const portable = environmentContentSchema.parse(environment);
  for (const workflow of portable.workflows) delete workflow.sourceFile;
  return JSON.stringify(
    {
      kind: 'comfy-portal-environment',
      version: ENVIRONMENT_FILE_VERSION,
      environment: portable,
    },
    null,
    2,
  );
}
export function parseEnvironmentFile(text: string): Omit<Environment, 'id' | 'createdAt' | 'updatedAt'> {
  const envelope = z
    .object({
      kind: z.literal('comfy-portal-environment'),
      version: z.literal(ENVIRONMENT_FILE_VERSION),
      environment: environmentContentSchema,
    })
    .parse(JSON.parse(text));
  for (const workflow of envelope.environment.workflows) delete workflow.sourceFile;
  return envelope.environment;
}

/** Why parseEnvironmentFile rejected a file, short enough for a toast. */
export function environmentFileError(error: unknown): string {
  if (error instanceof SyntaxError) return 'The file is not valid JSON.';
  const credentials = linkValidationMessage(error);
  if (credentials) return credentials;
  const issue = error instanceof z.ZodError ? error.issues[0] : undefined;
  if (issue?.path[0] === 'version') return 'This environment file version is not supported.';
  // Wrong kind or no envelope at all: not one of our files.
  if (!issue || issue.path[0] !== 'environment' || issue.path.length < 2)
    return 'Choose a Comfy Portal environment file.';
  return `${issue.path.slice(1).join(' › ')}: ${issue.message}`;
}
