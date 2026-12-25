import { defineCommand } from 'just-bash/browser';
import { route, type Subcommand } from './core';
import { accountCommands } from './account';
import { comfyCommands } from './comfy';
import { envCommands } from './env';
import { modelCommands } from './model';
import { serverCommands } from './server';
import { workflowCommands } from './workflow';

/** Every subcommand, in help order. */
export const PORTAL_COMMANDS: Subcommand[] = [
  ...envCommands,
  ...modelCommands,
  ...accountCommands,
  ...serverCommands,
  ...comfyCommands,
  ...workflowCommands,
];

/** `portal`: the app itself, from the agent's shell. */
export const portal = defineCommand('portal', (args, ctx) =>
  route(PORTAL_COMMANDS, args, { stdin: ctx.stdin, signal: ctx.signal }),
);
