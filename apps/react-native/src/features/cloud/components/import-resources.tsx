import { ContentGroup, ItemRow } from '@/components/ui/design-system/sheet-content';
import { EmptyState } from '@/components/self-ui/empty-state';
import { Box, SquareTerminal, Workflow } from '@/constants/icons';
import { resourceRows, resourceLabels } from '../utils/resource-list';
import type { Environment } from '../types';

/** Review names and destinations only. Never echo a source address in the title. */
export function ImportResources({
  file,
}: {
  file: Pick<Environment, 'models' | 'extensions' | 'workflows' | 'ollamaModels'>;
}) {
  const rows = (['models', 'extensions', 'workflows'] as const).flatMap((section) =>
    resourceLabels(resourceRows(file, section)).map(({ row, label }) => (
      <ItemRow
        key={section + row.key}
        title={label}
        leading={{ icon: row.model ? Box : row.workflow ? Workflow : SquareTerminal }}
      />
    )),
  );
  return rows.length || file.ollamaModels?.length ? (
    <ContentGroup>
      {rows}
      {file.ollamaModels?.map((name, i) => (
        <ItemRow key={'local-' + i} title={name} leading={{ icon: Box }} />
      ))}
    </ContentGroup>
  ) : (
    <EmptyState title="No resources yet" />
  );
}
