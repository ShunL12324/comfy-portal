import { useEnvironmentStore } from '@/features/cloud/stores/environment-store';
import type { Environment, EnvironmentModel } from '@/features/cloud/types';
import { addExtension, ModelConflictError, normalizeRepo, putModel } from '@/features/cloud/utils/environment-edits';
import {
  environmentContentSchema,
  exportEnvironment,
  parseEnvironmentFile,
} from '@/features/cloud/utils/environment-io';
import { environmentModelFile } from '@/features/cloud/utils/workflow-models';
import { uniqueCopyName } from '@/features/workflow/utils/copy-name';
import { parseWorkflowTemplate } from '@/features/workflow/utils/workflow-parser';
import { hasLinkCredentials, LINK_CREDENTIAL_ERROR } from '@/utils/portable-link';
import { z } from 'zod';
import { pick, PortalError, Rendered, stringFlag, type Subcommand } from './core';
import { checkDownload, FILE_FLAGS, fileChoice, resolveLink } from './model';

const store = () => useEnvironmentStore.getState();

export function findEnvironment(query: string): Environment {
  return pick(
    store().environments,
    query,
    'environment',
    (env) => env.id,
    (env) => env.name,
  );
}

function summary(env: Environment) {
  const knownBytes = env.models.reduce((bytes, model) => bytes + (model.sizeBytes ?? 0), 0);
  return {
    id: env.id,
    name: env.name,
    description: env.description,
    models: env.models.length,
    extensions: env.extensions.length,
    workflows: env.workflows.length,
    knownModelGb: Math.ceil(knownBytes / 1024 ** 3),
    unknownSizes: env.models.filter((model) => model.sizeBytes === undefined).length,
  };
}

const safeLink = (value: string) => (hasLinkCredentials(value) ? '[link hidden: remove credentials]' : value);

/** The recipe as JSON, with workflow graphs summarised (portal env workflow get has them). */
function detail(env: Environment) {
  return {
    ...summary(env),
    models: env.models.map((model) => ({
      ...model,
      url: safeLink(model.url),
      ...(model.pageUrl ? { pageUrl: safeLink(model.pageUrl) } : {}),
    })),
    extensions: env.extensions.map(safeLink),
    workflows: env.workflows.map((workflow) => ({ name: workflow.name, nodes: Object.keys(workflow.data).length })),
    ...(env.ollamaModels?.length ? { ollamaModels: env.ollamaModels } : {}),
  };
}

async function update(env: Environment, changes: Partial<Omit<Environment, 'id' | 'createdAt'>>) {
  // Validates with the import schema before anything is stored.
  environmentContentSchema.parse({ ...env, ...changes });
  await store().updateEnvironment(env.id, changes);
  return findEnvironment(env.id);
}

function matchingWorkflow(env: Environment, name: string) {
  const matches = env.workflows.filter((workflow) => workflow.name === name);
  if (matches.length > 1)
    throw new PortalError(3, 'Multiple workflows have this name. Select the exact entry in Environments first.');
  return matches[0];
}

function names(exclude?: string) {
  return store()
    .environments.filter((env) => env.id !== exclude)
    .map((env) => env.name);
}

export const envCommands: Subcommand[] = [
  {
    path: ['env', 'list'],
    usage: '',
    summary: 'environments with their model, extension and workflow counts',
    max: 0,
    run: async () => store().environments.map(summary),
  },
  {
    path: ['env', 'get'],
    usage: '<env>',
    summary: 'one recipe: models, extensions, workflow names',
    min: 1,
    max: 1,
    run: async ({ positional }) => detail(findEnvironment(positional[0])),
  },
  {
    path: ['env', 'schema'],
    usage: '',
    summary: 'JSON schema of a recipe (what env create/update read on stdin)',
    max: 0,
    run: async () => z.toJSONSchema(environmentContentSchema, { io: 'input', unrepresentable: 'any' }),
  },
  {
    path: ['env', 'create'],
    usage: '(--name N [--description D] | < recipe.json)',
    summary: 'new environment, empty or from a recipe on stdin',
    values: ['name', 'description'],
    max: 0,
    run: async ({ flags, json }) => {
      const name = stringFlag(flags, 'name');
      const content = name
        ? environmentContentSchema.parse({
            name,
            description: stringFlag(flags, 'description') ?? '',
            models: [],
            extensions: [],
            workflows: [],
          })
        : environmentContentSchema.parse(json());
      const id = await store().addEnvironment({ ...content, name: uniqueCopyName(content.name, names()) });
      return detail(findEnvironment(id));
    },
  },
  {
    path: ['env', 'update'],
    usage: '<env> ([--name N] [--description D] | < recipe.json)',
    summary: 'rename/describe, or replace the whole recipe from stdin',
    values: ['name', 'description'],
    min: 1,
    max: 1,
    run: async ({ positional, flags, json }) => {
      const env = findEnvironment(positional[0]);
      const name = stringFlag(flags, 'name');
      const description = stringFlag(flags, 'description');
      if (name !== undefined || description !== undefined)
        return detail(
          await update(env, {
            ...(name !== undefined ? { name } : {}),
            ...(description !== undefined ? { description } : {}),
          }),
        );
      return detail(await update(env, environmentContentSchema.parse(json())));
    },
  },
  {
    path: ['env', 'rm'],
    usage: '<env>',
    summary: 'delete a saved environment without changing any server',
    min: 1,
    max: 1,
    run: async ({ positional }) => {
      const env = findEnvironment(positional[0]);
      await store().removeEnvironment(env.id);
      return { removed: env.id, name: env.name };
    },
  },
  {
    path: ['env', 'copy'],
    usage: '<env> [--name N]',
    summary: 'duplicate an environment',
    values: ['name'],
    min: 1,
    max: 1,
    run: async ({ positional, flags }) => {
      const env = findEnvironment(positional[0]);
      const id = await store().duplicateEnvironment(env.id, { name: stringFlag(flags, 'name') });
      if (!id) throw new PortalError(3, 'this environment was removed');
      return detail(findEnvironment(id));
    },
  },
  {
    path: ['env', 'export'],
    usage: '<env>',
    summary: 'the environment file (comfy-portal-environment v2) on stdout',
    min: 1,
    max: 1,
    run: async ({ positional }) => {
      const file = exportEnvironment(findEnvironment(positional[0]));
      return new Rendered(JSON.parse(file), file + '\n');
    },
  },
  {
    path: ['env', 'import'],
    usage: '< file.json',
    summary: 'add an environment from an environment file on stdin',
    max: 0,
    run: async ({ stdin }) => {
      let content: ReturnType<typeof parseEnvironmentFile>;
      try {
        content = parseEnvironmentFile(stdin());
      } catch (error) {
        if (error instanceof SyntaxError) throw new PortalError(4, 'stdin is not valid JSON');
        throw error;
      }
      const id = await store().addEnvironment({ ...content, name: uniqueCopyName(content.name, names()) });
      return detail(findEnvironment(id));
    },
  },
  {
    path: ['env', 'model', 'add'],
    usage:
      '<env> <url> [--file ID] [--name FILE] [--fp bf16] [--size full] [--format SafeTensor] [--folder F] [--filename F] [--check]',
    summary: 'add (or replace, by folder and filename) a model from a Civitai/HF/direct link',
    values: [...FILE_FLAGS, 'folder', 'filename'],
    booleans: ['check'],
    min: 2,
    max: 2,
    run: async ({ positional, flags }) => {
      const { id } = findEnvironment(positional[0]);
      const resolved = await resolveLink(positional[1], fileChoice(flags));
      const folder = stringFlag(flags, 'folder') ?? resolved.suggestedType;
      if (!folder)
        throw new PortalError(4, `can't tell which folder ${resolved.filename ?? 'this file'} goes in: pass --folder`);
      if (flags.check) await checkDownload(resolved.url);
      const entry: EnvironmentModel = {
        url: resolved.url,
        type: folder,
        filename: stringFlag(flags, 'filename') ?? resolved.filename,
        ...(resolved.sizeBytes ? { sizeBytes: resolved.sizeBytes } : {}),
        ...(resolved.label ? { label: resolved.label } : {}),
      };
      const pageUrl = 'pageUrl' in resolved ? resolved.pageUrl : undefined;
      if (typeof pageUrl === 'string') entry.pageUrl = pageUrl;
      // The user can edit the environment while a model host is answering.
      const env = store().getEnvironment(id);
      if (!env) throw new PortalError(3, 'this environment was removed');
      let result;
      try {
        result = putModel(env.models, entry);
      } catch (error) {
        if (error instanceof ModelConflictError) throw new PortalError(4, error.message);
        throw error;
      }
      const { models, replaced } = result;
      const updated = await update(env, { models });
      return {
        environment: updated.name,
        replaced,
        model: entry,
        ...('baseModel' in resolved && typeof resolved.baseModel === 'string' ? { baseModel: resolved.baseModel } : {}),
      };
    },
  },
  {
    path: ['env', 'model', 'rm'],
    usage: '<env> <filename | url>',
    summary: 'remove one model by filename or source URL',
    min: 2,
    max: 2,
    run: async ({ positional }) => {
      if (hasLinkCredentials(positional[1])) throw new PortalError(4, LINK_CREDENTIAL_ERROR);
      const env = findEnvironment(positional[0]);
      const kept = env.models.filter(
        (model) => environmentModelFile(model) !== positional[1] && model.url !== positional[1],
      );
      if (kept.length === env.models.length) throw new PortalError(3, `no model "${positional[1]}" in ${env.name}`);
      if (kept.length < env.models.length - 1)
        throw new PortalError(
          3,
          'Multiple models match. Select the exact entry in Environments or use a unique filename or URL.',
        );
      await update(env, { models: kept });
      return { environment: env.name, removed: positional[1] };
    },
  },
  {
    path: ['env', 'ext', 'add'],
    usage: '<env> <github-url>',
    summary: 'add a custom-node repository',
    min: 2,
    max: 2,
    run: async ({ positional }) => {
      if (hasLinkCredentials(positional[1])) throw new PortalError(4, LINK_CREDENTIAL_ERROR);
      const env = findEnvironment(positional[0]);
      const { added, extensions, url } = addExtension(env.extensions, positional[1]);
      if (added) await update(env, { extensions });
      return { environment: env.name, added, extension: url };
    },
  },
  {
    path: ['env', 'ext', 'rm'],
    usage: '<env> <github-url>',
    summary: 'remove a custom-node repository',
    min: 2,
    max: 2,
    run: async ({ positional }) => {
      if (hasLinkCredentials(positional[1])) throw new PortalError(4, LINK_CREDENTIAL_ERROR);
      const env = findEnvironment(positional[0]);
      const url = normalizeRepo(positional[1]).toLowerCase();
      const kept = env.extensions.filter((existing) => normalizeRepo(existing).toLowerCase() !== url);
      if (kept.length === env.extensions.length)
        throw new PortalError(3, `no extension ${positional[1]} in ${env.name}`);
      if (kept.length < env.extensions.length - 1)
        throw new PortalError(3, 'Multiple extensions match. Select the exact entry in Environments first.');
      await update(env, { extensions: kept });
      return { environment: env.name, removed: positional[1] };
    },
  },
  {
    path: ['env', 'workflow', 'list'],
    usage: '<env>',
    summary: "the environment's workflows",
    min: 1,
    max: 1,
    run: async ({ positional }) =>
      findEnvironment(positional[0]).workflows.map((workflow) => ({
        name: workflow.name,
        nodes: Object.keys(workflow.data).length,
        types: [...new Set(Object.values(workflow.data).map((node) => node.class_type))].length,
      })),
  },
  {
    path: ['env', 'workflow', 'get'],
    usage: '<env> <name>',
    summary: 'one workflow graph (API format)',
    min: 2,
    max: 2,
    run: async ({ positional }) => {
      const env = findEnvironment(positional[0]);
      const workflow =
        matchingWorkflow(env, positional[1]) ??
        pick(
          env.workflows,
          positional[1],
          'workflow',
          (item) => item.name,
          (item) => item.name,
        );
      return Object.fromEntries(
        Object.entries(workflow.data).map(([id, node]) => [
          id,
          { class_type: node.class_type, inputs: node.inputs, ...(node._meta ? { _meta: node._meta } : {}) },
        ]),
      );
    },
  },
  {
    path: ['env', 'workflow', 'add'],
    usage: '<env> <name> < api.json',
    summary: 'add (or replace, by name) an API-format workflow from stdin',
    min: 2,
    max: 2,
    run: async ({ positional, json }) => {
      const env = findEnvironment(positional[0]);
      let data;
      try {
        data = parseWorkflowTemplate(json() as Record<string, unknown>);
      } catch (error) {
        if (error instanceof PortalError) throw error;
        throw new PortalError(4, error instanceof Error ? error.message : 'not an API-format workflow');
      }
      const name = positional[1].trim();
      const replaced = !!matchingWorkflow(env, name);
      await update(env, {
        workflows: replaced
          ? env.workflows.map((workflow) => (workflow.name === name ? { name, data } : workflow))
          : [...env.workflows, { name, data }],
      });
      return { environment: env.name, workflow: name, nodes: Object.keys(data).length, replaced };
    },
  },
  {
    path: ['env', 'workflow', 'rm'],
    usage: '<env> <name>',
    summary: 'remove a workflow',
    min: 2,
    max: 2,
    run: async ({ positional }) => {
      const env = findEnvironment(positional[0]);
      const selected = matchingWorkflow(env, positional[1]);
      if (!selected) throw new PortalError(3, `no workflow "${positional[1]}" in ${env.name}`);
      await update(env, { workflows: env.workflows.filter((workflow) => workflow !== selected) });
      return { environment: env.name, removed: positional[1] };
    },
  },
];
