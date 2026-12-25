import { tool } from 'ai';
import type { CommandReview } from './command-review';
import { z } from 'zod';
import type { AgentShell, ShellResult } from '../sandbox/sandbox';
import { seal } from '../sandbox/secrets';

/** What one command may put in front of the model; the middle of anything longer is cut. */
const MAX_OUTPUT_CHARS = 16_000;

function clip(text: string): string {
  if (text.length <= MAX_OUTPUT_CHARS) return text;
  const half = MAX_OUTPUT_CHARS / 2;
  const omitted = text.length - MAX_OUTPUT_CHARS;
  return `${text.slice(0, half)}\n[… ${omitted} characters omitted; write to a file and read parts of it …]\n${text.slice(-half)}`;
}

/** Shown to the model and, as plain text, on the tool card. */
export function formatShellResult({ stdout, stderr, exitCode, cwd }: ShellResult): string {
  return [
    `exit ${exitCode} · ${cwd}`,
    stdout ? clip(stdout.replace(/\n$/, '')) : '',
    stderr ? `stderr:\n${clip(stderr.replace(/\n$/, ''))}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** `session`: the conversation, whose directory and variables the commands keep. */
export function createBashTool(
  shell: () => Promise<AgentShell>,
  session: string,
  available: () => boolean,
  review: CommandReview,
) {
  return tool({
    description:
      'Run a bash command or script in your persistent sandbox and get its exit code, stdout and stderr. ' +
      'The working directory, exported variables and files carry over between calls.',
    inputSchema: z.object({
      short_description: z
        .string()
        .min(1)
        .describe(
          'A few words saying what this command does, shown to the user in place of the command, ' +
            'e.g. "Find models used by this workflow". Write it in the language the user writes in.',
        ),
      command: z.string().min(1).describe('Bash to run: one command, a pipeline, or a multi-line script.'),
    }),
    execute: async ({ command }, { abortSignal, toolCallId }) => {
      try {
        const host = await shell();
        if (!available()) throw new Error('This item is no longer available.');
        const decision = await review(command, toolCallId, abortSignal);
        if (decision === 'deny') return 'Declined. No command ran. Stop and wait for the user.';
        if (decision !== 'allow' || abortSignal?.aborted || !available())
          throw new Error(
            'The selection changed or the request was stopped. Nothing ran. Read the current selection again.',
          );
        return formatShellResult(await host.exec(command, abortSignal, session));
      } catch (error) {
        if (abortSignal?.aborted) throw error;
        // A thrown error reaches the model and the saved conversation too; it gets the output's scrub.
        if (!(error instanceof Error)) throw new Error(seal(String(error)));
        const sealed = seal(error.message);
        if (sealed === error.message) throw error;
        throw Object.assign(new Error(sealed), { name: error.name });
      }
    },
  });
}
