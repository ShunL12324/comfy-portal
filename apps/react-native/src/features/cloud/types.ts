import type { Workflow } from '@/features/workflow/types';
import type { ModelType } from '@/services/model-url';

export type CloudProvider = 'vast' | 'runpod';

export interface EnvironmentModel {
  url: string;
  type: ModelType;
  filename?: string;
  sizeBytes?: number;
  label?: string;
  pageUrl?: string;
}

export interface EnvironmentWorkflow {
  /** Set only when the workflow was added through a known import path. */
  source?: 'file' | 'clipboard' | 'history';
  /** Original leaf name on this device. Never exported with a recipe. */
  sourceFile?: string;
  name: string;
  data: Workflow;
}

/** Reusable requirements shared between the editor, files and Agent. */
export interface Environment {
  id: string;
  /** Assigned only by the local seeder. A copy, file or Agent import never inherits it. */
  exampleId?: string;
  name: string;
  description: string;
  extensions: string[];
  workflows: EnvironmentWorkflow[];
  models: EnvironmentModel[];
  ollamaModels?: string[];
  createdAt: string;
  updatedAt: string;
}
